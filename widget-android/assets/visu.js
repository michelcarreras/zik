/* La visualisation de Zik (app/js/visu.js), seule et en plein écran. Le son vient de l'application Android
   (window.Android). L'image se calcule en petit et rapetisse encore si le téléphone peine, puis les barres. */
(function () {
'use strict';
const $ = (id) => document.getElementById(id);
const natif = window.Android;
const PERIODE = 1000 / 30;
const PIXELS = [230000, 160000, 100000, 60000];   // taille de l'image des formes, du plus fin au plus léger
const CYCLE = 45000, BANDES = 32, BAS = 40, TAUX = 44100;

const formes = $('formes'), legers = $('effets'), barres = $('barres'), commandes = $('commandes'), menu = $('liste');
const octets = new Uint8Array(1024).fill(128);
const retenu = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const retenir = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* vaut pour cette fois */ } };

let mode = retenu('mode') === 'barres' ? 'barres' : 'formes';
let niveau = Math.min(PIXELS.length - 1, Math.max(0, Number(retenu('niveau')) || 0));
let viz = null, effets = null, milk = window.zikVisuels || [], liste = [], index = -1, depuis = 0, dernier = 0, mesure = null;
let cacher = 0, message = '', derniereInfo = 0, auto = retenu('auto') !== '0';

function dire(texte) { message = texte; montrer(); }

/* ---------- formes ---------- */
function taille() {
  const w = innerWidth || 360, h = innerHeight || 640;
  const k = Math.min(1, Math.sqrt(PIXELS[niveau] / (w * h)));
  return { width: Math.max(2, Math.round(w * k)), height: Math.max(2, Math.round(h * k)) };
}
function redimensionner() {
  mesure = null;
  const d = taille();
  if (effets) effets.taille(d.width, d.height);
  if (viz) { formes.width = d.width; formes.height = d.height; viz.setRendererSize(d.width, d.height); }
}
function creerMilk() {
  if (viz) return true;
  try {
    if (!formes.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false })) return false;
    const B = window.butterchurn.default || window.butterchurn;
    const d = taille();
    formes.width = d.width; formes.height = d.height;
    viz = B.createVisualizer(null, formes, Object.assign({ pixelRatio: 1, textureRatio: 1, meshWidth: 24, meshHeight: 18 }, d));
    return true;
  } catch (e) { viz = null; return false; }
}
/* Les effets classiques et les visuels MilkDrop, mélangés. Ceux que ce téléphone n'a pas suivis sont écartés. */
function preparer() {
  if (liste.length) return true;
  try {
    effets = window.zikEffets(legers);
    if (effets) { const d = taille(); effets.taille(d.width, d.height); }
  } catch (e) { effets = null; }
  const a = effets ? effets.liste.map((nom, n) => ({ nom, n })) : [];
  const b = milk.filter((v) => !v.lourd).map((v) => ({ nom: v.titre + ', de ' + v.auteurs, milk: v }));
  for (let i = 0; i < Math.max(a.length, b.length); i++) { if (a[i]) liste.push(a[i]); if (b[i]) liste.push(b[i]); }
  return liste.length > 0;
}
const lourds = () => { try { return JSON.parse(retenu('lourds')) || []; } catch (e) { return []; } };

/* montre le visuel n, ou le suivant dans le sens d s'il est écarté ou ne démarre pas */
function montrerVisuel(n, d) {
  const ecartes = lourds();
  for (let essai = 0; essai < liste.length; essai++, n += d) {
    const i = ((n % liste.length) + liste.length) % liste.length, v = liste[i];
    if (ecartes.includes(v.nom)) continue;
    try {
      if (v.milk) {
        if (!creerMilk()) continue;
        const m = v.milk.visuel;
        const p = Object.assign({}, m, { shapes: m.shapes.map(x => Object.assign({}, x)), waves: m.waves.map(x => Object.assign({}, x)) });
        viz.loadPreset(p, 0);                      // sans fondu : il calculerait deux visuels à la fois
      } else effets.choisir(v.n);
    } catch (e) { continue; }
    index = i;
    formes.hidden = !v.milk;
    legers.hidden = !!v.milk;
    $('titre').textContent = v.nom;
    depuis = performance.now();
    mesure = null;
    return true;
  }
  return false;
}
function changer(d) {
  if (mode !== 'formes') return;
  if (!montrerVisuel(index + d, d)) choisir('barres', 'Aucun visuel ne démarre.');
}

function choisir(m, texte) {
  if (m === 'formes' && !(preparer() && montrerVisuel(index < 0 ? Math.floor(Math.random() * liste.length) : index, 1))) {
    m = 'barres'; texte = 'Ce téléphone ne sait pas afficher les formes.';
  }
  mode = m;
  if (m !== 'formes') formes.hidden = legers.hidden = true;
  barres.hidden = m !== 'barres';
  $('mode').textContent = m === 'formes' ? 'Barres' : 'Formes';
  $('titre').hidden = $('prec').hidden = $('suiv').hidden = m !== 'formes';
  menu.hidden = true;
  montrerAuto();
  mesure = null; depuis = performance.now();
  dire(texte || '');
}

