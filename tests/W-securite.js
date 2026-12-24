/* Sécurité : fichiers piégés, formulaire de contact, mise en ligne, .htaccess. Tout reste sur la machine.
   python3 tools/pack.py && node tests/W-securite.js [fichiers|strudel|contact|envoi|apache]
   (demande php-cli et apache2 ; aucune requête ne sort, le site réel n'est jamais touché) */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), vm = require('vm'), zlib = require('zlib'), crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), APP = path.join(ROOT, 'app');
const ONLY = process.argv[2];
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + String(JSON.stringify(extra)).slice(0, 300))); if (!ok) fails++; };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zik-w-'));
const procs = [];

/* ---------------------------------------------------------------- modules de la page, chargés dans node */
function page(files) {
  const box = { console: { log() {}, warn() {}, error: console.error }, setTimeout, clearTimeout, setInterval, clearInterval, performance,
    Blob, TextEncoder, TextDecoder, DecompressionStream, structuredClone, crypto: crypto.webcrypto,
    document: { addEventListener() {}, dispatchEvent() {} }, CustomEvent: class {}, addEventListener() {} };
  box.window = box;
  vm.createContext(box);
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(APP, f), 'utf8'), box, { filename: f });
  return box;
}
const refused = async f => { try { await f(); return false; } catch (e) { return e.message || String(e); } };

/* .zip écrit à la main : entrées {name, data, deflate, size (taille annoncée)} */
function makeZip(crc32, entries) {
  const parts = [], dir = [];
  let at = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name), body = e.body || (e.deflate ? zlib.deflateRawSync(e.data, { level: 9 }) : e.data);
    const crc = e.crc === undefined ? crc32(e.data) : e.crc, size = e.size === undefined ? e.data.length : e.size;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(e.deflate ? 8 : 0, 8); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(e.deflate ? 8 : 0, 10); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, name, body); dir.push(c, name);
    at += 30 + name.length + body.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}

