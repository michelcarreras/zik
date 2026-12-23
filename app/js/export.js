/* Zik.export : fichiers WAV (16 ou 24 bits) et MIDI (format 1, 480 ppq). */
(function () {
'use strict';
const Zik = (window.Zik = window.Zik || {});
const PPQ = 480, STEP = PPQ / 4;
const GM = { kick: 36, snare: 38, clap: 39, chh: 42, ohh: 46, tom: 45, perc: 75, ride: 51 };

function wav(buffer, bits = 24) {
  const ch = buffer.numberOfChannels, n = buffer.length, sr = buffer.sampleRate;
  const bytes = bits === 16 ? 2 : 3, data = n * ch * bytes;
  const ab = new ArrayBuffer(44 + data + (data & 1)), v = new DataView(ab), u8 = new Uint8Array(ab);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) u8[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, ab.byteLength - 8, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * ch * bytes, true); v.setUint16(32, ch * bytes, true);
  v.setUint16(34, bytes * 8, true);
  str(36, 'data'); v.setUint32(40, data, true);
  const chans = []; for (let c = 0; c < ch; c++) chans.push(buffer.getChannelData(c));
  const scale = bytes === 3 ? 8388608 : 32768, max = scale - 1;
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      let s = Math.round(chans[c][i] * scale);
      if (s > max) s = max; else if (s < -scale) s = -scale;
      u8[o++] = s & 255; u8[o++] = (s >> 8) & 255;
      if (bytes === 3) u8[o++] = (s >> 16) & 255;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

function varlen(out, n) {
  let buf = n & 0x7f;
  while ((n >>= 7)) { buf <<= 8; buf |= (n & 0x7f) | 0x80; }
  for (;;) { out.push(buf & 0xff); if (buf & 0x80) buf >>= 8; else break; }
}
function track(events, name) {
  // à temps égal : les fins de note avant les débuts
  events.sort((a, b) => a.t - b.t || a.o - b.o);
  const body = [];
  const text = new TextEncoder().encode(name);
  body.push(0, 0xff, 0x03); varlen(body, text.length); body.push(...text);
  let last = 0;
  for (const e of events) { varlen(body, e.t - last); last = e.t; for (const b of e.d) body.push(b); }
  body.push(0, 0xff, 0x2f, 0);
  const n = body.length;
  return [0x4d, 0x54, 0x72, 0x6b, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].concat(body);
}

function midi(project, mode = 'pattern', slot = 0) {
  if (typeof mode === 'object') { slot = mode.slot || 0; mode = mode.mode; }
  const order = mode === 'song' ? (project.chain && project.chain.length ? project.chain : [0]) : [slot | 0];
  const swing = Math.round(Math.max(0, Math.min(0.6, project.swing || 0)) * STEP * 0.66);
  const tracks = { drums: [], bass: [], chords: [], lead: [] };
  const channel = { drums: 9, bass: 0, chords: 1, lead: 2 };
  const vel = (x) => Math.max(1, Math.min(127, Math.round((x == null ? 0.8 : x) * 127)));
  // une note reprise avant sa fin est d'abord fermée
  const open = {};
  const note = (tr, n, v, on, off) => {
    const ch = channel[tr], key = tr + ':' + n;
    if (open[key] && open[key].t > on) open[key].t = on;
    const end = { t: Math.max(on + 1, off), o: 0, d: [0x80 | ch, n, 0] };
    tracks[tr].push({ t: on, o: 1, d: [0x90 | ch, n, v] }, end);
    open[key] = end;
  };
  let base = 0;                                   // en pas
  const passes = [0, 0, 0, 0], St = Zik.steps;    // mêmes tirages que la lecture : passages comptés par motif
  const at = (s) => s * STEP + (s % 2 ? swing : 0);
  for (const pi of order) {
    const pat = project.patterns[pi];
    if (!pat) continue;
    const len = (pat.bars || 1) * 16, loop = passes[pi]++;
    const plays = (k, s, n) => !St || St.plays(pat, pi, k, s, n == null ? loop : n);
    for (let s = 0; s < len; s++) {
      const g = base + s, on = g * STEP + (s % 2 ? swing : 0);
      const off = (l) => at(base + s + Math.max(1, l || 1));
      for (const v of Object.keys(GM)) {
        const x = pat.drums && pat.drums[v] && pat.drums[v][s];
        if (!x || !plays(v, s)) continue;
        const m = St && St.get(pat, v, s);
        if (!m || !m.r) note('drums', GM[v], vel(x), on, on + STEP / 2);
        else for (const h of St.hits(m, x)) {          // un roulement s'écrit en vraies notes
          const t0 = on + Math.round(h.at * STEP);
          note('drums', GM[v], vel(h.v), t0, t0 + Math.max(1, Math.round(STEP / m.r * 0.8)));
        }
      }
      const b = pat.bass && pat.bass[s];
      if (b && plays('bass', s)) {
        let end = off(b.len);
        if (b.slide) for (let d = 1; d <= len; d++) if (pat.bass[(s + d) % len]) { if (plays('bass', (s + d) % len, s + d >= len ? loop + 1 : loop)) end = at(base + s + d) + 30; break; }
        note('bass', b.n, vel(b.v), on, end);
      }
      const c = pat.chords && pat.chords[s];
      if (c && c.n && plays('chords', s)) for (const n of c.n) note('chords', n, vel(c.v), on, off(c.len));
      const l = pat.lead && pat.lead[s];
      if (l && plays('lead', s)) note('lead', l.n, vel(l.v), on, off(l.len));
    }
    base += len;
  }
  const tempo = Math.round(60000000 / (project.bpm || 120));
  const chunks = [track([
    { t: 0, o: 0, d: [0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] },
    { t: 0, o: 0, d: [0xff, 0x58, 0x04, 4, 2, 24, 8] }
  ], project.name || 'Zik')];
  for (const k of ['drums', 'bass', 'chords', 'lead']) {
    chunks.push(track(tracks[k], { drums: 'Batterie', bass: 'Basse', chords: 'Accords', lead: 'Mélodie' }[k]));
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, chunks.length, PPQ >> 8, PPQ & 255];
  return new Blob([new Uint8Array(head.concat(...chunks))], { type: 'audio/midi' });
}

Zik.export = { wav, midi };
})();
