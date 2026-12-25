/* Zik.visu : la visualisation, ouverte par un clic sur le vumètre. Deux dessins : les barres de fréquences
   (maison, sans rien à charger) et les formes MilkDrop de Winamp (vendor/butterchurn, chargé à la première demande).
   Elle lit le son déjà analysé par le moteur, sans rien ajouter au graphe audio. Fermée, elle ne calcule rien. */
(function () {
'use strict';
const Zik = (window.Zik = window.Zik || {});
const KEY = 'zik.visu';
const $ = (s) => document.querySelector(s);
const reduced = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
const light = () => !!(Zik.perf && Zik.perf.light());
const engine = () => Zik.app && Zik.app.engine;
const analyser = () => { const e = engine(); return (e && e.graph && e.graph.analyser) || null; };

const CYCLE = 45000, BLEND = 1.5;       // changement de visuel
const COVER = 0.45;                     // secondes de son programmées d'avance pendant les formes
const BANDS = 48, LOW = 40, HIGH = 16000;

let root = null, bars, shapes, title, note, segs, navs;
let open = false, mode = 'barres', raf = 0, timer = 0;
let viz = null, list = null, loading = null, index = 0, since = 0, ready = false;
let last = 0, quietSince = 0, stats = null;
let freq = null, wave = null, bytes = new Uint8Array(1024), levels = new Array(BANDS).fill(0), peaks = new Array(BANDS).fill(0);

const stored = () => { try { const v = localStorage.getItem(KEY); return v === 'barres' || v === 'formes' ? v : null; } catch (e) { return null; } };
const remember = (v) => { try { localStorage.setItem(KEY, v); } catch (e) { /* le choix vaut pour cette visite */ } };
let kept = null;
const wanted = () => stored() || kept || (light() || reduced() || document.documentElement.classList.contains('phone') ? 'barres' : 'formes');

/* ---------- construction ---------- */
function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const k in attrs) { if (k === 'text') n.textContent = attrs[k]; else if (k.startsWith('on')) n.addEventListener(k.slice(2), attrs[k]); else n.setAttribute(k, attrs[k]); }
  n.append(...kids);
  return n;
}
const button = (text, onclick, attrs) => el('button', Object.assign({ type: 'button', class: 'btn', text, onclick }, attrs));

function build() {
  bars = el('canvas', { class: 'visu-barres', 'aria-hidden': 'true' });
  shapes = el('canvas', { class: 'visu-formes', 'aria-hidden': 'true' });
  title = el('span', { class: 'visu-titre' });
  note = el('span', { class: 'visu-note', role: 'status' });
  segs = ['barres', 'formes'].map(m => button(m === 'barres' ? 'Barres' : 'Formes', () => choose(m), { 'data-visu': m }));
  navs = [button('‹', () => step(-1), { 'aria-label': 'Visuel précédent', title: 'Visuel précédent (flèche gauche)' }),
    title, button('›', () => step(1), { 'aria-label': 'Visuel suivant', title: 'Visuel suivant (flèche droite)' })];
  root = el('div', { id: 'visu', class: 'visu', role: 'region', 'aria-label': 'Visualisation', tabindex: '-1' },
    el('div', { class: 'visu-image' }, bars, shapes),
    el('div', { class: 'visu-barre' },
      el('div', { class: 'seg' }, ...segs),
      el('div', { class: 'visu-nav' }, ...navs),
      note,
      button('Fermer', () => show(false), { id: 'visuclose', title: 'Fermer (Échap)' })));
  root.hidden = true;
  document.body.append(root);
  shapes.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); viz = null; ready = false; fallback('La carte graphique a lâché : retour aux barres.'); });
}

/* entre la barre du haut et, au téléphone, les onglets du bas */
function place() {
  const top = $('#top').getBoundingClientRect().bottom;
  let bottom = 0;
  for (const s of ['.tabs .foot', '#tablist', '.gviews', '.tabs']) {
    const n = $(s); if (!n || !document.documentElement.classList.contains('phone')) continue;
    const r = n.getBoundingClientRect();
    if (r.height && r.top > window.innerHeight / 2) bottom = Math.max(bottom, window.innerHeight - r.top);
  }
  root.style.top = Math.max(0, top) + 'px';
  root.style.bottom = bottom + 'px';
}

