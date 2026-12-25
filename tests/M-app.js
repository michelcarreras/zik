// Les quatre ajouts dans l'application réelle : node tests/M-app.js [dossier des captures]
// Détails des pas (interface, lecture = export), clavier MIDI (simulé), calage sans changer la hauteur, réenregistrement.
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '..', 'app');
const SHOTS = process.argv[2] || '/tmp/m-shots';
fs.mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
let failed = 0;
const ok = (c, msg) => { console.log((c ? 'ok    ' : 'ÉCHEC ') + msg); if (!c) failed++; };

/* faux Web MIDI et accès au moteur */
function hooks(refuse) {
  const input = { id: 'faux', name: 'Clavier d’essai', state: 'connected', onmidimessage: null };
  const access = { inputs: new Map([['faux', input]]), onstatechange: null };
  window.__asked = 0;
  navigator.requestMIDIAccess = () => { window.__asked++; return refuse ? Promise.reject(new Error('SecurityError')) : Promise.resolve(access); };
  window.__midi = (...d) => input.onmidimessage({ data: new Uint8Array(d) });
  window.__plug = on => { input.state = on ? 'connected' : 'disconnected'; access.onstatechange({ port: input }); };
  let Real;
  window.Zik = window.Zik || {};
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, get: () => Real && class extends Real { constructor(...a) { super(...a); window.__eng = this; } }, set: v => { Real = v; } });
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async (opts, refuse) => {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript(hooks, !!refuse);
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
    await page.goto(url);
    await page.waitForSelector('.cell[data-v]');
    return page;
  };
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
  const project = page => page.evaluate(() => Zik.app.history.get());

  /* ---------- Détails des pas ---------- */
  const page = await open({ viewport: { width: 1440, height: 900 } });
  const cell = (v, c) => page.locator(`.cell[data-v="${v}"][data-c="${c}"]`);
  await cell('kick', 0).click({ button: 'right' });
  await page.waitForSelector('dialog #st-p');
  await page.locator('#st-p').fill('60');
  await page.locator('.st-rolls .btn').nth(2).click();
  await page.locator('#st-ra').fill('50');
  await page.locator('#st-b').selectOption('4');
  await page.locator('#st-a').selectOption('2');
  let p = await project(page);
  ok(JSON.stringify(p.patterns[0].mods.kick[0]) === JSON.stringify({ p: 0.6, r: 3, ra: 0.5, c: '2:4' }), 'clic droit : chance, roulement, rampe, une fois sur ' + JSON.stringify(p.patterns[0].mods.kick[0]));
  await shot(page, 'pas-dialogue-1440');
  await page.keyboard.press('Escape');
  ok(await cell('kick', 0).evaluate(e => e.classList.contains('prob') && e.querySelectorAll('.subs i').length === 3 && e.querySelector('.cond').textContent === '2:4'), 'le pas montre ses détails');
  await cell('snare', 4).focus(); await page.keyboard.press('r');
  /* le focus est posé après l'ouverture du panneau : on l'attend */
  ok(await page.locator('dialog .st-rolls .btn:focus').waitFor({ timeout: 5000 }).then(() => true, () => false), 'touche R : panneau sur le roulement');
  await page.locator('.st-rolls .btn').nth(3).click(); await page.keyboard.press('Escape');
  await cell('chh', 2).scrollIntoViewIfNeeded();
  const box = await cell('clap', 4).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up();
  ok(await page.locator('dialog #st-p').count() === 1, 'appui long : panneau');
  await page.keyboard.press('Escape');
  ok(!await page.isVisible('#stepmode'), 'ordinateur : pas de bouton « Régler une case »');
  await cell('clap', 12).click({ button: 'right' });
  ok(await page.locator('dialog #st-p').count() === 1, 'case vide, clic droit : panneau');
  await page.locator('#st-p').fill('30'); await page.keyboard.press('Escape');
  const note = page.locator('#lane .note').first();
  await note.scrollIntoViewIfNeeded();
  await note.click();
  await page.click('#notedetail');
  ok(await page.locator('dialog .st-rolls').count() === 0 && await page.locator('dialog #st-p').count() === 1, 'note : chance sans roulement');
  await page.locator('#st-p').fill('40'); await page.keyboard.press('Escape');
  ok(await page.locator('#lane .note.prob').count() === 1, 'la note montre sa chance');
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, 'pas-grille-1440');

  /* ---------- Lecture et export tirent la même chose ---------- */
  await page.evaluate(() => {
    Zik.app.history.commit('essai', p => {
      p.bpm = 180; const pat = p.patterns[0]; pat.bars = 1;
      for (const v of Zik.state.VOICES) pat.drums[v] = Array(64).fill(0);
      for (const k of ['bass', 'chords', 'lead']) pat[k] = Array(64).fill(null);
      pat.mods = {};
      for (let s = 0; s < 16; s++) { pat.drums.chh[s] = 0.7; Zik.steps.set(pat, 'chh', s, { p: 0.5 }); }
      pat.drums.snare[4] = 0.8; Zik.steps.set(pat, 'snare', 4, { r: 4, ra: 0.6, c: '2:2' });
    });
  });
  await page.click('#play');
  await page.waitForFunction(() => window.__eng && __eng.playing, null, { timeout: 20000 });
  const same = await page.evaluate(async () => {
    const eng = __eng; eng.stop();
    const proto = Object.getPrototypeOf(eng.player), real = proto.drum;
    let log = [];
    proto.drum = function (p, voice, vel, t, o) { if (this.only !== 'synth') log.push([voice, Math.round(vel * 1000), t]); return real.call(this, p, voice, vel, t, o); };
    const sd = 60 / 180 / 4;
    const norm = (l, t0) => l.filter(e => e[2] - t0 < 3 * 16 * sd - 0.01).map(e => [e[0], e[1], Math.round((e[2] - t0) / sd * 100) / 100].join(':')).sort().join(' ');
    const project = Zik.app.history.get();
    eng.play({ mode: 'pattern', slot: 0 });
    const start = eng._pos[0].time;
    await new Promise(r => setTimeout(r, 3 * 16 * sd * 1000 + 300));
    eng.stop();
    const live = norm(log, start);
    log = [];
    const a = await eng.render(project, { mode: 'pattern', slot: 0, loops: 3, tail: 0.5 });
    const off = norm(log, 0);
    log = [];
    const b = await eng.render(project, { mode: 'pattern', slot: 0, loops: 3, tail: 0.5 });
    proto.drum = real;
    let diff = 0;
    const x = a.getChannelData(0), y = b.getChannelData(0);
    for (let i = 0; i < x.length; i++) diff = Math.max(diff, Math.abs(x[i] - y[i]));
    return { live, off, diff, hits: off.split(' ').length, snare: off.split(' ').filter(s => s.startsWith('snare')).length };
  });
  ok(same.live === same.off, `lecture depuis le début = export (${same.hits} coups)`);
  if (same.live !== same.off) console.log(same.live, '\n', same.off);
  ok(same.snare === 4, 'roulement de 4, une fois sur deux : ' + same.snare + ' coups sur trois passages');
  ok(same.hits < 52 && same.hits > 10, 'des pas sautent');
  ok(same.diff < 1e-4, 'deux exports identiques (écart ' + same.diff.toExponential(1) + ')');
  await page.keyboard.press('Escape');

  /* ---------- Clavier MIDI ---------- */
  await page.click('#settings'); await page.click('#set-tab-son');
  ok(await page.evaluate(() => __asked) === 0, 'rien n’est demandé avant le clic');
  await page.click('#midiallow');
  await page.waitForSelector('#midiinputs li');
  ok(/Une entrée branchée/.test(await page.locator('#midistatus').innerText()), 'état en français');
  await page.locator('#midipanel').scrollIntoViewIfNeeded();
  await shot(page, 'midi-reglages-1440');
  await page.click('dialog .dlg-head .btn');
  await page.evaluate(() => {
    window.__notes = [];
    const e = __eng, on = e.noteOn.bind(e), off = e.noteOff.bind(e), trig = e.trigger.bind(e), bend = e.bend.bind(e);
    e.noteOn = (t, m, v) => { __notes.push(['on', t, m, Math.round(v * 127)]); on(t, m, v); };
    e.noteOff = (t, m) => { __notes.push(['off', t, m]); off(t, m); };
    e.trigger = (v, vel) => { __notes.push(['drum', v, Math.round(vel * 127)]); trig(v, vel); };
    e.bend = (t, s) => { __notes.push(['bend', t, Math.round(s * 100) / 100]); bend(t, s); };
  });
  const notes = () => page.evaluate(async () => { await new Promise(r => setTimeout(r, 60)); return __notes.splice(0); });
  await page.locator('.melo h2, .melo .seg .btn').first().click();
  await page.evaluate(() => { __midi(0x90, 45, 100); });
  let n = await notes();
  ok(n.some(x => x.join() === 'on,bass,45,100'), 'note jouée sur la piste affichée avec sa force ' + JSON.stringify(n));
  await page.evaluate(() => { __midi(0xb0, 64, 127); __midi(0x80, 45, 0); });
  ok(!(await notes()).some(x => x[0] === 'off'), 'la pédale tient la note');
  await page.evaluate(() => { __midi(0xb0, 64, 0); });
  ok((await notes()).some(x => x.join() === 'off,bass,45'), 'pédale relâchée : la note s’arrête');
  await page.evaluate(() => { __midi(0xe0, 127, 127); });
  ok((await notes()).some(x => x[0] === 'bend' && Math.abs(x[2] - 2) < 0.01), 'molette de hauteur : 2 demi-tons');
  await page.evaluate(() => { __midi(0xe0, 0, 64); __midi(0xb0, 1, 127); });
  await page.waitForTimeout(600);
  ok((await project(page)).params.bass.cut === 18000, 'molette de modulation : filtre ouvert');
  await page.evaluate(() => { __midi(0x99, 38, 90); __midi(0x89, 38, 0); });
  ok((await notes()).some(x => x.join() === 'drum,snare,90'), 'canal 10, note 38 : caisse claire');
  await page.locator('#drumhint').click();
  await page.evaluate(() => { __midi(0x90, 36, 90); __midi(0x80, 36, 0); });
  ok((await notes()).some(x => x.join() === 'drum,kick,90'), 'grille de batterie choisie : note 36 joue le kick');
  await page.evaluate(() => { __midi(0x90, 45, 100); __plug(false); });
  ok((await notes()).some(x => x.join() === 'off,bass,45') === false, 'débranchement : pas d’erreur');
  await page.evaluate(() => __plug(true));
  await page.locator('.melo .seg .btn').first().click();
  await page.evaluate(() => { __midi(0x90, 43, 100); __plug(false); });
  ok((await notes()).some(x => x.join() === 'off,bass,43'), 'débranchement : la note tenue s’arrête');
  await page.evaluate(() => __plug(true));
  // enregistrement
  await page.click('#rec');
  await page.waitForFunction(() => __eng.playing);
  await page.waitForTimeout(150);
  await page.evaluate(() => { __midi(0x90, 40, 64); });
  await page.waitForTimeout(200);
  await page.evaluate(() => { __midi(0x80, 40, 0); });
  await page.locator('#drumhint').click();
  await page.evaluate(() => { __midi(0x90, 39, 110); });
  await page.waitForTimeout(200);
  p = await project(page);
  ok(p.patterns[0].bass.some(e => e && e.n === 40 && Math.abs(e.v - 0.5) < 0.02), 'enregistrement d’une note, avec sa force');
  ok(p.patterns[0].drums.clap.some(Boolean), 'enregistrement d’un pad de batterie');
  await page.click('#rec'); await page.click('#play');
  // association d'un bouton
  await page.click('#settings'); await page.click('#set-tab-son'); await page.click('#midilearn');
  const knob = page.locator('#view-groovebox .ch[data-ch="bass"] .knob').filter({ hasText: 'Réverbe' });
  await knob.scrollIntoViewIfNeeded();
  await knob.click();
  await shot(page, 'midi-associer-1440');
  await page.evaluate(() => { __midi(0xb0, 21, 127); });
  await page.waitForTimeout(600);
  ok((await project(page)).mix.bass.rev === 1, 'bouton associé : la commande 21 règle la réverbe de la basse');
  ok(await page.evaluate(() => /0:21/.test(localStorage.getItem('zik.midimap'))), 'association gardée');

  /* ---------- Réenregistrer la boucle, puis calage sans changer la hauteur ---------- */
  await page.evaluate(() => Zik.app.history.commit('essai2', p => {
    p.bpm = 120; const pat = p.patterns[0]; pat.bars = 2; pat.mods = {};
    for (const v of Zik.state.VOICES) pat.drums[v] = Array(64).fill(0);
    pat.bass = Array(64).fill(null);
    for (let s = 0; s < 32; s += 4) pat.drums.kick[s] = 0.9;
    for (let s = 2; s < 32; s += 4) pat.drums.chh[s] = 0.7;
    pat.lead = Array(64).fill(null); pat.lead[0] = { n: 69, v: 0.8, len: 16 };
  }));
  await page.evaluate(() => scrollTo(0, 0));
  await page.click('#export');
  await page.locator('#resample').scrollIntoViewIfNeeded();
  await page.click('#resample');
  await shot(page, 'reenregistrer-1440');
  await page.click('#rs-go');
  await page.waitForSelector('.sl-wavebox:not([hidden])', { timeout: 60000 });
  await page.waitForFunction(() => Zik.app.history.get().slicer.points.length === 16, null, { timeout: 20000 });
  const rs = await page.evaluate(async () => {
    const s = Zik.app.history.get().slicer, id = s.sample.slice(5);
    const meta = (await Zik.library.get(id)).meta, buf = await Zik.library.decode((await Zik.library.get(id)).arrayBuffer);
    const d = buf.getChannelData(0);
    let jump = 0;
    for (let i = 1; i < d.length; i++) jump = Math.max(jump, Math.abs(d[i] - d[i - 1]));
    return { dur: buf.duration, bpm: meta.bpm, kind: meta.kind, points: s.points.length, step: s.points[1], seam: Math.abs(d[0] - d[d.length - 1]), jump, mode: s.mode, stretch: s.stretch };
  });
  ok(Math.abs(rs.dur - 4) < 0.001 && rs.bpm === 120 && rs.kind === 'loop', 'deux mesures exactes : ' + rs.dur.toFixed(4) + ' s');
  ok(rs.points === 16 && Math.abs(rs.step - 0.25) < 0.003, 'ouverte en 16 parts égales');
  ok(rs.seam <= rs.jump, 'raccord de boucle sans saut (' + rs.seam.toFixed(4) + ')');
  await page.evaluate(() => scrollTo(0, 0));
  await shot(page, 'decoupe-1440');

  // calage : le projet passe à 90, les tranches gardent leur hauteur
  await page.evaluate(() => Zik.app.history.commit('t', p => { p.bpm = 90; }));
  await page.waitForFunction(() => __eng._stretch.size > 0 && !__eng._stretchJobs.size, null, { timeout: 30000 });
  const st = await page.evaluate(async () => {
    const e = __eng, p = Zik.app.history.get(), want = e.stretchWanted(p), sr = e.ctx.sampleRate;
    const done = e.stretched(p.slicer.sample, sr, want), src = e.cached(p.slicer.sample, sr);
    e.playSlice(4, 0.8);
    const v = Array.from(e.player.group('slice', e.ctx.currentTime))[0];
    const rate = v && v.src.playbackRate.value, len = v && v.src.buffer.length;
    // export d'une piste de tranches au nouveau tempo
    const q = structuredClone(p); q.patterns[0].slices = Array(64).fill(null); q.patterns[0].slices[0] = { s: 0, v: 1, len: 4 };
    q.patterns[0].drums.kick = Array(64).fill(0); q.patterns[0].drums.chh = Array(64).fill(0); q.patterns[0].lead = Array(64).fill(null);
    const out = await e.render(q, { mode: 'pattern', slot: 0, tail: 0 });
    let peak = 0; for (const x of out.getChannelData(0)) peak = Math.max(peak, Math.abs(x));
    return { ratio: done.ratio, got: done.buf.length, want: Math.round(src.length * want.ratio), rate, len, peak };
  });
  ok(Math.abs(st.ratio - 4 / 3) < 1e-4 && Math.abs(st.got - st.want) <= 1, 'tempo 90 : durée x' + st.ratio);
  ok(Math.abs(st.rate - 1) < 1e-6 && st.len === st.got, 'la tranche jouée garde sa hauteur (vitesse ' + st.rate + ')');
  ok(st.peak > 0.02, 'l’export contient les tranches étirées');
  // l'ancienne version reste en service pendant le calcul
  const keep = await page.evaluate(() => {
    const e = __eng, p = structuredClone(Zik.app.history.get()); p.bpm = 100;
    const r = e.stretched(p.slicer.sample, e.ctx.sampleRate, e.stretchWanted(p));
    return r && r.ratio;
  });
  ok(Math.abs(keep - 4 / 3) < 1e-4, 'nouveau tempo : la version précédente joue en attendant');
  await page.locator('.sl-stretch').scrollIntoViewIfNeeded();
  await shot(page, 'decoupe-calage-1440');

  /* ---------- Téléphone, thème sombre ---------- */
  for (const [scheme, width] of [['light', 390], ['dark', 390], ['dark', 360]]) {
    const m = await open({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true, colorScheme: scheme });
    const tag = width + '-' + scheme;
    await m.evaluate(() => Zik.app.history.commit('essai', p => {
      const pat = p.patterns[0];
      pat.drums.kick[0] = 0.9; Zik.steps.set(pat, 'kick', 0, { p: 0.5 });
      pat.drums.kick[4] = 0.9; Zik.steps.set(pat, 'kick', 4, { r: 4 });
      pat.drums.kick[2] = 0.6; Zik.steps.set(pat, 'kick', 2, { r: 8, c: '2:4' });
      pat.drums.kick[6] = 0.3; Zik.steps.set(pat, 'kick', 6, { p: 0.3, r: 2 });
    }));
    await m.locator('#stepmode').scrollIntoViewIfNeeded();
    await m.locator('#stepmode').evaluate(e => e.scrollIntoView({ block: 'start' }));
    await shot(m, 'pas-grille-' + tag);
    ok(await m.textContent('#stepmode') === 'Régler une case', tag + ' : bouton « Régler une case »');
    await m.tap('#stepmode');
    await m.tap('.cell[data-v="kick"][data-c="4"]');
    await m.waitForSelector('dialog #st-p');
    await shot(m, 'pas-dialogue-' + tag);
    const small = await m.locator('dialog .btn, dialog .select').evaluateAll(l => l.filter(e => e.offsetParent && e.getBoundingClientRect().height < 43.5).map(e => e.textContent + ' ' + e.getBoundingClientRect().height));
    ok(!small.length, tag + ' : cibles de 44 px dans le panneau ' + small.join(', '));
    await m.tap('dialog .dlg-head .btn');
    await m.tap('#menubtn'); await m.tap('#settings'); await m.tap('#set-tab-son'); await m.tap('#midiallow'); await m.waitForSelector('#midiinputs li');
    await m.locator('#midipanel').scrollIntoViewIfNeeded();
    await shot(m, 'midi-' + tag);
    await m.tap('dialog .dlg-head .btn');
    await m.tap('#menubtn'); await m.tap('#export');
    await m.locator('#resample').scrollIntoViewIfNeeded();
    await m.tap('#resample'); await shot(m, 'reenregistrer-' + tag);
    await m.tap('#rs-go');
    await m.waitForSelector('.sl-wavebox:not([hidden])', { timeout: 60000 });
    await m.locator('.sl-stretch').scrollIntoViewIfNeeded();
    await shot(m, 'decoupe-' + tag);
    const wide = await m.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(wide <= 0, tag + ' : rien ne déborde (' + wide + ')');
    await m.context().close();
  }
  const no = await open({ viewport: { width: 390, height: 844 } }, true);
  await no.click('#settings'); await no.click('#set-tab-son'); await no.click('#midiallow');
  await no.waitForFunction(() => /refusé/.test(document.querySelector('#midistatus').textContent));
  ok(/sa propre adresse/.test(await no.locator('#midistatus').innerText()), 'refus expliqué');
  const none = await (await browser.newContext()).newPage();
  await none.addInitScript(() => { Object.defineProperty(navigator, 'requestMIDIAccess', { value: undefined }); });
  await none.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
  await none.goto(url); await none.click('#settings'); await none.click('#set-tab-son');
  ok(/ne donne pas accès au MIDI/.test(await none.locator('#midistatus').innerText()) && !(await none.locator('#midiallow').count()), 'navigateur sans Web MIDI expliqué');

  ok(!errors.length, 'aucune erreur dans la console ' + errors.join(' | '));
  await browser.close(); server.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
