// Mesures de l'étirement (app/js/stretch.js) : node tests/M-stretch.mjs
import assert from 'node:assert/strict';
await import('../app/js/stretch.js');
const St = globalThis.Zik.stretch, SR = 44100;
let failed = 0;
const ok = (c, msg) => { console.log((c ? 'ok    ' : 'ÉCHEC ') + msg); if (!c) failed++; };
const db = (a) => 20 * Math.log10(a);
const rms = (x, a = 0, b = x.length) => { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return Math.sqrt(e / (b - a)); };
const peak = (x, a = 0, b = x.length) => { let p = 0; for (let i = Math.max(0, a); i < Math.min(x.length, b); i++) p = Math.max(p, Math.abs(x[i])); return p; };
const tone = (f, dur, amp = 0.5) => Float32Array.from({ length: Math.round(dur * SR) }, (_, i) => amp * Math.sin(2 * Math.PI * f * i / SR));

/* fréquence dominante : fenêtre de Hann et recherche fine autour de la valeur attendue */
function freqOf(x, f0) {
  const a = Math.round(0.15 * x.length), n = Math.min(x.length - 2 * a, 65536);
  const power = (f) => { let re = 0, im = 0; for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n), p = 2 * Math.PI * f * i / SR; re += w * x[a + i] * Math.cos(p); im += w * x[a + i] * Math.sin(p); } return re * re + im * im; };
  let lo = f0 * 0.97, hi = f0 * 1.03, best = f0;
  for (let pass = 0; pass < 4; pass++) {
    let top = -1; const step = (hi - lo) / 24;
    for (let f = lo; f <= hi; f += step) { const v = power(f); if (v > top) { top = v; best = f; } }
    lo = best - step; hi = best + step;
  }
  return best;
}
/* boucle de batterie synthétique : 2 mesures à 120 BPM */
function drums() {
  const x = new Float32Array(4 * SR), hits = [];
  let r = 1;
  const noise = () => ((r = (r * 48271) % 2147483647) / 1073741823 - 1);
  for (let s = 0; s < 32; s += 2) {
    const at = Math.round(s * 0.125 * SR); hits.push(at);
    for (let i = 0; i < 0.11 * SR; i++) {
      const t = i / SR;
      x[at + i] += s % 8 === 0 ? 0.8 * Math.sin(2 * Math.PI * (60 + 90 * Math.exp(-t * 60)) * t + 0.9) * Math.exp(-t * 28)
        : noise() * (s % 8 === 4 ? 0.55 : 0.22) * Math.exp(-t * (s % 8 === 4 ? 35 : 110));
    }
  }
  return { x, hits };
}

