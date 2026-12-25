/* Zik : processeurs audio (AudioWorklet). Fichier autonome, chargé par addModule.
   zik-synth : synthétiseur soustractif ; zik-glue : compresseur de bus sans latence ;
   zik-master : passe-haut, grave mono, compression douce, limiteur à anticipation. */
(function () {
'use strict';

const CTRL = 16;          // taille du bloc de contrôle (échantillons)
const POLY = 8;           // voix audibles
const SLOTS = 14;         // voix + emplacements pour les fondus de vol
const MAXUNI = 7;
const LN2 = Math.LN2;

/* Table de sinus */
const SINN = 4096;
const SINT = new Float32Array(SINN + 1);
for (let i = 0; i <= SINN; i++) SINT[i] = Math.sin(2 * Math.PI * i / SINN);
function sinc01(p) { const x = p * SINN; const i = x | 0; return SINT[i] + (SINT[i + 1] - SINT[i]) * (x - i); }

/* Résidu de marche B-spline cubique (polyBLEP 4 points), a = distance en échantillons, 0..2 */
function blep(a) {
  if (a >= 1) { const b = 2 - a; const b2 = b * b; return b2 * b2 * (1 / 24); }
  const a3 = a * a * a;
  return 0.5 - a * (2 / 3) + a3 * (1 / 3) - a3 * a * 0.125;
}
/* Résidu de rampe (polyBLAMP 4 points) */
function blamp(a) {
  if (a >= 1) { const b = 2 - a; const b2 = b * b; return b2 * b2 * b * (1 / 120); }
  const a2 = a * a, a4 = a2 * a2;
  return 7 / 30 - a * 0.5 + a2 * (1 / 3) - a4 * (1 / 12) + a4 * a * (1 / 40);
}

/* Oscillateurs : ajoutent dans outL/outR, renvoient la nouvelle phase */
function oscSaw(L, R, n, p, dt, ddt, gl, gr) {
  for (let i = 0; i < n; i++) {
    dt += ddt; p += dt; if (p >= 1) p -= 1;
    let y = 2 * p - 1;
    if (p < 2 * dt) y += 2 * blep(p / dt);
    else if (p > 1 - 2 * dt) y -= 2 * blep((1 - p) / dt);
    L[i] += y * gl; R[i] += y * gr;
  }
  return p;
}
/* deux dents de scie dans la même boucle : le processeur les calcule en parallèle */
function oscSaw2(L, R, n, ph, u, A, D, gl, gr, hl, hr) {
  let p = ph[u], q = ph[u + 1], a = A[u], b = A[u + 1];
  const da = D[u], db = D[u + 1];
  for (let i = 0; i < n; i++) {
    a += da; b += db; p += a; q += b;
    if (p >= 1) p -= 1;
    if (q >= 1) q -= 1;
    let y = 2 * p - 1, z = 2 * q - 1;
    if (p < a + a) y += 2 * blep(p / a);
    else if (p > 1 - a - a) y -= 2 * blep((1 - p) / a);
    if (q < b + b) z += 2 * blep(q / b);
    else if (q > 1 - b - b) z -= 2 * blep((1 - q) / b);
    L[i] += y * gl + z * hl; R[i] += y * gr + z * hr;
  }
  ph[u] = p; ph[u + 1] = q;
}
function oscPulse(L, R, n, p, dt, ddt, gl, gr, pw) {
  const dc = 2 * pw - 1;
  for (let i = 0; i < n; i++) {
    dt += ddt; p += dt; if (p >= 1) p -= 1;
    let y = (p < pw ? 1 : -1) - dc;
    const w = 2 * dt;
    if (p < w) y -= 2 * blep(p / dt);
    if (p > 1 - w) y += 2 * blep((1 - p) / dt);
    const d = p - pw;
    if (d >= 0) { if (d < w) y += 2 * blep(d / dt); }
    else if (-d < w) y -= 2 * blep(-d / dt);
    L[i] += y * gl; R[i] += y * gr;
  }
  return p;
}
function oscTri(L, R, n, p, dt, ddt, gl, gr) {
  for (let i = 0; i < n; i++) {
    dt += ddt; p += dt; if (p >= 1) p -= 1;
    let y = p < 0.5 ? 4 * p - 1 : 3 - 4 * p;
    const w = 2 * dt;
    if (p < w) y += 8 * dt * blamp(p / dt);
    else if (p > 1 - w) y += 8 * dt * blamp((1 - p) / dt);
    let d = p - 0.5; if (d < 0) d = -d;
    if (d < w) y -= 8 * dt * blamp(d / dt);
    L[i] += y * gl; R[i] += y * gr;
  }
  return p;
}
function oscSine(L, R, n, p, dt, ddt, gl, gr) {
  for (let i = 0; i < n; i++) {
    dt += ddt; p += dt; if (p >= 1) p -= 1;
    const y = sinc01(p);
    L[i] += y * gl; R[i] += y * gr;
  }
  return p;
}
const WAVE = { saw: 0, pulse: 1, tri: 2, sine: 3 };
function osc(type, L, R, n, p, dt, ddt, gl, gr, pw) {
  switch (type) {
    case 0: return oscSaw(L, R, n, p, dt, ddt, gl, gr);
    case 1: return oscPulse(L, R, n, p, dt, ddt, gl, gr, pw);
    case 2: return oscTri(L, R, n, p, dt, ddt, gl, gr);
    default: return oscSine(L, R, n, p, dt, ddt, gl, gr);
  }
}
/* Valeur d'une forme d'onde à la phase q (pour la modulation de fréquence) */
function waveAt(type, q, dt, pw) {
  let y;
  if (type === 3) return sinc01(q);
  if (type === 2) {
    y = q < 0.5 ? 4 * q - 1 : 3 - 4 * q;
    return y;
  }
  if (type === 0) {
    y = 2 * q - 1;
    if (q < 2 * dt) y += 2 * blep(q / dt);
    else if (q > 1 - 2 * dt) y -= 2 * blep((1 - q) / dt);
    return y;
  }
  return (q < pw ? 1 : -1) - (2 * pw - 1);
}

/* Décimateur demi-bande (sinus cardinal fenêtré Kaiser, 47 coefficients) */
const HB_N = 47, HB_M = 23;
const HB = (function () {
  function i0(x) { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) * (x / (2 * k)); s += t; } return s; }
  const beta = 7, c = new Float64Array(12);
  let sum = 0;
  for (let j = 0; j < 12; j++) {
    const k = 2 * j + 1;                    // décalages impairs par rapport au centre
    const r = k / HB_M;
    c[j] = Math.sin(Math.PI * k / 2) / (Math.PI * k) * i0(beta * Math.sqrt(1 - r * r * 0.999)) / i0(beta);
    sum += 2 * c[j];
  }
  for (let j = 0; j < 12; j++) c[j] *= 0.5 / sum;
  return c;
})();

