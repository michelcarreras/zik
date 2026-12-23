/* Essai O : largeur stéréo, répartition du grave et niveaux des exports par style.
   node tests/O-mix.js [dossier app] [styles,…] [--seeds=1,2,3] [--tracks] [--slot=1] [--kit=huit] [--json=fichier]
   Sans dossier : app/. Code de sortie 1 si une cible n'est pas tenue. */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2), flags = {}, pos = [];
for (const a of args) { const m = /^--([a-z]+)(?:=(.*))?$/.exec(a); if (m) flags[m[1]] = m[2] === undefined ? true : m[2]; else pos.push(a); }
const APP = path.resolve(pos[0] || path.join(ROOT, 'app'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const PAGE = '<!doctype html><meta charset="utf-8">' + ['state', 'library', 'generator', 'modular', 'stretch', 'engine', 'export']
  .map((n) => `<script src="/app/js/${n}.js"></script>`).join('') + '<script src="/tests/C-measures.js"></script>';

const server = http.createServer((req, res) => {
  const url = path.normalize(decodeURIComponent(req.url.split('?')[0]));
  if (url === '/o.html') { res.writeHead(200, { 'content-type': TYPES['.html'] }); return res.end(PAGE); }
  const f = url.startsWith('/app/') ? path.join(APP, url.slice(5)) : path.join(ROOT, url);
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(data);
  });
});

async function measure({ style, seed, slot, kit, tracks }) {
  const Z = window.Zik;
  const e = window.__e || (window.__e = new Z.Engine({ base: location.origin + '/app/js/engine.js' }));
  await e.loadManifest();
  const p = Z.generator.generate(Z.state.create(), { style, seed, newStyle: true });
  if (kit) p.kit = kit;
  const render = (q) => e.render(q, { mode: 'pattern', slot, loops: 1, tail: 0.6 });
  const buf = await render(p), sr = buf.sampleRate, L = buf.getChannelData(0), R = buf.getChannelData(1);
  let N = 1; while (N < L.length) N <<= 1;
  const spec = (x) => { const re = new Float64Array(N), im = new Float64Array(N); re.set(x); M.fft(re, im); return [re, im]; };
  const [lr, li] = spec(L), [rr, ri] = spec(R);
  const b = { mh: 0, sh: 0, ml: 0, sl: 0, sub: 0, low: 0, mid: 0, high: 0 };
  for (let k = 1; k < N / 2; k++) {
    const f = k * sr / N;
    if (f < 20) continue;
    const m = ((lr[k] + rr[k]) ** 2 + (li[k] + ri[k]) ** 2) / 4, s = ((lr[k] - rr[k]) ** 2 + (li[k] - ri[k]) ** 2) / 4;
    if (f > 300) { b.mh += m; b.sh += s; }
    if (f < 110) { b.ml += m; b.sl += s; }
    const t = m + s;
    if (f < 60) b.sub += t; else if (f < 250) b.low += t; else if (f < 2000) b.mid += t; else b.high += t;
  }
  const tot = b.sub + b.low + b.mid + b.high, db = (x) => 10 * Math.log10(x + 1e-20);
  const out = {
    style, seed, kit: p.kit, sounds: Object.values(p.sound).join(' '),
    side: db(b.sh / b.mh), sideLow: db(b.sl / b.ml), fold: db((b.mh + b.sh) / b.mh),
    sub: 100 * b.sub / tot, low: 100 * b.low / tot, mid: 100 * b.mid / tot, high: 100 * b.high / tot,
    lufs: M.lufs(buf), tp: M.db(Math.max(M.truePeak(L), M.truePeak(R)))
  };
  if (tracks) {
    const solo = {};
    for (const t of ['drums', 'bass', 'chords', 'lead']) {
      const q = JSON.parse(JSON.stringify(p)); q.mix[t].solo = true;
      const x = await render(q);
      solo[t] = M.lufs(x);
    }
    out.bass = solo.bass - solo.drums; out.chords = solo.chords - solo.drums; out.lead = solo.lead - solo.drums;
  }
  return out;
}

(async () => {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error(String(e)));
  await page.goto('http://127.0.0.1:' + server.address().port + '/o.html');
  const styles = pos[1] ? pos[1].split(',') : await page.evaluate(() => Zik.generator.STYLES.map((s) => s.id));
  const seeds = String(flags.seeds || '1,2,3').split(',').map(Number);
  const rows = [], fails = [];
  const f = (x, n = 1) => (x === undefined || !isFinite(x) ? '   -' : x.toFixed(n)).padStart(6);
  console.log('style      seed kit        side  s<110  fold  sub%  low%  mid% high%  LUFS    TP  bass chord  lead');
  for (const style of styles) for (const seed of seeds) {
    const r = await page.evaluate(measure, { style, seed, slot: flags.slot === undefined ? 1 : +flags.slot, kit: flags.kit || null, tracks: !!flags.tracks && seed === seeds[0] });
    rows.push(r);
    console.log(style.padEnd(11) + String(seed).padEnd(4) + r.kit.padEnd(9) + [r.side, r.sideLow, r.fold, r.sub, r.low, r.mid, r.high, r.lufs, r.tp, r.bass, r.chords, r.lead].map((x) => f(x)).join('') + (flags.sounds ? '  ' + r.sounds : ''));
    const bad = (c, t) => { if (c) fails.push(`${style}/${seed} ${t}`); };
    bad(r.side < -12.5 || r.side > -5.5, 'side/mid ' + r.side.toFixed(1));
    bad(r.sideLow > -30, 'grave stéréo ' + r.sideLow.toFixed(1));
    bad(r.fold > 1.5, 'repli mono ' + r.fold.toFixed(1));
    bad(r.sub > (style === 'trap' ? 65 : 50), 'grave 20-60 ' + r.sub.toFixed(0) + '%');
    bad(r.tp > -1, 'crête ' + r.tp.toFixed(2));
    bad(r.lufs > -9 || r.lufs < (style === 'ambient' ? -22 : -14.5), 'LUFS ' + r.lufs.toFixed(1));
  }
  if (flags.json) fs.writeFileSync(flags.json, JSON.stringify(rows));
  await browser.close(); server.close();
  console.log(fails.length + ' écart(s)\n' + fails.join('\n'));
  process.exit(fails.length ? 1 : 0);
})();
