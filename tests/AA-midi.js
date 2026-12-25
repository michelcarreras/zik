// Deux claviers MIDI simulés : une piste par appareil, molettes, pédale, associations, enregistrement, sauvegarde : node tests/AA-midi.js
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '..', 'app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const server = http.createServer((req, res) => {
  const file = path.join(APP, path.normalize(decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html'));
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
});
let failed = 0;
const ok = (c, msg) => { console.log((c ? 'ok    ' : 'ÉCHEC ') + msg); if (!c) failed++; };

/* faux Web MIDI : __in(cle, id, nom) branche, __out(cle) débranche, __m(cle, octets...) joue */
function hooks() {
  const inputs = new Map(), ports = {};
  const access = { inputs, onstatechange: null };
  navigator.requestMIDIAccess = () => Promise.resolve(access);
  const tell = () => access.onstatechange && access.onstatechange({});
  window.__in = (key, id, name) => { const p = ports[key] = { id, name, state: 'connected', onmidimessage: null }; inputs.set(id, p); tell(); };
  window.__out = key => { ports[key].state = 'disconnected'; inputs.delete(ports[key].id); tell(); };
  window.__m = (key, ...d) => ports[key].onmidimessage({ data: new Uint8Array(d) });
  window.__in('a', 'in-0', 'Clavier A'); window.__in('b', 'in-1', 'Clavier B');
  let Real;
  window.Zik = window.Zik || {};
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, get: () => Real && class extends Real { constructor(...a) { super(...a); window.__eng = this; } }, set: v => { Real = v; } });
}

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.addInitScript(hooks);
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const spy = () => page.evaluate(() => {
    window.__notes = [];
    const e = __eng, wrap = (name, fn) => { const real = e[name].bind(e); e[name] = (...a) => { __notes.push([name, ...fn(a)].join()); return real(...a); }; };
    wrap('noteOn', a => [a[0], a[1]]); wrap('noteOff', a => [a[0], a[1]]); wrap('trigger', a => [a[0]]); wrap('bend', a => [a[0], Math.round(a[1])]);
  });
  const notes = () => page.evaluate(async () => { await new Promise(r => setTimeout(r, 80)); return __notes.splice(0); });
  const m = (...a) => page.evaluate(a => __m(...a), a);
  const project = () => page.evaluate(() => Zik.app.history.get());
  const stored = k => page.evaluate(k => JSON.parse(localStorage.getItem(k)), k);
  const row = name => page.locator('#midiinputs li').filter({ has: page.getByText(name, { exact: true }) }).locator('select').first();
  const settings = async () => { await page.click('#settings'); await page.click('#set-tab-son'); if (await page.locator('#midiallow').count()) await page.click('#midiallow'); await page.waitForSelector('#midiinputs li'); };
  const close = () => page.click('dialog .dlg-head .btn');
  const start = async () => {
    await page.goto(url); await page.waitForSelector('.cell[data-v]');
    await page.keyboard.press('Escape');
  };

  await start();
  await settings();
  await row('Clavier A').selectOption('lead');
  await row('Clavier B').selectOption('drums');
  await close();
  await page.click('#play'); await page.waitForFunction(() => window.__eng && __eng.playing, null, { timeout: 20000 }); await page.click('#play');
  await spy();
  await m('a', 0x90, 60, 90); await m('b', 0x90, 38, 90);
  let n = await notes();
  ok(n.includes('noteOn,lead,60') && n.includes('trigger,snare'), 'chaque clavier sur sa piste ' + n.join(' '));
  await m('a', 0x80, 60, 0); await m('b', 0x80, 38, 0);
  await m('a', 0x99, 62, 90); await m('a', 0x89, 62, 0);
  ok((await notes()).includes('noteOn,lead,62'), 'piste choisie : le canal 10 la suit');
  await m('a', 0xe0, 127, 127); await m('b', 0xe0, 127, 127);
  n = (await notes()).filter(x => x.startsWith('bend'));
  ok(n.join(' ') === 'bend,lead,2', 'molette de hauteur : sur la piste de son clavier seulement ' + n.join(' '));
  await m('a', 0xe0, 0, 64); await notes();

  /* même note sur deux claviers, pédale, débranchement */
  await settings(); await row('Clavier B').selectOption('lead'); await close(); await notes();
  await m('a', 0x90, 64, 90); await m('b', 0x90, 64, 90); await notes(); await m('a', 0x80, 64, 0);
  ok(!(await notes()).includes('noteOff,lead,64'), 'même note : reste tenue tant que l’autre la joue');
  await m('b', 0x80, 64, 0);
  ok((await notes()).includes('noteOff,lead,64'), 'même note : s’arrête au second relâchement');
  await settings(); await row('Clavier B').selectOption('bass'); await close();
  await m('a', 0xb0, 64, 127); await m('a', 0x90, 65, 90); await m('b', 0x90, 40, 90); await notes(); await m('a', 0x80, 65, 0); await m('b', 0x80, 40, 0);
  n = await notes();
  ok(n.includes('noteOff,bass,40') && !n.includes('noteOff,lead,65'), 'pédale : seulement pour son clavier');
  await m('b', 0x90, 41, 90);
  await m('a', 0xe0, 127, 127); await notes();
  await page.evaluate(() => __out('a'));
  n = await notes();
  ok(n.includes('noteOff,lead,65') && n.includes('bend,lead,0') && !n.includes('noteOff,bass,41'), 'débranchement : ses notes et sa molette sont relâchées, pas celles de l’autre ' + n.join(' '));
  await m('b', 0x80, 41, 0);

  /* identifiant qui change au rebranchement */
  await page.evaluate(() => __in('a', 'in-7', 'Clavier A'));
  await m('a', 0x90, 67, 90); await m('a', 0x80, 67, 0);
  ok((await notes()).includes('noteOn,lead,67'), 'rebranché avec un autre identifiant : le réglage revient');

  /* enregistrement : chacun sur sa piste, quel que soit l'écran */
  await settings(); await row('Clavier A').selectOption('chords'); await row('Clavier B').selectOption('drums'); await close();
  await page.evaluate(() => Zik.app.history.commit('vide', p => { const pat = p.patterns[0]; for (const v of Zik.state.VOICES) pat.drums[v] = Array(64).fill(0); for (const k of ['bass', 'chords', 'lead']) pat[k] = Array(64).fill(null); }));
  await page.click('#rec'); await page.waitForFunction(() => __eng.playing); await page.waitForTimeout(200);
  await m('a', 0x90, 60, 90); await m('b', 0x90, 39, 90); await page.waitForTimeout(200); await m('a', 0x80, 60, 0); await m('b', 0x80, 39, 0);
  let p = await project(), pat = p.patterns[0];
  ok(pat.chords.some(e => e && e.n.includes(60)) && pat.drums.clap.some(Boolean) && !pat.bass.some(Boolean) && !pat.lead.some(Boolean), 'enregistrement : accords et batterie');
  await page.click('#rec'); await page.click('#play');

  /* associations : par clavier, les anciennes continuent */
  await page.evaluate(() => localStorage.setItem('zik.midimap', JSON.stringify({ '0:20': 'view-groovebox|bass|Réverbe' })));
  await start(); await settings(); await close();
  await m('a', 0xb0, 20, 127); await page.waitForTimeout(700);
  ok((await project()).mix.bass.rev === 1, 'ancienne association : toujours active');
  await settings(); await page.click('#midilearn');
  const knob = page.locator('#view-groovebox .ch[data-ch="lead"] .knob').filter({ hasText: 'Réverbe' });
  await knob.scrollIntoViewIfNeeded(); await knob.click();
  await m('b', 0xb0, 21, 127); await page.waitForTimeout(700);
  const before = (await project()).mix.lead.rev;
  await m('a', 0xb0, 21, 0); await page.waitForTimeout(700);
  ok(before === 1 && (await project()).mix.lead.rev === 1, 'nouvelle association : seulement pour son clavier');
  const map = await stored('zik.midimap');
  ok(map['0:20'] && Object.keys(map).some(k => /^0:21@[a-z0-9]+$/.test(k)), 'les deux sont gardées ' + Object.keys(map));

  /* deux appareils du même nom */
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('zik.help', 'vu'); });
  await start();
  await page.evaluate(() => { __out('a'); __out('b'); __in('a', 'x1', 'Jumeau'); __in('b', 'x2', 'Jumeau'); });
  await settings();
  await row('Jumeau (1)').selectOption('bass'); await row('Jumeau (2)').selectOption('lead');
  await close();
  await page.click('#play'); await page.waitForFunction(() => window.__eng && __eng.playing, null, { timeout: 20000 }); await page.click('#play');
  await spy();
  await m('a', 0x90, 50, 90); await m('b', 0x90, 70, 90); await m('a', 0x80, 50, 0); await m('b', 0x80, 70, 0);
  n = await notes();
  ok(n.includes('noteOn,bass,50') && n.includes('noteOn,lead,70'), 'même nom : deux réglages distincts');
  await page.evaluate(() => { __out('b'); __in('b', 'x9', 'Jumeau'); });
  await m('b', 0x90, 71, 90); await m('b', 0x80, 71, 0);
  ok((await notes()).includes('noteOn,lead,71'), 'même nom, identifiant changé : le bon réglage');
  const devs = await stored('zik.mididevices');
  ok(devs.length === 2 && devs.map(d => d.target).join() === 'bass,lead', 'deux appareils mémorisés');
  await settings();
  await page.locator('#midipanel').scrollIntoViewIfNeeded();
  await page.screenshot({ path: '/tmp/aa-midi.png' });
  await close();

  /* préréglages : claviers reconnus au nom */
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('zik.help', 'vu'); });
  await start();
  await page.evaluate(() => { __out('a'); __out('b'); __in('a', 'p1', 'Minilab3 MIDI'); __in('b', 'p2', 'Clavier inconnu'); });
  await settings();
  const li = name => page.locator('#midiinputs li').filter({ has: page.getByText(name, { exact: true }) });
  ok(await li('Minilab3 MIDI').getByText('Préréglage : Arturia MiniLab 3').count() === 1 && await li('Clavier inconnu').locator('.midi-preset').count() === 0, 'préréglage affiché pour le seul clavier reconnu');
  await row('Minilab3 MIDI').selectOption('bass'); await row('Clavier inconnu').selectOption('bass'); await close();
  await page.click('#play'); await page.waitForFunction(() => window.__eng && __eng.playing, null, { timeout: 20000 }); await page.click('#play');
  await spy();
  const hit = async (k, status, note) => { await m(k, status, note, 90); await m(k, status - 16, note, 0); return (await notes()).join(' '); };
  let got = await hit('a', 0x99, 37);
  ok(got.includes('trigger,snare') && !got.includes('noteOn'), 'pad reconnu : batterie, même si le clavier joue la basse ' + got);
  ok((await hit('a', 0x99, 48)).includes('trigger,ohh'), 'seconde banque de pads');
  ok((await hit('a', 0x90, 37)).includes('noteOn,bass,37'), 'les touches gardent la piste choisie');
  got = await hit('b', 0x99, 37);
  ok(got.includes('noteOn,bass,37') && !got.includes('trigger'), 'appareil inconnu : comme avant ' + got);
  const turn = async (k, cc, v) => { await m(k, 0xb0, cc, v); await page.waitForTimeout(700); return project(); };
  const base = await project();
  let q = await turn('b', 16, 127);
  ok(q.mix.bass.rev === base.mix.bass.rev, 'appareil inconnu : potards sans effet');
  await turn('a', 16, 100); await turn('a', 16, 127); await turn('a', 82, 60); q = await turn('a', 82, 0);
  ok(q.mix.bass.rev === 1 && q.mix.drums.vol === 0, 'potard et curseur préréglés');
  await page.evaluate(() => localStorage.setItem('zik.midimap', JSON.stringify({ '0:19': 'view-groovebox|bass|Réverbe' })));
  const replug = () => page.evaluate(() => { __out('a'); __in('a', 'p1', 'Minilab3 MIDI'); });
  await start(); await replug(); await settings(); await close();
  q = await turn('a', 19, 0);
  ok(q.mix.bass.rev === 0 && q.mix.bass.dly === base.mix.bass.dly, 'association à la main : passe avant le préréglage');
  await settings(); await li('Minilab3 MIDI').getByRole('checkbox').uncheck(); await close();
  q = await turn('a', 82, 127);
  ok(q.mix.drums.vol === 0 && (await stored('zik.mididevices')).some(d => d.preset === false), 'préréglage désactivé et mémorisé');
  await start(); await replug(); await settings();
  ok(!(await li('Minilab3 MIDI').getByRole('checkbox').isChecked()), 'désactivation retrouvée après rechargement');
  const names = await page.evaluate(() => ['MiniLab 3 DIN Thru', 'Minilab37 MIDI', 'Launchkey Mini MK3 MIDI', 'Launchkey MK3 49', 'Launchkey Mini MK4 25', 'KeyLab Essential 49 mk3', 'Arturia KeyLab Essential 61', 'MPK mini 3',
    'MPKmini2', 'MPK mini', 'MPK Mini Play mk3', 'MPK mini IV', 'nanoKONTROL2 SLIDER/KNOB', 'nanoKONTROL Studio', 'V49', 'VI49']
    .map(n => { const p = Zik.midiPresets.find(p => p.match.test(n) && !(p.skip && p.skip.test(n))); return p ? p.name : '-'; }).join('|'));
  ok(names === '-|-|Novation Launchkey Mini MK3|Novation Launchkey MK3|Novation Launchkey MK4|-|Arturia KeyLab Essential|Akai MPK mini mk3|Akai MPK mini mk2|Akai MPK mini (première version)|Akai MPK mini Play mk3|-|Korg nanoKONTROL2|-|Alesis V|Alesis VI', 'reconnaissance des noms ' + names);
  await close();

  /* programme à choisir, mention « à confirmer » */
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('zik.help', 'vu'); });
  await start();
  await page.evaluate(() => { __out('a'); __out('b'); __in('a', 'm2', 'MPKmini2'); __in('b', 'n1', 'Sans préréglage'); });
  await settings();
  ok(await li('MPKmini2').getByText('Préréglage : Akai MPK mini mk2 (à confirmer)').count() === 1, 'mention « à confirmer »');
  await close(); await spy();
  let was = await project(), now = await turn('a', 20, 100);
  ok(now.mix.bass.cut === was.mix.bass.cut && JSON.stringify(now.params) === JSON.stringify(was.params), 'programme non choisi : rien n’est appliqué');
  await settings(); await li('MPKmini2').locator('.midi-variant').selectOption('2'); await row('MPKmini2').selectOption('bass'); await close();
  await turn('a', 17, 30); now = await turn('a', 17, 100);
  ok(now.mix.bass.rev === 0.79, 'programme choisi : ses potards règlent ' + now.mix.bass.rev);

  /* pas relatifs sur un potard préréglé : rien ne saute */
  was = await project();
  await m('a', 0xb0, 21, 1); await m('a', 0xb0, 21, 1); await m('a', 0xb0, 21, 127); await page.waitForTimeout(700);
  ok(JSON.stringify((await project()).mix) === JSON.stringify(was.mix), 'pas relatifs : réglage inchangé');

  /* détection guidée de bout en bout */
  await settings(); await row('Sans préréglage').selectOption('lead'); await close();
  await page.click('#play'); await page.waitForFunction(() => window.__eng && __eng.playing, null, { timeout: 20000 });
  await settings(); await li('Sans préréglage').getByRole('button', { name: 'Détecter pads et potards' }).click();
  await page.waitForSelector('#detect[open]');
  ok(await page.evaluate(() => !__eng.playing), 'la lecture s’arrête pendant la détection');
  const ask = () => page.locator('#detect-ask').innerText();
  await notes();
  const before2 = await project();
  await m('b', 0x93, 70, 100); await m('b', 0x83, 70, 0);
  ok((await ask()).includes('caisse claire'), 'un pad reconnu : étape suivante');
  await m('b', 0x93, 70, 100);
  ok((await page.locator('#detect-note').innerText()).includes('déjà pris'), 'pad déjà pris refusé');
  await m('b', 0x93, 71, 100);
  await page.click('#detect-skip');
  for (let k = 0; k < 5; k++) await page.click('#detect-skip');
  ok((await ask()).includes('potard'), 'étape des potards');
  await m('b', 0xb0, 30, 127); await m('b', 0xb0, 30, 0);
  ok(await page.locator('#detect-target').inputValue() === 'cut' && !(await page.locator('#detect-note').innerText()), 'bouton poussoir ignoré');
  await m('b', 0xb0, 31, 65); await m('b', 0xb0, 31, 65);
  ok((await page.locator('#detect-note').innerText()).includes('relatifs'), 'pas relatifs signalés');
  await m('b', 0xb0, 40, 20); await m('b', 0xb0, 40, 40);
  ok(await page.locator('#detect-target').inputValue() === 'drive', 'potard pris, réglage suivant proposé');
  await page.selectOption('#detect-target', 'rev');
  await m('b', 0xb0, 40, 60); await m('b', 0xb0, 41, 20); await m('b', 0xb0, 41, 90);
  await page.click('#detect-save');
  const after = await project();
  ok(JSON.stringify(after.mix) === JSON.stringify(before2.mix) && JSON.stringify(after.patterns) === JSON.stringify(before2.patterns), 'rien ne change pendant la détection');
  const learned = (await stored('zik.mididevices')).find(d => d.name === 'Sans préréglage').learned;
  ok(JSON.stringify(learned) === JSON.stringify({ pads: { '3:70': 'kick', '3:71': 'snare' }, knobs: { '0:40': 'cut', '0:41': 'rev' } }), 'enregistré ' + JSON.stringify(learned));
  await notes();
  let heard = await hit('b', 0x93, 71);
  ok(heard.includes('trigger,snare') && !heard.includes('noteOn'), 'pad détecté : batterie ' + heard);
  now = await turn('b', 41, 100);
  ok(now.mix.lead.rev === 0.79, 'potard détecté : règle la réverbe');

  /* prioritaire sur le préréglage */
  await settings(); await li('MPKmini2').getByRole('button', { name: 'Détecter pads et potards' }).click();
  for (let k = 0; k < 8; k++) await page.click('#detect-skip');
  await page.selectOption('#detect-target', 'dly');
  await m('a', 0xb0, 17, 20); await m('a', 0xb0, 17, 90);
  await page.click('#detect-save'); await notes();
  was = await project(); now = await turn('a', 17, 100);
  ok(now.mix.bass.dly === 0.79 && now.mix.bass.rev === was.mix.bass.rev, 'la détection remplace le préréglage');

  /* sauvegarde complète, relecture, effacement */
  const kept = await page.evaluate(async () => {
    const raw = localStorage.getItem('zik.mididevices');
    const clean = Zik.midi.cleanLearned({ pads: { '0:36': 'kick', '99:1': 'kick', '0:37': 'evil' }, knobs: { '0:1': '__proto__' } });
    return { raw, clean: JSON.stringify(clean) };
  });
  ok(kept.clean === '{"pads":{"0:36":"kick"},"knobs":{}}', 'réglages détectés vérifiés à la relecture ' + kept.clean);
  await start(); await page.evaluate(() => { __out('a'); __out('b'); __in('b', 'n2', 'Sans préréglage'); });
  await settings();
  ok(await li('Sans préréglage').getByText('Réglages détectés').count() === 1, 'retrouvés après rechargement, identifiant changé');
  await li('Sans préréglage').getByRole('button', { name: 'Effacer' }).click();
  ok((await stored('zik.mididevices')).find(d => d.name === 'Sans préréglage').learned === null, 'effacés');
  await li('Sans préréglage').getByRole('button', { name: 'Détecter pads et potards' }).click();
  await page.screenshot({ path: '/tmp/aa-detect.png' });
  await page.click('#detect-cancel');
  await page.evaluate(() => { __in('a', 'in-0', 'Clavier A'); });

  /* données abîmées */
  await page.evaluate(() => { localStorage.setItem('zik.mididevices', '[null,{"k":"<x>"},{"k":"ab","name":5,"target":"evil"}]'); localStorage.setItem('zik.miditarget', 'evil'); });
  await start(); await settings();
  ok(await page.locator('#miditarget').inputValue() === 'auto' && await page.locator('#midiinputs li').count() === 2, 'réglages abîmés ignorés');

  /* demande sans réponse : un conseil, « Réessayer », puis la réponse tardive */
  const mute = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await mute.addInitScript(() => {
    window.__asks = [];
    navigator.requestMIDIAccess = () => new Promise(res => __asks.push(res));
    navigator.permissions.query = () => Promise.resolve({ state: 'prompt' });
  });
  const p2 = await mute.newPage();
  p2.on('pageerror', e => errors.push(e.message));
  await p2.goto(url); await p2.waitForSelector('.cell[data-v]'); await p2.keyboard.press('Escape');
  await p2.click('#settings'); await p2.click('#set-tab-son'); await p2.click('#midiallow');
  await p2.locator('#midistatus', { hasText: 'barre d\u2019adresse, à gauche ou à droite' }).waitFor({ timeout: 10000 });
  ok(await p2.locator('#midiallow').textContent() === 'Réessayer', 'sans réponse : conseil et « Réessayer »');
  await p2.click('#midiallow');
  ok(await p2.evaluate(() => __asks.length) === 2, '« Réessayer » redemande');
  await p2.evaluate(() => __asks[0]({ inputs: new Map(), onstatechange: null }));
  await p2.locator('#midistatus', { hasText: 'Accès autorisé' }).waitFor();
  ok(!await p2.locator('#midiallow').count(), 'réponse tardive prise en compte');
  await mute.close();

  ok(!errors.length, 'aucune erreur dans la console ' + errors.join(' | '));
  await browser.close(); server.close();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
