/* Retours de deux testeurs, un essai par point : node tests/N-ui.js [dossier des captures] [dossier app] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-N');
const APP = process.argv[3] || path.join(__dirname, '..', 'app');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const serve = () => new Promise(resolve => {
  const server = http.createServer((req, res) => {
    const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
    if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  server.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', server }));
});
function wavFile() {
  const n = 4410, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 20000 * (1 - i / n)), 44 + i * 2);
  const f = path.join(os.tmpdir(), 'zik-n-son.wav'); fs.writeFileSync(f, b); return f;
}
const D = (letter, octave) => octave * 7 + 'CDEFGAB'.indexOf(letter);

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const context = async (vp = { width: 1440, height: 900 }) => {
    const ctx = await browser.newContext({ viewport: vp, acceptDownloads: true });
    await ctx.addInitScript(() => localStorage.setItem('zik.avance', '1'));   // tous les onglets
    return ctx;
  };
  const open = async ctx => {
    const p = await ctx.newPage();
    p.setDefaultTimeout(6000);
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(url); await p.waitForTimeout(600);
    return p;
  };
  /* chaque point est indépendant : un échec n'arrête pas les suivants */
  const step = async (name, fn) => {
    console.log('-- ' + name);
    const ctx = await context();
    try { await fn(await open(ctx), ctx); }
    catch (e) { check(false, name, e.message.split('\n')[0]); }
    await ctx.close();
  };
  const P = (page, fn) => page.evaluate(`(() => { const p = Zik.app.history.get(); return ${fn}; })()`);
  const set = (page, fn) => page.evaluate(`Zik.app.history.commit('essai' + Math.random(), p => { ${fn} })`);
  const shot = async (page, name) => { await page.screenshot({ path: path.join(SHOTS, name + '.png') }); };
  const closeIntro = async page => { if (await page.locator('#introclose').count()) await page.click('#introclose'); };

  await step('1. deux onglets', async (a, ctx) => {
    await closeIntro(a);
    await set(a, 'p.name = "Départ"');
    await a.waitForTimeout(600);
    const b = await open(ctx);
    await set(a, 'p.name = "Version A"');
    await a.waitForTimeout(700);
    await set(b, 'p.name = "Version B"');
    await b.waitForTimeout(700);
    const stored = () => a.evaluate(() => ({ auto: JSON.parse(localStorage.getItem('zik.autosave')).name, saved: Zik.state.listSaved().map(x => x.name) }));
    let s = await stored();
    check(s.auto === 'Version A', 'le second onglet n’écrase pas le premier', s);
    check(s.saved.some(n => n.startsWith('Version B')), 'sa version est rangée en copie', s.saved);
    check(await b.locator('#conflict').isVisible(), 'bandeau dans l’onglet en retard');
    await shot(b, 'conflit-1440');
    await b.reload(); await b.waitForTimeout(600);
    check(await P(b, 'p.name') === 'Version B' && await b.locator('#conflict').isVisible(), 'rechargé, l’onglet retrouve son travail et le bandeau');
    await b.click('#keepmine'); await b.waitForTimeout(600);
    s = await stored();
    check(s.auto === 'Version B' && s.saved.some(n => n.startsWith('Version A')), '« Garder celle-ci » : l’autre devient une copie', s);
    check(await a.locator('#conflict').isVisible(), 'le premier onglet est prévenu à son tour');
    await a.click('#loadother'); await a.waitForTimeout(600);
    s = await stored();
    check(await P(a, 'p.name') === 'Version B' && s.auto === 'Version B' && !await a.locator('#conflict').isVisible(), '« Charger l’autre version »', s);
    check(!await b.locator('#conflict').isVisible(), 'pas de va-et-vient entre les onglets');
  });

  await step('2. raccourcis depuis une liste, un bouton, une case', async page => {
    await closeIntro(page);
    const playing = () => page.evaluate(() => Zik.app.engine.playing);
    const space = async label => {
      await page.keyboard.press('Space');
      /* la première lecture charge les sons : on attend qu'elle parte */
      const on = await page.waitForFunction(() => Zik.app.engine.playing, null, { timeout: 15000 }).then(() => true, () => false);
      check(on, 'Espace lance la lecture ' + label);
      if (on) { await page.keyboard.press('Space'); await page.waitForTimeout(300); }
    };
    await page.click('#root'); await page.selectOption('#root', '2'); await page.waitForTimeout(100);
    check(await page.evaluate(() => document.activeElement === document.body), 'la liste choisie à la souris rend le clavier');
    await space('après la tonalité');
    await page.focus('#scale'); await page.selectOption('#scale', 'phrygian');
    await space('avec la liste de la gamme au clavier');
    await page.focus('#style'); await page.keyboard.press('Control+z');
    check(await P(page, 'p.scale') !== 'phrygian', 'Ctrl+Z avec le focus sur la liste des styles');
    await page.click('#patmore'); await page.click('#copy'); await space('avec le focus sur un bouton');
    await page.focus('#follow'); await space('avec le focus sur une case');
    await page.focus('#dj'); await space('avec le focus sur un curseur');
    await page.click('button:text-is("Roll 1/8")'); await space('après un clic sur Roll');
    for (const tab of ['partition', 'sons', 'decoupe', 'synthe', 'code']) {
      await page.click('#tabbtn-' + tab); await page.waitForTimeout(400);
      const sel = page.locator('#view-' + tab + ' select:visible').first();
      if (await sel.count()) await sel.focus(); else await page.focus('#tabbtn-' + tab);
      await space('dans l’onglet ' + tab);
    }
  });

  await step('2 bis. cadre de focus : clavier seulement', async page => {
    await closeIntro(page);
    const ring = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
    const tag = () => page.evaluate(() => document.activeElement.tagName);
    await page.click('#tabbtn-synthe'); await page.locator('#view-synthe button:visible:text-is("Carré")').click();
    await page.click('.sv-start button');
    const sel = 'select[aria-label="Son du coin haut droite"]';
    await page.click(sel);
    check(await ring() === 'none', 'liste ouverte à la souris : pas de cadre', await ring());
    const next = await page.$eval(sel, s => s.options[(s.selectedIndex + 1) % s.options.length].value);
    await page.selectOption(sel, next); await page.waitForTimeout(200);
    check(await tag() === 'BODY', 'après le choix, la liste reconstruite rend le focus', await tag());
    await page.click('#scale'); await page.keyboard.press('Escape'); await page.keyboard.press('Space'); await page.keyboard.press('Space');
    check(await ring() === 'none', 'liste refermée sans choix puis Espace : pas de cadre', await ring());
    await page.keyboard.press('Tab');
    check(await ring() === 'solid', 'Tab : le cadre revient', await ring());
    await page.focus(sel); await page.selectOption(sel, { index: 0 }); await page.waitForTimeout(200);
    check(await tag() === 'SELECT' && await ring() === 'solid', 'choix au clavier : focus et cadre gardés', await tag());
  });

  await step('3. le .json emporte les sons personnels', async (page, ctx) => {
    await closeIntro(page);
    await page.click('[aria-label="Réglages du son : Caisse"]');
    await page.locator('dialog input[type=file]').setInputFiles(wavFile()); await page.waitForTimeout(900);
    await page.click('dialog >> text=Fermer');
    await page.click('#export');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#expjson')]);
    await page.click('#expdlg .dlg-head .btn');
    const file = await dl.path(), data = JSON.parse(fs.readFileSync(file, 'utf8'));
    check(data.sounds && data.sounds.length === 1 && data.sounds[0].data.length > 1000, 'le fichier contient le son');
    const other = await context(), q = await open(other);
    const load = async (f) => {
      await q.click('#pmore'); await q.click('#nm-open'); await q.locator('#openfile').setInputFiles(f); await q.waitForTimeout(900);
      if (await q.locator('dialog[open]').count()) await q.click('dialog >> text=Fermer');
    };
    await closeIntro(q);
    await load(file);
    const got = await q.evaluate(async () => { const r = Zik.app.history.get().voices.snare.sample; const g = r && await Zik.library.get(r.slice(5)); return { r, size: g && g.arrayBuffer.byteLength }; });
    check(got.size === 4410 * 2 + 44, 'ailleurs, le son est rétabli', got);
    /* même identifiant, autre contenu : le son importé reçoit un autre identifiant */
    const bytes = Buffer.from(data.sounds[0].data, 'base64'); bytes[100] ^= 1;
    data.sounds[0].data = bytes.toString('base64');
    const f2 = path.join(os.tmpdir(), 'zik-n-remap.json'); fs.writeFileSync(f2, JSON.stringify(data));
    await load(f2);
    check(await P(q, 'p.voices.snare.sample') !== got.r && (await q.evaluate(() => Zik.library.list())).length === 2, 'identifiant déjà pris : remplacé');
    data.sounds[0].data = '<pas du base64>'; data.name = 'Refusé';
    fs.writeFileSync(f2, JSON.stringify(data));
    await load(f2);
    check(await P(q, 'p.name') !== 'Refusé', 'son abîmé : fichier refusé');
    delete data.sounds; data.name = 'Ancien'; fs.writeFileSync(f2, JSON.stringify(data));
    await load(f2);
    check(await P(q, 'p.name') === 'Ancien', 'un ancien fichier sans sons se charge');
    await other.close();
  });

  await step('4. piano-roll : choisir, déplacer, effacer', async page => {
    await closeIntro(page);
    await set(page, 'p.patterns[0].lead.fill(null)');
    await page.click('[data-track="lead"]');
    const pt = async (col, row) => {
      await page.locator('#lane').scrollIntoViewIfNeeded();
      const b = await page.locator('#lane').boundingBox(), box = await page.locator('.rollbox').boundingBox();
      const rows = await page.locator('.lane .lr').count(), rh = b.height / rows, first = Math.ceil((box.y - b.y) / rh) + 1;
      return { x: b.x + (col + 0.4) * b.width / 16, y: b.y + (first + row + 0.5) * rh };
    };
    const one = () => P(page, 'p.patterns[0].lead.map((e, i) => e && i).filter(x => x !== null)');
    const click = async (p, o) => { await page.mouse.click(p.x, p.y, o); await page.waitForTimeout(600); };
    const a = await pt(2, 2);
    await click(a); await click(a);
    check((await one()).join() === '2' && await page.locator('.note.sel').count() === 1, 'recliquer la note la garde, choisie', await one());
    await shot(page, 'piano-roll-1440');
    await page.keyboard.press('Delete');
    check(!(await one()).length, 'Suppr efface');
    await click(a); await page.keyboard.press('Backspace');
    check(!(await one()).length, 'Retour arrière efface');
    await click(a); await page.mouse.dblclick(a.x, a.y); await page.waitForTimeout(600);
    check(!(await one()).length, 'double-clic efface', await one());
    await click(a); await click(a, { button: 'right' });
    check(!(await one()).length && !await page.locator('dialog[open]').count(), 'clic droit efface');
    await click(a);
    const b = await pt(6, 4);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 8 }); await page.mouse.up();
    check((await one()).join() === '6', 'glisser déplace', await one());
    check((await page.textContent('#rollhint')).includes('Suppr'), 'ligne d’aide');
  });

  await step('5. basse écrite à l’octave', async page => {
    await closeIntro(page);
    await set(page, 'p.root = 0; p.scale = "major"; p.patterns[0].bass.fill(null); p.patterns[0].bass[0] = { n: 36, v: 0.8, len: 4, slide: false }');
    await page.click('#tabbtn-partition'); await page.waitForSelector('.sc-sys svg', { timeout: 15000 });
    await page.click('.sc-bar .btn:text-is("Basse")'); await page.waitForTimeout(300);
    const at = await page.evaluate(d => Zik.scoreTab.point(0, 0, d), D('C', 3));
    const head = await page.locator('.sc-note[data-s="0"] .vf-notehead').first().boundingBox();
    check(Math.abs(head.y + head.height / 2 - at.y) < 6, 'do 2 gravé à la place du do 3', [head.y, at.y]);
    await shot(page, 'basse-8vb-1440');
    const xml = await page.evaluate(() => { const p = Zik.app.history.get(); return Zik.score.musicXML({ bpm: 120, root: 0, scale: 'major', clef: 'bass', patterns: [{ bars: 1, lead: p.patterns[0].bass }] }); });
    check(/<octave>3<\/octave>/.test(xml) && xml.includes('<octave-change>-1</octave-change></transpose>'), 'MusicXML : écrit à l’octave, avec transposition');
    check(await page.evaluate(() => { const s = Zik.score, k = s.keyInfo(0, 'major'), l = Array(64).fill(null); l[0] = { n: 36, len: 4 }; return s.decode(s.notate(l, 1, k, 12), 12)[0].n; }) === 36, 'aller-retour');
  });

  await step('6. tessiture bornée sur la portée', async page => {
    await closeIntro(page);
    await set(page, 'p.root = 0; p.scale = "major"; p.patterns[0].lead.fill(null); p.patterns[0].lead[0] = { n: 72, v: 0.8, len: 4 }');
    await page.click('#tabbtn-partition'); await page.waitForSelector('.sc-sys svg', { timeout: 15000 }); await page.waitForTimeout(300);
    const n = () => P(page, 'p.patterns[0].lead[0] && p.patterns[0].lead[0].n');
    const a = await page.evaluate(d => Zik.scoreTab.point(0, 0, d), D('C', 5));
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x, 2, { steps: 20 }); await page.mouse.up(); await page.waitForTimeout(200);
    check(await n() === 91, 'glissée tout en haut : sol 5 au plus', await n());
    await page.keyboard.press('Control+ArrowUp'); await page.keyboard.press('ArrowUp');
    check(await n() === 91, 'les flèches s’arrêtent aussi', await n());
    await set(page, 'p.patterns[0].lead[8] = { n: 120, v: 0.8, len: 2 }; p.patterns[0].bass[8] = { n: 100, v: 0.8, len: 2, slide: false }');
    check(await P(page, 'p.patterns[0].lead[8].n <= 91 && p.patterns[0].bass[8].n <= 60'), 'le projet refuse une note neuve hors tessiture');
    await page.evaluate(() => { const q = JSON.parse(JSON.stringify(Zik.app.history.get())); q.patterns[0].lead[12] = { n: 110, v: 0.8, len: 2 }; localStorage.setItem('zik.autosave', JSON.stringify(q)); });
    check(await page.evaluate(() => Zik.state.load().patterns[0].lead[12].n) === 110, 'une ancienne note hors tessiture est conservée');
  });

  await step('a. suivi de lecture et Vider', async page => {
    await closeIntro(page);
    await set(page, 'p.patterns[0].bars = 4');
    await page.check('#follow');
    await page.click('.cell[data-v="tom"][data-c="1"]');
    check(!await page.isChecked('#follow') && await page.locator('#refollow').isVisible(), 'un clic dans la grille coupe le suivi, bouton pour le rétablir');
    await shot(page, 'suivi-1440');
    await page.click('#refollow');
    check(await page.isChecked('#follow'), 'le suivi se rétablit');
    await page.click('#barnext');
    check(!await page.isChecked('#follow'), 'choisir une mesure coupe le suivi');
    await page.click('#refollow');
    await page.locator('#lane').click({ position: { x: 30, y: 30 } });
    check(!await page.isChecked('#follow'), 'une note posée coupe le suivi');
    await page.click('#patmore'); await page.click('#clear');
    check(await P(page, 'p.patterns[0].bars') === 1, 'Vider remet le motif à 1 mesure');
  });

  await step('b. le style ne change rien avant le bouton', async page => {
    await closeIntro(page);
    const before = await P(page, 'JSON.stringify(p)');
    const other = await page.evaluate(() => Zik.generator.STYLES.find(s => s.id !== Zik.app.history.get().style).id);
    await page.selectOption('#style', other);
    check(await P(page, 'JSON.stringify(p)') === before, 'choisir dans la liste ne change rien');
    check(await page.textContent('#regen') === 'Créer' && (await page.textContent('#stylenote')).includes('tempo'), 'bouton et explication clairs');
    await page.click('#regen'); await page.waitForTimeout(200);
    check(await P(page, 'p.style') === other && !await page.locator('dialog[open]').count(), 'sans retouche : créé sans question');
    await page.click('.cell[data-v="tom"][data-c="1"]');
    const hand = await P(page, 'JSON.stringify(p)');
    await page.click('#regen'); await page.waitForTimeout(200);
    check(await page.locator('dialog[open]').count() === 1, 'motif retouché : confirmation');
    await page.click('dialog button:text-is("Annuler")');
    check(await P(page, 'JSON.stringify(p)') === hand, 'Annuler ne change rien');
  });

  await step('c. temps et mesure', async page => {
    await closeIntro(page);
    await set(page, 'p.patterns[0].bars = 4');
    check((await page.textContent('.ruler')).includes('Temps') && (await page.textContent('.ruler')).includes('Mesure 1 sur 4'), '« Temps » et « Mesure 1 sur 4 »');
    await page.click('#barnext');
    check(await page.textContent('#barlbl') === 'Mesure 2 sur 4', 'mesure suivante');
  });

  await step('d. accrochage sur la portée', async page => {
    await closeIntro(page);
    await set(page, 'p.root = 0; p.scale = "major"; p.patterns[0].lead.fill(null); p.patterns[0].bars = 1');
    await page.click('#tabbtn-partition'); await page.waitForSelector('.sc-sys svg', { timeout: 15000 }); await page.waitForTimeout(300);
    await page.click('[data-dur="4"]');
    const x = async s => page.evaluate(a => Zik.scoreTab.point(0, a[0], a[1]), [s, D('A', 4)]);
    const steps = () => P(page, 'p.patterns[0].lead.map((e, i) => e && i).filter(x => x !== null)');
    let p = await x(2);
    await page.mouse.click(p.x - 4, p.y); await page.waitForTimeout(200);
    check((await steps()).every(s => s % 4 === 0), 'noire : départ sur un temps', await steps());
    await set(page, 'p.patterns[0].lead.fill(null)'); await page.waitForTimeout(200);
    p = await x(3);
    await page.keyboard.down('Alt'); await page.mouse.click(p.x, p.y); await page.keyboard.up('Alt'); await page.waitForTimeout(200);
    check((await steps()).join() === '3', 'Alt : à la double croche près', await steps());
    await shot(page, 'partition-1440');
  });

  await step('e. premiers pas et nom du morceau', async page => {
    check(await page.locator('#intro').isVisible(), 'panneau au premier lancement');
    await shot(page, 'accueil-1440');
    await page.click('#introclose'); await page.reload(); await page.waitForTimeout(600);
    check(!await page.locator('#intro').count(), 'fermé, il ne revient pas');
    await page.click('#help');
    await page.locator('dialog[open] #helpkeys').waitFor();
    check(await page.locator('dialog[open] #helpsteps').isVisible(), '« ? » : premiers pas et raccourcis');
    for (const s of ['[data-mode="pattern"]', '[data-mode="song"]', '.lock']) check(!!await page.locator(s).first().getAttribute('title'), 'info-bulle ' + s);
    check(await page.locator('#swing').evaluate(e => !!e.closest('[title]')), 'info-bulle Swing');
    check(await page.locator('label[for="pname"]').textContent() === 'Morceau :', 'libellé « Morceau : »');
    await page.setViewportSize({ width: 1280, height: 720 }); await page.waitForTimeout(300);
    await shot(page, 'aide-1280');
    await page.keyboard.press('Escape'); await shot(page, 'groovebox-1280');
    await page.screenshot({ path: path.join(SHOTS, 'groovebox-1280-entier.png'), fullPage: true });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'rien ne déborde à 1280');
    await page.click('#tabbtn-partition'); await page.waitForSelector('.sc-sys svg', { timeout: 15000 }); await page.waitForTimeout(300);
    await shot(page, 'partition-defaut-1280');
  });

  await step('f. panneaux repliables, annuler et rétablir en icônes', async page => {
    await closeIntro(page);
    for (const [id, name, key] of [['#undo', 'Annuler', 'Z'], ['#redo', 'Rétablir', 'Maj + Z']]) {
      const b = page.locator(id);
      check(await b.getAttribute('aria-label') === name && (await b.getAttribute('title')).includes(key) && !(await b.textContent()).trim() && await b.locator('svg').count() === 1, 'icône ' + name);
    }
    const n = await page.locator('#view-groovebox .fold-btn').count();
    check(n === 7, 'une flèche par panneau', n);
    const scroll = () => page.evaluate(() => document.querySelector('.rollbox').scrollTop);
    const before = await scroll();
    const drums = page.locator('#drums > .fold-btn'), cell = page.locator('#drums .cell').first();
    await drums.focus(); await page.keyboard.press('Enter');
    check(await drums.getAttribute('aria-expanded') === 'false' && !await cell.isVisible() && await page.locator('#drums > .fold-title').isVisible(), 'batterie réduite au clavier');
    for (const s of ['[aria-label="Motifs"]', '.arr', '.melo', '.sound', '[aria-label="Console"]', '[aria-label="Jeu en direct"]']) await page.click('#view-groovebox ' + s + ' > .fold-btn');
    await shot(page, 'panneaux-reduits');
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Space'); await page.waitForTimeout(600);
    check(await page.locator('#play').evaluate(e => e.classList.contains('on')), 'lecture, panneaux réduits');
    await page.keyboard.press('Space');
    await page.reload(); await page.waitForTimeout(600);
    check(await page.locator('#view-groovebox .panel.folded').count() === 7, 'état gardé après rechargement');
    await page.click('.melo > .fold-btn'); await page.click('.arr > .fold-btn'); await page.waitForTimeout(200);
    const drawn = await page.evaluate(() => [document.querySelector('.rollbox').scrollTop, document.querySelector('.arr-block') && document.querySelector('.arr-block').offsetWidth]);
    check(drawn[0] === before && drawn[1] > 0, 'notes et frise redessinées à la réouverture', [drawn, before]);
    await page.click('#settings'); await page.click('#set-tab-apparence'); await page.click('#defaultlayout'); await page.click('dialog[open] >> text=Fermer');
    check(!await page.locator('.panel.folded').count() && await cell.isVisible(), 'disposition de départ');
    await shot(page, 'panneaux-ouverts');
  });

  await step('g. vumètre : éteint à l’arrêt, bouge pendant la lecture', async page => {
    await closeIntro(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForTimeout(200);
    const img = () => page.evaluate(() => document.querySelector('#meter').toDataURL());
    const off = await page.evaluate(() => { const c = document.querySelector('#meter'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; return { w: c.getBoundingClientRect().width, dessine: d.some((v, i) => i % 4 === 3 && v > 0), nom: c.getAttribute('aria-label'), titre: c.title }; });
    check(off.w === 52 && off.dessine && /saturation/.test(off.nom) && off.titre === off.nom, 'segments éteints, largeur et explication', off);
    const rest = await img();
    await page.click('#play'); await page.waitForTimeout(900);
    check(await img() !== rest, 'allumé pendant la lecture');
    await page.click('#play');
    await page.waitForFunction(r => document.querySelector('#meter').toDataURL() === r, rest, { timeout: 8000 });
    check(true, 'éteint après l’arrêt');
    await page.screenshot({ path: path.join(SHOTS, 'entete-1280.png'), clip: { x: 0, y: 0, width: 1280, height: 60 } });
    await page.emulateMedia({ colorScheme: 'dark' }); await page.waitForTimeout(200);
    check(await img() !== rest, 'redessiné au changement de thème');
    await page.screenshot({ path: path.join(SHOTS, 'entete-1280-sombre.png'), clip: { x: 0, y: 0, width: 1280, height: 60 } });
    await page.click('#play'); await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(SHOTS, 'entete-1280-lecture.png'), clip: { x: 0, y: 0, width: 1280, height: 60 } });
    await page.click('#play');
  });

  check(!errors.length, 'aucune erreur de page', errors.slice(0, 4));
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
  process.exit(fails ? 1 : 0);
})();
