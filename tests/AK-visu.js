/* Visualisation : ouverte par le vumètre, barres et formes MilkDrop sous la CSP du site, son pendant la lecture,
   repli sur les barres, téléphone.  node tests/AK-visu.js  (CAPTURES=dossier pour des images) */
'use strict';
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '..', 'app');
const CSP = /Content-Security-Policy "([^"]+)"/.exec(fs.readFileSync(path.join(__dirname, '..', 'deploy', '.htaccess'), 'utf8'))[1];
const SHOTS = process.env.CAPTURES;
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.woff2': 'font/woff2' };
const asked = [];
const serve = () => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    const rel = path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html');
    const file = path.join(APP, rel);
    asked.push(rel);
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Security-Policy': CSP });
    res.end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', server }));
});

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const errors = [];
  const open = async options => {
    const ctx = await browser.newContext(options || { viewport: { width: 1440, height: 800 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(60000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.addInitScript(() => document.addEventListener('securitypolicyviolation', e => console.error('CSP ' + e.violatedDirective + ' ' + e.blockedURI)));
    await page.goto(url);
    await page.waitForSelector('#export', { state: 'attached' });
    if (await page.locator('#introclose').isVisible()) await page.click('#introclose');
    return page;
  };
  const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  /* part des pixels qui ne sont pas de la couleur du coin */
  const painted = (page, sel) => page.evaluate(sel => new Promise(res => requestAnimationFrame(() => {
    const c = document.querySelector(sel), s = document.createElement('canvas'); s.width = 64; s.height = 48;
    const g = s.getContext('2d'); g.drawImage(c, 0, 0, 64, 48);
    const d = g.getImageData(0, 0, 64, 48).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 3] - d[3]) > 20) n++;
    res(n / (64 * 48));
  })), sel);

  let page = await open();
  check(!asked.some(f => f.includes('butterchurn')), 'rien n’est chargé tant qu’on n’ouvre pas');
  await page.click('#play');
  await page.waitForTimeout(800);
  await page.evaluate(() => { window.__late = Zik.app.engine.late || 0; });
  await page.click('#visubtn');
  check(await page.locator('#visu').isVisible(), 'un clic sur le vumètre ouvre la visualisation');
  await page.evaluate(() => { document.getElementById('visu').dataset.sansrepli = '1'; });  // pas de carte graphique ici
  await page.waitForFunction(() => document.querySelector('.visu-titre').textContent, null, { timeout: 60000 });
  await page.waitForTimeout(3000);
  check(await page.evaluate(() => Zik.visu.mode) === 'formes', 'les formes par défaut sur ordinateur');
  await shot(page, 'formes');
  const total = await page.evaluate(() => Zik.visu.list.length);
  check(total === 39, 'sur ordinateur, les 12 effets et les 27 MilkDrop', total);
  const seen = new Set(), dark = [];
  for (let i = 0; i < total; i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(2500);
    const name = await page.locator('.visu-titre').textContent();
    seen.add(name);
    const data = await page.locator('.visu-image').screenshot();
    if (data.length < 6000) dark.push(name);
    await shot(page, 'visuel-' + i);
  }
  check(seen.size === total && !dark.length, 'les ' + total + ' visuels se dessinent sous la CSP', dark);
  check(await page.evaluate(() => Zik.app.engine.minHorizon) > 0.3, 'le son est programmé plus loin d’avance pendant les formes');
  check(await page.evaluate(() => Zik.app.engine.playing), 'la lecture continue');
  console.log('      notes en retard pendant le tour des visuels, dessinés sans carte graphique : ' + await page.evaluate(() => (Zik.app.engine.late || 0) - window.__late));
  check(await page.evaluate(() => document.querySelector('main').inert), 'la page cachée ne prend pas le focus');

  /* la liste, ouverte par le nom, et la rotation au choix */
  await page.click('.visu-titre');
  check(await page.locator('.visu-liste button').count() === total, 'le nom ouvre la liste');
  await shot(page, 'liste');
  await page.locator('.visu-liste button', { hasText: 'Tunnel' }).click();
  check(await page.locator('.visu-titre').textContent() === 'Tunnel' && !await page.locator('.visu-liste').isVisible(), 'on choisit dans la liste');
  await page.click('.visu-titre'); await page.keyboard.press('Escape');
  check(await page.locator('#visu').isVisible() && !await page.locator('.visu-liste').isVisible(), 'Échap ferme d’abord la liste');
  await page.click('.visu-auto');
  check(await page.evaluate(() => localStorage.getItem('zik.visu.auto')) === '0', 'rotation auto coupée et retenue');
  await page.click('[data-visu="barres"]');
  await page.waitForTimeout(600);
  check(await painted(page, '.visu-barres') > 0.05, 'les barres bougent avec le son');
  check(await page.evaluate(() => Zik.app.engine.minHorizon) === 0, 'barres : programmation normale');
  await shot(page, 'barres');
  await page.keyboard.press('Space');
  check(!await page.evaluate(() => Zik.app.engine.playing), 'Espace arrête toujours la lecture');
  await page.keyboard.press('Escape');
  check(!await page.locator('#visu').isVisible() && !await page.evaluate(() => document.querySelector('main').inert), 'Échap ferme');
  await page.click('#visubtn'); await page.click('#visubtn');
  check(!await page.locator('#visu').isVisible(), 'un second clic sur le vumètre ferme');
  check(await page.evaluate(() => localStorage.getItem('zik.visu')) === 'barres', 'le choix est retenu');
  await page.context().close();

  /* repli : une image qui peine (dessin ralenti exprès) revient seule aux barres, et le son reste à l'heure */
  page = await open();
  await page.evaluate(() => {
    const P = WebGL2RenderingContext.prototype, draw = P.drawElements;
    let last = 0;
    P.drawElements = function (...a) { const t = performance.now(); if (t - last > 20) { while (performance.now() - t < 90) ; last = performance.now(); } return draw.apply(this, a); };
  });
  await page.click('#play');
  await page.click('#visubtn');
  const t0 = Date.now();
  const fell = await page.waitForFunction(() => Zik.visu.mode === 'barres', null, { timeout: 30000 }).then(() => true, () => false);
  check(fell, 'image qui peine : retour aux barres', await page.locator('.visu-note').textContent());
  console.log('      retour aux barres après ' + Math.round((Date.now() - t0) / 100) / 10 + ' s : ' + await page.locator('.visu-note').textContent());
  await page.waitForTimeout(1000);
  const before = await page.evaluate(() => Zik.app.engine.late || 0);
  await page.waitForTimeout(5000);
  check(await page.evaluate(() => Zik.app.engine.late || 0) === before, 'barres : aucune note en retard');
  check(await page.evaluate(() => localStorage.getItem('zik.visu')) === null, 'un repli n’est pas retenu comme un choix');
  await page.context().close();

  page = await open({ viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce' });
  await page.click('#visubtn');
  check(await page.evaluate(() => Zik.visu.mode) === 'barres', 'animations réduites : barres par défaut');
  await page.context().close();

  page = await open({ ...devices['Pixel 7'] });
  check(!await page.locator('#visubtn').isVisible(), 'téléphone : pas de vumètre');
  await page.click('#menubtn');
  await page.click('#visuword');
  await page.waitForFunction(() => Zik.visu.open);
  check(await page.evaluate(() => Zik.visu.mode) === 'barres', 'téléphone : barres par défaut');
  await page.waitForTimeout(500);
  await shot(page, 'telephone');
  await page.click('#visuclose');
  check(!await page.locator('#visu').isVisible(), 'téléphone : Fermer');
  await page.context().close();

  check(!errors.length, 'aucune erreur ni violation de la CSP', errors.slice(0, 5));
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'tout passe');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
