/* Export MP3 : fichier décodable, durée et niveau du WAV, débits, titre, mode Léger, repli sans Worker,
   page hébergée (claude.ai simulé) et téléphone.  node tests/AD-mp3.js */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '..', 'app');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2' };
const serve = () => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', server }));
});
const TITLE = 'Été à Zürich';

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async (init, options) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ...options });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector('#export', { state: 'attached' });
    if (await page.locator('#introclose').isVisible()) await page.click('#introclose');
    if (!(options && options.isMobile)) await exp(page);
    return page;
  };
  const exp = async page => { await page.click('#export'); await page.check('#exppat'); };
  const download = async (page, id) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click(id)]);
    return { name: dl.suggestedFilename(), data: fs.readFileSync(await dl.path()) };
  };
  const decode = (page, data) => page.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const b = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(bytes.buffer);
    let sum = 0, peak = 0;
    for (let c = 0; c < b.numberOfChannels; c++) for (const x of b.getChannelData(c)) { sum += x * x; peak = Math.max(peak, Math.abs(x)); }
    return { channels: b.numberOfChannels, seconds: b.duration, rms: Math.sqrt(sum / (b.length * b.numberOfChannels)), energy: sum / b.numberOfChannels, peak };
  }, data.toString('base64'));
  /* première trame après l'étiquette : débit, fréquence, mode */
  const frame = data => {
    const at = data.slice(0, 3).toString() === 'ID3' ? 10 + data[6] * 2097152 + data[7] * 16384 + data[8] * 128 + data[9] : 0;
    const b = [data[at], data[at + 1], data[at + 2], data[at + 3]];
    return { sync: b[0] === 0xff && (b[1] & 0xfe) === 0xfa, kbps: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320][b[2] >> 4], rate: [44100, 48000, 32000][(b[2] >> 2) & 3], stereo: (b[3] >> 6) !== 3, at };
  };

  const page = await open();
  check(!await page.evaluate(() => !!window.zikLame), 'encodeur pas chargé au démarrage');
  await page.click('#expdlg .dlg-head .btn');
  await page.fill('#pname', TITLE); await page.press('#pname', 'Tab');
  await exp(page);
  check(await page.$eval('#expkbps', s => s.value) === '192', '192 kbit/s par défaut');
  const wav = await download(page, '#expwav'), w = await decode(page, wav.data);
  for (const kbps of [192, 128, 320]) {
    await page.selectOption('#expkbps', String(kbps));
    const mp3 = await download(page, '#expmp3'), m = await decode(page, mp3.data), f = frame(mp3.data);
    check(mp3.name.endsWith('.mp3') && f.sync && f.kbps === kbps && f.rate === 44100 && f.stereo, kbps + ' : MP3 stéréo 44,1 kHz', [mp3.name, f]);
    check(m.channels === 2 && m.seconds >= w.seconds && m.seconds - w.seconds < 0.08, kbps + ' : durée du WAV', [w.seconds, m.seconds]);
    check(w.rms > 0.01 && Math.abs(20 * Math.log10(Math.sqrt(m.energy / w.energy))) < 0.5 && m.peak < w.peak * 1.3, kbps + ' : niveau du WAV', [w, m]);
    check(Math.abs((mp3.data.length - f.at) / (kbps * 125 * m.seconds) - 1) < 0.03, kbps + ' : poids conforme au débit', mp3.data.length);
    if (kbps === 192) {
      const tag = mp3.data.slice(0, f.at);
      check(tag.slice(10, 14).toString() === 'TIT2' && tag.slice(23).toString('utf16le') === TITLE, 'titre en ID3', tag.toString('hex'));
    }
  }
  await page.reload(); await page.waitForSelector('#export'); await exp(page);
  check(await page.$eval('#expkbps', s => s.value) === '320', 'débit mémorisé');

  await page.check('#expsong');
  const ws = await decode(page, (await download(page, '#expwav')).data);
  const ms = await decode(page, (await download(page, '#expmp3')).data);
  check(ms.seconds >= ws.seconds && ms.seconds - ws.seconds < 0.08, 'morceau entier', [ws.seconds, ms.seconds]);
  await page.check('#exppat');
  await page.check('#expexact');
  const we = await decode(page, (await download(page, '#expwav')).data);
  const me = await decode(page, (await download(page, '#expmp3')).data);
  check(me.seconds >= we.seconds && me.seconds - we.seconds < 0.08 && /prenez le WAV/.test(await page.textContent('#expmsg')), 'boucle : même durée et mise en garde', [we.seconds, me.seconds]);
  await page.context().close();

  /* mode Léger : l'export reste à 44,1 kHz ; sans Worker, l'encodage se fait dans la page */
  const light = await open(() => { localStorage.setItem('zik.qualite', 'leger'); window.Worker = class { constructor() { throw new Error('pas de Worker'); } }; });
  const lm = await download(light, '#expmp3'), ld = await decode(light, lm.data);
  check(frame(lm.data).rate === 44100 && ld.rms > 0.01 && ld.seconds > 1, 'mode Léger sans Worker : MP3 pleine qualité', ld);
  await light.context().close();

  const hosted = await open(() => {
    window.__saved = [];
    window.claude = { use: async name => (name === 'downloads' ? { save: async ({ filename, data }) => {
      if (!/\.(txt|json|md|csv|zip|mp3|m4a|pdf|svg|html)$/.test(filename)) throw { code: 'rejected_extension' };
      window.__saved.push({ filename, head: await data.slice(0, 3).text(), size: data.size });
    } } : null) };
  });
  await hosted.click('#expmp3');
  await hosted.waitForFunction(() => window.__saved.length === 1);
  const saved = await hosted.evaluate(() => window.__saved[0]);
  check(saved.filename.endsWith('.mp3') && saved.head === 'ID3' && saved.size > 10000, 'page hébergée : .mp3 accepté', saved);
  await hosted.context().close();

  const phone = await open(null, { viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });
  await phone.tap('#menubtn');
  await phone.tap('#export');
  await phone.check('#exppat');
  await phone.locator('#expmp3').scrollIntoViewIfNeeded();
  const box = await phone.locator('#expmp3').boundingBox();
  check(await phone.locator('#expmp3').isVisible() && box.x >= 0 && box.x + box.width <= 360 && await phone.evaluate(() => document.documentElement.scrollWidth) <= 360, 'téléphone : Exporter dans le menu', box);
  const pm = await download(phone, '#expmp3');
  check(pm.name.endsWith('.mp3') && frame(pm.data).sync, 'téléphone : export MP3');

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
  process.exit(fails ? 1 : 0);
})();
