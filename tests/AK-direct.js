/* Cadre « En direct » : les effets maintenus (son mesuré hors ligne), leurs touches, les relâchements.
   node tests/AK-direct.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-AK');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

/* garde la main sur le moteur et note les gestes */
const SPY = () => {
  localStorage.setItem('zik.help', 'vu');
  let Real; window.Zik = window.Zik || {};
  window.__log = [];
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, set: v => {
    Real = class extends v {
      constructor(...a) { super(...a); window.__eng = this; }
      setRoll(n) { window.__log.push('roll:' + n); return super.setRoll(n); }
      gesture(n, value, t) { if (n !== 'roll') window.__log.push(n + ':' + !!value); return super.gesture(n, value, t); }
    };
    Real.GESTURES = v.GESTURES;
  }, get: () => Real });
};

/* ---- mesures dans la page ---- */
const MEASURES = () => {
  const SR = 44100;
  /* un son connu (sinus) à travers le maître seul : les clics et les niveaux se mesurent exactement */
  window.__tone = async (freq, events, secs = 2, amp = 0.35) => {
    const ctx = new OfflineAudioContext(2, secs * SR, SR);
    await Zik.addWorklet(ctx, window.__eng.workletUrl);
    const m = new AudioWorkletNode(ctx, 'zik-master', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { meter: false, params: { glue: 0, vol: 1 } } });
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = freq; g.gain.value = amp;
    o.connect(g); g.connect(m); m.connect(ctx.destination); o.start(0);
    for (const [name, v, t] of events) m.parameters.get(name).setValueAtTime(v, t);
    return Array.from((await ctx.startRendering()).getChannelData(0));
  };
  window.__song = async gestures => {
    const p = Zik.state.create('house', 7);
    const b = await window.__eng.render(p, { mode: 'pattern', slot: 0, loops: 2, tail: 1, sampleRate: SR, gestures });
    return [b.getChannelData(0), b.getChannelData(1)];
  };
  window.__stats = (d, from, to) => {
    let s = 0, peak = 0, jump = 0;
    const a = Math.round(from * SR), b = Math.min(d.length, Math.round(to * SR));
    for (let i = a; i < b; i++) { s += d[i] * d[i]; if (Math.abs(d[i]) > peak) peak = Math.abs(d[i]); if (i) jump = Math.max(jump, Math.abs(d[i] - d[i - 1])); }
    return { db: 10 * Math.log10(s / Math.max(1, b - a) + 1e-12), peak, jump };
  };
  /* énergie sous 100 Hz */
  window.__bass = async (d, from, to) => {
    const ctx = new OfflineAudioContext(1, d.length, SR), buf = ctx.createBuffer(1, d.length, SR);
    buf.copyToChannel(Float32Array.from(d), 0);
    const s = ctx.createBufferSource(); s.buffer = buf;
    let last = s;
    for (let i = 0; i < 2; i++) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 100; f.Q.value = -3; last.connect(f); last = f; }
    last.connect(ctx.destination); s.start(0);
    return window.__stats((await ctx.startRendering()).getChannelData(0), from, to).db;
  };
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
    await page.evaluate(MEASURES);
    return page;
  };
  const page = await open({ viewport: { width: 1280, height: 800 } });
  await page.evaluate(() => window.__eng.init());

  console.log('-- Sur un son connu');
  const tone = await page.evaluate(async () => {
    const st = window.__stats, out = {};
    const dry = await window.__tone(220, []);
    out.dry = st(dry, 0.2, 2);
    for (const [name, ev] of [['low', 'fxLow'], ['stop', 'fxStop'], ['chop', 'fxChop'], ['crush', 'fxCrush']]) {
      const d = await window.__tone(220, [[ev, 1, 0.5], [ev, 0, 1.4]]);
      let before = 0, after = 0;
      for (let i = 0; i < 0.49 * 44100; i++) before = Math.max(before, Math.abs(d[i] - dry[i]));
      for (let i = Math.round(1.6 * 44100); i < d.length; i++) after = Math.max(after, Math.abs(d[i] - dry[i]));
      out[name] = { before, after, held: st(d, 0.6, 1.4), all: st(d, 0.1, 2), edges: [st(d, 0.49, 0.54), st(d, 1.39, 1.45)] };
      if (name === 'stop') out.stop.end = st(d, 1.1, 1.39);
      if (name === 'chop') { out.chop.open = st(d, 0.6, 0.6 + 0.0625); }
    }
    const low = await window.__tone(60, [['fxLow', 1, 0.5]]);
    out.low60 = [st(low, 0.2, 0.45).db, st(low, 0.8, 1.9).db];
    const loud = await window.__tone(220, [['fxCrush', 1, 0.2], ['fxStop', 1, 1], ['fxStop', 0, 1.3]], 2, 1.6);
    out.loud = st(loud, 0, 2).peak;
    return out;
  });
  const near = (name) => tone[name].edges.every(e => e.jump <= tone.dry.jump * 1.6);
  for (const n of ['low', 'stop', 'chop', 'crush']) {
    check(tone[n].before < 1e-6, n + ' : rien avant l’appui', tone[n].before);
    check(tone[n].after < 0.02 || n === 'low', n + ' : retour au son direct', +tone[n].after.toFixed(4));
    check(tone[n].all.peak <= 0.877, n + ' : limiteur respecté', +tone[n].all.peak.toFixed(3));
    if (n !== 'crush') check(near(n), n + ' : ni clic à l’appui ni au relâchement', [tone.dry.jump, tone[n].edges[0].jump, tone[n].edges[1].jump].map(x => +x.toFixed(4)));
  }
  check(tone.stop.end.db < -70, 'arrêt de bande : silence une fois arrêté', tone.stop.end.db);
  check(tone.chop.held.db < tone.dry.db - 2 && tone.chop.held.db > tone.dry.db - 6, 'hachoir : découpe', [tone.dry.db, tone.chop.held.db]);
  check(Math.abs(tone.crush.held.db - tone.dry.db) < 1.5, 'écrasé : niveau compensé', [tone.dry.db, tone.crush.held.db]);
  check(tone.low60[1] < tone.low60[0] - 30, 'sans grave : 60 Hz coupé', tone.low60);
  check(tone.loud <= 0.877, 'son très fort avec effets : limiteur respecté', tone.loud);

  console.log('-- Sur un morceau (rendu avec gestes)');
  const song = await page.evaluate(async () => {
    const st = window.__stats, dry = await window.__song([]), out = {};
    const diff = (a, b, from, to) => { let m = 0; for (let i = Math.round(from * 44100); i < Math.round(to * 44100); i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
    const again = await window.__song([]);
    out.noise = diff(dry[0], again[0], 0, 4);
    out.dry = st(dry[0], 1, 2.5);
    out.dryBass = await window.__bass(dry[0], 1.1, 2.5);
    for (const name of ['roll', 'rev', 'dly', 'low', 'stop', 'chop', 'crush', 'dj']) {
      const on = name === 'roll' ? 2 : name === 'dj' ? 0.6 : true, off = name === 'roll' || name === 'dj' ? null : false;
      const d = await window.__song([{ t: 1, name, value: on }, { t: 2.5, name, value: off }]);
      out[name] = { before: diff(d[0], dry[0], 0, 0.95), held: diff(d[0], dry[0], 1.1, 2.5), st: st(d[0], 1.1, 2.5), back: st(d[0], 3, 3.7).db - st(dry[0], 3, 3.7).db, peak: st(d[0], 0, 4).peak };
      if (name === 'low') out.low.bass = await window.__bass(d[0], 1.1, 2.5);
    }
    return out;
  });
  for (const n of ['roll', 'rev', 'dly', 'low', 'stop', 'chop', 'crush', 'dj']) {
    const s = song[n];
    check(s.held > 0.02 && s.before < 0.01, n + ' : change le son, au moment voulu', { avant: +s.before.toFixed(4), pendant: +s.held.toFixed(3) });
    /* les queues de réverbe et de délai continuent après le relâchement : c'est voulu */
    check((n === 'rev' || n === 'dly' ? s.back < 6 : Math.abs(s.back) < 1.5) && s.peak <= 0.877, n + ' : niveau revenu après, crête tenue', { retour: +s.back.toFixed(2), crete: +s.peak.toFixed(3) });
  }
  check(song.low.bass < song.dryBass - 18, 'sans grave : grosse caisse et basse coupées', [song.dryBass, song.low.bass]);
  check(Math.abs(song.crush.st.db - song.dry.db) < 2.5, 'écrasé : niveau du morceau', [song.dry.db, song.crush.st.db]);

  console.log('-- Boutons et touches');
  const on = () => page.evaluate(() => Array.from(document.querySelectorAll('.hold.on'), b => b.getAttribute('aria-label')));
  const log = () => page.evaluate(() => window.__log.splice(0));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const names = ['Roll 1/8', 'Roll 1/16', 'Réverbe', 'Délai', 'Sans grave', 'Arrêt de bande', 'Hachoir', 'Écrasé'];
  const codes = ['KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash', 'Quote'];
  check(same(await page.evaluate(() => Array.from(document.querySelectorAll('.hold'), b => b.getAttribute('aria-label'))), names), 'huit boutons');
  await page.locator('.fx-wrap').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(SHOTS, 'direct.png') });
  for (const c of codes) await page.keyboard.down(c);
  check(same(await on(), names), 'huit touches tenues en même temps', await on());
  await page.waitForFunction(() => window.__log.includes('crush:true'));
  await page.keyboard.up('KeyB');
  check((await on()).length === 7 && await page.evaluate(() => window.__eng.roll) === 2, 'un roll relâché : l’autre reprend');
  for (const c of codes) await page.keyboard.up(c);
  const l = await log();
  check(!(await on()).length && ['low', 'stop', 'chop', 'crush', 'rev', 'dly'].every(n => l.includes(n + ':false')) && await page.evaluate(() => window.__eng.roll) === null, 'tout relâché', l);

  await page.keyboard.down('Comma'); await page.keyboard.down('KeyN');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check(!(await on()).length && (await log()).includes('low:false'), 'fenêtre quittée : tout est relâché');
  await page.keyboard.up('Comma'); await page.keyboard.up('KeyN');

  /* au pointeur, puis clavier sur le même bouton : tient tant qu'il reste une source */
  const box = await page.locator('.hold[aria-label="Hachoir"]').boundingBox();
  await page.mouse.move(box.x + 10, box.y + 10); await page.mouse.down();
  await page.keyboard.down('Slash'); await page.mouse.up();
  check(same(await on(), ['Hachoir']), 'souris relâchée, touche tenue : le bouton tient');
  await page.keyboard.up('Slash');
  check(!(await on()).length, 'puis relâché');
  await page.mouse.down(); await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check(!(await on()).length, 'tenu à la souris, fenêtre quittée : relâché');
  await page.mouse.up();

  const nothing = async label => {
    await log();
    await page.keyboard.down('Comma'); await page.keyboard.down('KeyV');
    const r = !(await on()).length && !(await log()).length;
    await page.keyboard.up('Comma'); await page.keyboard.up('KeyV');
    check(r, label);
  };
  await page.focus('#pname'); await nothing('rien dans un champ de saisie');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Shift+Slash');
  await page.waitForSelector('dialog[open] #helpkeys');
  check(/Sans grave/.test(await page.textContent('#helpkeys')), 'les touches sont dans l’aide');
  await nothing('rien avec une fenêtre ouverte');
  await page.click('dialog .dlg-head .btn');
  const view = async id => { if (!await page.isVisible('#gviews')) await page.click('#tabbtn-groovebox'); await page.click('.gview[data-gview="' + id + '"]'); };
  await view('rythme'); await nothing('rien quand le cadre est hors de la vue');
  await view('mixage');
  await page.keyboard.down('Period'); check(same(await on(), ['Arrêt de bande']), 'vue Mixage : les touches répondent');
  await page.evaluate(() => document.querySelector('.gview[data-gview="rythme"]').click());
  check(!(await on()).length, 'changement de vue : relâché');
  await page.keyboard.up('Period');
  await view('tout');
  await page.click('.fx-wrap .fold-btn'); await nothing('rien quand le cadre est réduit');
  await page.click('.fx-wrap .fold-btn');
  await page.click('#tabbtn-sons'); await nothing('rien dans un autre onglet');
  await page.click('#tabbtn-groovebox');
  /* mode clavier : les notes jouent, les effets aussi, sans se gêner */
  await page.locator('#kbdmode').click();
  await page.evaluate(() => document.activeElement.blur());
  await log();
  await page.keyboard.down('KeyA');
  check(!(await on()).length, 'mode clavier : une note ne déclenche aucun effet');
  await page.keyboard.down('KeyB');
  check(same(await on(), ['Roll 1/16']), 'mode clavier : l’effet répond pendant une note');
  await page.keyboard.up('KeyA'); await page.keyboard.up('KeyB');

  console.log('-- En direct');
  const live = await page.evaluate(async () => {
    const e = window.__eng, wait = ms => new Promise(r => setTimeout(r, ms));
    const peak = () => e.scope(new Float32Array(2048)).reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    e.play({ mode: 'pattern' }); await wait(700);
    const before = peak();
    e.gesture('stop', true); await wait(1500);
    const stopped = peak();
    e.gesture('stop', false); await wait(500);
    const back = peak();
    e.gesture('roll', 4, e.ctx.currentTime + 0.3); const later = e.roll; await wait(700); const done = e.roll;
    e.stop();
    return { before, stopped, back, later, done, after: e.roll };
  });
  check(live.before > 0.05 && live.stopped < 0.002 && live.back > 0.05, 'arrêt de bande pendant la lecture', live);
  check(live.later === null && live.done === 4 && live.after === null, 'roll planifié à l’instant voulu, levé à l’arrêt', live);

  console.log('-- Téléphone');
  const phone = await open(Object.assign({}, devices['Pixel 7']));
  if (await phone.locator('#introclose').count()) await phone.tap('#introclose');
  await phone.evaluate(() => document.querySelector('.fx-wrap').scrollIntoView({ block: 'center' }));
  if (!await phone.isVisible('.hold[aria-label="Sans grave"]')) {
    const tabs = await phone.locator('.m-nav button').all();
    for (const t of tabs) { await t.tap(); if (await phone.isVisible('.hold[aria-label="Sans grave"]')) break; }
  }
  await phone.locator('.hold[aria-label="Écrasé"]').scrollIntoViewIfNeeded();
  const points = [];
  for (const n of ['Sans grave', 'Hachoir']) { const b = await phone.locator('.hold[aria-label="' + n + '"]').boundingBox(); points.push({ x: b.x + b.width / 2, y: b.y + b.height / 2 }); }
  const cdp = await phone.context().newCDPSession(phone);
  const touch = (type, list) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: list.map(i => Object.assign({ id: i }, points[i])) });
  await touch('touchStart', [0]); await touch('touchStart', [0, 1]);
  const two = () => phone.evaluate(() => Array.from(document.querySelectorAll('.hold.on'), b => b.getAttribute('aria-label')));
  check(same(await two(), ['Sans grave', 'Hachoir']), 'deux doigts, deux effets', await two());
  await phone.screenshot({ path: path.join(SHOTS, 'telephone.png') });
  await touch('touchEnd', []);
  check(!(await two()).length, 'doigts levés : relâchés', await two());
  check(await phone.evaluate(() => getComputedStyle(document.querySelector('.hold'), '::after').display) === 'none', 'pas de touche affichée au doigt');

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