/* la liste, ouverte en touchant le nom ; en choisir un le remet même s'il avait été écarté */
function ouvrirListe() {
  menu.replaceChildren(...liste.map((v, i) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = v.nom; b.setAttribute('aria-current', String(i === index));
    b.onclick = () => {
      retenir('lourds', JSON.stringify(lourds().filter((n) => n !== v.nom)));
      niveau = 0; retenir('niveau', 0); redimensionner();
      menu.hidden = true;
      if (!montrerVisuel(i, 1)) choisir('barres', 'Ce visuel ne démarre pas.');
      montrer();
    };
    return b;
  }));
  menu.hidden = false;
  const ici = menu.children[index];
  if (ici) menu.scrollTop = ici.offsetTop - menu.clientHeight / 2;
}
function montrerAuto() { $('auto').setAttribute('aria-pressed', String(auto)); $('auto').hidden = mode !== 'formes'; }

/* L'image ne suit pas : plus petite, et si cela ne suffit pas le visuel est écarté pour de bon. */
function surveiller(t, ecart) {
  if (document.hidden || t - depuis < 1500 || ecart > 1000) { mesure = null; return; }
  if (!mesure) mesure = { debut: t, n: 0, somme: 0 };
  mesure.n++; mesure.somme += ecart;
  if (t - mesure.debut < 2000) return;
  const lent = mesure.somme / mesure.n > PERIODE * 1.3;
  mesure = null;
  if (!lent) return;
  if (niveau < PIXELS.length - 1) { niveau++; retenir('niveau', niveau); redimensionner(); depuis = t; return; }
  const ecartes = lourds().concat(liste[index].nom);
  if (ecartes.length > liste.length / 2) return choisir('barres', 'L’image peinait : retour aux barres.');
  retenir('lourds', JSON.stringify(ecartes));
  niveau = 0; retenir('niveau', 0); redimensionner();
  changer(1);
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
/* niveau de chaque bande, du grave à l'aigu, de 0 à 1 */
const bandes = new Float32Array(BANDES), octetsBandes = new Uint8Array(BANDES);
function calculerBandes() {
  spectre();
  for (let i = 0; i < BANDES; i++) {
    const f0 = BAS * Math.pow(16000 / BAS, i / BANDES), f1 = BAS * Math.pow(16000 / BAS, (i + 1) / BANDES);
    const k0 = Math.floor(f0 / TAUX * N), k1 = Math.min(N / 2, Math.max(k0 + 1, Math.ceil(f1 / TAUX * N)));
    let fort = 0;
    for (let k = k0; k < k1; k++) fort = Math.max(fort, re[k] * re[k] + im[k] * im[k]);
    const db = 10 * Math.log10(fort / (N * N / 16) + 1e-12) + 3 * Math.log2(f0 / 1000);
    bandes[i] = Math.max(0, Math.min(1, (db + 52) / 46));   // onde sur 8 bits : environ 50 dB utiles
  }
}
function mesurerBandes() {
  calculerBandes();
  for (let i = 0; i < BANDES; i++) octetsBandes[i] = bandes[i] * 255;
  return octetsBandes;
}
function dessinerBarres() {
  const dpr = Math.min(devicePixelRatio || 1, 1.5);
  const W = Math.round(innerWidth * dpr), H = Math.round(innerHeight * dpr);
  if (barres.width !== W || barres.height !== H) { barres.width = W; barres.height = H; }
  const c = barres.getContext('2d');
  calculerBandes();
  c.clearRect(0, 0, W, H);
  const marge = Math.round(W * 0.04), pas = (W - 2 * marge) / BANDES, large = Math.max(1, Math.round(pas * 0.72));
  const bas = H - Math.round(H * 0.06), place = bas - Math.round(H * 0.12);
  for (let i = 0; i < BANDES; i++) {
    const v = bandes[i];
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
  const dt = Math.min(ecart, 100) / 1000, v = liste[index];
  try {
    if (v.milk) viz.render({ audioLevels: { timeByteArray: octets, timeByteArrayL: octets, timeByteArrayR: octets }, elapsedTime: dt });
    else effets.dessiner(octets, mesurerBandes(), dt);
  } catch (e) { return changer(1); }
  surveiller(t, ecart);
  if (auto && menu.hidden && t - depuis > CYCLE) changer(1);
}

/* ---------- commandes : un appui les montre, elles s'effacent seules ---------- */
function montrer() {
  commandes.classList.remove('cache');
  clearTimeout(cacher);
  cacher = setTimeout(() => { commandes.classList.add('cache'); message = ''; }, 5000);
  informer();
}
let x0 = null, etaitCache = false;
menu.addEventListener('pointerdown', (e) => e.stopPropagation());
menu.addEventListener('pointerup', (e) => e.stopPropagation());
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
$('titre').onclick = ouvrirListe;
$('auto').onclick = () => { auto = !auto; retenir('auto', auto ? '1' : '0'); depuis = performance.now(); montrerAuto(); montrer(); };
$('prec').onclick = () => changer(-1);
$('suiv').onclick = () => changer(1);
$('mode').onclick = () => { const m = mode === 'formes' ? 'barres' : 'formes'; retenir('mode', m); if (m === 'formes') { niveau = 0; retenir('niveau', 0); retenir('lourds', '[]'); redimensionner(); } choisir(m); };
$('source').onclick = () => { if (natif) natif.changerSource(); montrer(); setTimeout(informer, 400); };
$('widget').onclick = () => { if (natif) natif.poserWidget(); };
addEventListener('resize', redimensionner);
for (const c of [formes, legers]) c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); viz = effets = null; liste = []; index = -1; choisir('barres', 'La carte graphique a lâché.'); });

choisir(mode);
requestAnimationFrame(image);
})();
