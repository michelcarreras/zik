/* Piste muette ou écartée par un solo : le jeu à la main s'entend, la lecture non ; signe près des grilles.
   node tests/AL-muet.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AL');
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
};
/* crête à la sortie générale pendant ms millisecondes */
const PEAK = () => {
  window.__peak = async ms => {
    const e = window.__eng, d = new Float32Array(2048);
    let m = 0;
    for (const end = performance.now() + ms; performance.now() < end;) {
      e.scope(d); for (const x of d) if (Math.abs(x) > m) m = Math.abs(x);
      await new Promise(r => setTimeout(r, 15));
    }
    return +m.toFixed(5);
  };
  window.__quiet = async () => { for (let i = 0; i < 80; i++) if (await window.__peak(150) < 0.0005) return true; return false; };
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
    await page.evaluate(PEAK);
    return page;
  };
  const page = await open({ viewport: { width: 1280, height: 800 } });
  await page.evaluate(async () => { await window.__eng.init(); await window.__eng.loadFor(Zik.app.history.get()); window.__eng.setProject(Zik.app.history.get()); });
  const set = fn => page.evaluate(src => { Zik.app.history.commit('essai ' + Math.random(), eval('(' + src + ')')); }, fn.toString());
  const heights = () => page.evaluate(() => [document.querySelector('.drum-tools').offsetHeight, document.querySelector('.melo>.row').offsetHeight]);

  const before = await heights();
  check(await page.evaluate(() => ['#noteoff', '#drumoff', '#sliceoff'].every(s => document.querySelector(s).hidden)), 'aucun signe quand tout joue');
  check(await page.evaluate(() => !window.__eng.graph.mon), 'aucune préécoute tant que rien n’est muet');

  /* Toutes les pistes, une note ou un coup joués à la main, sons de synthé puis échantillonnés */
  const CASES = [
    ['lead', "e => e.preview('lead', [72], 0.9, 0.4)"],
    ['chords', "e => e.preview('chords', [60, 64, 67], 0.9, 0.4)"],
    ['bass', "e => { e.noteOn('bass', 40, 0.9); setTimeout(() => e.noteOff('bass', 40), 300); }"],
    ['drums', "e => e.trigger('snare', 0.9)"]
  ];
  for (const sound of ['projet', 'synthé', 'modulaire']) {
    if (sound === 'synthé') await set(p => { for (const t of ['bass', 'chords', 'lead']) p.sound[t] = Zik.state.SYNTH_PRESETS.find(x => x.role === t).id; });
    if (sound === 'modulaire') await set(p => { p.patches = [{ id: 'essai', name: 'Essai', patch: Zik.modular.PRESETS[0].patch }]; for (const t of ['bass', 'chords', 'lead']) p.sound[t] = 'mod:essai'; });
    await page.evaluate(async () => { await window.__eng.loadFor(Zik.app.history.get()); });
    for (const why of ['mute', 'solo']) for (const [track, code] of CASES) {
      if (sound !== 'projet' && track === 'drums') continue;
      await set(new Function('p', `for (const k in p.mix) { p.mix[k].mute = false; p.mix[k].solo = false; }
        ${why === 'mute' ? `p.mix['${track}'].mute = true` : `p.mix['${track === 'lead' ? 'bass' : 'lead'}'].solo = true`};`));
      await page.evaluate(() => window.__quiet());
      const r = await page.evaluate(async src => { eval('(' + src + ')')(window.__eng); return window.__peak(700); }, code);
      check(r > 0.01, sound + ', ' + track + (why === 'mute' ? ' muette' : ' hors solo') + ' : le jeu à la main s’entend', r);
    }
  }

  console.log('-- Lecture');
  await set(p => { for (const k in p.mix) { p.mix[k].solo = false; p.mix[k].mute = true; } for (const t of ['bass', 'chords', 'lead']) p.sound[t] = Zik.state.SYNTH_PRESETS.find(x => x.role === t).id; });
  await page.evaluate(() => window.__quiet());
  const play = await page.evaluate(async () => { window.__eng.play({ mode: 'pattern', slot: 0 }); return window.__peak(2500); });
  check(play < 0.0005, 'lecture, tout muet : silence', play);
  const note = await page.evaluate(async () => { window.__eng.preview('lead', [72], 0.9, 0.2); return window.__peak(500); });
  check(note > 0.01, 'lecture : la note jouée à la main s’entend', note);
  await page.waitForTimeout(3500);                     // queues de réverbe et de délai
  const after = await page.evaluate(() => window.__peak(2000));
  check(after < 0.01 && after < note / 3, 'lecture : la partie muette ne ressort pas avec la note', after);
  /* un pad de batterie pendant la lecture, puis retour au silence */
  const pad = await page.evaluate(async () => { window.__eng.trigger('kick', 0.9); return window.__peak(300); });
  await page.waitForTimeout(3000);
  const rest = await page.evaluate(() => window.__peak(1500));
  check(pad > 0.01 && rest < pad / 3, 'lecture : pad audible, batterie toujours muette', [pad, rest]);
  await page.evaluate(() => window.__eng.stop());

  console.log('-- Signe et clic');
  await set(p => { for (const k in p.mix) { p.mix[k].mute = false; p.mix[k].solo = false; } p.mix.drums.mute = true; });
  await set(p => { p.mix.lead.solo = true; });
  await page.click('[data-track="bass"]');
  check(await page.locator('#noteoff').isVisible() && await page.textContent('#noteoff') === 'Hors solo', 'grille des notes : « Hors solo »');
  check(await page.textContent('#drumoff') === 'Muette', 'batterie : « Muette »');
  const with_ = await heights();
  check(String(with_) === String(before), 'les signes ne prennent pas de hauteur', [before, with_]);
  await page.locator('.melo').screenshot({ path: path.join(SHOTS, 'notes.png') });
  await page.locator('#drums').screenshot({ path: path.join(SHOTS, 'batterie.png') });
  const listened = await page.evaluate(async () => { await window.__quiet(); document.querySelector('.keys-col button[data-note]').click(); return window.__peak(600); });
  check(listened > 0.01, 'le nom d’une note s’entend piste écartée', listened);
  await page.click('#noteoff');
  let mix = await page.evaluate(() => Zik.app.history.get().mix);
  check(!mix.lead.solo && !mix.bass.mute && mix.drums.mute, 'clic : le solo est levé, la batterie reste muette', mix);
  check(await page.locator('#noteoff').isHidden(), 'le signe disparaît');
  await page.click('#drumoff');
  mix = await page.evaluate(() => Zik.app.history.get().mix);
  check(!mix.drums.mute && await page.locator('#drumoff').isHidden(), 'clic sur la batterie : piste rétablie');
  await page.waitForTimeout(4600);
  check(await page.evaluate(() => Object.keys(window.__eng.graph.mon.strip).length === 0), 'préécoute démontée quand les pistes reviennent');

  console.log('-- Clavier de l’onglet Synthé, mélodie muette');
  await set(p => { p.mix.lead.mute = true; });
  await page.click('[data-tab="synthe"]');
  await page.waitForSelector('.mod-key, .mkey, [data-note]', { state: 'attached' });
  await page.evaluate(() => window.__quiet());
  await page.keyboard.down('KeyQ');
  const synth = await page.evaluate(() => window.__peak(700));
  await page.keyboard.up('KeyQ');
  check(synth > 0.01, 'le clavier de l’onglet Synthé s’entend', synth);
  await set(p => { p.mix.lead.mute = false; });

  console.log('-- Téléphone');
  const phone = await open(devices['Pixel 7']);
  check(await phone.evaluate(() => document.documentElement.classList.contains('phone')), 'mode téléphone');
  for (const [nav, sign, head] of [['notes', '#noteoff', '.melo>.row'], ['drums', '#drumoff', '.drum-tools']]) {
    await phone.evaluate(() => Zik.app.history.commit('essai ' + Math.random(), p => { p.mix.drums.mute = false; p.mix.bass.mute = false; }));
    await phone.click('.m-nav button[data-s="' + nav + '"]');
    const h0 = await phone.evaluate(s => document.querySelector(s).offsetHeight, head);
    await phone.evaluate(() => { Zik.app.ui.track = 'bass'; Zik.app.history.commit('essai ' + Math.random(), p => { p.mix.drums.mute = true; p.mix.bass.mute = true; }); });
    if (nav === 'notes') await phone.click('[data-track="bass"]');
    const h1 = await phone.evaluate(s => document.querySelector(s).offsetHeight, head);
    check(await phone.locator(sign).isVisible(), 'téléphone, ' + nav + ' : signe visible');
    check(h1 === h0, 'téléphone, ' + nav + ' : pas de hauteur en plus', [h0, h1]);
    await phone.screenshot({ path: path.join(SHOTS, 'tel-' + nav + '.png') });
    await phone.click(sign);
    check(await phone.locator(sign).isHidden(), 'téléphone, ' + nav + ' : un toucher rétablit');
  }
  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'tout est bon'); process.exit(fails ? 1 : 0);
})();