async function files() {
  const w = page(['js/state.js', 'js/library.js', 'js/banks.js', 'js/sf2.js', 'js/export.js', 'js/backup.js', 'js/generator.js', 'js/modular.js', 'js/code.js']);
  const Z = w.Zik, S = Z.state;

  /* 1. sauvegarde piégée : 80 sons de 30 Mo de zéros, 2,3 Go une fois décompressés pour 2,4 Mo de fichier */
  const zeros = Buffer.alloc(30 * 1048576), body = zlib.deflateRawSync(zeros, { level: 9 }), crc = Z.export.crc32(zeros);
  const sounds = Array.from({ length: 80 }, (_, i) => ({ id: 'bombe' + i, name: 'Bombe ' + i, kind: 'hit', root: 60, size: zeros.length }));
  const main = Buffer.from(JSON.stringify({ app: 'zik', type: 'sauvegarde', v: 1, current: S.blank(), projects: [], sounds, defs: [], settings: {} }));
  const bomb = makeZip(Z.export.crc32, [{ name: 'sauvegarde.json', data: main },
    ...sounds.map(s => ({ name: 'sons/' + s.id, data: zeros, body, crc, deflate: true, size: zeros.length }))]);
  let info = null;
  const why = await refused(async () => { info = await Z.backup.inspect(new Blob([bomb])); });
  check(!!why && /décompress|trop/.test(why), 'sauvegarde : bombe de décompression refusée (' + (bomb.length / 1048576).toFixed(1) + ' Mo)', info && Math.round(info.bytes / 1048576) + ' Mo acceptés');
  /* une sauvegarde normale passe toujours */
  const one = Buffer.from('RIFF-son'), okMain = Buffer.from(JSON.stringify({ app: 'zik', type: 'sauvegarde', v: 1, current: S.blank(), projects: [], defs: [], settings: {},
    sounds: [{ id: 'abcd', name: 'Un son', kind: 'hit', root: 60, size: one.length }] }));
  info = await Z.backup.inspect(new Blob([makeZip(Z.export.crc32, [{ name: 'sauvegarde.json', data: okMain }, { name: 'sons/abcd', data: one }])]));
  check(info.sounds.length === 1 && info.current && !info.rejected.length, 'sauvegarde : un fichier normal est lu');

  /* 2. archive de banque : taille annoncée fausse */
  const lying = makeZip(Z.export.crc32, [{ name: '../../a.wav', data: Buffer.alloc(1048576), deflate: true, size: 100 }]);
  const list = Z.banks.readZip(lying.buffer.slice(lying.byteOffset, lying.byteOffset + lying.length));
  check(/plus gros qu’annoncé/.test(await refused(() => list[0].read())), '.zip : un fichier plus gros qu’annoncé est refusé');
  check(list[0].path === 'a.wav', '.zip : les « .. » des chemins sont retirés', list[0].path);

  /* 3. noms hérités d'Object employés comme identifiants */
  const evil = S.parse(JSON.stringify({ patterns: [], style: 'toString', kit: 'valueOf', fx: { ir: 'hasOwnProperty' },
    sound: { bass: 'mod:isPrototypeOf' }, patches: [{ id: 'valueOf', patch: { modules: [{ id: 'toLocaleString', type: 'hasOwnProperty' }] } },
      { id: 'a', patch: { modules: [{ id: 'm', type: 'toString' }] } }] }));
  const inherited = x => Object.getOwnPropertyNames(Object.prototype).includes(String(x).replace(/^mod:/, ''));
  const kept = [evil.style, evil.kit, evil.fx.ir, evil.sound.bass, ...evil.patches.map(p => p.id), ...evil.patches.flatMap(p => p.patch.modules.map(m => m.type))].filter(inherited);
  check(!kept.length, 'projet : « toString » et consorts refusés comme identifiants', kept);
  check(!(await refused(() => Z.generator.generate(evil, { seed: 1, newStyle: true }))), 'projet piégé : le générateur ne plante pas');
  check(!(await refused(() => { for (const p of evil.patches) for (const m of p.patch.modules) { const d = Z.modular.MODULES[m.type]; if (d) d.params.forEach(() => {}); } })), 'projet piégé : le synthé modulaire ne plante pas');

  /* 4. définition de kit : l'identifiant doit être un texte */
  check(Z.banks.checkDef({ type: 'kit', id: ['uk-abcdef'], name: 'x', voices: { kick: [{ vmax: 1, refs: ['user:abcd'] }] } }) === null &&
    Z.banks.checkDef({ type: 'inst', id: ['ui-abcdef'], name: 'x', gain: 1, zones: [{ ref: 'user:abcd', lo: 0, hi: 1, vlo: 0, vhi: 1, root: 1, tune: 0, gain: 1, a: 0, h: 0, d: 0, s: 1, r: 0, ls: null }] }) === null,
  'kit : un identifiant en liste est refusé');

  /* 5. pollution de prototype par un projet */
  const before = vm.runInContext('Object.getOwnPropertyNames(Object.prototype).join()', w);
  S.parse('{"patterns":[{"mods":{"__proto__":{"p":0},"kick":{"__proto__":{"p":0}}}}],"__proto__":{"a":1},"locks":{"__proto__":{"b":1}},' +
    '"patches":[{"id":"p","patch":{"modules":[{"id":"m","type":"vco","params":{"__proto__":{"c":1},"constructor":2}}]}}],"params":{"__proto__":{"d":1}}}');
  check(vm.runInContext('Object.getOwnPropertyNames(Object.prototype).join()', w) === before && vm.runInContext('({}).a === undefined && ({}).c === undefined', w), 'projet : aucune pollution de prototype');

  /* 6. lecteurs soumis à des octets au hasard : une erreur propre, jamais de blocage */
  let seed = 7, slow = 0, odd = [];
  const rnd = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
  const riff = (() => {
    const chunk = (id, b) => { const h = Buffer.alloc(8); h.write(id); h.writeUInt32LE(b.length, 4); return Buffer.concat([h, b]); };
    const list = (kind, ...c) => chunk('LIST', Buffer.concat([Buffer.from(kind), ...c]));
    const rec = (n, w2) => Buffer.alloc(n * w2);
    const inner = Buffer.concat([Buffer.from('sfbk'), list('sdta', chunk('smpl', Buffer.alloc(400))),
      list('pdta', chunk('phdr', rec(2, 38)), chunk('pbag', rec(2, 4)), chunk('pgen', rec(2, 4)), chunk('inst', rec(2, 22)), chunk('ibag', rec(2, 4)), chunk('igen', rec(2, 4)), chunk('shdr', rec(2, 46)))]);
    return chunk('RIFF', inner);
  })();
  for (let i = 0; i < 4000; i++) {
    const b = Buffer.from(riff);
    for (let k = 1 + rnd(12); k > 0; k--) b[12 + rnd(b.length - 12)] = rnd(256);
    const t = Date.now();
    try { const f = Z.sf2.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); if (f.presets[0]) f.regions(f.presets[0].index); }
    catch (e) { if (!/SoundFont|Preset/.test(e.message)) odd.push(e.message); }
    if (Date.now() - t > 500) slow++;
  }
  check(!odd.length && !slow, '.sf2 abîmés : messages propres, sans blocage', odd[0] || slow);
  const words = ['kick', 'basse', 'accords', '|', '/', '[', ']', '<', '>', '*', '99999999', 'x.x.', '.', '~', 'la1', 'Am7', 'vite', 'lent', 'euclide', 'longueur', 'chaque', 'decale', 'octave', 'tempo', 'mesures', '__proto__', 'constructor', 'toString', '-9', '\n', '=', ':', '!', '_', '64', 'son'];
  odd = []; slow = 0;
  for (let i = 0; i < 4000; i++) {
    const code = Array.from({ length: 1 + rnd(40) }, () => words[rnd(words.length)]).join(rnd(3) ? ' ' : '');
    const t = Date.now();
    try { Z.code.compile(code, S.blank(), { slot: 0 }); } catch (e) { odd.push([code, e.message]); }
    if (Date.now() - t > 1000) slow++;
  }
  check(!odd.length && !slow, 'code Zik au hasard : ni exception ni blocage', odd[0] || slow);
  for (const code of ['kick x*999999999', 'basse [[[[[[la1*999999]*999999]*999999]*999999]*999999]*999999]', 'kick ' + 'x'.repeat(20000), 'basse la1 | euclide 999999 999999', 'basse la1 | longueur 1e9 | vite 1000000']) {
    const t = Date.now();
    try { Z.code.compile(code, S.blank(), { slot: 0 }); } catch (e) { check(false, 'code Zik : ' + code.slice(0, 40), e.message); }
    check(Date.now() - t < 2000, 'code Zik : répétitions énormes bornées (' + code.slice(0, 30) + '…)', Date.now() - t);
  }

  /* 7. aucun texte ne devient du HTML */
  const sinks = fs.readdirSync(path.join(APP, 'js')).filter(f => /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function/.test(fs.readFileSync(path.join(APP, 'js', f), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')));
  check(!sinks.length, 'app/js : ni innerHTML, ni eval, ni Function', sinks);
}

/* ---------------------------------------------------------------- interprète Strudel : sorties du bac à sable */
function strudel() {
  const w = page(['vendor/strudel/strudel.js', 'js/strudel-run.js']);
  const run = w.Zik.strudelRun, lib = w.ZikStrudel;
  vm.runInContext('window.__pwn = 0', w);
  const before = vm.runInContext('Object.getOwnPropertyNames(Object.prototype).join()', w);
  const P = "'window.__pwn = 1'";
  for (const code of [
    `pick(pick(pick([1], 'constructor'), 'constructor'), 'constructor')`,
    `pure('__proto__').pick(s).fmap(x => x)`, `s("bd").set.func(pick(pick([1], 'constructor'), 'constructor'))`,
    `pure(${P}).set.func.in(pure('constructor').pick(stack)).fmap(f => f)`, `pure('x').as('__proto__')`, `pure(['a', 'b']).as('__proto__:constructor')`,
    `s("bd").apply(pick([1], '__proto__'))`, `pure(0).pick(pure(1).pick(['a'], 'constructor'))`,
    `pure('prototype').pick(s).fmap(o => o)`, `s('bd').set({ constructor: 1 })`
  ]) {
    const r = run.compile(code, lib);
    const haps = r.ok ? run.query(r, 0, 2).haps : [];
    const got = haps.map(h => h.value).filter(v => typeof v === 'function' && /function (Function|Object)\(\)/.test(String(v)));
    check(!got.length && vm.runInContext('window.__pwn', w) === 0, 'Strudel : ' + code.slice(0, 60));
  }
  check(vm.runInContext('Object.getOwnPropertyNames(Object.prototype).join()', w) === before && vm.runInContext('Array.prototype.constructor === Array && (function(){}).constructor === Function', w), 'Strudel : prototypes intacts après coup');
}

/* ---------------------------------------------------------------- formulaire de contact */
function ask(url, { fields, origin = 'https://zik.tarkalys.com', ip } = {}) {
  const data = new URLSearchParams(fields).toString();
  return new Promise((ok, ko) => {
    const headers = { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(data), origin };
    if (ip) headers['x-test-ip'] = ip;
    const r = http.request(url, { method: 'POST', headers }, res => {
      let text = '';
      res.on('data', d => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch (e) { /* signalé */ } ok({ code: res.statusCode, json, headers: res.headers }); });
    });
    r.on('error', ko);
    r.end(data);
  });
}
async function contact() {
  const dir = path.join(tmp, 'site'), send = path.join(tmp, 'send.sh'), pre = path.join(tmp, 'pre.php'), key = 'k'.repeat(64);
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(ROOT, 'deploy', 'contact.php'), path.join(dir, 'contact.php'));
  fs.writeFileSync(path.join(dir, 'contact-config.php'), `<?php return array('destinataire' => 'boite@exemple.org', 'cle' => '${key}');`);
  fs.writeFileSync(send, '#!/bin/sh\ncat >/dev/null\n', { mode: 0o755 });
  /* l'essai choisit l'adresse du visiteur ; ce fichier ne part jamais en ligne */
  fs.writeFileSync(pre, "<?php if (isset($_SERVER['HTTP_X_TEST_IP'])) { $_SERVER['REMOTE_ADDR'] = $_SERVER['HTTP_X_TEST_IP']; }");
  const port = 8900 + (process.pid % 200), url = 'http://127.0.0.1:' + port + '/contact.php';
  procs.push(spawn('php', ['-d', 'expose_php=1', '-d', 'sendmail_path=' + send, '-d', 'auto_prepend_file=' + pre, '-S', '127.0.0.1:' + port, '-t', dir], { stdio: 'ignore' }));
  let r = null;
  for (let i = 0; i < 50 && !r; i++) { await sleep(100); r = await ask(url, { fields: { action: 'ouvrir' } }).catch(() => null); }
  check(!r.headers['x-powered-by'], 'contact : la version de PHP n’est pas annoncée', r.headers['x-powered-by']);
  const now = Math.floor(Date.now() / 1000), t = String(now - 10);
  const jeton = t + '.' + crypto.createHmac('sha256', key).update('jeton' + t).digest('hex');
  const send1 = ip => ask(url, { ip, fields: { jeton, nom: 'A', email: 'a@exemple.fr', message: 'b', site_web: '' } });
  const debit = path.join(dir, 'contact-debit.dat');

  /* un visiteur patient ne doit pas pouvoir prendre tout le quota du jour (5 par heure, 6 heures) */
  const hmac = ip => crypto.createHmac('sha256', key).update(ip).digest('hex');
  fs.writeFileSync(debit, JSON.stringify(Array.from({ length: 10 }, (_, i) => [hmac('198.51.100.7'), now - 7200 - i])));
  r = await send1('198.51.100.7');
  check(r.code === 429, 'contact : un même visiteur est limité sur la journée', r.code);
  r = await send1('198.51.100.8');
  check(r.code === 200, 'contact : un autre visiteur passe', r.code);

  /* en IPv6, changer d'adresse dans son propre bloc /64 ne remet pas le compteur à zéro */
  fs.unlinkSync(debit);
  const codes = [];
  for (let i = 1; i <= 7; i++) codes.push((await send1('2001:db8:1:2::' + i)).code);
  check(codes.slice(5).every(c => c === 429), 'contact : les adresses d’un même bloc IPv6 comptent ensemble', codes);
  r = await send1('2001:db8:1:3::1');
  check(r.code === 200, 'contact : un autre bloc IPv6 passe', r.code);
  check(!fs.readFileSync(debit, 'utf8').includes('2001:db8'), 'contact : aucune adresse en clair dans le compteur');

  /* compteur abîmé : pas d'erreur 500 */
  fs.writeFileSync(debit, '[["x","y"],["x",null],[1,2],"z",{"0":1,"1":2}]');
  r = await send1('198.51.100.9');
  check(r.code === 200 && r.json && r.json.ok, 'contact : un compteur abîmé ne casse pas l’envoi', r.code);
}

