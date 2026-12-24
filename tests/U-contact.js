/* Formulaire de contact : contact.php avec le serveur de PHP et un faux sendmail, configuration écrite au
   déploiement, puis deploy/envoyer.sh avec un faux lftp. Rien ne sort de la machine.
   python3 tools/pack.py && node tests/U-contact.js   (demande php-cli) */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http');
const { spawn, execFileSync, spawnSync } = require('child_process');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..');
const DEST = 'boite-secrete@exemple.org', SITE = 'https://zik.tarkalys.com';
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zik-U-'));
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const servers = [];

function write(email, file) {
  return spawnSync('python3', ['-I', path.join(ROOT, 'deploy', 'config-contact.py'), file], { env: Object.assign({}, process.env, { CONTACT_EMAIL: email }), encoding: 'utf8' });
}
/* un site complet : app/ et contact.php, sa configuration, son faux sendmail */
async function site(name, { email = DEST, fail = false, origin, config = true } = {}) {
  const dir = path.join(tmp, name), box = path.join(tmp, name + '.mail'), send = path.join(tmp, name + '.sh');
  fs.cpSync(path.join(ROOT, 'app'), dir, { recursive: true, filter: f => !f.includes(path.sep + 'samples' + path.sep) });
  fs.copyFileSync(path.join(ROOT, 'deploy', 'contact.php'), path.join(dir, 'contact.php'));
  fs.writeFileSync(send, fail ? '#!/bin/sh\ncat >/dev/null\nexit 1\n' : `#!/bin/sh\n{ echo "ARGS $*"; cat; echo "FIN"; } >> '${box}'\n`, { mode: 0o755 });
  if (config) write(email, path.join(dir, 'contact-config.php'));
  const port = 8700 + servers.length + (process.pid % 200);
  const url = 'http://127.0.0.1:' + port;
  if (origin) {
    const f = path.join(dir, 'contact-config.php');
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('return array(', `return array('origine' => '${url}', `));
  }
  const p = spawn('php', ['-d', 'sendmail_path=' + send, '-S', '127.0.0.1:' + port, '-t', dir], { stdio: 'ignore' });
  servers.push(p);
  for (let i = 0; i < 50; i++) { await sleep(100); if (await request(url, { method: 'GET' }).catch(() => null)) break; }
  return { dir, url, mails: () => (fs.existsSync(box) ? fs.readFileSync(box, 'utf8').split('FIN\n').filter(Boolean).map(m => m.replace(/\r/g, '')) : []) };
}
const answers = [];
function request(url, { method = 'POST', origin = SITE, fields, body } = {}) {
  const data = body !== undefined ? body : fields ? new URLSearchParams(fields).toString() : '';
  return new Promise((ok, ko) => {
    const headers = { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(data) };
    if (origin) headers.origin = origin;
    const r = http.request(url + '/contact.php', { method, headers }, res => {
      let text = '';
      res.on('data', d => { text += d; });
      res.on('end', () => {
        answers.push(text + JSON.stringify(res.headers));
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* signalé par l'essai */ }
        ok({ code: res.statusCode, json, headers: res.headers });
      });
    });
    r.on('error', ko);
    r.end(method === 'GET' ? undefined : data);
  });
}
const token = async s => (await request(s.url, { fields: { action: 'ouvrir' } })).json.jeton;
const msg = (jeton, more) => Object.assign({ jeton, nom: 'Zoé Dupont', email: 'zoe@exemple.fr', message: 'Bonjour,\r\nune question.', site_web: '' }, more);
const headersOf = mail => mail.slice(0, mail.indexOf('\n\n'));

