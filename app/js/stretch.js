/* Zik.stretch : changer la durée sans changer la hauteur, et la hauteur sans changer la durée.
 *
 *   Percussif  WSOLA entre les attaques : chaque attaque est recopiée telle quelle à sa nouvelle
 *              place, seule la suite du coup est étirée.
 *   Mélodique  vocodeur de phase à verrouillage d'identité, attaques recopiées.
 *
 * Tout le calcul tient dans la fonction kernel, autonome : elle est recopiée telle quelle dans un
 * Worker (adresse blob:), et sert aussi sans Worker. Les deux voies gardent la stéréo cohérente :
 * les décisions sont prises sur la somme des canaux et appliquées à chacun. */
(function (root) {
  'use strict';
  const Zik = (root.Zik = root.Zik || {});

  function kernel() {
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

    /* ---------- FFT complexe, tables gardées par taille ---------- */
    const tables = new Map();
    function fft(re, im, inverse) {
      const n = re.length;
      let t = tables.get(n);
      if (!t) {
        t = { cos: new Float64Array(n / 2), sin: new Float64Array(n / 2), rev: new Uint32Array(n) };
        for (let i = 0; i < n / 2; i++) { t.cos[i] = Math.cos(2 * Math.PI * i / n); t.sin[i] = Math.sin(2 * Math.PI * i / n); }
        for (let i = 1, j = 0; i < n; i++) {
          let bit = n >> 1;
          for (; j & bit; bit >>= 1) j ^= bit;
          t.rev[i] = (j |= bit);
        }
        tables.set(n, t);
      }
      for (let i = 1; i < n; i++) {
        const j = t.rev[i];
        if (i < j) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; }
      }
      const sign = inverse ? 1 : -1;
      for (let len = 2; len <= n; len <<= 1) {
        const half = len >> 1, stride = n / len;
        for (let i = 0; i < n; i += len) {
          for (let k = 0; k < half; k++) {
            const wr = t.cos[k * stride], wi = sign * t.sin[k * stride], a = i + k, b = a + half;
            const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
            re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          }
        }
      }
    }

    /* ---------- Attaques : une montée nette au-dessus des 30 ms précédentes ---------- */
    function onsets(x, sr) {
      const B = 64, n = Math.ceil(x.length / B), back = Math.round(0.03 * sr / B);
      const full = new Float32Array(n), high = new Float32Array(n);
      let peak = 0, peakH = 0;
      const hp = (i) => (i > 1 ? x[i] - 2 * x[i - 1] + x[i - 2] : 0);
      for (let b = 0; b < n; b++) {
        for (let i = b * B; i < Math.min(x.length, (b + 1) * B); i++) {
          const a = Math.abs(x[i]), h = Math.abs(hp(i));
          if (a > full[b]) full[b] = a;
          if (h > high[b]) high[b] = h;
        }
        peak = Math.max(peak, full[b]); peakH = Math.max(peakH, high[b]);
      }
      const found = [], gap = Math.round(0.06 * sr);
      for (let b = 0; b < n; b++) {
        let before = 0, beforeH = 0;
        for (let k = Math.max(0, b - back); k < b; k++) { before = Math.max(before, full[k]); beforeH = Math.max(beforeH, high[k]); }
        const byLevel = full[b] > before * 1.5 + peak * 0.06;
        const byEdge = high[b] > beforeH * 2.2 + peakH * 0.08 && full[b] > peak * 0.05;
        if (!byLevel && !byEdge) continue;
        const thr = byLevel ? Math.max(before * 1.15, full[b] * 0.12) : Math.max(beforeH * 1.3, high[b] * 0.15);
        let at = b * B;
        for (let i = b * B; i < Math.min(x.length, (b + 1) * B); i++) if (Math.abs(byLevel ? x[i] : hp(i)) > thr) { at = i; break; }
        at = Math.max(0, at - 24);
        if (found.length && at - found[found.length - 1] < gap) continue;
        found.push(at);
      }
      return found;
    }

    /* ---------- Percussif ---------- */
    function percussive(chs, mono, ratio, sr, marks) {
      const L = mono.length, N = Math.max(1, Math.round(L * ratio));
      const out = chs.map(() => new Float32Array(N));
      const cuts = [0];
      for (const o of marks) if (o > cuts[cuts.length - 1] + 64 && o < L - 64) cuts.push(o);
      cuts.push(L);
      const S = Math.round(0.015 * sr);
      for (let k = 0; k + 1 < cuts.length; k++) {
        const o = cuts[k], Li = cuts[k + 1] - o;
        const os = Math.round(o * ratio), Lo = (k + 2 === cuts.length ? N : Math.round(cuts[k + 1] * ratio)) - os;
        if (Lo <= 0) continue;
        const A = Math.min(Math.round(0.03 * sr), Li, Lo), end = o + Li;
        for (let c = 0; c < chs.length; c++) out[c].set(chs[c].subarray(o, o + A), os);
        const X = clamp(Math.floor(Li / 5), 16, 512), H = X;
        let m = A, p = o + A;
        while (m < Lo) {
          const t = o + A + (m - A) * Math.max(0, Li - A) / Math.max(1, Lo - A);
          if (Math.abs(p - t) <= S * 0.6 && p + H + X <= end) {          // la suite naturelle convient encore
            const len = Math.min(H, Lo - m);
            for (let c = 0; c < chs.length; c++) out[c].set(chs[c].subarray(p, p + len), os + m);
            m += len; p += len;
            continue;
          }
          // sinon : saut vers l'endroit voisin qui ressemble le plus à la suite naturelle
          // jamais de retour dans l'attaque, et toujours de la place pour le fondu suivant
          const ref = Math.min(p, L - X), lo = o + Math.min(Math.round(0.012 * sr), Li >> 2), hi = Math.max(lo, end - 2 * X - H);
          const score = (q) => {
            let xy = 0, yy = 1e-12, xx = 1e-12;
            for (let i = 0; i < X; i += 2) { const a = mono[ref + i], b = mono[q + i]; xy += a * b; yy += b * b; xx += a * a; }
            return xy / Math.sqrt(xx * yy);
          };
          const from = clamp(Math.round(t) - S, lo, hi), to = clamp(Math.round(t) + S, lo, hi);
          let best = from, top = -2;
          for (let q = from; q <= to; q += 4) { const s = score(q); if (s > top) { top = s; best = q; } }
          for (let q = Math.max(from, best - 3), stop = Math.min(to, best + 3); q <= stop; q++) { const s = score(q); if (s > top) { top = s; best = q; } }
          const corr = clamp(top, 0, 1), len = Math.min(X + H, Lo - m);
          for (let i = 0; i < len; i++) {
            const w = i < X ? 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / X) : 1;
            const g = w < 1 ? 1 / Math.sqrt(w * w + (1 - w) * (1 - w) + 2 * w * (1 - w) * corr) : 1;
            for (let c = 0; c < chs.length; c++) out[c][os + m + i] = ((ref + i < L ? chs[c][ref + i] : 0) * (1 - w) + (chs[c][best + i] || 0) * w) * g;
          }
          m += len; p = best + len;
        }
        // raccord avec l'attaque suivante (ou la fin) : on rejoint le son d'origine juste avant
        const f = Math.min(96, Lo - A, Li - A);
        for (let i = 0; i < f; i++) {
          const w = (i + 1) / f;
          for (let c = 0; c < chs.length; c++) out[c][os + Lo - f + i] = out[c][os + Lo - f + i] * (1 - w) + chs[c][end - f + i] * w;
        }
      }
      return out;
    }

    /* ---------- Mélodique ---------- */
    function vocoder(chs, mono, ratio, sr, marks) {
      const L = mono.length, N = Math.max(1, Math.round(L * ratio));
      const F = 4096, H = 512, half = F / 2, stereo = chs.length > 1;
      const win = new Float64Array(F);
      for (let i = 0; i < F; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / F);

      // table de temps sortie -> entrée : pente 1 autour des attaques, le reste absorbe l'écart
      const anchors = [[0, 0]], attacks = [];
      for (let k = 0; k < marks.length; k++) {
        const o = marks[k];
        if (o < 512) { attacks.push([0, 0, Math.min(1024, N >> 1)]); continue; }
        const s = Math.round(o * ratio), last = anchors[anchors.length - 1];
        const next = k + 1 < marks.length ? marks[k + 1] : L;
        const W = Math.floor(Math.min(3072, 0.35 * (s - last[0]), 0.35 * (o - last[1]), 0.35 * (next - o), 0.35 * (next - o) * ratio));
        if (W < 256) continue;
        anchors.push([s - W, o - W], [s + W, o + W]);
        attacks.push([s, o, Math.min(1536, W >> 1)]);
      }
      anchors.push([N, L]);
      let seg = 0;
      const source = (s) => {
        if (s <= 0) return s;
        if (s >= N) return L + (s - N);
        while (seg + 2 < anchors.length && s > anchors[seg + 1][0]) seg++;
        const a = anchors[seg], b = anchors[seg + 1];
        return a[1] + (s - a[0]) * (b[1] - a[1]) / Math.max(1, b[0] - a[0]);
      };

      // référence des phases : la somme des canaux, ou leur différence s'ils s'annulent
      let sign = 1;
      if (stereo) {
        let same = 0, opposed = 0;
        for (let i = 0; i < L; i += 7) { same += (chs[0][i] + chs[1][i]) ** 2; opposed += (chs[0][i] - chs[1][i]) ** 2; }
        if (same < opposed * 0.02) sign = -1;
      }

      const out = chs.map(() => new Float64Array(N + 2 * F)), norm = new Float64Array(N + 2 * F);
      const re = new Float64Array(F), im = new Float64Array(F);
      const Lr = new Float64Array(half + 1), Li = new Float64Array(half + 1), Rr = new Float64Array(half + 1), Ri = new Float64Array(half + 1);
      const mag = new Float64Array(half + 1), midRe = new Float64Array(half + 1), midIm = new Float64Array(half + 1);
      const prevRe = new Float64Array(half + 1), prevIm = new Float64Array(half + 1), theta = new Float64Array(half + 1), peaks = new Int32Array(half + 1);
      const TAU = 2 * Math.PI, wrap = (a) => a - TAU * Math.round(a / TAU);
      let prevAt = null, attack = 0;

      for (let s = -half + H; s < N + half; s += H) {
        const at = Math.round(source(s)), from = at - half;
        for (let i = 0; i < F; i++) {
          const j = from + i, inside = j >= 0 && j < L;
          re[i] = inside ? chs[0][j] * win[i] : 0;
          im[i] = inside && stereo ? chs[1][j] * win[i] : 0;
        }
        fft(re, im, false);                       // deux canaux réels en une seule FFT
        for (let k = 0; k <= half; k++) {
          const q = (F - k) % F;
          Lr[k] = (re[k] + re[q]) / 2; Li[k] = (im[k] - im[q]) / 2;
          Rr[k] = stereo ? (im[k] + im[q]) / 2 : 0; Ri[k] = stereo ? (re[q] - re[k]) / 2 : 0;
          const mr = Lr[k] + sign * Rr[k], mi = Li[k] + sign * Ri[k];
          mag[k] = mr * mr + mi * mi; midRe[k] = mr; midIm[k] = mi;
        }
        while (attack < attacks.length && s > attacks[attack][0] + H / 2) attack++;
        const reset = prevAt === null || (attack < attacks.length && Math.abs(s - attacks[attack][0]) <= H / 2);
        if (reset) theta.fill(0);
        else {
          let np = 0;
          for (let k = 2; k <= half - 2; k++) if (mag[k] > mag[k - 1] && mag[k] > mag[k - 2] && mag[k] >= mag[k + 1] && mag[k] >= mag[k + 2]) peaks[np++] = k;
          if (!np) peaks[np++] = 0;
          const ha = at - prevAt;
          let start = 0;
          for (let n = 0; n < np; n++) {
            const k = peaks[n];
            let stop = half + 1;
            if (n + 1 < np) {                      // frontière au creux entre deux pics
              stop = k + 1;
              for (let j = k + 1; j < peaks[n + 1]; j++) if (mag[j] < mag[stop]) stop = j;
              stop++;
            }
            const bin = TAU * k / F;
            // theta[k] est encore celui de la trame précédente
            const phase = Math.atan2(midIm[k], midRe[k]), before = Math.atan2(prevIm[k], prevRe[k]);
            const freq = ha > 0 ? bin + wrap(phase - before - bin * ha) / ha : bin;
            const turn = wrap(before + theta[k] + freq * H - phase);
            for (let j = start; j < stop; j++) theta[j] = turn;
            start = stop;
          }
        }
        for (let k = 0, angle = NaN, c = 1, d = 0; k <= half; k++) {
          prevRe[k] = midRe[k]; prevIm[k] = midIm[k];
          if (theta[k] !== angle) { angle = theta[k]; c = Math.cos(angle); d = Math.sin(angle); }
          let x = Lr[k] * c - Li[k] * d; Li[k] = Lr[k] * d + Li[k] * c; Lr[k] = x;
          x = Rr[k] * c - Ri[k] * d; Ri[k] = Rr[k] * d + Ri[k] * c; Rr[k] = x;
        }
        Li[0] = Ri[0] = Li[half] = Ri[half] = 0;
        for (let k = 0; k <= half; k++) {
          re[k] = Lr[k] - Ri[k]; im[k] = Li[k] + Rr[k];
          if (k && k < half) { re[F - k] = Lr[k] + Ri[k]; im[F - k] = Rr[k] - Li[k]; }
        }
        fft(re, im, true);
        const to = s - half + F;                   // décalage de F : pas d'indice négatif
        for (let i = 0; i < F; i++) {
          if (to + i < 0 || to + i >= norm.length) continue;
          out[0][to + i] += re[i] / F * win[i];
          if (stereo) out[1][to + i] += im[i] / F * win[i];
          norm[to + i] += win[i] * win[i];
        }
        prevAt = at;
      }
      const result = out.map((d) => {
        const y = new Float32Array(N);
        for (let i = 0; i < N; i++) y[i] = norm[i + F] > 1e-9 ? d[i + F] / norm[i + F] : 0;
        return y;
      });
      // niveau global : la resynthèse ne doit ni gonfler ni perdre
      let ei = 0, eo = 0;
      for (let c = 0; c < chs.length; c++) {
        for (let i = 0; i < L; i++) ei += chs[c][i] ** 2 / L;
        for (let i = 0; i < N; i++) eo += result[c][i] ** 2 / N;
      }
      const gain = eo > 1e-12 ? clamp(Math.sqrt(ei / eo), 0.84, 1.19) : 1;
      for (const y of result) for (let i = 0; i < N; i++) y[i] *= gain;
      // attaques recopiées : pas de pré-écho ni d'attaque molle
      for (const [s, o, w] of attacks) {
        const fade = w >> 2;
        for (let i = -w; i < w; i++) {
          const to = s + i, j = o + i;
          if (to < 0 || to >= N || j < 0 || j >= L) continue;
          const edge = Math.min(s === 0 ? Infinity : i + w, w - i);
          const k = edge >= fade ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * edge / fade);
          for (let c = 0; c < chs.length; c++) result[c][to] = result[c][to] * (1 - k) + chs[c][j] * k;
        }
      }
      return result;
    }

    /* ---------- Rééchantillonnage (sinus cardinal fenêtré) pour la hauteur ---------- */
    function resample(x, step, length) {
      const y = new Float32Array(length), cut = Math.min(1, 1 / step) * 0.97, R = 16, P = 512;
      const size = Math.ceil(R / cut), table = new Float32Array(size * P + 2);
      for (let i = 0; i < table.length; i++) {
        const t = i / P, u = t / size;
        const sinc = t === 0 ? 1 : Math.sin(Math.PI * cut * t) / (Math.PI * cut * t);
        table[i] = u < 1 ? cut * sinc * (0.42 + 0.5 * Math.cos(Math.PI * u) + 0.08 * Math.cos(2 * Math.PI * u)) : 0;
      }
      for (let n = 0; n < length; n++) {
        const at = n * step, base = Math.floor(at);
        let sum = 0;
        for (let j = base - size + 1; j <= base + size; j++) {
          if (j < 0 || j >= x.length) continue;
          const d = Math.abs(at - j) * P, i = d | 0;
          if (i + 1 < table.length) sum += x[j] * (table[i] + (table[i + 1] - table[i]) * (d - i));
        }
        y[n] = sum;
      }
      return y;
    }

    /* opts : {ratio: durée voulue / durée d'origine, pitch: demi-tons, mode: 'perc' | 'melo'} */
    function process(channels, sr, opts) {
      const ratio = clamp(+opts.ratio || 1, 0.5, 2), pitch = clamp(+opts.pitch || 0, -12, 12);
      const chs = channels.slice(0, 2), L = chs[0].length, N = Math.max(1, Math.round(L * ratio));
      const factor = Math.pow(2, pitch / 12), inner = ratio * factor;
      let out = chs.map((d) => d.slice());
      if (Math.abs(inner - 1) > 1e-6 && L > 256) {
        const mono = new Float32Array(L);
        for (const d of chs) for (let i = 0; i < L; i++) mono[i] += d[i] / chs.length;
        const marks = onsets(mono, sr);
        out = (opts.mode === 'melo' ? vocoder : percussive)(chs, mono, inner, sr, marks);
      }
      if (pitch) out = out.map((d) => resample(d, factor, N));
      return out.map((d) => {
        if (d.length === N) return d;
        const y = new Float32Array(N);
        y.set(d.subarray(0, Math.min(N, d.length)));
        return y;
      });
    }

    return { process, onsets };
  }

  const dsp = kernel();
  let worker = null, broken = false, next = 0;
  const waiting = new Map();

  function start() {
    if (worker || broken || typeof Worker === 'undefined') return worker;
    try {
      const code = 'const dsp = (' + kernel.toString() + ')();\n' +
        'onmessage = (e) => { const m = e.data; try { const out = dsp.process(m.channels, m.sr, m.opts);' +
        ' postMessage({ id: m.id, out }, out.map((d) => d.buffer)); }' +
        ' catch (err) { postMessage({ id: m.id, error: String(err && err.message || err) }); } };';
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = (e) => {
        const job = waiting.get(e.data.id);
        if (!job) return;
        waiting.delete(e.data.id);
        if (e.data.error) job.ko(new Error(e.data.error)); else job.ok(e.data.out);
      };
      worker.onerror = () => {            // Worker refusé : on calcule dans la page
        broken = true; worker.terminate(); worker = null;
        for (const job of waiting.values()) job.local();
        waiting.clear();
      };
    } catch (e) { broken = true; worker = null; }
    return worker;
  }

  function run(channels, sr, opts) {
    return new Promise((ok, ko) => {
      const local = () => setTimeout(() => { try { ok(dsp.process(channels, sr, opts)); } catch (e) { ko(e); } }, 0);
      const w = start();
      if (!w) return local();
      const id = ++next;
      waiting.set(id, { ok, ko, local });
      w.postMessage({ id, channels, sr, opts });
    });
  }

  Zik.stretch = { run, process: dsp.process, onsets: dsp.onsets, MIN: 0.5, MAX: 2 };
  if (typeof module === 'object' && module.exports) module.exports = Zik.stretch;
})(typeof window !== 'undefined' ? window : globalThis);
