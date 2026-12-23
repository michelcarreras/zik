/* Chaque fonction est évaluée dans la page. Retour : mesures + ok. */
'use strict';
module.exports = {
  'synthé : repliement dent de scie aiguë': async () => {
    const sr = 44100, out = {};
    let ok = true;
    for (const [wave, note] of [['saw', 84], ['saw', 96], ['saw', 103], ['pulse', 96], ['tri', 103]]) {
      const c = new OfflineAudioContext(2, sr, sr);
      await c.audioWorklet.addModule('../app/js/worklets.js');
      const n = new AudioWorkletNode(c, 'zik-synth', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: {
        params: { osc1: wave, cut: 20000, res: 0, drift: 0, key: 0, drive: 0, aa: 0.002, as: 1, pw: 0.3 },
        events: [{ type: 'on', t: 0, n: note, v: 0.5, end: null }] } });
      n.connect(c.destination);
      const d = (await c.startRendering()).getChannelData(0);
      const a = M.alias(d, sr, 440 * Math.pow(2, (note - 69) / 12), 4000, 18000);
      out[wave + note] = [+a.total.toFixed(1), +a.worst.toFixed(1)];
      if (a.total > -60) ok = false;
    }
    return { ok, horsHarmoniques_dB_total_pire: out };
  },

  'synthé : filtre à résonance 1, entrée forte, balayage': async () => {
    const sr = 44100, c = new OfflineAudioContext(2, sr * 4, sr);
    await c.audioWorklet.addModule('../app/js/worklets.js');
    const events = [];
    for (let i = 0; i < 8; i++) events.push({ type: 'on', t: i * 0.01, n: 24 + i * 9, v: 1, end: 3 });
    const n = new AudioWorkletNode(c, 'zik-synth', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: {
      params: { uni: 7, spread: 40, width: 1, mix2: 0.5, noise: 1, sub: 1, drive: 1, res: 1, cut: 900, lfoRate: 2.3, lfoCut: 5, fenv: 7, fd: 0.5, ar: 0.3, as: 1 }, events } });
    n.connect(c.destination);
    const b = await c.startRendering(), d = b.getChannelData(0), e = b.getChannelData(1);
    const r = { finite: M.finite(d) && M.finite(e), crête: +M.peak(d).toFixed(2), dénormaux: M.denormals(d),
      queueExactementNulle: M.peak(d.subarray(sr * 3.7)) === 0 };
    r.ok = r.finite && r.crête < 20 && r.dénormaux === 0 && r.queueExactementNulle;
    return r;
  },

  'synthé : pas de clic (début, fin, vol de voix)': async () => {
    const sr = 44100, c = new OfflineAudioContext(2, sr, sr);
    await c.audioWorklet.addModule('../app/js/worklets.js');
    const events = [];
    // une note, puis 12 notes empilées pour forcer le vol de voix
    events.push({ type: 'on', t: 0.1, n: 45, v: 1, end: 0.3 });
    for (let i = 0; i < 12; i++) events.push({ type: 'on', t: 0.5 + i * 0.02, n: 40 + i, v: 1, end: 0.85 });
    const n = new AudioWorkletNode(c, 'zik-synth', { numberOfInputs: 0, outputChannelCount: [2], processorOptions: {
      params: { osc1: 'sine', cut: 20000, res: 0, drift: 0, key: 0, aa: 0.001, as: 1, ar: 0.001 }, events } });
    n.connect(c.destination);
    const d = (await c.startRendering()).getChannelData(0);
    const step = (a, b) => { let m = 0; for (let i = Math.round(a * sr) + 1; i < b * sr; i++) m = Math.max(m, Math.abs(d[i] - d[i - 1])); return m; };
    const peak = M.peak(d.subarray(sr * 0.15, sr * 0.29)), steady = step(0.15, 0.29);
    const r = { sautAuDébut: +(step(0.095, 0.11) / steady).toFixed(2), sautÀLaFin: +(step(0.29, 0.34) / steady).toFixed(2),
      sautMaxVol_sur_crête: +(step(0.5, 0.95) / M.peak(d)).toFixed(3), crête: +peak.toFixed(3) };
    r.ok = r.sautAuDébut < 1.5 && r.sautÀLaFin < 1.5 && r.sautMaxVol_sur_crête < 0.08;
    return r;
  },

  'maître : plafond, crête inter-échantillons, distorsion du grave': async () => {
    const sr = 44100;
    const run = async (make, dur) => {
      const c = new OfflineAudioContext(2, sr * dur, sr);
      await c.audioWorklet.addModule('../app/js/worklets.js');
      const b = c.createBuffer(2, sr * dur, sr);
      for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < d.length; i++) d[i] = make(i, ch); }
      const s = c.createBufferSource(); s.buffer = b;
      const m = new AudioWorkletNode(c, 'zik-master', { outputChannelCount: [2], processorOptions: { meter: false, params: { glue: 0, vol: 1 } } });
      s.connect(m); m.connect(c.destination); s.start();
      return c.startRendering();
    };
    let seed = 1; const rnd = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647 * 2 - 1; };
    const signals = {
      bruitFort: (i) => rnd() * 3 * (Math.floor(i / 4410) % 2 ? 1 : 0.1),
      quartDeFs: (i) => 1.6 * Math.sin(Math.PI / 2 * i + Math.PI / 4),
      aigu11k: (i) => 2 * Math.sin(2 * Math.PI * 11237 * i / sr),
      impulsions: (i) => (i % 3000 < 2 ? 4 : 0.2 * Math.sin(i * 0.05)),
      carré: (i) => (Math.floor(i / 50) % 2 ? 2 : -2)
    };
    const r = { crêteVraie_dBFS: {} };
    let ok = true;
    for (const [k, f] of Object.entries(signals)) {
      const b = await run(f, 1);
      const p = M.db(M.truePeak(b.getChannelData(0)));
      r.crêteVraie_dBFS[k] = +p.toFixed(2);
      if (p > -0.9) ok = false;
    }
    r.thd_dB = {};
    for (const f of [40, 60, 100]) {
      const b = await run((i) => 1.8 * Math.sin(2 * Math.PI * f * i / sr), 3);
      const a = M.alias(b.getChannelData(0), sr, f, sr * 2, 5000);
      // tout ce qui n'est pas la fondamentale
      const d = b.getChannelData(0); let si = 0, co = 0, tot = 0; const N = Math.round(sr / f * Math.floor(f * 0.8));
      for (let i = 0; i < N; i++) { const x = d[sr * 2 + i], w = 2 * Math.PI * f * i / sr; si += x * Math.sin(w); co += x * Math.cos(w); tot += x * x; }
      const fund = 2 * (si * si + co * co) / N;
      r.thd_dB[f + 'Hz'] = +(10 * Math.log10(Math.max(1e-12, tot - fund) / fund)).toFixed(1);
      if (r.thd_dB[f + 'Hz'] > -45) ok = false;
    }
    r.ok = ok;
    return r;
  },

  'rendu : calage des coups et swing (échantillons)': async () => {
    const sr = 44100, p = Zik.state.create();
    p.bpm = 137; p.swing = 0.4; p.voices.kick.sample = 'file:fixture/click.wav';
    for (const pat of p.patterns) { for (const v of Zik.state.VOICES) pat.drums[v] = new Array(64).fill(0); pat.bass.fill(null); pat.chords.fill(null); pat.lead.fill(null); if (pat.slices) pat.slices.fill(null); pat.bars = 1; }
    const steps = [0, 3, 4, 7, 10, 15];
    for (const s of steps) p.patterns[0].drums.kick[s] = 0.8;
    for (const k in p.mix) Object.assign(p.mix[k], { rev: 0, dly: 0, duck: 0, mute: false, solo: false });
    const engine = new Zik.Engine();
    const b = await engine.render(p, { mode: 'pattern', sampleRate: sr, tail: 0.2 });
    const d = b.getChannelData(0), sd = 60 / p.bpm / 4, err = [];
    for (const s of steps) {
      // l'impulsion est à l'échantillon 40 du fichier
      const want = (s * sd + (s % 2 ? p.swing * sd * 0.66 : 0)) * sr + 40;
      let best = 0, m = 0;
      for (let i = Math.max(0, Math.round(want) - 200); i < Math.round(want) + 200; i++) if (Math.abs(d[i]) > m) { m = Math.abs(d[i]); best = i; }
      err.push(+(best - want).toFixed(2));
    }
    return { ok: err.every((e) => Math.abs(e) <= 1), erreur_échantillons: err, manquants: engine.missing };
  },

  'rendu : duck et glissé de basse': async () => {
    const sr = 44100, p = Zik.state.create();
    p.bpm = 120; p.swing = 0;
    for (const pat of p.patterns) { for (const v of Zik.state.VOICES) pat.drums[v] = new Array(64).fill(0); pat.bass.fill(null); pat.chords.fill(null); pat.lead.fill(null); pat.bars = 1; }
    for (const k in p.mix) Object.assign(p.mix[k], { rev: 0, dly: 0, duck: 0, mute: false, solo: false, vol: 0.8, cut: 1, drive: 0 });
    Object.assign(p.master, { drive: 0, glue: 0 });
    p.sound.bass = p.sound.lead = 'essai';
    p.params.bass = p.params.lead = { osc1: 'sine', cut: 20000, res: 0, drift: 0, key: 0, aa: 0.002, ad: 0.05, as: 0.4, ar: 0.02, mono: true, glide: 0.04, gain: -6 };
    const engine = new Zik.Engine();
    // duck : note tenue, kick coupé du mixage
    p.patterns[0].lead[0] = { n: 69, v: 0.8, len: 16 };
    p.patterns[0].drums.kick[8] = 0.8; p.voices.kick.sample = 'file:fixture/click.wav'; p.voices.kick.vol = 0;
    p.mix.lead.duck = 0.8;
    let d = (await engine.render(p, { tail: 0.1 })).getChannelData(0);
    const rms = (a, b) => M.rms(d, Math.round(a * sr), Math.round(b * sr));
    const duckDb = M.db(rms(1.005, 1.03) / rms(0.9, 0.99)), backDb = M.db(rms(1.3, 1.4) / rms(0.9, 0.99));
    // glissé : deux notes, avec et sans liaison
    p.patterns[0].lead.fill(null); p.patterns[0].drums.kick.fill(0);
    const env = async (slide) => {
      p.patterns[0].bass[0] = { n: 45, v: 0.8, len: 2, slide }; p.patterns[0].bass[4] = { n: 57, v: 0.8, len: 4 };
      d = (await engine.render(p, { tail: 0.1 })).getChannelData(0);
      const creux = M.db(rms(0.40, 0.49) / rms(0.15, 0.24));      // entre les deux notes
      const attaque = M.db(M.peak(d.subarray(Math.round(0.5 * sr), Math.round(0.53 * sr))) / M.peak(d.subarray(Math.round(0.4 * sr), Math.round(0.49 * sr))));
      const freq = (a, b) => { let z = 0; for (let i = Math.round(a * sr); i < b * sr; i++) if (d[i - 1] < 0 && d[i] >= 0) z++; return z / (b - a); };
      return { creux: +creux.toFixed(1), attaque: +attaque.toFixed(1), f1: Math.round(freq(0.2, 0.45)), f2: Math.round(freq(0.65, 0.9)) };
    };
    const lié = await env(true), détaché = await env(false);
    const r = { duck_dB: +duckDb.toFixed(1), retour_dB: +backDb.toFixed(1), lié, détaché };
    r.ok = duckDb < -7 && Math.abs(backDb) < 1 && lié.creux > -1.5 && lié.attaque < 2 && détaché.creux < -12 && lié.f1 > 100 && lié.f2 > 200;
    return r;
  },

  'export : en-tête WAV et fichier MIDI': async () => {
    const p = Zik.state.create(); p.swing = 0.3;
    const engine = new Zik.Engine();
    let progress = 0;
    const b = await engine.render(p, { mode: 'pattern', loops: 1, tail: 0.5 }, (x) => { progress = x; });
    const w = new DataView(await Zik.export.wav(b, 24).arrayBuffer());
    const str = (o) => String.fromCharCode(w.getUint8(o), w.getUint8(o + 1), w.getUint8(o + 2), w.getUint8(o + 3));
    const head = str(0) === 'RIFF' && str(8) === 'WAVE' && str(36) === 'data' && w.getUint16(20, true) === 1 && w.getUint16(22, true) === 2 &&
      w.getUint32(24, true) === 44100 && w.getUint16(34, true) === 24 && w.getUint32(40, true) === b.length * 6 && w.byteLength === 44 + b.length * 6 &&
      w.getUint32(4, true) === w.byteLength - 8;
    const m = new Uint8Array(await Zik.export.midi(p, 'song').arrayBuffer());
    let o = 14; const tracks = [];
    const u32 = (i) => (m[i] << 24) | (m[i + 1] << 16) | (m[i + 2] << 8) | m[i + 3];
    let valid = String.fromCharCode(...m.slice(0, 4)) === 'MThd' && m[9] === 1 && ((m[12] << 8) | m[13]) === 480;
    while (o < m.length) {
      valid = valid && String.fromCharCode(...m.slice(o, o + 4)) === 'MTrk';
      const end = o + 8 + u32(o + 4); let i = o + 8, t = 0, on = 0, offc = 0, status = 0, ch = new Set(), tempo = 0, odd = null;
      const vl = () => { let v = 0, c; do { c = m[i++]; v = (v << 7) | (c & 127); } while (c & 128); return v; };
      while (i < end) {
        t += vl(); status = m[i++];
        if (status === 0xff) { const type = m[i++], len = vl(); if (type === 0x51) tempo = 60000000 / ((m[i] << 16) | (m[i + 1] << 8) | m[i + 2]); i += len; }
        else { const vel = m[i + 1]; i += 2; ch.add(status & 15); if ((status & 0xf0) === 0x90 && vel) { on++; if (t % 240 !== 0 && odd == null) odd = t % 240; } else offc++; }
      }
      valid = valid && i === end; tracks.push({ on, off: offc, ch: [...ch], tempo: tempo ? +tempo.toFixed(2) : undefined, décalage: odd });
      o = end;
    }
    const r = { wav: head, midi: valid, pistes: tracks, progression: progress };
    r.ok = head && valid && progress === 1 && tracks.length === 5 && tracks.every((t) => t.on === t.off) && tracks[1].ch[0] === 9 && Math.abs(tracks[0].tempo - p.bpm) < 0.01;
    return r;
  },

  'performance : 3 pistes, unisson 5, 8 voix': async () => {
    const p = Zik.state.create(); p.bpm = 120;
    const params = { osc1: 'saw', osc2: 'saw', mix2: 0.5, uni: 5, spread: 20, width: 1, cut: 3000, res: 0.4, sub: 0.3, noise: 0.05, as: 1, ar: 0.3, drive: 0.3 };
    for (const t of ['bass', 'chords', 'lead']) { p.sound[t] = 'x'; p.params[t] = params; }
    for (const pat of p.patterns) {
      pat.bars = 4; pat.bass.fill(null); pat.chords.fill(null); pat.lead.fill(null);
      for (let s = 0; s < 64; s++) {
        pat.drums.chh[s] = 0.8; if (s % 4 === 0) pat.drums.kick[s] = 0.9;
        pat.bass[s] = { n: 36 + (s % 8), v: 0.8, len: 8 };
        if (s % 2 === 0) pat.chords[s] = { n: [48 + s % 5, 55, 60, 64], v: 0.7, len: 4 };
        pat.lead[s] = { n: 60 + (s % 12), v: 0.8, len: 8 };
      }
    }
    const engine = new Zik.Engine();
    await engine.render(p, { tail: 0 });
    const t0 = performance.now();
    const b = await engine.render(p, { tail: 0 });
    const x = b.duration / ((performance.now() - t0) / 1000);
    // et un morceau ordinaire : projet par défaut, quatre boucles
    const q = Zik.state.create(); await engine.render(q, { loops: 1, tail: 0 });
    const t1 = performance.now(), c = await engine.render(q, { loops: 4, tail: 0 });
    const y = c.duration / ((performance.now() - t1) / 1000);
    // cible 4x dans le pire cas ; l'essai tolère 3x (machine partagée)
    return { ok: x > 3 && y > 4, projet_ordinaire: +y.toFixed(1), fois_le_temps_réel: +x.toFixed(1), durée_s: b.duration, finite: M.finite(b.getChannelData(0)) };
  },

  'export : synthés calculés en Worker identiques au graphe': async () => {
    const p = Zik.state.create();
    for (const t of ['bass', 'chords', 'lead']) p.sound[t] = 'synthé';
    const engine = new Zik.Engine();
    const a = await engine.render(p, { tail: 0.3 });
    const W = window.Worker; window.Worker = undefined;
    const b = await engine.render(p, { tail: 0.3 });
    window.Worker = W;
    let m = 0;
    for (let c = 0; c < 2; c++) { const x = a.getChannelData(c), y = b.getChannelData(c); for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - y[i])); }
    return { ok: m < 1e-4, écartMax: m, crête: M.peak(a.getChannelData(0)) };
  },

  'niveaux : styles fournis (LUFS, crête vraie)': async () => {
    const engine = new Zik.Engine(), out = {};
    let ok = true;
    for (const st of Zik.generator.STYLES) {
      const p = Zik.generator.generate(Zik.state.create(), { style: st.id, seed: 7, newStyle: true, slot: 0 });
      const b = await engine.render(p, { mode: 'pattern', loops: 2, tail: 0 });
      const tp = Math.max(M.db(M.truePeak(b.getChannelData(0))), M.db(M.truePeak(b.getChannelData(1))));
      const l = M.lufs(b);
      // niveau de chaque piste seule
      const solo = {};
      for (const tr of ['drums', 'bass', 'chords', 'lead']) {
        const q = JSON.parse(JSON.stringify(p)); q.mix[tr].solo = true;
        const s = await engine.render(q, { mode: 'pattern', loops: 1, tail: 0 });
        solo[tr] = +M.lufs(s).toFixed(1);
      }
      out[st.id] = { lufs: +l.toFixed(1), crête: +tp.toFixed(2), solo, manquants: engine.missing.length };
      if (tp > -0.9 || engine.missing.length) ok = false;
    }
    return { ok, styles: out };
  },

  'sons : instruments, découpe, références absentes, patch modulaire': async () => {
    const engine = new Zik.Engine();
    await engine.loadManifest();
    const out = { instruments: {} };
    let ok = true;
    const base = () => {
      const p = Zik.state.create();
      for (const pat of p.patterns) { for (const v of Zik.state.VOICES) pat.drums[v] = new Array(64).fill(0); pat.bass.fill(null); pat.chords.fill(null); pat.lead.fill(null); pat.slices = new Array(64).fill(null); pat.bars = 1; }
      for (const k in p.mix) Object.assign(p.mix[k], { rev: 0, dly: 0, duck: 0 });
      return p;
    };
    for (const inst of engine.manifest.instruments) {
      const p = base(); p.sound.lead = 'smp:' + inst.id;
      p.patterns[0].lead[0] = { n: inst.zones[Math.floor(inst.zones.length / 2)].root, v: 0.8, len: 4 };
      const b = await engine.render(p, { tail: 0.5 }), d = b.getChannelData(0);
      let first = 0; const pk = M.peak(d); while (first < d.length && Math.abs(d[first]) < pk * 0.1) first++;
      out.instruments[inst.id] = { départ_ms: +(first / 44.1).toFixed(1), crête_dB: +M.db(pk).toFixed(1) };
      if (pk < 0.01 || first / 44.1 > 30) ok = false;
    }
    // découpe d'un son fourni, tranches inversées
    let p = base();
    p.slicer = { sample: 'file:' + engine.manifest.irs[0].file, points: [0.2, 0, 0.4], gate: true, tune: 0, decay: 1, rev: [1], stretch: null };
    p.patterns[0].slices[0] = { s: 0, v: 0.9, len: 2 }; p.patterns[0].slices[4] = { s: 1, v: 0.9, len: 2 };
    let d = (await engine.render(p, { tail: 0 })).getChannelData(0);
    out.tranches = +M.db(M.peak(d)).toFixed(1); if (M.peak(d) < 0.01) ok = false;
    // références introuvables : pas d'exception
    p = base(); p.sound.lead = 'user:inconnu'; p.sound.bass = 'mod:rien'; p.voices.snare.sample = 'file:nulle/part.wav';
    p.patterns[0].lead[0] = { n: 60, v: 1, len: 2 }; p.patterns[0].bass[0] = { n: 40, v: 1, len: 2 }; p.patterns[0].drums.snare[0] = 1;
    await engine.render(p, { tail: 0 });
    out.manquants = engine.missing.slice().sort(); if (out.manquants.length !== 3) ok = false;
    // synthé visuel, hors ligne
    p = base();
    p.patches = [{ id: 'p1', name: 'essai', patch: Zik.modular.defaultPatch() }]; p.sound.lead = 'mod:p1';
    p.patterns[0].lead[4] = { n: 60, v: 0.9, len: 4 };
    d = (await engine.render(p, { tail: 0.5 })).getChannelData(0);
    out.modulaire = { avant_dB: +M.db(M.peak(d.subarray(0, 20000))).toFixed(1), crête_dB: +M.db(M.peak(d)).toFixed(1), fini: M.finite(d) };
    if (M.peak(d) < 0.01 || M.peak(d.subarray(0, 20000)) > 0.001) ok = false;
    out.ok = ok;
    return out;
  },

  'direct : lecture, position, arrêt, proche du rendu': async () => {
    const p = Zik.state.create(); p.swing = 0.2; p.patterns[0].bars = 1;
    for (const t of ['bass', 'chords', 'lead']) p.params[t] = Object.assign({}, p.params[t], { lfoCut: 0, lfoPitch: 0 });
    const engine = new Zik.Engine();
    await engine.init(); engine.setProject(p); await engine.loadFor(p);
    await new Promise((r) => setTimeout(r, 400));
    const ctx = engine.ctx, sr = ctx.sampleRate;
    const src = 'registerProcessor("t-cap",class extends AudioWorkletProcessor{process(i){const c=i[0][0];this.port.postMessage({f:currentFrame,d:c?c.slice():new Float32Array(128)});return true}})';
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    const cap = new AudioWorkletNode(ctx, 't-cap', { numberOfOutputs: 1 }), chunks = [];
    cap.port.onmessage = (e) => chunks.push(e.data);
    engine.graph.master.connect(cap); cap.connect(ctx.destination);
    const sd = 60 / p.bpm / 4, bar = 16 * sd, seen = new Set();
    engine.play({ mode: 'pattern', slot: 0 });
    const start = engine._next - 0;               // prochain pas après le premier paquet
    const t0 = start - sd * engine._step;
    await new Promise((r) => { const it = setInterval(() => { seen.add(engine.position().step); if (ctx.currentTime > t0 + bar + 0.1) { clearInterval(it); r(); } }, 20); });
    engine.stop();
    const tStop = ctx.currentTime;
    await new Promise((r) => setTimeout(r, 3500));
    const first = chunks[0].f, live = new Float32Array(chunks[chunks.length - 1].f - first + 128);
    for (const c of chunks) live.set(c.d, c.f - first);
    const ref = await engine.render(p, { mode: 'pattern', loops: 1, tail: 0, sampleRate: sr });
    const r = ref.getChannelData(0);
    const lat = 2 * engine.latency.get(sr) + Math.round(0.003 * sr) + 23;
    const off = Math.round(t0 * sr) - first + lat;
    // alignement fin puis écart de niveau par tranches de 50 ms
    const n = Math.min(r.length, live.length - off) - 200, w = Math.round(0.05 * sr), diffs = [];
    for (let i = 0; i + w < n; i += w) {
      const a = M.rms(r, i, i + w), b = M.rms(live, off + i, off + i + w);
      if (a > 0.01) diffs.push(Math.abs(M.db(b / a)));
    }
    let se = 0, sr2 = 0; for (let i = 0; i < n; i++) { se += (live[off + i] - r[i]) ** 2; sr2 += r[i] ** 2; }
    diffs.sort((a, b) => a - b);
    const tail = live.subarray(Math.round((tStop + 0.05) * sr) - first);
    let jump = 0; for (let i = Math.round((tStop - 0.01) * sr) - first; i < Math.round((tStop + 0.1) * sr) - first; i++) jump = Math.max(jump, Math.abs(live[i] - live[i - 1]));
    let normal = 0; for (let i = off + 1; i < off + n; i++) normal = Math.max(normal, Math.abs(live[i] - live[i - 1]));
    const res = { fréquence: sr, pasVus: seen.size, écartNiveau_dB_médian: +diffs[diffs.length >> 1].toFixed(2), écartNiveau_dB_p95: +diffs[Math.floor(diffs.length * 0.95)].toFixed(2),
      résidu_dB: +(10 * Math.log10(se / sr2)).toFixed(1), queueAprèsArrêt_dB: +M.db(M.rms(tail, tail.length - sr / 2, tail.length)).toFixed(1),
      sautÀLArrêt_sur_normal: +(jump / normal).toFixed(2), crêteMètre: +engine.meter().peak.toFixed(3) };
    res.ok = seen.size >= 14 && res.écartNiveau_dB_médian < 0.5 && res.queueAprèsArrêt_dB < -50 && res.sautÀLArrêt_sur_normal <= 1.05;
    await engine.dispose();
    return res;
  }
};
