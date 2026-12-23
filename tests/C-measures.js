/* Outils de mesure partagés par les essais du lot C (exécutés dans la page). */
window.M = {};
M.fft = function (re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2;
      const x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c;
      re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y;
    }
  }
};
M.db = (x) => 20 * Math.log10(Math.max(x, 1e-12));
M.peak = (d) => { let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); return m; };
M.rms = (d, a, b) => { let s = 0; for (let i = a; i < b; i++) s += d[i] * d[i]; return Math.sqrt(s / Math.max(1, b - a)); };
M.finite = (d) => { for (let i = 0; i < d.length; i++) if (!Number.isFinite(d[i])) return false; return true; };
M.denormals = (d) => { let n = 0; for (let i = 0; i < d.length; i++) if (d[i] !== 0 && Math.abs(d[i]) < 1.2e-38) n++; return n; };
/* crête inter-échantillons : interpolation x8, sinus cardinal 48 points */
M.truePeak = function (d) {
  const T = 24, taps = [];
  for (let p = 1; p < 8; p++) {
    const c = [];
    for (let j = -T + 1; j <= T; j++) {
      const x = j - p / 8;
      c.push(Math.sin(Math.PI * x) / (Math.PI * x) * (0.5 + 0.5 * Math.cos(Math.PI * x / T)));
    }
    taps.push(c);
  }
  let m = M.peak(d);
  for (let i = T; i < d.length - T - 1; i++) {
    if (Math.max(Math.abs(d[i]), Math.abs(d[i + 1])) < m * 0.6) continue;
    for (const c of taps) {
      let s = 0; for (let j = 0; j < 2 * T; j++) s += c[j] * d[i - T + 1 + j];
      m = Math.max(m, Math.abs(s));
    }
  }
  return m;
};
/* part d'énergie hors harmoniques, en dB, entre 20 Hz et fmax */
M.alias = function (d, sr, f0, start, fmax) {
  const N = 32768, re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const w = 2 * Math.PI * i / (N - 1);
    re[i] = d[start + i] * (0.35875 - 0.48829 * Math.cos(w) + 0.14128 * Math.cos(2 * w) - 0.01168 * Math.cos(3 * w));
  }
  M.fft(re, im);
  let h = 0, o = 0, worst = 0, top = 0;
  for (let k = 1; k < N / 2; k++) {
    const f = k * sr / N; if (f < 20 || f > fmax) continue;
    const e = re[k] * re[k] + im[k] * im[k];
    const n = Math.round(f / f0);
    if (n >= 1 && Math.abs(f - n * f0) < 6 * sr / N) { h += e; top = Math.max(top, e); }
    else { o += e; worst = Math.max(worst, e); }
  }
  return { total: 10 * Math.log10(o / h), worst: 10 * Math.log10(worst / top) };
};
/* sonie intégrée (BS.1770, pondération K, portes) */
M.lufs = function (buf) {
  const sr = buf.sampleRate, ch = [];
  const biq = (x, b0, b1, b2, a1, a2) => {
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0; const y = new Float64Array(x.length);
    for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
    return y;
  };
  for (let c = 0; c < buf.numberOfChannels; c++) {
    let A = Math.pow(10, 3.999843853973347 / 40), w = 2 * Math.PI * 1681.974450955533 / sr, al = Math.sin(w) / (2 * 0.7071752369554196), cw = Math.cos(w), s = 2 * Math.sqrt(A) * al;
    let a0 = (A + 1) - (A - 1) * cw + s;
    let y = biq(buf.getChannelData(c), A * ((A + 1) + (A - 1) * cw + s) / a0, -2 * A * ((A - 1) + (A + 1) * cw) / a0, A * ((A + 1) + (A - 1) * cw - s) / a0, 2 * ((A - 1) - (A + 1) * cw) / a0, ((A + 1) - (A - 1) * cw - s) / a0);
    w = 2 * Math.PI * 38.13547087602444 / sr; al = Math.sin(w) / (2 * 0.5003270373238773); cw = Math.cos(w); a0 = 1 + al;
    ch.push(biq(y, 1, -2, 1, -2 * cw / a0, (1 - al) / a0));
  }
  const n = Math.round(0.4 * sr), hop = Math.round(0.1 * sr), z = [];
  for (let s = 0; s + n <= buf.length; s += hop) { let e = 0; for (const d of ch) for (let i = s; i < s + n; i++) e += d[i] * d[i]; z.push(e / n); }
  const L = (e) => -0.691 + 10 * Math.log10(e), mean = (a) => a.reduce((p, q) => p + q, 0) / a.length;
  const g1 = z.filter((e) => L(e) > -70), th = L(mean(g1)) - 10;
  return L(mean(g1.filter((e) => L(e) > th)));
};
