// Tests du lot D : node tests/D-test.mjs [nombre de graines]
import assert from 'node:assert/strict';
const mem = new Map();
globalThis.localStorage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
await import('../app/js/state.js');
await import('../app/js/generator.js');
const Z = globalThis.Zik, S = Z.state, G = Z.generator;
const SEEDS = +(process.argv[2] || 500);
const TR = ['bass', 'chords', 'lead'];
const pc = n => ((n % 12) + 12) % 12;
const styles = G.STYLES.map(s => s.id);
const gen = (style, seed, extra = {}, base = S.blank()) => G.generate(base, { style, seed, newStyle: true, ...extra });
let ok = 0;
const test = (name, fn) => { fn(); ok++; console.log('ok', name); };

test('préréglages', () => {
  for (const r of TR) assert.ok(S.SYNTH_PRESETS.filter(p => p.role === r).length >= 8, r);
  assert.equal(new Set(S.SYNTH_PRESETS.map(p => p.id)).size, S.SYNTH_PRESETS.length);
  for (const pr of S.SYNTH_PRESETS) for (const [k, [a, b]] of Object.entries(S.PARAM_DEFS)) assert.ok(pr.p[k] >= a && pr.p[k] <= b, pr.id + ' ' + k);
});

test(`validité ${SEEDS} graines x ${styles.length} styles`, () => {
  for (const style of styles) {
    const def = G.STYLES.find(s => s.id === style);
    let total = 0, inside = 0, maxMove = 0;
    for (let seed = 0; seed < SEEDS; seed++) {
      const p = gen(style, seed), at = `${style} #${seed}`;
      assert.deepEqual(S.parse(S.serialize(p)), p, at + ' aller-retour');
      assert.ok(p.bpm >= def.bpm[0] && p.bpm <= def.bpm[1], at);
      const bars = p.chain.reduce((s, i) => s + p.patterns[i].bars, 0);
      assert.ok(bars >= 32 && bars <= 48, at + ' durée ' + bars);
      for (const t of TR) if (!/:/.test(p.sound[t])) assert.ok(S.preset(p.sound[t]), at + ' preset ' + p.sound[t]);
      const sc = S.SCALES[p.scale];
      assert.ok(S.VOICES.some(v => p.patterns[0].drums[v].some(x => x > 0)), at);
      assert.ok(p.patterns[0].drums.kick.some(x => x > 0), at + ' kick A');
      if (style !== 'ambient') assert.ok(p.patterns[2].drums.kick.every(x => !x), at + ' pont sans kick');
      p.patterns.forEach((pat, slot) => {
        const end = pat.bars * 16;
        for (const v of S.VOICES) pat.drums[v].forEach((x, i) => assert.ok(x >= 0 && x <= 1 && (i < end || !x), at));
        for (const t of TR) {
          let busy = 0, prevMean = null;
          pat[t].forEach((e, i) => {
            if (!e) return;
            const here = `${at} motif ${slot} ${t} pas ${i}`;
            assert.ok(i >= busy, here + ' chevauchement');
            assert.ok(e.len >= 1 && i + e.len <= end, here + ' durée');
            assert.ok(e.v > 0 && e.v <= 1, here);
            busy = i + e.len;
            const notes = t === 'chords' ? e.n : [e.n];
            const [lo, hi] = { bass: [28, 48], chords: [48, 76], lead: [60, 84] }[t];
            for (const n of notes) assert.ok(n >= lo && n <= hi, here + ' registre ' + n);
            let approach = false;
            if (t === 'bass') {
              let j = i + 1; while (j < end && !pat.bass[j]) j++;
              const next = pat.bass[j % end] || pat.bass.find(Boolean);
              approach = Math.abs(next.n - e.n) === 1;
            }
            if (!approach) for (const n of notes) { total++; if (sc.includes(pc(n - p.root))) inside++; }
            if (t === 'chords') {
              const mean = e.n.reduce((a, b) => a + b, 0) / e.n.length;
              if (prevMean !== null) maxMove = Math.max(maxMove, Math.abs(mean - prevMean));
              prevMean = mean;
            }
          });
        }
        for (let b = 0; b < pat.bars; b++) {
          const first = a => a.slice(b * 16, b * 16 + 16).find(Boolean);
          const bass = first(pat.bass), chord = first(pat.chords);
          if (bass && chord) assert.ok(chord.n.map(pc).includes(pc(bass.n)), `${at} motif ${slot} mesure ${b} : basse et accord`);
        }
      });
    }
    assert.ok(inside / total > 0.95, style + ' gamme ' + inside / total);
    assert.ok(maxMove <= 7, style + ' mouvement ' + maxMove);
    console.log('  ', style, 'dans la gamme', (100 * inside / total).toFixed(2) + '%', 'mouvement max', maxMove.toFixed(1));
  }
});