const DEF = {
  osc1: 'saw', osc2: 'saw', pw: 0.5, mix2: 0, oct2: 0, det2: 0, sub: 0, noise: 0, uni: 1, spread: 10, width: 0.5,
  cut: 2000, res: 0.2, fenv: 0, fa: 0.002, fd: 0.3, fs: 0, fr: 0.2, aa: 0.002, ad: 0.3, as: 0.8, ar: 0.15,
  key: 0.3, vcut: 0, drive: 0, glide: 0, mono: false, lfoRate: 1, lfoCut: 0, lfoPitch: 0, drift: 0.1, fm: 0, gain: 0
};

class Voice {
  constructor() {
    this.ph1 = new Float64Array(MAXUNI); this.ph2 = new Float64Array(MAXUNI);
    this.sL = new Float64Array(4); this.sR = new Float64Array(4);
    this.active = false; this.gate = false; this.fading = false;
    this.note = 60; this.pitch = 60; this.vel = 0.8; this.key = null; this.end = Infinity; this.age = 0;
    this.amp = 0; this.astage = 0; this.fe = 0; this.fstage = 0;
    this.kill = 1; this.killStep = 0; this.dr = 0; this.drT = 0; this.sph = 0; this.rng = 1;
    this.G = -1; this.dt = -1;
  }
}

