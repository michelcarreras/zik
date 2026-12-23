/* Banques de sons, .zip, kits, SoundFont : node tests/P-banks.js [dossier des captures] [dossier app]
   Toutes les données d'essai sont fabriquées ici ; rien n'est ajouté au dépôt. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-P');
const APP = process.argv[3] || path.join(__dirname, '..', 'app');
fs.mkdirSync(SHOTS, { recursive: true });
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

const http = require('http');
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

/* ---------- Données d'essai ---------- */
function wav(freq, n = 4410) {
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * freq / 44100) * 16000 * (1 - i / n)), 44 + i * 2);
  return b;
}
const KIT_FILES = {
  'Kicks/kick_v1_rr1.wav': 60, 'Kicks/kick_v1_rr2.wav': 62, 'Kicks/kick_v2_rr1.wav': 64, 'Caisses/Grosse caisse.wav': 55,
  'Caisses/caisse claire.wav': 220, 'Charley/Closed Hat.wav': 6000, 'Charley/open_hat.wav': 5000, 'clap.wav': 1500,
  'Toms/floor tom.wav': 110, 'Cymbales/ride.wav': 4000, 'Perc/shaker.wav': 7000, 'divers/bruit_bizarre.wav': 333
};
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zik-P-'));
const folder = path.join(root, 'Ma Batterie');
for (const [name, f] of Object.entries(KIT_FILES)) {
  fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
  fs.writeFileSync(path.join(folder, name), wav(f));
}
fs.writeFileSync(path.join(folder, 'lisez-moi.txt'), 'pas un son');

