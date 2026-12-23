/* Captures : node tests/E-shots.js [dossier] [onglets…] */
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
(async () => {
  const out = process.argv[2] || '/tmp/E-shots', tabs = process.argv.slice(3);
  require('fs').mkdirSync(out, { recursive: true });
  const { url, server, mocked } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]]) for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ viewport: { width: w, height: h }, colorScheme: theme, hasTouch: w < 500, isMobile: w < 500 });
    page.on('pageerror', e => console.log('ERREUR', w, e.message));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', w, m.text()); });
    await page.goto(url); await page.waitForTimeout(700);
    for (const tab of tabs.length ? tabs : ['groovebox']) {
      await page.evaluate(t => Zik.app.goTo(t), tab); await page.waitForTimeout(300);
      await page.screenshot({ path: `${out}/${tab}-${w}-${theme}.png`, fullPage: true });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      console.log(tab, w, theme, 'hauteur', await page.evaluate(() => document.documentElement.scrollHeight), 'débordement', over);
    }
    await page.close();
  }
  console.log('doublures :', [...mocked].join(' '));
  await browser.close(); server.close();
})();