async function script() {
  const s = await site('normal');
  let r = await request(s.url, { method: 'GET' });
  check(r.code === 405 && r.json.ok === false, 'GET refusé', r.code);
  check(/application\/json/.test(r.headers['content-type']), 'réponse JSON');
  for (const origin of [null, 'https://ailleurs.example', 'null', SITE + '.example']) {
    r = await request(s.url, { origin, fields: { action: 'ouvrir' } });
    check(r.code === 403, 'origine refusée : ' + origin, r.code);
  }
  const jeton = await token(s);
  check(/^\d+\.[0-9a-f]{64}$/.test(jeton), 'jeton daté et signé');
  r = await request(s.url, { fields: msg(jeton) });
  check(r.code === 429 && !r.json.ok, 'envoi immédiat refusé (délai minimal)', r.code);
  await sleep(3200);

  const refused = async (label, fields, code = 400) => {
    const x = await request(s.url, { fields });
    check(x.code === code && x.json && x.json.ok === false, label, [x.code, x.json]);
  };
  await refused('champ piège rempli', msg(jeton, { site_web: 'http://spam.example' }));
  await refused('jeton falsifié', msg('1.' + '0'.repeat(64)));
  await refused('sans jeton', msg(''));
  await refused('retour à la ligne dans le nom', msg(jeton, { nom: 'Zoé\r\nBcc: victime@exemple.org' }));
  await refused('retour à la ligne en fin de nom', msg(jeton, { nom: 'Zoé\n' }));
  await refused('retour à la ligne dans l’adresse', msg(jeton, { email: 'zoe@exemple.fr\r\nBcc: victime@exemple.org' }));
  await refused('retour à la ligne en fin d’adresse', msg(jeton, { email: 'zoe@exemple.fr\n' }));
  await refused('deux adresses', msg(jeton, { email: 'a@exemple.fr,b@exemple.fr' }));
  await refused('adresse entre chevrons', msg(jeton, { email: 'X <a@exemple.fr>' }));
  await refused('adresse invalide', msg(jeton, { email: 'zoe' }));
  await refused('nom vide', msg(jeton, { nom: '  ' }));
  await refused('nom trop long', msg(jeton, { nom: 'a'.repeat(81) }));
  await refused('message vide', msg(jeton, { message: '' }));
  await refused('message trop long', msg(jeton, { message: 'a'.repeat(5001) }));
  r = await request(s.url, { body: new URLSearchParams(msg(jeton)).toString().replace('nom=Zo%C3%A9', 'nom=Zo%E9') });
  check(r.code === 400, 'texte qui n’est pas de l’UTF-8', r.code);
  r = await request(s.url, { body: new URLSearchParams(msg(jeton)).toString().replace('nom=', 'nom[]=') });
  check(r.code === 400, 'champ envoyé en tableau', r.code);
  r = await request(s.url, { body: 'message=' + 'a'.repeat(70000) });
  check(r.code === 413, 'corps trop gros', r.code);
  check(s.mails().length === 0 && !fs.existsSync(path.join(s.dir, 'contact-debit.dat')), 'aucun de ces essais n’envoie de courrier');

  r = await request(s.url, { fields: msg(jeton, { message: 'Bonjour.\r\n.\r\nBcc: victime@exemple.org\r\nSubject: autre' }) });
  check(r.code === 200 && r.json.ok === true, 'message valide envoyé', [r.code, r.json]);
  const mail = s.mails()[0] || '', head = headersOf(mail);
  check(new RegExp('^To: ' + DEST + '$', 'm').test(head), 'destinataire tiré de la configuration');
  check(/^From: Zik <zik@tarkalys\.com>$/m.test(head) && /^Reply-To: zoe@exemple\.fr$/m.test(head) && /-fzik@tarkalys\.com/.test(head), 'From fixe, Reply-To validé', head);
  check(!/^(Bcc|Cc):/mi.test(mail) && head.match(/^Subject:/gm).length === 1, 'un message qui imite des en-têtes reste du texte', head);
  const body = Buffer.from(mail.slice(mail.indexOf('\n\n')), 'base64').toString();
  check(/Nom : Zoé Dupont\n/.test(body) && /Bcc: victime/.test(body), 'corps lisible, accents compris', body);

  for (let i = 0; i < 4; i++) await request(s.url, { fields: msg(jeton) });
  r = await request(s.url, { fields: msg(jeton) });
  check(r.code === 429 && r.json.ok === false && s.mails().length === 5, 'cinq messages par heure, pas six', [r.code, s.mails().length]);
  const debit = fs.readFileSync(path.join(s.dir, 'contact-debit.dat'), 'utf8');
  check(!debit.includes('127.0.0.1') && /[0-9a-f]{64}/.test(debit), 'compteur sans adresse IP en clair', debit.slice(0, 80));

  const broken = await site('panne', { fail: true }), none = await site('sans', { config: false }), empty = await site('vide', { email: '' });
  const t = await token(broken);
  await sleep(3200);
  r = await request(broken.url, { fields: msg(t) });
  check(r.code === 502 && r.json.ok === false && /n’est pas parti/.test(r.json.message), 'mail() en échec : message clair, pas de faux « envoyé »', [r.code, r.json]);
  for (const [x, label] of [[none, 'configuration absente'], [empty, 'secret absent']]) {
    r = await request(x.url, { fields: { action: 'ouvrir' } });
    check(r.code === 503 && r.json.ok === false, label + ' : 503', r.code);
  }
  check(!answers.some(a => a.includes('boite-secrete')), 'l’adresse de réception n’apparaît dans aucune des ' + answers.length + ' réponses');
}

function config() {
  const f = path.join(tmp, 'c.php');
  let r = write(DEST, f);
  check(r.status === 0 && !(r.stdout + r.stderr).includes('boite-secrete'), 'config : l’adresse n’est pas affichée');
  check(!fs.readFileSync(f, 'utf8').includes('boite-secrete'), 'config : adresse non lisible en clair');
  r = write("x'); system('id'); //@a.fr", f);
  check(/::warning::/.test(r.stdout) && !fs.readFileSync(f, 'utf8').includes('system') && !r.stdout.includes('system'), 'config : valeur mal formée écartée sans être affichée');
}

