// Vues du synthé : modèle (chaîne, carré) puis façade, courbes, chaîne et carré dans l'application
const { serve, launch } = require('./G-common');
const OUT = process.env.OUT || '/tmp/g-shots';
require('fs').mkdirSync(OUT, { recursive: true });
let fail = 0;
const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };

(async () => {
  const { server, url } = await serve();
  const browser = await launch();
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
  const errors = [];
  await page.addInitScript(() => localStorage.setItem('zik.avance', '1'));   // la vue Câbles est derrière « Avancé »
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/fonts\.g|Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.route(/fonts\.(googleapis|gstatic)/, (r) => r.abort());
  await page.goto(url + '/app/index.html');

  // modèle : chaque préréglage se découpe, et un effet s'ajoute, bouge et se retire sans casser la chaîne
  const model = await page.evaluate(() => {
    const M = Zik.synthModel, bad = [];
    for (const pr of Zik.modular.PRESETS) {
      const p = JSON.parse(JSON.stringify(pr.patch)), before = M.analyse(p, 0).chain.map((m) => m.id), cables = p.cables.length;
      if (!before.length) bad.push(pr.id + ' sans chaîne');
      const id = M.addPedal(p, 'chorus', 0, 0);
      if (M.analyse(p, 0).chain[0].id !== id) bad.push(pr.id + ' ajout');
      M.movePedal(p, id, 1, 0);
      if (M.analyse(p, 0).chain[1].id !== id) bad.push(pr.id + ' déplacement');
      M.removePedal(p, id, 0);
      if (M.analyse(p, 0).chain.map((m) => m.id).join() !== before.join() || p.cables.length !== cables) bad.push(pr.id + ' retrait');
    }
    return { bad, w: M.weights(0, 0), l: M.levels([1, 1, 1, 1], 0, 0) };
  });
  check(!model.bad.length, 'chaîne sur les préréglages ' + model.bad.join(', '));
  check(model.w.join() === '1,0,0,0' && model.l[0] <= 1 && model.l[1] === 0, 'poids aux coins');

  await page.evaluate(() => {
    const c = Zik.modular.create;
    Zik.modular.create = (...a) => { const i = c(...a); const an = a[0].createAnalyser(); i.output.connect(an); i.an = an; window.__i = i; return i; };
    const t = Zik.tabs.find((t) => t.id === 'synthe'), m = t.mount;
    t.mount = (el, app) => { window.__app = app; m(el, app); };
  });
  const level = () => page.evaluate(() => { const b = new Float32Array(2048); __i.an.getFloatTimeDomainData(b); return Math.max(...b.map(Math.abs)); });
  const draft = () => page.evaluate(() => { const e = (__app.history.get().patches || []).find((x) => x.id === 'atelier'); return e && e.patch; });
  const shot = (n) => page.screenshot({ path: OUT + '/vue-' + n + '.png' });
  const view = async (n) => { await page.getByRole('button', { name: n, exact: true }).click(); await page.waitForTimeout(250); };

  await page.getByRole('tab', { name: 'Synthé' }).click();
  await page.waitForSelector('.sv-facade');
  check(await page.locator('.sv-block').count() === 6, 'façade à l’ouverture, les six modules');
  await shot('facade');

  // tirer la courbe du filtre
  const box = await page.locator('.sv-curve[data-curve="filtre"]').boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3, { steps: 6 });
  await page.mouse.up();
  let p = await draft();
  const f = p && p.modules.find((m) => m.type === 'filtre').params;
  check(f && f.coupure > 3000 && f.res > 0.6, 'courbe du filtre : coupure ' + (f && f.coupure) + ', résonance ' + (f && f.res));

  await page.getByRole('button', { name: 'Tenir la note' }).click();
  await page.waitForTimeout(1200);
  check(await level() > 0.02, 'la façade sonne');

  await view('Courbes');
  const env = await page.locator('.sv-curve[data-curve="env"] .sv-dot[data-h="0"]').boundingBox();
  await page.mouse.move(env.x + env.width / 2, env.y + env.height / 2);
  await page.mouse.down();
  await page.mouse.move(env.x + 40, env.y, { steps: 5 });
  await page.mouse.up();
  p = await draft();
  check(p.modules.find((m) => m.type === 'env').params.a > 0.02, 'attaque tirée : ' + p.modules.find((m) => m.type === 'env').params.a);
  await shot('courbes');

  await view('Chaîne');
  await page.locator('.sv-add').last().selectOption('reverbe');
  p = await draft();
  check(p.modules.some((m) => m.type === 'reverbe'), 'réverbe ajoutée en bout de chaîne');
  await page.waitForTimeout(600);
  check(await level() > 0.02, 'la chaîne sonne');
  await shot('chaine');
  await page.getByRole('button', { name: 'Retirer', exact: true }).last().click();
  check(!(await draft()).modules.some((m) => m.type === 'reverbe'), 'réverbe retirée');

  await view('Carré');
  await shot('carre-avant');
  await page.getByRole('button', { name: 'Mélanger ces quatre sons' }).click();
  await page.waitForTimeout(800);
  p = await draft();
  check(p.modules.some((m) => m.id === 'carre') && p.modules.length <= 64 && p.cables.length <= 128, 'carré créé : ' + p.modules.length + ' modules, ' + p.cables.length + ' câbles');
  check(await level() > 0.02, 'le carré sonne');
  const pad = await page.locator('.sv-pad').boundingBox();
  await page.mouse.move(pad.x + pad.width / 2, pad.y + pad.height / 2);
  await page.mouse.down();
  await page.mouse.move(pad.x + 2, pad.y + 2, { steps: 5 });
  await page.mouse.up();
  p = await draft();
  const q = p.modules.find((m) => m.id === 'carre').params;
  check(q.x === 0 && q.y === 0 && q.n1 > 0.3 && q.n2 === 0 && q.coin1 === 'r:nappe', 'point amené dans le coin : ' + [q.n1, q.n2, q.n3, q.n4]);
  await page.waitForTimeout(500);
  check(await level() > 0.02, 'le coin sonne seul');
  await shot('carre');
  await page.locator('.sv-c2 select').selectOption('r:reese');
  check((await draft()).modules.find((m) => m.id === 'carre').params.coin2 === 'r:reese', 'coin remplacé');

  await view('Façade');
  check(await page.locator('.sv-corners .btn').count() === 4, 'façade d’un carré : choix du coin');
  await shot('facade-carre');
  await view('Câbles');
  await page.waitForTimeout(500);
  check(await page.locator('.mo-mod').count() > 20 && await page.locator('.mo-cable').count() > 20, 'câbles : le carré est visible');
  await shot('cables');

  // la vue choisie est retenue
  await page.reload();
  await page.getByRole('tab', { name: 'Synthé' }).click();
  await page.waitForSelector('.mo-mod');
  check(true, 'vue retenue au rechargement');

  check(!errors.length, 'aucune erreur ' + errors.join(' | '));
  await browser.close();
  server.close();
  process.exit(fail ? 1 : 0);
})();
