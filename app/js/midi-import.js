/* Zik : lire un fichier MIDI et en faire un morceau (logique pure, le fichier est une donnée non fiable). */
(function () {
  'use strict';
  const Zik = (globalThis.Zik = globalThis.Zik || {});
  const MAX_BYTES = 2 * 1024 * 1024, MAX_NOTES = 40000, BAR = 16, BARS = 4, PATS = 16, BLOCKS = 256;

  /* Percussions General MIDI (canal 10) vers les huit voix ; le reste va dans « Perc ». */
  const DRUMS = { 35: 'kick', 36: 'kick', 38: 'snare', 40: 'snare', 37: 'snare', 39: 'clap', 42: 'chh', 44: 'chh', 46: 'ohh',
    41: 'tom', 43: 'tom', 45: 'tom', 47: 'tom', 48: 'tom', 50: 'tom', 49: 'ride', 51: 'ride', 52: 'ride', 53: 'ride', 55: 'ride', 57: 'ride', 59: 'ride' };

  /* ---------- Lecture du fichier ---------- */
  function read(bytes) {
    const bad = why => new Error(why || 'Ce fichier n\u2019est pas un MIDI lisible.');
    if (bytes.length > MAX_BYTES) throw bad('Fichier MIDI trop gros (2 Mo au plus).');
    let at = 0;
    const byte = () => { if (at >= bytes.length) throw bad(); return bytes[at++]; };
    const uint = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + byte(); return v; };
    const tag = () => String.fromCharCode(byte(), byte(), byte(), byte());
    const vlq = () => { let v = 0; for (let i = 0; i < 4; i++) { const b = byte(); v = v * 128 + (b & 127); if (b < 128) return v; } throw bad(); };
    if (tag() !== 'MThd') throw bad();
    const headLen = uint(4), format = uint(2), tracks = uint(2), division = uint(2);
    at += headLen - 6;
    if (format > 1) throw bad('Ce type de fichier MIDI (format 2) n\u2019est pas pris en charge.');
    if (!division || division & 0x8000) throw bad('Ce fichier MIDI compte en images par seconde : non pris en charge.');
    const out = { ppq: division, bpm: 0, meter: null, name: '', notes: [] };
    for (let t = 0; t < tracks && at + 8 <= bytes.length; t++) {
      const id = tag(), len = uint(4), end = Math.min(bytes.length, at + len);
      if (id !== 'MTrk') { at = end; t--; continue; }
      let time = 0, status = 0;
      const open = new Map();
      const close = (key, off) => {
        const stack = open.get(key); if (!stack || !stack.length) return;
        const n = stack.shift(); n.off = off;
        if (out.notes.length >= MAX_NOTES) throw bad('Ce fichier MIDI contient trop de notes.');
        out.notes.push(n);
      };
      while (at < end) {
        time += vlq();
        let b = byte();
        if (b < 128) { if (!status) throw bad(); at--; b = status; }
        if (b === 0xff) {
          const type = byte(), size = vlq(), data = bytes.subarray(at, at + size);
          at += size;
          if (type === 0x51 && size === 3 && !out.bpm) out.bpm = 60000000 / (data[0] * 65536 + data[1] * 256 + data[2] || 500000);
          else if (type === 0x58 && size >= 2 && !out.meter) out.meter = [data[0], 2 ** data[1]];
          else if (type === 0x03 && !t && !out.name) out.name = new TextDecoder().decode(data).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60);
          status = 0;
        } else if (b === 0xf0 || b === 0xf7) { const size = vlq(); at += size; status = 0; }
        else if (b >= 0x80 && b < 0xf0) {
          status = b;
          const kind = b & 0xf0, ch = b & 15, d1 = byte() & 127, d2 = kind === 0xc0 || kind === 0xd0 ? 0 : byte() & 127, key = ch * 128 + d1;
          if (kind === 0x90 && d2) { if (!open.has(key)) open.set(key, []); open.get(key).push({ n: d1, v: d2 / 127, on: time, ch, track: t }); }
          else if (kind === 0x80 || kind === 0x90) close(key, time);
        } else throw bad();
      }
      for (const [key, stack] of open) while (stack.length) close(key, time);
      at = end;
    }
    return out;
  }

  /* ---------- Répartition en parties ---------- */
  /* Canal 10 : la batterie. Les autres voix (piste et canal) : la plus grave devient la basse, les plus chargées en
     notes simultanées les accords, le reste la mélodie. Un nom unique par rôle quand il y en a trois ou moins. */
  function parts(notes) {
    const groups = new Map();
    const drums = [];
    for (const n of notes) {
      if (n.ch === 9) { drums.push(n); continue; }
      const k = n.track + ':' + n.ch;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(n);
    }
    const list = [...groups.values()].map(g => {
      const starts = new Map();
      for (const n of g) starts.set(n.on, (starts.get(n.on) || 0) + 1);
      return { g, mean: g.reduce((a, n) => a + n.n, 0) / g.length, poly: g.length / starts.size };
    });
    const out = { drums, bass: [], chords: [], lead: [] };
    for (const x of list) x.role = x.poly > 1.6 ? 'chords' : x.mean < 52 ? 'bass' : 'lead';
    for (const x of list) out[x.role].push(...x.g);
    return out;
  }

  /* La gamme majeure ou mineure qui contient le plus de notes ; à égalité, la tonique la plus jouée. */
  function guessKey(notes) {
    const count = new Array(12).fill(0);
    for (const n of notes) count[n.n % 12]++;
    let best = { root: 9, scale: 'minor', score: -1 };
    for (const [scale, steps] of [['minor', [0, 2, 3, 5, 7, 8, 10]], ['major', [0, 2, 4, 5, 7, 9, 11]]]) {
      for (let root = 0; root < 12; root++) {
        const score = steps.reduce((a, s) => a + count[(root + s) % 12], 0) * 100 + count[root] * 2 + count[(root + 7) % 12];
        if (score > best.score) best = { root, scale, score };
      }
    }
    return { root: best.root, scale: best.scale };
  }

  /* ---------- Morceau ---------- */
  /* Renvoie { project, notes: [avertissements] }. Blocs de 4 mesures ; les blocs identiques partagent un motif. */
  function toProject(bytes, fileName) {
    const S = Zik.state, midi = read(bytes);
    if (!midi.notes.length) throw new Error('Ce fichier MIDI ne contient aucune note.');
    const warn = [], step = midi.ppq / 4, p = S.blank();
    p.name = (midi.name && midi.name !== 'Zik byMdS' ? midi.name : String(fileName || '').replace(/\.(mid|midi)$/i, '')).slice(0, 60) || 'Morceau importé';
    const bpm = Math.round(midi.bpm || 120);
    p.bpm = Math.min(180, Math.max(60, bpm));
    if (p.bpm !== bpm) warn.push('Tempo ramené à ' + p.bpm + ' (le fichier demande ' + bpm + ').');
    if (midi.meter && !(midi.meter[0] === 4 && midi.meter[1] === 4)) warn.push('Le fichier est en ' + midi.meter[0] + '/' + midi.meter[1] + ' : Zik compte à quatre temps, les barres de mesure seront décalées.');
    p.swing = 0;
    const by = parts(midi.notes);
    Object.assign(p, guessKey([...by.bass, ...by.chords, ...by.lead]));

    const first = Math.floor(Math.min(...midi.notes.map(n => n.on)) / step / BAR) * BAR;
    const grid = n => Math.max(0, Math.round(n.on / step) - first);
    const length = n => Math.max(1, Math.round((n.off - n.on) / step));
    const total = Math.max(...midi.notes.map(n => grid(n))) + 1;
    const blocks = Math.ceil(total / (BAR * BARS));
    const data = Array.from({ length: Math.min(blocks, BLOCKS) }, () => S.emptyPattern(BARS));
    const loud = (a, b) => Math.max(a, Math.round(b * 100) / 100);
    for (const n of by.drums) {
      const s = grid(n), pat = data[Math.floor(s / 64)]; if (!pat) continue;
      const v = DRUMS[n.n] || 'perc';
      pat.drums[v][s % 64] = loud(pat.drums[v][s % 64], n.v);
    }
    const range = S.RANGES;
    const fold = (m, r) => { while (r && m > r[1]) m -= 12; while (r && m < r[0]) m += 12; return m; };
    for (const track of ['bass', 'chords', 'lead']) {
      for (const n of by[track].sort((a, b) => a.on - b.on || a.n - b.n)) {
        const s = grid(n), pat = data[Math.floor(s / 64)]; if (!pat) continue;
        const i = s % 64, arr = pat[track], midiNote = fold(n.n, range[track]), len = Math.min(length(n), 64 - i);
        const v = Math.round(n.v * 100) / 100;
        const ev = arr[i];
        if (track === 'chords') {
          if (ev) { if (!ev.n.includes(midiNote) && ev.n.length < 6) ev.n.push(midiNote); ev.len = Math.max(ev.len, len); }
          else arr[i] = { n: [midiNote], v, len };
        } else if (!ev) arr[i] = track === 'bass' ? { n: midiNote, v, len, slide: false } : { n: midiNote, v, len };
      }
      /* une note s'arrête là où la suivante commence */
      for (const pat of data) {
        let next = 64;
        for (let i = 63; i >= 0; i--) { const ev = pat[track][i]; if (ev) { ev.len = Math.min(ev.len, next - i); next = i; if (Array.isArray(ev.n)) ev.n.sort((a, b) => a - b); } }
      }
    }

    const seen = new Map(), patterns = [], chain = [];
    let cut = blocks > data.length;
    for (const pat of data) {
      const key = JSON.stringify([pat.drums, pat.bass, pat.chords, pat.lead]);
      if (!seen.has(key)) {
        if (patterns.length >= PATS) { cut = true; break; }
        seen.set(key, patterns.length); patterns.push(pat);
      }
      chain.push(seen.get(key));
    }
    if (cut) warn.push('Morceau trop long ou trop varié : seules les ' + chain.length * BARS + ' premières mesures sont reprises (16 motifs différents au plus).');
    while (patterns.length < 4) patterns.push(S.emptyPattern(BARS));
    p.patterns = patterns; p.chain = chain;
    return { project: S.normalize(p), notes: warn };
  }

  Zik.midiImport = { read, toProject };
})();
