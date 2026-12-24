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
  const last = (project.patterns.length || 1) - 1;
  const order = mode === 'song' ? (project.chain && project.chain.length ? project.chain : [0]) : [Math.max(0, Math.min(last, slot | 0))];
  const swing = Math.round(Math.max(0, Math.min(0.6, project.swing || 0)) * STEP * 0.66);
  const tracks = { drums: [], bass: [], chords: [], lead: [] };
  const channel = { drums: 9, bass: 0, chords: 1, lead: 2 };
  const plus = project.tracks || [];               // pistes en plus : canaux suivants, sans le 10 (batterie)
  plus.forEach((t, i) => { tracks[t.id] = []; channel[t.id] = [3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15][i % 12]; });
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
  const passes = new Array(16).fill(0), St = Zik.steps;    // mêmes tirages que la lecture : passages comptés par motif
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
      for (const t of plus) {
        const e = pat[t.id] && pat[t.id][s];
        if (e && plays(t.id, s)) for (const n of [].concat(e.n)) note(t.id, n, vel(e.v), on, off(e.len));
      }
    }
    base += len;
  }
  const tempo = Math.round(60000000 / (project.bpm || 120));
  const chunks = [track([
    { t: 0, o: 0, d: [0xff, 0x51, 0x03, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255] },
    { t: 0, o: 0, d: [0xff, 0x58, 0x04, 4, 2, 24, 8] }
  ], project.name || 'Zik byMdS')];
  for (const k of ['drums', 'bass', 'chords', 'lead', ...plus.map((t) => t.id)]) {
    chunks.push(track(tracks[k], (plus.find((t) => t.id === k) || {}).name || { drums: 'Batterie', bass: 'Basse', chords: 'Accords', lead: 'Mélodie' }[k]));
  }
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, chunks.length, PPQ >> 8, PPQ & 255];
  return new Blob([new Uint8Array(head.concat(...chunks))], { type: 'audio/midi' });
}

/* Replie la queue d'un rendu sur son début : boucle d'exactement n échantillons, sans couture. */
function foldTail(buffer, n) {
  const chans = [0, 1].map((c) => {
    const src = buffer.getChannelData(c), d = new Float32Array(n);
    d.set(src.subarray(0, Math.min(n, src.length)));
    for (let i = n; i < src.length; i++) d[(i - n) % n] += src[i];
    return d;
  });
  return chans;
}
const peakOf = (chans) => {
  let p = 0;
  for (const d of chans) for (let i = 0; i < d.length; i++) { const x = Math.abs(d[i]); if (x > p) p = x; }
  return p;
};
const toBuffer = (chans, sampleRate) => {
  const b = new AudioBuffer({ numberOfChannels: chans.length, length: chans[0].length, sampleRate });
  chans.forEach((d, c) => b.getChannelData(c).set(d));
  return b;
};

const CRC = new Uint32Array(256).map((_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? 0xEDB88320 ^ (i >>> 1) : i >>> 1; return i; });
const crc32 = (data) => {
  let crc = -1;
  for (let i = 0; i < data.length; i++) crc = CRC[(crc ^ data[i]) & 255] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
};
/* .zip sans compression, entrée par entrée : add(nom, Uint8Array) recopie aussitôt les octets dans un Blob,
   pour ne pas garder des centaines de Mo en mémoire vive. Noms en UTF-8, date fixe. */
function zipper() {
  const record = (size, fields) => {
    const v = new DataView(new ArrayBuffer(size));
    for (const [at, n, x] of fields) v[n === 2 ? 'setUint16' : 'setUint32'](at, x, true);
    return v.buffer;
  };
  const parts = [], dir = [];
  let offset = 0, dirSize = 0, count = 0;
  return {
    add(name, data) {
      const id = new TextEncoder().encode(name), crc = crc32(data);
      parts.push(record(30, [[0, 4, 0x04034b50], [4, 2, 20], [6, 2, 0x800], [12, 2, 33], [14, 4, crc], [18, 4, data.length], [22, 4, data.length], [26, 2, id.length]]), id, new Blob([data]));
      dir.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, 0x800], [14, 2, 33], [16, 4, crc], [20, 4, data.length], [24, 4, data.length], [28, 2, id.length], [42, 4, offset]]), id);
      offset += 30 + id.length + data.length;
      dirSize += 46 + id.length;
      count++;
    },
    blob() {
      const end = record(22, [[0, 4, 0x06054b50], [8, 2, count], [10, 2, count], [12, 4, dirSize], [16, 4, offset]]);
      return new Blob([...parts, ...dir, end], { type: 'application/zip' });
    }
  };
}
/* files = [{name, data: Uint8Array}] */
function zip(files) {
  const z = zipper();
  for (const { name, data } of files) z.add(name, data);
  return z.blob();
}

