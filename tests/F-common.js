/* Outils communs aux tests du lot F : serveur local, navigateur, page avec moteur factice. */
const fs = require('fs'), path = require('path'), http = require('http');
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const APP = path.join(__dirname, '../app');

// Moteur et application factices : seuls state.js, library.js et la découpe sont réels.
const HARNESS = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="style.css"><link rel="stylesheet" href="tab-slicer.css"></head>
<body style="display:block;margin:0;background:var(--bg);color:var(--ink);font-family:var(--font)"><div id="host" style="padding:8px;display:block"></div>
<script src="js/state.js"></script><script src="js/library.js"></script><script src="js/generator.js"></script><script src="js/tab-slicer.js"></script>
<script>
window.calls = [];
const engine = {
  playing: false, t0: 0,
  async loadFor() {},
  async render(p) {
    const sr = 44100, step = 60 / p.bpm / 4, bars = p.patterns[0].bars, buf = new AudioBuffer({ length: Math.round(bars * 16 * step * sr) + 100, sampleRate: sr, numberOfChannels: 2 });
    for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); let r = 1;
      for (let s = 0; s < bars * 16; s += 2) { const at = Math.round(s * step * sr);
        for (let i = 0; i < 5000; i++) { r = (r * 48271) % 2147483647; const t = i / sr;
          d[at + i] += s % 8 === 0 ? .8 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t * 20) : (r / 1073741823 - 1) * (s % 8 === 4 ? .5 : .15) * Math.exp(-t * (s % 8 === 4 ? 30 : 90)); } } }
    return buf;
  },
  play() { this.playing = true; this.t0 = performance.now(); calls.push(['play']); },
  stop() { this.playing = false; },
  queueSlot() {},
  position() { const s = 60 / history_.get().bpm / 4; return { slot: 0, step: Math.floor((performance.now() - this.t0) / 1000 / s) % (history_.get().patterns[0].bars * 16), playing: this.playing }; },
  playSlice(i, v) { calls.push(['slice', i, v]); },
  buffer() { return null; }
};
const history_ = Zik.state.history(Zik.state.create());
window.app = { engine, history: history_, ensureAudio: async () => {}, toast: t => calls.push(['toast', t]), confirm: async () => true, goTo() {}, save: async () => {} };
window.mountTab = () => { const t = Zik.tabs[0]; t.mount(document.getElementById('host'), app); t.show(); };
</script></body></html>`;

async function start(opts = {}) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    if (url === '/harness.html') { res.setHeader('content-type', 'text/html'); return res.end(HARNESS); }
    const file = path.join(APP, url === '/' ? 'index.html' : url);
    fs.readFile(file, (err, data) => {
      if (err) { res.statusCode = 404; return res.end(); }
      const type = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.wav': 'audio/wav' }[path.extname(file)];
      if (type) res.setHeader('content-type', type);
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  async function page(o = {}) {
    const ctx = await browser.newContext(Object.assign({ permissions: ['microphone'] }, o));
    await ctx.route(/fonts\.(googleapis|gstatic)/, r => r.abort());
    const p = await ctx.newPage();
    p.errors = [];
    p.on('pageerror', e => p.errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) p.errors.push(m.text()); });
    return p;
  }
  return { base, page, browser, close: async () => { await browser.close(); server.close(); } };
}

let failed = 0;
function ok(c, msg) { console.log((c ? 'ok   ' : 'ÉCHEC ') + msg); if (!c) failed++; }
module.exports = { start, ok, failures: () => failed };
