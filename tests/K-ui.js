/* Onglet Partition dans le navigateur : node tests/K-ui.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-K');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
/* rang diatonique écrit : do 4 = 28 */
const D = (letter, octave) => octave * 7 + 'CDEFGAB'.indexOf(letter);

/* Mélodie de démonstration : altérations, points, liaisons, ligatures. */
const demo = () => Zik.app.history.commit('demo', p => {
  p.root = 2; p.scale = 'minor';
  p.patterns.forEach((pat, k) => { pat.bars = k ? 2 : 4; pat.lead = Array(64).fill(null); });
  const put = (k, s, n, len) => { p.patterns[k].lead[s] = { n, v: 0.8, len }; };
  [[0, 74, 2], [2, 73, 2], [4, 74, 2], [6, 76, 2], [8, 77, 6], [14, 71, 2], [16, 70, 1], [17, 72, 1], [18, 73, 1], [19, 74, 1], [20, 81, 3], [23, 79, 1], [24, 77, 2], [26, 76, 4], [30, 85, 2],
    [32, 69, 4], [36, 62, 2], [38, 64, 2], [40, 65, 4], [44, 67, 9], [54, 66, 2], [56, 61, 8]].forEach(x => put(0, ...x));
  put(1, 0, 74, 6); put(1, 6, 73, 2); put(1, 8, 74, 8); put(1, 16, 69, 20);
});

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  async function open(opts) {
    const ctx = await browser.newContext(Object.assign({ acceptDownloads: true }, opts));
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
    page.on('dialog', d => { errors.push('dialogue natif'); d.dismiss(); });
    await page.goto(url); await page.waitForTimeout(500);
    return page;
  }
  const tab = async page => { await page.click('[data-tab="partition"]'); await page.waitForSelector('.sc-sys svg', { timeout: 15000 }); await page.waitForTimeout(250); };

  const page = await open({ viewport: { width: 1440, height: 900 } });
  const st = (i = 0, t = 'lead') => page.evaluate(([i, t]) => Zik.score.events(Zik.app.history.get().patterns[i][t], Zik.app.history.get().patterns[i].bars * 16).map(e => [e.s, e.n, e.len]), [i, t]);
  const same = async (want, label, i, t) => { await page.waitForTimeout(60); const got = await st(i, t); check(JSON.stringify(got) === JSON.stringify(want), label, got); };
  const at = (step, diat, slot = 0) => page.evaluate(a => Zik.scoreTab.point(...a), [slot, step, diat]);
  /* un point sous la fenêtre (le mot d'accueil occupe le haut de la page) : on fait défiler d'abord */
  const click = async (step, diat, slot) => {
    let p = await at(step, diat, slot);
    if (p.y > page.viewportSize().height - 20) { await page.mouse.wheel(0, p.y - page.viewportSize().height / 2); await page.waitForTimeout(200); p = await at(step, diat, slot); }
    await page.mouse.click(p.x, p.y); await page.waitForTimeout(80);
  };
  const drag = async (a, b) => { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 12 }); await page.mouse.up(); await page.waitForTimeout(80); };

  check(await page.evaluate(() => !window.VexFlow), 'VexFlow n\u2019est pas chargé avant l\u2019onglet');
  const names = await page.locator('#tablist [role=tab]').allTextContents();
  check(names[1] === 'Partition', 'onglet placé après la groovebox', names);
  await page.evaluate(() => Zik.app.history.commit('vide', p => { p.root = 0; p.scale = 'major'; p.patterns.forEach(q => { q.lead = Array(64).fill(null); q.bars = 2; }); }));
  await tab(page);
  check(await page.locator('.sc-hint').isVisible(), 'indication quand la partition est vide');

  /* écriture à la souris */
  await click(0, D('E', 4));
  await same([[0, 64, 4]], 'clic sur la première ligne : mi 4, noire');
  await click(4, D('A', 4));
  await click(8, D('F', 5));
  await click(12, D('C', 4));
  await click(16, D('A', 5));
  await same([[0, 64, 4], [4, 69, 4], [8, 77, 4], [12, 60, 4], [16, 81, 4]], 'hauteurs et positions, lignes supplémentaires comprises');
  const head = await page.locator('.sc-note[data-s="4"] .vf-notehead').first().boundingBox();
  const want = await at(4, D('A', 4));
  check(head && Math.abs(head.x + head.width / 2 - want.x) < 8 && Math.abs(head.y + head.height / 2 - want.y) < 8, 'la note gravée est là où l\u2019on a cliqué', [head, want]);
  check((await page.textContent('.sc-info')).startsWith('La 5, noire'), 'note choisie décrite en français', await page.textContent('.sc-info'));
  await page.click('[data-dur="2"]');
  await click(20, D('G', 4)); await click(22, D('B', 4));
  await page.click('button[aria-label="dièse"]');
  await click(24, D('F', 4));
  await same([[0, 64, 4], [4, 69, 4], [8, 77, 4], [12, 60, 4], [16, 81, 4], [20, 67, 2], [22, 71, 2], [24, 66, 2]], 'croches et dièse');
  await click(28, D('F', 4));
  check((await st()).pop()[1] === 66, 'le dièse vaut jusqu\u2019à la fin de la mesure', await st());
  await click(0, D('G', 4));
  check((await st())[0].join() === '0,67,2', 'poser sur une note la remplace', (await st())[0]);
  await page.click('#undo');
  check((await st())[0].join() === '0,64,4', 'annuler rend la note', (await st())[0]);
  await page.click('#sc-erase'); await click(28, D('F', 4)); await page.click('#sc-erase');
  check(!(await st()).some(e => e[0] === 28), 'gomme');
  await page.click('[data-dur="4"]'); await page.click('#sc-dot');
  await click(26, D('D', 5));
  check((await st()).pop().join() === '26,74,6', 'noire pointée', (await st()).pop());
  await page.click('#sc-dot');
  await page.click('#sc-rest'); await click(12, D('B', 4)); await page.click('#sc-rest');
  check(!(await st()).some(e => e[0] === 12), 'silence à la place d\u2019une note');

  /* glisser */
  await drag(await at(4, D('A', 4)), await at(4, D('C', 5)));
  check((await st()).find(e => e[0] === 4)[1] === 72, 'glisser vers le haut change la hauteur', await st());
  await drag(await at(4, D('C', 5)), await at(12, D('C', 5)));
  check((await st()).some(e => e.join() === '12,72,4') && !(await st()).some(e => e[0] === 4), 'glisser à droite déplace dans le temps', await st());
  await page.click('#undo'); await page.click('#undo');
  check((await st()).some(e => e.join() === '4,69,4'), 'deux annulations reviennent au départ', await st());

  /* clavier */
  await click(4, D('A', 4));
  await page.evaluate(() => document.activeElement.blur());
  const pitch = async () => (await st()).find(e => e[0] === 4)[1];
  await page.keyboard.press('ArrowUp'); check(await pitch() === 71, 'flèche haut : degré suivant', await pitch());
  await page.keyboard.press('Shift+ArrowDown'); check(await pitch() === 70, 'Maj + flèche : demi-ton', await pitch());
  await page.keyboard.press('Control+ArrowUp'); check(await pitch() === 82, 'Ctrl + flèche : octave', await pitch());
  await page.keyboard.press('ArrowRight');
  check((await page.textContent('.sc-info')).includes('Fa 5'), 'flèche droite : note suivante', await page.textContent('.sc-info'));
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Delete');
  check(!(await st()).some(e => e[0] === 4), 'Suppr efface la note choisie');
  await page.click('.sc-slotbtn >> nth=1');
  await page.click('#sc-entry');
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press('Digit3');
  for (const k of 'cdefg') await page.keyboard.press('Key' + k.toUpperCase());
  await page.keyboard.press('Digit4'); await page.keyboard.press('KeyA'); await page.keyboard.press('KeyB'); await page.keyboard.press('Digit0'); await page.keyboard.press('KeyC');
  await same([[0, 72, 4], [4, 74, 4], [8, 76, 4], [12, 77, 4], [16, 79, 4], [20, 81, 2], [22, 83, 2], [26, 84, 2]], 'saisie par les lettres : la note la plus proche, le curseur avance', 1);
  check(await page.locator('.sc-caret.on').count() === 1, 'curseur visible');
  await page.click('.sc-keys [data-letter="1"]');
  check((await st(1)).pop().join() === '28,86,2', 'clavier à l\u2019écran : ré', (await st(1)).pop());
  await page.click('#sc-tie');
  check((await st(1)).pop().join() === '28,86,4', 'liaison : la note est prolongée', (await st(1)).pop());
  await page.click('#sc-entry');

  /* même données que la groovebox */
  await page.click('[data-tab="groovebox"]'); await page.click('[data-track="lead"]');
  check(await page.locator('.note[data-s="4"][data-n="74"]').count() === 1, 'la groovebox montre les notes écrites');
  await page.click('.note[data-s="4"][data-n="74"]'); await page.click('.note[data-s="4"][data-n="74"]');
  await tab(page);
  check(await page.locator('.sc-note[data-s="4"]').count() === 0 && await page.locator('.sc-note[data-s="0"]').count() === 1, 'la partition suit la groovebox');

  /* quatre motifs et basse */
  await page.evaluate(demo);
  await page.click('.sc-bar .btn:text-is("Quatre motifs")'); await page.waitForTimeout(200);
  check((await page.locator('.sc-slot').allTextContents()).join() === 'Motif A,Motif B,Motif C,Motif D', 'quatre motifs étiquetés');
  await page.click('[data-dur="4"]');
  await click(4, D('A', 4), 2);
  await same([[4, 69, 4]], 'écriture dans le motif C', 2);
  await page.screenshot({ path: path.join(SHOTS, 'clair-1440.png') });
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.screenshot({ path: path.join(SHOTS, 'sombre-1440.png') });
  await page.evaluate(() => { delete document.documentElement.dataset.theme; });
  await page.click('.sc-bar .btn:text-is("Basse")'); await page.waitForTimeout(200);
  await page.evaluate(() => Zik.app.history.commit('basse vide', p => { p.patterns.forEach(q => { q.bass = Array(64).fill(null); }); p.root = 0; p.scale = 'major'; }));
  await page.waitForTimeout(150);
  await click(0, D('G', 2), 0);
  await same([[0, 31, 4]], 'clé de fa 8vb : sol écrit sur la première ligne, entendu une octave plus bas', 0, 'bass');
  await page.click('.sc-bar .btn:text-is("Mélodie")'); await page.click('.sc-bar .btn:text-is("Motif")');
  await page.evaluate(demo); await page.waitForTimeout(200);

  /* lecture */
  const before = await page.evaluate(() => JSON.stringify(Zik.app.history.get()));
  await page.click('#play');
  await page.waitForSelector('.sc-note.sc-playing', { timeout: 20000 });
  check(await page.locator('.sc-head.on').count() === 1, 'tête de lecture visible');
  const seen = new Set();
  for (let i = 0; i < 25; i++) { seen.add(await page.evaluate(() => { const n = document.querySelector('.sc-note.sc-playing'); return n && n.dataset.s; })); await page.waitForTimeout(100); }
  check(seen.size > 3, 'la note jouée suit la lecture', [...seen]);
  await page.screenshot({ path: path.join(SHOTS, 'lecture.png') });
  await page.click('#play'); await page.waitForTimeout(200);
  check(await page.locator('.sc-playing').count() === 0 && await page.locator('.sc-head.on').count() === 0, 'arrêt : plus rien d\u2019allumé');
  await page.click('#sc-solo');
  await page.waitForFunction(() => Zik.app.engine.playing && Zik.app.engine.project.mix.lead.solo, null, { timeout: 10000 });
  check(true, 'mélodie seule');
  await page.click('#sc-solo'); await page.waitForTimeout(200);
  check(await page.evaluate(() => !Zik.app.engine.playing && !Zik.app.engine.project.mix.lead.solo), 'retour à l\u2019état précédent');
  check(await page.evaluate(() => JSON.stringify(Zik.app.history.get())) === before, 'l\u2019écoute seule ne modifie pas le projet');

  /* sons, noms, exports, vider */
  await page.click('.sc-slotbtn >> nth=0');
  const opts = await page.locator('.sc-sound option').allTextContents();
  check(opts[0] === 'Piano à queue' && opts[1] === 'Vibraphone', 'instruments en tête', opts.slice(0, 6));
  await page.selectOption('.sc-sound', 'smp:piano');
  check(await page.evaluate(() => Zik.app.history.get().sound.lead) === 'smp:piano', 'choix du son de la mélodie');
  await page.click('#sc-names');
  check((await page.locator('.sc-name').allTextContents()).slice(0, 3).join() === 'ré,do♯,ré', 'noms des notes', (await page.locator('.sc-name').allTextContents()).slice(0, 5));
  let [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sc-svg')]);
  let text = fs.readFileSync(await dl.path(), 'utf8');
  check(/\.svg$/.test(dl.suggestedFilename()) && text.includes('@font-face') && /<svg[^>]* x="20"/.test(text), 'export SVG', dl.suggestedFilename());
  fs.writeFileSync(path.join(SHOTS, 'export.svg'), text);
  const view = await open({ viewport: { width: 1200, height: 400 } });
  await view.goto('file://' + path.join(SHOTS, 'export.svg')).catch(() => {});
  await view.waitForTimeout(400); await view.screenshot({ path: path.join(SHOTS, 'export.png') }); await view.close();
  [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sc-xml')]);
  text = fs.readFileSync(await dl.path(), 'utf8');
  check(/\.musicxml$/.test(dl.suggestedFilename()) && text.includes('<fifths>-1</fifths>') && text.includes('<tie type="start"/>'), 'export MusicXML', dl.suggestedFilename());
  await page.click('#sc-clear'); await page.click('dialog[open] .btn.accent');
  await same([], 'vider la partition');
  await page.click('#undo');
  check((await st()).length === 22, 'vider s\u2019annule', (await st()).length);

  /* téléphone : toucher, défilement, largeur */
  for (const [w, h, scheme, name] of [[390, 844, 'light', 'clair-390'], [390, 844, 'dark', 'sombre-390'], [360, 740, 'light', 'clair-360']]) {
    const m = await open({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true, colorScheme: scheme });
    await m.evaluate(demo);
    await tab(m);
    check(await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' : rien ne déborde');
    const small = await m.evaluate(() => [...document.querySelectorAll('#view-partition button, #view-partition select, #tablist button')].filter(b => b.offsetParent && (b.getBoundingClientRect().height < 43.5 || b.getBoundingClientRect().width < 43.5)).map(b => b.textContent));
    check(!small.length, name + ' : cibles de 44 px', small);
    await m.locator('.sc-paper').evaluate(e => e.scrollIntoView({ block: 'start' }));
    await m.evaluate(() => scrollBy(0, -10));
    await m.screenshot({ path: path.join(SHOTS, name + '.png') });
    if (w === 390 && scheme === 'light') {
      await m.evaluate(() => Zik.app.history.commit('vide', p => { p.patterns[0].lead = Array(64).fill(null); }));
      await m.waitForTimeout(150);
      const q = await m.evaluate(a => Zik.scoreTab.point(0, 4, a), D('A', 4));
      await m.touchscreen.tap(q.x, q.y); await m.waitForTimeout(150);
      let ev = await m.evaluate(() => Zik.app.history.get().patterns[0].lead.map((e, i) => e && [i, e.n, e.len]).filter(Boolean));
      check(JSON.stringify(ev) === '[[4,69,4]]', 'toucher pose une note', ev);
      const q2 = await m.evaluate(a => Zik.scoreTab.point(0, 4, a), D('A', 4));
      await m.touchscreen.tap(q2.x, q2.y); await m.waitForTimeout(150);
      check(await m.locator('#sc-del').isVisible(), 'toucher à nouveau choisit la note');
      /* faire défiler depuis la portée vide, déplacer une note du doigt */
      const cdp = await m.context().newCDPSession(m);
      const swipe = async (x, y, dy) => {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        for (let i = 1; i <= 10; i++) { await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + dy * i / 10 }] }); await m.waitForTimeout(16); }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await m.waitForTimeout(500);
      };
      const n0 = await m.evaluate(a => Zik.scoreTab.point(0, 4, a), D('A', 4));
      const y0 = await m.evaluate(() => scrollY);
      await swipe(n0.x, n0.y, -30);
      ev = await m.evaluate(() => Zik.app.history.get().patterns[0].lead[4]);
      check(ev && ev.n > 69 && await m.evaluate(() => scrollY) === y0, 'glisser une note du doigt la déplace sans faire défiler', [ev, y0]);
      const free = await m.evaluate(() => { const r = document.querySelector('.sc-sys:nth-child(2) svg').getBoundingClientRect(); return { x: r.right - 40, y: r.top + 8 }; });
      const count = await m.evaluate(() => JSON.stringify(Zik.app.history.get().patterns[0].lead));
      await swipe(free.x, free.y, -150);
      check(await m.evaluate(() => scrollY) > y0 && await m.evaluate(() => JSON.stringify(Zik.app.history.get().patterns[0].lead)) === count, 'la page défile sans écrire');
    }
    await m.context().close();
  }

  check(!errors.length, 'aucune erreur dans la console', [...new Set(errors)].slice(0, 8));
  console.log('Captures : ' + SHOTS);
  console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
  await browser.close(); server.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