/* Pistes séparées : un rendu par piste (et, au choix, par voix de batterie), sans compresseur ni limiteur
   généraux, même départ et même durée, avec un seul gain de sécurité commun. */
const STEM_TRACKS = [['drums', 'batterie'], ['bass', 'basse'], ['chords', 'accords'], ['lead', 'melodie'], ['slices', 'tranches']];
const VOICE_FILE = { kick: 'kick', snare: 'caisse', clap: 'clap', chh: 'charley', ohh: 'ouvert', tom: 'tom', perc: 'perc', ride: 'ride' };
async function stems(engine, project, o = {}, onProgress) {
  const sr = o.sampleRate || 44100, mode = o.mode === 'song' ? 'song' : 'pattern';
  const order = mode === 'song' ? project.chain : [o.slot | 0];
  const used = order.map((i) => project.patterns[i]).filter(Boolean);
  const has = (track, voice) => used.some((pat) => track === 'drums'
    ? (voice ? [voice] : Object.keys(VOICE_FILE)).some((v) => pat.drums[v].slice(0, pat.bars * 16).some((x) => x > 0))
    : (pat[track] || []).slice(0, pat.bars * 16).some(Boolean));
  const wanted = [];
  /* pistes en plus (programme Windows) : noms de fichiers propres et uniques */
  const plus = (project.tracks || []).map((t) => [t.id, t.id + '-' + (t.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'piste')]);
  for (const [track, name] of STEM_TRACKS.concat(plus)) {
    if (!has(track)) continue;
    if (track === 'drums' && o.voices) {
      for (const v in VOICE_FILE) if (has('drums', v)) wanted.push({ track, voice: v, name: 'batterie-' + VOICE_FILE[v] });
    } else wanted.push({ track, name });
  }
  const tail = o.tail == null ? 2 : o.tail;
  const bars = used.reduce((a, p) => a + p.bars, 0) * (mode === 'song' ? 1 : Math.max(1, o.loops | 0 || 1));
  const exact = o.exact && mode === 'pattern' ? Math.round(bars * 16 * (60 / project.bpm / 4) * sr) : 0;
  const out = [];
  for (let k = 0; k < wanted.length; k++) {
    const w = wanted[k];
    const buf = await engine.render(project, { mode, slot: o.slot, loops: o.loops, sampleRate: sr, tail: exact ? 4 : tail, stem: w },
      onProgress && ((r) => onProgress((k + r) / wanted.length)));
    const chans = exact ? foldTail(buf, exact) : [buf.getChannelData(0), buf.getChannelData(1)];
    if (peakOf(chans) > 1e-4) out.push({ name: w.name, track: w.track, voice: w.voice, chans });
  }
  if (!out.length) throw new Error('Rien à exporter : toutes les pistes sont muettes.');
  // gain commun : ni une piste ni leur somme ne dépasse -1 dBFS
  const n = out[0].chans[0].length, sum = [new Float32Array(n), new Float32Array(n)];
  let peak = 0;
  for (const s of out) {
    peak = Math.max(peak, peakOf(s.chans));
    for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) sum[c][i] += s.chans[c][i];
  }
  peak = Math.max(peak, peakOf(sum));
  const gain = Math.min(1, 0.891 / peak);
  for (const s of out) if (gain < 1) for (const d of s.chans) for (let i = 0; i < n; i++) d[i] *= gain;
  return { stems: out.map((s) => ({ name: s.name, track: s.track, voice: s.voice, buffer: toBuffer(s.chans, sr) })), gain, sampleRate: sr };
}

Zik.export = { wav, midi, zip, zipper, crc32, foldTail, peakOf, toBuffer, stems };
})();
