/* Strudel dans Zik : interprète (node) puis essais dans Chromium.
   node tests/L-strudel.js [dossier des captures]      (--node : interprète seul) */
'use strict';
const assert = require('assert');
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm');
const APP = path.join(__dirname, '..', 'app');
const SHOTS = process.argv.slice(2).find((a) => !a.startsWith('--')) || '/tmp';

/* ================================================================== interprète */
function nodeTests() {
  const box = { console: { log() {}, warn() {}, error: console.error }, setTimeout, clearTimeout, setInterval, clearInterval, performance,
    document: { addEventListener() {}, dispatchEvent() {} }, CustomEvent: class {}, addEventListener() {} };
  box.window = box;
  vm.createContext(box);
  for (const f of ['vendor/strudel/strudel.js', 'js/strudel-run.js', 'js/strudel-examples.js']) {
    vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), box, { filename: f });
  }
  const run = box.Zik.strudelRun, lib = box.ZikStrudel;
  const compile = (code) => run.compile(code, lib);
  const inside = (expr) => vm.runInContext(expr, box);
  inside('window.__pwn = 0; window.__keys = Object.getOwnPropertyNames(Object.prototype).join()');
  const values = (r) => run.query(r, 0, 4).haps.map((h) => h.value);

  /* aucune de ces écritures ne doit marcher, ni à la lecture ni pendant le jeu */
  const P = "'window.__pwn = 1'";
  const escapes = [
    `s("bd").constructor(${P})()`, `s("bd")['constr' + 'uctor'](${P})()`, `s("bd").__proto__.constructor(${P})()`,
    `({}).constructor.constructor(${P})()`, `(x => x).constructor(${P})()`, `[].constructor.constructor(${P})()`,
    `''['__proto__'].constructor`, `s.constructor(${P})()`, `Math.constructor`, `Math.max.constructor(${P})`,
    `set.constructor`, `s("bd").add.constructor`, `s("bd").add.squeeze.constructor`, `stack.call(null)`, `s("bd").fast.bind(null)`,
    `Function(${P})()`, `eval(${P})`, `window.__pwn`, `document.body`, `globalThis`, `self`, `fetch("https://example.org")`,
    `new Function(${P})`, `this.constructor`, `import("x")`, `import.meta`, `const {constructor} = s("bd")`,
    `s("bd")[{toString: () => 'constructor'}]`, `({ get a() { return 1 } }).a`, `({ __proto__: { a: 1 } })`, `({ ['constr' + 'uctor']: 1 })`,
    `s("bd").apply(x => x.constructor)`, `s("bd").every(1, x => x['__pro' + 'to__'])`,
    `s("bd").withValue(v => v.constructor(${P}))`, `s("bd").fmap(v => v['constructor'])`,
    `const k = \`\${"a"}\`; s("bd")[k].constructor`,
    // Strudel lit lui-même un objet avec une clé du morceau
    `pure('constructor').pick(s).appLeft(pure(${P})).appLeft(pure(0))`,
    `pure('constructor').pick(stack).fmap(F => F(${P})())`, `s(pure('constructor').pick(rev).fmap(F => F(${P})()))`,
    `pick(fast, pure('constructor')).fmap(F => F(${P})())`, `pure(0).pick('constructor')`,
    `s("bd").withHaps(h => h.constructor)`, `s("bd").withState(x => x)`, `s("bd").onTrigger(x => x)`,
    `s("bd").query`, `s("bd")._steps`, `s("bd").p("x")`, `createParam("constructor")`, `register("x", x => x)`, `s("bd").speak()`
  ];
  for (const code of escapes) {
    const r = compile(code);
    if (r.ok) {
      const q = run.query(r, 0, 4);
      for (const h of q.haps) for (const v of [h.value].concat(Object.values(Object(h.value)))) {
        assert(typeof v !== 'function' || !/\[native code\]/.test(String(v)) || !/function (Function|Object)\(/.test(String(v)), code + ' donne ' + v);
      }
    }
    assert.strictEqual(inside('window.__pwn'), 0, 'échappement : ' + code);
  }
  const refused = escapes.filter((c) => !/pick\(|pick\('/.test(c));
  for (const code of refused) {
    const r = compile(code);
    assert(!r.ok || run.query(r, 0, 2).error || r.runtime(), 'accepté : ' + code);
  }
  // Function reste refusée même si une valeur l'apporte jusqu'à l'interprète
  for (const code of [`pure('constructor').pick(s).fmap(F => [F][0]('window.__pwn = 1'))`, `pure('constructor').pick(s).fmap(F => { const g = F; return g })`]) {
    const r = compile(code);
    assert(!r.ok && /Accès refusé/.test(r.errors[0].msg) || !r.ok || values(r).every((v) => typeof v !== 'function' || !/Function\(/.test(String(v))), code);
    assert.strictEqual(inside('window.__pwn'), 0, code);
  }
  assert.strictEqual(inside('window.__keys'), inside('Object.getOwnPropertyNames(Object.prototype).join()'), 'Object.prototype modifié');
  assert.strictEqual(inside('typeof (function(){}).constructor'), 'function', 'constructor non rétabli');

  /* boucles sans fin et démesure : une erreur, pas un blocage */
  const heavy = [
    'const f = x => f(x); f(1)', 'const f = n => n > 0 ? f(n - 1) + f(n - 1) : 1; f(60)', 'const f = x => g(x); const g = x => f(x); f(1)',
    'const d = (a, n) => n > 0 ? d([...a, ...a], n - 1) : a; d([1], 40)', "const d = (a, n) => n > 0 ? d(a + a, n - 1) : a; d('x', 40)",
    's("bd").fast(1000000000)', 's("bd*100000000")', 'run(10000000)', "'x'.repeat(1000000000)", 's("0 .. 999999")',
    'const f = x => f(x); s("bd").withValue(f)', 'for (;;) {}', 'while (true) {}'
  ];
  for (const code of heavy) {
    const t = Date.now(), r = compile(code);
    assert(!r.ok, 'accepté : ' + code);
    assert(Date.now() - t < 4000, 'trop long : ' + code);
  }
  // une erreur qui n'arrive qu'au cinquième tour est signalée pendant le jeu
  const later = compile('const f = x => f(x)\ns("bd").when("<0 0 0 0 1>", f)');
  assert(later.ok, JSON.stringify(later.errors));
  assert(run.query(later, 4, 5).error, 'erreur tardive non signalée');
  assert(!run.query(later, 0, 1).error);

  /* sons distants, erreurs avec ligne et colonne */
  for (const code of ["samples('github:tidalcycles/dirt-samples')", 'samples({ bd: "https://example.org/a.wav" })', 's("bd").samples']) {
    assert(/« Sons »/.test(compile(code).errors[0].msg), code);
  }
  let e = compile('s("bd")\n  .fast(').errors[0];
  assert(e.line === 2 && /^Erreur de syntaxe : /.test(e.msg), JSON.stringify(e));
  e = compile('s("bd")\nfoo("a")').errors[0];
  assert(e.line === 2 && e.col === 1 && /« foo »/.test(e.msg), JSON.stringify(e));
  e = compile('s("bd")\n  .nimporte()').errors[0];
  assert(e.line === 2 && e.col === 4 && /n’existe pas/.test(e.msg), JSON.stringify(e));
  e = compile('$: s("bd")\nfor (const x of [1]) {}').errors[0];
  assert(e.line === 2 && /for/.test(e.msg), JSON.stringify(e));
  assert(/Mini-notation/.test(compile('s("bd [")').errors[0].msg));

  /* la syntaxe prise en charge */
  const ok = (code, n) => {
    const r = compile(code);
    assert(r.ok, code + ' : ' + JSON.stringify(r.errors));
    if (n !== undefined) assert.strictEqual(run.query(r, 0, 1).haps.length, n, code);
    return r;
  };
  ok('$: s("bd*4")\n_$: s("hh*8")\nbasse: note("c2")', 5);
  ok('$: s("bd*4")\nSx: s("hh*2")', 2);
  ok('s("bd").fast(2)\ns("hh*3")', 3);
  ok('const base = "c2 e2"; let oct = 12\nnote(base).add(note(oct * 1)).s("bass")', 2);
  ok('const notes = ["c3", "e3"]; stack(...notes.map((n, i) => note(n).pan(i ? .8 : .2)))', 2);
  ok('const f = (x, k = 2) => { const y = x.fast(k); if (k > 1) return y; return x }; s("bd").every(1, f)', 2);
  ok('s(`bd ${"sd"}`)'.replace('${"sd"}', "${'sd'}"), 2);
  ok('mini`bd sd`.s()', 2);
  ok('await s("bd sd")._pianoroll()', 2);
  ok('all(x => x.fast(2))\n$: s("bd")', 2);
  ok('s("bd").apply(x => x.fast(3))', 3);
  ok('note("c3").lpf(slider(800, 100, 2000)).s(true && "sawtooth" || "sine")', 1);
  assert.strictEqual(ok('setcpm(174/4)\ns("bd")').cpm, 43.5);
  assert.strictEqual(ok('setcps(.5)\ns("bd")').cpm, 30);
  assert(values(ok('chord("<Am7 F^7 C^7 G7>").voicing().s("rhodes")')).length >= 12);
  assert.strictEqual(values(ok('n("0 2 4").scale("C4:minor")')).slice(0, 3).map((v) => v.note).join(), 'C4,Eb4,G4');

  assert(box.Zik.strudelExamples.length >= 8);
  for (const ex of box.Zik.strudelExamples) {
    const r = ok(ex.code);
    const q = run.query(r, 0, 16);
    assert(!q.error && q.haps.length > 20, ex.id + ' ' + JSON.stringify(q.error));
    assert(!/—/.test(ex.code + ex.name), 'tiret long : ' + ex.id);
  }
  for (const f of ['vendor/strudel/strudel.js', 'vendor/strudel/worklets.js', 'js/strudel-run.js', 'js/strudel-play.js', 'js/strudel-editor.js', 'js/strudel-draw.js', 'js/tab-strudel.js']) {
    assert(!/\beval\(|\bnew Function\b/.test(fs.readFileSync(path.join(APP, f), 'utf8')), 'eval dans ' + f);
  }
  console.log('interprète : tout est bon (' + escapes.length + ' tentatives d’évasion, ' + heavy.length + ' démesures)');
}

/* ==================================================================== Chromium */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});

async function browserTests() {
  const { chromium } = require('/opt/node-tools/node_modules/playwright');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [], outside = [];
  const open = async (opts) => {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript(() => localStorage.setItem('zik.avance', '1'));   // l’onglet Code est derrière « Avancé »
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('request', (r) => { const u = r.url(); if (!u.startsWith(url) && !/^(blob|data):|fonts\.(googleapis|gstatic)/.test(u)) outside.push(u); });
    await page.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
    await page.addInitScript(() => {
      let R; window.Zik = {};
      Object.defineProperty(window.Zik, 'Engine', { configurable: true, get: () => R && class extends R { constructor(...a) { super(...a); window.__eng = this; } }, set: (v) => { R = v; } });
    });
    await page.goto(url);
    return page;
  };
  const page = await open({ viewport: { width: 1440, height: 900 } });
  await page.click('#tabbtn-code');
  // rien n'est chargé tant que Strudel n'est pas utilisé
  assert.strictEqual(await page.evaluate(() => typeof window.ZikStrudel), 'undefined');
  const zik = page.locator('.co-ta[aria-label="Code de la musique"]'), ta = page.locator('.cm-content[aria-label="Code Strudel"]');
  const written = async () => { await ta.waitFor(); return page.evaluate(() => Zik.strudelUI.editor.get()); };
  await zik.fill('# mon texte Zik\nkick x...');
  await page.click('[data-lang=strudel]');
  const status = page.locator('.co-lang:not([hidden]) .co-status');
  const wait = () => page.waitForFunction(() => window.__eng && __eng.playing && !Zik.strudel.pending &&
    !/Préparation/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent), null, { timeout: 30000 });
  const apply = async (code) => { if (code !== undefined) await ta.fill(code); await ta.press('Control+Enter'); };
  /* niveau efficace et crête de la sortie, en dBFS, sur environ n secondes */
  const level = (seconds) => page.evaluate(async (s) => {
    let sum = 0, n = 0, peak = 0;
    const end = performance.now() + s * 1000;
    while (performance.now() < end) {
      await new Promise((r) => setTimeout(r, 40));
      for (const v of __eng.scope(new Float32Array(2048))) { sum += v * v; n++; peak = Math.max(peak, Math.abs(v)); }
    }
    return { rms: 10 * Math.log10(sum / n + 1e-20), peak: 20 * Math.log10(peak + 1e-10) };
  }, seconds);

  /* chaque exemple : joué en direct, puis exporté avec la crête vraie mesurée */
  const ids = await page.evaluate(() => Zik.strudelExamples.map((e) => e.id));
  const table = [];
  for (const id of ids) {
    await page.selectOption('select[aria-label="Charger un exemple Strudel"]', id);
    await apply();
    await wait();
    await page.click('.st-solo .btn:nth-child(2)');
    await page.waitForFunction(() => /joue ce texte/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent), null, { timeout: 8000 });
    const live = await level(3);
    const out = await page.evaluate(async () => {
      const t = performance.now();
      const b = await __eng.render(Zik.app.history.get(), { mode: 'pattern', slot: 0, loops: 2, sampleRate: 44100, tail: 1, external: Zik.strudel.exporter() });
      let tp = 0, sum = 0;
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c);
        for (const v of d) sum += v * v;
        // crête inter-échantillons : interpolation x4 en sinus cardinal fenêtré
        for (let i = 8; i < d.length - 8; i++) {
          if (Math.abs(d[i]) < 0.6) { tp = Math.max(tp, Math.abs(d[i])); continue; }
          for (let k = 0; k < 4; k++) {
            let y = 0;
            for (let j = -7; j <= 8; j++) { const x = Math.PI * (k / 4 - j); y += d[i + j] * (x ? Math.sin(x) / x * (0.5 + 0.5 * Math.cos(x / 8.5)) : 1); }
            tp = Math.max(tp, Math.abs(y));
          }
        }
      }
      return { tp: 20 * Math.log10(tp + 1e-10), rms: 10 * Math.log10(sum / (2 * b.length)), secs: b.duration, ms: performance.now() - t };
    });
    table.push(`  ${id.padEnd(13)} direct ${live.rms.toFixed(1)} dB (crête ${live.peak.toFixed(1)}), export ${out.rms.toFixed(1)} dB, crête vraie ${out.tp.toFixed(2)} dBFS, ${out.secs.toFixed(1)} s en ${(out.ms / 1000).toFixed(1)} s`);
    assert(live.rms > -32 && live.rms < -6, id + ' direct ' + live.rms);
    assert(out.rms > -32 && out.rms < -6, id + ' export ' + out.rms);
    assert(out.tp <= -0.95, id + ' crête vraie ' + out.tp);
  }
  console.log(table.join('\n'));
  await page.screenshot({ path: SHOTS + '/L-1440-clair.png' });

  /* calage : la grosse caisse de Strudel tombe sur celle de la groovebox */
  await page.evaluate(() => Zik.app.history.commit('essai calage', (p) => {
    p.bpm = 125; p.swing = 0; p.master.glue = 0;
    for (const v of Object.keys(p.patterns[0].drums)) p.patterns[0].drums[v].fill(0);
    for (const k of ['bass', 'chords', 'lead']) p.patterns[0][k].fill(null);
    for (let i = 0; i < 64; i += 4) p.patterns[0].drums.kick[i] = 1;
  }));
  await page.click('.st-solo .btn:nth-child(1)');
  await apply('s("bd*4").gain(1)');
  await wait();
  await page.waitForTimeout(2500);
  /* enregistreur exact à l'échantillon sur la sortie générale : groovebox seule, puis Strudel seul */
  await page.evaluate(async () => {
    const c = __eng.ctx;
    const code = 'registerProcessor("tap", class extends AudioWorkletProcessor { process(i) { const x = i[0][0]; if (x) this.port.postMessage([currentFrame, x.slice()]); return true; } });';
    await c.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const n = new AudioWorkletNode(c, 'tap', { numberOfOutputs: 0 });
    window.__rec = [];
    n.port.onmessage = (e) => __rec.push(e.data);
    __eng.graph.master.connect(n);
  });
  /* le signal replié sur un temps (0,48 s à 125) : la forme moyenne du coup, à sa place dans le temps */
  const fold = () => page.evaluate(async () => {
    __rec.length = 0;
    await new Promise((r) => setTimeout(r, 3000));
    const beat = Math.round(0.48 * __eng.ctx.sampleRate), sum = new Float64Array(beat);
    let n = 0;
    for (const [frame, d] of __rec) for (let i = 0; i < d.length; i++) { sum[(frame + i) % beat] += d[i]; n++; }
    return { sum: Array.from(sum), beats: Math.floor(n / beat), sr: __eng.ctx.sampleRate };
  });
  /* décalage qui superpose au mieux les deux formes */
  const shift = (a, b) => {
    let best = -Infinity, at = 0;
    const len = a.length;
    for (let l = -900; l <= 900; l++) {
      let c = 0;
      for (let i = 0; i < len; i++) c += a[i] * b[(i + l + len) % len];
      if (c > best) { best = c; at = l; }
    }
    return at;
  };
  await apply('s("bd*4").gain(0)');
  await wait();
  await page.waitForTimeout(2500);
  const groove = await fold();
  await page.click('.st-solo .btn:nth-child(2)');
  await apply('s("bd*4").gain(1)');
  await wait();
  await page.waitForTimeout(3000);
  const alone = await fold();
  const skew = { n: Math.min(groove.beats, alone.beats), max: Math.abs(shift(groove.sum, alone.sum)) / alone.sr * 1000 };
  await page.click('.st-solo .btn:nth-child(1)');
  // hors ligne, l'écart se mesure à l'échantillon près, par corrélation
  const lag = await page.evaluate(async () => {
    const p = Zik.app.history.get(), o = { mode: 'pattern', slot: 0, loops: 1, tail: 0 };
    const a = (await __eng.render(p, o)).getChannelData(0);
    const ext = Zik.strudel.exporter(); ext.solo = true;
    const b = (await __eng.render(p, Object.assign({ external: ext }, o))).getChannelData(0);
    let best = 0, at = 0;
    for (let l = -700; l <= 700; l++) { let c = 0; for (let i = 1000; i < 60000; i++) c += a[i] * b[i + l]; if (c > best) { best = c; at = l; } }
    return at / 44.1;
  });
  console.log('calage : en direct ' + skew.max.toFixed(2) + ' ms (' + skew.n + ' coups), à l’export ' + lag.toFixed(2) + ' ms');
  assert(Math.abs(lag) < 5, 'calage export ' + lag);
  assert(skew.n >= 4 && skew.max < 5, 'calage ' + JSON.stringify(skew));
  const project = () => page.evaluate(() => { Zik.state.flush(); return Zik.state.load(); });

  /* seul : la groovebox se tait sans que le projet change */
  const mix = JSON.stringify((await project()).mix);
  await apply('s("white").gain(0)');
  await wait();
  await page.waitForTimeout(2500);
  assert((await level(1.5)).rms > -30, 'groovebox muette en « avec »');
  await page.click('.st-solo .btn:nth-child(2)');
  await page.waitForTimeout(3000);
  assert((await level(1.5)).peak < -50, 'groovebox audible en « seul »');
  assert.strictEqual(JSON.stringify((await project()).mix), mix);

  /* une erreur laisse jouer le motif précédent */
  await apply('s("hh*8")');
  await wait();
  await page.waitForTimeout(2500);
  for (const bad of ['s("hh*8"', 's("nexistepas")', '"bd sd"', 's("hh").nimporte()']) {
    await apply(bad);
    await page.waitForSelector('.co-lang:not([hidden]) .co-errbtn');
    assert(/dernière version valide/.test(await status.innerText()));
    assert((await level(1)).peak > -30, 'silence après ' + bad);
  }
  assert(await page.locator('.co-lang:not([hidden]) .co-code .co-bad').count());
  await page.screenshot({ path: SHOTS + '/L-1440-erreur.png' });
  // erreur qui survient pendant le jeu : le motif précédent reprend
  await apply('const f = x => f(x)\ns("cp*4").when("<0 1>", f)');
  await page.waitForTimeout(6000);
  assert((await level(1.5)).peak > -30, 'silence après une erreur pendant le jeu');

  /* « Arrêter Strudel » : la groovebox revient ; puis arrêt général : silence */
  await apply('note("c3").s("sawtooth").room(.8).delay(.6)');
  await wait();
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: 'Arrêter Strudel' }).click();
  await page.waitForTimeout(3000);
  assert((await level(1.5)).rms > -30, 'la groovebox doit revenir');
  await apply('note("c3").s("sawtooth").room(.8).delay(.6)');
  await wait();
  await page.click('#play');
  await page.waitForTimeout(5000);
  const quiet = await level(1.5);
  assert(quiet.peak < -60, 'pas de silence à l’arrêt : ' + quiet.peak);
  assert(/appuyez sur Lecture/.test(await status.innerText()));
  // lecture depuis l'en-tête : Strudel repart avec la groovebox
  await page.click('.st-solo .btn:nth-child(2)');
  await page.click('#play');
  await page.waitForTimeout(2000);
  assert((await level(1)).peak > -20);
  await page.click('#play');

  /* le tempo de setcpm change le projet, en un seul pas d'annulation */
  await apply('setcpm(140/4)\ns("bd*4")');
  await page.waitForFunction(() => Zik.app.history.get().bpm === 140);
  await page.click('#undo');
  assert.strictEqual(await page.evaluate(() => Zik.app.history.get().bpm), 125);
  assert.strictEqual(await written(), 'setcpm(140/4)\ns("bd*4")');
  await page.click('#play');

  /* sons de la bibliothèque, par leur nom */
  await page.evaluate(async () => {
    const ab = await __eng.readSample(__eng.manifest.kits[0].voices.clap.layers[0].files[0]);
    await Zik.library.add(new Blob([ab]), { name: 'Mon Clap été', kind: 'hit' });
  });
  await page.waitForTimeout(500);
  await apply('s("mon_clap_ete*4")');
  await wait();
  assert.strictEqual(await page.locator('.co-lang:not([hidden]) .co-errbtn').count(), 0);
  await page.click('#play');

  /* changer de langage ne perd aucun texte, ni au rechargement */
  await ta.fill('// mon Strudel\ns("bd")');
  await page.click('[data-lang=zik]');
  assert.strictEqual(await zik.inputValue(), '# mon texte Zik\nkick x...');
  await zik.fill('# autre\nkick x.x.');
  await page.click('[data-lang=strudel]');
  assert.strictEqual(await written(), '// mon Strudel\ns("bd")');
  await page.click('#tabbtn-groovebox');
  await page.click('#tabbtn-code');
  assert.strictEqual(await written(), '// mon Strudel\ns("bd")');
  await page.waitForTimeout(900);
  await page.reload();
  await page.click('#tabbtn-code');
  assert.strictEqual(await written(), '// mon Strudel\ns("bd")');
  await page.click('[data-lang=zik]');
  assert.strictEqual(await zik.inputValue(), '# autre\nkick x.x.');
  // le texte est validé et limité à la relecture d'un projet
  assert.strictEqual(await page.evaluate(() => Zik.state.parse(JSON.stringify(Object.assign(Zik.state.create(), { strudel: 'a'.repeat(30000) }))).strudel.length), 20000);
  assert.strictEqual(await page.evaluate(() => Zik.state.parse(JSON.stringify(Object.assign(Zik.state.create(), { strudel: 42 }))).strudel), '');

  /* captures */
  const shot = async (w, h, theme, name) => {
    const p = await open({ viewport: { width: w, height: h }, hasTouch: w < 500, isMobile: w < 500 });
    await p.evaluate((t) => { localStorage.setItem('zik.theme', t); localStorage.setItem('zik.strudel', '{"lang":"strudel"}'); }, theme);
    await p.reload();
    await p.click('#tabbtn-code');
    await p.selectOption('select[aria-label="Charger un exemple Strudel"]', 'house');
    await p.waitForTimeout(3500);
    assert(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'débordement ' + w);
    await p.screenshot({ path: `${SHOTS}/L-${name}.png`, fullPage: w < 500 });
  };
  await shot(1440, 900, 'dark', '1440-sombre');
  await shot(390, 844, 'light', '390-clair');
  await shot(390, 844, 'dark', '390-sombre');
  await shot(360, 740, 'light', '360-clair');

  assert.deepStrictEqual(outside, [], 'requêtes hors du site');
  assert.deepStrictEqual(errors, []);
  console.log('Chromium : tout est bon');
  await browser.close();
  server.close();
}

(async () => {
  nodeTests();
  if (!process.argv.includes('--node')) await browserTests();
})().catch((e) => { console.error(e); process.exit(1); });
