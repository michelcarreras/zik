/* Essai de l'hébergement : app/ servi en fichiers relatifs dans une iframe sandbox, avec CSP.
   node tests/I-sandbox.js [dossier servi, app par défaut] */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const APP = path.resolve(__dirname, '..', process.argv[2] || 'app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.css': 'text/css', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

let HOST = '';
const csp = () => [`default-src 'self' ${HOST}`, `script-src 'self' 'unsafe-inline' blob: https://cdnjs.cloudflare.com ${HOST}`,
  `style-src 'self' 'unsafe-inline' ${HOST}`, `connect-src ${HOST}`, 'media-src data: blob:', 'img-src data: blob:'].join('; ');

const files = http.createServer((req, res) => {
  const f = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0])));
  fs.readFile(f, (err, data) => {
    if (err) { res.writeHead(404, { 'access-control-allow-origin': '*' }); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'access-control-allow-origin': '*', 'content-security-policy': csp() });
    res.end(data);
  });
});
const host = http.createServer((req, res) => {
  const same = req.url.includes('same'), w = req.url.includes('phone') ? 360 : 1200;
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(`<!doctype html><body style="margin:0"><iframe allow="autoplay" sandbox="allow-scripts allow-downloads${same ? ' allow-same-origin' : ''}" src="${HOST}/index.html" style="width:${w}px;height:800px;border:0"></iframe>`);
});
const listen = (s) => new Promise((ok) => s.listen(0, '127.0.0.1', () => ok('http://127.0.0.1:' + s.address().port)));

/* Dans la page : moteur accessible, capacité « downloads » simulée, violations CSP notées. */
function hooks(withDownloads) {
  window.__saved = []; window.__csp = [];
  document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
  window.claude = {
    use: async (name) => (name === 'downloads' && withDownloads
      ? { save: async ({ filename, data }) => {
          // liste des extensions admises par la capacité réelle (extrait)
          if (!/\.(txt|json|md|csv|zip|mp3|m4a|pdf|svg|html)$/.test(filename)) throw { code: 'rejected_extension' };
          window.__saved.push({ filename, size: data.size, head: await data.slice(0, 2).text(), bytes: Array.from(new Uint8Array(await data.arrayBuffer())) });
        } }
      : null)
  };
  let Real;
  window.Zik = window.Zik || {};
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, get: () => Real && class extends Real { constructor(...a) { super(...a); window.__eng = this; } }, set: (v) => { Real = v; } });
}

