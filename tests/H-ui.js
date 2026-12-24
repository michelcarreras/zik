// Test de l'onglet Code dans Chromium : node tests/H-ui.js [dossier des captures]
const assert = require('assert');
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '..', 'app');
const SHOTS = process.argv[2] || '/tmp';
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
  const open = async (opts) => {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript(() => localStorage.setItem('zik.avance', '1'));   // l’onglet Code est derrière « Avancé »
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
    await page.goto(url);
    await page.click('#tabbtn-code');
    return page;
  };
  const page = await open({ viewport: { width: 1440, height: 900 } });
  const ta = page.locator('.co-ta');
  const project = () => page.evaluate(() => JSON.parse(Zik.state.serialize(Zik.state.load() || Zik.state.create())));
  const grid = () => page.evaluate(() => { Zik.state.flush(); return Zik.state.load(); });
  const set = async text => { await ta.fill(text); };
  const status = () => page.locator('.co-status').innerText();

  // à l'ouverture : la groovebox écrite en code, rien de modifié
  assert(/tempo \d+/.test(await ta.inputValue()));
  assert(/correspond au motif A/.test(await status()), await status());
  assert.strictEqual(await page.locator('.co-errors li').count(), 0);

  // taper ne change rien tant qu'on n'applique pas
  const code = 'tempo 126\nkick  x...x...x...x...\nchh   ..x.*4\nbasse la1 . la1 do2 ~ sol1 . la2 | acide\naccords Am7 Fmaj7 | nappe\n';
  await set(code);
  assert(/Pas encore appliqué/.test(await status()));
  await page.waitForTimeout(900);
  assert.notStrictEqual((await grid()).bpm, 126);

  // première application : confirmation, refus puis accord
  await ta.press('Control+Enter');
  await page.getByRole('button', { name: 'Annuler', exact: true }).last().click();
  assert.notStrictEqual((await grid()).bpm, 126);
  await ta.press('Control+Enter');
  assert(/motif A/.test(await page.locator('dialog').innerText()));
  await page.locator('dialog .btn.accent').click();
  await page.waitForFunction(() => document.querySelector('#play').classList.contains('on'), null, { timeout: 30000 });
  let p = await grid();
  assert.strictEqual(p.bpm, 126);
  assert.strictEqual(p.sound.bass, 'acide');
  assert.strictEqual(p.code, code);
  assert(p.patterns[0].drums.kick[4] > 0);

  // les notes s'allument pendant la lecture
  await page.waitForSelector('.co-pre .co-on', { timeout: 10000 });
  await page.screenshot({ path: SHOTS + '/H-1440-lecture.png' });

  // en lecture, le changement attend la mesure
  await set(code.replace('kick  x...x...x...x...', 'kick  x.......x.......'));
  await ta.press('Control+Enter');
  await page.waitForFunction(() => { Zik.state.flush(); return Zik.state.load().patterns[0].drums.kick[4] === 0; }, null, { timeout: 5000 });

  // annuler rend la groovebox, garde le texte
  const textNow = await ta.inputValue();
  await page.click('#undo');
  p = await grid();
  assert(p.patterns[0].drums.kick[4] > 0, 'annulation');
  assert.strictEqual(await ta.inputValue(), textNow);
  await page.click('#play');

  // erreurs : soulignées, listées, rien n'est appliqué
  await set('tempo 90\nkick x...\nbasse la1 sel2 | acid2\n');
  assert.strictEqual(await page.locator('.co-errors li').count(), 2);
  assert(await page.locator('.co-pre .co-err').count() >= 2);
  await ta.press('Control+Enter');
  assert.strictEqual((await grid()).bpm, 126);
  await page.screenshot({ path: SHOTS + '/H-1440-erreurs.png' });
  await page.locator('.co-errbtn').first().click();
  assert(await ta.evaluate(t => t.value.slice(t.selectionStart).startsWith('sel2')));

  // complétion au clavier
  await set('');
  await ta.pressSequentially('ba');
  assert(await page.locator('.co-pop').isVisible());
  await ta.press('Enter');
  assert.strictEqual(await ta.inputValue(), 'basse ');
  await ta.pressSequentially('la1 | ac');
  await page.screenshot({ path: SHOTS + '/H-1440-completion.png' });
  await ta.press('Tab');
  assert.strictEqual(await ta.inputValue(), 'basse la1 | acide ');
  await ta.pressSequentially('| ');
  await ta.press('Control+Space');
  assert(await page.locator('.co-pop li').count() > 3);
  await ta.press('ArrowDown');
  await ta.press('Escape');
  assert(!await page.locator('.co-pop').isVisible());

  // Tab décale ; Échap puis Tab quitte
  await set('kick');
  await ta.press('End');
  await ta.press('Tab');
  assert.strictEqual(await ta.inputValue(), 'kick  ');
  await ta.press('Escape');
  await ta.press('Tab');
  assert(!await ta.evaluate(t => t === document.activeElement));

  // exemple, annulation native, écriture de la groovebox, aide
  await set('tempo 100');
  await page.selectOption('select[aria-label="Charger un exemple"]', 'funk');
  assert((await ta.inputValue()).includes('gamme mi dorien'));
  await ta.press('Control+z');
  assert.strictEqual(await ta.inputValue(), 'tempo 100');
  await page.getByRole('button', { name: 'Écrire la groovebox en code' }).click();
  assert((await ta.inputValue()).includes('kick'));
  assert(/correspond/.test(await status()), await status());
  await set('kick x...\nbasse la1');
  await ta.evaluate(t => t.setSelectionRange(7, 7));
  await page.locator('.co-item', { hasText: '| inverse' }).click();
  assert.strictEqual(await ta.inputValue(), 'kick x... | inverse\nbasse la1');
  await page.locator('.co-item', { hasText: 'clap     ....x' }).click();
  assert.strictEqual((await ta.inputValue()).split('\n').length, 3);

  // application pendant la frappe
  await page.check('.co-auto input');
  if (await page.locator('dialog').count()) await page.locator('dialog .btn.accent').click();
  await set('tempo 99\nkick x...');
  await page.waitForFunction(() => { Zik.state.flush(); return Zik.state.load().bpm === 99; }, null, { timeout: 4000 });
  await page.uncheck('.co-auto input');

  // tous les exemples avec le manifeste réel
  const bad = await page.evaluate(() => Zik.code.EXAMPLES.flatMap(e => Zik.code.compile(e.code, Zik.state.create(), 0).errors.map(x => e.id + ' ' + x.msg)));
  assert.deepStrictEqual(bad, []);

  // le texte survit au rechargement
  await set('# mon morceau\nkick x...');
  await page.waitForTimeout(900);
  await page.reload();
  await page.click('#tabbtn-code');
  assert.strictEqual(await ta.inputValue(), '# mon morceau\nkick x...');

  // thème sombre
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.selectOption('select[aria-label="Charger un exemple"]', 'jungle');
  await page.screenshot({ path: SHOTS + '/H-1440-sombre.png' });

  // le texte coloré et la saisie restent superposés
  const align = await page.evaluate(() => {
    const t = document.querySelector('.co-ta'), p = document.querySelector('.co-pre');
    return [t.scrollWidth - p.scrollWidth, t.scrollHeight <= t.clientHeight + 1];
  });
  assert(Math.abs(align[0]) <= 2 && align[1], 'alignement ' + align);

  for (const [w, h] of [[390, 844], [360, 740]]) {
    const m = await open({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
    await m.selectOption('select[aria-label="Charger un exemple"]', 'premiers-pas');
    const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert(over <= 0, 'débordement à ' + w + ' : ' + over);
    await m.screenshot({ path: `${SHOTS}/H-${w}.png` });
    await m.locator('.co-ta').tap();
    await m.screenshot({ path: `${SHOTS}/H-${w}-saisie.png` });
    assert(await m.locator('.co-keys.co-float').count());
    const before = await m.locator('.co-ta').inputValue();
    await m.locator('.co-key', { hasText: /^X$/ }).tap();
    assert.strictEqual((await m.locator('.co-ta').inputValue()).length, before.length + 1);
  }
  assert.deepStrictEqual(errors, []);
  console.log('onglet Code : tout est bon');
  await browser.close();
  server.close();
})().catch(async e => { console.error(e); process.exit(1); });
