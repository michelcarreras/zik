/* Ordinateur modeste (Chromium, 1280x720) : poids transféré, chargement, fluidité pendant la lecture, sous-alimentation
   audio avec un morceau chargé (toutes pistes, réverbe, unisson) et durée d'un export. Affiche des mesures, n'échoue
   que sur une erreur, une note en retard ou un craquement compté par le navigateur.
   python3 tools/pack.py && node tests/X-modeste.js [adresse d'un serveur qui sert déjà dist/]
   Sans adresse : un apache2 local sert dist/ avec deploy/.htaccess (compression comprise).
   Le ralentissement « CDP » ne touche que le fil principal ; le cas « un seul cœur » (taskset) bride aussi l'audio
   et les Workers. Un vrai vieil ordinateur reste à essayer. */
'use strict';
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, spawnSync } = require('child_process');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const ROOT = path.join(__dirname, '..'), DIST = path.join(ROOT, 'dist');
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zik-X-m-'));
let fails = 0, apache = null;
const check = (ok, label) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label); if (!ok) fails++; };

async function serve() {
  const port = 8600 + process.pid % 90, mods = '/usr/lib/apache2/modules/';
  const site = path.join(tmp, 'site');
  fs.cpSync(DIST, site, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'deploy', '.htaccess'), path.join(site, '.htaccess'));
  spawnSync('chmod', ['-R', 'a+rX', tmp]);
  const conf = path.join(tmp, 'apache.conf');
  fs.writeFileSync(conf, ['mpm_event', 'authz_core', 'mime', 'headers', 'filter', 'deflate', 'dir'].map(m => `LoadModule ${m}_module ${mods}mod_${m}.so`).join('\n') +
    `\nServerName 127.0.0.1\nListen 127.0.0.1:${port}\nPidFile ${tmp}/pid\nErrorLog ${tmp}/erreurs\nUser www-data\nGroup www-data\nTypesConfig /etc/mime.types\nDirectoryIndex index.html\n` +
    `DocumentRoot ${site}\n<Directory ${site}>\nAllowOverride All\nRequire all granted\n</Directory>\n`);
  apache = spawn('apache2', ['-f', conf, '-DFOREGROUND'], { stdio: 'inherit' });
  await sleep(1000);
  return 'http://127.0.0.1:' + port + '/';
}

/* le morceau lourd : toutes les pistes, réverbe et délai à fond, unisson 7 voix, huit voix de batterie */
const HEAVY = p => {
  for (const t of ['bass', 'chords', 'lead']) Object.assign(p.params[t], { uni: 7, spread: 25, width: 1 });
  for (const m of Object.values(p.mix)) Object.assign(m, { rev: 0.6, dly: 0.4, mute: false });
  p.fx.revTime = 1; p.master.drive = 0.4; p.master.glue = 0.6;
  for (const pat of p.patterns) {
    for (const v of Object.keys(pat.drums)) for (let s = 0; s < 64; s += 2) pat.drums[v][s] = 0.8;
    for (let s = 0; s < 64; s += 4) pat.chords[s] = { n: [53, 56, 60, 63], v: 0.8, len: 6 };
    for (let s = 0; s < 64; s += 2) { pat.lead[s] = { n: 72 + s % 7, v: 0.8, len: 3 }; pat.bass[s] = { n: 41 + s % 5, v: 0.8, len: 2, slide: false }; }
  }
};

