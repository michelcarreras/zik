/* Mode simple et mode avancé, liens du bas, mentions, crédits, contact sans PHP : node tests/V-avance.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-V');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('#tablist [role=tab]');
  await page.click('#introclose');
  const shot = n => page.screenshot({ path: path.join(SHOTS, n + '.png') });
  const sw = () => page.getAttribute('#advanced', 'aria-checked');
  const view = name => page.locator('#view-synthe button[data-view="' + name + '"]');
  const oneLine = async label => {
    for (const w of [1265, 1280]) {          // 1265 : 1280 moins la barre de défilement
      await page.setViewportSize({ width: w, height: 720 });
      await page.waitForTimeout(150);
      const h = await page.evaluate(async () => { await document.fonts.ready; return document.querySelector('#top').offsetHeight; });
      check(h < 56, label + ' : en-tête sur une ligne à ' + w, h);
    }
  };
  const advancedOn = async () => { await page.click('#advanced'); await page.click('dialog[open] .btn.accent'); await page.waitForSelector('html.avance'); };

  check(await sw() === 'false' && !await page.isVisible('#tabbtn-code'), 'par défaut : mode simple, pas d’onglet Code');
  await oneLine('mode simple'); await shot('simple');
  await page.evaluate(() => Zik.app.goTo('code'));
  check(!await page.isVisible('#view-code'), 'goTo(code) sans effet en mode simple');
  await page.keyboard.press('?');
  check(!/Code|[Cc]âble/.test(await page.locator('dialog[open]').innerText()), 'aide sans renvoi vers Code ni câbles');
  await page.keyboard.press('Escape');

  await page.click('#advanced');
  check(/onglet Code/.test(await page.locator('dialog[open]').innerText()), 'confirmation à l’activation');
  await page.click('dialog[open] >> text=Annuler');
  check(await sw() === 'false', 'annuler : reste en mode simple');
  await advancedOn();
  check(await sw() === 'true' && await page.isVisible('#tabbtn-code'), 'activé : onglet Code visible');
  await page.reload(); await page.waitForSelector('#tablist [role=tab]');
  check(await sw() === 'true', 'choix mémorisé');
  await oneLine('mode avancé'); await shot('avance');

  /* vue câbles mémorisée */
  await page.click('#tabbtn-synthe'); await view('cables').click();
  await page.click('#advanced');
  check(await page.locator('dialog[open]').count() === 0, 'désactivation sans popup');
  check(!await view('cables').isVisible() && await view('facade').getAttribute('aria-pressed') === 'true' && await page.isVisible('.sv-facade'), 'câbles ouverts puis mode simple : façade');
  await page.reload(); await page.waitForSelector('#tablist [role=tab]');
  await page.click('#tabbtn-synthe'); await page.waitForSelector('.sv-facade');
  check(!await view('cables').isVisible() && !await page.locator('.mo-mod').first().isVisible().catch(() => false), 'câbles mémorisés, rechargement en mode simple : façade');
  check(await page.evaluate(() => localStorage.getItem('zik.synthview')) === 'cables', 'le choix mémorisé est gardé');
  await advancedOn();
  check(await view('cables').getAttribute('aria-pressed') === 'true', 'de retour en avancé : les câbles reviennent');

  /* un son câblé et du Strudel appliqué : même export dans les deux modes */
  await page.evaluate(() => Zik.app.history.commit('essai', p => {
    const patch = JSON.parse(JSON.stringify(Zik.modular.PRESETS[1].patch));
    p.patches = [{ id: 'essai', name: 'Essai câblé', patch }];
    p.sound.lead = 'mod:essai';
  }));
  await page.click('#tabbtn-code'); await page.click('[data-lang=strudel]');
  await page.fill('.cm-content[aria-label="Code Strudel"]', 'note("c3 e3 g3 b3").s("sawtooth").gain(0.6)');
  await page.click('.co-lang:not([hidden]) .co-apply');
  await page.waitForFunction(() => /joue ce texte/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent));
  await page.click('.st-solo .btn:nth-child(1)').catch(() => {});
  await page.click('#play');                  // arrêt
  await page.click('#tabbtn-groovebox');
  let expMsg = '';
  const wav = async () => {
    await page.click('#export'); await page.check('#exppat');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#expwav')]);
    expMsg = await page.textContent('#expmsg');
    await page.click('#expdlg .dlg-head .btn');
    return fs.readFileSync(await dl.path());
  };
  const project = () => page.evaluate(() => Zik.state.serialize(Zik.app.history.get()));
  const before = await project(), a = await wav(), a2 = await wav();
  check(!await page.isVisible('#strudelnote'), 'avancé : pas de bandeau');
  await page.click('#advanced');
  check(await project() === before, 'le projet ne change pas');
  check(await page.isVisible('#strudelnote'), 'mode simple : un bandeau dit que Strudel joue');
  await shot('bandeau');
  const b = await wav();
  /* écart efficace entre deux WAV 24 bits, relatif au premier */
  const diff = (x, y) => {
    if (x.length !== y.length) return Infinity;
    let d = 0, e = 0;
    for (let i = 44; i + 2 < x.length; i += 3) { const u = x.readIntLE(i, 3), v = y.readIntLE(i, 3); d += (u - v) ** 2; e += u * u; }
    return Math.sqrt(d / e);
  };
  check(a.equals(b) || diff(a, b) <= diff(a, a2) * 1.5 + 0.01, 'export WAV identique en mode simple', { entreModes: diff(a, b), memeMode: diff(a, a2) });
  check(/Strudel est inclus/.test(expMsg), 'Strudel inclus dans le WAV en mode simple');
  await page.click('#strudeloff');
  check(!await page.isVisible('#strudelnote') && await page.evaluate(() => !Zik.strudel.active), '« Couper Strudel » le coupe');
  await wav();
  check(/n’est pas inclus, car il n’est pas appliqué/.test(expMsg), 'code gardé mais non appliqué : message clair');

  /* liens du bas */
  check(await page.locator('.foot .sign').count() === 0 && await page.textContent('.brand small') === 'byMdS', 'signature dans l’en-tête seulement');
  await page.click('#lk-legal');
  let text = await page.locator('dialog[open]').innerText();
  check(/Michel Carreras/.test(text) && /2 rue Kellermann/.test(text) && /1007/.test(text) && !/@/.test(text), 'mentions légales, aucune adresse e-mail');
  await shot('mentions');
  await page.click('#legal-contact');
  await page.waitForSelector('#contactbox a[href="https://zik.tarkalys.com"]');
  check(await page.locator('dialog[open]').count() === 1, 'contact sans PHP : renvoi vers le site');
  await page.keyboard.press('Escape');
  await page.click('#lk-credits');
  await page.waitForFunction(() => /CC BY 4\.0/.test(document.querySelector('dialog[open]').textContent));
  text = await page.locator('dialog[open]').innerText();
  check(/AGPL/.test(text) && /Inter/.test(text) && /VexFlow/.test(text) && /github\.com\/michelcarreras\/zik/.test(text), 'crédits');
  await page.keyboard.press('Escape');
  await page.click('#settings');
  check(await page.locator('dialog[open] #credits li').count() > 3, 'crédits toujours dans les Réglages');
  await page.keyboard.press('Escape');

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
