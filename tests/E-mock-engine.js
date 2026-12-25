/* Faux moteur, utilisé seulement tant que js/engine.js n'existe pas. */
(function () {
  const Zik = window.Zik = window.Zik || {};
  const log = window.__log = [];
  Zik.Engine = class {
    constructor() { this.playing = false; this.missing = []; this.manifest = null; this.t0 = 0; this.p = null; }
    async init() { this.ctx = { baseLatency: 0.005, outputLatency: 0.01, sampleRate: 44100 }; }
    async loadFor(p, cb) { for (let i = 1; i <= 4; i++) cb && cb(i, 4); }
    setProject(p) { this.p = p; }
    play(o) { this.o = o; this.playing = true; this.t0 = performance.now(); log.push(['play', o.mode, o.slot]); }
    stop() { this.playing = false; log.push(['stop']); }
    queueSlot(i) { this.o.slot = i; }
    position() { const s = (performance.now() - this.t0) / (15000 / this.p.bpm); return { slot: this.o.slot, step: Math.floor(s) % (this.p.patterns[this.o.slot].bars * 16), chainIndex: 0, playing: this.playing }; }
    meter() { return this.playing ? { l: 0.3, r: 0.25, peak: 0.3, gr: 0 } : { l: 0, r: 0, peak: 0, gr: 0 }; }
    trigger(v) { log.push(['trigger', v]); }
    noteOn(t, m) { log.push(['on', t, m]); }
    noteOff(t, m) { log.push(['off', t, m]); }
    preview() {} playKit(k, v) { log.push(['kit', k, v]); } playRef(r) { log.push(['ref', r]); } playSlice() {}
    setRoll(n) { log.push(['roll', n]); } throwFx(k, on) { log.push(['fx', k, on]); } gesture(n, v) { log.push(['gesture', n, v]); }
    async render(p, o, cb) { cb && cb(1, 1); return { length: 10, o }; }
  };
  Zik.export = { wav: () => new Blob(['RIFF'], { type: 'audio/wav' }), midi: () => new Blob(['MThd'], { type: 'audio/midi' }) };
})();
