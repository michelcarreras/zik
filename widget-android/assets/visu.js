/* La visualisation de Zik (app/js/visu.js), seule et en plein écran. Le son vient de l'application Android
   (window.Android). L'image se calcule en petit et rapetisse encore si le téléphone peine, puis les barres. */
(function () {
'use strict';
const $ = (id) => document.getElementById(id);
const natif = window.Android;
const PERIODE = 1000 / 30;
const PIXELS = [330000, 220000, 140000, 90000];   // taille de l'image des formes, du plus fin au plus léger
const CYCLE = 45000, FONDU = 1.5, BANDES = 32, BAS = 40, TAUX = 44100;

const formes = $('formes'), barres = $('barres'), commandes = $('commandes');
const octets = new Uint8Array(1024).fill(128);
const retenu = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const retenir = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* vaut pour cette fois */ } };

let mode = retenu('mode') === 'barres' ? 'barres' : 'formes';
let niveau = Math.min(PIXELS.length - 1, Math.max(0, Number(retenu('niveau')) || 0));
let viz = null, liste = window.zikVisuels || [], index = 0, depuis = 0, dernier = 0, mesure = null;
let cacher = 0, message = '', derniereInfo = 0;

function dire(texte) { message = texte; montrer(); }

/* ---------- formes ---------- */
function taille() {
  const w = innerWidth || 360, h = innerHeight || 640;
  const k = Math.min(1, Math.sqrt(PIXELS[niveau] / (w * h)));
  return { width: Math.max(2, Math.round(w * k)), height: Math.max(2, Math.round(h * k)) };
}
function redimensionner() {
  mesure = null;
  if (!viz) return;
  const d = taille();
  formes.width = d.width; formes.height = d.height;
  viz.setRendererSize(d.width, d.height);
}
function creer() {
  if (viz) return true;
  try {
    if (!formes.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false })) return false;
    const B = window.butterchurn.default || window.butterchurn;
    const d = taille();
    formes.width = d.width; formes.height = d.height;
    viz = B.createVisualizer(null, formes, Object.assign({ pixelRatio: 1, textureRatio: 1, meshWidth: 32, meshHeight: 24 }, d));
    index = Math.floor(Math.random() * liste.length);
    charger(0);
    return true;
  } catch (e) { viz = null; return false; }
}
function charger(fondu) {
  const v = liste[index];
  const p = Object.assign({}, v.visuel, { shapes: v.visuel.shapes.map(x => Object.assign({}, x)), waves: v.visuel.waves.map(x => Object.assign({}, x)) });
  viz.loadPreset(p, fondu);
  $('titre').textContent = v.titre + ', de ' + v.auteurs;
  depuis = performance.now();
  mesure = null;
}
function changer(d) {
  if (mode !== 'formes' || !viz) return;
  index = (index + d + liste.length) % liste.length;
  try { charger(FONDU); } catch (e) { choisir('barres', 'Ce visuel ne démarre pas sur ce téléphone.'); }
}

function choisir(m, texte) {
  if (m === 'formes' && !creer()) { m = 'barres'; texte = 'Ce téléphone ne sait pas afficher les formes.'; }
  mode = m;
  formes.hidden = m !== 'formes';
  barres.hidden = m !== 'barres';
  $('mode').textContent = m === 'formes' ? 'Barres' : 'Formes';
  $('titre').hidden = $('prec').hidden = $('suiv').hidden = m !== 'formes';
  mesure = null; depuis = performance.now();
  dire(texte || '');
}

/* L'image ne suit pas : plus petite, et au bout du compte les barres. Le début d'un visuel ne compte pas. */
function surveiller(t, ecart) {
  if (document.hidden || t - depuis < 2000 || ecart > 1000) { mesure = null; return; }
  if (!mesure) mesure = { debut: t, n: 0, somme: 0 };
  mesure.n++; mesure.somme += ecart;
  if (t - mesure.debut < 2500) return;
  const lent = mesure.somme / mesure.n > PERIODE * 1.35;
  mesure = null;
  if (!lent) return;
  if (niveau < PIXELS.length - 1) { niveau++; retenir('niveau', niveau); redimensionner(); depuis = t; }
  else choisir('barres', 'L’image peinait : retour aux barres.');
}