/* ---------- ouvrir, fermer, choisir ---------- */
const behind = () => [$('main'), $('.tabs')].filter(Boolean);
function show(on) {
  if (on === open) return;
  if (!root) build();
  open = on;
  root.hidden = !on;
  if (!document.documentElement.classList.contains('phone')) behind().forEach(n => { n.inert = on; });
  const b = $('#visubtn'); if (b) b.setAttribute('aria-pressed', String(on));
  if (on) {
    place();
    note.textContent = '';
    setMode(wanted());
    root.focus({ preventScroll: true });
    loop();
  } else {
    cancelAnimationFrame(raf); clearTimeout(timer); raf = timer = 0;
    cover(0);
  }
}
const toggle = () => show(!open);

function choose(m) { kept = m; remember(m); note.textContent = ''; setMode(m); }

function setMode(m) {
  mode = m;
  root.dataset.mode = m;
  segs.forEach(s => { s.classList.toggle('on', s.dataset.visu === m); s.setAttribute('aria-pressed', String(s.dataset.visu === m)); });
  stats = null; quietSince = 0; last = 0;
  cover(m === 'formes' ? COVER : 0);
  if (m === 'formes') loadShapes();
}

/* Préparer un visuel occupe la page quelques dixièmes de seconde : le moteur programme le son plus loin d'avance
   tant que les formes sont là, pour que rien n'accroche. */
function cover(s) { const e = engine(); if (e) e.minHorizon = s; }

function fallback(text) {
  if (!open) return;
  setMode('barres');
  note.textContent = text;
}

const script = (src) => new Promise((resolve, reject) => {
  const s = el('script', { src });
  s.onload = resolve; s.onerror = () => { s.remove(); reject(new Error(src)); };
  document.head.append(s);
});

async function loadShapes() {
  if (viz) { ready = true; since = performance.now(); size(); return; }
  if (!shapes.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false })) {
    return fallback('Cet appareil ne sait pas afficher les formes.');
  }
  if (!loading) {
    note.textContent = 'Chargement…';
    loading = script('vendor/butterchurn/butterchurn.js').then(() => script('vendor/butterchurn/visuels.js'));
  }
  try { await loading; } catch (e) { loading = null; return fallback('Les formes n’ont pas pu être chargées.'); }
  if (!open || mode !== 'formes' || viz) return;
  try {
    const B = window.butterchurn.default || window.butterchurn;
    list = window.zikVisuels;
    viz = B.createVisualizer(null, shapes, Object.assign({ pixelRatio: 1, textureRatio: 1, meshWidth: 32, meshHeight: 24 }, dims()));
    index = Math.floor(Math.random() * list.length);
    load(0);
    ready = true;
    size();
    note.textContent = '';
  } catch (e) { viz = null; fallback('Les formes ne démarrent pas sur cet appareil.'); }
}

function load(blend) {
  const v = list[index];
  /* le moteur modifie ce qu'on lui donne : une copie des objets, les fonctions sont partagées */
  const p = Object.assign({}, v.visuel, { shapes: v.visuel.shapes.map(x => Object.assign({}, x)), waves: v.visuel.waves.map(x => Object.assign({}, x)) });
  viz.loadPreset(p, blend);
  title.textContent = v.titre;
  title.title = v.titre + ', de ' + v.auteurs;
  since = performance.now();
  stats = null;
}
function step(d) {
  if (!viz || mode !== 'formes') return;
  index = (index + d + list.length) % list.length;
  try { load(reduced() || light() ? 0 : BLEND); } catch (e) { fallback('Ce visuel ne démarre pas sur cet appareil.'); }
}