async function run(url, label, rate, oneCore, light, quality) {
  const opts = { ignoreDefaultArgs: ['--mute-audio'], args: ['--enable-blink-features=AudioContextPlayoutStats,AudioContextPlaybackStats'] };
  if (oneCore) {
    const wrap = path.join(tmp, 'un-coeur.sh');
    fs.writeFileSync(wrap, `#!/bin/sh\nexec taskset -c 0 '${chromium.executablePath()}' "$@"\n`, { mode: 0o755 });
    opts.executablePath = wrap;
  }
  const browser = await chromium.launch(opts);
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, acceptDownloads: true })).newPage();
  page.setDefaultTimeout(300000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  let bytes = 0;
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await page.addInitScript(q => { localStorage.setItem('zik.qualite', q); localStorage.setItem('zik.qualite.non', '1'); }, quality || 'complet');
  await page.addInitScript(() => {
    localStorage.setItem('zik.help', 'vu');
    window.__long = [];
    new PerformanceObserver(l => { for (const e of l.getEntries()) window.__long.push(e.duration); }).observe({ entryTypes: ['longtask'] });
    let Real;
    window.Zik = window.Zik || {};
    Object.defineProperty(window.Zik, 'Engine', { configurable: true, set: v => { Real = v; }, get: () => Real && class extends Real {
      constructor() { super(); window.__eng = this; }
      _tick() { if (this.playing) { const m = this._next - this.ctx.currentTime; window.__margin = Math.min(window.__margin === undefined ? 9 : window.__margin, m); } super._tick(); }
    } });
  });
  const res = { cas: label };
  let t = Date.now();
  await page.goto(url);
  await page.waitForSelector('#tablist [role=tab]');
  await page.waitForLoadState('networkidle');
  res.chargement_ms = Math.round(await page.evaluate(() => performance.getEntriesByType('navigation')[0].loadEventEnd));
  res.transfert_ouverture_Ko = Math.round(bytes / 1024);
  t = Date.now();
  await page.click('#play');
  await page.waitForFunction(() => window.__eng && window.__eng.playing);
  res.premier_son_ms = Date.now() - t;
  await page.click('#play');
  res.transfert_avec_sons_Ko = Math.round(bytes / 1024);

  if (!light) await page.evaluate(`Zik.app.history.commit('essai lourd', ${HEAVY})`);
  await page.click('button[data-mode=song]');
  await page.click('#play');
  await page.waitForTimeout(3000);
  const stats = () => page.evaluate(() => {
    const c = window.__eng.ctx, s = c.playbackStats || c.playoutStats;
    return s ? { n: s.underrunEvents !== undefined ? s.underrunEvents : s.fallbackFramesEvents, d: s.underrunDuration !== undefined ? s.underrunDuration : s.fallbackFramesDuration } : null;
  });
  const before = await stats();
  const frames = await page.evaluate(async () => {
    window.__long = []; window.__margin = 9;
    const gaps = [], end = performance.now() + 15000;
    let last = performance.now();
    await new Promise(ok => requestAnimationFrame(function f(now) { gaps.push(now - last); last = now; if (now < end) requestAnimationFrame(f); else ok(); }));
    gaps.sort((a, b) => a - b);
    return { fps: Math.round(1000 / (gaps.reduce((a, b) => a + b, 0) / gaps.length)), p95: Math.round(gaps[Math.floor(gaps.length * 0.95)]),
      longues: window.__long.length, pire: Math.round(Math.max(0, ...window.__long)), marge: Math.round(window.__margin * 1000) };
  });
  const after = await stats();
  Object.assign(res, { images_par_s: frames.fps, image_p95_ms: frames.p95, taches_longues_15s: frames.longues, pire_tache_ms: frames.pire,
    avance_min_sequenceur_ms: frames.marge,
    craquements_15s: after && before ? after.n - before.n : 'non mesurable', craquements_ms: after && before ? Math.round((after.d - before.d) * 1000) : '' });
  /* réaction à un clic pendant la lecture : d'une case à l'image suivante */
  res.clic_ms = Math.round(await page.evaluate(() => new Promise(ok => {
    const t = performance.now(); document.querySelector('#drums .cell').click(); requestAnimationFrame(() => requestAnimationFrame(() => ok(performance.now() - t)));
  })));
  await page.click('#play');
  await page.click('button[data-mode=pattern]');
  await page.click('#export'); await page.check('#exppat');
  t = Date.now();
  await Promise.all([page.waitForEvent('download'), page.click('#expwav')]);
  res.export_motif_2_boucles_s = +((Date.now() - t) / 1000).toFixed(1);
  console.log(JSON.stringify(res));
  check(!errors.length, label + ' : aucune erreur ' + errors.slice(0, 3).join(' | '));
  check(frames.marge > 0, label + ' : aucune note programmée en retard');
  check(!(after && before && after.n > before.n), label + ' : aucun craquement compté');
  await browser.close();
}

(async () => {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) { console.log('dist/ absent : lancer python3 tools/pack.py'); process.exit(1); }
  const url = process.argv[2] || await serve();
  try {
    await run(url, 'sans frein', 1, false);
    await run(url, 'fil principal 4x plus lent', 4, false);
    await run(url, 'fil principal 6x plus lent', 6, false);
    await run(url, 'un seul cœur, morceau lourd', 1, true);
    await run(url, 'un seul cœur, morceau de départ', 1, true, true);
    await run(url, 'un seul cœur et 4x, morceau de départ', 4, true, true);
    await run(url, 'un seul cœur et 4x, morceau lourd', 4, true);
    await run(url, '6x plus lent, mode Léger', 6, false, false, 'leger');
    await run(url, 'un seul cœur, morceau lourd, mode Léger', 1, true, false, 'leger');
    await run(url, 'un seul cœur et 4x, morceau lourd, mode Léger', 4, true, false, 'leger');
  } finally { if (apache) apache.kill(); }
  console.log(fails ? fails + ' échec(s)' : 'Tout passe.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); if (apache) apache.kill(); process.exit(1); });
