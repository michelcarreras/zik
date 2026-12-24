/* Zik.banks : banques de sons (dossiers, .zip), SoundFont .sf2, kits et instruments de l'utilisateur.
   Tous les fichiers lus ici sont des données non fiables : bornes et limites vérifiées partout.
   Les noms de fichiers ne servent que d'étiquettes. */
(function () {
  'use strict';
  const Zik = window.Zik = window.Zik || {};

  const LIMITS = {
    files: 500,                 // sons par banque
    entries: 3000,              // fichiers parcourus dans un dossier ou une archive
    fileBytes: 30 * 1048576,    // un son
    totalBytes: 300 * 1048576,  // une banque, une archive
    sf2Bytes: 200 * 1048576,
    presets: 2000, zones: 256, samples: 128, sfTotal: 100 * 1048576,
    kitSounds: 64
  };
  const AUDIO = /\.(wav|mp3|ogg|oga|flac|aif|aiff|m4a|aac|webm|opus)$/i;
  const VOICES = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
  const fail = m => new Error(m);
  const mo = n => Math.round(n / 1048576) + ' Mo';

  /* ---------- Chemins et fichiers ---------- */
  function parts(path) {
    return String(path).replace(/\\/g, '/').split('/').map(s => s.replace(/[\u0000-\u001f]/g, ' ').trim())
      .filter(s => s && s !== '.' && s !== '..');
  }
  const junk = p => p.some(s => s.startsWith('.') || s === '__MACOSX');

  /* entrées [{path, file}] -> sons retenus, rangés en banque (premier dossier) et catégorie (sous-dossiers) */
  function arrange(entries, bankName) {
    const out = [];
    let total = 0, ignored = 0;
    for (const e of entries) {
      const p = parts(e.path);
      if (!p.length || junk(p) || !AUDIO.test(p[p.length - 1])) { ignored++; continue; }
      const size = e.size != null ? e.size : e.file.size;
      if (!size || size > LIMITS.fileBytes) { ignored++; continue; }
      total += size;
      out.push({ entry: e, p, size });
    }
    if (out.length > LIMITS.files) throw fail('Trop de sons (' + out.length + ') : ' + LIMITS.files + ' au plus par banque.');
    if (total > LIMITS.totalBytes) throw fail('Banque trop grosse (' + mo(total) + ') : ' + mo(LIMITS.totalBytes) + ' au plus.');
    /* dossier commun : c'est le nom de la banque */
    const first = out.length && out[0].p.length > 1 ? out[0].p[0] : null;
    const common = first && out.every(o => o.p.length > 1 && o.p[0] === first) ? first : null;
    const items = out.map(o => {
      const p = common ? o.p.slice(1) : o.p;
      return { entry: o.entry, name: p[p.length - 1], cat: p.slice(0, -1).join(' / '), bank: bankName || common || null };
    });
    return { items, ignored };
  }

  /* dossier glissé : parcours des entrées du navigateur (à appeler pendant l'évènement drop) */
  function fromDrop(dt) {
    const roots = Array.from(dt.items || []).map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    const plain = Array.from(dt.files || []);
    if (!roots.some(r => r.isDirectory)) return Promise.resolve(plain.map(f => ({ path: f.name, file: f })));
    const out = [];
    let seen = 0;
    async function walk(entry, depth) {
      if (++seen > LIMITS.entries || depth > 8) throw fail('Dossier trop grand : ' + LIMITS.entries + ' fichiers et 8 niveaux au plus.');
      if (entry.isFile) {
        const file = await new Promise((ok, ko) => entry.file(ok, ko));
        out.push({ path: entry.fullPath, file });
        return;
      }
      const reader = entry.createReader();
      for (;;) {                                    // readEntries rend la liste par paquets
        const batch = await new Promise((ok, ko) => reader.readEntries(ok, ko));
        if (!batch.length) return;
        for (const child of batch) await walk(child, depth + 1);
      }
    }
    return (async () => { for (const r of roots) await walk(r, 0); return out; })();
  }

  /* ---------- Archive .zip (stockage et deflate) ---------- */
  async function inflate(bytes, expected) {
    if (!window.DecompressionStream) throw fail('Ce navigateur ne sait pas ouvrir les archives compressées.');
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const out = new Uint8Array(expected);
    let n = 0;
    for (;;) {
      let step;
      try { step = await reader.read(); } catch (e) { throw fail('Archive abîmée : décompression impossible.'); }
      if (step.done) break;
      if (n + step.value.length > expected) { reader.cancel(); throw fail('Archive refusée : un fichier est plus gros qu’annoncé.'); }
      out.set(step.value, n);
      n += step.value.length;
    }
    if (n !== expected) throw fail('Archive abîmée : un fichier est incomplet.');
    return out;
  }

  /* Liste les sons de l'archive sans rien décompresser ; chaque entrée a read() -> Blob. */
  function readZip(ab) {
    const bad = () => fail('Archive .zip abîmée ou non reconnue.');
    const v = new DataView(ab), u8 = new Uint8Array(ab), size = ab.byteLength;
    let end = -1;
    for (let i = size - 22; i >= 0 && i >= size - 22 - 65535; i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
    if (end < 0) throw bad();
    const count = v.getUint16(end + 10, true);
    let at = v.getUint32(end + 16, true);
    if (count === 0xffff || at === 0xffffffff) throw fail('Archive trop grande (format zip64 non pris en charge).');
    if (count > LIMITS.entries) throw fail('Archive refusée : plus de ' + LIMITS.entries + ' fichiers.');
    const out = [];
    let total = 0;
    for (let k = 0; k < count; k++) {
      if (at + 46 > size || v.getUint32(at, true) !== 0x02014b50) throw bad();
      const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true);
      const csize = v.getUint32(at + 20, true), usize = v.getUint32(at + 24, true);
      const nl = v.getUint16(at + 28, true), el = v.getUint16(at + 30, true), cl = v.getUint16(at + 32, true);
      const local = v.getUint32(at + 42, true);
      if (at + 46 + nl > size) throw bad();
      const raw = u8.subarray(at + 46, at + 46 + nl);
      let name;
      try { name = new TextDecoder('utf-8', { fatal: true }).decode(raw); }
      catch (e) { name = new TextDecoder('windows-1252').decode(raw); }
      at += 46 + nl + el + cl;
      const p = parts(name);
      if (name.endsWith('/') || !p.length || junk(p) || !AUDIO.test(name)) continue;
      if (flags & 1) throw fail('Archive protégée par mot de passe : impossible de la lire.');
      if (method !== 0 && method !== 8) throw fail('Archive compressée d’une façon non prise en charge.');
      if (usize > LIMITS.fileBytes) continue;
      total += usize;
      if (total > LIMITS.totalBytes) throw fail('Archive refusée : plus de ' + mo(LIMITS.totalBytes) + ' une fois décompressée.');
      if (local + 30 > size || v.getUint32(local, true) !== 0x04034b50) throw bad();
      const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
      if (start + csize > size || (method === 0 && csize !== usize)) throw bad();
      out.push({
        path: p.join('/'), size: usize,
        read: async () => {
          const data = u8.subarray(start, start + csize);
          return new Blob([method ? await inflate(data, usize) : data]);
        }
      });
    }
    return out;
  }

  /* ---------- Import d'une banque ---------- */
  async function uniqueBank(name) {
    const used = new Set((await Zik.library.list()).map(m => m.bank));
    let n = name, i = 2;
    while (used.has(n)) n = name + ' ' + i++;
    return n;
  }
  /* entries : [{path, file}] ou celles de readZip */
  async function importBank(entries, bankName, onProgress) {
    const a = arrange(entries, bankName);
    if (!a.items.length) throw fail('Aucun son trouvé (WAV, MP3, OGG, FLAC, AIFF).');
    const renamed = new Map();
    for (const it of a.items) if (it.bank && !renamed.has(it.bank)) renamed.set(it.bank, await uniqueBank(it.bank.slice(0, 76)));
    const list = [];
    let broken = 0;
    for (const it of a.items) {
      let file;
      try { file = it.entry.file || await it.entry.read(); } catch (e) { broken++; continue; }
      list.push({ file, name: it.name, cat: it.cat, bank: renamed.get(it.bank) });
    }
    const res = await Zik.library.addMany(list, onProgress);
    if (!res.metas.length) throw fail('Aucun son lisible dans cette banque.');
    return { metas: res.metas, bank: res.metas[0].bank || null, ignored: a.ignored + broken + res.failed.length };
  }

  /* ---------- Reconnaissance des voix d'après les noms ---------- */
  const plain = s => String(s).replace(/\.[a-z0-9]{2,4}$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const RULES = [
    ['ohh', /\b(ohh|oh|open ?hi ?hats?|open ?hats?|open ?hh|(hi ?)?hats? ?(open|ouverte?)|hh ?(o|open)|charle(y|ston) ?ouverte?|o ?hat)\b/],
    ['chh', /\b(chh|ch|hh|hats?|hi ?hats?|closed ?hats?|charley|charleston)\b/],
    ['kick', /\b(kicks?|kik|kck|bd|bass ?drums?|grosse ?caisse|gc)\b/],
    ['clap', /\b(claps?|hand ?claps?|cp|mains)\b/],
    ['snare', /\b(snares?|snr|sn|sd|caisse( ?claire)?)\b/],
    ['tom', /\b((low|mid|high|hi|floor)? ?toms?|lt|mt|ht)\b/],
    ['ride', /\b(ride|cymbals?|cymbales?|cym|crash)\b/],
    ['perc', /\b(percs?|percussions?|shakers?|cowbell|congas?|bongos?|claves?|rim(shot)?|tambourine?|cloche|maracas|triangle|wood ?block)\b/]
  ];
  function voiceOf(name, cat) {
    for (const text of [name, cat || '']) {
      const t = plain(text).replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2');
      for (const [v, re] of RULES) if (re.test(t)) return v;
    }
    return null;
  }
  const WORDS = { pp: 1, soft: 1, doux: 1, p: 1, medium: 2, moyen: 2, mid: 2, mf: 2, hard: 3, loud: 3, fort: 3, forte: 3, ff: 3 };
  /* force et variante lues dans le nom ; base = le nom sans ces marques */
  function marks(name) {
    let base = ' ' + plain(name) + ' ', vel = null, rr = null;
    base = base.replace(/ (?:velocity|vel|v) ?(\d{1,3})(?= )/, (m, n) => { vel = +n; return ''; });
    base = base.replace(/ (?:round ?robin|rr) ?(\d{1,2})(?= )/, (m, n) => { rr = +n; return ''; });
    if (vel == null) base = base.replace(/ (pp|soft|doux|medium|moyen|mf|hard|loud|forte|fort|ff)(?= )/, (m, w) => { vel = WORDS[w]; return ''; });
    return { base: base.trim(), vel, rr };
  }
  /* proposition : pour chaque voix, le son reconnu qui a le plus de variantes de force ou de tour */
  function propose(metas) {
    const byVoice = new Map(), out = new Map();
    for (const m of metas.slice().sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }))) {
      const v = m.kind === 'loop' ? null : voiceOf(m.name, m.cat);
      if (!v) continue;
      const key = (m.cat || '') + '|' + marks(m.name).base;
      if (!byVoice.has(v)) byVoice.set(v, new Map());
      const groups = byVoice.get(v);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m.id);
    }
    for (const [v, groups] of byVoice) {
      const best = [...groups.values()].reduce((a, b) => (b.length > a.length ? b : a));
      for (const id of best) if (out.size < LIMITS.kitSounds) out.set(id, v);
    }
    return out;
  }
  /* sons d'une voix -> couches de force croissante, chacune avec ses variantes */
  function layersOf(metas) {
    const groups = new Map();
    for (const m of metas) {
      const k = marks(m.name), vel = k.vel == null ? 0 : k.vel;
      if (!groups.has(vel)) groups.set(vel, []);
      groups.get(vel).push({ ref: 'user:' + m.id, rr: k.rr || 0, name: m.name });
    }
    const vels = [...groups.keys()].sort((a, b) => a - b);
    return vels.map((v, i) => ({
      vmax: (i + 1) / vels.length,
      refs: groups.get(v).sort((a, b) => a.rr - b.rr || a.name.localeCompare(b.name)).map(x => x.ref)
    }));
  }
  async function createKit(name, assign, fill) {
    const metas = await Zik.library.list(), voices = {};
    if (assign.size > LIMITS.kitSounds) throw fail('Un kit contient au plus ' + LIMITS.kitSounds + ' sons.');
    for (const v of VOICES) {
      const mine = metas.filter(m => assign.get(m.id) === v);
      if (mine.length) voices[v] = layersOf(mine);
    }
    if (!Object.keys(voices).length) throw fail('Choisissez au moins un son pour une voix.');
    const def = { id: 'uk-' + Zik.library.newId(), type: 'kit', name: String(name).trim().slice(0, 60) || 'Mon kit', fill: fill || null, voices };
    await Zik.library.putDef(def);
    return def;
  }

  /* ---------- Définitions enregistrées ---------- */
  const num = (x, a, b) => typeof x === 'number' && x >= a && x <= b;
  const REF = /^user:[a-z0-9]{4,32}$/;
  /* copie vérifiée d'une définition (fichier de projet importé), ou null */
  function checkDef(d) {
    if (!d || typeof d !== 'object' || typeof d.id !== 'string' || typeof d.name !== 'string' || d.name.length > 80) return null;
    if (d.type === 'kit') {
      if (!/^uk-[a-z0-9]{4,32}$/.test(d.id) || !d.voices || typeof d.voices !== 'object') return null;
      const voices = {};
      let n = 0;
      for (const v of VOICES) {
        const l = d.voices[v];
        if (l === undefined) continue;
        if (!Array.isArray(l) || !l.length || l.length > LIMITS.kitSounds) return null;
        for (const x of l) if (!x || !num(x.vmax, 0, 1) || !Array.isArray(x.refs) || !x.refs.length || !x.refs.every(r => typeof r === 'string' && REF.test(r))) return null;
        voices[v] = l.map(x => { n += x.refs.length; return { vmax: x.vmax, refs: x.refs.slice() }; });
      }
      if (!n || n > LIMITS.kitSounds) return null;
      return { id: d.id, type: 'kit', name: d.name, fill: typeof d.fill === 'string' && /^[a-z0-9_-]{1,32}$/i.test(d.fill) ? d.fill : null, voices };
    }
    if (d.type !== 'inst' || !/^ui-[a-z0-9]{4,32}$/.test(d.id) || !num(d.gain, 0, 16) || !Array.isArray(d.zones) || !d.zones.length || d.zones.length > LIMITS.zones) return null;
    const zones = [];
    for (const z of d.zones) {
      if (!z || typeof z.ref !== 'string' || !REF.test(z.ref)) return null;
      const ok = num(z.lo, 0, 127) && num(z.hi, 0, 127) && num(z.vlo, 0, 127) && num(z.vhi, 0, 127) && num(z.root, 0, 127) &&
        num(z.tune, -12000, 12000) && num(z.gain, 0, 1) && num(z.a, 0, 20) && num(z.h, 0, 20) && num(z.d, 0, 100) && num(z.s, 0, 1) && num(z.r, 0, 20) &&
        (z.ls === null || (num(z.ls, 0, 3600) && num(z.le, 0, 3600)));
      if (!ok) return null;
      const out = {};
      for (const k of ['ref', 'lo', 'hi', 'vlo', 'vhi', 'root', 'tune', 'gain', 'a', 'h', 'd', 's', 'r', 'ls', 'le']) out[k] = z[k];
      zones.push(out);
    }
    return { id: d.id, type: 'inst', name: d.name, gain: d.gain, zones };
  }
  const refsOfDef = d => d.type === 'kit' ? [].concat(...Object.values(d.voices).map(l => [].concat(...l.map(x => x.refs))))
    : d.zones.map(z => z.ref);

  let instruments = [];
  /* ajoute (ou remplace) les kits et instruments de l'utilisateur dans un manifeste */
  async function merge(m) {
    let defs = [];
    try { defs = (await Zik.library.defs()).map(checkDef).filter(Boolean); } catch (e) { console.warn(e); }
    defs.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
    const kits = m.kits.filter(k => !k.user), insts = m.instruments.filter(k => !k.user);
    for (const d of defs) {
      if (d.type === 'kit') {
        const fill = kits.find(k => k.id === d.fill && !k.user), voices = {};
        for (const v of VOICES) {
          if (d.voices[v]) voices[v] = { gain: 1, layers: d.voices[v].map(l => ({ vmax: l.vmax, files: l.refs })) };
          else if (fill && fill.voices[v]) voices[v] = { gain: (fill.voices[v].gain || 1) * (fill.gain || 1), layers: fill.voices[v].layers };
        }
        kits.push({ id: d.id, name: d.name, user: true, desc: 'Votre kit', source: 'Vos sons', license: 'personnelle', voices });
      } else {
        insts.push({
          id: d.id, name: d.name, user: true, gain: d.gain, release: 0.25, source: 'Votre SoundFont', license: 'personnelle',
          zones: d.zones.map(z => ({ lo: z.lo, hi: z.hi, vlo: z.vlo, vhi: z.vhi, root: z.root, layers: [{ vmax: 1, files: [z.ref] }], play: z }))
        });
      }
    }
    /* les deux tableaux changent d'un coup : le moteur ne les voit jamais à moitié */
    m.kits.splice(0, m.kits.length, ...kits);
    m.instruments.splice(0, m.instruments.length, ...insts);
    instruments = insts.filter(i => i.user);
    return m;
  }

  async function removeDef(id) {
    const all = await Zik.library.defs(), d = all.find(x => x.id === id);
    if (!d) return;
    await Zik.library.removeDef(id);
    /* les échantillons d'un instrument n'ont pas d'autre usage ; ceux d'un kit restent dans « Mes sons » */
    if (d.type === 'inst') await Zik.library.removeMany(refsOfDef(d).map(r => r.slice(5)));
  }

  Zik.banks = {
    LIMITS, VOICES, AUDIO, arrange, fromDrop, readZip, inflate, importBank, voiceOf, marks, propose, createKit, checkDef, refsOfDef, merge, removeDef,
    userInstruments: () => instruments
  };
})();
