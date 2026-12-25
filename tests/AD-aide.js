// Aide à la composition de l'onglet Code : node tests/AD-aide.js [dossier des captures]
const assert = require('assert');
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium, devices } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '..', 'app');
const SHOTS = process.argv[2] || '/tmp';

/* ---------- le texte : chaque geste ne change que ce qu'il doit ---------- */
const C = require('../app/js/code.js'), E = require('../app/js/code-edit.js');
const src = [
  '# mon morceau', 'tempo 120   swing 0   gamme la mineur   kit neuf', '',
  'kick     x... x... x... x...   # pieds', 'chh      ..x.*4 | force 0.5', 'basse    la1 . la1 do2 | volume 0.8',
  'accords  Am7 / Fmaj7 | reverbe 0.3', 'melodie  <mi4 sol4> .  # à la main'
].join('\n') + '\n';
const line = (t, i) => t.split('\n')[i];
const at = (t, head) => E.lines(t).find(l => l.head === head);
const only = (a, b, i) => a.split('\n').forEach((l, k) => { if (k !== i) assert.strictEqual(line(b, k), l); });
const good = t => assert.deepStrictEqual(C.compile(t, {}, 0).errors, [], t);

let t = E.setStep(src, at(src, 'kick'), 0, 2, 'o');
assert.strictEqual(line(t, 3), 'kick     x.o. x... x... x...   # pieds'); only(src, t, 3); good(t);
t = E.setStep(src, at(src, 'chh'), 0, 0, 'X');
assert.strictEqual(line(t, 4), 'chh      X.x...x...x...x. | force 0.5'); only(src, t, 4); good(t);
t = E.setSetting(src, 'tempo', '128');
assert.strictEqual(line(t, 1), 'tempo 128   swing 0   gamme la mineur   kit neuf'); good(t);
t = E.setSetting(src, 'gamme', 'do majeur');
assert.strictEqual(line(t, 1), 'tempo 120   swing 0   gamme do majeur   kit neuf'); good(t);
t = E.setParam(src, at(src, 'basse'), 'coupe', 0.4);
assert.strictEqual(line(t, 5), 'basse    la1 . la1 do2 | volume 0.8 | coupe 0.4'); good(t);
assert.strictEqual(E.removeParam(t, at(t, 'basse'), 'coupe'), src);
t = E.setParam(src, at(src, 'kick'), 'reverbe', 0.2);
assert.strictEqual(line(t, 3), 'kick     x... x... x... x... | reverbe 0.2   # pieds'); good(t);
const ctx = { root: 9, scale: 'minor' };
const ch = E.chordGroups(src, at(src, 'accords'), ctx);
assert.deepStrictEqual(ch.map(c => c.name), ['Am7', 'Fmaj7']);
t = E.insertChord(src, at(src, 'accords'), ch[1], 'G7', true);
assert.strictEqual(line(t, 6), 'accords  Am7 / Fmaj7 / G7 | reverbe 0.3'); good(t);
assert.strictEqual(E.removeChord(t, at(t, 'accords'), E.chordGroups(t, at(t, 'accords'), ctx)[2]), src);
t = E.replaceChord(src, at(src, 'accords'), ch[0], 'Dm7'); assert.strictEqual(line(t, 6), 'accords  Dm7 / Fmaj7 | reverbe 0.3');
const stabs = 'accords  Fm ~ . Fm:7 / . . Ab .\n', groups = E.chordGroups(stabs, at(stabs, 'accords'), ctx);
assert.deepStrictEqual(groups.map(g => [g.name, g.hits.length]), [['Fm', 2], ['Ab', 1]]);
assert.strictEqual(E.replaceChord(stabs, at(stabs, 'accords'), groups[0], 'Dm7'), 'accords  Dm7 ~ . Dm7:7 / . . Ab .\n');
assert.strictEqual(E.drumGrid('kick <x. ..>*4\n', E.lines('kick <x. ..>*4\n')[0]), null);
assert.strictEqual(E.drumGrid('kick x... | euclide 5 16\n', E.lines('kick x... | euclide 5 16\n')[0]), null);
for (const scale of ['minor', 'major', 'dorian', 'phrygian', 'mixolydian', 'minorPent']) for (let root = 0; root < 12; root++) {
  const k = { root, scale };
  for (const seventh of [false, true]) {
    for (const c of E.nextChords(k, null, seventh)) for (const n of E.nextChords(k, { pc: c.pc }, seventh)) assert(C.readChordName(n.name) && C.readRoman(n.roman, k), n.name + ' ' + n.roman);
  }
}
console.log('texte : ok');

