/* Morceau long : 16 motifs, frise, automation, métronome, pistes séparées, boucle exacte, anciens projets.
   node tests/R-song.js [filtre]   (captures : /tmp/R-*.png) */
const fs = require('fs'), path = require('path');
const R = require('./R-common');
const JSZip = require('/opt/node-tools/node_modules/jszip');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const filter = process.argv[2];
const section = async (name, fn) => { if (!filter || name.includes(filter)) { console.log('-- ' + name); await fn(); } };
const fixture = fs.readFileSync(path.join(R.FIX, 'R-v1.json'), 'utf8');
const db = x => Math.round(10 * x) / 10;
const rms = (d, a, b) => { let e = 0; for (let i = a; i < b; i++) e += d[i] * d[i]; return 10 * Math.log10(e / (b - a) + 1e-20); };
const SR = 44100;

/* ---------- sans navigateur : modèle ---------- */
function model() {
  globalThis.window = globalThis;
  for (const f of ['state', 'generator', 'code', 'export']) require('../app/js/' + f + '.js');
  const { state: S, song: So, generator: G, code: C } = globalThis.Zik;
  console.log('-- modèle');
  const old = S.parse(fixture);
  check(old.patterns.length === 4 && JSON.stringify(old.chain) === '[0,1,2,0]' && JSON.stringify(old.auto) === '{}', 'ancien projet : 4 motifs, même ordre, pas de courbe');
  const raw = JSON.parse(fixture);
  const kept = JSON.parse(S.serialize(old));
  delete kept.auto;
  check(require('util').isDeepStrictEqual(kept, raw), 'ancien projet : rien n’est changé à la relecture');

  const p = S.parse(fixture);
  while (p.patterns.length < 16) So.addPattern(p, p.patterns.length % 4);
  p.patterns[15].name = 'Final';
  p.chain = Array.from({ length: 256 }, (_, i) => i % 16);
  p.auto = { dj: [[0, 0], [8.5, 0.5]], 'lead.vol': [[4, 1], [2, 0]] };
  check(So.addPattern(p, 0) === -1, 'seize motifs au plus');
  const q = S.parse(S.serialize(p));
  check(q.patterns.length === 16 && q.chain.length === 256 && q.patterns[15].name === 'Final' && S.serialize(q) === S.serialize(S.parse(S.serialize(q))), '16 motifs et 256 blocs : aller-retour');
  check(q.auto['lead.vol'][0][0] === 2 && q.auto.dj.length === 2, 'courbes triées et gardées');
  const bad = S.parse(JSON.stringify(Object.assign(JSON.parse(fixture), { chain: [0, 7, 15, -1], auto: { dj: [[-3, 9], ['a', 1], [2]], evil: [[0, 0]], __proto__x: 1 } })));
  check(JSON.stringify(bad.chain) === '[0]' && JSON.stringify(bad.auto) === '{"dj":[[0,1]]}', 'valeurs hors bornes écartées');
  So.removePattern(q, 1);
  check(q.patterns.length === 15 && q.chain.length === 240 && Math.max(...q.chain) === 14 && q.chain[1] === 1, 'motif supprimé : indices recalés');
  const four = S.blank();
  check(So.removePattern(four, 0) === false && four.patterns.length === 4, 'jamais moins de quatre motifs');
  const g = G.generate(q, { style: 'house', seed: 3, parts: ['lead'], slot: 9 });
  check(JSON.stringify(g.patterns[9].lead) !== JSON.stringify(q.patterns[9].lead) && g.patterns.length === 15, 'générateur : relance du motif J');
  const h = G.generate(q, { style: 'techno', seed: 3, newStyle: true });
  check(h.patterns.length === 15 && JSON.stringify(h.patterns[9]) === JSON.stringify(q.patterns[9]), 'nouveau style : seuls A à D sont réécrits');
  check(C.compile('kick x...x...x...x...', q, 12).project.patterns[12].drums.kick[0] > 0, 'code : écrit dans le motif M');
  So.riser(old, 4, 8); So.fadeOut(old, 8, 12);
  check(So.valueAt(old.auto.dj, 6) === 0.375 && So.valueAt(old.auto.dj, 2) === 0 && So.valueAt(old.auto.dj, 8) === 0, 'montée de filtre', old.auto.dj);
  check(So.valueAt(old.auto.vol, 10) < 0.5 && So.valueAt(old.auto.vol, 0) === 0.8, 'fondu de sortie', old.auto.vol);
  curves(S, So, G);
  return { S, So };
}

