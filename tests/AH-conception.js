/* Style dans la barre Motif, parties près de leurs notes, kit au-dessus de la batterie, menu du nom du morceau,
   double-clic sur la frise : node tests/AH-conception.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AH');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch();
  const errors = [];
  const open = async opts => {
    const page = await (await browser.newContext(opts)).newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector('.cell[data-v]');
    await page.click('#introclose');
    return page;
  };
  const page = await open({ viewport: { width: 1280, height: 720 } });
  const P = x => page.evaluate('(() => { const p = Zik.app.history.get(); return ' + x + '; })()');
  const box = s => page.evaluate(s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top + scrollY, h: r.height, right: r.right }; }, s);
  const answer = text => page.click('dialog[open] button:text-is("' + text + '")');
  const saved = () => page.evaluate(() => Zik.state.listSaved().map(x => x.name));

  /* on entend les notes : nom à gauche (clic, Entrée, Espace), note choisie ; muet pendant la lecture pour la grille */
  await page.evaluate(() => { const E = Zik.app.engine, f = E.preview; window.__heard = []; E.preview = function (t, n, v, d) { window.__heard.push({ t, n: [].concat(n), v }); return f.call(this, t, n, v, d); }; });
  const heard = async (label, fn) => { await page.evaluate(() => { window.__heard = []; }); await fn(); let h = [];
    await page.waitForFunction(() => window.__heard.length > 0, null, { timeout: 8000 }).catch(() => {}); h = await page.evaluate(() => window.__heard);
    check(h.length === 1, label, h); return h[0]; };
  const name = page.locator('.keys-col button[tabindex="0"]');
  await heard('clic sur un nom de note', () => name.click());
  await name.focus();
  await heard('Entrée sur un nom de note', () => page.keyboard.press('Enter'));
  await heard('Espace sur un nom de note', () => page.keyboard.press('Space'));
  check(!await page.evaluate(() => Zik.app.engine.playing), 'Espace sur un nom ne lance pas la lecture');
  await page.keyboard.press('ArrowDown');
  await heard('flèche puis Entrée : la note voisine', () => page.keyboard.press('Enter'));
  const note = page.locator('.lane .note').first();
  await heard('clic sur une note', () => note.click());
  await page.waitForTimeout(600);
  await heard('nouveau clic sur la même note', () => note.click());

  /* mise en page à 1280 */
  check((await box('#top')).h < 60, 'en-tête sur une ligne à 1280');
  await page.setViewportSize({ width: 1265, height: 720 });
  check((await box('#top')).h < 60, 'même avec une barre de défilement');
  await page.setViewportSize({ width: 1280, height: 720 });
  check((await box('[aria-label="Motifs"]')).h < 60, 'barre Motif sur une ligne, style compris');
  check(!await page.locator('#view-groovebox .gen').count(), 'plus de bloc Générateur');
  const y = (await box('.cell[data-v="kick"]')).top;
  check(y < 340, 'la grille est remontée', y);
  check(await page.isVisible('[aria-label="Motifs"] #style') && await page.isVisible('[aria-label="Motifs"] #regen'), '« Style » et « Créer » dans la barre Motif');
  for (const id of ['kick', 'tops']) check(await page.isVisible('#drums .part[data-part="' + id + '"] .lock'), 'bloquer ' + id + ' : dans la batterie');
  for (const id of ['bass', 'chords', 'lead']) check(await page.isVisible('.melo .part[data-part="' + id + '"] .again'), 'relancer ' + id + ' : dans les notes');
  check(await page.isVisible('.listen') && /Longueur/.test(await page.innerText('[aria-label="Motifs"]')) && /Voir/.test(await page.innerText('#drums .view-ctl')), 'libellés Écouter, Longueur, Voir');

  /* la sélection de cases ne fait pas bouger la grille */
  await page.click('.cell[data-v="kick"][data-c="0"]', { modifiers: ['Shift'] });
  check(await page.isVisible('#boxbar') && (await box('.cell[data-v="kick"]')).top === y, 'barre de sélection : la grille ne bouge pas');
  await page.keyboard.press('Escape');

  /* kit */
  await page.click('#tabbtn-sons');
  await page.waitForSelector('.kit[data-kit]');
  const kits = await page.locator('.kit[data-kit]').evaluateAll(l => l.map(e => e.dataset.kit));
  await page.click('#tabbtn-groovebox'); await page.click('#tabbtn-groovebox');   // la sous-liste reste fermée
  const listed = await page.locator('#drumkit option').evaluateAll(l => l.map(o => o.value));
  check(listed.join() === kits.join() && await page.inputValue('#drumkit') === await P('p.kit'), 'menu Kit : les kits de l’onglet Sons', listed);
  const other = kits.find(k => k !== 'huit');
  const before = await P('p.kit');
  await page.selectOption('#drumkit', other);
  check(await P('p.kit') === other, 'choisir un kit');
  await page.click('#undo');
  check(await P('p.kit') === before && await page.inputValue('#drumkit') === before, 'annulable');

  /* petits menus */
  await page.click('#patmore');
  check(await page.isVisible('#copy') && await page.getAttribute('#patmore', 'aria-expanded') === 'true', '« Plus » ouvert');
  await page.keyboard.press('Escape');
  check(!await page.isVisible('#copy'), 'Échap le referme');
  await page.click('#newmore');
  check(await page.isVisible('#newsong') && (await box('#newsong')).right <= 1280, '« Nouveau morceau » à côté de Créer');
  await page.click('h2 >> text=Batterie');
  check(!await page.isVisible('#newsong'), 'clic ailleurs : refermé');

  /* menu du nom */
  await page.click('#pname');
  check(await page.isVisible('#namemenu') && (await box('#namemenu .popnote')).h > 20, 'clic sur le nom : menu, avec la ligne sur la sauvegarde');
  await page.screenshot({ path: path.join(SHOTS, 'menu.png') });
  await page.keyboard.press('Control+a'); await page.keyboard.type('Mon essai'); await page.keyboard.press('Enter');
  check(await P('p.name') === 'Mon essai' && !await page.isVisible('#namemenu'), 'renommer en tapant tout de suite');
  await page.click('#pmore'); await page.click('#nm-rename');
  await page.waitForFunction(() => document.activeElement.id === 'pname');
  check(true, '« Renommer » : curseur dans le nom');
  await page.click('#pmore'); await page.click('#nm-save'); await page.click('#saveasok');
  check((await saved()).join() === 'Mon essai', 'enregistrer sous', await saved());
  await page.evaluate(() => Zik.app.history.commit('test', p => { p.bpm = 99; }));
  await page.click('#pmore'); await page.click('#nm-new'); await answer('Annuler');
  check(await P('p.bpm') === 99, 'Nouveau : annuler ne change rien');
  await page.click('#pmore'); await page.click('#nm-new'); await page.click('#newok');
  await page.waitForFunction(() => Zik.app.history.get().bpm !== 99);
  check(await P('p.bpm') !== 99 && (await saved()).length === 2, 'Nouveau : travail rangé d’abord', await saved());
  await page.click('#pmore'); await page.click('#nm-open');
  await page.locator('#openlist li', { hasText: 'avant de changer' }).locator('button:text-is("Ouvrir")').click();
  check(await P('p.bpm') === 99, 'Ouvrir un projet enregistré');
  check((await saved()).length === 2, 'rien en double quand le travail est déjà rangé', await saved());

  /* mêmes garanties depuis le menu du nom (Nouveau, Ouvrir) et à l'ouverture d'un fichier */
  const change = bpm => page.evaluate(b => Zik.app.history.commit('test', p => { p.bpm = b; }), bpm);
  const count = async () => (await saved()).length;
  await change(101);
  let n = await count();
  await page.click('#pmore'); await page.click('#nm-new'); await page.check('#newstyled'); await page.click('#newok');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  check(await count() === n + 1, 'menu du nom, Nouveau : travail rangé', await saved());
  await change(102); n = await count();
  await page.click('#pmore'); await page.click('#nm-open'); await page.locator('#openlist li', { hasText: 'Mon essai' }).first().locator('button:text-is("Ouvrir")').click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  check(await count() === n + 1, 'menu du nom, Ouvrir : travail rangé', await saved());
  check((await saved()).every(x => !x.includes('(avant') || /\d\d:\d\d:\d\d(, \d+)?\)$/.test(x)), 'les noms de rangement gardent l’heure entière', await saved());
  const file = { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(await page.evaluate(() => Zik.state.serialize(Object.assign(Zik.state.create(), { bpm: 77 })))) };
  await change(103); n = await count();
  const openFile = async () => { await page.click('#pmore'); await page.click('#nm-open'); await page.setInputFiles('#openfile', file); };
  await openFile();
  await page.waitForFunction(() => Zik.app.history.get().bpm === 77);
  check(await count() === n + 1, 'ouvrir un fichier : travail rangé', await saved());
  await change(104);
  await page.evaluate(() => { window.realSaveAs = Zik.state.saveAs; Zik.state.saveAs = () => { throw new Error('Stockage plein.'); }; });
  await openFile(); await answer('Annuler');
  check(await P('p.bpm') === 104, 'enregistrement impossible : on demande avant, renoncer garde le travail');
  await page.setInputFiles('#openfile', file); await answer('Continuer quand même');
  await page.waitForFunction(() => Zik.app.history.get().bpm === 77);
  check(true, 'ou continuer, en connaissance de cause');
  await page.evaluate(() => { Zik.state.saveAs = window.realSaveAs; });
  await page.click('#pmore'); await page.click('#nm-open');
  await page.locator('#openlist li', { hasText: 'avant de changer' }).last().locator('button:text-is("Ouvrir")').click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));

  /* frise : double-clic et Entrée */
  await page.locator('.arr-block').nth(2).click();
  check(await page.getAttribute('#view-groovebox', 'data-gv') === 'tout', 'un clic simple ne change pas de vue');
  const wanted = await P('p.chain[2]');
  await page.locator('.arr-block').nth(2).dblclick();
  check(await page.getAttribute('.gview[aria-current]', 'data-gview') === 'rythme' && await page.evaluate(() => Zik.app.ui.slot) === wanted && !await page.isVisible('.arr'), 'double-clic : son motif, vue Rythme');
  await page.screenshot({ path: path.join(SHOTS, 'rythme.png') });
  await page.click('.gview[data-gview="morceau"]');
  check(await page.textContent('.gview[data-gview="morceau"]') === 'Arrangement', 'la vue s’appelle « Arrangement »');
  await page.screenshot({ path: path.join(SHOTS, 'arrangement.png') });
  await page.locator('.arr-block').first().focus(); await page.keyboard.press('Enter');
  check(await page.getAttribute('.gview[aria-current]', 'data-gview') === 'rythme', 'Entrée : pareil au clavier');
  await page.click('.gview[data-gview="tout"]');
  await page.screenshot({ path: path.join(SHOTS, 'tout.png') });

  /* aide */
  await page.click('#help');
  check(/nom du morceau/.test(await page.innerText('dialog[open]')), 'aide à jour');
  await page.keyboard.press('Escape');

  /* téléphone : écran « Style » comme avant, rien dans des menus */
  const m = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await m.click('.m-nav button[data-s="style"]');
  for (const s of ['#style', '#regen', '#newsong', '.part[data-part="kick"] .lock', '.part[data-part="lead"] .again']) check(await m.isVisible('#view-groovebox .gen ' + s), 'téléphone, écran Style : ' + s);
  check(!await m.isVisible('#newmore') && await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'téléphone : ni bouton de menu ni débordement');
  await m.screenshot({ path: path.join(SHOTS, 'tel-style.png'), fullPage: true });
  await m.click('.m-nav button[data-s="song"]');
  check(await m.isVisible('#copy') && await m.isVisible('#clear') && !await m.isVisible('#patmore'), 'téléphone, Morceau : actions du motif à plat');
  await m.click('.m-nav button[data-s="drums"]');
  check(!await m.isVisible('#copy') && await m.isVisible('#drumkit') && await m.isVisible('#stepmode'), 'téléphone, Batterie : kit, sans actions du motif');
  await m.screenshot({ path: path.join(SHOTS, 'tel-batterie.png') });
  await m.click('#menubtn'); await m.click('#pmore');
  check(await m.isVisible('#namemenu'), 'téléphone : menu du nom');
  await m.screenshot({ path: path.join(SHOTS, 'tel-menu.png') });
  await m.setViewportSize({ width: 1280, height: 720 });
  await m.waitForTimeout(400);
  check(await m.locator('[aria-label="Motifs"] #stylebox').count() === 1 && await m.locator('#drums .part').count() === 2 && await m.locator('.melo .part').count() === 3 && !await m.locator('.gen').count(), 'retour à la mise en page d’ordinateur');

  check(!errors.length, 'aucune erreur', errors.slice(0, 3));
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
