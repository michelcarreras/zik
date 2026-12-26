/* Zik.Engine : moteur audio. Le même graphe et le même séquenceur servent
   à la lecture en direct et au rendu hors ligne (l'export est la lecture). */
(function () {
'use strict';
const Zik = (window.Zik = window.Zik || {});

const VOICES = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
const MELODIC = ['bass', 'chords', 'lead'];
const TRACKS = ['drums', 'bass', 'chords', 'lead', 'slices'];
const POLY_SMP = 24;
const SCRIPT = (document.currentScript && document.currentScript.src) || '';

/* Le programme de bureau (natif/zik) fournit son propre contexte, qui crée lui-même les processeurs. */
const worklet = (ctx, name, options) => (ctx.createWorklet ? ctx.createWorklet(name, options) : new AudioWorkletNode(ctx, name, options));

/* Placement fixe des voix de batterie : grosse caisse, claire et clap au centre */
const DRUM_PAN = { chh: 0.28, ohh: 0.28, perc: -0.45, ride: 0.45, tom: -0.18 };
/* Élargissement par décorrélation : passe-haut (Hz) et dose par piste. Le côté est ajouté à gauche
   et retiré à droite : la somme mono est inchangée. La basse et les découpes restent au centre. */
const WIDEN_HP = { drums: 1800, chords: 350, lead: 500 };
const WIDTH = { drums: 0.24, chords: 0.48, lead: 0.4 };
const STYLE_WIDTH = { ambient: { drums: 0.15, chords: 0, lead: 0, rev: 0.45 } };

/* Réglages de niveau (mesurés sur les kits et presets fournis) */
const LEVEL = { master: 1.33, drums: 1, bass: 0.9, chords: 0.65, lead: 1, slices: 1, sample: 1.3, slice: 0.9 };

/* pistes en plus du programme Windows (jamais sur le site) : [{ id, role }] */
const extraOf = (p) => ((p && p.tracks) || []).map((t) => ({ id: t.id, role: t.kind === 'accords' ? 'chords' : 'lead' }));
const melodicOf = (p) => MELODIC.concat(extraOf(p).map((t) => t.id));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
const fader = (v) => { const x = num(v, 0.8) / 0.8; return x * x; };
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const stepDuration = (p) => 60 / clamp(num(p.bpm, 120), 40, 220) / 4;
const swingOffset = (p, step, sd) => (step % 2 ? clamp(num(p.swing, 0), 0, 0.6) * sd * 0.66 : 0);
const patternLength = (pat) => clamp((pat && pat.bars) || 1, 1, 4) * 16;
const PATTERNS = 16;
const cutFreq = (cut, ny) => (cut > 0.998 ? ny : Math.min(ny, 80 * Math.pow(250, clamp(cut, 0, 1))));
function djValues(dj, ny) {
  const res = Math.abs(dj) > 0.01 ? 3 : 0;
  return { lp: dj < -0.01 ? Math.min(ny, 18000 * Math.pow(0.007, -dj)) : ny, hp: dj > 0.01 ? 20 * Math.pow(350, dj) : 10,
    qlp: dj < 0 ? res : 0, qhp: dj > 0 ? res : 0 };
}
/* cibles d'automation qui ont des points, en lecture du morceau */
const autoKeys = (p) => {
  const out = Object.keys(p.auto || {}).filter((k) => Zik.song && Zik.song.TARGETS[k] && p.auto[k].length);
  // un filtre enregistré dans les gestes est suivi comme une courbe
  if (!out.includes('dj') && (p.gestes || []).some((g) => g.n === 'dj')) out.push('dj');
  return out;
};
/* valeur d'une cible à la mesure x : le filtre d'un geste l'emporte sur la courbe, la courbe sur la console */
function curveValue(p, key, x, before) {
  if (key === 'dj' && p.gestes) {
    const g = Zik.song.gestesAt(p, x, before).dj;
    if (g) return Zik.song.valueAt(g.pts, x - g.at, before);
  }
  const points = p.auto && p.auto[key];
  return points && points.length ? Zik.song.valueAt(points, x, before) : Zik.song.TARGETS[key].mixer(p);
}
/* roll enregistré à la mesure x (2, 4 ou null) */
function songRoll(p, x) {
  if (!p.gestes) return null;
  const on = Zik.song.gestesAt(p, x);
  return on.roll4 ? 4 : on.roll2 ? 2 : null;
}
const SONG_FX = ['rev', 'dly', 'low', 'stop', 'chop', 'crush'];
/* Gestes du morceau sur la double croche qui va de x à x + 1/16 (t : son instant, sd : sa durée).
   state : ce qui est déjà engagé ; send(nom, tenu, instant) n'est appelé que pour ce qui change. Un effet commencé
   avant le départ est donc repris. Même code en direct et hors ligne. */
function songFx(p, x, t, sd, state, send) {
  const marks = [x];
  for (const g of p.gestes || []) for (const m of [g.at, g.at + g.len]) if (m > x + 1e-6 && m < x + 1 / 16 - 1e-6) marks.push(m);
  marks.sort((a, b) => a - b);
  for (const m of marks) {
    const on = p.gestes ? Zik.song.gestesAt(p, m) : {}, at = t + (m - x) * 16 * sd;
    for (const name of SONG_FX) if (!!on[name] !== !!state[name]) { state[name] = !!on[name]; send(name, state[name], at); }
  }
}

/* Gestes « En direct » : voir Graph.gesture et ARCHITECTURE.md */
const FX_PARAM = { low: 'fxLow', stop: 'fxStop', chop: 'fxChop', crush: 'fxCrush' };
const GESTURES = ['roll', 'rev', 'dly', 'low', 'stop', 'chop', 'crush', 'dj'];
/* Roll : pas réellement joué, quand le pas de la grille est `step` ; `base` retient le début de la boucle courte */
function rolled(step, roll, base) {
  const L = Math.max(1, Math.round(4 / roll));
  if (base == null) base = Math.floor(step / L) * L;
  return { base, step: base + (((step - base) % L) + L) % L, maxLen: L };
}

/* addModule : URL directe, puis Blob, puis data: (iframe d'origine opaque, CSP) */
const workletTexts = new Map();
async function addWorklet(ctx, url) {
  if (!ctx.audioWorklet) {
    throw new Error('Ce navigateur ne permet pas de produire le son (AudioWorklet absent). ' +
      'Utilisez une version récente de Chrome, Edge, Firefox ou Safari, sur une page en https.');
  }
  let last;
  try { await ctx.audioWorklet.addModule(url); return; } catch (e) { last = e; }
  let workletText = workletTexts.get(url);
  try {
    if (!workletText) {
      const r = await fetch(url);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      workletText = await r.text();
      workletTexts.set(url, workletText);
    }
    const blob = URL.createObjectURL(new Blob([workletText], { type: 'text/javascript' }));
    try { await ctx.audioWorklet.addModule(blob); return; } finally { URL.revokeObjectURL(blob); }
  } catch (e) { last = e; }
  if (workletText) {
    try {
      await ctx.audioWorklet.addModule('data:text/javascript;charset=utf-8,' + encodeURIComponent(workletText));
      return;
    } catch (e) { last = e; }
  }
  throw new Error('Le moteur audio n’a pas pu démarrer dans ce navigateur (' + ((last && last.message) || 'raison inconnue') + ').');
}

/* Rendu d'un synthé dans un Worker : le processeur du worklet, hors du fil audio */
async function renderStem(url, params, events, frames, sr) {
  let workletText = workletTexts.get(url);
  if (!workletText) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    workletText = await r.text();
    workletTexts.set(url, workletText);
  }
  const head = 'var sampleRate, currentFrame = 0; const registry = {};\n' +
    'class AudioWorkletProcessor { constructor() { this.port = { postMessage() {} }; } }\n' +
    'function registerProcessor(n, c) { registry[n] = c; }\n';
  const tail = '\nonmessage = (e) => { const m = e.data; sampleRate = m.sr;\n' +
    'const s = new registry["zik-synth"]({ processorOptions: { params: m.params, events: m.events } });\n' +
    'const L = new Float32Array(m.frames), R = new Float32Array(m.frames), q = [new Float32Array(128), new Float32Array(128)], out = [q];\n' +
    'for (let f = 0; f < m.frames; f += 128) { currentFrame = f; s.process([], out); const n = Math.min(128, m.frames - f);\n' +
    'L.set(q[0].subarray(0, n), f); R.set(q[1].subarray(0, n), f); }\n' +
    'postMessage([L, R], [L.buffer, R.buffer]); };';
  const blob = URL.createObjectURL(new Blob([head, workletText, tail], { type: 'text/javascript' }));
  try {
    const w = new Worker(blob);
    try {
      return await new Promise((ok, ko) => {
        w.onmessage = (e) => ok(e.data);
        w.onerror = (e) => ko(new Error(e.message || 'Worker refusé'));
        w.postMessage({ sr, params, events, frames });
      });
    } finally { w.terminate(); }
  } finally { URL.revokeObjectURL(blob); }
}

/* Retard d'un WaveShaper suréchantillonné x4, mesuré une fois par fréquence */
const shaperLatencies = new Map();
function shaperLatency(sr) {
  if (!shaperLatencies.has(sr)) {
    shaperLatencies.set(sr, (async () => {
      const c = new OfflineAudioContext(1, 2048, sr);
      const b = c.createBuffer(1, 2048, sr);
      b.getChannelData(0)[200] = 0.5;
      const s = c.createBufferSource(); s.buffer = b;
      const w = c.createWaveShaper(); w.curve = new Float32Array([-1, 0, 1]); w.oversample = '4x';
      s.connect(w); w.connect(c.destination); s.start(0);
      const d = (await c.startRendering()).getChannelData(0);
      let best = 200, m = 0;
      for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > m) { m = Math.abs(d[i]); best = i; }
      return best - 200;
    })());
  }
  return shaperLatencies.get(sr);
}
const limiterLatency = (sr) => Math.max(8, Math.round(0.003 * sr)) - 1 + 24;   // voir zik-master

/* Courbes de distorsion : entrée divisée par 4 avant, soit 12 dB de marge */
const curves = new Map();
function curve(kind, d) {
  d = Math.round(clamp(d, 0, 1) * 100) / 100;
  const key = kind + d;
  if (!curves.has(key)) {
    const n = 4097, c = new Float32Array(n), w = Math.min(1, d * 2.5), g = 1 + 6 * d;
    for (let i = 0; i < n; i++) {
      const s = 4 * (2 * i / (n - 1) - 1);
      if (kind === 'par') c[i] = (Math.tanh(3.2 * s + 0.18) - Math.tanh(0.18)) * 0.55;
      else if (kind === 'loop') { const x = 2 * i / (n - 1) - 1; c[i] = Math.tanh(1.4 * x) / 1.4; }
      else c[i] = (1 - w) * s + w * Math.tanh(g * s) / Math.pow(g, 0.62);
    }
    curves.set(key, c);
  }
  return curves.get(key);
}

/* Réponse impulsionnelle raccourcie selon revTime ; bruit de secours si aucune */
function shapeIR(ctx, src, revTime) {
  const sr = ctx.sampleRate, t = clamp(num(revTime, 0.6), 0, 1);
  if (!src) {
    const len = Math.round((0.4 + 2.2 * t) * sr), b = ctx.createBuffer(2, len, sr), r = rng(7);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) { lp += 0.45 * (r() * 2 - 1 - lp); d[i] = lp * Math.exp(-6.9 * i / len) * Math.min(1, i / (0.004 * sr)); }
    }
    return b;
  }
  const len = Math.max(Math.round(0.1 * sr), Math.round(src.length * (0.12 + 0.88 * t)));
  const L = Math.min(len, src.length), b = ctx.createBuffer(src.numberOfChannels, L, sr);
  const tau = t >= 0.999 ? Infinity : (L / sr) * (0.15 + t * t * 1.2);
  const fade = Math.min(L, Math.round(0.05 * sr));
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const s = src.getChannelData(ch), d = b.getChannelData(ch);
    for (let i = 0; i < L; i++) d[i] = s[i] * Math.exp(-i / sr / tau) * (i > L - fade && t < 0.999 ? (L - i) / fade : 1);
  }
  return b;
}

/* Mode Léger : réponse impulsionnelle écourtée, avec un fondu de fin */
function trimIR(ctx, ir, seconds) {
  const len = Math.round(seconds * ctx.sampleRate);
  if (ir.length <= len) return ir;
  const b = ctx.createBuffer(ir.numberOfChannels, len, ctx.sampleRate), fade = Math.round(0.25 * ctx.sampleRate);
  for (let c = 0; c < ir.numberOfChannels; c++) {
    const s = ir.getChannelData(c), d = b.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = s[i] * Math.min(1, (len - i) / fade);
  }
  return b;
}

/* Étage de saturation. Sans drive : un simple retard égal à celui du WaveShaper
   (moins coûteux, pistes toujours alignées). Les deux chemins se croisent sans clic. */