class ZikSynth extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.p = Object.assign({}, DEF, o.params || {});
    this.queue = (o.events || []).slice().sort((a, b) => a.t - b.t);
    this.qi = 0;
    this.voices = []; for (let i = 0; i < SLOTS; i++) this.voices.push(new Voice());
    this.count = 0; this.held = []; this.seed = 0x2545F491; this.bend = 0;
    this.poly = o.poly || POLY;       // moins de voix en mode Léger
    this.oL = new Float64Array(CTRL * 2); this.oR = new Float64Array(CTRL * 2);
    this.mod = new Float64Array(CTRL * 2);
    this.bL = new Float64Array(HB_N - 1 + CTRL * 2); this.bR = new Float64Array(HB_N - 1 + CTRL * 2);
    this.uA = new Float64Array(MAXUNI); this.uD = new Float64Array(MAXUNI); this.pA = new Float64Array(MAXUNI);  // par voix d'unisson
    this.uL = new Float64Array(MAXUNI); this.uR = new Float64Array(MAXUNI);
    this.tail = 0;
    this.c = {}; this.sm = null; this.snapParams();
    this.port.onmessage = (e) => this.message(e.data);
  }

  snapParams() {
    const p = this.p;
    this.sm = { lcut: Math.log2(p.cut), res: p.res, drive: p.drive, mix2: p.mix2, sub: p.sub, noise: p.noise,
      pw: p.pw, gain: p.gain, fm: p.fm, width: p.width, spread: p.spread, det2: p.det2 };
  }

  message(m) {
    if (m.type === 'dispose') this.dead = true;          // préécoute démontée
    else if (m.type === 'events') {
      const rest = this.queue.slice(this.qi);
      for (let i = 0; i < m.events.length; i++) rest.push(m.events[i]);
      rest.sort((a, b) => a.t - b.t);
      this.queue = rest; this.qi = 0;
    } else if (m.type === 'bend') {              // molette de hauteur d'un clavier MIDI
      this.bend = +m.v || 0;
    } else if (m.type === 'params') {
      Object.assign(this.p, m.p);
      if (!this.anyActive()) this.snapParams();
    } else if (m.type === 'release') {           // arrêt : relâche tout et oublie la file
      this.queue = []; this.qi = 0; this.held.length = 0;
      for (const v of this.voices) if (v.active) this.releaseVoice(v);
    }
  }

  anyActive() { for (let i = 0; i < SLOTS; i++) if (this.voices[i].active) return true; return false; }

  rand() { let x = this.seed; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.seed = x | 0; return (x >>> 0) / 4294967296; }

  releaseVoice(v) { v.gate = false; v.astage = 2; v.fstage = 2; v.end = Infinity; v.key = null; }
  fadeVoice(v) { if (!v.fading) { v.fading = true; v.gate = false; v.key = null; v.end = Infinity; v.killStep = v.kill / Math.max(1, 0.003 * sampleRate * 2); } }

  allocate() {
    let audible = 0, victim = null, score = -1;
    for (let i = 0; i < SLOTS; i++) {
      const v = this.voices[i];
      if (!v.active || v.fading) continue;
      audible++;
      const s = (v.gate ? 0 : 1e9) + (this.count - v.age);
      if (s > score) { score = s; victim = v; }
    }
    if (audible >= this.poly && victim) this.fadeVoice(victim);
    for (let i = 0; i < SLOTS; i++) if (!this.voices[i].active) return this.voices[i];
    let low = this.voices[0];
    for (let i = 1; i < SLOTS; i++) if (this.voices[i].fading && this.voices[i].kill < low.kill) low = this.voices[i];
    low.active = false;
    return low;
  }

  noteOn(e, frame) {
    const p = this.p;
    const end = e.end == null ? Infinity : Math.max(frame + 8, Math.round(e.end * sampleRate));
    this.count++;
    if (e.end == null && e.key != null) this.held.push({ key: e.key, n: e.n });
    let v = null;
    // liaison (slide) ou mode mono : on reprend la voix en cours
    if (p.mono || e.legato) {
      let best = -1;
      for (let i = 0; i < SLOTS; i++) {
        const w = this.voices[i];
        if (w.active && !w.fading && w.age > best && (p.mono || w.gate)) { v = w; best = w.age; }
      }
    }
    if (v) {
      const legato = e.legato && v.gate;
      v.glideT = legato ? Math.max(p.glide, 0.055) : p.glide;
      v.note = e.n; v.key = e.key == null ? null : e.key; v.end = end; v.age = this.count;
      if (!(v.glideT > 0)) v.pitch = e.n;
      if (!legato) { v.vel = e.v; v.astage = 0; v.fstage = 0; v.gate = true; }
      else v.gate = true;
      return;
    }
    v = this.allocate();
    v.active = true; v.gate = true; v.fading = false; v.kill = 1;
    v.note = e.n; v.glideT = p.glide;
    v.pitch = (p.glide > 0 && this.lastNote != null && p.mono) ? this.lastNote : e.n;
    v.vel = e.v; v.velS = e.v; v.key = e.key == null ? null : e.key; v.end = end; v.age = this.count;
    v.amp = 0; v.astage = 0; v.fe = 0; v.fstage = 0;
    v.sL.fill(0); v.sR.fill(0); v.sph = 0; v.G = -1; v.dt = -1;
    const uni = Math.max(1, Math.min(MAXUNI, p.uni | 0));
    for (let i = 0; i < MAXUNI; i++) {
      v.ph1[i] = uni > 1 ? this.rand() : 0;
      v.ph2[i] = uni > 1 ? this.rand() : 0;
    }
    v.rng = (this.seed ^ (this.count * 2654435761)) | 1;
    v.dr = (this.rand() - 0.5) * 2; v.drT = (this.rand() - 0.5) * 2;
    this.lastNote = e.n;
  }

  noteOff(e) {
    for (let i = this.held.length - 1; i >= 0; i--) if (this.held[i].key === e.key) this.held.splice(i, 1);
    for (const v of this.voices) {
      if (!v.active || v.fading || !v.gate || v.key !== e.key) continue;
      if (this.p.mono && this.held.length) {             // retour à la note encore tenue
        const h = this.held[this.held.length - 1];
        v.note = h.n; v.key = h.key; v.glideT = this.p.glide; if (!(v.glideT > 0)) v.pitch = h.n;
      } else this.releaseVoice(v);
    }
  }

  unison(type, ph, uni, dtOld, dtNew, ratio, gain, n2, pw) {
    const L = this.oL, R = this.oR, uA = this.uA, uL = this.uL, uR = this.uR;
    let u = 0;
    if (type === 0) {
      for (; u + 1 < uni; u += 2) {
        const A = this.pA, D = this.uD;
        for (let k = u; k < u + 2; k++) {
          A[k] = Math.min(0.22, dtOld * uA[k] * ratio);
          D[k] = (Math.min(0.22, dtNew * uA[k] * ratio) - A[k]) / n2;
        }
        oscSaw2(L, R, n2, ph, u, A, D, gain * uL[u], gain * uR[u], gain * uL[u + 1], gain * uR[u + 1]);
      }
    }
    for (; u < uni; u++) {
      const a = Math.min(0.22, dtOld * uA[u] * ratio), d = (Math.min(0.22, dtNew * uA[u] * ratio) - a) / n2;
      ph[u] = osc(type, L, R, n2, ph[u], a, d, gain * uL[u], gain * uR[u], pw);
    }
  }

  /* ce qui ne dépend que des réglages : calculé une fois par bloc pour toutes les voix */
  prepare(n) {
    const p = this.p, sm = this.sm, sr = sampleRate, sr2 = sr * 2, c = this.c;
    const uni = c.uni = Math.max(1, Math.min(MAXUNI, p.uni | 0));
    const stereo = c.stereo = uni > 1 && sm.width > 0.005;
    if (c.spread !== sm.spread || c.width !== sm.width || c.n !== uni || c.st !== stereo) {
      c.spread = sm.spread; c.width = sm.width; c.n = uni; c.st = stereo;
      for (let u = 0; u < uni; u++) {
        const x = uni === 1 ? 0 : (u / (uni - 1)) * 2 - 1;
        this.uA[u] = Math.exp(x * sm.spread * (LN2 / 1200));
        // paires de désaccords opposés placées en miroir : l'image reste centrée, aussi à nombre impair
        const sign = u < (uni - 1) / 2 ? ((u & 1) ? 1 : -1) : (((uni - 1 - u) & 1) ? -1 : 1);
        const pan = stereo ? sign * Math.abs(x) * sm.width : 0;
        this.uL[u] = Math.sqrt(1 - pan); this.uR[u] = Math.sqrt(1 + pan);
      }
    }
    c.r2 = Math.exp((p.oct2 * 1200 + sm.det2) * (LN2 / 1200));
    const norm = 1 / Math.sqrt(uni);
    c.g1 = Math.cos(sm.mix2 * Math.PI / 2) * norm; c.g2 = Math.sin(sm.mix2 * Math.PI / 2) * norm;
    const key = p.fa + '/' + p.fd + '/' + p.fr + '/' + p.aa + '/' + p.ad + '/' + p.ar;
    if (c.key !== key) {
      c.key = key;
      c.fa = Math.exp(-1.466 / (Math.max(0.0008, p.fa) * sr)); c.fd = Math.exp(-4.6 / (Math.max(0.002, p.fd) * sr));
      c.fr = Math.exp(-4.6 / (Math.max(0.004, p.fr) * sr));
      c.aa = Math.exp(-1.466 / (Math.max(0.0008, p.aa) * sr2)); c.ad = Math.exp(-4.6 / (Math.max(0.002, p.ad) * sr2));
      c.ar = Math.exp(-4.6 / (Math.max(0.006, p.ar) * sr2));
    }
    c.k = sm.res * 4.15;
    const pre = 0.45 + sm.drive * sm.drive * 2.6 + sm.drive * 0.5;
    c.inG = pre * (1 + 0.45 * c.k);
    c.level = 1.0 / (0.45 + sm.drive * 0.75) * Math.pow(10, sm.gain / 20);
  }

  renderVoice(v, n, lfo, offset) {
    const p = this.p, sm = this.sm, sr = sampleRate, sr2 = sr * 2, n2 = n * 2, c = this.c;
    const uni = c.uni, stereo = c.stereo;
    const L = this.oL, R = this.oR;
    L.fill(0, 0, n2); R.fill(0, 0, n2);

    // hauteur : glide exponentiel, dérive lente, vibrato
    if (v.pitch !== v.note) {
      if (v.glideT > 0) v.pitch += (v.note - v.pitch) * (1 - Math.exp(-n / (v.glideT * 0.33 * sr)));
      else v.pitch = v.note;
      if (Math.abs(v.note - v.pitch) < 0.001) v.pitch = v.note;
    }
    v.dr += (v.drT - v.dr) * (n / (0.6 * sr));
    if (Math.abs(v.drT - v.dr) < 0.15) { v.drT = (this.xs(v) * 2 - 1); }
    const cents = v.dr * p.drift * 7 + lfo * p.lfoPitch + this.bend * 100;
    const f0 = 440 * Math.exp((v.pitch - 69 + cents / 100) * (LN2 / 12));
    const dtNew = f0 / sr2;
    if (v.dt < 0) v.dt = dtNew;
    const dtOld = v.dt; v.dt = dtNew;

    const t1 = WAVE[p.osc1] || 0, t2 = WAVE[p.osc2] || 0;
    const fm = sm.fm, pw = Math.min(0.95, Math.max(0.05, sm.pw));
    const r2 = c.r2, g1 = c.g1, g2 = c.g2, uA = this.uA, uL = this.uL, uR = this.uR;
    if (fm > 0.0005) {
      // osc2 module la phase d'osc1
      const M = this.mod, depth = fm * fm * 0.5 + fm * 0.3;
      for (let u = 0; u < uni; u++) {
        const det = uA[u], pl = uL[u], pr = uR[u];
        const a = Math.min(0.22, dtOld * det), d = (Math.min(0.22, dtNew * det) - a) / n2;
        let dq = Math.min(0.22, dtOld * det * r2); const dd = (Math.min(0.22, dtNew * det * r2) - dq) / n2;
        let q = v.ph2[u];
        for (let i = 0; i < n2; i++) { dq += dd; q += dq; if (q >= 1) q -= 1; M[i] = waveAt(t2, q, dq, pw); }
        v.ph2[u] = q;
        let ph = v.ph1[u], dp = a;
        for (let i = 0; i < n2; i++) {
          dp += d; ph += dp; if (ph >= 1) ph -= 1;
          let w = ph + M[i] * depth; w -= Math.floor(w);
          const y = waveAt(t1, w, dp, pw) * g1 + M[i] * g2;
          L[i] += y * pl; R[i] += y * pr;
        }
        v.ph1[u] = ph;
      }
    } else {
      if (g1 > 0.0005) this.unison(t1, v.ph1, uni, dtOld, dtNew, 1, g1, n2, pw);
      if (g2 > 0.0005) this.unison(t2, v.ph2, uni, dtOld, dtNew, r2, g2, n2, pw);
    }
    if (sm.sub > 0.001) {
      const a = dtOld * 0.5, d = (dtNew - dtOld) * 0.5 / n2;
      v.sph = oscSine(L, R, n2, v.sph, a, d, sm.sub * 0.9, sm.sub * 0.9);
    }
    if (sm.noise > 0.001) {
      let x = v.rng; const gn = sm.noise * 0.7;
      for (let i = 0; i < n2; i++) {
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        const y = (x | 0) * (gn / 2147483648); L[i] += y; R[i] += y;
      }
      v.rng = x;
    }

    // enveloppe de filtre
    const fa = c.fa, fd = c.fd, fr = c.fr;
    for (let i = 0; i < n; i++) {
      if (v.fstage === 0) { v.fe = 1.3 + (v.fe - 1.3) * fa; if (v.fe >= 1) { v.fe = 1; v.fstage = 1; } }
      else if (v.fstage === 1) v.fe = p.fs + (v.fe - p.fs) * fd;
      else v.fe *= fr;
    }
    v.velS += (v.vel - v.velS) * Math.min(1, n / (0.004 * sr));

    let oct = sm.lcut + p.fenv * v.fe + p.key * (v.pitch - 60) / 12 + p.vcut * v.velS + p.lfoCut * lfo + v.dr * p.drift * 0.04;
    let fc = Math.exp(oct * LN2);
    if (fc < 16) fc = 16; else if (fc > 20000) fc = 20000;
    if (fc > sr2 * 0.45) fc = sr2 * 0.45;
    const g = Math.tan(Math.PI * fc / sr2), Gn = g / (1 + g);
    if (v.G < 0) v.G = Gn;
    const G0 = v.G, dG = (Gn - G0) / n2; v.G = Gn;

    const k = c.k, inG = c.inG;
    // enveloppe d'amplitude, calculée une fois et appliquée aux deux canaux
    const aa = c.aa, ad = c.ad, ar = c.ar, as = p.as;
    const lvl = c.level * (0.25 * v.velS + 0.75 * v.velS * v.velS);
    const E = this.mod;
    let amp = v.amp, stage = v.astage, kill = v.kill;
    for (let i = 0; i < n2; i++) {
      if (stage === 0) { amp = 1.3 + (amp - 1.3) * aa; if (amp >= 1) { amp = 1; stage = 1; } }
      else if (stage === 1) amp = as + (amp - as) * ad;
      else amp *= ar;
      if (v.fading) { kill -= v.killStep; if (kill < 0) kill = 0; }
      E[i] = amp * kill * lvl;
    }
    v.amp = amp; v.astage = stage; v.kill = kill;

    if (stereo) this.ladder2(v, offset, n2, G0, dG, k, inG, E);
    else this.ladder(v, offset, n2, G0, dG, k, inG, E);

    if ((v.fading && kill <= 0) || (stage === 2 && amp < 3e-5) || (stage === 1 && as < 1e-4 && amp < 3e-5 && v.key == null)) {
      v.active = false; v.gate = false; v.fading = false; v.amp = 0;
    }
  }

  xs(v) { let x = v.rng; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; v.rng = x | 0; return (x >>> 0) / 4294967296; }

  /* filtre ladder 4 pôles ZDF, saturation dans la boucle ; version mono */
  ladder(v, off, n2, G, dG, k, inG, E) {
    const inp = this.oL, bL = this.bL, bR = this.bR, s = v.sL;
    let s1 = s[0], s2 = s[1], s3 = s[2], s4 = s[3];
    let q = 1 / (1 + k * G * G * G * G);
    const Ge = G + dG * n2, dq = (1 / (1 + k * Ge * Ge * Ge * Ge) - q) / n2;
    for (let i = 0; i < n2; i++) {
      G += dG; q += dq;
      let u = (inp[i] * inG - k * (((s1 * G + s2) * G + s3) * G + s4) * (1 - G)) * q;
      if (u > 1.5) u = 1; else if (u < -1.5) u = -1; else u -= u * u * u * (4 / 27);
      let w = (u - s1) * G; const y1 = w + s1; s1 = y1 + w;
      w = (y1 - s2) * G; const y2 = w + s2; s2 = y2 + w;
      w = (y2 - s3) * G; const y3 = w + s3; s3 = y3 + w;
      w = (y3 - s4) * G; const y4 = w + s4; s4 = y4 + w;
      const out = y4 * E[i];
      bL[off + i] += out; bR[off + i] += out;
    }
    if (!(s4 > 1e-18 || s4 < -1e-18)) s4 = 0;
    if (!(s1 > 1e-18 || s1 < -1e-18)) s1 = 0;
    s[0] = s1; s[1] = s2; s[2] = s3; s[3] = s4;
    v.sR.set(s);                      // les deux états restent alignés
  }

  /* les deux canaux dans la même boucle : calculs communs et parallélisme */
  ladder2(v, off, n2, G, dG, k, inG, E) {
    const iL = this.oL, iR = this.oR, bL = this.bL, bR = this.bR, s = v.sL, t = v.sR;
    let s1 = s[0], s2 = s[1], s3 = s[2], s4 = s[3], t1 = t[0], t2 = t[1], t3 = t[2], t4 = t[3];
    let q = 1 / (1 + k * G * G * G * G);
    const Ge = G + dG * n2, dq = (1 / (1 + k * Ge * Ge * Ge * Ge) - q) / n2;
    for (let i = 0; i < n2; i++) {
      G += dG; q += dq;
      const h = 1 - G;
      let u = (iL[i] * inG - k * (((s1 * G + s2) * G + s3) * G + s4) * h) * q;
      let x = (iR[i] * inG - k * (((t1 * G + t2) * G + t3) * G + t4) * h) * q;
      if (u > 1.5) u = 1.5; else if (u < -1.5) u = -1.5;
      if (x > 1.5) x = 1.5; else if (x < -1.5) x = -1.5;
      u -= u * u * u * (4 / 27); x -= x * x * x * (4 / 27);
      let w = (u - s1) * G, z = (x - t1) * G; const y1 = w + s1, z1 = z + t1; s1 = y1 + w; t1 = z1 + z;
      w = (y1 - s2) * G; z = (z1 - t2) * G; const y2 = w + s2, z2 = z + t2; s2 = y2 + w; t2 = z2 + z;
      w = (y2 - s3) * G; z = (z2 - t3) * G; const y3 = w + s3, z3 = z + t3; s3 = y3 + w; t3 = z3 + z;
      w = (y3 - s4) * G; z = (z3 - t4) * G; const y4 = w + s4, z4 = z + t4; s4 = y4 + w; t4 = z4 + z;
      const g = E[i];
      bL[off + i] += y4 * g; bR[off + i] += z4 * g;
    }
    if (!(s4 > 1e-18 || s4 < -1e-18)) s4 = 0;
    if (!(t4 > 1e-18 || t4 < -1e-18)) t4 = 0;
    s[0] = s1; s[1] = s2; s[2] = s3; s[3] = s4; t[0] = t1; t[1] = t2; t[2] = t3; t[3] = t4;
  }

  decimate(bus, out, at, n) {
    const H = HB_N - 1;
    for (let i = 0; i < n; i++) {
      const c = H + 2 * i + 1 - HB_M;
      let y = 0.5 * bus[c];
      for (let j = 0; j < 12; j++) y += HB[j] * (bus[c - 2 * j - 1] + bus[c + 2 * j + 1]);
      out[at + i] = y;
    }
    bus.copyWithin(0, 2 * n, 2 * n + H);
    bus.fill(0, H);
  }

  process(inputs, outputs) {
    if (this.dead) return false;
    const out = outputs[0], outL = out[0], outR = out[1] || out[0];
    const frames = outL.length, p = this.p, sm = this.sm;
    let i = 0;
    while (i < frames) {
      const f = currentFrame + i;
      while (this.qi < this.queue.length && Math.round(this.queue[this.qi].t * sampleRate) <= f) {
        const e = this.queue[this.qi++];
        if (e.type === 'off') this.noteOff(e); else this.noteOn(e, f);
      }
      let n = Math.min(CTRL, frames - i), any = false;
      if (this.qi < this.queue.length) n = Math.min(n, Math.round(this.queue[this.qi].t * sampleRate) - f);
      for (let k = 0; k < SLOTS; k++) {
        const v = this.voices[k];
        if (!v.active) continue;
        any = true;
        if (v.gate && v.end <= f) { this.releaseVoice(v); }
        else if (v.gate && v.end - f < n) n = v.end - f;
      }
      if (!any && this.tail <= 0) {           // repos : coût nul
        const skip = this.qi < this.queue.length
          ? Math.min(frames - i, Math.max(1, Math.round(this.queue[this.qi].t * sampleRate) - f))
          : frames - i;
        outL.fill(0, i, i + skip); outR.fill(0, i, i + skip);
        i += skip; continue;
      }
      // lissage des paramètres
      const a = 1 - Math.exp(-n / (0.012 * sampleRate));
      sm.lcut += (Math.log2(Math.max(16, p.cut)) - sm.lcut) * a;
      sm.res += (p.res - sm.res) * a; sm.drive += (p.drive - sm.drive) * a; sm.mix2 += (p.mix2 - sm.mix2) * a;
      sm.sub += (p.sub - sm.sub) * a; sm.noise += (p.noise - sm.noise) * a; sm.pw += (p.pw - sm.pw) * a;
      sm.gain += (p.gain - sm.gain) * a; sm.fm += (p.fm - sm.fm) * a; sm.width += (p.width - sm.width) * a;
      sm.spread += (p.spread - sm.spread) * a; sm.det2 += (p.det2 - sm.det2) * a;
      const t = (f / sampleRate) * p.lfoRate;
      const lfo = (p.lfoCut || p.lfoPitch) ? sinc01(t - Math.floor(t)) : 0;
      if (any) this.prepare(n);
      for (let k = 0; k < SLOTS; k++) if (this.voices[k].active) this.renderVoice(this.voices[k], n, lfo, HB_N - 1);
      this.tail = any ? HB_N : this.tail - n;
      this.decimate(this.bL, outL, i, n);
      this.decimate(this.bR, outR, i, n);
      i += n;
    }
    if (this.qi > 256) { this.queue.splice(0, this.qi); this.qi = 0; }
    return true;
  }
}
registerProcessor('zik-synth', ZikSynth);

