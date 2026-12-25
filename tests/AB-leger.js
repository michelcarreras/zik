/* Mode Léger (app/js/perf.js) : choix Automatique / Léger / Complet, sauvegarde complète, proposition quand le son
   accroche ; et la preuve que le mode Complet et les exports sonnent comme avant (comparaison avec une version git,
   HEAD par défaut, ZIK_REF pour une autre). node tests/AB-leger.js */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm');
const { execSync } = require('child_process');
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..'), REF = process.env.ZIK_REF || 'HEAD';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

const serve = app => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html';
    fs.readFile(path.join(app, path.normalize(rel)), (err, body) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream' });
      res.end(body);
    });
  });
  server.listen(0, '127.0.0.1', () => resolve({ server, url: 'http://127.0.0.1:' + server.address().port + '/' }));
});

/* garde la main sur le moteur et note tout ce qui se branche */
const SPY = () => {
  localStorage.setItem('zik.help', 'vu');
  let Real; window.Zik = window.Zik || {};
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, set: v => { Real = v; },
    get: () => Real && class extends Real { constructor(...a) { super(...a); window.__eng = this; } } });
  window.__log = [];
  const name = n => n.constructor.name, join = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!(this.context instanceof OfflineAudioContext)) window.__log.push(name(this) + '>' + (to instanceof AudioNode ? name(to) : 'param') +
      (this instanceof WaveShaperNode ? ' ' + this.oversample : '') + (this instanceof DelayNode ? ' ' + this.delayTime.value.toFixed(6) : '') + ' ' + rest.join(','));
    return join.call(this, to, ...rest);
  };
  const AC = window.AudioContext;
  window.AudioContext = class extends AC { constructor(o) { super(o); window.__options = o; } };
  const W = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends W { constructor(c, n, o) { super(c, n, o); if (n === 'zik-synth' && !(c instanceof OfflineAudioContext)) window.__poly = o.processorOptions.poly || 0; } };
};

/* morceau qui fait travailler tout ce que le mode Léger allège */
const HEAVY = `p => {
  for (const t of ['bass', 'chords', 'lead']) Object.assign(p.params[t], { uni: 7, spread: 25, width: 1 });
  for (const m of Object.values(p.mix)) Object.assign(m, { rev: 0.5, dly: 0.3, drive: 0.4, mute: false });
  p.fx.revTime = 1; p.master.drive = 0.4;
}`;
/* rendus hors ligne (le morceau de départ, le morceau chargé, une piste séparée). Chromium n'est pas exact au bit
   près d'un rendu à l'autre (environ -74 dB, déjà avant ce mode) : on compare les échantillons avec une tolérance. */
const renders = page => page.evaluate(async HEAVY => {
  const base = Zik.state.create('house', 7), heavy = Zik.state.parse(Zik.state.serialize(base));
  eval(HEAVY)(heavy);
  /* la mélodie jouée par un carré du synthé : le rack modulaire doit lui aussi exporter comme avant */
  const carre = Zik.state.parse(Zik.state.serialize(base));
  const coins = ['nappe', 'acide', 'cloche', 'pluck'].map(id => ({ ref: 'r:' + id, name: id, patch: Zik.modular.PRESETS.find(q => q.id === id).patch }));
  carre.patches = [{ id: 'carre', name: 'Carré', patch: Zik.synthModel.square(coins) }];
  carre.sound.lead = 'mod:carre';
  const engine = window.__eng, out = [];
  for (const [p, o] of [[base, {}], [heavy, {}], [heavy, { stem: { track: 'chords' } }], [carre, { stem: { track: 'lead' } }]]) {
    const b = await engine.render(p, Object.assign({ mode: 'pattern', slot: 0, loops: 1, tail: 2, sampleRate: 44100 }, o));
    for (let c = 0; c < 2; c++) out.push(b.getChannelData(c));
  }
  window.__renders = window.__renders || [];
  window.__renders.push(out);
  return out.map(d => {
    const u = new Uint8Array(d.slice().buffer);
    let s = '';
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return btoa(s);
  });
}, HEAVY).then(list => list.map(s => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }));
/* plus grand écart entre deux séries de rendus (1 si les longueurs diffèrent) */
const gap = (a, b) => a.reduce((m, d, i) => {
  if (d.length !== b[i].length) return 1;
  for (let j = 0; j < d.length; j++) { const x = Math.abs(d[j] - b[i][j]); if (x > m) m = x; }
  return m;
}, 0);
const SAME = 1e-3;

