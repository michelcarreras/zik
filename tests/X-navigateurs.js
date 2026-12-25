/* Parcours complet dans un vrai Firefox, un vrai WebKit (moteur de Safari) ou Chromium, sur dist/ servi avec les
   en-têtes de deploy/.htaccess : gestes réels (souris, clavier), son mesuré, exports, sauvegarde, imports, contact.
   python3 tools/pack.py && node tests/X-navigateurs.js chromium|firefox|webkit [dossier des captures]
   Firefox : ZIK_FIREFOX (exécutable) et ZIK_PUPPETEER (dossier du module puppeteer-core).
     Sans accès aux serveurs de Playwright : paquet « firefox » .deb d'Ubuntu focal-updates, décompressé par dpkg -x.
   WebKit : apt-get install webkit2gtk-driver.
   Les deux : apt-get install xvfb xdotool (le script se relance avec xvfb-run si besoin).
   Son réellement sorti (facultatif) : pulseaudio avec une sortie « module-null-sink », lue par parec.
   Formulaire de contact : demande php-cli (faux sendmail, rien ne part). */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), http = require('http'), zlib = require('zlib');
const { spawn, spawnSync, execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist');
const NAME = process.argv[2] || 'chromium';
const SHOTS = process.argv[3] || path.join(os.tmpdir(), 'zik-X-' + NAME);
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (extra === undefined ? '' : ' : ' + String(JSON.stringify(extra)).slice(0, 700))); if (!ok) fails++; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zik-X-'));
const procs = [];
process.on('exit', () => procs.forEach(p => p.kill()));

/* Firefox et WebKit tournent dans un écran : le glisser-déposer n'y marche qu'avec une vraie souris (xdotool) */
if (NAME !== 'chromium' && !process.env.DISPLAY) {
  const r = spawnSync('xvfb-run', ['-a', '-s', '-screen 0 1920x1200x24', process.execPath, ...process.argv.slice(1)], { stdio: 'inherit' });
  process.exit(r.status === null ? 1 : r.status);
}

/* ---------------------------------------------------------------- sonde chargée avant tous les scripts de la page */
const PROBE = `(function () {
  var T = window.__t = { errors: [], csp: [], dl: [] };
  addEventListener('error', function (e) { T.errors.push('erreur ' + (e.message || (e.target && (e.target.src || e.target.href)) || '?') + ' ' + (e.filename || '') + ':' + (e.lineno || '')); }, true);
  addEventListener('unhandledrejection', function (e) { T.errors.push('promesse ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason)); });
  ['error', 'warn'].forEach(function (k) { var f = console[k]; console[k] = function () { T.errors.push(k + ' ' + [].map.call(arguments, function (a) { return (a && a.message) || String(a); }).join(' ')); return f.apply(console, arguments); }; });
  document.addEventListener('securitypolicyviolation', function (e) { T.csp.push(e.violatedDirective + ' ' + e.blockedURI); });
  var make = URL.createObjectURL, blobs = {};
  URL.createObjectURL = function (b) { var u = make.call(URL, b); blobs[u] = b; return u; };
  var click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    var b = this.download && blobs[this.href];
    if (b) { var name = this.download, r = new FileReader(); r.onload = function () { T.dl.push({ name: name, size: b.size, b64: r.result.split(',')[1] || '' }); }; r.readAsDataURL(b); }
    return click.call(this);
  };
  var Real; window.Zik = window.Zik || {};
  Object.defineProperty(window.Zik, 'Engine', { configurable: true, set: function (v) { Real = v; },
    get: function () { return Real && class extends Real { constructor() { super(...arguments); window.__eng = this; } }; } });
})();`;