/* Compresseur simple sans latence, lié stéréo */
class Comp {
  constructor() { this.env = 0; this.hp = 0; this.x1 = 0; }
  set(th, ratio, att, rel, knee, makeup) {
    this.th = th; this.ratio = ratio; this.knee = knee; this.makeup = Math.pow(10, makeup / 20);
    this.ca = Math.exp(-1 / (att * sampleRate)); this.cr = Math.exp(-1 / (rel * sampleRate));
    this.hc = Math.exp(-2 * Math.PI * 90 / sampleRate);
  }
  /* renvoie le gain linéaire (sans rattrapage) pour la crête d'entrée */
  gain(mono, peak) {
    // détection peu sensible au grave pour éviter le pompage
    this.hp = this.hc * (this.hp + mono - this.x1); this.x1 = mono;
    let d = Math.abs(this.hp); d = Math.max(d, peak * 0.5);
    const db = d > 1e-6 ? 8.685889638 * Math.log(d) : -120;
    const over = db - this.th, kn = this.knee;
    let red = 0;
    if (over > kn / 2) red = over * (1 - 1 / this.ratio);
    else if (over > -kn / 2) { const q = over + kn / 2; red = (1 - 1 / this.ratio) * q * q / (2 * kn); }
    const c = red > this.env ? this.ca : this.cr;
    this.env = red + (this.env - red) * c;
    if (this.env < 1e-6) this.env = 0;
    return this.env ? Math.exp(-this.env * 0.1151292546) : 1;
  }
}