class Stage {
  constructor(ctx, latency, offline, light) {
    this.ctx = ctx; this.offline = offline; this.latency = latency; this.oversample = light ? 'none' : '4x';
    this.input = ctx.createGain(); this.input.channelCount = 2; this.input.channelCountMode = 'explicit';
    this.output = ctx.createGain();
    this.amount = null; this.on = null; this.clean = null; this.drive = null;
  }
  _path(on) {
    const ctx = this.ctx, g = ctx.createGain();
    if (on) {
      const pre = ctx.createGain(); pre.gain.value = 0.25;
      const sh = ctx.createWaveShaper(); sh.oversample = this.oversample;
      this.input.connect(pre); pre.connect(sh); sh.connect(g); g.connect(this.output);
      return { g, head: pre, nodes: [pre, sh, g], shaper: sh };
    }
    const d = ctx.createDelay(0.05); d.delayTime.value = this.latency / ctx.sampleRate;
    this.input.connect(d); d.connect(g); g.connect(this.output);
    return { g, head: d, nodes: [d, g] };
  }
  set(d) {
    d = Math.round(clamp(d, 0, 1) * 100) / 100;
    if (d === this.amount) return;
    this.amount = d;
    const on = d > 0, key = on ? 'drive' : 'clean', other = on ? 'clean' : 'drive';
    const fresh = !this[key];
    if (fresh) this[key] = this._path(on);
    if (on) this.drive.shaper.curve = curve('d', d);
    if (this.on === on) return;
    const first = this.on === null || this.offline, t = this.ctx.currentTime;
    this.on = on;
    const inn = this[key].g.gain, old = this[other];
    if (first) { inn.value = 1; return; }
    clearTimeout(this.timer);
    inn.cancelScheduledValues(t); inn.setValueAtTime(fresh ? 0 : inn.value, t); inn.linearRampToValueAtTime(1, t + 0.06);
    if (!old) return;
    old.g.gain.cancelScheduledValues(t); old.g.gain.setValueAtTime(old.g.gain.value, t); old.g.gain.linearRampToValueAtTime(0, t + 0.06);
    this.timer = setTimeout(() => {
      this.input.disconnect(old.head); old.nodes.forEach((n) => n.disconnect());
      this[other] = null;
    }, 150);
  }
}

/* ------------------------------------------------------------------ graphe */
class Graph {
  /* light : mode Léger, en direct seulement (voir perf.js) */
  constructor(ctx, offline, onMeter, latency, light, extra = []) {
    this.light = !!light;
    this.extra = extra;                                        // liste figée à la construction
    this.melodic = MELODIC.concat(extra.map((t) => t.id));
    this.names = TRACKS.concat(extra.map((t) => t.id));
    this.ctx = ctx; this.offline = offline; this.synth = {}; this.strip = {}; this.latency = latency;
    this.irKey = null; this.conv = null;
    this.auto = new Set(); this.stem = null;
    const G = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const F = (type, f, q = 0.707) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const S = (c, os = light ? 'none' : '4x') => { const n = ctx.createWaveShaper(); n.curve = c; n.oversample = os; return n; };
    const chain = (...n) => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };

    // sortie
    this.sum = G(1);
    this.djLP = F('lowpass', ctx.sampleRate / 2, 0); this.djHP = F('highpass', 10, 0);
    this.mStage = new Stage(ctx, latency, offline, light);
    this.master = worklet(ctx, 'zik-master', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
      processorOptions: { meter: !offline, params: { glue: 0.3, vol: 1 } }
    });
    chain(this.sum, this.djLP, this.djHP, this.mStage.input);
    chain(this.mStage.output, this.master, ctx.destination);
    if (!offline) {
      this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 2048; this.master.connect(this.analyser);
      this.master.port.onmessage = (e) => onMeter && onMeter(e.data);
    }
    this.tracks = G(1); this.tracks.connect(this.sum);
    this.aud = G(1); this.aud.connect(this.sum);              // écoute des sons, hors mixage

    // réverbération : passe-haut, pré-délai, convolution
    this.revIn = G(1); this.revPre = ctx.createDelay(0.1); this.revPre.delayTime.value = 0.015;
    this.revRet = G(0.9);
    // largeur du retour : 1 = telle quelle, moins = canaux mélangés (nappes d'ambient)
    const split = ctx.createChannelSplitter(2), join = ctx.createChannelMerger(2);
    this.revRet.channelCount = 2; this.revRet.channelCountMode = 'explicit';
    this.revRet.connect(split);
    this.revDirect = []; this.revCross = [];
    for (let c = 0; c < 2; c++) {
      const d = G(1), x = G(0);
      split.connect(d, c); d.connect(join, 0, c); split.connect(x, c); x.connect(join, 0, 1 - c);
      this.revDirect.push(d); this.revCross.push(x);
    }
    join.connect(this.sum);
    chain(this.revIn, F('highpass', 220, 0), this.revPre);

    // délai ping-pong filtré et légèrement saturé dans la boucle
    this.dlyIn = G(1); this.dlyIn.channelCount = 1; this.dlyIn.channelCountMode = 'explicit';
    this.dL = ctx.createDelay(3); this.dR = ctx.createDelay(3);
    this.fbL = G(0.35); this.fbR = G(0.35);
    const merge = ctx.createChannelMerger(2), ret = G(0.9);
    chain(this.dlyIn, F('highpass', 250, 0), this.dL);
    chain(this.dL, F('lowpass', 4200, 0), S(curve('loop', 0), 'none'), this.fbL, this.dR);
    chain(this.dR, F('lowpass', 4200, 0), S(curve('loop', 0), 'none'), this.fbR, this.dL);
    this.dL.connect(merge, 0, 0); this.dR.connect(merge, 0, 1);
    chain(merge, ret, this.sum);

    // effets "à la volée"
    this.throwRev = G(0); this.throwDly = G(0);
    chain(this.tracks, this.throwRev, this.revIn);
    chain(this.tracks, this.throwDly, this.dlyIn);

    for (const name of this.names) this.strip[name] = this.makeStrip(name);
    if (ctx.brancher) ctx.brancher(this);    // programme Windows : effets et vumètres
  }

  /* la tranche d'une piste ; sert aussi à la préécoute d'une piste muette (voir Monitor) */
  makeStrip(name) {
    const ctx = this.ctx, offline = this.offline, latency = this.latency, light = this.light;
    const G = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const F = (type, f, q = 0.707) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const S = (c, os = light ? 'none' : '4x') => { const n = ctx.createWaveShaper(); n.curve = c; n.oversample = os; return n; };
    const chain = (...n) => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };
    const role = (this.extra.find((t) => t.id === name) || { role: name }).role;
    const s = {
      role, stage: new Stage(ctx, latency, offline, light), cut: F('lowpass', ctx.sampleRate / 2, 0), duck: G(1),
      pan: ctx.createStereoPanner(), vol: G(1), rev: G(0), dly: G(0)
    };
    s.input = s.stage.input; s.input.gain.value = LEVEL[role];
    if (name === 'drums') {
      // saturation parallèle (même suréchantillonnage, donc alignée) puis compression
      s.glue = worklet(ctx, 'zik-glue', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit' });
      s.parPre = G(0.25); s.par = S(curve('par', 0)); s.parGain = G(0.2);
      chain(s.input, s.parPre, s.par, s.parGain, s.glue);
      chain(s.stage.output, s.glue, s.cut);
    } else s.stage.output.connect(s.cut);
    chain(s.cut, s.duck, s.pan, s.vol, this.tracks);
    if (WIDEN_HP[role] && !light) s.wide = this.widener(s.pan, s.vol, WIDEN_HP[role], role === 'lead' ? 1 : 0);
    chain(s.vol, s.rev, this.revIn);
    chain(s.vol, s.dly, this.dlyIn);
    return s;
  }

  /* Préécoute : chemin parallèle d'une piste muette ou écartée par un solo, pour les sons joués à la main.
     La tranche du mixage reste fermée (la lecture ne ressort pas). Créé seulement au premier son joué. */
  monitorStrip(p, name) {
    const m = this.mon || (this.mon = new Monitor(this));
    clearTimeout(m.timers[name]); delete m.timers[name];
    if (!m.strip[name]) {
      m.strip[name] = this.makeStrip(name);
      this.first = true;
      this.applyMonitor(p, name);
      this.first = false;
    }
    return m;
  }

  applyMonitor(p, name) {
    const s = this.mon.strip[name], x = (p.mix || {})[name] || {};
    this.set(s.vol.gain, fader(x.vol));
    this.applyStrip(s, name, x, false);
    if (s.wide) this.set(s.wide.gain, this.width(p, name));
  }

  dropMonitor(name) {
    const m = this.mon, s = m && m.strip[name];
    if (!s) return;
    clearTimeout(s.stage.timer);
    for (const n of [s.duck, s.vol, s.rev, s.dly]) n.disconnect();
    if (s.glue) { s.glue.port.postMessage({ type: 'dispose' }); s.glue.disconnect(); m.voicePan = {}; }
    if (m.synth[name]) { m.synth[name].port.postMessage({ type: 'dispose' }); m.synth[name].disconnect(); delete m.synth[name]; delete m.sent[name]; }
    if (m.mods[name]) { m.mods[name].inst.dispose(); delete m.mods[name]; }
    delete m.strip[name];
  }

  /* côté = copie mono filtrée, déphasée par des passe-tout et légèrement retardée */
  widener(from, to, freq, variant) {
    const ctx = this.ctx, mono = ctx.createGain();
    mono.channelCount = 1; mono.channelCountMode = 'explicit';
    from.connect(mono);
    let last = mono;
    const add = (type, f, q) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; last.connect(n); last = n; };
    add('highpass', freq, 0); add('highpass', freq, 0);
    for (const f of variant ? [820, 2100, 5200] : [610, 1500, 3900]) add('allpass', f, 0.9);
    const delay = ctx.createDelay(0.05); delay.delayTime.value = variant ? 0.0113 : 0.0087;
    const amount = ctx.createGain(), inv = ctx.createGain(), merge = ctx.createChannelMerger(2);
    amount.gain.value = 0; inv.gain.value = -1;
    last.connect(delay); delay.connect(amount);
    amount.connect(merge, 0, 0); amount.connect(inv); inv.connect(merge, 0, 1);
    merge.connect(to);
    return amount;
  }

  void() {
    if (!this._void) this._void = this.ctx.createGain();
    return this._void;
  }

  /* entrée d'une voix de batterie, à sa place dans l'image stéréo */
  drumInput(voice) {
    const pan = DRUM_PAN[voice], input = this.strip.drums.input;
    if (!pan) return input;
    this.voicePan = this.voicePan || {};
    if (!this.voicePan[voice]) {
      const n = this.ctx.createStereoPanner();
      n.channelCount = 2; n.channelCountMode = 'explicit';     // gain unité au centre, même pour un son mono
      n.pan.value = pan; n.connect(input);
      this.voicePan[voice] = n;
    }
    return this.voicePan[voice];
  }

  makeSynth(track, params, events) {
    const n = worklet(this.ctx, 'zik-synth', {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      processorOptions: { piste: track, params: params || {}, events: events || [], poly: this.light ? Zik.perf.LIGHT.poly : 0 }
    });
    n.connect(this.strip[track].input);
    this.synth[track] = n;
    return n;
  }

  /* entrée pour une source extérieure (Strudel) : elle passe par la saturation et le limiteur de sortie,
     retardée comme les pistes pour rester en phase avec elles */
  external(name) {
    this.ext = this.ext || {};
    if (!this.ext[name]) {
      const g = this.ctx.createGain(), d = this.ctx.createDelay(0.05);
      d.delayTime.value = this.latency / this.ctx.sampleRate;
      g.channelCount = 2; g.channelCountMode = 'explicit';
      g.connect(d); d.connect(this.sum);
      this.ext[name] = g;
    }
    return this.ext[name];
  }

  set(param, v) {
    if (this.offline || this.first) { param.value = v; return; }
    param.setTargetAtTime(v, this.ctx.currentTime, 0.015);
  }

  apply(p, immediate) {
    this.first = immediate;
    const mix = p.mix || {}, fx = p.fx || {}, m = p.master || {}, ny = this.ctx.sampleRate / 2;
    for (const name of this.names) {
      const s = this.strip[name], x = mix[name] || {};
      const audible = this.audible(p, name);
      if (!audible || !this.auto.has(name + '.vol')) this.set(s.vol.gain, audible ? fader(x.vol) : 0);
      this.applyStrip(s, name, x, this.auto.has(name + '.cut'));
    }
    // largeur selon le style ; un son déjà large par l'unisson est moins élargi
    const w = Object.assign({ rev: 1 }, WIDTH, STYLE_WIDTH[p.style]);
    for (const name of this.names) {
      const s = this.strip[name];
      if (s.wide) this.set(s.wide.gain, this.width(p, name));
    }
    for (let c = 0; c < 2; c++) { this.set(this.revDirect[c].gain, (1 + w.rev) / 2); this.set(this.revCross[c].gain, (1 - w.rev) / 2); }
    const sd = stepDuration(p);
    const beats = { '1/4': 4, '1/8d': 3, '1/8': 2, '1/16': 1 }[fx.dlyTime] || 3;
    this.set(this.dL.delayTime, Math.min(2.9, beats * sd));
    this.set(this.dR.delayTime, Math.min(2.9, beats * sd));
    this.set(this.fbL.gain, clamp(num(fx.dlyFb, 0.35), 0, 0.9));
    this.set(this.fbR.gain, clamp(num(fx.dlyFb, 0.35), 0, 0.9));
    const dj = clamp(num(m.dj, 0), -1, 1);
    if (!this.auto.has('dj') && !this.handDj) {
      const f = djValues(dj, ny);
      this.set(this.djLP.frequency, f.lp); this.set(this.djHP.frequency, f.hp);
      this.set(this.djLP.Q, f.qlp); this.set(this.djHP.Q, f.qhp);
    }
    this.mStage.set(this.stem ? 0 : clamp(num(m.drive, 0), 0, 1) * 0.6);   // saturation générale : pas sur une piste seule
    const pp = { glue: clamp(num(m.glue, 0.3), 0, 1), vol: fader(m.vol) * LEVEL.master };
    if (this.offline || immediate) this.masterParams = pp;
    this.master.port.postMessage({ type: 'params', p: pp });
    if (this.ctx.effets) this.ctx.effets(this, p);
    if (this.mon) for (const name in this.mon.strip) this.applyMonitor(p, name);
    this.first = false;
  }

  applyStrip(s, name, x, autoCut) {
    const ny = this.ctx.sampleRate / 2;
    this.set(s.pan.pan, clamp(num(x.pan, 0), -1, 1));
    this.set(s.rev.gain, Math.pow(clamp(num(x.rev, 0), 0, 1), 1.5));
    this.set(s.dly.gain, Math.pow(clamp(num(x.dly, 0), 0, 1), 1.5));
    if (!autoCut) this.set(s.cut.frequency, cutFreq(clamp(num(x.cut, 1), 0, 1), ny));
    const d = clamp(num(x.drive, 0), 0, 1);
    s.stage.set(d);
    if (name === 'drums') this.set(s.parGain.gain, 0.16 + 0.4 * d);
  }

  width(p, name) {
    const w = Object.assign({}, WIDTH, STYLE_WIDTH[p.style]);
    const q = p.params && p.params[name], sound = String((p.sound && p.sound[name]) || '');
    const native = q && !/^(smp|user|mod):/.test(sound) && q.uni > 1 ? clamp(num(q.width, 0), 0, 1) : 0;
    return w[this.strip[name].role] * (1 - 0.4 * native);
  }

  audible(p, name) {
    const mix = p.mix || {}, x = mix[name] || {}, solo = this.names.some((t) => mix[t] && mix[t].solo);
    return !this.extSolo && !x.mute && (!solo || !!x.solo) && (!this.stem || !this.stem.track || this.stem.track === name);
  }

  /* ---- automation du morceau : mêmes rampes en direct et hors ligne ---- */
  /* retard entre un évènement et son passage dans les nœuds automatisés */
  autoLag(key) { return (key === 'vol' ? 2 : 1) * this.latency / this.ctx.sampleRate; }
  autoParams(p, key, v) {
    const cible = Zik.song.TARGETS[key];
    if (cible && cible.track && !this.strip[cible.track]) return [];
    const ny = this.ctx.sampleRate / 2;
    if (key === 'dj') {
      const f = djValues(v, ny);
      return [[this.djLP.frequency, f.lp, true], [this.djHP.frequency, f.hp, true], [this.djLP.Q, f.qlp], [this.djHP.Q, f.qhp]];
    }
    if (key === 'vol') return [[this.master.parameters.get('level'), fader(v) * LEVEL.master]];
    const T = Zik.song.TARGETS[key], s = this.strip[T.track];
    if (T.key === 'cut') return [[s.cut.frequency, cutFreq(v, ny), true]];
    return this.audible(p, T.track) ? [[s.vol.gain, fader(v)]] : [];
  }
  /* fige un paramètre à sa valeur du moment et retire ce qui était programmé */
  hold(param, t) {
    if (this.offline) return;
    if (param.cancelAndHoldAtTime) param.cancelAndHoldAtTime(t);
    else { const v = param.value; param.cancelScheduledValues(t); param.setValueAtTime(v, t); }
  }
  holdDj(t) { for (const a of [this.djLP.frequency, this.djHP.frequency, this.djLP.Q, this.djHP.Q]) this.hold(a, t); }
  /* retire ce qui est programmé pour un effet (direct seulement) */
  unschedule(name, t) {
    const a = name === 'rev' ? this.throwRev.gain : name === 'dly' ? this.throwDly.gain : this.master.parameters.get(FX_PARAM[name]);
    if (a) a.cancelScheduledValues(t);
  }
  /* cibles suivies ; x = mesure où commence la lecture. Les cibles abandonnées reviennent à la console (apply). */
  setAuto(p, keys, x) {
    const next = new Set(keys), now = this.ctx.currentTime;
    for (const key of this.auto) {
      if (next.has(key)) continue;
      if (key === 'vol') {
        const a = this.master.parameters.get('level');
        a.cancelScheduledValues(now); a.setValueAtTime(-1, now);
      } else if (key === 'dj') { if (!this.handDj) this.holdDj(now); }
      else {
        const T = Zik.song.TARGETS[key], s = T && this.strip[T.track];
        if (s) this.hold(T.key === 'cut' ? s.cut.frequency : s.vol.gain, now);
      }
    }
    for (const key of next) {
      if (this.auto.has(key) || (key === 'dj' && this.handDj)) continue;
      for (const [a, v] of this.autoParams(p, key, curveValue(p, key, x))) {
        this.hold(a, now);
        if (key === 'vol' || this.offline) a.setValueAtTime(v, now);
        else { a.setValueAtTime(a.value, now); a.linearRampToValueAtTime(v, now + 0.02); }
      }
    }
    this.auto = next;
  }
  /* un pas du morceau, de la mesure x à x + 1/16 ; t = temps du pas, sans swing */
  autoStep(p, x, t, sd, gx = x) {
    for (const key of this.auto) {
      if (key === 'dj' && this.handDj) continue;          // le filtre tenu à la main a la priorité
      const at = t + this.autoLag(key);
      for (let i = 0; i <= 4; i++) {
        const bar = x + i / 64;
        const v = curveValue(p, key, key === 'dj' && p.gestes ? gx + i / 64 : bar, i === 4), when = i ? at + sd * i / 4 : at + 0.004;
        for (const [a, value, expo] of this.autoParams(p, key, v)) {
          if (expo) a.exponentialRampToValueAtTime(Math.max(1, value), when);
          else a.linearRampToValueAtTime(value, when);
        }
      }
    }
  }

  /* Un geste à l'instant t (temps des évènements du séquenceur), en direct comme dans un rendu.
     name : 'rev' | 'dly' | 'low' | 'stop' | 'chop' | 'crush' (value : vrai = tenu) ou 'dj' (value : -1 à 1,
     null = réglage du projet). info : { sd : durée d'un pas, grid : instant d'un pas quelconque, p : projet }.
     Le roll est une affaire de séquenceur : voir Engine.gesture et l'option gestures de render. */
  gesture(name, value, t, info = {}) {
    if (name === 'rev' || name === 'dly') {
      const g = name === 'dly' ? this.throwDly.gain : this.throwRev.gain;
      g.setTargetAtTime(value ? (name === 'dly' ? 0.7 : 0.9) : 0, t, value ? 0.01 : 0.03);
      return;
    }
    if (name === 'dj') {
      const v = clamp(num(value, num(info.p && info.p.master && info.p.master.dj, 0)), -1, 1);
      for (const [a, x] of this.autoParams(info.p, 'dj', v)) a.setTargetAtTime(x, t + this.autoLag('dj'), 0.015);
      return;
    }
    const par = this.master.parameters, a = par.get(FX_PARAM[name]);
    if (!a) return;                                   // pistes séparées : pas de maître
    const lag = this.autoLag('vol'), at = t + lag, sd = info.sd || 0.125;
    if (value && name === 'stop') par.get('fxStopDur').setValueAtTime(clamp(sd * 4, 0.35, 1), at);
    if (value && name === 'chop') {
      const off = ((num(info.grid, t) + lag) % sd + sd) % sd;
      par.get('fxChopPer').setValueAtTime(sd, at);
      par.get('fxChopOff').setValueAtTime(off, at);
    }
    a.setValueAtTime(value ? 1 : 0, at);
  }

  setIR(irBuffer, key) {
    if (this.irKey === key) return;
    this.irKey = key;
    const ctx = this.ctx, conv = ctx.createConvolver(), g = ctx.createGain();
    conv.buffer = irBuffer;
    this.revPre.connect(conv); conv.connect(g); g.connect(this.revRet);
    const old = this.conv;
    this.conv = { conv, g };
    if (!old || this.offline) return;
    const t = ctx.currentTime;                          // fondu enchaîné sans clic
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + 0.08);
    old.g.gain.setValueAtTime(1, t); old.g.gain.linearRampToValueAtTime(0, t + 0.08);
    setTimeout(() => { try { this.revPre.disconnect(old.conv); } catch (e) { /* déjà retiré */ } old.conv.disconnect(); old.g.disconnect(); }, 200);
  }
}

