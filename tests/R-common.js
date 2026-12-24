/* Outils de tests/R-song.js : serveur d'une copie de app/, navigateur, rendu. */
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const FIX = path.join(__dirname, 'fixtures');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
function serve(app) {
  return new Promise(resolve => {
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
}
async function open(app = path.join(__dirname, '..', 'app'), viewport = { width: 1440, height: 900 }) {
  const { server, url } = await serve(app);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  await ctx.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  await ctx.addInitScript(() => { try { localStorage.setItem('zik.help', 'vu'); } catch (e) { /* rien */ } });
  await ctx.addInitScript(() => { try { localStorage.setItem('zik.avance', '1'); } catch (e) { /* stockage refusé */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.Zik && Zik.app);
  return { page, errors, url, close: async () => { await browser.close(); server.close(); } };
}
/* Rend un projet (texte JSON d'un fichier) ; renvoie [gauche, droite] en Float32Array. */
async function render(page, text, opts) {
  const b64 = await page.evaluate(async ({ text, opts }) => {
    const e = new Zik.Engine();
    const buf = await e.render(Zik.state.parse(text), opts);
    return [0, 1].map(c => {
      const u = new Uint8Array(buf.getChannelData(c).slice().buffer);
      let s = '';
      for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
      return btoa(s);
    });
  }, { text, opts });
  return b64.map(s => { const b = Buffer.from(s, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); });
}
/* Référence gardée dans le dépôt : stéréo entrelacée 16 bits à 22,05 kHz, compressée. */
function shrink([l, r]) {
  const n = l.length >> 1, out = new Int16Array(n * 2);
  for (let i = 0; i < n; i++) for (const [c, d] of [[0, l], [1, r]]) out[i * 2 + c] = Math.max(-32768, Math.min(32767, Math.round((d[2 * i] + d[2 * i + 1]) * 16384)));
  return out;
}
const save = (name, pcm) => fs.writeFileSync(path.join(FIX, name), zlib.gzipSync(Buffer.from(pcm.buffer), { level: 9 }));
const load = name => { const b = zlib.gunzipSync(fs.readFileSync(path.join(FIX, name))); return new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
/* écart en dB par rapport à la référence */
function residual(ref, x) {
  let e = 0, s = 1e-20;
  const n = Math.max(ref.length, x.length);
  for (let i = 0; i < n; i++) { const a = ref[i] || 0, d = (x[i] || 0) - a; e += d * d; s += a * a; }
  return 10 * Math.log10(e / s + 1e-20);
}
module.exports = { open, render, shrink, save, load, residual, FIX };
