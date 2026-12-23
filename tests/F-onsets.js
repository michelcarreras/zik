/* Précision de la détection d'attaques et du tempo sur des boucles synthétiques. node tests/F-onsets.js */
const fs = require('fs'), path = require('path'), vm = require('vm');
const win = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/js/tab-slicer.js'), 'utf8'), { window: win });
const { detectOnsets, estimateBpm } = win.Zik.slicerDSP;
const SR = 44100;

function rng(seed) { return () => (seed = (seed * 48271) % 2147483647) / 2147483647 * 2 - 1; }
function add(x, at, len, fn) { for (let i = 0; i < len && at + i < x.length; i++) x[at + i] += fn(i / SR, i); }
function kick(x, at, v) {
  let ph = 0;
  add(x, at, SR * 0.4, t => { ph += 2 * Math.PI * (48 + 130 * Math.exp(-t * 35)) / SR; return v * 0.8 * Math.sin(ph) * Math.exp(-t * 11); });
}
function snare(x, at, v, r) { add(x, at, SR * 0.25, t => v * (0.4 * r() * Math.exp(-t * 22) + 0.3 * Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 28))); }
function hat(x, at, v, r) { let p = 0; add(x, at, SR * 0.08, t => { const n = r(), y = n - p; p = n; return v * 0.16 * y * Math.exp(-t * 60); }); }

function loop(bpm, bars, seed, opts = {}) {
  const r = rng(seed), step = 60 / bpm / 4, x = new Float32Array(Math.round(bars * 16 * step * SR)), truth = [];
  for (let s = 0; s < bars * 16; s++) {
    const swing = s % 2 ? (opts.swing || 0) * step : 0, at = Math.round((s * step + swing) * SR);
    let hit = false;
    if (s % 8 === 0 || s % 16 === 10) { kick(x, at, 1, r); hit = true; }
    if (s % 8 === 4) { snare(x, at, 1, r); hit = true; }
    if (s % 2 === 0 || s % 16 === 15) { hat(x, at, s % 4 === 2 ? 1 : 0.7, r); hit = true; }
    if (hit) truth.push(at / SR);
  }
  if (opts.pad) for (let i = 0; i < x.length; i++) x[i] += 0.04 * Math.sin(2 * Math.PI * 220 * i / SR) + 0.03 * Math.sin(2 * Math.PI * 277.2 * i / SR);
  if (opts.noise) for (let i = 0; i < x.length; i++) x[i] += opts.noise * r();
  return { x, truth };
}

let failed = 0;
function ok(c, msg) { console.log((c ? 'ok   ' : 'ÉCHEC ') + msg); if (!c) failed++; }

const cases = [[90, 1, 3, {}], [100, 2, 11, {}], [124, 2, 5, { pad: true }], [140, 1, 9, { noise: 0.004 }], [110, 2, 21, { swing: 0.25 }], [170, 2, 4, {}]];
let total = 0, hits = 0, extra = 0;
for (const [bpm, bars, seed, opts] of cases) {
  const { x, truth } = loop(bpm, bars, seed, opts);
  const got = detectOnsets(x, SR, 0.5, 200);
  const found = truth.filter(t => got.some(g => Math.abs(g - t) <= 0.005)).length;
  const fp = got.filter(g => !truth.some(t => Math.abs(g - t) <= 0.02)).length;
  const errs = truth.map(t => Math.min(...got.map(g => Math.abs(g - t)))).filter(e => e <= 0.02);
  console.log(`     ${bpm} BPM ${JSON.stringify(opts)} : ${found}/${truth.length} à 5 ms, ${fp} en trop, erreur max ${(Math.max(...errs) * 1000).toFixed(2)} ms`);
  total += truth.length; hits += found; extra += fp;
  if (!opts.swing) {
    const est = estimateBpm(x, SR);
    ok(est && Math.abs(est - bpm) < 0.5, `tempo ${bpm} estimé ${est}`);
  }
}
ok(hits / total >= 0.95, `attaques trouvées à 5 ms : ${(100 * hits / total).toFixed(1)} % (${hits}/${total})`);
ok(extra / total <= 0.03, `attaques en trop : ${extra}`);
ok(detectOnsets(new Float32Array(SR), SR, 0.5).length === 0, 'silence : aucune attaque');
const long = loop(150, 4, 2);
ok(detectOnsets(long.x, SR, 1).length <= 32, 'au plus 32 tranches');
process.exit(failed ? 1 : 0);