/* Ce que le lecteur de notes voit d'un graphe, pour les seules tranches de préécoute. */
class Monitor {
  constructor(g) {
    this.ctx = g.ctx; this.latency = g.latency; this.light = g.light; this.stem = null;
    this.melodic = g.melodic; this.names = g.names; this.extra = g.extra;
    this.strip = {}; this.synth = {}; this.mods = {}; this.sent = {}; this.timers = {}; this.voicePan = {};
    this.player = null;
  }
}
Monitor.prototype.drumInput = Graph.prototype.drumInput;

/* ------------------------------------------------------- lecteur de notes */
/* Programme les évènements sur un graphe (direct ou hors ligne). */
/* un son d'un kit ou d'un instrument : fichier livré, ou son de la bibliothèque */
const refOf = (f) => (f.startsWith('user:') || f.startsWith('file:') ? f : 'file:' + f);
Zik.refOf = refOf;

class Player {
  constructor(engine, graph) {
    this.engine = engine; this.g = graph; this.ctx = graph.ctx;
    this.active = new Set(); this.groups = {}; this.events = {};
    for (const tr of graph.melodic) this.events[tr] = [];
    this.reset();
  }
  reset() { this.rand = rng(1234); this.rr = new Map(); this.slide = false; }

  /* source + enveloppe + coupure ; tous les fondus sont sans clic */
  spawn(o) {
    const ctx = this.ctx, t = o.t, rate = o.rate || 1, offset = o.offset || 0;
    let dur = o.loop ? 120 : (o.buffer.duration - offset) / rate;       // une boucle tient tant que la note dure
    if (o.length != null) dur = Math.min(dur, o.length);
    if (!(dur > 0.001)) return null;
    const src = ctx.createBufferSource(); src.buffer = o.buffer; src.playbackRate.value = rate;
    if (o.loop) { src.loop = true; src.loopStart = o.loop.start; src.loopEnd = o.loop.end; }
    const env = ctx.createGain(), choke = ctx.createGain();
    src.connect(env); env.connect(choke); choke.connect(o.dest);
    const fin = Math.min(o.fadeIn == null ? 0.0004 : o.fadeIn, dur / 3);
    env.gain.value = 0;
    env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(o.gain, t + fin);
    let end = t + dur;
    if (o.decay != null) {
      const hold = o.decay.hold, tau = o.decay.tau;
      env.gain.setTargetAtTime(0, t + Math.max(fin, hold), tau);
      end = Math.min(end, t + Math.max(fin, hold) + tau * 7);
    }
    /* descente vers le maintien d'une enveloppe de SoundFont */
    if (o.sus) env.gain.setTargetAtTime(o.gain * o.sus.level, t + Math.max(fin, o.sus.at), o.sus.tau);
    const v = { src, env, choke, start: t, end, choked: Infinity };
    if (o.sus) v.attack = fin;
    this.endFade(v, end);
    src.start(t, offset); src.stop(end + 0.002);
    this.active.add(v);
    src.onended = () => { this.active.delete(v); choke.disconnect(); };
    return v;
  }
  endFade(v, end) {
    const f = Math.min(0.003, (end - v.start) / 2);
    v.choke.gain.setValueAtTime(1, end - f);
    v.choke.gain.linearRampToValueAtTime(0, end);
    v.end = end;
  }
  cut(v, t, fade = 0.003) {
    if (!v || t >= v.end || t >= v.choked) return;
    v.choked = t;
    const g = v.choke.gain;
    g.cancelScheduledValues(t);
    if (t <= v.start) { v.src.stop(v.start); v.end = v.start; return; }
    g.setValueAtTime(1, t); g.linearRampToValueAtTime(0, t + fade);
    v.src.stop(t + fade + 0.001); v.end = t + fade;
  }
  release(v, t, rel) {
    if (!v || t >= v.end) return;
    t = Math.max(t, v.start + 0.004, v.start + (v.attack || 0) + 0.001);
    if (v.attack != null) v.env.gain.cancelScheduledValues(t);
    v.env.gain.setTargetAtTime(0, t, rel / 4);
    const end = Math.min(v.end, t + rel * 1.6);
    v.choke.gain.cancelScheduledValues(t);
    this.endFade(v, end);
    v.src.stop(end + 0.002);
  }
  /* liste des voix d'un groupe, avec limite de polyphonie */
  group(key, t) {
    const list = (this.groups[key] || []).filter((v) => v.end > t && v.choked > t);
    this.groups[key] = list;
    return list;
  }
  add(key, v, max) {
    if (!v) return v;
    const list = this.group(key, v.start);
    while (list.length >= max) this.cut(list.shift(), v.start);
    list.push(v);
    return v;
  }
  pick(files, key) {
    const i = this.rr.get(key) || 0;
    this.rr.set(key, i + 1);
    return files[i % files.length];
  }