const CRC = new Uint32Array(256).map((_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? 0xEDB88320 ^ (i >>> 1) : i >>> 1; return i; });
const crc = d => { let c = ~0; for (const x of d) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
/* files : [{name, data, method, fake}] ; fake = taille annoncée mensongère */
function zip(files) {
  const locals = [], centrals = [];
  let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name), method = f.method == null ? 8 : f.method;
    const body = method === 8 ? zlib.deflateRawSync(f.data) : f.data, usize = f.fake == null ? f.data.length : f.fake;
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x800, 6); l.writeUInt16LE(method, 8);
    l.writeUInt32LE(crc(f.data), 14); l.writeUInt32LE(body.length, 18); l.writeUInt32LE(usize, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc(f.data), 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(usize, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    locals.push(l, name, body); centrals.push(c, name);
    off += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
const write = (name, data) => { const f = path.join(root, name); fs.writeFileSync(f, data); return f; };

/* SoundFont minimale : « Orgue essai » (boucle tenue, deux zones) et « Piano essai » (paire stéréo, décroissance). */
function sf2() {
  const chunk = (id, data) => { const h = Buffer.alloc(8); h.write(id); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]); };
  const list = (type, ...c) => chunk('LIST', Buffer.concat([Buffer.from(type), ...c]));
  const rec = (size, fill) => { const b = Buffer.alloc(size); fill(b); return b; };
  const RATE = 22050, PERIOD = 50, LEN = PERIOD * 40;            // 441 Hz, bouclé sur des périodes entières
  const one = rec(LEN * 2 + 92, b => { for (let i = 0; i < LEN; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * i / PERIOD) * 12000), i * 2); });
  const smpl = Buffer.concat([one, one, one]), step = one.length / 2;
  const shdr = (name, i, link, type) => rec(46, b => {
    b.write(name); const s = i * step;
    b.writeUInt32LE(s, 20); b.writeUInt32LE(s + LEN, 24); b.writeUInt32LE(s + PERIOD * 10, 28); b.writeUInt32LE(s + PERIOD * 30, 32);
    b.writeUInt32LE(RATE, 36); b[40] = 69; b.writeUInt16LE(link, 42); b.writeUInt16LE(type, 44);
  });
  const gen = (op, v) => rec(4, b => { b.writeUInt16LE(op, 0); typeof v === 'string' ? (b[2] = +v.split('-')[0], b[3] = +v.split('-')[1]) : b.writeInt16LE(v, 2); });
  const izones = [
    /* orgue : zone globale (relâchement), puis deux zones bouclées */
    [gen(38, -3000)],
    [gen(43, '0-63'), gen(54, 1), gen(53, 0)],
    [gen(43, '64-127'), gen(54, 1), gen(52, 5), gen(53, 0)],
    /* piano : gauche et droite, boucle avec maintien nul */
    [gen(17, -500), gen(36, -1200), gen(37, 1000), gen(54, 1), gen(53, 1)],
    [gen(17, 500), gen(36, -1200), gen(37, 1000), gen(54, 1), gen(53, 2)]
  ];
  const ibag = [], igen = [];
  for (const z of izones) { ibag.push(rec(4, b => b.writeUInt16LE(igen.length, 0))); igen.push(...z); }
  ibag.push(rec(4, b => b.writeUInt16LE(igen.length, 0)));
  const named = (size, name, at, bag, extra) => rec(size, b => { b.write(name); b.writeUInt16LE(bag, at); if (extra) extra(b); });
  const phdr = [named(38, 'Orgue essai', 24, 0), named(38, 'Piano essai', 24, 1, b => b.writeUInt16LE(1, 20)), named(38, 'EOP', 24, 2)];
  const pbag = [0, 1, 2].map(i => rec(4, b => b.writeUInt16LE(i, 0)));
  const pgen = [gen(41, 0), gen(41, 1), gen(0, 0)];
  const inst = [named(22, 'orgue', 20, 0), named(22, 'piano', 20, 3), named(22, 'EOI', 20, 5)];
  const pdta = list('pdta', chunk('phdr', Buffer.concat(phdr)), chunk('pbag', Buffer.concat(pbag)), chunk('pmod', Buffer.alloc(10)), chunk('pgen', Buffer.concat(pgen)),
    chunk('inst', Buffer.concat(inst)), chunk('ibag', Buffer.concat(ibag)), chunk('imod', Buffer.alloc(10)), chunk('igen', Buffer.concat(igen)),
    chunk('shdr', Buffer.concat([shdr('sinus', 0, 0, 1), shdr('gauche', 1, 2, 4), shdr('droite', 2, 1, 2), rec(46, b => b.write('EOS'))])));
  const body = Buffer.concat([Buffer.from('sfbk'), list('INFO', chunk('ifil', rec(4, b => b.writeUInt16LE(2, 0)))), list('sdta', chunk('smpl', smpl)), pdta]);
  return chunk('RIFF', body);
}

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const newContext = () => browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const open = async ctx => {
    const p = await ctx.newPage();
    p.setDefaultTimeout(10000);
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(url); await p.waitForTimeout(500);
    if (await p.locator('#introclose').count()) await p.click('#introclose');
    return p;
  };
  const ctx = await newContext();
  const page = await open(ctx);
  const shot = name => page.screenshot({ path: path.join(SHOTS, name + '.png') });
  const P = fn => page.evaluate(`(() => { const p = Zik.app.history.get(); return ${fn}; })()`);
  const step = async (name, fn) => {
    console.log('-- ' + name);
    try { await fn(); }
    catch (e) { check(false, name, e.message.split('\n').slice(0, 8).join(' | ')); await shot('echec-' + name.slice(0, 2)); }
    await page.evaluate(() => document.querySelectorAll('dialog').forEach(d => d.close()));
  };
  const openImport = async () => { await page.click('#importbtn'); await page.waitForSelector('#importdlg'); };
  const done = () => page.waitForFunction(() => /importé|impossible|refus|abîm|invalide|Aucun|protégée|Trop|trop/i.test((document.querySelector('#impstatus') || {}).textContent || ''));
  /* rendu hors ligne d'une note ou d'un motif : énergie dans des fenêtres données (secondes) */
  const render = (change, windows) => page.evaluate(async ([change, windows]) => {
    const p = JSON.parse(JSON.stringify(Zik.app.history.get()));
    for (const v of Zik.state.VOICES) p.patterns[0].drums[v].fill(0);
    for (const t of ['bass', 'chords', 'lead']) p.patterns[0][t].fill(null);
    p.patterns[0].mods = {}; p.patterns[0].bars = 1; p.bpm = 120; p.swing = 0; p.mix.lead.rev = 0; p.mix.lead.dly = 0;
    new Function('p', change)(p);
    await Zik.app.ensureAudio();
    const b = await Zik.app.engine.render(p, { mode: 'pattern', slot: 0, tail: 1 });
    const d = b.getChannelData(0);
    return windows.map(([a, z]) => { let s = 0; for (let i = Math.floor(a * 44100); i < z * 44100; i++) s += d[i] * d[i]; return Math.sqrt(s / ((z - a) * 44100)); });
  }, [change, windows]);

  await step('1. boutons d’import visibles', async () => {
    check(await page.isVisible('#importbtn'), 'bouton dans l’en-tête');
    await openImport(); await shot('1-import');
    for (const id of ['imp-files', 'imp-folder', 'imp-zip', 'imp-sf2', 'imp-pack']) check(await page.locator('#' + id).count() === 1, 'champ ' + id);
    await page.evaluate(() => document.querySelector('#importdlg').close());
    await page.selectOption('#preset', 'import');
    check(await page.locator('#importdlg').count() === 1, 'entrée Importer du menu des sons');
    check(await P('p.sound.bass') !== 'import', 'le menu ne change pas le son');
  });

  await step('2. dossier et sous-dossiers', async () => {
    await openImport();
    await page.setInputFiles('#imp-folder', folder);
    await done();
    const all = await page.evaluate(async () => (await Zik.library.list()).map(m => [m.bank, m.cat || '', m.name]));
    check(all.length === 12 && all.every(x => x[0] === 'Ma Batterie'), '12 sons dans la banque, le texte ignoré', all.length);
    check(all.some(x => x[1] === 'Kicks' && x[2] === 'kick_v1_rr1'), 'le sous-dossier devient la catégorie', all[0]);
  });

  await step('3. créer un kit', async () => {
    await openImport();
    await page.setInputFiles('#imp-folder', folder);        // deuxième fois : nom distinct
    await done();
    await page.click('#impkit');
    await page.waitForSelector('#kitdlg');
    const map = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#kitdlg .kit-map li')].map(li => [li.dataset.name, li.querySelector('select').value])));
    const want = { kick_v1_rr1: 'kick', kick_v1_rr2: 'kick', kick_v2_rr1: 'kick', 'caisse claire': 'snare', 'Closed Hat': 'chh', open_hat: 'ohh', clap: 'clap', 'floor tom': 'tom', ride: 'ride', shaker: 'perc', bruit_bizarre: '', 'Grosse caisse': '' };
    check(Object.entries(want).every(([n, v]) => map[n] === v), 'voix reconnues', map);
    await shot('3-kit');
    await page.selectOption('#kitdlg li[data-name="bruit_bizarre"] select', 'perc');
    await page.fill('#kitname', 'Kit d’essai');
    await page.click('#kitgo');
    await page.waitForFunction(() => Zik.app.history.get().kit.startsWith('uk-'));
    const def = await page.evaluate(async () => (await Zik.library.defs())[0]);
    check(def.voices.kick.length === 2 && def.voices.kick[0].refs.length === 2 && def.voices.perc[0].refs.length === 2, 'couches de force, variantes, choix corrigé', def.voices.kick);
    const names = await page.evaluate(async () => (await Zik.banks.arrange([{ path: 'a.wav', size: 1 }]), ['BD 01', 'SD', 'CH', 'OH', 'HiHat Open', 'Crash', 'Conga', 'Cymbale', 'piano C4'].map(n => Zik.banks.voiceOf(n))));
    check(names.join() === 'kick,snare,chh,ohh,ohh,ride,perc,ride,', 'autres noms', names);
  });

  await step('4. le kit joue, après rechargement aussi', async () => {
    const hit = "p.patterns[0].drums.kick[0] = 1; p.patterns[0].drums.ride[8] = 1;";
    let r = await render(hit, [[0, 0.05], [1, 1.05]]);
    check(r[0] > 0.005 && r[1] > 0.005, 'rendu avec le kit', r);
    await page.waitForTimeout(700);
    await page.reload(); await page.waitForTimeout(700);
    check((await P('p.kit')).startsWith('uk-'), 'kit gardé dans le projet');
    r = await render(hit, [[0, 0.05], [1, 1.05]]);
    check(r[0] > 0.005 && r[1] > 0.005, 'rendu après rechargement', r);
    check((await page.evaluate(() => Zik.app.engine.missing)).length === 0, 'aucun son manquant');
    await page.click('#tabbtn-sons');
    await page.waitForSelector('.kit.cur h3');
    check(await page.textContent('.kit.cur h3') === 'Kit d’essai', 'kit dans la liste des kits');
    await shot('4-sons');
    const pad = page.locator('.kit.cur .pad').first();
    await pad.click();
  });

  await step('5. banques : replier, chercher, renommer', async () => {
    await page.click('#tabbtn-sons');
    check(await page.locator('#banks details.bank').count() === 2, 'deux banques');
    check(await page.locator('#banks li[data-sound]').count() === 0, 'banques repliées');
    await page.click('#banks details[data-bank="Ma Batterie"] summary');
    await page.waitForSelector('#banks li[data-sound]');
    check(await page.locator('#banks details[data-bank="Ma Batterie"] h4').count() === 7, 'catégories');
    await page.fill('#soundsearch', 'shaker');
    await page.waitForFunction(() => document.querySelectorAll('#banks li[data-sound]').length === 2);
    check(true, 'recherche');
    await page.fill('#soundsearch', '');
    await page.click('#banks details[data-bank="Ma Batterie"] summary ~ .bank-body button:has-text("Renommer")');
    await page.fill('#bankname', 'Seconde');
    await page.press('#bankname', 'Enter');
    await page.waitForSelector('#banks details[data-bank="Seconde"]');
    await page.locator('#banks details[data-bank="Seconde"]').scrollIntoViewIfNeeded();
    await shot('5-banques');
    await page.click('#banks details[data-bank="Seconde"] button:has-text("Supprimer la banque")');
    await page.click('dialog button:has-text("Supprimer")');
    await page.waitForFunction(() => document.querySelectorAll('#banks details.bank').length === 1);
    check((await page.evaluate(async () => (await Zik.library.list()).length)) === 12, 'banque entière supprimée');
  });

  await step('6. archives .zip', async () => {
    await openImport();
    await page.setInputFiles('#imp-zip', write('pack.zip', zip([
      { name: 'Perso/kicks/kick.wav', data: wav(60) }, { name: 'Perso/snare.wav', data: wav(200), method: 0 },
      { name: '../../evasion.wav', data: wav(300) }, { name: '__MACOSX/x.wav', data: wav(10) }, { name: 'notes.txt', data: Buffer.from('x') }])));
    await done();
    const got = await page.evaluate(async () => (await Zik.library.list()).filter(m => m.bank === 'pack').map(m => (m.cat || '') + ':' + m.name).sort());
    check(got.length === 3 && got.join().includes('evasion') && !got.join().includes('..'), 'deflate et stockage, chemins neutralisés', got);
    const before = await page.evaluate(async () => (await Zik.library.list()).length);
    const bad = async (label, data) => {
      await page.evaluate(() => { document.querySelector('#impstatus').textContent = ''; });
      await page.setInputFiles('#imp-zip', write(label + '.zip', data));
      await done().catch(async e => { console.log('      ' + label + ' sans réponse : ' + await page.textContent('#impstatus')); throw e; });
      const t = await page.textContent('#impstatus');
      console.log('      ' + label + ' : ' + t);
      check((await page.evaluate(async () => (await Zik.library.list()).length)) === before, 'refusé : ' + label, t);
    };
    await bad('tronque', zip([{ name: 'a.wav', data: wav(60) }]).subarray(0, 200));
    await bad('pas un zip', Buffer.from('bonjour'));
    await bad('bombe', zip([{ name: 'a.wav', data: Buffer.alloc(40 * 1048576), fake: 1000 }]));
    await bad('enorme', zip(Array.from({ length: 20 }, (_, i) => ({ name: i + '.wav', data: wav(60), fake: 29 * 1048576 }))));
    await bad('trop de fichiers', zip(Array.from({ length: 501 }, (_, i) => ({ name: i + '.wav', data: wav(60, 10), method: 0 }))));
  });

  await step('7. dépôt d’un dossier', async () => {
    const r = await page.evaluate(async () => {
      const file = n => ({ isFile: true, fullPath: n, file: ok => ok(new File(['x'], n.split('/').pop())) });
      const dir = (children) => ({ isDirectory: true, isFile: false, createReader: () => { let k = 0; return { readEntries: ok => ok(k < children.length ? [children[k++]] : []) }; } });
      const top = dir([file('/D/a.wav'), dir([file('/D/sous/b.wav')])]);
      const list = await Zik.banks.fromDrop({ items: [{ webkitGetAsEntry: () => top }], files: [] });
      return Zik.banks.arrange(list).items.map(i => [i.bank, i.cat, i.name].join('|'));
    });
    check(r.join() === 'D||a.wav,D|sous|b.wav', 'parcours des sous-dossiers', r);
  });

  await step('8. SoundFont', async () => {
    const font = sf2();
    await openImport();
    await page.setInputFiles('#imp-sf2', write('essai.sf2', font));
    await page.waitForSelector('#sf2dlg');
    check(await page.locator('#sf2dlg .sf-list li').count() === 2, 'deux presets listés');
    for (const box of await page.locator('#sf2dlg input[type=checkbox]').all()) await box.check();
    await shot('8-sf2');
    await page.click('#sfgo');
    await page.waitForSelector('#sf2dlg', { state: 'detached' });
    const d = await page.evaluate(async () => (await Zik.library.defs()).filter(x => x.type === 'inst').sort((a, b) => a.name.localeCompare(b.name)));
    check(d.length === 2 && d[0].zones.length === 2 && d[1].zones.length === 1, 'zones par note, paire stéréo réunie', d.map(x => x.zones.length));
    check(Math.abs(d[0].zones[0].ls - 500 / 22050) < 1e-6 && d[0].zones[0].r > 0.1 && d[0].zones[1].tune === 5 && d[1].zones[0].s < 0.01, 'boucle, relâchement, accord, maintien', d[0].zones[0]);
    const hidden = await page.evaluate(async () => (await Zik.library.list()).filter(m => m.hidden).length);
    check(hidden === 2, 'échantillons rangés à part', hidden);
    const note = id => `p.sound.lead = 'smp:${id}'; p.patterns[0].lead[0] = {n:69, v:0.8, len:8};`;
    const organ = await render(note(d[0].id), [[0.1, 0.2], [0.8, 0.95], [1.6, 1.9]]);
    check(organ[0] > 0.01 && organ[1] > organ[0] * 0.8 && organ[2] < organ[0] * 0.05, 'orgue : la boucle tient, puis relâche', organ);
    const piano = await render(note(d[1].id), [[0.01, 0.06], [0.8, 0.95]]);
    check(piano[0] > 0.01 && piano[1] < piano[0] * 0.15, 'piano : la boucle décroît', piano);
    await page.click('#tabbtn-groovebox');
    check(await page.locator(`#preset option[value="smp:${d[0].id}"]`).count() === 1, 'dans le menu de la piste');
    await page.click('#tabbtn-partition');
    await page.waitForSelector(`.sc-sound option[value="smp:${d[0].id}"]`, { state: 'attached' });
    check(true, 'dans la partition');
    await page.click('#tabbtn-groovebox');
    await page.selectOption('#preset', 'smp:' + d[0].id);
    await page.evaluate(async () => { await Zik.app.ensureAudio(); Zik.app.engine.noteOn('bass', 45, 0.8); await new Promise(r => setTimeout(r, 300)); Zik.app.engine.noteOff('bass', 45); });
  });

  await step('9. SoundFont abîmée', async () => {
    const good = sf2();
    await openImport();
    await page.setInputFiles('#imp-sf2', write('coupe.sf2', good.subarray(0, good.length - 100)));
    await done();
    check(/SoundFont invalide/.test(await page.textContent('#impstatus')), 'fichier tronqué refusé avec un message');
    const r = await page.evaluate(async b64 => {
      const base = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      let seed = 7, ok = 0, refused = 0;
      const odd = [];
      const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
      const pdta = base.length - 700;
      for (let k = 0; k < 3000; k++) {
        const u = base.slice();
        for (let j = 0; j <= rnd(6); j++) u[k % 2 ? rnd(u.length) : pdta + rnd(700)] = [0, 1, 127, 128, 255, rnd(256)][rnd(6)];
        try { const f = Zik.sf2.parse(u.buffer); for (const p of f.presets) for (const z of f.regions(p.index)) f.pcm(z.start, z.end); ok++; }
        catch (e) { if (/SoundFont|Preset/.test(e.message)) refused++; else odd.push(e.message); }
      }
      return { ok, refused, odd: odd.slice(0, 3) };
    }, good.toString('base64'));
    check(!r.odd.length && r.refused > 100, '3000 fichiers altérés : refus propre ou lecture', r);
  });

  await step('10. projet .json avec kit et instrument', async () => {
    await page.click('#settings');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Exporter en .json")')]);
    const file = path.join(root, 'projet.json');
    await dl.saveAs(file);
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    check(data.defs && data.defs.length === 2 && data.sounds.length >= 10, 'kit, instrument et sons joints', [data.defs && data.defs.length, data.sounds && data.sounds.length]);
    const other = await newContext(), b = await open(other);
    await b.click('#settings');
    await b.setInputFiles('#importjson', file);
    await b.waitForFunction(() => Zik.app.history.get().kit.startsWith('uk-'));
    const got = await b.evaluate(async () => {
      await Zik.app.ensureAudio();
      await Zik.app.engine.loadFor(Zik.app.history.get());
      return { missing: Zik.app.engine.missing, defs: (await Zik.library.defs()).length };
    });
    check(got.defs === 2 && !got.missing.length, 'ouvert sur un autre appareil', got);
    data.defs[0].voices = { kick: [{ vmax: 1, refs: ['file:../secret'] }] }; data.defs[0].type = 'kit'; data.defs[0].id = 'uk-abcdef';
    const refused = await b.evaluate(t => { try { Zik.state.parseFile(t); return ''; } catch (e) { return e.message; } }, JSON.stringify(data));
    check(/refusé/.test(refused), 'définition altérée refusée', refused);
    await other.close();
  });

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  fs.rmSync(root, { recursive: true, force: true });
  console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
  process.exit(fails ? 1 : 0);
})();