/* les courbes suivent les blocs : chaque bloc conservé doit sonner comme avant */
function curves(S, So, G) {
  console.log('-- courbes et blocs');
  const make = () => {
    const p = S.blank();
    p.patterns[0].bars = 1; p.patterns[1].bars = 2; p.patterns[2].bars = 4; p.patterns[3].bars = 1;
    p.chain = [0, 1, 2, 3];                                  // mesures 0, 1, 3, 7, 8
    p.auto = { dj: [[0.5, -0.2], [1, 0.1], [1, 0.6], [2.25, -0.5], [5, 0.3], [7, 0.3], [7, 0], [7.5, 0.9]], 'lead.vol': [[2, 0.2], [6, 1]] };
    return p;
  };
  /* valeurs d'un bloc, en positions relatives (les sauts restent hors des points échantillonnés) */
  const sample = (p, i) => {
    const s = So.barStarts(p), out = {};
    for (const k in p.auto) out[k] = Array.from({ length: 64 }, (_, n) => So.valueAt(p.auto[k], s[i] + (n + 0.37) / 64 * (s[i + 1] - s[i])));
    return out;
  };
  const near = (a, b) => Object.keys(a).every(k => a[k].every((v, n) => Math.abs(v - b[k][n]) < 2e-3));
  /* joue une opération et compare chaque bloc à son origine (ou à la console pour un bloc neuf) */
  const run = (label, p, chain, from) => {
    const before = p.chain.map((_, i) => sample(p, i)), q = structuredClone(p);
    So.setChain(q, chain, from);
    const flat = Object.fromEntries(Object.keys(p.auto).map(k => [k, Array(64).fill(So.TARGETS[k].mixer(p))]));
    check(from.every((f, i) => near(f == null ? flat : before[f], sample(q, i))), 'courbes : ' + label, q.auto['lead.vol']);
    return q;
  };
  const p = make();
  run('déplacer', p, [2, 0, 1, 3], [2, 0, 1, 3]);
  run('dupliquer et répéter', p, [0, 1, 2, 1, 2, 1, 2, 3], [0, 1, 2, 1, 2, 1, 2, 3]);
  run('retirer', p, [0, 3], [0, 3]);
  run('insérer un bloc neuf', p, [0, 1, 1, 2, 3], [0, 1, null, 2, 3]);
  run('ajouter à la fin', p, [0, 1, 2, 3, 2], [0, 1, 2, 3, null]);
  let m = structuredClone(p);
  for (let i = 0; i < 40; i++) { So.setChain(m, [m.chain[3], ...m.chain.slice(0, 3)], [3, 0, 1, 2]); }
  check(m.auto.dj.length <= p.auto.dj.length + 2 && m.auto['lead.vol'].length <= 6 && [0, 1, 2, 3].every(i => near(sample(p, i), sample(m, i))), 'quarante déplacements : pas de points accumulés', [m.auto.dj.length, m.auto['lead.vol']]);
  const ramp = make(); ramp.auto = { vol: [[0, 0], [8, 1]] };
  So.setChain(ramp, [1, 0, 2, 3], [1, 0, 2, 3]); So.setChain(ramp, [0, 1, 2, 3], [1, 0, 2, 3]);
  check(JSON.stringify(ramp.auto.vol) === '[[0,0],[8,1]]', 'aller et retour : la rampe revient telle quelle', ramp.auto.vol);
  const none = make(); none.auto = {};
  So.setChain(none, [1, 0], [1, 0]);
  check(JSON.stringify(none.auto) === '{}', 'sans courbe, rien n’est créé');
  const flat = make(); flat.auto = { vol: [[0, flat.master.vol], [8, flat.master.vol]] };
  So.setChain(flat, [3, 2], [3, 2]);
  check(flat.auto.vol && flat.auto.vol.length === 1, 'courbe plate à la valeur console : elle reste', flat.auto);

  /* longueur d'un motif, par l'historique : une seule annulation */
  const h = S.history(make()), start = S.serialize(h.get());
  const q = h.get(), before = q.chain.map((_, i) => sample(q, i));
  h.commit('longueur', x => { x.patterns[1].bars = 4; });
  check(So.barStarts(h.get()).join() === '0,1,5,9,10' && before.every((b, i) => near(b, sample(h.get(), i))), 'motif allongé : la portion s’étire, la suite se recale', h.get().auto.dj);
  h.undo();
  check(S.serialize(h.get()) === start, 'longueur : une annulation rend motif et courbes');
  h.commit('longueur', x => { x.patterns[2].bars = 1; });
  check(before.every((b, i) => near(b, sample(h.get(), i))), 'motif raccourci : la portion se comprime');

  const r = make(), rb = r.chain.map((_, i) => sample(r, i));
  So.addPattern(r, 0);
  So.removePattern(r, 1);
  check(r.chain.join() === '0,1,2' && [0, 2, 3].every((f, i) => near(rb[f], sample(r, i))), 'motif supprimé : ses portions disparaissent', r.auto.dj);

  const big = make(); big.auto = { vol: Array.from({ length: 512 }, (_, i) => [i / 512 * 8, i % 2]) };
  check(So.planChain(big, [0, 1, 2, 3, 2], [0, 1, 2, 3, 2]).over, 'plus de 512 points : signalé');
  const g = G.generate(make(), { style: 'techno', seed: 3, newStyle: true });
  check(JSON.stringify(g.auto) === JSON.stringify(S.normalize(make()).auto), 'nouveau style : courbes inchangées, aux mêmes mesures');
}

