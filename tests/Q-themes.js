/* Thèmes de couleur : contraste, mémoire du choix, redessin des canevas. node tests/Q-themes.js [captures] [dossier app] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-Q');
const APP = process.argv[3] || path.join(__dirname, '..', 'app');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const serve = () => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', server }));
});
const SKINS = ['acier', 'nuit', 'sable', 'foret', 'craie'], MODES = ['light', 'dark'];
const lum = hex => {
  const h = hex.trim().replace('#', ''), full = h.length === 3 ? [...h].map(c => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const PAIRS = [];
for (const bg of ['bg', 'panel', 'panel2', 'cell', 'cell-beat', 'tone']) PAIRS.push(['ink', bg], ['ink2', bg]);
PAIRS.push(['accent-ink', 'accent'], ['panel2', 'ink'], ['ok', 'panel'], ['ok', 'panel2']);

/* textes affichés dont le contraste avec leur fond réel est trop faible */
const sweep = () => {
  const rgb = s => (s.match(/[\d.]+/g) || []).map(Number);
  const lum = c => c.slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4))).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const out = [];
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, canvas, .kbd, [disabled], .drow.muted, .note') || !el.offsetParent) continue;
    if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
    const cs = getComputedStyle(el);
    if (+cs.opacity < 1 || cs.visibility === 'hidden') continue;
    let bg = null;
    for (let e = el; e && !bg; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length === 3 || c[3] === 1) bg = c; }
    if (!bg) bg = rgb(getComputedStyle(document.body).backgroundColor);
    const a = lum(rgb(cs.color)), b = lum(bg), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (r < 4.5) out.push([el.tagName, el.className, el.textContent.slice(0, 30), Math.round(r * 100) / 100]);
  }
  return out.slice(0, 8);
};

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  await ctx.addInitScript(() => { try { localStorage.setItem('zik.avance', '1'); } catch (e) { /* stockage refusé */ } });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url); await page.waitForTimeout(600);
  if (await page.locator('#introclose').count()) await page.click('#introclose');
  const shot = name => page.screenshot({ path: path.join(SHOTS, name + '.png') });
  const settings = async () => { await page.click('#settings'); await page.click('#set-tab-apparence'); await page.waitForSelector('#appearance'); };
  const close = () => page.evaluate(() => document.querySelectorAll('dialog').forEach(d => d.close()));
  const choose = async (skin, mode) => {
    await settings();
    await page.selectOption('#theme', mode);
    await page.click(`[data-skin-choice="${skin}"]`);
    await close();
  };
  const vars = () => page.evaluate(names => { const cs = getComputedStyle(document.documentElement); return Object.fromEntries(names.map(n => [n, cs.getPropertyValue('--' + n).trim()])); },
    [...new Set(PAIRS.flat())]);

  await settings();
  check(await page.locator('#appearance [data-skin-choice]').count() === 5, 'cinq thèmes dans la section Apparence');
  await shot('reglages');
  await close();

  const seen = new Set();
  for (const skin of SKINS) for (const mode of MODES) {
    await choose(skin, mode);
    const v = await vars();
    seen.add(JSON.stringify(v));
    const low = PAIRS.map(([a, b]) => [a, b, +ratio(v[a], v[b]).toFixed(2)]).filter(x => x[2] < 4.5);
    check(!low.length, skin + ' ' + mode + ' : contraste des variables', low);
    for (const tab of ['groovebox', 'sons', 'decoupe', 'synthe', 'code', 'partition']) {
      if (!await page.locator('#tabbtn-' + tab).count()) continue;
      await page.click('#tabbtn-' + tab);
      await page.waitForTimeout(250);
      const bad = await page.evaluate(sweep);
      if (bad.length) check(false, skin + ' ' + mode + ' : textes de ' + tab, bad);
    }
    await page.click('#tabbtn-groovebox');
    await shot(skin + '-' + mode);
  }
  check(seen.size === 10, 'dix variantes différentes', seen.size);

  /* mémoire du choix */
  await choose('sable', 'dark');
  await page.reload(); await page.waitForTimeout(600);
  check(await page.evaluate(() => document.documentElement.dataset.skin + ' ' + document.documentElement.dataset.shade) === 'sable dark', 'choix gardé après rechargement');

  /* comme l'appareil : suit le système */
  await choose('nuit', 'auto');
  const bgOf = async () => (await vars()).panel;
  const light = await bgOf();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.shade === 'dark');
  check(await bgOf() !== light, 'mode automatique');
  await page.emulateMedia({ colorScheme: 'light' });

  /* canevas de Découpe : le fond doit suivre */
  await page.click('#tabbtn-decoupe');
  const wav = path.join(os.tmpdir(), 'zik-q.wav');
  {
    const n = 44100, b = Buffer.alloc(44 + n * 2);
    b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 20) * 12000 * ((i % 11025) < 3000 ? 1 : 0.05)), 44 + i * 2);
    fs.writeFileSync(wav, b);
  }
  await page.locator('#view-decoupe input[type=file]').first().setInputFiles(wav);
  await page.waitForTimeout(1200);
  const corner = () => page.evaluate(() => { const c = document.querySelector('#view-decoupe canvas'); return [...c.getContext('2d').getImageData(c.width - 2, 2, 1, 1).data].join(); });
  const before = await corner();
  await choose('foret', 'dark');
  await page.waitForTimeout(400);
  const after = await corner();
  check(before !== after, 'onde redessinée au changement de thème', [before, after]);
  await shot('decoupe-foret-sombre');
  await page.click('#tabbtn-synthe');
  await page.waitForTimeout(500);
  await shot('synthe-foret-sombre');
  await page.locator('#view-synthe button:has-text("Courbes")').click();
  await page.waitForTimeout(500);
  await shot('courbes-foret-sombre');
  await page.click('#tabbtn-partition');
  await page.waitForTimeout(1500);
  await shot('partition-foret-sombre');
  await choose('craie', 'light');
  await page.click('#tabbtn-sons');
  await page.waitForTimeout(400);
  await shot('sons-craie');

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
  process.exit(fails ? 1 : 0);
})();