async function scenario(browser, hostUrl, { same, downloads }) {
  const name = (same ? 'allow-same-origin' : 'origine opaque') + (downloads ? '' : ', sans downloads');
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await ctx.addInitScript(hooks, downloads);
  await ctx.addInitScript(() => { try { localStorage.setItem('zik.avance', '1'); } catch (e) { /* stockage refusé */ } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('dialog', (d) => { errors.push('dialogue natif ' + d.type()); d.dismiss(); });
  await page.goto(hostUrl + (same ? '/same' : '/'));
  const frame = await (await page.waitForSelector('iframe')).contentFrame();
  const results = {};
  const step = async (label, fn) => {
    try { const r = await fn(); results[label] = r === undefined ? true : r; }
    catch (e) { results[label] = false; errors.push(label + ' : ' + String(e.message || e).split('\n')[0]); }
  };
  /* le vumètre est en crête : on garde le maximum sur une petite durée */
  const level = () => frame.evaluate(async () => {
    let m = 0;
    for (let i = 0; i < 40; i++) { await new Promise((ok) => setTimeout(ok, 50)); const e = window.__eng; m = Math.max(m, e.meter().peak, ...e.scope(new Float32Array(1024)).map(Math.abs)); }
    return +m.toFixed(3);
  });
  const need = (v, what) => { if (!v) throw new Error(what); return v; };

  await step('origine', () => frame.evaluate(() => window.origin));
  await step('rendu', async () => { await frame.waitForSelector('#tablist [role=tab]', { timeout: 8000 }); return frame.evaluate(() => document.querySelectorAll('#tablist [role=tab]').length + ' onglets'); });
  await step('stockage', () => frame.evaluate(() => { try { localStorage.getItem('x'); return 'disponible'; } catch (e) { return 'refusé'; } }));
  await step('lecture', async () => {
    await frame.click('#play');
    await frame.waitForFunction(() => window.__eng && window.__eng.playing, null, { timeout: 15000 });
    return need(await level(), 'vumètre muet');
  });
  await step('worklets et sons', () => frame.evaluate(() => {
    const e = window.__eng;
    if (!e.graph || e.missing.length || !e.manifest.kits.length) throw new Error('manquants : ' + e.missing.join(', '));
    return e.manifest.kits.length + ' kits, ' + e.manifest.instruments.length + ' instruments, ' + e._buf.size + ' sons décodés';
  }));
  await step('arrêt', async () => { await frame.click('#play'); await page.waitForTimeout(2500); });
  await step('export WAV', async () => {
    await frame.click('#export'); await frame.check('#exppat');
    await frame.click('#expwav');
    if (downloads) {
      await frame.waitForFunction(() => window.__saved.length, null, { timeout: 90000 });
      const s = await frame.evaluate(() => window.__saved[0]);
      need(s.head === 'PK' && s.size > 100000, 'zip invalide');
      // l'archive doit se rouvrir (CRC vérifié) et contenir un WAV
      const tmp = path.join(require('os').tmpdir(), 'zik-export.zip');
      fs.writeFileSync(tmp, Buffer.from(s.bytes));
      const out = require('child_process').execFileSync('python3', ['-I', '-c', 'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None\nn=z.namelist()[0]; print(n, z.read(n)[:4].decode())', tmp]).toString().trim();
      fs.unlinkSync(tmp);
      need(/\.wav RIFF$/.test(out), 'WAV absent : ' + out);
      await frame.click('#expjson'); await frame.click('#expmidi');
      await frame.waitForFunction(() => window.__saved.length >= 3, null, { timeout: 10000 });
      return await frame.evaluate(() => window.__saved.map((x) => x.filename).join(', '));
    }
    await frame.waitForFunction(() => /n.est pas disponible/.test(document.body.textContent), null, { timeout: 90000 });
    return 'message « pas disponible »';
  });
  await step('projet et réglages', async () => {
    if (await frame.locator('#expdlg').count()) await frame.click('#expdlg .dlg-head .btn');
    await frame.click('#pmore');
    await frame.click('#nm-save');
    await frame.fill('#saveasname', 'essai');
    await frame.click('#saveasok');
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await frame.evaluate(() => { try { Zik.state.saveAs('a', Zik.state.create()); } catch (e) { if (!/Enregistrement impossible/.test(e.message)) throw e; } Zik.state.listSaved(); Zik.state.load(); });
    await frame.evaluate(async () => { const s = await Zik.library.add(new Blob([await (await fetch('samples/' + window.__eng.manifest.irs[0].file)).arrayBuffer()]), { name: 'essai', kind: 'hit' }); await Zik.library.list(); await Zik.library.remove(s.id); });
  });
  const tab = async (name_) => { await frame.click(`#tablist [role=tab]:text-is("${name_}")`); await page.waitForTimeout(600); };
  await step('mode avancé', async () => {
    if (await frame.getAttribute('#advanced', 'aria-checked') === 'true') return 'déjà actif';
    await frame.click('#advanced');
    await frame.click('dialog[open] .btn.accent');
  });
  await step('mentions légales et contact sans PHP', async () => {
    await frame.click('#lk-legal');
    need(/Michel Carreras/.test(await frame.locator('dialog[open]').innerText()), 'mentions absentes');
    await page.keyboard.press('Escape');
    await frame.click('#lk-contact');
    await frame.waitForSelector('#contactbox a[href="https://zik.tarkalys.com"]');
    await frame.click('dialog[open] .dlg-head .btn');
  });
  await step('onglet Sons', () => tab('Sons'));
  await step('onglet Synthé', async () => {
    await tab('Synthé');
    await frame.click('.mo-hold');
    await page.waitForTimeout(300);
    const v = await level();
    await frame.click('.mo-hold');
    return need(v > 0.005 && v, 'synthé muet ' + v);
  });
  await step('onglet Découpe', async () => { await tab('Découpe'); return need(await frame.locator('[class^="sl-"]').count(), 'vide'); });
  await step('onglet Code', async () => { await tab('Code'); return need(await frame.locator('textarea:visible').count(), 'vide'); });
  await step('Strudel sans unsafe-eval', async () => {
    await frame.click('[data-lang=strudel]');
    await frame.selectOption('select[aria-label="Charger un exemple Strudel"]', 'acid');
    await frame.click('.co-lang:not([hidden]) .co-apply');
    await frame.waitForFunction(() => window.__eng.playing && /joue ce texte/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent), null, { timeout: 30000 });
    await frame.click('.st-solo .btn:nth-child(2)');
    const v = need(await level(), 'Strudel muet');
    need(v > 0.05, 'Strudel trop faible ' + v);
    // l'export reprend Strudel
    await tab('Groovebox');
    const before = await frame.evaluate(() => window.__saved.length);
    await frame.click('#export'); await frame.check('#exppat');
    await frame.click('#expwav');
    await frame.waitForFunction(() => /Strudel est inclus|n.est pas disponible/.test(document.querySelector('#expmsg').textContent), null, { timeout: 90000 });
    if (downloads) {
      const n = await frame.evaluate(() => window.__saved.length);
      await frame.click('#expmp3');
      await frame.waitForFunction((k) => window.__saved.length > k && /Strudel est inclus dans le MP3/.test(document.querySelector('#expmsg').textContent), n, { timeout: 90000 });
      need(await frame.evaluate((k) => /\.mp3$/.test(window.__saved[k].filename) && window.__saved[k].head === 'ID', n), 'MP3 non enregistré');
    }
    await frame.click('#expdlg .dlg-head .btn');
    await tab('Code');
    await frame.click('.st-stop');
    await frame.click('[data-lang=zik]');
    await frame.click('#play');
    return v;
  });
  await step('onglet Partition', async () => {
    await tab('Partition');
    await frame.waitForSelector('.sc-sys svg .vf-stavenote', { timeout: 15000 });
    const fonts = await frame.evaluate(() => [...document.fonts].filter((f) => /Bravura/.test(f.family)).map((f) => f.status));
    need(fonts.includes('loaded'), 'police musicale non chargée : ' + fonts);
    const before = await frame.evaluate(() => window.__saved.length);
    if (downloads) {
      await frame.click('#sc-svg'); await frame.click('#sc-xml');
      await frame.waitForFunction((n) => window.__saved.length >= n + 2, before, { timeout: 15000 });
      return await frame.evaluate((n) => window.__saved.slice(n).map((x) => x.filename).join(', '), before);
    }
  });
  await step('CSP', async () => { const v = await frame.evaluate(() => window.__csp); return v.length ? [...new Set(v)] : 'aucune violation'; });
  await ctx.close();
  const ok = !errors.length && !Object.values(results).includes(false);
  console.log((ok ? 'OK   ' : 'ÉCHEC ') + name + '  ' + JSON.stringify(results));
  if (errors.length) console.log('  ', [...new Set(errors)].slice(0, 10));
  return ok;
}

function inventory() {
  let n = 0, size = 0; const bad = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { walk(f); continue; }
      n++; size += fs.statSync(f).size;
      if (!/\.(html|css|js|json|wav|mp3|woff2|txt)$/.test(e.name)) bad.push(path.relative(APP, f));
    }
  })(APP);
  console.log((bad.length ? 'ÉCHEC ' : 'OK   ') + 'fichiers : ' + n + ', ' + (size / 1048576).toFixed(2) + ' Mio' + (bad.length ? ', extensions refusées : ' + bad.join(', ') : ''));
  return !bad.length;
}

(async () => {
  HOST = await listen(files);
  const hostUrl = await listen(host);
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  let ok = inventory();
  for (const s of [{ same: false, downloads: true }, { same: true, downloads: true }, { same: false, downloads: false }]) ok = (await scenario(browser, hostUrl, s)) && ok;
  await browser.close();
  files.close(); host.close();
  process.exit(ok ? 0 : 1);
})();
