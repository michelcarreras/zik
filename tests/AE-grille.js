/* Grille de batterie : 1, 2 ou 4 mesures affichées, sélection d'un bloc de cases. node tests/AE-grille.js [dossier des captures] */
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || '';
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch();
  for (const [width, height] of [[1280, 720], [1440, 900]]) {
    console.log('--- ' + width + ' x ' + height);
    const ctx = await browser.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url); await page.waitForSelector('.cell[data-v]');
    if (await page.locator('#introclose').count()) await page.click('#introclose');
    const P = fn => page.evaluate(`(() => { const p = Zik.app.history.get(), d = p.patterns[Zik.app.ui.slot]; return ${fn}; })()`);
    const cell = (v, c) => `.cell[data-v="${v}"][data-c="${c}"]`;
    const center = async (v, c) => { await page.locator(cell(v, c)).scrollIntoViewIfNeeded(); const b = await page.locator(cell(v, c)).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const drag = async (a, z, shift) => {
      await center(...z);
      await center(...a);
      const p = await center(...a), q = await center(...z);
      if (shift) await page.keyboard.down('Shift');
      await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move(q.x, q.y, { steps: 15 }); await page.mouse.up();
      if (shift) await page.keyboard.up('Shift');
    };
    const sel = () => page.locator('.cell.sel').count();
    const drums = () => P('JSON.stringify(d.drums)');

    await page.click('#patmore'); await page.click('#clear');
    await page.click('[data-bars="4"]');
    check(await page.locator(cell('kick', 16)).count() === 0, 'une mesure affichée par défaut');
    await page.click('[data-view="2"]');
    check(await page.locator('.cell[data-v="kick"]').count() === 32 && await page.textContent('#barlbl') === 'Mesures 1 à 2 sur 4', 'deux mesures');
    await page.click('#barnext');
    check(await page.textContent('#barlbl') === 'Mesures 3 à 4 sur 4' && await page.locator('#barnext').isDisabled(), '> avance d\u2019une page');
    await page.click(cell('kick', 17));
    check(await P('d.drums.kick[49]') === 0.8, 'clic dans la quatrième mesure');
    await page.click('#barprev');
    await page.click('[data-view="4"]');
    const geo = await page.evaluate(() => {
      const c = [...document.querySelectorAll('.cell[data-v="kick"]')].map(e => e.getBoundingClientRect()), d = document.querySelector('#drums');
      const r = [...document.querySelectorAll('.ruler .steps>*')].map(e => e.getBoundingClientRect());
      return { n: c.length, w: Math.min(...c.map(x => x.width)), scroll: d.scrollWidth - d.clientWidth, page: document.documentElement.scrollWidth - innerWidth, aligned: c.every((x, i) => Math.abs(x.left - r[i].left) < 1) };
    });
    console.log('      case ' + geo.w.toFixed(1) + ' px, défilement ' + geo.scroll);
    check(geo.n === 64 && geo.w >= 13.9 && geo.page <= 0 && geo.aligned, '4 mesures : 64 cases d\u2019au moins 14 px, repères alignés', geo);
    check(await page.locator('.barno').allTextContents().then(x => x.join() === 'M1,M2,M3,M4'), 'numéros de mesure');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/quatre-' + width + '.png' });

    /* Ctrl + molette */
    const g = await center('clap', 8);
    const wheel = async dy => { await page.mouse.move(g.x, g.y); await page.keyboard.down('Control'); await page.mouse.wheel(0, dy); await page.keyboard.up('Control'); await page.waitForTimeout(350); };
    await wheel(-100);
    check(await page.locator('.cell[data-v="kick"]').count() === 32, 'Ctrl + molette vers le haut : deux mesures');
    await wheel(100);
    check(await page.locator('.cell[data-v="kick"]').count() === 64, 'Ctrl + molette vers le bas : quatre mesures');

    /* les gestes d'avant */
    await page.click(cell('tom', 2));
    check(await P('d.drums.tom[2]') === 0.8 && await sel() === 0, 'le clic allume toujours');
    await drag(['perc', 0], ['perc', 4]);
    check(await P('d.drums.perc.slice(0,5).every(v => v > 0)') && await sel() === 0, 'le glisser peint toujours');
    const t = await center('tom', 2);
    await page.mouse.move(t.x, t.y); await page.mouse.down(); await page.mouse.move(t.x, t.y + 30, { steps: 8 }); await page.mouse.up();
    check(await P('d.drums.tom[2]') < 0.6, 'le glisser vertical règle toujours la force');

    /* sélection à la souris, sur deux mesures */
    await page.click(cell('kick', 14));
    await page.click(cell('snare', 18));
    await page.hover(cell('kick', 14)); await page.keyboard.press('p');
    await page.waitForSelector('#st-p'); await page.focus('#st-p'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    check(await P('d.mods.kick[14].p') === 0.9, 'détail posé sur un pas', await P('d.mods'));
    const before = await drums();
    await drag(['kick', 14], ['snare', 18], true);
    check(await sel() === 10 && await page.textContent('#boxbar .mono') === '10 cases' && await drums() === before, 'Maj + glisser sélectionne sans rien changer', await sel());
    if (SHOTS) await page.screenshot({ path: SHOTS + '/selection-' + width + '.png' });
    await page.keyboard.press('Control+c');
    await page.keyboard.press('Delete');
    check(await P('d.drums.kick[14] === 0 && d.drums.snare[18] === 0 && !(d.mods && d.mods.kick)') && await sel() === 10, 'Suppr vide le bloc et ses détails');
    await page.keyboard.press('Control+z');
    check(await drums() === before && await P('d.mods.kick[14].p') === 0.9, 'une seule annulation');
    await page.keyboard.press('Escape');
    check(await sel() === 0 && await page.locator('#boxbar').isHidden(), 'Échap désélectionne');
    await page.click(cell('clap', 40));
    await page.click(cell('clap', 40));
    await page.keyboard.down('Shift'); await page.click(cell('ohh', 41)); await page.keyboard.up('Shift');
    check(await sel() >= 2, 'Maj + clic étend depuis la dernière case', await sel());
    await page.keyboard.press('Escape');
    await page.click(cell('kick', 32)); await page.click(cell('kick', 32));
    await page.keyboard.press('Control+v');
    check(await P('d.drums.kick[32] > 0 && d.drums.snare[36] > 0 && d.mods.kick[32].p === 0.9'), 'Ctrl + V colle à la case choisie, avec les détails', await P('d.mods'));
    await page.keyboard.press('Control+z');
    check(await P('d.drums.kick[32] === 0 && d.drums.snare[36] === 0'), 'coller = une annulation');

    /* bandeau, et Ctrl + X */
    await drag(['kick', 14], ['kick', 15], true);
    await page.click('#boxcopy'); await page.click('#boxclear');
    check(await P('d.drums.kick[14]') === 0, 'bouton Vider');
    await drag(['kick', 20], ['kick', 21], true);
    await page.click('#boxpaste');
    check(await P('d.drums.kick[20] > 0'), 'bouton Coller');
    await page.keyboard.press('Control+x');
    check(await P('d.drums.kick[20]') === 0, 'Ctrl + X coupe');

    /* clavier */
    await page.keyboard.press('Escape');
    await page.click(cell('tom', 15)); await page.click(cell('tom', 15));
    for (const k of ['Shift+ArrowRight', 'Shift+ArrowRight', 'Shift+ArrowUp']) await page.keyboard.press(k);
    check(await sel() === 6, 'Maj + flèches', await sel());
    await page.keyboard.press('ArrowLeft');
    check(await sel() === 0, 'une flèche seule désélectionne');
    await page.click('[data-view="1"]');
    await page.click(cell('tom', 15));
    await page.keyboard.press('Shift+ArrowRight');
    check(await page.textContent('#barlbl') === 'Mesure 2 sur 4' && await page.textContent('#boxbar .mono') === '2 cases', 'Maj + flèche passe à la mesure suivante', await page.textContent('#barlbl'));

    /* hors de la grille, rien n'est pris */
    const kept = await drums();
    await page.click('#pname'); await page.keyboard.press('Delete'); await page.keyboard.press('Control+v'); await page.keyboard.press('Tab');
    await page.mouse.click(width - 20, 200);
    await page.keyboard.press('Delete');
    check(await drums() === kept, 'Suppr hors de la grille ne vide rien');

    /* mémorisé, et suivi par page */
    await page.click('[data-view="2"]');
    await page.reload(); await page.waitForSelector('.cell[data-v]');
    check(await page.locator('.cell[data-v="kick"]').count() === 32, 'vue mémorisée');
    await page.click('.barno >> nth=1');
    check(await page.evaluate(() => Zik.app.ui.bar) === 1 && await page.textContent('#barlbl') === 'Mesures 1 à 2 sur 4', 'un numéro de mesure choisit celle des notes');
    await page.click('#bpm'); await page.fill('#bpm', '180'); await page.press('#bpm', 'Enter');
    await page.check('#follow');
    await page.click('#play');
    const followed = await page.waitForFunction(() => document.querySelector('#barlbl').textContent === 'Mesures 3 à 4 sur 4' && document.querySelector('.cell.ph'), null, { timeout: 8000 }).then(() => true, () => false);
    check(followed, 'Suivre la lecture avance par page, tête visible');
    await page.click('#play');
    await page.click('[data-bars="1"]');
    check(await page.locator('.cell[data-v="kick"]').count() === 16 && await page.locator('[data-view="2"]').isDisabled(), 'motif d\u2019une mesure : une seule affichée');

    /* zoom de la frise */
    for (let i = 0; i < 12; i++) await page.click('#addchain');
    const frise = () => page.evaluate(() => {
      const s = document.querySelector('.arr-scroll'), r = [...document.querySelectorAll('.arr-ruler button.num')].map(b => { const g = document.createRange(); g.selectNodeContents(b); return g.getBoundingClientRect(); });
      return { over: s.scrollWidth - s.clientWidth, left: s.scrollLeft, bar: document.querySelector('.arr-ruler button').getBoundingClientRect().width, clash: r.some((x, i) => i && x.left < r[i - 1].right), y: scrollY };
    });
    for (let i = 0; i < 3; i++) await page.click('[aria-label="Agrandir la frise"]');
    const big = await frise();
    check(big.over > 0, 'zoom : la frise dépasse', big);
    await page.locator('.arr-scroll').hover();
    const y = (await frise()).y;
    await page.mouse.wheel(0, 200);
    await page.waitForFunction(() => document.querySelector('.arr-scroll').scrollLeft > 0, null, { timeout: 3000 });
    check((await frise()).y === y, 'molette : défile la frise, pas la page');
    await page.keyboard.down('Control'); await page.mouse.wheel(0, 100); await page.keyboard.up('Control');
    await page.waitForFunction(w => document.querySelector('.arr-ruler button').getBoundingClientRect().width < w, big.bar, { timeout: 3000 });
    check(true, 'Ctrl + molette réduit');
    await page.click('#arrfit');
    let fit = await frise();
    check(fit.over <= 0 && !fit.clash, 'Tout voir : tient dans la largeur', fit);
    for (let i = 0; i < 40; i++) await page.click('#addchain');
    await page.click('#autotoggle');
    await page.click('#fadeout');
    fit = await frise();
    check(fit.over <= 0 && !fit.clash && await page.getAttribute('#arrfit', 'aria-pressed') === 'true', 'Tout voir reste actif quand le morceau s\u2019allonge', fit);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/frise-' + width + '.png', fullPage: true });
    await page.reload(); await page.waitForSelector('.cell[data-v]');
    check(await page.getAttribute('#arrfit', 'aria-pressed') === 'true' && (await frise()).over <= 0, 'zoom mémorisé');
    await page.click('[aria-label="Agrandir la frise"]');
    check(await page.getAttribute('#arrfit', 'aria-pressed') === 'false', 'un zoom quitte Tout voir');

    await page.click('#help');
    check((await page.textContent('#helpkeys')).includes('Ctrl + molette'), 'aide à jour');
    check(!errors.length, 'aucune erreur', errors);
    await ctx.close();
  }
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
  process.exit(fails ? 1 : 0);
})();