/* ---------------------------------------------------------------- mise en ligne */
function envoi() {
  const bin = path.join(tmp, 'bin'), work = path.join(tmp, 'work'), trace = path.join(tmp, 'trace');
  for (const d of [bin, path.join(work, 'dist')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(work, 'dist', 'index.html'), 'x');
  /* faux lftp : note ses réglages ; FAIL_MIRROR imite une erreur du serveur qui cite un fichier */
  fs.writeFileSync(path.join(bin, 'lftp'), `#!/usr/bin/env bash
for a; do last="$a"; done
while (($#)); do [[ $1 == -e ]] && cmds="$2"; shift; done
printf '%s\\t%s\\n' "$last" "$cmds" >> "$TRACE"
[[ $last == sftp://* ]] || exit 1
case "$cmds" in
  *"; pwd; bye"*) echo sftp://x/home ;;
  *"; cls -1; bye"*) echo zik/ ;;
  *mirror*) if [[ -n "\${FAIL_MIRROR:-}" ]]; then echo "mirror: Access failed: 550 nom-secret-du-serveur.php" >&2; echo nom-secret-du-serveur.php; exit 1; fi ;;
  *find*) echo zik/index.html ;;
esac
`, { mode: 0o755 });
  const run = more => {
    fs.rmSync(trace, { force: true });
    const r = spawnSync('bash', [path.join(ROOT, 'deploy', 'envoyer.sh')], { cwd: work, encoding: 'utf8',
      env: Object.assign({}, process.env, { PATH: bin + ':' + process.env.PATH, TRACE: trace, FTP_SERVER: 'exemple', FTP_USER: 'u', LFTP_PASSWORD: 'p', SFTP_KNOWN_HOSTS: '' }, more) });
    return { code: r.status, log: r.stdout + r.stderr, trace: fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8') : '' };
  };
  let r = run({});
  check(r.code === 0, 'envoi : SFTP sans clé connue, comme avant', r.log);
  check(/::warning::.*SFTP_KNOWN_HOSTS/.test(r.log), 'envoi : avertit que le serveur SFTP n’est pas vérifié', r.log);
  r = run({ SFTP_KNOWN_HOSTS: 'exemple ssh-ed25519 AAAA' });
  const sftp = r.trace.split('\n').filter(l => l.startsWith('sftp://'));
  check(r.code === 0 && sftp.length && sftp.every(l => /sftp:auto-confirm no/.test(l) && /StrictHostKeyChecking=yes/.test(l) && !/auto-confirm yes/.test(l)),
    'envoi : avec SFTP_KNOWN_HOSTS, clé d’hôte exigée', sftp[0]);
  check(r.trace.split('\n').filter(Boolean).every(l => /ssl:verify-certificate yes/.test(l)), 'envoi : certificat FTPS toujours vérifié');
  r = run({ FAIL_MIRROR: '1' });
  check(r.code !== 0 && /::error::/.test(r.log), 'envoi : une erreur d’envoi arrête tout avec un message', r.log);
  check(!r.log.includes('nom-secret'), 'envoi : aucun nom de fichier du serveur dans les journaux, même en cas d’erreur', r.log);
  const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'mise-en-ligne.yml'), 'utf8');
  check([...yml.matchAll(/uses:\s*(\S+)/g)].every(m => /@[0-9a-f]{40}$/.test(m[1])), 'workflow : actions épinglées sur une empreinte');
  check(/persist-credentials: false/.test(yml), 'workflow : le jeton GitHub n’est pas gardé sur la machine');
  check(!/pull_request/.test(yml) && /contents: read/.test(yml) && /github\.ref == 'refs\/heads\/main'/.test(yml), 'workflow : main seulement, lecture seule, rien pour les pull requests');
}

