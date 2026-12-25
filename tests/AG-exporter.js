/* Bouton « Exporter » de l'en-tête, portée motif ou morceau, et « Créer » et « Nouveau morceau » de la barre Motif
   (motif affiché seulement ; nouveau morceau, travail rangé dans les projets).  node tests/AG-exporter.js */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..', 'app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.woff2': 'font/woff2' };

let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };

(async () => {
  const server = http.createServer((q, r) => {
    const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
    fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(e ? '' : d); });
  });
  await new Promise(ok => server.listen(0, ok));
  const browser = await chromium.launch();
  const errors = [];
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://localhost:' + server.address().port + '/');
  await page.waitForSelector('#export');
  if (await page.locator('#introclose').count()) await page.click('#introclose');
  const P = x => page.evaluate('(() => { const p = Zik.app.history.get(); return ' + x + '; })()');
  const close = () => page.click('#expdlg .dlg-head .btn');

  check(await page.evaluate(() => document.querySelector('#top').offsetHeight < 60), 'en-tête sur une ligne à 1280');
  check(!await page.locator('#view-groovebox [aria-label="Export"]').count(), 'plus de panneau Exporter dans la page');

  /* portée */
  await page.click('#export');
  check(await page.isChecked('#expsong'), 'plusieurs motifs : morceau entier proposé');
  check(/^Motif A, /.test(await page.textContent('#exppattxt')) && /^Morceau entier, \d/.test(await page.textContent('#expsongtxt')), 'les deux portées avec leur durée');
  check(await page.isDisabled('#loops'), 'boucles sans objet pour le morceau');
  for (const id of ['#expwav', '#expmp3', '#expkbps', '#expmidi', '#expjson', '#expshare', '#expstems', '#stemvoices', '#expexact', '#resample']) check(await page.locator('#expdlg ' + id).count() === 1, 'dans la fenêtre : ' + id);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#expjson')]);
  check(dl.suggestedFilename().endsWith('.json') && /Fichier prêt/.test(await page.textContent('#expmsg')), 'projet .json, message dans la fenêtre');
  await close();
  await page.evaluate(() => Zik.app.history.commit('test', p => { p.chain = [0, 0]; }));
  await page.click('#export');
  check(await page.isChecked('#exppat'), 'un seul motif : motif proposé');
  await close();
  await page.click('[data-mode=song]'); await page.click('#export');
  check(await page.isChecked('#expsong'), 'mode Morceau : morceau entier');
  await close(); await page.click('[data-mode=pattern]');

  /* créer dans ce style : le motif affiché seulement */
  const rest = 'JSON.stringify([p.bpm, p.swing, p.root, p.scale, p.kit, p.sound, p.params, p.mix, p.voices, p.fx, p.master, p.chain, p.auto, p.name, p.patterns.slice(1), p.patterns[0].bars])';
  await page.evaluate(() => Zik.app.history.commit('test', p => { p.bpm = 101; p.patterns[0].bars = 2; p.mix.bass.vol = 0.33; }));
  const before = await P(rest), all = await P('JSON.stringify(p)'), notes = await P('JSON.stringify(p.patterns[0])');
  await page.selectOption('#style', 'trap');
  await page.click('#regen'); await page.waitForTimeout(200);
  check(await P(rest) === before, 'tempo, tonalité, sons, niveaux, effets, autres motifs, morceau, longueur gardés');
  check(await P('JSON.stringify(p.patterns[0])') !== notes && await P('p.style') === 'trap', 'motif affiché réécrit');
  check(/votre tempo est gardé/.test(await page.textContent('#stylenote')), 'tempo du style indiqué');
  await page.click('#undo');
  check(await P('JSON.stringify(p)') === all, 'une seule annulation');

  /* nouveau morceau : confirmation et travail rangé */
  await page.selectOption('#style', 'techno');
  await page.click('#newmore'); await page.click('#newsong');
  await page.click('dialog button:text-is("Annuler")');
  check(await P('JSON.stringify(p)') === all, 'Annuler : rien ne change');
  await page.click('#newmore'); await page.click('#newsong'); await page.click('dialog button:text-is("Nouveau morceau")'); await page.waitForTimeout(200);
  check(await P('p.style') === 'techno' && await P('p.bpm') !== 101, 'nouveau morceau complet');
  const saved = await page.evaluate(() => Zik.state.listSaved().map(x => ({ name: x.name, p: Zik.state.serialize(Object.assign(Zik.state.openSaved(x.id), { name: Zik.app.history.get().name })) })));
  check(saved.length === 1 && /avant un nouveau morceau/.test(saved[0].name) && saved[0].p === await page.evaluate(t => Zik.state.serialize(Zik.state.parse(t)), all), 'travail précédent rangé dans les projets', saved.map(x => x.name));

  /* stockage plein : demander avant */
  await page.evaluate(() => { Zik.state.saveAs = () => { throw new Error('Enregistrement impossible : stockage du navigateur plein ou indisponible.'); }; });
  const now = await P('JSON.stringify(p)');
  await page.click('#newmore'); await page.click('#newsong'); await page.click('dialog button:text-is("Nouveau morceau")');
  await page.click('dialog button:text-is("Annuler")');
  check(await P('JSON.stringify(p)') === now, 'impossible à ranger : demandé, rien ne change');

  /* projet vide : le style en entier */
  await page.evaluate(() => Zik.app.history.commit('test', p => { p.patterns = p.patterns.map(x => Zik.state.emptyPattern(x.bars)); p.bpm = 101; }));
  await page.selectOption('#style', 'house');
  await page.click('#regen'); await page.waitForTimeout(200);
  check(await P('p.bpm') !== 101 && await P('p.patterns[1].drums.kick.some(Boolean)'), 'projet vide : boucle complète');

  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close(); server.close();
  console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
  process.exit(fails ? 1 : 0);
})();
