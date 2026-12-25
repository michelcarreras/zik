/* Prise au piano : décompte, notes écrites, arrêt seul, calages sur la même prise, gamme, notes fondues,
   Garder / Refaire / Annuler, boucle, MIDI simulé, sorties en cours de prise, téléphone.
   node tests/AN-prise.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AN');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

const SPY = () => {
  localStorage.setItem('zik.help', 'vu');
  window.Zik = window.Zik || {};
  let Real;
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, set: v => {
    Real = class extends v { constructor(...a) { super(...a); window.__eng = this; } };
    Real.GESTURES = v.GESTURES;
  }, get: () => Real });
  const inp = { id: 'in-1', name: 'Clavier A', state: 'connected', type: 'input', onmidimessage: null };
  const access = { inputs: new Map([['in-1', inp]]), onstatechange: null };
  navigator.requestMIDIAccess = async () => access;
  window.__midi = (...data) => inp.onmidimessage && inp.onmidimessage({ data: new Uint8Array(data) });
};

/* motif A d'une mesure, vide, 60 à la noire (un pas = 250 ms), do mineur */
const RESET = () => Zik.app.history.commit('essai ' + Math.random(), p => {
  p.bpm = 60; p.swing = 0; p.root = 0; p.scale = 'minor';
  for (const i of [0, 1]) {
    const pat = p.patterns[i]; pat.bars = 1; pat.mods = {}; delete pat.hand;
    for (const v of Zik.state.VOICES) pat.drums[v] = Array(64).fill(0);
    for (const k of ['bass', 'chords', 'lead', 'slices']) pat[k] = Array(64).fill(null);
  }
});
/* joue au clavier de l'ordinateur : [pas, touche, durée en pas] */
const PLAY = async list => {
  const until = async s => { while (window.__eng.heardStep() == null || window.__eng.heardStep() < s) await new Promise(r => setTimeout(r, 4)); };
  const key = (type, code) => document.body.dispatchEvent(new KeyboardEvent(type, { code, key: code.slice(-1).toLowerCase(), bubbles: true }));
  for (const [at, code, len] of list) { await until(at); key('keydown', code); await until(at + len); key('keyup', code); }
};

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async opts => {
    const page = await (await browser.newContext(opts)).newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(SPY);
    await page.goto(url);
    await page.waitForSelector('.cell[data-v]', { state: 'attached' });
    await page.evaluate(RESET);
    return page;
  };
  const page = await open({ viewport: { width: 1280, height: 800 } });
  const pat = (i = 0) => page.evaluate(i => Zik.app.history.get().patterns[i], i);
  const lead = async (i = 0) => (await pat(i)).lead.map((e, s) => e && s + ':' + e.n).filter(Boolean).join(' ');
  const json = async () => JSON.stringify(await pat());
  const review = () => page.waitForSelector('#takekeep', { state: 'visible' });
  const idle = async () => await page.locator('#takebar').isHidden();
  const msg = () => page.textContent('#takemsg');
  const state = () => page.evaluate(() => ({ metro: __eng.metronome.on, kbd: document.querySelector('#kbdmode').getAttribute('aria-pressed'), playing: __eng.playing }));
  const q = n => page.click('#takebar [data-q="' + n + '"]');
  await page.click('.melo .seg [data-track="lead"]');

  console.log('-- décompte, écriture, arrêt seul');
  check(await page.locator('#rec').count() === 1 && await page.locator('#countin').count() === 0, 'un seul bouton Enregistrer, plus de case de décompte');
  const base = await json();
  await page.click('#rec');
  await page.waitForSelector('#takecount', { state: 'visible' });
  check(await page.textContent('#takecount') === '4', 'grand 4');
  let s = await state();
  check(s.metro === true && s.kbd === 'true', 'métronome et clavier de l’ordinateur en route', s);
  await page.screenshot({ path: SHOTS + '/decompte.png' });
  await page.waitForFunction(() => document.querySelector('#takecount').textContent === '2');
  await page.evaluate(PLAY, [[-9, 'KeyS', 0.2]]).catch(() => {});       // en plein décompte : ignorée
  await page.waitForFunction(() => __eng.heardStep() >= 0);
  await page.waitForSelector('#takecount', { state: 'hidden', timeout: 2000 });
  check(true, 'le chiffre disparaît au premier temps');
  await page.evaluate(PLAY, [[2.2, 'KeyA', 1]]);
  check(await lead() === '2:72', 'la note s’écrit en direct (croche)', await lead());
  await page.evaluate(PLAY, [[6.9, 'KeyS', 1], [8.1, 'KeyE', 0.4], [8.75, 'KeyD', 0.5]]);
  await review();
  s = await state();
  check(s.metro === false && s.kbd === 'false' && s.playing, 'arrêt seul à la fin du motif, résultat rejoué, réglages rendus', s);
  check(await page.locator('#rec').isDisabled(), 'Enregistrer attend le choix');

  console.log('-- calages sur la même prise');
  const croche = await lead();
  check(croche === '2:72 6:74 8:76', 'croche par défaut', croche);
  check(/^1 note fondue/.test(await msg()) && /remplacé/.test(await msg()), 'note fondue signalée', await msg());
  await page.screenshot({ path: SHOTS + '/choix.png' });
  await q(1);
  check(await lead() === '2:72 7:74 8:75 9:76' && !/fondue/.test(await msg()), 'double croche : tout est là', [await lead(), await msg()]);
  await q(4);
  check(await lead() === '4:72 8:76' && /^2 notes fondues/.test(await msg()), 'noire : deux fondues', [await lead(), await msg()]);
  await q(2);
  check(await lead() === croche, 'retour à la croche, identique');
  await page.check('#takescale');
  check(await lead() === '2:72 6:74 8:75', 'rester dans la gamme : mi ramené à mi bémol', await lead());
  await page.uncheck('#takescale');
  check(await lead() === croche, 'gamme réversible');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !__eng.playing);
  await q(1);
  await page.waitForFunction(() => __eng.playing);
  check(true, 'changer de calage à l’arrêt relance l’écoute');

  console.log('-- Annuler, Garder');
  await page.click('#takecancel');
  check(await json() === base && await idle(), 'Annuler rend le motif exactement comme avant');
  check(await page.evaluate(() => !__eng.playing), 'et arrête l’écoute');
  await page.click('#undo');
  check(await page.evaluate(() => Zik.app.history.get().bpm) !== 60, 'aucune trace de la prise annulée dans l’historique');
  await page.click('#redo');
  await page.click('#rec');
  await page.evaluate(PLAY, [[1.9, 'KeyA', 1], [8, 'KeyS', 2], [12, 'KeyA', 1]]);
  await review();
  await page.click('#takekeep');
  const kept = await lead();
  check(kept === '2:72 8:74 12:72' && await idle(), 'Garder', kept);
  await page.click('#undo');
  check(await json() === base, 'un seul retour en arrière retire toute la prise');
  await page.click('#redo');
  check(await lead() === kept, 'rétablir la remet');
  await page.evaluate(RESET);

  console.log('-- Refaire');
  await page.click('#rec');
  await page.evaluate(PLAY, [[2, 'KeyA', 1]]);
  await review();
  await page.click('#takeredo');
  await page.waitForSelector('#takecount', { state: 'visible' });
  check(await lead() === '', 'Refaire vide le motif et repart au décompte');
  await page.evaluate(PLAY, [[4, 'KeyS', 1]]);
  await page.click('#rec');                                // Arrêter avant la fin
  await review();
  check(await lead() === '4:74', 'seule la nouvelle prise reste', await lead());
  await page.click('#takecancel');

  console.log('-- boucle');
  await page.check('#takeloop');
  await page.click('#rec');
  await page.evaluate(PLAY, [[2, 'KeyA', 1], [15.6, 'KeyS', 1], [22, 'KeyA', 1]]);
  check(await page.evaluate(() => __eng.heardStep() > 16 && document.querySelector('#rec').textContent.includes('Arrêter')), 'la prise continue au deuxième tour');
  await page.click('#rec');
  await review();
  check(await lead() === '0:74 2:72 6:72', 'les notes des deux tours', await lead());
  await page.click('#takecancel');
  await page.click('#rec');
  await page.evaluate(PLAY, [[2, 'KeyA', 1]]);
  await page.keyboard.press('Space');                      // Stop
  await review();
  check(await page.evaluate(() => !__eng.playing) && await lead() === '2:72', 'Stop arrête la prise');
  await page.click('#takecancel');
  await page.uncheck('#takeloop');

  console.log('-- MIDI et batterie');
  await page.click('#settings'); await page.click('#set-tab-son'); await page.click('#midiallow'); await page.click('dialog >> text=Fermer');
  await page.click('.melo .seg [data-track="lead"]');
  await page.click('#rec');
  await page.waitForFunction(() => __eng.heardStep() >= 4);
  await page.evaluate(() => { __midi(0x90, 67, 100); __midi(0x99, 38, 90); __midi(0x89, 38, 0); });
  await page.waitForTimeout(300);
  await page.evaluate(() => __midi(0x80, 67, 0));
  await page.locator('#drums .drow[data-row="kick"] .name').dispatchEvent('pointerdown', { button: 0 });
  await review();
  let p = await pat();
  check(p.lead.some(e => e && e.n === 67 && Math.abs(e.v - 0.79) < 0.02) && p.drums.snare.some(Boolean) && p.drums.kick.some(Boolean), 'note MIDI, pad MIDI et nom de voix dans la prise');
  await page.click('#takecancel');
  p = await pat();
  check(!p.drums.snare.some(Boolean) && !p.drums.kick.some(Boolean) && !p.lead.some(Boolean), 'Annuler retire aussi la batterie');

  console.log('-- sorties en cours de prise');
  const take = async () => { await page.evaluate(RESET); await page.click('#rec'); await page.evaluate(PLAY, [[2, 'KeyA', 1]]); };
  const kept2 = async label => {
    check(await lead() === '2:72' && await idle() && await page.evaluate(() => __eng.metronome.on === false), label, await lead());
    check(/Prise gardée/.test(await page.textContent('#toast')), label + ' : dit');
  };
  await take(); await page.click('#view-groovebox .slot >> nth=1'); await kept2('changer de motif garde la prise');
  await page.click('#view-groovebox .slot >> nth=0'); await page.click('#play').catch(() => {});
  await page.evaluate(() => Zik.app.stop());
  await take(); await page.click('.melo .seg [data-track="bass"]'); await kept2('changer de piste');
  await page.click('.melo .seg [data-track="lead"]'); await page.evaluate(() => Zik.app.stop());
  await take(); await page.click('#tabbtn-sons'); await kept2('quitter l’onglet');
  await page.click('#tabbtn-groovebox'); await page.evaluate(() => Zik.app.stop());
  await take(); await page.click('#undo');
  check(await lead() === '' && await idle(), 'Ctrl+Z en pleine prise : close puis retirée');
  await page.click('#redo');
  check(await lead() === '2:72', 'et rétablie par Rétablir');
  await page.evaluate(() => Zik.app.stop());
  await take(); await review();
  await page.locator('.cell[data-v="kick"][data-c="0"]').click();
  p = await pat();
  check(await idle() && p.drums.kick[0] > 0 && !!p.lead[2], 'retoucher la grille garde la prise');
  await page.click('#undo'); await page.click('#undo');
  p = await pat();
  check(!p.drums.kick[0] && !p.lead[2], 'puis deux retours : la case, puis la prise');
  await page.evaluate(() => Zik.app.stop());
  await take(); await review();
  await page.evaluate(() => Zik.app.files.open(JSON.stringify(Object.assign(Zik.state.create(), { name: 'Autre' }))));
  await page.waitForFunction(() => Zik.app.history.get().name === 'Autre');
  check(await idle(), 'ouvrir un autre morceau : rien de coincé');
  await page.click('#undo');
  check(await lead() === '2:72', 'et la prise est dans le morceau d’avant');
  await page.evaluate(RESET);
  const before = await json();
  await page.click('#metro');
  await page.click('#rec');
  await page.waitForSelector('#takecount', { state: 'visible' });
  await page.click('#rec');
  check(await idle() && await json() === before && await page.locator('#takecount').isHidden() &&
    await page.evaluate(() => __eng.metronome.on === true), 'arrêter pendant le décompte : rien, métronome resté allumé');
  await page.click('#metro');
  await page.evaluate(() => Zik.app.stop());

  console.log('-- téléphone');
  const tel = await open(devices['Pixel 5']);
  await tel.click('.m-nav [data-s="notes"]');
  await tel.click('.melo .seg [data-track="lead"]');
  check(await tel.locator('#rec').isVisible(), 'bouton à côté du piano');
  await tel.locator('#rec').scrollIntoViewIfNeeded();
  await tel.locator('#rec').tap();
  await tel.waitForSelector('#takecount', { state: 'visible' });
  check(await tel.evaluate(() => document.querySelector('#kbdmode').getAttribute('aria-pressed')) === 'false', 'au doigt, pas de clavier d’ordinateur');
  await tel.waitForFunction(() => __eng.heardStep() >= 3.8);
  const key = tel.locator('.kbd button').first();
  await key.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'touch', isPrimary: true });
  await tel.waitForTimeout(300);
  await key.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'touch', isPrimary: true });
  await tel.waitForSelector('#takekeep', { state: 'visible' });
  check(await tel.evaluate(() => Zik.app.history.get().patterns[0].lead.some(Boolean)), 'note au doigt écrite');
  check(await tel.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'pas de débordement en largeur');
  await tel.locator('#takekeep').scrollIntoViewIfNeeded();
  await tel.screenshot({ path: SHOTS + '/telephone.png' });
  await tel.locator('#takekeep').tap();
  check(await tel.locator('#takebar').isHidden() && await tel.evaluate(() => Zik.app.history.get().patterns[0].lead.some(Boolean)), 'gardée au doigt');

  console.log('-- même octave qu\u2019au piano, notes en vue');
  for (const [nom, pg] of [['ordinateur', page], ['téléphone', tel]]) {
    for (const [track, oct] of [['lead', -2], ['bass', 3], ['chords', -2]]) {
      await pg.evaluate(() => Zik.app.stop());
      await pg.evaluate(RESET);
      await pg.click('.melo .seg [data-track="' + track + '"]');
      const turn = async d => { for (let i = 0; i < Math.abs(d); i++) await pg.click('.oct-grp button >> nth=' + (d > 0 ? 1 : 0)); };
      await turn(oct);
      await pg.locator('#rec').click();
      await pg.waitForFunction(() => __eng.playing && __eng.heardStep() >= 0, null, { timeout: 20000 });
      const midi = await pg.$$eval('.kbd button[data-midi]', k => Math.min(...k.map(e => +e.dataset.midi)));
      const k = pg.locator('.kbd button[data-midi="' + midi + '"]');
      await k.dispatchEvent('pointerdown', { pointerId: 9 });
      await pg.waitForTimeout(150);
      await k.dispatchEvent('pointerup', { pointerId: 9 });
      await pg.locator('#rec').click();
      await pg.waitForSelector('#takekeep', { state: 'visible' });
      const got = await pg.evaluate(t => {
        const box = document.querySelector('.rollbox').getBoundingClientRect(), el = document.querySelector('#lane .note');
        const r = el && el.getBoundingClientRect();
        return { n: [].concat(...Zik.app.history.get().patterns[0][t].filter(Boolean).map(e => e.n)),
          seen: !!r && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 && r.left >= box.left - 1 && r.left < box.right };
      }, track);
      check(got.n.length === 1 && got.n[0] === midi, nom + ', ' + track + ' : écrite à la hauteur jouée', { joue: midi, ecrit: got.n });
      check(got.seen, nom + ', ' + track + ' : la note est en vue dans la grille');
      await pg.locator('#takecancel').click();
      await turn(-oct);
    }
  }

  check(!errors.length, 'aucune erreur dans la page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' ÉCHEC(S)' : 'Tout est bon. Captures : ' + SHOTS);
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
