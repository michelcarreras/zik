// Rend les mêmes morceaux avec le moteur du site (Chromium) et avec le moteur Rust, puis compare.
// node natif/zik/essai/comparer.mjs [chemin de zik-son] [filtre]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = require('/opt/node-tools/node_modules/playwright'); }
const ici = path.dirname(fileURLToPath(import.meta.url));
const racine = path.resolve(ici, '../../..');
const binaire = process.argv[2] || path.join(ici, '../target/release/zik-son');
const filtre = process.argv[3] || '';

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const serveur = createServer((q, r) => {
  const nom = decodeURIComponent(q.url.split('?')[0]);
  const fichier = nom === '/natif.js' ? path.join(ici, '../web/natif.js') : path.join(racine, 'app', nom === '/' ? 'index.html' : nom);
  if (!existsSync(fichier)) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': types[path.extname(fichier)] || 'application/octet-stream' });
  r.end(readFileSync(fichier));
});
await new Promise((ok) => serveur.listen(0, ok));

const moteur = spawn(binaire, [], { stdio: ['pipe', 'pipe', 'inherit'] });
const navigateur = await pw.chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await navigateur.newPage();
page.on('pageerror', (e) => console.log('page :', e.message));
page.on('console', (m) => console.log('console :', m.text().slice(0, 300)));
if (process.env.OPS) await page.exposeFunction('noter', (t) => console.log(t));
await page.exposeFunction('versMoteur', (texte) => new Promise((ok) => { if (process.env.DUMP) appendFileSync(process.env.DUMP, texte + '\n'); moteur.stdin.write(texte + '\n', ok); }));
let file = Promise.resolve();
createInterface({ input: moteur.stdout }).on('line', (l) => {
  if (!l.startsWith('@@zik ')) return;
  const message = l.slice(6);
  file = file.then(() => !page.isClosed() && page.evaluate((m) => window.recuMoteur && window.recuMoteur(JSON.parse(m)), message)).catch((e) => console.log(e.message));
});
await page.goto(`http://localhost:${serveur.address().port}/`);
await page.addScriptTag({ url: '/natif.js' });
await page.evaluate(() => {
  let envois = Promise.resolve(), pret;
  const attente = new Promise((ok) => { pret = ok; });
  const natif = window.Zik.natifCreer((m) => { const t = JSON.stringify(m); envois = envois.then(() => window.versMoteur(t)); if (window.noter && m.ops) { const n = {}; for (const o of m.ops) { const k = o[0] + (o[0] === "set" ? "." + o[2] : ""); n[k] = (n[k] || 0) + 1; } window.noter(JSON.stringify(n) + " " + JSON.stringify(m.ops.filter((o) => o[0] === "start").slice(0, 3))); } }, { frequence: 44100 });
  window.recuMoteur = (m) => {
    if (m.t === 'erreur') console.error(m.message);
    if (m.t === 'pret') { natif.etat.retard = m.retard; pret(); }
    natif.recu(m);
  };
  window.natif = natif;
  window.versMoteur(JSON.stringify({ t: 'contexte', longueur: 128, frequence: 44100 }));
  return attente;
});

const fixture = readFileSync(path.join(racine, 'tests/fixtures/R-v1.json'), 'utf8');
await page.evaluate(async () => { const m = new window.Zik.Engine(); window.instruments = (await m.loadManifest()).instruments.map((i) => i.id); });
const morceaux = await page.evaluate((fixture) => {
  const S = window.Zik.state, liste = [['ancien projet (tests/fixtures)', JSON.parse(fixture)], ['projet par défaut', S.create()]];
  for (const style of window.Zik.generator.STYLES) liste.push(['style ' + style.id, window.Zik.generator.generate(S.create(), { style: style.id, seed: 7, newStyle: true, slot: 0 })]);
  /* tout ce que la console peut pousser : saturations, filtre général, écho, réverbe, pompage, instrument
     échantillonné, et un morceau enchaîné avec automation */
  const charge = window.Zik.generator.generate(S.create(), { style: 'house', seed: 11, newStyle: true, slot: 0 });
  for (const t of ['drums', 'bass', 'chords', 'lead']) Object.assign(charge.mix[t], { drive: 0.6, rev: 0.4, dly: 0.35, cut: 0.8, duck: t === 'drums' ? 0 : 0.7 });
  Object.assign(charge.master, { drive: 0.5, glue: 0.8, dj: -0.3 });
  liste.push(['console poussée', charge]);
  const inst = JSON.parse(JSON.stringify(charge));
  window.instruments.slice(0, 2).forEach((id, i) => { inst.sound[i ? 'lead' : 'chords'] = 'smp:' + id; });
  console.log('instruments :', inst.sound.chords, inst.sound.lead);
  liste.push(['instruments échantillonnés', inst]);
  const chanson = JSON.parse(JSON.stringify(charge));
  chanson.chain = [0, 0];
  chanson.auto = { dj: [[0, -0.8], [2, 0.5]], vol: [[0, 0.3], [1, 0.8]], 'bass.cut': [[0, 0.2], [2, 1]] };
  liste.push(['chanson avec automation', chanson, 'song']);
  /* les gestes « En direct » enregistrés dans la frise : les quatre effets, les envois, le roll et le filtre */
  const gestes = JSON.parse(JSON.stringify(charge));
  gestes.chain = [0, 0, 0, 0];
  gestes.auto = {};
  gestes.gestes = [
    { n: 'low', at: 0.25, len: 0.5 }, { n: 'stop', at: 1.25, len: 0.5 }, { n: 'chop', at: 2, len: 0.5 }, { n: 'crush', at: 2.5, len: 0.5 },
    { n: 'rev', at: 0.75, len: 0.25 }, { n: 'dly', at: 1.75, len: 0.25 }, { n: 'roll4', at: 3, len: 0.25 },
    { n: 'dj', at: 3.25, len: 0.5, pts: [[0, 0], [0.5, -0.8]] }
  ];
  if (S.normalize(gestes).gestes.length !== 8) throw new Error('gestes refusés par state.js');
  liste.push(['gestes « En direct »', gestes, 'song']);
  return liste.map(([nom, p, mode]) => [nom, JSON.stringify(p), mode || 'pattern']);
}, fixture);