/* ---------- dans le navigateur ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async opts => {
    const context = await browser.newContext(opts);
    await context.addInitScript(() => localStorage.setItem('zik.avance', '1'));
    const page = await context.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.goto(url);
    await page.click('#tabbtn-code');
    return page;
  };
  const page = await open({ viewport: { width: 1280, height: 900 } });
  const ta = page.locator('.co-ta'), aide = page.locator('.co-aide');
  const project = () => page.evaluate(() => { Zik.state.flush(); return Zik.state.load() || Zik.state.create(); });
  const k = key => aide.locator(`[data-k="${key}"]`);
  const chip = name => aide.locator('.ai-lines .btn', { hasText: new RegExp('^' + name + '$') });
  const undo = () => page.locator('#undo').click();

  const first = await ta.inputValue(), start = await project();
  await chip('Réglages').click();
  await k('range:tempo').fill('140');
  await page.waitForFunction(() => /tempo 140/.test(document.querySelector('.co-ta').value));
  assert.strictEqual((await project()).bpm, 140);
  await undo();
  assert.strictEqual((await project()).bpm, start.bpm);
  assert.strictEqual(await ta.inputValue(), first, 'Annuler rend le texte');
  await page.locator('#redo').click();
  assert.strictEqual((await project()).bpm, 140);
  assert(/tempo 140/.test(await ta.inputValue()), 'Rétablir aussi');

  // une case écrit dans le texte et dans le motif ; Annuler dans la zone de texte rend les deux
  await chip('kick').click();
  const before = await ta.inputValue(), had = (await project()).patterns[0].drums.kick[2];
  await k('cell:0:2').click();
  assert.notStrictEqual(await ta.inputValue(), before);
  assert((await project()).patterns[0].drums.kick[2] > 0 && !had);
  await ta.focus();
  await ta.press('Control+z');
  assert.strictEqual(await ta.inputValue(), before);
  await page.waitForFunction(() => { Zik.state.flush(); return !Zik.state.load().patterns[0].drums.kick[2]; });

  // écouter une proposition ne change ni le texte ni le morceau ; la prendre change les deux
  await chip('accords').click();
  const text = await ta.inputValue(), saved = JSON.stringify((await project()).patterns[0]);
  const tryButton = aide.locator('.ai-ideas [data-k^="try:chord:"]').first();
  await tryButton.click();
  await page.waitForFunction(() => document.querySelector('#play').classList.contains('on'), null, { timeout: 30000 });
  assert.strictEqual(await ta.inputValue(), text);
  assert.strictEqual(JSON.stringify((await project()).patterns[0]), saved);
  await aide.getByRole('button', { name: 'Arrêter' }).click();
  await page.waitForFunction(() => !document.querySelector('#play').classList.contains('on'));
  await aide.locator('.ai-ideas [data-k^="take:chord:"]').first().click();
  assert.notStrictEqual(await ta.inputValue(), text);
  assert.notStrictEqual(JSON.stringify((await project()).patterns[0]), saved);
  await page.screenshot({ path: SHOTS + '/aide-accords.png', fullPage: true });

  // rythmes et basses proposés
  for (const name of ['chh', 'basse']) {
    await chip(name).click();
    await aide.locator('.ai-fold summary').first().click();
    await aide.locator('.ai-ideas li').first().waitFor();
    const old = await ta.inputValue();
    const takes = aide.locator('.ai-ideas [data-k^="take:"]');
    console.log(name, await takes.count(), 'propositions');
    for (let i = 0; i < await takes.count() && await ta.inputValue() === old; i++) await takes.nth(i).click();
    assert.notStrictEqual(await ta.inputValue(), old);
    assert.strictEqual(await page.locator('.co-errors li').count(), 0);
  }
  await page.screenshot({ path: SHOTS + '/aide-basse.png', fullPage: true });

  // un texte pas encore appliqué : l'aide l'écrit sans toucher au motif
  await ta.fill('tempo 100\nkick x...x...x...x...\n');
  const motif = JSON.stringify((await project()).patterns[0]);
  await chip('kick').click();
  await k('cell:0:1').click();
  assert(/kick xx\.\.x/.test(await ta.inputValue()));
  assert.strictEqual(JSON.stringify((await project()).patterns[0]), motif);

  /* au doigt, 360 points de large */
  const phone = await open(Object.assign({}, devices['Galaxy S8'], { viewport: { width: 360, height: 740 } }));
  const box = phone.locator('.co-aide');
  await box.locator('.ai-lines .btn', { hasText: /^kick$/ }).tap();
  const old = await phone.locator('.co-ta').inputValue();
  await box.locator('[data-k="cell:0:2"]').tap();
  assert.notStrictEqual(await phone.locator('.co-ta').inputValue(), old);
  assert.notStrictEqual(await phone.evaluate(() => document.activeElement.className), 'co-ta', 'le clavier ne s’ouvre pas');
  await box.scrollIntoViewIfNeeded();
  await phone.screenshot({ path: SHOTS + '/aide-tel.png' });
  await box.locator('.ai-lines .btn', { hasText: /^accords$/ }).tap();
  await phone.screenshot({ path: SHOTS + '/aide-tel-accords.png', fullPage: true });
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= 360), 'pas de défilement de côté');

  /* sur téléphone : ni clavier ni souris dans les textes affichés, et « Appliquer » reste sous la main */
  const words = /Ctrl|Cmd|Suppr\b|Échap|clic\b|cliquez|molette|souris/i;
  const seen = async where => {
    const found = await phone.evaluate(src => document.body.innerText.split('\n').filter(l => new RegExp(src, 'i').test(l) && l.trim() !== 'Clic'), words.source);
    assert.deepStrictEqual(found, [], where);
  };
  await phone.locator('.co-ta').fill('kick x...x...x...x...\n');
  await phone.locator('.co-ta').blur();
  await phone.evaluate(() => scrollTo(0, 0));
  if (await phone.locator('#introclose').isVisible()) await phone.locator('#introclose').tap();
  await phone.evaluate(() => scrollTo(0, 0));
  await phone.locator('.co-topapply').waitFor({ state: 'detached', timeout: 5000 });   // en haut de page, un seul Appliquer
  await phone.locator('.co-aide').evaluate(n => n.scrollIntoView({ block: 'end' }));
  const top = phone.locator('.top > .co-topapply');
  await top.waitFor();
  assert(await phone.evaluate(() => document.querySelector('#top').getBoundingClientRect().height < 70), 'sur une seule ligne');
  await phone.screenshot({ path: SHOTS + '/aide-tel-appliquer.png' });
  await seen('code');
  await top.tap();
  if (await phone.locator('dialog .btn.accent').isVisible()) await phone.locator('dialog .btn.accent').tap();
  await phone.waitForFunction(() => { Zik.state.flush(); return Zik.state.load().patterns[0].drums.snare.every(v => !v); });
  const mine = await phone.locator('.co-ta').inputValue();
  await phone.selectOption('select[aria-label="Charger un exemple"]', 'techno');
  const toast = await phone.locator('#toast').boundingBox();
  assert(toast.y < 200, 'la bulle sort en haut');
  await seen('exemple');
  await phone.locator('#undo').tap();
  assert.strictEqual(await phone.locator('.co-ta').inputValue(), mine, '« Annuler » rend le texte d’avant l’exemple');
  await phone.locator('[data-lang="strudel"]').tap();
  await seen('strudel');
  for (const tab of ['groovebox', 'partition', 'sons', 'decoupe', 'synthe']) {
    const id = await phone.evaluate(t => { const b = [...document.querySelectorAll('#tablist .tab')]; return b.map(x => x.id); }, tab);
    const want = 'tabbtn-' + tab;
    assert(id.includes(want), want);
    await phone.click('#' + want);
    await phone.waitForTimeout(400);
    await seen(want);
    assert.strictEqual(await phone.locator('.co-topapply').count(), 0, 'seulement dans l’onglet Code');
  }
  console.log(await phone.evaluate(() => [...document.querySelectorAll('#tablist .tab')].map(x => x.id).join(' ')));

  assert.deepStrictEqual(errors, []);
  console.log('navigateur : ok');
  await browser.close();
  server.close();
})().catch(e => { console.error(e); process.exit(1); });
