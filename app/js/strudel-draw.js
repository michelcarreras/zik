/* Zik.strudelDraw : les dessins demandés dans le code Strudel (pianoroll, punchcard, scope, spectrum,
   pitchwheel, spiral), écrits pour Zik avec les couleurs du thème. Chacun dessine dans un canvas. */
(function () {
'use strict';
const Zik = window.Zik = window.Zik || {};
const TAU = Math.PI * 2;

/* ---------- les notes d'un dessin, demandées au motif par tranches de quelques tours ---------- */
const cache = new WeakMap();
function events(program, id, cycle, back, ahead) {
  let byId = cache.get(program);
  if (!byId) cache.set(program, byId = new Map());
  const from = Math.floor(cycle) - back, to = Math.floor(cycle) + ahead + 1;
  let c = byId.get(id);
  if (!c || c.from !== from || c.to !== to) {
    const { haps } = Zik.strudelRun.query(program, Math.max(0, from), to);
    c = { from, to, list: [] };
    for (const h of haps) {
      const marks = h.context && h.context.zikViz;
      if (!marks || !marks.includes(id) || !h.value || typeof h.value !== 'object') continue;
      const begin = h.whole.begin.valueOf();
      c.list.push({ begin, end: begin + h.duration.valueOf(), value: h.value });
      if (c.list.length >= 600) break;
    }
    byId.set(id, c);
  }
  return c.list;
}

function midiOf(v) {
  if (typeof v.freq === 'number') return 69 + 12 * Math.log2(v.freq / 440);
  const n = v.note !== undefined ? v.note : v.n !== undefined && v.s === undefined ? v.n : undefined;
  if (typeof n === 'number') return n;
  if (typeof n === 'string') {
    try { return Zik.strudel.lib.pattern.noteToMidi(n); } catch (e) { return null; }
  }
  return null;
}
const nameOf = (v) => String(v.s === undefined ? 'note' : v.s) + (v.n !== undefined && v.s !== undefined ? ':' + v.n : '');

/* ---------- pianoroll et punchcard ---------- */
function roll(g, w, h, o, dots) {
  const span = Math.min(16, Math.max(1, Number(o.options.cycles) || 4));
  const head = o.options.playhead === undefined ? 0.5 : Math.min(1, Math.max(0, o.options.playhead));
  const list = events(o.program, o.id, o.cycle, Math.ceil(span * head) + 1, Math.ceil(span * (1 - head)) + 1);
  const keys = list.map((e) => { const m = midiOf(e.value); return m === null ? nameOf(e.value) : m; });
  // une ligne par son, puis les hauteurs : toutes, ou seulement celles qui servent (fold, punchcard)
  const names = [...new Set(keys.filter((k) => typeof k === 'string'))].sort();
  const pitches = [...new Set(keys.filter((k) => typeof k === 'number'))].sort((a, b) => a - b);
  const fold = o.options.fold === undefined ? dots || pitches.length < 2 : !!o.options.fold;
  const low = pitches[0], count = names.length + (pitches.length ? (fold ? pitches.length : Math.round(pitches[pitches.length - 1] - low) + 1) : 0);
  const row = h / Math.max(count, 1);
  const lineOf = (k) => (typeof k === 'string' ? names.indexOf(k) : names.length + (fold ? pitches.indexOf(k) : Math.round(k - low)));
  const x = (cycle) => (cycle - o.cycle + span * head) / span * w;
  g.strokeStyle = o.colors.hair; g.lineWidth = 1;
  g.beginPath();
  for (let c = Math.ceil(o.cycle - span * head); x(c) < w; c++) { g.moveTo(Math.round(x(c)) + 0.5, 0); g.lineTo(Math.round(x(c)) + 0.5, h); }
  g.stroke();
  list.forEach((e, i) => {
    const left = x(e.begin), width = Math.max(2, x(e.end) - left - 1);
    if (left > w || left + width < 0) return;
    const y = h - (lineOf(keys[i]) + 1) * row, tall = Math.max(2, Math.min(row - 1, 14)), top = y + (row - tall) / 2;
    const on = o.active && e.begin <= o.cycle && e.end > o.cycle;
    g.fillStyle = on ? o.colors.accent : o.colors.ink;
    if (dots) {
      const r = Math.max(2, Math.min(row / 2 - 1, 6));
      g.beginPath(); g.arc(left + r, y + row / 2, r, 0, TAU); g.fill();
    } else g.fillRect(left, top, width, tall);
    if (o.options.labels && tall >= 10 && width > 22) {
      g.fillStyle = o.colors.bg; g.font = '10px ui-monospace, monospace';
      g.fillText(String(e.value.note !== undefined ? e.value.note : nameOf(e.value)), left + 2, top + tall - 2, width - 3);
    }
  });
  g.fillStyle = o.colors.accent;
  g.fillRect(Math.round(w * head), 0, 1, h);
}

/* ---------- onde et spectre ---------- */
function scope(g, w, h, o) {
  const size = 8192, sum = new Float32Array(size), one = new Float32Array(size);
  if (o.active) {
    for (const a of o.analysers) {
      a.getFloatTimeDomainData(one);
      for (let i = 0; i < size && i < one.length; i++) sum[i] += one[i];
    }
  }
  // on part d'un passage par zéro en montant : l'onde ne glisse pas
  let start = 0;
  for (let i = 1; i < size / 2; i++) if (sum[i - 1] <= 0 && sum[i] > 0) { start = i; break; }
  const n = size / 2;                                  // un dixième de seconde environ : une grosse caisse s'y voit
  g.strokeStyle = o.colors.ink; g.lineWidth = 1.5;
  g.beginPath();
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1) * w, y = h / 2 - Math.max(-1, Math.min(1, sum[start + i] * 1.6)) * (h / 2 - 2);
    if (i) g.lineTo(x, y); else g.moveTo(x, y);
  }
  g.stroke();
}

