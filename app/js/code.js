/* Zik.code : petit langage en lignes, compilé vers le projet. Pur, sans eval.
 *
 *   tempo 126  swing 0.2  gamme la mineur  kit neuf      réglages
 *   kick  x...x...x...x...                                batterie : un signe par double croche
 *   basse la1 . la1 do2 ~ . | acide | coupe 0.4           mélodie : éléments répartis sur la mesure
 *
 * « | » enchaîne transformations et réglages de son ; « / » sépare les mesures
 * (une ligne qui commence par « / » continue la piste précédente). */
(function (root) {
  'use strict';
  const Zik = root.Zik = root.Zik || {};

  const DRUMS = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
  const TRACKS = {
    kick: 'kick', snare: 'snare', caisse: 'snare', clap: 'clap', chh: 'chh', charley: 'chh',
    ohh: 'ohh', ouvert: 'ohh', tom: 'tom', perc: 'perc', ride: 'ride',
    basse: 'bass', bass: 'bass', accords: 'chords', chords: 'chords',
    melodie: 'lead', lead: 'lead', tranches: 'slices', slices: 'slices'
  };
  const TRACK_NAMES = { bass: 'basse', chords: 'accords', lead: 'melodie', slices: 'tranches' };
  const SETTINGS = ['tempo', 'swing', 'gamme', 'kit', 'graine', 'mesures'];
  const PCS = { do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11, c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
  const NOTE_FR = ['do', 'do#', 'ré', 'mib', 'mi', 'fa', 'fa#', 'sol', 'lab', 'la', 'sib', 'si'];
  const NOTE_EN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const SCALES = {
    minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], minorPent: [0, 3, 5, 7, 10]
  };
  const MODES = {
    mineur: 'minor', mineure: 'minor', minor: 'minor', majeur: 'major', majeure: 'major', major: 'major',
    dorien: 'dorian', phrygien: 'phrygian', mixolydien: 'mixolydian', penta: 'minorPent', pentatonique: 'minorPent'
  };
  const MODE_FR = { minor: 'mineur', major: 'majeur', dorian: 'dorien', phrygian: 'phrygien', mixolydian: 'mixolydien', minorPent: 'penta' };
  // qualités d'accords ; l'ordre compte pour retrouver un nom (les plus courantes d'abord)
  const CHORDS = {
    '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
    sus4: [0, 5, 7], sus2: [0, 2, 7], '6': [0, 4, 7, 9], m6: [0, 3, 7, 9], add9: [0, 4, 7, 14], madd9: [0, 3, 7, 14],
    '9': [0, 4, 7, 10, 14], m9: [0, 3, 7, 10, 14], maj9: [0, 4, 7, 11, 14], dim: [0, 3, 6], aug: [0, 4, 8],
    m7b5: [0, 3, 6, 10], dim7: [0, 3, 6, 9], '7sus4': [0, 5, 7, 10], '11': [0, 7, 10, 14, 17],
    m11: [0, 3, 10, 14, 17], '13': [0, 4, 10, 14, 21], mmaj7: [0, 3, 7, 11], '5': [0, 7]
  };
  const QUALITY_ORDER = ['', 'm', '7', 'm7', 'maj7', 'sus4', 'sus2', '6', 'm6', 'add9', 'madd9', '9', 'm9', 'maj9',
    'dim', 'aug', 'm7b5', 'dim7', '7sus4', '11', 'm11', '13', 'mmaj7', '5'];
  const CHORD_ALIAS = { min: 'm', min7: 'm7', M7: 'maj7', maj: '', min9: 'm9', M9: 'maj9', '°': 'dim', 'ø': 'm7b5', '°7': 'dim7', sus: 'sus4' };
  const ROMAN = { i: 0, ii: 1, iii: 2, iv: 3, v: 4, vi: 5, vii: 6 };
  const TRANSFOS = ['vite', 'lent', 'inverse', 'decale', 'chaque', 'hasard', 'force', 'octave', 'transpose', 'longueur', 'arpege', 'euclide', 'swing'];
  const SOUNDS = ['son', 'coupe', 'reso', 'reverbe', 'echo', 'volume', 'pan'];
  // surnoms de sons : cherchés dans l'identifiant ou le nom des presets
  const ALIASES = {
    acide: ['acid', 'acide', '303'], nappe: ['nappe', 'pad'], sub: ['sub'], pluck: ['pluck', 'pince'],
    corde: ['corde', 'string'], stab: ['stab'], orgue: ['orgue', 'organ'], cloche: ['cloche', 'bell'],
    cuivre: ['cuivre', 'brass'], reese: ['reese'], lead: ['lead', 'solo'], clef: ['piano', 'ep', 'keys']
  };
  const LEVEL = { X: 1, x: 0.8, o: 0.35 };
  const COLS = { bass: 2, chords: 3, lead: 4 };  // octave par défaut

  const deburr = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/♯/g, '#').replace(/♭/g, 'b');
  const norm = s => deburr(String(s)).toLowerCase();
  const slug = s => norm(s).replace(/[^a-z0-9:_#]+/g, '-').replace(/^-+|-+$/g, '');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const clone = o => JSON.parse(JSON.stringify(o));
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const num = s => /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(s) ? parseFloat(s.replace(',', '.')) : NaN;
  const round = (v, d) => Math.round(v * d) / d;

  function distance(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++)
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  function near(word, list) {
    const w = norm(word).slice(0, 24);
    let best = null, d = 3;
    for (const c of list) { const x = distance(w, norm(c)); if (x < d) { d = x; best = c; } }
    return best && d < Math.max(2, w.length) ? best : null;
  }
  const hint = (word, list) => { const n = near(word, list); return n ? ` Vouliez-vous dire « ${n} » ?` : ''; };
  const short = s => s.length > 24 ? s.slice(0, 22) + '…' : s;

  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return h >>> 0;
  }
  function random(str) {   // un tirage reproductible dans [0,1[
    let t = (hash(str) + 0x6D2B79F5) | 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  const presets = () => (Zik.state && Zik.state.SYNTH_PRESETS) || [];
  const instruments = opts => (opts && opts.instruments) || Zik.code.instruments || [];
  const kits = opts => (opts && opts.kits) || Zik.code.kits || [];

  /* ---------- notes et accords ---------- */
  const NOTE_RE = /^(sol|do|re|mi|fa|la|si|[a-g])(#{1,2}|b{1,2})?/;
  function readRoot(word) {
    const w = norm(word), m = NOTE_RE.exec(w);
    if (!m) return null;
    const acc = m[2] ? (m[2][0] === '#' ? m[2].length : -m[2].length) : 0;
    return { pc: PCS[m[1]] + acc, len: m[0].length };
  }
  function readNote(word, defOct) {
    const r = readRoot(word);
    if (!r) return null;
    const rest = word.slice(deburrIndex(word, r.len));
    if (!/^\d?$/.test(rest)) return null;
    const midi = 12 * ((rest === '' ? defOct : +rest) + 1) + r.pc;
    return midi >= 0 && midi <= 127 ? midi : null;
  }
  // position dans le mot d'origine qui correspond à n caractères normalisés
  function deburrIndex(word, n) {
    let i = 0, seen = 0;
    while (i < word.length && seen < n) seen += deburr(word[i++]).length;
    return i;
  }
  function readChordName(word) {
    // « Fadd9 » : « fa » ne convient pas, on réessaie avec la lettre seule
    return chordFrom(word, readRoot(word)) || (/^[a-g]/i.test(word) ? chordFrom(word, readRoot(word[0] + ' ')) || sharpLetter(word) : null);
  }
  const sharpLetter = word => /^[a-g][#b♯♭]/i.test(word) ? chordFrom(word, readRoot(word.slice(0, 2))) : null;
  function chordFrom(word, r) {
    if (!r) return null;
    let q = deburr(word.slice(deburrIndex(word, r.len)));
    const no5 = /no5$/.test(q);              // sans la quinte : Am9no5
    if (no5) q = q.slice(0, -3);
    if (own(CHORD_ALIAS, q)) q = CHORD_ALIAS[q];
    if (!own(CHORDS, q)) q = q.toLowerCase();
    if (!own(CHORDS, q) || (no5 && !CHORDS[q].includes(7))) return null;
    return { pc: ((r.pc % 12) + 12) % 12, iv: no5 ? CHORDS[q].filter(i => i !== 7) : CHORDS[q] };
  }
  function readRoman(word, ctx) {
    const m = /^([b#])?(VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i)(maj7|maj9|m7b5|dim7|dim|aug|sus2|sus4|add9|°7|°|ø|13|11|9|7|6)?$/.exec(word);
    if (!m) return null;
    const scale = SCALES[ctx.scale === 'minorPent' ? 'minor' : ctx.scale] || SCALES.minor;
    const pc = (ctx.root + scale[ROMAN[m[2].toLowerCase()]] + (m[1] === 'b' ? 11 : m[1] === '#' ? 1 : 0)) % 12;
    const minor = m[2] === m[2].toLowerCase();
    let q = m[3] || '';
    if (own(CHORD_ALIAS, q)) q = CHORD_ALIAS[q];
    if (minor) q = q === '' ? 'm' : q === '7' ? 'm7' : q === '9' ? 'm9' : q === '6' ? 'm6' : q === '11' ? 'm11' : q === 'add9' ? 'madd9' : q === 'maj7' ? 'mmaj7' : q;
    return { pc, iv: CHORDS[q] };
  }
  const closeVoicing = (bass, chord) => {
    // accord serré (renversement) dont la note grave est « bass »
    const set = [...new Set(chord.iv.map(i => (chord.pc + i) % 12))];
    if (!set.includes(bass % 12)) return null;
    const out = set.map(pc => bass + ((pc - bass % 12) + 12) % 12).sort((a, b) => a - b);
    // les extensions (9, 11, 13) gardent leur registre quand l'accord est à l'état fondamental
    if (bass % 12 === chord.pc) return chord.iv.map(i => bass + i);
    return out;
  };
  // position ouverte d'un accord de quatre sons : la deuxième et la quatrième note montent
  const openVoicing = v => v && v.length === 4 ? (s => [s[0], s[2], s[1] + 12, s[3] + 12].sort((a, b) => a - b))(v.slice().sort((a, b) => a - b)) : v;
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  function voiceChord(chord, prev, oct) {
    const base = 12 * (oct + 1) + chord.pc;
    if (!prev) return chord.iv.map(i => base + i);
    const target = clamp(mean(prev), 12 * (oct + 1), 12 * (oct + 1) + 19);
    let best = null, score = 1e9;
    for (let bass = 12 * (oct + 1) - 5; bass < 12 * (oct + 1) + 17; bass++) {
      const v = closeVoicing(bass, chord);
      if (!v) continue;
      const s = Math.abs(mean(v) - target) + (bass % 12 === chord.pc ? 0 : 0.6);
      if (s < score) { score = s; best = v; }
    }
    return best;
  }

  /* ---------- découpage ---------- */
  function stripComment(line) {
    const m = /(^\s*(#|--)|\s#|\s--(?=\s|$))/.exec(line);
    return m ? line.slice(0, m.index) : line;
  }

  // Lit un motif et rend une liste de mesures, chacune une liste d'éléments.
  function parsePattern(text, line, offset, drum, errors) {
    const re = drum
      ? /\s+|(\[|\]|<|>|\/+)|\*\s*(\d*)|((?:[xXo][1-9]?|[.~_\-])+)|([^\s\[\]<>\/*]+)/y
      : /\s+|(\[|\]|<|>|\/+|[.~\-])|\*\s*(\d*)|([^\s\[\]<>\/*.~\-=]+(?:=\d+(?:\.\d+)?)?(?:[!?_]|:[1-9](?!\d))*)|([^\s])/y;
    const bars = [[]];
    let stack = [{ items: bars[0] }], m, count = 0, last = null;
    const err = (at, msg) => errors.push({ line, col: offset + at + 1, msg });
    while (re.lastIndex < text.length && (m = re.exec(text))) {
      const at = m.index, top = stack[stack.length - 1];
      if (++count > 600) { err(at, 'Ligne trop longue : la suite est ignorée.'); break; }
      if (m[1] !== undefined) {
        const c = m[1];
        if (c === '[' || c === '<') {
          if (stack.length > 6) { err(at, 'Trop de crochets imbriqués.'); break; }
          const node = { type: c === '[' ? 'grp' : 'alt', items: [], rep: 1 };
          top.items.push(node); stack.push({ items: node.items, open: c, at }); last = null;
        } else if (c === ']' || c === '>') {
          const want = c === ']' ? '[' : '<';
          if (top.open !== want) err(at, `« ${c} » sans « ${want} » avant.`);
          else { stack.pop(); const p = stack[stack.length - 1].items; last = p[p.length - 1]; }
        } else if (c[0] === '/') {
          if (stack.length > 1) err(at, 'Une mesure ne peut pas commencer à l’intérieur de [ ] ou < >.');
          else if (bars[bars.length - 1].length) {
            if (bars.length >= 4) { err(at, 'Quatre mesures au maximum.'); break; }
            bars.push([]); stack = [{ items: bars[bars.length - 1] }]; last = null;
          }
        } else {
          last = { type: c === '.' ? 'rest' : 'hold', rep: 1 };
          top.items.push(last);
        }
      } else if (m[2] !== undefined) {
        const n = +m[2];
        if (!last) err(at, '« * » doit suivre un élément, par exemple x.*4.');
        else if (!n) err(at, 'Écris le nombre de répétitions après « * », par exemple *4.');
        else { if (n > 64) err(at, '« * » : 64 répétitions au maximum.'); last.rep = Math.min(64, last.rep * n); }
      } else if (m[3] !== undefined) {
        last = { type: drum ? 'hits' : 'tok', text: m[3], line, from: offset + at, to: offset + at + m[3].length, rep: 1 };
        top.items.push(last);
      } else if (m[4] !== undefined) {
        err(at, drum
          ? `« ${short(m[4])} » : un motif de batterie s’écrit avec x, X, o et des points.`
          : `Signe « ${m[4]} » non compris.`);
      }
    }
    if (stack.length > 1) err(stack[stack.length - 1].at, `« ${stack[stack.length - 1].open} » n’est pas refermé.`);
    if (bars.length > 1 && !bars[bars.length - 1].length) bars.pop();
    return bars;
  }

  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  function altPeriod(items) {
    let p = 1;
    for (const it of items) {
      if (!it.items) continue;
      let q = altPeriod(it.items);
      if (it.type === 'alt' && it.items.length) q = q * it.items.length / gcd(q, it.items.length);
      p = p * q / gcd(p, q);
      if (p > 4) return 4;
    }
    return p;
  }

  // Batterie : un signe = un pas.
  function drumSteps(items, turn, out) {
    for (const it of items) for (let r = 0; r < it.rep && out.length < 128; r++) {
      if (it.type === 'grp') drumSteps(it.items, turn, out);
      else if (it.type === 'alt') { if (it.items.length) drumSteps([it.items[turn % it.items.length]], turn, out); }
      else if (it.type === 'hits') {
        const re = /([xXo])([1-9]?)|./g; let m;
        while ((m = re.exec(it.text)) && out.length < 128) {
          out.push(m[1] ? { v: m[2] ? m[2] / 10 : LEVEL[m[1]], src: { line: it.line, from: it.from + m.index, to: it.from + m.index + m[0].length } } : null);
        }
      } else out.push(null);
    }
    return out;
  }

  // Mélodie : les éléments se partagent la durée.
  function timeline(items, start, dur, turn, out) {
    const list = [];
    for (const it of items) for (let r = 0; r < it.rep && list.length < 256; r++) list.push(it);
    list.forEach((it, i) => {
      if (out.length > 512) return;
      const s = start + dur * i / list.length, d = dur / list.length;
      let node = it;
      while (node && node.type === 'alt') node = node.items[turn % Math.max(1, node.items.length)];
      if (!node) out.push({ type: 'rest', s, d });
      else if (node.type === 'grp') timeline(node.items, s, d, turn, out);
      else out.push({ type: node.type, node, s, d });
    });
    return out;
  }

  /* ---------- lecture d'une note ou d'un accord dans une piste ---------- */
  function readToken(node, track, state, ctx, arp, report) {
    let word = node.text, v = 0.8, len = null, slide = false, bass = null;
    word = word.replace(/:([1-9])(?!\d)/g, (_, d) => { v = d / 10; return ''; });
    word = word.replace(/=(\d+(\.\d+)?)/, (_, d) => { len = clamp(+d, 0.1, 64); return ''; });
    word = word.replace(/[!?_]/g, c => { if (c === '!') v = 1; else if (c === '?') v = 0.5; else slide = true; return ''; });
    const open = word.endsWith('^');
    if (open) word = word.slice(0, -1);
    const at = word.indexOf(':');
    if (at >= 0) { bass = word.slice(at + 1); word = word.slice(0, at); }
    const oct = COLS[track] || 3;
    let notes = null, chord = null;
    const bad = msg => { report(node, msg); return null; };

    if (track === 'slices') {
      const n = /^\d{1,3}$/.test(word) ? +word : 0;
      return n >= 1 ? { slice: n - 1, v, len } : bad(`« ${short(word)} » : une tranche s’écrit par son numéro (1, 2, 3…).`);
    }
    if (word.includes('+')) {
      const parts = word.split('+').filter(Boolean);
      notes = parts.map(p => readNote(p, oct));
      if (!parts.length || parts.length > 8 || notes.some(n => n === null)) return bad(`« ${short(word)} » : écris les notes ainsi, do3+mi3+sol3.`);
    } else {
      const deg = /^([1-9])(['’]*)(,*)$/.exec(word);
      const asChord = track === 'chords' || arp;
      if (deg && track !== 'chords') {
        const scale = SCALES[ctx.scale] || SCALES.minor, i = +deg[1] - 1;
        const n = 12 * (oct + 1) + ctx.root + scale[i % scale.length] + 12 * Math.floor(i / scale.length) + 12 * (deg[2].length - deg[3].length);
        notes = [clamp(n, 0, 127)];
      } else {
        chord = readRoman(word, ctx);
        if (!chord && asChord) chord = readChordName(word);
        if (!chord) {
          const n = readNote(word, oct);
          if (n !== null) notes = [n];
          else chord = readChordName(word);
        }
      }
    }
    if (chord) {
      if (bass !== null) {
        const b = readNote(bass, oct);
        notes = b === null ? null : closeVoicing(b, chord);
        if (!notes) return bad(`« ${short(bass)} » n’est pas une note de cet accord.`);
      } else notes = voiceChord(chord, state.prev, 3 + (track === 'lead' ? 1 : track === 'bass' ? -1 : 0));
      if (open) notes = openVoicing(notes);
    }
    if (!notes) {
      const words = ['do', 'ré', 'mi', 'fa', 'sol', 'la', 'si'];
      return bad(`« ${short(word)} » n’est pas ${track === 'chords' ? 'un accord' : 'une note'}.` +
        (track === 'chords' ? ' Exemples : Am7, Fmaj7, sol, vi.' : ' Exemples : la1, do#3, mib, 5.' + hint(word, words)));
    }
    if (notes.length > 1 && !arp && track !== 'chords')
      return bad(`La piste ${TRACK_NAMES[track]} joue une note à la fois. Ajoute « | arpege » ou écris l’accord sur la piste accords.`);
    state.prev = notes;
    return { n: notes, v, len, slide };
  }

  /* ---------- construction des évènements d'une ligne ---------- */
  function lineBars(entry) {
    let need = 1;
    const drum = DRUMS.includes(entry.track);
    let span = 0, period = 1;
    for (const bar of entry.pattern) {
      const p = altPeriod(bar);
      period = period * p / gcd(period, p);
      span += drum ? Math.max(1, Math.ceil(drumSteps(bar, 0, []).length / 16)) : bar.length ? 1 : 0;
    }
    need = clamp(Math.max(1, span) * Math.min(4, period), 1, 4);
    return need === 3 ? 4 : need;
  }

  // évènements sur « own » mesures
  function baseEvents(entry, own_, ctx, arp, report) {
    const events = [];
    const bars = entry.pattern.filter(b => b.length);
    if (!bars.length) return events;
    if (DRUMS.includes(entry.track)) {
      let at = 0, k = 0;
      while (at < own_ * 16) {
        const seg = bars[k % bars.length];
        const turn = Math.floor(k / bars.length);
        const steps = drumSteps(seg, turn, []);
        const size = Math.max(1, Math.ceil(steps.length / 16)) * 16;
        for (let i = 0; steps.length && i < size && at + i < own_ * 16; i++) {
          const h = steps.length > 16 ? steps[i] : steps[i % steps.length];
          if (h) events.push({ s: at + i, len: 1, v: h.v, src: h.src });
        }
        at += size; k++;
      }
      return events;
    }
    const state = { prev: null };
    let open = null;
    for (let b = 0; b < own_; b++) {
      const list = timeline(bars[b % bars.length], b * 16, 16, Math.floor(b / bars.length), []);
      let crowded = false;
      for (const el of list) {
        const s = Math.round(el.s), end = Math.round(el.s + el.d);
        if (el.type === 'rest') { open = null; continue; }
        if (el.type === 'hold') { if (open && !open.fixed) open.len += end - s; continue; }
        const t = readToken(el.node, entry.track, state, ctx, arp, report);
        if (!t) { open = null; continue; }
        if (end <= s || (events.length && events[events.length - 1].s === s)) {
          if (!crowded) report(el.node, 'Trop d’éléments pour 16 pas : répartis-les sur plusieurs mesures avec « / ».');
          crowded = true; continue;
        }
        open = {
          s, len: t.len === null ? end - s : t.len, fixed: t.len !== null, v: t.v, n: t.n, slice: t.slice, slide: t.slide,
          src: { line: el.node.line, from: el.node.from, to: el.node.to }
        };
        events.push(open);
      }
    }
    return events;
  }

  function euclid(k, n, r) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const j = ((i - r) % n + n) % n;
      out.push(Math.floor(j * k / n) !== Math.floor((j - 1) * k / n));
    }
    return out;
  }

  function applyTransfo(events, t, env) {
    const total = env.total;
    const sorted = () => events.slice().sort((a, b) => a.s - b.s);
    switch (t.name) {
      case 'vite': {
        const out = [];
        for (const e of events) {
          const bar = Math.floor(e.s / 16), off = e.s % 16;
          for (let k = 0; k < t.n; k++)
            out.push(Object.assign({}, e, { s: bar * 16 + Math.floor((off + 16 * k) / t.n), len: Math.max(Math.min(1, e.len), e.len / t.n) }));
        }
        return out;
      }
      case 'lent':
        return events.map(e => Object.assign({}, e, { s: e.s * t.n, len: e.len * (env.drum ? 1 : t.n) })).filter(e => e.s < total);
      case 'inverse':
        return events.map(e => {
          const bar = Math.floor(e.s / 16), off = e.s % 16;
          return Object.assign({}, e, { s: bar * 16 + Math.floor(clamp(16 - off - e.len, 0, 15)), slide: false });
        });
      case 'decale':
        return events.map(e => Object.assign({}, e, { s: ((e.s + t.n) % total + total) % total }));
      case 'hasard':
        return events.filter(e => random(env.key + ':' + t.index + ':' + e.s) >= t.n);
      case 'force':
        return events.map(e => Object.assign({}, e, { v: clamp(e.v * t.n, 0.02, 1) }));
      case 'octave': case 'transpose': {
        const d = t.name === 'octave' ? 12 * t.n : t.n;
        return events.map(e => e.n ? Object.assign({}, e, { n: e.n.map(x => clamp(x + d, 0, 127)) }) : e);
      }
      case 'longueur':
        return events.map(e => Object.assign({}, e, { len: t.n }));
      case 'arpege': {
        const out = [];
        for (const e of sorted()) {
          if (!e.n) { out.push(e); continue; }
          let seq = e.n.slice().sort((a, b) => a - b);
          if (t.mode === 'descend') seq.reverse();
          else if (t.mode === 'alterne') seq = seq.concat(seq.slice(1, -1).reverse());
          const end = Math.min(total, e.s + Math.max(1, e.len));
          for (let s = e.s, i = 0; s < end; s += t.n, i++)
            out.push(Object.assign({}, e, { s, len: Math.min(t.n, end - s), n: [seq[i % seq.length]] }));
        }
        return out;
      }
      case 'euclide': {
        const grid = euclid(t.k, t.len, t.r), src = sorted(), out = [];
        let j = 0;
        for (let s = 0; s < total; s++) {
          if (!grid[s % t.len]) continue;
          if (env.drum) out.push({ s, len: 1, v: src.length ? src[j % src.length].v : 0.8, src: src.length ? src[j % src.length].src : t.src });
          else if (src.length) out.push(Object.assign({}, src[j % src.length], { s, len: 1 }));
          j++;
        }
        if (!env.drum) out.forEach((e, i) => { e.len = Math.max(1, (i + 1 < out.length ? out[i + 1].s : total) - e.s); });
        return out;
      }
      case 'chaque': {
        const other = applyTransfo(events, t.sub, env);
        const pick = e => (Math.floor(e.s / 16) + 1) % t.n === 0;
        return events.filter(e => !pick(e)).concat(other.filter(pick));
      }
    }
    return events;
  }

  function readTransfo(words, err) {
    const name = norm(words[0].w), args = words.slice(1), w0 = words[0];
    const need = (i, min, max, ex, def) => {
      if (!args[i]) { if (def !== undefined) return def; err(w0, `« ${name} » attend un nombre, par exemple « ${ex} ».`); return null; }
      const v = num(args[i].w);
      if (isNaN(v)) { err(args[i], `« ${short(args[i].w)} » n’est pas un nombre. Exemple : « ${ex} ».`); return null; }
      if (v < min || v > max) err(args[i], `« ${name} » va de ${min} à ${max}.`);
      return clamp(v, min, max);
    };
    const extra = n => { if (args.length > n) err(args[n], `« ${short(args[n].w)} » est de trop. Sépare les transformations par « | ».`); };
    const make = (o, n) => { if (n !== undefined) extra(n); return Object.assign({ name }, o); };
    let v;
    switch (name) {
      case 'inverse': return make({}, 0);
      case 'vite': case 'lent':
        v = need(0, 1, name === 'vite' ? 8 : 4, name + ' 2');
        return v === null ? null : make({ n: Math.round(v) }, 1);
      case 'decale': v = need(0, -64, 64, 'decale 2'); return v === null ? null : make({ n: Math.round(v) }, 1);
      case 'hasard': v = need(0, 0, 1, 'hasard 0.2'); return v === null ? null : make({ n: v }, 1);
      case 'force': v = need(0, 0, 1.5, 'force 0.6'); return v === null ? null : make({ n: v }, 1);
      case 'octave': v = need(0, -4, 4, 'octave 1'); return v === null ? null : make({ n: Math.round(v) }, 1);
      case 'transpose': v = need(0, -48, 48, 'transpose 7'); return v === null ? null : make({ n: Math.round(v) }, 1);
      case 'longueur': v = need(0, 0.1, 64, 'longueur 2'); return v === null ? null : make({ n: v }, 1);
      case 'arpege': {
        const mode = args[0] && isNaN(num(args[0].w)) ? norm(args[0].w) : null;
        if (mode && !['monte', 'descend', 'alterne'].includes(mode)) err(args[0], 'L’arpège « monte », « descend » ou « alterne ».');
        const i = mode ? 1 : 0;
        v = need(i, 1, 8, 'arpege 2', 2);
        return v === null ? null : make({ mode: mode || 'monte', n: Math.round(v) }, i + 1);
      }
      case 'euclide': {
        const k = need(0, 0, 64, 'euclide 5 16'), len = k === null ? null : need(1, 1, 64, 'euclide 5 16', 16);
        if (k === null || len === null) return null;
        const r = need(2, -64, 64, 'euclide 5 16 2', 0);
        if (k > len) err(args[0], `Impossible de placer ${k} coups sur ${len} pas.`);
        return make({ k: Math.round(Math.min(k, len)), len: Math.round(len), r: Math.round(r || 0) }, 3);
      }
      case 'chaque': {
        v = need(0, 2, 4, 'chaque 4 inverse');
        if (v === null) return null;
        if (args.length < 2) { err(w0, 'Après « chaque 4 », écris une transformation : « chaque 4 inverse ».'); return null; }
        const sub = norm(args[1].w);
        if (!TRANSFOS.includes(sub) || ['chaque', 'swing', 'lent'].includes(sub)) {
          err(args[1], `« ${short(args[1].w)} » ne peut pas suivre « chaque ».` + hint(args[1].w, ['inverse', 'vite', 'decale', 'octave', 'hasard']));
          return null;
        }
        const t = readTransfo(args.slice(1), err);
        return t && make({ n: Math.round(v), sub: t });
      }
    }
    return null;
  }

  function findPreset(word, role) {
    const s = slug(word), all = presets();
    const ordered = all.filter(p => p.role === role).concat(all.filter(p => p.role !== role));
    let p = ordered.find(x => slug(x.id) === s || slug(x.name) === s);
    if (p) return p;
    for (const key of own(ALIASES, s) ? ALIASES[s] : []) {
      const re = new RegExp(key.length < 4 ? `(^|-)${key}($|-)` : key);
      p = ordered.find(x => x.role === role && (re.test(slug(x.id)) || re.test(slug(x.name))));
      if (p) return p;
    }
    if (s.length >= 3) p = ordered.find(x => x.role === role && (slug(x.id).includes(s) || slug(x.name).includes(s)));
    return p || null;
  }

  // Réglage de son : rend true si le mot-clé en était un.
  function sound(words, track, project, opts, err) {
    const key = norm(words[0].w), drum = DRUMS.includes(track);
    const mixName = drum ? 'drums' : track;
    const setMix = (k, v) => { project.mix = project.mix || {}; (project.mix[mixName] = project.mix[mixName] || {})[k] = v; };
    const ranges = { coupe: [0, 1], reso: [0, 1], reverbe: [0, 1], echo: [0, 1], volume: [0, drum ? 1.5 : 1], pan: [-1, 1] };
    if (own(ranges, key)) {
      const v = words[1] ? num(words[1].w) : NaN;
      if (isNaN(v)) { err(words[0], `« ${key} » attend un nombre entre ${ranges[key][0]} et ${ranges[key][1]}.`); return true; }
      const [a, b] = ranges[key];
      if (v < a || v > b) err(words[1], `« ${key} » va de ${a} à ${b}.`);
      const x = clamp(v, a, b);
      if (key === 'coupe') setMix('cut', x);
      else if (key === 'reverbe') setMix('rev', x);
      else if (key === 'echo') setMix('dly', x);
      else if (key === 'pan') setMix('pan', x);
      else if (key === 'volume') {
        if (drum) { project.voices = project.voices || {}; (project.voices[track] = project.voices[track] || {}).vol = x; }
        else setMix('vol', x);
      } else if (drum || track === 'slices') err(words[0], '« reso » ne concerne que la basse, les accords et la mélodie.');
      else { project.params = project.params || {}; (project.params[track] = project.params[track] || {}).res = x; }
      if (words[2]) err(words[2], `« ${short(words[2].w)} » est de trop. Sépare les réglages par « | ».`);
      return true;
    }
    let at = 0;
    if (key === 'son') { at = 1; if (!words[1]) { err(words[0], 'Écris le nom du son après « son ».'); return true; } }
    const word = words.slice(at).map(x => x.w).join(' ');
    let id = null, preset = null;
    if (/^(user|mod|file|smp):\S+$/.test(word)) id = word;
    else if (!drum && track !== 'slices') {
      const s = slug(word);
      const inst = instruments(opts).find(i => slug(i.id) === s || slug(i.name || i.id) === s);
      const patch = (project.patches || []).find(p => slug(p.name || p.id) === s);
      preset = presets().find(p => p.role === track && (slug(p.id) === s || slug(p.name) === s));
      if (preset) id = preset.id;
      else if (inst) id = 'smp:' + inst.id;
      else if (patch) id = 'mod:' + patch.id;
      else { preset = findPreset(word, track); if (preset) id = preset.id; }
    }
    if (!id) return false;
    if (drum) {
      if (!/^(user|file):/.test(id)) { err(words[0], 'Pour la batterie, le son se change avec « son user:… » ou avec le réglage « kit ».'); return true; }
      project.voices = project.voices || {}; (project.voices[track] = project.voices[track] || {}).sample = id;
    } else if (track === 'slices') {
      project.slicer = project.slicer || {}; project.slicer.sample = id;
    } else {
      project.sound = project.sound || {};
      if (preset && project.sound[track] !== id) { project.params = project.params || {}; project.params[track] = clone(preset.p || {}); }
      project.sound[track] = id;
    }
    return true;
  }

  const soundNames = (role, opts) => presets().filter(p => !role || p.role === role).map(p => p.id)
    .concat(instruments(opts).map(i => i.id));

  /* ---------- compilation ---------- */
  function compile(text, project, slot, opts) {
    const errors = [], marks = [];
    const out = clone(project || {});
    slot = clamp(slot | 0, 0, Zik.song ? Zik.song.PAT_MAX - 1 : 15);
    let src = String(text == null ? '' : text);
    if (src.length > 20000) { src = src.slice(0, 20000); errors.push({ line: 1, col: 1, msg: 'Texte trop long : la fin est ignorée.' }); }
    const lines = src.split(/\r\n?|\n/);
    const entries = [];
    let seed = 1, forcedBars = 0, lastEntry = null, sawTrack = false;
    const ctx = { root: out.root | 0, scale: out.scale || 'minor' };
    const details = [];               // lignes « pas » : chance, roulement, « une fois sur »

    lines.forEach((raw, i) => {
      const line = i + 1;
      const body = stripComment(raw);
      if (!body.trim()) return;
      const err = (w, msg) => errors.push({ line, col: (w ? w.col : 0) + 1, msg });
      // segments séparés par « | », avec leurs mots positionnés
      const segments = [];
      let at = 0;
      for (const part of body.split('|')) {
        const words = []; const re = /\S+/g; let m;
        while ((m = re.exec(part)) && words.length < 64) words.push({ w: m[0], col: at + m.index });
        segments.push({ text: part, col: at, words });
        at += part.length + 1;
      }
      const first = segments[0];

      if (/^\s*\//.test(first.text)) {   // suite de la piste précédente
        if (!lastEntry) { err(first.words[0], '« / » continue la piste précédente, mais il n’y en a pas.'); return; }
        if (lastEntry.muted) return;
        const start = first.text.indexOf('/');
        const more = parsePattern(first.text.slice(start + 1), line, first.col + start + 1, DRUMS.includes(lastEntry.track), errors).filter(b => b.length);
        lastEntry.pattern = lastEntry.pattern.filter(b => b.length).concat(more);
        if (lastEntry.pattern.length > 4) { err(first.words[0], 'Quatre mesures au maximum.'); lastEntry.pattern.length = 4; }
        lastEntry.segments.push(...segments.slice(1).map(s => ({ s, line })));
        return;
      }

      let words = first.words, muted = false;
      if (words[0] && /^(muet|muette)$/.test(norm(words[0].w))) { muted = true; words = words.slice(1); }
      if (!words.length) { if (!muted) err(segments[1] && segments[1].words[0], 'Il manque le nom de la piste au début de la ligne.'); return; }
      const head = norm(words[0].w).replace(/:$/, '');

      if (head === 'pas') {
        if (muted) return;
        const name = words[1] ? norm(words[1].w).replace(/:$/, '') : '';
        const key = own(TRACKS, name) ? TRACKS[name] : null;
        if (!key) { err(words[1] || words[0], '« pas » s’écrit par exemple « pas chh 5=x3 13=50% ».'); return; }
        for (const w of words.slice(2)) {
          const m = /^(\d{1,2})=(.+)$/.exec(w.w), mod = {};
          let good = !!m && +m[1] >= 1 && +m[1] <= 64;
          for (const part of good ? m[2].split(',') : []) {
            let x;
            if ((x = /^(\d{1,3})%$/.exec(part)) && +x[1] <= 100) mod.p = +x[1] / 100;
            else if ((x = /^x([1-8])([+-]\d{1,3})?$/.exec(part))) { mod.r = +x[1]; if (x[2]) mod.ra = clamp(+x[2] / 100, -1, 1); }
            else if ((x = /^([1-8]):([2-8])$/.exec(part)) && +x[1] <= +x[2]) mod.c = part;
            else good = false;
          }
          if (good) details.push({ key, step: +m[1] - 1, mod });
          else err(w, `« ${short(w.w)} » : écris le numéro du pas puis 50% (chance), x3 ou x3+50 (roulement), 2:4 (une fois sur).`);
        }
        return;
      }

      if (SETTINGS.includes(head)) {
        if (muted) return;
        const all = segments.flatMap(s => s.words);
        for (let k = all.indexOf(words[0]); k < all.length; k++) {
          const w = all[k], key = norm(w.w).replace(/:$/, ''), next = all[k + 1];
          const value = (min, max, ex) => {
            const v = next ? num(next.w) : NaN;
            if (isNaN(v)) { err(w, `« ${key} » attend un nombre, par exemple « ${ex} ».`); return null; }
            k++;
            if (v < min || v > max) err(next, `« ${key} » va de ${min} à ${max}.`);
            return clamp(v, min, max);
          };
          let v;
          if (key === 'tempo') { v = value(60, 180, 'tempo 124'); if (v !== null) out.bpm = round(v, 10); }
          else if (key === 'swing') { v = value(0, 0.6, 'swing 0.2'); if (v !== null) out.swing = v; }
          else if (key === 'graine') { v = value(0, 1e9, 'graine 7'); if (v !== null) seed = Math.floor(v); }
          else if (key === 'mesures') { v = value(1, 4, 'mesures 2'); if (v !== null) forcedBars = v > 2 ? 4 : Math.round(v); }
          else if (key === 'kit') {
            if (!next) { err(w, '« kit » attend un nom de kit.'); continue; }
            k++;
            const list = kits(opts), found = list.find(x => slug(x.id) === slug(next.w) || slug(x.name || x.id) === slug(next.w));
            if (found) out.kit = found.id;
            else if (list.length) err(next, `Kit « ${short(next.w)} » inconnu.` + hint(next.w, list.map(x => x.id)));
            else if (/^[a-z0-9_-]{1,40}$/i.test(next.w)) out.kit = next.w.toLowerCase();
            else err(next, `Kit « ${short(next.w)} » inconnu.`);
          } else if (key === 'gamme') {
            let used = 0, w2 = next;
            if (w2) {
              const r = readRoot(w2.w);
              if (r && deburrIndex(w2.w, r.len) === w2.w.length) { ctx.root = out.root = ((r.pc % 12) + 12) % 12; used++; w2 = all[k + 2]; }
              if (w2 && own(MODES, norm(w2.w))) { ctx.scale = out.scale = MODES[norm(w2.w)]; used++; }
            }
            if (!used) err(next || w, '« gamme » s’écrit par exemple « gamme la mineur ».' + (next ? hint(next.w, Object.keys(MODES)) : ''));
            else if (w2 && all[k + used + 1] && !SETTINGS.includes(norm(all[k + used + 1].w)) && used === 1) {
              err(all[k + used + 1], `Mode « ${short(all[k + used + 1].w)} » inconnu.` + hint(all[k + used + 1].w, Object.keys(MODES)));
              used++;
            }
            k += used;
          } else err(w, `Réglage « ${short(w.w)} » inconnu.` + hint(w.w, SETTINGS));
        }
        return;
      }

      const track = own(TRACKS, head) ? TRACKS[head] : null;
      if (!track) {
        lastEntry = { muted: true, pattern: [], segments: [] };
        if (!muted) err(words[0], `« ${short(words[0].w)} » n’est ni une piste ni un réglage.` + hint(head, Object.keys(TRACKS).concat(SETTINGS)));
        return;
      }
      sawTrack = true;
      const entry = { track, line, muted, pattern: [[]], segments: [] };
      lastEntry = entry;
      if (muted) return;
      const headEnd = words[0].col + words[0].w.length;
      const patternText = first.text.slice(headEnd - first.col);
      const firstWord = words[1] ? norm(words[1].w) : '';
      if (TRANSFOS.includes(firstWord)) entry.segments.push({ s: { words: words.slice(1) }, line });
      else entry.pattern = parsePattern(patternText, line, headEnd, DRUMS.includes(track), errors);
      entry.segments.push(...segments.slice(1).map(s => ({ s, line })));
      entry.col = words[0].col;
      entries.push(entry);
    });

    // transformations et réglages de son
    for (const entry of entries) {
      entry.transfos = [];
      for (const { s, line } of entry.segments) {
        const err = (w, msg) => errors.push({ line, col: (w ? w.col : 0) + 1, msg });
        if (!s.words.length) continue;
        const name = norm(s.words[0].w);
        if (name === 'swing') {
          const v = s.words[1] ? num(s.words[1].w) : NaN;
          if (isNaN(v)) err(s.words[0], '« swing » attend un nombre entre 0 et 0.6.');
          else out.swing = clamp(v, 0, 0.6);
        } else if (TRANSFOS.includes(name)) {
          const t = readTransfo(s.words, err);
          if (t) {
            t.index = entry.transfos.length;
            t.src = { line, from: s.words[0].col, to: s.words[0].col + s.words[0].w.length };
            if (t.sub) t.sub.index = t.index;
            entry.transfos.push(t);
          }
        } else if (!sound(s.words, entry.track, out, opts, err)) {
          const word = s.words.map(x => x.w).join(' ');
          err(s.words[0], `« ${short(word)} » : ni transformation ni son connu.` +
            hint(s.words[0].w, TRANSFOS.concat(SOUNDS, DRUMS.includes(entry.track) ? [] : soundNames(entry.track, opts))));
        }
      }
    }

    // nombre de mesures du motif
    let bars = 1;
    for (const e of entries) {
      let n = lineBars(e);
      for (const t of e.transfos) {
        if (t.name === 'chaque') n = Math.max(n, t.n > 2 ? 4 : 2);
        if (t.name === 'lent') n = Math.min(4, n * t.n);
        if (t.name === 'euclide') n = Math.max(n, t.len > 32 ? 4 : t.len > 16 ? 2 : 1);
      }
      e.bars = lineBars(e);
      bars = Math.max(bars, n === 3 ? 4 : n);
    }
    if (forcedBars) bars = forcedBars;

    if (!out.patterns) out.patterns = [];
    for (let i = 0; i <= slot; i++) out.patterns[i] = out.patterns[i] || { bars: 1 };
    const pat = out.patterns[slot];

    if (sawTrack || forcedBars) pat.bars = bars;
    if (sawTrack) {
      const drums = {};
      for (const d of DRUMS) drums[d] = new Array(64).fill(0);
      const grids = { bass: new Array(64).fill(null), chords: new Array(64).fill(null), lead: new Array(64).fill(null), slices: new Array(64).fill(null) };
      const total = bars * 16;
      for (const e of entries) {
        const report = (node, msg) => {
          if (!errors.some(x => x.line === node.line && x.col === node.from + 1)) errors.push({ line: node.line, col: node.from + 1, msg });
        };
        const arp = e.transfos.some(t => t.name === 'arpege' || (t.sub && t.sub.name === 'arpege'));
        const drum = DRUMS.includes(e.track);
        const unit = Math.min(e.bars, bars);
        let base = baseEvents(e, unit, ctx, arp, report);
        const hasPattern = e.pattern.some(b => b.length);
        if (!hasPattern) {
          const eu = e.transfos.find(t => t.name === 'euclide');
          if (!drum) {
            report({ line: e.line, from: e.col }, eu ? 'Écris les notes avant « euclide » : basse la1 do2 | euclide 5 16.' : 'Cette piste n’a pas de motif.');
          } else if (!eu) report({ line: e.line, from: e.col }, 'Cette piste n’a pas de motif, par exemple x...x...');
        }
        let events = [];
        for (let o = 0; o < total; o += unit * 16)
          for (const ev of base) if (o + ev.s < total) events.push(Object.assign({}, ev, { s: o + ev.s }));
        const env = { total, drum, key: seed + ':' + e.track };
        for (const t of e.transfos) events = applyTransfo(events, t, env);
        events.sort((a, b) => a.s - b.s);
        for (const ev of events) {
          const s = ev.s;
          if (!(s >= 0 && s < total)) continue;
          const v = round(clamp(ev.v, 0, 1), 1000);
          if (drum) drums[e.track][s] = Math.max(drums[e.track][s], v);
          else if (e.track === 'chords') {
            const old = grids.chords[s];
            grids.chords[s] = { n: old ? [...new Set(old.n.concat(ev.n))] : ev.n.slice(), v, len: ev.len };
          } else if (grids[e.track][s]) continue;
          else if (e.track === 'slices') grids.slices[s] = { s: ev.slice, v, len: ev.len };
          else if (e.track === 'bass') grids.bass[s] = { n: ev.n[0], v, len: ev.len, slide: !!ev.slide };
          else grids.lead[s] = { n: ev.n[0], v, len: ev.len };
          if (ev.src && marks.length < 4000) marks.push({ line: ev.src.line, from: ev.src.from, to: ev.src.to, step: s, len: ev.len, track: e.track });
        }
      }
      for (let s = total; s < 64; s++) {
        for (const d of DRUMS) drums[d][s] = drums[d][s % total];
        for (const k in grids) grids[k][s] = grids[k][s % total] && clone(grids[k][s % total]);
      }
      pat.mods = {};
      for (const d of details) {
        const m = root.Zik.steps && root.Zik.steps.clean(d.mod, d.key);
        const on = DRUMS.includes(d.key) ? drums[d.key][d.step] > 0 : !!grids[d.key][d.step];
        if (m && on && d.step < total) (pat.mods[d.key] || (pat.mods[d.key] = {}))[d.step] = m;
      }
      // un motif répété jusqu'à 64 pas répète aussi ses détails
      for (const k in pat.mods) for (const s in pat.mods[k]) for (let t = +s + total; t < 64; t += total) pat.mods[k][t] = clone(pat.mods[k][s]);
      pat.drums = drums;
      pat.bass = grids.bass; pat.chords = grids.chords; pat.lead = grids.lead;
      if (pat.slices || grids.slices.some(Boolean)) pat.slices = grids.slices;
    }
    errors.sort((a, b) => a.line - b.line || a.col - b.col);
    return { project: out, errors, marks };
  }

  /* ---------- la groovebox écrite en code ---------- */
  const noteName = m => NOTE_FR[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  const digit = v => clamp(Math.round(v * 10), 1, 9);
  const drumChar = v => v >= 0.95 ? 'X' : digit(v) === 8 ? 'x' : Math.abs(v - 0.35) < 0.026 ? 'o' : 'x' + digit(v);
  const velSuffix = v => v >= 0.95 ? '!' : digit(v) === 8 ? '' : digit(v) === 5 ? '?' : ':' + digit(v);

  function chordName(notes, prev) {
    const sorted = [...new Set(notes)].sort((a, b) => a - b);
    const same = v => v && v.length === sorted.length && v.slice().sort((a, b) => a - b).every((x, i) => x === sorted[i]);
    if (sorted.length >= 3) {
      const bass = sorted[0];
      // d'abord la fondamentale à la basse, puis les renversements, puis les positions ouvertes et sans quinte
      for (const open of [false, true]) for (const no5 of [false, true]) for (const inverted of [false, true])
        for (const q of QUALITY_ORDER) for (const n of sorted) {
          if ((n % 12 !== bass % 12) !== inverted || (no5 && (CHORDS[q].length < 4 || !CHORDS[q].includes(7)))) continue;
          if (open && sorted.length !== 4) continue;
          const chord = { pc: n % 12, iv: no5 ? CHORDS[q].filter(i => i !== 7) : CHORDS[q] };
          const shape = v => open ? openVoicing(v) : v;
          if (!same(shape(closeVoicing(bass, chord)))) continue;
          const name = NOTE_EN[chord.pc] + q + (no5 ? 'no5' : ''), mark = open ? '^' : '';
          return same(shape(voiceChord(chord, prev, 3))) ? name + mark : name + ':' + noteName(bass) + mark;
        }
    }
    return sorted.map(noteName).join('+') + (sorted.length === 1 ? '+' : '');
  }

  function melodicText(grid, bars, track) {
    const total = bars * 16, events = [];
    for (let s = 0; s < total; s++) if (grid[s]) events.push({ s, e: grid[s] });
    if (!events.length) return null;
    // jetons, avec leur durée : tenue écrite par « ~ » quand c'est possible, sinon « =durée »
    let prev = null;
    events.forEach((ev, i) => {
      const e = ev.e, next = i + 1 < events.length ? events[i + 1].s : total;
      const len = e.len == null ? 1 : e.len;
      let word;
      if (track === 'chords') { word = chordName(e.n, prev); prev = e.n; }
      else if (track === 'slices') word = String((e.s | 0) + 1);
      else word = noteName(e.n);
      const plain = Number.isInteger(len) && len >= 1 && ev.s + len <= next;
      ev.end = plain ? ev.s + len : ev.s + 1;
      ev.word = word + (plain ? '' : '=' + round(len, 100)) + velSuffix(e.v == null ? 0.8 : e.v) + (e.slide ? '_' : '');
    });
    const out = [];
    for (let b = 0; b < bars; b++) {
      const a = b * 16, z = a + 16;
      let unit = 16;
      for (const ev of events) {
        if (ev.s >= a && ev.s < z) unit = gcd(unit, ev.s - a);
        if (ev.end > a && ev.end < z) unit = gcd(unit, ev.end - a);
      }
      const words = [];
      for (let s = a; s < z; s += unit) {
        const on = events.find(ev => ev.s === s);
        words.push(on ? on.word : events.some(ev => ev.s < s && ev.end > s) ? '~' : '.');
      }
      out.push(words.join(' '));
    }
    return out;
  }

  // forme la plus courte : une seule mesure, ou deux, si le reste se répète
  function fold(list) {
    for (const n of [1, 2]) if (list.length > n && list.every((x, i) => x === list[i % n])) return list.slice(0, n);
    return list;
  }

  function fromProject(project, slot) {
    const p = project || {};
    const pat = (p.patterns && p.patterns[slot | 0]) || { bars: 1, drums: {} };
    const bars = pat.bars || 1;
    const head = [`tempo ${p.bpm || 120}`];
    head.push(`swing ${round(p.swing || 0, 1000)}`);
    head.push(`gamme ${NOTE_FR[(p.root | 0) % 12]} ${MODE_FR[p.scale] || 'mineur'}`);
    if (p.kit) head.push(`kit ${p.kit === 'basse808' ? 'trap' : p.kit}`);
    const rows = [];
    let longest = 1;
    const row = (name, list, extra, sep) => {
      const short_ = fold(list);
      longest = Math.max(longest, short_.length);
      rows.push(name.padEnd(9) + short_.join(sep) + (extra ? ' | ' + extra : ''));
    };
    for (const d of DRUMS) {
      const grid = (pat.drums && pat.drums[d]) || [];
      const list = [];
      let any = false;
      for (let b = 0; b < bars; b++) {
        let s = '';
        for (let i = 0; i < 16; i++) {
          const v = grid[b * 16 + i] || 0;
          if (v > 0) any = true;
          s += v > 0 ? drumChar(v) : '.';
        }
        list.push(s);
      }
      if (any) row(d, list, '', ' / ');
    }
    const drumRows = rows.length;
    for (const track of ['bass', 'chords', 'lead', 'slices']) {
      const list = pat[track] && melodicText(pat[track], bars, track);
      if (!list) continue;
      const id = track !== 'slices' && p.sound && p.sound[track];
      row(TRACK_NAMES[track], list, id ? soundWord(id, track) : '', ' / ');
    }
    // détails des pas : une ligne « pas » par piste (numéros de 1 à 64)
    const names = Object.assign({}, TRACK_NAMES);
    for (const key of [...DRUMS, 'bass', 'chords', 'lead', 'slices']) {
      const row_ = pat.mods && pat.mods[key];
      if (!row_) continue;
      const words = Object.keys(row_).map(Number).filter(s => s < bars * 16).sort((a, b) => a - b).map(s => {
        const m = row_[s], parts = [];
        if (m.p != null) parts.push(Math.round(m.p * 100) + '%');
        if (m.r) parts.push('x' + m.r + (m.ra ? (m.ra > 0 ? '+' : '-') + Math.round(Math.abs(m.ra) * 100) : ''));
        if (m.c) parts.push(m.c);
        return (s + 1) + '=' + parts.join(',');
      });
      for (let i = 0; i < words.length; i += 10) rows.push('pas      ' + (names[key] || key) + ' ' + words.slice(i, i + 10).join(' '));
    }
    if (!rows.length) rows.push('# Ce motif est vide.', 'kick     ................');
    if (bars > longest) head.push(`mesures ${bars}`);
    if (drumRows && rows.length > drumRows) rows.splice(drumRows, 0, '');
    return head.join('   ') + '\n\n' + rows.join('\n') + '\n';
  }

  function soundWord(id, track) {
    if (/^smp:/.test(id)) {
      const short_ = id.slice(4);
      return !findPreset(short_, track) && instruments().some(i => i.id === short_) ? short_ : 'son ' + id;
    }
    const p = presets().find(x => x.id === id && x.role === track);
    return p && !TRANSFOS.includes(norm(id)) && !SOUNDS.includes(norm(id)) && /^\S+$/.test(id) ? id : 'son ' + id;
  }


  const ex = (id, name, desc, lines) => ({ id, name, desc, code: lines.join('\n') + '\n' });
  const EXAMPLES = [
    ex('premiers-pas', 'Premiers pas', 'Quatre temps, une basse et deux accords.', [
      '# x = coup, . = silence',
      'tempo 120   swing 0   gamme la mineur   kit neuf',
      '',
      'kick     x...x...x...x...',
      'clap     ....x.......x...',
      'chh      ..x.*4',
      '',
      'basse    la1 . la1 do2 ~ sol1 . la2 | coupe 0.5',
      'accords  Am7 / Fmaj7 | nappe | volume 0.6'
    ]),
    ex('techno', 'Techno de cave', 'Droit devant, percussion euclidienne et basse roulante.', [
      'tempo 132   swing 0   gamme fa mineur   kit acier',
      '',
      'kick     X...x...x...x...',
      'clap     ....x.......x...',
      'chh      o.x.*4',
      'perc     euclide 5 16 | decale 2 | force 0.6',
      'ride     ................ / ................ / ..x.*4 / ..x.*4',
      '',
      'basse    [. fa1 fa1 fa1]*4 | coupe 0.35',
      'accords  . . Fm . . . . . . Fm . . . . <. Ab> . | longueur 1 | echo 0.4'
    ]),
    ex('house', 'House du dimanche', 'Charleston ouvert à contretemps, accords de Rhodes.', [
      'tempo 123   swing 0.18   gamme do mineur   kit velours',
      '',
      'kick     x...x...x...x...',
      'clap     ....x.......x...',
      'chh      xo.oxo.oxo.oxo.o | force 0.6',
      'ohh      ..x.*4',
      '',
      'basse    do2 . . do2 . . mib2 . . do2 . . sib1 . sol1 .',
      'accords  . . Cm9 . . . Cm9 . . . Abmaj7 . . . . . | rhodes | reverbe 0.25',
      '/        . . Fm9 . . . Fm9 . . . Gm7 . . . . .'
    ]),
    ex('jungle', 'Drum and bass', 'Batterie brisée rapide, grosse basse tenue.', [
      'tempo 172   swing 0   gamme mi mineur   kit club',
      '',
      'kick     x.........x..... / x.x.......x.....',
      'snare    ....x..o.o..x... / ....x..o.o..x..o',
      'chh      x.x.x.x.x.x.x.x. | force 0.7',
      '',
      'basse    mi1 ~ ~ ~ ~ ~ sol1 ~ / do2 ~ ~ ~ ré2 ~ ~ si0 | reese | coupe 0.5',
      'accords  Em9 / Cmaj7 | nappe | volume 0.55 | reverbe 0.5',
      'melodie  . . si4 . . . sol4 . . . . . <fa#4 mi5> . . . | echo 0.45 | volume 0.6'
    ]),
    ex('lofi', 'Lo-fi de fin de soirée', 'Swing marqué, couleur cassette, vibraphone.', [
      'tempo 76   swing 0.34   gamme do majeur   kit poussiere   graine 4',
      '',
      'kick     x.......x.x.....',
      'snare    ....x.......x...',
      'chh      x.x.x.x.x.x.x.x. | force 0.6 | hasard 0.15',
      '',
      'basse    ré2 ~ . ré2 sol1 ~ ~ . / do2 ~ . do2 la1 ~ ~ . | son smp:bass',
      'accords  Dm9 G13 / Cmaj9 Am7 | rhodes | reverbe 0.3',
      'melodie  . . la4 . fa4 . mi4 ~ / . . sol4 ~ . mi4 . . | vibes | echo 0.3 | volume 0.6'
    ]),
    ex('funk', 'Funk sec', 'Caisse claire fantôme et basse qui saute d’octave.', [
      'tempo 104   swing 0.14   gamme mi dorien   kit club',
      '',
      'kick     x.x.......x..x..',
      'snare    ....x..o.o..x..o',
      'chh      xoxoxoxoxoxoxoxo',
      '',
      'basse    mi2 . mi3 . . mi2 ré3 mi3 . si1 . ré2 mi2 . sol2 la2 | son smp:bass',
      'accords  . . Em9 . . . . Em9 . . A13 . . . . . | rhodes | longueur 1',
      'perc     ..x..x.....x.... | force 0.5'
    ]),
    ex('ambient', 'Ambient lent', 'Quatre mesures qui respirent, kalimba au loin.', [
      'tempo 70   swing 0   gamme ré majeur   kit velours',
      '',
      'kick     x............... / ................ | volume 0.6',
      'ride     ........o....... | force 0.6',
      '',
      'basse    ré2 / si1 / sol1 / la1 | sub | volume 0.6',
      'accords  Dmaj9 / Bm9 / Gmaj7 / A7sus4 | nappe | reverbe 0.8',
      'melodie  fa#5 . . . la4 . . . / . . ré5 . . . . . | kalimba | echo 0.5',
      '/        si4 . . . . . fa#5 . / . . mi5 . . . . .'
    ]),
    ex('acide', 'Ligne acide', 'Glissés (_), accents (!) et filtre qui mord.', [
      'tempo 128   swing 0.08   gamme la mineur   kit huit',
      '',
      'kick     x...x...x...x...',
      'clap     ....x.......x...',
      'chh      ..x...x...x...xx',
      '',
      'basse    la1 la1! la2_ la1 . do2 la1 mi2! la1 la1_ sol2 . la1! do3_ si2 la1 | acide | coupe 0.35 | reso 0.82',
      'ohh      ..x.*4 | force 0.5 | chaque 4 vite 2'
    ]),
    ex('trap', 'Trap nocturne', 'Roulements de charleston et grave très long.', [
      'tempo 142   swing 0   gamme fa mineur   kit trap   graine 9',
      '',
      'kick     x......x..x..... / x.........x.x...',
      'clap     ........x.......',
      'chh      x.x.x.x.x.x.xxx. / x.x.xxx.x.x.x.xx',
      '',
      'basse    fa1 ~ ~ . . . . fa1 . . lab1 ~ ~ . . . / réb1 ~ ~ . . . . réb1 . . mib1 ~ ~ . . . | sub',
      'melodie  do5 . . lab4 . . fa4 . <sol4 sib4> . . . . . . . | piano | reverbe 0.4'
    ]),
    ex('degres', 'Degrés et arpèges', 'Écrire avec les degrés de la gamme : change « gamme » pour tout transposer.', [
      'tempo 112   swing 0.1   gamme sol mineur   kit neuf',
      '',
      'kick     x...x...x.x.....',
      'clap     ....x.......x...',
      'chh      euclide 11 16 | force 0.5',
      '',
      'basse    1 . 1 . 1 . 1 . / 6, . 6, . 7, . 7, .',
      'accords  i / VI VII | nappe | volume 0.6',
      'melodie  i / VI VII | arpege alterne 2 | pluck | echo 0.35'
    ])
  ];

  Zik.code = {
    compile, fromProject,
    EXAMPLES,
    DRUMS, TRACKS, SETTINGS, TRANSFOS, SOUNDS, MODES: Object.keys(MODES),
    // listes par défaut ; l'onglet les remplace par celles du manifeste
    instruments: ['rhodes', 'piano', 'bass', 'vibes', 'strings', 'kalimba'].map(id => ({ id, name: id })),
    kits: [['huit', 'Huit'], ['neuf', 'Neuf'], ['acier', 'Acier'], ['velours', 'Velours'], ['basse808', 'Trap'], ['club', 'Club'], ['rouille', 'Rouillé'], ['poussiere', 'Poussière']].map(([id, name]) => ({ id, name })),
    soundNames, findPreset, noteName, readChordName, readRoman
  };
  if (typeof module === 'object' && module.exports) module.exports = Zik.code;
})(typeof window !== 'undefined' ? window : globalThis);
