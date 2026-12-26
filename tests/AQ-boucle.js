/* Répéter un passage de la frise : bouton, tirer sur les numéros, moteur. node tests/AQ-boucle.js */
'use strict';
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('.cell[data-v]');
  await page.click('#introclose');
  /* motifs d'une mesure, huit blocs : les mesures sont les blocs */
  await page.evaluate(() => Zik.app.history.commit('test', p => { p.bpm = 180; for (const x of p.patterns) x.bars = 1; p.chain = [0, 1, 2, 3, 0, 1, 2, 3]; }));
  const marked = () => page.locator('.arr-ruler button.loop').evaluateAll(l => l.map(b => +b.dataset.bar).join());
  await page.locator('.arr-block').nth(2).click();
  await page.locator('.arr-block').nth(3).click({ modifiers: ['Shift'] });
  await page.click('#arrloop');
  check(await marked() === '2,3', 'les blocs choisis sont répétés', await marked());
  check(await page.evaluate(() => Zik.app.ui.mode) === 'song', 'l’écoute passe sur Morceau');
  await page.click('#play');
  await page.evaluate(() => { const E = Zik.app.engine; window.__bars = []; E.onTransport(ev => { if (ev.type === 'step' && ev.index % 4 === 0) window.__bars.push(E._barNow()); }); });
  await page.waitForTimeout(6000);
  const bars = await page.evaluate(() => window.__bars.map(Math.floor));
  check(bars.length > 8 && bars.every(b => b === 2 || b === 3) && bars.includes(2) && bars.includes(3), 'la lecture tourne entre les mesures 3 et 4', bars);
  await page.click('#arrloop');
  check(await marked() === '' && await page.evaluate(() => !Zik.app.engine.loopRange), 'Quitter la boucle');
  await page.click('#play');
  const a = await page.locator('.arr-ruler button').nth(4).boundingBox(), b = await page.locator('.arr-ruler button').nth(6).boundingBox();
  await page.mouse.move(a.x + 3, a.y + 8); await page.mouse.down(); await page.mouse.move(b.x + 6, b.y + 8, { steps: 4 }); await page.mouse.up();
  check(await marked() === '4,5,6' && await page.evaluate(() => !Zik.app.engine.playing), 'tirer sur les numéros : passage choisi, sans lancer la lecture', await marked());
  await page.locator('.arr-ruler button').nth(1).click();
  check(await marked() === '', 'cliquer hors du passage le quitte', await marked());
  await page.click('#play');
  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