/* ---------------------------------------------------------------- serveur : dist/, en-têtes du .htaccess, contact.php par PHP */
function readHeaders() {
  const all = [];
  let match = null;
  for (const line of fs.readFileSync(path.join(ROOT, 'deploy', '.htaccess'), 'utf8').split('\n')) {
    const open = line.match(/^\s*<FilesMatch "(.+)">/), set = line.match(/^\s*Header (?:always )?set (\S+) "(.*)"\s*$/);
    if (open) match = new RegExp(open[1]);
    else if (/^\s*<\/FilesMatch>/.test(line)) match = null;
    else if (set) all.push({ match, name: set[1], value: set[2] });
  }
  return all;
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
const mailbox = path.join(tmp, 'courrier');
async function serve() {
  const headers = readHeaders();
  const phpDir = path.join(tmp, 'php');
  const phpPort = await new Promise(ok => { const s = http.createServer().listen(0, '127.0.0.1', () => { const n = s.address().port; s.close(() => ok(n)); }); });
  fs.mkdirSync(phpDir);
  fs.copyFileSync(path.join(DIST, 'contact.php'), path.join(phpDir, 'contact.php'));
  const server = http.createServer((req, res) => {
    let rel = path.normalize(decodeURIComponent(req.url.split('?')[0])).slice(1) || 'index.html';
    if (rel === 'contact.php') {
      const out = http.request({ host: '127.0.0.1', port: phpPort, path: req.url, method: req.method, headers: req.headers }, a => { res.writeHead(a.statusCode, a.headers); a.pipe(res); });
      out.on('error', () => { res.writeHead(502); res.end(); });
      return req.pipe(out);
    }
    const send = (err, data) => {
      const head = { 'content-type': TYPES[path.extname(rel)] || 'application/octet-stream' };
      for (const h of headers) if (!h.match || h.match.test(path.basename(rel))) head[h.name] = h.value;
      if (!err && rel === 'index.html') data = Buffer.from(String(data).replace('<head>', '<head>\n<script src="__t.js"></script>'));
      res.writeHead(err ? 404 : 200, head);
      res.end(err ? '' : data);
    };
    if (rel === '__t.js') return send(null, PROBE);
    fs.readFile(path.join(DIST, rel), send);
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  const url = 'http://127.0.0.1:' + server.address().port + '/';
  const config = path.join(phpDir, 'contact-config.php'), sendmail = path.join(tmp, 'sendmail.sh');
  spawnSync('python3', ['-I', path.join(ROOT, 'deploy', 'config-contact.py'), config], { env: Object.assign({}, process.env, { CONTACT_EMAIL: 'essai@exemple.org' }) });
  fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('return array(', `return array('origine' => '${url.slice(0, -1)}', `));
  fs.writeFileSync(sendmail, `#!/bin/sh\ncat >> '${mailbox}'\n`, { mode: 0o755 });
  procs.push(spawn('php', ['-d', 'sendmail_path=' + sendmail, '-S', '127.0.0.1:' + phpPort, '-t', phpDir], { stdio: 'ignore' }));
  await sleep(500);
  return { server, url };
}

/* ---------------------------------------------------------------- trois pilotes, mêmes gestes */
const KEYS = { Space: ' ', Escape: '\uE00C', Tab: '\uE004', Enter: '\uE007', ArrowRight: '\uE014', ArrowLeft: '\uE012', ArrowUp: '\uE013', ArrowDown: '\uE015', Delete: '\uE017', Control: '\uE009', Shift: '\uE008' };

async function chromium() {
  const { chromium } = require('/opt/node-tools/node_modules/playwright');
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--mute-audio'], args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', m => { if (m.type() === 'error') logs.push('console ' + m.text()); });
  return {
    version: browser.version(), logs,
    grant: url => ctx.grantPermissions(['microphone'], { origin: new URL(url).origin }),
    goto: url => page.goto(url),
    js: (code, arg) => page.evaluate(`(${code})(${JSON.stringify(arg === undefined ? null : arg)})`),
    move: (x, y, steps) => page.mouse.move(x, y, { steps: steps || 1 }),
    down: () => page.mouse.down(), up: () => page.mouse.up(),
    key: async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k); for (const m of mods) await page.keyboard.up(m); },
    type: t => page.keyboard.type(t),
    files: (sel, list) => page.locator(sel).first().setInputFiles(list),
    size: (w, h) => page.setViewportSize({ width: w, height: h }),
    shot: f => page.screenshot({ path: f }),
    close: () => browser.close()
  };
}

async function firefox() {
  const exe = process.env.ZIK_FIREFOX;
  if (!exe) throw new Error('ZIK_FIREFOX non défini (exécutable de Firefox)');
  const puppeteer = require(process.env.ZIK_PUPPETEER || 'puppeteer-core');
  const browser = await puppeteer.launch({ browser: 'firefox', executablePath: exe, headless: !process.env.DISPLAY, protocol: 'webDriverBiDi',
    extraPrefsFirefox: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true,
      'browser.download.folderList': 2, 'browser.download.dir': tmp, 'browser.download.useDownloadDir': true,
      /* lecture automatique bloquée comme chez l'utilisateur : seul un vrai geste débloque le son */
      'services.settings.server': 'data:,#remote-settings-dummy/v1', 'network.proxy.type': 0, 'network.captive-portal-service.enabled': false, 'network.connectivity-service.enabled': false,
      'media.autoplay.default': 1, 'media.autoplay.block-webaudio': true } });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const logs = [];
  let at = [0, 0];
  page.on('console', m => { if (m.type() === 'error') logs.push('console ' + m.text()); });
  page.on('pageerror', e => logs.push('pageerror ' + e.message));
  return {
    version: await browser.version(), logs, grant: async () => {},
    goto: url => page.goto(url, { waitUntil: 'load' }),
    js: (code, arg) => page.evaluate(`(${code})(${JSON.stringify(arg === undefined ? null : arg)})`),
    move: async (x, y, steps = 1) => {          /* le protocole veut des coordonnées entières */
      const [x0, y0] = at;
      for (let i = 1; i <= steps; i++) await page.mouse.move(Math.round(x0 + (x - x0) * i / steps), Math.round(y0 + (y - y0) * i / steps));
      at = [x, y];
    },
    down: () => page.mouse.down(), up: () => page.mouse.up(),
    key: async (k, mods = []) => { for (const m of mods) await page.keyboard.down(m); await page.keyboard.press(k === 'Space' ? ' ' : k); for (const m of mods) await page.keyboard.up(m); },
    type: t => page.keyboard.type(t),
    files: async (sel, list) => (await page.$(sel)).uploadFile(...[].concat(list)),
    size: (w, h) => page.setViewport({ width: w, height: h }),
    shot: f => page.screenshot({ path: f }),
    close: () => browser.close()
  };
}

