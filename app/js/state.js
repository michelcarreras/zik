/* Zik : modèle de projet, préréglages, validation, historique, sauvegarde (lot D) */
(function () {
  'use strict';
  const Zik = (globalThis.Zik = globalThis.Zik || {});

  const VOICES = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
  const TRACKS = ['bass', 'chords', 'lead'];
  const MIX_TRACKS = ['drums', 'bass', 'chords', 'lead', 'slices'];
  /* Pistes en plus : seul le programme Windows en ajoute (natif/zik/web/pistes.js, qui remplit « ext »).
     Sur le site, « ext » reste vide : les listes ci-dessous ne bougent jamais et le format non plus.
     « live » : pistes mélodiques du morceau à l'écran ; « roles » : le rôle (bass, chords, lead) de chacune. */
  const ext = {};
  const voies = TRACKS.slice();
  const roles = { bass: 'bass', chords: 'chords', lead: 'lead' };
  const names = { drums: 'Batterie', bass: 'Basse', chords: 'Accords', lead: 'Mélodie', slices: 'Tranches' };
  const NOTE_NAMES = ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
  const SCALES = {
    minor: [0, 2, 3, 5, 7, 8, 10],
    major: [0, 2, 4, 5, 7, 9, 11],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    minorPent: [0, 3, 5, 7, 10]
  };
  const DLY_TIMES = ['1/8', '1/8d', '1/4', '1/16'];
  const WAVES = ['saw', 'pulse', 'tri', 'sine'];

  /* ---------- Paramètres de synthé : [min, max, défaut] ---------- */
  const PARAM_DEFS = {
    pw: [0.05, 0.95, 0.5], mix2: [0, 1, 0], oct2: [-2, 2, 0], det2: [-100, 100, 0],
    sub: [0, 1, 0], noise: [0, 1, 0], uni: [1, 7, 1], spread: [0, 50, 10], width: [0, 1, 0.5],
    cut: [18, 20000, 4000], res: [0, 1, 0.15], fenv: [-2, 7, 0],
    fa: [0, 10, 0.003], fd: [0, 10, 0.25], fs: [0, 1, 0.3], fr: [0, 10, 0.2],
    aa: [0, 10, 0.004], ad: [0, 10, 0.3], as: [0, 1, 0.8], ar: [0, 10, 0.15],
    key: [0, 1, 0.3], vcut: [0, 4, 0.5], drive: [0, 1, 0.1], glide: [0, 2, 0],
    lfoRate: [0, 40, 4], lfoCut: [0, 4, 0], lfoPitch: [0, 1200, 0],
    drift: [0, 1, 0.15], fm: [0, 1, 0], gain: [-36, 12, -8]
  };

  function fullParams(o) {
    const p = { osc1: 'saw', osc2: 'saw', mono: false };
    for (const k in PARAM_DEFS) p[k] = PARAM_DEFS[k][2];
    return Object.assign(p, o);
  }
  const preset = (role, id, name, o) => ({ id, name, role, p: fullParams(o) });

  const SYNTH_PRESETS = [
    /* Basses (mono) */
    preset('bass', 'sub-rond', 'Sub rond', { osc1: 'sine', osc2: 'tri', mix2: 0.18, cut: 900, res: 0.05, fenv: 0.6, fd: 0.2, fs: 0.2, aa: 0.004, ad: 0.3, as: 0.9, ar: 0.09, mono: true, drive: 0.18, drift: 0.04, vcut: 0.2, gain: -9 }),
    preset('bass', 'acide', 'Acide', { osc1: 'saw', cut: 340, res: 0.8, fenv: 3.4, fa: 0.002, fd: 0.19, fs: 0.04, fr: 0.1, aa: 0.002, ad: 0.25, as: 0.7, ar: 0.05, mono: true, glide: 0.06, vcut: 1.4, drive: 0.5, key: 0.4, gain: -7.5 }),
    preset('bass', 'reese', 'Reese large', { osc1: 'saw', osc2: 'saw', mix2: 0.5, det2: 18, sub: 0.2, uni: 3, spread: 22, width: 0.6, cut: 620, res: 0.2, fenv: 0.4, fd: 0.8, fs: 0.6, aa: 0.012, ad: 0.6, as: 0.95, ar: 0.14, mono: true, glide: 0.07, lfoRate: 0.35, lfoCut: 0.7, drive: 0.35, gain: -10 }),
    preset('bass', 'fm-house', 'FM house', { osc1: 'sine', osc2: 'sine', mix2: 0, oct2: 1, fm: 0.34, sub: 0.1, cut: 2400, res: 0.05, fenv: 1.2, fd: 0.14, fs: 0.1, aa: 0.002, ad: 0.28, as: 0.45, ar: 0.07, mono: true, vcut: 0.8, drive: 0.12, gain: -8 }),
    preset('bass', 'pluck-deep', 'Pluck deep', { osc1: 'saw', osc2: 'pulse', mix2: 0.35, pw: 0.35, oct2: 0, det2: 6, sub: 0.12, cut: 280, res: 0.22, fenv: 2.6, fd: 0.17, fs: 0.05, aa: 0.002, ad: 0.35, as: 0.4, ar: 0.09, mono: true, vcut: 0.9, drive: 0.2, gain: -3 }),
    preset('bass', 'carre-electro', 'Carré électro', { osc1: 'pulse', osc2: 'pulse', pw: 0.45, mix2: 0.25, oct2: -1, det2: 4, cut: 760, res: 0.35, fenv: 1.9, fd: 0.16, fs: 0.2, aa: 0.002, ad: 0.2, as: 0.7, ar: 0.05, mono: true, drive: 0.3, gain: -9 }),
    preset('bass', 'huit-cent-huit', '808 glissé', { osc1: 'sine', osc2: 'sine', mix2: 0, cut: 1800, res: 0, fenv: 0.8, fd: 0.07, fs: 0, aa: 0.002, ad: 1.6, as: 0.45, ar: 0.18, mono: true, glide: 0.09, drive: 0.42, drift: 0, vcut: 0.2, gain: -10.5 }),
    preset('bass', 'moteur', 'Moteur analogique', { osc1: 'saw', osc2: 'pulse', mix2: 0.45, pw: 0.3, det2: 7, sub: 0.12, cut: 520, res: 0.25, fenv: 2.2, fd: 0.22, fs: 0.25, aa: 0.003, ad: 0.25, as: 0.75, ar: 0.07, mono: true, vcut: 0.7, drive: 0.25, gain: -7 }),
    preset('bass', 'velours-grave', 'Basse velours', { osc1: 'tri', osc2: 'sine', mix2: 0.4, oct2: 0, det2: 5, cut: 650, res: 0.08, fenv: 1, fd: 0.3, fs: 0.15, aa: 0.008, ad: 0.6, as: 0.6, ar: 0.12, mono: true, drive: 0.14, drift: 0.2, gain: -6 }),

    /* Accords */
    preset('chords', 'nappe-chaude', 'Nappe chaude', { osc1: 'saw', osc2: 'pulse', mix2: 0.4, det2: 6, uni: 3, spread: 12, width: 0.85, cut: 1500, res: 0.1, fenv: 0.8, fa: 0.6, fd: 1.6, fs: 0.6, aa: 0.45, ad: 1.2, as: 0.85, ar: 1.1, lfoRate: 0.25, lfoCut: 0.25, drift: 0.3, gain: -15 }),
    preset('chords', 'stab-techno', 'Stab techno', { osc1: 'saw', osc2: 'saw', mix2: 0.5, det2: 9, uni: 2, spread: 10, width: 0.5, cut: 700, res: 0.35, fenv: 2.6, fd: 0.14, fs: 0.02, aa: 0.002, ad: 0.22, as: 0.1, ar: 0.12, vcut: 1, drive: 0.3, gain: -3 }),
    preset('chords', 'supersaw', 'Supersaw', { osc1: 'saw', osc2: 'saw', mix2: 0.5, oct2: 1, det2: 8, uni: 7, spread: 24, width: 1, cut: 5200, res: 0.08, fenv: 0.8, fd: 0.5, fs: 0.5, aa: 0.012, ad: 0.7, as: 0.75, ar: 0.35, gain: -15 }),
    preset('chords', 'orgue-house', 'Orgue house', { osc1: 'sine', osc2: 'sine', mix2: 0.45, oct2: 1, uni: 2, spread: 6, width: 0.7, sub: 0.25, fm: 0.08, cut: 5000, res: 0, aa: 0.003, ad: 0.3, as: 0.6, ar: 0.07, drive: 0.2, vcut: 0.3, gain: -14.5 }),
    preset('chords', 'cordes-analo', 'Cordes analogiques', { osc1: 'saw', osc2: 'saw', mix2: 0.45, oct2: 1, det2: 5, uni: 4, spread: 14, width: 0.9, cut: 3200, res: 0.05, fenv: 0.3, fa: 0.4, aa: 0.28, ad: 0.8, as: 0.9, ar: 0.7, lfoRate: 5, lfoPitch: 5, drift: 0.35, gain: -15 }),
    preset('chords', 'pluck-court', 'Pluck court', { osc1: 'saw', osc2: 'pulse', mix2: 0.4, pw: 0.3, det2: 6, uni: 2, spread: 9, width: 0.7, cut: 900, res: 0.2, fenv: 2.8, fd: 0.16, fs: 0, aa: 0.002, ad: 0.3, as: 0, ar: 0.2, vcut: 0.8, gain: -3 }),
    preset('chords', 'clavier-doux', 'Clavier doux', { osc1: 'tri', osc2: 'sine', mix2: 0.3, oct2: 1, uni: 2, spread: 7, width: 0.8, fm: 0.1, cut: 2600, res: 0.04, fenv: 1, fd: 0.7, fs: 0.2, aa: 0.004, ad: 1.4, as: 0.4, ar: 0.35, lfoRate: 4.5, lfoPitch: 4, drift: 0.3, gain: -11 }),
    preset('chords', 'clav-funk', 'Clav funk', { osc1: 'pulse', osc2: 'pulse', pw: 0.18, mix2: 0.35, oct2: 1, det2: 6, uni: 2, spread: 8, width: 0.7, cut: 1300, res: 0.3, fenv: 2.2, fd: 0.11, fs: 0.15, aa: 0.001, ad: 0.18, as: 0.25, ar: 0.05, vcut: 1.2, drive: 0.25, gain: -8.5 }),
    preset('chords', 'brume', 'Brume', { osc1: 'tri', osc2: 'saw', mix2: 0.25, det2: 9, noise: 0.03, uni: 3, spread: 16, width: 1, cut: 1100, res: 0.12, fenv: 1.2, fa: 2, fd: 3, fs: 0.5, aa: 1.2, ad: 2, as: 0.85, ar: 2.5, lfoRate: 0.12, lfoCut: 0.5, drift: 0.45, gain: -12 }),

    /* Mélodies */
    preset('lead', 'lead-glide', 'Lead mono glissé', { osc1: 'saw', osc2: 'pulse', mix2: 0.35, det2: 8, cut: 2400, res: 0.2, fenv: 1.2, fd: 0.35, fs: 0.4, aa: 0.006, ad: 0.3, as: 0.8, ar: 0.16, mono: true, glide: 0.08, lfoRate: 5.2, lfoPitch: 8, drive: 0.2, gain: -11 }),
    preset('lead', 'cloche-fm', 'Cloche FM', { osc1: 'sine', osc2: 'sine', mix2: 0, oct2: 2, det2: 3, fm: 0.28, cut: 9000, res: 0, aa: 0.002, ad: 1.1, as: 0, ar: 0.8, vcut: 0.6, drift: 0.05, gain: -11 }),
    preset('lead', 'pluck-trance', 'Pluck trance', { osc1: 'saw', osc2: 'saw', mix2: 0.5, oct2: 1, det2: 10, uni: 5, spread: 18, width: 0.9, cut: 1100, res: 0.2, fenv: 3, fd: 0.18, fs: 0.05, aa: 0.002, ad: 0.35, as: 0.1, ar: 0.25, vcut: 0.8, gain: -4.5 }),
    preset('lead', 'sifflet', 'Sifflet', { osc1: 'sine', osc2: 'tri', mix2: 0.15, noise: 0.02, cut: 6000, res: 0.1, aa: 0.04, ad: 0.3, as: 0.85, ar: 0.14, mono: true, glide: 0.06, lfoRate: 5.5, lfoPitch: 14, gain: -10 }),
    preset('lead', 'lead-acide', 'Lead acide', { osc1: 'pulse', osc2: 'saw', pw: 0.4, mix2: 0.3, cut: 800, res: 0.75, fenv: 3, fd: 0.22, fs: 0.15, aa: 0.002, ad: 0.3, as: 0.6, ar: 0.09, mono: true, glide: 0.05, vcut: 1.2, drive: 0.45, gain: -10 }),
    preset('lead', 'carre-doux', 'Carré doux', { osc1: 'pulse', osc2: 'tri', pw: 0.5, mix2: 0.35, oct2: -1, cut: 2200, res: 0.08, fenv: 0.6, fd: 0.4, fs: 0.4, aa: 0.012, ad: 0.5, as: 0.65, ar: 0.22, mono: true, lfoRate: 4.8, lfoPitch: 7, drift: 0.25, gain: -11.5 }),
    preset('lead', 'flute-douce', 'Flûte analogique', { osc1: 'tri', osc2: 'sine', mix2: 0.3, noise: 0.05, cut: 3000, res: 0.05, fenv: 0.5, fa: 0.08, aa: 0.07, ad: 0.4, as: 0.8, ar: 0.25, mono: true, glide: 0.04, lfoRate: 5, lfoPitch: 10, drift: 0.3, gain: -9.5 }),
    preset('lead', 'brillant-80', 'Brillant 80', { osc1: 'saw', osc2: 'pulse', mix2: 0.45, oct2: 1, pw: 0.25, det2: 7, uni: 3, spread: 14, width: 0.8, cut: 3800, res: 0.15, fenv: 1.4, fd: 0.4, fs: 0.45, aa: 0.006, ad: 0.5, as: 0.7, ar: 0.3, lfoRate: 5, lfoPitch: 6, gain: -13 }),
    preset('lead', 'goutte', 'Goutte', { osc1: 'tri', osc2: 'sine', mix2: 0.35, oct2: 2, fm: 0.12, cut: 1500, res: 0.35, fenv: 2.4, fd: 0.1, fs: 0, aa: 0.002, ad: 0.4, as: 0, ar: 0.3, vcut: 0.7, gain: -5 })
  ];

  const presetById = id => SYNTH_PRESETS.find(p => p.id === id) || null;
  const DEFAULT_SOUND = { bass: 'pluck-deep', chords: 'nappe-chaude', lead: 'lead-glide' };

  /* ---------- Détails des pas : chance, roulement, « une fois sur » ----------
     pattern.mods = { kick:{ "12":{p,r,ra,c} }, bass:{…} }. Clés = indices de pas ; seuls les
     écarts au comportement normal sont gardés. Roulement : batterie et tranches. */
  const MOD_KEYS = [...VOICES, ...TRACKS, 'slices'];
  const ROLLS = [...VOICES, 'slices'];
  function cleanMod(m, key) {
    if (!m || typeof m !== 'object') return null;
    const out = {};
    if (typeof m.p === 'number' && Number.isFinite(m.p) && m.p < 1) out.p = Math.max(0, Math.round(m.p * 100) / 100);
    if (ROLLS.includes(key) && typeof m.r === 'number' && Number.isFinite(m.r)) {
      const r = Math.min(8, Math.max(1, Math.round(m.r)));
      if (r > 1) {
        out.r = r;
        if (typeof m.ra === 'number' && Number.isFinite(m.ra) && Math.abs(m.ra) >= 0.005) out.ra = Math.round(Math.min(1, Math.max(-1, m.ra)) * 100) / 100;
      }
    }
    const c = typeof m.c === 'string' && /^([1-8]):([2-8])$/.exec(m.c);
    if (c && +c[1] <= +c[2]) out.c = m.c;
    return Object.keys(out).length ? out : null;
  }
  const hasStep = (pat, key, s) => (VOICES.includes(key) ? !!(pat.drums && pat.drums[key] && pat.drums[key][s] > 0) : !!(pat[key] && pat[key][s]));
  const getMod = (pat, key, s) => (pat && pat.mods && pat.mods[key] && pat.mods[key][s]) || null;
  function setMod(pat, key, s, m) {
    const c = cleanMod(m, key);
    if (!pat.mods) pat.mods = {};
    if (c) (pat.mods[key] || (pat.mods[key] = {}))[s] = c;
    else if (pat.mods[key]) {
      delete pat.mods[key][s];
      if (!Object.keys(pat.mods[key]).length) delete pat.mods[key];
    }
  }
  /* déplacer une note emporte ses détails */
  function moveMod(from, key, a, to, b) {
    const m = getMod(from, key, a);
    setMod(from, key, a, null);
    setMod(to || from, key, b, m);
  }
  /* un pas vidé perd ses détails */
  function pruneMods(p) {
    for (const pat of (p && p.patterns) || []) {
      if (!pat || !pat.mods) continue;
      for (const key of Object.keys(pat.mods)) for (const s of Object.keys(pat.mods[key])) if (!hasStep(pat, key, +s)) setMod(pat, key, +s, null);
    }
  }
  /* Tirage reproductible : ne dépend que du motif, de la piste, du pas et du nombre de passages */
  function draw(pi, key, step, loop) {
    let h = 2166136261;
    const text = pi + '|' + key + '|' + step + '|' + loop;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  /* Le pas joue-t-il à ce passage (le premier passage vaut 0) ? */
  function plays(pat, pi, key, step, loop) {
    const m = getMod(pat, key, step);
    if (!m) return true;
    if (m.c) {
      const [a, b] = m.c.split(':').map(Number);
      if (loop % b !== a - 1) return false;
    }
    return m.p == null || draw(pi, key, step, loop) < m.p;
  }
  /* Coups d'un pas : [{at (part du pas, 0..1), v}] ; ra > 0 monte, ra < 0 descend */
  function rollHits(m, vel) {
    const r = (m && m.r) || 1, ra = (m && m.ra) || 0, out = [];
    for (let k = 0; k < r; k++) {
      const x = r > 1 ? k / (r - 1) : 1;
      const f = ra > 0 ? 1 - ra * (1 - x) * 0.85 : 1 + ra * x * 0.85;
      out.push({ at: k / r, v: Math.round(Math.max(0.03, vel * f) * 1000) / 1000 });
    }
    return out;
  }
  function mods(src, pat) {
    const out = {}, s = obj(src);
    for (const key of MOD_KEYS) {
      const row = obj(own(s, key));
      for (let i = 0; i < 64; i++) {
        const m = cleanMod(own(row, i), key);
        if (m && hasStep(pat, key, i)) (out[key] || (out[key] = {}))[i] = m;
      }
    }
    return out;
  }
  Zik.steps = { KEYS: MOD_KEYS, ROLLS, clean: cleanMod, get: getMod, set: setMod, move: moveMod, prune: pruneMods, draw, plays, hits: rollHits };

  /* ---------- Motifs, morceau et automation ----------
     De 4 à 16 motifs (A à P), 256 blocs au plus dans le morceau. project.auto = { cible: [[mesure, valeur], …] } :
     la mesure (fractions permises) se compte depuis le début du morceau, 0 = première mesure. */
  const PAT_MIN = 4, PAT_MAX = 16, CHAIN_MAX = 256, BAR_MAX = CHAIN_MAX * 4, POINTS_MAX = 512;
  const LETTERS = 'ABCDEFGHIJKLMNOP';
  const AUTO_TARGETS = {
    dj: { name: 'Filtre DJ', min: -1, max: 1, mixer: p => p.master.dj },
    vol: { name: 'Volume général', min: 0, max: 1, mixer: p => p.master.vol }
  };
  for (const [t, label] of [['drums', 'Batterie'], ['bass', 'Basse'], ['chords', 'Accords'], ['lead', 'Mélodie'], ['slices', 'Tranches']]) {
    AUTO_TARGETS[t + '.cut'] = { name: label + ' : filtre', min: 0, max: 1, track: t, key: 'cut', mixer: p => p.mix[t].cut };
    AUTO_TARGETS[t + '.vol'] = { name: label + ' : volume', min: 0, max: 1, track: t, key: 'vol', mixer: p => p.mix[t].vol };
  }
  const barsOf = (p, pi) => (p.patterns[pi] && p.patterns[pi].bars) || 1;
  /* début de chaque bloc en mesures, puis la longueur totale en dernier */
  function barStarts(p) {
    const out = [0];
    for (const pi of p.chain) out.push(out[out.length - 1] + barsOf(p, pi));
    return out;
  }
  /* valeur d'une courbe (triée) à la mesure x ; before : limite juste avant x, pour les sauts */
  function valueAt(points, x, before) {
    const n = points.length;
    let i = 0;
    while (i < n && (before ? points[i][0] < x : points[i][0] <= x)) i++;
    if (i === 0) return points[0][1];
    if (i === n) return points[n - 1][1];
    const a = points[i - 1], b = points[i];
    return b[0] === a[0] ? b[1] : a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
  }
  function cleanPoints(list, t) {
    const out = [];
    for (const e of Array.isArray(list) ? list.slice(0, POINTS_MAX) : []) {
      if (!Array.isArray(e) || !Number.isFinite(e[0]) || !Number.isFinite(e[1])) continue;
      out.push([Math.round(Math.min(BAR_MAX, Math.max(0, e[0])) * 1e4) / 1e4, Math.round(Math.min(t.max, Math.max(t.min, e[1])) * 1e4) / 1e4]);
    }
    return out.sort((a, b) => a[0] - b[0]);        // tri stable : deux points au même endroit font un saut
  }
  /* remplace la courbe d'une cible ; une courbe vide disparaît (retour à la console) */
  function setLane(p, key, points) {
    const list = cleanPoints(points, AUTO_TARGETS[key]);
    if (!p.auto) p.auto = {};
    if (list.length) p.auto[key] = list; else delete p.auto[key];
  }
  /* ---- Les courbes suivent les blocs ----
     Le format reste en mesures absolues : on découpe chaque courbe par bloc, puis on la recompose dans le nouvel ordre. */
  /* écart d'un point b à la droite a-c */
  const gap = (a, b, c) => Math.abs(b[1] - (c[0] === a[0] ? a[1] : a[1] + (c[1] - a[1]) * (b[0] - a[0]) / (c[0] - a[0])));
  /* retire les points inutiles posés sur un bord de bloc (ceux de la découpe) ; l'intérieur des blocs n'est pas touché */
  function simplify(pts, edges) {
    const edge = q => edges.has(q[0]);
    for (let i = pts.length - 2; i >= 0; i--) {
      const a = pts[i], b = pts[i + 1];
      // au même endroit : seuls comptent le premier et le dernier (au tout début, le dernier)
      if (a[0] === b[0] && edge(a) && (a[0] === 0 || Math.abs(a[1] - b[1]) <= 1e-4)) pts.splice(i, 1);
      else if (i && a[0] === b[0] && edge(a) && pts[i - 1][0] === a[0]) pts.splice(i, 1);
    }
    for (let i = 1; i < pts.length - 1;) {
      if (edge(pts[i]) && gap(pts[i - 1], pts[i], pts[i + 1]) <= 2e-4) { pts.splice(i, 1); i = Math.max(1, i - 1); }
      else i++;
    }
    // valeur tenue avant le premier point et après le dernier ; il reste toujours au moins un point
    while (pts.length > 1 && edge(pts[pts.length - 1]) && Math.abs(pts[pts.length - 1][1] - pts[pts.length - 2][1]) <= 1e-4) pts.pop();
    while (pts.length > 1 && edge(pts[0]) && Math.abs(pts[0][1] - pts[1][1]) <= 1e-4) pts.shift();
    return pts;
  }
  /* au-delà de la limite : on retire les points qui changent le moins la courbe */
  function thin(pts, max = POINTS_MAX) {
    while (pts.length > max) {
      let best = 1, min = Infinity;
      for (let i = 1; i < pts.length - 1; i++) { const g = gap(pts[i - 1], pts[i], pts[i + 1]); if (g < min) { min = g; best = i; } }
      pts.splice(best, 1);
    }
    return pts;
  }
  /* ---- Gestes « En direct » enregistrés dans le morceau ----
     project.gestes (absent tant qu'il n'y en a pas) = [{ n: effet, at: mesure, len: mesures, pts? }], trié par début.
     pts (filtre seulement) = [[mesure depuis le début du bloc, valeur -1..1], …]. Deux blocs d'une même ligne ne se
     chevauchent jamais ; les deux rolls partagent la même (un seul roll à la fois). */
  const GESTES = { roll2: 'Roll 1/8', roll4: 'Roll 1/16', rev: 'Réverbe', dly: 'Délai', low: 'Sans grave',
    stop: 'Arrêt de bande', chop: 'Hachoir', crush: 'Écrasé', dj: 'Filtre' };
  const GESTES_MAX = 512, GESTE_PTS = 256, GESTE_PTS_ALL = 4096, GESTE_MIN = 1 / 64;
  const laneOf = n => (n === 'roll4' ? 'roll2' : n);
  const r4 = v => Math.round(v * 1e4) / 1e4;
  function cleanGeste(g) {
    if (!isObj(g) || typeof g.n !== 'string' || !Object.keys(GESTES).includes(g.n) || !Number.isFinite(g.at) || !Number.isFinite(g.len)) return null;
    const at = r4(Math.min(BAR_MAX, Math.max(0, g.at))), len = r4(Math.min(BAR_MAX - at, g.len));
    if (!(len >= 0.001)) return null;
    const out = { n: g.n, at, len };
    if (g.n === 'dj') {
      const pts = [];
      for (const e of Array.isArray(g.pts) ? g.pts.slice(0, GESTE_PTS * 4) : []) {
        if (Array.isArray(e) && Number.isFinite(e[0]) && Number.isFinite(e[1])) pts.push([r4(Math.min(len, Math.max(0, e[0]))), r4(Math.min(1, Math.max(-1, e[1])))]);
      }
      if (!pts.length) return null;
      out.pts = thin(pts.sort((a, b) => a[0] - b[0]), GESTE_PTS);
    }
    return out;
  }
  /* portion [de, à] (mesures absolues) d'un bloc ; la courbe est recoupée avec */
  function cutGeste(g, from, to) {
    from = Math.max(from, g.at); to = Math.min(to, g.at + g.len);
    if (to - from < 0.001) return null;
    const out = { n: g.n, at: r4(from), len: r4(to - from) };
    if (g.pts) {
      const a = from - g.at, b = to - g.at;
      out.pts = [[0, r4(valueAt(g.pts, a))], ...g.pts.filter(q => q[0] > a && q[0] < b).map(q => [r4(q[0] - a), q[1]]), [out.len, r4(valueAt(g.pts, b, true))]];
    }
    return out;
  }
  const byStart = (a, b) => a.at - b.at || (a.n < b.n ? -1 : a.n > b.n ? 1 : 0);
  /* liste propre : au plus GESTES_MAX blocs, triée, sans chevauchement sur une ligne (le bloc qui commence après l'emporte) */
  function tidyGestes(list) {
    const all = [];
    for (const g of Array.isArray(list) ? list.slice(0, GESTES_MAX) : []) { const c = cleanGeste(g); if (c) all.push(c); }
    all.sort(byStart);
    const out = [], last = {};
    let points = 0;
    for (const g of all) {
      const k = laneOf(g.n), prev = last[k];
      if (prev != null && out[prev].at + out[prev].len > g.at + 1e-4) {
        const old = out[prev], head = cutGeste(old, old.at, g.at);
        out[prev] = head;
      }
      if (g.pts && (points += g.pts.length) > GESTE_PTS_ALL) continue;
      last[k] = out.push(g) - 1;
    }
    return out.filter(Boolean);
  }
  function setGestes(p, list) {
    const out = tidyGestes(list);
    if (out.length) p.gestes = out; else delete p.gestes;
  }
  /* pose un bloc : il remplace, sur sa durée seulement, ce que sa ligne contenait */
  function putGeste(list, g) {
    const out = [];
    for (const o of list) {
      if (laneOf(o.n) !== laneOf(g.n) || o.at + o.len <= g.at || o.at >= g.at + g.len) { out.push(o); continue; }
      const head = cutGeste(o, o.at, g.at), tail = cutGeste(o, g.at + g.len, o.at + o.len);
      if (head) out.push(head);
      if (tail) out.push(tail);
    }
    out.push(g);
    return out;
  }
  /* un geste joué : at peut dépasser la fin (morceau qui tourne en boucle), il est alors replié */
  function addGeste(p, g) {
    const total = barStarts(p).pop();
    let at = g.at, len = Math.min(g.len, total);
    if (!(len >= 0.001)) return;
    const src = { n: g.n, at, len, pts: g.pts };
    let list = p.gestes || [];
    while (len >= 0.001) {
      const x = ((at % total) + total) % total, n = Math.min(len, total - x);
      const part = cutGeste(src, at, at + n);
      if (part) { part.at = r4(x); list = putGeste(list, part); }
      at += n; len -= n;
    }
    /* rejoué sur un bloc du même effet ou bout à bout : un seul bloc (le filtre garde ses prises) */
    const last = {}, joined = [];
    for (const o of list.slice().sort(byStart)) {
      const prev = last[o.n];
      if (!o.pts && prev && o.at <= prev.at + prev.len + 1e-3) prev.len = r4(Math.max(prev.len, o.at + o.len - prev.at));
      else joined.push(last[o.n] = Object.assign({}, o));
    }
    setGestes(p, joined);
  }
  /* déplace ou retaille le bloc i (sa courbe est étirée) ; renvoie son nouvel indice */
  function moveGeste(p, i, at, len) {
    const list = (p.gestes || []).slice(), g = list[i];
    if (!g) return -1;
    const total = barStarts(p).pop();
    len = Math.max(GESTE_MIN, Math.min(total, len));
    at = Math.max(0, Math.min(total - len, at));
    const next = { n: g.n, at: r4(at), len: r4(len) };
    if (g.pts) next.pts = g.pts.map(q => [r4(q[0] * len / g.len), q[1]]);
    list.splice(i, 1);
    setGestes(p, putGeste(list, next));
    return (p.gestes || []).findIndex(o => o.n === next.n && o.at === next.at);
  }
  /* effets actifs à la mesure x : { effet: bloc } (avant : juste avant x, pour la fin d'un bloc) */
  function gestesAt(p, x, before) {
    const out = {};
    for (const g of p.gestes || []) {
      const end = g.at + g.len;
      if (before ? g.at < x - 1e-6 && end >= x - 1e-6 : g.at <= x + 1e-6 && end > x + 1e-6) out[g.n] = g;
    }
    return out;
  }
  /* les gestes suivent les blocs du morceau, comme les courbes */
  function remapGestes(p, starts, blocks) {
    const out = [];
    let x = 0;
    const open = new Map();                       // geste d'origine -> dernier morceau posé, pour recoller ce que la découpe a séparé
    for (const { from, bars } of blocks) {
      if (from != null) {
        const s0 = starts[from], s1 = starts[from + 1], k = bars / (s1 - s0);
        for (const g of p.gestes || []) {
          const c = cutGeste(g, s0, s1);
          if (!c) continue;
          const part = { n: c.n, at: r4(x + (c.at - s0) * k), len: r4(c.len * k) };
          if (c.pts) part.pts = c.pts.map(q => [r4(q[0] * k), q[1]]);
          const prev = open.get(g);
          if (prev && Math.abs(prev.at + prev.len - part.at) < 1e-3) {
            if (prev.pts) prev.pts.push(...part.pts.map(q => [r4(q[0] + prev.len), q[1]]));
            prev.len = r4(prev.len + part.len);
          } else { out.push(part); open.set(g, part); }
        }
      }
      x += bars;
    }
    return tidyGestes(out);
  }
  /* Fonction pure. starts : débuts des anciens blocs (barStarts) ; blocks : les nouveaux, { from, bars },
     from = ancien bloc repris (sa portion est étirée à « bars » mesures) ou null (bloc neuf, à la valeur de la console).
     Renvoie { auto, over } ; over : une courbe dépasse la limite de points (non réduite). */
  function remapAuto(p, starts, blocks) {
    const auto = {};
    let over = false;
    for (const key in p.auto || {}) {
      const points = p.auto[key], t = AUTO_TARGETS[key];
      if (!t || !points.length) continue;
      const out = [], edges = new Set([0]);
      let x = 0;
      for (const { from, bars } of blocks) {
        const end = x + bars;
        if (from == null) out.push([x, r4(t.mixer(p))], [end, r4(t.mixer(p))]);
        else {
          const s0 = starts[from], s1 = starts[from + 1], k = bars / (s1 - s0);
          out.push([x, r4(valueAt(points, s0))]);
          for (const q of points) if (q[0] > s0 && q[0] < s1) out.push([r4(x + (q[0] - s0) * k), q[1]]);
          out.push([end, r4(valueAt(points, s1, true))]);
        }
        edges.add(end);
        x = end;
      }
      auto[key] = simplify(out, edges);
      if (auto[key].length > POINTS_MAX) over = true;
    }
    return { auto, over };
  }
  /* nouvel ordre du morceau : from[i] = ancien bloc devenu le bloc i, ou null pour un bloc neuf */
  function planChain(p, chain, from) {
    return remapAuto(p, barStarts(p), chain.map((pi, i) => ({ from: from[i], bars: barsOf(p, pi) })));
  }
  function setChain(p, chain, from) {
    const { auto } = planChain(p, chain, from);
    for (const key in auto) p.auto[key] = thin(auto[key]);
    if (p.gestes) setGestes(p, remapGestes(p, barStarts(p), chain.map((pi, i) => ({ from: from[i], bars: barsOf(p, pi) }))));
    p.chain = chain;
  }
  /* un motif a changé de longueur (même ordre) : ses portions de courbe s'étirent avec lui */
  function followLengths(before, next) {
    const a = barStarts(before), b = barStarts(next);
    if (a.length !== b.length || a.every((v, i) => v === b[i])) return;
    if (String(before.chain) !== String(next.chain)) return;
    const blocks = next.chain.map((pi, i) => ({ from: i, bars: barsOf(next, pi) }));
    if (next.gestes && JSON.stringify(before.gestes) === JSON.stringify(next.gestes)) setGestes(next, remapGestes(next, a, blocks));
    if (JSON.stringify(before.auto) !== JSON.stringify(next.auto)) return;
    const { auto } = remapAuto(next, a, blocks);
    for (const key in auto) next.auto[key] = thin(auto[key]);
  }
  /* « Montée de filtre » : passe-haut qui monte sur [de, à], puis s'ouvre d'un coup */
  function riser(p, from, to) {
    const old = (p.auto && p.auto.dj) || [];
    const base = old.length ? valueAt(old, from, true) : 0, after = old.length ? valueAt(old, to) : 0;
    setLane(p, 'dj', [...old.filter(x => x[0] < from), [from, Math.max(0, base)], [to, 0.75], [to, after], ...old.filter(x => x[0] > to)]);
  }
  /* « Fondu de sortie » : le volume général descend à zéro sur [de, à] ; il revient ensuite si le morceau continue */
  function fadeOut(p, from, to) {
    const old = (p.auto && p.auto.vol) || [];
    const base = old.length ? valueAt(old, from, true) : p.master.vol, after = old.length ? valueAt(old, to) : p.master.vol;
    const total = barStarts(p).pop();
    setLane(p, 'vol', [...old.filter(x => x[0] < from), [from, base], [to, 0], ...(to < total - 1e-6 ? [[to, after]] : []), ...old.filter(x => x[0] > to)]);
  }
  /* ajoute un motif (vide, ou copie de « from ») à la fin ; renvoie son indice, ou -1 */
  function addPattern(p, from, bars) {
    if (p.patterns.length >= PAT_MAX) return -1;
    let pat;
    if (from != null) {
      pat = structuredClone(p.patterns[from]);
      delete pat.hand; delete pat.name;
    } else pat = emptyPattern(bars || 4);
    p.patterns.push(pat);
    return p.patterns.length - 1;
  }
  const patternUses = (p, i) => p.chain.filter(x => x === i).length;
  /* retire un motif (jamais sous 4) et recale les indices du morceau */
  function removePattern(p, i) {
    if (p.patterns.length <= PAT_MIN || !p.patterns[i]) return false;
    const from = [];
    p.chain.forEach((x, k) => { if (x !== i) from.push(k); });
    const chain = from.map(k => p.chain[k]);
    if (!chain.length) { chain.push(i === 0 ? 1 : 0); from.push(null); }
    setChain(p, chain, from);                       // avant de retirer le motif : les anciennes longueurs comptent
    p.patterns.splice(i, 1);
    p.chain = chain.map(x => (x > i ? x - 1 : x));
    return true;
  }
  Zik.song = { PAT_MIN, PAT_MAX, CHAIN_MAX, LETTERS, TARGETS: AUTO_TARGETS, barStarts, valueAt, setLane, riser, fadeOut, addPattern, removePattern, patternUses, remapAuto, planChain, setChain,
    GESTES, GESTES_MAX, laneOf, setGestes, addGeste, moveGeste, gestesAt };

  /* ---------- Projet vide ---------- */
  function emptyPattern(bars = 4) {
    const drums = {};
    for (const v of VOICES) drums[v] = new Array(64).fill(0);
    return { bars, drums, bass: new Array(64).fill(null), chords: new Array(64).fill(null), lead: new Array(64).fill(null), slices: new Array(64).fill(null), mods: {} };
  }
  const defaultMix = () => ({ vol: 0.8, pan: 0, mute: false, solo: false, rev: 0, dly: 0, duck: 0, cut: 1, drive: 0 });

  function blank() {
    const voices = {}, mix = {}, params = {};
    for (const v of VOICES) voices[v] = { vol: 1, tune: 0, decay: 1, mute: false, sample: null };
    for (const t of MIX_TRACKS) mix[t] = defaultMix();
    for (const t of TRACKS) params[t] = Object.assign({}, presetById(DEFAULT_SOUND[t]).p);
    return {
      v: 1, name: 'Nouveau morceau', style: 'house', bpm: 122, swing: 0.1, root: 9, scale: 'minor', kit: 'neuf',
      patterns: [emptyPattern(), emptyPattern(), emptyPattern(), emptyPattern()],
      chain: [0],
      auto: {},
      sound: Object.assign({}, DEFAULT_SOUND),
      params, mix, voices,
      fx: { ir: 'plaque', revTime: 0.45, dlyTime: '1/8d', dlyFb: 0.35 },
      master: { vol: 0.8, drive: 0.12, glue: 0.35, dj: 0 },
      locks: { kick: false, tops: false, bass: false, chords: false, lead: false },
      patches: [],
      slicer: { sample: null, points: [], gate: true, tune: 0, decay: 1, rev: [], stretch: null, mode: 'perc', pitch: 0 },
      code: '',
      strudel: ''
    };
  }

  /* ---------- Validation (fichiers non fiables) ---------- */
  const isObj = o => o !== null && typeof o === 'object' && !Array.isArray(o);
  const obj = o => (isObj(o) ? o : {});
  const arr = a => (Array.isArray(a) ? a : []);
  const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  function num(x, min, max, def) {
    return typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : def;
  }
  const int = (x, min, max, def) => Math.round(num(x, min, max, def));
  const bool = (x, def) => (typeof x === 'boolean' ? x : def);
  const oneOf = (x, list, def) => (list.includes(x) ? x : def);
  const str = (x, max, def) => (typeof x === 'string' ? x.slice(0, max) : def);
  const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
  /* jamais un nom hérité d'Object (toString, valueOf…) : il serait trouvé dans n'importe quelle table */
  const BAD_KEYS = Object.getOwnPropertyNames(Object.prototype).concat('prototype');
  const id = (x, def) => (typeof x === 'string' && ID_RE.test(x) && !BAD_KEYS.includes(x) ? x : def);

  function ref(x) {
    if (typeof x !== 'string' || x.length > 220) return null;
    if (/^user:[A-Za-z0-9_-]{1,64}$/.test(x)) return x;
    if (x.startsWith('file:')) {
      const p = x.slice(5);
      // chemin relatif simple, sans remontée ni schéma
      if (/^[A-Za-z0-9_\-. /]{1,200}$/.test(p) && !p.startsWith('/') && !p.includes('..') && !p.includes('//')) return x;
    }
    return null;
  }
  function soundId(x, def) {
    if (typeof x !== 'string') return def;
    const m = /^(smp:|user:|mod:)?([A-Za-z0-9_-]{1,64})$/.exec(x);
    return m && !BAD_KEYS.includes(m[2]) ? x : def;
  }

  function note(e, kind) {
    if (!isObj(e)) return null;
    const v = num(e.v, 0, 1, 0.8), len = int(e.len, 1, 64, 1);
    if (kind === 'chords') {
      const n = [...new Set(arr(e.n).slice(0, 16).filter(x => Number.isFinite(x)).map(x => int(x, 12, 120, 60)))].sort((a, b) => a - b).slice(0, 8);
      return n.length ? { n, v, len } : null;
    }
    if (kind === 'slices') return Number.isFinite(e.s) ? { s: int(e.s, 0, 127, 0), v, len } : null;
    if (!Number.isFinite(e.n)) return null;
    const out = { n: int(e.n, 12, 120, 48), v, len };
    if (kind === 'bass') out.slide = bool(e.slide, false);
    return out;
  }

  function pattern(src) {
    const s = obj(src), p = emptyPattern(oneOf(s.bars, [1, 2, 4], 4)), d = obj(s.drums);
    for (const v of VOICES) { const a = arr(d[v]); for (let i = 0; i < 64; i++) p.drums[v][i] = num(a[i], 0, 1, 0); }
    for (const k of ['bass', 'chords', 'lead', 'slices']) { const a = arr(s[k]); for (let i = 0; i < 64; i++) p[k][i] = note(a[i], k); }
    p.mods = mods(s.mods, p);
    if (s.hand === true) p.hand = true;            // motif retouché à la main
    if (typeof s.name === 'string' && s.name.trim()) p.name = s.name.trim().slice(0, 24);
    return p;
  }

  function synthParams(src, base) {
    const s = obj(src), out = {};
    out.osc1 = oneOf(s.osc1, WAVES, base.osc1);
    out.osc2 = oneOf(s.osc2, WAVES, base.osc2);
    out.mono = bool(s.mono, base.mono);
    for (const k in PARAM_DEFS) {
      const d = PARAM_DEFS[k];
      out[k] = num(s[k], d[0], d[1], base[k]);
    }
    out.uni = Math.round(out.uni);
    out.oct2 = Math.round(out.oct2);
    return out;
  }

  function moduleParams(src) {
    const out = {};
    for (const k of Object.keys(obj(src)).slice(0, 64)) {
      if (id(k, null) === null) continue;
      const x = src[k];
      if (typeof x === 'number') { if (Number.isFinite(x)) out[k] = num(x, -1e6, 1e6, 0); }
      else if (typeof x === 'boolean') out[k] = x;
      else if (typeof x === 'string') out[k] = x.slice(0, 64);
      else if (Array.isArray(x)) out[k] = x.slice(0, 64).map(y => (typeof y === 'boolean' ? y : num(y, -1e6, 1e6, 0)));
    }
    return out;
  }

  function patches(src) {
    const out = [], seen = new Set();
    for (const e of arr(src).slice(0, 32)) {
      const o = obj(e), pid = id(o.id, null);
      if (!pid || seen.has(pid)) continue;
      seen.add(pid);
      const pa = obj(o.patch);
      const modules = [];
      for (const m of arr(pa.modules).slice(0, 64)) {
        const mid = id(obj(m).id, null), type = id(obj(m).type, null);
        if (mid && type) modules.push({ id: mid, type, x: num(m.x, -1e4, 1e4, 0), y: num(m.y, -1e4, 1e4, 0), params: moduleParams(m.params) });
      }
      const end = a => (Array.isArray(a) && id(a[0], null) && id(a[1], null) ? [a[0], a[1]] : null);
      const cables = [];
      for (const c of arr(pa.cables).slice(0, 128)) {
        const from = end(obj(c).from), to = end(obj(c).to);
        if (from && to) cables.push({ from, to });
      }
      out.push({ id: pid, name: str(o.name, 60, 'Patch'), patch: { modules, cables } });
    }
    return out;
  }

  /* VST choisis dans le programme Windows : { slot: { uid, nom, etat } }. « etat » est l'empreinte des
     réglages gardés à part. Jamais de chemin : un fichier reçu ne doit pas pouvoir désigner un programme. */
  const VST_SLOTS = ['bass', 'chords', 'lead', 'fx:drums', 'fx:bass', 'fx:chords', 'fx:lead', 'fx:master'];
  function vstSlots(src) {
    const out = {};
    for (const k of VST_SLOTS) {
      const s = obj(own(obj(src), k));
      if (typeof s.uid !== 'string' || !/^[A-Za-z0-9{}-]{1,64}$/.test(s.uid)) continue;
      out[k] = { uid: s.uid, nom: str(s.nom, 80, 'VST') };
      if (typeof s.etat === 'string' && /^[0-9a-f]{64}$/.test(s.etat)) out[k].etat = s.etat;
    }
    return out;
  }

  /* Reconstruit un projet propre champ par champ ; tout le reste est ignoré */
  function normalize(src) {
    const s = obj(src), d = blank(), out = blank();
    out.name = str(s.name, 80, d.name);
    out.style = id(s.style, d.style);
    out.bpm = num(s.bpm, 60, 180, d.bpm);
    out.swing = num(s.swing, 0, 0.6, d.swing);
    out.root = int(s.root, 0, 11, d.root);
    out.scale = typeof s.scale === 'string' && Object.keys(SCALES).includes(s.scale) ? s.scale : d.scale;
    out.kit = id(s.kit, d.kit);
    const pats = arr(s.patterns);
    const count = Math.min(PAT_MAX, Math.max(PAT_MIN, pats.length));
    out.patterns = Array.from({ length: count }, (_, i) => pattern(pats[i]));
    const chain = arr(s.chain).slice(0, CHAIN_MAX).filter(x => Number.isInteger(x) && x >= 0 && x < count);
    out.chain = chain.length ? chain : [0];
    const auto = obj(s.auto);
    for (const k in AUTO_TARGETS) {
      const list = cleanPoints(own(auto, k), AUTO_TARGETS[k]);
      if (list.length) out.auto[k] = list;
    }
    setGestes(out, s.gestes);
    for (const t of TRACKS) {
      out.sound[t] = soundId(obj(s.sound)[t], d.sound[t]);
      const pr = presetById(out.sound[t]);
      out.params[t] = synthParams(obj(s.params)[t], pr ? pr.p : d.params[t]);
    }
    for (const t of MIX_TRACKS) {
      const m = obj(obj(s.mix)[t]), o = out.mix[t];
      o.vol = num(m.vol, 0, 1, o.vol);
      o.pan = num(m.pan, -1, 1, o.pan);
      o.mute = bool(m.mute, false);
      o.solo = bool(m.solo, false);
      for (const k of ['rev', 'dly', 'duck', 'cut', 'drive']) o[k] = num(m[k], 0, 1, o[k]);
    }
    for (const v of VOICES) {
      const m = obj(obj(s.voices)[v]), o = out.voices[v];
      o.vol = num(m.vol, 0, 1.5, 1);
      o.tune = num(m.tune, -12, 12, 0);
      o.decay = num(m.decay, 0.05, 1, 1);
      o.mute = bool(m.mute, false);
      o.sample = ref(m.sample);
    }
    const fx = obj(s.fx), ma = obj(s.master), lk = obj(s.locks), sl = obj(s.slicer);
    out.fx = { ir: id(fx.ir, d.fx.ir), revTime: num(fx.revTime, 0, 1, d.fx.revTime), dlyTime: oneOf(fx.dlyTime, DLY_TIMES, d.fx.dlyTime), dlyFb: num(fx.dlyFb, 0, 0.9, d.fx.dlyFb) };
    out.master = { vol: num(ma.vol, 0, 1, d.master.vol), drive: num(ma.drive, 0, 1, d.master.drive), glue: num(ma.glue, 0, 1, d.master.glue), dj: num(ma.dj, -1, 1, 0) };
    for (const k in out.locks) out.locks[k] = bool(own(lk, k), false);
    out.patches = patches(s.patches);
    out.slicer = {
      sample: ref(sl.sample),
      points: [...new Set(arr(sl.points).slice(0, 128).filter(x => Number.isFinite(x)).map(x => num(x, 0, 3600, 0)))].sort((a, b) => a - b),
      gate: bool(sl.gate, true),
      tune: num(sl.tune, -12, 12, 0),
      decay: num(sl.decay, 0, 1, 1),
      rev: [...new Set(arr(sl.rev).slice(0, 128).filter(x => Number.isInteger(x) && x >= 0 && x < 128))],
      stretch: Number.isFinite(sl.stretch) ? num(sl.stretch, 40, 300, null) : null,
      // un ancien projet garde le calage par la vitesse, comme il a été fait
      mode: oneOf(sl.mode, ['perc', 'melo', 'speed'], 'speed'),
      pitch: num(sl.pitch, -12, 12, 0)
    };
    out.code = str(s.code, 20000, '');
    out.strudel = str(s.strudel, 20000, '');
    const vst = vstSlots(s.vst);
    if (Object.keys(vst).length) out.vst = vst;
    if (ext.normaliser) ext.normaliser(s, out);
    return out;
  }

  const serialize = p => JSON.stringify(p);

  /* Sons personnels joints à un fichier .json : limites en octets (avant base64) */
  const SOUND_MAX = 30 * 1024 * 1024, SOUNDS_MAX = 42 * 1024 * 1024, SOUNDS_COUNT = 256;
  const PROJECT_MAX = 4e6, FILE_MAX = 64e6;    // base64 compris : le programme Windows lit 64 Mo au plus

  function read(text) {
    if (typeof text !== 'string' || !text.trim()) throw new Error('Fichier vide : aucun projet à ouvrir.');
    if (text.length > FILE_MAX) throw new Error('Fichier trop volumineux pour un projet Zik byMdS.');
    let data;
    try { data = JSON.parse(text); }
    catch (e) { throw new Error('Fichier illisible : ce n’est pas un projet Zik byMdS (JSON invalide).'); }
    if (!isObj(data) || !Array.isArray(data.patterns)) throw new Error('Ce fichier ne contient pas de projet Zik byMdS (motifs absents).');
    if (data.sounds === undefined && text.length > PROJECT_MAX) throw new Error('Fichier trop volumineux pour un projet Zik byMdS.');
    if (typeof data.v === 'number' && data.v > 1) throw new Error('Ce projet vient d’une version plus récente de Zik byMdS.');
    return data;
  }
  const parse = text => normalize(read(text));

  /* Vérifie les sons joints : au moindre écart, le fichier entier est refusé. */
  function sounds(list) {
    if (list === undefined) return [];
    const bad = () => new Error('Fichier refusé : un son personnel joint est abîmé ou trop gros.');
    if (!Array.isArray(list) || list.length > SOUNDS_COUNT) throw bad();
    const seen = new Set();
    let total = 0;
    return list.map(x => {
      if (!isObj(x) || typeof x.id !== 'string' || !/^[a-z0-9]{4,32}$/.test(x.id) || seen.has(x.id) || BAD_KEYS.includes(x.id) ||
        typeof x.name !== 'string' || x.name.length > 80 || !['hit', 'loop', 'tone'].includes(x.kind) ||
        !Number.isInteger(x.root) || x.root < 0 || x.root > 127 ||
        typeof x.data !== 'string' || !x.data || x.data.length % 4 || x.data.length > Math.ceil(SOUND_MAX / 3) * 4 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(x.data)) throw bad();
      seen.add(x.id);
      const size = x.data.length / 4 * 3 - (x.data.endsWith('==') ? 2 : x.data.endsWith('=') ? 1 : 0);
      total += size;
      if (size > SOUND_MAX || total > SOUNDS_MAX) throw bad();
      const out = { id: x.id, name: x.name, kind: x.kind, root: x.root, size, data: x.data, type: typeof x.type === 'string' ? x.type.slice(0, 60) : '' };
      if (Number.isFinite(x.bpm)) out.bpm = x.bpm;
      if (typeof x.bank === 'string') out.bank = x.bank.slice(0, 80);
      if (typeof x.cat === 'string') out.cat = x.cat.slice(0, 120);
      if (x.hidden === true) out.hidden = true;
      return out;
    });
  }
  /* Projet d'un fichier importé, avec les sons qui l'accompagnent */
  function parseFile(text) {
    const data = read(text);
    const list = data.defs === undefined ? [] : data.defs;
    const banks = globalThis.Zik && globalThis.Zik.banks;
    if (!Array.isArray(list) || list.length > 8) throw new Error('Fichier refusé : un kit ou instrument joint est abîmé.');
    const defs = banks ? list.map(banks.checkDef) : [];
    if (defs.includes(null)) throw new Error('Fichier refusé : un kit ou instrument joint est abîmé.');
    return { project: normalize(data), sounds: sounds(data.sounds), defs };
  }

  /* ---------- Sauvegarde locale ----------
     Plusieurs onglets partagent AUTO_KEY. REV_KEY change à chaque écriture : un onglet qui n'a pas vu la
     dernière version n'écrit plus par-dessus, il garde son travail à part et le signale. */
  const AUTO_KEY = 'zik.autosave', REV_KEY = 'zik.autosave.rev', TAB_KEY = 'zik.tab', WORK_KEY = 'zik.work.';
  const INDEX_KEY = 'zik.projects', ITEM_KEY = 'zik.project.';
  let current = null, pending = null, timer = null;
  let live = null;                 // projet tel que cet onglet le montre
  let seenRev = null, writes = 0, clash = null;          // clash : { name, copy }
  const watchers = [];

  function store() {
    try { return globalThis.localStorage || null; } catch (e) { return null; }
  }
  function session() {
    try { return globalThis.sessionStorage || null; } catch (e) { return null; }
  }
  /* Identifiant d'onglet : retiré tant que la page vit, pour qu'un onglet dupliqué en prenne un autre. */
  let tabId = null;
  try { tabId = session().getItem(TAB_KEY); session().removeItem(TAB_KEY); } catch (e) { /* sans stockage de session */ }
  if (!tabId || !/^[a-z0-9]{6,32}$/.test(tabId)) tabId = Date.now().toString(36) + Math.floor(Math.random() * 1e8).toString(36);

  const revNow = () => { try { return store().getItem(REV_KEY); } catch (e) { return null; } };
  seenRev = revNow();
  const sharedText = () => { try { return store().getItem(AUTO_KEY); } catch (e) { return null; } };
  const canon = text => { try { return serialize(normalize(JSON.parse(text))); } catch (e) { return null; } };
  const same = (a, b) => !!a && !!b && canon(a) === canon(b);
  const hour = () => new Date().toLocaleTimeString('fr-FR');
  const copyName = (p, label) => String(p.name || 'Sans titre').slice(0, 40) + ' (' + label + ' ' + hour() + ')';
  const tell = () => { for (const fn of watchers) { try { fn(!!clash); } catch (e) { console.error(e); } } };

  function setClash() {
    if (clash) return;
    clash = { name: null, copy: null };       // le nom de la copie est pris à la première écriture mise de côté
    tell();
  }
  function endClash() {
    const had = !!clash;
    clash = null;
    try { store().removeItem(WORK_KEY + tabId); } catch (e) { /* rien à retirer */ }
    if (had) tell();
  }
  function write(text) {
    store().setItem(AUTO_KEY, text);
    seenRev = tabId + ':' + Date.now() + ':' + (++writes);
    store().setItem(REV_KEY, seenRev);
  }
  function flush() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (!pending) return true;
    const p = pending;
    pending = null;
    try {
      const text = serialize(p), rev = revNow();
      if (clash || rev !== seenRev) {
        if (same(sharedText(), text)) { seenRev = rev; endClash(); return true; }
        setClash();
        clash.name = clash.name || copyName(p, 'autre onglet');
        store().setItem(WORK_KEY + tabId, JSON.stringify({ rev: seenRev, name: clash.name, data: text }));
        // copie nommée tout de suite : rien n'est perdu même si l'onglet se ferme
        clash.copy = saveAs(clash.name, p).id;
        return true;
      }
      write(text);
      return true;
    }
    catch (e) { return false; }
  }
  function save(p) {
    current = pending = live = p;
    if (!store()) { pending = null; return false; }
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(flush, 400);
    return true;
  }
  function load() {
    try {
      let work = null;
      try { work = JSON.parse(store().getItem(WORK_KEY + tabId) || 'null'); } catch (e) { work = null; }
      if (work && typeof work.data === 'string') {
        const p = parse(work.data);
        seenRev = work.rev;
        clash = { name: str(work.name, 80, copyName(p, 'autre onglet')), copy: null };
        return (current = live = p);
      }
      seenRev = revNow();
      const t = sharedText();
      if (!t) return null;
      return (current = live = parse(t));
    } catch (e) { return null; }
  }
  function watchStorage(e) {
    if (e.key !== REV_KEY || e.newValue === seenRev) return;
    const t = sharedText();
    if (live && same(t, serialize(live))) { seenRev = e.newValue; endClash(); }
    else if (live) setClash();
    else seenRev = e.newValue;
  }
  try {
    if (globalThis.addEventListener) {
      globalThis.addEventListener('pagehide', () => { flush(); try { session().setItem(TAB_KEY, tabId); } catch (e) { /* sans stockage */ } });
      globalThis.addEventListener('pageshow', () => { try { session().removeItem(TAB_KEY); } catch (e) { /* sans stockage */ } });
      globalThis.addEventListener('storage', watchStorage);
    }
  } catch (e) { /* hors navigateur */ }

  /* Choix de l'utilisateur quand deux onglets ont divergé. Les deux versions restent enregistrées. */
  const conflict = {
    get active() { return !!clash; },
    on(fn) { watchers.push(fn); if (clash) fn(true); },
    /* garde la version de cet onglet ; l'autre devient un projet nommé, dont le nom est renvoyé */
    keepMine() {
      flush();
      const t = sharedText();
      let name = null;
      if (t) { const other = parse(t); name = saveAs(copyName(other, 'version de l’autre onglet'), other).name; }
      seenRev = revNow();
      const mine = clash && clash.copy;
      endClash();
      write(serialize(live));
      if (mine) removeSaved(mine);
      return name;
    },
    /* renvoie l'autre version ; celle de cet onglet devient un projet nommé */
    loadOther() {
      flush();
      const t = sharedText();
      if (!t) throw new Error('L’autre version n’est plus disponible.');
      const other = parse(t);
      const name = saveAs((clash && clash.name) || copyName(live, 'autre onglet'), live).name;
      seenRev = revNow();
      endClash();
      if (timer !== null) { clearTimeout(timer); timer = null; }
      pending = null;
      live = current = other;
      return { project: other, copy: name };
    }
  };

  function listSaved() {
    try {
      return arr(JSON.parse(store().getItem(INDEX_KEY) || '[]'))
        .filter(e => isObj(e) && id(e.id, null))
        .map(e => ({ id: e.id, name: str(e.name, 80, 'Sans titre'), date: num(e.date, 0, 1e15, 0) }))
        .sort((a, b) => b.date - a.date);
    } catch (e) { return []; }
  }
  /* Un même nom remplace l'enregistrement existant */
  function saveAs(name, project, date) {
    const p = project || current;
    if (!p) throw new Error('Aucun projet à enregistrer.');
    const clean = String(name || p.name || '').trim().slice(0, 80) || 'Sans titre';
    const list = listSaved();
    let entry = list.find(e => e.name === clean);
    if (!entry) {
      if (list.length >= 200) throw new Error('Trop de projets enregistrés : supprimez-en avant d’en ajouter.');
      entry = { id: 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36), name: clean };
      list.push(entry);
    }
    entry.date = date > 0 ? date : Date.now();
    const fresh = !listSaved().some(e => e.id === entry.id);
    try {
      store().setItem(ITEM_KEY + entry.id, serialize(Object.assign({}, p, { name: clean })));
      store().setItem(INDEX_KEY, JSON.stringify(list));
    } catch (e) {
      if (fresh) { try { store().removeItem(ITEM_KEY + entry.id); } catch (x) { /* rien à retirer */ } }
      throw new Error('Enregistrement impossible : stockage du navigateur plein ou indisponible.');
    }
    return Object.assign({}, entry);
  }
  function openSaved(pid) {
    let t = null;
    try { t = store().getItem(ITEM_KEY + pid); } catch (e) { /* stockage indisponible */ }
    if (!t) throw new Error('Projet introuvable.');
    return (current = parse(t));
  }
  /* lecture sans toucher au projet en cours (sauvegarde complète) */
  function readSaved(pid) {
    const t = store().getItem(ITEM_KEY + pid);
    if (!t) throw new Error('Projet introuvable.');
    return parse(t);
  }
  /* travail enregistré par le dernier onglet qui a écrit, ou null */
  function shared() {
    const t = sharedText();
    return t ? parse(t) : null;
  }
  function removeSaved(pid) {
    try {
      store().removeItem(ITEM_KEY + pid);
      store().setItem(INDEX_KEY, JSON.stringify(listSaved().filter(e => e.id !== pid)));
      return true;
    } catch (e) { return false; }
  }

  /* ---------- Historique ---------- */
  const LEVELS = 100, MERGE_MS = 600;

  /* Tessitures jouables à la main (hauteurs réelles) */
  const RANGES = { bass: [24, 60], lead: [55, 91] };
  function foldPitch(n, lo, hi) { while (n > hi) n -= 12; while (n < lo) n += 12; return n; }
  /* Une note nouvelle hors tessiture est ramenée d'une ou plusieurs octaves. Les notes déjà là,
     même hors tessiture (ancien projet), restent telles quelles. */
  function keepInRange(cur, next) {
    for (const t in RANGES) {
      let [lo, hi] = RANGES[t];
      for (const pat of cur.patterns) for (const e of pat[t]) if (e) { lo = Math.min(lo, e.n); hi = Math.max(hi, e.n); }
      for (const pat of next.patterns) for (let i = 0; i < 64; i++) {
        const e = pat[t][i];
        if (e && (e.n < lo || e.n > hi)) pat[t][i] = Object.assign({}, e, { n: foldPitch(e.n, lo, hi) });
      }
    }
  }
  const content = p => JSON.stringify([p.drums, p.bass, p.chords, p.lead, p.slices || null, p.mods || null, ...voies.slice(TRACKS.length).map(t => p[t] || null)]);
  const isEmpty = p => VOICES.every(v => p.drums[v].every(x => !x)) && [...voies, 'slices'].every(k => (p[k] || []).every(x => !x));
  /* Retient quels motifs ont été retouchés à la main (pour prévenir avant de les remplacer). */
  function markHand(cur, next) {
    next.patterns.forEach((p, i) => {
      if (isEmpty(p)) delete p.hand;
      else if (cur.patterns[i] && content(p) !== content(cur.patterns[i])) p.hand = true;
    });
  }

  function history(project) {
    let cur = structuredClone(project || Zik.state.create());
    const past = [], future = [], subs = [];
    let lastLabel = null, lastTime = 0, guard = null;
    current = cur;
    if (ext.synchroniser) ext.synchroniser(cur);

    function emit(label, undo) {
      if (ext.synchroniser) ext.synchroniser(cur);      // avant les abonnés : ils lisent les listes
      save(cur);
      for (const fn of subs.slice()) {
        try { fn(cur, { label, undo }); } catch (e) { console.error(e); }
      }
    }
    return {
      get: () => cur,
      /* prise au piano (ui.js). fn(avant, après) est appelée avant tout autre changement (après = null pour annuler
         ou rétablir), pour que la prise soit close d'abord. o.take : les écritures d'une prise ne font qu'une entrée. */
      guard(fn) { guard = fn; },
      /* clôt la prise « id » : une seule entrée, qui ne rend que le motif « slot » tel qu'il était (base) */
      squash(id, slot, base, label) {
        const first = past.findIndex(e => e.take === id);
        if (first < 0) return;
        const without = s => { const c = structuredClone(s); if (c.patterns[slot]) c.patterns[slot] = structuredClone(base); return c; };
        const others = past.slice(first).filter(e => e.take !== id).map(e => ({ state: without(e.state), label: e.label }));
        past.length = first;
        past.push(...others);
        const before = without(cur);
        if (serialize(before) !== serialize(cur)) past.push({ state: before, label });
        future.length = 0; lastLabel = null;
      },
      /* fn modifie un clone, ou renvoie un nouveau projet (générateur).
         o.raw : remplacement ou transposition, ni bornes ni marque de retouche ; o.generated : bornes sans marque ;
         o.played : notes jouées au piano, écrites à la hauteur entendue (pas de retour dans la tessiture) */
      commit(label, fn, o = {}) {
        let next = structuredClone(cur);
        const r = fn(next);
        if (isObj(r) && Array.isArray(r.patterns)) next = structuredClone(r);
        if (ext.reparer) ext.reparer(cur, next, o);
        pruneMods(next);
        if (!o.raw && !o.generated) { if (!o.played) keepInRange(cur, next); markHand(cur, next); followLengths(cur, next); }
        if (serialize(next) === serialize(cur)) return cur;
        if (guard && o.take == null) guard(cur, next);
        const now = Date.now();
        const merge = past.length > 0 && (o.take != null ? past[past.length - 1].take === o.take : label === lastLabel && now - lastTime < MERGE_MS);
        if (!merge) {
          past.push({ state: cur, label, take: o.take });
          if (past.length > LEVELS) past.shift();
        }
        future.length = 0;
        lastLabel = label; lastTime = now;
        cur = next;
        emit(label, false);
        return cur;
      },
      undo() {
        if (guard) guard(cur, null);
        const e = past.pop();
        if (!e) return cur;
        future.push({ state: cur, label: e.label });
        cur = e.state; lastLabel = null;
        emit(e.label, true);
        return cur;
      },
      redo() {
        if (guard) guard(cur, null);
        const e = future.pop();
        if (!e) return cur;
        past.push({ state: cur, label: e.label });
        cur = e.state; lastLabel = null;
        emit(e.label, false);
        return cur;
      },
      get canUndo() { return past.length > 0; },
      get canRedo() { return future.length > 0; },
      on(fn) {
        subs.push(fn);
        return () => { const i = subs.indexOf(fn); if (i >= 0) subs.splice(i, 1); };
      }
    };
  }

  /* Projet de départ : house, toujours identique */
  function create() {
    const base = blank();
    if (!Zik.generator) return base;
    const p = Zik.generator.generate(base, { style: 'house', seed: 7, newStyle: true });
    p.name = 'Nouveau morceau';
    return p;
  }

  Zik.state = {
    FILE_MAX, VOICES, TRACKS, SCALES, NOTE_NAMES, SYNTH_PRESETS, PARAM_DEFS,
    ext, live: voies, roles, names, defaultSound: DEFAULT_SOUND,
    outils: { note, mods, soundId, synthParams, cleanMod, cleanPoints, defaultMix, num, bool, str, obj, arr, own, int },
    preset: presetById, emptyPattern, blank, create, normalize,
    serialize, parse, parseFile, save, load, flush, history, conflict, RANGES,
    listSaved, saveAs, openSaved, readSaved, shared, removeSaved
  };
})();
