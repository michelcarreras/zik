/* Zik.sf2 : lecture d'une SoundFont 2 (RIFF sfbk). Fichier binaire non fiable : tout est borné. */
(function () {
  'use strict';
  const Zik = window.Zik = window.Zik || {};
  const bad = why => new Error('SoundFont invalide : ' + why + '.');
  const GEN = { startOff: 0, endOff: 1, loopStartOff: 2, loopEndOff: 3, startCoarse: 4, endCoarse: 12, pan: 17, attack: 34, hold: 35, decay: 36, sustain: 37, release: 38,
    instrument: 41, keys: 43, vels: 44, loopStartCoarse: 45, attenuation: 48, loopEndCoarse: 50, coarse: 51, fine: 52, sample: 53, modes: 54, root: 58 };
  /* réglages qu'un preset ajoute à ceux de l'instrument */
  const ADDITIVE = [GEN.pan, GEN.attack, GEN.hold, GEN.decay, GEN.sustain, GEN.release, GEN.attenuation, GEN.coarse, GEN.fine];
  const DEFAULTS = { [GEN.attack]: -12000, [GEN.hold]: -12000, [GEN.decay]: -12000, [GEN.release]: -12000, [GEN.root]: -1 };

  function parse(ab) {
    const limits = Zik.banks.LIMITS;
    if (ab.byteLength > limits.sf2Bytes) throw new Error('SoundFont trop grosse : 200 Mo au plus.');
    if (ab.byteLength < 12) throw bad('fichier trop court');
    const v = new DataView(ab), u8 = new Uint8Array(ab);
    const tag = o => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);
    if (tag(0) !== 'RIFF' || tag(8) !== 'sfbk') throw bad('ce n’est pas un fichier .sf2');
    const chunks = {};
    let count = 0;
    function walk(from, to) {
      let o = from;
      while (o + 8 <= to) {
        const id = tag(o), size = v.getUint32(o + 4, true);
        if (size > to - o - 8) throw bad('fichier tronqué');
        if (++count > 200) throw bad('structure anormale');
        if (id === 'LIST') { if (size < 4) throw bad('liste vide'); if (from === 12) walk(o + 12, o + 8 + size); }
        else chunks[id] = { at: o + 8, size };
        o += 8 + size + (size & 1);
      }
    }
    walk(12, Math.min(ab.byteLength, 8 + v.getUint32(4, true)));
    function table(id, width, read) {
      const c = chunks[id];
      if (!c || c.size % width || c.size < width || c.size / width > 100000) throw bad('table « ' + id + ' » absente ou abîmée');
      const out = [];
      for (let o = c.at; o < c.at + c.size; o += width) out.push(read(o));
      return out;
    }
    const name = o => {
      let s = '';
      for (let i = 0; i < 20 && u8[o + i]; i++) s += u8[o + i] >= 32 ? String.fromCharCode(u8[o + i]) : ' ';
      return s.trim() || 'Sans nom';
    };
    const u16 = o => v.getUint16(o, true), u32 = o => v.getUint32(o, true);
    const phdr = table('phdr', 38, o => ({ name: name(o), preset: u16(o + 20), bank: u16(o + 22), bag: u16(o + 24) }));
    const pbag = table('pbag', 4, o => u16(o)), pgen = table('pgen', 4, o => ({ op: u16(o), at: o + 2 }));
    const inst = table('inst', 22, o => ({ name: name(o), bag: u16(o + 20) }));
    const ibag = table('ibag', 4, o => u16(o)), igen = table('igen', 4, o => ({ op: u16(o), at: o + 2 }));
    const shdr = table('shdr', 46, o => ({ name: name(o), start: u32(o + 20), end: u32(o + 24), ls: u32(o + 28), le: u32(o + 32),
      rate: u32(o + 36), pitch: u8[o + 40], corr: v.getInt8(o + 41), link: u16(o + 42), type: u16(o + 44) }));
    const smpl = chunks.smpl;
    if (!smpl) throw bad('aucun échantillon');
    if (phdr.length < 2) throw bad('aucun preset');
    if (phdr.length - 1 > limits.presets) throw bad('trop de presets');

    /* zones d'un preset ou d'un instrument : [{clé: valeur}], la zone globale fusionnée */
    let budget = 400000;
    function zones(headers, i, bags, gens, last) {
      const a = headers[i].bag, b = headers[i + 1].bag;
      if (b < a || b >= bags.length || b - a > 2000) throw bad('index de zones incohérent');
      const out = [];
      let global = {};
      for (let z = a; z < b; z++) {
        const g0 = bags[z], g1 = bags[z + 1];
        if (g1 < g0 || g1 > gens.length) throw bad('index de réglages incohérent');
        if ((budget -= g1 - g0 + 1) < 0) throw bad('trop de réglages');
        const map = {};
        for (let g = g0; g < g1; g++) {
          const { op, at } = gens[g];
          map[op] = op === GEN.keys || op === GEN.vels ? [u8[at], u8[at + 1]] : op === GEN.instrument || op === GEN.sample ? v.getUint16(at, true) : v.getInt16(at, true);
        }
        if (map[last] === undefined) { if (z === a) global = map; continue; }
        out.push(Object.assign({}, global, map));
      }
      return out;
    }

    const presets = phdr.slice(0, -1).map((p, i) => ({ index: i, name: p.name, bank: p.bank, preset: p.preset }))
      .sort((a, b) => a.bank - b.bank || a.preset - b.preset);

    /* zones jouables d'un preset, réglages du preset et de l'instrument combinés */
    function regions(index) {
      if (!(index >= 0 && index < phdr.length - 1)) throw bad('preset inconnu');
      const out = [];
      for (const pz of zones(phdr, index, pbag, pgen, GEN.instrument)) {
        const ii = pz[GEN.instrument];
        if (ii >= inst.length - 1) throw bad('instrument inconnu');
        for (const iz of zones(inst, ii, ibag, igen, GEN.sample)) {
          const get = op => (iz[op] !== undefined ? iz[op] : DEFAULTS[op] || 0) + (ADDITIVE.includes(op) ? pz[op] || 0 : 0);
          const range = op => {
            const a = iz[op] || [0, 127], b = pz[op] || [0, 127];
            return [Math.max(a[0], b[0]), Math.min(127, a[1], b[1])];
          };
          const keys = range(GEN.keys), vels = range(GEN.vels);
          if (keys[0] > keys[1] || vels[0] > vels[1]) continue;
          const si = iz[GEN.sample], s = shdr[si];
          if (!s || si >= shdr.length - 1) throw bad('échantillon inconnu');
          if (s.type & 0x8000) continue;                       // échantillon en mémoire morte de carte son
          const shift = (fine, coarse) => get(fine) + 32768 * get(coarse);
          const start = s.start + shift(GEN.startOff, GEN.startCoarse), end = s.end + shift(GEN.endOff, GEN.endCoarse);
          const total = Math.floor(smpl.size / 2);
          if (!(start >= 0 && end > start && end <= total) || s.rate < 400 || s.rate > 200000) throw bad('échantillon hors limites');
          if ((end - start) * 2 > limits.fileBytes / 2) throw bad('échantillon trop long');
          const ls = s.ls + shift(GEN.loopStartOff, GEN.loopStartCoarse) - start, le = s.le + shift(GEN.loopEndOff, GEN.loopEndCoarse) - start;
          const loop = (get(GEN.modes) & 1) && ls >= 0 && le - ls >= 8 && le <= end - start;
          const secs = (op, max) => { const t = get(op); return t <= -11000 ? 0 : Math.min(max, Math.pow(2, t / 1200)); };
          const root = get(GEN.root);
          out.push({
            sample: si, name: s.name, start, end, rate: s.rate, type: s.type, link: s.link,
            lo: keys[0], hi: keys[1], vlo: vels[0], vhi: vels[1],
            root: root >= 0 && root <= 127 ? root : s.pitch <= 127 ? s.pitch : 60,
            tune: Math.max(-12000, Math.min(12000, get(GEN.coarse) * 100 + get(GEN.fine) + s.corr)),
            pan: get(GEN.pan),
            gain: Math.pow(10, -Math.max(0, Math.min(1440, get(GEN.attenuation))) * 0.4 / 200),
            a: secs(GEN.attack, 20), h: secs(GEN.hold, 20), d: secs(GEN.decay, 100),
            s: Math.pow(10, -Math.max(0, Math.min(1440, get(GEN.sustain))) / 200),
            r: Math.max(0.02, secs(GEN.release, 20)),
            ls: loop ? ls / s.rate : null, le: loop ? le / s.rate : null
          });
          if (out.length > limits.zones * 2) throw new Error('Preset trop détaillé : ' + limits.zones + ' zones au plus.');
        }
      }
      return out;
    }

    const pcm = (start, end) => {
      const out = new Float32Array(end - start);
      for (let i = 0; i < out.length; i++) out[i] = v.getInt16(smpl.at + (start + i) * 2, true) / 32768;
      return out;
    };
    return { presets, regions, pcm };
  }

  /* Enregistre un preset comme instrument de l'utilisateur. */
  async function importPreset(font, index, onProgress) {
    const limits = Zik.banks.LIMITS, preset = font.presets.find(p => p.index === index);
    /* une paire gauche et droite devient un seul son stéréo ; les autres superpositions sont ignorées */
    const slots = new Map();
    for (const r of font.regions(index)) {
      const key = [r.lo, r.hi, r.vlo, r.vhi].join();
      const have = slots.get(key);
      if (!have) slots.set(key, [r]);
      else if (have.length === 1 && ((have[0].type & 4 && r.type & 2) || (have[0].type & 2 && r.type & 4) || have[0].pan * r.pan < 0)) have.push(r);
    }
    if (!slots.size) throw new Error('Le preset « ' + preset.name + ' » ne contient aucun son.');
    if (slots.size > limits.zones) throw new Error('Preset trop détaillé : ' + limits.zones + ' zones au plus.');
    const files = new Map(), zones = [];
    let total = 0, peak = 0;
    for (const pair of slots.values()) {
      pair.sort((a, b) => a.pan - b.pan || (a.type & 4 ? -1 : 1));
      const main = pair[0], key = pair.map(r => r.sample + ':' + r.start + ':' + r.end).join('+');
      if (!files.has(key)) {
        const channels = pair.map(r => font.pcm(r.start, r.end));
        const n = Math.min(...channels.map(c => c.length));
        total += n * 2 * channels.length;
        if (files.size >= limits.samples || total > limits.sfTotal) throw new Error('Preset trop gros (' + limits.samples + ' échantillons et 100 Mo au plus).');
        for (const c of channels) for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(c[i]));
        files.set(key, { n: files.size, file: Zik.library.wav(channels.map(c => c.subarray(0, n)), main.rate), name: main.name, root: main.root });
      }
      const z = { key };
      for (const k of ['lo', 'hi', 'vlo', 'vhi', 'root', 'tune', 'gain', 'a', 'h', 'd', 's', 'r', 'ls', 'le']) z[k] = main[k];
      zones.push(z);
    }
    const list = [...files.values()];
    const res = await Zik.library.addMany(list.map(f => ({ file: f.file, name: f.name, kind: 'tone', root: f.root, hidden: true, bank: preset.name })), onProgress);
    if (res.failed.length) {
      await Zik.library.removeMany(res.metas.map(m => m.id));
      throw new Error('Le preset « ' + preset.name + ' » contient un son illisible.');
    }
    const keys = [...files.keys()];
    for (const z of zones) { z.ref = 'user:' + res.metas[keys.indexOf(z.key)].id; delete z.key; }
    const def = { id: 'ui-' + Zik.library.newId(), type: 'inst', name: preset.name, gain: peak > 0 ? Math.min(8, 0.89 / peak) : 1, zones };
    await Zik.library.putDef(def);
    return def;
  }

  Zik.sf2 = { parse, importPreset };
})();
