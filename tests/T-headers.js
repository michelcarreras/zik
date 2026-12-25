/* En-têtes de protection : dist/ servi avec ceux de deploy/.htaccess, tous les onglets, zéro violation CSP.
   python3 tools/pack.py && node tests/T-headers.js [adresse d'un Apache qui sert déjà dist/ avec ce .htaccess] */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

/* Les en-têtes sont lus dans le .htaccess : « Header [always] set Nom "valeur" », avec ou sans <FilesMatch>. */
function readHeaders() {
  const all = [];
  let match = null;
  for (const line of fs.readFileSync(path.join(ROOT, 'deploy', '.htaccess'), 'utf8').split('\n')) {
    const open = line.match(/^\s*<FilesMatch "(.+)">/), set = line.match(/^\s*Header (?:always )?set (\S+) "(.*)"\s*$/);
    if (open) match = new RegExp(open[1]);
    else if (/^\s*<\/FilesMatch>/.test(line)) match = null;
    else if (set) all.push({ match, name: set[1], value: set[2] });
    else if (/^\s*Header\b/.test(line)) throw new Error('ligne Header non comprise : ' + line);
  }
  return all;
}
const HEADERS = readHeaders();

function serve() {
  const server = http.createServer((req, res) => {
    let rel = path.normalize(decodeURIComponent(req.url.split('?')[0])).slice(1) || 'index.html';
    if (path.basename(rel).startsWith('.')) { res.writeHead(403); return res.end(); }
    fs.readFile(path.join(DIST, rel), (err, data) => {
      const head = { 'content-type': TYPES[path.extname(rel)] || 'application/octet-stream' };
      for (const h of HEADERS) if (!h.match || h.match.test(path.basename(rel))) head[h.name] = h.value;
      res.writeHead(err ? 404 : 200, head);
      res.end(err ? '' : data);
    });
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok({ server, url: 'http://127.0.0.1:' + server.address().port + '/' })));
}

function wavFile() {
  const n = 44100, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 20000 * (1 - (i % 11025) / 11025)), 44 + i * 2);
  const f = path.join(os.tmpdir(), 'zik-t-son.wav'); fs.writeFileSync(f, b); return f;
}

