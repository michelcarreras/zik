// Onglet « Synthé » dans la vraie application : câblage, annulation, préréglages, jeu, captures
const { serve, launch } = require('./G-common');
const OUT = process.env.OUT || '/tmp/g-shots';
require('fs').mkdirSync(OUT, { recursive: true });
let fail = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };

async function open(browser, url, opts) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) page.errors.push(m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
  await page.addInitScript(() => { localStorage.setItem('zik.avance', '1'); localStorage.setItem('zik.synthview', 'cables'); });   // ce test porte sur les câbles
  await page.goto(url + '/app/index.html');
  await page.evaluate(() => {          // capture l'instance jouée et le projet
    const c = Zik.modular.create;
    window.__inst = [];
    Zik.modular.create = (...a) => { const i = c(...a); const an = a[0].createAnalyser(); i.output.connect(an); i.an = an; window.__inst.push(i); return i; };
    const t = Zik.tabs.find((t) => t.id === 'synthe'), m = t.mount;
    t.mount = (el, app) => { window.__app = app; m(el, app); };
  });
  await page.getByRole('tab', { name: 'Synthé' }).click();
  await page.waitForSelector('.mo-mod');
  await page.waitForTimeout(300);
  return page;
}
const cur = (page) => page.evaluate(() => {
  const p = __app.history.get(), a = (p.patches || []).find((x) => x.id === 'atelier');
  return { patches: p.patches || [], sound: p.sound, draft: a && a.patch };
});
const level = (page) => page.evaluate(() => {
  const i = __inst[__inst.length - 1]; if (!i) return 0;
  const b = new Float32Array(2048); i.an.getFloatTimeDomainData(b); return Math.max(...b.map(Math.abs));
});
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