  drum(p, voice, vel, t, opts) {
    if (this.only === 'synth') return null;
    const E = this.engine, vp = (p.voices && p.voices[voice]) || {}, dest = (opts && opts.dest) || this.g.drumInput(voice);
    vel = clamp(vel, 0, 1);
    if (!vel) return null;
    // piste séparée d'une voix : les autres sonnent « dans le vide », pour garder les mêmes tirages et étouffements
    const only = this.g.stem && this.g.stem.voice;
    const muted = only && voice !== only && !(opts && opts.dest);
    let buf = null, gain = 1;
    const kitId = (opts && opts.kit) || E.kitFor(p);
    if (vp.sample && !(opts && opts.kit)) buf = E.cached(vp.sample, this.ctx.sampleRate);
    else {
      const kit = E.kit(kitId), kv = kit && kit.voices && kit.voices[voice];
      if (kv && kv.layers && kv.layers.length) {
        let li = kv.layers.findIndex((l) => vel <= l.vmax + 1e-6);
        if (li < 0) li = kv.layers.length - 1;
        const file = this.pick(kv.layers[li].files, kitId + voice + li);
        buf = E.cached(refOf(file), this.ctx.sampleRate);
        gain = num(kv.gain, 1) * num(kit.gain, 1);
      }
    }
    if (!buf) return null;
    const amp = gain * Math.pow(vel, 1.6) * Math.pow(10, (this.rand() - 0.5) * 0.04) * Math.pow(num(vp.vol, 1), 2);
    const rate = Math.pow(2, (num(vp.tune, 0) + (this.rand() - 0.5) * 0.06) / 12);
    const decay = clamp(num(vp.decay, 1), 0.05, 1);
    const dur = buf.duration / rate;
    let dec = null;
    if (decay < 0.995) { const T = 0.03 + (dur - 0.03) * decay * decay; dec = { hold: T * 0.3, tau: Math.max(0.004, T * 0.22) }; }
    // chh étouffe ohh ; kick et ohh se coupent eux-mêmes
    if (voice === 'chh' || voice === 'ohh') for (const v of this.group('d:ohh', t)) this.cut(v, t, 0.004);
    if (voice === 'kick') for (const v of this.group('d:kick', t)) this.cut(v, t, 0.004);
    return this.add('d:' + voice, this.spawn({ buffer: buf, t, rate, gain: amp, dest: muted ? this.g.void() : dest, decay: dec }), 12);
  }

  /* note d'un instrument échantillonné ou d'un son utilisateur ; off = null : tenue */
  sampleNote(track, sound, midi, vel, t, off) {
    const E = this.engine, sr = this.ctx.sampleRate;
    let buf, rate, gain, rel = 0.15, key, play = null;
    if (sound.startsWith('smp:')) {
      const inst = E.instrument(sound.slice(4));
      if (!inst || !inst.zones || !inst.zones.length) return null;
      const keys = (q) => midi >= q.lo && midi <= q.hi, v127 = Math.max(1, Math.round(vel * 127));
      let z = inst.zones.find((q) => keys(q) && (q.vlo == null || (v127 >= q.vlo && v127 <= q.vhi))) || inst.zones.find(keys);
      if (!z) z = inst.zones.reduce((a, b) => (Math.abs(b.root - midi) < Math.abs(a.root - midi) ? b : a));
      let li = z.layers.findIndex((l) => vel <= l.vmax + 1e-6);
      if (li < 0) li = z.layers.length - 1;
      buf = E.cached(refOf(this.pick(z.layers[li].files, sound + z.root + ':' + li)), sr);
      play = z.play || null;
      rate = Math.pow(2, (midi - z.root) / 12 + (play ? play.tune / 1200 : 0));
      gain = num(inst.gain, 1) * (play ? play.gain : 1); rel = play ? play.r : num(inst.release, 0.25); key = sound;
    } else {
      buf = E.cached(sound, sr);
      const meta = E.meta.get(sound);
      rate = Math.pow(2, (midi - num(meta && meta.root, 60)) / 12);
      gain = 1; key = sound;
    }
    if (!buf) return null;
    const amp = gain * LEVEL.sample * Math.pow(vel, 1.5) * Math.pow(10, (this.rand() - 0.5) * 0.03);
    rate *= Math.pow(2, (this.rand() - 0.5) * 0.04 / 12);
    const o = { buffer: buf, t, rate, offset: play ? 0 : buf._onset || 0, gain: amp, fadeIn: 0.002, dest: this.g.strip[track].input };
    if (play) {
      o.fadeIn = clamp(play.a, 0.002, 2);
      if (play.ls != null && play.le <= buf.duration + 0.001 && play.le > play.ls) o.loop = { start: play.ls, end: Math.min(play.le, buf.duration) };
      if (play.s < 0.999) o.sus = { at: o.fadeIn + play.h, tau: Math.max(0.005, play.d / 4), level: play.s };
    }
    const v = this.add(key, this.spawn(o), POLY_SMP);
    if (v && off != null) this.release(v, off, rel);
    if (v) v.rel = rel;
    return v;
  }

  slice(p, i, vel, t, gateDur, dest, forceGate) {
    if (this.only === 'synth') return null;
    const E = this.engine, s = p.slicer || {};
    if (!s.sample) return null;
    let buf = E.cached(s.sample, this.ctx.sampleRate);
    if (!buf) return null;
    const pts = (s.points && s.points.length ? s.points.slice() : [0]).sort((a, b) => a - b);
    if (i < 0 || i >= pts.length) return null;
    let start = clamp(pts[i], 0, buf.duration), end = i + 1 < pts.length ? clamp(pts[i + 1], 0, buf.duration) : buf.duration;
    if (end - start < 0.002) return null;
    let rate = Math.pow(2, num(s.tune, 0) / 12);
    const want = E.stretchWanted(p);
    const done = want && E.stretched(s.sample, this.ctx.sampleRate, want);
    if (done) {          // son étiré : les coupes suivent son rapport ; le reste (hors 0,5 à 2) passe par la vitesse
      start *= done.ratio; end = Math.min(done.buf.duration, end * done.ratio); buf = done.buf;
      if (Math.abs(want.asked - want.ratio) > 1e-4) rate *= want.ratio / want.asked;
    } else if (s.stretch) rate *= num(p.bpm, s.stretch) / s.stretch;     // calage au tempo par la vitesse
    let offset = start;
    if (s.rev && s.rev.indexOf(i) >= 0) { offset = buf.duration - end; buf = E.reversed(buf); }
    let length = (end - start) / rate;
    if ((s.gate || forceGate) && gateDur) length = Math.min(length, gateDur);
    const decay = clamp(num(s.decay, 1), 0, 1);
    let dec = null;
    if (decay < 0.995) { const T = 0.02 + length * decay * decay; dec = { hold: T * 0.3, tau: Math.max(0.004, T * 0.22) }; }
    for (const v of this.group('slice', t)) this.cut(v, t, 0.003);
    return this.add('slice', this.spawn({ buffer: buf, t, rate, offset, length, gain: LEVEL.slice * Math.pow(clamp(vel, 0, 1), 1.5),
      fadeIn: 0.001, decay: dec, dest: dest || this.g.strip.slices.input }), 4);
  }

  duck(p, t) {
    if (this.only === 'synth') return;
    const lat = this.g.latency / this.ctx.sampleRate;
    const rel = clamp(0.18 * 124 / num(p.bpm, 124), 0.09, 0.3);
    for (const name of this.g.names) {
      if (name === 'drums') continue;
      const d = clamp(num(p.mix && p.mix[name] && p.mix[name].duck, 0), 0, 1);
      if (d < 0.01) continue;
      const g = this.g.strip[name].duck.gain;
      g.setTargetAtTime(1 - 0.92 * d, t + lat, 0.0006);
      g.setTargetAtTime(1, t + lat + 0.014, rel / 3.5);
    }
  }

  /* note mélodique, quel que soit le type de son */
  note(p, track, midi, vel, t, off, opts) {
    // programme Windows : un VST prend la place du son de la piste
    const sound = this.ctx.instrument && this.ctx.instrument(track) ? '' : String((p.sound && p.sound[track]) || '');
    if (sound.startsWith('smp:') || sound.startsWith('user:')) { if (this.only !== 'synth') this.sampleNote(track, sound, midi, vel, t, off); return; }
    if (sound.startsWith('mod:')) {
      if (this.only === 'synth') return;
      const m = this.engine.modFor(this.g, track);
      if (!m) return;
      const par = m.inst.node && m.inst.node.parameters;
      if (opts && opts.legato && par && par.get('pitch') && par.get('gate')) {   // liaison sans redéclenchement
        par.get('gate').cancelScheduledValues(t);
        par.get('pitch').setValueAtTime((midi - 60) / 12, t);
      } else m.inst.noteOn(midi, vel, t);
      m.lastOn = Math.max(m.lastOn || 0, t);
      if (off != null) m.inst.noteOff(off);
      return;
    }
    if (this.only === 'rest' || !this.events[track]) return;
    const early = 11.5 / this.ctx.sampleRate;             // retard du décimateur du synthé
    this.events[track].push({ type: 'on', t: Math.max(0, t - early), n: midi, v: vel,
      end: off == null ? null : Math.max(0, off - early), legato: !!(opts && opts.legato) });
  }

  /* un pas du séquenceur ; grid = temps du pas sans swing */
  step(p, pi, step, grid, opts) {
    const pat = p.patterns && p.patterns[pi];
    if (!pat) return;
    const sd = stepDuration(p), len = patternLength(pat), s = step % len;
    const t = grid + swingOffset(p, step, sd);
    const maxLen = (opts && opts.maxLen) || 64;
    const at = (n) => grid + n * sd + swingOffset(p, step + n, sd);   // temps n pas plus loin
    const mix = p.mix || {}, solo = this.g.names.some((k) => mix[k] && mix[k].solo);
    const audible = (k) => !(mix[k] && mix[k].mute) && (!solo || (mix[k] && mix[k].solo));
    // détails du pas : chance et « une fois sur », tirés de (motif, piste, pas, passage)
    const loop = (opts && opts.loop) || 0, St = Zik.steps;
    const mod = (k, x) => (St ? St.get(pat, k, x) : null);
    const plays = (k, x, n) => !St || St.plays(pat, pi, k, x, n == null ? loop : n);

    for (const voice of VOICES) {
      const row = pat.drums && pat.drums[voice];
      const vel = row ? row[s] : 0;
      if (!vel) continue;
      if (p.voices && p.voices[voice] && p.voices[voice].mute) continue;
      if (!plays(voice, s)) continue;
      const m = mod(voice, s);
      for (const h of m ? St.hits(m, vel) : [{ at: 0, v: vel }]) {
        this.drum(p, voice, h.v, t + h.at * sd);
        if (voice === 'kick' && audible('drums')) this.duck(p, t + h.at * sd);
      }
    }
    const b = pat.bass && pat.bass[s];
    if (b && !plays('bass', s)) this.slide = false;
    else if (b) {
      const n = Math.min(maxLen, Math.max(1, b.len || 1));
      let off = at(n) - 0.006, slideOn = false;
      if (b.slide && maxLen >= 64) {
        for (let d = 1; d <= len; d++) {
          const q = (s + d) % len;
          if (pat.bass[q]) {
            if (plays('bass', q, s + d >= len ? loop + 1 : loop)) { off = at(d) + sd * 0.8; slideOn = true; }
            break;
          }
        }
      }
      this.note(p, 'bass', b.n, num(b.v, 0.8), t, off, { legato: this.slide });
      this.slide = slideOn;
    }
    const c = pat.chords && pat.chords[s];
    if (c && c.n && plays('chords', s)) {
      const off = at(Math.min(maxLen, Math.max(1, c.len || 1))) - 0.008;
      const notes = String((p.sound && p.sound.chords) || '').startsWith('mod:') ? [Math.max(...c.n)] : c.n;
      for (const n of notes) this.note(p, 'chords', n, num(c.v, 0.7), t, off);
    }
    const l = pat.lead && pat.lead[s];
    if (l && plays('lead', s)) this.note(p, 'lead', l.n, num(l.v, 0.8), t, at(Math.min(maxLen, Math.max(1, l.len || 1))) - 0.006);
    for (const { id, role } of this.g.extra) {
      const e = pat[id] && pat[id][s];
      if (!e || !plays(id, s)) continue;
      const off = at(Math.min(maxLen, Math.max(1, e.len || 1))) - 0.007;
      if (role !== 'chords') this.note(p, id, e.n, num(e.v, 0.8), t, off);
      else {
        const notes = String((p.sound && p.sound[id]) || '').startsWith('mod:') ? [Math.max(...e.n)] : e.n;
        for (const n of notes) this.note(p, id, n, num(e.v, 0.7), t, off);
      }
    }
    const sl = pat.slices && pat.slices[s];
    if (sl && plays('slices', s)) {
      const m = mod('slices', s), dur = Math.min(maxLen, sl.len || 1) * sd;
      if (!m || !m.r) this.slice(p, sl.s, num(sl.v, 0.8), t, dur);
      else for (const [k, h] of St.hits(m, num(sl.v, 0.8)).entries()) {
        // chaque coup coupe le précédent ; le dernier garde la fin de la durée écrite
        const last = k === m.r - 1;
        this.slice(p, sl.s, h.v, t + h.at * sd, last ? Math.max(sd / m.r, dur - h.at * sd) : sd / m.r, null, !last);
      }
    }
  }

