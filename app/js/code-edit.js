/* Zik.codeEdit : ce que l'aide à la composition lit et réécrit dans le texte du langage Zik.
 * Pur (essayé sous node). Chaque modification ne touche que les caractères concernés :
 * commentaires, espaces et lignes non comprises restent tels qu'ils ont été écrits. */
(function (root) {
  'use strict';
  const Zik = root.Zik = root.Zik || {};
  const C = () => Zik.code;

  const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const fmt = v => String(Math.round(v * 100) / 100);
  const commentAt = line => {
    const m = /(^\s*(#|--)|\s#|\s--(?=\s|$))/.exec(line);
    return m ? m.index : line.length;
  };

  /* ---------- lignes ---------- */
  // Chaque ligne utile : { i, kind: 'set' | 'drum' | 'melo' | 'pas', track, head, cont, muted, from, to }
  // from, to : bornes du motif (entre le nom de piste et le premier « | » ou le commentaire).
  function lines(text) {
    const out = [];
    let last = null;
    text.split('\n').forEach((line, i) => {
      const end = commentAt(line), body = line.slice(0, end);
      if (!body.trim()) return;
      const bar = body.indexOf('|'), to = bar < 0 ? end : bar;
      const cont = /^\s*\//.exec(body);
      if (cont) {
        if (last) out.push(Object.assign({}, last, { i, cont: true, from: cont[0].length, to }));
        return;
      }
      const m = /^(\s*)((?:muet|muette)\s+)?([^\s|]+)/i.exec(body);
      if (!m) return;
      const word = norm(m[3]).replace(/:$/, '');
      if (word === 'pas') { out.push({ i, kind: 'pas', head: 'pas', from: m[0].length, to }); return; }
      if (C().SETTINGS.includes(word)) { out.push({ i, kind: 'set', head: 'réglages', from: m[0].length, to }); return; }
      const track = Object.prototype.hasOwnProperty.call(C().TRACKS, word) ? C().TRACKS[word] : null;
      if (!track) { last = null; return; }
      last = {
        i, track, head: m[3], muted: !!m[2], cont: false, from: m[0].length, to,
        kind: C().DRUMS.includes(track) ? 'drum' : 'melo'
      };
      out.push(last);
    });
    return out;
  }

  const splice = (text, i, from, to, str) => {
    const all = text.split('\n');
    all[i] = all[i].slice(0, from) + str + all[i].slice(to);
    return all.join('\n');
  };

  // Découpe un motif en mesures (séparées par « / ») : positions dans la ligne, sans les espaces autour.
  function segments(line, from, to) {
    const out = [];
    let at = from;
    for (const part of line.slice(from, to).split('/')) {
      const lead = part.length - part.replace(/^\s+/, '').length, body = part.trim();
      if (body) out.push({ from: at + lead, to: at + lead + body.length, text: body });
      at += part.length + 1;
    }
    return out;
  }

  /* ---------- batterie ---------- */
  const HIT = /[xXo][1-9]?|[.~_\-]/y;

  // Déplie « x..x », « ..x.*4 », « [x.x.]*2 » en pas. null si ce n'est pas représentable en cases.
  function expand(seg) {
    let at = 0, plain = true;
    function list(depth) {
      const out = [];
      let last = 0;                    // taille du dernier élément, pour « * »
      while (at < seg.length) {
        const c = seg[at];
        if (/\s/.test(c)) { at++; continue; }
        if (c === '[') {
          at++; plain = false;
          const inner = depth < 4 ? list(depth + 1) : null;
          if (!inner) return null;
          out.push(...inner); last = inner.length;
        } else if (c === ']') { if (!depth) return null; at++; return out; }
        else if (c === '*') {
          const m = /^\*\s*(\d+)/.exec(seg.slice(at));
          if (!m || !last || +m[1] < 1 || +m[1] > 64) return null;
          plain = false;
          const unit = out.slice(-last);
          for (let r = 1; r < +m[1] && out.length <= 64; r++) out.push(...unit.map(s => ({ v: s.v, pos: -1, len: 0 })));
          at += m[0].length; last = 0;
        } else {
          // une suite de signes forme un seul élément : « *4 » la répète entière
          let n = 0, m;
          HIT.lastIndex = at;
          while ((m = HIT.exec(seg))) {
            out.push({ v: /^[xXo]/.test(m[0]) ? m[0] : '.', pos: at, len: m[0].length });
            at += m[0].length; n++; HIT.lastIndex = at;
          }
          if (!n) return null;
          last = n;
        }
        if (out.length > 64) return null;
      }
      return depth ? null : out;
    }
    const steps = list(0);
    return steps && steps.length ? { steps, plain } : null;
  }

  // Mesures d'une ligne de batterie : [{ steps: 16 signes, editable }] ; null si le rythme ne tient pas en cases.
  function drumGrid(text, info) {
    const line = text.split('\n')[info.i];
    if (/\|\s*(euclide|inverse|vite|lent|decale|hasard|chaque|décale)\b/i.test(line.slice(info.to, commentAt(line)))) return null;
    const bars = [];
    for (const s of segments(line, info.from, info.to)) {
      const x = expand(s.text);
      if (!x || x.steps.length > 16 || 16 % x.steps.length) return null;
      const steps = Array.from({ length: 16 }, (_, k) => x.steps[k % x.steps.length].v);
      bars.push({ seg: s, x, steps });
    }
    return bars.length ? bars : null;
  }

  // Écrit un pas. Sur un motif écrit en toutes lettres, un seul signe change ; sinon la mesure est dépliée.
  function setStep(text, info, bar, step, sign) {
    const bars = drumGrid(text, info), b = bars && bars[bar];
    if (!b) return text;
    if (b.x.plain && b.x.steps.length === 16) {
      const s = b.x.steps[step];
      return splice(text, info.i, b.seg.from + s.pos, b.seg.from + s.pos + s.len, sign);
    }
    const steps = b.steps.slice();
    steps[step] = sign;
    return splice(text, info.i, b.seg.from, b.seg.to, steps.join(''));
  }

  // Remplace tout le motif d'une ligne (les « | » et le commentaire restent).
  function setPattern(text, info, pattern) {
    const line = text.split('\n')[info.i];
    const old = line.slice(info.from, info.to);
    const before = /^\s*/.exec(old)[0] || ' ', after = old.trim() ? /\s*$/.exec(old)[0] : (info.to < line.length ? ' ' : '');
    let out = splice(text, info.i, info.from, info.to, before + pattern + after);
    // les lignes « / » qui prolongeaient la piste sont remplacées aussi
    if (!info.cont) {
      const drop = new Set(lines(text).filter(l => l.cont && l.i > info.i && sameEntry(text, info, l)).map(l => l.i));
      if (drop.size) out = out.split('\n').filter((_, i) => !drop.has(i)).join('\n');
    }
    return out;
  }
  function sameEntry(text, head, cont) {
    return !lines(text).some(l => !l.cont && l.i > head.i && l.i < cont.i && (l.kind === 'drum' || l.kind === 'melo'));
  }

  function addTrack(text, name, pattern) {
    const t = text.replace(/\n+$/, '');
    return (t ? t + '\n' : '') + name.padEnd(9) + pattern + '\n';
  }

  /* ---------- réglages ---------- */
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // cherche « clé valeur » dans les lignes de réglages
  function findSetting(text, key) {
    const all = text.split('\n');
    for (const l of lines(text)) {
      if (l.kind !== 'set') continue;
      const body = all[l.i].slice(0, commentAt(all[l.i]));
      const m = new RegExp('(^|[\\s|])(' + reEsc(key) + ':?\\s+)([^\\s|]+)', 'i').exec(body);
      if (m) return { i: l.i, from: m.index + m[1].length + m[2].length, value: m[3] };
    }
    return null;
  }

  function setSetting(text, key, value) {
    const f = findSetting(text, key);
    if (key === 'gamme') {
      if (f) {
        const line = text.split('\n')[f.i];
        const m = /^[^\s|]+(\s+(mineure?|minor|majeure?|major|dorien|phrygien|mixolydien|penta|pentatonique))?/i.exec(line.slice(f.from));
        return splice(text, f.i, f.from, f.from + m[0].length, value);
      }
    } else if (f) return splice(text, f.i, f.from, f.from + f.value.length, value);
    const set = lines(text).find(l => l.kind === 'set');
    if (set) {
      const line = text.split('\n')[set.i], end = line.slice(0, commentAt(line)).replace(/\s+$/, '').length;
      return splice(text, set.i, end, end, '   ' + key + ' ' + value);
    }
    return key + ' ' + value + '\n' + (text && !text.startsWith('\n') ? '\n' : '') + text;
  }

  /* ---------- réglages après « | » ---------- */
  // Nombre qui suit un mot après « | » sur la ligne : { from, to, value } ou null.
  function findParam(text, info, key) {
    const line = text.split('\n')[info.i], end = commentAt(line);
    const m = new RegExp('\\|(\\s*)(' + reEsc(key) + '\\s+)(-?\\d*[.,]?\\d+)', 'i').exec(line.slice(0, end));
    if (!m) return null;
    const from = m.index + 1 + m[1].length + m[2].length;
    return { from, to: from + m[3].length, value: parseFloat(m[3].replace(',', '.')) };
  }

  function setParam(text, info, key, value) {
    const f = findParam(text, info, key);
    if (f) return splice(text, info.i, f.from, f.to, fmt(value));
    const line = text.split('\n')[info.i], end = line.slice(0, commentAt(line)).replace(/\s+$/, '').length;
    return splice(text, info.i, end, end, ' | ' + key + ' ' + fmt(value));
  }

  function removeParam(text, info, key) {
    const line = text.split('\n')[info.i], end = commentAt(line);
    const m = new RegExp('\\s*\\|\\s*' + reEsc(key) + '\\s+-?\\d*[.,]?\\d+(?=\\s*(\\||$))', 'i').exec(line.slice(0, end));
    return m ? splice(text, info.i, m.index, m.index + m[0].length, '') : text;
  }

  /* ---------- accords ---------- */
  // Les accords écrits sur la ligne : { from, to, word, name, chord: { pc, iv }, roman }
  function chords(text, info, ctx) {
    const line = text.split('\n')[info.i];
    const out = [];
    const re = /[^\s\[\]<>\/*]+/g;
    re.lastIndex = info.from;
    let m;
    while ((m = re.exec(line)) && m.index < info.to) {
      if (/^[.~\-]+$/.test(m[0]) || /^\d+$/.test(m[0])) continue;
      const name = /^[^!?_=:^]*/.exec(m[0])[0];
      let chord = C().readRoman(name, ctx), roman = !!chord;
      if (!chord) chord = C().readChordName(name);
      if (chord) out.push({ from: m.index, to: m.index + name.length, end: m.index + m[0].length, word: m[0], name, chord, roman });
    }
    return out;
  }

  const SCALES = {
    minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], minorPent: [0, 2, 3, 5, 7, 8, 10]
  };
  const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const isMinorish = scale => (SCALES[scale] || SCALES.minor)[2] === 3;

  // accord construit sur le degré d (0 à 6) de la gamme
  function diatonic(ctx, d, seventh, major) {
    const sc = SCALES[ctx.scale] || SCALES.minor;
    const at = k => sc[(d + k) % 7] + (d + k >= 7 ? 12 : 0) - sc[d];
    let third = at(2), fifth = at(4), sev = at(6);
    if (major) { third = 4; fifth = 7; sev = 10; }
    let q = third === 3 ? (fifth === 6 ? 'dim' : 'm') : '';
    if (seventh) q = q === 'dim' ? 'm7b5' : q === 'm' ? 'm7' : sev === 11 ? 'maj7' : '7';
    const pc = (ctx.root + sc[d]) % 12;
    const flat = q === 'dim' || q === 'm7b5';
    let roman = third === 3 ? NUMERALS[d].toLowerCase() : NUMERALS[d];
    roman += q === 'dim' ? '°' : q === 'm7b5' ? 'ø' : q === 'maj7' ? 'maj7' : seventh ? '7' : '';
    return { d, pc, q, name: NAMES[pc] + q, roman, dim: flat };
  }

  function degreeOf(ctx, chord) {
    const sc = SCALES[ctx.scale] || SCALES.minor;
    return sc.indexOf(((chord.pc - ctx.root) % 12 + 12) % 12);
  }

  // qui suit bien quoi, par degré (0 = accord de repos de la gamme)
  const NEXT_MAJOR = [[3, 4, 5, 1], [4, 3, 0], [5, 3, 1], [4, 0, 1, 5], [0, 5, 3], [3, 1, 4, 2], [0, 2]];
  const NEXT_MINOR = [[5, 3, 6, 2], [4, 0], [6, 5, 3], [0, 4, 6], [0, 5, 3], [2, 6, 3, 0], [2, 0, 5]];
  const EFFECT_MAJOR = ['retour au calme', 'prépare la suite', 'douceur, en suspens', 'ça s’ouvre', 'tension, veut revenir au calme', 'mélancolie', 'très tendu, instable'];
  const EFFECT_MINOR = ['retour au calme', 'très tendu, instable', 'éclaircie', 'plus sombre', 'tension douce', 'ça prend de l’ampleur', 'élan vers la suite'];

  // Accords proposés après « prev » (ou pour commencer si prev est absent).
  function nextChords(ctx, prev, seventh) {
    const minor = isMinorish(ctx.scale);
    const effects = minor ? EFFECT_MINOR : EFFECT_MAJOR;
    const d = prev ? degreeOf(ctx, prev) : -1;
    const list = !prev ? [0, 5, 3, minor ? 6 : 4] : (minor ? NEXT_MINOR : NEXT_MAJOR)[d < 0 ? 0 : d];
    const out = list.map(k => Object.assign(diatonic(ctx, k, seventh), { effect: effects[k] }));
    if (!prev) out[0].effect = 'repos, pour commencer';
    // en mineur, le cinquième degré majeur sort de la gamme : la tension est plus nette
    if (minor && prev && d !== 4 && list.includes(4)) {
      const v = diatonic(ctx, 4, seventh, true);
      v.roman = seventh ? 'V7' : 'V';
      out.push(Object.assign(v, { effect: 'forte tension, appelle le retour' }));
    }
    return out;
  }

  const PROGRESSIONS = {
    minor: [['Large et épique', [0, 5, 2, 6]], ['Qui descend', [0, 6, 5, 6]], ['Sombre', [0, 3, 4, 0]], ['Qui monte', [5, 6, 0, 0]]],
    major: [['Chanson pop', [0, 4, 5, 3]], ['Douce-amère', [5, 3, 0, 4]], ['Couleur jazz', [1, 4, 0, 5]], ['Années 50', [0, 5, 3, 4]]]
  };

  function progressions(ctx, seventh, roman) {
    return PROGRESSIONS[isMinorish(ctx.scale) ? 'minor' : 'major'].map(([name, degrees]) => {
      const w = degrees.map(d => diatonic(ctx, d, seventh)).map(c => roman ? c.roman : c.name);
      return { name, pattern: w[0] + ' ' + w[1] + ' / ' + w[2] + ' ' + w[3] };
    });
  }

  // un même accord frappé plusieurs fois de suite ne fait qu'un : { name, chord, roman, hits }
  function chordGroups(text, info, ctx) {
    const out = [];
    for (const c of chords(text, info, ctx)) {
      const last = out[out.length - 1];
      if (last && last.name === c.name) last.hits.push(c);
      else out.push({ name: c.name, chord: c.chord, roman: c.roman, hits: [c] });
    }
    return out;
  }
  // chaque frappe change de nom et garde ses nuances (de droite à gauche : les positions restent justes)
  function replaceChord(text, info, group, word) {
    return group.hits.slice().reverse().reduce((t, c) => splice(t, info.i, c.from, c.to, word), text);
  }
  // après l'accord donné (ou au bout du motif) : dans la même mesure, ou dans une nouvelle
  function insertChord(text, info, chord, word, newBar) {
    const line = text.split('\n')[info.i];
    const end = info.from + line.slice(info.from, info.to).replace(/\s+$/, '').length;
    const at = chord && !newBar ? chord.hits[chord.hits.length - 1].end : end;
    const empty = !line.slice(info.from, info.to).trim();
    return splice(text, info.i, at, at, (newBar && !empty ? ' / ' : ' ') + word);
  }
  function removeChord(text, info, group) {
    let out = text.split('\n')[info.i];
    for (const c of group.hits.slice().reverse()) {
      let from = c.from;
      while (from > info.from && out[from - 1] === ' ') from--;
      out = out.slice(0, from) + out.slice(c.end);
    }
    out = out.replace(/\/(\s*\/)+/g, '/').replace(/\/\s*(?=\||$)/, '');
    const all = text.split('\n');
    all[info.i] = out;
    return all.join('\n');
  }

  Zik.codeEdit = {
    lines, segments, expand, drumGrid, setStep, setPattern, addTrack, findSetting, setSetting,
    findParam, setParam, removeParam, chords, chordGroups, diatonic, degreeOf, nextChords, progressions,
    replaceChord, insertChord, removeChord, isMinorish
  };
  if (typeof module === 'object' && module.exports) module.exports = Zik.codeEdit;
})(typeof window !== 'undefined' ? window : globalThis);
