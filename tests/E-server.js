/* Serveur statique de test : sert app/, avec des doublures pour les fichiers pas encore écrits. */
const http = require('http'), fs = require('fs'), path = require('path');
const APP = path.join(__dirname, '..', 'app');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
module.exports = (opts = {}) => new Promise(resolve => {
  const mocked = new Set();
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0]).slice(1) || 'index.html';
    let file = path.join(APP, path.normalize(rel));
    let body = null;
    if ((opts.drop || []).includes(rel)) { mocked.add(rel); body = ''; }
    else if (!fs.existsSync(file)) {
      mocked.add(rel);
      if (rel === 'js/engine.js') body = fs.readFileSync(path.join(__dirname, 'E-mock-engine.js'));
      else if (/\.(js|css)$/.test(rel)) body = '';
    } else body = fs.readFileSync(file);
    if (body === null) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(rel)] || 'application/octet-stream' });
    res.end(body);
  });
  server.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + server.address().port + '/', server, mocked }));
});