test('déterminisme, variété, pureté', () => {
  for (const style of styles) {
    const base = S.create(), before = S.serialize(base);
    const a = gen(style, 'abc', {}, base);
    assert.deepEqual(a, gen(style, 'abc', {}, base));
    assert.equal(S.serialize(base), before);
    const seen = new Set();
    for (let s = 0; s < 50; s++) seen.add(JSON.stringify(gen(style, s).patterns[0]));
    assert.ok(seen.size >= 48, style + ' variété ' + seen.size);
  }
});

test('verrous', () => {
  const base = gen('house', 3);
  for (const lock of ['kick', 'tops', 'bass', 'chords', 'lead']) {
    base.locks = { kick: false, tops: false, bass: false, chords: false, lead: false, [lock]: true };
    for (const style of styles) {
      const p = gen(style, 11, {}, base);
      for (let i = 0; i < 4; i++) {
        const a = base.patterns[i], b = p.patterns[i];
        if (lock === 'kick') assert.deepEqual(b.drums.kick, a.drums.kick);
        else if (lock === 'tops') for (const v of S.VOICES.slice(1)) assert.deepEqual(b.drums[v], a.drums[v]);
        else assert.deepEqual(b[lock], a[lock]);
      }
      if (lock === 'kick' || lock === 'tops') assert.equal(p.kit, base.kit);
      else { assert.equal(p.sound[lock], base.sound[lock]); assert.equal(p.root, base.root); assert.equal(p.scale, base.scale); }
    }
  }
});

test('régénération partielle', () => {
  for (const style of styles) for (let seed = 0; seed < 40; seed++) {
    const base = gen(style, seed);
    for (const part of ['kick', 'tops', 'bass', 'chords', 'lead']) {
      const slot = seed % 4;
      const p = G.generate(base, { style, seed: seed + 1000, parts: [part], newStyle: false, slot });
      const expect = structuredClone(base), pat = expect.patterns[slot], got = p.patterns[slot];
      if (part === 'kick') pat.drums.kick = got.drums.kick;
      else if (part === 'tops') for (const v of S.VOICES.slice(1)) pat.drums[v] = got.drums[v];
      else pat[part] = got[part];
      // les détails de pas suivent la partie régénérée
      for (const k of part === 'tops' ? S.VOICES.slice(1) : [part]) { if (got.mods[k]) pat.mods[k] = got.mods[k]; else delete pat.mods[k]; }
      assert.deepEqual(p, expect, `${style} ${seed} ${part}`);
    }
    // la basse régénérée seule suit les accords conservés
    const p = G.generate(base, { style, seed: seed + 5, parts: ['bass'], slot: 0 });
    const pat = p.patterns[0];
    for (let b = 0; b < pat.bars; b++) {
      const bass = pat.bass.slice(b * 16, b * 16 + 16).find(Boolean), chord = pat.chords.slice(b * 16, b * 16 + 16).find(Boolean);
      if (bass && chord) assert.ok(chord.n.map(pc).includes(pc(bass.n)), `${style} ${seed} basse seule, mesure ${b}`);
    }
    const all = G.generate(base, { style, seed: 9, newStyle: false, slot: 1 });
    for (const k of ['bpm', 'swing', 'root', 'scale', 'kit', 'sound', 'params', 'mix', 'fx', 'master', 'chain']) assert.deepEqual(all[k], base[k], k);
    assert.deepEqual(all.patterns[0], base.patterns[0]);
  }
});

