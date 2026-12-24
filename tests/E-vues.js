/* Captures d'écran à la taille de la fenêtre : panneaux, dialogues, lecture. */
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
(async () => {
  const { url, server } = await serve();
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  for (const [w, h, theme] of [[1440, 900, 'light'], [390, 844, 'dark'], [390, 844, 'light']]) {
    const page = await b.newPage({ viewport: { width: w, height: h }, colorScheme: theme, hasTouch: w < 500, isMobile: w < 500 });
    await page.addInitScript(() => localStorage.setItem('zik.avance', '1'));
    page.on('pageerror', e => console.log('ERREUR', e.message));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', m.text()); });
    await page.goto(url); await page.waitForTimeout(700);
    const shot = n => page.screenshot({ path: `/tmp/E-shots/${n}-${w}-${theme}.png` });
    await page.click(w < 500 ? '#play2' : '#play'); await page.waitForTimeout(1500); await shot('vue');
    await page.locator('#drums').evaluate(e => e.scrollIntoView()); await page.waitForTimeout(200); await shot('grille');
    await page.locator('.melo').evaluate(e => e.scrollIntoView()); await page.click('[data-track="chords"]'); await shot('notes');
    await page.click(w < 500 ? '#play2' : '#play');
    await page.click('[aria-label="Réglages du son : Kick"]'); await page.waitForTimeout(300); await shot('voix');
    await page.click('dialog >> text=Fermer');
    await page.click('#settings'); await shot('reglages'); await page.click('dialog >> text=Fermer');
    await page.click('#tabbtn-sons'); await page.waitForTimeout(300); await shot('sons-vue');
    for (const id of ['decoupe', 'synthe', 'code']) if (await page.locator('#tabbtn-' + id).count()) {
      await page.click('#tabbtn-' + id); await page.waitForTimeout(500); await shot(id);
      console.log(id, w, 'débordement', await page.evaluate(() => document.documentElement.scrollWidth - innerWidth));
    }
    await page.close();
  }
  await b.close(); server.close();
})();
