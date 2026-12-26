/* Plusieurs notes à la fois : choisir, déplacer, copier, coller, vider. node tests/AP-notes.js */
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
  /* trois notes de basse aux pas 0, 4 et 8 de A ; B vide */
  await page.evaluate(() => Zik.app.history.commit('test', p => {
    p.root = 9; p.scale = 'minor';
    p.patterns[0].bass.fill(null); p.patterns[1].bass.fill(null); p.patterns[1].lead.fill(null);
    for (const s of [0, 4, 8]) p.patterns[0].bass[s] = { n: 45, v: 0.8, len: 2, slide: false };
    p.patterns[0].mods = { bass: { 4: { p: 0.5 } } };
  }));
  const bass = slot => page.evaluate(s => Zik.app.history.get().patterns[s].bass.slice(0, 16).map((e, i) => e && i + ':' + e.n).filter(Boolean).join(' '), slot);
  const sel = () => page.locator('.lane .note.sel').count();
  const lane = async () => { await page.locator('.lane').scrollIntoViewIfNeeded(); return page.locator('.lane').boundingBox(); };
  const note = s => page.locator('.lane .note[data-s="' + s + '"]');

  await note(0).scrollIntoViewIfNeeded();
  const a = await note(0).boundingBox(), c = await note(8).boundingBox(), b = await lane();
  await page.keyboard.down('Shift');
  await page.mouse.move(a.x + 1, a.y - 12); await page.mouse.down();
  await page.mouse.move(c.x + c.width + 2, c.y + c.height + 4, { steps: 4 }); await page.mouse.up();
  await page.keyboard.up('Shift');
  check(await sel() === 3 && await page.isVisible('#notebar'), 'Maj + glisser : trois notes choisies', await sel());
  await page.keyboard.press('ArrowRight');
  check(await bass(0) === '1:45 5:45 9:45' && await sel() === 3, 'flèche droite : d’un pas', await bass(0));
  check(await page.evaluate(() => JSON.stringify(Zik.app.history.get().patterns[0].mods.bass)) === '{"5":{"p":0.5}}', 'les détails du pas suivent');
  await page.keyboard.press('ArrowUp');
  check(await bass(0) === '1:47 5:47 9:47', 'flèche haut : d’une note de la gamme', await bass(0));
  await page.keyboard.press('ArrowDown');
  await note(5).scrollIntoViewIfNeeded();
  const m = await note(5).boundingBox(), w = (await lane()).width / 16;
  await page.mouse.move(m.x + 4, m.y + m.height / 2); await page.mouse.down();
  await page.mouse.move(m.x + 4 + 2 * w, m.y + m.height / 2, { steps: 4 }); await page.mouse.up();
  check(await bass(0) === '3:45 7:45 11:45', 'glisser une note du groupe : tout suit', await bass(0));
  await page.keyboard.press('Control+z');
  check(await bass(0) === '1:45 5:45 9:45', 'un seul Annuler', await bass(0));
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+c');
  await page.click('[aria-label="Motifs"] .slots button >> nth=1');
  await page.click('#npaste');
  check(await bass(1) === '1:45 5:45 9:45' && await bass(0) === '1:45 5:45 9:45', 'copier de A, coller dans B', await bass(1));
  await page.click('#nup');
  check(await bass(1) === '1:57 5:57 9:57', 'octave au-dessus', await bass(1));
  await page.click('.melo .seg [data-track="lead"]');
  await page.click('#npaste');
  check(await page.evaluate(() => Zik.app.history.get().patterns[1].lead.filter(Boolean).length) === 3, 'coller dans la mélodie');
  await page.locator('.lane').focus().catch(() => {});
  await page.click('#nclear');
  check(await page.evaluate(() => Zik.app.history.get().patterns[1].lead.filter(Boolean).length) === 0, 'Vider le groupe');
  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
