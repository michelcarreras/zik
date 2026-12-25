/* Vues de la Groovebox (sous-liste de l'onglet) : node tests/AF-vues.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AF');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

const PANELS = { gen: '.gen', motif: '[aria-label="Motifs"]', frise: '.arr', batterie: '#drums', notes: '.melo', son: '.sound', console: '[aria-label="Console"]', direct: '[aria-label="Jeu en direct"]', exporter: '[aria-label="Export"]' };
const VIEWS = {
  tout: Object.keys(PANELS), rythme: ['motif', 'batterie'], melodie: ['motif', 'notes', 'son'],
  morceau: ['motif', 'frise'], mixage: ['motif', 'console', 'direct', 'exporter']
};

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async opts => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector('.cell[data-v]');
    await page.click('#introclose');
    return page;
  };
  const page = await open({ viewport: { width: 1280, height: 720 } });
  const shown = async () => { const out = []; for (const [k, s] of Object.entries(PANELS)) if (await page.isVisible('#view-groovebox ' + s)) out.push(k); return out; };
  const go = id => page.click('.gview[data-gview="' + id + '"]');
  const project = () => page.evaluate(() => JSON.stringify(Zik.app.history.get().patterns));
  const top = () => page.evaluate(() => document.querySelector('#view-groovebox').getBoundingClientRect().top + scrollY);

  check(!await page.isVisible('#gviews'), 'à l’ouverture, sous-liste fermée');
  const y = await top();
  await page.click('#tabbtn-groovebox');
  check(await page.isVisible('#gviews') && await page.getAttribute('#tabbtn-groovebox', 'aria-expanded') === 'true', 'clic sur « Groovebox » : sous-liste ouverte');
  check(await top() === y, 'aucune ligne en plus en haut');
  await page.click('#tabbtn-groovebox');
  check(!await page.isVisible('#gviews'), 'second clic : refermée');
  await page.click('#tabbtn-sons');
  check(!await page.isVisible('#gviews'), 'autre onglet : cachée');
  await page.click('#tabbtn-groovebox');
  check(await page.isVisible('#gviews'), 'retour sur la Groovebox : ouverte');

  for (const w of [1280, 1440]) {
    await page.setViewportSize({ width: w, height: w === 1280 ? 720 : 900 });
    for (const [id, list] of Object.entries(VIEWS)) {
      await go(id);
      await page.waitForTimeout(250);
      const got = await shown();
      check(got.join() === list.join(), w + ' ' + id + ' : bons panneaux', got);
      check(await page.getAttribute('.gview[aria-current]', 'data-gview') === id && await page.locator('.gview[aria-current]').count() === 1, w + ' ' + id + ' : état courant marqué');
      check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), w + ' ' + id + ' : rien ne déborde');
      await page.screenshot({ path: path.join(SHOTS, id + '-' + w + '.png'), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });

  /* la colonne : rien ne se chevauche, mode avancé compris */
  const column = () => page.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    return [r('#tablist').bottom, r('#importbtn').top, r('#importbtn').bottom, r('#share').top, r('#share').bottom, r('.foot').top];
  });
  const stacked = a => a[0] <= a[1] && a[2] <= a[3] && a[4] <= a[5] + 1;
  await go('tout');
  let c = await column(); check(stacked(c), '1280×720 : colonne sans chevauchement', c);
  await page.evaluate(() => scrollTo(0, 600)); await page.waitForTimeout(150);
  c = await column(); check(stacked(c), 'après défilement aussi', c);

  /* au clavier */
  await page.evaluate(() => scrollTo(0, 0));
  await page.focus('.gview[data-gview="melodie"]'); await page.keyboard.press('Enter');
  check((await shown()).join() === VIEWS.melodie.join(), 'au clavier : Entrée change de vue');
  check(await page.evaluate(() => document.querySelector('.rollbox').scrollTop > 0 || document.querySelector('.rollbox').scrollHeight <= document.querySelector('.rollbox').clientHeight), 'le piano-roll montre les notes');

  /* rien d'invisible n'est modifié */
  await go('rythme');
  await page.click('.cell[data-v="kick"][data-c="0"]', { modifiers: ['Shift'] });
  check(await page.isVisible('#boxbar'), 'une sélection de cases');
  await go('mixage');
  let before = await project();
  await page.keyboard.press('Delete');
  check(await project() === before, 'Suppr ne vide pas des cases cachées');
  await go('melodie');
  await page.evaluate(() => Zik.app.history.commit('essai', p => { p.patterns[0].bass[0] = { n: 36, v: 0.8, len: 2 }; }));
  await page.locator('#lane .note').first().click();
  await go('rythme');
  before = await project();
  await page.keyboard.press('Delete');
  check(await project() === before, 'Suppr n’efface pas une note cachée');
  await go('tout');
  check(!await page.isVisible('#boxbar') && await page.locator('#lane .note.sel').count() === 0, 'sélections oubliées');

  /* repli et vue : compatibles, et mémorisés */
  await go('rythme');
  await page.click('#drums .fold-btn');
  check(await page.isVisible('#drums .fold-title') && !await page.isVisible('#drums .cell >> nth=0'), 'panneau replié dans une vue');
  await page.click('#drums .fold-btn');
  check(await page.isVisible('#drums .cell >> nth=0'), 'puis rouvert');
  await go('mixage');
  await page.reload(); await page.waitForSelector('#tablist [role=tab]');
  check(await page.isVisible('#gviews') && (await shown()).join() === VIEWS.mixage.join(), 'vue mémorisée, sous-liste ouverte');
  check(await page.evaluate(() => JSON.parse(localStorage.getItem('zik.ui')).gview) === 'mixage', 'rangée dans zik.ui (sauvegarde complète)');
  await page.keyboard.press('?');
  check(/n’afficher que le rythme/.test(await page.locator('dialog[open]').innerText()), 'l’aide le dit');
  await page.keyboard.press('Escape');

  /* fenêtre étroite (sans écran tactile) */
  await page.setViewportSize({ width: 700, height: 800 });
  await page.waitForTimeout(200);
  check(await page.isVisible('#gviews') && await page.evaluate(() => document.querySelector('#gviews').getBoundingClientRect().bottom <= document.querySelector('.foot').getBoundingClientRect().top + 1), 'fenêtre étroite : au-dessus des liens');
  await page.screenshot({ path: path.join(SHOTS, 'etroit.png') });

  /* téléphone : rien ne change */
  const m = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await m.evaluate(() => localStorage.setItem('zik.ui', JSON.stringify({ gview: 'mixage' })));
  await m.reload(); await m.waitForSelector('.m-nav');
  check(!await m.isVisible('#gviews') && await m.isVisible('#drums') && await m.isVisible('#stepmode'), 'téléphone : ni sous-liste ni vue, bouton « Régler une case »');

  check(!errors.length, 'aucune erreur', errors.slice(0, 3));
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