test('lecture de fichiers hostiles', () => {
  for (const bad of ['', '   ', 'abc', '[]', '12', 'null', '{}', '{"v":9,"patterns":[]}', 'x'.repeat(5e6)])
    assert.throws(() => S.parse(bad), e => e instanceof Error && e.message.length > 10);
  const p = S.parse('{"patterns":[{"bars":99,"drums":{"kick":[5,-1,"a",1e999]},"bass":[{"n":1e999},{"n":500,"v":9,"len":-3}],"chords":[{"n":[]},{"n":[60,60,"x",999]}]}],' +
    '"bpm":1e999,"root":44,"scale":"__proto__","kit":"../x","chain":[9,-1,2,"a"],"evil":1,"__proto__":{"polluted":1},' +
    '"sound":{"bass":"<img>","lead":"mod:abc"},"params":{"bass":{"cut":1e9,"osc1":"boom","zzz":1}},' +
    '"voices":{"kick":{"sample":"file:../../etc/passwd"},"snare":{"sample":"user:ab1"},"clap":{"sample":"javascript:1"}},' +
    '"patches":[{"id":"__proto__"},{"id":"a","patch":{"modules":[{"id":"m","type":"vco","params":{"__proto__":{"x":1},"f":1e999,"g":2}}],"cables":[{"from":["m"]}]}}],"code":5}');
  assert.equal(p.bpm, 122); assert.equal(p.root, 11); assert.equal(p.scale, 'minor'); assert.equal(p.kit, 'neuf');
  assert.deepEqual(p.chain, [2]);
  assert.deepEqual(p.patterns[0].drums.kick.slice(0, 4), [1, 0, 0, 0]);
  assert.equal(p.patterns[0].bass[0], null);
  assert.deepEqual(p.patterns[0].bass[1], { n: 120, v: 1, len: 1, slide: false });
  assert.deepEqual(p.patterns[0].chords[1].n, [60, 120]);
  assert.equal(p.params.bass.cut, 20000); assert.equal(p.params.bass.osc1, 'saw'); assert.ok(!('zzz' in p.params.bass));
  assert.equal(p.sound.lead, 'mod:abc'); assert.equal(p.sound.bass, 'pluck-deep');
  assert.equal(p.voices.kick.sample, null); assert.equal(p.voices.snare.sample, 'user:ab1'); assert.equal(p.voices.clap.sample, null);
  assert.equal(p.patches.length, 1); assert.deepEqual(p.patches[0].patch.modules[0].params, { g: 2 });
  assert.ok(!('evil' in p)); assert.equal({}.polluted, undefined); assert.equal(p.code, '');
});

test('historique', () => {
  const real = Date.now; let t = 1000; Date.now = () => t;
  const h = S.history(S.create()), seen = [];
  h.on((p, i) => seen.push([p.bpm, i.label, i.undo]));
  const set = v => p => { p.bpm = v; };
  h.commit('tempo', set(100)); t += 200; h.commit('tempo', set(101)); t += 500; h.commit('tempo', set(102));
  h.undo(); assert.equal(h.get().bpm, S.create().bpm); assert.ok(!h.canUndo && h.canRedo);
  h.redo(); assert.equal(h.get().bpm, 102);
  t += 10; h.commit('tempo', set(103)); h.undo(); assert.equal(h.get().bpm, 102);
  h.commit('rien', () => {}); assert.ok(h.canRedo);
  h.commit('gen', p => G.generate(p, { style: 'dnb', seed: 1, newStyle: true })); assert.equal(h.get().style, 'dnb'); assert.ok(!h.canRedo);
  for (let i = 0; i < 150; i++) { t += 1000; h.commit('tempo', set(60 + (i % 100))); }
  let n = 0; while (h.canUndo) { h.undo(); n++; }
  assert.equal(n, 100);
  assert.deepEqual(seen[0], [100, 'tempo', false]);
  Date.now = real;
});

test('sauvegardes', () => {
  const p = gen('funk', 2);
  S.save(p); S.flush(); assert.deepEqual(S.load(), p);
  const a = S.saveAs('Essai', p), b = S.saveAs('Autre', p);
  assert.equal(S.saveAs('Essai', p).id, a.id);
  assert.equal(S.listSaved().length, 2);
  assert.equal(S.openSaved(a.id).name, 'Essai');
  S.removeSaved(b.id); assert.equal(S.listSaved().length, 1);
  assert.throws(() => S.openSaved(b.id));
});

console.log(ok, 'tests réussis');