  /* envoie les évènements de synthé au worklet (direct) */
  flush() {
    for (const tr of this.g.melodic) {
      const ev = this.events[tr];
      if (ev.length && this.g.synth[tr]) this.g.synth[tr].port.postMessage({ type: 'events', events: ev });
      this.events[tr] = [];
    }
  }

  stopAll() {
    const now = this.ctx.currentTime;
    for (const v of this.active) {
      if (v.start >= now) this.cut(v, v.start);
      else this.cut(v, now, 0.015);
    }
    this.groups = {}; this.slide = false;
    for (const tr of this.g.melodic) {
      this.events[tr] = [];
      if (this.g.synth[tr]) this.g.synth[tr].port.postMessage({ type: 'release' });
      const m = this.g.mods && this.g.mods[tr];
      if (m && m.inst) {
        const par = m.inst.node && m.inst.node.parameters;
        if (par) for (const k of ['gate', 'pitch', 'vel', 'trig']) if (par.get(k)) {
          const a = par.get(k), keep = a.value;
          a.cancelScheduledValues(now);
          a.setValueAtTime(k === 'gate' ? 0 : keep, now);
        }
        m.inst.noteOff(now);
      }
    }
    for (const name of this.g.names) {
      if (!this.g.strip[name]) continue;               // préécoute : seules les tranches ouvertes
      const g = this.g.strip[name].duck.gain;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(1, now, 0.02);
    }
  }
}

/* ------------------------------------------------------------------ moteur */
class Engine {
  constructor(opts = {}) {
    const base = opts.base || SCRIPT || location.href;
    this.workletUrl = opts.workletUrl || new URL('worklets.js', base).href;
    this.samplesUrl = opts.samplesUrl || new URL('../samples/', base).href;
    this.ctx = null; this.graph = null; this.player = null; this.project = null;
    this.manifest = { kits: [], instruments: [], irs: [] };
    this.missing = [];
    this.playing = false;
    this.meta = new Map();
    this.latency = new Map();          // retard des WaveShaper par fréquence
    this._packs = new Map(); this._index = null;
    this._raw = new Map(); this._buf = new Map(); this._dec = new Map(); this._rev = new WeakMap();
    this._meter = { l: 0, r: 0, peak: 0, gr: 0 };
    this._listeners = new Set(); this._count = 0; this._extSolo = false;
    this._held = new Map(); this._pos = []; this._kitId = null; this._slices = {};
    this._stretch = new Map(); this._stretchLast = new Map(); this._stretchJobs = new Map(); this._loops = new Array(PATTERNS).fill(0);
    this.metronome = { on: false, vol: 0.6 }; this._clicks = []; this._startAt = 0;
    this._bend = { bass: 0, chords: 0, lead: 0 };
    this.mode = 'pattern'; this.slot = 0; this.queued = null; this.chainIndex = 0; this.roll = null;
    this._hand = {}; this._song = {}; this._songRoll = null; this._wraps = 0;   // gestes : tenus à la main, joués par le morceau
    this._rolls = []; this._chop = false;
    this._watchLibrary();
  }

  _watchLibrary() {
    if (this._libWatched || !(Zik.library && Zik.library.on)) return;
    this._libWatched = true;
    Zik.library.on(async () => {
      await this._userDefs(this.manifest);
      for (const k of [...this._raw.keys()]) if (k.startsWith('user:')) this._raw.delete(k);
      for (const k of [...this._buf.keys()]) if (k.includes('|user:')) { this._buf.delete(k); this._dec.delete(k); }
      for (const m of [this._stretch, this._stretchLast]) for (const k of [...m.keys()]) if (k.includes('|user:')) m.delete(k);
      if (this.project && this.graph) this._reload();
    });
  }