/* Faux lftp : le « serveur » est un dossier ; comme le vrai, il n'efface rien. */
const LFTP = `#!/usr/bin/env python3
import os, shlex, shutil, sys, fnmatch
root = os.environ['FAKE_ROOT']
cmds = sys.argv[sys.argv.index('-e') + 1]
for c in cmds.split(';'):
    a = shlex.split(c)
    if not a or a[0] in ('set', 'bye'): continue
    opts = [x for x in a[1:] if x.startswith('-')]
    args = [x for x in a[1:] if not x.startswith('-')]
    at = lambda p: os.path.join(root, p)
    if a[0] == 'pwd': print('ftp://exemple/')
    elif a[0] == 'cls': print('\\n'.join(os.listdir(at(args[0] if args else '.'))))
    elif a[0] == 'mkdir': os.makedirs(at(args[0]), exist_ok=True)
    elif a[0] == 'mirror':
        skip = [shlex.split(c)[i + 1] for i, x in enumerate(shlex.split(c)) if x == '--exclude-glob']
        src, dst = [x for x in args if x not in skip]
        for d, _, files in os.walk(src):
            for f in files:
                rel = os.path.relpath(os.path.join(d, f), src)
                if any(fnmatch.fnmatch(rel, g) for g in skip): continue
                os.makedirs(os.path.dirname(at(os.path.join(dst, rel))), exist_ok=True)
                shutil.copyfile(os.path.join(d, f), at(os.path.join(dst, rel)))
    elif a[0] == 'find':
        for d, _, files in os.walk(at(args[0])):
            for f in files: print(os.path.relpath(os.path.join(d, f), root))
`;
function deploy() {
  check(fs.existsSync(path.join(ROOT, 'dist', 'contact.php')), 'pack.py emporte contact.php');
  const work = path.join(tmp, 'depot'), server = path.join(tmp, 'serveur'), bin = path.join(tmp, 'bin');
  for (const d of [path.join(work, 'dist', 'samples', 'packs'), path.join(server, 'zik'), path.join(server, 'autre-site'), bin]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(bin, 'lftp'), LFTP, { mode: 0o755 });
  for (const f of ['index.html', 'contact.php']) fs.copyFileSync(path.join(ROOT, 'dist', f), path.join(work, 'dist', f));
  fs.copyFileSync(path.join(ROOT, 'deploy', '.htaccess'), path.join(work, 'dist', '.htaccess'));
  write(DEST, path.join(work, 'dist', 'contact-config.php'));
  const run = () => spawnSync('bash', [path.join(ROOT, 'deploy', 'envoyer.sh')], { cwd: work, encoding: 'utf8',
    env: Object.assign({}, process.env, { PATH: bin + ':' + process.env.PATH, FAKE_ROOT: server, FTP_SERVER: 'exemple', FTP_USER: 'u', LFTP_PASSWORD: 'p' }) });
  const logs = [];
  let r = run(); logs.push(r.stdout + r.stderr);
  check(r.status === 0 && ['contact.php', 'contact-config.php', '.htaccess'].every(f => fs.existsSync(path.join(server, 'zik', f))), 'premier envoi : script et configuration arrivés', r.stdout + r.stderr);
  check(fs.readdirSync(path.join(server, 'autre-site')).length === 0 && fs.readdirSync(server).length === 2, 'rien hors du dossier zik');
  fs.writeFileSync(path.join(server, 'zik', 'contact-debit.dat'), '[]');
  r = run(); logs.push(r.stdout + r.stderr);
  check(r.status === 0, 'envoi suivant : le compteur du formulaire n’est pas un fichier étranger', r.stdout + r.stderr);
  fs.writeFileSync(path.join(server, 'zik', 'intrus.txt'), 'x');
  r = run(); logs.push(r.stdout + r.stderr);
  check(r.status !== 0, 'un fichier étranger bloque toujours l’envoi');
  check(!/contact|intrus|index\.html|htaccess|boite-secrete/.test(logs.join('')), 'aucun nom de fichier du serveur dans les journaux', logs.join(''));
}

async function page() {
  const s = await site('page', { origin: true });
  const browser = await chromium.launch();
  const p = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const errors = [];
  p.on('pageerror', e => errors.push(e.message));
  await p.goto(s.url + '/index.html');
  await p.click('#lk-contact');
  await p.fill('#ct-nom', 'Zoé');
  await p.fill('#ct-email', 'zoe@exemple.fr');
  await p.fill('#ct-message', 'Un essai, espace et lettres qs comprises.');
  await sleep(3200);
  await p.click('#ct-send');
  await p.waitForSelector('#ct-done');
  check(s.mails().length === 1, 'dans la page : envoyé, et un courrier parti');
  await p.keyboard.press('Escape');
  await p.click('#lk-contact');
  await p.fill('#ct-nom', 'Zoé'); await p.fill('#ct-email', 'zoe@exemple.fr'); await p.fill('#ct-message', 'Trop vite.');
  await p.click('#ct-send');
  await p.waitForFunction(() => /très vite/.test(document.querySelector('#ct-msg').textContent));
  check(await p.locator('#ct-done').count() === 0 && await p.inputValue('#ct-message') === 'Trop vite.', 'refus : message clair, texte gardé, pas de « envoyé »');
  check(!errors.length, 'aucune erreur de page', errors);
  await browser.close();
}

(async () => {
  try {
    execFileSync('php', ['-v'], { stdio: 'ignore' });
    await script(); config(); deploy(); await page();
  } catch (e) { check(false, 'essai interrompu', e.stack); }
  for (const s of servers) s.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