class ZikGlue extends AudioWorkletProcessor {
  constructor() {
    super(); this.c = new Comp(); this.c.set(-16, 3, 0.012, 0.11, 6, 2);
    this.port.onmessage = (e) => { if (e.data.type === 'dispose') this.dead = true; };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const inp = inputs[0], out = outputs[0], oL = out[0], oR = out[1] || out[0];
    const iL = inp && inp[0], iR = inp && (inp[1] || inp[0]);
    for (let i = 0; i < oL.length; i++) {
      const l = iL ? iL[i] : 0, r = iR ? iR[i] : 0;
      const g = this.c.gain((l + r) * 0.5, Math.max(Math.abs(l), Math.abs(r))) * this.c.makeup;
      oL[i] = l * g; oR[i] = r * g;
    }
    return true;
  }
}
registerProcessor('zik-glue', ZikGlue);

/* Filtre biquad de Butterworth passe-haut */
class HP {
  constructor(f) {
    const w = 2 * Math.PI * f / sampleRate, c = Math.cos(w), al = Math.sin(w) / Math.SQRT2, a0 = 1 + al;
    this.b0 = (1 + c) / 2 / a0; this.b1 = -(1 + c) / a0; this.a1 = -2 * c / a0; this.a2 = (1 - al) / a0;
    this.z1 = 0; this.z2 = 0;
  }
  run(x) {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b0 * x - this.a2 * y;
    if (this.z1 < 1e-20 && this.z1 > -1e-20) this.z1 = 0;
    if (this.z2 < 1e-20 && this.z2 > -1e-20) this.z2 = 0;
    return y;
  }
}

