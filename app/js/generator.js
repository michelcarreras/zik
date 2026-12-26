/* Zik : générateur de boucles par style (lot D). Fonction pure et déterministe. */
(function () {
  'use strict';
  const Zik = (globalThis.Zik = globalThis.Zik || {});

  /* ---------- Hasard reproductible ---------- */
  function makeRng(key) {
    let h = 1779033703 ^ key.length;
    for (let i = 0; i < key.length; i++) {
      h = Math.imul(h ^ key.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    let a = (Math.imul(h ^ (h >>> 16), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0;
    const r = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    r.range = (a0, a1) => a0 + r() * (a1 - a0);
    r.int = (a0, a1) => a0 + Math.floor(r() * (a1 - a0 + 1));
    r.chance = p => r() < p;
    r.pick = list => list[Math.floor(r() * list.length)];
    r.weighted = pairs => {
      let x = r() * pairs.reduce((s, p) => s + p[1], 0);
      for (const p of pairs) if ((x -= p[1]) <= 0) return p[0];
      return pairs[pairs.length - 1][0];
    };
    return r;
  }
  const round2 = x => Math.round(x * 100) / 100;
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
  const mod = (a, n) => ((a % n) + n) % n;

  /* ---------- Styles ---------- */
  /* Gammes de motifs : X accent, x fort, o moyen, - léger, , note fantôme */
  const VEL = { X: 1, x: 0.86, o: 0.64, '-': 0.44, ',': 0.24 };

  const DEFS = {
    techno: {
      name: 'Techno', desc: 'Grosse caisse sur chaque temps, ligne de basse hypnotique, stabs.',
      bpm: [126, 138], swing: [0, 0.08], scales: ['minor', 'phrygian'],
      kits: [['neuf', 5], ['acier', 3], ['rouille', 2]],
      bass: ['acide', 'moteur', 'sub-rond', 'pluck-deep'], chords: ['stab-techno', 'clav-funk', 'pluck-court'], lead: ['lead-acide', 'goutte', 'cloche-fm'],
      prog: { minor: [[0, 0, 0, 0], [0, 0, 5, 5], [0, 0, 0, 6], [0, 0, 3, 0]], phrygian: [[0, 0, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1], [0, 1, 0, 1]] },
      size: [['triad', 3], ['7', 2]], center: 60,
      leadDensity: 0.35, sparse: 0.4,
      mix: { drums: { vol: 0.82 }, bass: { vol: 0.658, duck: 0.6, drive: 0.15 }, chords: { vol: 0.57, rev: 0.3, dly: 0.35, duck: 0.4, cut: 0.85 }, lead: { vol: 0.567, rev: 0.25, dly: 0.35, duck: 0.3 } },
      fx: { ir: ['hall', 'abysse', 'plaque'], revTime: [0.4, 0.65], dly: ['1/8d', '1/4'], fb: [0.35, 0.55] },
      master: { drive: 0.22, glue: 0.45 }, bars2: 0.35
    },
    house: {
      name: 'House', desc: 'Quatre temps chaleureux, charleston ouvert à contretemps, accords syncopés.',
      bpm: [118, 126], swing: [0.08, 0.22], scales: ['minor', 'dorian'],
      kits: [['neuf', 4], ['club', 4], ['huit', 2]],
      bass: ['pluck-deep', 'fm-house', 'sub-rond', 'moteur'], chords: ['orgue-house', 'smp:rhodes', 'smp:piano', 'pluck-court', 'nappe-chaude'], lead: ['pluck-trance', 'cloche-fm', 'carre-doux', 'smp:vibes'],
      prog: { minor: [[0, 0, 3, 3], [0, 5, 2, 6], [0, 3, 0, 4], [5, 6, 0, 0], [0, 6, 3, 4]], dorian: [[0, 3, 0, 3], [0, 0, 3, 3], [0, 1, 2, 3], [0, 6, 3, 3]] },
      size: [['7', 3], ['9', 3]], center: 62,
      leadDensity: 0.45, sparse: 0.3,
      mix: { drums: { vol: 0.8 }, bass: { vol: 0.8, duck: 0.55 }, chords: { vol: 0.618, rev: 0.22, dly: 0.14, duck: 0.45 }, lead: { vol: 0.666, rev: 0.25, dly: 0.3, duck: 0.25 } },
      fx: { ir: ['plaque', 'chambre'], revTime: [0.35, 0.55], dly: ['1/8d', '1/8'], fb: [0.25, 0.42] },
      master: { drive: 0.14, glue: 0.4 }
    },
    electro: {
      name: 'Electro', desc: 'Rythmique cassée façon boîte à rythmes, basse carrée, esprit funk robotique.',
      bpm: [108, 130], swing: [0, 0.12], scales: ['minor', 'phrygian', 'dorian'],
      kits: [['huit', 6], ['acier', 2], ['rouille', 1]],
      bass: ['carre-electro', 'acide', 'moteur'], chords: ['stab-techno', 'pluck-court', 'cordes-analo'], lead: ['lead-glide', 'goutte', 'lead-acide', 'sifflet'],
      prog: { minor: [[0, 0, 0, 0], [0, 0, 6, 6], [0, 0, 5, 6], [0, 3, 0, 3]], phrygian: [[0, 0, 1, 0], [0, 1, 0, 1]], dorian: [[0, 0, 3, 3], [0, 3, 0, 3]] },
      size: [['triad', 2], ['7', 3]], center: 61,
      leadDensity: 0.45, sparse: 0.25,
      mix: { drums: { vol: 0.82 }, bass: { vol: 0.737, duck: 0.3, drive: 0.1 }, chords: { vol: 0.826, rev: 0.22, dly: 0.25, duck: 0.2 }, lead: { vol: 0.512, rev: 0.18, dly: 0.3 } },
      fx: { ir: ['plaque', 'ressort', 'chambre'], revTime: [0.25, 0.5], dly: ['1/8', '1/8d', '1/16'], fb: [0.25, 0.45] },
      master: { drive: 0.18, glue: 0.35 }
    },
    dnb: {
      name: 'Drum & bass', desc: 'Deux temps rapide, caisse claire sèche, basse profonde, nappes larges.',
      bpm: [170, 176], swing: [0, 0.06], scales: ['minor', 'dorian'],
      kits: [['rouille', 3], ['acier', 2], ['club', 3], ['neuf', 1]],
      bass: ['reese', 'sub-rond', 'moteur'], chords: ['nappe-chaude', 'brume', 'smp:rhodes', 'smp:strings'], lead: ['cloche-fm', 'smp:vibes', 'pluck-trance', 'flute-douce'],
      prog: { minor: [[0, 0, 5, 5], [0, 5, 2, 6], [5, 6, 0, 0], [0, 3, 5, 4]], dorian: [[0, 0, 3, 3], [0, 6, 3, 3], [0, 2, 1, 3]] },
      size: [['7', 2], ['9', 3]], center: 63,
      leadDensity: 0.3, sparse: 0.35,
      mix: { drums: { vol: 0.82 }, bass: { vol: 0.617, duck: 0.45 }, chords: { vol: 0.565, rev: 0.36, dly: 0.14, duck: 0.25 }, lead: { vol: 0.545, rev: 0.32, dly: 0.32 } },
      fx: { ir: ['hall', 'plaque', 'abysse'], revTime: [0.45, 0.7], dly: ['1/4', '1/8d'], fb: [0.3, 0.5] },
      master: { drive: 0.16, glue: 0.4 }
    },
    trap: {
      name: 'Trap', desc: 'Demi-temps lent, basse 808 glissée, charlestons en rafales.',
      bpm: [132, 150], swing: [0, 0.04], scales: ['minor', 'phrygian'],
      kits: [['basse808', 6], ['huit', 3], ['acier', 1]],
      bass: ['huit-cent-huit', 'sub-rond'], chords: ['brume', 'smp:piano', 'smp:strings', 'clavier-doux'], lead: ['cloche-fm', 'smp:kalimba', 'flute-douce', 'goutte', 'smp:vibes'],
      prog: { minor: [[0, 0, 5, 5], [0, 5, 0, 4], [0, 0, 3, 4], [0, 5, 6, 0]], phrygian: [[0, 0, 1, 1], [0, 1, 0, 1], [0, 0, 1, 0]] },
      size: [['triad', 4], ['7', 1]], center: 62,
      leadDensity: 0.55, sparse: 0.15,
      mix: { drums: { vol: 0.85 }, bass: { vol: 0.549, drive: 0.15 }, chords: { vol: 0.552, rev: 0.4, dly: 0.1, cut: 0.8 }, lead: { vol: 0.437, rev: 0.3, dly: 0.3 } },
      fx: { ir: ['hall', 'plaque', 'abysse'], revTime: [0.4, 0.65], dly: ['1/8d', '1/4'], fb: [0.25, 0.45] },
      master: { drive: 0.14, glue: 0.3 }
    },
    lofi: {
      name: 'Lofi', desc: 'Tempo détendu, batterie poussiéreuse et balancée, accords de Rhodes.',
      bpm: [70, 90], swing: [0.28, 0.45], scales: ['major', 'minor', 'dorian'],
      kits: [['poussiere', 7], ['velours', 3]],
      bass: ['smp:bass', 'velours-grave', 'sub-rond'], chords: ['smp:rhodes', 'smp:rhodes', 'smp:piano', 'clavier-doux'], lead: ['smp:vibes', 'smp:kalimba', 'flute-douce', 'carre-doux'],
      prog: { major: [[1, 4, 0, 5], [3, 2, 1, 0], [0, 5, 1, 4], [3, 4, 2, 5]], minor: [[0, 3, 6, 2], [5, 4, 0, 0], [0, 5, 3, 4]], dorian: [[0, 3, 0, 3], [0, 1, 2, 1], [0, 6, 3, 0]] },
      size: [['7', 2], ['9', 4]], center: 61,
      leadDensity: 0.4, sparse: 0.3,
      mix: { drums: { vol: 0.92, cut: 0.82, drive: 0.2 }, bass: { vol: 0.593, duck: 0.25 }, chords: { vol: 0.719, rev: 0.25, dly: 0.08, duck: 0.25, cut: 0.75 }, lead: { vol: 0.517, rev: 0.3, dly: 0.25, cut: 0.85 } },
      fx: { ir: ['chambre', 'ressort', 'plaque'], revTime: [0.3, 0.5], dly: ['1/8d', '1/4'], fb: [0.2, 0.38] },
      master: { drive: 0.3, glue: 0.4 }
    },
    funk: {
      name: 'Funk', desc: 'Batterie à notes fantômes, basse bondissante, accords hachés.',
      bpm: [96, 114], swing: [0.08, 0.26], scales: ['dorian', 'mixolydian'],
      kits: [['velours', 4], ['poussiere', 3], ['club', 1], ['huit', 1]],
      bass: ['smp:bass', 'moteur', 'pluck-deep'], chords: ['clav-funk', 'smp:rhodes', 'smp:piano'], lead: ['lead-glide', 'brillant-80', 'smp:vibes', 'sifflet'],
      prog: { dorian: [[0, 3, 0, 3], [0, 0, 3, 3], [0, 0, 0, 3], [0, 3, 6, 3]], mixolydian: [[0, 0, 3, 3], [0, 6, 3, 0], [0, 3, 0, 6], [0, 0, 6, 3]] },
      size: [['7', 3], ['9', 3]], center: 62,
      leadDensity: 0.4, sparse: 0.3,
      mix: { drums: { vol: 0.835 }, bass: { vol: 0.65, duck: 0.15 }, chords: { vol: 0.576, rev: 0.15, dly: 0.08 }, lead: { vol: 0.524, rev: 0.2, dly: 0.2 } },
      fx: { ir: ['chambre', 'plaque', 'ressort'], revTime: [0.22, 0.42], dly: ['1/8', '1/16'], fb: [0.18, 0.32] },
      master: { drive: 0.14, glue: 0.38 }
    },
    ambient: {
      name: 'Ambient', desc: 'Nappes lentes, pulsation discrète, grandes réverbérations.',
      bpm: [66, 92], swing: [0, 0.15], scales: ['major', 'dorian', 'minor'],
      kits: [['velours', 5], ['poussiere', 2], ['huit', 1]],
      bass: ['sub-rond', 'velours-grave'], chords: ['brume', 'nappe-chaude', 'smp:strings', 'cordes-analo'], lead: ['cloche-fm', 'smp:kalimba', 'smp:vibes', 'flute-douce', 'smp:piano'],
      prog: { major: [[0, 0, 3, 3], [0, 2, 3, 3], [3, 3, 0, 0], [0, 5, 3, 3]], dorian: [[0, 0, 3, 3], [0, 0, 1, 1]], minor: [[0, 0, 5, 5], [0, 2, 5, 5], [5, 5, 0, 0]] },
      size: [['9', 4], ['7', 1]], center: 63,
      leadDensity: 0.25, sparse: 0.35,
      mix: { drums: { vol: 0.64, rev: 0.3, cut: 0.8 }, bass: { vol: 0.61, duck: 0.15 }, chords: { vol: 0.78, rev: 0.6, dly: 0.2 }, lead: { vol: 0.64, rev: 0.6, dly: 0.45 } },
      fx: { ir: ['abysse', 'hall'], revTime: [0.7, 0.95], dly: ['1/4', '1/8d'], fb: [0.45, 0.65] },
      master: { drive: 0.08, glue: 0.2 }
    },
    synthwave: {
      name: 'Synthwave', desc: 'Couleurs années 80 : basse en croches, grandes caisses claires, synthés brillants.',
      bpm: [86, 112], swing: [0, 0.03], scales: ['minor', 'major'],
      kits: [['neuf', 3], ['huit', 2], ['club', 3], ['acier', 1]],
      bass: ['moteur', 'pluck-deep', 'carre-electro'], chords: ['cordes-analo', 'supersaw', 'nappe-chaude'], lead: ['brillant-80', 'lead-glide', 'pluck-trance', 'sifflet'],
      prog: { minor: [[0, 5, 2, 6], [0, 0, 5, 6], [5, 6, 0, 0], [0, 6, 5, 6]], major: [[0, 4, 5, 3], [5, 3, 0, 4], [3, 4, 5, 5]] },
      size: [['triad', 4], ['9', 1]], center: 62,
      leadDensity: 0.55, sparse: 0.15,
      mix: { drums: { vol: 0.8 }, bass: { vol: 0.595, duck: 0.45 }, chords: { vol: 0.576, rev: 0.35, dly: 0.1, duck: 0.3 }, lead: { vol: 0.437, rev: 0.32, dly: 0.35 } },
      fx: { ir: ['plaque', 'hall'], revTime: [0.45, 0.68], dly: ['1/8d', '1/4'], fb: [0.3, 0.48] },
      master: { drive: 0.15, glue: 0.42 }
    }
  };
  const STYLES = Object.keys(DEFS).map(id => ({ id, name: DEFS[id].name, desc: DEFS[id].desc, bpm: DEFS[id].bpm.slice(), scales: DEFS[id].scales.slice() }));

  /* Enchaînements de repli si la gamme du projet n'est pas celle du style */
  const GENERIC_PROG = {
    minor: [[0, 0, 5, 6], [0, 5, 2, 6], [0, 3, 0, 4]],
    major: [[0, 4, 5, 3], [0, 5, 3, 4], [1, 4, 0, 0]],
    dorian: [[0, 3, 0, 3], [0, 0, 3, 3]],
    phrygian: [[0, 1, 0, 1], [0, 0, 1, 0]],
    mixolydian: [[0, 6, 3, 0], [0, 0, 6, 3]]
  };

  /* ---------- Harmonie ---------- */
  function harmonyScale(name) {
    return name === 'minorPent' ? 'minor' : name;
  }
  /* Degrés utilisables : ceux dont la quinte est juste */
  function usableDegrees(sc) {
    const out = [];
    for (let d = 0; d < 7; d++) if (mod(sc[(d + 4) % 7] - sc[d], 12) === 7) out.push(d);
    return out;
  }
  function chordPcs(ctx, deg, size) {
    const sc = ctx.sc;
    const pc = k => mod(ctx.root + sc[mod(deg + k, 7)], 12);
    const interval = k => mod(pc(k) - pc(0), 12);
    if (size === '9' && interval(8) === 2) return [pc(0), pc(2), pc(6), pc(8)];
    if (size === 'triad') return [pc(0), pc(2), pc(4)];
    return [pc(0), pc(2), pc(4), pc(6)];
  }

  /* Choisit le renversement le plus proche de l'accord précédent, entre Do3 et Mi5 */
  function voice(pcs, prev, center) {
    const ninth = pcs.length === 4 && [1, 2].includes(mod(pcs[3] - pcs[0], 12)) ? pcs[3] : -1;
    const sorted = pcs.slice();
    const candidates = [];
    for (let rot = 0; rot < sorted.length; rot++) {
      for (let base = 48; base <= 64; base++) {
        if (mod(base, 12) !== sorted[rot]) continue;
        const notes = [base];
        for (let i = 1; i < sorted.length; i++) {
          const last = notes[i - 1];
          let n = last + mod(sorted[(rot + i) % sorted.length] - last, 12);
          if (n === last) n += 12;
          notes.push(n);
        }
        candidates.push(notes);
        if (notes.length === 4) { // position ouverte
          candidates.push([notes[0], notes[2], notes[1] + 12, notes[3] + 12].sort((a, b) => a - b));
        }
      }
    }
    let best = null, bestScore = Infinity;
    for (const c of candidates) {
      const top = c[c.length - 1];
      if (c[0] < 48 || top > 76) continue;
      const mean = c.reduce((s, n) => s + n, 0) / c.length;
      let score = Math.abs(mean - center) * 0.7;
      if (mod(c[0], 12) === ninth) score += 9;
      for (let i = 1; i < c.length; i++) {
        const gap = c[i] - c[i - 1];
        if (gap === 1) score += 7;
        if (gap < 3 && c[i - 1] < 55) score += 5;
      }
      if (prev) {
        for (const n of c) score += Math.min(...prev.map(m => Math.abs(m - n))) * 0.6;
        for (const m of prev) score += Math.min(...c.map(n => Math.abs(m - n))) * 0.4;
        score += Math.abs(top - prev[prev.length - 1]) * 0.3;
      }
      if (score < bestScore) { bestScore = score; best = c; }
    }
    return best;
  }

  /* Déduit les degrés (deux par mesure) des parties conservées */
  function analyzeHarmony(ctx, pat, kept, fallback) {
    const halves = [];
    let found = false;
    const degrees = usableDegrees(ctx.sc);
    // s'il y a des accords, eux seuls disent où l'harmonie se trouve
    const hasChords = kept.includes('chords') && pat.chords.some(Boolean);
    for (let h = 0; h < pat.bars * 2; h++) {
      const from = h * 8, to = from + 8;
      const weights = new Array(12).fill(0);
      let bassRoot = -1;
      for (const k of kept) {
        for (let i = 0; i < to; i++) {
          const e = pat[k][i];
          if (!e || i + e.len <= from) continue;
          if (k === 'chords') for (const n of e.n) weights[mod(n, 12)] += 2;
          else {
            weights[mod(e.n, 12)] += i % 4 === 0 ? 1 : 0.4;
            if (k === 'bass' && bassRoot < 0 && i >= from) bassRoot = mod(e.n, 12);
          }
        }
      }
      const silent = hasChords && !pat.chords.some((e, i) => e && i < to && i + e.len > from);
      if (silent || !weights.some(w => w > 0)) { halves.push(null); continue; }
      found = true;
      let best = 0, bestScore = -Infinity;
      for (const d of degrees) {
        const pcs = chordPcs(ctx, d, '7');
        let score = 0;
        for (let pc = 0; pc < 12; pc++) {
          if (!weights[pc]) continue;
          const i = pcs.indexOf(pc);
          score += Math.min(2, weights[pc]) * (i === 0 ? 3 : i === 1 ? 2 : i >= 2 ? 1.2 : -1);
        }
        if (bassRoot === pcs[0]) score += 8;
        if (!weights[pcs[0]]) score -= 6;
        if (d === fallback[h]) score += 0.5;
        if (score > bestScore) { bestScore = score; best = d; }
      }
      halves.push(best);
    }
    if (!found) return null;
    // accord arrivant en cours de mesure : il vaut aussi pour le premier temps
    for (let h = 0; h < halves.length; h += 2) if (halves[h] === null) halves[h] = halves[h + 1];
    let last = halves.find(x => x !== null);
    return halves.map(x => (x === null ? last : (last = x)));
  }

  /* ---------- Batterie ---------- */
  const emptyDrums = () => {
    const d = {};
    for (const v of Zik.state.VOICES) d[v] = new Array(64).fill(0);
    return d;
  };
  function put(d, v, step, vel) {
    if (step >= 0 && step < 64 && vel > 0) d[v][step] = round2(clamp(vel, 0.05, 1));
  }
  function stamp(d, v, bar, str, scale = 1) {
    for (let i = 0; i < 16; i++) if (VEL[str[i]]) put(d, v, bar * 16 + i, VEL[str[i]] * scale);
  }

  const KICKS = {
    techno: ['X...x...x...x...', 'X...x...x...x...', 'X...x...x...x..,'],
    house: ['X...x...x...x...'],
    electro: ['X.........x..o..', 'X..o......x.....', 'X......x..x.....', 'X..x......x..x..', 'X.....x...x.....'],
    dnb: ['X.........x.....', 'X.........x.....', 'X.x.......x.....', 'X.........xx....', 'X........x......'],
    trap: ['X......x..x.....', 'X.....x...x..o..', 'X..o......x.....', 'X.........o..x..', 'X......x.....x..'],
    lofi: ['X......x.x......', 'X.........x.....', 'X..o......x.....', 'X......,..xo....', 'X.x.......x.....'],
    funk: ['X.x.......x..o..', 'X.........xo...o', 'X..x..o...x.....', 'X.x....x..x.....'],
    ambient: ['o...............', 'o.........-.....', 'o.......-.......'],
    synthwave: ['X...x...x...x...', 'X.......x.x.....', 'X.......X.......', 'X.....x.x.......']
  };
  const HATS = {
    techno: [{ chh: ',,-,,,-,,,-,,,-,', ohh: '..x...x...x...x.' }, { chh: '-,x,-,x,-,x,-,x,' }, { chh: 'o-x-o-x-o-x-o-x-' }, { chh: '..x...x...x...x.' }],
    house: [{ ohh: '..x...x...x...x.', chh: ',-.,,-.,,-.,,-.,' }, { ohh: '..x...x...x...x.', chh: 'o,.-o,.-o,.-o,.-' }, { chh: '-,.,-,.,-,.,-,.,', ohh: '..-...-...-...o.' }],
    electro: [{ chh: 'x,o,x,o,x,o,x,o,' }, { chh: 'x-x-x-x-x-x-x-xx' }, { chh: 'x.x.x.x.x.x.x.x.', ohh: '......o.......o.' }],
    dnb: [{ chh: 'x.o.x.o.x.o.x.o.' }, { chh: 'x.x,x.x,x.x,x.x,' }, { chh: '..x...x...x...x.', ride: 'o...o...o...o...' }],
    trap: [{ chh: 'x.o.x.o.x.o.x.o.' }, { chh: 'x-o-x-o-x-o-x-o-' }],
    lofi: [{ chh: 'x.o.x.o.x.o.x.o.' }, { chh: 'o.x.o.x.o.x.o.x.' }, { chh: 'x.o,x.o.x.o.x,o,' }],
    funk: [{ chh: 'x-o-x-o-x-o-x-o-' }, { chh: 'x,x,x,x,x,x,x,x,' }, { chh: 'x.xxx.x.x.xxx.o.' }],
    ambient: [{ chh: '....-.......,...' }, { chh: '..,...-...,...-.' }, { ride: '-.......,.......' }],
    synthwave: [{ chh: 'x.o.x.o.x.o.x.o.' }, { chh: 'x-o-x-o-x-o-x-o-' }, { chh: 'o.x.o.x.o.x.o.x.' }]
  };

  function euclid(hits, rot) {
    const out = [];
    for (let i = 0; i < 16; i++) if (mod(i * hits, 16) < hits) out.push(mod(i + rot, 16));
    return out;
  }

  /* role : 0 principal, 1 variation, 2 pont sans grosse caisse, 3 intro */
  function makeDrums(style, role, bars, rs, rv) {
    const d = emptyDrums();
    // Choix communs à toutes les sections (rs), détails propres au rôle (rv)
    const kickA = rs.pick(KICKS[style]);
    const pickB = rs.pick(KICKS[style]);
    const kickB = style === 'synthwave' || style === 'ambient' ? kickA : pickB;
    const hats = rs.pick(HATS[style]);
    const fourFloor = style === 'techno' || style === 'house';
    const hitsAny = rs.pick([2, 3, 3, 5]);
    const percHits = style === 'lofi' || style === 'dnb' ? Math.min(3, hitsAny) : hitsAny;
    const percRot = rs.pick([3, 6, 7, 10, 11]);
    const usePerc = rs.chance({ techno: 0.75, house: 0.7, electro: 0.7, dnb: 0.3, trap: 0.35, lofi: 0.35, funk: 0.65, ambient: 0.8, synthwave: 0.2 }[style]);
    const useClap = rs.chance(0.5);
    const kickScale = style === 'ambient' ? 0.9 : 1;

    for (let b = 0; b < bars; b++) {
      const even = b % 2 === 1;
      /* grosse caisse */
      if (role !== 2) {
        let k = even && !fourFloor && role !== 3 ? kickB : kickA;
        if (style === 'ambient' && even) k = '................';
        stamp(d, 'kick', b, k, kickScale);
        if (even && role !== 3 && rv.chance(role === 1 ? 0.6 : 0.25) && style !== 'ambient') {
          put(d, 'kick', b * 16 + (fourFloor ? rv.pick([14, 15]) : rv.pick([7, 14, 15])), fourFloor ? 0.4 : 0.6);
        }
      }

      /* caisse claire et clap */
      const back = (step, vel) => {
        const s = b * 16 + step;
        if (style === 'house' || style === 'techno') put(d, 'clap', s, vel);
        else if (style === 'trap') { put(d, 'clap', s, vel); if (useClap) put(d, 'snare', s, vel * 0.7); }
        else { put(d, 'snare', s, vel); if (useClap && (style === 'electro' || style === 'synthwave')) put(d, 'clap', s, vel * 0.7); }
      };
      const hasBack = role < 2 || (role === 2 && style !== 'ambient' && b >= bars / 2) || (role === 3 && b >= bars / 2);
      if (hasBack && style !== 'ambient') {
        const soft = role === 2 ? 0.6 : role === 3 ? 0.75 : 1;
        if (style === 'trap') back(8, 0.92 * soft);
        else if (style === 'techno' && !useClap) back(12, 0.8 * soft);
        else { back(4, 0.86 * soft); back(12, 0.92 * soft); }
      }
      if (style === 'ambient' && role < 2 && rs.chance(0.4)) put(d, 'snare', b * 16 + 12, 0.3);

      /* notes fantômes */
      if (role < 2) {
        const ghosts = { funk: [[7, 0.8], [9, 0.7], [15, 0.55], [2, 0.2]], dnb: [[7, 0.75], [9, 0.55], [15, 0.4]], lofi: [[15, 0.35], [7, 0.2]], electro: [[15, 0.25], [9, 0.15]], house: [[15, 0.15]] }[style] || [];
        for (const [s, p] of ghosts) {
          if (rv.chance(p) && !d.snare[b * 16 + s]) put(d, 'snare', b * 16 + s, rv.range(0.18, 0.34));
        }
      }

      /* charlestons */
      const hatScale = role === 3 ? 0.75 : role === 2 ? 0.65 : 1;
      if (role === 2) {
        if (style === 'ambient') stamp(d, 'chh', b, hats.chh || '....-...........', 0.8);
        else stamp(d, 'chh', b, b < bars / 2 ? '..-...-...-...-.' : 'o.-.o.-.o.-.o.-.', 0.8);
      } else {
        if (hats.chh) stamp(d, 'chh', b, hats.chh, hatScale);
        if (hats.ohh && (role !== 3 || b >= bars / 2)) stamp(d, 'ohh', b, hats.ohh, hatScale * 0.82);
        if (hats.ride && role !== 3) stamp(d, 'ride', b, hats.ride, 0.7);
      }
      // nuances
      for (let i = b * 16; i < b * 16 + 16; i++) {
        if (d.chh[i]) put(d, 'chh', i, d.chh[i] + rv.range(-0.06, 0.06));
        if (d.ohh[i]) { d.chh[i] = 0; }
      }

      /* variation B : plus d'énergie */
      if (role === 1) {
        if (style === 'ambient') {
          put(d, 'ride', b * 16 + 8, 0.35);
          put(d, 'perc', b * 16 + 4, 0.3);
        } else if (style === 'trap' || style === 'lofi') {
          if (even) put(d, 'ohh', b * 16 + 14, 0.55);
          if (style === 'lofi') stamp(d, 'ride', b, 'o...-...o...-...', 0.6);
        } else if (hats.ohh || style === 'funk') {
          stamp(d, 'ride', b, style === 'funk' ? 'o.-.o.-.o.-.o.-.' : '..o...o...o...o.', 0.72);
        } else {
          stamp(d, 'ohh', b, '..o...o...o...o.', 0.85);
        }
        for (let i = b * 16; i < b * 16 + 16; i++) if (d.ohh[i]) d.chh[i] = 0;
      }

      /* percussions */
      if ((usePerc && role < 2) || (role === 1 && style !== 'trap') || (role === 2 && style === 'ambient')) {
        for (const s of euclid(percHits, percRot)) {
          if (role === 2 && !rv.chance(0.5)) continue;
          put(d, 'perc', b * 16 + s, rv.range(0.32, 0.62) * (style === 'ambient' ? 0.7 : 1));
        }
      }
    }

    /* roulements de charleston (trap), à l'intérieur de la grille */
    if (style === 'trap' && role < 2) {
      for (let b = 0; b < bars; b++) {
        const n = rv.int(role, 1 + role);
        for (let k = 0; k < n; k++) {
          const start = b * 16 + rv.pick([2, 6, 10, 12, 13]);
          const len = rv.pick([3, 3, 4]);
          const up = rv.chance(0.6);
          for (let i = 0; i < len && start + i < (b + 1) * 16; i++) {
            const t = i / (len - 1);
            put(d, 'chh', start + i, up ? 0.35 + 0.55 * t : 0.85 - 0.5 * t);
            d.ohh[start + i] = 0;
          }
        }
        if (b % 2 === 1 && rv.chance(0.5) && !d.chh[b * 16 + 14 + 1]) { put(d, 'ohh', b * 16 + 14, 0.6); d.chh[b * 16 + 14] = 0; }
      }
    }

    /* relance sur la dernière demi-mesure */
    const f = bars * 16 - 8;
    const clear = (v, from) => { for (let i = from; i < f + 8; i++) d[v][i] = 0; };
    if (bars >= 2 && role === 2 && style !== 'ambient') {
      // montée avant la reprise
      const start = bars * 16 - 16;
      for (let i = 0; i < 8; i += 2) put(d, 'snare', start + i, 0.3 + i * 0.03);
      for (let i = 8; i < 16; i++) put(d, 'snare', start + i, 0.42 + (i - 8) * 0.075);
    } else if (bars >= 2 && role < 2) {
      if (style === 'techno') {
        if (rv.chance(0.5)) clear('kick', f + 4);
        const t = rv.pick(['clap', 'snare', 'tom']);
        [2, 5, 6, 7].forEach((s, i) => put(d, t, f + s, 0.35 + i * 0.17));
      } else if (style === 'house') {
        if (rv.chance(0.4)) clear('kick', f + 4);
        rv.pick([[3, 6, 7], [5, 6, 7], [2, 5, 7]]).forEach((s, i) => put(d, 'snare', f + s, 0.4 + i * 0.2));
        put(d, 'ohh', f + 6, 0.8); d.chh[f + 6] = 0;
      } else if (style === 'dnb' || style === 'funk') {
        [[1, 0.35], [2, 0.6], [5, 0.3], [6, 0.7], [7, 0.55]].forEach(([s, v]) => { if (rv.chance(0.8)) put(d, 'snare', f + s, v); });
        if (rv.chance(0.5)) put(d, 'kick', f + 3, 0.7);
      } else if (style === 'trap') {
        for (let i = 2; i < 8; i++) { put(d, 'chh', f + i, 0.3 + i * 0.09); d.ohh[f + i] = 0; }
        if (rv.chance(0.4)) clear('kick', f);
      } else if (style === 'lofi') {
        put(d, 'snare', f + 6, 0.4); put(d, 'snare', f + 7, 0.3);
        if (rv.chance(0.5)) { put(d, 'ohh', f + 6, 0.5); d.chh[f + 6] = 0; }
      } else if (style === 'electro' || style === 'synthwave') {
        clear('chh', f + 4);
        const hi = [[0, 0.6], [2, 0.66], [3, 0.55], [4, 0.75], [5, 0.7], [6, 0.85], [7, 0.95]];
        for (const [s, v] of hi) if (style === 'synthwave' ? s >= 2 : rv.chance(0.65)) put(d, 'tom', f + s, v);
      } else if (style === 'ambient') {
        put(d, 'perc', f + 4, 0.35); put(d, 'perc', f + 6, 0.25);
      }
    }
    return d;
  }

  /* ---------- Accords ---------- */
  /* rythmes d'une mesure : [pas, durée, vélocité] */
  const COMP = {
    techno: [[[3, 2, 0.8], [10, 2, 0.65]], [[2, 1, 0.75], [6, 1, 0.55], [11, 2, 0.8]], [[6, 2, 0.75]], [[0, 2, 0.7], [3, 2, 0.85], [6, 2, 0.6]], [[14, 2, 0.8]]],
    house: [[[2, 2, 0.8], [6, 2, 0.7], [10, 2, 0.8], [14, 2, 0.7]], [[0, 2, 0.8], [3, 2, 0.7], [6, 3, 0.75], [11, 2, 0.65]], [[3, 2, 0.75], [6, 2, 0.6], [10, 3, 0.8], [14, 2, 0.6]], [[0, 3, 0.75], [7, 2, 0.65], [10, 2, 0.8]]],
    electro: [[[3, 1, 0.75], [6, 2, 0.6], [11, 1, 0.7]], [[0, 2, 0.7], [10, 2, 0.75]], [[2, 1, 0.65], [5, 1, 0.75], [8, 4, 0.55]], [[0, 16, 0.55]]],
    dnb: [[[0, 16, 0.65]], [[0, 10, 0.7], [10, 6, 0.55]], [[0, 6, 0.7], [7, 9, 0.6]]],
    trap: [[[0, 16, 0.65]], [[0, 8, 0.7], [8, 8, 0.55]], [[0, 6, 0.7], [6, 6, 0.55], [12, 4, 0.5]]],
    lofi: [[[0, 7, 0.7], [7, 3, 0.45], [10, 6, 0.6]], [[0, 9, 0.7], [10, 6, 0.55]], [[0, 6, 0.65], [6, 4, 0.5], [11, 5, 0.6]], [[0, 14, 0.68], [14, 2, 0.4]]],
    funk: [[[2, 1, 0.8], [4, 1, 0.55], [7, 1, 0.75], [10, 2, 0.7], [15, 1, 0.55]], [[3, 1, 0.8], [6, 1, 0.6], [10, 1, 0.75], [11, 1, 0.55], [14, 1, 0.6]], [[0, 2, 0.85], [7, 1, 0.55], [9, 1, 0.65], [12, 2, 0.7]]],
    ambient: [[[0, 16, 0.6]]],
    synthwave: [[[0, 16, 0.65]], [[0, 6, 0.75], [6, 6, 0.65], [12, 4, 0.7]], [[0, 3, 0.75], [3, 3, 0.65], [6, 4, 0.7], [10, 6, 0.6]]]
  };

  function chordRhythm(style, role, rs) {
    const a = rs.pick(COMP[style]);
    let alt = rs.pick(COMP[style]);
    const pad = [[0, 16, 0.55]];
    if (role === 2) return [pad, pad];
    if (role === 3) return [[[0, 16, 0.42]], [[0, 16, 0.42]]];
    if (role === 1) {
      // plus animé : la réponse ajoute une anticipation
      if (alt.length < a.length) alt = a;
      const busy = alt.map(e => e.slice());
      const last = busy[busy.length - 1];
      if (last[0] + last[1] <= 14) busy.push([14, 2, 0.6]);
      else if (last[1] > 4) { last[1] = 14 - last[0]; busy.push([14, 2, 0.55]); }
      return [a, busy];
    }
    return [a, rs.chance(0.6) ? a : alt];
  }

  function makeChords(ctx, style, role, bars, harmony, rs, size) {
    const out = new Array(64).fill(null);
    // section D des styles percussifs : pas d'accords
    if (role === 3 && (style === 'techno' || style === 'trap' || style === 'electro')) return out;
    const rhythm = chordRhythm(style, role, rs);
    const def = DEFS[style];
    let prev = null, prevDeg = -1, lastIdx = -1;
    for (let b = 0; b < bars; b++) {
      const r = rhythm[b % 2];
      const split = harmony[b * 2] !== harmony[b * 2 + 1];
      let events = r;
      if (split && r.length === 1 && r[0][1] === 16) events = [[0, 8, r[0][2]], [8, 8, r[0][2]]];
      for (let i = 0; i < events.length; i++) {
        const [s, len, v] = events[i];
        const deg = harmony[b * 2 + (s >= 8 ? 1 : 0)];
        const notes = deg === prevDeg && prev ? prev : voice(chordPcs(ctx, deg, size), prev, def.center);
        const next = i + 1 < events.length ? events[i + 1][0] : 16;
        const step = b * 16 + s;
        const dur = Math.min(len, next - s);
        // les nappes qui répètent le même accord sont liées sur deux mesures
        if ((style === 'ambient' || role === 2) && deg === prevDeg && s === 0 && lastIdx >= 0 && out[lastIdx].len === 16 && b % 2 === 1) {
          out[lastIdx].len = 16 + dur;
        } else {
          out[step] = { n: notes.slice(), v: round2(v), len: dur };
          lastIdx = step;
        }
        prev = notes; prevDeg = deg;
      }
    }
    return out;
  }

  /* ---------- Basse ---------- */
  /* [pas, durée, vélocité, rôle, glissé] ; r racine, o octave, 3 5 7 degrés, a approche */
  const BASS = {
    techno: [
      [[2, 2, 0.9, 'r'], [6, 2, 0.8, 'r'], [10, 2, 0.9, 'r'], [14, 2, 0.8, 'r']],
      [[2, 1, 0.9, 'r'], [3, 1, 0.6, 'r'], [6, 1, 0.85, 'r'], [7, 1, 0.55, 'o'], [10, 1, 0.9, 'r'], [11, 1, 0.6, 'r'], [14, 1, 0.85, '7'], [15, 1, 0.6, 'r']],
      [[1, 1, 0.55, 'r'], [2, 1, 0.9, 'r'], [3, 1, 0.65, 'r'], [5, 1, 0.55, 'r'], [6, 1, 0.9, 'r'], [7, 1, 0.65, 'r'], [9, 1, 0.55, 'r'], [10, 1, 0.9, 'r'], [11, 1, 0.65, '5'], [13, 1, 0.55, 'r'], [14, 1, 0.9, 'r'], [15, 1, 0.65, 'o']]
    ],
    house: [
      [[2, 2, 0.9, 'r'], [6, 2, 0.75, 'r'], [10, 2, 0.9, 'r'], [14, 2, 0.75, 'o']],
      [[2, 1, 0.9, 'r'], [3, 1, 0.6, 'o'], [6, 2, 0.8, 'r'], [11, 1, 0.75, '7'], [14, 2, 0.8, '5']],
      [[0, 2, 0.8, 'r'], [3, 2, 0.9, 'r'], [7, 1, 0.6, 'o'], [10, 2, 0.85, '5'], [14, 2, 0.7, '7']],
      [[2, 3, 0.9, 'r'], [7, 1, 0.6, 'r'], [10, 3, 0.85, 'r'], [15, 1, 0.65, 'a']]
    ],
    electro: [
      [[0, 2, 0.95, 'r'], [3, 1, 0.7, 'r'], [6, 1, 0.8, 'o'], [8, 2, 0.8, 'r'], [11, 1, 0.7, '7'], [14, 2, 0.8, '5']],
      [[0, 1, 0.95, 'r'], [2, 1, 0.6, 'r'], [3, 1, 0.8, 'o'], [7, 1, 0.7, '7'], [10, 1, 0.9, 'r'], [12, 1, 0.6, 'o'], [13, 1, 0.75, 'r', true]],
      [[0, 3, 0.9, 'r'], [6, 2, 0.75, 'r'], [10, 1, 0.85, 'o'], [11, 1, 0.65, '7'], [14, 1, 0.7, '3'], [15, 1, 0.7, 'a']]
    ],
    dnb: [
      [[0, 10, 0.9, 'r'], [10, 6, 0.85, 'r']],
      [[0, 6, 0.95, 'r'], [6, 4, 0.7, 'r'], [10, 3, 0.85, '7'], [13, 3, 0.75, '5', true]],
      [[0, 9, 0.9, 'r'], [10, 2, 0.8, 'o'], [12, 4, 0.75, '5', true]],
      [[0, 3, 0.95, 'r'], [3, 3, 0.6, 'r'], [10, 6, 0.85, 'r']]
    ],
    lofi: [
      [[0, 6, 0.85, 'r'], [7, 2, 0.5, 'r'], [10, 4, 0.75, '5'], [14, 2, 0.55, 'a']],
      [[0, 7, 0.85, 'r'], [10, 3, 0.7, 'r'], [13, 2, 0.5, '3']],
      [[0, 3, 0.85, 'r'], [6, 2, 0.6, '5'], [8, 2, 0.5, 'o'], [10, 5, 0.75, 'r']]
    ],
    funk: [
      [[0, 2, 0.95, 'r'], [3, 1, 0.7, 'o'], [6, 1, 0.6, 'r'], [7, 1, 0.75, '7'], [10, 1, 0.85, 'r'], [12, 1, 0.65, '5'], [14, 1, 0.7, 'o'], [15, 1, 0.6, 'a']],
      [[0, 1, 0.95, 'r'], [2, 1, 0.55, 'o'], [3, 2, 0.8, 'r'], [7, 1, 0.6, '5'], [8, 1, 0.7, '7'], [10, 2, 0.9, 'o'], [13, 1, 0.6, '5'], [14, 2, 0.75, '3']],
      [[0, 3, 0.95, 'r'], [4, 1, 0.6, 'r'], [6, 1, 0.75, 'o'], [9, 1, 0.65, '7'], [11, 1, 0.85, '5'], [13, 1, 0.55, '3'], [15, 1, 0.7, 'a']]
    ],
    ambient: [[[0, 16, 0.6, 'r']], [[0, 12, 0.65, 'r'], [12, 4, 0.45, '5', true]]],
    synthwave: [
      [[0, 2, 0.95, 'r'], [2, 2, 0.7, 'r'], [4, 2, 0.85, 'r'], [6, 2, 0.7, 'r'], [8, 2, 0.9, 'r'], [10, 2, 0.7, 'r'], [12, 2, 0.85, 'r'], [14, 2, 0.7, 'r']],
      [[0, 2, 0.9, 'r'], [2, 2, 0.7, 'o'], [4, 2, 0.85, 'r'], [6, 2, 0.7, 'o'], [8, 2, 0.9, 'r'], [10, 2, 0.7, 'o'], [12, 2, 0.85, 'r'], [14, 2, 0.7, 'o']],
      [[0, 2, 0.95, 'r'], [2, 1, 0.6, 'r'], [3, 1, 0.6, 'r'], [4, 2, 0.8, 'r'], [6, 2, 0.75, 'o'], [8, 2, 0.9, 'r'], [10, 1, 0.6, 'r'], [11, 1, 0.6, 'r'], [12, 2, 0.8, '5'], [14, 2, 0.7, '7']]
    ]
  };

  /* racine grave entre La0 (33, 55 Hz) et Sol#1 (44) au sens MIDI, audible sur petites enceintes ;
     la 808 de la trap descend jusqu'à Fa0 (29) */
  const bassRootNote = (ctx, deg) => {
    const low = ctx.low || 33;
    return low + mod(ctx.root + ctx.sc[deg] - low, 12);
  };

  function bassPitch(ctx, deg, kind, nextDeg, r) {
    let root = bassRootNote(ctx, deg);
    // les sauts d'octave restent sous Do2
    if (kind === 'o') return root + 12 <= 48 ? root + 12 : root;
    if (kind === 'a') {
      const target = bassRootNote(ctx, nextDeg);
      if (target === root) {
        const fifth = root + ctx.sc[mod(deg + 4, 7)] - ctx.sc[deg] + (mod(deg + 4, 7) < deg ? 12 : 0);
        return fifth > 48 ? fifth - 12 : fifth;
      }
      return clamp(target + (r.chance(0.65) ? -1 : 1), 28, 48);
    }
    if (kind === 'r') return root;
    const k = { 3: 2, 5: 4, 7: 6 }[kind];
    const n = root + mod(ctx.sc[mod(deg + k, 7)] - ctx.sc[deg], 12);
    return n > 48 ? n - 12 : n;
  }

  function makeBass(ctx, style, role, bars, harmony, kick, rs, rv) {
    const out = new Array(64).fill(null);
    if (role === 2 && (style === 'techno' || style === 'house' || style === 'electro' || style === 'trap')) return out;
    const tplA = rs.pick(BASS[style === 'trap' ? 'dnb' : style]);
    const tplB = rs.pick(BASS[style === 'trap' ? 'dnb' : style]);
    const put1 = (step, len, v, n, slide) => { out[step] = { n, v: round2(clamp(v, 0.1, 1)), len, slide: !!slide }; };

    for (let b = 0; b < bars; b++) {
      const deg = harmony[b * 2];
      const nextDeg = harmony[((b + 1) % bars) * 2];
      const base = b * 16;

      if (role === 2) { // nappe grave
        put1(base, 16, 0.5, bassRootNote(ctx, deg), false);
        continue;
      }
      let events;
      if (style === 'trap') {
        // la 808 suit la grosse caisse
        let steps = [];
        for (let i = 0; i < 16; i++) if (kick[base + i] >= 0.3) steps.push(i);
        if (!steps.length || steps[0] !== 0) steps.unshift(0);
        if (role === 3) steps = [0];
        events = steps.map((s, i) => {
          const end = i + 1 < steps.length ? steps[i + 1] : 16;
          let kind = 'r', slide = false;
          if (i > 0 && rv.chance(b % 2 ? 0.55 : 0.2)) { kind = rv.pick(['o', 'o', '5', '7']); slide = rv.chance(0.7); }
          return [s, end - s, i === 0 ? 0.95 : 0.8, kind, slide];
        });
      } else {
        events = (b % 2 === 1 && role === 1 ? tplB : tplA).map(e => e.slice());
        if (role === 3) events = events.filter((e, i) => i === 0 || (b >= bars / 2 && e[3] === 'r' && e[0] % 2 === 0));
        if (role === 1) {
          for (const e of events) if (e[3] === 'r' && e[0] % 4 === 2 && rv.chance(0.35)) e[3] = 'o';
        }
        // petite réponse en fin de phrase
        if (b === bars - 1 && role < 2 && bars > 1 && style !== 'ambient') {
          const last = events[events.length - 1];
          if (last[0] < 15) {
            last[1] = Math.min(last[1], 15 - last[0]);
            events.push([15, 1, 0.65, rv.pick(['a', 'o', '5']), false]);
          }
        }
      }

      // la mesure commence toujours sur la racine
      if (events.length) events[0][3] = 'r';
      for (let i = 0; i < events.length; i++) {
        let [s, len, v, kind, slide] = events[i];
        const half = harmony[b * 2 + (s >= 8 ? 1 : 0)];
        const next = i + 1 < events.length ? events[i + 1][0] : 16;
        // une grosse caisse longue garde sa place : la basse se retire sur le temps
        if (style === 'electro' && s > 0 && kick[base + s] > 0.5 && kind === 'r') v *= 0.8;
        len = Math.max(1, Math.min(len, next - s));
        // premier accord de la seconde moitié : on repart de la racine
        const changes = half !== deg && s >= 8 && (i === 0 || events[i - 1][0] < 8);
        if (changes) kind = 'r';
        put1(base + s, len, v + rv.range(-0.04, 0.04), bassPitch(ctx, half, kind, nextDeg, rv), slide);
      }
    }
    // le glissé relie la note précédente
    let prev = -1;
    for (let i = 0; i < 64; i++) {
      if (!out[i]) continue;
      if (out[i].slide) {
        if (prev >= 0 && i - (prev + out[prev].len) <= 2) out[prev].len = i - prev;
        else out[i].slide = false;
      }
      prev = i;
    }
    return out;
  }

  /* ---------- Mélodie ---------- */
  const CELLS = {
    techno: [[[0, 1], [3, 1], [6, 2]], [[2, 1], [5, 1], [8, 1], [11, 2]], [[10, 1], [11, 1], [14, 2]], [[0, 2], [7, 1], [10, 2]]],
    house: [[[0, 2], [3, 2], [6, 4]], [[2, 1], [3, 1], [6, 2], [10, 3]], [[0, 3], [10, 2], [14, 2]], [[4, 2], [7, 2], [10, 4]]],
    electro: [[[0, 1], [2, 1], [3, 2], [8, 3]], [[3, 1], [6, 1], [7, 1], [11, 3]], [[0, 2], [6, 2], [9, 1], [12, 2]]],
    dnb: [[[0, 6], [8, 6]], [[2, 4], [8, 2], [10, 6]], [[0, 3], [3, 3], [6, 8]]],
    trap: [[[0, 3], [3, 3], [6, 2], [8, 4], [12, 4]], [[0, 2], [4, 2], [7, 3], [10, 2], [14, 2]], [[0, 6], [6, 2], [8, 3], [11, 5]]],
    lofi: [[[2, 3], [6, 2], [8, 6]], [[4, 2], [7, 5]], [[0, 2], [3, 3], [10, 2], [12, 4]]],
    funk: [[[2, 1], [3, 1], [6, 2], [10, 1], [11, 2]], [[0, 1], [3, 1], [4, 2], [9, 1], [14, 1]], [[8, 1], [9, 1], [10, 2], [13, 1], [14, 2]]],
    ambient: [[[0, 8]], [[4, 12]], [[2, 6], [10, 6]]],
    synthwave: [[[0, 4], [4, 2], [6, 6], [12, 4]], [[0, 2], [2, 2], [4, 6], [10, 6]], [[0, 6], [6, 2], [8, 8]]]
  };

  function ladder(ctx, scaleName) {
    const sc = Zik.state.SCALES[scaleName] || ctx.sc;
    const out = [];
    for (let n = 60; n <= 84; n++) if (sc.includes(mod(n - ctx.root, 12))) out.push(n);
    return out;
  }
  function nearestIndex(notes, target, pcs) {
    let best = 0, d = Infinity;
    for (let i = 0; i < notes.length; i++) {
      if (pcs && !pcs.includes(mod(notes[i], 12))) continue;
      const x = Math.abs(notes[i] - target);
      if (x < d) { d = x; best = i; }
    }
    return best;
  }

  function makeLead(ctx, style, role, bars, harmony, rs, rv) {
    const out = new Array(64).fill(null);
    if (role === 3) return out;
    const def = DEFS[style];
    const notes = ladder(ctx, ctx.scale);
    const cellA = rs.pick(CELLS[style]);
    let cellB = rs.pick(CELLS[style]);
    if (cellB === cellA) cellB = CELLS[style][(CELLS[style].indexOf(cellA) + 1) % CELLS[style].length];
    const sparse = rs.chance(def.sparse);
    const contour = n => {
      const c = [0];
      for (let i = 1; i < n; i++) {
        let x = c[i - 1] + rs.weighted([[1, 3], [-1, 3], [2, 2], [-2, 2], [0, 1], [3, 0.5], [-3, 0.5]]);
        if (x > 4 || x < -4) x = c[i - 1] - (x - c[i - 1]); // la ligne reste ramassée
        c.push(x);
      }
      return c;
    };
    const conA = contour(cellA.length + 2), conB = contour(cellB.length + 2);
    const center = rs.int(68, 74);
    const extra = rs.chance(def.leadDensity);
    const startA = rs.pick([0, 1, 2]);
    let home = null; // hauteur de départ de la question, reprise par les autres mesures

    // forme question, reprise, contraste, réponse (AABA')
    for (let b = 0; b < bars; b++) {
      const isB = b === 2;
      const isEnd = b === bars - 1 && bars > 1;
      let cell = (isB ? cellB : cellA).map(e => e.slice());
      const con = isB ? conB : conA;
      if (sparse && role !== 1 && b % 2 === 0) continue;
      if (role === 2) {
        if (b % 2 === 0 && style !== 'ambient') continue;
        cell = cell.filter((e, i) => i === 0 || i === cell.length - 1);
        if (cell.length === 2) { cell[0][1] = cell[1][0] - cell[0][0]; cell[1][1] = 16 - cell[1][0]; }
      }
      if (style === 'ambient' && role === 0 && b === 1 && rs.chance(0.5)) continue;
      if (role < 2 && extra && b === 1 && cell[cell.length - 1][0] + cell[cell.length - 1][1] <= 14) cell.push([14, 2]);
      if (role === 1 && b % 2 === 1) {
        const last = cell[cell.length - 1];
        if (last[1] >= 4) { last[1] = 2; cell.push([last[0] + 2, 2]); }
      }
      if (isEnd && role < 2) {
        // la réponse se pose sur une note longue
        if (cell.length > 2) cell.pop();
        const last = cell[cell.length - 1];
        last[1] = Math.max(last[1], Math.min(6, 16 - last[0]));
      }
      const pcs0 = chordPcs(ctx, harmony[b * 2], '7').slice(0, 3);
      const lift = isB ? 3 : role === 1 && b === 3 ? 2 : 0;
      if (home === null) home = notes[nearestIndex(notes, center, [chordPcs(ctx, harmony[0], '7')[startA]])];
      const start = nearestIndex(notes, home + lift, pcs0);
      for (let i = 0; i < cell.length; i++) {
        const [s, len] = cell[i];
        const pcs = chordPcs(ctx, harmony[b * 2 + (s >= 8 ? 1 : 0)], '7');
        let idx = start + con[i % con.length];
        while (idx < 0) idx += 3;
        while (idx >= notes.length) idx -= 3;
        let n = notes[idx];
        const last = i === cell.length - 1;
        if (isEnd && last) n = notes[nearestIndex(notes, n, pcs.slice(0, 2))];
        else if (s % 4 === 0 || len >= 4) n = notes[nearestIndex(notes, n, pcs)];
        const next = i + 1 < cell.length ? cell[i + 1][0] : 16;
        const v = (s % 4 === 0 ? 0.85 : 0.68) + rv.range(-0.06, 0.06);
        out[b * 16 + s] = { n, v: round2(role === 2 ? v * 0.75 : v), len: Math.max(1, Math.min(len, next - s)) };
      }
    }
    return out;
  }

  /* ---------- Détails des pas : roulements et notes fantômes aléatoires ---------- */
  function drumMods(pat, style, role, bars, voices, r) {
    const St = Zik.steps, d = pat.drums;
    const set = (v, i, m) => { if (voices.includes(v) && d[v][i] > 0) St.set(pat, v, i, m); };
    for (let b = 0; b < bars; b++) {
      const base = b * 16;
      if (style === 'trap' && role < 2) {
        const hats = [];
        for (let i = 0; i < 16; i++) if (d.chh[base + i] > 0) hats.push(base + i);
        for (let k = r.int(1, 2); k > 0 && hats.length; k--) set('chh', r.pick(hats), { r: r.pick([2, 2, 3, 3, 4]), ra: r.pick([0, 0.5, -0.4]) });
      }
      if (style === 'dnb' && role < 2 && b % 2 === 1) {
        const i = base + r.pick([14, 15, 10]);
        if (d.snare[i] > 0 && d.snare[i] < 0.6) set('snare', i, { r: r.pick([2, 3]), ra: 0.4 });
        else set('chh', base + r.pick([6, 10, 14]), { r: 2 });
      }
      if (['funk', 'dnb', 'lofi'].includes(style)) {
        for (let i = base; i < base + 16; i++) if (d.snare[i] > 0 && d.snare[i] < 0.36 && !St.get(pat, 'snare', i) && r.chance(0.6)) set('snare', i, { p: r.pick([0.5, 0.65, 0.8]) });
      }
    }
  }

  /* ---------- Génération ---------- */
  const PARTS = ['kick', 'tops', 'bass', 'chords', 'lead'];
  const CHAINS = [[3, 0, 0, 1, 2, 1, 1, 3], [3, 3, 0, 0, 1, 1, 2, 0, 1, 1, 3], [3, 0, 1, 0, 1, 2, 0, 1, 1, 3], [3, 0, 0, 1, 2, 0, 1, 1, 3]];
  const ROOTS = [[9, 3], [7, 2], [5, 3], [4, 2], [2, 2], [0, 2], [11, 1], [6, 2], [8, 1], [3, 1], [10, 1], [1, 1]];

  /* Sons, tempo, mixage et effets d'un nouveau style */
  function applyStyle(p, style, rs) {
    const def = DEFS[style];
    const locks = p.locks;
    p.style = style;
    p.bpm = rs.int(def.bpm[0], def.bpm[1]);
    p.swing = round2(rs.range(def.swing[0], def.swing[1]));
    const root = rs.weighted(ROOTS), scale = rs.pick(def.scales);
    // une partie mélodique verrouillée impose sa tonalité
    if (!locks.bass && !locks.chords && !locks.lead) { p.root = root; p.scale = scale; }
    const kit = rs.weighted(def.kits);
    if (!locks.kick && !locks.tops) p.kit = kit;
    for (const t of Zik.state.TRACKS) {
      const choice = rs.pick(def[t]);
      if (locks[t]) continue;
      p.sound[t] = choice;
      const pr = Zik.state.preset(choice);
      // pour un instrument échantillonné, on garde des réglages neutres du même rôle
      const fallback = Zik.state.preset({ bass: 'pluck-deep', chords: 'clavier-doux', lead: 'carre-doux' }[t]);
      p.params[t] = Object.assign({}, (pr || fallback).p);
    }
    const blank = Zik.state.blank();
    for (const t of ['drums', 'bass', 'chords', 'lead']) {
      const lockedTrack = t === 'drums' ? locks.kick || locks.tops : locks[t];
      if (lockedTrack) continue;
      const keep = { mute: p.mix[t].mute, solo: p.mix[t].solo };
      p.mix[t] = Object.assign(blank.mix[t], def.mix[t], keep);
    }
    // Légère ouverture stéréo entre accords et mélodie
    const side = rs.chance(0.5) ? 1 : -1;
    if (!locks.chords) p.mix.chords.pan = round2(-0.12 * side);
    if (!locks.lead) p.mix.lead.pan = round2(0.16 * side);
    for (const v of Zik.state.VOICES) {
      if (v === 'kick' ? locks.kick : locks.tops) continue;
      const sample = p.voices[v].sample;
      p.voices[v] = Object.assign(blank.voices[v], { sample: null });
      if (sample && sample.startsWith('user:')) p.voices[v].sample = sample;
    }
    const tune = (v, o) => { if (!(v === 'kick' ? locks.kick : locks.tops)) Object.assign(p.voices[v], o); };
    tune('chh', { vol: 0.85, decay: style === 'trap' || style === 'electro' ? 0.6 : 0.85 });
    tune('ohh', { vol: 0.8, decay: style === 'house' || style === 'techno' ? 0.6 : 0.8 });
    tune('perc', { vol: 0.8 });
    tune('ride', { vol: 0.7 });
    // la 808 du synthé tient la basse : grosse caisse courte
    if (style === 'trap') tune('kick', { decay: 0.35 });
    if (style === 'lofi') { tune('snare', { tune: -1 }); tune('chh', { vol: 0.7, decay: 0.6 }); }
    if (style === 'ambient') { tune('kick', { vol: 0.8 }); tune('chh', { vol: 0.6 }); }
    p.fx = { ir: rs.pick(def.fx.ir), revTime: round2(rs.range(...def.fx.revTime)), dlyTime: rs.pick(def.fx.dly), dlyFb: round2(rs.range(...def.fx.fb)) };
    p.master = { vol: p.master.vol, drive: def.master.drive, glue: def.master.glue, dj: 0 };
  }

  /* Écrit les parties demandées dans un motif */
  function fillPattern(p, style, seed, slot, parts, explicitKick) {
    const def = DEFS[style];
    const pat = p.patterns[slot];
    const part = slot % 4;            // rôle du motif : E à H reprennent ceux de A à D
    const bars = pat.bars;
    const sub = name => makeRng(seed + '|' + style + '|' + name);
    const hname = harmonyScale(p.scale);
    const ctx = { root: p.root, scale: p.scale, sc: Zik.state.SCALES[hname], low: style === 'trap' ? 29 : 33 };

    /* harmonie : progression du morceau, ou celle des parties conservées */
    const rh = sub('harmony');
    const table = def.prog[hname] || GENERIC_PROG[hname];
    const usable = usableDegrees(ctx.sc);
    const prog = rh.pick(table).map(d => (usable.includes(d) ? d : 0));
    const size = rh.weighted(def.size);
    let harmony = [];
    for (let b = 0; b < bars; b++) harmony.push(prog[b % 4], prog[b % 4]);
    // pont : on tourne la grille pour créer une attente
    if (part === 2 && style !== 'techno') {
      const alt = prog.slice(2).concat(prog.slice(0, 2));
      harmony = harmony.map((_, i) => alt[(i >> 1) % 4]);
    }
    const kept = ['chords', 'bass', 'lead'].filter(k => !parts.includes(k));
    if (kept.length) harmony = analyzeHarmony(ctx, pat, kept, harmony) || harmony;

    if (parts.includes('kick') || parts.includes('tops')) {
      const role = part === 2 && explicitKick ? 0 : part;
      const d = makeDrums(style, part, bars, sub('drums'), sub('drums' + slot));
      if (parts.includes('kick')) pat.drums.kick = role === part ? d.kick : makeDrums(style, role, bars, sub('drums'), sub('drums' + role)).kick;
      if (parts.includes('tops')) for (const v of Zik.state.VOICES) if (v !== 'kick') pat.drums[v] = d[v];
    }
    /* une partie régénérée perd ses détails de pas */
    const redone = [...(parts.includes('kick') ? ['kick'] : []), ...(parts.includes('tops') ? Zik.state.VOICES.filter(v => v !== 'kick') : []),
      ...['bass', 'chords', 'lead'].filter(k => parts.includes(k))];
    if (pat.mods) for (const k of redone) delete pat.mods[k];
    if (parts.includes('tops')) drumMods(pat, style, part, bars, redone, sub('mods' + slot));
    const cut = arr => arr.map((e, i) => {
      if (!e || i >= bars * 16) return null;
      e.len = Math.min(e.len, bars * 16 - i);
      return e;
    });
    if (parts.includes('chords')) pat.chords = cut(makeChords(ctx, style, part, bars, harmony, sub('chords'), size));
    if (parts.includes('bass')) pat.bass = cut(makeBass(ctx, style, part, bars, harmony, pat.drums.kick, sub('bass'), sub('bass' + slot)));
    if (parts.includes('lead')) pat.lead = cut(makeLead(ctx, style, part, bars, harmony, sub('lead'), sub('lead' + slot)));
  }

  function generate(project, opts = {}) {
    const p = Zik.state.normalize(project);
    const style = DEFS[opts.style] ? opts.style : DEFS[p.style] ? p.style : 'house';
    const seed = String(opts.seed === undefined ? 1 : opts.seed);
    const slot = opts.slot >= 0 && opts.slot < p.patterns.length ? opts.slot | 0 : 0;
    const asked = Array.isArray(opts.parts) && opts.parts.length ? PARTS.filter(k => opts.parts.includes(k)) : PARTS;
    const partial = asked.length < PARTS.length;
    const parts = asked.filter(k => !p.locks[k]);
    const whole = !!opts.newStyle && !partial;
    const rs = makeRng(seed + '|' + style + '|style');

    if (whole) {
      applyStyle(p, style, rs);
      const def = DEFS[style];
      const shortA = def.bars2 && rs.chance(def.bars2);
      for (let s = 0; s < 4; s++) {
        const old = p.patterns[s];
        const locked = PARTS.some(k => p.locks[k]);
        const bars = locked ? old.bars : s === 0 && shortA ? 2 : 4;
        if (!locked) {
          p.patterns[s] = Zik.state.emptyPattern(bars); p.patterns[s].slices = old.slices;
          if (old.mods && old.mods.slices) p.patterns[s].mods.slices = old.mods.slices;
        }
        fillPattern(p, style, seed, s, parts, false);
      }
      const chain = rs.pick(CHAINS).slice();
      // un motif A court est joué deux fois plus souvent
      p.chain = shortA && p.patterns[0].bars === 2 ? chain.flatMap(s => (s === 0 ? [0, 0] : [s])) : chain;
    } else {
      fillPattern(p, style, seed, slot, parts, partial && asked.includes('kick'));
    }
    return p;
  }

  Zik.generator = { STYLES, generate };
})();
