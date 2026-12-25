/* Importer un fichier MIDI : aller-retour avec l'export, fichiers abîmés. node tests/AR-midi-import.js */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const serve = require('./E-server');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

(async () => {
  const { url, server } = await serve();
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector('.cell[data-v]');
  await page.click('#introclose');
  /* aller-retour : le morceau de départ, sans roulements ni hasard, exporté puis relu */
  const r = await page.evaluate(async () => {
    const p = Zik.state.create(); p.swing = 0;
    for (const x of p.patterns) x.mods = {};
    const bytes = new Uint8Array(await (await Zik.export.midi(p, 'song')).arrayBuffer());
    const got = Zik.midiImport.toProject(bytes, 'essai.mid');
    const flat = (q, f) => q.chain.flatMap(i => Array.from({ length: q.patterns[i].bars * 16 }, (_, s) => f(q.patterns[i], s)));
    const drums = (x, s) => Zik.state.VOICES.filter(v => x.drums[v][s]).join('+');
    const notes = t => (x, s) => x[t][s] ? [].concat(x[t][s].n).slice().sort().join('+') : '';
    const same = f => JSON.stringify(flat(p, f)) === JSON.stringify(flat(got.project, f).slice(0, flat(p, f).length));
    return { bytes: Array.from(bytes), bpm: [p.bpm, got.project.bpm], name: got.project.name, notes: got.notes,
      drums: same(drums), bass: same(notes('bass')), chords: same(notes('chords')), lead: same(notes('lead')), pats: got.project.patterns.length };
  });
  check(r.bpm[0] === r.bpm[1], 'tempo repris', r.bpm);
  check(r.drums, 'batterie identique');
  check(r.bass && r.chords && r.lead, 'basse, accords et mélodie identiques', [r.bass, r.chords, r.lead]);
  check(!r.notes.length, 'aucun avertissement', r.notes);
  const bad = await page.evaluate(bytes => [[1, 2, 3], bytes.slice(0, 40), bytes.slice(0, 14)].map(b => { try { Zik.midiImport.toProject(new Uint8Array(b), 'x.mid'); return 'lu'; } catch (e) { return e.message; } }), r.bytes);
  check(bad.every(m => /MIDI/.test(m)), 'fichiers abîmés refusés avec un message', bad);
  const file = path.join(os.tmpdir(), 'zik-essai.mid');
  fs.writeFileSync(file, Buffer.from(r.bytes));
  await page.evaluate(() => Zik.app.history.commit('test', p => { p.bpm = 99; }));
  await page.setInputFiles('#midifile', file);
  await page.waitForFunction(() => Zik.app.history.get().bpm !== 99);
  check(await page.evaluate(() => Zik.state.listSaved().length) === 1, 'le travail en cours est rangé avant');
  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
