// Tests du langage : node tests/H-code.js
const assert = require('assert');
const path = require('path');
const js = f => path.join(__dirname, '../app/js', f);
require(js('state.js')); require(js('generator.js')); require(js('code.js'));
const { code, state, generator } = globalThis.Zik;
const base = state.create();
let n = 0;
const test = (name, fn) => { try { fn(); n++; } catch (e) { console.log('ÉCHEC', name, '\n', e.message); process.exitCode = 1; } };
const run = (t, p = base, slot = 0) => code.compile(t, p, slot);
const ok = t => { const r = run(t); assert.deepStrictEqual(r.errors, [], t); return r; };
const pat = t => ok(t).project.patterns[0];
const hits = (g, len = 16) => g.slice(0, len).map((v, i) => v ? i : null).filter(x => x !== null);
const notes = (g, len = 16) => g.slice(0, len).map((e, i) => e ? [i, e.n, e.len] : null).filter(Boolean);

test('réglages', () => {
  const p = ok('tempo 126   swing 0.2   gamme la mineur   kit neuf').project;
  assert.deepStrictEqual([p.bpm, p.swing, p.root, p.scale, p.kit], [126, 0.2, 9, 'minor', 'neuf']);
  assert.strictEqual(ok('gamme ré dorien').project.root, 2);
  assert.strictEqual(ok('gamme sib majeur').project.root, 10);
});
test('réglages seuls : grilles intactes', () => assert.deepStrictEqual(run('tempo 100').project.patterns, base.patterns));
test('batterie', () => {
  const p = pat('kick   x...x...x...x...\nclap ....X.......o...\nchh ..x.*2');
  assert.deepStrictEqual(hits(p.drums.kick), [0, 4, 8, 12]);
  assert.deepStrictEqual([p.drums.clap[4], p.drums.clap[12]], [1, 0.35]);
  assert.deepStrictEqual(hits(p.drums.chh), [2, 6, 10, 14]);
  assert.deepStrictEqual(hits(p.drums.snare), []);
});
test('mesures, alternance, suite', () => {
  let p = pat('kick x... / ..x.\nsnare <.... x...>');
  assert.strictEqual(p.bars, 2);
  assert.deepStrictEqual(hits(p.drums.kick, 32), [0, 4, 8, 12, 18, 22, 26, 30]);
  assert.deepStrictEqual(hits(p.drums.snare, 32), [16, 20, 24, 28]);
  p = pat('accords Am7\n/ Fmaj7 / C\n/ G');
  assert.strictEqual(p.bars, 4);
  assert.strictEqual(notes(p.chords, 64).length, 4);
});
test('notes', () => {
  const p = pat('basse la1 . la1 do2 ~ sol1 . la2');
  assert.deepStrictEqual(notes(p.bass), [[0, 33, 2], [4, 33, 2], [6, 36, 4], [10, 31, 2], [14, 45, 2]]);
  const m = x => pat('melodie ' + x).lead[0].n;
  assert.deepStrictEqual(['la3', 'a3', 'do4', 'c4', 'do#4', 'réb4', 're4', 'si3', 'sib3', 'bb3', 'mi'].map(m), [57, 57, 60, 60, 61, 61, 62, 59, 58, 58, 64]);
  assert.strictEqual(pat('basse la').bass[0].n, 45);
  assert.strictEqual(pat('gamme la mineur\nmelodie 3').lead[0].n, 72);
});
test('suffixes', () => {
  const g = pat('basse la1! la1? la1:3 la1_=0.5').bass;
  assert.deepStrictEqual([g[0].v, g[4].v, g[8].v, g[12].len, g[12].slide], [1, 0.5, 0.3, 0.5, true]);
});
test('tenue à travers la mesure', () => assert.strictEqual(pat('basse la1 / ~ .').bass[0].len, 24));
test('accords et conduite des voix', () => {
  const g = pat('accords Am7 . Fmaj7 .').chords;
  assert.deepStrictEqual(g[0].n, [57, 60, 64, 67]);
  assert.strictEqual(g[8].n.length, 4);
  assert(Math.abs(g[8].n.reduce((a, b) => a + b) / 4 - 62) < 4);
  const d = pat('gamme do majeur\naccords I vi ii7 V7').chords;
  assert.deepStrictEqual(d[4].n.map(x => x % 12).sort((a, b) => a - b), [0, 4, 9]);
  assert.strictEqual(pat('accords lam7').chords[0].n.length, 4);
  assert.deepStrictEqual(pat('accords do3+mi3+sol3').chords[0].n, [48, 52, 55]);
});
test('transformations', () => {
  const k = t => hits(pat('kick ' + t).drums.kick);
  assert.deepStrictEqual(k('x... | decale 2'), [2, 6, 10, 14]);
  assert.deepStrictEqual(k('x............... | inverse'), [15]);
  assert.deepStrictEqual(k('x............... | vite 2'), [0, 8]);
  assert.deepStrictEqual(k('euclide 3 8'), [0, 3, 6, 8, 11, 14]);
  const p = pat('kick x............... | chaque 4 decale 1');
  assert.strictEqual(p.bars, 4);
  assert.deepStrictEqual(hits(p.drums.kick, 64), [0, 16, 32, 49]);
  assert.strictEqual(pat('kick x... | lent 2').bars, 2);
  assert.strictEqual(pat('kick x | force 0.5').drums.kick[0], 0.4);
  const h = 'graine 3\nchh x | hasard 0.3';
  assert.deepStrictEqual(pat(h), pat(h));
  assert(hits(pat(h).drums.chh).length < 16);
  assert.notDeepStrictEqual(pat(h).drums.chh, pat('graine 4\nchh x | hasard 0.3').drums.chh);
  assert.strictEqual(pat('basse la1 | octave 1').bass[0].n, 45);
  assert.strictEqual(pat('basse la1 | transpose 3').bass[0].n, 36);
  assert.deepStrictEqual(notes(pat('melodie Am | arpege 4').lead).map(x => x[1]), [69, 72, 76, 69]);
  assert.deepStrictEqual(notes(pat('basse la1 do2 | euclide 3 8').bass).map(x => x[0]), [0, 3, 6, 8, 11, 14]);
});
test('sons', () => {
  const p = ok('basse la1 | acide | coupe 0.4 | reso 0.7\naccords Am | nappe | reverbe 0.5\nmelodie la | rhodes | echo 0.2 | pan -0.5 | volume 0.5\nkick x | volume 1.2').project;
  assert.deepStrictEqual([p.sound.bass, p.sound.chords, p.sound.lead], ['acide', 'nappe-chaude', 'smp:rhodes']);
  assert.deepStrictEqual([p.mix.bass.cut, p.params.bass.res, p.mix.chords.rev, p.mix.lead.dly, p.mix.lead.pan, p.voices.kick.vol], [0.4, 0.7, 0.5, 0.2, -0.5, 1.2]);
});
test('muet et commentaires', () => {
  const p = pat('# kick x\n-- snare x\nmuet clap x\nchh x # fin\nmelodie do#4 -- fin');
  assert(!p.drums.kick[0] && !p.drums.snare[0] && !p.drums.clap[0] && p.drums.chh[0]);
  assert.strictEqual(p.lead[0].n, 61);
});
test('erreurs', () => {
  const bad = (t, re, line = 1) => {
    const r = run(t);
    assert(r.errors.length, 'pas d’erreur pour ' + t);
    assert(re.test(r.errors[0].msg), t + ' → ' + r.errors[0].msg);
    assert.strictEqual(r.errors[0].line, line);
    assert(r.errors[0].col >= 1);
    assert(!r.errors.some(e => e.msg.includes('—')));
  };
  bad('kik x...', /Vouliez-vous dire « kick »/);
  bad('tempo vite', /attend un nombre/);
  bad('tempo 300', /60 à 180/);
  bad('kick x..z', /x, X, o/);
  bad('basse la1 sel2', /n’est pas une note/);
  bad('basse la1 | acid2 ', /ni transformation ni son/);
  bad('kick x | invers', /Vouliez-vous dire « inverse »/);
  bad('kick x | vite', /attend un nombre/);
  bad('accords Am7 [ C', /pas refermé/);
  bad('basse Am7', /une note à la fois/);
  bad('/ x', /continue la piste/);
  bad('gamme la mineurr', /Mode|gamme/);
  const r = run('kick x...\nzzz\nclap ....x');
  assert.strictEqual(r.errors.length, 1);
  assert(r.project.patterns[0].drums.kick[0] && r.project.patterns[0].drums.clap[4]);
});
test('marques', () => {
  const r = ok('kick x...\nbasse la1 do2');
  assert.deepStrictEqual(r.marks[0], { line: 1, from: 5, to: 6, step: 0, len: 1, track: 'kick' });
  const b = r.marks.filter(m => m.track === 'bass');
  assert.deepStrictEqual(b.map(m => [m.from, m.to, m.step]), [[6, 9, 0], [10, 13, 8]]);
});
test('pureté', () => { const c = JSON.stringify(base); run(code.EXAMPLES[0].code); assert.strictEqual(JSON.stringify(base), c); });
let worst = 0;
test('exemples sans erreur', () => {
  assert(code.EXAMPLES.length >= 8);
  for (const e of code.EXAMPLES) {
    const r = run(e.code);
    assert.deepStrictEqual(r.errors, [], e.id);
    assert(r.marks.length > 10, e.id);
    state.parse(state.serialize(r.project));
    roundTrip(r.project, 0, e.id);
  }
});