/* le rack du synthé seul, sans navigateur : temps de calcul, sommeil, réveil (fréquence du mode Léger) */
function rack() {
  const code = fs.readFileSync(path.join(ROOT, 'app/js/modular.js'), 'utf8'), SR = 32000;
  let Rack;
  const worklet = { sampleRate: SR, AudioWorkletProcessor: class { constructor() { this.port = {}; } }, registerProcessor: (n, c) => { Rack = c; } };
  vm.runInNewContext(code, worklet);
  const page = { window: {} };
  vm.createContext(page);
  for (const f of ['modular.js', 'synth-model.js']) vm.runInContext(fs.readFileSync(path.join(ROOT, 'app/js', f), 'utf8'), page);
  const { modular, synthModel } = page.window.Zik;
  const coins = ['nappe', 'acide', 'cloche', 'pluck'].map(id => ({ ref: id, name: id, patch: modular.PRESETS.find(q => q.id === id).patch }));
  const square = JSON.stringify(synthModel.square(coins));
  const make = light => {
    const node = new Rack({ processorOptions: { patch: JSON.parse(square), light } });
    const params = { pitch: [0], gate: [1], vel: [0.8], trig: [1] };
    for (let i = 0; i < 8; i++) { params['k' + i] = [-1]; params['v' + i] = [0]; }
    const out = [[new Float32Array(128), new Float32Array(128)]];
    const run = seconds => {
      let peak = 0;
      const t = process.hrtime.bigint();
      for (let i = 0; i < seconds * SR / 128; i++) {
        node.process([], out, params);
        for (const v of out[0][0]) peak = Math.max(peak, Math.abs(v));
      }
      return { peak, ms: Number(process.hrtime.bigint() - t) / 1e6 };
    };
    return { node, params, run };
  };
  const full = make(false), low = make(true);
  full.run(1); low.run(1);                       // échauffement
  const f = full.run(4), l = low.run(4);
  check(f.ms / l.ms > 2.5 && l.peak > 0.05, 'carré en Léger : au moins 2,5 fois moins de calcul', { complet: Math.round(f.ms), leger: Math.round(l.ms) });
  low.params.gate = full.params.gate = [0];
  low.run(20); full.run(1);
  check(low.node.asleep && !full.node.asleep && low.run(1).peak === 0, 'note finie : le rack s’endort (Léger seulement)');
  low.params.gate = [1]; low.params.trig = [2];
  check(low.run(2).peak > 0.05 && !low.node.asleep, 'et se réveille à la note suivante');
}