/* sonagramme qui défile : les graves en bas */
function spectrum(g, w, h, o) {
  const c = g.canvas, scale = c.width / w;
  if (!o.active) return;
  const step = 2;
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.drawImage(c, -Math.round(step * scale), 0);
  g.restore();
  g.clearRect(w - step, 0, step, h);
  const data = new Float32Array(4096), level = new Float32Array(4096).fill(-120);
  for (const a of o.analysers) {
    a.getFloatFrequencyData(data);
    for (let i = 0; i < level.length && i < a.frequencyBinCount; i++) level[i] = Math.max(level[i], data[i]);
  }
  g.fillStyle = o.colors.ink;
  for (let y = 0; y < h; y += 2) {
    const bin = Math.round(Math.pow(2, (1 - y / h) * 11) + 1);        // échelle logarithmique
    const v = Math.max(0, Math.min(1, (level[bin] + 90) / 60));
    if (v <= 0.02) continue;
    g.globalAlpha = v;
    g.fillRect(w - step, y, step, 2);
  }
  g.globalAlpha = 1;
}

/* ---------- roue des hauteurs ---------- */
function pitchwheel(g, w, h, o) {
  const r = h / 2 - 12, cx = r + 14, cy = h / 2;
  g.strokeStyle = o.colors.hair; g.lineWidth = 1;
  g.beginPath(); g.arc(cx, cy, r, 0, TAU); g.stroke();
  const at = (turn, radius) => [cx + Math.sin(turn * TAU) * radius, cy - Math.cos(turn * TAU) * radius];
  g.fillStyle = o.colors.ink; g.font = '9px ui-monospace, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
  ['do', 'do♯', 'ré', 'mi♭', 'mi', 'fa', 'fa♯', 'sol', 'la♭', 'la', 'si♭', 'si'].forEach((name, i) => {
    if (h >= 110) g.fillText(name, ...at(i / 12, r + 7));
    else { g.beginPath(); g.arc(...at(i / 12, r), 1.5, 0, TAU); g.fill(); }
  });
  g.textAlign = 'start'; g.textBaseline = 'alphabetic';
  if (!o.active) return;
  for (const e of events(o.program, o.id, o.cycle, 1, 1)) {
    if (!(e.begin <= o.cycle && e.end > o.cycle)) continue;
    const m = midiOf(e.value);
    if (m === null) continue;
    const [x, y] = at(((m % 12) + 12) % 12 / 12, r);
    g.strokeStyle = o.colors.accent; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke();
    g.fillStyle = o.colors.accent;
    g.beginPath(); g.arc(x, y, 4, 0, TAU); g.fill();
  }
}

/* ---------- spirale : un tour de spirale par mesure, le présent sur le bord ---------- */
function spiral(g, w, h, o) {
  const outer = h / 2 - 6, turns = 3, gap = outer / (turns + 0.5), cx = outer + 14, cy = h / 2;
  const point = (cycle) => {
    const age = o.cycle - cycle;                       // en mesures, vers le passé
    const radius = outer - age * gap, angle = -age * TAU;
    return [cx + Math.sin(angle) * radius, cy - Math.cos(angle) * radius];
  };
  const arc = (a, b, color, width) => {
    g.strokeStyle = color; g.lineWidth = width; g.lineCap = 'round';
    g.beginPath();
    const n = Math.max(2, Math.ceil((b - a) * 48));
    for (let i = 0; i <= n; i++) { const p = point(a + (b - a) * i / n); if (i) g.lineTo(...p); else g.moveTo(...p); }
    g.stroke();
  };
  arc(o.cycle - turns, o.cycle, o.colors.hair, 1);
  for (const e of events(o.program, o.id, o.cycle, turns + 1, 1)) {
    const a = Math.max(e.begin, o.cycle - turns), b = Math.min(e.end - 0.02, o.cycle + 0.25);
    if (b <= a) continue;
    const on = o.active && e.begin <= o.cycle && e.end > o.cycle;
    arc(a, b, on ? o.colors.accent : o.colors.ink, Math.max(3, gap * 0.45));
  }
  g.fillStyle = o.colors.accent;
  g.beginPath(); g.arc(cx, cy - outer, 3, 0, TAU); g.fill();
}

const KINDS = { pianoroll: (g, w, h, o) => roll(g, w, h, o, false), punchcard: (g, w, h, o) => roll(g, w, h, o, true),
  scope, spectrum, pitchwheel, spiral };

/* o : { program, id, cycle, active, analysers, options, colors } */
function draw(kind, g, w, h, o) {
  if (kind !== 'spectrum') g.clearRect(0, 0, w, h);
  g.save();
  KINDS[kind](g, w, h, o);
  g.restore();
}

Zik.strudelDraw = { draw };
})();
