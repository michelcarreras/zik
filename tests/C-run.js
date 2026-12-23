/* Essais du lot C : node tests/C-run.js [filtre]. Serveur local + Chromium sans affichage. */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.css': 'text/css' };

/* clic d'un seul échantillon, servi à la demande pour les mesures de calage */
function clickWav() {
  const n = 2000, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40); b.writeInt16LE(24000, 44 + 2 * 40);
  return b;
}

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/app/samples/fixture/click.wav') { res.writeHead(200, { 'content-type': 'audio/wav' }); return res.end(clickWav()); }
  const f = path.join(ROOT, path.normalize(url));
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
});

(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  await page.goto('http://127.0.0.1:' + server.address().port + '/tests/C-engine.html');
  const tests = require('./C-tests.js');
  const only = process.argv[2];
  let failed = 0;
  for (const [name, fn] of Object.entries(tests)) {
    if (only && !name.includes(only)) continue;
    const t0 = Date.now();
    try {
      const r = await page.evaluate(fn);
      const ok = !r || r.ok !== false;
      if (!ok) failed++;
      console.log((ok ? 'OK   ' : 'ÉCHEC ') + name + '  ' + JSON.stringify(r) + '  (' + (Date.now() - t0) + ' ms)');
    } catch (e) { failed++; console.log('ÉCHEC ' + name + '  ' + String(e.message || e).slice(0, 600)); }
  }
  if (!only || 'application'.includes(only)) {
    // l'application réelle : démarrer le son, lire, jouer des notes, arrêter
    const app = await browser.newPage(), bad = [];
    app.on('pageerror', (e) => bad.push(String(e)));
    app.on('console', (m) => { if (m.type() === 'error') bad.push(m.text()); });
    await app.addInitScript(() => {
      window.__eng = null;
      let Real;
      window.Zik = window.Zik || {};
      Object.defineProperty(window.Zik, 'Engine', { configurable: true, get: () => Real && class extends Real { constructor(...a) { super(...a); window.__eng = this; } }, set: (v) => { Real = v; } });
    });
    await app.goto('http://127.0.0.1:' + server.address().port + '/app/index.html');
    await app.waitForTimeout(500);
    const r = await app.evaluate(async () => {
      const e = window.__eng;
      await e.init(); const p = Zik.state.create(); e.setProject(p); await e.loadFor(p);
      e.play({ mode: 'song' }); e.trigger('clap', 1); e.noteOn('lead', 64, 0.8); e.queueSlot(2); e.setRoll(2); e.throwFx('rev', true);
      await new Promise((ok) => setTimeout(ok, 1200));
      const during = { pos: e.position(), meter: e.meter(), scope: Math.max(...e.scope(new Float32Array(2048)).map(Math.abs)) };
      e.setRoll(null); e.throwFx('rev', false); e.noteOff('lead', 64);
      // changements à chaud pendant la lecture
      const q = JSON.parse(JSON.stringify(p)); q.kit = e.manifest.kits[e.manifest.kits.length - 1].id; q.sound.chords = 'smp:rhodes';
      q.sound.lead = 'mod:x'; q.patches = [{ id: 'x', name: 'x', patch: Zik.modular.defaultPatch() }]; q.fx.ir = 'hall'; q.mix.bass.drive = 0.6; q.master.drive = 0;
      e.setProject(q); await new Promise((ok) => setTimeout(ok, 1500));
      q.mix.bass.drive = 0; q.sound.lead = 'lead-glide'; e.setProject(q); await new Promise((ok) => setTimeout(ok, 400));
      await e.playKit(e.manifest.kits[0].id, 'kick', 0.8);
      await e.playRef('file:ir/plaque.wav', { dur: 0.2 });
      const buf = e.buffer('file:ir/plaque.wav');
      const after = { peak: e.meter().peak, missing: e.missing, buffer: !!(buf && buf.duration), playing: e.playing };
      e.stop(); await e.dispose();
      // premier essai de chargement refusé : repli par Blob
      const f = new Zik.Engine(), C = window.AudioContext, orig = AudioWorklet.prototype.addModule;
      let refused = 0;
      AudioWorklet.prototype.addModule = function (u) { if (!refused && !String(u).startsWith('blob:')) { refused = 1; return Promise.reject(new Error('refus')); } return orig.call(this, u); };
      await f.init(); const repli = refused === 1 && !!f.graph; AudioWorklet.prototype.addModule = orig; await f.dispose();
      return { during, after, repli };
    });
    const ok = !bad.length && r.during.scope > 0.05 && r.during.pos.playing && r.after.peak > 0.05 && !r.after.missing.length && r.after.buffer && r.repli;
    if (!ok) failed++;
    console.log((ok ? 'OK   ' : 'ÉCHEC ') + 'application : lecture réelle et changements à chaud  ' + JSON.stringify(r) + (bad.length ? ' erreurs ' + JSON.stringify([...new Set(bad)].slice(0, 6)) : ''));
  }
  if (errors.length) console.log('Messages de la page :', [...new Set(errors)].slice(0, 15));
  console.log(failed ? failed + ' essai(s) en échec' : 'Tous les essais passent');
  await browser.close();
  server.close();
  process.exit(failed ? 1 : 0);
})();