async function webkit() {
  const port = 4600 + process.pid % 200;
  const driver = spawn('WebKitWebDriver', ['--port=' + port], { stdio: 'ignore' });
  procs.push(driver);
  const call = async (method, p, body) => {
    const r = await fetch('http://127.0.0.1:' + port + p, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json' } });
    const j = await r.json();
    if (!r.ok) throw new Error('WebDriver ' + p + ' : ' + (j.value && (j.value.error + ' ' + j.value.message)));
    return j.value;
  };
  for (let i = 0; i < 50; i++) { await sleep(200); try { await call('GET', '/status'); break; } catch (e) { if (i === 49) throw e; } }
  const s = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'MiniBrowser',
    'webkitgtk:browserOptions': { binary: '/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser', args: ['--automation', '--enable-media-stream=true', '--enable-mock-capture-devices=true'] } } } });
  const base = '/session/' + s.sessionId;
  await call('POST', base + '/timeouts', { script: 180000 });
  const mouse = acts => call('POST', base + '/actions', { actions: [{ type: 'pointer', id: 'souris', parameters: { pointerType: 'mouse' }, actions: acts }] });
  let at = [0, 0];
  return {
    version: 'WebKitGTK ' + s.capabilities.browserVersion, logs: [], grant: async () => {},
    goto: url => call('POST', base + '/url', { url }),
    js: async (code, arg) => {
      const r = await call('POST', base + '/execute/async', { script: `var done = arguments[arguments.length - 1];
        Promise.resolve().then(function () { return (${code})(arguments_); }).then(function (v) { done({ v: v === undefined ? null : v }); }, function (e) { done({ e: String(e && e.stack || e) }); });`.replace('var done', 'var arguments_ = arguments[0]; var done'), args: [arg === undefined ? null : arg] });
      if (r.e) throw new Error(r.e);
      return r.v;
    },
    move: async (x, y, steps = 1) => {
      const [x0, y0] = at, acts = [];
      for (let i = 1; i <= steps; i++) acts.push({ type: 'pointerMove', duration: 20, origin: 'viewport', x: Math.round(x0 + (x - x0) * i / steps), y: Math.round(y0 + (y - y0) * i / steps) });
      at = [x, y];
      await mouse(acts);
    },
    down: () => mouse([{ type: 'pointerDown', button: 0 }]), up: () => mouse([{ type: 'pointerUp', button: 0 }]),
    key: (k, mods = []) => {
      const v = KEYS[k] || k, down = mods.map(m => ({ type: 'keyDown', value: KEYS[m] })), up = mods.map(m => ({ type: 'keyUp', value: KEYS[m] })).reverse();
      return call('POST', base + '/actions', { actions: [{ type: 'key', id: 'clavier', actions: [...down, { type: 'keyDown', value: v }, { type: 'keyUp', value: v }, ...up] }] });
    },
    type: t => call('POST', base + '/actions', { actions: [{ type: 'key', id: 'clavier', actions: [...t].flatMap(c => [{ type: 'keyDown', value: c }, { type: 'keyUp', value: c }]) }] }),
    files: async (sel, list) => {
      const el = await call('POST', base + '/element', { using: 'css selector', value: sel });
      await call('POST', base + '/element/' + Object.values(el)[0] + '/value', { text: [].concat(list).join('\n') });
    },
    size: async (w, h) => {
      for (let i = 0; i < 3; i++) {
        const cur = await call('GET', base + '/window/rect');
        const inner = await call('POST', base + '/execute/sync', { script: 'return [innerWidth, innerHeight]', args: [] });
        if (inner[0] === w && inner[1] === h) return;
        await call('POST', base + '/window/rect', { width: cur.width + w - inner[0], height: cur.height + h - inner[1] });
        await sleep(300);
      }
    },
    shot: async f => fs.writeFileSync(f, Buffer.from(await call('GET', base + '/screenshot'), 'base64')),
    close: async () => { await call('DELETE', base).catch(() => {}); driver.kill(); }
  };
}

