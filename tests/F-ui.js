/* Parcours de l'onglet Découpe (moteur factice) et captures. node tests/F-ui.js [dossier des captures] */
const path = require('path'), fs = require('fs');
const { start, ok, failures } = require('./F-common.js');
const SHOTS = process.argv[2] || '/tmp/F-shots';

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const env = await start();
  const p = await env.page({ viewport: { width: 1440, height: 900 } });
  await p.goto(env.base + 'harness.html');
  await p.evaluate(() => mountTab());
  const get = () => p.evaluate(() => app.history.get());
  const txt = s => p.getByRole('button', { name: s, exact: true });
  await p.screenshot({ path: SHOTS + '/vide-1440.png' });

  await txt('Commencer avec la batterie du projet').click();
  await p.locator('.sl-wavebox').waitFor({ state: 'visible' });
  let s = await get();
  ok(/^user:/.test(s.slicer.sample) && s.slicer.points.length >= 4 && s.slicer.stretch === s.bpm, `boucle chargée, ${s.slicer.points.length} tranches, ${s.bpm} BPM`);
  const n = s.slicer.points.length;

  await txt('Remettre dans l\'ordre').click();
  s = await get();
  const cells = s.patterns[0].slices.filter(Boolean);
  ok(cells.length >= n - 2 && cells.every((c, i) => !i || c.s > cells[i - 1].s), 'remise dans l\'ordre : ' + cells.length + ' pas');
  const before = JSON.stringify(s.patterns[0].slices);
  await txt('Mélanger').click();
  s = await get();
  ok(JSON.stringify(s.patterns[0].slices) !== before && s.patterns[0].slices[0] && s.patterns[0].slices[0].s === 0, 'mélange, premier temps conservé');
  await p.locator('.sl-seqbox').getByRole('button', { name: 'Annuler' }).click();
  ok(JSON.stringify((await get()).patterns[0].slices) === before, 'mélange annulable');

  // pads : clavier physique, pointeur, vélocité selon la hauteur
  await p.evaluate(() => calls.length = 0);
  await p.keyboard.press('Digit2');
  await p.keyboard.press('KeyQ');
  const pad = p.locator('.sl-pad').nth(2), box = await pad.boundingBox();
  await p.mouse.click(box.x + box.width / 2, box.y + 4);
  await p.mouse.click(box.x + box.width / 2, box.y + box.height - 4);
  let played = await p.evaluate(() => calls.filter(c => c[0] === 'slice'));
  ok(played.length === 4 && played[0][1] === 1 && played[1][1] === 4 && played[2][2] > 0.9 && played[3][2] < 0.45, 'pads ' + JSON.stringify(played));

  // coupes : parts égales, ajout par double-clic, glisser, suppression
  await p.getByLabel('Mode de coupe').selectOption('equal');
  s = await get();
  ok(s.slicer.points.length === 16, '16 parts égales');
  await p.getByLabel('Nombre de parts').selectOption('4');
  const cv = await p.locator('.sl-wave').boundingBox();
  await p.locator('.sl-wave').scrollIntoViewIfNeeded();
  const c = await p.locator('.sl-wave').boundingBox();
  await p.mouse.dblclick(c.x + c.width * 0.6, c.y + 100);
  s = await get();
  ok(s.slicer.points.length === 5 && await p.getByLabel('Mode de coupe').inputValue() === 'manual', 'coupe ajoutée par double-clic');
  const at = s.slicer.points[3], dur = await p.evaluate(async () => (await Zik.library.list())[0].dur);
  await p.mouse.move(c.x + 1 + (c.width - 2) * at / dur, c.y + 100);
  await p.mouse.down(); await p.mouse.move(c.x + c.width * 0.68, c.y + 100, { steps: 5 }); await p.mouse.up();
  s = await get();
  ok(Math.abs(s.slicer.points[3] - dur * 0.68) < 0.05, `repère déplacé ${at.toFixed(2)} -> ${s.slicer.points[3].toFixed(2)}`);
  await p.keyboard.press('Delete');
  ok((await get()).slicer.points.length === 4, 'coupe supprimée au clavier');
  await p.getByLabel('Mode de coupe').selectOption('onsets');

  // inversion, envoi vers la batterie, instrument
  await p.locator('.sl-pad').nth(1).click();
  await txt('Inverser').click();
  ok((await get()).slicer.rev.join() === '1', 'tranche inversée');
  await p.getByLabel('Voix de batterie').selectOption('clap');
  await txt('Envoyer vers la batterie').click();
  await p.waitForFunction(() => app.history.get().voices.clap.sample);
  ok(/^user:/.test((await get()).voices.clap.sample), 'tranche envoyée vers le clap');
  await txt('Jouer en instrument').click();
  await p.waitForFunction(() => String(app.history.get().sound.lead).startsWith('user:'));
  ok(true, 'jouer en instrument');

  // enregistrement des pads pendant la boucle
  await txt('Effacer').click();
  await txt('Enregistrer les pads').click();
  await p.waitForTimeout(400);
  await p.keyboard.press('Digit3');
  await p.waitForTimeout(500);
  await p.keyboard.press('Digit1');
  s = await get();
  const rec = s.patterns[0].slices.filter(Boolean).map(x => x.s);
  ok(rec.length === 2 && rec.includes(2) && rec.includes(0), 'pas enregistrés ' + JSON.stringify(rec));
  await txt('Enregistrer les pads').click();
  await txt('Arrêt').click();

  // placement à la main
  await p.locator('.sl-step').nth(5).click();
  ok((await get()).patterns[0].slices[5], 'pas placé à la main');
  await p.locator('.sl-step').nth(5).click();
  ok(!(await get()).patterns[0].slices[5], 'pas effacé');

  // tempo
  await p.getByLabel('Tempo du son, en BPM').fill('87');
  await p.getByLabel('Tempo du son, en BPM').press('Tab');
  await txt('Caler le projet sur ce tempo').click();
  s = await get();
  ok(s.bpm === 87 && s.slicer.stretch === 87, 'projet calé à 87');

  // rognage et normalisation : nouveaux sons, original conservé
  const count = () => p.evaluate(async () => (await Zik.library.list()).length);
  const n0 = await count(), sample0 = s.slicer.sample;
  await txt('Rogner').click();
  const w = await p.locator('.sl-wave').boundingBox();
  await p.mouse.move(w.x + 2, w.y + w.height - 10); await p.mouse.down();
  await p.mouse.move(w.x + w.width * 0.25, w.y + 100, { steps: 4 }); await p.mouse.up();
  await p.screenshot({ path: SHOTS + '/rogner-1440.png' });
  await txt('Garder cette zone').click();
  await p.waitForFunction(x => app.history.get().slicer.sample !== x, sample0);
  s = await get();
  ok(await count() === n0 + 1 && s.slicer.points[0] === 0, 'rognage enregistré comme nouveau son');
  await txt('Normaliser').click();
  await p.waitForFunction(x => app.history.get().slicer.sample !== x, s.slicer.sample);
  ok(await count() === n0 + 2, 'normalisation');
  await p.evaluate(() => app.history.undo());
  await p.waitForFunction(() => /rogné/.test(document.querySelector('.sl-name').textContent));
  ok(true, 'annuler recharge le son précédent');

  // fichier déposé
  await p.locator('input[type=file]').setInputFiles({ name: 'faux.wav', mimeType: 'audio/wav', buffer: Buffer.from('rien') });
  await p.waitForFunction(() => calls.some(c => c[0] === 'toast' && /illisible/.test(c[1])));
  ok(true, 'fichier illisible refusé avec message');

  // micro factice
  await txt('Enregistrer au micro').click();
  await p.waitForFunction(() => /Micro prêt/.test(document.querySelector('.sl-rec').textContent));
  const c0 = await count();
  await txt('Démarrer').click();
  await p.waitForTimeout(1800);
  await p.screenshot({ path: SHOTS + '/micro-1440.png' });
  await txt('Arrêter').click();
  await p.waitForFunction(() => /Prise du/.test(document.querySelector('.sl-name').textContent), null, { timeout: 15000 });
  ok(await count() === c0 + 1, 'prise au micro enregistrée et chargée');

  await p.getByLabel('Prendre un son de la bibliothèque').selectOption({ index: 1 });
  await p.waitForFunction(() => /Boucle de batterie/.test(document.querySelector('.sl-name').textContent));
  await txt('Remettre dans l\'ordre').click();
  await p.keyboard.press('Digit3');
  await p.screenshot({ path: SHOTS + '/plein-1440.png', fullPage: true });
  await p.screenshot({ path: SHOTS + '/haut-1440.png' });
  ok(!p.errors.length, 'aucune erreur de page ' + p.errors.join(' ; '));

  // téléphone, thème sombre, 360 px
  for (const [w, h, scheme] of [[390, 844, 'light'], [390, 844, 'dark'], [360, 740, 'light'], [1440, 900, 'dark']]) {
    const m = await env.page({ viewport: { width: w, height: h }, colorScheme: scheme, hasTouch: w < 500, isMobile: w < 500 });
    await m.goto(env.base + 'harness.html');
    await m.evaluate(() => mountTab());
    if (w === 390 && scheme === 'light') await m.screenshot({ path: SHOTS + '/vide-390.png' });
    await m.getByRole('button', { name: 'Commencer avec la batterie du projet' }).click();
    await m.locator('.sl-wavebox').waitFor({ state: 'visible' });
    await m.getByRole('button', { name: 'Remettre dans l\'ordre' }).click();
    await m.getByRole('button', { name: 'Enregistrer au micro' }).click();
    await m.waitForTimeout(400);
    const over = await m.evaluate(() => {
      const bad = [...document.querySelectorAll('.sl-root *')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 0.5).map(e => e.className || e.tagName);
      return { doc: document.documentElement.scrollWidth, bad: bad.slice(0, 5) };
    });
    ok(over.doc <= w && !over.bad.length, `${w} px ${scheme} : rien ne déborde ` + JSON.stringify(over));
    await m.getByRole('button', { name: 'Fermer le micro' }).click();
    await m.screenshot({ path: `${SHOTS}/plein-${w}-${scheme}.png`, fullPage: true });
    ok(!m.errors.length, 'aucune erreur ' + m.errors.join(' ; '));
  }
  await env.close();
  process.exit(failures() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