/* ---------------------------------------------------------------- .htaccess servi par un vrai Apache local */
async function apache() {
  const www = path.join(tmp, 'www'), conf = path.join(tmp, 'apache.conf'), port = 9100 + (process.pid % 200);
  fs.mkdirSync(path.join(www, 'sous'), { recursive: true });
  fs.chmodSync(tmp, 0o755);
  fs.copyFileSync(path.join(ROOT, 'deploy', '.htaccess'), path.join(www, '.htaccess'));
  const hidden = ['contact-config.php', 'contact-debit.dat', 'stats-totaux.dat', 'stats-debit.dat', 'stats-acces.dat', 'sous/stats-totaux.dat', '.ovhconfig', '.env', '.htaccess', 'sous/contact-config.php', 'contact-config.php/x'];
  fs.mkdirSync(path.join(www, '.well-known', 'acme-challenge'), { recursive: true });
  fs.writeFileSync(path.join(www, '.well-known', 'acme-challenge', 'x'), 'x');
  for (const f of ['contact-config.php', 'contact-debit.dat', 'stats-totaux.dat', 'stats-debit.dat', 'stats-acces.dat', 'sous/stats-totaux.dat', '.ovhconfig', '.env', 'sous/contact-config.php', 'index.html', 'contact.php', 'stats.php']) fs.writeFileSync(path.join(www, f), 'x');
  const mods = ['mpm_event', 'authz_core', 'rewrite', 'headers', 'mime', 'autoindex', 'dir'];
  fs.writeFileSync(conf, mods.map(m => `LoadModule ${m}_module /usr/lib/apache2/modules/mod_${m}.so`).join('\n') + `
ServerName 127.0.0.1
Listen 127.0.0.1:${port}
PidFile ${tmp}/apache.pid
ErrorLog ${tmp}/apache.log
User www-data
Group www-data
TypesConfig /etc/mime.types
DocumentRoot ${www}
<Directory ${www}>
AllowOverride All
Require all granted
</Directory>
`);
  procs.push(spawn('apache2', ['-f', conf, '-DFOREGROUND'], { stdio: 'ignore' }));
  const get = p => new Promise((ok, ko) => http.get('http://127.0.0.1:' + port + '/' + p, res => { res.resume(); ok({ code: res.statusCode, headers: res.headers }); }).on('error', ko));
  let r = null;
  for (let i = 0; i < 50 && !r; i++) { await sleep(100); r = await get('index.html').catch(() => null); }
  /* sans HTTPS ici : 301 veut dire « serait servi », 403 « refusé » */
  check(r && r.code === 301 && /^https:/.test(r.headers.location), 'Apache : HTTP renvoyé vers HTTPS', r && r.code);
  for (const f of hidden) { const x = await get(f); check(x.code === 403 || x.code === 404, 'Apache : ' + f + ' n’est pas servi', x.code); }
  check((await get('contact.php')).code === 301 && (await get('stats.php')).code === 301 && (await get('.well-known/acme-challenge/x')).code !== 403, 'Apache : le reste et .well-known restent accessibles');
  check(/frame-ancestors 'none'/.test(r.headers['content-security-policy']) && r.headers['x-content-type-options'] === 'nosniff', 'Apache : en-têtes posés');
}

(async () => {
  const all = { fichiers: files, strudel, contact, envoi, apache };
  for (const [name, f] of Object.entries(all)) {
    if (ONLY && name !== ONLY) continue;
    console.log('--- ' + name);
    try { await f(); } catch (e) { check(false, name + ' interrompu', e.stack); }
  }
  for (const p of procs) p.kill();
  await sleep(200);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})();
