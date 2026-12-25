/* Tests d'interface : node tests/E-test.js */
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const fs = require('fs');
const serve = require('./E-server');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

function wavFile() {
  const n = 4410, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(20000 * Math.sin(i / 8) * (1 - i / n)), 44 + i * 2);
  const p = '/tmp/E-clic.wav'; fs.writeFileSync(p, b); return p;
}

(async () => {
  const { url, server, mocked } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript(() => localStorage.setItem('zik.avance', '1'));   // tous les onglets
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
  await page.goto(url); await page.waitForTimeout(600);
  const P = fn => page.evaluate(`(() => { const p = Zik.app.history.get(); return ${fn}; })()`);
  const cell = (v, c) => `.cell[data-v="${v}"][data-c="${c}"]`;
  const center = async sel => { const b = await page.locator(sel).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };

  /* grille */
  await page.click(cell('tom', 1));
  check(await P('p.patterns[0].drums.tom[1]') === 0.8, 'clic allume un pas');
  await page.click(cell('tom', 1));
  check(await P('p.patterns[0].drums.tom[1]') === 0, 'second clic éteint');
  await page.click('#undo');
  check(await P('p.patterns[0].drums.tom[1]') === 0.8, 'annuler rétablit le pas');
  await page.keyboard.press('Control+Shift+Z');
  check(await P('p.patterns[0].drums.tom[1]') === 0, 'rétablir au clavier');
  let a = await center(cell('perc', 0)), z = await center(cell('perc', 5));
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(z.x, z.y, { steps: 20 }); await page.mouse.up();
  check(await P('p.patterns[0].drums.perc.slice(0,6).every(v => v > 0)'), 'peinture en glissant', await P('p.patterns[0].drums.perc.slice(0,8)'));
  await page.keyboard.press('Control+z');
  check(await P('p.patterns[0].drums.perc.slice(0,6).every(v => v === 0)'), 'un glissement = une annulation');
  await page.click(cell('tom', 2));
  a = await center(cell('tom', 2));
  await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x, a.y + 30, { steps: 8 }); await page.mouse.up();
  const vel = await P('p.patterns[0].drums.tom[2]');
  check(vel > 0.2 && vel < 0.5, 'force réglée par glissement vertical', vel);
  await page.hover(cell('tom', 2)); await page.keyboard.press('Digit9');
  check(await P('p.patterns[0].drums.tom[2]') === 1, 'touche 9 = force maximale');
  await page.focus(cell('tom', 2)); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter');
  check(await P('p.patterns[0].drums.tom[3]') > 0, 'flèches et Entrée dans la grille');

  /* motifs et morceau */
  await page.click('#patmore'); await page.click('#copy'); await page.click('.slot >> nth=2'); await page.click('#patmore'); await page.click('#paste');
  check(await P('JSON.stringify(p.patterns[2]) === JSON.stringify(p.patterns[0])'), 'copier coller un motif');
  await page.click('#patmore'); await page.click('#clear');
  check(await P('p.patterns[2].drums.kick.every(v => !v) && p.patterns[2].bass.every(v => !v)'), 'vider un motif');
  await page.click('.slot >> nth=0');
  const n0 = await P('p.chain.length');
  await page.click('#addchain');
  check(await P('p.chain.length') === n0 + 1, 'ajout au morceau');
  const before = await P('p.chain.join()');
  await page.locator('.arr-block').last().click();
  await page.locator('.arr-block').last().press('Alt+ArrowLeft');
  check(await P('p.chain.join()') !== before || before.endsWith('0,0'), 'réordonner le morceau');
  await page.locator('.arr-block').last().click();
  await page.click('#arrdel');
  check(await P('p.chain.length') === n0, 'retirer du morceau');
  await page.click('.slot >> nth=0');
  await page.click('[data-bars="1"]'); await page.click('[data-bars="2"]');
  check(await P('p.patterns[0].bars') === 2, 'longueur du motif');
  await page.click('#barnext');
  check((await page.textContent('#barlbl')).includes('2 sur 2'), 'navigation par mesure');
  await page.click('#barprev');

  /* générateur et blocages */
  await page.click('[data-part="kick"] .lock'); await page.click('[data-part="bass"] .lock');
  const kick = await P('p.patterns[0].drums.kick.join()'), bass = await P('JSON.stringify(p.patterns[0].bass)'), lead = await P('JSON.stringify([p.patterns[0].lead, p.patterns[0].chords, p.patterns[0].drums.chh])');
  /* un motif retouché à la main demande confirmation avant d'être remplacé */
  const create = async () => { await page.click('#regen'); const ok = page.locator('dialog button:text-is("Remplacer")'); if (await ok.count()) await ok.first().click(); await page.waitForTimeout(100); };
  await create();
  check(await P('p.patterns[0].drums.kick.join()') === kick, 'kick bloqué conservé');
  check(await P('JSON.stringify(p.patterns[0].bass)') === bass, 'basse bloquée conservée');
  check(await P('JSON.stringify([p.patterns[0].lead, p.patterns[0].chords, p.patterns[0].drums.chh])') !== lead, 'le reste est relancé');
  check(await page.locator('[data-part="kick"] .again').isDisabled(), 'relancer désactivé sur une partie bloquée');
  const other = await page.evaluate(() => Zik.generator.STYLES.find(s => s.id !== Zik.app.history.get().style).id);
  await page.selectOption('#style', other);
  check(await P('p.style') !== other, 'choisir un style ne change rien');
  await create();
  check(await P('p.style') === other && await P('p.patterns[0].drums.kick.join()') === kick, 'changement de style avec blocage');
  await page.click('[data-part="kick"] .lock'); await page.click('[data-part="bass"] .lock');

  /* piano-roll */
  await page.click('[data-track="bass"]');
  await page.evaluate(() => Zik.app.history.commit('test', p => { p.patterns[0].bass.fill(null); p.patterns[0].chords.fill(null); }));
  const lanePoint = async (col, row) => {
    await page.locator('#lane').scrollIntoViewIfNeeded();
    const b = await page.locator('#lane').boundingBox(); const box = await page.locator('.rollbox').boundingBox();
    const rows = await page.locator('.lane .lr').count(), rh = b.height / rows;
    const first = Math.ceil((box.y - b.y) / rh) + 1;
    return { x: b.x + (col + 0.4) * b.width / 16, y: b.y + (first + row + 0.5) * rh };
  };
  let p1 = await lanePoint(2, 2), p2 = await lanePoint(4, 2);
  await page.mouse.move(p1.x, p1.y); await page.mouse.down(); await page.mouse.move(p2.x, p2.y, { steps: 6 }); await page.mouse.up();
  check(await P('p.patterns[0].bass[2] && p.patterns[0].bass[2].len') === 3, 'dessiner une note', await P('p.patterns[0].bass[2]'));
  const pitch = await P('p.patterns[0].bass[2].n');
  p1 = await lanePoint(3, 2); p2 = await lanePoint(7, 4);
  await page.mouse.move(p1.x, p1.y); await page.mouse.down(); await page.mouse.move(p2.x, p2.y, { steps: 8 }); await page.mouse.up();
  check(await P('!p.patterns[0].bass[2] && p.patterns[0].bass[6] && p.patterns[0].bass[6].n < ' + pitch), 'déplacer une note', await P('p.patterns[0].bass.slice(0,9)'));
  let nb = await page.locator('.note[data-s="6"]').boundingBox(); p2 = await lanePoint(11, 4);
  await page.mouse.move(nb.x + nb.width - 3, nb.y + nb.height / 2); await page.mouse.down(); await page.mouse.move(p2.x, nb.y + nb.height / 2, { steps: 6 }); await page.mouse.up();
  check(await P('p.patterns[0].bass[6].len') === 6, 'redimensionner', await P('p.patterns[0].bass[6]'));
  await page.check('#slide');
  check(await P('p.patterns[0].bass[6].slide') === true, 'note glissée');
  await page.click('#delnote');
  check(await P('p.patterns[0].bass[6]') === null, 'supprimer une note');
  await page.click('[data-track="chords"]');
  p1 = await lanePoint(0, 6); await page.mouse.click(p1.x, p1.y);
  check(await P('p.patterns[0].chords[0] && p.patterns[0].chords[0].n.length') === 3, 'un clic pose un accord de la gamme');
  p1 = await lanePoint(1, 1); await page.mouse.click(p1.x, p1.y);
  check(await P('p.patterns[0].chords[0].n.length') === 4, 'ajouter une note à l’accord', await P('p.patterns[0].chords[0]'));

  /* son de piste et console */
  await page.selectOption('#preset', await page.evaluate(() => Zik.state.SYNTH_PRESETS.filter(x => x.role === 'chords')[1].id));
  check(await P('p.sound.chords === Zik.state.SYNTH_PRESETS.filter(x => x.role === "chords")[1].id'), 'choisir un préréglage');
  await page.locator('.sound .knob svg').first().focus(); const cut = await P('p.params.chords.cut');
  await page.keyboard.press('ArrowUp'); await page.waitForTimeout(600);
  check(await P('p.params.chords.cut') > cut, 'potentiomètre au clavier');
  await page.click('#allknobs');
  check(await page.locator('.sound .knob').count() > 25, 'tous les réglages');
  await page.click('[aria-label="Couper Basse"]');
  check(await P('p.mix.bass.mute') === true, 'couper une piste dans la console');

  /* fichier sur une voix */
  const wav = wavFile();
  await page.click('[aria-label="Réglages du son : Caisse"]');
  await page.locator('dialog input[type=file]').setInputFiles(wav);
  await page.waitForTimeout(800);
  check(String(await P('p.voices.snare.sample')).startsWith('user:'), 'importer un fichier sur une voix');
  await page.click('#backkit');
  check(await P('p.voices.snare.sample') === null, 'revenir au son du kit');
  await page.click('dialog >> text=Fermer');
  const data = fs.readFileSync(wav).toString('base64');
  await page.evaluate(async d => {
    const bytes = Uint8Array.from(atob(d), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'depose.wav', { type: 'audio/wav' }));
    const row = document.querySelector('[data-row="clap"]');
    for (const t of ['dragover', 'drop']) row.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, data);
  await page.waitForTimeout(800);
  check(String(await P('p.voices.clap.sample')).startsWith('user:'), 'glisser un fichier sur une ligne');

  /* transport */
  await page.mouse.click(700, 5);
  await page.check('#follow');
  await page.click('#play'); await page.waitForTimeout(4000);
  check(await page.evaluate(() => Zik.app.engine.playing), 'lecture');
  check(await page.locator('.cell.ph').count() > 0, 'tête de lecture');
  await page.screenshot({ path: '/tmp/E-shots/lecture.png' });
  await page.click('#rec');                                // prise : le clavier de l'ordinateur s'active seul
  await page.waitForFunction(() => Zik.app.engine.heardStep() >= 0);
  await page.keyboard.down('a'); await page.waitForTimeout(300); await page.keyboard.up('a');
  await page.waitForTimeout(100);
  check(await P('p.patterns[0].chords.filter(Boolean).length') >= 1, 'jeu au clavier avec enregistrement');
  await page.click('#rec'); await page.click('#takekeep');
  await page.keyboard.press('Space'); await page.waitForTimeout(200);
  check(await page.evaluate(() => Zik.app.engine.playing), 'espace lance la lecture');
  await page.keyboard.press('Space');
  await page.click('#pname'); await page.keyboard.press('Space');
  check(!await page.evaluate(() => Zik.app.engine.playing), 'espace ignoré dans un champ');
  await page.click('h2 >> text=Console');

  /* export */
  await page.click('#export'); await page.check('#exppat');
  for (const [id, ext] of [['#expwav', '.wav'], ['#expmidi', '.mid'], ['#expjson', '.json']]) {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }).catch(() => null), page.click(id)]);
    const size = dl ? fs.statSync(await dl.path()).size : 0;
    check(dl && dl.suggestedFilename().endsWith(ext) && size > 100, 'export ' + ext, { size, msg: await page.textContent('#expmsg') });
  }
  await page.click('#expdlg .dlg-head .btn');

  /* réglages, projets, remarque */
  await page.click('#settings');
  check((await page.locator('#credits li').count()) > 3, 'crédits des sons');
  check((await page.textContent('#credits')).includes('CC BY'), 'ligne CC BY');
  await page.click('dialog >> text=Fermer');
  await page.click('#pmore'); await page.click('#nm-save'); await page.fill('#saveasname', 'Essai un'); await page.click('#saveasok');
  await page.click('#pmore'); await page.click('#nm-open');
  check((await page.textContent('#openlist')).includes('Essai un'), 'enregistrer sous');
  await page.click('dialog >> text=Fermer');
  await page.click('#settings'); await page.click('#set-tab-apparence');
  await page.selectOption('#theme', 'dark');
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'thème sombre');
  await page.selectOption('#theme', 'auto');
  await page.click('dialog >> text=Fermer');
  check(!await page.locator('#remark').count(), 'plus de bouton « Une remarque ? »');
  await page.route('**/contact.php', r => r.fulfill({ contentType: 'application/json', body: '{"zik":"contact","ok":false,"message":"Indisponible."}' }));
  await page.click('#help'); await page.click('#helpcontact');
  await page.locator('dialog[open] #contactbox').waitFor();
  check(await page.locator('dialog[open]').count() === 1, 'aide : « Une remarque, un bug ? » ouvre le contact');
  await page.click('dialog >> text=Fermer');

  /* onglets */
  await page.click('#tabbtn-sons');
  check(await page.locator('[data-kit]').count() >= 2 && await page.locator('[data-inst]').count() >= 1, 'onglet Sons rempli');
  await page.locator('#soundfiles').setInputFiles(wav); await page.waitForTimeout(800);
  check(await page.locator('[data-sound]').count() >= 3, 'import dans Mes sons');
  await page.locator('[data-kit] .pad').first().click();
  await page.locator('[data-kit]:not(.cur) .use').first().click();
  check(await page.locator('[data-kit].cur').count() === 1, 'utiliser un kit');
  await page.locator('[data-kit] .loop').first().click(); await page.waitForTimeout(1500);
  check(await page.evaluate(() => Zik.app.engine.playing), 'écouter une boucle');
  await page.locator('[data-kit] .loop').first().click();
  for (const id of await page.$$eval('.tab', t => t.map(x => x.dataset.tab))) {
    await page.click('#tabbtn-' + id); await page.waitForTimeout(400);
    check(await page.locator('#view-' + id + ' > *').count() > 0, 'onglet ' + id);
  }
  await page.click('#tabbtn-groovebox');

  /* rechargement */
  const state = await P('JSON.stringify([p.name, p.bpm, p.patterns[0], p.kit])');
  await page.waitForTimeout(700); await page.reload(); await page.waitForTimeout(700);
  check(await P('JSON.stringify([p.name, p.bpm, p.patterns[0], p.kit])') === state, 'état retrouvé après rechargement');

  /* mode morceau, piste tranches, relance de l'audio */
  await page.click('[data-mode="song"]'); await page.click('#play'); await page.waitForTimeout(1500);
  check(await page.locator('.arr-block.playing').count() === 1, 'mode morceau : motif en cours signalé');
  await page.click('#play'); await page.click('[data-mode="pattern"]');
  await page.evaluate(async () => { const s = (await Zik.library.list())[0]; Zik.app.history.commit('tranches', p => { p.slicer.sample = 'user:' + s.id; p.slicer.points = [0, 0.02, 0.05]; }); });
  await page.click('.slot >> nth=0');
  await page.locator('.slice-cell').nth(3).click();
  check(await P('p.patterns[0].slices[3] && p.patterns[0].slices[3].s === 0'), 'placer une tranche');
  await page.click('#settings'); await page.click('#set-tab-son'); await page.click('dialog >> text=Relancer l’audio'); await page.waitForTimeout(3000);
  await page.click('#play'); await page.waitForTimeout(800);
  check(await page.evaluate(() => Zik.app.engine.playing && Zik.app.engine.ctx.state === 'running'), 'lecture après relance de l’audio');
  await page.click('#play');

  /* téléphone : rien ne déborde, et un onglet manquant n'empêche rien */
  await page.setViewportSize({ width: 360, height: 800 }); await page.waitForTimeout(300);
  for (const id of ['groovebox', 'sons']) {
    await page.evaluate(t => Zik.app.goTo(t), id); await page.waitForTimeout(200);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'pas de débordement à 360 px : ' + id);
  }
  check(errors.length === 0, 'aucune erreur en console', errors);
  const s2 = await serve({ drop: ['js/tab-slicer.js', 'js/tab-code.js', 'js/modular.js'] });
  const page2 = await browser.newPage(); const err2 = [];
  page2.on('pageerror', e => err2.push(e.message));
  await page2.goto(s2.url); await page2.waitForTimeout(600);
  await page2.click('.cell[data-v="tom"][data-c="0"]');
  check(err2.length === 0 && await page2.locator('.cell').count() > 100, 'sans certains modules, la groovebox marche', err2);
  s2.server.close();

  console.log('doublures :', [...mocked].join(' ') || 'aucune');
  console.log(fails ? fails + ' échec(s)' : 'tout passe');
  await browser.close(); server.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