/* ---------------------------------------------------------------- fichiers d'essai */
function wav(freq, seconds = 1) {
  const n = Math.round(44100 * seconds), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * freq / 44100) * 16000 * (1 - (i % 11025) / 11025)), 44 + i * 2);
  return b;
}
const CRC = new Uint32Array(256).map((_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? 0xEDB88320 ^ (i >>> 1) : i >>> 1; return i; });
const crc = d => { let c = ~0; for (const x of d) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
function zip(files) {
  const locals = [], centrals = [];
  let off = 0;
  for (const [n, data] of files) {
    const name = Buffer.from(n), body = zlib.deflateRawSync(data);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x800, 6); l.writeUInt16LE(8, 8);
    l.writeUInt32LE(crc(data), 14); l.writeUInt32LE(body.length, 18); l.writeUInt32LE(data.length, 22); l.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    locals.push(l, name, body); centrals.push(c, name);
    off += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}
/* SoundFont minimale : un preset, un échantillon bouclé */
function sf2() {
  const chunk = (id, data) => { const h = Buffer.alloc(8); h.write(id); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]); };
  const list = (type, ...c) => chunk('LIST', Buffer.concat([Buffer.from(type), ...c]));
  const rec = (size, fill) => { const b = Buffer.alloc(size); if (fill) fill(b); return b; };
  const LEN = 2000, smpl = rec(LEN * 2 + 92, b => { for (let i = 0; i < LEN; i++) b.writeInt16LE(Math.round(Math.sin(2 * Math.PI * i / 50) * 12000), i * 2); });
  const gen = (op, v) => rec(4, b => { b.writeUInt16LE(op, 0); b.writeInt16LE(v, 2); });
  const named = (size, name, at, bag) => rec(size, b => { b.write(name); b.writeUInt16LE(bag, at); });
  const two = [0, 1].map(i => rec(4, b => b.writeUInt16LE(i, 0)));
  const ibag = [0, 2].map(i => rec(4, b => b.writeUInt16LE(i, 0)));
  const pdta = list('pdta', chunk('phdr', Buffer.concat([named(38, 'Orgue X', 24, 0), named(38, 'EOP', 24, 1)])), chunk('pbag', Buffer.concat(two)), chunk('pmod', rec(10)),
    chunk('pgen', Buffer.concat([gen(41, 0), gen(0, 0)])), chunk('inst', Buffer.concat([named(22, 'orgue', 20, 0), named(22, 'EOI', 20, 1)])), chunk('ibag', Buffer.concat(ibag)), chunk('imod', rec(10)),
    chunk('igen', Buffer.concat([gen(54, 1), gen(53, 0), gen(0, 0)])),
    chunk('shdr', Buffer.concat([rec(46, b => { b.write('sinus'); b.writeUInt32LE(0, 20); b.writeUInt32LE(LEN, 24); b.writeUInt32LE(500, 28); b.writeUInt32LE(1500, 32); b.writeUInt32LE(22050, 36); b[40] = 69; b.writeUInt16LE(1, 44); }), rec(46, b => b.write('EOS'))])));
  const body = Buffer.concat([Buffer.from('sfbk'), list('INFO', chunk('ifil', Buffer.from([2, 0, 1, 0]))), list('sdta', chunk('smpl', smpl)), pdta]);
  return chunk('RIFF', body);
}
const write = (name, data) => { const f = path.join(tmp, name); fs.writeFileSync(f, data); return f; };

/* Niveau réellement envoyé à la sortie son de la machine (sortie factice de pulseaudio). */
function outputPeak(ms) {
  if (spawnSync('pactl', ['info']).status !== 0) return Promise.resolve(null);
  return new Promise(ok => {
    const p = spawn('parec', ['-d', '@DEFAULT_MONITOR@', '--format=s16le', '--rate=44100', '--channels=1', '--latency-msec=50']), parts = [];
    p.stdout.on('data', d => parts.push(d));
    setTimeout(() => { p.kill(); const b = Buffer.concat(parts); let m = 0; for (let i = 0; i + 1 < b.length; i += 2) m = Math.max(m, Math.abs(b.readInt16LE(i))); ok(m / 32768); }, ms);
  });
}

/* Vraie souris du serveur d'affichage : les pilotes de Firefox 136 et de WebKitGTK ne mènent pas un glisser HTML jusqu'au dépôt. */
async function realDrag(js, from, to) {
  const xdo = (...a) => execFileSync('xdotool', a.map(String));
  await js(() => { window.__at = null; addEventListener('mousemove', e => { window.__at = [e.clientX, e.clientY]; }, true); });
  xdo('mousemove', 700, 500); await sleep(100); xdo('mousemove', 701, 501); await sleep(200);
  const at = await js(() => window.__at);
  if (!at) throw new Error('la souris réelle n’atteint pas la page');
  const dx = 701 - at[0], dy = 501 - at[1], go = async (x, y) => { xdo('mousemove', Math.round(x + dx), Math.round(y + dy)); await sleep(60); };
  await go(from.x, from.y); xdo('mousedown', 1); await sleep(100);
  for (const d of [4, 9, 14, 18]) await go(from.x - d, from.y);          /* départ doux, comme une main : un saut annule le glisser de WebKitGTK */
  for (let i = 1; i <= 40; i++) await go(from.x + (to.x - from.x) * i / 40, from.y + (to.y - from.y) * i / 40);
  await go(to.x + 1, to.y); await go(to.x, to.y);
  xdo('mouseup', 1); await sleep(400);
}

