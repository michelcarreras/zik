/* Partage par lien : aller-retour (même WAV), travail en cours préservé, liens hostiles, Strudel non lancé : node tests/Z-partage.js */
'use strict';
const zlib = require('zlib');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const pack = obj => 'z1.' + zlib.deflateRawSync(typeof obj === 'string' ? obj : JSON.stringify(obj)).toString('base64url');

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async (hash = '', init) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    if (init) await ctx.addInitScript(init);
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url + hash);
    await page.waitForSelector('#tablist [role=tab]');
    return page;
  };
  const current = p => p.evaluate(() => Zik.app.history.get());
  const saved = p => p.evaluate(() => Zik.state.listSaved().map(x => x.name));
  const dlg = async p => { await p.waitForSelector('#linkdlg[open]'); return p.locator('#linkdlg[open]').innerText(); };
  const go = (p, hash) => p.evaluate(h => { document.querySelectorAll('dialog[open]').forEach(d => d.close()); location.hash = h; }, hash);

  /* ---------- aller-retour ---------- */
  const a = await open();
  await a.click('#introclose');
  const sent = await a.evaluate(async () => {
    const S = Zik.state, G = Zik.generator, sizes = {}, bad = [];
    const trip = async (label, p) => {
      const link = await Zik.share.link(p);
      const back = await Zik.share.decode(link.slice(link.indexOf('#')));
      sizes[label] = link.length;
      if (S.serialize(back) !== S.serialize(S.normalize(p))) bad.push(label);
      return link;
    };
    await trip('neuf', S.create());
    for (const s of G.STYLES) await trip(s.id, G.generate(S.blank(), { style: s.id, seed: 123, newStyle: true }));
    /* chargé : 16 motifs, long arrangement, automation, code, patch câblé, détails de pas */
    const p = G.generate(S.blank(), { style: 'house', seed: 5, newStyle: true });
    for (let i = 0; i < 16; i++) p.patterns[i] = G.generate(S.blank(), { style: G.STYLES[i % G.STYLES.length].id, seed: 900 + i, newStyle: true }).patterns[i % 4];
    p.chain = Array.from({ length: 128 }, (_, i) => (i * 7) % 16);
    for (const k of ['dj', 'vol', 'bass.cut', 'lead.cut', 'chords.vol']) p.auto[k] = Array.from({ length: 80 }, (_, i) => [i * 6, Math.round((Math.sin(i * 1.7) * 0.4 + 0.5) * 1000) / 1000]);
    p.code = Zik.code.fromProject(p, 0); p.strudel = 's("bd sd hh*4")';
    await trip('charge', p);
    /* morceau court pour l'écoute : code Zik, son câblé, mode simple chez le destinataire */
    const q = G.generate(S.blank(), { style: 'electro', seed: 3, newStyle: true });
    q.name = 'Envoi <img src=x onerror="window.pwn=1">';
    for (const x of q.patterns) x.bars = 1;
    q.patches = [{ id: 'fil', name: 'Câblé', patch: Zik.modular.defaultPatch() }];
    q.sound.lead = 'mod:fil';
    q.patterns[0].mods = { kick: { 0: { p: 0.5 } } };
    q.code = Zik.code.fromProject(q, 0);
    q.slicer.mode = 'speed'; q.params.bass.cut = 700; q.mix.lead.rev = 0.4; q.voices.kick.tune = -2;
    return { link: await trip('ecoute', q), project: S.serialize(S.normalize(q)), sizes, bad };
  });
  console.log('      longueurs : ' + JSON.stringify(sent.sizes));
  check(!sent.bad.length, 'aller-retour identique (neuf, chaque style, chargé)', sent.bad);
  check(Object.values(sent.sizes).every(n => n < 16000), 'liens sous 16 000 caractères');
  check(sent.link.startsWith('https://zik.tarkalys.com/#z1.'), 'en local, le lien vise le site public', sent.link.slice(0, 40));

  const render = (page, text) => page.evaluate(async t => {
    await Zik.app.ensureAudio();
    const p = Zik.state.parse(t);
    await Zik.app.engine.loadFor(p);
    const b = await Zik.app.engine.render(p, { mode: 'pattern', slot: 0, loops: 1, sampleRate: 44100, tail: 1 });
    const bytes = new Uint8Array(await (await Zik.export.wav(b, 24)).arrayBuffer());
    let peak = 0;
    for (const v of b.getChannelData(0)) peak = Math.max(peak, Math.abs(v));
    return { peak, data: Array.from(b.getChannelData(0).filter((_, i) => i % 7 === 0)) };
  }, text);

  const hash = sent.link.slice(sent.link.indexOf('#'));
  const b = await open(hash);
  const text = await dlg(b);
  const got = await b.evaluate(() => Zik.state.serialize(Zik.app.history.get()));
  check(got === sent.project, 'lien ouvert : le morceau reçu est celui envoyé');
  check(await b.evaluate(() => !location.hash && !window.pwn && !document.querySelector('img[src=x]')), '# retiré, aucun HTML du nom interprété');
  check(!/conservé/.test(text) && (await saved(b)).length === 0, 'arrivée sans travail : rien à conserver');
  check(await b.getAttribute('#advanced', 'aria-checked') === 'false', 'destinataire en mode simple');
  const w1 = await render(a, sent.project), w2 = await render(b, got);
  const w0 = await render(a, sent.project);     // écart d'un rendu à l'autre du même projet : la référence
  const gap = (x, y) => (x.data.length === y.data.length ? x.data.reduce((m, v, i) => Math.max(m, Math.abs(v - y.data[i])), 0) : 1);
  console.log('      écart WAV : envoi/réception ' + gap(w1, w2) + ', deux rendus chez l’expéditeur ' + gap(w1, w0));
  check(w1.peak > 0.05 && gap(w1, w2) <= Math.max(2e-4, 2 * gap(w1, w0)), 'même WAV chez le destinataire (code Zik et son câblé compris)', [w1.peak, w2.peak]);
  await b.reload(); await b.waitForSelector('#tablist [role=tab]');
  check(await b.locator('#linkdlg').count() === 0 && (await current(b)).name.startsWith('Envoi'), 'rechargement : pas de réouverture, morceau gardé');

  /* ---------- travail en cours ---------- */
  await b.fill('#pname', 'Mon travail'); await b.press('#pname', 'Tab');
  await b.fill('#bpm', '91'); await b.press('#bpm', 'Tab');
  await go(b, pack({ patterns: [], name: 'Autre', bpm: 133 }));
  const t2 = await dlg(b);
  const names = await saved(b);
  check((await current(b)).bpm === 133 && names.length === 1 && /^Mon travail \(avant un lien/.test(names[0]) && t2.includes(names[0]), 'hashchange : travail conservé sous un nom explicite, annoncé', names);
  check(await b.evaluate(() => Zik.state.openSaved(Zik.state.listSaved()[0].id).bpm) === 91, 'la copie contient bien le travail');
  await b.locator('#linkdlg >> text=Fermer >> nth=0').click(); await b.click('#undo');
  check((await current(b)).bpm === 91, 'Annuler revient au travail');

  /* stockage plein : on demande avant */
  await b.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) { if (/^zik\.project/.test(k)) throw new Error('QuotaExceededError'); return set.call(this, k, v); };
  });
  await go(b, pack({ patterns: [], bpm: 140 }));
  await b.waitForSelector('dialog[aria-label=Confirmation][open]');
  await b.click('dialog[open] button:text-is("Annuler")');
  await b.waitForFunction(() => !location.hash);
  check((await current(b)).bpm === 91, 'stockage plein, refus : travail intact');
  await go(b, pack({ patterns: [], bpm: 141 }));
  await b.click('dialog[open] button:text-is("Ouvrir quand même")');
  await dlg(b);
  check((await current(b)).bpm === 141, 'stockage plein, accord : morceau ouvert');

  /* ---------- liens hostiles ---------- */
  await b.reload(); await b.waitForSelector('#tablist [role=tab]');   // stockage de nouveau normal
  const before = await b.evaluate(() => Zik.state.serialize(Zik.app.history.get()));
  const good = hash.slice(1);
  const hostile = {
    'tronqué': good.slice(0, Math.floor(good.length / 2)),
    'abîmé': good.slice(0, 40) + '!!' + good.slice(40),
    'vide': 'z1.',
    'version future': 'z9.abcd',
    'pas du JSON': pack('<script>window.pwn=1</script>'),
    'sans motifs': pack({ name: 'x' }),
    'bombe': pack('{"patterns":[],"x":"' + 'a'.repeat(40e6) + '"}'),
    'trop long': 'z1.' + 'A'.repeat(200004)
  };
  for (const [label, h] of Object.entries(hostile)) {
    await go(b, h);
    const t = await dlg(b);
    check(/n’a pas été touché/.test(t) && await b.evaluate(x => Zik.state.serialize(Zik.app.history.get()) === x && !location.hash && !window.pwn, before), 'lien ' + label + ' : erreur claire, travail intact', t);
  }
  await go(b, pack('{"patterns":[{"drums":{"__proto__":[1]},"mods":{"__proto__":{"polluted":{"p":0}},"kick":{"__proto__":{"p":0}}}}],"__proto__":{"polluted":1},"sound":{"bass":"constructor"},"params":{"__proto__":{"polluted":1}},"patches":[{"id":"__proto__","patch":{}}],"name":"Proto"}'));
  await dlg(b);
  check(await b.evaluate(() => ({}).polluted === undefined && Zik.app.history.get().sound.bass !== 'constructor' && !Zik.app.history.get().patches.length), 'pas de pollution de prototype');

  /* ---------- Strudel ---------- */
  const s = await open('#' + pack({ patterns: [], name: 'Code', strudel: 'window.pwn=1; s("bd*4")' }));
  const ts = await dlg(s);
  await s.locator('#linkdlg >> text=Fermer >> nth=0').click();
  if (await s.locator('#introclose').count()) await s.click('#introclose');
  await s.click('#play'); await s.waitForFunction(() => Zik.app.engine.playing);
  check(/n’a pas été lancé/.test(ts) && await s.evaluate(() => !window.pwn && !(Zik.strudel && Zik.strudel.active) && !window.ZikStrudel), 'Strudel reçu : annoncé, ni chargé ni exécuté, même à la lecture');

  /* ---------- sons personnels ---------- */
  await a.evaluate(async () => {
    const wav = Zik.library.wav([Float32Array.from({ length: 4000 }, (_, i) => Math.sin(i / 9) * (1 - i / 4000))], 44100);
    const m = await Zik.library.add(wav, { name: 'Mon coup', kind: 'hit' });
    Zik.app.history.commit('essai', p => { p.voices.kick.sample = 'user:' + m.id; p.sound.bass = 'user:' + m.id; });
  });
  await a.click('#share');
  await a.waitForSelector('#sharewarn');
  const warn = await a.innerText('#sharewarn');
  check(/Kick|Grosse caisse/.test(warn) && /Basse/.test(warn) && await a.locator('#sharefile').count() === 1 && await a.locator('#sharelink').count() === 0, 'sons personnels : pistes nommées, fichier proposé', warn);
  await a.click('#shareanyway');
  const own = await a.inputValue('#sharelink');
  check(await a.isVisible('#sharecopy'), 'partage quand même : lien et bouton Copier');
  const c = await open(own.slice(own.indexOf('#')));
  const tc = await dlg(c);
  check(/remplacé/.test(tc) && /Basse/.test(tc) && await c.evaluate(() => { const p = Zik.app.history.get(); return p.voices.kick.sample === null && !p.sound.bass.startsWith('user:'); }), 'destinataire prévenu de ce qui est remplacé', tc);

  /* ---------- la mesure des visites ne voit pas le # ---------- */
  const ctx = await browser.newContext();
  const seen = [];
  await ctx.route('https://zik.test/**', async route => {
    const r = route.request(), u = new URL(r.url());
    seen.push(r.url() + ' ' + (r.postData() || '') + ' ' + (r.headers().referer || ''));
    if (u.pathname === '/stats.php') return route.fulfill({ contentType: 'application/json', body: '{"zik":"stats","ok":true}' });
    const res = await fetch(url + u.pathname.slice(1));
    route.fulfill({ status: res.status, contentType: res.headers.get('content-type') || 'text/plain', body: Buffer.from(await res.arrayBuffer()) });
  });
  const m = await ctx.newPage();
  await m.goto('https://zik.test/' + hash);
  await m.waitForSelector('#linkdlg[open]');
  await m.waitForTimeout(500);
  check(seen.some(x => /action=battre/.test(x)) && !seen.some(x => x.includes(good.slice(3, 30))), 'mesure active : le contenu du lien n’est transmis dans aucune requête');
  check((await m.evaluate(() => Zik.share.link(Zik.app.history.get()))).startsWith('https://zik.test/#z1.'), 'sur un site en ligne, le lien vise ce site');

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