(async () => {
  console.log('-- Rack du synthé');
  rack();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zik-AB-'));
  execSync(`git archive ${REF} app | tar -x -C '${tmp}'`, { cwd: ROOT });
  const now = await serve(path.join(ROOT, 'app')), ref = await serve(path.join(tmp, 'app'));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  async function open(url, quality, device) {
    const ctx = await browser.newContext(device || { viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(SPY);
    if (quality) await ctx.addInitScript(q => { if (!sessionStorage.getItem('pose')) { localStorage.setItem('zik.qualite', q); sessionStorage.setItem('pose', '1'); } }, quality);
    const page = await ctx.newPage();
    page.setDefaultTimeout(120000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.Zik && Zik.app);
    return page;
  }
  const start = async page => {
    await page.click('#play');
    await page.waitForFunction(() => window.__eng.playing && window.__eng.graph);
    await page.waitForTimeout(1200);
  };
  const live = page => page.evaluate(() => {
    const e = window.__eng, a = new Float32Array(2048);
    e.scope(a);
    return { light: e.light, rate: e.ctx.sampleRate, options: window.__options, poly: window.__poly, latency: e.graph.latency,
      wide: ['drums', 'chords', 'lead'].filter(t => e.graph.strip[t].wide).length, peak: Math.max(...a.map(Math.abs)) };
  });

  console.log('-- Complet : comme ' + REF);
  const before = await open(ref.url), after = await open(now.url);
  await before.evaluate(() => Zik.app.ensureAudio()); await after.evaluate(() => Zik.app.ensureAudio());
  const [la, lb] = [await before.evaluate(() => window.__log), await after.evaluate(() => window.__log)];
  check(la.length > 100 && JSON.stringify(la) === JSON.stringify(lb), 'même graphe en direct (branchements, suréchantillonnage, retards)', [la.length, lb.length]);
  await start(after);
  const full = await live(after);
  check(full.light === false && JSON.stringify(full.options) === '{"latencyHint":"interactive"}' && !full.poly && full.wide === 3, 'contexte et synthés inchangés', full);
  const a = await renders(before), b = await renders(after);
  const g = gap(a, b);
  check(g < SAME, 'export et piste séparée comme avant', { ecart: g });
  check(b[6].some(v => Math.abs(v) > 0.01), 'et le carré du synthé s’y entend');

  console.log('-- Léger');
  const low = await open(now.url, 'leger');
  await start(low);
  const l = await live(low);
  check(l.light && l.rate === 32000 && l.options.latencyHint === 'playback' && l.poly === 5 && l.latency === 0 && l.wide === 0 && l.peak > 0.01, 'contexte allégé, et du son', l);
  const c = await renders(low);
  const gl = gap(a, c);
  check(gl < SAME, 'export en mode Léger : pleine qualité', { ecart: gl });

  console.log('-- choix et travail');
  await low.click('#drums .cell >> nth=3');
  const project = await low.evaluate(() => Zik.state.serialize(Zik.app.history.get()));
  await low.click('#settings'); await low.click('#set-tab-son');
  check(await low.locator('#qualite').inputValue() === 'leger', 'choix affiché dans les Réglages');
  await low.selectOption('#qualite', 'complet');
  await low.waitForFunction(() => window.__eng.ctx && window.__eng.light === false && window.__eng.graph);
  check(await low.evaluate(() => localStorage.getItem('zik.qualite')) === 'complet', 'choix mémorisé');
  check(await low.evaluate(() => Zik.state.serialize(Zik.app.history.get())) === project, 'changer de mode ne touche pas au morceau');
  const saved = await low.evaluate(async () => {
    const out = await Zik.backup.collect(Zik.app.history.get());
    localStorage.removeItem('zik.qualite');
    const info = await Zik.backup.inspect(new File([out.blob], 's.zip'));
    return info.settings['zik.qualite'];
  });
  check(saved === 'complet', 'dans la sauvegarde complète', saved);

  console.log('-- synthé après un changement de qualité');
  const synth = await open(now.url, 'leger');
  await synth.click('#tablist [data-tab="synthe"]');
  const tone = async () => {
    await synth.click('.mo-hold');
    const level = () => { if (!window.__an) return 0; const a = new Float32Array(2048); window.__an.getFloatTimeDomainData(a); const m = Math.max(...a.map(Math.abs)); return m > 0.01 && m; };
    const peak = await synth.waitForFunction(level, null, { timeout: 30000 }).then(h => h.jsonValue(), () => 0);
    await synth.click('.mo-hold');
    return peak;
  };
  await synth.evaluate(() => { const f = AudioContext.prototype.createAnalyser; AudioContext.prototype.createAnalyser = function () { return (window.__an = f.call(this)); }; });
  const first = await tone();
  await synth.evaluate(() => { localStorage.setItem('zik.qualite', 'complet'); Zik.perf.apply(); });
  await synth.waitForFunction(() => window.__eng.ctx && window.__eng.light === false && window.__eng.graph);
  const second = await tone();
  check(first > 0.01 && second > 0.01 && await synth.evaluate(() => window.__an.context === window.__eng.ctx), 'le synthé suit le nouveau son', [first, second]);

  console.log('-- Automatique');
  const phone = await open(now.url, null, devices['Pixel 5']);
  check(await phone.evaluate(() => Zik.perf.choice() === 'auto' && Zik.perf.light()), 'Léger sur téléphone');
  check(await phone.evaluate(() => { localStorage.setItem('zik.qualite', 'complet'); return !Zik.perf.light(); }), 'Complet reste possible sur téléphone');
  const desk = await open(now.url);
  check(await desk.evaluate(() => !Zik.perf.light()), 'Complet sur ordinateur');
  await start(desk);
  await desk.waitForTimeout(4000);
  check(await desk.locator('#perfoffer').count() === 0, 'rien n’est proposé quand le son passe bien');
  const choke = () => desk.evaluate(() => { window.__choke = setInterval(() => { const t = performance.now(); while (performance.now() - t < 400) {} }, 600); });
  await choke();
  await desk.locator('#perfoffer').waitFor({ timeout: 30000 });
  check(true, 'proposé quand les notes arrivent en retard');
  await desk.evaluate(() => clearInterval(window.__choke));
  await desk.click('#perfyes');
  await desk.waitForFunction(() => window.__eng.ctx && window.__eng.light === true && window.__eng.graph);
  check(await desk.evaluate(() => localStorage.getItem('zik.qualite') === 'leger') && await desk.locator('#perfoffer').count() === 0, 'accepté : passage en Léger');
  await desk.evaluate(() => Zik.app.stop());

  const no = await open(now.url);
  await start(no);
  await no.evaluate(() => { window.__choke = setInterval(() => { const t = performance.now(); while (performance.now() - t < 400) {} }, 600); });
  await no.locator('#perfoffer').waitFor({ timeout: 30000 });
  await no.click('#perfno');
  await no.waitForTimeout(5000);
  check(await no.locator('#perfoffer').count() === 0 && await no.evaluate(() => localStorage.getItem('zik.qualite.non') === '1' && !window.__eng.light), 'refusé : plus proposé');

  check(!errors.length, 'aucune erreur', errors.slice(0, 3));
  await browser.close(); now.server.close(); ref.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