/* ---------------------------------------------------------------- le parcours */
(async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.log('dist/ absent : lancer python3 tools/pack.py'); process.exit(1); }
  fs.mkdirSync(SHOTS, { recursive: true });
  const { server, url } = await serve();
  const b = await { chromium, firefox, webkit }[NAME]();
  console.log('Navigateur : ' + NAME + ' ' + b.version);
  await b.grant(url);

  const js = b.js;
  const waitFor = async (code, arg, ms = 30000) => {
    const end = Date.now() + ms;
    for (;;) {
      if (await js(code, arg)) return true;
      if (Date.now() > end) throw new Error('attente dépassée : ' + code.toString().slice(0, 90) + ' ' + JSON.stringify(arg === undefined ? null : arg));
      await sleep(150);
    }
  };
  const visible = sel => js(s => [...document.querySelectorAll(s)].some(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'), sel);
  /* centre de l'élément (repéré par sélecteur, et au besoin par son texte), amené à l'écran */
  const spot = async (sel, text) => {
    await waitFor(([s, t]) => [...document.querySelectorAll(s)].some(e => e.getClientRects().length && (!t || e.textContent.trim() === t)), [sel, text || null]);
    return js(([s, t]) => {
      const e = [...document.querySelectorAll(s)].find(x => x.getClientRects().length && (!t || x.textContent.trim() === t));
      e.scrollIntoView({ block: 'center', inline: 'center' });
      const r = e.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height, left: r.left, top: r.top };
    }, [sel, text || null]);
  };
  const clickAt = async (x, y) => { await b.move(Math.round(x), Math.round(y)); await b.down(); await b.up(); };
  const click = async (sel, text) => { const p = await spot(sel, text); await clickAt(p.x, p.y); await sleep(120); };
  const drag = async (from, to) => { await b.move(from.x, from.y); await b.down(); await b.move(from.x + 8, from.y, 2); await b.move(to.x, to.y, 8); await b.up(); await sleep(300); };
  const step = async (label, fn) => {
    try { const r = await fn(); check(r !== false && !(r && r.ko), label, r && typeof r === 'object' ? r : undefined); }
    catch (e) { check(false, label, e.message.split('\n')[0]); await js(() => { for (const d of document.querySelectorAll('dialog[open]')) d.close(); }).catch(() => {}); }
  };
  const level = () => js(async () => { let m = 0; for (let i = 0; i < 30; i++) { await new Promise(ok => setTimeout(ok, 50)); m = Math.max(m, window.__eng.meter().peak); } return m; });
  const closeDialogs = async () => { for (let i = 0; i < 4 && await js(() => !!document.querySelector('dialog[open]')); i++) { await b.key('Escape'); await sleep(200); } };
  /* clique puis attend le fichier que la page enregistre */
  const download = async (fn, ext, ms = 180000) => {
    const n = await js(() => window.__t.dl.length);
    await fn();
    await waitFor(k => window.__t.dl.length > k, n, ms);
    const d = await js(k => window.__t.dl[k], n);
    const data = Buffer.from(d.b64, 'base64');
    if (!d.name.endsWith(ext) || data.length !== d.size || !d.size) throw new Error(d.name + ' ' + d.size);
    return data;
  };
  const shot = n => b.shot(path.join(SHOTS, n + '.png'));
  const tabs = async (list, suffix) => {
    for (const id of list) await step('onglet ' + id + ' ' + suffix, async () => {
      await click('#tabbtn-' + id);
      await waitFor(i => !document.querySelector('#view-' + i).hidden, id);
      await sleep(600);
      const wide = await js(() => ({ de: document.documentElement.scrollWidth - innerWidth }));
      await js(() => scrollTo(0, 0));
      await shot(suffix + '-' + id);
      return wide.de > 1 ? { ko: true, depassement_horizontal: wide.de } : true;
    });
  };
  const project = () => js(() => Zik.app.history.get());
  const library = () => js(async () => (await Zik.library.list()).map(s => s.name));
  const reload = async () => { await b.goto(url); await waitFor(() => !!(window.Zik && Zik.app && document.querySelector('#tablist [role=tab]'))); await sleep(500); };

  await b.size(1440, 900);
  await reload();
  await step('chargement', async () => {
    const r = await js(() => ({ sec: isSecureContext, idb: !!window.indexedDB, t: Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd) }));
    return r.sec && r.idb ? r : { ko: true, ...r };
  });
  await click('#introclose').catch(() => {});

  await step('lecture après un vrai clic : contexte actif, AudioWorklet, niveau non nul', async () => {
    await click('#play');
    await waitFor(() => window.__eng && window.__eng.playing && window.__eng.ctx.state === 'running');
    /* Chromium sans écran n'envoie rien à pulseaudio : la sortie réelle n'est lue que pour Firefox et WebKit */
    const meter = await level(), out = NAME === 'chromium' ? null : await outputPeak(2000);
    const r = await js(() => ({ sr: window.__eng.ctx.sampleRate, worklet: !!window.__eng.graph, manquants: window.__eng.missing }));
    await click('#play');
    return meter > 0.01 && (out === null || out > 0.01) && !r.manquants.length ? { meter: +meter.toFixed(3), sortie: out === null ? 'non mesurée' : +out.toFixed(3), sr: r.sr } : { ko: true, meter, out, ...r };
  });
  await step('grille : un clic allume un pas, Ctrl+Z l’annule', async () => {
    const before = JSON.stringify((await project()).patterns[0].drums);
    await click('#drums .cell');
    const after = JSON.stringify((await project()).patterns[0].drums);
    await b.key('z', ['Control']); await sleep(300);
    const undone = JSON.stringify((await project()).patterns[0].drums);
    return before !== after && undone === before ? true : { ko: true, change: before !== after, annule: undone === before };
  });
  await step('raccourcis : Espace, ?, Échap, flèches', async () => {
    await click('.brand');
    await b.key('Space'); await waitFor(() => window.__eng.playing);
    await b.key('Space'); await waitFor(() => !window.__eng.playing);
    await b.type('?'); await waitFor(() => !!document.querySelector('dialog[open]'));
    await b.key('Escape'); await waitFor(() => !document.querySelector('dialog[open]'));
    await click('#drums .cell');
    const a = await js(() => [...document.querySelectorAll('#drums .cell')].indexOf(document.activeElement));
    await b.key('ArrowRight');
    const c = await js(() => [...document.querySelectorAll('#drums .cell')].indexOf(document.activeElement));
    await b.key('z', ['Control']);
    return c >= 0 && c !== a ? true : { ko: true, avant: a, apres: c };
  });
  await step('cadre de focus : absent après un clic, présent au clavier', async () => {
    await click('#follow'); await click('#follow');
    const mouse = await js(() => getComputedStyle(document.activeElement).outlineStyle);
    await b.key('Tab');
    const keyb = await js(() => ({ tag: document.activeElement.tagName, o: getComputedStyle(document.activeElement).outlineStyle }));
    return mouse === 'none' && keyb.o !== 'none' ? true : { ko: true, souris: mouse, clavier: keyb };
  });
  await tabs(['groovebox', 'sons', 'decoupe', 'synthe', 'partition'], 'simple-1440');
  await click('#tabbtn-groovebox');

  await step('frise : ajouter des blocs, les déplacer à la souris', async () => {
    await click('#addchain');
    await click('#patdup');
    await click('#addchain');
    const before = (await project()).chain.join();
    const first = await spot('.arr-block[data-i="0"]'), moved = await spot('.arr-block[data-i="4"]'), target = { x: Math.round(first.x - 12), y: first.y };          /* moitié gauche du bloc, loin du bord défilant */
    if (NAME === 'chromium') await drag(moved, target); else await realDrag(js, moved, target);
    const after = (await project()).chain.join();
    return before !== after ? { avant: before, apres: after } : { ko: true, chaine: before };
  });
  await step('automation : poser un point, le déplacer à la souris', async () => {
    await click('#autotoggle');
    await js(() => { const s = document.querySelector('#autopick'); s.value = 'dj'; s.dispatchEvent(new Event('change')); });
    const box = await spot('.arr-lane[data-key="dj"]');
    await clickAt(box.left + 40, box.top + 20);
    await sleep(600);
    const p1 = (await project()).auto.dj;
    const pt = await spot('.arr-lane[data-key="dj"] .pt');
    await drag(pt, { x: pt.x + 80, y: pt.y + 15 });
    const p2 = (await project()).auto.dj;
    return p1 && p2 && JSON.stringify(p1) !== JSON.stringify(p2) ? { p1, p2 } : { ko: true, p1, p2 };
  });
  await step('lecture en mode Morceau : la tête avance', async () => {
    await click('button[data-mode=song]');
    await click('#play'); await waitFor(() => window.__eng.playing);
    await sleep(800);
    const x1 = await js(() => document.querySelector('.arr-head').style.transform);
    await sleep(700);
    const x2 = await js(() => document.querySelector('.arr-head').style.transform);
    await shot('morceau');
    await click('#play'); await click('button[data-mode=pattern]');
    return x1 !== x2 ? true : { ko: true, x1, x2 };
  });
  await step('métronome et décompte', async () => {
    await click('#metro'); await click('#metromore'); await click('#countin'); await click('#metromore');
    await click('#rec');
    await waitFor(() => window.__eng.playing);
    const n = await js(() => window.__eng.countingIn());
    await js(() => Zik.app.stop());
    await click('#rec'); await click('#metro'); await click('#metromore'); await click('#countin'); await click('#metromore');
    await js(() => Zik.app.stop());
    return n > 0.5 ? { decompte_s: +n.toFixed(2) } : { ko: true, decompte: n };
  });

  await click('#export'); await click('#exppat');
  await step('export WAV', async () => { const d = await download(() => click('#expwav'), '.wav'); let m = 0; for (let i = 44; i + 2 < d.length; i += 3 * 97) m = Math.max(m, Math.abs(d.readIntLE(i, 3)) / 8388608); return d.slice(0, 4).toString() === 'RIFF' && m > 0.05 ? { octets: d.length, crete: +m.toFixed(2) } : { ko: true, m }; });
  await step('pistes séparées (.zip)', async () => { const d = await download(() => click('#expstems'), '.zip'); return d.slice(0, 2).toString() === 'PK' ? { octets: d.length } : false; });
  await step('export MIDI', async () => (await download(() => click('#expmidi'), '.mid')).slice(0, 4).toString() === 'MThd');
  await step('export du projet .json', async () => !!JSON.parse(String(await download(() => click('#expjson'), '.json'))));
  await click('#expdlg .dlg-head .btn');

  await step('import de sons : wav, mp3, zip et SoundFont', async () => {
    const dir = path.join(DIST, 'samples', 'packs'), index = JSON.parse(fs.readFileSync(path.join(dir, 'index.json')));
    const [file, off, len] = Object.entries(index).find(([k]) => k.endsWith('.mp3'))[1];
    const mp3 = write('essai-mp3.mp3', fs.readFileSync(path.join(dir, file)).subarray(off, off + len));
    const kit = write('Kit X.zip', zip([['Kicks/kick.wav', wav(60, 0.3)], ['Snare/snare.wav', wav(220, 0.3)], ['Hats/closed hat.wav', wav(6000, 0.2)]]));
    const done = [];
    for (const [input, f, expect] of [['#imp-files', write('essai-wav.wav', wav(440)), 'essai-wav'], ['#imp-files', mp3, 'essai-mp3'], ['#imp-zip', kit, 'kick']]) {
      await click('#importbtn'); await waitFor(() => !!document.querySelector('#impdrop'));
      await b.files(input, f);
      await waitFor(async n => (await Zik.library.list()).some(s => s.name === n), expect);
      done.push(expect);
      await sleep(500); await closeDialogs();
    }
    await click('#importbtn'); await waitFor(() => !!document.querySelector('#imp-sf2'));
    await b.files('#imp-sf2', write('essai.sf2', sf2()));
    await waitFor(() => !!document.querySelector('#sf2dlg .sf-list li'));
    for (const n of await js(() => [...document.querySelectorAll('#sf2dlg input[type=checkbox]')].map((e, i) => (e.checked ? null : i)).filter(i => i !== null))) await js(i => document.querySelectorAll('#sf2dlg input[type=checkbox]')[i].click(), n);
    const before = (await library()).length;
    await click('#sfgo');
    await waitFor(async k => (await Zik.library.list()).length > k, before);
    await sleep(500); await closeDialogs();
    return { sons: (await library()).length };
  });
  await step('glisser-déposer de fichiers (évènement fabriqué dans la page)', async () => {
    await click('#importbtn'); await waitFor(() => !!document.querySelector('#impdrop'));
    await js(b64 => {
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'essai-depose.wav', { type: 'audio/wav' }));
      for (const t of ['dragover', 'drop']) document.querySelector('#impdrop').dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, wav(330, 0.3).toString('base64'));
    await waitFor(async () => (await Zik.library.list()).some(s => s.name === 'essai-depose'));
    await sleep(500); await closeDialogs();
    return true;
  });
  await step('découpe : charger un fichier, onde et lecture', async () => {
    await click('#tabbtn-decoupe');
    await b.files('#view-decoupe input[type=file]', write('boucle.wav', wav(200, 2)));
    await waitFor(() => !!document.querySelector('#view-decoupe .sl-wave'));
    await sleep(1000);
    await shot('decoupe-fichier');
    return true;
  });
  await step('micro : enregistrement d’une prise (micro simulé)', async () => {
    const before = (await library()).length;
    await click('#view-decoupe button', 'Enregistrer au micro');
    await waitFor(() => /Micro prêt|refusé|Aucun micro|pas disponible|occupé/.test(document.querySelector('#view-decoupe').textContent), null, 15000);
    if (!await js(() => /Micro prêt/.test(document.querySelector('#view-decoupe').textContent))) return { ko: true, message: 'micro indisponible dans ce pilote' };
    await click('#view-decoupe button', 'Démarrer');
    await sleep(3000);
    await click('#view-decoupe button', 'Arrêter');
    await sleep(2000);
    const msg = await js(() => (document.querySelector('#view-decoupe').textContent.match(/Prise trop courte[^.]*\.|La prise est silencieuse[^.]*\./) || [''])[0]);
    return (await library()).length > before ? true : { ko: true, msg };
  });
  await closeDialogs();

  await step('thèmes : clair, sombre et toutes les couleurs', async () => {
    await click('#tabbtn-groovebox'); await click('#settings'); await click('#set-tab-apparence');
    const skins = await js(() => [...document.querySelectorAll('.skin')].map(e => e.dataset.skinChoice));
    for (const t of ['dark', 'light']) {
      await js(v => { const s = document.querySelector('#theme'); s.value = v; s.dispatchEvent(new Event('change')); }, t);
      for (const s of skins) await click('.skin[data-skin-choice="' + s + '"]');
    }
    await js(() => { const s = document.querySelector('#theme'); s.value = 'dark'; s.dispatchEvent(new Event('change')); });
    await shot('reglages');
    await closeDialogs();
    await shot('sombre');
    return { couleurs: skins.length };
  });

  await step('mentions légales, crédits, formulaire de contact envoyé', async () => {
    await click('#lk-legal'); await waitFor(() => !!document.querySelector('#legal-contact')); await closeDialogs();
    await click('#lk-credits'); await waitFor(() => document.querySelectorAll('#credits li').length > 3); await closeDialogs();
    await click('#lk-contact'); await waitFor(() => !!document.querySelector('#ct-nom'));
    await click('#ct-nom'); await b.type('Essai');
    await click('#ct-email'); await b.type('essai@exemple.org');
    await click('#ct-message'); await b.type('Message de test, avec des espaces.');
    await shot('contact');
    await sleep(3500);
    await click('#ct-send');
    await waitFor(() => !!document.querySelector('#ct-done') || !!(document.querySelector('#ct-msg') || {}).textContent && !/Envoi en cours/.test(document.querySelector('#ct-msg').textContent));
    const msg = await js(() => (document.querySelector('#ct-done') || document.querySelector('#ct-msg')).textContent);
    await closeDialogs();
    return /envoyé, merci/.test(msg) && fs.existsSync(mailbox) ? true : { ko: true, msg };
  });

  await step('mode avancé : confirmation, onglet Code', async () => {
    await click('#advanced'); await click('dialog[open] .btn.accent');
    await waitFor(() => document.documentElement.classList.contains('avance'));
    return true;
  });
  await tabs(['groovebox', 'sons', 'decoupe', 'synthe', 'code', 'partition'], 'avance-1440');
  await step('synthé : son tenu, façade, courbes, chaîne, carré, câbles', async () => {
    await click('#tabbtn-synthe');
    await click('.mo-hold'); const v = await level(); await click('.mo-hold');
    for (const n of ['Façade', 'Courbes', 'Chaîne', 'Carré', 'Câbles']) { await click('#view-synthe button', n); await sleep(400); await shot('synthe-' + n); }
    return v > 0.005 ? { niveau: +v.toFixed(3) } : { ko: true, v };
  });
  await step('code : langage Zik appliqué', async () => {
    await click('#tabbtn-code');
    await click('.co-lang:not([hidden]) .co-apply'); await sleep(800);
    return true;
  });
  await step('Strudel : lecture puis export WAV', async () => {
    await click('[data-lang=strudel]');
    await js(() => { const s = document.querySelector('select[aria-label="Charger un exemple Strudel"]'); s.value = 'acid'; s.dispatchEvent(new Event('change')); });
    await sleep(300);
    await closeDialogs();
    await click('.co-lang:not([hidden]) .co-apply');
    await waitFor(() => window.__eng.playing && /joue ce texte/.test(document.querySelector('.co-lang:not([hidden]) .co-status').textContent));
    await click('.st-solo .btn:nth-child(2)');
    const v = await level();
    await shot('strudel');
    await click('#tabbtn-groovebox');
    await click('#export'); await click('#exppat');
    const d = await download(() => click('#expwav'), '.wav');
    await click('#expdlg .dlg-head .btn');
    await click('#tabbtn-code'); await click('.st-stop'); await click('[data-lang=zik]');
    return v > 0.05 && d.length > 1000 ? { niveau: +v.toFixed(3) } : { ko: true, v };
  });
  await step('partition : gravure, police musicale, exports', async () => {
    await click('#tabbtn-partition');
    await waitFor(() => !!document.querySelector('.sc-sys svg .vf-stavenote'));
    const music = await js(async () => { await document.fonts.ready; return [...document.fonts].some(f => /Bravura/.test(f.family) && f.status === 'loaded'); });
    await download(() => click('#sc-svg'), '.svg');
    await download(() => click('#sc-xml'), '.musicxml');
    return music ? true : { ko: true, police: false };
  });

  await step('sauvegarde complète, stockage vidé, restauration complète', async () => {
    await click('#tabbtn-groovebox');
    await click('#pmore'); await click('#nm-save');
    await click('#saveasname'); await b.key('a', ['Control']); await b.type('Essai X');
    await click('#saveasok'); await sleep(400);
    await click('#settings'); await click('#set-tab-sauvegarde');
    const before = (await library()).sort();
    const data = await download(() => click('#backupall'), '.zip');
    const file = write('sauvegarde.zip', data);
    await closeDialogs();
    await js(async () => {
      for (const s of await Zik.library.list()) await Zik.library.remove(s.id);
      for (const p of Zik.state.listSaved()) Zik.state.removeSaved(p.id);
    });
    const empty = (await library()).length;
    await reload();
    await click('#settings'); await waitFor(() => !!document.querySelector('#restorefile'));
    await b.files('#restorefile', file);
    await waitFor(() => !!document.querySelector('#restorego'));
    await click('#restorego');
    await waitFor(() => !!document.querySelector('#restored'), null, 60000);
    const after = (await library()).sort(), saved = await js(() => Zik.state.listSaved().map(p => p.name));
    await closeDialogs();
    await reload();
    const kept = (await library()).length;
    return empty === 0 && after.join() === before.join() && kept === after.length && saved.includes('Essai X') ? { sons: kept, projets: saved.length, octets: data.length } : { ko: true, empty, before, after, kept, saved };
  });

  for (const [w, h] of [[1280, 720]]) {
    await b.size(w, h); await sleep(400);
    await tabs(['groovebox', 'sons', 'decoupe', 'synthe', 'code', 'partition'], 'avance-' + w);
    await click('#advanced'); await sleep(500);
    await tabs(['groovebox', 'sons', 'decoupe', 'synthe', 'partition'], 'simple-' + w);
  }

  const t = await js(() => ({ errors: window.__t.errors, csp: window.__t.csp }));
  const errors = [...new Set([...t.errors, ...b.logs])];
  check(!t.csp.length, 'aucune violation CSP', t.csp.length ? [...new Set(t.csp)] : undefined);
  check(!errors.length, 'aucune erreur ni avertissement dans la console (depuis le dernier chargement)', errors.length ? errors.slice(0, 10) : undefined);
  await b.close(); server.close();
  console.log('Captures : ' + SHOTS);
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
