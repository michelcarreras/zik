/* « Enregistrer les gestes » : enregistrer, rejouer, éditer dans la frise, annuler, recharger, exporter, fichiers piégés.
   node tests/AM-gestes.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AM');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

/* note les effets envoyés au graphe audio */
const SPY = () => {
  localStorage.setItem('zik.help', 'vu');
  let Real; window.Zik = window.Zik || {};
  window.__log = [];
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, set: v => {
    Real = class extends v {
      constructor(...a) { super(...a); window.__eng = this; }
      async init() {
        const r = await super.init();
        const g = this.graph;
        if (g && !g.__spied) { g.__spied = true; const real = g.gesture; g.gesture = function (n, value, t, i) { window.__log.push(n + ':' + (n === 'dj' ? value : !!value)); return real.call(this, n, value, t, i); }; }
        return r;
      }
    };
    Real.GESTURES = v.GESTURES;
  }, get: () => Real });
};

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async opts => {
    const page = await (await browser.newContext(opts)).newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(SPY);
    await page.goto(url);
    await page.waitForSelector('.cell[data-v]', { state: 'attached' });
    return page;
  };
  const page = await open({ viewport: { width: 1440, height: 900 } });
  const gestes = () => page.evaluate(() => Zik.app.history.get().gestes || []);
  const wait = ms => page.waitForTimeout(ms);
  const dj = (value, type) => page.evaluate(([value, type]) => { const d = document.querySelector('#dj'); d.value = value; d.dispatchEvent(new Event(type, { bubbles: true })); }, [value, type]);
  /* morceau : quatre blocs, huit secondes à 120 */
  await page.evaluate(() => Zik.app.history.commit('essai', p => { p.bpm = 120; for (const x of p.patterns) x.bars = 1; p.chain = [0, 0, 0, 0]; }));
  const start = JSON.stringify(await page.evaluate(() => Zik.app.history.get()));

  console.log('-- Enregistrer');
  check(await page.isVisible('#gesterec') && !await page.isVisible('#gesteclear'), 'bouton présent, pas de piste sans geste');
  await page.click('#gesterec');
  await page.waitForFunction(() => window.__eng && window.__eng.playing && window.__eng.mode === 'song');
  check(await page.getAttribute('#gesterec', 'aria-pressed') === 'true' && /Arrêter/.test(await page.textContent('#gesterec')), 'armé, lecture du morceau lancée');
  await page.evaluate(() => document.activeElement.blur());
  await wait(700);
  await page.keyboard.down('Comma'); await wait(800); await page.keyboard.up('Comma');
  let g = await gestes();
  check(g.length === 1 && g[0].n === 'low' && g[0].len > 0.25 && g[0].len < 0.6 && g[0].at > 0.2, 'un effet tenu devient un bloc', g);
  await page.keyboard.down('KeyV'); await wait(700); await page.keyboard.up('KeyV');
  g = await gestes();
  const roll = g.find(x => x.n === 'roll2');
  check(roll && Math.abs(roll.at * 16 - Math.round(roll.at * 16)) < 1e-3 && Math.abs(roll.len * 16 - Math.round(roll.len * 16)) < 1e-3, 'un roll est calé sur les pas joués', roll);
  for (const v of ['-0.3', '-0.5', '-0.7']) { await dj(v, 'input'); await wait(200); }
  await dj('-0.7', 'change'); await wait(500);
  check(!(await gestes()).some(x => x.n === 'dj') && await page.evaluate(() => Zik.app.history.get().master.dj) === 0, 'filtre laissé en place : la prise continue, la console ne change pas');
  check(await page.inputValue('#dj') === '-0.7', 'le curseur reste où on l’a mis', await page.inputValue('#dj'));
  await dj('0', 'input'); await dj('0', 'change');
  g = await gestes();
  const f = g.find(x => x.n === 'dj');
  check(f && f.len > 0.4 && f.pts.length >= 4 && f.pts.some(q => q[1] === -0.7), 'filtre enregistré en courbe', f);
  await page.keyboard.down('Slash'); await wait(400);
  await page.click('#gesterec');
  check(await page.getAttribute('#gesterec', 'aria-pressed') === 'false' && await page.evaluate(() => window.__eng.playing), 'arrêt de l’enregistrement : la lecture continue');
  await page.keyboard.up('Slash');
  check((await gestes()).some(x => x.n === 'chop'), 'l’effet encore tenu à l’arrêt est gardé');

  console.log('-- Rejouer');
  await page.evaluate(() => { window.__log.length = 0; });
  await page.evaluate(() => Zik.app.history.commit('essai', p => { p.gestes = [{ n: 'low', at: 0.5, len: 2 }, { n: 'roll4', at: 1, len: 0.5 }]; }));
  await page.click('.arr-ruler button[data-bar="1"]');
  await page.waitForFunction(() => window.__log.includes('low:true'), null, { timeout: 3000 });
  check(true, 'départ au milieu : l’effet commencé avant est repris');
  await page.waitForFunction(() => window.__eng._songRoll === 4, null, { timeout: 3000 });
  check(true, 'roll rejoué');
  await page.keyboard.press('Space');
  check(await page.evaluate(() => !window.__eng.playing && !Object.keys(window.__eng._song).length && window.__eng._songRoll === null && window.__log[window.__log.length - 1] === 'low:false'), 'arrêt : rien ne reste coincé');
  await page.evaluate(() => Zik.app.history.commit('essai', p => { p.bpm = 180; p.chain = [0]; p.gestes = [{ n: 'crush', at: 0.25, len: 0.25 }]; }));
  await page.evaluate(() => { window.__log.length = 0; Zik.app.play(); });
  await page.waitForFunction(() => window.__log.filter(x => x === 'crush:true').length >= 2, null, { timeout: 6000 });
  check(true, 'morceau en boucle : l’effet revient à chaque tour');
  await page.evaluate(() => Zik.app.stop());
  await page.evaluate(() => { window.__log.length = 0; window.__eng.play({ mode: 'pattern' }); });
  await wait(1700);
  check(!(await page.evaluate(() => window.__log.includes('crush:true'))), 'rien en lecture de la boucle seule');
  await page.evaluate(() => Zik.app.stop());

  console.log('-- Rendu (export)');
  const r = await page.evaluate(async start => {
    const SR = 44100, p = Zik.state.parse(start), bar = 2;
    const clone = () => JSON.parse(JSON.stringify(p));
    const run = async (q, o = {}) => { const b = await window.__eng.render(q, Object.assign({ mode: 'song', loops: 1, tail: 1, sampleRate: SR }, o)); return b.getChannelData(0).slice(); };
    const diff = (a, b, from, to) => { let m = 0; for (let i = Math.round(from * SR); i < Math.min(a.length, Math.round(to * SR)); i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
    const dry = await run(p), out = {};
    out.noise = diff(dry, await run(p), 0, 9);
    for (const n of ['low', 'stop', 'chop', 'crush', 'rev', 'dly', 'roll2', 'roll4', 'dj']) {
      const q = clone();
      q.gestes = [{ n, at: 1, len: 1, pts: n === 'dj' ? [[0, -0.2], [1, -0.8]] : undefined }];
      const d = await run(q);
      out[n] = { before: diff(d, dry, 0, bar - 0.1), held: diff(d, dry, bar + 0.1, 2 * bar) };
    }
    const q = clone(); q.gestes = [{ n: 'low', at: 1, len: 1 }];
    out.same = diff(await run(q), await run(p, { gestures: [{ t: 2, name: 'low', value: true }, { t: 4, name: 'low', value: false }] }), 0, 9);
    const two = await run(q, { loops: 2 }), twoDry = await run(p, { loops: 2 });
    out.loop = [diff(two, twoDry, 2.1, 4), diff(two, twoDry, 10.1, 12), diff(two, twoDry, 7, 9.9)];
    out.pattern = diff(await run(q, { mode: 'pattern', slot: 0 }), await run(p, { mode: 'pattern', slot: 0 }), 0, 3);
    return out;
  }, start);
  for (const n of ['low', 'stop', 'chop', 'crush', 'rev', 'dly', 'roll2', 'roll4', 'dj']) check(r[n].held > 0.02 && r[n].before < 0.01, n + ' : dans l’export, au bon endroit', { avant: +r[n].before.toFixed(4), pendant: +r[n].held.toFixed(3) });
  check(r.same <= r.noise + 1e-4, 'même rendu que le geste donné à la main au même instant', [r.same, r.noise]);
  check(r.loop[0] > 0.02 && r.loop[1] > 0.02 && r.loop[2] < 0.02, 'export en boucle : l’effet à chaque tour, pas entre', r.loop);
  check(r.pattern <= r.noise + 1e-4, 'export de la boucle seule : sans gestes', r.pattern);

  console.log('-- Modifier dans la frise');
  await page.evaluate(start => Zik.app.history.commit('essai', () => Zik.state.parse(start), { raw: true }), start);
  await page.evaluate(() => Zik.app.history.commit('essai', p => { p.gestes = [{ n: 'low', at: 1, len: 1 }, { n: 'dj', at: 2, len: 1, pts: [[0, -0.2], [1, -0.8]] }]; }));
  const box = page.locator('.arr-geste[data-n="low"]');
  await box.scrollIntoViewIfNeeded();
  check(await page.locator('.arr-geste').count() === 2 && await page.locator('.arr-geste[data-n="dj"] polyline').count() === 1, 'piste Gestes : blocs et courbe');
  await page.screenshot({ path: path.join(SHOTS, 'frise.png') });
  const low = async () => (await gestes()).find(x => x.n === 'low');
  await box.focus(); await page.keyboard.press('ArrowRight');
  check((await low()).at === 1.0625, 'flèche : déplacé d’une double croche', await low());
  await page.keyboard.press('Shift+ArrowRight');
  check((await low()).len === 1.0625, 'Maj + flèche : allongé', await low());
  await page.click('#undo'); await page.click('#undo');
  check((await low()).at === 1 && (await low()).len === 1, 'annuler', await low());
  await page.click('#redo');
  check((await low()).at === 1.0625, 'rétablir', await low());
  await page.click('#undo');
  const ppb = await page.evaluate(() => document.querySelector('.arr-geste[data-n="low"]').offsetWidth);
  let b = await box.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + 8); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 - ppb / 2, b.y + 8, { steps: 4 }); await page.mouse.up();
  check(Math.abs((await low()).at - 0.5) < 0.07 && (await low()).len === 1, 'glisser : déplacé', await low());
  b = await box.boundingBox();
  await page.mouse.move(b.x + b.width - 2, b.y + 8); await page.mouse.down(); await page.mouse.move(b.x + b.width - 2 - ppb / 2, b.y + 8, { steps: 4 }); await page.mouse.up();
  check(Math.abs((await low()).len - 0.5) < 0.07, 'bord droit : raccourci', await low());
  await page.locator('.arr-geste[data-n="low"]').focus(); await page.keyboard.press('Delete');
  check((await gestes()).length === 1, 'Suppr : retiré');
  await page.click('#gesteclear');
  check(!(await gestes()).length && !await page.isVisible('#gesteclear'), '« Effacer les gestes »');
  await page.click('#undo'); await page.click('#undo');
  check((await gestes()).length === 2, 'effacement annulé');

  console.log('-- Données');
  const d = await page.evaluate(() => {
    const S = Zik.state, So = Zik.song, out = {};
    const p = S.create();
    out.old = 'gestes' in p || 'gestes' in S.normalize(JSON.parse(S.serialize(p)));
    p.chain = [0, 1];                                   // deux blocs de quatre mesures
    p.patterns[0].bars = 4; p.patterns[1].bars = 4;
    So.addGeste(p, { n: 'low', at: 1, len: 3 });
    So.addGeste(p, { n: 'low', at: 2, len: 1 });
    So.addGeste(p, { n: 'chop', at: 2, len: 1 });
    out.merged = p.gestes;
    So.setGestes(p, [{ n: 'stop', at: 1, len: 4 }]);
    So.addGeste(p, { n: 'stop', at: 2, len: 1 });
    out.over = p.gestes;
    So.setGestes(p, [{ n: 'roll2', at: 0, len: 4 }]);
    So.addGeste(p, { n: 'roll4', at: 1, len: 1 });
    out.roll = p.gestes;
    So.setGestes(p, []);
    So.addGeste(p, { n: 'low', at: 7, len: 2 });          // à cheval sur la boucle du morceau
    out.wrap = p.gestes;
    So.setGestes(p, [{ n: 'low', at: 1, len: 1 }, { n: 'dj', at: 3, len: 2, pts: [[0, 0], [2, 1]] }]);
    So.setChain(p, [1, 0], [1, 0]);
    out.chain = p.gestes;
    So.setChain(p, [1, 0, 0], [0, 1, 1]);
    out.dup = p.gestes;
    const bad = S.normalize({ patterns: [], gestes: [null, 1, 'x', [], { n: '__proto__', at: 0, len: 1 }, { n: 'toString', at: 0, len: 1 }, { n: 'low', at: 'a', len: 1 }, { n: 'low', at: -5, len: 2 },
      { n: 'low', at: 1, len: 1e12 }, { n: 'rev', at: 1, len: -1 }, { n: 'dj', at: 0, len: 1 }, { n: 'dj', at: 0, len: 1, pts: [[NaN, 1], [0, 'x']] },
      { n: 'dj', at: 4, len: 1, extra: 'x', pts: Array.from({ length: 1e5 }, (_, i) => [i / 1e5, 99]) }] });
    out.bad = { n: bad.gestes.map(g => [g.n, g.at, g.len, g.pts && g.pts.length]), keys: [...new Set(bad.gestes.flatMap(g => Object.keys(g)))], v: bad.gestes.find(g => g.pts).pts[0][1] };
    const many = S.normalize({ patterns: [], gestes: Array.from({ length: 1e5 }, (_, i) => ({ n: 'dj', at: (i % 1000), len: 1, pts: Array.from({ length: 50 }, (_, k) => [k / 50, 0]) })) });
    out.many = [many.gestes.length, many.gestes.reduce((a, g) => a + g.pts.length, 0)];
    out.notList = 'gestes' in S.normalize({ patterns: [], gestes: { length: 1e9 } });
    So.setGestes(p, [{ n: 'low', at: 1, len: 1 }, { n: 'dj', at: 2, len: 1, pts: [[0, -0.5]] }]);
    const short = Zik.share.slim(p);
    out.slim = JSON.stringify(S.normalize(short).gestes) === JSON.stringify(p.gestes);
    out.file = JSON.stringify(S.parseFile(S.serialize(p)).project.gestes) === JSON.stringify(p.gestes);
    return out;
  });
  const sum = l => l.map(g => [g.n, g.at, g.len]);
  check(!d.old, 'ancien projet inchangé : pas de champ ajouté');
  check(JSON.stringify(sum(d.merged)) === JSON.stringify([['low', 1, 3], ['chop', 2, 1]]), 'rejoué sur un bloc : recollé, les autres effets intacts', sum(d.merged));
  check(JSON.stringify(sum(d.over)) === JSON.stringify([['stop', 1, 4]]), 'contigus du même effet réunis', sum(d.over));
  check(JSON.stringify(sum(d.roll)) === JSON.stringify([['roll2', 0, 1], ['roll4', 1, 1], ['roll2', 2, 2]]), 'seule la portion rejouée est remplacée', sum(d.roll));
  check(JSON.stringify(sum(d.wrap)) === JSON.stringify([['low', 0, 1], ['low', 7, 1]]), 'à cheval sur la fin : reprend au début', sum(d.wrap));
  check(JSON.stringify(sum(d.chain)) === JSON.stringify([['low', 5, 1], ['dj', 0, 1], ['dj', 7, 1]].sort((a, b) => a[1] - b[1])), 'les gestes suivent les blocs déplacés', sum(d.chain));
  check(sum(d.dup).filter(g => g[0] === 'low').length === 2, 'un bloc copié emporte ses gestes', sum(d.dup));
  check(d.bad.keys.every(k => ['n', 'at', 'len', 'pts'].includes(k)) && d.bad.v === 1 && d.bad.n.every(g => ['low', 'dj'].includes(g[0]) && g[1] >= 0 && g[2] <= 1024 && (!g[3] || g[3] <= 256)), 'projet corrompu : nettoyé et borné', d.bad);
  check(d.many[0] <= 512 && d.many[1] <= 4096 && !d.notList, 'tailles bornées', d.many);
  check(d.slim && d.file, 'survit au lien de partage et au fichier');
  await page.waitForTimeout(800);
  const before = await gestes();
  await page.reload();
  await page.waitForSelector('.arr-geste');
  check(JSON.stringify(await gestes()) === JSON.stringify(before) && before.length === 2, 'rechargement : gestes gardés');

  console.log('-- Téléphone');
  const phone = await open(Object.assign({}, devices['Pixel 7']));
  if (await phone.locator('#introclose').count()) await phone.tap('#introclose');
  await phone.evaluate(() => { Zik.app.history.commit('essai', p => { p.bpm = 180; p.gestes = [{ n: 'low', at: 0, len: 1 }]; }); });
  check(await phone.evaluate(() => getComputedStyle(document.querySelector('.gest-bar')).display === 'none' && getComputedStyle(document.querySelector('.arr-gestes')).display === 'none'), 'ni enregistrement ni édition au téléphone');
  await phone.evaluate(async () => { await window.__eng.init(); window.__eng.setProject(Zik.app.history.get()); window.__eng.play({ mode: 'song' }); });
  await phone.waitForFunction(() => window.__log.includes('low:true'), null, { timeout: 4000 });
  check(true, 'les gestes sont rejoués au téléphone');

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
