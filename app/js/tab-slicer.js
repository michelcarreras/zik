/* Onglet « Découpe » : charger ou enregistrer un son, le couper, le jouer sur des pads, le séquencer. */
(function () {
  'use strict';
  var Zik = window.Zik = window.Zik || {};
  var MAX_SLICES = 32;

  /* ====================== Analyse du signal (sans DOM, testable) ====================== */
  function fft(re, im) {
    var n = re.length, i, j = 0, k, len;
    for (i = 1; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j |= bit;
      if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (len = 2; len <= n; len <<= 1) {
      var ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += len) {
        var cr = 1, ci = 0;
        for (k = 0; k < len / 2; k++) {
          var a = i + k, b = a + len / 2;
          var xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          var nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }

  var WIN = 1024, HOP = 256;

  // Flux spectral : ce qui monte d'une trame à l'autre. La trame f est centrée sur l'échantillon f*HOP.
  function spectralFlux(x) {
    var frames = Math.floor(x.length / HOP) + 1, flux = new Float32Array(frames);
    var hann = new Float32Array(WIN), re = new Float32Array(WIN), im = new Float32Array(WIN);
    var half = WIN / 2, prev = new Float32Array(half), cur = new Float32Array(half), peak = 0, i, k;
    for (i = 0; i < WIN; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / WIN);
    for (i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    var g = peak > 1e-6 ? 1 / peak : 0;
    for (var f = 0; f < frames; f++) {
      var start = f * HOP - half;
      for (i = 0; i < WIN; i++) {
        var p = start + i;
        re[i] = p >= 0 && p < x.length ? x[p] * g * hann[i] : 0; im[i] = 0;
      }
      fft(re, im);
      var sum = 0;
      for (k = 0; k < half; k++) {
        cur[k] = Math.log(1 + 40 * Math.sqrt(re[k] * re[k] + im[k] * im[k]) / (WIN / 4));
        var ref = Math.max(prev[k], k > 0 ? prev[k - 1] : 0, k < half - 1 ? prev[k + 1] : 0);
        if (cur[k] > ref) sum += cur[k] - ref;
      }
      flux[f] = sum;
      var t = prev; prev = cur; cur = t;
    }
    var max = 0;
    for (i = 0; i < frames; i++) max = Math.max(max, flux[i]);
    if (max > 0) for (i = 0; i < frames; i++) flux[i] /= max;
    return flux;
  }

  // Coefficients de prédiction linéaire (Levinson-Durbin)
  function lpc(x, from, to, order) {
    var r = new Float64Array(order + 1), a = new Float64Array(order + 1), i, k;
    for (k = 0; k <= order; k++)
      for (i = Math.max(from + k, k); i < to; i++) r[k] += x[i] * x[i - k];
    a[0] = 1;
    if (r[0] <= 1e-12) return a;
    r[0] *= 1 + 1e-6;
    var err = r[0];
    for (i = 1; i <= order; i++) {
      var acc = r[i];
      for (k = 1; k < i; k++) acc += a[k] * r[i - k];
      var ref = -acc / err, tmp = a.slice();
      for (k = 1; k < i; k++) a[k] = tmp[k] + ref * tmp[i - k];
      a[i] = ref;
      err *= 1 - ref * ref;
      if (err <= r[0] * 1e-9) break;
    }
    return a;
  }

  // Vrai début d'une attaque : premier échantillon que le son d'avant ne permettait pas de prévoir.
  function refine(x, sr, approx) {
    var ORDER = 16;
    var a = Math.max(0, approx - Math.round(0.022 * sr));
    var b = Math.min(x.length, approx + Math.round(0.03 * sr));
    var bg = Math.max(0, a - Math.round(0.035 * sr));
    var co = lpc(x, bg, a, ORDER), i, k;
    function residual(n) {
      var e = x[n];
      for (k = 1; k <= ORDER; k++) if (n - k >= 0) e += co[k] * x[n - k];
      return Math.abs(e);
    }
    var before = 0, after = 0, res = new Float32Array(b - a);
    for (i = bg + ORDER; i < a; i++) before = Math.max(before, residual(i));
    for (i = a; i < b; i++) { res[i - a] = residual(i); after = Math.max(after, res[i - a]); }
    var thr = Math.max(before * 1.6, after * 0.07, 1e-4);
    if (thr > after * 0.6) thr = after * 0.4;
    var at = approx;
    for (i = a; i < b; i++) if (res[i - a] > thr) { at = i; break; }
    return zeroCrossing(x, at, Math.round(0.0015 * sr));
  }

  // Passage par zéro le plus proche, de préférence juste avant pour ne pas rogner l'attaque.
  function zeroCrossing(x, at, reach) {
    at = Math.max(0, Math.min(x.length - 1, at));
    for (var d = 0; d <= reach; d++) {
      var i = at - d;
      if (i <= 0) return 0;
      if (x[i] === 0 || (x[i - 1] <= 0) !== (x[i] <= 0)) return Math.abs(x[i - 1]) < Math.abs(x[i]) ? i - 1 : i;
    }
    return at;
  }

  // Instants (secondes) des attaques. sensitivity 0..1.
  function detectOnsets(x, sr, sensitivity, max) {
    if (sensitivity == null) sensitivity = 0.5;
    var flux = spectralFlux(x), fps = sr / HOP, found = [], f, k;
    var delta = 0.01 + 0.35 * Math.pow(1 - sensitivity, 2), W = Math.round(0.12 * fps);
    for (f = 0; f < flux.length; f++) {
      var v = flux[f], isPeak = v > 0.015;
      for (k = Math.max(0, f - 4); isPeak && k <= Math.min(flux.length - 1, f + 4); k++)
        if (flux[k] > v || (flux[k] === v && k < f)) isPeak = false;
      if (!isPeak) continue;
      var near = Array.prototype.slice.call(flux, Math.max(0, f - W), Math.min(flux.length, f + W + 1))
        .sort(function (p, q) { return p - q; });
      if (v < near[near.length >> 1] + delta) continue;
      var at = refine(x, sr, f * HOP);
      // fin de fichier ou silence : ce n'est pas une attaque
      var e = 0;
      for (k = at; k < Math.min(x.length, at + 1024); k++) e = Math.max(e, Math.abs(x[k]));
      if (e < 0.01) continue;
      var last = found[found.length - 1];
      if (last && at - last.at < 0.05 * sr) { if (v > last.s) { last.s = v; } continue; }
      found.push({ at: at, s: v });
    }
    max = max || MAX_SLICES;
    if (found.length > max) {
      var first = found[0];
      var keep = found.slice(1).sort(function (p, q) { return q.s - p.s; }).slice(0, max - 1);
      found = [first].concat(keep).sort(function (p, q) { return p.at - q.at; });
    }
    return found.map(function (o) { return o.at / sr; });
  }

  // Tempo d'une boucle : on privilégie un nombre entier de temps dans la durée du fichier.
  function estimateBpm(x, sr) {
    var dur = x.length / sr;
    if (dur < 0.9) return null;
    var cut = x.length > sr * 40 ? x.subarray(0, sr * 40) : x;
    var flux = spectralFlux(cut), fps = sr / HOP, n = flux.length, i, mean = 0;
    for (i = 0; i < n; i++) mean += flux[i] / n;
    var env = new Float32Array(n), peaks = [];
    for (i = 0; i < n; i++) env[i] = flux[i] - mean;
    for (i = 0; i < n; i++)
      if (flux[i] > 0.08 && !(flux[i - 1] > flux[i]) && !(flux[i + 1] >= flux[i])) peaks.push(i);
    if (peaks.length < 2) return null;
    function corr(bpm) {
      var lag = 60 / bpm * fps, l = Math.floor(lag), fr = lag - l, s = 0, e = 0;
      for (var j = 0; j + l + 1 < n; j++) { s += env[j] * ((1 - fr) * env[j + l] + fr * env[j + l + 1]); e += env[j] * env[j]; }
      return e > 0 ? Math.max(0, s / e) : 0;
    }
    function prior(bpm) { var d = Math.log2(bpm / 125); return Math.exp(-d * d / 0.5); }
    function align(bpm) {
      var step = 60 / bpm / 4 * fps, re = 0, im = 0, w = 0;
      peaks.forEach(function (p) {
        var a = 2 * Math.PI * (p - peaks[0]) / step;
        re += flux[p] * Math.cos(a); im += flux[p] * Math.sin(a); w += flux[p];
      });
      return Math.sqrt(re * re + im * im) / w;
    }
    var best = null;
    if (dur <= 40) {
      for (var beats = 2; beats <= 128; beats++) {
        var bpm = beats * 60 / dur;
        if (bpm < 65 || bpm > 185) continue;
        var al = align(bpm), bar = beats % 4 === 0 ? 1.5 : beats % 2 === 0 ? 1 : 0.7;
        var score = al * al * prior(bpm) * bar * (0.4 + corr(bpm));
        if (!best || score > best.score) best = { bpm: bpm, score: score, al: al };
      }
    }
    if (!best || best.al < 0.6) {
      best = null;
      for (var b = 65; b <= 185; b += 0.5) {
        var sc = (corr(b) + 0.5 * corr(b / 2)) * prior(b);
        if (sc > 0 && (!best || sc > best.score)) best = { bpm: b, score: sc };
      }
    }
    return best ? Math.round(best.bpm * 100) / 100 : null;
  }

  function sliceIndexAt(points, t) {
    var j = -1;
    for (var i = 0; i < points.length; i++) if (points[i] <= t + 0.005) j = i;
    return j;
  }

  // Après un changement de coupes, chaque pas et chaque « inversé » suit le même morceau de son.
  function remap(project, before, after, shift, length) {
    function move(i) {
      if (before[i] == null) return -1;
      var t = before[i] - (shift || 0);
      if (t < -0.005 || (length != null && t >= length - 0.005)) return -1;
      return Math.max(0, sliceIndexAt(after, t));
    }
    project.patterns.forEach(function (pat) {
      if (!pat.slices) return;
      pat.slices = pat.slices.map(function (c) {
        if (!c) return null;
        var j = move(c.s);
        return j < 0 ? null : Object.assign({}, c, { s: j });
      });
    });
    var rev = (project.slicer.rev || []).map(move).filter(function (j) { return j >= 0; });
    project.slicer.rev = rev.filter(function (j, k) { return rev.indexOf(j) === k; });
    project.slicer.points = after;
  }

  Zik.slicerDSP = { detectOnsets: detectOnsets, estimateBpm: estimateBpm, remap: remap, zeroCrossing: zeroCrossing, spectralFlux: spectralFlux };

  /* ====================== Onglet ====================== */
  if (typeof document === 'undefined') return;

  var KEYS = [
    ['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'],
    ['KeyQ', 'A'], ['KeyW', 'Z'], ['KeyE', 'E'], ['KeyR', 'R'],
    ['KeyA', 'Q'], ['KeyS', 'S'], ['KeyD', 'D'], ['KeyF', 'F'],
    ['KeyZ', 'W'], ['KeyX', 'X'], ['KeyC', 'C'], ['KeyV', 'V']
  ];
  var VOICES = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
  var VOICE_NAMES = { kick: 'Kick', snare: 'Caisse', clap: 'Clap', chh: 'Charley', ohh: 'Ouvert', tom: 'Tom', perc: 'Perc', ride: 'Ride' };
  var SLOTS = 'ABCDEFGHIJKLMNOP'.split('');

  var app, root, els = {}, visible = false, raf = 0, readyEngine = null, actions = 0;
  var S = {
    ref: null, projRef: null, buf: null, mono: null, name: '', loading: 0, peaks: null,
    mode: 'onsets', sens: 0.5, parts: 16,
    view: { start: 0, span: 1 }, sel: 0, marker: -1, bank: 0, bar: 0, slot: 0,
    trim: null, loopBpm: null, drag: null, pointers: new Map(), lastTap: null,
    head: null, rec: false, stepSeen: -1, stepAt: 0, dirty: true, job: 0, theme: ''
  };

  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    for (var k in attrs || {}) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    [].concat(kids || []).forEach(function (c) { if (c != null) el.append(c); });
    return el;
  }
  function btn(text, onclick, extra) {
    return h('button', Object.assign({ type: 'button', class: 'btn', onclick: onclick, text: text }, extra));
  }
  function project() { return app.history.get(); }
  function points() {
    if (S.drag && S.drag.points) return S.drag.points;
    var sl = project().slicer;
    return sl && sl.points && sl.points.length ? sl.points : [0];
  }
  function slicer() { return Object.assign({ sample: null, points: [], gate: false, tune: 0, decay: 1, rev: [], stretch: null, mode: 'perc', pitch: 0 }, project().slicer); }
  function fail(e) { app.toast(e && e.message ? e.message : String(e)); }

  function ensureSlicer(p) {
    p.slicer = Object.assign({ sample: null, points: [], gate: false, tune: 0, decay: 1, rev: [], stretch: null, mode: 'perc', pitch: 0 }, p.slicer);
    p.patterns.forEach(function (pat) { if (!pat.slices) pat.slices = new Array(64).fill(null); });
    if (p.mix && !p.mix.slices) p.mix.slices = { vol: 0.8, pan: 0, mute: false, solo: false, rev: 0, dly: 0, duck: 0, cut: 1, drive: 0 };
  }
  function commit(label, fn) {
    // libellé unique : sinon l'historique fusionne deux gestes rapprochés en un seul « annuler »
    app.history.commit(label + ' (découpe ' + (++actions) + ')', function (p) { ensureSlicer(p); fn(p); });
    refresh();
  }

  function audio() {
    return Promise.resolve(app.ensureAudio()).then(function () { readyEngine = app.engine; });
  }
  function withAudio(fn) {
    // déjà prêt : appel direct, aucune latence ajoutée
    if (readyEngine === app.engine) fn(); else audio().then(fn).catch(fail);
  }

  /* ---------- Chargement d'un son ---------- */
  function fetchBuffer(ref) {
    if (ref.indexOf('user:') === 0) {
      return Zik.library.get(ref.slice(5)).then(function (it) {
        if (!it) throw new Error('Le son de la découpe n\'est plus dans la bibliothèque.');
        return Zik.library.decode(it.arrayBuffer).then(function (buf) { return { buf: buf, name: it.meta.name, bpm: it.meta.bpm }; });
      });
    }
    var path = ref.replace(/^file:/, ''), name = path.split('/').pop();
    var cached = app.engine.buffer && app.engine.buffer(ref);
    /* en mode Léger le moteur décode à 32 kHz : ce qui sera coupé et enregistré repart du fichier */
    if (cached && !app.engine.light) return Promise.resolve({ buf: cached, name: name });
    return app.engine.readSample(path).then(function (ab) {
      if (!ab) throw new Error('Son introuvable : ' + name);
      return ab;
    }).then(Zik.library.decode).then(function (buf) { return { buf: buf, name: name }; });
  }

  function monoOf(buf) {
    var out = new Float32Array(buf.length);
    for (var c = 0; c < buf.numberOfChannels; c++) {
      var d = buf.getChannelData(c);
      for (var i = 0; i < out.length; i++) out[i] += d[i] / buf.numberOfChannels;
    }
    return out;
  }

  function setBuffer(ref, buf, name) {
    S.ref = ref; S.buf = buf; S.name = name; S.mono = buf ? monoOf(buf) : null; S.peaks = null;
    S.view = { start: 0, span: buf ? buf.duration : 1 };
    S.sel = 0; S.marker = -1; S.bank = 0; S.trim = null; S.head = null; S.dirty = true;
    if (buf) {
      var step = 64, mins = new Float32Array(Math.ceil(buf.length / step)), maxs = new Float32Array(mins.length);
      for (var i = 0; i < buf.length; i++) {
        var b = (i / step) | 0, v = S.mono[i];
        if (v < mins[b]) mins[b] = v;
        if (v > maxs[b]) maxs[b] = v;
      }
      S.peaks = { step: step, mins: mins, maxs: maxs };
    }
  }

  // Le projet fait foi : après un « annuler » ou un changement de projet, on recharge.
  function sync() {
    var ref = project().slicer && project().slicer.sample || null;
    if (ref === S.projRef) return Promise.resolve();
    S.projRef = ref;
    if (ref === S.ref) return Promise.resolve();
    var job = ++S.job;
    if (!ref) { setBuffer(null, null, ''); S.loopBpm = null; refresh(); return Promise.resolve(); }
    S.ref = ref;
    return fetchBuffer(ref).then(function (r) {
      if (job !== S.job) return;
      setBuffer(ref, r.buf, r.name);
      S.loopBpm = slicer().stretch || r.bpm || estimateBpm(S.mono, r.buf.sampleRate);
      refresh();
    }).catch(function (e) {
      if (job !== S.job) return;
      setBuffer(null, null, ''); S.ref = ref; fail(e); refresh();
    });
  }

  // Charge un son dans la découpe et le coupe aux attaques.
  function loadRef(ref, opts) {
    opts = opts || {};
    var job = ++S.job;
    els.status.textContent = 'Lecture du son…';
    return fetchBuffer(ref).then(function (r) {
      if (job !== S.job) return;
      setBuffer(ref, r.buf, r.name);
      var dur = r.buf.duration;
      var bpm = opts.bpm || r.bpm || (dur >= 1.5 ? estimateBpm(S.mono, r.buf.sampleRate) : null);
      S.loopBpm = bpm;
      S.mode = 'onsets';
      if (opts.parts) {      // boucle réenregistrée : parts égales, et le menu le dit
        S.mode = 'equal'; S.parts = opts.parts;
        if (els.partsSel) {
          if (![].some.call(els.partsSel.options, function (o) { return +o.value === opts.parts; }))
            els.partsSel.append(h('option', { value: opts.parts, text: opts.parts + ' parts' }));
          els.partsSel.value = opts.parts;
        }
      }
      els.mode.value = S.mode; showCutControls();
      var pts = cutPoints();
      commit('Charger un son dans la découpe', function (p) {
        p.slicer.sample = ref; p.slicer.points = pts; p.slicer.rev = [];
        p.slicer.gate = false;   // un appui bref joue toute la tranche
        p.slicer.stretch = opts.follow && bpm ? bpm : null;
        p.slicer.mode = opts.stretchMode || 'perc';
        p.slicer.pitch = 0;
        p.patterns.forEach(function (pat) {
          if (pat.mods) delete pat.mods.slices;
          pat.slices = pat.slices.map(function (c) { return c && c.s < pts.length ? c : null; });
        });
      });
      els.status.textContent = '';
    }).catch(function (e) { els.status.textContent = ''; fail(e); });
  }

  function addFile(file) {
    els.status.textContent = 'Lecture du fichier…';
    return Zik.library.add(file, { name: file.name }).then(function (m) {
      return loadRef('user:' + m.id);
    }).catch(function (e) { els.status.textContent = ''; fail(e); });
  }

  /* ---------- Coupes ---------- */
  function cutPoints() {
    var buf = S.buf, sr = buf.sampleRate, i;
    if (S.mode === 'equal') {
      var out = [];
      for (i = 0; i < S.parts; i++) out.push(zeroCrossing(S.mono, Math.round(i * buf.length / S.parts), 64) / sr);
      return out;
    }
    var on = detectOnsets(S.mono, sr, S.sens);
    if (!on.length) return [0];
    // du son avant la première attaque : il garde sa tranche
    var lead = 0;
    for (i = 0; i < Math.round((on[0] - 0.01) * sr); i++) lead = Math.max(lead, Math.abs(S.mono[i]));
    if (on[0] > 0.08 && lead > 0.05) on.unshift(0);
    return on.slice(0, MAX_SLICES);
  }

  function setPoints(label, pts) {
    var before = points().slice();
    pts = pts.slice().sort(function (a, b) { return a - b; })
      .filter(function (t, i, a) { return !i || t - a[i - 1] > 0.004; }).slice(0, MAX_SLICES);
    commit(label, function (p) { remap(p, before, pts); });
    S.sel = Math.min(S.sel, pts.length - 1);
    refresh();
  }

  function recut() {
    if (!S.buf || S.mode === 'manual') return;
    S.marker = -1;
    setPoints(S.mode === 'equal' ? 'Couper en parts égales' : 'Couper aux attaques', cutPoints());
  }

  function toManual() { S.mode = 'manual'; els.mode.value = 'manual'; showCutControls(); }

  function addMarker(t) {
    var pts = points().slice();
    if (pts.length >= MAX_SLICES) { app.toast('32 tranches au maximum.'); return; }
    var sr = S.buf.sampleRate;
    t = zeroCrossing(S.mono, Math.round(t * sr), Math.round(0.002 * sr)) / sr;
    pts.push(t); toManual(); setPoints('Ajouter une coupe', pts);
    S.marker = S.sel = sliceIndexAt(points(), t); refresh();
  }

  function deleteMarker(i) {
    var pts = points().slice();
    if (pts.length < 2 || i < 0 || i >= pts.length) return;
    pts.splice(i, 1); toManual(); S.marker = -1; S.sel = Math.max(0, i - 1);
    setPoints('Supprimer une coupe', pts);
  }

  function sliceBounds(i) {
    var pts = points();
    return [pts[i], i + 1 < pts.length ? pts[i + 1] : S.buf.duration];
  }

  function playRate() {
    var sl = slicer(), r = Math.pow(2, sl.tune / 12);
    if (sl.stretch) r *= project().bpm / sl.stretch;
    return r;
  }

  function playSlice(i, vel) {
    if (!S.buf || i >= points().length) return;
    withAudio(function () {
      app.engine.playSlice(i, vel);
      var b = sliceBounds(i);
      S.head = { from: b[0], to: b[1], rev: slicer().rev.indexOf(i) >= 0, at: performance.now(), rate: playRate() };
    });
  }

  /* ---------- Nouveaux sons tirés de la découpe ---------- */
  function channelsOf(from, to, opts) {
    var sr = S.buf.sampleRate, a = Math.max(0, Math.round(from * sr)), b = Math.min(S.buf.length, Math.round(to * sr));
    var out = [], gain = 1, fin = Math.min(Math.round(0.003 * sr), (b - a) >> 1), fout = Math.min(Math.round(0.006 * sr), (b - a) >> 1);
    var c, i;
    for (c = 0; c < Math.min(2, S.buf.numberOfChannels); c++) out.push(S.buf.getChannelData(c).slice(a, b));
    if (opts.reverse) out.forEach(function (d) { d.reverse(); });
    if (opts.normalize) {
      var peak = 0;
      out.forEach(function (d) { for (i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i])); });
      if (peak > 1e-5) gain = 0.891 / peak;
    }
    out.forEach(function (d) {
      var n = d.length;
      for (i = 0; i < n; i++) d[i] *= gain;
      // fondu d'entrée seulement si le morceau ne démarre pas déjà près de zéro (on garde l'attaque)
      if (Math.abs(d[0]) > 0.02) for (i = 0; i < fin; i++) d[i] *= i / fin;
      for (i = 0; i < fout; i++) d[n - 1 - i] *= i / fout;
    });
    return out;
  }

  function saveSound(channels, name, kind, bpm) {
    var opts = { name: name, kind: kind };
    if (bpm) opts.bpm = bpm;
    return Zik.library.add(Zik.library.wav(channels, S.buf.sampleRate), opts);
  }

  function renderSlice(i, name, kind) {
    var b = sliceBounds(i);
    return saveSound(channelsOf(b[0], b[1], { reverse: slicer().rev.indexOf(i) >= 0 }), name, kind);
  }

  function sendToDrum(voice) {
    var i = S.sel;
    return renderSlice(i, S.name.slice(0, 60) + ', tranche ' + (i + 1), 'hit').then(function (m) {
      commit('Envoyer une tranche vers la batterie', function (p) {
        p.voices[voice] = Object.assign({}, p.voices[voice], { sample: 'user:' + m.id });
      });
      app.toast('Tranche ' + (i + 1) + ' placée sur la voix ' + VOICE_NAMES[voice] + '.');
    }).catch(fail);
  }

  function useAsInstrument() {
    var i = S.sel;
    var ready = points().length === 1 && S.ref.indexOf('user:') === 0 && !slicer().rev.length
      ? Promise.resolve({ id: S.ref.slice(5) })
      : renderSlice(i, S.name.slice(0, 60) + ', note ' + (i + 1), 'tone');
    return ready.then(function (m) {
      commit('Jouer en instrument', function (p) { p.sound.lead = 'user:' + m.id; });
      app.toast('La mélodie joue maintenant ce son.');
    }).catch(fail);
  }

  // Rognage et normalisation : on crée un nouveau son, l'original reste dans la bibliothèque.
  function deriveSound(from, to, normalize, suffix, label) {
    var chans = channelsOf(from, to, { normalize: normalize });
    var before = points().slice(), len = to - from;
    var pts = before.map(function (t) { return t - from; }).filter(function (t) { return t > 0.005 && t < len - 0.005; });
    pts.unshift(0);
    var stretch = slicer().stretch, bpm = S.loopBpm;
    return saveSound(chans, S.name.replace(/ \((rogné|normalisé)\)$/, '').slice(0, 68) + suffix, null, bpm).then(function (m) {
      var ref = 'user:' + m.id;
      return fetchBuffer(ref).then(function (r) {
        S.job++;
        setBuffer(ref, r.buf, r.name);
        commit(label, function (p) {
          remap(p, before, pts, from, len);
          p.slicer.sample = ref; p.slicer.stretch = stretch;
        });
      });
    }).catch(fail);
  }

  function silenceBounds() {
    var x = S.mono, sr = S.buf.sampleRate, peak = 0, a = 0, b = x.length - 1, i;
    for (i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    var thr = peak * 0.015;
    while (a < b && Math.abs(x[a]) < thr) a++;
    while (b > a && Math.abs(x[b]) < thr) b--;
    return [Math.max(0, a / sr - 0.003), Math.min(S.buf.duration, b / sr + 0.02)];
  }

  /* ---------- Boucle de batterie du projet ---------- */
  function drumLoop() {
    var p = project(), slot = S.slot, bpm = p.bpm, pat = p.patterns[slot];
    var bars = pat.bars || 1;
    var empty = VOICES.every(function (v) { return !(pat.drums[v] || []).slice(0, bars * 16).some(function (x) { return x > 0; }); });
    if (empty) { app.toast('Le motif ' + SLOTS[slot] + ' n\'a pas de batterie. Composez-en une dans la Groovebox.'); return Promise.resolve(); }
    var clone = JSON.parse(JSON.stringify(p));
    var only = JSON.parse(JSON.stringify(pat));
    ['bass', 'chords', 'lead', 'slices'].forEach(function (t) { only[t] = new Array(64).fill(null); });
    clone.patterns = clone.patterns.map(function () { return JSON.parse(JSON.stringify(only)); });
    clone.chain = [0];
    // la batterie doit s'entendre même si elle est coupée dans le mixage
    Object.keys(clone.mix || {}).forEach(function (t) { clone.mix[t].mute = false; clone.mix[t].solo = false; });
    els.status.textContent = 'Rendu de la batterie…';
    els.drumBtns.forEach(function (b) { b.disabled = true; });
    return audio().then(function () { return app.engine.loadFor(clone); }).then(function () {
      return app.engine.render(clone, { mode: 'pattern', slot: 0, loops: 1, sampleRate: 44100, tail: 0 });
    }).then(function (buf) {
      var n = Math.min(buf.length, Math.round(bars * 4 * 60 / bpm * buf.sampleRate)), chans = [];
      for (var c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c).slice(0, n));
      chans.forEach(function (d) { for (var i = 0, f = Math.min(220, n); i < f; i++) d[n - 1 - i] *= i / f; });
      return Zik.library.add(Zik.library.wav(chans, buf.sampleRate), { name: 'Boucle de batterie ' + bpm + ' BPM', kind: 'loop', bpm: bpm });
    }).then(function (m) {
      return loadRef('user:' + m.id, { bpm: bpm, follow: true });
    }).catch(fail).then(function () {
      els.status.textContent = '';
      els.drumBtns.forEach(function (b) { b.disabled = false; });
    });
  }

  /* ---------- Micro ---------- */
  var mic = null;

  function micError(e) {
    var n = e && e.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') return 'Accès au micro refusé. Autorisez le micro pour ce site dans le navigateur, ou importez un fichier.';
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Aucun micro détecté. Branchez-en un, ou importez un fichier.';
    if (n === 'NotReadableError') return 'Le micro est occupé par une autre application.';
    return 'Le micro n\'est pas disponible ici. Importez un fichier à la place.';
  }

  function openMic() {
    els.recBox.hidden = false;
    if (mic) return;
    var md = navigator.mediaDevices, Ctx = window.AudioContext || window.webkitAudioContext;
    els.recStart.disabled = true;
    if (!md || !md.getUserMedia || !Ctx) { els.recMsg.textContent = micError(); return; }
    els.recMsg.textContent = 'Demande d\'accès au micro…';
    var m = mic = { state: 'opening', chunks: [], count: 0, level: 0, hold: 0 };
    m.ctx = new Ctx();
    md.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (stream) {
      if (mic !== m) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      m.stream = stream;
      m.src = m.ctx.createMediaStreamSource(stream);
      // capture PCM sans perte, sans worklet (marche aussi sous une CSP stricte)
      m.node = m.ctx.createScriptProcessor(2048, 1, 1);
      m.node.onaudioprocess = function (ev) {
        var d = ev.inputBuffer.getChannelData(0), peak = 0;
        for (var i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
        m.level = Math.max(peak, m.level * 0.8);
        if (m.state === 'rec' || (m.state === 'count' && m.ctx.currentTime >= m.startAt)) {
          if (m.state === 'count') { m.state = 'rec'; els.recMsg.textContent = 'Prise en cours.'; }
          m.chunks.push(new Float32Array(d)); m.count += d.length;
          if (m.count > m.ctx.sampleRate * 120) stopRec();
        }
      };
      m.src.connect(m.node); m.node.connect(m.ctx.destination);
      if (m.ctx.state === 'suspended') m.ctx.resume();
      m.state = 'ready';
      els.recStart.disabled = false;
      els.recMsg.textContent = 'Micro prêt. Vérifiez le niveau puis démarrez.';
    }).catch(function (e) {
      if (mic !== m) return;
      closeMic(true);
      els.recMsg.textContent = micError(e);
    });
  }

  function closeMic(keepBox) {
    if (mic) {
      if (mic.node) { mic.node.onaudioprocess = null; mic.node.disconnect(); mic.src.disconnect(); }
      if (mic.stream) mic.stream.getTracks().forEach(function (t) { t.stop(); });
      if (mic.ctx && mic.ctx.state !== 'closed') mic.ctx.close();
      mic = null;
    }
    if (!els.recBox) return;
    els.recStart.textContent = 'Démarrer';
    els.recStart.classList.remove('accent');
    els.level.style.width = '0%';
    els.recTime.textContent = '0,0 s';
    if (!keepBox) els.recBox.hidden = true;
  }

  function startRec() {
    if (!mic || mic.state !== 'ready') return;
    mic.chunks = []; mic.count = 0;
    mic.counted = els.countIn.checked;
    if (mic.counted) {
      var beat = 60 / project().bpm, t0 = mic.ctx.currentTime + 0.1;
      for (var i = 0; i < 4; i++) {
        var o = mic.ctx.createOscillator(), g = mic.ctx.createGain(), t = t0 + i * beat;
        o.frequency.value = i ? 1000 : 1500;
        g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
        o.connect(g); g.connect(mic.ctx.destination); o.start(t); o.stop(t + 0.05);
      }
      mic.startAt = t0 + 4 * beat;
      mic.state = 'count';
      els.recMsg.textContent = 'Décompte : quatre temps.';
    } else {
      mic.state = 'rec';
      els.recMsg.textContent = 'Prise en cours.';
    }
    els.recStart.textContent = 'Arrêter';
    els.recStart.classList.add('accent');
  }

  function stopRec() {
    var m = mic;
    if (!m || (m.state !== 'rec' && m.state !== 'count')) return;
    var sr = m.ctx.sampleRate, data = new Float32Array(m.count), o = 0, counted = m.counted;
    m.chunks.forEach(function (c) { data.set(c, o); o += c.length; });
    var peak = 0;
    for (var i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    if (data.length < sr * 0.1 || peak < 0.003) {
      m.state = 'ready';
      els.recStart.textContent = 'Démarrer'; els.recStart.classList.remove('accent');
      els.recMsg.textContent = data.length < sr * 0.1 ? 'Prise trop courte, recommencez.' : 'La prise est silencieuse. Vérifiez le micro puis recommencez.';
      return;
    }
    // sans décompte, on enlève le silence du début ; avec, on garde le calage sur le temps
    if (!counted) {
      var a = 0;
      while (a < data.length && Math.abs(data[a]) < peak * 0.03) a++;
      data = data.subarray(Math.max(0, a - Math.round(sr * 0.005)));
    }
    closeMic();
    var d = new Date(), name = 'Prise du ' + d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) + ' à ' +
      d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    Zik.library.add(Zik.library.wav([data], sr), { name: name }).then(function (meta) {
      return loadRef('user:' + meta.id);
    }).catch(fail);
  }

  /* ---------- Séquence ---------- */
  function pattern() { return project().patterns[S.slot]; }
  function stepSeconds() { return 60 / project().bpm / 4; }
  function lenSteps(i, stepDur) {
    var b = sliceBounds(i);
    return Math.max(1, Math.min(64, Math.round((b[1] - b[0]) / stepDur)));
  }

  function paint(step) {
    var cell = pattern().slices && pattern().slices[step], s = S.sel;
    if (!S.buf) return;
    var remove = cell && cell.s === s;
    var len = lenSteps(s, stepSeconds() * (slicer().stretch ? project().bpm / slicer().stretch : 1));
    commit(remove ? 'Effacer un pas' : 'Placer une tranche', function (p) {
      p.patterns[S.slot].slices[step] = remove ? null : { s: s, v: 0.85, len: len };
    });
    if (!remove) playSlice(s, 0.85);
  }

  // La boucle telle qu'à l'origine : chaque tranche sur la double croche où elle tombe.
  function originalOrder() {
    var pts = points(), bpm = S.loopBpm || project().bpm, step = 60 / bpm / 4, t0 = pts[0] < step / 2 ? 0 : pts[0];
    var total = Math.max(1, Math.round((S.buf.duration - t0) / step));
    var bars = total <= 16 ? 1 : total <= 32 ? 2 : 4;
    var cells = new Array(64).fill(null), place = [], best = [];
    pts.forEach(function (t, i) {
      var at = Math.round((t - t0) / step), off = Math.abs((t - t0) / step - at);
      if (at < 0 || at >= bars * 16) return;
      if (best[at] != null && best[at] <= off) return;
      best[at] = off; place[at] = i;
    });
    var used = [];
    place.forEach(function (s, at) { if (s != null) used.push([at, s]); });
    used.forEach(function (u, k) {
      var next = k + 1 < used.length ? used[k + 1][0] : Math.min(bars * 16, total);
      cells[u[0]] = { s: u[1], v: 0.85, len: Math.max(1, next - u[0]) };
    });
    // une boucle plus courte que le motif se répète
    if (total < bars * 16) for (var i = total; i < bars * 16; i++) cells[i] = cells[i % total] && Object.assign({}, cells[i % total]);
    return { cells: cells, bars: bars, long: total > 64 };
  }

  function putInOrder() {
    if (!S.buf) return;
    var o = originalOrder(), bpm = S.loopBpm;
    commit('Remettre les tranches dans l\'ordre', function (p) {
      p.patterns[S.slot].slices = o.cells;
      p.patterns[S.slot].bars = o.bars;
      if (p.patterns[S.slot].mods) delete p.patterns[S.slot].mods.slices;
      // tempo différent : la lecture suit le projet pour garder l'enchaînement
      if (bpm && Math.abs(bpm - p.bpm) > 0.05) p.slicer.stretch = bpm;
    });
    if (o.long) app.toast('Le son dépasse 4 mesures : seul le début est placé.');
  }

  // Mélange par temps : le premier reste en place, les autres s'échangent ou se répètent.
  function shuffleCells(cells, bars, rand) {
    var beats = bars * 4, blocks = [], order = [], i, j;
    for (i = 0; i < beats; i++) { blocks.push(cells.slice(i * 4, i * 4 + 4)); order.push(i); }
    for (i = order.length - 1; i > 1; i--) {
      j = 1 + Math.floor(rand() * i);
      var t = order[i]; order[i] = order[j]; order[j] = t;
    }
    var out = cells.slice();
    for (i = 0; i < beats; i++) {
      var block = blocks[order[i]].map(function (c) { return c && Object.assign({}, c); });
      var r = rand();
      if (i && r < 0.18 && block[0]) block = [block[0], null, Object.assign({}, block[0], { v: 0.65 }), null];   // croches répétées
      else if (i && r < 0.34 && block[0] && block[2]) { var k = block[0]; block[0] = block[2]; block[2] = k; }   // demi-temps échangés
      for (j = 0; j < 4; j++) {
        var c = block[j];
        if (c) c.len = Math.min(c.len || 1, 4 - j);
        out[i * 4 + j] = c || null;
      }
    }
    return out;
  }

  function shuffle() {
    if (!S.buf) return;
    var pat = pattern(), bars = pat.bars || 1, cells = pat.slices || [];
    var empty = !cells.slice(0, bars * 16).some(Boolean);
    if (empty) { var o = originalOrder(); cells = o.cells; bars = o.bars; }
    var out = shuffleCells(cells, bars, Math.random), tries = 0;
    while (JSON.stringify(out) === JSON.stringify(cells) && tries++ < 8) out = shuffleCells(cells, bars, Math.random);
    commit('Mélanger les tranches', function (p) {
      p.patterns[S.slot].slices = out; p.patterns[S.slot].bars = bars;
      if (p.patterns[S.slot].mods) delete p.patterns[S.slot].mods.slices;
    });
  }

  function togglePlay() {
    if (app.engine.playing) { if (app.stop) app.stop(); else app.engine.stop(); S.stepSeen = -1; refresh(); return; }
    audio().then(function () {
      // le transport de l'en-tête reste à jour ; en mode Morceau, on boucle quand même le motif choisi
      if (app.play && app.ui && app.ui.mode !== 'song') app.play();
      else app.engine.play({ mode: 'pattern', slot: S.slot, countIn: !!(app.countIn && app.countIn()) });
      refresh();
    }).catch(fail);
  }

  // Pas le plus proche de l'instant présent, pendant que la boucle tourne.
  function recordHit(i, vel) {
    if (!S.rec || !app.engine.playing) return;
    var pos = app.engine.position(), slot = pos.slot, pat = project().patterns[slot];
    var total = (pat.bars || 1) * 16, stepDur = stepSeconds();
    var wait = app.engine.countingIn ? app.engine.countingIn() : 0;
    if (wait > stepDur / 2) return;                       // pendant le décompte, rien ne s'écrit
    if (pos.step !== S.stepSeen) { S.stepSeen = pos.step; S.stepAt = performance.now(); }
    var step = wait > 0 ? 0 : (pos.step + ((performance.now() - S.stepAt) / 1000 > stepDur / 2 ? 1 : 0)) % total;
    var len = lenSteps(i, stepDur);
    commit('Enregistrer une tranche', function (p) { p.patterns[slot].slices[step] = { s: i, v: Math.round(vel * 100) / 100, len: len }; });
  }

  function hitPad(n, vel) {
    var i = S.bank * 16 + n;
    if (!S.buf || i >= points().length) return;
    playSlice(i, vel);
    recordHit(i, vel);
    S.sel = i; S.marker = -1;
    var pad = els.pads[n];
    pad.classList.add('sl-hit');
    clearTimeout(pad._t);
    pad._t = setTimeout(function () { pad.classList.remove('sl-hit'); }, 120);
    // le reste de l'écran est mis à jour après le son
    requestAnimationFrame(refreshSelection);
  }

  function releasePad(n) {
    if (slicer().gate && app.engine.stopSlice) app.engine.stopSlice(S.bank * 16 + n);
  }

  /* ---------- Onde ---------- */
  function cssVar(n, d) { return getComputedStyle(root).getPropertyValue(n).trim() || d; }
  function clampView() {
    if (!S.buf) return;
    var d = S.buf.duration;
    S.view.span = Math.max(Math.min(0.02, d), Math.min(d, S.view.span));
    S.view.start = Math.max(0, Math.min(d - S.view.span, S.view.start));
  }
  function zoom(factor, at) {
    if (!S.buf) return;
    if (at == null) at = S.view.start + S.view.span / 2;
    var rel = (at - S.view.start) / S.view.span;
    S.view.span *= factor; clampView();
    S.view.start = at - rel * S.view.span; clampView();
    S.dirty = true; syncScroll();
  }
  function syncScroll() {
    if (!S.buf) return;
    var room = S.buf.duration - S.view.span;
    els.scroll.disabled = room <= 0.0005;
    els.scroll.value = room > 0 ? Math.round(S.view.start / room * 1000) : 0;
  }
  function xOf(t, w) { return (t - S.view.start) / S.view.span * w; }
  function tOf(clientX) {
    var r = els.canvas.getBoundingClientRect();
    return S.view.start + (clientX - r.left) / r.width * S.view.span;
  }

  function draw() {
    var cv = els.canvas, w = cv.clientWidth, ht = cv.clientHeight;
    if (!w || !S.buf) return;
    var dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(ht * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(ht * dpr); }
    var g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    var ink = cssVar('--ink', '#111'), ink2 = cssVar('--ink2', '#555'), accent = cssVar('--accent', '#e8251a'),
      bg = cssVar('--panel2', '#fff'), panel = cssVar('--panel', '#ddd'), line = cssVar('--line', '#999');
    g.fillStyle = bg; g.fillRect(0, 0, w, ht);
    var pts = points(), sr = S.buf.sampleRate, i, x;
    // tranche choisie
    if (S.sel < pts.length && !S.trim) {
      var b = sliceBounds(S.sel);
      g.fillStyle = panel; g.fillRect(xOf(b[0], w), 0, xOf(b[1], w) - xOf(b[0], w), ht);
    }
    var mid = ht / 2 + 8, amp = ht / 2 - 14;
    g.fillStyle = line; g.fillRect(0, mid, w, 1);
    g.fillStyle = ink;
    var per = S.view.span * sr / w, pk = S.peaks;
    for (x = 0; x < w; x++) {
      var from = Math.floor(S.view.start * sr + x * per), to = Math.max(from + 1, Math.floor(S.view.start * sr + (x + 1) * per));
      var lo = 0, hi = 0, v;
      if (per >= pk.step * 2) {
        for (i = (from / pk.step) | 0; i < Math.min(pk.mins.length, Math.ceil(to / pk.step)); i++) { lo = Math.min(lo, pk.mins[i]); hi = Math.max(hi, pk.maxs[i]); }
      } else {
        lo = 1; hi = -1;
        for (i = from; i <= to && i < S.mono.length; i++) { v = S.mono[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (lo > hi) lo = hi = 0;
      }
      g.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
    }
    g.font = '11px ' + cssVar('--font', 'sans-serif');
    g.textBaseline = 'middle';
    var lastLabel = -99;
    pts.forEach(function (t, k) {
      var px = Math.round(xOf(t, w));
      if (px < -20 || px > w + 2) return;
      var on = k === S.marker;
      g.fillStyle = on || k === S.sel ? accent : ink2;
      g.fillRect(px, 0, on ? 2 : 1, ht);
      var label = String(k + 1), lw = Math.max(14, g.measureText(label).width + 6);
      if (px - lastLabel >= lw || on) {
        g.fillRect(px, 0, lw, 15);
        g.fillStyle = bg; g.fillText(label, px + 3, 8);
        lastLabel = px;
      }
    });
    if (S.trim) {
      var a = xOf(S.trim[0], w), z = xOf(S.trim[1], w);
      g.globalAlpha = 0.82; g.fillStyle = panel;
      g.fillRect(0, 0, Math.max(0, a), ht); g.fillRect(z, 0, Math.max(0, w - z), ht);
      g.globalAlpha = 1; g.fillStyle = accent;
      g.fillRect(a, 0, 2, ht); g.fillRect(z - 2, 0, 2, ht);
      g.fillRect(a, ht - 22, 12, 22); g.fillRect(z - 12, ht - 22, 12, 22);
    }
    if (S.headTime != null) {
      var hx = xOf(S.headTime, w);
      if (hx >= 0 && hx <= w) { g.fillStyle = accent; g.fillRect(hx, 0, 2, ht); }
    }
  }

  function nearestMarker(clientX, type) {
    var r = els.canvas.getBoundingClientRect(), reach = type === 'mouse' ? 7 : 18, best = -1, dist = reach;
    points().forEach(function (t, i) {
      var d = Math.abs(r.left + xOf(t, r.width) - clientX);
      if (d <= dist) { dist = d; best = i; }
    });
    return best;
  }

  function canvasDown(e) {
    if (!S.buf || e.button > 0) return;
    els.canvas.focus({ preventScroll: true });
    S.pointers.set(e.pointerId, e.clientX);
    try { els.canvas.setPointerCapture(e.pointerId); } catch (x) { /* pointeur simulé */ }
    if (S.pointers.size === 2) {
      var xs = Array.from(S.pointers.values());
      S.drag = { pinch: Math.max(10, Math.abs(xs[0] - xs[1])), span: S.view.span, at: tOf((xs[0] + xs[1]) / 2) };
      return;
    }
    var t = tOf(e.clientX), d = { x: e.clientX, start: S.view.start, moved: false, marker: -1, handle: -1, type: e.pointerType };
    if (S.trim) {
      d.handle = Math.abs(t - S.trim[0]) < Math.abs(t - S.trim[1]) ? 0 : 1;
      var r = els.canvas.getBoundingClientRect();
      if (Math.abs(r.left + xOf(S.trim[d.handle], r.width) - e.clientX) > 24) d.handle = -1;
    } else d.marker = nearestMarker(e.clientX, e.pointerType);
    S.drag = d;
  }

  function canvasMove(e) {
    var d = S.drag;
    if (!d) {
      if (S.buf && e.pointerType === 'mouse') els.canvas.style.cursor = nearestMarker(e.clientX, 'mouse') >= 0 ? 'ew-resize' : 'default';
      return;
    }
    S.pointers.set(e.pointerId, e.clientX);
    var r = els.canvas.getBoundingClientRect();
    if (d.pinch) {
      if (S.pointers.size < 2) return;
      var xs = Array.from(S.pointers.values());
      zoom(d.span * d.pinch / Math.max(10, Math.abs(xs[0] - xs[1])) / S.view.span, d.at);
      return;
    }
    if (!d.moved && Math.abs(e.clientX - d.x) < 4) return;
    d.moved = true;
    if (d.handle >= 0) {
      var t = Math.max(0, Math.min(S.buf.duration, tOf(e.clientX)));
      S.trim[d.handle] = d.handle ? Math.max(S.trim[0] + 0.02, t) : Math.min(S.trim[1] - 0.02, t);
    } else if (d.marker >= 0) {
      if (!d.points) d.points = points().slice();
      var lo = d.marker ? d.points[d.marker - 1] + 0.005 : 0;
      var hi = d.marker + 1 < d.points.length ? d.points[d.marker + 1] - 0.005 : S.buf.duration - 0.005;
      d.points[d.marker] = Math.max(lo, Math.min(hi, tOf(e.clientX)));
      S.marker = S.sel = d.marker;
    } else {
      S.view.start = d.start - (e.clientX - d.x) / r.width * S.view.span;
      clampView(); syncScroll();
    }
    S.dirty = true;
  }

  function canvasUp(e) {
    S.pointers.delete(e.pointerId);
    var d = S.drag;
    if (!d) return;
    if (d.pinch) { if (!S.pointers.size) S.drag = null; return; }
    S.drag = null;
    if (e.type === 'pointercancel') { S.dirty = true; return; }
    if (d.points) {
      // le numéro de la coupe ne change pas pendant le glissement : pas et inversions restent liés
      var sr = S.buf.sampleRate, pts = d.points;
      pts[d.marker] = zeroCrossing(S.mono, Math.round(pts[d.marker] * sr), Math.round(0.0015 * sr)) / sr;
      toManual();
      commit('Déplacer une coupe', function (p) { p.slicer.points = pts; });
      return;
    }
    if (d.moved || d.handle >= 0 || S.trim) return;
    var now = performance.now(), last = S.lastTap;
    var dbl = last && now - last.at < 350 && Math.abs(last.x - e.clientX) < 24;
    S.lastTap = dbl ? null : { at: now, x: e.clientX };
    if (dbl) {
      if (nearestMarker(e.clientX, d.type) < 0) addMarker(tOf(e.clientX));
      return;
    }
    if (d.marker >= 0) { S.marker = S.sel = d.marker; }
    else {
      var i = sliceIndexAt(points(), tOf(e.clientX) - 0.005);
      if (i < 0) return;
      S.sel = i; S.marker = -1; playSlice(i, 0.85);
    }
    S.bank = S.sel >> 4;
    refresh();
  }

  function canvasKey(e) {
    if (!S.buf) return;
    var k = e.key;
    if (k === 'Delete' || k === 'Backspace') deleteMarker(S.marker >= 0 ? S.marker : S.sel);
    else if (k === '+' || k === '=') zoom(0.6);
    else if (k === '-') zoom(1.7);
    else if (k === 'ArrowLeft' || k === 'ArrowRight') {
      S.sel = Math.max(0, Math.min(points().length - 1, S.sel + (k === 'ArrowLeft' ? -1 : 1)));
      S.marker = S.sel; S.bank = S.sel >> 4;
      var t = points()[S.sel];
      if (t < S.view.start || t > S.view.start + S.view.span) { S.view.start = t - S.view.span * 0.1; clampView(); syncScroll(); }
      refresh();
    } else if (k === 'Enter') playSlice(S.sel, 0.85);
    else return;
    e.preventDefault();
  }

  /* ---------- Construction ---------- */
  function control(o) {
    if (Zik.knob) return Zik.knob(o);
    var out = h('span', { class: 'mono' });
    var input = h('input', { type: 'range', min: o.min, max: o.max, step: o.step, value: o.value });
    function show(v) { out.textContent = o.format ? o.format(v) : v; }
    input.addEventListener('input', function () { show(+input.value); if (o.onInput) o.onInput(+input.value); });
    input.addEventListener('change', function () { if (o.onCommit) o.onCommit(+input.value); });
    var el = h('label', { class: 'sl-range' }, [h('span', { class: 'lbl', text: o.label }), input, out]);
    el.set = function (v) { input.value = v; show(v); };
    el.set(o.value);
    return el;
  }

  function check(text, onchange) {
    var box = h('input', { type: 'checkbox' });
    box.addEventListener('change', function () { onchange(box.checked); });
    var label = h('label', { class: 'sl-check' }, [box, h('span', { text: text })]);
    label.box = box;
    return label;
  }
  function select(label, options, onchange) {
    var s = h('select', { class: 'select', 'aria-label': label });
    options.forEach(function (o) { s.append(h('option', { value: o[0], text: o[1] })); });
    s.addEventListener('change', function () { onchange(s.value); });
    return s;
  }

  function showCutControls() {
    els.sensBox.hidden = S.mode !== 'onsets';
    els.partsBox.hidden = S.mode !== 'equal';
    els.manualHint.hidden = S.mode !== 'manual';
  }

  function build() {
    var file = h('input', { type: 'file', accept: 'audio/*,.wav,.mp3,.ogg,.flac,.m4a,.aif,.aiff,.webm', hidden: true });
    file.addEventListener('change', function () { if (file.files[0]) addFile(file.files[0]); file.value = ''; });
    els.file = file;
    els.lib = select('Prendre un son de la bibliothèque', [['', 'Bibliothèque…']], function (v) { if (v) loadRef(v); els.lib.value = ''; });
    els.status = h('p', { class: 'sl-status', role: 'status' });
    var drum1 = els.drumTop = btn('Boucle de batterie du projet', drumLoop);
    var drum2 = btn('Commencer avec la batterie du projet', drumLoop, { class: 'btn accent' });
    els.drumBtns = [drum1, drum2];

    // micro
    els.level = h('span');
    els.recTime = h('span', { class: 'mono sl-time', text: '0,0 s' });
    els.recMsg = h('p', { class: 'sl-status', role: 'status' });
    var countIn = check('Décompte de 4 temps', function () {});
    els.countIn = countIn.box;
    els.recStart = btn('Démarrer', function () {
      if (mic && (mic.state === 'rec' || mic.state === 'count')) stopRec(); else startRec();
    });
    els.recBox = h('div', { class: 'sl-rec', hidden: true }, [
      h('div', { class: 'row sl-wrap' }, [els.recStart, countIn, btn('Fermer le micro', function () { closeMic(); })]),
      h('div', { class: 'sl-meterline' }, [h('div', { class: 'sl-meter', 'aria-hidden': 'true' }, els.level), els.recTime]),
      els.recMsg
    ]);

    var source = h('section', { class: 'panel sl-source', 'aria-label': 'Source du son' }, [
      h('h2', { text: 'Source' }),
      h('div', { class: 'row sl-wrap' }, [btn('Choisir un fichier', function () { file.click(); }), els.lib, btn('Prise au micro', openMic), drum1,
        app.resample ? btn('Motif en audio', function () { app.resample(); }, { id: 'sl-resample' }) : null, file]),
      h('p', { class: 'sl-hint sl-drophint', text: (Zik.touch && Zik.touch()) ? '' : 'Ou déposez un fichier audio ici.' }),
      els.recBox, els.status
    ]);

    els.empty = h('section', { class: 'panel sl-empty' }, [
      h('p', { text: 'Aucun son dans la découpe. Vous pouvez partir tout de suite de la batterie de votre projet.' }), drum2
    ]);

    // onde
    els.title = h('h2', { class: 'sl-name' });
    els.info = h('span', { class: 'mono sl-info' });
    els.canvas = h('canvas', {
      class: 'sl-wave', tabindex: '0', role: 'application',
      'aria-label': 'Forme d\'onde. Flèches : choisir une tranche. Entrée : écouter. Suppr : retirer la coupe. Plus et moins : zoom.',
      onpointerdown: canvasDown, onpointermove: canvasMove, onpointerup: canvasUp, onpointercancel: canvasUp, onkeydown: canvasKey
    });
    els.canvas.addEventListener('wheel', function (e) {
      if (!S.buf) return;
      e.preventDefault();
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
        S.view.start += (e.deltaX || e.deltaY) / els.canvas.clientWidth * S.view.span;
        clampView(); syncScroll(); S.dirty = true;
      } else zoom(Math.exp(e.deltaY * 0.002), tOf(e.clientX));
    }, { passive: false });
    els.scroll = h('input', { type: 'range', class: 'sl-scroll', min: 0, max: 1000, value: 0, 'aria-label': 'Faire défiler l\'onde' });
    els.scroll.addEventListener('input', function () {
      S.view.start = els.scroll.value / 1000 * (S.buf.duration - S.view.span); clampView(); S.dirty = true;
    });

    els.editTools = h('div', { class: 'row sl-wrap' }, [
      btn('−', function () { zoom(1.8); }, { 'aria-label': 'Dézoomer', class: 'btn sl-sq' }),
      btn('+', function () { zoom(0.55); }, { 'aria-label': 'Zoomer', class: 'btn sl-sq' }),
      btn('Tout voir', function () { S.view = { start: 0, span: S.buf.duration }; S.dirty = true; syncScroll(); }),
      btn('Ajouter une coupe', function () {
        var b = sliceBounds(S.sel); addMarker((b[0] + b[1]) / 2);
      }),
      btn('Rogner', function () { S.trim = [0, S.buf.duration]; S.view = { start: 0, span: S.buf.duration }; syncScroll(); refresh(); }),
      btn('Normaliser', function () { deriveSound(0, S.buf.duration, true, ' (normalisé)', 'Normaliser le son'); })
    ]);
    var trimNorm = check('Normaliser aussi', function () {});
    els.trimTools = h('div', { class: 'row sl-wrap', hidden: true }, [
      btn('Garder cette zone', function () {
        var t = S.trim; S.trim = null; deriveSound(t[0], t[1], trimNorm.box.checked, ' (rogné)', 'Rogner le son'); refresh();
      }, { class: 'btn accent' }),
      btn('Couper les silences', function () { S.trim = silenceBounds(); S.dirty = true; }),
      trimNorm,
      btn('Annuler', function () { S.trim = null; refresh(); })
    ]);

    els.mode = select('Mode de coupe', [['onsets', 'Aux attaques'], ['equal', 'Parts égales'], ['manual', 'À la main']], function (v) {
      S.mode = v; showCutControls(); recut();
    });
    var sensTimer = 0;
    var sens = h('input', { type: 'range', min: 0, max: 100, value: 50, 'aria-label': 'Sensibilité' });
    sens.addEventListener('input', function () {
      S.sens = sens.value / 100;
      clearTimeout(sensTimer); sensTimer = setTimeout(recut, 150);
    });
    els.sensBox = h('label', { class: 'sl-range' }, [h('span', { class: 'lbl', text: 'Sensibilité' }), sens]);
    var parts = select('Nombre de parts', [[4, '4 parts'], [8, '8 parts'], [16, '16 parts'], [32, '32 parts']], function (v) { S.parts = +v; recut(); });
    parts.value = 16;
    els.partsSel = parts;
    els.partsBox = h('div', {}, parts);
    els.manualHint = h('p', { class: 'sl-hint', text: ((Zik.touch && Zik.touch()) ? 'Touchez deux fois' : 'Double-clic sur') + ' l\'onde pour couper. Glissez un repère pour le déplacer.' });

    els.bpm = h('input', { type: 'number', class: 'field sl-bpm', min: 40, max: 240, step: 0.01, 'aria-label': 'Tempo du son, en BPM', placeholder: '?' });
    els.bpm.addEventListener('change', function () {
      var v = parseFloat(els.bpm.value);
      S.loopBpm = v >= 40 && v <= 240 ? v : null;
      if (S.ref && S.ref.indexOf('user:') === 0 && S.loopBpm) Zik.library.update(S.ref.slice(5), { bpm: S.loopBpm }).catch(fail);
      if (slicer().stretch) commit('Changer le tempo du son', function (p) { p.slicer.stretch = S.loopBpm; });
    });
    els.follow = check('Suivre le tempo du projet', function (on) {
      if (on && !S.loopBpm) { els.follow.box.checked = false; app.toast('Indiquez d\'abord le tempo du son.'); return; }
      commit('Suivre le tempo', function (p) { p.slicer.stretch = on ? S.loopBpm : null; });
    });
    els.stretchMode = select('Façon de suivre le tempo', [['perc', 'Percussif'], ['melo', 'Mélodique'], ['speed', 'Vitesse (change la hauteur)']], function (v) {
      commit('Façon de caler le son', function (p) { p.slicer.mode = v; });
    });
    els.pitch = control({ label: 'Hauteur seule', min: -12, max: 12, step: 1, value: 0, def: 0, format: function (v) { return (v > 0 ? '+' : '') + Math.round(v); },
      onCommit: function (v) { commit('Hauteur sans changer la durée', function (p) { p.slicer.pitch = Math.round(v); }); } });
    els.stretchMsg = h('p', { class: 'sl-status', role: 'status' });
    els.tempoBtn = btn('Caler le projet sur ce tempo', function () {
      if (!S.loopBpm) { app.toast('Indiquez d\'abord le tempo du son.'); return; }
      var v = S.loopBpm;
      while (v < 60) v *= 2;
      while (v > 180) v /= 2;
      commit('Caler le tempo sur la boucle', function (p) { p.bpm = Math.round(v); });
      app.toast('Projet à ' + Math.round(v) + ' BPM.');
    });

    els.waveBox = h('section', { class: 'panel sl-wavebox', 'aria-label': 'Découpe du son' }, [
      h('div', { class: 'sl-head' }, [els.title, els.info]),
      els.editTools, els.trimTools, els.canvas, els.scroll,
      h('div', { class: 'row sl-wrap sl-cut' }, [h('span', { class: 'lbl', text: 'Couper' }), els.mode, els.sensBox, els.partsBox, els.manualHint]),
      h('div', { class: 'row sl-wrap' }, [h('label', { class: 'sl-tempo' }, [h('span', { class: 'lbl', text: 'Tempo du son' }), els.bpm]), els.tempoBtn, els.follow]),
      h('div', { class: 'row sl-wrap sl-stretch' }, [h('label', { class: 'sl-tempo' }, [h('span', { class: 'lbl', text: 'Calage' }), els.stretchMode]), els.pitch]),
      els.stretchMsg
    ]);

    // pads
    els.pads = [];
    var grid = h('div', { class: 'sl-pads' });
    KEYS.forEach(function (key, n) {
      var num = h('span', { class: 'sl-padnum' }), cap = h('kbd', { text: key[1] });
      var pad = h('button', { type: 'button', class: 'sl-pad' }, [num, cap]);
      pad.num = num; pad.cap = cap;
      pad.addEventListener('pointerdown', function (e) {
        if (e.button > 0) return;
        var r = pad.getBoundingClientRect();
        hitPad(n, Math.max(0.3, Math.min(1, 1 - 0.7 * (e.clientY - r.top) / r.height)));
      });
      ['pointerup', 'pointercancel'].forEach(function (t) { pad.addEventListener(t, function () { releasePad(n); }); });
      // activation au clavier (Entrée, Espace) : clic sans pointeur
      pad.addEventListener('click', function (e) { if (e.detail === 0) hitPad(n, 0.85); });
      pad.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      els.pads.push(pad); grid.append(pad);
    });
    els.banks = [0, 1].map(function (b) {
      return btn('Banque ' + 'AB'[b], function () { S.bank = b; refresh(); });
    });
    els.selInfo = h('p', { class: 'sl-selinfo mono' });
    els.revBtn = btn('Inverser', function () {
      var i = S.sel;
      commit('Inverser une tranche', function (p) {
        var r = p.slicer.rev || [];
        p.slicer.rev = r.indexOf(i) >= 0 ? r.filter(function (k) { return k !== i; }) : r.concat(i);
      });
      playSlice(i, 0.85);
    });
    els.delBtn = btn('Supprimer la coupe', function () { deleteMarker(S.sel); });
    els.voice = select('Voix de batterie', VOICES.map(function (v) { return [v, VOICE_NAMES[v]]; }), function () {});
    els.tune = control({ label: 'Demi-tons', min: -12, max: 12, step: 1, value: 0, def: 0, format: function (v) { return (v > 0 ? '+' : '') + Math.round(v); },
      onCommit: function (v) { commit('Hauteur de la découpe', function (p) { p.slicer.tune = Math.round(v); }); } });
    els.decay = control({ label: 'Longueur', min: 0, max: 1, step: 0.01, value: 1, def: 1, format: function (v) { return Math.round(v * 100) + ' %'; },
      onCommit: function (v) { commit('Longueur des tranches', function (p) { p.slicer.decay = v; }); } });
    els.gate = check('Couper au relâchement', function (on) { commit('Mode des pads', function (p) { p.slicer.gate = on; }); });

    els.padBox = h('section', { class: 'panel sl-padbox', 'aria-label': 'Pads' }, [
      h('div', { class: 'sl-head' }, [h('h2', { text: 'Pads' }), h('div', { class: 'row' }, els.banks)]),
      h('div', { class: 'sl-padcols' }, [
        grid,
        h('div', { class: 'sl-side' }, [
          els.selInfo,
          h('div', { class: 'row sl-wrap' }, [btn('Écouter', function () { playSlice(S.sel, 0.85); }), els.revBtn, els.delBtn]),
          h('div', { class: 'row sl-wrap' }, [els.voice, btn('Envoyer vers la batterie', function () { sendToDrum(els.voice.value); })]),
          h('div', { class: 'row sl-wrap' }, [btn('Jouer en instrument', useAsInstrument)]),
          h('h3', { text: 'Toutes les tranches' }),
          h('div', { class: 'row sl-wrap' }, [els.tune, els.decay]),
          els.gate
        ])
      ])
    ]);

    // séquence
    els.play = btn('Lecture', togglePlay);
    els.recBtn = btn('Prise aux pads', function () {
      S.rec = !S.rec;
      if (app.ui) app.ui.padRec = S.rec;
      if (S.rec && !app.engine.playing) togglePlay();
      refresh();
    }, { 'aria-pressed': 'false' });
    els.slots = SLOTS.map(function (n, i) {
      return btn(n, function () {
        S.slot = i; S.bar = 0;
        if (app.setSlot) app.setSlot(i);   // même motif que la Groovebox
        else if (app.engine.playing && app.engine.queueSlot) app.engine.queueSlot(i);
        refresh();
      }, { 'aria-label': 'Motif ' + n, class: 'btn sl-sq' });
    });
    els.bars = h('div', { class: 'row sl-wrap' });
    els.steps = [];
    var steps = h('div', { class: 'sl-steps' });
    for (var i = 0; i < 16; i++) (function (i) {
      var s = h('button', { type: 'button', class: 'sl-step' + (i % 4 ? '' : ' sl-beat'), onclick: function () { paint(S.bar * 16 + i); } });
      els.steps.push(s); steps.append(s);
    })(i);
    els.paintHint = h('p', { class: 'sl-hint' });
    els.muteDrums = check('Couper la batterie du projet', function (on) {
      commit(on ? 'Couper la batterie' : 'Remettre la batterie', function (p) { p.mix.drums.mute = on; });
    });

    els.seqBox = h('section', { class: 'panel sl-seqbox', 'aria-label': 'Séquence des tranches' }, [
      h('div', { class: 'sl-head' }, [h('h2', { text: 'Séquence' }), h('div', { class: 'row' }, [h('span', { class: 'lbl', text: 'Motif' })].concat(els.slots))]),
      h('div', { class: 'row sl-wrap' }, [els.play, els.recBtn, els.bars]),
      steps, els.paintHint,
      h('div', { class: 'row sl-wrap' }, [
        btn('Remettre dans l\'ordre', putInOrder), btn('Mélanger', shuffle),
        btn('Effacer', function () { commit('Effacer la séquence des tranches', function (p) { p.patterns[S.slot].slices = new Array(64).fill(null); }); }),
        btn('Annuler', function () { app.history.undo(); }),
        els.muteDrums
      ])
    ]);

    root.append(source, els.empty, els.waveBox, els.padBox, els.seqBox);
    if (Zik.fold) [[source, 'source', 'Source'], [els.waveBox, 'onde', 'Forme d\u2019onde'], [els.padBox, 'pads', 'Pads'], [els.seqBox, 'sequence', 'Séquence']]
      .forEach(function (x) { Zik.fold(x[0], 'decoupe-' + x[1], x[2]); });
    showCutControls();

    // glisser-déposer sur tout l'onglet
    root.addEventListener('dragover', function (e) {
      if (Array.from(e.dataTransfer.types).indexOf('Files') < 0) return;
      e.preventDefault(); root.classList.add('sl-drop');
    });
    root.addEventListener('dragleave', function (e) { if (!root.contains(e.relatedTarget)) root.classList.remove('sl-drop'); });
    root.addEventListener('drop', function (e) {
      e.preventDefault(); root.classList.remove('sl-drop');
      var f = e.dataTransfer.files[0];
      if (f) addFile(f);
    });
  }

  function refreshLibrary() {
    Zik.library.list().then(function (list) {
      els.lib.textContent = '';
      els.lib.append(h('option', { value: '', text: list.length ? 'Bibliothèque…' : 'Bibliothèque vide' }));
      list.filter(function (m) { return !m.hidden; }).forEach(function (m) { els.lib.append(h('option', { value: 'user:' + m.id, text: m.name })); });
      els.lib.value = '';
      if (Zik.library.persistent === false) els.lib.title = 'Les sons ajoutés seront perdus à la fermeture de la page.';
    }).catch(fail);
  }

  function refreshSelection() {
    if (!S.buf) return;
    var pts = points();
    if (S.sel >= pts.length) S.sel = pts.length - 1;
    var sl = slicer(), b = sliceBounds(S.sel), rev = sl.rev.indexOf(S.sel) >= 0;
    els.selInfo.textContent = 'Tranche ' + (S.sel + 1) + ' sur ' + pts.length + ' · ' + seconds(b[1] - b[0]) + (rev ? ' · inversée' : '');
    els.revBtn.classList.toggle('on', rev);
    els.revBtn.setAttribute('aria-pressed', String(rev));
    els.delBtn.disabled = pts.length < 2;
    els.pads.forEach(function (pad, n) {
      var i = S.bank * 16 + n, has = i < pts.length;
      pad.disabled = !has;
      pad.num.textContent = has ? i + 1 : '';
      pad.classList.toggle('sl-sel', has && i === S.sel);
      pad.classList.toggle('sl-reved', has && sl.rev.indexOf(i) >= 0);
      pad.setAttribute('aria-label', has ? 'Jouer la tranche ' + (i + 1) : 'Pad vide');
    });
    els.paintHint.textContent = 'Touchez un pas pour y placer la tranche ' + (S.sel + 1) + '.';
    S.dirty = true;
  }

  function seconds(s) { return s.toFixed(s < 10 ? 2 : 1).replace('.', ',') + ' s'; }

  function refresh() {
    if (!root) return;
    var has = !!S.buf;
    els.empty.hidden = has || !!(project().slicer && project().slicer.sample);
    els.waveBox.hidden = els.padBox.hidden = els.seqBox.hidden = !has;
    els.drumTop.hidden = !els.empty.hidden;
    if (!has) return;
    var pts = points(), sl = slicer(), pat = pattern(), bars = pat.bars || 1, i;
    els.title.textContent = S.name;
    els.info.textContent = seconds(S.buf.duration) + ' · ' + pts.length + (pts.length > 1 ? ' tranches' : ' tranche');
    els.editTools.hidden = !!S.trim; els.trimTools.hidden = !S.trim;
    if (document.activeElement !== els.bpm) els.bpm.value = S.loopBpm ? Math.round(S.loopBpm * 100) / 100 : '';
    els.follow.box.checked = !!sl.stretch;
    els.stretchMode.value = sl.mode || 'speed';
    els.pitch.hidden = sl.mode === 'speed';
    els.pitch.set(sl.pitch || 0);
    showStretch();
    els.gate.box.checked = !!sl.gate;
    if (els.tune.set) { els.tune.set(sl.tune); els.decay.set(sl.decay); }
    els.banks.forEach(function (b, k) {
      b.classList.toggle('on', S.bank === k); b.setAttribute('aria-pressed', String(S.bank === k));
      b.disabled = k === 1 && pts.length <= 16;
    });
    if (S.bank && pts.length <= 16) S.bank = 0;
    refreshSelection();
    // séquence
    if (S.slot >= project().patterns.length) S.slot = 0;
    els.slots.forEach(function (b, k) { b.hidden = k >= project().patterns.length; b.classList.toggle('on', k === S.slot); b.setAttribute('aria-pressed', String(k === S.slot)); });
    if (S.bar >= bars) S.bar = 0;
    els.bars.textContent = '';
    if (bars > 1) for (i = 0; i < bars; i++) (function (i) {
      els.bars.append(btn('Mesure ' + (i + 1), function () { S.bar = i; refresh(); }, { class: 'btn' + (i === S.bar ? ' on' : ''), 'aria-pressed': String(i === S.bar) }));
    })(i);
    els.steps.forEach(function (el, k) {
      var c = pat.slices && pat.slices[S.bar * 16 + k];
      el.textContent = c ? c.s + 1 : '';
      el.classList.toggle('sl-full', !!c);
      el.setAttribute('aria-label', 'Pas ' + (k + 1) + (c ? ', tranche ' + (c.s + 1) : ', vide'));
    });
    els.play.textContent = app.engine.playing ? 'Arrêt' : 'Lecture';
    els.play.classList.toggle('on', !!app.engine.playing);
    els.recBtn.classList.toggle('accent', S.rec);
    els.recBtn.setAttribute('aria-pressed', String(S.rec));
    els.muteDrums.box.checked = !!(project().mix && project().mix.drums && project().mix.drums.mute);
    syncScroll();
    S.dirty = true;
  }

  /* Où en est le calage sans changement de hauteur */
  function showStretch() {
    var engine = app.engine, p = project(), want = engine && engine.stretchWanted ? engine.stretchWanted(p) : null;
    var outside = want && Math.abs(want.asked - want.ratio) > 1e-3;
    var note = outside ? 'Écart de tempo trop grand : au-delà de la moitié ou du double, la hauteur change aussi.' : '';
    els.stretchMsg.textContent = note;
    if (!want || !engine.ctx) return;
    var job = engine.makeStretch(p.slicer.sample, engine.ctx.sampleRate, want), settled = false;
    job.then(function (r) { settled = true; els.stretchMsg.textContent = r ? note : 'Le calage a échoué : le son suit la vitesse.'; });
    setTimeout(function () { if (!settled) els.stretchMsg.textContent = 'Calcul du calage… la version précédente continue de jouer.'; }, 150);
  }

  /* ---------- Boucle d'affichage (seulement quand l'onglet est visible) ---------- */
  function frame() {
    raf = visible ? requestAnimationFrame(frame) : 0;
    if (mic) {
      els.level.style.width = Math.min(100, Math.pow(mic.level, 0.5) * 100) + '%';
      els.level.classList.toggle('sl-clip', mic.level > 0.98);
      if (mic.state === 'rec') els.recTime.textContent = seconds(mic.count / mic.ctx.sampleRate);
    }
    if (!S.buf) return;
    var playing = !!app.engine.playing, step = -1, head = null;
    if (playing !== els.play.classList.contains('on')) refresh();
    if (playing) {
      var pos = app.engine.position();
      if (pos.step !== S.stepSeen) { S.stepSeen = pos.step; S.stepAt = performance.now(); }
      if (pos.slot === S.slot) step = pos.step - S.bar * 16;
      // tête de lecture : la dernière tranche lancée par la séquence
      var cells = project().patterns[pos.slot].slices || [], sd = stepSeconds();
      for (var k = pos.step; k >= 0 && k > pos.step - 64; k--) {
        var c = cells[k];
        if (!c || c.s >= points().length) continue;
        var b = sliceBounds(c.s), el = ((pos.step - k) * sd + (performance.now() - S.stepAt) / 1000) * playRate();
        if (el < b[1] - b[0]) head = slicer().rev.indexOf(c.s) >= 0 ? b[1] - el : b[0] + el;
        break;
      }
    } else S.stepSeen = -1;
    if (S.head) {
      var t = (performance.now() - S.head.at) / 1000 * S.head.rate;
      if (t > S.head.to - S.head.from) S.head = null;
      else head = S.head.rev ? S.head.to - t : S.head.from + t;
    }
    els.steps.forEach(function (el, k) { el.classList.toggle('sl-now', k === step); });
    var theme = document.documentElement.getAttribute('data-shade') + document.documentElement.getAttribute('data-skin');
    var w = els.canvas.clientWidth;
    if (S.dirty || head !== S.headTime || theme !== S.theme || w !== S.width) {
      S.headTime = head; S.theme = theme; S.width = w; S.dirty = false; draw();
    }
  }

  function typing(t) {
    return t && (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t.tagName === 'INPUT' && !/^(range|checkbox|radio|button)$/.test(t.type)));
  }
  function padOf(code) { for (var i = 0; i < KEYS.length; i++) if (KEYS[i][0] === code) return i; return -1; }
  function onKey(e) {
    if (!visible || !S.buf || e.ctrlKey || e.metaKey || e.altKey || typing(e.target) || !root.offsetParent) return;
    if (document.querySelector('dialog[open]')) return;
    var n = padOf(e.code);
    if (n < 0) return;
    e.preventDefault(); e.stopPropagation();
    if (e.type === 'keydown') { if (!e.repeat) hitPad(n, 0.85); }
    else releasePad(n);
  }

  function labelKeys() {
    // libellés réels du clavier quand le navigateur les donne ; sinon AZERTY
    if (!navigator.keyboard || !navigator.keyboard.getLayoutMap) return;
    navigator.keyboard.getLayoutMap().then(function (map) {
      KEYS.forEach(function (k, i) {
        var v = map.get(k[0]);
        if (v && !/Digit/.test(k[0])) els.pads[i].cap.textContent = v.toUpperCase();
      });
    }).catch(function () {});
  }

  (Zik.tabs = Zik.tabs || []).push({
    id: 'decoupe',
    name: 'Découpe',
    openLoop: function (ref, o) { return loadRef(ref, { bpm: o.bpm, follow: true, parts: o.parts, stretchMode: o.mode }); },
    // clavier MIDI : la tranche est donnée par son numéro, quelle que soit la banque
    midiHit: function (i, vel) {
      if (!S.buf || i >= points().length) return;
      if (S.bank !== (i >> 4)) { S.bank = i >> 4; refresh(); }
      hitPad(i % 16, vel);
    },
    midiRelease: function (i) { if (slicer().gate && app.engine.stopSlice) app.engine.stopSlice(i); },
    mount: function (el, a) {
      app = a;
      root = h('div', { class: 'sl-root' });
      el.append(root);
      build();
      labelKeys();
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('keyup', onKey, true);
      app.history.on(function () { sync().then(refresh); });
      Zik.library.on(refreshLibrary);
      refreshLibrary();
      refresh();
    },
    show: function () {
      visible = true;
      if (app.ui && Number.isInteger(app.ui.slot)) S.slot = app.ui.slot;
      else if (app.engine.playing) S.slot = app.engine.position().slot;
      sync().then(refresh);
      refresh();
      if (!raf) raf = requestAnimationFrame(frame);
    },
    hide: function () {
      visible = false;
      S.rec = false;
      if (app.ui) app.ui.padRec = false;
      closeMic();
    }
  });
})();