  async init() {
    if (this.ctx && this._ready) { this._resume(); return this._ready; }
    if (this._ready) return this._ready;
    const natif = Zik.natif;              // programme de bureau : le son est calculé hors de la page
    const AC = natif ? natif.AudioContext : window.AudioContext || window.webkitAudioContext;
    if (!AC || !(natif || window.AudioWorkletNode)) {
      throw new Error('Ce navigateur ne permet pas de produire le son (AudioWorklet absent). ' +
        'Utilisez une version récente de Chrome, Edge, Firefox ou Safari, sur une page en https.');
    }
    this.light = !!(Zik.perf && Zik.perf.light());
    const ctx = this.light ? Zik.perf.context(AC) : new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this._resume();
    try {                                   // déblocage du son sur iOS
      const s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, ctx.sampleRate); s.connect(ctx.destination); s.start(0);
    } catch (e) { /* sans importance */ }
    this._unlock = () => this._resume();
    for (const ev of ['pointerdown', 'touchend', 'keydown']) window.addEventListener(ev, this._unlock, true);
    this._sent = {};
    this._ready = (async () => {
      await addWorklet(ctx, this.workletUrl);
      const latency = this.light ? 0 : ctx.shaperLatency != null ? ctx.shaperLatency : await shaperLatency(ctx.sampleRate);   // Léger : pas de suréchantillonnage
      await this.loadManifest();
      await this._packIndex().catch(() => null);
      this._watchLibrary();
      this.graph = new Graph(ctx, false, (m) => { this._meter = m; }, latency, this.light, extraOf(this.project || this.pistesDe));
      this.graph.mods = {};
      this.graph.extSolo = this._extSolo;
      for (const tr of this.graph.melodic) this.graph.makeSynth(tr, {}, []);
      this.player = new Player(this, this.graph);
      this.graph.setIR(shapeIR(ctx, null, 0.6), 'secours');
      if (this.project) { this.graph.apply(this.project, true); this._syncSynths(); await this._syncMods(this.graph, this.project); }
      this._startClock();
    })();
    this._ready.catch(() => { this._ready = null; this.ctx = null; ctx.close(); });
    return this._ready;
  }

  _resume() {
    const c = this.ctx;
    if (c && c.state !== 'running' && c.state !== 'closed') c.resume().catch(() => {});
  }

  loadManifest() {
    if (!this._manifest) {
      this._manifest = (async () => {
        const m = { kits: [], instruments: [], irs: [] };
        for (const f of ['manifest-electronic.json', 'manifest-acoustic.json']) {
          try {
            const r = await fetch(new URL(f, this.samplesUrl));
            if (!r.ok) continue;
            const j = await r.json();
            for (const k of Object.keys(m)) if (Array.isArray(j[k])) m[k].push(...j[k]);
          } catch (e) { console.warn('Manifeste illisible : ' + f, e); }
        }
        await this._userDefs(m);
        this.manifest = m;
        return m;
      })();
    }
    return this._manifest;
  }

  /* kits et instruments créés par l'utilisateur (banks.js) */
  async _userDefs(m) { if (Zik.banks) await Zik.banks.merge(m); }

  kit(id) { return this.manifest.kits.find((k) => k.id === id) || null; }
  instrument(id) { return this.manifest.instruments.find((k) => k.id === id) || null; }
  /* kit à jouer : celui du projet, ou le précédent tant que le nouveau charge */
  kitFor(p) {
    if (this._pendingKit === p.kit && this._kitId) return this._kitId;
    return this.kit(p.kit) ? p.kit : (this.manifest.kits[0] && this.manifest.kits[0].id);
  }

  /* ---- sons ---- */
  /* Version empaquetée (tools/pack.py) : index chemin -> [paquet, début, longueur]. null = fichiers séparés. */
  _packIndex() {
    if (!this._index) {
      if (typeof document === 'undefined' || !document.querySelector('meta[name="zik-packs"]')) return Promise.resolve(null);
      this._index = (async () => {
        const r = await fetch(new URL('packs/index.json', this.samplesUrl));
        if (r.status === 404) return null;
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })();
      this._index.catch(() => { this._index = null; });       // nouvel essai plus tard
    }
    return this._index;
  }

  /* Seul endroit qui lit les octets d'un son livré avec l'application ; null s'il est introuvable. */
  async readSample(path) {
    const index = await this._packIndex();
    const at = index && index[path];
    if (!at) {
      const r = await fetch(new URL(path, this.samplesUrl));
      return r.ok ? r.arrayBuffer() : null;
    }
    const [name, offset, length] = at;
    let pack = this._packs.get(name);
    if (!pack) {
      pack = { users: 0, timer: 0 };
      pack.data = (async () => {
        const r = await fetch(new URL('packs/' + name, this.samplesUrl));
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.arrayBuffer();
      })();
      pack.data.catch(() => { if (this._packs.get(name) === pack) this._packs.delete(name); });
      this._packs.set(name, pack);
    }
    pack.users++;
    clearTimeout(pack.timer);
    try {
      return (await pack.data).slice(offset, offset + length);
    } finally {
      /* libéré après un court répit : le chargement d'un kit enchaîne les demandes entre deux décodages */
      if (!--pack.users) pack.timer = setTimeout(() => { if (this._packs.get(name) === pack) this._packs.delete(name); }, 2000);
    }
  }

  _fetchRaw(ref) {
    if (!this._raw.has(ref)) {
      const p = (async () => {
        if (ref.startsWith('user:')) {
          if (!Zik.library) return null;
          const r = await Zik.library.get(ref.slice(5));
          if (!r) return null;
          this.meta.set(ref, r.meta);
          return r.arrayBuffer;
        }
        const path = ref.startsWith('file:') ? ref.slice(5) : ref;
        return this.readSample(path);
      })().catch(() => null).then((ab) => { if (!ab) this._raw.delete(ref); return ab; });
      this._raw.set(ref, p);
    }
    return this._raw.get(ref);
  }

  _decode(ref, sr) {
    const key = sr + '|' + ref;
    if (this._buf.has(key)) return Promise.resolve(this._buf.get(key));
    if (!this._dec.has(key)) {
      const p = (async () => {
        const ab = await this._fetchRaw(ref);
        if (!ab) return null;
        const off = new OfflineAudioContext(2, 1, sr);
        const buf = await new Promise((ok, ko) => { const q = off.decodeAudioData(ab.slice(0), ok, ko); if (q) q.catch(ko); });
        buf._onset = this._onset(ref, buf);
        this._buf.set(key, buf);
        return buf;
      })().catch(() => null).then((b) => { this._dec.delete(key); return b; });
      this._dec.set(key, p);
    }
    return this._dec.get(key);
  }

  /* début réel : ignore le silence ajouté par l'encodeur MP3 */
  _onset(ref, buf) {
    if (/\.wav$/i.test(ref)) return 0;
    const a = buf.getChannelData(0), b = buf.getChannelData(buf.numberOfChannels - 1);
    let peak = 0;
    for (let i = 0; i < a.length; i++) peak = Math.max(peak, Math.abs(a[i]), Math.abs(b[i]));
    const th = peak * 0.02, max = Math.min(a.length, Math.round(buf.sampleRate * 0.2));
    for (let i = 0; i < max; i++) {
      if (Math.abs(a[i]) > th || Math.abs(b[i]) > th) return Math.max(0, i / buf.sampleRate - 0.001);
    }
    return 0;
  }

  cached(ref, sr) { return this._buf.get(sr + '|' + ref) || null; }

  /* ---- étirement sans changer la hauteur (stretch.js) ---- */
  /* ce que le projet demande : null si la découpe joue le son tel quel */
  stretchWanted(p) {
    const s = p.slicer || {};
    if (!Zik.stretch || !s.sample || !s.mode || s.mode === 'speed') return null;
    const asked = s.stretch ? s.stretch / num(p.bpm, s.stretch) : 1;          // durée voulue / durée d'origine
    const ratio = Math.round(clamp(asked, 0.5, 2) * 1e5) / 1e5, pitch = clamp(num(s.pitch, 0), -12, 12);
    if (Math.abs(asked - 1) < 1e-4 && !pitch) return null;
    return { asked, ratio, pitch, mode: s.mode };
  }
  /* version prête, sinon la précédente du même son (elle continue de jouer) pendant le calcul */
  stretched(ref, sr, want) {
    const key = sr + '|' + ref + '|' + want.mode + '|' + want.ratio + '|' + want.pitch;
    const hit = this._stretch.get(key);
    if (hit) { this._stretchLast.set(sr + '|' + ref, hit); return hit; }
    this.makeStretch(ref, sr, want);
    return this._stretchLast.get(sr + '|' + ref) || null;
  }
  makeStretch(ref, sr, want) {
    const key = sr + '|' + ref + '|' + want.mode + '|' + want.ratio + '|' + want.pitch;
    if (this._stretch.has(key)) { const e = this._stretch.get(key); this._stretchLast.set(sr + '|' + ref, e); return Promise.resolve(e); }
    if (!this._stretchJobs.has(key)) {
      const job = (async () => {
        const src = await this._decode(ref, sr);
        if (!src) return null;
        const chans = [];
        for (let c = 0; c < Math.min(2, src.numberOfChannels); c++) chans.push(src.getChannelData(c).slice());
        const out = await Zik.stretch.run(chans, sr, { ratio: want.ratio, pitch: want.pitch, mode: want.mode });
        const buf = new AudioBuffer({ numberOfChannels: out.length, length: out[0].length, sampleRate: sr });
        out.forEach((d, c) => buf.getChannelData(c).set(d));
        const entry = { buf, ratio: want.ratio };
        this._stretch.set(key, entry); this._stretchLast.set(sr + '|' + ref, entry);
        while (this._stretch.size > 8) this._stretch.delete(this._stretch.keys().next().value);
        return entry;
      })().catch((e) => { console.warn('Étirement impossible', e); return null; }).then((x) => { this._stretchJobs.delete(key); return x; });
      this._stretchJobs.set(key, job);
    }
    return this._stretchJobs.get(key);
  }

  reversed(buf) {
    let r = this._rev.get(buf);
    if (!r) {
      r = new AudioBuffer({ numberOfChannels: buf.numberOfChannels, length: buf.length, sampleRate: buf.sampleRate });
      for (let c = 0; c < buf.numberOfChannels; c++) r.getChannelData(c).set(buf.getChannelData(c).slice().reverse());
      this._rev.set(buf, r);
    }
    return r;
  }

  _needed(p) {
    const refs = new Set(), missing = [];
    const kit = this.kit(p.kit) || this.manifest.kits[0];
    if (p.kit && !this.kit(p.kit)) missing.push('kit:' + p.kit);
    for (const v of VOICES) {
      const s = p.voices && p.voices[v] && p.voices[v].sample;
      if (s) refs.add(s);
      else if (kit && kit.voices && kit.voices[v]) for (const l of kit.voices[v].layers) for (const f of l.files) refs.add(refOf(f));
    }
    for (const tr of melodicOf(p)) {
      const s = String((p.sound && p.sound[tr]) || '');
      if (s.startsWith('smp:')) {
        const inst = this.instrument(s.slice(4));
        if (!inst) missing.push(s);
        else for (const z of inst.zones) for (const l of z.layers) for (const f of l.files) refs.add(refOf(f));
      } else if (s.startsWith('user:')) refs.add(s);
      else if (s.startsWith('mod:') && !(Zik.modular && (p.patches || []).some((q) => 'mod:' + q.id === s))) missing.push(s);
    }
    if (p.slicer && p.slicer.sample) refs.add(p.slicer.sample);
    const ir = p.fx && this.manifest.irs.find((q) => q.id === p.fx.ir);
    return { refs: [...refs], missing, ir: ir ? 'file:' + ir.file : null };
  }

  async _loadSounds(p, sr, onProgress) {
    await this.loadManifest();
    await this._userDefs(this.manifest);
    const need = this._needed(p), list = need.ir ? need.refs.concat(need.ir) : need.refs;
    let done = 0, i = 0;
    const lost = need.missing.slice();
    const worker = async () => {
      while (i < list.length) {
        const ref = list[i++];
        if (!(await this._decode(ref, sr))) lost.push(ref);
        done++;
        if (onProgress) onProgress(done, list.length);
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    this.missing = lost;
    const want = this.stretchWanted(p);
    if (want && !lost.includes(p.slicer.sample)) await this.makeStretch(p.slicer.sample, sr, want);
    return need;
  }

  async loadFor(project, onProgress) {
    await this.loadManifest();
    const sr = this.ctx ? this.ctx.sampleRate : 44100;
    if (this._ready) await this._ready;
    const need = await this._loadSounds(project, sr, onProgress);
    this._kitId = this.kit(project.kit) ? project.kit : (this.manifest.kits[0] && this.manifest.kits[0].id);
    if (this.graph) {
      this._applyIR(this.graph, project, need);
      await this._syncMods(this.graph, project);
    }
    if (onProgress && !need.refs.length) onProgress(1, 1);
  }

  _applyIR(graph, p, need) {
    const src = need.ir ? this.cached(need.ir, graph.ctx.sampleRate) : null;
    const t = Math.round(num(p.fx && p.fx.revTime, 0.6) * 50) / 50;
    const key = (src ? need.ir : 'secours') + '|' + t;
    if (graph.irKey === key) return;
    const ir = shapeIR(graph.ctx, src, t);
    graph.setIR(graph.light ? trimIR(graph.ctx, ir, Zik.perf.LIGHT.reverb) : ir, key);
  }

  _reload() {
    clearTimeout(this._reloadT);
    this._reloadT = setTimeout(async () => {
      const p = this.project;
      try { await this.loadFor(p); } catch (e) { console.warn(e); }
      this._pendingKit = null;
    }, 30);
  }

  setProject(project) {
    this.project = project;
    if (!this.graph) return;
    this._syncAuto();
    this.graph.apply(project, false);
    this._syncChop();
    this._syncSynths();
    this._syncMods(this.graph, project);
    this._syncMonitor();
    const sr = this.ctx.sampleRate, need = this._needed(project);
    const want = this.stretchWanted(project);
    if (want) this.stretched(project.slicer.sample, sr, want);       // calcul en arrière-plan
    const absent = need.refs.concat(need.ir || []).some((r) => !this.cached(r, sr) && !this.missing.includes(r));
    this.missing = this.missing.filter((r) => need.refs.includes(r) || need.ir === r).concat(need.missing.filter((r) => !this.missing.includes(r)));
    if (absent) { this._pendingKit = project.kit; this._reload(); }
    else {
      this._kitId = this.kit(project.kit) ? project.kit : this._kitId;
      this._pendingKit = null;
      clearTimeout(this._irT);
      this._irT = setTimeout(() => { if (this.graph) this._applyIR(this.graph, this.project, this._needed(this.project)); }, 60);
    }
  }

  /* l'automation ne vaut que pendant la lecture du morceau */
  _syncAuto() {
    const p = this.project;
    if (!this.graph || !p || !p.chain) return;
    const on = this.playing && this.mode === 'song';
    this.graph.setAuto(p, on ? autoKeys(p) : [], on ? this._barNow() : 0);
  }

  _barNow() {
    const starts = Zik.song.barStarts(this.project);
    return (starts[this.chainIndex % (starts.length - 1)] || 0) + (this._step || 0) / 16;
  }

  /* mesure de la prochaine double croche à programmer, sans revenir à zéro quand le morceau reboucle */
  _uNext() {
    const starts = Zik.song.barStarts(this.project);
    return this._wraps * starts[starts.length - 1] + this._barNow();
  }
  /* Mesure (depuis le départ, boucles comprises) pendant la lecture du morceau, sinon null. roll : celle de la
     prochaine double croche (un roll ne change qu'à un pas) ; sans : celle qu'un effet tenu maintenant touche. */
  songBar(roll) {
    if (!this.playing || this.mode !== 'song' || !this.project) return null;
    if (roll) return this._uNext();
    const now = this.ctx.currentTime;
    let e = this._pos[0];
    for (const q of this._pos) { if (q.g <= now) e = q; else break; }
    return e ? e.u + clamp((now - e.g) / e.sd / 16, 0, 1 / 16) : this._uNext();
  }
  /* oublie les gestes joués par le morceau ; aucun effet ne reste coincé */
  _dropSong() {
    if (this.graph && this.ctx) {
      const t = this.ctx.currentTime;
      for (const name in this._song) {
        if (this._hand[name]) continue;
        this.graph.unschedule(name, t);
        this.graph.gesture(name, false, t, this._gestureInfo());
      }
    }
    this._song = {}; this._songRoll = null; this._wraps = 0;
  }

  /* ---- métronome et décompte : en direct seulement, jamais dans un rendu ---- */
  _click(t, accent) {
    const ctx = this.ctx;
    if (!this._metroOut) { this._metroOut = ctx.createGain(); this._metroOut.connect(ctx.destination); }
    this._metroOut.gain.value = Math.pow(clamp(num(this.metronome.vol, 0.6), 0, 1), 2);
    const at = t + (2 * this.graph.latency + limiterLatency(ctx.sampleRate)) / ctx.sampleRate;   // calé sur la musique
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(accent ? 0.6 : 0.36, at + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0005, at + 0.045);
    o.connect(g); g.connect(this._metroOut); o.start(at); o.stop(at + 0.06);
    const c = { o, at, accent };
    this._clicks.push(c);
    o.onended = () => { g.disconnect(); const i = this._clicks.indexOf(c); if (i >= 0) this._clicks.splice(i, 1); };
  }
  _stopClicks() {
    for (const c of this._clicks) try { c.o.stop(); } catch (e) { /* déjà arrêté */ }
    this._clicks = [];
  }
  /* secondes de décompte qui restent avant le premier pas entendu (0 : la lecture a commencé) */
  countingIn() {
    if (!this.playing || !this.ctx) return 0;
    return Math.max(0, this._startAt - this.ctx.currentTime);
  }

  _synthParams(track) {
    const params = (this.project.params && this.project.params[track]) || {};
    return this.light && params.uni > Zik.perf.LIGHT.unison ? Object.assign({}, params, { uni: Zik.perf.LIGHT.unison }) : params;
  }

  _syncSynths() {
    this._sent = this._sent || {};
    const mon = this.graph.mon;
    for (const [g, sent] of [[this.graph, this._sent], [mon, mon && mon.sent]]) {
      if (!g) continue;
      for (const tr of this.graph.melodic) {
        if (!g.synth[tr]) continue;
        const params = this._synthParams(tr), json = JSON.stringify(params);
        if (sent[tr] !== json) { sent[tr] = json; g.synth[tr].port.postMessage({ type: 'params', p: params }); }
      }
    }
  }

  /* préécoute : suit le projet, et se démonte quelques secondes après le retour de la piste dans le mixage */
  _syncMonitor() {
    const g = this.graph, mon = g && g.mon;
    if (!mon) return;
    this._syncMods(mon, this.project, Object.keys(mon.mods));
    for (const name in mon.strip) {
      if (!g.audible(this.project, name)) { clearTimeout(mon.timers[name]); delete mon.timers[name]; continue; }
      if (mon.timers[name]) continue;
      mon.timers[name] = setTimeout(() => {
        delete mon.timers[name];
        if (this.graph !== g || !g.audible(this.project, name)) return;
        const busy = Array.from(this._held).some(([k, h]) => h.mon && k.startsWith(name + ':'));
        if (!busy) g.dropMonitor(name);
      }, 4000);
    }
  }

  /* lecteur d'un son joué à la main : celui du mixage, ou la préécoute si la piste est muette ou écartée */
  _live(track) {
    const g = this.graph, p = this.project;
    /* programme Windows : un VST ne sert qu'à un nœud à la fois, pas de préécoute pour lui */
    if (g.audible(p, track) || (this.ctx.instrument && this.ctx.instrument(track))) return this.player;
    const mon = g.monitorStrip(p, track);
    const sound = String((p.sound && p.sound[track]) || '');
    if (g.melodic.includes(track) && !mon.synth[track] && !/^(smp|user|mod):/.test(sound)) {
      const n = g.makeSynth.call(mon, track, this._synthParams(track), []);
      mon.sent[track] = JSON.stringify(this._synthParams(track));
      if (this._bend[track]) n.port.postMessage({ type: 'bend', v: this._bend[track] });
    }
    return mon.player || (mon.player = new Player(this, mon));
  }

  modFor(graph, track) { const m = graph.mods && graph.mods[track]; return m && m.inst ? m : null; }

  /* synthé visuel : une instance par piste qui utilise un patch */
  _syncMods(graph, p, tracks = graph.melodic) {
    graph.mods = graph.mods || {};
    const run = async () => {
      for (const tr of tracks) {
        if (!graph.strip[tr]) continue;                 // préécoute démontée entre-temps
        const s = String((p.sound && p.sound[tr]) || '');
        const entry = s.startsWith('mod:') && (p.patches || []).find((q) => 'mod:' + q.id === s);
        let m = graph.mods[tr];
        if (!entry || !Zik.modular) {
          if (m) { m.inst.dispose(); delete graph.mods[tr]; }
          continue;
        }
        const json = JSON.stringify(entry.patch);
        try {
          if (!m) {
            await Zik.modular.prepare(graph.ctx);
            if (!graph.strip[tr]) continue;
            const inst = Zik.modular.create(graph.ctx, entry.patch, graph.strip[tr].input, { bpm: p.bpm, light: graph.light });
            graph.mods[tr] = { inst, json, id: entry.id, bpm: p.bpm };
          } else {
            if (m.json !== json) { m.inst.update(entry.patch); m.json = json; }
            if (m.bpm !== p.bpm && m.inst.setTempo) { m.inst.setTempo(p.bpm); m.bpm = p.bpm; }
          }
        } catch (e) {
          console.warn('Synthé visuel indisponible', e);
          if (!this.missing.includes(s)) this.missing.push(s);
        }
      }
    };
    this._modChain = (this._modChain || Promise.resolve()).then(run, run);
    return this._modChain;
  }

  /* ---- sources extérieures (voir ARCHITECTURE.md) ---- */
  /* GainNode placé avant la sortie générale ; null tant que l'audio n'est pas démarré */
  externalInput(name) { return this.graph ? this.graph.external(name) : null; }
  /* fn({type:'start'|'step'|'stop', index, time, dur}) ; renvoie de quoi se désabonner */
  onTransport(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }
  _emit(ev) {
    for (const fn of this._listeners) try { fn(ev); } catch (e) { console.warn(e); }
  }
  /* true : la groovebox se tait pendant que la source extérieure joue seule (le projet ne change pas) */
  setExternalSolo(on) {
    this._extSolo = !!on;
    if (!this.graph) return;
    this.graph.extSolo = this._extSolo;
    if (this.project) { this.graph.apply(this.project, false); this._syncMonitor(); }
  }

  /* ---- transport ---- */
  _startClock() {
    const tick = this._onTick = () => this._tick();
    this._clock = setInterval(tick, 25);
    try {                               // un worker n'est pas ralenti dans un onglet caché
      const url = URL.createObjectURL(new Blob(['setInterval(function(){postMessage(0)},25)'], { type: 'text/javascript' }));
      const w = new Worker(url);
      w.onmessage = tick; w.onerror = () => w.terminate();
      this._worker = w;
    } catch (e) { /* CSP : setInterval suffit */ }
    document.addEventListener('visibilitychange', tick);
  }

  _tick() {
    if (!this.playing || !this.project) return;
    const ctx = this.ctx, p = this.project, now = ctx.currentTime;
    const horizon = document.hidden ? 0.6 : Math.max(this.minHorizon || 0, ctx.horizon || (this.light ? Zik.perf.LIGHT.horizon : 0.12));   // minHorizon : voir visu.js
    if (this._next < now && !document.hidden) this.late = (this.late || 0) + 1;     // note en retard (voir perf.js)
    if (this._next < now - 0.05) this._next = now + 0.02;      // reprise après un blocage
    let guard = 0;
    while (this._next < now + horizon && guard++ < 64) {
      if (this.mode === 'song' && this.loopRange && this._step % 16 === 0) this._loopBack(p);
      let slot = this.slot;
      if (this.mode === 'song') {
        const chain = p.chain && p.chain.length ? p.chain : [0];
        this.chainIndex %= chain.length;
        slot = chain[this.chainIndex];
      }
      if (!p.patterns[slot]) slot = 0;
      const len = patternLength(p.patterns[slot]);
      if (this._step >= len) this._step = 0;
      const sd = stepDuration(p);
      let step = this._step, opts = { loop: this._loops[slot] };
      while (this._rolls.length && this._rolls[0].t <= this._next + 1e-4) this.setRoll(this._rolls.shift().n);
      const x = this.mode === 'song' ? this._barNow() : 0;
      if (this.mode === 'song' && (p.gestes || Object.values(this._song).some(Boolean))) {
        const t = this._next;
        songFx(p, x, t, sd, this._song, (name, on, at) => { if (!this._hand[name]) this.graph.gesture(name, on, at, { p, sd, grid: t }); });
      }
      const sr = this.mode === 'song' ? songRoll(p, x) : null;
      if (sr !== this._songRoll) { this._songRoll = sr; this._rollBase = null; }
      const roll = this.roll || sr;
      if (roll) {
        const r = rolled(step, roll, this._rollBase);
        this._rollBase = r.base; step = r.step; opts.maxLen = r.maxLen;
      }
      // le swing suit le pas réel, le contenu vient du pas répété (même parité)
      const grid = this._next + (roll ? swingOffset(p, this._step, sd) - swingOffset(p, step, sd) : 0);
      if (this.graph.auto.size) this.graph.autoStep(p, this._barNow(), this._next, sd);
      this.player.step(p, slot, step, grid, opts);
      if (this.metronome.on && this._step % 4 === 0) this._click(this._next, this._step % 16 === 0);
      // index : doubles croches depuis le départ (16 par mesure), sans swing
      this._emit({ type: 'step', index: this._count++, time: this._next, dur: sd });
      this._pos.push({ time: this._next + swingOffset(p, this._step, sd), step: this._step, slot, chainIndex: this.chainIndex,
        g: this._next, sd, k: this._count - 1, u: this.mode === 'song' ? this._uNext() : 0 });
      if (this._pos.length > 128) this._pos.shift();
      this._next += sd;
      this._step++;
      if (this._step >= len) {
        this._step = 0; this._rollBase = null;
        this._loops[slot]++;
        if (this.mode === 'song') {
          this.chainIndex = (this.chainIndex + 1) % ((p.chain && p.chain.length) || 1);
          if (!this.chainIndex) this._wraps++;
        }
        else if (this.queued != null) { this.slot = this.queued; this.queued = null; }
      }
    }
    this.player.flush();
  }

  /* Passage du morceau répété (loopRange : [première mesure, mesure qui suit la dernière]), à l'écoute seulement :
     hors du passage, on revient à son début sur la mesure suivante. */
  _loopBack(p) {
    const starts = Zik.song.barStarts(p), total = starts[starts.length - 1];
    const from = clamp(this.loopRange[0], 0, total - 1), to = clamp(this.loopRange[1], from + 1, total);
    const bar = this._barNow();
    if (bar >= from && bar < to) return;
    const end = this._uNext();
    let i = 0;
    while (starts[i + 1] <= from) i++;
    this.chainIndex = i; this._step = (from - starts[i]) * 16; this._rollBase = null; this._songRoll = null;
    if (bar >= from) this._wraps++;
    this._emit({ type: 'seek', bar: end, next: this._uNext() });
  }

  play(opts = {}) {
    if (!this.graph) { this.init().then(() => this.play(opts), (e) => console.warn(e)); return; }
    this._resume();
    if (this.playing) { this._emit({ type: 'seek', bar: this.songBar(), next: this.songBar(true) }); this.player.stopAll(); }
    this._dropSong();
    this._stopClicks();
    const p = this.project;
    this.mode = opts.mode === 'song' ? 'song' : 'pattern';
    this.slot = clamp(opts.slot | 0, 0, p && p.patterns ? p.patterns.length - 1 : PATTERNS - 1);
    this.queued = null; this.chainIndex = opts.chainIndex | 0; this._step = 0; this._rollBase = null;
    this._loops = new Array(PATTERNS).fill(0);
    let count = 0;
    if (this.mode === 'song' && opts.bar > 0 && p) {
      // départ à une mesure donnée : les passages déjà « joués » comptent pour les tirages
      const starts = Zik.song.barStarts(p), bar = clamp(Math.floor(opts.bar), 0, starts[starts.length - 1] - 1);
      let i = 0;
      while (starts[i + 1] <= bar) this._loops[p.chain[i++]]++;
      this.chainIndex = i; this._step = (bar - starts[i]) * 16; count = bar * 16;
    }
    this.player.reset();
    this._pos = [];
    this._next = this.ctx.currentTime + 0.06;
    this.playing = true;
    if (opts.countIn && p) {
      const beat = stepDuration(p) * 4;
      for (let i = 0; i < 4; i++) this._click(this._next + i * beat, i === 0);
      this._next += 4 * beat;
    }
    this._startAt = this._next;
    this._syncAuto();
    if (p) this.graph.apply(p, false);
    this._syncChop();
    this._count = count;
    this._emit({ type: 'start', time: this._next });
    this._tick();
  }

  stop() {
    if (!this.playing && !this.player) return;
    const bar = this.songBar(), next = this.songBar(true);
    this._dropSong();
    this.playing = false; this.queued = null; this.roll = null; this._rolls = []; this._pos = [];
    this._held.clear();
    this._stopClicks(); this._startAt = 0;
    if (this.player) this.player.stopAll();
    const mon = this.graph && this.graph.mon;
    if (mon && mon.player) mon.player.stopAll();
    if (this.graph && this.graph.auto.size && this.project) { this.graph.setAuto(this.project, [], 0); this.graph.apply(this.project, false); }
    this._emit({ type: 'stop', bar, next });
  }

  /* un motif supprimé : les indices suivants descendent d'un cran */
  dropSlot(i) {
    if (this.slot > i || this.slot >= (this.project ? this.project.patterns.length : PATTERNS)) this.slot = Math.max(0, this.slot - 1);
    if (this.queued === i) this.queued = null; else if (this.queued > i) this.queued--;
    this._loops.splice(i, 1); this._loops.push(0);
  }
  queueSlot(i) { if (this.playing && this.mode === 'pattern') this.queued = i === this.slot ? null : i; else this.slot = i; }
  setRoll(n) { this.roll = n || null; this._rollBase = null; }

  throwFx(kind, on) { this.gesture(kind, on); }

  /* Jeu en direct : name dans Zik.Engine.GESTURES, t = instant du contexte audio (absent : tout de suite).
     'roll' : value = 2 (1/8), 4 (1/16) ou null. Les autres : voir Graph.gesture. */
  gesture(name, value, t) {
    if (!this.graph) return;
    const now = this.ctx.currentTime, at = t > now ? t : now;
    if (name === 'roll') {
      if (at > now && this.playing) { this._rolls.push({ t: at, n: value }); this._rolls.sort((a, b) => a.t - b.t); }
      else this.setRoll(value);
      return;
    }
    if (name === 'chop') this._chop = !!value;
    if (name === 'dj') {
      /* null : la main lâche, la courbe ou la console reprend */
      if (value != null && !this.graph.handDj) this.graph.holdDj(now);
      this.graph.handDj = value != null;
    } else {
      this._hand[name] = !!value;
      if (!value && this._song[name]) return;                 // le morceau le tient encore
      if (value && name in this._song) this.graph.unschedule(name, now);
    }
    this.graph.gesture(name, value, at, this._gestureInfo());
  }
  _gestureInfo() {
    const p = this.project;
    return { p, sd: p ? stepDuration(p) : 0.125, grid: this.playing ? this._next : undefined };
  }
  /* le tempo ou le départ a changé pendant que le Hachoir est tenu : le recaler */
  _syncChop() { if (this._chop && this.graph) this.graph.gesture('chop', true, this.ctx.currentTime, this._gestureInfo()); }

  position() {
    const out = { slot: this.slot, step: 0, chainIndex: this.chainIndex, playing: this.playing };
    if (!this.playing || !this._pos.length) return out;
    const heard = this.heardTime();
    let cur = this._pos[0];
    for (const q of this._pos) { if (q.time <= heard) cur = q; else break; }
    out.slot = cur.slot; out.step = cur.step; out.chainIndex = cur.chainIndex;
    return out;
  }

  /* instant de l'horloge audio qu'on entend en ce moment (latence du limiteur et de la sortie comprise) */
  heardTime() {
    const c = this.ctx;
    if (!c) return 0;
    const lat = (this.graph ? this.graph.latency : 0) * 2 + limiterLatency(c.sampleRate);
    return c.currentTime - (c.outputLatency || c.baseLatency || 0) - lat / c.sampleRate;
  }

  /* doubles croches entendues depuis le premier pas (négatif pendant le décompte), latence de sortie comprise,
     sans le swing : c'est sur cette grille que se cale une prise. null à l'arrêt. */
  heardStep() {
    if (!this.playing || !this.ctx || !this.project) return null;
    const heard = this.heardTime();
    let cur = null;
    for (const q of this._pos) { if (q.g <= heard) cur = q; else break; }
    return cur ? cur.k + (heard - cur.g) / cur.sd : (heard - this._startAt) / stepDuration(this.project);
  }

  meter() { return this._meter; }
  /* Crête de chaque piste après son volume, pour les niveaux de la console. Les analyseurs ne sont branchés qu'à la
     première demande, en dérivation : le son n'y passe pas. Rien en mode Léger. */
  levels() {
    const g = this.graph;
    if (!g || g.light) return null;
    if (!g.taps) {
      g.taps = {};
      for (const name in g.strip) {
        const a = this.ctx.createAnalyser();
        a.fftSize = 2048;
        g.strip[name].vol.connect(a);
        g.taps[name] = a;
      }
      this._tapData = new Float32Array(2048);
    }
    const out = {}, d = this._tapData;
    for (const name in g.taps) {
      g.taps[name].getFloatTimeDomainData(d);
      let peak = 0;
      for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; }
      out[name] = peak;
    }
    return out;
  }
  scope(array) {
    if (this.graph) this.graph.analyser.getFloatTimeDomainData(array); else array.fill(0);
    return array;
  }

  /* ---- jeu en direct ---- */
  trigger(voice, vel = 0.8) {
    if (!this.graph || !this.project) return;
    this._resume();
    const t = this.ctx.currentTime;
    this._live('drums').drum(this.project, voice, vel, t);
    if (voice === 'kick') this.player.duck(this.project, t);
  }

  noteOn(track, midi, vel = 0.8) {
    if (!this.graph || !this.project) return;
    this._resume();
    if (this.ctx.played && this.ctx.played(track, midi)) { this._held.set(track + ':' + midi, { synth: this.graph.synth[track] }); return; }
    this.noteOff(track, midi);
    const p = this.project, t = this.ctx.currentTime;
    const sound = this.ctx.instrument && this.ctx.instrument(track) ? '' : String((p.sound && p.sound[track]) || '');
    const key = track + ':' + midi;
    const pl = this._live(track), g = pl.g, mon = pl !== this.player;
    if (sound.startsWith('smp:') || sound.startsWith('user:')) {
      const v = pl.sampleNote(track, sound, midi, vel, t, null);
      if (v && this._bend[track]) v.src.detune.value = this._bend[track] * 100;
      this._held.set(key, { v, mon });
    } else if (sound.startsWith('mod:')) {
      const m = this.modFor(g, track);
      if (m) { m.inst.noteOn(midi, vel, t); this._held.set(key, { mod: m, mon }); this._modNote = key; }
      else if (mon) {                     // l'instance de préécoute se construit : jouer dès qu'elle est prête
        const h = { mon };
        this._held.set(key, h);
        this._syncMods(g, p, [track]).then(() => {
          const x = this.modFor(g, track);
          if (x && this._held.get(key) === h) { x.inst.noteOn(midi, vel, this.ctx.currentTime); h.mod = x; this._modNote = key; }
        });
      }
    } else if (g.synth[track]) {
      g.synth[track].port.postMessage({ type: 'events', events: [{ type: 'on', t: 0, n: midi, v: vel, key: midi }] });
      this._held.set(key, { synth: g.synth[track], mon });
    }
  }

  noteOff(track, midi) {
    const key = track + ':' + midi, h = this._held.get(key);
    if (!h || !this.graph) return;
    this._held.delete(key);
    if (h.v) this.player.release(h.v, this.ctx.currentTime, h.v.rel || 0.15);
    else if (h.mod) { if (this._modNote === key) h.mod.inst.noteOff(this.ctx.currentTime); }
    else if (h.synth) h.synth.port.postMessage({ type: 'events', events: [{ type: 'off', t: 0, key: midi }] });
  }

  /* molette de hauteur, en demi-tons */
  bend(track, semis) {
    if (!this.graph || this._bend[track] === undefined) return;
    this._bend[track] = clamp(num(semis, 0), -12, 12);
    const mon = this.graph.mon;
    for (const n of [this.graph.synth[track], mon && mon.synth[track]]) if (n) n.port.postMessage({ type: 'bend', v: this._bend[track] });
    for (const [key, h] of this._held) if (h.v && key.startsWith(track + ':')) h.v.src.detune.setTargetAtTime(this._bend[track] * 100, this.ctx.currentTime, 0.008);
  }

  preview(track, notes, vel = 0.8, dur = 0.4) {
    if (!this.graph || !this.project) return;
    this._resume();
    if (track === 'drums') { this.trigger(notes, vel); return; }
    if (track === 'slices') { this.playSlice(Array.isArray(notes) ? notes[0] : notes, vel); return; }
    const p = this.project, pl = this._live(track), mod = String(p.sound && p.sound[track]).startsWith('mod:');
    let list = Array.isArray(notes) ? notes : [notes];
    if (mod) list = [Math.max(...list)];
    const go = () => {
      if (!this.graph) return;
      const t = this.ctx.currentTime + 0.005;
      for (const n of list) pl.note(p, track, n, vel, t, t + dur);
      pl.flush();
    };
    if (mod && pl !== this.player && !this.modFor(pl.g, track)) this._syncMods(pl.g, p, [track]).then(go);
    else go();
  }

  async playKit(kitId, voice, vel = 0.8) {
    await this.init();
    const kit = this.kit(kitId), kv = kit && kit.voices && kit.voices[voice];
    if (!kv) return;
    await Promise.all(kv.layers.flatMap((l) => l.files).map((f) => this._decode(refOf(f), this.ctx.sampleRate)));
    this.player.drum(this.project || {}, voice, vel, this.ctx.currentTime + 0.005, { kit: kitId, dest: this.graph.aud });
  }

  /* tampon déjà décodé, sinon null (le décodage démarre alors en arrière-plan) */
  buffer(ref) {
    const sr = this.ctx ? this.ctx.sampleRate : 44100, b = this.cached(ref, sr);
    if (!b) this._decode(ref, sr);
    return b;
  }

  async playRef(ref, o = {}) {
    await this.init();
    const buf = await this._decode(ref, this.ctx.sampleRate);
    if (!buf) return null;
    const pl = this.player, t = this.ctx.currentTime + 0.005;
    if (this._refVoice) pl.cut(this._refVoice, t);
    const offset = clamp(num(o.offset, 0), 0, buf.duration);
    this._refVoice = pl.spawn({ buffer: buf, t, offset, length: o.dur, rate: Math.pow(2, num(o.tune, 0) / 12),
      gain: Math.pow(clamp(num(o.vel, 0.8), 0, 1), 1.5), fadeIn: 0.001, dest: this.graph.aud });
    return buf;
  }

  playSlice(i, vel = 0.8) {
    if (!this.graph || !this.project) return;
    this._resume();
    const s = this.project.slicer;
    if (!s || !s.sample) return;
    const go = () => { this._slices[i] = this._live('slices').slice(this.project, i, vel, this.ctx.currentTime + 0.003, null); };
    if (this.cached(s.sample, this.ctx.sampleRate)) go();
    else this._decode(s.sample, this.ctx.sampleRate).then((b) => { if (b) go(); });
  }

  /* relâchement d'un pad en mode « tenu » */
  stopSlice(i) {
    if (this._slices[i]) { this.player.cut(this._slices[i], this.ctx.currentTime, 0.008); delete this._slices[i]; }
  }

  async dispose() {
    this.stop();
    clearInterval(this._clock);
    if (this._worker) this._worker.terminate();
    document.removeEventListener('visibilitychange', this._onTick);
    for (const ev of ['pointerdown', 'touchend', 'keydown']) window.removeEventListener(ev, this._unlock, true);
    const c = this.ctx;
    this.ctx = null; this.graph = null; this.player = null; this._ready = null; this._chop = false; this._hand = {};
    if (c && c.state !== 'closed') await c.close();
  }

  trackInput(track) { return this.graph ? this.graph.strip[track].input : null; }
  /* entrée pour un instrument joué à la main (onglet Synthé) : audible même si la piste ne l'est pas */
  liveInput(track) { return this.graph && this.project ? this._live(track).g.strip[track].input : null; }

  /* ---- rendu hors ligne ---- */
  async render(project, opts = {}, onProgress) {
    const sr = opts.sampleRate || 44100, mode = opts.mode === 'song' ? 'song' : 'pattern';
    const loops = Math.max(1, opts.loops | 0 || 1), tail = opts.tail == null ? 2.5 : Math.max(0, opts.tail);
    const need = await this._loadSounds(project, sr);
    const autre = opts.context || null;       // (longueur, fréquence) -> contexte hors ligne ; essais de natif/zik
    const ws = autre ? autre.shaperLatency : await shaperLatency(sr);
    this.latency.set(sr, ws);
    const stem = opts.stem || null;             // { track?, voice? } : sans compresseur ni limiteur ; une piste seule, ou toutes
    const skip = 2 * ws + (stem ? 0 : limiterLatency(sr));
    const unit = mode === 'song' ? (project.chain && project.chain.length ? project.chain : [0]) : [clamp(opts.slot | 0, 0, project.patterns.length - 1)];
    const order = [];
    for (let i = 0; i < loops; i++) order.push(...unit);
    const sd = stepDuration(project);
    const steps = order.reduce((a, pi) => a + patternLength(project.patterns[pi]), 0);
    const length = Math.max(1, Math.round((steps * sd + tail) * sr));
    const ctx = autre ? autre(length + skip, sr) : new OfflineAudioContext(2, length + skip, sr);
    await addWorklet(ctx, this.workletUrl);
    const graph = new Graph(ctx, true, null, ws, false, extraOf(project));
    const ext = opts.external || null;          // { solo, prepare(ctx, entrée), step(index, temps, durée), finish() }
    graph.extSolo = !!(ext && ext.solo);
    graph.stem = stem;
    const auto = mode === 'song' ? autoKeys(project) : [];
    graph.auto = new Set(auto);
    graph.apply(project, true);
    // le maître est recréé avec ses réglages : pas de message de port hors ligne
    graph.master.disconnect(); graph.mStage.output.disconnect();
    graph.master = worklet(ctx, 'zik-master', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
      processorOptions: { meter: false, params: graph.masterParams }
    });
    if (stem) {
      // même volume général que le mixage, sans ce qui suit
      const out = ctx.createGain();
      out.gain.value = graph.masterParams.vol;
      graph.mStage.output.connect(out); out.connect(ctx.destination);
      graph.master = { parameters: new Map([['level', out.gain]]) };
    } else { graph.mStage.output.connect(graph.master); graph.master.connect(ctx.destination); }
    if (auto.length) { graph.auto = new Set(); graph.setAuto(project, auto, 0); }
    this._applyIR(graph, project, need);
    /* gestes « En direct » : [{ t (secondes depuis le début), name, value }], comme Engine.gesture */
    const gestures = (opts.gestures || []).filter((g) => GESTURES.includes(g.name)).sort((a, b) => a.t - b.t);
    for (const g of gestures) if (g.name !== 'roll') graph.gesture(g.name, g.value, g.t, { p: project, sd: stepDuration(project), grid: 0 });
    await this._syncMods(graph, project);
    // première passe : les évènements de synthé ; le reste est programmé au fil du rendu
    const list = [];
    let t = 0;
    const passes = new Array(PATTERNS).fill(0);
    const rolls = gestures.filter((g) => g.name === 'roll');
    let hand = null, roll = null, base = null;
    /* gestes enregistrés dans le morceau : mêmes instants que la lecture, repris à chaque boucle */
    const rec = mode === 'song' && project.gestes, bars = rec ? Zik.song.barStarts(project).pop() : 1;
    for (const pi of order) {
      const len = patternLength(project.patterns[pi]), o = { loop: passes[pi]++ };
      for (let s = 0; s < len; s++) {
        while (rolls.length && rolls[0].t <= t + 1e-4) { hand = rolls.shift().value; base = null; }
        const want = hand || (rec ? songRoll(project, (list.length / 16) % bars) : null);
        if (want !== roll) { roll = want; base = null; }
        if (roll) {
          const r = rolled(s, roll, base);
          base = r.base;
          list.push([pi, r.step, t + swingOffset(project, s, sd) - swingOffset(project, r.step, sd), { loop: o.loop, maxLen: r.maxLen }]);
        } else list.push([pi, s, t, o]);
        t += sd;
      }
      base = null;
    }
    const synths = new Player(this, graph); synths.only = 'synth';
    for (const [pi, s, at, o] of list) synths.step(project, pi, s, at, o);
    const player = new Player(this, graph); player.only = 'rest';
    let next = 0, extNext = 0;
    const fxState = {};
    const extFeed = async (until) => {
      const waits = [];
      while (ext && extNext < steps && extNext * sd < until) { waits.push(ext.step(extNext, extNext * sd, sd)); extNext++; }
      await Promise.all(waits);
    };
    const feed = (until) => {
      const pending = this._pendingKit; this._pendingKit = null;
      while (next < list.length && list[next][2] < until) {
        const [pi, s, at, o] = list[next];
        const gx = rec ? (next / 16) % bars : next / 16;
        if (graph.auto.size) graph.autoStep(project, next / 16, at, sd, gx);
        if (rec) {
          const grid = next * sd;
          songFx(project, gx, grid, sd, fxState, (name, on, when) => graph.gesture(name, on, when, { p: project, sd, grid }));
          /* à la fin, plus rien n'est envoyé vers la réverbe ni le délai : la queue sonne seule */
          if (next === list.length - 1) for (const name of ['rev', 'dly']) if (fxState[name]) graph.gesture(name, false, grid + sd);
        }
        next++;
        player.step(project, pi, s, at, o);
      }
      this._pendingKit = pending;
      // les voix terminées sont débranchées : le coût ne grandit pas avec la durée
      for (const v of player.active) if (v.end < ctx.currentTime - 0.05) { v.choke.disconnect(); player.active.delete(v); }
    };
    // les synthés sont calculés à part, en parallèle (un Worker par piste, même code),
    // puis mixés à l'identique ; sans Worker, ils sont calculés dans le graphe
    await Promise.all(graph.melodic.filter((tr) => synths.events[tr].length && (!stem || !stem.track || stem.track === tr)).map(async (tr) => {
      const params = (project.params && project.params[tr]) || {};
      let stem;
      if (ctx.createWorklet) { graph.makeSynth(tr, params, synths.events[tr]); return; }
      try { stem = await renderStem(this.workletUrl, params, synths.events[tr], length + skip, sr); }
      catch (e) { graph.makeSynth(tr, params, synths.events[tr]); return; }
      const b = new AudioBuffer({ numberOfChannels: 2, length: length + skip, sampleRate: sr });
      b.getChannelData(0).set(stem[0]); b.getChannelData(1).set(stem[1]);
      const src = ctx.createBufferSource(); src.buffer = b;
      src.connect(graph.strip[tr].input); src.start(0);
    }));
    const total = ctx.length / sr;
    /* Firefox ne sait pas suspendre un rendu hors ligne : tout y est programmé avant de le lancer (même son) */
    const chunk = typeof ctx.suspend === 'function' ? Math.round(0.75 * sr / 128) * 128 / sr : total;
    let failure = null, full;
    try {
      if (ext) await ext.prepare(ctx, graph.external('strudel'));
      feed(chunk + 0.5);
      await extFeed(chunk + 0.5);
      for (let i = 1; i * chunk < total; i++) {
        const at = i * chunk;
        ctx.suspend(at).then(async () => {
          try { feed(at + chunk + 0.5); await extFeed(at + chunk + 0.5); if (onProgress) onProgress(at / total); }
          catch (e) { failure = e; }
          ctx.resume();
        });
      }
      full = await ctx.startRendering();
    } finally {
      if (ext) ext.finish();
    }
    if (failure) throw failure;
    const out = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: sr });
    for (let c = 0; c < 2; c++) out.getChannelData(c).set(full.getChannelData(c).subarray(skip, skip + length));
    if (onProgress) onProgress(1);
    return out;
  }
}

Engine.GESTURES = GESTURES;
Zik.Engine = Engine;
Zik.addWorklet = addWorklet;
})();
