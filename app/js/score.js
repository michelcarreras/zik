/* Zik : la partition, logique pure (pas de page ni de son).
   Pas de la groovebox (doubles croches) vers notation et retour, orthographe des notes, MusicXML. */
(function () {
  'use strict';
  const Zik = (globalThis.Zik = globalThis.Zik || {});

  const LP = [0, 2, 4, 5, 7, 9, 11];                 // do ré mi fa sol la si
  const STEP = 'CDEFGAB';
  const FR = ['Do', 'Ré', 'Mi', 'Fa', 'Sol', 'La', 'Si'];
  const MODE_OFF = { major: 0, minor: 3, minorPent: 3, dorian: 10, phrygian: 8, mixolydian: 5 };
  const FIFTHS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];   // armure de la tonalité majeure
  const SPEC = { '-7': 'Cb', '-6': 'Gb', '-5': 'Db', '-4': 'Ab', '-3': 'Eb', '-2': 'Bb', '-1': 'F', 0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'C#' };
  const mod = (a, n) => ((a % n) + n) % n;

  /* ---------- Tonalité et orthographe ---------- */
  function keyInfo(root, scale) {
    const fifths = FIFTHS[mod(root + (MODE_OFF[scale] || 0), 12)];
    const sig = [0, 0, 0, 0, 0, 0, 0];
    const order = [3, 0, 4, 1, 5, 2, 6];             // fa do sol ré la mi si
    for (let i = 0; i < Math.abs(fifths); i++) sig[fifths > 0 ? order[i] : order[6 - i]] = Math.sign(fifths);
    let tonic = 0;
    for (let l = 0; l < 7; l++) if (mod(LP[l] + sig[l], 12) === mod(root, 12)) tonic = l;
    const majorish = scale === 'major' || scale === 'mixolydian';
    return { root: mod(root, 12), scale, fifths, spec: SPEC[fifths], sig, tonic, majorish };
  }

  const midiOf = (letter, alter, octave) => 12 * (octave + 1) + LP[letter] + alter;
  function spelled(midi, letter, alter) {
    return { letter, alter, octave: (midi - alter - LP[letter]) / 12 - 1 };
  }
  function spell(midi, key) {
    const pc = mod(midi, 12);
    for (let l = 0; l < 7; l++) if (mod(LP[l] + key.sig[l], 12) === pc) return spelled(midi, l, key.sig[l]);
    // note étrangère à l'armure : degré haussé ou abaissé selon la gamme
    const rel = mod(pc - key.root, 12);
    const up = key.majorish
      ? { 1: 0, 2: 1, 3: 2, 4: 2, 6: 3, 8: 4, 9: 5, 10: 6, 11: 6 }
      : { 1: 1, 2: 1, 4: 2, 6: 3, 9: 5, 11: 6 };
    if (up[rel] !== undefined) {
      const l = (key.tonic + up[rel]) % 7, alter = mod(pc - LP[l] + 6, 12) - 6;
      const odd = (alter === 1 && (l === 2 || l === 6)) || (alter === -1 && (l === 0 || l === 3));
      if (Math.abs(alter) <= 1 && (!odd || rel === 11)) return spelled(midi, l, alter);
    }
    const nat = LP.indexOf(pc);
    if (nat >= 0) return spelled(midi, nat, 0);
    // tonalités sans armure : do#, mi bémol, fa#, sol#, si bémol
    const flat = key.fifths < 0 || (key.fifths === 0 && (pc === 3 || pc === 10));
    const l = LP.indexOf(mod(pc + (flat ? 1 : -1), 12));
    return spelled(midi, l, flat ? -1 : 1);
  }
  const diatonic = sp => sp.octave * 7 + sp.letter;

  /* ---------- Noms français ---------- */
  const ALTER_FR = { '-2': ' double bémol', '-1': ' bémol', 1: ' dièse', 2: ' double dièse' };
  function nameFr(midi, key) {
    const s = spell(midi, key);
    const a = s.alter ? ALTER_FR[s.alter] : key.sig[s.letter] ? ' bécarre' : '';
    return FR[s.letter] + a + ' ' + s.octave;
  }
  function shortFr(midi, key) {
    const s = spell(midi, key);
    return FR[s.letter].toLowerCase() + ({ '-2': '𝄫', '-1': '♭', 1: '♯', 2: '𝄪' }[s.alter] || '');
  }

  /* ---------- Rythme (4/4, grille de doubles croches) ---------- */
  const VALUES = {
    16: { dur: 'w', dots: 0, fr: 'ronde', type: 'whole' },
    12: { dur: 'h', dots: 1, fr: 'blanche pointée', type: 'half' },
    8: { dur: 'h', dots: 0, fr: 'blanche', type: 'half' },
    6: { dur: 'q', dots: 1, fr: 'noire pointée', type: 'quarter' },
    4: { dur: 'q', dots: 0, fr: 'noire', type: 'quarter' },
    3: { dur: '8', dots: 1, fr: 'croche pointée', type: 'eighth' },
    2: { dur: '8', dots: 0, fr: 'croche', type: 'eighth' },
    1: { dur: '16', dots: 0, fr: 'double croche', type: '16th' }
  };
  /* Une figure ne doit pas masquer les temps ; les syncopes usuelles restent d'un seul tenant. */
  function allowed(p, len, rest) {
    if (p + len > 16) return false;
    if (rest) return len === 16 ? p === 0 : len === 8 ? p % 8 === 0 : len === 4 ? p % 4 === 0 : len === 2 ? p % 2 === 0 : len === 1;
    switch (len) {
      case 16: return p === 0;
      case 12: return p === 0 || p === 4;
      case 8: return p === 0 || p === 4 || p === 8;
      case 6: return p === 0 || p === 8;
      case 4: return p % 4 === 0 || p === 2 || p === 10;
      case 3: return p % 4 <= 1;
      case 2: return p % 2 === 0 || p % 4 === 1;
      default: return len === 1;
    }
  }
  function split(p, len, rest) {
    const out = [];
    while (len > 0) {
      const v = [16, 12, 8, 6, 4, 3, 2, 1].find(x => x <= len && allowed(p, x, rest));
      out.push(v); p += v; len -= v;
    }
    return out;
  }
  /* « noire liée à double croche » */
  function durationFr(start, len) {
    const out = [];
    while (len > 0) {
      const p = start % 16, n = Math.min(len, 16 - p);
      for (const v of split(p, n, false)) out.push(VALUES[v].fr);
      start += n; len -= n;
    }
    return out.join(' liée à ');
  }

  /* ---------- Notes écrites ---------- */
  /* Monophonie : une note s'arrête à la suivante et à la fin du motif. */
  function events(lead, total) {
    const out = [];
    for (let s = 0; s < total; s++) {
      const e = lead && lead[s];
      if (!e) continue;
      const prev = out[out.length - 1];
      if (prev) prev.len = Math.min(prev.len, s - prev.s);
      out.push({ s, n: Array.isArray(e.n) ? e.n[0] : e.n, v: e.v, len: Math.max(1, Math.min(e.len || 1, total - s)) });
    }
    return out;
  }

  const ACC = { '-2': 'bb', '-1': 'b', 0: 'n', 1: '#', 2: '##' };

  /* Décalage entre hauteur écrite et hauteur entendue : la basse s'écrit une octave plus haut. */
  const octaveOf = clef => clef === 'bass' ? 12 : 0;

  /* Mesures : [{items:[{rest, start (pas dans la mesure), len, src, midi, sp, acc, tie, cont}]}]
     midi est la hauteur entendue, sp la note écrite (midi + shift). */
  function notate(lead, bars, key, shift = 0) {
    const list = events(lead, bars * 16), out = [];
    let i = 0;
    for (let b = 0; b < bars; b++) {
      const from = b * 16, to = from + 16, items = [], memory = {};
      let at = from;
      while (i < list.length && list[i].s + list[i].len <= from) i++;
      for (let k = i; at < to; ) {
        const e = list[k];
        if (!e || e.s > at) {
          const end = Math.min(to, e ? e.s : to);
          for (const v of split(at - from, end - at, true)) { items.push({ rest: true, start: at - from, len: v }); at += v; }
          continue;
        }
        const end = Math.min(to, e.s + e.len), sp = spell(e.n + shift, key);
        for (const v of split(at - from, end - at, false)) {
          const cont = at > e.s, id = diatonic(sp);
          let acc = null;
          if (!cont) {
            const current = memory[id] === undefined ? key.sig[sp.letter] : memory[id];
            if (current !== sp.alter) acc = ACC[sp.alter];
            memory[id] = sp.alter;
          }
          items.push({ rest: false, start: at - from, len: v, src: e.s, midi: e.n, sp, acc, cont, tie: at + v < e.s + e.len });
          at += v;
        }
        k++;
      }
      out.push({ items });
    }
    return out;
  }

  /* Retour : notation vers les 64 pas. */
  function decode(measures, shift = 0) {
    const lead = new Array(64).fill(null);
    let cur = null;
    measures.forEach((m, b) => {
      for (const it of m.items) {
        if (it.rest) { cur = null; continue; }
        const midi = midiOf(it.sp.letter, it.sp.alter, it.sp.octave) - shift;
        if (it.cont && cur) cur.len += it.len;
        else lead[b * 16 + it.start] = cur = { n: midi, len: it.len };
      }
    });
    return lead;
  }

  /* Altération en vigueur pour une hauteur écrite, à un endroit de la mesure. */
  function alterAt(measure, key, diat, step) {
    let alter = key.sig[mod(diat, 7)];
    for (const it of measure.items) if (!it.rest && !it.cont && it.start < step && diatonic(it.sp) === diat) alter = it.sp.alter;
    return alter;
  }

  /* Ligatures : croches et doubles d'un même temps, sans silence au milieu. */
  function beamGroups(items) {
    const out = [];
    let group = [];
    const close = () => { if (group.length > 1) out.push(group); group = []; };
    items.forEach((it, i) => {
      if (it.rest || it.len > 3) { close(); return; }
      if (group.length && Math.floor(items[group[0]].start / 4) !== Math.floor(it.start / 4)) close();
      group.push(i);
    });
    close();
    return out;
  }

  /* ---------- Modifications (sur un tableau de 64 pas) ---------- */
  /* Libère [s, s+len[ : ce qui précède est raccourci, ce qui dépasse commence après. */
  function erase(lead, total, s, len) {
    const end = Math.min(total, s + len);
    let tail = null;
    for (const e of events(lead, total)) {
      const stop = e.s + e.len, src = lead[e.s];
      if (stop <= s || e.s >= end) continue;
      if (stop > end) tail = Object.assign({}, src, { len: stop - end });
      if (e.s < s) lead[e.s] = Object.assign({}, src, { len: s - e.s });
      else lead[e.s] = null;
      // une note coupée en son milieu ne reprend pas après le trou
      if (e.s < s) tail = null;
    }
    if (tail) lead[end] = tail;
  }
  function place(lead, total, s, ev) {
    const len = Math.max(1, Math.min(ev.len, total - s));
    erase(lead, total, s, len);
    lead[s] = Object.assign({}, ev, { len });
    return lead[s];
  }

  /* ---------- MusicXML ---------- */
  const esc = t => String(t).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  const XACC = { bb: 'flat-flat', b: 'flat', n: 'natural', '#': 'sharp', '##': 'double-sharp' };

  /* o : {title, part, bpm, root, scale, clef:'treble'|'bass', patterns:[{bars, lead, label}]} */
  function musicXML(o) {
    const key = keyInfo(o.root, o.scale);
    const mode = { major: 'major', minor: 'minor', minorPent: 'minor', dorian: 'dorian', phrygian: 'phrygian', mixolydian: 'mixolydian' }[o.scale] || 'major';
    const x = ['<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
      '<score-partwise version="3.1">',
      '<work><work-title>' + esc(o.title || 'Zik byMdS') + '</work-title></work>',
      '<identification><encoding><software>Zik byMdS</software></encoding></identification>',
      '<part-list><score-part id="P1"><part-name>' + esc(o.part || 'Mélodie') + '</part-name></score-part></part-list>',
      '<part id="P1">'];
    let number = 0;
    o.patterns.forEach((pat, pi) => {
      const measures = notate(pat.lead, pat.bars, key, octaveOf(o.clef));
      measures.forEach((m, b) => {
        x.push('<measure number="' + (++number) + '">');
        if (number === 1) {
          x.push('<attributes><divisions>4</divisions><key><fifths>' + key.fifths + '</fifths><mode>' + mode + '</mode></key>' +
            '<time><beats>4</beats><beat-type>4</beat-type></time><clef>' + (o.clef === 'bass' ? '<sign>F</sign><line>4</line>' : '<sign>G</sign><line>2</line>') + '</clef>' +
            (o.clef === 'bass' ? '<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>' : '') + '</attributes>');
          x.push('<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>' + Math.round(o.bpm) +
            '</per-minute></metronome></direction-type><sound tempo="' + Math.round(o.bpm) + '"/></direction>');
        }
        if (b === 0 && pat.label) x.push('<direction placement="above"><direction-type><rehearsal>' + esc(pat.label) + '</rehearsal></direction-type></direction>');
        const beams = m.items.map(() => []);
        for (const g of beamGroups(m.items)) g.forEach((i, k) => {
          beams[i][1] = k === 0 ? 'begin' : k === g.length - 1 ? 'end' : 'continue';
          if (m.items[i].len !== 1) return;
          const before = k > 0 && m.items[g[k - 1]].len === 1, after = k < g.length - 1 && m.items[g[k + 1]].len === 1;
          beams[i][2] = before && after ? 'continue' : after ? 'begin' : before ? 'end' : k === 0 ? 'forward hook' : 'backward hook';
        });
        const whole = m.items.length === 1 && m.items[0].rest;
        m.items.forEach((it, i) => {
          const v = VALUES[it.len];
          let n = '<note>';
          if (it.rest) n += whole ? '<rest measure="yes"/>' : '<rest/>';
          else n += '<pitch><step>' + STEP[it.sp.letter] + '</step>' + (it.sp.alter ? '<alter>' + it.sp.alter + '</alter>' : '') + '<octave>' + it.sp.octave + '</octave></pitch>';
          n += '<duration>' + it.len + '</duration>';
          if (it.cont) n += '<tie type="stop"/>';
          if (it.tie) n += '<tie type="start"/>';
          n += '<voice>1</voice>';
          if (!whole) n += '<type>' + v.type + '</type>' + '<dot/>'.repeat(v.dots);
          if (it.acc) n += '<accidental>' + XACC[it.acc] + '</accidental>';
          beams[i].forEach((t, k) => { if (t) n += '<beam number="' + k + '">' + t + '</beam>'; });
          if (it.cont || it.tie) n += '<notations>' + (it.cont ? '<tied type="stop"/>' : '') + (it.tie ? '<tied type="start"/>' : '') + '</notations>';
          x.push(n + '</note>');
        });
        if (b === measures.length - 1) x.push('<barline location="right"><bar-style>' + (pi === o.patterns.length - 1 ? 'light-heavy' : 'light-light') + '</bar-style></barline>');
        x.push('</measure>');
      });
    });
    x.push('</part>', '</score-partwise>', '');
    return x.join('\n');
  }

  Zik.score = { LP, VALUES, octaveOf, keyInfo, spell, midiOf, diatonic, nameFr, shortFr, allowed, split, durationFr, events, notate, decode, alterAt, beamGroups, erase, place, musicXML };
  if (typeof module !== 'undefined') module.exports = Zik.score;
})();
