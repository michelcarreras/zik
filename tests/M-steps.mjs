// Détails des pas, sans navigateur : validation, tirages, historique, code, générateur, MIDI. node tests/M-steps.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
globalThis.window = globalThis;
for (const f of ['state', 'generator', 'code', 'export']) require('../app/js/' + f + '.js');
const { state: S, steps: St, generator: G, code: C } = globalThis.Zik;
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('ok', name); };

await test('un projet version 1 sans détails se charge tel quel', () => {
  const old = S.blank();
  for (const p of old.patterns) delete p.mods;
  delete old.slicer.mode; delete old.slicer.pitch;
  old.slicer.stretch = 100;
  const p = S.parse(JSON.stringify(old));
  assert.deepEqual(p.patterns[0].mods, {});
  assert.equal(p.slicer.mode, 'speed', 'ancien calage gardé');
});
await test('validation et bornes', () => {
  const raw = S.blank();
  raw.patterns[0].drums.kick[0] = 1; raw.patterns[0].drums.kick[4] = 1;
  raw.patterns[0].bass[2] = { n: 40, v: 0.8, len: 1 };
  raw.patterns[0].mods = { kick: { 0: { p: -3, r: 99, ra: 7, c: '9:2' }, 4: { p: 1, r: 1, c: '3:2' }, 7: { p: 0.5 } },
    bass: { 2: { p: 0.333, r: 4, c: '2:4' } }, __proto__x: { 0: { p: 0 } } };
  const p = S.parse(JSON.stringify(raw));
  assert.deepEqual(p.patterns[0].mods, { kick: { 0: { p: 0, r: 8, ra: 1 } }, bass: { 2: { p: 0.33, c: '2:4' } } });
});
await test('tirages reproductibles et proportion', () => {
  const pat = { mods: { chh: { 3: { p: 0.3 } } } };
  const run = () => Array.from({ length: 4000 }, (_, l) => St.plays(pat, 0, 'chh', 3, l));
  assert.deepEqual(run(), run());
  const ratio = run().filter(Boolean).length / 4000;
  assert.ok(Math.abs(ratio - 0.3) < 0.03, ratio);
  const c = { mods: { snare: { 1: { c: '2:4' } } } };
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(l => St.plays(c, 0, 'snare', 1, l)), [false, true, false, false, false, true]);
  assert.deepEqual(St.hits({ r: 4 }, 0.8).map(h => h.at), [0, 0.25, 0.5, 0.75]);
  const up = St.hits({ r: 4, ra: 1 }, 1).map(h => h.v), down = St.hits({ r: 4, ra: -1 }, 1).map(h => h.v);
  assert.ok(up[0] < up[3] && up[3] === 1 && down[0] === 1 && down[3] < down[0]);
});
await test('effacer un pas efface ses détails, annuler les rend', () => {
  const h = S.history(S.blank());
  h.commit('a', p => { p.patterns[0].drums.kick[3] = 1; St.set(p.patterns[0], 'kick', 3, { p: 0.5 }); });
  h.commit('b', p => { p.patterns[0].drums.kick[3] = 0; });
  assert.deepEqual(h.get().patterns[0].mods, {});
  h.undo();
  assert.deepEqual(h.get().patterns[0].mods, { kick: { 3: { p: 0.5 } } });
});
await test('déplacer une note déplace ses détails', () => {
  const pat = S.emptyPattern(1);
  pat.bass[1] = { n: 40, v: 1, len: 1 }; St.set(pat, 'bass', 1, { p: 0.25 });
  St.move(pat, 'bass', 1, null, 5);
  assert.deepEqual(pat.mods, { bass: { 5: { p: 0.25 } } });
});
await test('le code fait l’aller-retour', () => {
  let p = S.create();
  const pat = p.patterns[0];
  const first = k => (k === 'chh' || k === 'kick' ? pat.drums[k].findIndex(Boolean) : pat[k].findIndex(Boolean));
  St.set(pat, 'chh', first('chh'), { r: 3, ra: -0.4, c: '2:4' });
  St.set(pat, 'kick', first('kick'), { p: 0.65 });
  St.set(pat, 'bass', first('bass'), { p: 0.5 });
  p = S.normalize(p);
  const text = C.fromProject(p, 0);
  assert.match(text, /^pas      chh \d+=x3-40,2:4/m);
  const r = C.compile(text, p, 0);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.project.patterns[0].mods, p.patterns[0].mods);
  assert.equal(C.fromProject(r.project, 0), text);
  const bad = C.compile('kick x...\npas kick 1=nimporte', p, 0);
  assert.equal(bad.errors.length, 1);
});
await test('le générateur : roulements en trap, chances sur les notes fantômes, rien ne reste après relance', () => {
  let rolls = 0, probs = 0;
  for (let seed = 0; seed < 20; seed++) {
    const t = G.generate(S.blank(), { style: 'trap', seed, newStyle: true });
    rolls += Object.values(t.patterns[0].mods.chh || {}).filter(m => m.r).length;
    const f = G.generate(S.blank(), { style: 'funk', seed, newStyle: true });
    probs += Object.values(f.patterns[0].mods.snare || {}).filter(m => m.p).length;
    assert.deepEqual(S.parse(S.serialize(t)), t);
  }
  assert.ok(rolls > 10 && probs > 5, rolls + ' ' + probs);
  const base = G.generate(S.blank(), { style: 'house', seed: 1, newStyle: true });
  St.set(base.patterns[0], 'kick', 0, { p: 0.5 });
  const lead = base.patterns[0].lead.findIndex(Boolean);
  St.set(base.patterns[0], 'lead', lead, { p: 0.5 });
  const again = G.generate(base, { style: 'house', seed: 2, parts: ['kick'] });
  assert.equal(again.patterns[0].mods.kick, undefined);
  assert.ok(again.patterns[0].mods.lead);
});
await test('MIDI : roulements en vraies notes, chances appliquées comme à la lecture', async () => {
  const p = S.blank();
  p.patterns[0].bars = 1; p.chain = Array(8).fill(0);
  p.patterns[0].drums.snare[4] = 0.8; p.patterns[0].drums.chh[2] = 0.8;
  St.set(p.patterns[0], 'snare', 4, { r: 4, ra: 0.5 });
  St.set(p.patterns[0], 'chh', 2, { p: 0.5 });
  const bytes = new Uint8Array(await globalThis.Zik.export.midi(p, 'song').arrayBuffer());
  let snare = 0, hat = 0;
  for (let i = 0; i + 2 < bytes.length; i++) if (bytes[i] === 0x99) { if (bytes[i + 1] === 38) snare++; if (bytes[i + 1] === 42) hat++; }
  assert.equal(snare, 32);
  const expect = Array.from({ length: 8 }, (_, l) => St.plays(p.patterns[0], 0, 'chh', 2, l)).filter(Boolean).length;
  assert.equal(hat, expect);
  assert.ok(hat > 0 && hat < 8);
});
console.log(n + ' tests réussis');