const loop = drums();
const modes = ['perc', 'melo'];
let speedMin = Infinity, errMax = 0, centMax = 0, lvlMax = 0, crestMax = 0, clickMax = 0;
for (const mode of modes) for (const ratio of [0.5, 0.8, 1.25, 2]) {
  // durée
  for (const len of [1.0, 2.7183]) {
    const [y] = St.process([tone(440, len)], SR, { ratio, mode });
    const err = Math.abs(y.length / SR - Math.round(len * SR) / SR * ratio) * 1000;
    errMax = Math.max(errMax, err);
    assert.ok(err < 1, 'durée ' + err);
  }
  // hauteur et niveau sur des sons tenus
  for (const f of [82.41, 220, 440, 1000, 3520]) {
    const x = tone(f, 3), [y] = St.process([x], SR, { ratio, mode });
    const cents = 1200 * Math.log2(freqOf(y, f) / f);
    const lvl = db(rms(y, 4000, y.length - 4000) / rms(x, 4000, x.length - 4000));
    centMax = Math.max(centMax, Math.abs(cents)); lvlMax = Math.max(lvlMax, Math.abs(lvl));
    ok(Math.abs(cents) < 5 && Math.abs(lvl) < 1, `${mode} x${ratio} ${f} Hz : ${cents.toFixed(2)} cents, ${lvl.toFixed(2)} dB`);
    // pas de clic : aucun saut plus raide que celui de la sinusoïde elle-même
    let jump = 0;
    for (let i = 2000; i < y.length - 2000; i++) jump = Math.max(jump, Math.abs(y[i] - y[i - 1]));
    const max = 0.5 * 2 * Math.sin(Math.PI * f / SR);
    clickMax = Math.max(clickMax, jump / max);
    ok(jump < max * 1.3, `${mode} x${ratio} ${f} Hz : saut maximal ${(jump / max).toFixed(2)} fois la pente du son`);
  }
  // attaques : place et netteté (facteur de crête sur 30 ms)
  const [y] = St.process([loop.x], SR, { ratio, mode });
  let worst = 0, crest = 0, level = 0;
  for (const h of loop.hits) {
    const want = Math.round(h * ratio), w = Math.round(0.015 * SR), win = Math.round(0.03 * SR);
    const top = peak(y, want - w, want + w * 2);
    let at = -1;
    for (let i = Math.max(0, want - w); i < want + w; i++) if (Math.abs(y[i]) > top * 0.2) { at = i; break; }
    let src = -1; const t0 = peak(loop.x, h, h + w * 2);
    for (let i = h; i < h + w; i++) if (Math.abs(loop.x[i]) > t0 * 0.2) { src = i; break; }
    worst = Math.max(worst, at < 0 ? 999 : Math.abs((at - want) - (src - h)) / SR * 1000);
    const cf = (z, a) => peak(z, a, a + win) / rms(z, a, a + win);
    crest = Math.max(crest, Math.abs(db(cf(y, want) / cf(loop.x, h))));
    level = Math.max(level, Math.abs(db(peak(y, want - 88, want + win) / peak(loop.x, h - 88, h + win))));  // 2 ms de marge : le coup peut avancer de quelques échantillons
  }
  crestMax = Math.max(crestMax, crest);
  ok(worst < 5 && crest < 1.5 && level < 1, `${mode} x${ratio} batterie : attaques à ${worst.toFixed(2)} ms, crête/efficace ${crest.toFixed(2)} dB, crête ${level.toFixed(2)} dB`);
}
/* hauteur seule, et les deux à la fois */
for (const mode of modes) for (const [ratio, pitch] of [[1, 7], [1, -5], [1.3, 3], [0.7, -12]]) {
  const x = tone(440, 2), [y] = St.process([x], SR, { ratio, pitch, mode }), f = 440 * 2 ** (pitch / 12);
  const cents = 1200 * Math.log2(freqOf(y, f) / f), lvl = db(rms(y, 4000, y.length - 4000) / rms(x, 4000, x.length - 4000));
  ok(y.length === Math.round(x.length * ratio) && Math.abs(cents) < 5 && Math.abs(lvl) < 1, `${mode} hauteur ${pitch}, durée x${ratio} : ${cents.toFixed(2)} cents, ${lvl.toFixed(2)} dB`);
}
/* stéréo : deux canaux proportionnels le restent */
for (const mode of modes) {
  const a = tone(330, 2), [l, r] = St.process([a, a.map((v) => v * 0.5)], SR, { ratio: 1.37, mode });
  let d = 0; for (let i = 0; i < l.length; i++) d = Math.max(d, Math.abs(r[i] - l[i] * 0.5));
  ok(d < 0.002, `${mode} stéréo : écart entre canaux ${d.toExponential(1)}`);
}
/* vitesse : 12 s stéréo */
for (const mode of modes) for (const [ratio, pitch] of [[0.5, 0], [2, 0], [1.3, 4]]) {
  const x = new Float32Array(12 * SR);
  for (let i = 0; i < x.length; i++) x[i] = loop.x[i % loop.x.length] + 0.2 * Math.sin(i * 0.03);
  const t = performance.now(); St.process([x, x.slice()], SR, { ratio, pitch, mode });
  const speed = 12000 / (performance.now() - t);
  speedMin = Math.min(speedMin, speed);
  ok(speed > 5, `${mode} x${ratio} hauteur ${pitch} : ${speed.toFixed(1)} fois le temps réel`);
}
console.log(`\nBilan : durée ${errMax.toFixed(3)} ms, hauteur ${centMax.toFixed(2)} cents, niveau ${lvlMax.toFixed(2)} dB, crête/efficace ${crestMax.toFixed(2)} dB, saut ${clickMax.toFixed(2)}, vitesse au moins ${speedMin.toFixed(1)}x`);
process.exit(failed ? 1 : 0);
