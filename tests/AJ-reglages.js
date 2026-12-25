/* Réglages en onglets, ordre et visibilité des cadres : node tests/AJ-reglages.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AJ');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const TABS = ['sauvegarde', 'son', 'apparence', 'apropos'];
const DEFAULT = ['morceau', 'batterie', 'notes', 'console', 'direct'];

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async opts => {
    const page = await (await browser.newContext(opts)).newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector('.cell[data-v]', { state: 'attached' });
    if (await page.locator('#introclose').count()) await page.click('#introclose');
    return page;
  };
  const page = await open({ viewport: { width: 1280, height: 800 } });
  const shot = (n, p) => (p || page).screenshot({ path: path.join(SHOTS, n + '.png') });
  /* les cadres dans l'ordre de la page ; « - » devant un cadre masqué */
  const frames = (p) => (p || page).evaluate(() => Array.from(document.querySelector('#view-groovebox').children).map(el => {
    const id = el.matches('.arr') ? 'morceau' : el.matches('#drums') ? 'batterie' : el.matches('.melo-wrap') ? 'notes' : el.matches('[aria-label="Console"]') ? 'console' : el.matches('.fx-wrap') ? 'direct' : null;
    return id && (el.classList.contains('cadre-off') ? '-' : '') + id;
  }).filter(Boolean));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const settings = async (tab) => { await page.click('#settings'); if (tab) await page.click('#set-tab-' + tab); };
  const close = () => page.click('dialog .dlg-head .btn');
  const reload = async () => { await page.reload(); await page.waitForSelector('.cell[data-v]', { state: 'attached' }); };
  const selected = () => page.evaluate(() => Array.from(document.querySelectorAll('.set-tab[aria-selected="true"]'), b => b.id.slice(8)));
  const visiblePages = () => page.evaluate(() => Array.from(document.querySelectorAll('.set-page')).filter(e => !e.hidden).map(e => e.id.slice(4)));

  console.log('Onglets');
  await settings();
  check(await page.locator('.set-tabs [role="tab"]').count() === 4 && same(await selected(), ['sauvegarde']), 'quatre onglets, Sauvegarde d’abord');
  const where = { backupall: 'sauvegarde', qualite: 'son', midipanel: 'son', theme: 'apparence', cadres: 'apparence', credits: 'apropos' };
  check(same(await page.evaluate(w => Object.fromEntries(Object.keys(w).map(k => { const e = document.querySelector('#' + k); return [k, e && e.closest('.set-page').id.slice(4)]; })), where), where), 'chaque réglage dans son onglet');
  check(!await page.locator('#projects, #newproj, #dosave').count(), 'les morceaux ne sont plus en double');
  await page.focus('#set-tab-sauvegarde');
  await page.keyboard.press('ArrowRight');
  check(same(await selected(), ['son']) && same(await visiblePages(), ['son']) && await page.evaluate(() => document.activeElement.id) === 'set-tab-son', 'flèche droite');
  await page.keyboard.press('End'); check(same(await selected(), ['apropos']), 'Fin');
  await page.keyboard.press('ArrowRight'); check(same(await selected(), ['sauvegarde']), 'les flèches bouclent');
  await page.click('#set-tab-apparence');
  await close(); await settings();
  check(same(await selected(), ['apparence']), 'onglet retenu');
  await close(); await reload(); await settings();
  check(same(await selected(), ['apparence']), 'onglet retenu après rechargement');
  await shot('apparence');

  console.log('Ordre et masquage');
  check(same(await frames(), DEFAULT), 'ordre de départ', await frames());
  await page.focus('[data-cadre="batterie"] [data-move="-1"]');
  await page.keyboard.press('Enter');
  check(same(await frames(), ['batterie', 'morceau', 'notes', 'console', 'direct']), 'Monter au clavier', await frames());
  check(await page.evaluate(() => document.activeElement.closest('li').dataset.cadre) === 'batterie', 'le focus suit le cadre');
  await page.locator('[data-cadre="direct"] .cadre-name').scrollIntoViewIfNeeded();
  const from = await page.locator('[data-cadre="direct"] .cadre-name').boundingBox(), to = await page.locator('[data-cadre="batterie"]').boundingBox();
  await page.mouse.move(from.x + 5, from.y + from.height / 2); await page.mouse.down();
  await page.mouse.move(from.x + 5, to.y + 2, { steps: 8 }); await page.mouse.up();
  const moved = ['direct', 'batterie', 'morceau', 'notes', 'console'];
  check(same(await frames(), moved), 'glisser à la souris', await frames());
  await page.uncheck('[aria-label="Afficher : Batterie"]');
  await page.uncheck('[aria-label="Afficher : Notes et son"]');
  check(!await page.isVisible('#drums') && !await page.isVisible('.melo'), 'cadres masqués');
  await close();
  await shot('groovebox');
  await reload();
  check(same(await frames(), ['direct', '-batterie', 'morceau', '-notes', 'console']), 'gardé après rechargement', await frames());
  await page.click('#tabbtn-groovebox'); await page.click('.gview[data-gview="rythme"]');
  check(await page.isVisible('#cadresvides') && await page.isVisible('[aria-label="Motifs"]'), 'vue sans cadre : la barre Motif reste et une phrase l’explique');
  await page.click('.gview[data-gview="tout"]');
  const bass = () => page.evaluate(() => JSON.stringify(Zik.app.history.get().patterns));
  const before = await bass();
  await page.evaluate(() => { Zik.app.ui.kbd = true; });
  await page.keyboard.press('KeyA'); await page.keyboard.press('Delete');
  check(await bass() === before, 'un cadre masqué ne réagit pas aux raccourcis');
  await page.evaluate(() => { Zik.app.ui.kbd = false; });

  console.log('Sauvegarde complète, ajout d’un cadre, valeur corrompue');
  const kept = await page.evaluate(async () => {
    const r = await Zik.backup.collect(Zik.state.serialize(Zik.app.history.get()));
    const text = await r.blob.text();
    return [/zik\.cadres/.test(text), /zik\.reglages/.test(text)];
  });
  check(kept[0] && kept[1], 'ordre et onglet dans la sauvegarde complète', kept);
  await page.evaluate(() => localStorage.setItem('zik.cadres', JSON.stringify({ ordre: ['console', 'batterie'], masques: [] })));
  await reload();
  check(same(await frames(), ['morceau', 'console', 'direct', 'batterie', 'notes']), 'un cadre absent de l’ordre enregistré apparaît quand même', await frames());
  for (const bad of ['{{{', 'null', '"x"', '{"ordre":5,"masques":{}}', '{"ordre":["__proto__","zzz","direct","direct"],"masques":["<img>",null]}']) {
    await page.evaluate(v => { localStorage.setItem('zik.cadres', v); localStorage.setItem('zik.reglages', v); }, bad);
    await reload();
    const f = await frames();
    await settings();
    check(f.length === 5 && new Set(f).size === 5 && !f.some(x => x[0] === '-') && (await selected()).length === 1 && await page.locator('#cadres li').count() === 5, 'valeur corrompue : ' + bad, f);
    await close();
  }

  console.log('Remettre par défaut');
  await page.click('.arr > .fold-btn');
  await settings('apparence');
  await page.click('[data-cadre="console"] [data-move="-1"]');
  await page.uncheck('[aria-label="Afficher : Arrangement"]');
  await page.click('#defaultlayout');
  check(same(await frames(), DEFAULT) && !await page.locator('.panel.folded').count(), 'ordre, visibilité et panneaux de départ', await frames());
  check(await page.locator('#cadres input:checked').count() === 5 && same(await page.evaluate(() => Array.from(document.querySelectorAll('#cadres li'), l => l.dataset.cadre)), DEFAULT), 'la liste suit');
  await close();

  console.log('Cadre En direct');
  await page.locator('.fx-wrap').scrollIntoViewIfNeeded();
  const size = await page.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect();
    const holds = Array.from(document.querySelectorAll('.live .hold'), b => { const q = b.getBoundingClientRect(); return Math.round(q.top + q.height / 2); });
    return { slider: r('#dj').width, panel: r('[aria-label="Jeu en direct"]').width, main: r('#view-groovebox').width, rows: new Set(holds).size, side: r('.holds').left > r('#dj').right };
  });
  check(size.slider <= 401 && size.rows === 2 && size.side && size.panel < size.main - 100, 'compact : curseur court, huit boutons à côté sur deux lignes', size);
  await shot('direct');

  console.log('Téléphone');
  const phone = await open({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  await phone.tap('#menubtn'); await phone.tap('#settings');
  await phone.tap('#set-tab-apparence');
  await phone.locator('#defaultlayout').scrollIntoViewIfNeeded();
  await shot('telephone', phone);
  await phone.tap('[data-cadre="direct"] [data-move="-1"]');
  check(same(await frames(phone), ['morceau', 'batterie', 'notes', 'direct', 'console']), 'Monter au doigt', await frames(phone));
  const fit = await phone.evaluate(() => { const d = document.querySelector('dialog[open]'); return d.scrollWidth - d.clientWidth; });
  check(fit <= 0, 'rien ne déborde de la fenêtre', fit);

  check(!errors.length, 'aucune erreur dans la page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
