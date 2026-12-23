/* La découpe dans la vraie application, avec le vrai moteur. node tests/F-app.js [dossier des captures] */
const fs = require('fs');
const { start, ok, failures } = require('./F-common.js');
const SHOTS = process.argv[2] || '/tmp/F-shots';

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const env = await start();
  for (const [w, h, scheme] of [[1440, 900, 'light'], [390, 844, 'light'], [390, 844, 'dark']]) {
    const p = await env.page({ viewport: { width: w, height: h }, colorScheme: scheme, hasTouch: w < 500, isMobile: w < 500 });
    await p.goto(env.base);
    await p.locator('#tabbtn-decoupe').click();
    await p.screenshot({ path: `${SHOTS}/app-vide-${w}-${scheme}.png` });
    await p.getByRole('button', { name: 'Commencer avec la batterie du projet' }).click();
    await p.locator('.sl-wavebox').waitFor({ state: 'visible', timeout: 90000 });
    const get = () => p.evaluate(() => Zik.app.history.get());
    let s = await get();
    ok(s.slicer.points.length > 3, `${w} ${scheme} : boucle rendue et coupée (${s.slicer.points.length} tranches)`);
    await p.locator('.sl-seqbox').getByRole('button', { name: 'Remettre dans l\'ordre' }).click();
    await p.locator('.sl-seqbox').getByRole('button', { name: 'Lecture', exact: true }).click();
    await p.waitForTimeout(1200);
    const st = await p.evaluate(() => ({ playing: Zik.app.engine.playing, peak: Zik.app.engine.meter() && Zik.app.engine.meter().peak, missing: Zik.app.engine.missing, now: document.querySelectorAll('.sl-now').length }));
    ok(st.playing && !(st.missing || []).length, 'lecture avec le vrai moteur ' + JSON.stringify(st));
    await p.locator('.sl-pad').nth(2).click();
    await p.screenshot({ path: `${SHOTS}/app-${w}-${scheme}.png`, fullPage: true });
    await p.screenshot({ path: `${SHOTS}/app-haut-${w}-${scheme}.png` });
    await p.locator('.sl-padbox').scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${SHOTS}/app-pads-${w}-${scheme}.png` });
    const over = await p.evaluate(() => [...document.querySelectorAll('.sl-root *')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 0.5).map(e => e.getAttribute('class') || e.tagName).slice(0, 5));
    ok(!over.length, 'rien ne déborde ' + JSON.stringify(over));
    await p.locator('.sl-seqbox').getByRole('button', { name: 'Arrêt', exact: true }).click();
    // le son coupé, isolé : une tranche jouée seule doit s'entendre
    await p.locator('.sl-pad').nth(0).click();
    await p.waitForTimeout(150);
    const level = await p.evaluate(() => { const a = new Float32Array(2048); Zik.app.engine.scope(a); return Math.max(...a.map(Math.abs)); });
    ok(level > 0.01, 'le pad sonne : crête ' + level.toFixed(3));
    await p.getByRole('button', { name: 'Envoyer vers la batterie' }).click();
    await p.waitForFunction(() => Zik.app.history.get().voices.kick.sample);
    await p.getByRole('button', { name: 'Jouer en instrument' }).click();
    await p.waitForFunction(() => String(Zik.app.history.get().sound.lead).startsWith('user:'));
    await p.waitForTimeout(800);
    const used = await p.evaluate(() => { const q = Zik.app.history.get(); return { missing: Zik.app.engine.missing, kick: !!Zik.app.engine.buffer(q.voices.kick.sample), lead: !!Zik.app.engine.buffer(q.sound.lead) }; });
    ok(used.kick && used.lead && !used.missing.length, 'voix et instrument chargés par le moteur ' + JSON.stringify(used));
    ok(!p.errors.length, 'aucune erreur ' + p.errors.slice(0, 5).join(' ; '));
  }
  await env.close();
  process.exit(failures() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