/* Effets maintenus « En direct » (Sans grave, Arrêt de bande, Hachoir, Écrasé), à l'entrée du maître, donc avant
   le limiteur. Pilotés par les paramètres fx* de zik-master (0 ou 1, planifiables). Au repos, rien n'est calculé
   et le son passe sans être touché. */
const LOWCUT = 220, CRUSH_RATE = 7500, CRUSH_STEPS = 24;
class Jeu {
  constructor() {
    let size = 1; while (size < sampleRate * 0.75) size <<= 1;
    this.mask = size - 1; this.tL = new Float32Array(size); this.tR = new Float32Array(size);
    this.low = 0; this.chop = 0; this.crush = 0; this.stop = 0; this.tape = false;
    this.l = 0; this.r = 0; this.p = null;
  }
  /* vrai s'il y a quelque chose à faire dans ce bloc */
  wants(p) {
    this.p = p;
    if (this.low || this.chop || this.crush || this.tape) return true;
    for (const a of [p.fxLow, p.fxStop, p.fxChop, p.fxCrush]) if (a && (a[0] > 0.5 || a[a.length - 1] > 0.5)) return true;
    return false;
  }
  run(i, l, r) {
    const p = this.p, on = (a) => (a.length > 1 ? a[i] : a[0]) > 0.5;
    const toward = (v, up, time) => (up ? Math.min(1, v + 1 / (time * sampleRate)) : Math.max(0, v - 1 / (time * sampleRate)));

    /* Écrasé : échantillonneur-bloqueur et quantification, niveau efficace rendu égal à celui de l'entrée */
    const crush = on(p.fxCrush);
    if (crush || this.crush) {
      if (!this.crush) { this.ph = 1; this.msD = this.msW = 0; this.cg = this.cgT = 1; this.cn = 0; this.hl = this.hr = 0; }
      this.crush = toward(this.crush, crush, 0.008);
      this.ph += CRUSH_RATE / sampleRate;
      if (this.ph >= 1) { this.ph %= 1; this.hl = Math.round(l * CRUSH_STEPS) / CRUSH_STEPS; this.hr = Math.round(r * CRUSH_STEPS) / CRUSH_STEPS; }
      const k = 30 / sampleRate;
      this.msD += (l * l + r * r - this.msD) * k; this.msW += (this.hl * this.hl + this.hr * this.hr - this.msW) * k;
      if (!(this.cn++ & 31)) this.cgT = this.msW > 1e-9 ? Math.min(1.5, Math.max(0.6, Math.sqrt(this.msD / this.msW))) : 1;
      this.cg += (this.cgT - this.cg) * 0.004;
      l += this.crush * (this.hl * this.cg - l); r += this.crush * (this.hr * this.cg - r);
    }

    /* Sans grave : passe-haut à 24 dB par octave sur tout le mixage */
    const low = on(p.fxLow);
    if (low || this.low) {
      if (!this.low) this.hp = [new HP(LOWCUT), new HP(LOWCUT), new HP(LOWCUT), new HP(LOWCUT)];
      this.low = toward(this.low, low, 0.025);
      const h = this.hp;
      l += this.low * (h[1].run(h[0].run(l)) - l); r += this.low * (h[3].run(h[2].run(r)) - r);
    }

    /* Arrêt de bande : on enregistre depuis l'appui et on relit de plus en plus lentement ; au relâchement,
       fondu vers le direct, qui n'a jamais cessé d'avancer : le morceau revient en mesure */
    const stop = on(p.fxStop);
    if (stop && !this.tape) {
      this.tape = true; this.stop = 1; this.w = 0; this.rd = 0; this.x = 0;
      this.len = Math.min(p.fxStopDur[0] * sampleRate, this.mask * 1.8);
    }
    if (this.tape) {
      if (!stop) this.stop = toward(this.stop, false, 0.015); else this.stop = 1;
      const m = this.mask;
      this.tL[this.w & m] = l; this.tR[this.w & m] = r; this.w++;
      const v = Math.max(0, 1 - this.x++ / this.len), g = Math.min(1, v / 0.3);
      const a = Math.floor(this.rd), f = this.rd - a;
      const yl = g * (this.tL[a & m] * (1 - f) + (f ? this.tL[(a + 1) & m] * f : 0));
      const yr = g * (this.tR[a & m] * (1 - f) + (f ? this.tR[(a + 1) & m] * f : 0));
      this.rd += v;
      l += this.stop * (yl - l); r += this.stop * (yr - r);
      if (!this.stop) this.tape = false;
    }

    /* Hachoir : ouvert la première moitié de chaque double croche, calé sur la grille */
    const chop = on(p.fxChop);
    if (chop || this.chop) {
      this.chop = toward(this.chop, chop, 0.005);
      const per = p.fxChopPer[0];
      let at = (((currentFrame + i) / sampleRate - p.fxChopOff[0]) % per);
      if (at < 0) at += per;
      const g = Math.max(0, Math.min(1, at / 0.002, (per * 0.5 - at) / 0.005));
      const k = 1 - this.chop * (1 - g);
      l *= k; r *= k;
    }
    this.l = l; this.r = r;
  }
}