function grids(p, slot) {
  const q = p.patterns[slot], len = q.bars * 16, out = { bars: q.bars };
  for (const d of code.DRUMS) out[d] = q.drums[d].slice(0, len).map(v => !v ? 0 : v);
  for (const k of ['bass', 'chords', 'lead', 'slices']) out[k] = (q[k] || []).slice(0, len).concat(Array(len).fill(null)).slice(0, len)
    .map(e => e && Object.assign({}, e, e.n && Array.isArray(e.n) ? { n: [...new Set(e.n)].sort((a, b) => a - b) } : {}));
  return out;
}
function roundTrip(p, slot, label) {
  const text = code.fromProject(p, slot);
  const r = code.compile(text, p, slot);
  assert.deepStrictEqual(r.errors, [], label + '\n' + text);
  const a = grids(p, slot), b = grids(r.project, slot);
  assert.strictEqual(b.bars, a.bars, label + '\n' + text);
  for (const k of Object.keys(a).slice(1)) a[k].forEach((x, i) => {
    const y = b[k][i], where = `${label} ${k}[${i}]\n${text}`;
    if (!x || !y) return assert.strictEqual(!!y, !!x, where);
    const vx = typeof x === 'number' ? x : x.v, vy = typeof y === 'number' ? y : y.v;
    worst = Math.max(worst, Math.abs(vx - vy));
    assert(Math.abs(vx - vy) <= 0.0601, where + ` v ${vx} ${vy}`);
    if (typeof x !== 'number') {
      assert.deepStrictEqual(y.n, x.n, where); assert.strictEqual(y.s, x.s, where);
      assert(Math.abs(y.len - x.len) < 0.011, where + ` len ${x.len} ${y.len}`);
      assert.strictEqual(!!y.slide, !!x.slide, where);
    }
  });
  assert.deepStrictEqual(r.project.sound, p.sound, label);
  // le texte réécrit est stable
  assert.strictEqual(code.fromProject(r.project, slot), text, label);
  return text;
}
test('aller-retour sur le générateur', () => {
  let count = 0;
  for (const s of generator.STYLES) for (let seed = 1; seed <= 60; seed++) {
    const p = generator.generate(base, { style: s.id, seed, newStyle: true, slot: seed % 4 });
    roundTrip(p, seed % 4, s.id + ' ' + seed); count++;
  }
  console.log('  ', count, 'projets générés, écart de vélocité maximal', worst.toFixed(3));
});
test('aller-retour sur des grilles au hasard', () => {
  let s = 1; const rnd = k => (s = (s * 48271) % 2147483647) % k;
  for (let it = 0; it < 600; it++) {
    const p = JSON.parse(JSON.stringify(base)), q = p.patterns[0];
    q.bars = [1, 2, 4][rnd(3)];
    for (const d of code.DRUMS) q.drums[d] = Array.from({ length: 64 }, () => rnd(5) ? 0 : (5 + rnd(96)) / 100);
    for (const k of ['bass', 'chords', 'lead']) q[k] = Array.from({ length: 64 }, () => rnd(it % 7 + 2) ? null : Object.assign(
      { n: k === 'chords' ? [...new Set(Array.from({ length: 1 + rnd(5) }, () => 36 + rnd(48)))] : 12 + rnd(90), v: (5 + rnd(96)) / 100, len: rnd(4) ? 1 + rnd(20) : (1 + rnd(30)) / 4 },
      k === 'bass' ? { slide: !rnd(5) } : {}));
    if (it % 3 === 0) q.slices = Array.from({ length: 64 }, () => rnd(8) ? null : { s: rnd(16), v: 0.8, len: 1 + rnd(3) });
    else delete q.slices;
    roundTrip(p, 0, 'hasard ' + it);
  }
});
test('5000 textes au hasard', () => {
  const bits = ['kick', 'basse', 'accords', 'melodie', 'tempo', 'gamme', 'x', 'X', '.', '~', '-', ' ', ' ', ' ', '\n', '|', '/', '[', ']', '<', '>', '*', '2', '999999', 'la', 'do#3', 'Am7', 'euclide', 'chaque', 'vite', 'lent', 'arpege', 'hasard', 'swing', 'muet', '#', '--', '=', ':', '!', '_', '+', 'é', '"', '\t', 'constructor', '__proto__', 'toString', 'son', 'reso', '0.5', 'I', 'vii°', '{', '\\', '\u0000', '💥'];
  let s = 7; const rnd = k => (s = (s * 48271) % 2147483647) % k;
  const t0 = Date.now(); let slow = 0;
  for (let i = 0; i < 5000; i++) {
    const t = Array.from({ length: rnd(60) }, () => rnd(10) ? bits[rnd(bits.length)] : String.fromCharCode(rnd(300))).join('');
    const a = Date.now(); const r = run(t); slow = Math.max(slow, Date.now() - a);
    assert(Array.isArray(r.errors));
    for (const e of r.errors) assert(e.line >= 1 && e.col >= 1 && typeof e.msg === 'string', t);
    const q = r.project.patterns[0];
    for (const k of ['bass', 'lead', 'chords']) for (const e of q[k]) if (e) assert(Number.isFinite(e.len) && e.len > 0 && e.v >= 0 && e.v <= 1 && [].concat(e.n).every(Number.isFinite), JSON.stringify(t));
  }
  for (const t of ['kick ' + '[x*64]*64 '.repeat(50), 'basse ' + '[[[[[[la*64]*64]*64]*64]*64]*64]*64', 'melodie ' + '<'.repeat(5000), 'kick ' + 'x'.repeat(30000), 'basse ' + '<la <si do> ré>*64 '.repeat(30) + '| vite 8 | chaque 2 vite 8', 'kick x\n'.repeat(3000)]) {
    const a = Date.now(); run(t); slow = Math.max(slow, Date.now() - a);
  }
  console.log('  ', 'fuzz en', Date.now() - t0, 'ms, pire cas', slow, 'ms');
  assert(slow < 1500);
});
console.log(n, 'tests réussis');
