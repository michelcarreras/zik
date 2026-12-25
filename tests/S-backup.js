/* « Tout sauvegarder » et « Tout restaurer » : node tests/S-backup.js [dossier des captures] */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { start, ok, failures } = require('./F-common');
const SHOTS = process.argv[2] || path.join(os.tmpdir(), 'zik-S');
fs.mkdirSync(SHOTS, { recursive: true });

(async () => {
  const t = await start();
  const open = async (init, width) => {
    const p = await t.page({ acceptDownloads: true, viewport: { width: width || 1280, height: 800 } });
    if (init) await p.addInitScript(init);
    await p.goto(t.base);
    await p.waitForSelector('#view-groovebox .slot');
    return p;
  };
  const addSound = (p, name, freq) => p.evaluate(async ([name, freq]) => {
    const d = new Float32Array(4410).map((_, i) => 0.5 * Math.sin(i * 2 * Math.PI * freq / 44100) * (1 - i / 4410));
    return (await Zik.library.add(Zik.library.wav([d], 44100), { name, kind: 'hit' })).id;
  }, [name, freq]);
  /* état lisible d'un profil : projets (avec le nom des sons reliés), sons, kits */
  const state = p => p.evaluate(async () => {
    const sounds = await Zik.library.list(), defs = await Zik.library.defs();
    const byId = new Map(sounds.map(s => ['user:' + s.id, s.name]));
    const projects = Zik.state.listSaved().map(e => {
      const x = Zik.state.readSaved(e.id), kit = defs.find(d => d.id === x.kit);
      return { name: e.name, bpm: x.bpm, kick: x.voices.kick.sample && (byId.get(x.voices.kick.sample) || 'PERDU'), kit: kit ? kit.name : x.kit,
        kitSounds: kit ? Zik.banks.refsOfDef(kit).map(r => byId.get(r) || 'PERDU') : null };
    });
    return { sounds: sounds.map(s => s.name).sort(), ids: sounds.map(s => s.id), defs: defs.map(d => d.name).sort(), projects,
      current: Zik.app.history.get().name, proto: ({}).pollue };
  });
  const settings = async p => { await p.click('#settings'); await p.waitForSelector('#backupall'); };
  const saveAll = async (p, file) => {
    await settings(p);
    const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#backupall')]);
    await dl.saveAs(file);
    await p.evaluate(() => document.querySelectorAll('dialog').forEach(d => d.close()));
    return dl.suggestedFilename();
  };
  const pick = async (p, file) => {
    await p.evaluate(() => document.querySelectorAll('dialog').forEach(d => d.close()));
    await settings(p);
    await p.setInputFiles('#restorefile', file);
  };
  const restore = async (p, file) => {
    await pick(p, file);
    await p.click('#restorego');
    await p.waitForSelector('#restored');
    return p.locator('dialog[open]').innerText();
  };
  const closeAll = p => p.evaluate(() => document.querySelectorAll('dialog').forEach(d => d.close()));

  /* ---------- profil de départ ---------- */
  const A = await open();
  const kickId = await addSound(A, 'Mon kick', 60), kitSound = await addSound(A, 'Caisse maison', 200);
  await A.evaluate(async ([kickId, kitSound]) => {
    const kit = await Zik.banks.createKit('Kit maison', new Map([[kitSound, 'snare']]), 'neuf');
    const p = structuredClone(Zik.app.history.get());
    p.voices.kick.sample = 'user:' + kickId; p.kit = kit.id; p.bpm = 101;
    /* dates distinctes : l'ordre de restauration (le plus récent d'abord) ne dépend pas de la milliseconde */
    Zik.state.saveAs('Premier', p, Date.now() - 2000);
    Zik.state.saveAs('Second', Object.assign(structuredClone(p), { bpm: 102 }), Date.now() - 1000);
    Zik.app.history.commit('essai', d => { d.name = 'En chantier'; d.bpm = 133; d.voices.kick.sample = 'user:' + kickId; d.kit = kit.id; });
    for (const [k, v] of Object.entries({ 'zik.theme': 'dark', 'zik.skin': 'sable', 'zik.synthview': 'cables', 'zik.miditarget': 'drums', 'zik.avance': '1', 'zik.mididevices': '[{"k":"ab12","id":"in-0","name":"Clavier","maker":"","target":"bass"}]' })) localStorage.setItem(k, v);
    localStorage.setItem('zik.metro', JSON.stringify({ on: true, vol: 0.25, countIn: true }));
  }, [kickId, kitSound]);
  const file = path.join(SHOTS, 'sauvegarde.zip');
  const name = await saveAll(A, file);
  ok(/^zik-bymds-sauvegarde-\d{4}-\d{2}-\d{2}\.zip$/.test(name), 'nom du fichier daté : ' + name);
  const zipBytes = fs.readFileSync(file);
  ok(zipBytes.includes(Buffer.from('sauvegarde.json')) && zipBytes.includes(Buffer.from('sons/' + kickId)) && zipBytes.includes(Buffer.from('RIFF')), 'zip : description et sons en octets bruts');

  /* ---------- profil vierge ---------- */
  const B = await open();
  const before = await state(B);
  await pick(B, file);
  await B.waitForSelector('#restorego');
  const asked = await B.locator('dialog[open]').innerText();
  ok(/Premier/.test(asked) && /En chantier/.test(asked) && /Kit maison/.test(asked) && /réglages/i.test(asked), 'la confirmation montre le contenu');
  await B.screenshot({ path: path.join(SHOTS, 'confirmation.png') });
  await B.click('dialog[open] >> text=Annuler');
  ok((await state(B)).sounds.length === 0 && (await state(B)).projects.length === 0, 'annuler : rien n’est écrit');
  await restore(B, file);
  await B.screenshot({ path: path.join(SHOTS, 'bilan.png') });
  let s = await state(B);
  ok(s.sounds.join() === 'Caisse maison,Mon kick' && s.ids.includes(kickId) && s.defs.join() === 'Kit maison', 'sons et kit restaurés');
  ok(s.projects.length === 3 && s.projects.every(p => p.kick === 'Mon kick' && p.kit === 'Kit maison' && p.kitSounds.join() === 'Caisse maison'), 'projets restaurés et reliés');
  ok(s.projects.some(p => /^Travail en cours du .* : En chantier$/.test(p.name) && p.bpm === 133), 'travail en cours devenu un projet nommé');
  ok(s.current === before.current, 'le travail en cours d’arrivée n’a pas bougé');
  await B.click('#restorereload');
  await B.waitForSelector('#view-groovebox .slot');
  const set = await B.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.skin, localStorage.getItem('zik.synthview'), localStorage.getItem('zik.miditarget'), JSON.parse(localStorage.getItem('zik.metro')).vol]);
  ok(set.join() === 'dark,sable,cables,drums,0.25', 'réglages appliqués : ' + set.join());
  ok(await B.evaluate(() => JSON.parse(localStorage.getItem('zik.mididevices'))[0].target) === 'bass', 'piste d’un clavier MIDI restaurée');
  ok(await B.getAttribute('#advanced', 'aria-checked') === 'true' && await B.locator('#tabbtn-code').isVisible(), 'mode avancé restauré');
  ok((await state(B)).projects.length === 3, 'projets toujours là après rechargement');

  /* ---------- deux fois le même fichier ---------- */
  const again = await restore(B, file);
  s = await state(B);
  ok(s.sounds.length === 2 && s.defs.length === 1 && s.projects.length === 3, 'seconde restauration : aucun doublon');
  ok(/Déjà présents/.test(again), 'seconde restauration : annoncée');
  await closeAll(B);

  /* ---------- profil déjà rempli : mêmes identifiants et mêmes noms ---------- */
  const C = await open();
  await C.evaluate(async ([kickId]) => {
    const d = new Float32Array(2000).fill(0.1);
    await Zik.library.restore(await Zik.library.wav([d], 44100).arrayBuffer(), { id: kickId, name: 'Mon kick', kind: 'hit', root: 60 });
    const p = structuredClone(Zik.app.history.get());
    p.voices.kick.sample = 'user:' + kickId; p.bpm = 90;
    Zik.state.saveAs('Premier', p);
    Zik.app.history.commit('essai', x => { x.name = 'Ici'; x.bpm = 91; });
  }, [kickId]);
  const said = await restore(C, file);
  s = await state(C);
  const mine = s.projects.find(p => p.name === 'Premier'), theirs = s.projects.find(p => p.name === 'Premier (restauré)');
  ok(mine && mine.bpm === 90 && theirs && theirs.bpm === 101 && /Premier \(restauré\)/.test(said), 'nom pris : renommé et annoncé, rien écrasé');
  ok(s.sounds.length === 3 && s.current === 'Ici', 'son au même identifiant ajouté à part, travail en cours intact');
  const linked = await C.evaluate(async kickId => {
    const e = Zik.state.listSaved().find(x => x.name === 'Premier (restauré)'), id = Zik.state.readSaved(e.id).voices.kick.sample.slice(5);
    const old = Zik.state.readSaved(Zik.state.listSaved().find(x => x.name === 'Premier').id).voices.kick.sample.slice(5);
    return { moved: id !== kickId, size: (await Zik.library.get(id)).arrayBuffer.byteLength, old: (await Zik.library.get(old)).arrayBuffer.byteLength };
  }, kickId);
  ok(linked.moved && linked.size === 44 + 8820 && linked.old === 44 + 4000, 'chaque projet reste relié à son son');
  await closeAll(C);
  await restore(C, file);
  const s2 = await state(C);
  ok(s2.sounds.length === 3 && s2.projects.length === s.projects.length && s2.defs.length === 1, 'profil rempli, seconde restauration : aucun doublon');
  await closeAll(C);

  /* ---------- fichiers abîmés ou hostiles ---------- */
  const D = await open();
  const refused = async (label, data) => {
    const f = path.join(SHOTS, 'mauvais.zip');
    fs.writeFileSync(f, data);
    await pick(D, f);
    await D.waitForSelector('dialog[aria-label="Restauration impossible"]');
    const msg = await D.locator('dialog[open]').innerText();
    const st = await state(D);
    ok(/Rien n’a (été|été restauré)|Rien n’a été modifié/.test(msg) && !st.sounds.length && !st.projects.length, label);
    await closeAll(D);
  };
  await refused('fichier quelconque refusé', Buffer.from('ceci n’est pas un zip, vraiment pas'));
  await refused('fichier tronqué refusé', zipBytes.subarray(0, zipBytes.length - 100));
  const broken = Buffer.from(zipBytes);
  broken[broken.indexOf('"type":"sauvegarde"') + 2] ^= 1;
  await refused('description abîmée refusée', broken);
  /* un octet faux dans un son : lui seul est écarté, et nommé */
  const one = Buffer.from(zipBytes);
  one[one.indexOf('RIFF') + 100] ^= 255;
  fs.writeFileSync(path.join(SHOTS, 'un-son.zip'), one);
  const partial = await restore(D, path.join(SHOTS, 'un-son.zip'));
  s = await state(D);
  ok(s.sounds.length === 1 && /Restauration incomplète/.test(partial) && /abîmé dans le fichier/.test(partial), 'son abîmé nommé, le reste restauré');
  await closeAll(D);
  /* valeurs hostiles */
  const E = await open();
  const evil = await E.evaluate(async () => {
    const main = '{"app":"zik","type":"sauvegarde","v":1,"date":1,"current":{"patterns":[],"__proto__":{"pollue":1}},' +
      '"projects":[{"name":"x","data":{"v":9,"patterns":[]}},{"name":"__proto__","data":{"patterns":[],"constructor":{"prototype":{"pollue":1}}}}],' +
      '"sounds":[{"id":"__proto__","name":"p","kind":"hit","root":60,"size":1}],"defs":[{"id":"uk-abcd","type":"kit","name":"k","voices":{"kick":[{"vmax":1,"refs":["file:../../x"]}]}}],' +
      '"settings":{"__proto__":{"pollue":1},"zik.theme":"<img>","zik.autosave":"x","zik.metro":"{\\"__proto__\\":{\\"pollue\\":1},\\"vol\\":9}"}}';
    const blob = Zik.export.zip([{ name: 'sauvegarde.json', data: new TextEncoder().encode(main) }]);
    const info = await Zik.backup.inspect(blob);
    const r = await Zik.backup.restore(info, Zik.app.history.get());
    return { rejected: info.rejected.join(' | '), settings: r.settings, auto: localStorage.getItem('zik.autosave'), proto: ({}).pollue };
  });
  ok(evil.proto === undefined && evil.auto !== 'x' && evil.settings['zik.metro'] === '{}' && !evil.settings['zik.theme'] && /« x »/.test(evil.rejected) && /Kit ou instrument/.test(evil.rejected) && /Son « p »/.test(evil.rejected), 'entrées hostiles écartées et nommées');

  /* ---------- place manquante ---------- */
  const Q = await open(() => {
    const put = IDBObjectStore.prototype.put;
    let n = 0;
    IDBObjectStore.prototype.put = function (...a) {
      if (this.name === 'data' && ++n > 1) throw new DOMException('plein', 'QuotaExceededError');
      return put.apply(this, a);
    };
    const set = Storage.prototype.setItem;
    let saved = 0;
    Storage.prototype.setItem = function (k, v) {
      if (/^zik\.project\./.test(k) && ++saved > 1) throw new DOMException('plein', 'QuotaExceededError');
      return set.call(this, k, v);
    };
  });
  const full = await restore(Q, file);
  s = await state(Q);
  ok(s.sounds.length === 1 && s.projects.length === 1, 'quota : ce qui tient est restauré, sans moitié de son');
  ok(/Restauration incomplète/.test(full) && /plus de place/.test(full) && /Projet « Premier »/.test(full) && /Travail en cours/.test(full) && /Caisse maison/.test(full) && /Kit maison/.test(full), 'quota : ce qui manque est nommé');
  await Q.screenshot({ path: path.join(SHOTS, 'quota.png') });

  /* ---------- son disparu à la sauvegarde ---------- */
  await A.evaluate(id => Zik.library.remove(id), kickId);
  await settings(A);
  await Promise.all([A.waitForEvent('download'), A.click('#backupall')]);
  await A.waitForSelector('dialog[aria-label="Sauvegarde incomplète"]');
  ok(/Premier.*introuvable/.test(await A.locator('dialog[open]').innerText()), 'sauvegarde incomplète : annoncée avec le nom du projet');
  await closeAll(A);

  /* ---------- page hébergée : le .zip passe tel quel ---------- */
  const H = await open(() => { window.saved = []; window.claude = { use: async () => ({ save: async o => { window.saved.push([o.filename, o.data.type]); } }) }; });
  await settings(H);
  await H.click('#backupall');
  await H.waitForFunction(() => window.saved.length);
  const hosted = await H.evaluate(() => window.saved[0]);
  ok(/\.zip$/.test(hosted[0]) && hosted[1] === 'application/zip', 'hébergé : ' + hosted.join(' '));

  /* ---------- nom du site et en-tête ---------- */
  const N = await open(null, 1280);
  const head = await N.evaluate(() => {
    const top = document.getElementById('top'), b = document.querySelector('.brand');
    const mids = [...top.children].map(c => { const r = c.getBoundingClientRect(); return r.top + r.height / 2; });
    return { title: document.title, brand: b.textContent, lines: Math.max(...mids) - Math.min(...mids), h: top.offsetHeight, over: document.documentElement.scrollWidth - innerWidth, sign: !document.querySelector('.foot .sign') };
  });
  await N.screenshot({ path: path.join(SHOTS, 'entete.png') });
  ok(head.title === 'Zik byMdS' && head.brand === 'Zik byMdS' && head.sign, 'nom du site : titre et en-tête, pas de second byMdS en bas');
  ok(head.lines < 6 && head.over <= 0, 'en-tête sur une ligne à 1280 px : ' + JSON.stringify(head));
  await settings(N);
  await N.screenshot({ path: path.join(SHOTS, 'reglages.png') });

  const errors = [A, B, C, D, E, H, N].flatMap(p => p.errors);
  ok(!errors.length, 'aucune erreur dans les pages : ' + errors.slice(0, 3).join(' / '));
  await t.close();
  console.log(failures() ? failures() + ' échec(s)' : 'Tout passe.');
  process.exit(failures() ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
