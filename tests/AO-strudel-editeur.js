/* Éditeur Strudel : glissières, sons encadrés, dessins, téléphone et mode Léger.
   node tests/AO-strudel-editeur.js [dossier des captures] */
'use strict';
const assert = require('assert');
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '..', 'app');
const SHOTS = process.argv[2] || '/tmp';
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json' };
const server = http.createServer((q, r) => {
  const f = path.join(APP, path.normalize(decodeURIComponent(q.url.split('?')[0]).slice(1) || 'index.html'));
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  r.end(fs.readFileSync(f));
});

const CODE = `setcpm(124/4)
$: s("bd*4")._scope()
$: note("a1*8").s("sawtooth")
  .lpf(slider(700, 100, 4000)).decay(.15).sustain(0)
  ._pianoroll()
$: n("0 2 4 6").scale("A3:minor").s("triangle").gain(.3)
  ._pitchwheel()._spiral()
  ._punchcard().spectrum()
`;

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async (opts, quality) => {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript((q) => {
      localStorage.setItem('zik.avance', '1'); localStorage.setItem('zik.strudel', '{"lang":"strudel"}');
      if (q) localStorage.setItem('zik.qualite', q);
    }, quality || '');
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.goto(url);
    await page.click('#tabbtn-code');
    await page.waitForSelector('.cm-content');
    return page;
  };
  const play = async (page, code) => {
    await page.evaluate((t) => Zik.strudelUI.editor.replaceAll(t), code);
    await page.click('.co-lang:not([hidden]) .co-apply');
    await page.waitForFunction(() => /joue ce texte/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent), null, { timeout: 30000 })
      .catch(async (e) => { console.log(await page.evaluate(() => [document.querySelector('.co-lang:not([hidden]) .co-status').textContent, document.querySelector('.co-lang:not([hidden]) .co-errors').textContent, Zik.strudel.active, Zik.strudel.pending, Zik.app.engine && Zik.app.engine.playing])); throw e; });
  };
  const status = (page) => page.textContent('.co-lang:not([hidden]) .co-status');
  const text = (page) => page.evaluate(() => Zik.strudelUI.editor.get());
  /* le canvas n° i porte-t-il quelque chose ? */
  const inked = (page, i) => page.evaluate((n) => {
    const c = document.querySelectorAll('.cm-viz canvas')[n];
    c.scrollIntoView({ block: 'center' });
    return new Promise((ok) => setTimeout(() => ok(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((v, k) => k % 4 === 3 && v > 0)), 700));
  }, i);

  const page = await open({ viewport: { width: 1440, height: 900 } });
  // une glissière apparaît dès l'écriture, sans dessin avant « Appliquer »
  await page.evaluate((t) => Zik.strudelUI.editor.replaceAll(t), CODE);
  assert.strictEqual(await page.locator('.cm-slider').count(), 1);
  assert.strictEqual(await page.locator('.cm-viz').count(), 0);
  await play(page, CODE);
  await page.locator('.cm-on').first().waitFor();          // ordinateur : les sons sont encadrés
  assert.strictEqual(await page.locator('.cm-viz canvas').count(), 6);
  for (let i = 0; i < 6; i++) assert(await inked(page, i), 'dessin vide : ' + i);

  // la glissière réécrit son nombre, et le texte reste « joué » sans réappliquer
  const before = await text(page);
  await page.locator('.cm-slider').scrollIntoViewIfNeeded();
  const box = await page.locator('.cm-slider').boundingBox();
  await page.mouse.move(box.x + 10, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 10, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const after = await text(page);
  const value = Number(/slider\((\d+), 100, 4000\)/.exec(after)[1]);
  assert(value > 3000, 'valeur ' + value);
  assert.strictEqual(after, before.replace('slider(700', 'slider(' + value), 'seul le nombre change');
  await page.waitForFunction(() => /joue ce texte/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent));
  assert.strictEqual(await page.evaluate(() => Zik.strudel.live().program.sliders[0].value), value, 'le son lit la nouvelle valeur');
  // une autre retouche, elle, demande à appliquer
  await page.evaluate(() => Zik.strudelUI.editor.replaceAll(Zik.strudelUI.editor.get() + '// note\n'));
  await page.waitForFunction(() => /pas encore appliqué/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent));
  await page.screenshot({ path: `${SHOTS}/AO-ordinateur.png` });

  // l'export ne pose pas d'analyseur et reste possible
  const peak = await page.evaluate(async () => {
    const b = await Zik.app.engine.render(Zik.app.history.get(), { mode: 'pattern', slot: 0, loops: 1, sampleRate: 44100, tail: 0.5, external: Zik.strudel.exporter() });
    return b.getChannelData(0).reduce((m, v) => Math.max(m, v), 0);
  });
  assert(peak > 0.05, 'export muet');

  // arrêt : plus rien d'encadré
  await page.click('#play');
  await page.waitForFunction(() => !document.querySelector('.cm-on'));

  // mode Léger choisi : aucun dessin, et on le dit
  const light = await open({ viewport: { width: 1440, height: 900 } }, 'leger');
  await play(light, CODE);
  assert.strictEqual(await light.locator('.cm-viz').count(), 0);
  assert(/mode Léger/.test(await light.textContent('.st-drawnote')));

  // téléphone : deux dessins au plus, glissière au doigt, pas de débordement
  const phone = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await play(phone, CODE);
  assert.strictEqual(await phone.locator('.cm-viz').count(), 2);
  assert(await phone.locator('.st-drawnote').isVisible());
  // la barre des temps s'allume aussi en Léger
  await phone.locator('.co-lang:not([hidden]) .co-beat i.co-on').waitFor({ state: 'attached' });
  // téléphone, mode Léger automatique : le son d'abord, aucun cadre
  await phone.waitForTimeout(1500);
  assert.strictEqual(await phone.locator('.cm-on').count(), 0);
  await phone.locator('.cm-slider').evaluate((e) => e.scrollIntoView({ block: 'center' }));
  const b = await phone.locator('.cm-slider').boundingBox();
  await phone.touchscreen.tap(b.x + b.width - 8, b.y + b.height / 2);
  await phone.waitForFunction(() => Number(/slider\((\d+)/.exec(Zik.strudelUI.editor.get())[1]) > 3000);
  assert(await phone.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, 'débordement');
  assert(!/pas encore/.test(await status(phone)));
  await phone.waitForTimeout(600);
  await phone.screenshot({ path: `${SHOTS}/AO-telephone.png` });

  assert.deepStrictEqual(errors, []);
  console.log('éditeur Strudel : tout est bon');
  await browser.close();
  server.close();
})().catch((e) => { console.error(e); process.exit(1); });
