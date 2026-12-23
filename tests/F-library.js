/* Bibliothèque : ajout, analyse, paquets .zikpack sains et abîmés, repli sans IndexedDB. */
const { start, ok, failures } = require('./F-common.js');

async function scenario() {
  const L = Zik.library, out = {};
  const sr = 44100;
  const tone = f => { const d = new Float32Array(sr * 2); for (let i = 0; i < d.length; i++) d[i] = .4 * Math.sin(2 * Math.PI * f * i / sr) + .2 * Math.sin(4 * Math.PI * f * i / sr); return L.wav([d], sr); };
  const click = () => { const d = new Float32Array(sr / 4); for (let i = 0; i < d.length; i++) d[i] = Math.sin(i / 3) * Math.exp(-i / 800); return L.wav([d, d], sr); };
  const noise = () => { const d = new Float32Array(sr * 3); let r = 1; for (let i = 0; i < d.length; i++) { r = (r * 48271) % 2147483647; d[i] = (r / 1073741823 - 1) * .3; } return L.wav([d], sr); };
  let events = 0; L.on(() => events++);
  const a = await L.add(tone(220), { name: 'la.wav' }), b = await L.add(click(), { name: 'clic' }), c = await L.add(noise(), { name: 'bruit' });
  out.persistent = L.persistent;
  out.meta = [a, b, c].map(m => [m.name, m.kind, m.root, Math.round(m.dur * 100) / 100]);
  out.events = events;
  const err = async p => { try { await p; return null; } catch (e) { return e.message; } };
  out.unreadable = await err(L.add(new Blob(['pas du son du tout']), { name: 'faux.wav' }));
  out.big = await err(L.add(new Blob([new Uint8Array(30 * 1024 * 1024 + 1)]), { name: 'gros.wav' }));
  out.empty = await err(L.add(new Blob([]), {}));
  await L.update(a.id, { name: 'La 220', root: 45, bpm: 90 });
  const got = await L.get(a.id);
  got.arrayBuffer && await L.decode(got.arrayBuffer);
  out.again = (await L.get(a.id)).arrayBuffer.byteLength;
  out.updated = [got.meta.name, got.meta.root, got.meta.bpm];
  const pack = await L.exportPack([a.id, 'user:' + b.id]);
  const bytes = new Uint8Array(await pack.arrayBuffer());
  await L.remove(a.id); await L.remove(b.id);
  out.afterRemove = (await L.list()).length;
  const back = await L.importPack(new Blob([bytes]));
  out.back = back.map(m => [m.id === a.id || m.id === b.id, m.name, m.root, m.kind]);
  await L.importPack(new Blob([bytes]));
  out.noDup = (await L.list()).length;
  const same = new Uint8Array((await L.get(a.id)).arrayBuffer), orig = new Uint8Array(await tone(220).arrayBuffer());
  out.identical = same.length === orig.length && same.every((v, i) => v === orig[i]);

  // paquets abîmés : aucun ne doit passer ni rien ajouter
  await L.remove(a.id); await L.remove(b.id);
  const hl = new DataView(bytes.buffer).getUint32(8, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + hl))), body = bytes.subarray(12 + hl);
  const make = (h, rest = body) => { const hb = new TextEncoder().encode(typeof h === 'string' ? h : JSON.stringify(h)); const pre = bytes.slice(0, 12); new DataView(pre.buffer).setUint32(8, hb.length, true); return new Blob([pre, hb, rest]); };
  const mod = f => { const h = JSON.parse(JSON.stringify(head)); f(h); return make(h); };
  const flip = (i, v) => { const x = bytes.slice(); x[i] = v; return new Blob([x]); };
  const junk = body.slice(); junk.fill(7, head.sounds[0].size);
  const cases = {
    vide: new Blob([]), court: new Blob([bytes.slice(0, 5)]), magie: flip(0, 65), longueur: flip(11, 255),
    tronque: new Blob([bytes.slice(0, bytes.length - 10)]), surplus: new Blob([bytes, 'x']), json: make('{pas json'),
    version: mod(h => h.v = 2), taille: mod(h => h.sounds[0].size = -1), geant: mod(h => h.sounds[0].size = 1e12),
    genre: mod(h => h.sounds[0].kind = 'x'), id: mod(h => h.sounds[0].id = '../a'), doublon: mod(h => h.sounds[1].id = h.sounds[0].id),
    liste: mod(h => h.sounds = []), nul: make('null'), illisible: make(head, junk)
  };
  out.corrupt = {};
  for (const k in cases) out.corrupt[k] = await err(L.importPack(cases[k]));
  out.afterCorrupt = (await L.list()).length;
  return out;
}

function check(r, label, persistent) {
  console.log('--- ' + label);
  ok(r.persistent === persistent, 'stockage persistant : ' + r.persistent);
  ok(JSON.stringify(r.meta) === JSON.stringify([['la', 'tone', 57, 2], ['clic', 'hit', 60, .25], ['bruit', 'loop', 60, 3]]), 'analyse ' + JSON.stringify(r.meta));
  ok(r.events === 3, 'évènements');
  ok(/illisible/.test(r.unreadable) && /30 Mo/.test(r.big) && /vide/.test(r.empty), 'refus : ' + [r.unreadable, r.big, r.empty].join(' | '));
  ok(r.again > 1000 && r.updated.join() === 'La 220,45,90', 'lecture et mise à jour');
  ok(r.afterRemove === 1 && r.back.length === 2 && r.back.every(b => b[0]) && r.back[0][2] === 45 && r.noDup === 3 && r.identical, 'aller-retour du paquet ' + JSON.stringify(r.back));
  const bad = Object.entries(r.corrupt).filter(([, m]) => !m || !/invalide|illisible/.test(m));
  ok(!bad.length && r.afterCorrupt === 1, Object.keys(r.corrupt).length + ' paquets abîmés refusés ' + JSON.stringify(bad));
}

(async () => {
  const env = await start();
  const run = async (label, persistent, init) => {
    const p = await env.page();
    if (init) await p.addInitScript(init);
    await p.goto(env.base + 'harness.html');
    check(await p.evaluate(scenario), label, persistent);
    ok(!p.errors.length, 'aucune erreur de page ' + p.errors.join(' ; '));
    return p;
  };
  const p = await run('IndexedDB', true);
  await p.reload();
  ok((await p.evaluate(() => Zik.library.list())).length === 1, 'les sons restent après rechargement');
  await run('IndexedDB qui lève une erreur', false, () => { indexedDB.open = () => { throw new DOMException('interdit', 'SecurityError'); }; });
  await run('accès à indexedDB interdit', false, () => { Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('interdit', 'SecurityError'); } }); });
  await env.close();
  process.exit(failures() ? 1 : 0);
})();