/* calcul en petit, l'image est agrandie par la page */
function dims() {
  const w = root.clientWidth || 640, h = Math.max(1, root.clientHeight - 48);
  const max = light() ? 400 : 640, k = Math.min(1, max / w);
  return { width: Math.max(2, Math.round(w * k)), height: Math.max(2, Math.round(h * k)) };
}
function size() {
  if (!viz) return;
  const d = dims();
  if (shapes.width === d.width && shapes.height === d.height) return;
  shapes.width = d.width; shapes.height = d.height;
  viz.setRendererSize(d.width, d.height);
  stats = null;
}

/* ---------- dessin ---------- */
function loop() {
  if (!open) return;
  raf = requestAnimationFrame(frame);
}
function frame(now) {
  raf = 0;
  if (!open) return;
  const period = 1000 / (light() ? 20 : 30);
  if (now - last < period - 4) return loop();
  const gap = last ? now - last : period;
  last = now;
  const a = analyser(), e = engine();
  if (mode === 'formes') cover(COVER);                 // le son a pu être relancé (changement de qualité)
  let loud = false;
  if (a) {
    a.getByteTimeDomainData(bytes);
    for (let i = 0; i < bytes.length; i += 4) if (Math.abs(bytes[i] - 128) > 1) { loud = true; break; }
  } else bytes.fill(128);
  /* rien à montrer depuis un moment : on regarde seulement de temps en temps si le son revient */
  if (loud || (e && e.playing)) quietSince = 0; else if (!quietSince) quietSince = now;
  if (quietSince && now - quietSince > 3000) {
    last = 0; stats = null;
    timer = setTimeout(() => { timer = 0; loop(); }, 250);
    return;
  }
  if (mode === 'barres') drawBars(a);
  else if (ready && viz) drawShapes(now, gap, period);
  loop();
}

function drawShapes(now, gap, period) {
  const t = performance.now();
  try { viz.render({ audioLevels: { timeByteArray: bytes, timeByteArrayL: bytes, timeByteArrayR: bytes }, elapsedTime: Math.min(gap, 100) / 1000 }); }
  catch (err) { viz = null; ready = false; return fallback('Les formes se sont arrêtées : retour aux barres.'); }
  watch(now, gap, period, performance.now() - t);
  if (!reduced() && mode === 'formes' && now - since > CYCLE && !document.hidden) step(1);
}

/* L'image peine, ou des notes partent en retard : on revient aux barres. La première seconde et demie d'un
   visuel (préparation) ne compte pas. */
function watch(now, gap, period, cost) {
  const e = engine(), late = (e && e.late) || 0;
  if (document.hidden) { stats = null; return; }
  if (!stats) stats = { from: now, n: 0, gap: 0, cost: 0, late, stalls: 0 };
  if (now - since < 1500) { stats.from = now; stats.late = late; return; }
  if (gap > 250) stats.stalls++;                       // la page reste figée : inutile d'attendre
  if (stats.stalls >= 3 && !root.dataset.sansrepli) { stats = null; return fallback('L’image peinait : retour aux barres.'); }
  stats.n++; stats.gap += gap; stats.cost += cost;
  if (now - stats.from < 2500) return;
  const slow = stats.gap / stats.n > period * 1.7 || stats.cost / stats.n > 24, dropped = late - stats.late >= 2;
  stats = null;
  if ((slow || dropped) && !root.dataset.sansrepli) fallback('L’image peinait : retour aux barres.');
}