/* Interpolation x8 pour la crête inter-échantillons (48 coefficients) */
const TP_T = 48, TP_D = 24;
const TP = [1, 2, 3, 4, 5, 6, 7].map((ph) => {
  const c = new Float64Array(TP_T); let sum = 0;
  for (let j = 0; j < TP_T; j++) {
    const x = j - (TP_D - 1) - ph / 8;       // position relative au point interpolé
    const w = 0.5 + 0.5 * Math.cos(Math.PI * x / TP_D);
    c[j] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; sum += c[j];
  }
  for (let j = 0; j < TP_T; j++) c[j] /= sum;
  return c;
});

class ZikMaster extends AudioWorkletProcessor {
  /* level : volume imposé par l'automation du morceau ; négatif = volume de la console */
  /* fx* : effets maintenus (voir Jeu) ; durée de l'arrêt de bande, période et phase du hachoir en secondes */
  static get parameterDescriptors() {
    const fx = (name, defaultValue, automationRate) => ({ name, defaultValue, automationRate: automationRate || 'a-rate' });
    return [fx('level', -1), fx('fxLow', 0), fx('fxStop', 0), fx('fxChop', 0), fx('fxCrush', 0),
      fx('fxStopDur', 0.5, 'k-rate'), fx('fxChopPer', 0.125, 'k-rate'), fx('fxChopOff', 0, 'k-rate')];
  }
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    this.p = Object.assign({ glue: 0.3, vol: 1 }, o.params || {});
    this.meterOn = o.meter !== false;
    this.hpL = new HP(30); this.hpR = new HP(30); this.hpS = new HP(120); this.hpS2 = new HP(120);
    this.comp = new Comp();
    this.jeu = new Jeu();
    this.vol = this.p.vol; this.glue = this.p.glue; this.setGlue();
    this.ceil = Math.pow(10, -1.15 / 20);
    const W = this.W = Math.max(8, Math.round(0.003 * sampleRate));
    this.D = W - 1 + TP_D;
    let size = 1; while (size < this.D + TP_T + 2) size <<= 1;
    this.mask = size - 1;
    this.dL = new Float32Array(size); this.dR = new Float32Array(size);
    this.n = 0; this.prevTp = 0; this.pkNow = 0; this.pkOld = 0;
    this.qv = new Float64Array(W + 1); this.qt = new Float64Array(W + 1); this.qh = 0; this.qn = 0;
    this.box = new Float64Array(W).fill(1); this.bi = 0; this.sum = W;
    this.env = 1; this.hold = 0; this.holdN = Math.round(0.022 * sampleRate);
    this.rel = 1 - Math.exp(-1 / (0.11 * sampleRate));
    this.mL = 0; this.mR = 0; this.mPeak = 0; this.mGr = 1; this.mc = 0;
    this.port.onmessage = (e) => { if (e.data.type === 'params') Object.assign(this.p, e.data.p); };
  }
  setGlue() {
    const g = this.glue;
    this.comp.set(-9 - g * 11, 1.3 + g * 1.7, 0.025, 0.22, 8, g * 3);
  }
  process(inputs, outputs, parameters) {
    const level = (parameters && parameters.level) || [-1];
    if (this.n === 0 && level[0] >= 0) this.vol = level[0];
    const inp = inputs[0], out = outputs[0], oL = out[0], oR = out[1] || out[0];
    const iL = inp && inp[0], iR = inp && (inp[1] || inp[0]);
    const mask = this.mask, dL = this.dL, dR = this.dR, W = this.W, D = this.D, ceil = this.ceil;
    if (Math.abs(this.p.glue - this.glue) > 0.002) { this.glue += (this.p.glue - this.glue) * 0.2; this.setGlue(); }
    const vs = 1 - Math.exp(-1 / (0.015 * sampleRate));
    const jeu = parameters && parameters.fxLow && this.jeu.wants(parameters) ? this.jeu : null;
    for (let i = 0; i < oL.length; i++) {
      let l = iL ? iL[i] : 0, r = iR ? iR[i] : 0;
      if (l * 0 !== 0) l = 0; if (r * 0 !== 0) r = 0;
      if (jeu) { jeu.run(i, l, r); l = jeu.l; r = jeu.r; }
      l = this.hpL.run(l); r = this.hpR.run(r);
      const mid = (l + r) * 0.5, side = this.hpS2.run(this.hpS.run((l - r) * 0.5));   // grave mono
      l = mid + side; r = mid - side;
      const lv = level.length > 1 ? level[i] : level[0];
      this.vol += ((lv >= 0 ? lv : this.p.vol) - this.vol) * vs;
      const cg = this.comp.gain(mid, Math.max(Math.abs(l), Math.abs(r))) * this.comp.makeup * this.vol;
      l *= cg; r *= cg;

      const n = this.n++;
      dL[n & mask] = l; dR[n & mask] = r;
      // crête vraie autour de l'échantillon n - TP_D
      let tp = Math.max(Math.abs(dL[(n - TP_D) & mask]), Math.abs(dR[(n - TP_D) & mask]));
      let inter = Math.max(Math.abs(dL[(n - TP_D + 1) & mask]), Math.abs(dR[(n - TP_D + 1) & mask]));
      // inutile d'interpoler un échantillon loin sous la crête récente (le maintien la couvre)
      const local = tp > inter ? tp : inter;
      if (local > this.pkNow) this.pkNow = local;
      if ((n & 31) === 31) { this.pkOld = this.pkNow; this.pkNow = 0; }
      if (local > ceil * 0.6 && local >= 0.68 * Math.max(this.pkNow, this.pkOld)) {
        for (let ph = 0; ph < TP.length; ph++) {
          const c = TP[ph]; let a = 0, b = 0;
          for (let j = 0; j < TP_T; j++) {
            const k = (n - TP_T + 1 + j) & mask;
            a += c[j] * dL[k]; b += c[j] * dR[k];
          }
          if (a < 0) a = -a; if (b < 0) b = -b;
          if (a > inter) inter = a; if (b > inter) inter = b;
        }
      } else inter = 0;
      const peak = Math.max(tp, inter, this.prevTp); this.prevTp = inter;
      const need = peak > ceil ? ceil / peak : 1;
      // minimum glissant sur la fenêtre d'anticipation
      const qv = this.qv, qt = this.qt, cap = W + 1;
      while (this.qn && qv[(this.qh + this.qn - 1) % cap] >= need) this.qn--;
      const tail = (this.qh + this.qn) % cap; qv[tail] = need; qt[tail] = n; this.qn++;
      if (qt[this.qh] <= n - W) { this.qh = (this.qh + 1) % cap; this.qn--; }
      const m = qv[this.qh];
      // maintien puis retour : évite la distorsion du grave
      if (m <= this.env) { this.env = m; this.hold = this.holdN; }
      else if (this.hold > 0) this.hold--;
      else this.env += (m - this.env) * this.rel;
      this.sum += this.env - this.box[this.bi]; this.box[this.bi] = this.env; if (++this.bi === W) this.bi = 0;
      let gain = this.sum / W; if (gain > 1) gain = 1;
      let yl = dL[(n - D) & mask] * gain, yr = dR[(n - D) & mask] * gain;
      if (yl > ceil) yl = ceil; else if (yl < -ceil) yl = -ceil;
      if (yr > ceil) yr = ceil; else if (yr < -ceil) yr = -ceil;
      oL[i] = yl; oR[i] = yr;
      if (this.meterOn) {
        const al = Math.abs(yl), ar = Math.abs(yr);
        if (al > this.mL) this.mL = al; if (ar > this.mR) this.mR = ar;
        if (gain < this.mGr) this.mGr = gain;
      }
    }
    if (this.meterOn) {
      this.mc += oL.length;
      if (this.mc >= sampleRate / 30) {
        this.mPeak = Math.max(this.mL, this.mR, this.mPeak * 0.93);
        this.port.postMessage({ l: this.mL, r: this.mR, peak: this.mPeak, gr: -20 * Math.log10(Math.max(1e-4, this.mGr)) });
        this.mL = this.mR = 0; this.mGr = 1; this.mc = 0;
      }
    }
    return true;
  }
}
registerProcessor('zik-master', ZikMaster);
})();