(async () => {
  const { S, So } = model();
  const o = await R.open();
  const page = o.page;
  const P = fn => page.evaluate(`(() => { const p = Zik.app.history.get(); return ${fn}; })()`);

  await section('anciens projets', async () => {
    const a = await R.render(page, fixture, { mode: 'song', sampleRate: SR, tail: 0.5 });
    const res = R.residual(R.load('R-v1.pcm.gz'), R.shrink(a));
    check(res < -60, 'ancien projet : même son qu’avant (écart en dB)', db(res));
    const named = await page.evaluate(text => { Zik.state.saveAs('v1', Zik.state.parse(text)); const i = Zik.state.listSaved().find(x => x.name === 'v1'); return Zik.state.serialize(Zik.state.openSaved(i.id)); }, fixture);
    const b = await R.render(page, named, { mode: 'song', sampleRate: SR, tail: 0.5 });
    check(R.residual(a[0], b[0]) < -60, 'projet enregistré sous un nom : même son', db(R.residual(a[0], b[0])));
  });

  /* morceau d'essai : quatre mesures, un motif d'une mesure régulier */
  const base = () => {
    const p = S.blank();
    p.bpm = 120; p.swing = 0; p.chain = [0, 0, 0, 0]; p.master.vol = 0.45; p.master.glue = 0; p.master.drive = 0;
    const a = p.patterns[0]; a.bars = 1;
    for (let s = 0; s < 16; s++) { a.drums.chh[s] = 0.7; if (s % 4 === 0) a.drums.kick[s] = 0.9; a.bass[s] = { n: 40, v: 0.8, len: 1 }; }
    return p;
  };
  const BAR = 2 * SR;
  const render = (p, opts) => R.render(page, JSON.stringify(p), Object.assign({ mode: 'song', sampleRate: SR, tail: 0.2 }, opts));
  /* énergie d'une bande : filtres à un pôle, assez pour comparer deux rendus */
  const band = (d, f, high) => { const k = 1 - Math.exp(-2 * Math.PI * f / SR); let l = 0, l2 = 0; return Float32Array.from(d, x => { if (high) { l += k * (x - l); const y = x - l; l2 += k * (y - l2); return y - l2; } l += k * (x - l); l2 += k * (l - l2); return l2; }); };

  await section('automation', async () => {
    const dry = await render(base());
    const p = base(); p.auto = { vol: [[0, 0.45], [4, 0]] };
    const w = await render(p);
    /* attendu : le rendu sans courbe multiplié, échantillon par échantillon, par le gain de la courbe */
    const want = dry[0].map((x, i) => x * Math.pow(Math.max(0, 1 - i / (4 * BAR)), 2));
    const res = R.residual(want, w[0]);
    const got = [0, 1, 2, 3].map(bar => db(rms(w[0], bar * BAR, (bar + 1) * BAR) - rms(dry[0], bar * BAR, (bar + 1) * BAR)));
    check(res < -28, 'fondu de volume : écart au gain attendu (dB), puis niveau par mesure', [db(res), got]);
    const dj = base(); dj.auto = { dj: [[0, 0], [4, 0.8]] };
    const d = await render(dj);
    const low = [0, 3].map(bar => db(rms(band(d[0], 150), bar * BAR, (bar + 1) * BAR) - rms(band(dry[0], 150), bar * BAR, (bar + 1) * BAR)));
    check(low[0] > -12 && low[1] < -20, 'filtre DJ : le grave disparaît (dB, mesures 1 et 4)', low);
    const cut = base(); cut.auto = { 'drums.cut': [[0, 0.2], [4, 1]] };
    const c = await render(cut);
    const hi = [0, 3].map(bar => db(rms(band(c[0], 7000, true), bar * BAR, (bar + 1) * BAR) - rms(band(dry[0], 7000, true), bar * BAR, (bar + 1) * BAR)));
    check(hi[0] < -12 && hi[1] > -4, 'filtre de batterie : l’aigu revient (dB)', hi);
    const tv = base(); tv.auto = { 'drums.vol': [[0, 0], [2, 0]], 'bass.vol': [[2, 0]] };
    const s = await render(tv);
    check(rms(s[0], BAR / 4, BAR) < rms(dry[0], BAR / 4, BAR) - 40, 'volumes de piste à zéro : silence');
    const pat = await render(p, { mode: 'pattern' });
    const patDry = await render(base(), { mode: 'pattern' });
    check(R.residual(patDry[0], pat[0]) < -60, 'en mode Motif, les courbes sont ignorées');
    let step = 0;
    for (let i = 1; i < w[0].length; i++) step = Math.max(step, Math.abs(w[0][i] - w[0][i - 1]) - 0);
    let dryStep = 0;
    for (let i = 1; i < dry[0].length; i++) dryStep = Math.max(dryStep, Math.abs(dry[0][i] - dry[0][i - 1]));
    check(step <= dryStep * 1.05, 'pas de saut audible ajouté par les rampes', [step, dryStep].map(x => Math.round(x * 1000) / 1000));
  });

  await section('direct', async () => {
    const p = base();
    p.auto = { vol: [[0, 0.45], [2, 0.15], [4, 0.45]], dj: [[0, 0], [4, 0.6]], 'bass.cut': [[0, 0.3], [4, 1]] };
    const off = await render(p, { tail: 0 });
    const live = await page.evaluate(async text => {
      const e = new Zik.Engine(); await e.init();
      const p = Zik.state.parse(text); await e.loadFor(p); e.setProject(p);
      await new Promise(r => setTimeout(r, 500));
      const ctx = e.ctx, sp = ctx.createScriptProcessor(4096, 2, 2), got = [];
      sp.onaudioprocess = ev => got.push(ev.inputBuffer.getChannelData(0).slice());
      e.graph.master.connect(sp); sp.connect(ctx.destination);
      e.play({ mode: 'song' });
      await new Promise(r => setTimeout(r, 7900));
      const during = e.graph.djHP.frequency.value;
      e.stop();
      await new Promise(r => setTimeout(r, 600));
      const after = { hp: e.graph.djHP.frequency.value, level: e.graph.master.parameters.get('level').value, cut: e.graph.strip.bass.cut.frequency.value, auto: e.graph.auto.size };
      sp.disconnect();
      const out = []; for (const b of got) for (let i = 0; i < b.length; i++) out.push(b[i]);
      await e.dispose();
      return { out, during, after };
    }, JSON.stringify(p));
    check(live.during > 100, 'en direct, le filtre suit la courbe (Hz à 7,9 s)', Math.round(live.during));
    check(live.after.auto === 0 && live.after.level === -1 && Math.abs(live.after.hp - 10) < 1 && live.after.cut > 20000, 'à l’arrêt, retour à la console', live.after);
    /* calage sur la première attaque puis comparaison de l'énergie par quart de seconde */
    const first = d => d.findIndex(x => Math.abs(x) > 0.02);
    const a = first(off[0]), b = first(live.out), w = SR / 4, diffs = [];
    for (let k = 0; k < 28; k++) diffs.push(Math.abs(rms(off[0], a + k * w, a + (k + 1) * w) - rms(live.out, b + k * w, b + (k + 1) * w)));
    check(Math.max(...diffs) < 1.5, 'direct et export : écart maximal d’énergie par quart de seconde (dB)', db(Math.max(...diffs)));
  });

  await section('pistes', async () => {
    const p = S.parse(fixture);
    p.auto = { vol: [[0, 0.8], [3, 0.2]], dj: [[0, -0.4], [3, 0.2]], 'lead.cut': [[0, 0.4], [3, 1]] };
    const r = await page.evaluate(async text => {
      const e = new Zik.Engine(), p = Zik.state.parse(text);
      const res = {};
      for (const voices of [false, true]) {
        const s = await Zik.export.stems(e, p, { mode: 'song', voices, tail: 1 });
        const mix = await e.render(p, { mode: 'song', tail: 1, stem: {} });
        const n = mix.length, out = [];
        for (let c = 0; c < 2; c++) {
          const sum = new Float32Array(n);
          for (const st of s.stems) { const d = st.buffer.getChannelData(c); for (let i = 0; i < n; i++) sum[i] += d[i] / s.gain; }
          const m = mix.getChannelData(c);
          let er = 0, sg = 0; for (let i = 0; i < n; i++) { er += (sum[i] - m[i]) ** 2; sg += m[i] ** 2; }
          out.push(10 * Math.log10(er / sg + 1e-20));
        }
        res[voices] = { names: s.stems.map(x => x.name), lengths: [...new Set(s.stems.map(x => x.buffer.length))], n, residual: Math.max(...out), gain: s.gain,
          peak: Math.max(...s.stems.map(x => Zik.export.peakOf([x.buffer.getChannelData(0), x.buffer.getChannelData(1)]))) };
      }
      return res;
    }, JSON.stringify(p));
    for (const k of ['false', 'true']) {
      const x = r[k];
      check(x.lengths.length === 1 && x.lengths[0] === x.n && x.peak <= 0.8911, 'même longueur, crête sous -1 dBFS', [x.names, x.n, db(20 * Math.log10(x.peak)), 'gain ' + db(20 * Math.log10(x.gain))]);
      check(x.residual < (k === 'true' ? -8 : -30), 'somme des pistes' + (k === 'true' ? ' (une par voix)' : '') + ' contre le mixage sans traitement (dB)', db(x.residual));
    }
  });

  await section('métronome', async () => {
    const p = base();
    const r = await page.evaluate(async text => {
      const p = Zik.state.parse(text), e = new Zik.Engine();
      const a = await e.render(p, { mode: 'song', tail: 0.2 });
      e.metronome.on = true; e.metronome.vol = 1;
      const b = await e.render(p, { mode: 'song', tail: 0.2 });
      let diff = 0; for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs(a.getChannelData(0)[i] - b.getChannelData(0)[i]));
      await e.init(); await e.loadFor(p); e.setProject(p);
      const clicks = [], real = e._click.bind(e);
      e._click = (t, accent) => { clicks.push([t, accent]); real(t, accent); };
      const steps = []; e.onTransport(ev => { if (ev.type === 'step') steps.push(ev.time); });
      const t0 = e.ctx.currentTime;
      e.play({ mode: 'pattern', slot: 0, countIn: true });
      const wait = e.countingIn();
      await new Promise(res => setTimeout(res, 4300));
      e.stop();
      await e.dispose();
      return { diff, wait, first: steps[0] - t0, accents: clicks.slice(0, 9).map(c => c[1] ? 1 : 0).join(''), gaps: clicks.slice(1, 8).map((c, i) => Math.round((c[0] - clicks[i][0]) * 1000)) };
    }, JSON.stringify(p));
    check(r.diff < 1e-4, 'métronome absent de l’export (écart maximal)', r.diff);
    check(Math.abs(r.wait - 2.06) < 0.05 && Math.abs(r.first - 2.06) < 0.05, 'décompte d’une mesure avant le premier pas (s)', [r.wait, r.first]);
    check(r.accents.startsWith('10001000') && r.gaps.every(g => Math.abs(g - 500) < 2), 'un battement par temps, accent sur le premier', [r.accents, r.gaps]);
  });

  await section('interface', async () => {
    const n = () => P('p.chain.length');
    const blocks = '.arr-block';
    await P('Zik.app.history.commit("essai", q => { q.chain = [0, 1, 2]; })');
    check(await page.locator(blocks).count() === 3, 'trois blocs affichés');
    const widths = await page.locator(blocks).evaluateAll(l => l.map(e => e.offsetWidth / Zik.app.history.get().patterns[+e.dataset.p].bars));
    check(Math.max(...widths) - Math.min(...widths) < 1, 'largeur proportionnelle aux mesures');
    await page.click('#patadd'); await page.click('#patdup');
    check(await P('p.patterns.length') === 6 && await page.locator('#view-groovebox .slot').count() === 6, 'motifs ajoutés et dupliqués');
    await page.click('#patmore'); await page.click('#patname'); await page.fill('#patnametext', 'Refrain'); await page.click('#patnameok');
    check(await P('p.patterns[5].name') === 'Refrain', 'motif nommé');
    await page.click(blocks + ' >> nth=1');
    await page.click('#view-groovebox .slot >> nth=5');
    await page.click('#arrinsert');
    check(await P('p.chain.join()') === '0,5,1,2', 'insérer un motif à une position', await P('p.chain.join()'));
    await page.click('#addchain');
    check(await P('p.chain.join()') === '0,5,1,2,5', 'ajouter à la fin');
    await page.click(blocks + ' >> nth=0'); await page.click(blocks + ' >> nth=1', { modifiers: ['Shift'] });
    await page.click('#arrdup');
    check(await P('p.chain.join()') === '0,5,0,5,1,2,5', 'dupliquer une sélection');
    await page.fill('#arrtimes', '3'); await page.click('#arrrep');
    check(await P('p.chain.join()') === '0,5,0,5,0,5,0,5,1,2,5', 'répéter', await P('p.chain.join()'));
    await page.click('#arrdel');
    check(await n() === 7, 'retirer la sélection', await P('p.chain.join()'));
    await page.click('#undo');
    check(await n() === 11, 'annuler');
    await page.click('#undo'); await page.click('#undo'); await page.click('#undo'); await page.click('#undo');
    check(await P('p.chain.join()') === '0,1,2', 'annuler jusqu’au départ', await P('p.chain.join()'));
    await page.locator(blocks).nth(2).dragTo(page.locator(blocks).nth(0), { targetPosition: { x: 4, y: 10 } });
    check(await P('p.chain.join()') === '2,0,1', 'glisser pour réordonner', await P('p.chain.join()'));
    await page.locator(blocks).nth(0).focus(); await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Alt+ArrowRight');
    check(await P('p.chain.join()') === '2,1,0', 'clavier : déplacer un bloc', await P('p.chain.join()'));
    await page.keyboard.press('Control+d'); await page.keyboard.press('Delete');
    check(await P('p.chain.join()') === '2,1,0', 'clavier : dupliquer puis retirer', await P('p.chain.join()'));
    await page.click('#view-groovebox .slot >> nth=1');
    await page.click('#patadd');
    await P('Zik.app.history.commit("essai", q => { q.chain = [0, 6, 1, 6]; })');
    await page.click('#patmore'); await page.click('#patdel');
    check(await page.locator('dialog').count() === 1, 'supprimer un motif utilisé demande confirmation');
    await page.click('dialog button:text-is("Supprimer")');
    await page.waitForFunction(() => Zik.app.history.get().patterns.length === 6, null, { timeout: 3000 }).catch(() => {});
    check(await P('p.patterns.length') === 6 && await P('p.chain.join()') === '0,1', 'indices du morceau recalés', await P('[p.patterns.length, p.chain]'));
    for (let i = 6; i < 16; i++) await page.click('#patadd');
    check(await P('p.patterns.length') === 16 && await page.locator('#patadd').isDisabled(), 'seize motifs, bouton grisé');
    await page.click('#arrclear');
    check(await n() === 1, 'vider le morceau');
    await P('Zik.app.history.commit("essai", q => { q.chain = Array(255).fill(0); })');
    await page.click('#addchain'); await page.click('#addchain');
    check(await n() === 256, 'limite de 256 blocs');
    await P('Zik.app.history.commit("essai", q => { q.chain = [0, 1, 2, 3, 0, 1]; })');

    /* courbes */
    await page.click('#autotoggle');
    await page.selectOption('#autopick', 'vol');
    const lane = page.locator('.arr-lane[data-key="vol"]');
    const box = await lane.boundingBox();
    await page.mouse.click(box.x + 100, box.y + 30);
    check((await P('(p.auto.vol || []).length')) === 1, 'un clic ajoute un point');
    await page.mouse.click(box.x + 400, box.y + 45);
    const pt = lane.locator('.pt').nth(1), b = await pt.boundingBox();
    await page.mouse.move(b.x + 5, b.y + 5); await page.mouse.down(); await page.mouse.move(b.x + 80, b.y - 20, { steps: 6 }); await page.mouse.up();
    const moved = await P('p.auto.vol');
    check(moved.length === 2 && moved[1][0] > 4 && moved[1][1] > 0.4, 'glisser un point', moved);
    await page.waitForTimeout(500);
    await lane.locator('.pt').nth(1).focus(); await page.keyboard.press('ArrowDown');
    check((await P('p.auto.vol[1][1]')) < moved[1][1], 'flèches : régler un point');
    await page.keyboard.press('Delete');
    check((await P('p.auto.vol.length')) === 1, 'Suppr retire le point');
    await page.click('#undo');
    check((await P('p.auto.vol.length')) === 2, 'annuler rend le point');
    await page.waitForTimeout(500);
    await lane.locator('.pt').first().dblclick();
    check((await P('p.auto.vol.length')) === 1, 'double-clic retire un point');
    await page.click(blocks + ' >> nth=2'); await page.click(blocks + ' >> nth=3', { modifiers: ['Shift'] });
    await page.click('#riser'); await page.click('#fadeout');
    check(await P('p.auto.dj.length >= 3 && p.auto.vol.length >= 3'), 'montée et fondu sur la sélection', await P('p.auto.dj'));
    await page.waitForTimeout(3200);
    await page.screenshot({ path: '/tmp/R-frise.png' });

    /* les courbes suivent les blocs, dans la même annulation */
    const state = () => P('JSON.stringify([p.chain, p.auto])');
    await P('Zik.app.history.commit("essai courbes", q => { q.auto.vol = [[0, 0.2], [2, 1]]; })');
    const avant = await state();
    await page.click(blocks + ' >> nth=0'); await page.click('#arrdup');
    check(await P('[0, 1, 1.5].every((x, i) => Math.abs(Zik.song.valueAt(p.auto.vol, Zik.song.barStarts(p)[1] + x) - Zik.song.valueAt(p.auto.vol, x)) < 1e-3)'), 'dupliquer dans la frise copie la courbe', await P('p.auto.vol'));
    await page.click('#undo');
    check(await state() === avant, 'une seule annulation rend blocs et courbes');

    /* lecture depuis une mesure, tête de lecture */
    await page.click('.arr-ruler button >> nth=8');
    await page.waitForFunction(() => Zik.app.engine.playing);
    await page.waitForTimeout(700);
    const pos = await page.evaluate(() => Zik.app.engine.position());
    check(pos.chainIndex === 2 && await P('1') === 1, 'clic sur la mesure 9 : lecture du troisième bloc', pos);
    check(await page.locator('.arr-head').isVisible() && await page.locator('.arr-block.playing').count() === 1, 'tête de lecture visible');
    await page.screenshot({ path: '/tmp/R-lecture.png' });
    await page.click('#play');

    /* décompte : rien ne s'enregistre avant le premier temps */
    await page.click('[data-mode="pattern"]');
    await page.click('#view-groovebox .slot >> nth=10');
    await page.click('#metromore');
    await page.screenshot({ path: '/tmp/R-metro.png' });
    await page.click('#metromore');
    await page.check('#takeloop');
    await page.click('#rec');
    await page.waitForTimeout(300);
    check(await page.evaluate(() => Zik.app.engine.countingIn() > 1), 'Enregistrer démarre avec le décompte');
    const kbd = page.locator('.kbd button').first();
    await kbd.dispatchEvent('keydown', { key: 'Enter' }); await kbd.dispatchEvent('keyup', { key: 'Enter' });
    check(await P('p.patterns[10].bass.every(x => !x)'), 'une note jouée pendant le décompte n’est pas écrite');
    await page.waitForTimeout(2600);
    await kbd.dispatchEvent('keydown', { key: 'Enter' }); await page.waitForTimeout(100); await kbd.dispatchEvent('keyup', { key: 'Enter' });
    check(await P('p.patterns[10].bass.some(x => x)'), 'après le décompte, elle l’est');
    await page.click('#rec'); await page.click('#takekeep');
    await page.uncheck('#takeloop');

    /* export : boucle exacte et pistes séparées */
    await page.click('#view-groovebox .slot >> nth=0');
    await page.click('#export'); await page.check('#exppat');
    await page.fill('#loops', '1'); await page.dispatchEvent('#loops', 'change');
    await page.check('#expexact');
    const bytes = async id => { const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click(id)]); return { name: dl.suggestedFilename(), data: fs.readFileSync(await dl.path()) }; };
    const wav = await bytes('#expwav');
    const want = await P('Math.round(p.patterns[0].bars * 16 * (60 / p.bpm / 4) * 44100)');
    check((wav.data.length - 44) / 6 === want, 'boucle exacte à l’échantillon près', [(wav.data.length - 44) / 6, want]);
    const zip = await bytes('#expstems');
    const z = await JSZip.loadAsync(zip.data, { checkCRC32: true });
    const names = Object.keys(z.files), sizes = [];
    for (const f of names) sizes.push((await z.files[f].async('nodebuffer')).length);
    check(/pistes\.zip$/.test(zip.name) && names.length >= 3 && new Set(sizes).size === 1 && (sizes[0] - 44) / 6 === want, 'un .zip de pistes de même longueur', [zip.name, names, sizes[0]]);
    await page.locator('#expstems').scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/R-export.png' });
    await page.click('#expdlg .dlg-head .btn');
    for (const tab of ['partition', 'decoupe', 'code']) {
      await page.click('#view-groovebox .slot >> nth=0').catch(() => {});
      await page.click('#tabbtn-groovebox'); await page.click('#view-groovebox .slot >> nth=13');
      await page.click('#tabbtn-' + tab); await page.waitForTimeout(700);
      if (tab === 'partition') { await page.click('text=Quatre motifs'); await page.waitForTimeout(700); check((await page.locator('.sc-slot').allTextContents()).join() === 'Motif M,Motif N,Motif O,Motif P', 'partition : la série M à P', await page.locator('.sc-slot').allTextContents()); }
      await page.screenshot({ path: '/tmp/R-' + tab + '.png' });
    }
    check(await page.locator('#view-code').textContent().then(t => t.includes('Motif N')), 'code : motif N');
  });

  check(!o.errors.length, 'aucune erreur dans la page', o.errors);
  await o.close();
  console.log(fails ? fails + ' échec(s)' : 'tout passe');
  process.exit(fails ? 1 : 0);
})();
