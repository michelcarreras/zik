/* Morceaux en fichiers sur l'ordinateur (.zik.json, format du programme Windows) : node tests/AI-fichiers.js */
'use strict';
const fs = require('fs');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

/* sélecteurs de fichiers du navigateur : absents, ou remplacés par des doublures qui notent ce qu'on leur fait */
const ABSENT = () => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; };
const FAKE = () => {
  const fs = window.__fs = { picks: 0, writes: [], cancel: false, fail: false, files: {}, suggested: '' };
  const handle = name => ({
    name,
    getFile: async () => new File([fs.files[name]], name),
    createWritable: async () => { let data; return {
      write: async b => { if (fs.fail) throw new DOMException('non', 'NotAllowedError'); data = await b.text(); },
      close: async () => { fs.files[name] = data; fs.writes.push(name); },
      abort: async () => {}
    }; }
  });
  window.showSaveFilePicker = async o => {
    if (fs.cancel) throw new DOMException('annulé', 'AbortError');
    fs.picks++; fs.suggested = o.suggestedName; return handle('choix' + fs.picks + '.zik.json');
  };
  window.showOpenFilePicker = async () => [handle(fs.open)];
};

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch();
  const errors = [];
  const open = async (init, opts) => {
    const context = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 720 } }, opts));
    await context.addInitScript(init);
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.waitForSelector('.cell[data-v]', { state: 'attached' });
    await page.click('#introclose');
    return page;
  };
  const bpm = p => p.evaluate(() => Zik.app.history.get().bpm);
  const setBpm = (p, v) => p.evaluate(v => Zik.app.history.commit('test', d => { d.bpm = v; }), v);
  const dirty = p => p.locator('.namewrap.dirty').count();
  const note = p => p.evaluate(() => document.querySelector('#nm-file').textContent);
  const toast = async (p, re) => { await p.waitForFunction(s => new RegExp(s).test(document.body.innerText), re.source); return true; };
  const download = async (p, act) => { const [d] = await Promise.all([p.waitForEvent('download'), act()]); return { name: d.suggestedFilename(), buffer: fs.readFileSync(await d.path()) }; };
  const asFile = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(data) });
  const openInput = async (p, file) => { await p.click('#pmore'); await p.click('#nm-open'); await p.setInputFiles('#openfile', file); };
  const closeDialogs = p => p.evaluate(() => document.querySelectorAll('dialog[open]').forEach(d => d.close()));
  const counts = p => p.evaluate(async () => ({ sounds: (await Zik.library.list()).length, projects: Zik.state.listSaved().length }));

  console.log('Sans File System Access');
  const a = await open(ABSENT);
  /* un son personnel de 9 Mo (au-delà de l'ancienne limite de 8 Mo), posé sur la caisse claire */
  await a.evaluate(async () => {
    const data = [new Float32Array(44100 * 100).map((x, i) => Math.sin(i / 20) / 4)];
    const m = await Zik.library.add(Zik.library.wav(data, 44100), { name: 'ma caisse', kind: 'hit' });
    Zik.app.history.commit('test', p => { p.voices.snare.sample = 'user:' + m.id; p.bpm = 91; p.name = 'Été clair'; });
  });
  check(await dirty(a) === 0 && /Pas encore de fichier/.test(await note(a)), 'au départ : aucun fichier lié');
  const first = await download(a, () => a.keyboard.press('Control+s'));
  const data = JSON.parse(first.buffer);
  check(first.name === 'ete-clair.zik.json' && data.sounds.length === 1 && data.sounds[0].data.length > 11e6, 'Ctrl+S télécharge le morceau avec son son', [first.name, data.sounds && data.sounds[0].data.length]);
  check(/ete-clair\.zik\.json, à jour/.test(await note(a)) && await dirty(a) === 0, 'fichier nommé, à jour', await note(a));
  await setBpm(a, 92);
  check(await dirty(a) === 1 && /non enregistrés/.test(await note(a)), 'changements non enregistrés signalés', await note(a));
  await a.click('#pname');
  await download(a, () => a.keyboard.press('Control+s'));
  check(await dirty(a) === 0, 'Ctrl+S marche aussi depuis un champ');
  await a.keyboard.press('Escape');
  await a.click('#pmore'); await a.click('#nm-open');
  check(/ordinateur/.test(await a.innerText('dialog[open]')) && /Dans ce navigateur/i.test(await a.innerText('dialog[open]')), 'Ouvrir distingue l’ordinateur et le navigateur');
  const [chooser] = await Promise.all([a.waitForEvent('filechooser'), a.click('#openpick')]);
  check(!!chooser, 'sans sélecteur moderne : champ de fichier classique');
  await closeDialogs(a);

  console.log('Profil vierge');
  const b = await open(ABSENT);
  await setBpm(b, 140);
  await openInput(b, asFile(first.name, first.buffer));
  await b.waitForFunction(() => Zik.app.history.get().bpm === 91);
  const got = await b.evaluate(async () => { const r = Zik.app.history.get().voices.snare.sample; const g = await Zik.library.get(r.slice(5)); return { name: g && g.meta.name, size: g && g.arrayBuffer.byteLength }; });
  check(got.name === 'ma caisse' && got.size === 8820044, 'le son personnel est rétabli', got);
  check((await counts(b)).projects === 1 && await b.evaluate(() => Zik.state.openSaved(Zik.state.listSaved()[0].id).bpm) === 140, 'le travail en cours a été rangé avant', await counts(b));
  check(await b.locator('dialog[open]').count() === 0 && /à jour/.test(await note(b)), 'fenêtre fermée, fichier à jour');
  await openInput(b, asFile(first.name, first.buffer));
  await toast(b, /ouvert/);
  check((await counts(b)).sounds === 1, 'rouvrir ne double pas le son', await counts(b));
  await closeDialogs(b);

  console.log('Fichiers abîmés et anciens');
  await b.waitForFunction(() => Zik.state.listSaved().length === 2);
  const before = [await counts(b), await bpm(b)];
  const bad = Object.assign({}, data, { sounds: [Object.assign({}, data.sounds[0], { data: '!!!!' })] });
  for (const [label, content, re] of [['tronqué', first.buffer.subarray(0, 5000), /illisible/], ['son piégé', JSON.stringify(bad), /refusé/], ['autre chose', '{"a":1}', /ne contient pas de projet/]]) {
    await openInput(b, asFile('x.zik.json', content));
    await toast(b, re);
    const after = [await counts(b), await bpm(b)];
    check(JSON.stringify(after) === JSON.stringify(before), 'fichier ' + label + ' : refusé, rien ne change', [before, after]);
    await closeDialogs(b);
  }
  const old = await b.evaluate(() => Zik.state.serialize(Object.assign(Zik.state.create(), { bpm: 77 })));
  await openInput(b, asFile('ancien.json', old));
  await b.waitForFunction(() => Zik.app.history.get().bpm === 77);
  check(/ancien\.json/.test(await note(b)), 'ancien .json ouvert');
  const drop = await b.evaluateHandle(t => { const d = new DataTransfer(); d.items.add(new File([t.replace('"bpm":77', '"bpm":66')], 'glisse.zik.json')); return d; }, old);
  await b.dispatchEvent('#top', 'dragover', { dataTransfer: drop });
  await b.dispatchEvent('#top', 'drop', { dataTransfer: drop });
  await b.waitForFunction(() => Zik.app.history.get().bpm === 66);
  check(true, 'fichier glissé sur la page');
  await b.evaluate(() => Zik.app.files.open(Zik.state.serialize(Object.assign(Zik.state.create(), { bpm: 88 }))));
  check(await bpm(b) === 88 && await b.evaluate(async () => typeof (await Zik.app.files.project()).blob.text === 'function' && !!Zik.app.files.name()), 'Zik.app.files (programme Windows) : project, name, open');
  await b.click('#settings');
  check(!await b.locator('#importjson').count() && !/\.json/.test(await b.innerText('dialog[open] section >> nth=0')), 'Réglages : plus d’import ni d’export .json');

  console.log('File System Access (simulé)');
  const c = await open(FAKE);
  const fsState = () => c.evaluate(() => ({ picks: __fs.picks, writes: __fs.writes.join(), suggested: __fs.suggested }));
  const written = async (n, act) => { await act(); await c.waitForFunction(n => __fs.writes.length === n, n); return fsState(); };
  await c.evaluate(() => { __fs.cancel = true; });
  await c.keyboard.press('Control+s');
  await c.waitForTimeout(300);
  check((await fsState()).writes === '' && /Pas encore/.test(await note(c)), 'choix annulé : rien, aucun lien');
  await c.evaluate(() => { __fs.cancel = false; });
  let s = await written(1, () => c.keyboard.press('Control+s'));
  check(s.picks === 1 && /\.zik\.json$/.test(s.suggested), 'Ctrl+S : sélecteur, puis écriture', s);
  await setBpm(c, 101);
  s = await written(2, () => c.keyboard.press('Control+s'));
  check(s.picks === 1 && s.writes === 'choix1.zik.json,choix1.zik.json' && await c.evaluate(() => JSON.parse(__fs.files['choix1.zik.json']).bpm) === 101, 'Ctrl+S réécrit le même fichier', s);
  s = await written(3, async () => { await c.click('#pmore'); await c.click('#nm-disk'); });
  check(s.picks === 2, 'le menu propose de choisir où', s);
  s = await written(4, () => c.keyboard.press('Control+Shift+S'));
  check(s.picks === 3, 'Ctrl+Maj+S : autre fichier', s);
  await c.evaluate(() => { __fs.fail = true; });
  await setBpm(c, 102);
  await c.keyboard.press('Control+s');
  await toast(c, /Enregistrement impossible/);
  check(await dirty(c) === 1, 'écriture refusée : dit, et toujours non enregistré');
  await c.evaluate(() => { __fs.fail = false; __fs.open = 'choix1.zik.json'; });
  await c.click('#pmore'); await c.click('#nm-open'); await c.click('#openpick');
  await c.waitForFunction(() => Zik.app.history.get().bpm === 101);
  await c.waitForFunction(() => !document.querySelector('dialog[open]'));
  await setBpm(c, 103);
  s = await written(5, () => c.keyboard.press('Control+s'));
  check(s.picks === 3 && s.writes.endsWith(',choix1.zik.json'), 'fichier ouvert : Ctrl+S le réécrit', s);
  await c.evaluate(() => { Zik.app.history.undo(); Zik.app.history.undo(); });
  check(await bpm(c) === 102 && /Pas encore/.test(await note(c)), 'annuler l’ouverture délie le fichier', [await bpm(c), await note(c)]);
  s = await written(6, () => c.keyboard.press('Control+s'));
  check(s.picks === 4, 'il n’est donc pas écrasé', s);
  await c.click('#pmore'); await c.click('#nm-new'); await c.click('dialog[open] button:text-is("Nouveau projet")');
  await c.waitForFunction(() => /Pas encore/.test(document.querySelector('#nm-file').textContent));
  check(true, 'Nouveau : plus de fichier lié');
  await c.click('#share'); 
  if (await c.locator('#sharefile').count()) await c.click('#sharefile');
  await closeDialogs(c);

  console.log('Téléphone');
  const m = await open(FAKE, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await m.click('#menubtn'); await m.click('#pmore');
  const phone = await download(m, () => m.click('#nm-disk'));
  check(/\.zik\.json$/.test(phone.name) && await m.evaluate(() => __fs.picks) === 0, 'téléchargement, sans sélecteur', phone.name);
  if (!await m.isVisible('#pmore')) await m.click('#menubtn');
  await m.click('#pmore'); await m.click('#nm-open');
  const [fc] = await Promise.all([m.waitForEvent('filechooser'), m.click('#openpick')]);
  await fc.setFiles(asFile('tel.json', old));
  await m.waitForFunction(() => Zik.app.history.get().bpm === 77);
  check(true, 'ouverture d’un fichier');

  check(!errors.length, 'aucune erreur', errors.slice(0, 3));
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