(async () => {
  const { server, url } = await serve();
  const browser = await launch();

  /* ordinateur */
  let page = await open(browser, url, { viewport: { width: 1440, height: 900 } });
  await page.screenshot({ path: OUT + '/desk-1.png' });
  check(await page.locator('.mo-mod').count() === 6 && await page.locator('.mo-cable').count() === 7, 'patch de départ : 6 modules, 7 câbles');
  check(await overflow(page) <= 0, 'pas de débordement à 1440');

  // ajout d'un module puis câblage en tirant
  await page.selectOption('.mo-add', 'lfo');
  await page.getByRole('button', { name: 'Tout voir' }).click();
  const jack = (m, p, d) => page.locator(`.mo-jack[data-mod="${m}"][data-port="${p}"][data-dir="${d}"]`);
  const drag = async (a, b) => {
    const x = await a.boundingBox(), y = await b.boundingBox();
    await page.mouse.move(x.x + x.width / 2, x.y + x.height / 2); await page.mouse.down();
    await page.mouse.move(y.x + y.width / 2, y.y + y.height / 2, { steps: 8 });
  };
  await drag(jack('lfo1', 'sortie', 'out'), jack('f', 'coupure', 'in'));
  check(await page.locator('.mo-jack.mo-ok').count() > 2, 'entrées compatibles mises en évidence pendant le tirage');
  await page.screenshot({ path: OUT + '/desk-drag.png' });
  await page.mouse.up();
  const has = async () => (await cur(page)).draft.cables.some((c) => c.from[0] === 'lfo1' && c.to[1] === 'coupure');
  check(await has(), 'câble posé en tirant');
  await page.getByRole('button', { name: 'Annuler', exact: true }).last().click();
  check(!(await has()), 'annuler retire le câble');
  await page.getByRole('button', { name: 'Rétablir', exact: true }).last().click();
  check(await has(), 'rétablir le remet');
  // clic sortie puis clic entrée
  await jack('lfo1', 'sortie', 'out').click(); await jack('o', 'pwm', 'in').click();
  check((await cur(page)).draft.cables.some((c) => c.to[0] === 'o' && c.to[1] === 'pwm'), 'clic puis clic');
  // clavier : liste sur l'entrée
  await page.getByLabel('Source de l’entrée FM de Oscillateur').selectOption('lfo1 sortie');
  check((await cur(page)).draft.cables.some((c) => c.to[1] === 'fm'), 'branchement par liste');
  const n = (await cur(page)).draft.cables.length;
  const pt = await page.evaluate(() => {
    for (const p of document.querySelectorAll('.mo-hit')) for (let f = 0.5; f < 0.95; f += 0.07) {
      const q = p.getPointAtLength(p.getTotalLength() * f), m = p.getScreenCTM(), x = q.x * m.a + m.e, y = q.y * m.d + m.f;
      if (document.elementFromPoint(x, y) === p) return { x, y };
    }
  });
  await page.mouse.click(pt.x, pt.y);
  check((await cur(page)).draft.cables.length === n - 1, 'clic sur un câble : retiré');
  // déplacement et suppression
  const head = page.locator('.mo-mod[data-id="lfo1"] .mo-head'), hb = await head.boundingBox();
  const before = (await cur(page)).draft.modules.find((m) => m.id === 'lfo1');
  await page.mouse.move(hb.x + 20, hb.y + 10); await page.mouse.down(); await page.mouse.move(hb.x + 90, hb.y + 70, { steps: 5 }); await page.mouse.up();
  const after = (await cur(page)).draft.modules.find((m) => m.id === 'lfo1');
  check(after.x !== before.x && after.y !== before.y, 'module déplacé par son titre');
  await page.getByRole('button', { name: 'Dupliquer LFO' }).click();
  check((await cur(page)).draft.modules.filter((m) => m.type === 'lfo').length === 2, 'dupliquer');
  await page.getByRole('button', { name: 'Retirer LFO 2' }).click();
  check((await cur(page)).draft.modules.filter((m) => m.type === 'lfo').length === 1, 'retirer');
  // potentiomètre
  const knob = page.locator('.mo-mod[data-id="f"] [role=slider]').first();
  await knob.focus(); await page.keyboard.press('ArrowUp'); await page.waitForTimeout(700);
  check((await cur(page)).draft.modules.find((m) => m.id === 'f').params.coupure !== 900, 'réglage enregistré');

  // préréglages
  for (const id of ['acide', 'sequence', 'nappe']) {
    await page.selectOption('.mo-preset', 'r:' + id);
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${OUT}/desk-${id}.png` });
  }
  check((await cur(page)).draft.modules.some((m) => m.type === 'super'), 'préréglage chargé');

  // jeu au clavier de l'ordinateur
  await page.locator('.mo-help').click();
  await page.keyboard.down('KeyZ');
  for (let i = 0; i < 100 && !(await level(page) > 0.02); i++) await page.waitForTimeout(200);
  check(await level(page) > 0.02, 'une touche (event.code) produit du son : ' + (await level(page)).toFixed(3));
  await page.screenshot({ path: OUT + '/desk-play.png' });
  await page.keyboard.up('KeyZ'); await page.waitForTimeout(4500);
  check(await level(page) < 0.02, 'relâchée, elle s’éteint');
  await page.getByRole('button', { name: 'Tenir la note' }).click(); await page.waitForTimeout(2200);
  check(await level(page) > 0.02, 'tenue (drone)');
  await page.getByRole('button', { name: 'Tenir la note' }).click();
  // souris sur le clavier
  await page.locator('.mo-wk').nth(3).click();

  // enregistrer et utiliser dans le morceau
  await page.fill('.mo-name', 'Ma nappe'); await page.locator('.mo-name').press('Tab');
  await page.getByRole('button', { name: 'Utiliser dans le morceau' }).click();
  let c = await cur(page);
  const mine = c.patches.find((p) => p.name === 'Ma nappe' && p.id !== 'atelier');
  check(mine && c.sound.lead === 'mod:' + mine.id, 'son.lead = mod:<id>');
  await page.selectOption('.mo-preset', 'r:wobble');
  c = await cur(page);
  check(c.patches.find((p) => p.id === mine.id).patch.modules.some((m) => m.type === 'super'), 'charger un autre préréglage n’écrase pas le patch utilisé');
  await page.click('#play'); await page.waitForFunction(() => __app.engine.playing, null, { timeout: 20000 }); await page.waitForTimeout(800);
  const st = await page.evaluate(() => ({ playing: !!__app.engine.playing, missing: __app.engine.missing }));
  check(st.playing && !st.missing.length, 'le morceau joue avec le patch ' + JSON.stringify(st));
  await page.click('#play');

  // rendu hors ligne par le moteur : la piste du patch s'entend
  const off = await page.evaluate(async () => {
    const p = JSON.parse(JSON.stringify(__app.history.get()));
    for (const k in p.mix) p.mix[k].mute = k !== 'lead';
    if (!p.patterns[0].lead.some(Boolean)) p.patterns[0].lead[0] = { n: 60, v: 0.8, len: 8 };
    await __app.engine.loadFor(p);
    const b = await __app.engine.render(p, { mode: 'pattern', slot: 0, loops: 1, sampleRate: 44100, tail: 1 });
    let m = 0; for (const v of b.getChannelData(0)) m = Math.max(m, Math.abs(v));
    return m;
  });
  check(off > 0.02 && off <= 1, 'export hors ligne avec le patch : crête ' + off.toFixed(3));

  // thème sombre
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.selectOption('.mo-preset', 'r:cloche'); await page.waitForTimeout(200);
  await page.screenshot({ path: OUT + '/desk-dark.png' });
  check(!page.errors.length, 'aucune erreur console (ordinateur) ' + page.errors.join(' | '));
  await page.context().close();

  /* téléphone */
  page = await open(browser, url, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await page.screenshot({ path: OUT + '/phone-1.png' });
  await page.screenshot({ path: OUT + '/phone-full.png', fullPage: true });
  check(await overflow(page) <= 0, 'pas de débordement à 390');
  const sizes = await page.evaluate(() => [...document.querySelectorAll('.mo-root button, .mo-root select, .mo-root input.field')].filter((e) => e.offsetParent && !e.closest('.mo-keys') && !e.closest('.knob'))
    .filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.className + ' ' + e.textContent.slice(0, 20)));
  check(!sizes.length, 'cibles de 44 px : ' + sizes.slice(0, 5).join(', '));
  await page.locator('.mo-jack[data-mod="o"][data-port="sortie"]').tap();
  await page.screenshot({ path: OUT + '/phone-armed.png' });
  await page.locator('.mo-jack[data-mod="a"][data-port="entree"]').tap();
  check((await cur(page)).draft.cables.some((c) => c.from[0] === 'o' && c.to[0] === 'a'), 'toucher puis toucher');
  await page.setViewportSize({ width: 360, height: 740 }); await page.waitForTimeout(200);
  check(await overflow(page) <= 0, 'pas de débordement à 360');
  await page.locator('.mo-keys').scrollIntoViewIfNeeded();
  await page.screenshot({ path: OUT + '/phone-keys.png' });
  check(!page.errors.length, 'aucune erreur console (téléphone) ' + page.errors.join(' | '));

  await browser.close(); server.close();
  console.log(fail ? fail + ' échec(s)' : 'TOUT PASSE'); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