console.log('morceau | niveau site / Rust (dB) | écart de niveau | crête site / Rust | pire bande (dB) | résidu (dB)');
for (const [nom, texte, mode] of morceaux) {
  if (filtre && !nom.includes(filtre)) continue;
  const r = await page.evaluate(async ({ texte, stem, mode }) => {
    const Zik = window.Zik, projet = Zik.state.parse(texte);
    const moteur = (window.moteurSite = window.moteurSite || new Zik.Engine());
    const t0 = performance.now();
    const site = await moteur.render(projet, { mode, loops: mode === 'song' ? 1 : 2, tail: 1, stem });
    const t1 = performance.now();
    const fab = (longueur, sr) => window.natif.horsLigne(longueur, sr);
    fab.shaperLatency = window.natif.etat.retard;
    const rust = await moteur.render(projet, { mode, loops: mode === 'song' ? 1 : 2, tail: 1, context: fab, stem });
    const t2 = performance.now();

    const mono = (b) => { const l = b.getChannelData(0), r = b.getChannelData(1), m = new Float32Array(b.length); for (let i = 0; i < m.length; i++) m[i] = (l[i] + r[i]) / 2; return m; };
    const db = (x) => (x > 0 ? 20 * Math.log10(x) : -200);
    const rms = (b) => { let s = 0; for (let c = 0; c < 2; c++) for (const x of b.getChannelData(c)) s += x * x; return Math.sqrt(s / (2 * b.length)); };
    const crete = (b) => { let m = 0; for (let c = 0; c < 2; c++) for (const x of b.getChannelData(c)) m = Math.max(m, Math.abs(x)); return m; };
    const a = mono(site), b = mono(rust), n = Math.min(a.length, b.length);
    /* décalage qui aligne le mieux les deux rendus */
    let lag = 0, meilleur = -1e30;
    for (let d = -600; d <= 600; d++) { let s = 0; for (let i = 600; i < Math.min(n - 600, 200000); i += 3) s += a[i] * b[i + d]; if (s > meilleur) { meilleur = s; lag = d; } }
    let e = 0, s = 0;
    for (let i = 600; i < n - 600; i++) { const x = a[i] - b[i + lag]; e += x * x; s += a[i] * a[i]; }
    /* énergie par bande d'octave (FFT par blocs) */
    const N = 4096, bandes = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const spectre = (x) => {
      const acc = new Float64Array(bandes.length);
      for (let off = 0; off + N <= x.length; off += N / 2) {
        const re = new Float64Array(N), im = new Float64Array(N);
        for (let i = 0; i < N; i++) re[i] = x[off + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
        for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; } }
        for (let len = 2; len <= N; len <<= 1) for (let i = 0; i < N; i += len) for (let k = 0; k < len / 2; k++) {
          const w = -2 * Math.PI * k / len, wr = Math.cos(w), wi = Math.sin(w), p = i + k, q = p + len / 2;
          const xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr;
          re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
        }
        for (let k = 1; k < N / 2; k++) { const f = k * 44100 / N, bi = bandes.findIndex((c) => f < c * Math.SQRT2 && f >= c / Math.SQRT2); if (bi >= 0) acc[bi] += re[k] * re[k] + im[k] * im[k]; }
      }
      return acc;
    };
    const sa = spectre(a), sb = spectre(b), total = sa.reduce((x, y) => x + y, 0);
    const ecarts = bandes.map((f, i) => (sa[i] > total * 1e-5 ? 10 * Math.log10(sb[i] / sa[i]) : 0));
    let pire = 0, ou = 0;
    ecarts.forEach((d, i) => { if (Math.abs(d) > Math.abs(pire)) { pire = d; ou = bandes[i]; } });
    return { site: db(rms(site)), rust: db(rms(rust)), cs: db(crete(site)), cr: db(crete(rust)), pire, ou, residu: 10 * Math.log10(e / s), lag, ecarts: ecarts.map((x) => x.toFixed(2)), t: [t1 - t0, t2 - t1] };
  }, { texte, mode, stem: process.env.STEM ? JSON.parse(process.env.STEM) : null });
  console.log(`${nom} | ${r.site.toFixed(2)} / ${r.rust.toFixed(2)} | ${(r.rust - r.site).toFixed(2)} | ${r.cs.toFixed(2)} / ${r.cr.toFixed(2)} | ${r.pire.toFixed(2)} à ${r.ou} Hz | ${r.residu.toFixed(1)}`);
  if (process.env.DETAIL) console.log('   bandes', r.ecarts.join(' '), 'décalage', r.lag, 'temps', r.t.map(Math.round));
}
moteur.stdout.removeAllListeners("data");
moteur.kill();
await navigateur.close();
serveur.close();