/* ---------- barres : spectre calculé ici à partir de l'onde ---------- */
const N = 1024, re = new Float32Array(N), im = new Float32Array(N), niveaux = new Array(BANDES).fill(0), cretes = new Array(BANDES).fill(0);
function spectre() {
  for (let i = 0; i < N; i++) { re[i] = (octets[i] - 128) / 128 * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1))); im[i] = 0; }
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const wr = Math.cos(-2 * Math.PI / len), wi = Math.sin(-2 * Math.PI / len);
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let k = i; k < i + len / 2; k++) {
        const m = k + len / 2, xr = re[m] * cr - im[m] * ci, xi = re[m] * ci + im[m] * cr;
        re[m] = re[k] - xr; im[m] = im[k] - xi; re[k] += xr; im[k] += xi;
        const c = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = c;
      }
    }
  }
}
function dessinerBarres() {
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr);
  if (barres.width !== W || barres.height !== H) { barres.width = W; barres.height = H; }
  const c = barres.getContext('2d');
  spectre();
  c.clearRect(0, 0, W, H);
  const marge = Math.round(W * 0.04), pas = (W - 2 * marge) / BANDES, large = Math.max(1, Math.round(pas * 0.72));
  const bas = H - Math.round(H * 0.06), place = bas - Math.round(H * 0.12);
  for (let i = 0; i < BANDES; i++) {
    const f0 = BAS * Math.pow(16000 / BAS, i / BANDES), f1 = BAS * Math.pow(16000 / BAS, (i + 1) / BANDES);
    const k0 = Math.floor(f0 / TAUX * N), k1 = Math.min(N / 2, Math.max(k0 + 1, Math.ceil(f1 / TAUX * N)));
    let fort = 0;
    for (let k = k0; k < k1; k++) fort = Math.max(fort, re[k] * re[k] + im[k] * im[k]);
    const db = 10 * Math.log10(fort / (N * N / 16) + 1e-12) + 3 * Math.log2(f0 / 1000);
    const v = Math.max(0, Math.min(1, (db + 52) / 46));   // onde sur 8 bits : environ 50 dB utiles
    niveaux[i] = v > niveaux[i] ? v : Math.max(v, niveaux[i] - 0.05);
    cretes[i] = niveaux[i] >= cretes[i] ? niveaux[i] : Math.max(0, cretes[i] - 0.012);
    const x = Math.round(marge + i * pas), h = Math.max(Math.round(2 * dpr), Math.round(niveaux[i] * place));
    c.fillStyle = '#e8e6e1';
    c.fillRect(x, bas - h, large, h);
    if (cretes[i] > 0.02) { c.fillStyle = '#e5484d'; c.fillRect(x, bas - Math.round(cretes[i] * place) - Math.round(4 * dpr), large, Math.round(2 * dpr)); }
  }
}

/* ---------- boucle ---------- */
function informer() {
  if (!natif) return;
  const s = natif.source();
  $('source').textContent = s === 'telephone' ? 'Son : téléphone' : s === 'micro' ? 'Son : micro' : s === 'refusee' ? 'Autoriser le son' : 'Son : aucun';
  $('note').textContent = s === 'refusee' ? 'Sans l’autorisation « micro », la visualisation n’entend rien. Rien n’est enregistré ni envoyé.' : message;
  if (!commandes.classList.contains('cache')) $('widget').hidden = !natif.widgetAProposer();
}
function image(t) {
  requestAnimationFrame(image);
  if (t - dernier < PERIODE - 4) return;
  const ecart = dernier ? t - dernier : PERIODE;
  dernier = t;
  if (natif) {
    const s = natif.lire();
    for (let i = 0; i < s.length && i < 1024; i++) octets[i] = s.charCodeAt(i);
  }
  if (t - derniereInfo > 1000) { derniereInfo = t; informer(); }
  if (mode === 'barres') return dessinerBarres();
  try { viz.render({ audioLevels: { timeByteArray: octets, timeByteArrayL: octets, timeByteArrayR: octets }, elapsedTime: Math.min(ecart, 100) / 1000 }); }
  catch (e) { viz = null; return choisir('barres', 'Les formes se sont arrêtées.'); }
  surveiller(t, ecart);
  if (t - depuis > CYCLE) changer(1);
}

/* ---------- commandes : un appui les montre, elles s'effacent seules ---------- */
function montrer() {
  commandes.classList.remove('cache');
  clearTimeout(cacher);
  cacher = setTimeout(() => { commandes.classList.add('cache'); message = ''; }, 5000);
  informer();
}
let x0 = null, etaitCache = false;
addEventListener('pointerdown', (e) => { etaitCache = commandes.classList.contains('cache'); x0 = e.target.closest('#commandes') ? null : e.clientX; });
/* l'appui qui fait réapparaître les commandes ne doit pas actionner le bouton qui se trouve là */
commandes.addEventListener('click', (e) => { if (etaitCache) { e.stopPropagation(); e.preventDefault(); } }, true);
addEventListener('pointerup', (e) => {
  if (x0 === null) { montrer(); return; }
  const d = e.clientX - x0; x0 = null;
  if (Math.abs(d) > 50) changer(d < 0 ? 1 : -1);
  else if (commandes.classList.contains('cache')) montrer();
  else { commandes.classList.add('cache'); message = ''; }
});
$('prec').onclick = () => changer(-1);
$('suiv').onclick = () => changer(1);
$('mode').onclick = () => { const m = mode === 'formes' ? 'barres' : 'formes'; retenir('mode', m); if (m === 'formes') { niveau = 0; retenir('niveau', 0); redimensionner(); } choisir(m); };
$('source').onclick = () => { if (natif) natif.changerSource(); montrer(); setTimeout(informer, 400); };
$('widget').onclick = () => { if (natif) natif.poserWidget(); };
addEventListener('resize', redimensionner);
formes.addEventListener('webglcontextlost', (e) => { e.preventDefault(); viz = null; choisir('barres', 'La carte graphique a lâché.'); });

choisir(mode);
requestAnimationFrame(image);
})();
