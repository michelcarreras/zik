/* Statistiques de visite : stats.php avec le serveur de PHP et un faux sendmail, dist/ servi avec la CSP du
   .htaccess sous un nom de site inventé (la page ne mesure rien en local). Rien ne sort de la machine.
   python3 tools/pack.py && node tests/Y-stats.js   (demande php-cli) */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn } = require('child_process');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist');
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zik-Y-'));
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const servers = [];
const KEY = 'k'.repeat(64), DEST = 'boite-secrete@exemple.org';
const CSP = fs.readFileSync(path.join(ROOT, 'deploy', '.htaccess'), 'utf8').match(/Content-Security-Policy "(.*)"/)[1];

async function site(name, { php = true, dest = DEST, refus = false } = {}) {
  const dir = path.join(tmp, name), box = path.join(tmp, name + '.mail'), send = path.join(tmp, name + '.sh'), router = path.join(tmp, name + '.php');
  fs.cpSync(DIST, dir, { recursive: true, filter: f => !f.includes(path.sep + 'packs') });
  if (!php) fs.unlinkSync(path.join(dir, 'stats.php'));
  const port = 9300 + servers.length + (process.pid % 200);
  const origin = 'http://zik.test:' + port;
  fs.writeFileSync(path.join(dir, 'contact-config.php'), `<?php return array('destinataire' => '${dest}', 'cle' => '${KEY}', 'origine' => '${origin}');`);
  fs.writeFileSync(send, `#!/bin/sh\n{ cat; echo "FIN"; } >> '${box}'\n${refus ? 'exit 1\n' : ''}`, { mode: 0o755 });
  /* le routeur pose la CSP ; l'essai peut choisir l'adresse du visiteur */
  fs.writeFileSync(router, `<?php
header("Content-Security-Policy: " . base64_decode('${Buffer.from(CSP).toString('base64')}'));
if (isset($_SERVER['HTTP_X_TEST_IP'])) { $_SERVER['REMOTE_ADDR'] = $_SERVER['HTTP_X_TEST_IP']; }
$p = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$f = realpath($_SERVER['DOCUMENT_ROOT'] . ($p === '/' ? '/index.html' : $p));
if (!$f || !is_file($f)) { http_response_code(404); return true; }
if (substr($f, -4) === '.php') { require $f; return true; }
$t = array('html' => 'text/html; charset=utf-8', 'js' => 'text/javascript', 'css' => 'text/css', 'json' => 'application/json', 'woff2' => 'font/woff2');
$e = pathinfo($f, PATHINFO_EXTENSION);
header('Content-Type: ' . (isset($t[$e]) ? $t[$e] : 'application/octet-stream'));
readfile($f);
return true;
`);
  servers.push(spawn('php', ['-d', 'sendmail_path=' + send, '-S', '127.0.0.1:' + port, '-t', dir, router], { stdio: 'ignore' }));
  const s = { dir, origin, port,
    data: () => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'stats-totaux.dat'), 'utf8')); } catch (e) { return { jours: {}, cours: {} }; } },
    put: v => fs.writeFileSync(path.join(dir, 'stats-totaux.dat'), JSON.stringify(v)),
    /* tout ce que le serveur a écrit pour les statistiques */
    files: () => fs.readdirSync(dir).filter(f => /^stats-.*\.dat$/.test(f)).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n'),
    mails: () => (fs.existsSync(box) ? fs.readFileSync(box, 'utf8').split('FIN\n').filter(Boolean).map(m => m.replace(/\r/g, '')) : []) };
  for (let i = 0; i < 50; i++) { await sleep(100); if (await ask(s, { method: 'GET', query: '?etat=1' }).catch(() => null)) break; }
  return s;
}
const answers = [];
function ask(s, { method = 'POST', query = '', fields, origin = s.origin, cookie, ip } = {}) {
  const data = fields ? new URLSearchParams(fields).toString() : '';
  return new Promise((ok, ko) => {
    const headers = method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(data) } : {};
    if (origin) headers.origin = origin;
    if (cookie) headers.cookie = cookie;
    if (ip) headers['x-test-ip'] = ip;
    const r = http.request({ host: '127.0.0.1', port: s.port, path: '/stats.php' + query, method, headers }, res => {
      let text = '';
      res.on('data', d => { text += d; });
      res.on('end', () => { answers.push(text + JSON.stringify(res.headers)); ok({ code: res.statusCode, text, headers: res.headers }); });
    });
    r.on('error', ko);
    r.end(data);
  });
}
const now = () => Math.floor(Date.now() / 1000);
const day = ago => new Date(Date.now() - ago * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
/* [visites, secondes], tous jours confondus */
const sum = s => Object.values(s.data().jours).reduce((a, g) => [a[0] + g[0], a[1] + g[1]], [0, 0]);
const live = s => Object.values(s.data().cours);
const ID = 'a'.repeat(32);

async function beats() {
  const s = await site('battements');
  const beat = (more, opts) => ask(s, Object.assign({ fields: Object.assign({ action: 'battre', id: ID }, more) }, opts));
  let r = await ask(s, { method: 'GET', query: '?etat=1' });
  check(r.code === 200 && /"ok":true/.test(r.text) && !s.files(), 'présence : répond sans rien noter', r.text);
  for (const origin of [null, 'https://ailleurs.example', 'null']) check((await beat({}, { origin })).code === 403, 'battement d’une autre origine refusé : ' + origin);
  check((await beat({ id: 'x' })).code === 400 && (await beat({ 'id[]': ID, id: '' })).code === 400 && !s.files(), 'identifiant mal formé refusé');
  r = await beat({ duree: '999999' }, { ip: '203.0.113.77' });
  check(r.code === 200 && sum(s).join() === '1,0' && live(s).length === 1, 'première visite : une visite, zéro seconde', s.data());
  check(!s.files().includes(ID) && !s.files().includes('203.0.113'), 'ni identifiant ni adresse IP en clair', s.files());
  const back = sec => { const x = s.data(); Object.values(x.cours).forEach(v => { v[1] -= sec; }); s.put(x); };
  back(30); await beat({ duree: '999999' });
  check(Math.abs(sum(s)[1] - 30) <= 1, 'temps calculé par le serveur', s.data());
  back(600); await beat({});
  check(Math.abs(sum(s)[1] - 30) <= 1, 'un long silence ne compte pas', s.data());
  back(10); await beat({ fin: '1' }); back(60); await beat({});
  check(Math.abs(sum(s)[1] - 40) <= 2 && sum(s)[0] === 1, 'après « fin », l’absence ne compte pas', s.data());
  let x = s.data(); Object.values(x.cours)[0][3] = 43195; const before = sum(s)[1]; s.put(x); back(30); await beat({});
  check(sum(s)[1] === before + 5, 'durée bornée à douze heures par visite', [before, sum(s)]);
  back(1900); await beat({ id: 'b'.repeat(32) });
  check(sum(s)[0] === 2 && live(s).length === 1, 'trente minutes de silence : visite oubliée, totaux gardés', s.data());
  s.put({ jours: { [day(800)]: [7, 70], [day(700)]: [3, 30], x: [1, 1] }, cours: { z: 'x' } });
  await beat({});
  check(!s.data().jours[day(800)] && s.data().jours[day(700)] && !s.data().jours.x && live(s).length === 1, '25 mois passés : effacé ; entrées abîmées écartées', s.data());
  s.put({});
  const codes = [];
  for (let i = 0; i < 102; i++) codes.push((await beat({ id: i.toString(16).padStart(32, '0') }, { ip: '2001:db8:1:2::' + (i + 1).toString(16) })).code);
  /* le compteur garde les deux premières visites de 127.0.0.1 et 203.0.113.77 à part */
  check(codes.filter(c => c === 200).length === 100 && sum(s)[0] === 100, 'cent visites par jour et par adresse (bloc /64)', [sum(s), codes.slice(99)]);
  check(!/2001|db8|203\.0|127\.0/.test(s.files()), 'aucune adresse IP dans les fichiers de statistiques');
  const debit = path.join(s.dir, 'stats-debit.dat'), d = JSON.parse(fs.readFileSync(debit, 'utf8'));
  d.jour = day(1); fs.writeFileSync(debit, JSON.stringify(d));
  await beat({ id: 'c'.repeat(32) });
  check(Object.keys(JSON.parse(fs.readFileSync(debit, 'utf8')).n).length === 1, 'compteur anti-abus jeté au changement de jour');
  s.put({ jours: { [day(0)]: [5000, 0] }, cours: Object.fromEntries(Array.from({ length: 5000 }, (_, i) => ['h' + i, [day(0), now(), 1, 0]])) });
  check((await beat({ id: 'd'.repeat(32) })).code === 429 && sum(s)[0] === 5000, 'visites suivies en même temps : 5 000 au plus');
}

async function admin() {
  const s = await site('acces');
  s.put({ jours: { [day(1)]: [1, 75], [day(0)]: [2, 3610], '<script>x</script>': [1, 1] }, cours: {} });
  let r = await ask(s, { method: 'GET' });
  check(r.code === 200 && /Recevoir un lien/.test(r.text) && !/Visites :/.test(r.text), 'sans connexion : un bouton, aucune donnée');
  check(/noindex/.test(r.headers['x-robots-tag']) && /noindex/.test(r.text), 'noindex');
  for (const query of ['?csv=1']) check(!/secondes|Visites :/.test((await ask(s, { method: 'GET', query })).text), 'CSV refusé sans connexion');
  check(!/Visites :/.test((await ask(s, { method: 'GET', cookie: '__Secure-zik-stats=' + '0'.repeat(64) })).text), 'cookie inventé refusé');
  check((await ask(s, { fields: { action: 'lien' }, origin: 'https://ailleurs.example' })).code === 403 && !s.mails().length, 'demande de lien d’une autre origine refusée');

  const replies = [];
  for (let i = 0; i < 5; i++) replies.push(await ask(s, { fields: { action: 'lien' } }));
  check(s.mails().length === 3, 'trois liens par heure au plus', s.mails().length);
  /* les quatre réponses : accepté, limite atteinte, refusé, impossible */
  check(replies.slice(0, 3).every(x => x.code === 200 && /accepté le message à \d\d h \d\d \(heure de Paris\)/.test(x.text) && /15 minutes/.test(x.text) && /indésirables/.test(x.text)), 'envoi accepté : annoncé avec l’heure', replies[0].text);
  check(replies.slice(3).every(x => x.code === 429 && /limite de demandes de lien est atteinte : rien n’est parti\. Réessayez (demain )?vers \d\d h \d\d/.test(x.text)), 'limite atteinte : dite, avec l’heure de reprise', replies[3].text);
  const mail = s.mails()[0], body = Buffer.from(mail.slice(mail.indexOf('\n\n')), 'base64').toString();
  check(new RegExp('^To: ' + DEST + '$', 'm').test(mail), 'lien envoyé à l’adresse configurée');
  const jeton = (body.match(/\?jeton=([0-9a-f]{64})/) || [])[1];
  check(!!jeton && body.includes(s.origin + '/stats.php?jeton='), 'lien construit depuis l’origine fixe', body);
  check(!fs.readFileSync(path.join(s.dir, 'stats-acces.dat'), 'utf8').includes(jeton), 'jeton gardé en empreinte seulement');
  for (let i = 0; i < 2; i++) r = await ask(s, { method: 'GET', query: '?jeton=' + jeton, origin: null });
  check(r.code === 200 && /Me connecter/.test(r.text) && !r.headers['set-cookie'], 'ouvrir le lien ne connecte pas et n’use pas le jeton');
  check((await ask(s, { fields: { action: 'entrer', jeton }, origin: null })).code === 403, 'validation sans origine refusée');
  r = await ask(s, { fields: { action: 'entrer', jeton } });
  const set = String(r.headers['set-cookie']);
  check(r.code === 303 && /__Secure-zik-stats=[0-9a-f]{64}/.test(set) && /secure/i.test(set) && /httponly/i.test(set) && /samesite=strict/i.test(set) && /path=\/stats\.php/i.test(set), 'connexion : cookie Secure HttpOnly SameSite=Strict', set);
  const cookie = set.match(/__Secure-zik-stats=[0-9a-f]+/)[0];
  check((await ask(s, { fields: { action: 'entrer', jeton } })).code === 403, 'le lien ne sert qu’une fois');

  r = await ask(s, { method: 'GET', cookie });
  check(r.code === 200 && /Visites : 3\./.test(r.text) && /Temps total : 1 h 01/.test(r.text) && /Moyenne par visite : 20 min 28/.test(r.text) && /Par jour/.test(r.text), 'totaux, moyenne, jours', r.text);
  check(!/Adresse|Effacer|<script>/.test(r.text), 'ni adresse, ni effacement, ni contenu injecté');
  r = await ask(s, { method: 'GET', query: '?csv=1', cookie });
  check(/text\/csv/.test(r.headers['content-type']) && r.text.includes('date;visites;secondes;moyenne') && r.text.includes(day(0) + ';2;3610;1805') && !/script/.test(r.text), 'CSV des totaux', r.text);
  check(!/127\.0\.0|198\.51/.test(s.files()), 'connexion : aucune adresse IP écrite');
  await ask(s, { fields: { action: 'sortir' }, cookie });
  check(!/Visites :/.test((await ask(s, { method: 'GET', cookie })).text), 'déconnexion : la session ne vaut plus');

  /* lien périmé */
  await ask(s, { fields: { action: 'lien' }, ip: '198.51.100.20' });
  const last = s.mails()[s.mails().length - 1];
  const old = Buffer.from(last.slice(last.indexOf('\n\n')), 'base64').toString().match(/jeton=([0-9a-f]{64})/)[1];
  const f = path.join(s.dir, 'stats-acces.dat'), d = JSON.parse(fs.readFileSync(f, 'utf8'));
  d.liens = d.liens.map(x => [x[0], now() - 1]);
  fs.writeFileSync(f, JSON.stringify(d));
  check((await ask(s, { fields: { action: 'entrer', jeton: old } })).code === 403, 'lien périmé refusé');
  check(!answers.some(a => a.includes('boite-secrete')), 'l’adresse de réception n’apparaît dans aucune réponse');
}

async function echecs() {
  const lien = s => ask(s, { fields: { action: 'lien' } });
  const links = s => JSON.parse(fs.readFileSync(path.join(s.dir, 'stats-acces.dat'), 'utf8')).liens;
  let s = await site('refus', { refus: true }), r = await lien(s);
  check(r.code === 502 && /a refusé l’envoi/.test(r.text) && !/accepté/.test(r.text) && s.mails().length === 1, 'envoi refusé par le serveur : dit', r.text);
  check(links(s).length === 0, 'envoi refusé : jeton retiré', links(s));
  s = await site('nondest', { dest: '' }); r = await lien(s);
  check(r.code === 503 && /pas configuré/.test(r.text) && !s.mails().length, 'destinataire absent : dit', r.text);
  s = await site('bloque'); fs.mkdirSync(path.join(s.dir, 'stats-acces.dat')); r = await lien(s);
  check(r.code === 503 && /ne peut pas écrire/.test(r.text) && !s.mails().length && !/stats-acces|\.dat/.test(r.text), 'fichier impossible à écrire : dit, sans son nom', r.text);
  check(!answers.some(a => a.includes('boite-secrete')), 'échecs : l’adresse de réception n’apparaît pas');
}

async function pages() {
  const s = await site('page'), bare = await site('sans', { php: false });
  const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP zik.test 127.0.0.1', '--no-proxy-server', '--autoplay-policy=no-user-gesture-required'] });
  const errors = [];
  const open = async (url, init) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
    });
    if (init) await ctx.addInitScript(init);
    const p = await ctx.newPage(), posts = [], all = [];
    p.on('pageerror', e => errors.push(e.message));
    p.on('request', r => { if (/stats\.php/.test(r.url())) { all.push(r.url()); if (r.method() === 'POST') posts.push(r.postData()); } });
    await p.goto(url);
    await p.waitForSelector('#tablist [role=tab]');
    if (await p.locator('#introclose').count()) await p.click('#introclose');
    return { ctx, p, posts, all };
  };
  const hide = (p, hidden) => p.evaluate(h => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

  const count = x => x.posts.length;
  let a = await open(s.origin + '/');
  await sleep(500);
  check(!await a.p.locator('#mesure').count() && count(a) === 1 && sum(s)[0] === 1 && !/fin=1/.test(a.posts[0]), 'sans fenêtre : la visite est comptée d’emblée', a.posts);
  await hide(a.p, true); await sleep(300);
  check(/fin=1/.test(a.posts[count(a) - 1]), 'onglet caché sans son : fin', a.posts);
  const n = count(a);
  await a.p.evaluate(() => Object.defineProperty(Zik.app, 'engine', { configurable: true, get: () => ({ playing: true }) }));
  await hide(a.p, true); await sleep(300);
  check(count(a) === n + 1 && !/fin=1/.test(a.posts[n]), 'onglet caché avec le son : le temps continue', a.posts.slice(n));
  await a.p.evaluate(() => Object.defineProperty(Zik.app, 'engine', { configurable: true, get: () => null }));
  await hide(a.p, false); await sleep(200);

  await a.p.click('#lk-legal');
  await a.p.waitForSelector('#legal-mesure #mesure-non');
  const text = await a.p.locator('dialog[open]').innerText();
  check(/25 mois/.test(text) && /CNIL/.test(text) && /sont comptées/.test(text) && !/pas de mesure d’audience/.test(text), 'mentions à jour');
  await a.p.click('#legal-mesure #mesure-non');
  let m = count(a);
  await hide(a.p, true); await hide(a.p, false); await sleep(400);
  check(count(a) === m && /ne sont pas comptées/.test(await a.p.locator('#legal-mesure').innerText()), 'opposition : tout s’arrête', a.posts.slice(m));
  await a.p.reload(); await a.p.waitForSelector('#tablist [role=tab]'); await sleep(500);
  check(count(a) === m, 'opposition mémorisée', a.posts.slice(m));
  await a.p.click('#lk-legal');
  await a.p.click('#legal-mesure #mesure-oui');
  await sleep(500);
  check(count(a) === m + 1 && await a.p.locator('#legal-mesure #mesure-non').count() === 1, 'retour : de nouveau comptée', a.posts.slice(m));
  check(!(await a.p.evaluate(() => window.__csp)).length, 'aucune violation CSP', await a.p.evaluate(() => window.__csp));
  check(!(await a.ctx.cookies()).length, 'aucun cookie pour le visiteur');
  check(!/127\.0\.0/.test(s.files()), 'navigateur : aucune adresse IP écrite');
  await a.ctx.close();

  const none = async (label, url, init) => {
    const x = await open(url, init);
    await sleep(700);
    check(!x.posts.length, label, x.posts);
    await x.ctx.close();
    return x;
  };
  for (const [label, init] of [['Global Privacy Control', () => Object.defineProperty(Navigator.prototype, 'globalPrivacyControl', { get: () => true })],
    ['Do Not Track', () => Object.defineProperty(Navigator.prototype, 'doNotTrack', { get: () => '1' })]]) {
    const g = await open(s.origin + '/', init);
    await g.p.click('#lk-legal');
    await g.p.waitForFunction(() => /ne pas être suivi/.test(document.querySelector('#legal-mesure').textContent));
    check(!g.posts.length && !await g.p.locator('#legal-mesure button').count(), label + ' : rien n’est envoyé', g.posts);
    await g.ctx.close();
  }
  let x = await none('en local : rien', 'http://127.0.0.1:' + s.port + '/');
  check(!x.all.length, 'en local : aucune question au serveur');
  x = await none('sur claude.ai : rien', s.origin + '/', () => { window.claude = { use: () => Promise.resolve(null) }; });
  check(!x.all.length, 'sur claude.ai : aucune question au serveur');
  await none('script PHP absent : rien', bare.origin + '/');
  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close();
}

(async () => {
  try {
    if (!fs.existsSync(path.join(DIST, 'stats.php'))) throw new Error('dist/ absent ou ancien : lancer python3 tools/pack.py');
    await beats(); await admin(); await echecs(); await pages();
  } catch (e) { check(false, 'essai interrompu', e.stack); }
  for (const s of servers) s.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