(async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.log('dist/ absent : lancer python3 tools/pack.py'); process.exit(1); }
  const own = process.argv[2] ? null : await serve();
  const url = process.argv[2] || own.url;
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--ignore-certificate-errors'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, ignoreHTTPSErrors: true });
  await ctx.grantPermissions(['microphone', 'midi'], { origin: new URL(url).origin });
  await ctx.addInitScript(() => {
    localStorage.setItem('zik.avance', '1');
    window.__csp = []; window.__workers = 0;
    document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
    const W = window.Worker;
    window.Worker = class extends W { constructor(...a) { super(...a); window.__workers++; this.addEventListener('error', e => window.__csp.push('worker en erreur ' + e.message)); } };
    let Real;
    window.Zik = window.Zik || {};
    Object.defineProperty(window.Zik, 'Engine', { configurable: true, get: () => Real && class extends Real { constructor(...a) { super(...a); window.__eng = this; } }, set: v => { Real = v; } });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const errors = [], outside = [];
  page.on('pageerror', e => errors.push('pageerror ' + e.message));
  page.on('console', m => { if (m.type() === 'error' || /Content Security Policy|Permissions.Policy/i.test(m.text())) errors.push(m.text()); });
  page.on('request', r => { const u = r.url(); if (!u.startsWith(url) && !/^(blob|data):/.test(u)) outside.push(u); });

  const res = await page.goto(url);
  const got = res.headers();
  for (const h of HEADERS.filter(x => !x.match)) check(got[h.name.toLowerCase()] === h.value, 'en-tête ' + h.name, got[h.name.toLowerCase()]);
  check(!/unsafe-eval|script-src[^;]*unsafe-inline/.test(got['content-security-policy'] || 'unsafe-eval'), 'ni unsafe-eval ni script en ligne');

  const step = async (label, fn) => {
    try { const r = await fn(); check(r !== false, label); }
    catch (e) { check(false, label, e.message.split('\n')[0]); }
  };
  const tab = async id => { await page.click('#tabbtn-' + id); await page.waitForTimeout(500); };
  const level = () => page.evaluate(async () => {
    let m = 0;
    for (let i = 0; i < 40; i++) { await new Promise(ok => setTimeout(ok, 50)); m = Math.max(m, window.__eng.meter().peak); }
    return m;
  });
  const download = async (click, ext) => {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 90000 }), click()]);
    const data = fs.readFileSync(await dl.path());
    if (!dl.suggestedFilename().endsWith(ext) || !data.length) throw new Error(dl.suggestedFilename() + ' ' + data.length);
    return data;
  };
  const closeDialogs = async () => { for (let i = 0; i < 4 && await page.locator('dialog[open]').count(); i++) await page.keyboard.press('Escape'); };

  await page.waitForSelector('#tablist [role=tab]');
  await page.waitForTimeout(500);
  if (await page.locator('#introclose').count()) await page.click('#introclose');

  await step('polices servies par le site', () => page.evaluate(async () => {
    await Promise.all(['400 13px Inter', '500 13px Inter', '600 13px Inter', '600 13px "Inter Tight"'].map(f => document.fonts.load(f, 'Aé œ Ł')));
    const f = [...document.fonts].filter(x => /Inter/.test(x.family));
    return f.filter(x => x.status === 'loaded').length === 8 && !f.some(x => x.status === 'error');
  }));
  await step('lecture : worklets et sons', async () => {
    await page.click('#play');
    await page.waitForFunction(() => window.__eng && window.__eng.playing);
    const v = await level();
    await page.click('#play');
    return v > 0.01 && page.evaluate(() => !!window.__eng.graph && !window.__eng.missing.length);
  });
  await step('AudioWorklet et Worker depuis une adresse blob:', () => page.evaluate(async () => {
    const make = code => URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const ac = new AudioContext();
    await ac.audioWorklet.addModule(make('registerProcessor("essai-t", class extends AudioWorkletProcessor { process() { return false; } })'));
    await ac.close();
    return new Promise(ok => { const w = new Worker(make('postMessage(1)')); w.onmessage = () => ok(true); w.onerror = () => ok(false); });
  }));
  await step('calage de durée dans un Worker', () => page.evaluate(async () => {
    const before = window.__workers;
    const out = await Zik.stretch.run([new Float32Array(44100).map((_, i) => Math.sin(i / 20))], 44100, { ratio: 1.2, mode: 'perc' });
    return out[0].length > 40000 && window.__workers >= before;
  }));
  await page.click('#export'); await page.check('#exppat');
  await step('export WAV', async () => (await download(() => page.click('#expwav'), '.wav')).slice(0, 4).toString() === 'RIFF');
  await step('export MP3 (encodeur et Worker chargés à la demande)', async () => {
    const before = await page.evaluate(() => window.__workers);
    const data = await download(() => page.click('#expmp3'), '.mp3');
    return data.slice(0, 3).toString() === 'ID3' && await page.evaluate(n => window.__workers > n, before);
  });
  await step('pistes séparées (.zip)', async () => (await download(() => page.click('#expstems'), '.zip')).slice(0, 2).toString() === 'PK');
  await step('export MIDI', async () => { await download(() => page.click('#expmidi'), '.mid'); });
  await step('projet .json', async () => { await download(() => page.click('#expjson'), '.json'); });
  await page.click('#expdlg .dlg-head .btn');
  await step('réglages, thème, clavier MIDI, sauvegarde complète', async () => {
    await page.click('#settings');
    await page.click('#set-tab-apparence'); await page.selectOption('#theme', 'dark');
    const midi = await page.evaluate(() => Zik.midi.connect ? Zik.midi.connect().then(() => true) : navigator.requestMIDIAccess().then(() => true, () => true));
    await page.click('#set-tab-sauvegarde');
    const zip = await download(() => page.click('#backupall'), '.zip');
    await closeDialogs();
    return midi && zip.slice(0, 2).toString() === 'PK';
  });
  await step('onglet Sons', () => tab('sons'));
  await step('onglet Découpe : import d’un fichier', async () => {
    await tab('decoupe');
    await page.locator('#view-decoupe input[type=file]').first().setInputFiles(wavFile());
    await page.waitForSelector('#view-decoupe .sl-wave:visible');
    await page.waitForTimeout(800);
  });
  await step('micro et enregistrement', async () => {
    await page.click('#view-decoupe button:text-is("Enregistrer au micro")');
    await page.waitForFunction(() => /Micro prêt/.test(document.querySelector('#view-decoupe').textContent));
    await page.click('#view-decoupe button:text-is("Démarrer")');
    await page.waitForTimeout(3500);
    await page.click('#view-decoupe button:text-is("Arrêter")');
    await page.waitForTimeout(800);
    await closeDialogs();
  });
  await step('onglet Synthé : câbles, façade, courbes, chaîne, carré', async () => {
    await tab('synthe');
    await page.click('.mo-hold'); await page.waitForTimeout(300);
    const v = await level();
    await page.click('.mo-hold');
    for (const name of ['Façade', 'Courbes', 'Chaîne', 'Carré']) { await page.locator('#view-synthe button:visible:text-is("' + name + '")').click(); await page.waitForTimeout(300); }
    return v > 0.005;
  });
  await step('onglet Code : langage Zik', async () => { await tab('code'); await page.locator('#view-code textarea:visible').first().waitFor(); await page.click('.co-lang:not([hidden]) .co-apply'); await page.waitForTimeout(500); });
  await step('Strudel : lecture et export', async () => {
    await page.click('[data-lang=strudel]');
    await page.selectOption('select[aria-label="Charger un exemple Strudel"]', 'acid');
    await page.click('.co-lang:not([hidden]) .co-apply');
    await page.waitForFunction(() => window.__eng.playing && /joue ce texte/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent));
    await page.click('.st-solo .btn:nth-child(2)');
    const v = await level();
    await tab('groovebox');
    await page.click('#export'); await page.check('#exppat');
    await download(() => page.click('#expwav'), '.wav');
    await page.click('#expdlg .dlg-head .btn');
    await tab('code'); await page.click('.st-stop'); await page.click('[data-lang=zik]');
    return v > 0.05;
  });
  await step('onglet Partition : gravure et exports', async () => {
    await tab('partition');
    await page.waitForSelector('.sc-sys svg .vf-stavenote');
    const music = await page.evaluate(() => [...document.fonts].some(f => /Bravura/.test(f.family) && f.status === 'loaded'));
    await download(() => page.click('#sc-svg'), '.svg');
    await download(() => page.click('#sc-xml'), '.musicxml');
    return music;
  });
  await page.waitForTimeout(500);
  const violations = await page.evaluate(() => window.__csp);
  check(!violations.length, 'aucune violation CSP', [...new Set(violations)]);
  check(!errors.length, 'aucune erreur dans la console', [...new Set(errors)].slice(0, 8));
  check(!outside.length, 'aucun appel hors du site', outside.slice(0, 5));
  /* contre-épreuve : un script en ligne doit être refusé, sinon les « zéro violation » ne prouvent rien */
  check(await page.evaluate(async () => {
    const s = document.createElement('script'); s.textContent = 'window.__inline = 1'; document.body.append(s);
    await new Promise(ok => setTimeout(ok, 200));
    return !window.__inline && window.__csp.length > 0;
  }), 'contre-épreuve : un script en ligne est bloqué');

  if (!own) {
    for (const d of ['js/', 'samples/', 'samples/packs/', 'fonts/', 'vendor/']) {
      const r = await ctx.request.get(url + d);
      check(r.status() === 403 && !/Index of/.test(await r.text()), 'pas de liste pour ' + d, r.status());
    }
    for (const [f, type] of [['js/ui.js', /javascript/], ['fonts/inter-latin-400-normal.woff2', /font\/woff2/]]) {
      const h = (await ctx.request.get(url + f)).headers();
      check(type.test(h['content-type']) && h['x-content-type-options'] === 'nosniff' && !!h['cache-control'], 'type et en-têtes de ' + f, h['content-type']);
    }
  }
  await browser.close();
  if (own) own.server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