function drawBars(a) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = Math.round(bars.clientWidth * dpr), H = Math.round(bars.clientHeight * dpr);
  if (!W || !H) return;
  if (bars.width !== W || bars.height !== H) { bars.width = W; bars.height = H; }
  const c = bars.getContext('2d'), css = getComputedStyle(document.documentElement);
  const rate = a ? a.context.sampleRate : 44100;
  if (a) {
    if (!freq || freq.length !== a.frequencyBinCount) freq = new Float32Array(a.frequencyBinCount);
    a.getFloatFrequencyData(freq);
  }
  c.clearRect(0, 0, W, H);
  const n = W / dpr < 500 ? BANDS / 2 : BANDS, pad = Math.round(W * 0.03), slot = (W - 2 * pad) / n;
  const bw = Math.max(1, Math.round(slot * 0.72)), base = H - pad, room = base - pad;
  const top = Math.min(HIGH, rate / 2);
  c.fillStyle = css.getPropertyValue('--ink');
  const marks = [];
  for (let i = 0; i < n; i++) {
    let v = 0;
    if (a) {
      const f0 = LOW * Math.pow(top / LOW, i / n), f1 = LOW * Math.pow(top / LOW, (i + 1) / n);
      const k0 = Math.floor(f0 / rate * a.fftSize), k1 = Math.min(freq.length, Math.max(k0 + 1, Math.ceil(f1 / rate * a.fftSize)));
      let db = -200;
      for (let k = k0; k < k1; k++) db = Math.max(db, freq[k]);
      db += 3 * Math.log2(f0 / 1000);                  // les aigus portent moins d'énergie : on les relève
      v = Math.max(0, Math.min(1, (db + 78) / 66));
    }
    levels[i] = v > levels[i] ? v : Math.max(v, levels[i] - 0.05);
    peaks[i] = levels[i] >= peaks[i] ? levels[i] : Math.max(0, peaks[i] - 0.012);
    const x = Math.round(pad + i * slot), h = Math.max(Math.round(dpr), Math.round(levels[i] * room));
    c.fillRect(x, base - h, bw, h);
    if (peaks[i] > 0.02) marks.push([x, base - Math.round(peaks[i] * room)]);
  }
  c.fillStyle = css.getPropertyValue('--accent');
  for (const [x, y] of marks) c.fillRect(x, y - Math.round(3 * dpr), bw, Math.round(2 * dpr));
}

/* ---------- clavier : avant les raccourcis de l'application ---------- */
window.addEventListener('keydown', (ev) => {
  if (!open || document.querySelector('dialog[open]')) return;
  const mod = ev.ctrlKey || ev.metaKey, k = ev.key;
  const eat = () => { ev.preventDefault(); ev.stopPropagation(); };
  if (k === 'Escape') { eat(); show(false); }
  else if (k === 'ArrowLeft' || k === 'ArrowRight') { eat(); step(k === 'ArrowLeft' ? -1 : 1); }
  /* rien de caché ne doit être effacé ou déplacé au clavier */
  else if (k === 'ArrowUp' || k === 'ArrowDown' || k === 'Delete' || k === 'Backspace' || (mod && /^[xv]$/i.test(k))) eat();
}, true);
window.addEventListener('resize', () => { if (open) { place(); size(); } });
document.addEventListener('visibilitychange', () => { last = 0; stats = null; });

/* ---------- boutons d'ouverture ---------- */
function init() {
  const meter = $('#visubtn');
  if (meter) meter.addEventListener('click', () => { toggle(); meter.blur(); });
  /* là où le vumètre n'a pas la place (fenêtre étroite, téléphone), un bouton écrit le remplace */
  const word = $('#visuword');
  if (word) word.addEventListener('click', () => {
    word.blur();
    const menu = $('#menubtn');
    if (menu && document.documentElement.classList.contains('m-open')) menu.click();
    requestAnimationFrame(toggle);
  });
}
init();

/* crédits (Réglages, À propos) */
function credits(h, ext) {
  return [h('section', { id: 'visucredits' }, h('h3', { text: 'Visualisation' }),
    h('p', null, 'Les formes sont celles de MilkDrop, la visualisation de Winamp, reprises par ', ext('https://github.com/jberg/butterchurn', 'Butterchurn'),
      ' (Jordan Berg, licence MIT). Les visuels viennent de ', ext('https://github.com/jberg/butterchurn-presets', 'butterchurn-presets'),
      ' (MIT) et sont l’œuvre de Martin, Flexi, Fishbrain, Sto, Eo.S., Phat, Mig, Aderrasi et Geiss.'))];
}

Zik.visu = { show, toggle, credits, get open() { return open; }, get mode() { return mode; } };
})();
