/* Téléphone (360 × 740, tactile) : node tests/AB-telephone.js [dossier des captures] [dossier app] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AB');
const APP = process.argv[3] || path.join(__dirname, '..', 'app');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.woff2': 'font/woff2' };
const serve = () => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', server }));
});

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('.m-nav');
  await page.tap('#introclose');
  const wide = () => page.evaluate(() => document.documentElement.scrollWidth);
  const cdp = await context.newCDPSession(page);
  /* un vrai doigt : contact, déplacements, lever */
  const swipe = async (sel, dx, dy) => {
    const b = await page.locator(sel).first().boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    await touch('touchStart', [{ x, y }]);
    for (let i = 1; i <= 12; i++) { await touch('touchMove', [{ x: x + dx * i / 12, y: y + dy * i / 12 }]); await page.waitForTimeout(16); }
    await touch('touchEnd', []);
    await page.waitForTimeout(500);
  };

  const cells = () => page.$$eval('#drums .drow.m-cur .cell', a => a.map(x => x.dataset.l || 0).join());
  check(await page.locator('#drums .drow[data-row]:visible').count() === 1, 'une seule voix de batterie à la fois');
  await page.tap('.m-pad[data-p="snare"]');
  check(await page.locator('#drums .drow.m-cur[data-row="snare"]').count() === 1, 'le pad choisit la voix');
  const before = await cells();
  await page.tap('.drow.m-cur .cell[data-c="1"]');
  const after = await cells();
  check(before !== after, 'toucher une case ajoute un coup');
  await swipe('.drow.m-cur .cell[data-c="1"]', 0, -200);
  const sc = await page.evaluate(() => [scrollY, document.documentElement.scrollHeight, innerHeight]);
  check(await cells() === after && sc[0] > 0, 'glisser sur un coup fait défiler sans le changer', [after, await cells(), sc]);
  await swipe('.drow.m-cur .cell[data-c="5"]', 120, 0);
  check(await cells() === after, 'glisser de côté ne peint rien');
  const lit = await page.locator('.drow.m-cur .cell[data-l]').first().boundingBox();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: lit.x + lit.width / 2, y: lit.y + lit.height / 2 }] });
  await page.waitForTimeout(800);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check(await page.locator('dialog[open]').count() === 1, 'appui long sur un coup : ses détails');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: path.join(SHOTS, 'batterie.png') });
  check(await wide() === 360, 'pas de débordement (batterie)', await wide());

  await page.tap('.m-nav [data-s="notes"]');
  const notes = () => page.$$eval('#lane .note', a => a.map(x => x.dataset.s + ':' + x.dataset.n).join());
  const n0 = await notes();
  await swipe('.rollbox', 0, -120);
  await swipe('.rollbox', -100, 0);
  check(await notes() === n0, 'glisser sur les notes ne pose et ne déplace rien');
  await page.tap('#lane', { position: { x: 30, y: await page.$eval('.rollbox', e => e.scrollTop + 20) } });
  await page.waitForTimeout(100);
  check(await notes() !== n0, 'toucher la grille pose une note');
  await page.screenshot({ path: path.join(SHOTS, 'notes.png') });

  for (const s of ['style', 'song', 'mix']) {
    await page.tap(`.m-nav [data-s="${s}"]`);
    check(await wide() === 360, 'pas de débordement (' + s + ')', await wide());
  }
  await page.tap('#menubtn');
  await page.locator('#mmenu #settings').waitFor();
  check(await page.locator('#mmenu #pname').isVisible(), 'le menu contient le nom du morceau et les réglages');
  await page.tap('#menubtn');
  for (const t of ['partition', 'sons', 'decoupe', 'synthe']) {
    await page.tap('#tabbtn-' + t);
    await page.waitForTimeout(700);
    check(await wide() === 360, 'pas de débordement (' + t + ')', await wide());
    await page.screenshot({ path: path.join(SHOTS, t + '.png') });
  }
  check(await page.locator('#tabbtn-code').isHidden(), 'onglet Code caché tant que le mode Avancé est coupé');

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(400);
  check(await page.evaluate(() => !document.documentElement.classList.contains('phone') && !document.querySelector('#mmenu, .m-nav, .m-pads') && !!document.querySelector('.top-end #settings')), 'sur grand écran tout revient à sa place');

  /* une fenêtre d'ordinateur étroite, sans écran tactile, ne passe pas en mode téléphone */
  const desk = await browser.newPage({ viewport: { width: 600, height: 800 } });
  desk.on('pageerror', e => errors.push(e.message));
  await desk.goto(url);
  await desk.waitForSelector('#drums');
  check(await desk.evaluate(() => !document.documentElement.classList.contains('phone') && !document.querySelector('.m-nav')), 'fenêtre étroite sur ordinateur inchangée');

  check(errors.length === 0, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
