/* Zik.backup : « Tout sauvegarder » et « Tout restaurer ». Un .zip sans compression :
     sauvegarde.json  travail en cours, projets enregistrés, description des sons, kits, instruments, réglages
     sons/<id>        octets bruts de chaque son
   Le fichier relu est une donnée non fiable : tout est vérifié avant d'être écrit. La restauration ajoute,
   elle n'écrase aucun projet ni aucun son ; seuls les réglages sont remplacés. */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});

  const MAIN = 'sauvegarde.json';
  const LIMITS = { file: 2000 * 1048576, main: 64 * 1048576, dir: 8 * 1048576, sounds: 5000, projects: 1000, defs: 2000 };
  const SOUND_ID = /^[a-z0-9]{4,32}$/;
  const KINDS = ['hit', 'loop', 'tone'];
  const fail = m => new Error(m);
  /* le programme Windows y ajoute ce que le site n'a pas (natif/zik/web/vst.js) ; vide sur le site */
  const ext = {};
  const mo = n => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' Ko' : Math.round(n / 1048576) + ' Mo');
  const isObj = o => o !== null && typeof o === 'object' && !Array.isArray(o);
  const text = (x, max) => (typeof x === 'string' ? x.slice(0, max) : '');
  const day = t => new Date(t).toLocaleDateString('fr-FR');

  /* ---------- Réglages : liste fermée, chaque valeur vérifiée ---------- */
  const json = (raw, fields) => {
    const o = JSON.parse(raw);
    if (!isObj(o)) return null;
    const out = {};
    for (const k in fields) if (Object.prototype.hasOwnProperty.call(o, k) && fields[k](o[k])) out[k] = o[k];
    return JSON.stringify(out);
  };
  const bool = x => typeof x === 'boolean';
  const between = (a, b) => x => typeof x === 'number' && x >= a && x <= b;
  const word = x => typeof x === 'string' && /^[a-z0-9_-]{1,24}$/i.test(x);
  const ids = x => Array.isArray(x) && x.length <= 40 && x.every(word);
  const among = (...list) => raw => (list.includes(raw) ? raw : null);
  const SETTINGS = {
    'zik.theme': among('auto', 'light', 'dark'),
    'zik.skin': raw => (word(raw) ? raw : null),
    'zik.help': among('vu'),
    'zik.auto': among('0', '1'),
    'zik.frise': raw => (raw === 'tout' || (+raw >= 1 && +raw <= 432) ? raw : null),
    'zik.avance': among('0', '1'),
    'zik.visu': among('barres', 'formes'),
    'zik.qualite': among('auto', 'leger', 'complet'),
    'zik.qualite.non': among('1'),
    'zik.synthview': raw => (word(raw) ? raw : null),
    'zik.miditarget': raw => (word(raw) ? raw : null),
    'zik.midimap': raw => {
      const o = JSON.parse(raw), out = {};
      if (!isObj(o)) return null;
      for (const k of Object.keys(o).slice(0, 2000)) if (/^\d{1,2}:\d{1,3}(@[a-z0-9]{1,12})?$/.test(k) && typeof o[k] === 'string') out[k] = o[k].slice(0, 200);
      return JSON.stringify(out);
    },
    'zik.mididevices': raw => {
      const a = JSON.parse(raw), str = v => (typeof v === 'string' ? v.slice(0, 200) : '');
      if (!Array.isArray(a)) return null;
      return JSON.stringify(a.slice(0, 32).filter(d => isObj(d) && typeof d.k === 'string' && /^[a-z0-9]{1,12}$/.test(d.k))
        .map(d => ({ k: d.k, id: str(d.id), name: str(d.name), maker: str(d.maker), target: word(d.target) ? d.target : null, preset: d.preset !== false,
          variant: word(d.variant) ? d.variant : '', learned: Zik.midi ? Zik.midi.cleanLearned(d.learned) : null })));
    },
    'zik.replie': raw => { try { const a = JSON.parse(raw); return Array.isArray(a) && a.length <= 40 && a.every(word) ? raw : null; } catch (e) { return null; } },
    'zik.cadres': raw => json(raw, { ordre: ids, masques: ids }),
    'zik.reglages': among('sauvegarde', 'son', 'apparence', 'apropos'),
    'zik.metro': raw => json(raw, { on: bool, vol: between(0, 1), countIn: bool }),
    'zik.ui': raw => json(raw, { slot: between(0, 15), view: between(1, 4), follow: bool, mode: x => x === 'pattern' || x === 'song', track: x => ['bass', 'chords', 'lead'].includes(x), chromatic: bool, loops: between(1, 64), kbps: between(128, 320), gview: x => ['tout', 'rythme', 'melodie', 'morceau', 'mixage'].includes(x) }),
    'zik.score': raw => json(raw, { view: word, track: word, names: bool, entry: bool, dur: between(0, 64), dot: bool }),
    'zik.strudel': raw => json(raw, { solo: bool, vol: between(0, 2) })
  };
  function cleanSetting(key, raw) {
    if (typeof raw !== 'string' || raw.length > 100000) return null;
    try { return SETTINGS[key](raw); } catch (e) { return null; }
  }

  /* ---------- Références ---------- */
  const soundRefs = value => new Set(Array.from(JSON.stringify(value).matchAll(/user:([A-Za-z0-9_-]{1,64})/g), m => m[1]));

  /* ---------- Sauvegarde ---------- */
  async function collect(current, onProgress) {
    const S = Zik.state, lib = Zik.library, left = [], z = Zik.export.zipper();
    await lib.ready();
    const projects = [];
    S.flush();
    let index = [];
    try { window.localStorage.getItem('zik.projects'); index = S.listSaved(); }
    catch (e) { left.push('Projets enregistrés et réglages : le stockage du navigateur est indisponible.'); }
    for (const it of index) {
      try { projects.push({ name: it.name, date: it.date, data: S.readSaved(it.id) }); }
      catch (e) { left.push('Projet « ' + it.name + ' » : illisible.'); }
    }
    /* deux onglets ont divergé : la version de l'autre part aussi */
    try {
      const other = S.shared();
      if (other && S.serialize(other) !== S.serialize(S.normalize(current))) projects.push({ name: (other.name + ' (autre onglet)').slice(0, 80), date: Date.now(), data: other });
    } catch (e) { left.push('Version ouverte dans un autre onglet : illisible.'); }

    const sounds = [], have = new Set();
    let total = 0;
    const list = await lib.list();
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (onProgress) onProgress(i, list.length);
      let got = null;
      try { got = await lib.get(m.id); } catch (e) { /* signalé ci-dessous */ }
      if (!got || !got.arrayBuffer || !got.arrayBuffer.byteLength) { left.push('Son « ' + m.name + ' » : illisible.'); continue; }
      const size = got.arrayBuffer.byteLength;
      if (size > lib.MAX_BYTES) { left.push('Son « ' + m.name + ' » : plus de ' + mo(lib.MAX_BYTES) + '.'); continue; }
      if (sounds.length >= LIMITS.sounds || total + size > LIMITS.file - LIMITS.main) {
        left.push('Son « ' + m.name + ' » : le fichier est plein (' + LIMITS.sounds + ' sons ou ' + mo(LIMITS.file) + ' au plus).'); continue;
      }
      try { z.add('sons/' + m.id, new Uint8Array(got.arrayBuffer)); }
      catch (e) { left.push('Son « ' + m.name + ' » : mémoire insuffisante.'); continue; }
      total += size;
      have.add(m.id);
      sounds.push({ id: m.id, name: m.name, kind: m.kind, root: m.root, bpm: m.bpm, type: m.type, bank: m.bank, cat: m.cat, hidden: m.hidden, added: m.added, size });
    }

    const defs = [];
    for (const d of await lib.defs()) {
      const ok = Zik.banks.checkDef(d);
      if (!ok) { left.push('Kit ou instrument « ' + text(d && d.name, 80) + ' » : illisible.'); continue; }
      const lost = Zik.banks.refsOfDef(ok).filter(r => !have.has(r.slice(5))).length;
      if (lost) left.push((ok.type === 'kit' ? 'Kit « ' : 'Instrument « ') + ok.name + ' » : ' + lost + ' son(s) absent(s) du fichier.');
      defs.push(ok);
    }
    for (const [name, p] of [['Travail en cours', current], ...projects.map(x => ['Projet « ' + x.name + ' »', x.data])]) {
      const lost = [...soundRefs(p)].filter(id => !have.has(id)).length;
      if (lost) left.push(name + ' : ' + lost + ' son(s) personnel(s) introuvable(s), absents du fichier.');
    }

    const settings = {};
    for (const key in SETTINGS) {
      let raw = null;
      try { raw = window.localStorage.getItem(key); } catch (e) { /* signalé plus haut */ }
      if (raw === null) continue;
      const v = cleanSetting(key, raw);
      if (v !== null) settings[key] = v;
    }

    if (ext.sauvegarder) await ext.sauvegarder([current, ...projects.map(x => x.data)], (nom, u8) => z.add(nom, u8), left);

    const main = new TextEncoder().encode(JSON.stringify({ app: 'zik', type: 'sauvegarde', v: 1, date: Date.now(), current, projects, sounds, defs, settings, left }));
    if (main.length > LIMITS.main) throw fail('Sauvegarde impossible : les projets pèsent plus de ' + mo(LIMITS.main) + '. Supprimez des projets enregistrés.');
    z.add(MAIN, main);
    return { blob: z.blob(), left, counts: { projects: projects.length, sounds: sounds.length, defs: defs.length, bytes: total } };
  }

  /* ---------- Lecture du fichier, sans le charger en entier ---------- */
  const bytes = async (file, from, to) => new Uint8Array(await file.slice(from, to).arrayBuffer());
  const view = u8 => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  async function openZip(file) {
    const bad = () => fail('Ce fichier n’est pas une sauvegarde lisible : archive .zip abîmée ou incomplète.');
    if (file.size < 22) throw bad();
    if (file.size > LIMITS.file) throw fail('Fichier trop gros : ' + mo(LIMITS.file) + ' au plus.');
    const tail = await bytes(file, Math.max(0, file.size - 65557), file.size), t = view(tail);
    let end = -1;
    for (let i = tail.length - 22; i >= 0; i--) if (t.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw bad();
    const count = t.getUint16(end + 10, true), size = t.getUint32(end + 12, true), at = t.getUint32(end + 16, true);
    if (count > LIMITS.sounds * 2 || size > LIMITS.dir || at + size > file.size) throw bad();
    const dir = await bytes(file, at, at + size), v = view(dir), out = new Map();
    let p = 0;
    for (let k = 0; k < count; k++) {
      if (p + 46 > dir.length || v.getUint32(p, true) !== 0x02014b50) throw bad();
      const nl = v.getUint16(p + 28, true);
      const e = { method: v.getUint16(p + 10, true), crc: v.getUint32(p + 16, true), csize: v.getUint32(p + 20, true), size: v.getUint32(p + 24, true), local: v.getUint32(p + 42, true) };
      out.set(new TextDecoder().decode(dir.subarray(p + 46, p + 46 + nl)), e);
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    }
    /* octets d'une entrée, somme de contrôle vérifiée ; la compression est admise (fichier rezippé à la main) */
    const read = async (e, max) => {
      if (e.size > max || e.csize > max + 65536 || (e.method !== 0 && e.method !== 8)) throw bad();
      const h = view(await bytes(file, e.local, e.local + 30));
      if (h.byteLength < 30 || h.getUint32(0, true) !== 0x04034b50) throw bad();
      const start = e.local + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      let data = await bytes(file, start, start + e.csize);
      if (data.length !== e.csize) throw bad();
      if (e.method) data = await Zik.banks.inflate(data, e.size);
      if (data.length !== e.size || Zik.export.crc32(data) !== e.crc) throw bad();
      return data;
    };
    return { entries: out, read };
  }

  /* Ouvre et vérifie tout, sans rien écrire. */
  async function inspect(file, onProgress) {
    const S = Zik.state, lib = Zik.library;
    const zip = await openZip(file);
    const main = [...zip.entries.keys()].find(n => (n === MAIN || n.endsWith('/' + MAIN)) && !n.startsWith('__MACOSX'));
    if (!main) throw fail('Ce fichier n’est pas une sauvegarde de Zik byMdS.');
    const root = main.slice(0, -MAIN.length);
    let data;
    try { data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await zip.read(zip.entries.get(main), LIMITS.main))); }
    catch (e) { throw fail('Sauvegarde abîmée : sa description est illisible. Rien n’a été restauré.'); }
    if (!isObj(data) || data.app !== 'zik' || data.type !== 'sauvegarde') throw fail('Ce fichier n’est pas une sauvegarde de Zik byMdS.');
    if (data.v !== 1) throw fail('Cette sauvegarde vient d’une version plus récente de Zik byMdS.');
    if (!Array.isArray(data.projects) || !Array.isArray(data.sounds) || !Array.isArray(data.defs) || !isObj(data.settings) ||
      data.projects.length > LIMITS.projects || data.sounds.length > LIMITS.sounds || data.defs.length > LIMITS.defs)
      throw fail('Sauvegarde abîmée ou hors limites. Rien n’a été restauré.');

    const info = { read: zip.read, entries: zip.entries, root, date: data.date > 0 && data.date < 1e14 ? data.date : Date.now(), current: null, projects: [], sounds: [], defs: [], settings: {}, rejected: [], bytes: 0 };
    info.left = (Array.isArray(data.left) ? data.left : []).slice(0, 500).map(x => text(x, 300)).filter(Boolean);
    const project = p => {
      if (!isObj(p)) throw fail('absent');
      return S.parse(JSON.stringify(Object.assign({}, p, { sounds: undefined, defs: undefined })));
    };
    try { info.current = project(data.current); } catch (e) { info.rejected.push('Travail en cours : illisible.'); }
    for (const x of data.projects) {
      const name = text(x && x.name, 80).trim() || 'Sans titre';
      try { info.projects.push({ name, date: x.date > 0 && x.date < 1e14 ? x.date : info.date, data: project(x.data) }); }
      catch (e) { info.rejected.push('Projet « ' + name + ' » : illisible.'); }
    }
    /* bombe de décompression : le total annoncé est borné avant de rien décompresser (collect() ne le dépasse jamais) */
    const announced = data.sounds.reduce((n, s) => n + (s && Number.isInteger(s.size) && s.size > 0 ? Math.min(s.size, lib.MAX_BYTES) : 0), 0);
    if (announced > LIMITS.file) throw fail('Sauvegarde refusée : ses sons pèsent trop lourd une fois décompressés (' + mo(LIMITS.file) + ' au plus). Rien n’a été restauré.');
    const seen = new Set();
    for (let i = 0; i < data.sounds.length; i++) {
      const s = data.sounds[i], name = text(s && s.name, 80) || 'Son sans nom';
      if (onProgress) onProgress(i, data.sounds.length);
      const e = s && typeof s.id === 'string' && SOUND_ID.test(s.id) ? zip.entries.get(root + 'sons/' + s.id) : null;
      if (!e || seen.has(s.id) || typeof s.name !== 'string' || !KINDS.includes(s.kind) || !Number.isInteger(s.root) || s.root < 0 || s.root > 127 ||
        !Number.isInteger(s.size) || s.size <= 0 || s.size > lib.MAX_BYTES || e.size !== s.size) {
        info.rejected.push('Son « ' + name + ' » : absent ou mal décrit.'); continue;
      }
      try { await zip.read(e, lib.MAX_BYTES); }
      catch (x) { info.rejected.push('Son « ' + name + ' » : abîmé dans le fichier.'); continue; }
      seen.add(s.id);
      info.bytes += s.size;
      info.sounds.push({
        id: s.id, name, kind: s.kind, root: s.root, size: s.size, entry: e, type: text(s.type, 60), hidden: s.hidden === true,
        bank: text(s.bank, 80) || undefined, cat: text(s.cat, 120) || undefined,
        bpm: Number.isFinite(s.bpm) ? s.bpm : undefined, added: Number.isFinite(s.added) ? s.added : undefined
      });
    }
    const ids = new Set();
    for (const d of data.defs) {
      const ok = Zik.banks.checkDef(d);
      if (ok && !ids.has(ok.id)) { ids.add(ok.id); info.defs.push(ok); }
      else info.rejected.push('Kit ou instrument « ' + text(d && d.name, 80) + ' » : mal décrit.');
    }
    for (const key in SETTINGS) {
      if (!Object.prototype.hasOwnProperty.call(data.settings, key)) continue;
      const v = cleanSetting(key, data.settings[key]);
      if (v !== null) info.settings[key] = v;
      else info.rejected.push('Réglage « ' + key + ' » : valeur refusée.');
    }
    return info;
  }

  /* Ce qui risque de ne pas entrer, à dire avant de confirmer */
  async function warnings(info) {
    const out = [];
    await Zik.library.ready();
    if (!Zik.library.persistent && info.sounds.length) out.push('Ce navigateur ne garde pas les sons : ils seront perdus à la fermeture de la page.');
    try {
      const e = await navigator.storage.estimate();
      if (e.quota && info.bytes > e.quota - e.usage) out.push('La place semble insuffisante : environ ' + mo(Math.max(0, e.quota - e.usage)) + ' libres pour ' + mo(info.bytes) + ' de sons.');
    } catch (e) { /* estimation indisponible */ }
    const n = Zik.state.listSaved().length + info.projects.length + 1;
    if (n > 200) out.push('Le site garde 200 projets au plus : selon les doublons, jusqu’à ' + (n - 200) + ' projet(s) pourraient ne pas entrer.');
    return out;
  }

  /* ---------- Restauration ---------- */
  const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const SUFFIX = / \(restauré(?: \d+)?\)$/;
  const baseName = n => n.replace(SUFFIX, '');
  function freeName(name, taken, max) {
    if (!taken.has(name)) return name;
    for (let i = 1; ; i++) {
      const tail = i === 1 ? ' (restauré)' : ' (restauré ' + i + ')', n = name.slice(0, max - tail.length) + tail;
      if (!taken.has(n)) return n;
    }
  }
  /* nom donné à chaque son dans Strudel (même règle que strudel-play.js) */
  const slug = n => String(n).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\.[a-z0-9]{2,4}$/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'son';
  function strudelNames(list) {
    const used = new Set(), out = new Map();
    for (const s of list.filter(x => !x.hidden).sort((a, b) => (a.added || 0) - (b.added || 0) || (a.name < b.name ? -1 : 1))) {
      let name = slug(s.name), i = 2;
      while (used.has(name)) name = slug(s.name) + '_' + i++;
      used.add(name); out.set(s.id, name);
    }
    return out;
  }

  async function restore(info, current, onProgress) {
    const S = Zik.state, lib = Zik.library;
    const notesExt = ext.restaurer ? await ext.restaurer(info) : [];
    const report = { added: { sounds: 0, defs: 0, projects: 0 }, same: { sounds: 0, defs: 0, projects: 0 }, renamed: [], failed: [], notes: [], currentName: null, currentId: null, settings: {} };
    report.failed.push(...notesExt);
    await lib.ready();

    /* 1. les sons : d'abord ceux déjà là, à l'identique ; chacun ne sert qu'une fois */
    const have = await lib.list(), byId = new Map(have.map(m => [m.id, m])), claimed = new Set(), map = new Map();
    const sameAs = async (s, m) => {
      if (claimed.has(m.id) || m.size !== s.size) return false;
      const got = await lib.get(m.id);
      if (!got || !sameBytes(new Uint8Array(got.arrayBuffer), await info.read(s.entry, lib.MAX_BYTES))) return false;
      claimed.add(m.id); map.set(s.id, m.id); report.same.sounds++;
      return true;
    };
    for (const s of info.sounds) if (byId.has(s.id)) await sameAs(s, byId.get(s.id));
    for (const s of info.sounds) {
      if (map.has(s.id)) continue;
      for (const m of have) {
        if (m.name === s.name && m.kind === s.kind && m.root === s.root && (m.bank || '') === (s.bank || '') && !!m.hidden === s.hidden && await sameAs(s, m)) break;
      }
    }
    const lost = new Map();                          // ancien identifiant -> nom
    let done = 0;
    for (const s of info.sounds) {
      if (onProgress) onProgress(done++, info.sounds.length);
      if (map.has(s.id)) continue;
      const id = byId.has(s.id) ? lib.newId() : s.id;
      map.set(s.id, id);                             // même en échec : jamais relié au son d'un autre
      try {
        const u8 = await info.read(s.entry, lib.MAX_BYTES);
        await lib.restore(u8.buffer.byteLength === u8.length ? u8.buffer : u8.slice().buffer, Object.assign({}, s, { id }));
        report.added.sounds++;
      } catch (e) {
        lost.set(s.id, s.name);
        report.failed.push('Son « ' + s.name + ' » : ' + ((e && e.message) || 'écriture impossible.'));
      }
    }

    /* 2. les kits et instruments */
    const remapRefs = o => JSON.parse(JSON.stringify(o).replace(/user:([A-Za-z0-9_-]{1,64})/g, (all, id) => 'user:' + (map.get(id) || id)));
    const defs = (await lib.defs()).map(Zik.banks.checkDef).filter(Boolean), defMap = new Map(), usedDefs = new Set();
    const shape = d => JSON.stringify(Object.assign({}, d, { id: '', name: '' }));
    for (const source of info.defs) {
      const label = (source.type === 'kit' ? 'Kit « ' : 'Instrument « ') + source.name + ' »';
      const d = Zik.banks.checkDef(remapRefs(source));
      const twin = defs.find(e => !usedDefs.has(e.id) && shape(e) === shape(d) && (e.name === d.name || baseName(e.name) === d.name));
      if (twin) { usedDefs.add(twin.id); defMap.set(source.id, twin.id); report.same.defs++; continue; }
      const id = defs.some(e => e.id === d.id) ? d.id.slice(0, 3) + lib.newId() : d.id;
      const name = freeName(d.name, new Set(defs.filter(e => e.type === d.type).map(e => e.name)), 80);
      defMap.set(source.id, id);
      const def = Object.assign({}, d, { id, name });
      try {
        await lib.putDef(def);
        defs.push(def); usedDefs.add(id); report.added.defs++;
        if (name !== source.name) report.renamed.push(label + ' devient « ' + name + ' ».');
        const missing = Zik.banks.refsOfDef(source).filter(r => lost.has(r.slice(5))).length;
        if (missing) report.failed.push(label + ' : restauré incomplet, ' + missing + ' son(s) manquant(s).');
      } catch (e) { report.failed.push(label + ' : ' + ((e && e.message) || 'écriture impossible.')); }
    }

    /* 3. les projets : on ajoute, avec un nom libre */
    const relink = p => S.normalize(JSON.parse(JSON.stringify(remapRefs(p)).replace(/\b(?:uk|ui)-[a-z0-9]{4,32}/g, id => defMap.get(id) || id)));
    const key = p => S.serialize(Object.assign({}, S.normalize(p), { name: '' }));
    const known = [];
    for (const it of S.listSaved()) {
      try { known.push({ name: it.name, id: it.id, key: key(S.readSaved(it.id)) }); }
      catch (e) { known.push({ name: it.name, id: it.id, key: '' }); }
    }
    const restored = [];
    const add = (label, wanted, project, source, date) => {
      const name = freeName(wanted, new Set(known.map(k => k.name)), 80);
      try {
        const entry = S.saveAs(name, project, date);
        known.push({ name: entry.name, id: entry.id, key: key(project) });
        restored.push({ name: entry.name, project, source });
        report.added.projects++;
        if (name !== wanted) report.renamed.push(label + ' devient « ' + name + ' » (nom déjà pris).');
        const missing = [...soundRefs(source)].filter(id => lost.has(id)).map(id => lost.get(id));
        if (missing.length) report.failed.push('Projet « ' + name + ' » : restauré sans le(s) son(s) ' + missing.join(', ') + '.');
        return entry;
      } catch (e) { report.failed.push(label + ' : ' + ((e && e.message) || 'écriture impossible.')); return null; }
    };
    for (const it of info.projects) {
      const p = relink(it.data), k = key(p);
      if (known.some(x => x.key === k && (x.name === it.name || baseName(x.name) === it.name))) { report.same.projects++; continue; }
      add('Projet « ' + it.name + ' »', it.name, p, it.data, it.date);
    }
    if (info.current) {
      const p = relink(info.current), k = key(p), twin = known.find(x => x.key === k);
      if (twin) { report.currentName = twin.name; report.currentId = twin.id; report.notes.push('Le travail en cours de la sauvegarde est identique au projet « ' + twin.name + ' ».'); }
      else if (k === key(current)) report.notes.push('Le travail en cours de la sauvegarde est identique à celui ouvert ici.');
      else {
        const entry = add('Travail en cours sauvegardé', ('Travail en cours du ' + day(info.date) + ' : ' + p.name).slice(0, 80), p, info.current, info.date);
        if (entry) { report.currentName = entry.name; report.currentId = entry.id; }
      }
    }

    /* Strudel désigne les sons par leur nom : prévenir si un nom a changé de sens ici */
    const before = strudelNames(info.sounds), after = strudelNames(await lib.list());
    for (const r of restored) {
      if (!r.project.strudel) continue;
      for (const [id, name] of before) {
        const now = after.get(map.get(id));
        if (now && now !== name && new RegExp('(^|[^a-z0-9_])' + name + '([^a-z0-9_]|$)').test(r.project.strudel))
          report.notes.push('Projet « ' + r.name + ' », code Strudel : un autre son s’appelle déjà « ' + name + ' » ici. Écrivez « ' + now + ' » pour retrouver le vôtre.');
      }
    }

    /* 4. les réglages */
    for (const k in info.settings) {
      try { window.localStorage.setItem(k, info.settings[k]); report.settings[k] = info.settings[k]; }
      catch (e) { report.failed.push('Réglage « ' + k + ' » : stockage du navigateur plein ou indisponible.'); }
    }
    lib.changed();
    return report;
  }

  /* ---------- Fenêtres ---------- */
  let ui = null;       // { h, btn, dialog, toast, save, current, apply, open }
  const items = (title, list) => (list.length ? [ui.h('h3', { text: title }), ui.h('ul', { class: 'list backup-list' }, list.map(t => ui.h('li', null, ui.h('span', { text: t }))))] : []);
  const plural = (n, one, many) => n + ' ' + (n > 1 ? many : one);

  /* fenêtre d'attente : la page prévient avant de se fermer */
  async function busy(title, run) {
    const msg = ui.h('p', { role: 'status', text: 'Préparation…' });
    const d = ui.dialog(title, body => body.append(msg));
    d.querySelector('.dlg-head button').hidden = true;
    d.addEventListener('cancel', e => e.preventDefault());
    const hold = e => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', hold);
    try { return await run((i, n) => { msg.textContent = 'Sons : ' + (i + 1) + ' sur ' + n; }); }
    finally { window.removeEventListener('beforeunload', hold); d.close(); }
  }

  async function saveAll() {
    try {
      const out = await busy('Tout sauvegarder', progress => collect(ui.current(), progress));
      const d = new Date(), two = n => String(n).padStart(2, '0');
      const name = 'zik-bymds-sauvegarde-' + d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '.zip';
      const c = out.counts;
      const summary = 'Travail en cours, ' + plural(c.projects, 'projet enregistré', 'projets enregistrés') + ', ' + plural(c.sounds, 'son', 'sons') + ' (' + mo(c.bytes) + '), ' +
        plural(c.defs, 'kit ou instrument', 'kits et instruments') + ' et les réglages.';
      let said;
      try { said = await ui.save(name, out.blob); }
      catch (e) { throw fail(((e && e.message) || 'Enregistrement impossible.') + ' Taille du fichier : ' + mo(out.blob.size) + '.'); }
      if (!out.left.length) return ui.toast(said + ' ' + summary);
      ui.dialog('Sauvegarde incomplète', body => body.append(ui.h('p', { text: said + ' ' + summary }), ...items('Ce qui manque dans le fichier', out.left)));
    } catch (e) {
      console.warn(e);
      ui.dialog('Sauvegarde impossible', body => body.append(ui.h('p', { role: 'alert', text: (e && e.message) || 'La sauvegarde a échoué : aucun fichier n’a été créé.' })));
    }
  }

  function confirmRestore(info, warns) {
    return new Promise(resolve => {
      let ok = false;
      const d = ui.dialog('Restaurer cette sauvegarde ?', (body, dlg) => {
        const facts = [
          info.current ? 'Travail en cours : « ' + info.current.name + ' »' : 'Aucun travail en cours lisible',
          plural(info.projects.length, 'projet enregistré', 'projets enregistrés') + (info.projects.length ? ' : ' + info.projects.map(p => p.name).join(', ') : ''),
          plural(info.sounds.length, 'son', 'sons') + ' (' + mo(info.bytes) + ')',
          plural(info.defs.length, 'kit ou instrument', 'kits et instruments') + (info.defs.length ? ' : ' + info.defs.map(x => x.name).join(', ') : ''),
          plural(Object.keys(info.settings).length, 'réglage', 'réglages')
        ];
        body.append(ui.h('p', { text: 'Sauvegarde du ' + day(info.date) + '.' }), ...items('Contenu du fichier', facts),
          ...items('Ne sera pas restauré', info.rejected), ...items('Déjà absent à la sauvegarde', info.left), ...items('Attention', warns),
          ui.h('p', { text: 'Les projets et les sons sont ajoutés : rien de ce qui est ici n’est écrasé, y compris le morceau ouvert. Les réglages (thème, métronome, MIDI, vues) sont remplacés par ceux du fichier.' }),
          ui.h('div', { class: 'row' }, ui.btn('Restaurer', { id: 'restorego', class: 'btn accent', onclick: () => { ok = true; dlg.close(); } }), ui.btn('Annuler', { onclick: () => dlg.close() })));
      });
      d.addEventListener('close', () => resolve(ok));
    });
  }

  async function restoreFile(file) {
    let started = false;
    try {
      const info = await busy('Lecture de la sauvegarde', progress => inspect(file, progress));
      if (!await confirmRestore(info, await warnings(info))) return;
      started = true;
      const r = await busy('Restauration', progress => restore(info, ui.current(), progress));
      ui.apply(r.settings);
      const a = r.added, s = r.same;
      const failed = info.rejected.concat(r.failed);
      ui.dialog(failed.length ? 'Restauration incomplète' : 'Restauration terminée', (body, d) => {
        body.append(ui.h('p', { id: 'restored', text: 'Ajoutés : ' + plural(a.projects, 'projet', 'projets') + ', ' + plural(a.sounds, 'son', 'sons') + ', ' + plural(a.defs, 'kit ou instrument', 'kits et instruments') + '.' }),
          s.projects + s.sounds + s.defs ? ui.h('p', { text: 'Déjà présents, non dupliqués : ' + plural(s.projects, 'projet', 'projets') + ', ' + plural(s.sounds, 'son', 'sons') + ', ' + plural(s.defs, 'kit ou instrument', 'kits et instruments') + '.' }) : '',
          r.currentName ? ui.h('p', { text: 'Le travail en cours sauvegardé est dans vos morceaux (nom du morceau, Ouvrir), sous « ' + r.currentName + ' ».' }) : '',
          ...items('Non restauré', failed), ...items('Renommé', r.renamed), ...items('À savoir', r.notes),
          ui.h('p', { text: Object.keys(r.settings).length ? 'Réglages remplacés par ceux du fichier. Rechargez la page pour qu’ils soient tous pris en compte.' : 'Aucun réglage modifié.' }),
          ui.h('div', { class: 'row' },
            Object.keys(r.settings).length && Zik.library.persistent ? ui.btn('Recharger la page', { id: 'restorereload', class: 'btn accent', onclick: () => location.reload() }) : '',
            r.currentId ? ui.btn('Ouvrir ce travail', { id: 'restoreopen', onclick: () => { d.close(); ui.open(r.currentId, r.currentName); } }) : ''));
      });
    } catch (e) {
      console.warn(e);
      if (started) Zik.library.changed();
      ui.dialog('Restauration impossible', body => body.append(ui.h('p', { role: 'alert', text: ((e && e.message) || 'La restauration a échoué.') +
        (started ? ' Elle s’est arrêtée en cours de route : une partie a pu être ajoutée. Rien n’a été écrasé, vous pouvez la relancer.' : ' Rien n’a été modifié.') })));
    }
  }

  Zik.backup = { collect, inspect, restore, saveAll, restoreFile, setup: x => { ui = x; }, LIMITS, ext };
})();
