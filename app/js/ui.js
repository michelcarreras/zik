/* Zik : interface (coque, groovebox, écoute des sons). */
(function () {
'use strict';
const Zik = window.Zik = window.Zik || {};

/* ---------- Outils ---------- */
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const clone = o => structuredClone(o);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
  return el;
}
const btn = (text, attrs) => h('button', Object.assign({ type: 'button', class: 'btn', text }, attrs));
const opt = (value, text) => h('option', { value, text });
const pressed = (el, on) => { el.classList.toggle('on', !!on); el.setAttribute('aria-pressed', on ? 'true' : 'false'); };
const setVal = (el, v) => { if (document.activeElement !== el && el.value !== String(v)) el.value = v; };
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
};

/* ---------- Panneaux repliables ---------- */
/* La flèche en haut à gauche réduit le panneau à son titre. Choix gardé dans « zik.replie » ; sans effet au téléphone. */
const folds = [];
const folded = () => { try { const a = JSON.parse(store.get('zik.replie') || '[]'); return new Set(Array.isArray(a) ? a : []); } catch (e) { return new Set(); } };
Zik.fold = (panel, id, title, onChange) => {
  const row = panel.classList.contains('row') ? panel : panel.firstElementChild;
  const b = h('button', { type: 'button', class: 'fold-btn' + (row.tagName === 'H2' ? '' : ' low'), 'aria-label': 'Panneau ' + title, onclick: () => {
    const set = folded(), on = !set.has(id);
    if (on) set.add(id); else set.delete(id);
    store.set('zik.replie', JSON.stringify([...set]));
    apply(on);
    if (onChange) onChange(on);
    if (!on) window.dispatchEvent(new Event('resize'));   // les dessins reprennent leurs mesures
  } });
  const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
  for (const [k, v] of [['viewBox', '0 0 12 12'], ['width', '12'], ['height', '12'], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
  path.setAttribute('d', 'M2 8l4-4 4 4');
  svg.append(path);
  b.append(svg);
  const apply = on => {
    panel.classList.toggle('folded', on);
    b.setAttribute('aria-expanded', String(!on));
    b.title = on ? 'Rouvrir ce panneau' : 'Réduire ce panneau';
  };
  row.classList.add('fold-row');
  panel.classList.add('has-fold');
  panel.prepend(b, h('span', { class: 'fold-title', text: title }));
  apply(folded().has(id));
  folds.push(() => apply(false));
  return panel;
};
const unfoldAll = () => { store.set('zik.replie', '[]'); folds.forEach(f => f()); window.dispatchEvent(new Event('resize')); };

/* ---------- Potentiomètre partagé ---------- */
const NS = 'http://www.w3.org/2000/svg';
function arc(a0, a1) {
  const p = a => { const r = (a - 90) * Math.PI / 180; return (20 + 17 * Math.cos(r)).toFixed(2) + ' ' + (20 + 17 * Math.sin(r)).toFixed(2); };
  return 'M' + p(a0) + 'A17 17 0 ' + (a1 - a0 > 180 ? 1 : 0) + ' 1 ' + p(a1);
}
Zik.knob = function (o) {
  const min = o.min, max = o.max, step = o.step || (max - min) / 100, log = o.curve === 'log' && min > 0;
  const toPos = v => log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  const fromPos = p => {
    p = clamp(p, 0, 1);
    let v = log ? min * Math.pow(max / min, p) : min + p * (max - min);
    if (o.step) v = Math.round(v / o.step) * o.step;
    return clamp(+v.toFixed(5), min, max);
  };
  const fmt = v => o.format ? o.format(v)
    : (step >= 1 ? Math.round(v) : Math.abs(v) >= 100 ? Math.round(v) : +v.toFixed(2)) + (o.unit ? ' ' + o.unit : '');
  let value = clamp(o.value == null ? min : o.value, min, max);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('role', 'slider');
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('aria-label', o.label);
  svg.setAttribute('aria-valuemin', min);
  svg.setAttribute('aria-valuemax', max);
  const mk = (tag, cls, at) => { const e = document.createElementNS(NS, tag); e.setAttribute('class', cls); for (const k in at) e.setAttribute(k, at[k]); svg.append(e); return e; };
  mk('path', 'k-track', { d: arc(-135, 135) });
  const valArc = mk('path', 'k-val', {});
  mk('circle', 'k-body', { cx: 20, cy: 20, r: 12 });
  const ptr = mk('line', 'k-ptr', { x1: 20, y1: 17, x2: 20, y2: 9 });
  const num = h('span', { class: 'k-num' });
  const el = h('div', { class: 'knob' }, svg, h('span', { class: 'k-name', text: o.label }), num);
  function paint() {
    const a = -135 + 270 * clamp(toPos(value), 0, 1);
    ptr.setAttribute('transform', 'rotate(' + a + ' 20 20)');
    const zero = min < 0 && max > 0 ? -135 + 270 * toPos(0) : -135;
    valArc.setAttribute('d', Math.abs(a - zero) < 1 ? '' : arc(Math.min(a, zero), Math.max(a, zero)));
    num.textContent = fmt(value);
    svg.setAttribute('aria-valuenow', value);
    svg.setAttribute('aria-valuetext', fmt(value));
  }
  let dragging = false, timer = 0;
  function input(v) { if (v === value) return false; value = v; paint(); if (o.onInput) o.onInput(v); return true; }
  const done = () => { clearTimeout(timer); timer = 0; if (o.onCommit) o.onCommit(value); };
  const later = () => { clearTimeout(timer); timer = setTimeout(done, 450); };
  svg.addEventListener('pointerdown', e => {
    e.preventDefault(); svg.focus(); svg.setPointerCapture(e.pointerId);
    dragging = true;
    let y = e.clientY, pos = toPos(value), moved = false;
    const move = ev => {
      pos = clamp(pos + (y - ev.clientY) / (ev.shiftKey ? 600 : 160), 0, 1); y = ev.clientY;
      if (input(fromPos(pos))) moved = true;
    };
    const up = () => {
      dragging = false;
      svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); svg.removeEventListener('pointercancel', up);
      if (moved) done();
    };
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  });
  svg.addEventListener('dblclick', () => { if (o.def != null && input(o.def)) done(); });
  svg.addEventListener('wheel', e => {
    if (document.activeElement !== svg) return;
    e.preventDefault();
    if (input(fromPos(toPos(value) - Math.sign(e.deltaY) * 0.03))) later();
  }, { passive: false });
  svg.addEventListener('keydown', e => {
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 5, PageDown: -5 }[e.key];
    let v;
    if (d) v = fromPos(toPos(value) + d * Math.max(0.02, step / (max - min)));
    else if (e.key === 'Home') v = min;
    else if (e.key === 'End') v = max;
    else return;
    e.preventDefault(); e.stopPropagation();
    if (input(v)) later();
  });
  el.set = v => { if (dragging || timer || v == null) return; value = clamp(v, min, max); paint(); };
  /* bouton d'un clavier MIDI : position de 0 à 1, validée après un court répit */
  el.midi = p => { if (!dragging && input(fromPos(p))) later(); };
  paint();
  return el;
};

/* ---------- Données ---------- */
const S = Zik.state, G = Zik.generator;
if (!S || !G) {
  $('#main').append(h('p', { class: 'panel', text: 'Zik byMdS ne peut pas démarrer : un fichier du programme est manquant. Rechargez la page.' }));
  return;
}
const VOICES = S.VOICES && S.VOICES.length ? S.VOICES.map(v => typeof v === 'string' ? v : v.id) : ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
const VNAME = { kick: 'Kick', snare: 'Caisse', clap: 'Clap', chh: 'Charley', ohh: 'Ouvert', tom: 'Tom', perc: 'Perc', ride: 'Ride' };
/* listes partagées : le programme Windows peut y ajouter des pistes (voir state.js) */
const TRACKS = S.live;
const TNAME = S.names;
const roleOf = t => S.roles[t] || t;
const PARTS = [['kick', 'Kick'], ['tops', 'Autres percussions'], ['bass', 'Basse'], ['chords', 'Accords'], ['lead', 'Mélodie']];
const SCALE_FR = { minor: 'mineur', major: 'majeur', dorian: 'dorien', phrygian: 'phrygien', mixolydian: 'mixolydien', minorPent: 'pentatonique mineure' };
const SCALE_STEPS = { minor: [0, 2, 3, 5, 7, 8, 10], major: [0, 2, 4, 5, 7, 9, 11], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], minorPent: [0, 3, 5, 7, 10] };
const NOTES = S.NOTE_NAMES || ['Do', 'Do#', 'Ré', 'Ré#', 'Mi', 'Fa', 'Fa#', 'Sol', 'Sol#', 'La', 'La#', 'Si'];
const LETTERS = Zik.song.LETTERS;
const scaleSteps = () => {
  const s = S.SCALES && S.SCALES[P().scale];
  return Array.isArray(s) ? s : (s && (s.steps || s.intervals)) || SCALE_STEPS[P().scale] || SCALE_STEPS.minor;
};
/* Orthographe selon l'armure, comme dans la Partition : en fa mineur, la♭ et non sol#. */
const spellPc = (m, root, scale) => {
  if (!Zik.score) return { name: NOTES[((m % 12) + 12) % 12], octave: Math.floor(m / 12) - 1 };
  const s = Zik.score.spell(m, Zik.score.keyInfo(root, scale));
  return { name: ['Do', 'Ré', 'Mi', 'Fa', 'Sol', 'La', 'Si'][s.letter] + ({ '-2': '\u266d\u266d', '-1': '\u266d', 1: '#', 2: '##' }[s.alter] || ''), octave: s.octave };
};
const noteName = m => { const s = spellPc(m, P().root, P().scale); return s.name + s.octave; };

let first = null;
try { first = S.load(); } catch (e) { first = null; }
if (!first) first = S.create();
const history = S.history(first);
const P = () => history.get();

let engine = null;
function newEngine() { try { return Zik.Engine ? new Zik.Engine() : null; } catch (e) { console.warn(e); return null; } }
engine = newEngine();

const ui = {
  tab: 'groovebox', slot: 0, bar: 0, view: 1, box: null, cells: null, follow: true, mode: 'pattern', track: 'bass', chromatic: false,
  sel: null, chordType: 'triad', allKnobs: false, sliceNum: 0, clip: null,
  gview: 'tout', multi: null, nclip: null, kbd: false, oct: { bass: 2, chords: 4, lead: 5 }, solo: null, expSource: 'pattern', loops: 2, kbps: 192
};
try {
  const saved = JSON.parse(store.get('zik.ui') || '{}');
  for (const k of ['slot', 'view', 'follow', 'mode', 'track', 'chromatic', 'loops', 'kbps', 'gview']) if (saved[k] != null) ui[k] = saved[k];
} catch (e) { /* réglages d'affichage illisibles : on garde ceux par défaut */ }
const saveUi = () => store.set('zik.ui', JSON.stringify({ slot: ui.slot, view: ui.view, follow: ui.follow, mode: ui.mode, track: ui.track, chromatic: ui.chromatic, loops: ui.loops, kbps: ui.kbps, gview: ui.gview }));

/* Modification en cours de glissement : entendue tout de suite, validée au relâchement. */
let draft = null;
const push = p => { if (engine) try { engine.setProject(p); } catch (e) { console.warn(e); } };
function preview(fn) { if (!draft) draft = clone(P()); fn(draft); push(draft); }
/* L'historique fusionne deux libellés identiques rapprochés : chaque geste a le sien. */
let actions = 0;
function commit(label, fn, o) { draft = null; history.commit(label + ' ' + (++actions), p => { fn(p); }, o); }


/* ---------- Messages, confirmation, téléchargement ---------- */
let toastTimer = 0;
function toast(text) {
  const t = $('#toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, Math.max(2600, text.length * 65));
}
function dialog(title, fill) {
  const body = h('div', { class: 'dlg-body' });
  const d = h('dialog', { 'aria-label': title },
    h('div', { class: 'dlg-head' }, h('h2', { text: title }), btn('Fermer', { onclick: () => d.close() })), body);
  d.addEventListener('close', () => d.remove());
  /* un toucher qui ouvre une fenêtre finit par un clic sur elle : ignoré tant qu'on n'a pas appuyé dedans */
  let down = false;
  d.addEventListener('pointerdown', () => { down = true; }, true);
  d.addEventListener('click', e => {
    if (e.detail && !down) { e.preventDefault(); e.stopPropagation(); return; }
    if (e.target === d) d.close();
  }, true);
  document.body.append(d);
  fill(body, d);
  d.showModal();
  return d;
}
function confirmBox(text, okText, extra) {
  return new Promise(resolve => {
    let ok = false;
    const d = dialog((okText || 'Confirmer') + ' ?', (body, dlg) => {
      dlg.classList.add('confirm');
      dlg.querySelector('.dlg-head .btn').remove();
      body.append(h('p', { text }), extra || '', h('div', { class: 'row' },
        btn(okText || 'Confirmer', { class: 'btn accent', onclick: () => { ok = true; dlg.close(); } }),
        btn('Annuler', { onclick: () => dlg.close() })));
    });
    d.addEventListener('close', () => resolve(ok));
  });
}
let downloads = null;
if (window.claude && window.claude.use) {
  Promise.resolve(window.claude.use('downloads')).then(d => { downloads = d; }).catch(() => {});
}
function anchorSave(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
/* Dans une page hébergée (window.claude), seul « downloads » peut enregistrer, et il refuse
   .wav, .mid, .musicxml et .zikpack : ces fichiers partent dans un .zip sans compression. */
const HOSTED = !!(window.claude && window.claude.use);
const zipOne = async (name, blob) => Zik.export.zip([{ name, data: new Uint8Array(await blob.arrayBuffer()) }]);
/* Renvoie une phrase pour l'utilisateur, ou lève une erreur lisible. */
async function save(filename, blob) {
  if (!HOSTED) { anchorSave(filename, blob); return 'Fichier prêt.'; }
  if (!downloads) throw new Error('Le téléchargement n\u2019est pas disponible dans cette vue.');
  let name = filename, data = blob;
  if (/\.(wav|mid|zikpack|musicxml)$/i.test(filename)) { name = filename.replace(/\.(\w+)$/, '-$1.zip'); data = await zipOne(filename, blob); }
  try { await downloads.save({ filename: name, data }); }
  catch (e) {
    throw new Error(/declin|cancel/i.test(String((e && (e.code || e.message)) || e)) ? 'Enregistrement annulé.' : 'L\u2019enregistrement a été refusé. Réessayez dans un instant.');
  }
  return name === filename ? 'Fichier enregistré.' : 'Fichier enregistré dans un .zip : ouvrez-le pour trouver ' + filename + '.';
}
const fileName = ext => (P().name || 'zik').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).toLowerCase() + '.' + ext;

/* ---------- Audio ---------- */
let audioPromise = null, audioReady = false, wantPlay = false;
/* engine.loadFor : (sons chargés, total), ou (part faite, sons chargés, total) */
function progress(...args) {
  const [done, total] = args.length > 2 ? args.slice(1) : args;
  status('Chargement des sons' + (total > 1 ? ', ' + done + ' sur ' + total : ''), total ? done / total : null);
}
function status(text, ratio) {
  const s = $('#status');
  s.hidden = !text;
  $('#statustxt').textContent = text || '';
  const bar = $('#statusbar');
  if (ratio == null) bar.removeAttribute('value'); else bar.value = ratio;
}
/* À appeler dans un geste : init() part avant tout await. */
function ensureAudio() {
  if (audioPromise) return audioPromise;
  if (!engine) { toast('Le moteur audio est absent : rechargez la page.'); return Promise.reject(new Error('moteur absent')); }
  const eng = engine;
  status('Démarrage du son', null);
  eng.pistesDe = P();                       // le graphe se construit avec les pistes du morceau
  const init = eng.init();
  audioPromise = (async () => {
    await init;
    eng.setProject(P());
    await eng.loadFor(P(), progress);
    if (eng !== engine) return;
    audioReady = true; status('', null);
    if (eng.manifest) manifest = eng.manifest;
    reportMissing();
  })();
  audioPromise.catch(e => {
    console.warn(e);
    if (eng !== engine) return;
    audioPromise = null; status('', null);
    toast((e && e.message) || 'Le son n\u2019a pas pu démarrer.');
  });
  return audioPromise;
}
let missingShown = '';
function reportMissing() {
  const m = engine && engine.missing;
  const list = m ? Array.from(m) : [];
  const key = list.join('|');
  if (list.length && key !== missingShown) toast(list.length + ' son(s) introuvable(s) : les pistes concernées restent muettes.');
  missingShown = key;
}
const withAudio = fn => { ensureAudio().then(fn).catch(() => {}); };
async function loadSounds(project) {
  if (!audioReady) return;
  try { await engine.loadFor(project, progress); reportMissing(); }
  catch (e) { toast((e && e.message) || 'Chargement d\u2019un son impossible.'); }
  status('', null);
}

async function resetAudio() {
  stop();
  const old = engine;
  try { if (old && old.dispose) await old.dispose(); else if (old && old.ctx && old.ctx.close) await old.ctx.close(); } catch (e) { console.warn(e); }
  engine = newEngine(); audioPromise = null; audioReady = false;
  strudelNote();
  ensureAudio().then(() => toast('Audio relancé.')).catch(() => {});
}

/* Manifestes : ceux du moteur, sinon lecture directe (noms et crédits avant le premier son). */
let manifest = { kits: [], instruments: [], irs: [] };
const manifestReady = Promise.all(['samples/manifest-electronic.json', 'samples/manifest-acoustic.json'].map(u =>
  fetch(u).then(r => r.ok ? r.json() : null).catch(() => null))).then(parts => {
  if (audioReady) return;
  const m = { kits: [], instruments: [], irs: [] };
  for (const part of parts) if (part) for (const k in m) m[k].push(...(part[k] || []));
  manifest = m;
});
const kitById = id => manifest.kits.find(k => k.id === id);
const kitName = id => { const k = kitById(id); return k ? k.name : id; };
const kitFile = (kit, voice) => {
  const v = kit && kit.voices && kit.voices[voice];
  return v && v.layers && v.layers.length ? v.layers[v.layers.length - 1].files[0] : null;
};

let userSounds = [], soundsRev = 0;
/* sons personnels groupés par banque, les isolés d'abord */
function soundGroups(list) {
  const map = new Map([['', []]]);
  for (const s of list) { const b = s.bank || ''; if (!map.has(b)) map.set(b, []); map.get(b).push(s); }
  return [...map].filter(([, l]) => l.length);
}
async function refreshSounds() {
  if (!Zik.library) return;
  try { userSounds = (await Zik.library.list()).filter(s => !s.hidden); } catch (e) { console.warn(e); userSounds = []; }
  if (Zik.banks) { await manifestReady; await Zik.banks.merge(manifest); }
  soundsRev++;
  renderSoundPanel(true);
  if (ui.tab === 'sons') renderSons();
}
const refName = ref => {
  if (!ref) return 'Son du kit';
  if (ref.startsWith('user:')) { const s = userSounds.find(x => 'user:' + x.id === ref); return s ? s.name : 'Son personnel introuvable'; }
  for (const k of manifest.kits) for (const v of VOICES) { const f = kitFile(k, v); if (f && !k.user && Zik.refOf(f) === ref) return k.name + ', ' + VNAME[v]; }
  return ref.split('/').pop();
};
const guessKind = f => /loop|boucle/i.test(f.name) ? 'loop' : 'hit';
async function addSound(file, kind) {
  if (!Zik.library) { toast('La bibliothèque de sons est indisponible.'); return null; }
  try {
    const s = await Zik.library.add(file, { name: file.name.replace(/\.[^.]+$/, ''), kind: kind || guessKind(file) });
    await refreshSounds();
    return s;
  } catch (e) { toast((e && e.message) || 'Ce fichier n\u2019a pas pu être lu.'); return null; }
}
function auditionRef(ref, opts) {
  withAudio(async () => {
    if (!engine.playRef) return;
    try { await engine.playRef(ref, Object.assign({ vel: 0.85 }, opts)); } catch (e) { toast('Écoute impossible pour ce son.'); }
  });
}
async function setVoiceFile(voice, file) {
  const s = await addSound(file, 'hit');
  if (!s) return;
  commit('Changer un son', p => { p.voices[voice].sample = 'user:' + s.id; });
  toast(VNAME[voice] + ' : son remplacé par « ' + s.name + ' ».');
}

/* ---------- Transport ---------- */
const playing = () => !!(engine && engine.playing);
/* métronome : réglage de l'appareil, pas du morceau */
const metro = { on: false, vol: 0.6 };
try { Object.assign(metro, JSON.parse(store.get('zik.metro') || '{}')); } catch (e) { /* valeurs par défaut */ }
function applyMetro() {
  const on = metro.on || !!(prise && prise.click);          // une prise met le métronome en route
  if (engine && engine.metronome) Object.assign(engine.metronome, { on, vol: metro.vol });
  pressed($('#metro'), on);
  $('#metrovol').value = metro.vol;
}
function setMetro(change) { Object.assign(metro, change); store.set('zik.metro', JSON.stringify(metro)); applyMetro(); }
/* « Enregistrer les pads » de la découpe : une mesure de décompte quand le métronome est en route */
const wantsCountIn = () => metro.on && !!ui.padRec;
/* Passage en boucle de la frise : pour l'écoute seulement, ni dans le projet ni dans les exports. */
let loopRange = null;
function setLoop(range) {
  loopRange = range;
  if (engine) engine.loopRange = range;
  if (range && ui.mode !== 'song') setMode('song');
  render();
}
function playFrom(bar) {
  if (loopRange && (bar < loopRange[0] || bar >= loopRange[1])) setLoop(null);
  wantPlay = true;
  if (ui.mode !== 'song') { ui.mode = 'song'; saveUi(); renderTransport(); }
  ensureAudio().then(() => {
    if (!wantPlay) return;
    wantPlay = false;
    applyMetro();
    engine.play({ mode: 'song', slot: ui.slot, bar, countIn: wantsCountIn() });
    lastPos = null;
    startLoop(); renderTransport();
  }).catch(() => { wantPlay = false; });
}
function play() {
  wantPlay = true;
  ensureAudio().then(() => {
    if (!wantPlay) return;
    wantPlay = false;
    applyMetro();
    engine.play({ mode: ui.mode, slot: ui.slot, countIn: wantsCountIn() });
    startLoop(); renderTransport();
  }).catch(() => { wantPlay = false; });
}
function stop() {
  wantPlay = false; auditionKit = null;
  priseStopRec();                       // avant le moteur : il donne encore l'instant des notes tenues
  if (engine && engine.playing) engine.stop();
  recStop();
  endHeldNotes();
  renderTransport(); clearHead();
}
const togglePlay = () => playing() || wantPlay ? stop() : play();
function setMode(m) {
  if (prise) priseKeep();
  ui.mode = m; saveUi();
  if (playing()) { engine.stop(); engine.play({ mode: m, slot: ui.slot }); }
  renderTransport();
}
/* Toucher à la grille coupe le suivi : sinon la mesure affichée change sous les doigts. */
function unfollow() {
  if (!ui.follow) return;
  ui.follow = false; saveUi();
  renderFollow();
}
function setFollow(on) {
  ui.follow = on; saveUi();
  if (on && lastPos) { const step = lastPos.step; lastPos = null; showPosition({ slot: ui.mode === 'song' ? engine.position().slot : ui.slot, step, chainIndex: engine.position().chainIndex }); }
  render();
}
function renderFollow() {
  if (!R.built) return;
  R.follow.checked = ui.follow;
  R.refollow.hidden = ui.follow;
}
function setSlot(i) {
  if (prise && i !== prise.slot) priseKeep();
  ui.slot = i; ui.bar = 0; ui.sel = null; ui.box = null; saveUi();
  if (playing() && ui.mode === 'pattern') engine.queueSlot(i);
  render();
}

let loopOn = false, lastPos = null;
function startLoop() {
  if (loopOn) return;
  loopOn = true;
  requestAnimationFrame(frame);
}
/* Vumètre : huit segments par voie, éteints (pâles) à l'arrêt ; les deux derniers marquent la saturation. */
const METER_SEGS = 8, METER_HOT = 2;
function paintMeter(m) {
  const cv = $('#meter'), dpr = window.devicePixelRatio || 1;
  const W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
  if (!W || !H) return;
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const c = cv.getContext('2d'), css = getComputedStyle(document.documentElement);
  const ink = css.getPropertyValue('--ink'), accent = css.getPropertyValue('--accent');
  const gap = Math.max(1, Math.round(dpr)), edge = gap, bar = Math.floor((H - 2 * edge - gap) / 2);
  const x = i => edge + Math.round(i * (W - 2 * edge + gap) / METER_SEGS);
  c.clearRect(0, 0, W, H);
  [m ? m.l : 0, m ? m.r : 0].forEach((v, row) => {
    const lit = v > 0.002 ? Math.ceil(clamp((20 * Math.log10(v) + 48) / 48, 0, 1) * METER_SEGS) : 0;
    for (let i = 0; i < METER_SEGS; i++) {
      const hot = i >= METER_SEGS - METER_HOT, on = i < lit;
      c.fillStyle = hot || (on && m.peak > 0.99) ? accent : ink;
      c.globalAlpha = on ? 1 : hot ? 0.32 : 0.16;
      c.fillRect(x(i), edge + row * (bar + gap), x(i + 1) - x(i) - gap, bar);
    }
  });
  c.globalAlpha = 1;
}
function drawMeter() {
  const m = playing() || audioReady ? engine.meter() : null;
  paintMeter(m);
  return m ? Math.max(m.l, m.r) : 0;
}
/* au chargement et quand la largeur change (le canvas est redimensionné, donc effacé) */
new ResizeObserver(() => { if (!loopOn) paintMeter(null); }).observe($('#meter'));
function frame() {
  if (!engine) { loopOn = false; return; }
  let level = 0;
  try {
    level = drawMeter();
    if (R.built) paintLevels(true);
    if (playing()) {
      const pos = engine.position();
      if (pos && pos.playing !== false) showPosition(pos);
    }
  } catch (e) { console.warn(e); }
  if (playing() || level > 0.002) { if (Zik.perf) Zik.perf.next(frame); else requestAnimationFrame(frame); }
  else { loopOn = false; paintMeter(null); paintLevels(false); renderTransport(); clearHead(); }
}
function showPosition(pos) {
  const step = Math.floor(pos.step), slot = pos.slot, key = slot + ':' + step + ':' + pos.chainIndex;
  if (lastPos && lastPos.key === key) return;
  lastPos = { key, slot, step, chainIndex: pos.chainIndex };
  if (ui.follow) {
    const bar = Math.floor(step / 16);
    if (ui.mode === 'song' && slot !== ui.slot) { ui.slot = slot; ui.bar = bar; ui.sel = null; render(); }
    else if (slot === ui.slot && bar !== ui.bar) { ui.bar = bar; render(); }
  }
  paintHead();
}
function paintHead() {
  if (ui.tab !== 'groovebox' || !R.built) return;
  $$('.ph', R.view).forEach(e => e.classList.remove('ph'));
  R.head.style.display = 'none';
  $$('.slot', R.view).forEach((b, i) => b.classList.toggle('playing', !!(lastPos && lastPos.slot === i)));
  R.arr.head(lastPos && ui.mode === 'song' ? lastPos : null);
  if (!lastPos || lastPos.slot !== ui.slot) return;
  const inView = lastPos.step - drumBase();
  if (inView >= 0 && inView < R.cols * 16) for (const row of R.colCells) row[inView].classList.add('ph');
  const col = lastPos.step - ui.bar * 16;
  if (col < 0 || col > 15) return;
  R.head.style.display = 'block';
  R.head.style.transform = 'translateX(' + col * 100 + '%)';
  for (const n of R.lane.querySelectorAll('.note')) if (+n.dataset.from <= col && col < +n.dataset.to) n.classList.add('ph');
}
function clearHead() { lastPos = null; paintHead(); }

function renderTransport() {
  const on = playing();
  for (const b of [$('#play'), $('#play2')]) b.classList.toggle('on', on);
  $('#playlbl').textContent = on ? 'Stop' : 'Lecture';
  $('#play').setAttribute('aria-label', on ? 'Stop' : 'Lecture');
  $$('[data-mode]').forEach(b => pressed(b, b.dataset.mode === ui.mode));
}
function renderTop() {
  const p = P();
  setVal($('#pname'), p.name || '');
  setVal($('#bpm'), Math.round(p.bpm));
  setVal($('#swing'), p.swing);
  $('#swingv').textContent = Math.round(p.swing / 0.6 * 100) + ' %';
  Array.from($('#root').options).forEach((o, i) => { const t = spellPc(60 + i, i, p.scale).name; if (o.textContent !== t) o.textContent = t; });
  setVal($('#root'), p.root);
  setVal($('#scale'), p.scale);
  $('#undo').disabled = !flag(history.canUndo);
  $('#redo').disabled = !flag(history.canRedo);
}
const flag = x => typeof x === 'function' ? x.call(history) : !!x;

/* ---------- Vues de la Groovebox ---------- */
/* Sous-liste de l'onglet « Groovebox » : n'afficher qu'une partie (style.css, data-gv). Sans effet au téléphone. */
const GVIEWS = [['tout', 'Tout'], ['rythme', 'Rythme'], ['melodie', 'Mélodie'], ['morceau', 'Arrangement'], ['mixage', 'Mixage']];
if (!GVIEWS.some(v => v[0] === ui.gview)) ui.gview = 'tout';
const shownIn = view => !frameOff(view) && (!!(Zik.phone && Zik.phone()) || ui.gview === 'tout' || ui.gview === view);

/* ---------- Ordre et visibilité des cadres ---------- */
/* Réglages, Apparence. La barre Motif reste en haut. L'ordre de cette liste est celui par défaut : un cadre ajouté
   plus tard apparaît aussi chez qui a changé l'ordre. Choix gardé dans « zik.cadres » (donnée non fiable). */
const FRAMES = [['morceau', 'Arrangement', 'morceau'], ['batterie', 'Batterie', 'rythme'], ['notes', 'Notes et son', 'melodie'],
  ['console', 'Console', 'mixage'], ['direct', 'En direct', 'mixage']];
function layout() {
  let o = null;
  try { o = JSON.parse(store.get('zik.cadres') || 'null'); } catch (e) { /* illisible : disposition par défaut */ }
  const known = list => (Array.isArray(list) ? list : []).filter((id, i, a) => FRAMES.some(f => f[0] === id) && a.indexOf(id) === i);
  const order = known(o && o.ordre);
  FRAMES.forEach(([id], i) => {
    if (!order.includes(id)) order.splice(i ? order.indexOf(FRAMES[i - 1][0]) + 1 : 0, 0, id);
  });
  return { order, off: known(o && o.masques) };
}
const saveLayout = (order, off) => { store.set('zik.cadres', JSON.stringify({ ordre: order, masques: off })); applyLayout(); };
/* vrai si tous les cadres de cette vue sont masqués : ses raccourcis ne répondent plus */
function frameOff(view) {
  const off = layout().off, mine = FRAMES.filter(f => f[2] === view);
  return mine.length > 0 && mine.every(f => off.includes(f[0]));
}
function applyLayout() {
  if (!R.frames) return;
  releaseHolds();
  const { order, off } = layout();
  /* programme Windows : deux cadres peuvent partager un même bloc (voir app.cadres) */
  const blocks = [...new Set(order.map(id => R.frames[id]))];
  const now = Array.from(R.view.children).filter(el => blocks.includes(el));
  if (blocks.some((el, i) => el !== now[i])) for (const el of blocks) R.view.append(el);
  for (const el of blocks) el.classList.toggle('cadre-off', order.filter(id => R.frames[id] === el).every(id => off.includes(id)));
  R.view.append(R.emptyNote);
  /* rien de caché ne reste sélectionné ni tenu */
  if (off.includes('batterie')) { ui.box = null; hovered = null; if (ui.zone === 'drums') ui.zone = null; paintBox(); }
  if (off.includes('notes')) { ui.sel = null; endHeldNotes(); if (ui.zone === 'melo') ui.zone = null; }
  paintEmpty();
}
/* Une vue dont tous les cadres sont masqués le dit, au lieu de rester vide. */
function paintEmpty() {
  if (!R.emptyNote) return;
  const off = layout().off;
  R.emptyNote.hidden = !!(Zik.phone && Zik.phone()) || !(ui.gview === 'tout' ? FRAMES.every(f => off.includes(f[0])) : frameOff(ui.gview));
}
function resetLayout() {
  try { localStorage.removeItem('zik.cadres'); } catch (e) { /* stockage fermé */ }
  applyLayout();
  unfoldAll();
  if (R.built) { render(); renderRoll(true); if (shownIn('melodie')) scrollRoll(); }
}
const gvBox = h('div', { class: 'gviews', id: 'gviews', role: 'group', 'aria-label': 'Vues de la Groovebox', hidden: true },
  GVIEWS.map(([id, name]) => btn(name, { class: 'gview', 'data-gview': id, onclick: () => setGView(id) })));
function markGView() {
  if (R.view) R.view.dataset.gv = ui.gview;
  for (const b of gvBox.children) { if (b.dataset.gview === ui.gview) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }
}
function setGView(id) {
  if (id === ui.gview) return;
  releaseHolds();
  if (prise && (id === 'morceau' || id === 'mixage')) priseKeep();   // ni grille ni piano
  ui.gview = id; saveUi(); markGView();
  /* rien de caché ne garde le focus, la sélection ou des notes tenues */
  const a = document.activeElement;
  if (a && R.view.contains(a) && !a.getClientRects().length) a.blur();
  if (!shownIn('rythme')) { ui.box = null; hovered = null; }
  if (!shownIn('melodie')) { ui.sel = null; ui.multi = null; endHeldNotes(); }
  if (id !== 'tout') ui.zone = id === 'rythme' ? 'drums' : id === 'melodie' ? 'melo' : null;
  window.scrollTo(0, 0);
  renderGroovebox(); paintBox(); renderRoll(true);
  if (shownIn('melodie')) scrollRoll();
  paintEmpty();
  window.dispatchEvent(new Event('resize'));   // les dessins reprennent leurs mesures
}

/* ---------- Petits menus ---------- */
/* Une liste qui s'ouvre sous son bouton ; Échap, un choix ou un clic ailleurs la referment. */
function popMenu(wrap, toggles, box) {
  const set = on => { box.hidden = !on; toggles.forEach(t => t.setAttribute('aria-expanded', String(on))); };
  set(false);
  document.addEventListener('pointerdown', e => { if (!box.hidden && !wrap.contains(e.target)) set(false); }, true);
  box.addEventListener('click', e => { if (e.target.closest('button')) set(false); });
  wrap.addEventListener('keydown', e => { if (e.key === 'Escape' && !box.hidden) { e.preventDefault(); e.stopPropagation(); set(false); toggles[0].focus(); } });
  wrap.addEventListener('focusout', e => { if (e.relatedTarget && !wrap.contains(e.relatedTarget)) set(false); });
  return set;
}
function menuButton(text, attrs, items) {
  const box = h('div', { class: 'popbox' }, items);
  const toggle = btn(text, Object.assign({ class: 'btn poptoggle', 'aria-haspopup': 'true' }, attrs, { onclick: () => set(box.hidden) }));
  const wrap = h('span', { class: 'pop' }, toggle, box);
  const set = popMenu(wrap, [toggle], box);
  return wrap;
}

/* Double-clic ou Entrée sur un bloc de la frise : son motif, dans la vue Rythme (ordinateur). */
function openRhythm(i) {
  setSlot(i);
  if (Zik.phone && Zik.phone()) return;
  if (frameOff('rythme')) { toast('La batterie est masquée : Réglages, Apparence.'); return; }
  setGView('rythme');
  const c = R.view.querySelector('.cell[data-v][tabindex="0"]');
  if (c) c.focus({ preventScroll: true });
}

/* ---------- Groovebox : construction ---------- */
const R = { built: false };
const stepsBox = () => h('div', { class: 'steps' });
function buildGroovebox(root) {
  R.view = root;
  /* Style : dans la barre Motif (au téléphone, mobile.js en refait un écran « Style »).
     Choisir dans la liste ne change rien : seul le bouton applique le style. */
  R.style = h('select', { class: 'select', id: 'style', onchange: () => { ui.style = R.style.value; renderStyle(); if (R.tempoNote) toast(R.tempoNote.trim()); } });
  R.styleNote = h('p', { class: 'lbl', id: 'stylenote' });
  for (const s of G.STYLES) R.style.append(opt(s.id, s.name));
  R.create = btn('Créer', { id: 'regen', class: 'btn on', onclick: createStyle });
  const styleBox = h('span', { class: 'row', id: 'stylebox' }, h('label', { class: 'lbl', for: 'style', text: 'Style' }), R.style, R.create,
    menuButton('▾', { id: 'newmore', 'aria-label': 'Autres créations', title: 'Nouveau morceau dans ce style' }, [
      btn('Nouveau morceau dans ce style', { id: 'newsong', class: 'btn', title: 'Remplace tout le morceau ; votre travail est d\u2019abord rangé dans les projets', onclick: newSong }),
      R.styleNote]));
  /* « Bloquer » et « Relancer » : à côté de chaque partie */
  const partBox = (id, name) => h('span', { class: 'part', 'data-part': id }, h('span', { text: id === 'tops' ? 'Autres percussions' : name }),
    btn('Bloquer', { class: 'btn lock', title: 'Garder cette partie telle quelle', onclick: () => commit('Bloquer une partie', p => { p.locks[id] = !p.locks[id]; }) }),
    btn('Relancer', { class: 'btn again', 'aria-label': 'Relancer : ' + name, title: 'Réécrit cette partie seule', onclick: () => generate([id], false) }));
  const drumParts = PARTS.filter(x => !TRACKS.includes(x[0])).map(x => partBox(x[0], x[1]));
  const noteParts = PARTS.filter(x => TRACKS.includes(x[0])).map(x => partBox(x[0], x[1]));

  /* Motifs */
  R.barLbl = h('span', { class: 'mono', id: 'barlbl' });
  R.follow = h('input', { type: 'checkbox', id: 'follow', onchange: () => setFollow(R.follow.checked) });
  R.refollow = btn('Suivre à nouveau', { id: 'refollow', title: 'La grille ne défile plus avec la lecture', hidden: true, onclick: () => setFollow(true) });
  R.barNow = h('span', { class: 'mono', id: 'barnow' });
  R.paste = btn('Coller', { id: 'paste', onclick: () => { if (!ui.clip) return; commit('Coller un motif', p => { const name = p.patterns[ui.slot].name; p.patterns[ui.slot] = clone(ui.clip); if (name) p.patterns[ui.slot].name = name; else delete p.patterns[ui.slot].name; }); } });
  R.slots = h('span', { class: 'seg slots', role: 'group', 'aria-label': 'Motifs' });
  R.patAdd = btn('Motif vide', { id: 'patadd', title: 'Ajoute un motif vide (16 au plus)', onclick: () => newPattern(null) });
  R.patDup = btn('Dupliquer', { id: 'patdup', title: 'Ajoute une copie du motif affiché', onclick: () => newPattern(ui.slot) });
  R.patName = btn('Nommer', { id: 'patname', onclick: namePattern });
  R.patDel = btn('Supprimer', { id: 'patdel', onclick: deletePattern });
  R.patMore = menuButton('Plus ▾', { id: 'patmore', title: 'Nommer, supprimer, copier, coller ou vider le motif' }, [
    R.patName, R.patDel,
    btn('Copier', { id: 'copy', onclick: () => { ui.clip = clone(P().patterns[ui.slot]); R.paste.disabled = false; toast('Motif ' + LETTERS[ui.slot] + ' copié.'); } }),
    R.paste,
    btn('Vider', { id: 'clear', onclick: clearPattern })]);
  /* enregistrement de ce qu'on joue : un rond, un carré pendant la prise (voir « Prise ») */
  R.recBtn = btn('', { id: 'rec', class: 'btn rec', onclick: priseButton });
  R.recBtn.append(h('i', { 'aria-hidden': 'true' }));
  const pat = h('section', { class: 'panel row', 'aria-label': 'Motifs' },
    h('h2', { text: 'Motif' }), R.recBtn, R.slots, R.patAdd, R.patDup, R.patMore,
    h('span', { class: 'sep' }),
    h('span', { class: 'lbl', text: 'Longueur' }),
    h('span', { class: 'seg', role: 'group', 'aria-label': 'Longueur du motif, en mesures' }, [1, 2, 4].map(n => btn(String(n), { 'data-bars': n, 'aria-label': n + ' mesure(s)', title: 'Longueur du motif : ' + n + (n > 1 ? ' mesures' : ' mesure'), onclick: () => setBars(n) }))),
    h('span', { class: 'row' },
      btn('<', { id: 'barprev', 'aria-label': 'Mesure précédente', onclick: () => moveBar(-1) }), R.barLbl,
      btn('>', { id: 'barnext', 'aria-label': 'Mesure suivante', onclick: () => moveBar(1) })),
    h('label', { class: 'check', title: 'La grille suit la lecture' }, R.follow, 'Suivre'),
    h('span', { class: 'sep' }),
    styleBox);
  R.arr = Zik.arrange({ h, btn, opt, P, commit: (label, fn) => commit(label, fn), preview, toast, ui, setSlot, playFrom, store, openRhythm, setLoop, loop: () => loopRange });

  /* Batterie */
  R.cells = {}; R.rows = {};
  const ruler = h('div', { class: 'drow ruler' }, h('div', { class: 'rhead' }, R.barNow, h('span', { class: 'lbl beats', text: 'Temps' })), stepsBox());
  R.ruler = $$('.steps', ruler)[0];
  R.detailBtn = btn('Régler une case', { id: 'stepmode', 'aria-pressed': 'false', onclick: () => setDetails(!ui.detail) });
  R.viewBtns = [1, 2, 4].map(n => btn(String(n), { 'data-view': n, 'aria-label': 'Afficher ' + n + (n > 1 ? ' mesures' : ' mesure'), title: 'Voir ' + n + (n > 1 ? ' mesures à la fois' : ' mesure à la fois'), onclick: () => setView(n) }));
  const view = h('span', { class: 'row view-ctl', title: 'Aussi avec Ctrl + molette sur la grille' }, h('span', { class: 'lbl', text: 'Voir' }), h('span', { class: 'seg', role: 'group', 'aria-label': 'Mesures affichées' }, R.viewBtns));
  R.boxCount = h('span', { class: 'mono' });
  R.boxPaste = btn('Coller', { id: 'boxpaste', onclick: pasteCells });
  R.boxBar = h('span', { class: 'row box-bar', id: 'boxbar', hidden: true, role: 'group', 'aria-label': 'Cases sélectionnées' }, R.boxCount,
    btn('Vider', { id: 'boxclear', onclick: () => emptyCells('Vider des cases') }), btn('Copier', { id: 'boxcopy', onclick: copyCells }), R.boxPaste);
  R.kit = h('select', { class: 'select', id: 'drumkit', onchange: () => useKit(R.kit.value) });
  R.drumOff = offSign('drumoff', () => 'drums');
  R.sliceOff = offSign('sliceoff', () => 'slices');
  const tools = h('div', { class: 'row drum-tools' }, h('h2', { text: 'Batterie' }), R.drumOff, R.sliceOff,
    h('label', { class: 'row', title: 'Les kits de l\u2019onglet Sons. Les sons choisis voix par voix sont remplacés.' }, h('span', { class: 'lbl', text: 'Kit' }), R.kit),
    R.detailBtn, view, h('span', { class: 'sep' }), drumParts, R.refollow, R.boxBar);
  const grid = h('section', { class: 'panel drums', id: 'drums', 'aria-label': 'Grille de batterie' }, tools, ruler);
  grid.addEventListener('pointerdown', e => { ui.zone = 'drums'; if (e.target.closest('.cell')) unfollow(); }, true);
  grid.addEventListener('focusin', () => { ui.zone = 'drums'; });
  VOICES.forEach((v, r) => {
    const steps = stepsBox();
    R.cells[v] = [];
    const name = btn(VNAME[v], { class: 'btn name', title: 'Écouter', onpointerdown: e => { if (e.button === 0) padHit(v); }, onclick: e => { if (e.detail === 0) padHit(v); } });
    const mute = btn('M', { class: 'btn mini mute', title: 'Couper', 'aria-label': 'Couper ' + VNAME[v], onclick: () => { ui.solo = null; commit('Couper une voix', p => { p.voices[v].mute = !p.voices[v].mute; }); } });
    const solo = btn('S', { class: 'btn mini solo', title: 'Seule', 'aria-label': 'Écouter seule : ' + VNAME[v], onclick: () => soloVoice(v) });
    const vol = h('input', { type: 'range', min: 0, max: 1.5, step: 0.01, 'aria-label': 'Volume ' + VNAME[v],
      oninput: e => preview(p => { p.voices[v].vol = +e.target.value; }),
      onchange: e => commit('Volume d\u2019une voix', p => { p.voices[v].vol = +e.target.value; }) });
    const son = btn('Son', { class: 'btn son', 'aria-label': 'Réglages du son : ' + VNAME[v], onclick: () => voicePanel(v) });
    const row = h('div', { class: 'drow', 'data-row': v }, h('div', { class: 'dhead' }, name, mute, solo, vol, son), steps);
    dropTarget(row, f => setVoiceFile(v, f));
    R.rows[v] = { row, steps, mute, solo, vol, son, name };
    grid.append(row);
  });
  /* Tranches */
  R.sliceCells = [];
  const sliceSteps = R.sliceSteps = stepsBox();
  R.sliceSel = h('select', { class: 'select', 'aria-label': 'Tranche à placer', onchange: () => { ui.sliceNum = +R.sliceSel.value; } });
  R.sliceRow = h('div', { class: 'drow' }, h('div', { class: 'dhead' }, h('span', { class: 'lbl', text: 'Tranches' }), R.sliceSel,
    btn('Écouter', { onclick: () => withAudio(() => engine.playSlice && engine.playSlice(ui.sliceNum, 0.85)) })), sliceSteps);
  grid.append(R.sliceRow, h('div', { class: 'drop-note', id: 'drumhint', text: Zik.touch() ? 'Appui long sur un pas allumé : chance, roulement, une fois sur. Glissez vers le haut ou le bas sur un pas allumé pour régler sa force.' : 'Clic droit sur une case : chance, roulement, une fois sur. Glissez un fichier audio sur une ligne pour remplacer son son. Glissez vers le haut ou le bas sur un pas allumé pour régler sa force. Maj + clic ou Maj + glisser : sélectionner plusieurs cases (Suppr les vide, Ctrl + C et V les copient). Ctrl + molette : plus ou moins de mesures.' }));
  boxEvents(grid);
  gridEvents(grid);
  sliceEvents(sliceSteps);
  setColumns(1);

  const melo = buildMelodic(), sound = buildSoundPanel(), mixer = buildMixer(), perf = buildPerf();
  melo.firstElementChild.after(h('div', { class: 'row note-parts' }, noteParts));
  root.append(pat, R.arr.el, grid, h('div', { class: 'melo-wrap' }, melo, sound), mixer, h('div', { class: 'fx-wrap' }, perf), buildPriseBar());
  Zik.fold(pat, 'motif', 'Motif');
  Zik.fold(R.arr.el, 'morceau', 'Arrangement');
  /* rien de caché ne reste sélectionné : Suppr n'efface pas à l'aveugle */
  Zik.fold(grid, 'batterie', 'Batterie', on => { if (on) { ui.box = null; paintBox(); } });
  Zik.fold(melo, 'notes', 'Notes', on => { if (on) ui.sel = null; renderRoll(true); if (!on) scrollRoll(); });
  Zik.fold(sound, 'son', 'Son');
  Zik.fold(mixer, 'console', 'Console');
  Zik.fold(perf, 'direct', 'En direct', releaseHolds);
  R.frames = { morceau: R.arr.el, batterie: grid, notes: melo.parentElement, console: mixer, direct: perf.parentElement };
  R.emptyNote = h('p', { class: 'drop-note', id: 'cadresvides', hidden: true, text: 'Les cadres de cette vue sont masqués : Réglages, Apparence.' });
  R.built = true;
  /* la barre de prise se pose au-dessus du piano au téléphone : il remonte d'autant */
  const take = $('.take-bar', root);
  if (take && window.ResizeObserver) new ResizeObserver(() => root.style.setProperty('--takeh', take.offsetHeight + 'px')).observe(take);
  markGView();
  applyLayout();
  setDetails(!!ui.detail);
}

const ALL_PARTS = PARTS.map(x => x[0]);
/* Rien à perdre : aucun motif n'a de coup ni de note, ou c'est encore la boucle de départ. */
const isEmpty = p => p.patterns.every(x => VOICES.every(v => !x.drums[v].some(Boolean)) && [...TRACKS, 'slices'].every(t => !(x[t] || []).some(Boolean)));
const isFresh = p => isEmpty(p) || S.serialize(S.normalize(p)) === S.serialize(S.normalize(S.create()));
/* « Créer dans ce style » : le motif affiché seulement. Sur un projet neuf ou vide : le style en entier. */
function createStyle() {
  return generate(ALL_PARTS, isFresh(P()), R.style.value, true);
}
/* Garde le travail en cours dans les projets, sous un nom explicite ; lève si impossible. */
function keepWork(why) {
  const now = S.normalize(P()), when = new Date();
  const tail = ' (' + (why || 'avant un nouveau morceau') + ', ' +
    when.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) + ' à ' + when.toLocaleTimeString('fr-FR');
  /* 80 caractères au plus : un nom coupé par saveAs perdrait l'heure et écraserait un rangement précédent */
  const stem = (now.name || 'Sans titre').slice(0, Math.min(40, 74 - tail.length)) + tail;
  const taken = new Set(S.listSaved().map(x => x.name));
  let name = stem + ')';
  for (let i = 2; taken.has(name); i++) name = stem + ', ' + i + ')';
  return S.saveAs(name, now).name;
}
/* Un nom proposé, à remplacer : la liste des morceaux reste lisible. */
const nameField = () => h('input', { class: 'field', id: 'newname', maxlength: 60, autocomplete: 'off', 'aria-label': 'Nom du morceau',
  value: 'Morceau du ' + new Date().toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) });
const nameRow = input => h('label', { class: 'row' }, h('span', { class: 'lbl', text: 'Nom' }), input);
async function newSong() {
  const style = R.style.value, st = G.STYLES.find(x => x.id === style);
  if (ALL_PARTS.every(x => P().locks[x])) { toast('Tout est bloqué : débloquez une partie pour la relancer.'); return; }
  let kept = null, name = null;
  if (!isFresh(P())) {
    const input = nameField();
    if (!await confirmBox('Nouveau morceau en ' + st.name + ' ? Le tempo, la tonalité, les sons, le mixage, les motifs A à D et l\u2019ordre du morceau sont remplacés (les parties bloquées restent). ' +
      'Votre travail actuel est d\u2019abord rangé dans ce navigateur (nom du morceau, Ouvrir).', 'Nouveau morceau', nameRow(input))) return;
    name = input.value.trim();
    try { kept = keepWork(); }
    catch (e) {
      if (!await confirmBox('Votre travail actuel ne peut pas être conservé. ' + e.message +
        ' Créer quand même ? Le bouton Annuler ne le rétablira que tant que la page reste ouverte.', 'Créer quand même')) return;
    }
  }
  await generate(ALL_PARTS, true, style, false, name);
  if (kept) toast('Nouveau morceau créé. Le précédent est rangé sous « ' + kept + ' ».');
}
async function generate(parts, newStyle, style, all, name) {
  const p = P();
  const free = parts.filter(x => !p.locks[x]);
  if (!free.length) { toast('Tout est bloqué : débloquez une partie pour la relancer.'); return; }
  try {
    const n = clone(G.generate(p, { style: style || p.style, seed: Math.floor(Math.random() * 2 ** 31), parts: newStyle ? parts : free, newStyle, slot: ui.slot }));
    if (style) n.style = style;          // « Relancer » suit ensuite ce style
    if (name) n.name = name;
    const body = x => JSON.stringify([x.drums, x.bass, x.chords, x.lead]);
    const changed = n.patterns.map((x, i) => !p.patterns[i] || body(x) !== body(p.patterns[i]));
    const whole = (all || newStyle) && ALL_PARTS.every(x => !p.locks[x]);
    if (all && p.patterns.some((x, i) => x.hand && changed[i]) &&
      !await confirmBox('Vous avez retouché ce motif à la main. Le remplacer ? Annuler permet de le retrouver.', 'Remplacer')) return;
    n.patterns.forEach((x, i) => { if (p.patterns[i] && p.patterns[i].hand && !(whole && changed[i])) x.hand = true; else delete x.hand; });
    if (style) ui.style = null;
    commit(newStyle ? 'Nouveau morceau' : style ? 'Créer dans ce style' : 'Relancer', d => { Object.assign(d, n); }, { generated: true });
    loadSounds(P());
    ui.sel = null;
    render();
  } catch (e) { console.warn(e); toast((e && e.message) || 'La génération a échoué.'); }
}
function renderStyle() {
  const p = P();
  if (ui.style === p.style) ui.style = null;
  const id = ui.style || p.style;
  if (R.style.value !== id) R.style.value = id;
  const st = G.STYLES.find(s => s.id === id);
  R.style.title = st ? st.desc : '';
  const tempo = st && (p.bpm < st.bpm[0] || p.bpm > st.bpm[1])
    ? ' Ce style se joue plutôt entre ' + st.bpm[0] + ' et ' + st.bpm[1] + ' : votre tempo est gardé.' : '';
  R.tempoNote = tempo;
  R.styleNote.textContent = isFresh(p)
    ? 'Choisir un style ne change rien. Projet neuf ou vide : « Créer » installe le style en entier (tempo, tonalité, sons, motifs et morceau).'
    : '« Créer » réécrit le motif affiché (parties non bloquées) : tempo, tonalité, sons et morceau ne changent pas. « Nouveau morceau » remplace tout.' + tempo;
  R.create.title = R.styleNote.textContent;
}
function useKit(id) {
  commit('Changer de kit', d => { d.kit = id; VOICES.forEach(v => { d.voices[v].sample = null; }); });
  loadSounds(P());
}
function renderKit() {
  const id = P().kit, list = manifest.kits.map(k => [k.id, k.name]);
  if (!list.some(k => k[0] === id)) list.push([id, kitName(id)]);
  const sig = JSON.stringify(list);
  if (R.kit.dataset.sig !== sig) { R.kit.dataset.sig = sig; R.kit.replaceChildren(...list.map(k => opt(k[0], k[1]))); }
  R.kit.value = id;
}

const stepArrays = pat => [...VOICES.map(v => [pat.drums, v, 0]), ...TRACKS.map(t => [pat, t, null]), [pat, 'slices', null]];
function clearPattern() {
  ui.bar = 0; ui.sel = null; ui.box = null;
  commit('Vider le motif', p => {
    for (const [obj, k, empty] of stepArrays(p.patterns[ui.slot])) if (obj[k]) obj[k] = Array(64).fill(empty);
    p.patterns[ui.slot].bars = 1;
  });
  render();
  toast('Motif ' + LETTERS[ui.slot] + ' vidé. Annuler permet de le retrouver.');
}
function setBars(n) {
  commit('Longueur du motif', p => {
    const pat = p.patterns[ui.slot], old = pat.bars;
    pat.bars = n;
    if (n <= old) return;
    const arrs = stepArrays(pat).filter(([o, k]) => o[k]);
    const empty = arrs.every(([o, k]) => o[k].slice(old * 16, n * 16).every(x => !x));
    if (!empty) return;
    for (const [o, k] of arrs) for (let i = old * 16; i < n * 16; i++) o[k][i] = clone(o[k][i % (old * 16)]);
    for (const key of St.KEYS) for (let i = old * 16; i < n * 16; i++) St.set(pat, key, i, St.get(pat, key, i % (old * 16)));
  });
}
/* Mesures affichées à la fois : une seule au téléphone et dans une fenêtre étroite */
const viewBars = () => ((Zik.phone && Zik.phone()) || small.matches ? 1 : clamp(ui.view | 0, 1, P().patterns[ui.slot].bars));
const pageBar = () => ui.bar - ui.bar % viewBars();
const drumBase = () => pageBar() * 16;
function setView(n) { ui.view = n; saveUi(); render(); }
function setColumns(n) {
  if (R.cols === n) return;
  R.cols = n;
  const fill = (box, make) => Array.from({ length: n * 16 }, (_, c) => { const x = make(c); x.dataset.c = c; box.append(x); return x; });
  for (const box of [R.ruler, R.sliceSteps, ...VOICES.map(v => R.rows[v].steps)]) box.textContent = '';
  VOICES.forEach((v, r) => {
    R.cells[v] = fill(R.rows[v].steps, c => h('button', { type: 'button', class: 'cell' + (Math.floor(c / 4) % 2 ? ' beat' : ''), 'data-v': v, tabindex: r === 0 && c === 0 ? '0' : '-1' }));
  });
  R.sliceCells = fill(R.sliceSteps, () => h('button', { type: 'button', class: 'cell slice-cell' }));
  /* en plusieurs mesures, le début de chacune porte son numéro et la choisit pour la grille des notes */
  fill(R.ruler, c => n > 1 && c % 16 === 0
    ? h('button', { type: 'button', class: 'barno', onclick: () => { ui.bar = pageBar() + c / 16; ui.sel = null; unfollow(); render(); } })
    : h('span', { 'aria-hidden': 'true', text: c % 4 ? '' : String(c % 16 / 4 + 1) }));
  R.colCells = [R.ruler.children, ...VOICES.map(v => R.cells[v]), R.sliceCells];
  const drums = R.drums;
  drums.classList.toggle('multi', n > 1);
  drums.classList.toggle('v4', n === 4);
}
function moveBar(d) {
  const n = viewBars();
  ui.bar = clamp(pageBar() + d * n, 0, P().patterns[ui.slot].bars - n);
  ui.sel = null;
  /* choisir une mesure à la main arrête le suivi automatique */
  unfollow();
  render();
}

/* ---------- Motifs : A à P ---------- */
function newPattern(from) {
  if (P().patterns.length >= Zik.song.PAT_MAX) { toast('Seize motifs au plus.'); return; }
  const i = P().patterns.length, bars = P().patterns[ui.slot].bars;
  commit(from == null ? 'Nouveau motif' : 'Dupliquer un motif', p => { Zik.song.addPattern(p, from, bars); }, { raw: true });
  setSlot(i);
  toast(from == null ? 'Motif ' + LETTERS[i] + ' ajouté, vide.' : 'Motif ' + LETTERS[i] + ' : copie du motif ' + LETTERS[from] + '.');
}
function namePattern() {
  const i = ui.slot;
  dialog('Nom du motif ' + LETTERS[i], (body, d) => {
    const input = h('input', { class: 'field', id: 'patnametext', maxlength: 24, value: P().patterns[i].name || '', placeholder: 'Couplet, refrain…', 'aria-label': 'Nom du motif' });
    const ok = () => {
      const name = input.value.trim().slice(0, 24);
      d.close();
      commit('Nommer un motif', p => { if (name) p.patterns[i].name = name; else delete p.patterns[i].name; }, { raw: true });
    };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    body.append(input, h('div', { class: 'row' }, btn('Valider', { class: 'btn accent', id: 'patnameok', onclick: ok })));
  });
}
async function deletePattern() {
  const i = ui.slot, uses = Zik.song.patternUses(P(), i);
  if (P().patterns.length <= Zik.song.PAT_MIN) { toast('Un morceau garde au moins quatre motifs.'); return; }
  if (uses && !await confirmBox('Le motif ' + LETTERS[i] + ' est utilisé ' + uses + ' fois dans le morceau. Le supprimer retire aussi ces blocs.', 'Supprimer')) return;
  commit('Supprimer un motif', p => { Zik.song.removePattern(p, i); }, { raw: true });
  if (engine && engine.dropSlot) engine.dropSlot(i);
  ui.slot = Math.min(i, P().patterns.length - 1); ui.bar = 0; ui.sel = null; saveUi();
  render();
  toast('Motif ' + LETTERS[i] + ' supprimé. Les motifs suivants changent de lettre. Annuler permet de le retrouver.');
}
function renderSlots() {
  const pats = P().patterns;
  while (R.slots.children.length > pats.length) R.slots.lastChild.remove();
  while (R.slots.children.length < pats.length) { const i = R.slots.children.length; R.slots.append(btn(LETTERS[i], { class: 'btn slot', onclick: () => setSlot(i) })); }
  Array.from(R.slots.children).forEach((b, i) => {
    pressed(b, i === ui.slot);
    b.title = pats[i].name || '';
    b.setAttribute('aria-label', 'Motif ' + LETTERS[i] + (pats[i].name ? ', ' + pats[i].name : ''));
  });
  R.patAdd.disabled = R.patDup.disabled = pats.length >= Zik.song.PAT_MAX;
  R.patDel.disabled = pats.length <= Zik.song.PAT_MIN;
}

/* ---------- Détails d'un pas : chance, roulement, une fois sur ---------- */
const St = Zik.steps;
const rollable = key => St.ROLLS.includes(key);
const modText = m => !m ? '' : [m.p != null ? 'chance ' + Math.round(m.p * 100) + ' %' : '', m.r ? 'roulement ' + m.r : '', m.c ? 'une fois sur ' + m.c.split(':')[1] : ''].filter(Boolean).join(', ');
/* Traces visibles d'un pas : traits de roulement, contour en tirets pour la chance, « 2:4 » */
function decorate(el, m) {
  for (const x of el.querySelectorAll('.subs,.cond')) x.remove();
  el.classList.toggle('prob', !!(m && m.p != null));
  el.classList.toggle('roll-step', !!(m && m.r));
  if (!m) return;
  if (m.r) el.append(h('span', { class: 'subs', 'aria-hidden': 'true' }, Array.from({ length: m.r }, () => h('i'))));
  if (m.c) el.append(h('span', { class: 'cond', 'aria-hidden': 'true', text: m.c }));
}
/* « Régler une case » n'existe qu'au téléphone (ailleurs : clic droit et touches P, R, C). */
const detailOn = () => !!(ui.detail && Zik.phone && Zik.phone());
function setDetails(on) {
  ui.detail = on;
  if (R.detailBtn) pressed(R.detailBtn, on);
  if (R.view) R.view.classList.toggle('detail-mode', on);
}
/* key : voix, piste ou « slices » ; step : 0 à 63 du motif affiché ; field : 'p' | 'r' | 'c' */
function stepPanel(key, step, field) {
  const slot = ui.slot, name = VNAME[key] || TNAME[key];
  const get = () => St.get(P().patterns[slot], key, step) || {};
  dialog('Détails du pas : ' + name + ', pas ' + (step + 1), (body, d) => {
    d.classList.add('step-dlg');
    const write = changes => {
      const m = Object.assign({}, get(), changes);
      unfollow();
      commit('Détails d\u2019un pas', p => St.set(p.patterns[slot], key, step, m));
      paint();
    };
    const chance = h('input', { type: 'range', id: 'st-p', min: 0, max: 100, step: 5, 'aria-label': 'Chance de jouer',
      oninput: () => { chanceOut.textContent = chance.value + ' %'; }, onchange: () => write({ p: +chance.value / 100 }) });
    const chanceOut = h('output', { class: 'mono' });
    const rolls = Array.from({ length: 8 }, (_, i) => btn(String(i + 1), { 'data-r': i + 1, 'aria-label': i ? i + 1 + ' coups' : 'Sans roulement', onclick: () => write({ r: i + 1 }) }));
    const ramp = h('input', { type: 'range', id: 'st-ra', min: -100, max: 100, step: 10, 'aria-label': 'Rampe de force du roulement',
      oninput: () => { rampOut.textContent = rampText(+ramp.value); }, onchange: () => write({ ra: +ramp.value / 100 }) });
    const rampOut = h('output', { class: 'mono' });
    const rampText = v => !v ? 'force égale' : (v > 0 ? 'monte ' : 'descend ') + Math.abs(v) + ' %';
    const every = h('select', { class: 'select', id: 'st-b', 'aria-label': 'Une fois sur combien de passages',
      onchange: () => write({ c: +every.value > 1 ? Math.min(+turn.value || 1, +every.value) + ':' + every.value : null }) },
      opt(1, 'à chaque passage'), [2, 3, 4, 6, 8].map(n => opt(n, n + ' passages')));
    const turn = h('select', { class: 'select', id: 'st-a', 'aria-label': 'Passage où le pas joue',
      onchange: () => write({ c: turn.value + ':' + every.value }) });
    const turnBox = h('label', { class: 'row' }, h('span', { class: 'lbl', text: 'joue au passage' }), turn);
    function paint() {
      const m = get(), pv = Math.round((m.p == null ? 1 : m.p) * 100), r = m.r || 1;
      chance.value = pv; chanceOut.textContent = pv + ' %';
      rolls.forEach((b, i) => pressed(b, i + 1 === r));
      ramp.value = Math.round((m.ra || 0) * 100); ramp.disabled = r < 2; rampOut.textContent = r < 2 ? 'sans roulement' : rampText(+ramp.value);
      const [a, b] = (m.c || '1:1').split(':').map(Number);
      every.value = b;
      if (every.value === '') { every.append(opt(b, b + ' passages')); every.value = b; }
      turn.replaceChildren(...Array.from({ length: b }, (_, i) => opt(i + 1, String(i + 1))));
      turn.value = a; turnBox.hidden = b < 2;
    }
    body.append(
      h('section', null, h('h3', { text: 'Chance' }), h('div', { class: 'row st-line' }, chance, chanceOut)),
      rollable(key) && h('section', null, h('h3', { text: 'Roulement' }), h('div', { class: 'st-rolls' }, rolls), h('div', { class: 'row st-line' }, ramp, rampOut)),
      h('section', null, h('h3', { text: 'Une fois sur' }), h('div', { class: 'row' }, every, turnBox)),
      h('div', { class: 'row' }, btn('Remettre par défaut', { id: 'st-reset', onclick: () => write({ p: null, r: 1, ra: 0, c: null }) })));
    paint();
    setTimeout(() => { const t = field === 'r' && rollable(key) ? rolls[(get().r || 1) - 1] : field === 'c' ? every : chance; t.focus(); }, 0);
  });
}
/* Appui long sur un pas allumé : renvoie de quoi annuler */
function longPress(run) {
  const t = setTimeout(run, 500);
  return () => clearTimeout(t);
}

/* ---------- Grille : clic, peinture, force ---------- */
const levelOf = v => v > 0.8 ? 3 : v > 0.5 ? 2 : 1;
const drumAt = cell => P().patterns[ui.slot].drums[cell.dataset.v][drumBase() + +cell.dataset.c];
function paintCell(cell, v) {
  if (v > 0) cell.dataset.l = levelOf(v); else delete cell.dataset.l;
  const m = v > 0 ? St.get(P().patterns[ui.slot], cell.dataset.v, drumBase() + +cell.dataset.c) : null;
  decorate(cell, m);
  cell.setAttribute('aria-pressed', v > 0 ? 'true' : 'false');
  cell.setAttribute('aria-label', VNAME[cell.dataset.v] + ', ' + stepName(+cell.dataset.c) + (v > 0 ? ', force ' + Math.round(v * 9) : ', vide') + (m ? ', ' + modText(m) : ''));
}
const stepName = c => R.cols > 1 ? 'mesure ' + (pageBar() + Math.floor(c / 16) + 1) + ', pas ' + (c % 16 + 1) : 'pas ' + (c + 1);
/* ouvre le panneau d'un pas de batterie, en l'allumant d'abord s'il est vide */
function cellDetails(cell, field) {
  if (!(drumAt(cell) > 0)) toggleCell(cell);
  stepPanel(cell.dataset.v, drumBase() + +cell.dataset.c, field);
}
function writeCells(label, changes) {
  if (!changes.size) return;
  unfollow();
  const slot = ui.slot, base = drumBase();
  commit(label, p => { for (const [k, v] of changes) { const [voice, c] = k.split(':'); p.patterns[slot].drums[voice][base + +c] = v; } });
}
const toggleCell = cell => writeCells('Modifier la batterie', new Map([[cell.dataset.v + ':' + cell.dataset.c, drumAt(cell) > 0 ? 0 : 0.8]]));
let hovered = null;
function focusCell(cell) {
  const cur = $('.cell[tabindex="0"]', R.view);
  if (cur) cur.tabIndex = -1;
  cell.tabIndex = 0; cell.focus();
}
function gridEvents(grid) {
  let g = null;
  const cellAt = e => { const el = document.elementFromPoint(e.clientX, e.clientY); return el && el.closest('.cell[data-v]'); };
  const paint = cell => {
    const key = cell.dataset.v + ':' + cell.dataset.c;
    if (g.changes.has(key)) return;
    const v = g.value ? (drumAt(cell) || 0.8) : 0;
    g.changes.set(key, v); paintCell(cell, v);
  };
  grid.addEventListener('pointerdown', e => {
    const cell = e.target.closest('.cell[data-v]');
    if (!cell || e.button !== 0) return;
    const v = drumAt(cell);
    g = { cell, x: e.clientX, y: e.clientY, v, value: v > 0 ? 0 : 1, mode: null, changes: new Map(), touch: e.pointerType === 'touch' };
    if (v > 0) g.stop = longPress(() => { if (g && g.cell === cell && !g.mode) { g = null; cellDetails(cell); } });
    if (!g.touch) { e.preventDefault(); focusCell(cell); if (!v && !detailOn()) { g.mode = 'paint'; paint(cell); } }
    try { e.target.releasePointerCapture(e.pointerId); } catch (err) { /* sans capture */ }
  });
  window.addEventListener('pointermove', e => {
    if (!g) return;
    if (g.stop && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6) g.stop();
    /* au téléphone, un doigt qui glisse fait défiler : ni peinture, ni force, ni coup posé */
    if (g.touch && Zik.phone && Zik.phone()) { if (Math.hypot(e.clientX - g.x, e.clientY - g.y) > 10) g = null; return; }
    if (detailOn()) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.mode && g.v > 0 && Math.abs(dy) > 5 && Math.abs(dy) > Math.abs(dx)) g.mode = 'vel';
    if (g.mode === 'vel') {
      g.nv = clamp(+(g.v - dy / 70).toFixed(2), 0.1, 1);
      paintCell(g.cell, g.nv);
      g.changes.set(g.cell.dataset.v + ':' + g.cell.dataset.c, g.nv);
      return;
    }
    const over = cellAt(e);
    if (!over) return;
    if (!g.mode && over !== g.cell) { g.mode = 'paint'; paint(g.cell); }
    if (g.mode === 'paint') paint(over);
  });
  const end = cancelled => {
    if (!g) return;
    const cur = g; g = null;
    if (cur.stop) cur.stop();
    if (!cur.mode) { if (!cancelled) (detailOn() ? cellDetails : toggleCell)(cur.cell); return; }
    writeCells(cur.mode === 'vel' ? 'Force d\u2019un pas' : 'Modifier la batterie', cur.changes);
    if (cur.mode === 'vel') toast(VNAME[cur.cell.dataset.v] + ' : force ' + Math.round(cur.nv * 9) + ' sur 9');
  };
  window.addEventListener('pointerup', () => end(false));
  window.addEventListener('pointercancel', () => end(true));
  grid.addEventListener('click', e => { const cell = e.target.closest('.cell[data-v]'); if (cell && e.detail === 0) (detailOn() ? cellDetails : toggleCell)(cell); });
  /* clic droit, ou appui long sur certains téléphones */
  grid.addEventListener('contextmenu', e => {
    const cell = e.target.closest('.cell[data-v]');
    if (!cell) return;
    e.preventDefault();
    if (document.querySelector('dialog[open]')) return;
    if (g) { if (g.stop) g.stop(); g = null; }
    cellDetails(cell);
  });
  grid.addEventListener('pointerover', e => { hovered = e.target.closest('.cell[data-v]'); });
  grid.addEventListener('pointerleave', () => { hovered = null; });
}
function cellKey(e) {
  const at = cellPos(e.target);
  const focused = at && e.target.dataset.v ? e.target : null;
  if (at && e.key.startsWith('Arrow')) {
    const rows = boxRows(), cols = viewBars() * 16, base = drumBase();
    let r = at.r, s = at.s;
    if (e.key === 'ArrowUp') r = Math.max(0, r - 1);
    if (e.key === 'ArrowDown') r = Math.min(rows.length - 1, r + 1);
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (e.shiftKey) {
      /* la sélection s'étend, en changeant de page au besoin */
      s = clamp(s + d, 0, P().patterns[ui.slot].bars * 16 - 1);
      const a = ui.box || { slot: ui.slot, ar: at.r, as: at.s };
      ui.box = { slot: ui.slot, ar: a.ar, as: a.as, fr: r, fs: s };
      unfollow();
      if (s < base || s >= base + cols) { ui.bar = Math.floor(s / 16); ui.sel = null; render(); }
      else paintBox();
    } else {
      s = base + (s - base + d + cols) % cols;
      if (ui.box) { ui.box = null; paintBox(); }
    }
    focusAt(r, s);
    return true;
  }
  const m = /^(?:Digit|Numpad)([0-9])$/.exec(e.code);
  const cell = hovered || focused;
  const field = { p: 'p', r: 'r', c: 'c' }[e.key.toLowerCase()];
  if (field && cell) { cellDetails(cell, field); return true; }
  if (m && cell) {
    writeCells('Force d\u2019un pas', new Map([[cell.dataset.v + ':' + cell.dataset.c, +(+m[1] / 9).toFixed(3)]]));
    return true;
  }
  return false;
}
function soloVoice(v) {
  if (ui.solo && ui.solo.voice === v) {
    const prev = ui.solo.prev; ui.solo = null;
    commit('Fin de l\u2019écoute seule', p => { VOICES.forEach(x => { p.voices[x].mute = prev[x]; }); });
    return;
  }
  const prev = ui.solo ? ui.solo.prev : Object.fromEntries(VOICES.map(x => [x, !!P().voices[x].mute]));
  ui.solo = { voice: v, prev };
  commit('Écouter une voix seule', p => { VOICES.forEach(x => { p.voices[x].mute = x !== v; }); });
}
const hit = (v, vel) => withAudio(() => engine.trigger(v, vel || 0.85));
/* nom d'une voix (et pads du téléphone) : écouté, et noté si une prise est en cours */
function padHit(v) { hit(v); priseHit(v, 0.8); }

function sliceEvents(box) {
  const set = (c, val) => (unfollow(), commit('Tranches', p => {
    const pat = p.patterns[ui.slot];
    if (!pat.slices) pat.slices = Array(64).fill(null);
    pat.slices[drumBase() + c] = val;
  }));
  box.addEventListener('click', e => {
    const cell = e.target.closest('.slice-cell'); if (!cell) return;
    const c = +cell.dataset.c, cur = (P().patterns[ui.slot].slices || [])[drumBase() + c];
    if (held_) { held_ = false; return; }
    if (detailOn()) { details(c); return; }
    set(c, cur ? null : { s: ui.sliceNum, v: 0.8, len: 1 });
  });
  let held_ = false, stop = null;
  const details = (c, field) => {
    if (!(P().patterns[ui.slot].slices || [])[drumBase() + c]) set(c, { s: ui.sliceNum, v: 0.8, len: 1 });
    stepPanel('slices', drumBase() + c, field);
  };
  box.addEventListener('pointerdown', e => {
    const cell = e.target.closest('.slice-cell');
    held_ = false;
    if (cell && e.button === 0 && cell.classList.contains('filled')) stop = longPress(() => { held_ = true; details(+cell.dataset.c); });
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave']) box.addEventListener(t, () => { if (stop) stop(); });
  box.addEventListener('contextmenu', e => {
    const cell = e.target.closest('.slice-cell');
    if (!cell) return;
    e.preventDefault();
    if (stop) stop();
    if (!document.querySelector('dialog[open]')) details(+cell.dataset.c);
  });
  box.addEventListener('keydown', e => {
    const f = { p: 'p', r: 'r', c: 'c' }[e.key.toLowerCase()];
    if (f && !e.ctrlKey && !e.metaKey && e.target.dataset.c != null) { e.preventDefault(); e.stopPropagation(); details(+e.target.dataset.c, f); }
  });
  box.addEventListener('keydown', e => {
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    if (m) { e.preventDefault(); e.stopPropagation(); set(+e.target.dataset.c, { s: Math.min(+m[1], sliceCount()) - 1, v: 0.8, len: 1 }); }
  });
}
const sliceCount = () => Math.max(1, ((P().slicer && P().slicer.points) || []).length);
function renderGrid() {
  setColumns(viewBars());
  const p = P(), pat = p.patterns[ui.slot], base = drumBase();
  $$('.barno', R.ruler).forEach((b, i) => {
    const bar = pageBar() + i;
    b.textContent = 'M' + (bar + 1);
    pressed(b, bar === ui.bar);
    b.title = 'Mesure ' + (bar + 1) + ' : la montrer dans la grille des notes';
    b.setAttribute('aria-label', b.title);
  });
  for (const v of VOICES) {
    const arr = pat.drums[v], cfg = p.voices[v], row = R.rows[v];
    R.cells[v].forEach((cell, c) => paintCell(cell, arr[base + c]));
    pressed(row.mute, cfg.mute);
    pressed(row.solo, ui.solo && ui.solo.voice === v);
    setVal(row.vol, cfg.vol);
    row.row.classList.toggle('muted', !!cfg.mute);
    row.row.classList.toggle('custom', !!cfg.sample);
    row.son.textContent = cfg.sample ? 'Son modifié' : 'Son';
    row.son.title = refName(cfg.sample);
  }
  const has = !!(p.slicer && p.slicer.sample);
  R.sliceRow.hidden = !has;
  renderOffSign(R.drumOff, p, 'drums');
  if (has) renderOffSign(R.sliceOff, p, 'slices', 'Tranches'); else R.sliceOff.hidden = true;
  paintBox();
  if (!has) return;
  const n = sliceCount();
  if (R.sliceSel.options.length !== n) { R.sliceSel.textContent = ''; for (let i = 0; i < n; i++) R.sliceSel.append(opt(i, 'Tranche ' + (i + 1))); }
  ui.sliceNum = Math.min(ui.sliceNum, n - 1);
  R.sliceSel.value = ui.sliceNum;
  R.sliceCells.forEach((cell, c) => {
    const x = pat.slices && pat.slices[base + c];
    cell.textContent = x ? String(x.s + 1) : '';
    cell.classList.toggle('filled', !!x);
    const m = x ? St.get(pat, 'slices', base + c) : null;
    decorate(cell, m);
    cell.setAttribute('aria-label', 'Tranches, ' + stepName(c) + (x ? ', tranche ' + (x.s + 1) : ', vide') + (m ? ', ' + modText(m) : ''));
  });
}

/* ---------- Grille : sélection d'un bloc de cases ----------
   ui.box garde deux coins en lignes et en pas du motif (pas de la page) : elle survit au changement de page. */
const boxRows = () => (R.sliceRow.hidden ? VOICES : [...VOICES, 'slices']);
function cellPos(el) {
  if (!el || !el.classList || !el.classList.contains('cell')) return null;
  return { r: el.dataset.v ? VOICES.indexOf(el.dataset.v) : VOICES.length, s: drumBase() + +el.dataset.c };
}
function focusAt(r, s) {
  const c = s - drumBase(), el = r < VOICES.length ? R.cells[VOICES[r]][c] : R.sliceCells[c];
  if (!el) return;
  if (r < VOICES.length) focusCell(el); else el.focus();
}
function boxBounds() {
  const b = ui.box;
  if (!b) return null;
  if (b.slot !== ui.slot || (Zik.phone && Zik.phone())) { ui.box = null; return null; }
  const rows = boxRows().length - 1, steps = P().patterns[ui.slot].bars * 16 - 1;
  const r1 = Math.min(b.ar, b.fr, rows), s1 = Math.min(b.as, b.fs, steps);
  return { r1, r2: Math.min(Math.max(b.ar, b.fr), rows), s1, s2: Math.min(Math.max(b.as, b.fs), steps) };
}
function paintBox() {
  const b = boxBounds(), base = drumBase();
  const mark = (cells, r) => cells.forEach((el, c) => el.classList.toggle('sel', !!b && r >= b.r1 && r <= b.r2 && base + c >= b.s1 && base + c <= b.s2));
  VOICES.forEach((v, r) => mark(R.cells[v], r));
  mark(R.sliceCells, VOICES.length);
  R.boxBar.hidden = !b;
  if (!b) return;
  const n = (b.r2 - b.r1 + 1) * (b.s2 - b.s1 + 1);
  R.boxCount.textContent = n + (n > 1 ? ' cases' : ' case');
  R.boxPaste.disabled = !ui.cells;
}
const readStep = (pat, key, s) => (key === 'slices' ? clone((pat.slices || [])[s] || null) : pat.drums[key][s] || 0);
function copyCells() {
  const b = boxBounds();
  if (!b) return;
  const pat = P().patterns[ui.slot], keys = boxRows().slice(b.r1, b.r2 + 1);
  ui.cells = keys.map(key => ({ key, steps: Array.from({ length: b.s2 - b.s1 + 1 }, (_, i) => ({ v: readStep(pat, key, b.s1 + i), m: clone(St.get(pat, key, b.s1 + i) || null) })) }));
  paintBox();
  const n = keys.length * (b.s2 - b.s1 + 1);
  toast(n + (n > 1 ? ' cases copiées.' : ' case copiée.'));
}
/* list : [voix ou 'slices', pas, valeur, détails] ; tout en une annulation, rien si rien ne change */
function writeSteps(label, list) {
  const pat = P().patterns[ui.slot], same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const changes = list.filter(([k, s, v, m]) => !same(readStep(pat, k, s), v) || !same(St.get(pat, k, s) || null, m));
  if (!changes.length) return;
  unfollow();
  const slot = ui.slot;
  commit(label, p => {
    const to = p.patterns[slot];
    for (const [k, s, v, m] of changes) {
      if (k === 'slices') { if (!to.slices) to.slices = Array(64).fill(null); to.slices[s] = clone(v); }
      else to.drums[k][s] = v;
      St.set(to, k, s, m);
    }
  });
}
function emptyCells(label) {
  const b = boxBounds();
  if (!b) return;
  const list = [];
  for (const key of boxRows().slice(b.r1, b.r2 + 1)) for (let s = b.s1; s <= b.s2; s++) list.push([key, s, key === 'slices' ? null : 0, null]);
  writeSteps(label, list);
}
/* Collé à partir du coin haut gauche de la sélection, sinon de la case qui a le clavier ; ce qui dépasse est laissé. */
function pasteCells() {
  const b = boxBounds(), at = b ? { r: b.r1, s: b.s1 } : cellPos(document.activeElement);
  if (!ui.cells || !at) return;
  const rows = boxRows(), steps = P().patterns[ui.slot].bars * 16, list = [];
  let r2 = at.r, s2 = at.s;
  ui.cells.forEach((line, i) => {
    const key = rows[at.r + i];
    /* les tranches et les coups de batterie ne se mélangent pas */
    if (!key || (key === 'slices') !== (line.key === 'slices')) return;
    line.steps.forEach((x, j) => {
      if (at.s + j >= steps) return;
      list.push([key, at.s + j, x.v, x.m]);
      r2 = at.r + i; s2 = Math.max(s2, at.s + j);
    });
  });
  if (!list.length) return;
  ui.box = { slot: ui.slot, ar: at.r, as: at.s, fr: r2, fs: s2 };
  writeSteps('Coller des cases', list);
  paintBox();
}
/* La dernière action à la souris était-elle dans la grille ? Sinon Ctrl+C et Suppr ne sont pas pour elle. */
let downInGrid = false, lastCell = null;
document.addEventListener('pointerdown', e => { downInGrid = !!(e.target.closest && e.target.closest('#drums')); }, true);
function boxEvents(grid) {
  R.drums = grid;
  /* case où l'on a appuyé avec Maj : un clic étend la sélection, un glissement repart d'elle */
  let drag = null;
  const to = at => { ui.box = { slot: ui.slot, ar: ui.box.ar, as: ui.box.as, fr: at.r, fs: at.s }; paintBox(); };
  grid.addEventListener('pointerdown', e => {
    const el = e.target.closest('.cell'), at = cellPos(el);
    if (!at || e.button !== 0) return;
    if (!e.shiftKey || (Zik.phone && Zik.phone())) {
      lastCell = { slot: ui.slot, r: at.r, s: at.s };
      if (ui.box) { ui.box = null; paintBox(); }
      return;
    }
    /* Maj : on sélectionne, sans allumer ni éteindre */
    e.preventDefault(); e.stopPropagation();
    if (!boxBounds()) {
      const a = lastCell && lastCell.slot === ui.slot ? lastCell : at;
      ui.box = { slot: ui.slot, ar: a.r, as: a.s };
    }
    drag = at;
    el.focus();
    to(at);
  }, true);
  window.addEventListener('pointermove', e => {
    if (!drag) return;
    const el = document.elementFromPoint(e.clientX, e.clientY), at = cellPos(el && el.closest('#drums .cell'));
    if (!at || !ui.box) return;
    if (drag !== true && (at.r !== drag.r || at.s !== drag.s)) { ui.box.ar = drag.r; ui.box.as = drag.s; drag = true; }
    to(at);
  });
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, () => { drag = null; });
  grid.addEventListener('click', e => { if (e.shiftKey && e.detail > 0 && e.target.closest('.cell')) e.stopPropagation(); }, true);
  /* Ctrl + molette : plus de mesures vers le bas, moins vers le haut */
  let wheeled = 0;
  grid.addEventListener('wheel', e => {
    if (!e.ctrlKey || !e.deltaY || P().patterns[ui.slot].bars < 2 || small.matches || (Zik.phone && Zik.phone())) return;
    e.preventDefault();
    if (performance.now() - wheeled < 250) return;
    wheeled = performance.now();
    const n = viewBars(), next = clamp(e.deltaY > 0 ? n * 2 : n / 2, 1, P().patterns[ui.slot].bars);
    if (next !== n) setView(next);
  }, { passive: false });
}
function boxKey(e) {
  const t = e.target, inGrid = t.closest && t.closest('#drums');
  if (ui.zone !== 'drums' || !(inGrid || (t === document.body && downInGrid)) || t.tagName === 'SELECT' || t.tagName === 'INPUT' || e.altKey) return false;
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), has = !!boxBounds();
  if (mod) {
    if (e.shiftKey) return false;
    if ((key === 'c' || key === 'x') && has && String(window.getSelection()) === '') { copyCells(); if (key === 'x') emptyCells('Couper des cases'); return true; }
    if (key === 'v' && ui.cells && (has || cellPos(t))) { pasteCells(); return true; }
    return false;
  }
  if (!has) return false;
  if (e.key === 'Escape') { ui.box = null; paintBox(); return true; }
  if (e.key === 'Delete' || e.key === 'Backspace') { emptyCells('Vider des cases'); return true; }
  return false;
}

/* ---------- Panneau d'une voix ---------- */
function voicePanel(v) {
  dialog('Son : ' + VNAME[v], (body, d) => {
    const current = h('p');
    const knobs = h('div', { class: 'knobs' });
    const vk = (key, label, min, max, step, def, format) => {
      const k = Zik.knob({ label, min, max, step, def, format, value: P().voices[v][key],
        onInput: x => preview(p => { p.voices[v][key] = x; }),
        onCommit: x => { commit('Réglage d\u2019une voix', p => { p.voices[v][key] = x; }); hit(v); } });
      knobs.append(k);
      return k;
    };
    vk('vol', 'Volume', 0, 1.5, 0.01, 0.8, x => Math.round(x * 100) + ' %');
    vk('tune', 'Accord', -12, 12, 1, 0, x => (x > 0 ? '+' : '') + x + ' dt');
    vk('decay', 'Longueur', 0.05, 1, 0.01, 1, x => Math.round(x * 100) + ' %');
    const choose = (ref, msg) => {
      commit('Changer un son', p => { p.voices[v].sample = ref; });
      loadSounds(P()).then(() => hit(v));
      refresh();
      if (msg) toast(msg);
    };
    const line = (name, ref, listen) => h('li', { 'data-ref': ref || '' }, h('span', { text: name }),
      btn('Écouter', { onclick: listen }), btn('Choisir', { class: 'btn choose', onclick: () => choose(ref) }));
    const kits = h('ul', { class: 'list' });
    const own = h('ul', { class: 'list' });
    const fill = () => {
      kits.textContent = ''; own.textContent = '';
      for (const k of manifest.kits) {
        const f = kitFile(k, v); if (!f) continue;
        const isCur = k.id === P().kit;
        kits.append(line(k.name + (isCur ? ' (kit actuel)' : ''), isCur ? null : Zik.refOf(f),
          isCur ? () => withAudio(() => engine.playKit(k.id, v, 0.85)) : () => auditionRef(Zik.refOf(f))));
      }
      if (!kits.children.length) kits.append(h('li', { text: 'La liste des kits n\u2019est pas disponible.' }));
      for (const [bank, list] of soundGroups(userSounds)) {
        if (bank) own.append(h('li', { class: 'bank-head' }, h('strong', { text: bank })));
        for (const s of list) own.append(line(s.name, 'user:' + s.id, () => auditionRef('user:' + s.id)));
      }
      if (!own.children.length) own.append(h('li', { text: 'Aucun son personnel pour le moment.' }));
    };
    const refresh = () => {
      const ref = P().voices[v].sample;
      current.textContent = 'Son actuel : ' + (ref ? refName(ref) : 'kit ' + kitName(P().kit));
      $$('li[data-ref]', body).forEach(li => pressed($('.choose', li), li.dataset.ref === (ref || '')));
    };
    const file = h('input', { type: 'file', accept: 'audio/*', hidden: true, onchange: async () => { if (file.files[0]) { await setVoiceFile(v, file.files[0]); loadSounds(P()); fill(); refresh(); } } });
    body.append(
      h('section', null, current, knobs, h('div', { class: 'row' },
        btn('Écouter', { onclick: () => hit(v) }),
        btn('Revenir au son du kit', { id: 'backkit', onclick: () => choose(null, VNAME[v] + ' : son du kit rétabli.') }),
        btn('Importer un fichier', { class: 'btn on', onclick: () => file.click() }), btn('Importer\u2026', { class: 'btn imp', onclick: () => { d.close(); Zik.importUI.open(); } }), file)),
      h('section', null, h('h3', { text: 'Sons des kits' }), kits),
      h('section', null, h('h3', { text: 'Mes sons' }), own));
    fill(); refresh();
    manifestReady.then(refreshSounds).then(() => { if (d.open) { fill(); refresh(); } });
  });
}
function dropTarget(el, onFile, filter) {
  const has = e => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
  el.addEventListener('dragover', e => { if (!has(e)) return; e.preventDefault(); el.classList.add('drop'); });
  el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
  el.addEventListener('drop', e => {
    if (!has(e)) return;
    e.preventDefault(); el.classList.remove('drop');
    const files = Array.from(e.dataTransfer.files);
    if (files.length) onFile(filter === 'all' ? files : files[0]);
  });
}
/* Un fichier lâché à côté ne doit pas remplacer la page. */
for (const t of ['dragover', 'drop']) window.addEventListener(t, e => {
  if (!e.defaultPrevented && e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault();
});

/* ---------- Piano-roll ---------- */
const BASE_RANGE = { bass: [31, 50], chords: [52, 76], lead: [64, 86] };
const CHORDS = { triad: ['Accord parfait', [0, 2, 4]], seventh: ['Septième', [0, 2, 4, 6]], ninth: ['Neuvième', [0, 2, 4, 6, 8]], sus2: ['Sus 2', [0, 1, 4]], sus4: ['Sus 4', [0, 3, 4]], power: ['Quinte', [0, 4]] };
function chordFrom(midi, type) {
  const steps = scaleSteps(), root = P().root;
  const scale = [];
  for (let m = 0; m < 128; m++) if (steps.includes((m - root + 1200) % 12)) scale.push(m);
  let i = scale.findIndex(m => m >= midi); if (i < 0) i = scale.length - 1;
  let degrees = CHORDS[type][1];
  if (steps.length < 6) degrees = degrees.map(d => Math.round(d * steps.length / 7));
  return Array.from(new Set(degrees.map(d => scale[Math.min(i + d, scale.length - 1)])));
}
const notesOf = ev => ev ? (Array.isArray(ev.n) ? ev.n : [ev.n]) : [];
const trackArr = () => P().patterns[ui.slot][ui.track];
function makeTrackBtns() {
  R.trackSig = TRACKS.map(t => t + TNAME[t]).join();
  R.trackBtns = TRACKS.map(t => btn(TNAME[t], { 'data-track': t, onclick: () => { endHeldNotes(); ui.track = t; ui.sel = null; saveUi(); render(); scrollRoll(); } }));
  R.trackSeg.replaceChildren(...R.trackBtns);
}
/* une piste en plus prend l'octave et la tessiture de son rôle */
function checkTrack() {
  if (!TRACKS.includes(ui.track)) ui.track = 'bass';
  if (ui.oct[ui.track] == null) ui.oct[ui.track] = ui.oct[roleOf(ui.track)];
}

function buildMelodic() {
  R.trackSeg = h('span', { class: 'seg' });
  makeTrackBtns();
  R.chromatic = h('input', { type: 'checkbox', id: 'chroma', onchange: () => { ui.chromatic = R.chromatic.checked; saveUi(); renderRoll(true); scrollRoll(); } });
  R.chordType = h('select', { class: 'select', 'aria-label': 'Type d\u2019accord posé au clic', onchange: () => { ui.chordType = R.chordType.value; } });
  for (const k in CHORDS) R.chordType.append(opt(k, CHORDS[k][0]));
  R.keysCol = h('div', { class: 'keys-col' });
  R.head = h('div', { class: 'head' });
  R.lane = h('div', { class: 'lane', id: 'lane' });
  R.rollbox = h('div', { class: 'rollbox' }, h('div', { class: 'roll' }, R.keysCol, R.lane));
  R.velo = h('div', { class: 'bars', title: 'Force des notes' });
  for (let c = 0; c < 16; c++) R.velo.append(h('i', null, h('b')));
  R.insp = h('div', { class: 'row insp' });
  R.ncount = h('span', { class: 'mono' });
  R.npaste = btn('Coller', { id: 'npaste', title: 'Ctrl + V : au début de la mesure affichée, dans la piste affichée', onclick: pasteMulti });
  const need = (label, attrs, fn) => btn(label, Object.assign({ 'data-need': '1', onclick: fn }, attrs));
  R.nbar = h('div', { class: 'row', id: 'notebar', hidden: true, role: 'group', 'aria-label': 'Notes choisies' }, R.ncount,
    need('Octave au-dessus', { id: 'nup', title: 'Maj + flèche haut' }, () => moveMulti(0, 0, 12)),
    need('Octave au-dessous', { id: 'ndown', title: 'Maj + flèche bas' }, () => moveMulti(0, 0, -12)),
    need('Copier', { id: 'ncopy', title: 'Ctrl + C' }, copyMulti), R.npaste,
    need('Vider', { id: 'nclear', title: 'Suppr' }, deleteMulti));
  R.kbdBtn = btn('Clavier de l\u2019ordinateur', { id: 'kbdmode', onclick: () => { ui.kbd = !ui.kbd; if (!ui.kbd) endHeldNotes(); renderRecBar(); renderKeyboard(true); toast(ui.kbd ? 'Jouez avec les rangées du milieu et du haut. Octave : les deux premières touches du bas.' : 'Clavier de l\u2019ordinateur coupé.'); } });
  R.octLbl = h('span', { class: 'mono' });
  R.kbd = h('div', { class: 'kbd', 'aria-label': 'Clavier' });
  const oct = d => { endHeldNotes(); ui.oct[ui.track] = clamp(ui.oct[ui.track] + d, 1, 6); renderKeyboard(true); };
  rollEvents(); veloEvents(); keyboardEvents(R.kbd);
  R.shiftOct = oct;
  const melo = h('section', { class: 'panel melo', 'aria-label': 'Notes' },
    h('div', { class: 'row' }, R.trackSeg, R.noteOff = offSign('noteoff', () => ui.track), R.chordType, h('span', { class: 'grow' }),
      h('label', { class: 'check' }, R.chromatic, 'Toutes les notes')),
    R.rollbox,
    R.hint = h('p', { class: 'drop-note', id: 'rollhint' }),
    h('div', { class: 'velo' }, h('span', { text: 'Force' }), R.velo),
    R.insp, R.nbar,
    h('div', { class: 'playzone' },
      h('div', { class: 'row rec-row' }, R.kbdBtn, h('span', { class: 'grow' }),
        h('span', { class: 'oct-grp' }, btn('Octave -', { onclick: () => oct(-1) }), R.octLbl, btn('Octave +', { onclick: () => oct(1) }))),
      R.kbd));
  melo.addEventListener('pointerdown', e => { ui.zone = 'melo'; if (e.target.closest('#lane, .velo .bars')) unfollow(); }, true);
  melo.addEventListener('focusin', () => { ui.zone = 'melo'; });
  return melo;
}
function rollRows() {
  const steps = scaleSteps(), root = P().root;
  let [lo, hi] = BASE_RANGE[roleOf(ui.track)];
  const used = new Set();
  for (const ev of trackArr()) for (const n of notesOf(ev)) used.add(n);
  for (const n of used) { if (n < lo) lo = n; if (n > hi) hi = n; }
  const rows = [];
  for (let m = hi; m >= lo; m--) if (ui.chromatic || used.has(m) || steps.includes((m - root + 1200) % 12)) rows.push(m);
  return rows;
}
function scrollRoll() {
  const notes = $$('.note', R.lane);
  const rh = parseFloat(R.rollbox.style.getPropertyValue('--rh')) || 18;
  const mid = notes.length ? notes.reduce((a, n) => a + parseFloat(n.style.top), 0) / notes.length : R.rows_.length * rh / 2;
  R.rollbox.scrollTop = Math.max(0, mid - R.rollbox.clientHeight / 2);
}
/* ---------- Plusieurs notes à la fois ---------- */
/* ui.multi = { track, slot, keys } ; une clé « pas:note ». Il ne vaut que pour la piste et le motif où il a été fait. */
const noteKey = (s, n) => s + ':' + n;
function multiKeys() {
  const m = ui.multi;
  if (!m || m.track !== ui.track || m.slot !== ui.slot) return new Set();
  const arr = trackArr();
  return new Set([...m.keys].filter(k => { const [s, n] = k.split(':').map(Number); return notesOf(arr[s]).includes(n); }));
}
function setMulti(keys) {
  ui.multi = keys.size ? { track: ui.track, slot: ui.slot, keys } : null;
  if (keys.size) ui.sel = null;
}
/* Les notes choisies, avec leur force, leur longueur et leurs détails. */
function pickNotes(pat, track, keys) {
  return [...keys].map(k => {
    const [s, n] = k.split(':').map(Number), ev = pat[track][s];
    return { s, n, len: ev.len, v: ev.v, slide: !!ev.slide, mod: clone(St.get(pat, track, s) || null) };
  }).sort((a, b) => a.s - b.s || a.n - b.n);
}
function dropNotes(pat, track, items) {
  const arr = pat[track];
  for (const it of items) {
    const ev = arr[it.s]; if (!ev) continue;
    if (Array.isArray(ev.n) && ev.n.some(x => x !== it.n)) ev.n = ev.n.filter(x => x !== it.n);
    else { arr[it.s] = null; St.set(pat, track, it.s, null); }
  }
}
function putNotes(pat, track, items) {
  const arr = pat[track], chords = roleOf(track) === 'chords';
  for (const it of items) {
    const ev = arr[it.s];
    if (chords && ev) { ev.n = Array.from(new Set([...notesOf(ev), it.n])).sort((a, b) => a - b); continue; }
    const next = { n: chords ? [it.n] : it.n, v: it.v, len: it.len };
    if (track === 'bass') next.slide = it.slide;
    placeEvent(arr, it.s, next);
    St.set(pat, track, it.s, it.mod);
  }
}
/* Décale le groupe entier de « ds » pas et « dr » lignes (ou « semis » demi-tons), sans en sortir une seule note :
   null si rien ne bouge. */
function shifted(items, ds, dr, semis) {
  const end = P().patterns[ui.slot].bars * 16, range = S.RANGES[ui.track];
  ds = clamp(ds, -Math.min(...items.map(i => i.s)), end - 1 - Math.max(...items.map(i => i.s)));
  const rows = rollRows();
  if (dr) {
    const at = items.map(i => rows.indexOf(i.n));
    dr = clamp(dr, -Math.min(...at), rows.length - 1 - Math.max(...at));
  }
  const out = items.map(i => Object.assign({}, i, { s: i.s + ds, n: dr ? rows[rows.indexOf(i.n) + dr] : i.n + (semis || 0) }));
  if (range && out.some((o, k) => o.n !== items[k].n && (o.n < range[0] || o.n > range[1]))) out.forEach((o, k) => { o.n = items[k].n; });
  return out.some((o, k) => o.s !== items[k].s || o.n !== items[k].n) ? out : null;
}
function moveMulti(ds, dr, semis) {
  const keys = multiKeys(); if (!keys.size) return;
  const items = pickNotes(P().patterns[ui.slot], ui.track, keys), out = shifted(items, ds, dr, semis);
  if (!out) return;
  const slot = ui.slot, t = ui.track;
  setMulti(new Set(out.map(o => noteKey(o.s, o.n))));
  editTrack('Déplacer des notes', (a, p) => { dropNotes(p.patterns[slot], t, items); putNotes(p.patterns[slot], t, out); });
  if (out[0].n !== items[0].n) hear([out[0].n], out[0].v, 0.25);
}
function deleteMulti() {
  const keys = multiKeys(); if (!keys.size) return;
  const items = pickNotes(P().patterns[ui.slot], ui.track, keys), slot = ui.slot, t = ui.track;
  ui.multi = null;
  editTrack('Supprimer des notes', (a, p) => dropNotes(p.patterns[slot], t, items));
}
/* Copier garde la place dans la mesure : coller repose le bloc au même temps de la mesure affichée. */
function copyMulti() {
  const keys = multiKeys(); if (!keys.size) return;
  const items = pickNotes(P().patterns[ui.slot], ui.track, keys), first = Math.floor(items[0].s / 16) * 16;
  ui.nclip = items.map(i => Object.assign({}, i, { s: i.s - first }));
  toast(items.length + (items.length > 1 ? ' notes copiées.' : ' note copiée.'));
  renderRoll(true);
}
function pasteMulti() {
  if (!ui.nclip) return;
  const end = P().patterns[ui.slot].bars * 16, range = S.RANGES[ui.track], slot = ui.slot, t = ui.track;
  let items = ui.nclip.map(i => Object.assign({}, i, { s: i.s + ui.bar * 16 })).filter(i => i.s < end);
  /* d'une piste à l'autre, les notes hors tessiture reviennent d'une ou plusieurs octaves */
  if (range) for (const i of items) { while (i.n > range[1]) i.n -= 12; while (i.n < range[0]) i.n += 12; }
  /* basse et mélodie ne jouent qu'une note à la fois : la plus grave d'un accord */
  if (t !== 'chords') items = items.filter((i, k) => !k || items[k - 1].s !== i.s);
  if (!items.length) { toast('Rien ne tient ici : le motif est trop court.'); return; }
  setMulti(new Set(items.map(i => noteKey(i.s, i.n))));
  editTrack('Coller des notes', (a, p) => putNotes(p.patterns[slot], t, items));
}
function selectAllNotes() {
  const keys = new Set(), arr = trackArr(), end = P().patterns[ui.slot].bars * 16;
  for (let s = 0; s < end; s++) for (const n of notesOf(arr[s])) keys.add(noteKey(s, n));
  setMulti(keys); renderRoll(true);
}
function multiKey(e) {
  if (ui.zone !== 'melo' || !shownIn('melodie') || e.altKey || e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') return false;
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase(), n = multiKeys().size;
  if (mod) {
    if (e.shiftKey) return false;
    if (key === 'a') { selectAllNotes(); return true; }
    if ((key === 'c' || key === 'x') && n && String(window.getSelection()) === '') { copyMulti(); if (key === 'x') deleteMulti(); return true; }
    if (key === 'v' && ui.nclip) { pasteMulti(); return true; }
    return false;
  }
  if (!n) return false;
  if (e.key === 'Escape') { ui.multi = null; renderRoll(true); return true; }
  if (e.key === 'Delete' || e.key === 'Backspace') { deleteMulti(); return true; }
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { moveMulti(e.key === 'ArrowLeft' ? -1 : 1, 0); return true; }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const up = e.key === 'ArrowUp';
    if (e.shiftKey) moveMulti(0, 0, up ? 12 : -12); else moveMulti(0, up ? -1 : 1);
    return true;
  }
  return false;
}
/* La barre sous la grille : ce qu'on peut faire du groupe, et coller ce qui a été copié. */
function renderMultiBar() {
  const n = multiKeys().size, show = !(Zik.phone && Zik.phone()) && (n > 0 || !!ui.nclip);
  R.nbar.hidden = !show;
  if (!show) return;
  R.ncount.textContent = n ? n + (n > 1 ? ' notes choisies' : ' note choisie') : '';
  for (const b of R.nbar.querySelectorAll('[data-need]')) b.hidden = !n;
  R.npaste.hidden = !ui.nclip;
}

function renderRoll(force) {
  const p = P(), pat = p.patterns[ui.slot], arr = pat[ui.track], base = ui.bar * 16;
  const rows = rollRows(), rh = matchMedia('(max-width:759px)').matches || (Zik.phone && Zik.phone()) ? 24 : 18;
  const sig = [ui.track, ui.slot, ui.bar, p.root, p.scale, rh, rows.join(), JSON.stringify(arr), JSON.stringify((pat.mods || {})[ui.track] || 0), ui.sel ? ui.sel.step + '.' + ui.sel.n : '', [...multiKeys()].join(), ui.nclip ? 1 : 0].join('|');
  if (R.trackSig !== TRACKS.map(t => t + TNAME[t]).join()) makeTrackBtns();
  R.trackBtns.forEach(b => pressed(b, b.dataset.track === ui.track));
  renderOffSign(R.noteOff, p, ui.track);
  R.chordType.hidden = roleOf(ui.track) !== 'chords';
  R.chromatic.checked = ui.chromatic;
  if (!force && R.lane.dataset.sig === sig) return;
  R.lane.dataset.sig = sig;
  R.rows_ = rows;
  R.rollbox.style.setProperty('--rh', rh + 'px');
  R.keysCol.textContent = ''; R.lane.textContent = '';
  const steps = scaleSteps();
  for (const m of rows) {
    const rel = (m - p.root + 1200) % 12;
    const cls = rel === 0 ? 'tonic' : !steps.includes(rel) || /[#\u266d]/.test(noteName(m)) && ui.chromatic ? 'blk' : '';
    R.keysCol.append(keyName(m, cls));
    R.lane.append(h('div', { class: 'lr ' + cls }));
  }
  /* un seul arrêt de tabulation pour la colonne : les flèches passent d'un nom à l'autre */
  (R.keysCol.querySelector('[data-note="' + R.keyNote + '"]') || R.keysCol.children[rows.length >> 1]).tabIndex = 0;
  for (let c = 1; c < 16; c++) R.lane.append(h('div', { class: 'vline' + (c % 4 ? '' : ' beat'), style: 'left:' + c / 16 * 100 + '%' }));
  R.lane.append(R.head);
  const multi = multiKeys();
  for (let s = 0; s < 64; s++) {
    const ev = arr[s]; if (!ev) continue;
    const from = s - base, to = from + (ev.len || 1);
    if (to <= 0 || from > 15) continue;
    for (const n of notesOf(ev)) {
      const row = rows.indexOf(n); if (row < 0) continue;
      const a = Math.max(0, from), b = Math.min(16, to);
      const sel = (ui.sel && ui.sel.step === s && ui.sel.n === n) || multi.has(noteKey(s, n));
      const m = St.get(pat, ui.track, s);
      const el = h('button', { type: 'button', class: 'note v' + levelOf(ev.v) + (sel ? ' sel' : ''), 'data-s': s, 'data-n': n, 'data-from': a, 'data-to': b,
        'aria-label': noteName(n) + ', pas ' + (s + 1) + ', longueur ' + ev.len + (m ? ', ' + modText(m) : ''),
        style: 'left:' + a / 16 * 100 + '%;width:calc(' + (b - a) / 16 * 100 + '% - 1px);top:' + (row * rh + 1) + 'px',
        text: ev.slide ? 'lié' : '' });
      decorate(el, m);
      R.lane.append(el);
    }
  }
  R.hint.textContent = rollHint();
  renderVelo(); renderInspector(); renderMultiBar();
}
function rollHint() {
  const t = Zik.touch(), chords = roleOf(ui.track) === 'chords';
  const add = (t ? 'Touchez' : 'Cliquez') + (chords ? ' pour poser un accord, ou une colonne occupée pour y ajouter une note.' : ' pour poser une note, tirez vers la droite pour l\u2019allonger.');
  return add + (t ? ' Glissez une note pour la déplacer, touchez-la deux fois pour l\u2019effacer.' : ' Glissez une note pour la déplacer ; double-clic, clic droit ou Suppr l\u2019efface. Maj + glisser : choisir plusieurs notes.');
}
/* Nom d'une note, à gauche de la grille : un clic (Entrée ou Espace au clavier) la joue.
   « click » et non « pointerdown » : au doigt, rien ne sonne pendant un défilement. */
function keyName(m, cls) {
  return h('button', { type: 'button', class: cls, text: noteName(m), tabindex: -1, 'data-note': m, 'aria-label': 'Écouter ' + noteName(m),
    onclick: () => hear([m]),
    /* à la souris, le bouton ne prend pas le focus : Espace continue de lancer la lecture */
    onmousedown: e => e.preventDefault(),
    onkeydown: e => {
      const b = e.currentTarget, to = { ArrowUp: b.previousElementSibling, ArrowDown: b.nextElementSibling }[e.key];
      if (e.code === 'Space') { e.preventDefault(); e.stopPropagation(); if (!e.repeat) hear([m]); }
      else if (to) { e.preventDefault(); e.stopPropagation(); b.tabIndex = -1; to.tabIndex = 0; R.keyNote = +to.dataset.note; to.focus(); }
    } });
}
/* Écoute d'une ou plusieurs notes avec le son de la piste affichée. */
function hear(notes, v = 0.8, dur = 0.3) { const t = ui.track; withAudio(() => engine.preview(t, notes, v, dur)); }
function renderVelo() {
  const arr = trackArr(), base = ui.bar * 16;
  Array.from(R.velo.children).forEach((col, c) => {
    const ev = arr[base + c];
    col.firstChild.style.height = ev ? Math.round(ev.v * 100) + '%' : '0';
  });
}
/* Une note qui en recouvre une autre la raccourcit. */
function placeEvent(arr, step, ev) {
  for (let s = 0; s < step; s++) if (arr[s] && s + arr[s].len > step) arr[s].len = step - s;
  for (let s = step + 1; s < Math.min(64, step + ev.len); s++) if (arr[s]) { ev.len = s - step; break; }
  arr[step] = ev;
}
const editTrack = (label, fn) => { const slot = ui.slot, t = ui.track; unfollow(); commit(label, p => fn(p.patterns[slot][t], p)); };
function deleteSelected(whole) {
  const sel = ui.sel; if (!sel) return;
  ui.sel = null;
  editTrack('Supprimer', arr => {
    const ev = arr[sel.step]; if (!ev) return;
    if (!whole && Array.isArray(ev.n) && ev.n.length > 1) ev.n = ev.n.filter(x => x !== sel.n);
    else arr[sel.step] = null;
  });
}
function renderInspector() {
  R.insp.textContent = '';
  const ev = ui.sel && trackArr()[ui.sel.step];
  if (!ev) {
    ui.sel = null;
    return;
  }
  const sel = ui.sel;
  R.insp.append(h('strong', { text: (Array.isArray(ev.n) ? ev.n.map(noteName).join(' ') : noteName(ev.n)) }),
    h('span', { class: 'lbl', text: 'Longueur' }),
    btn('-', { 'aria-label': 'Raccourcir', onclick: () => editTrack('Longueur', a => { a[sel.step].len = Math.max(1, a[sel.step].len - 1); }) }),
    h('span', { class: 'mono', text: ev.len }),
    btn('+', { 'aria-label': 'Allonger', onclick: () => editTrack('Longueur', a => { const e = a[sel.step]; e.len = Math.min(64 - sel.step, e.len + 1); placeEvent(a, sel.step, e); }) }));
  if (ui.track === 'bass') R.insp.append(h('label', { class: 'check', title: 'La hauteur glisse depuis la note précédente' },
    h('input', { type: 'checkbox', id: 'slide', checked: !!ev.slide, onchange: e => editTrack('Liaison', a => { a[sel.step].slide = e.target.checked; }) }), 'Glissée'));
  R.insp.append(btn('Détails du pas', { id: 'notedetail', onclick: () => stepPanel(ui.track, sel.step) }));
  R.insp.append(btn(roleOf(ui.track) === 'chords' && ev.n.length > 1 ? 'Retirer la note' : 'Supprimer', { id: 'delnote', onclick: () => deleteSelected(false) }));
  if (roleOf(ui.track) === 'chords' && ev.n.length > 1) R.insp.append(btn('Supprimer l\u2019accord', { onclick: () => deleteSelected(true) }));
}
function rollEvents() {
  const lane = R.lane;
  let g = null, last = null;              // dernier clic sur une note, pour le double-clic
  const removeNote = el => { last = null; ui.sel = { step: +el.dataset.s, n: +el.dataset.n }; deleteSelected(false); };
  const locate = e => {
    const r = lane.getBoundingClientRect(), rh = r.height / R.rows_.length;
    return { col: clamp(Math.floor((e.clientX - r.left) / r.width * 16), 0, 15), row: clamp(Math.floor((e.clientY - r.top) / rh), 0, R.rows_.length - 1) };
  };
  /* notes de la grille : muettes pendant la lecture, la boucle les joue déjà (pas de doublon) */
  const listen = (notes, v) => { if (!playing() || trackOff(P(), ui.track)) hear(notes, v, 0.25); };
  /* au téléphone, la note n'est posée qu'au lever du doigt, et seulement s'il n'a pas bougé */
  let tap = null;
  lane.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    if (e.pointerType !== 'mouse' && Zik.phone && Zik.phone()) { tap = { e, x: e.clientX, y: e.clientY, top: R.rollbox.scrollTop, left: R.rollbox.scrollLeft }; return; }
    press(e);
  });
  lane.addEventListener('pointerup', e => {
    const t = tap; tap = null;
    if (!t || Math.hypot(e.clientX - t.x, e.clientY - t.y) > 10 || R.rollbox.scrollTop !== t.top || R.rollbox.scrollLeft !== t.left) return;
    press(t.e);
    g = g && g.type === 'draw' ? g : null;
    end();
  });
  lane.addEventListener('pointercancel', () => { tap = null; });
  function press(e) {
    e.preventDefault();
    /* sinon un champ ou une liste garde le clavier, et Suppr n'atteint pas la note */
    if (document.activeElement && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) document.activeElement.blur();
    const at = locate(e), noteEl = e.target.closest('.note'), base = ui.bar * 16, arr = trackArr();
    const multi = multiKeys();
    if (e.shiftKey && !detailOn()) {
      /* Maj : sur une note, elle entre ou sort du groupe ; dans le vide, on tire un cadre */
      last = null;
      if (ui.sel && !multi.size) multi.add(noteKey(ui.sel.step, ui.sel.n));
      if (noteEl) {
        const k = noteKey(+noteEl.dataset.s, +noteEl.dataset.n);
        if (!multi.delete(k)) multi.add(k);
        setMulti(multi); renderRoll(true);
        return;
      }
      const r = lane.getBoundingClientRect(), box = h('div', { class: 'lasso' });
      lane.append(box);
      g = { type: 'lasso', x: e.clientX - r.left, y: e.clientY - r.top, box, keep: multi };
      try { lane.setPointerCapture(e.pointerId); } catch (err) { /* doigt déjà levé */ }
      return;
    }
    if (noteEl && multi.size > 1 && multi.has(noteKey(+noteEl.dataset.s, +noteEl.dataset.n))) {
      last = null;
      g = { type: 'group', at, ds: 0, dr: 0, items: pickNotes(P().patterns[ui.slot], ui.track, multi) };
      noteEl.blur();
      try { lane.setPointerCapture(e.pointerId); } catch (err) { /* doigt déjà levé */ }
      return;
    }
    ui.multi = null;
    if (noteEl && detailOn()) { ui.sel = { step: +noteEl.dataset.s, n: +noteEl.dataset.n }; listen([ui.sel.n], arr[ui.sel.step].v); renderRoll(); stepPanel(ui.track, ui.sel.step); return; }
    if (noteEl) {
      const s = +noteEl.dataset.s, n = +noteEl.dataset.n, now = performance.now();
      if (last && last.s === s && last.n === n && now - last.t < 450) { removeNote(noteEl); return; }
      last = { s, n, t: now };
      listen([n], arr[s].v);
      const rect = noteEl.getBoundingClientRect();
      const resize = e.clientX > rect.right - Math.min(10, rect.width / 3);
      ui.sel = { step: s, n };
      g = { type: resize ? 'resize' : 'move', s, n, at, ev: clone(arr[s]), to: { s, n, len: arr[s].len } };
      renderRoll(); noteEl.blur();
    } else {
      last = null;
      const step = base + at.col, midi = R.rows_[at.row];
      /* accords : un clic dans la durée d'un accord lui ajoute une note */
      const chord = roleOf(ui.track) === 'chords' ? arr.findIndex((ev, s) => ev && s <= step && s + ev.len > step) : -1;
      if (chord >= 0) {
        editTrack('Ajouter une note', a => { a[chord].n = Array.from(new Set([...a[chord].n, midi])).sort((x, y) => x - y); });
        listen([midi], arr[chord].v);
        ui.sel = { step: chord, n: midi };
      } else {
        const notes = roleOf(ui.track) === 'chords' ? chordFrom(midi, ui.chordType) : [midi];
        let len = 1;
        if (roleOf(ui.track) === 'chords') { while (len < 4 && at.col + len < 16 && !arr[step + len]) len++; }
        editTrack('Poser une note', a => placeEvent(a, step, roleOf(ui.track) === 'chords' ? { n: notes, v: 0.8, len } : Object.assign({ n: midi, v: 0.8, len }, ui.track === 'bass' ? { slide: false } : {})));
        listen(notes);
        g = { type: 'draw', s: step, at, len };
      }
      if (chord < 0) ui.sel = { step, n: midi };
      renderRoll();
    }
    try { lane.setPointerCapture(e.pointerId); } catch (err) { /* doigt déjà levé */ }
  }
  lane.addEventListener('pointermove', e => {
    if (!g) return;
    const at = locate(e), base = ui.bar * 16;
    if (g.type === 'lasso') {
      const r = lane.getBoundingClientRect(), x = clamp(e.clientX - r.left, 0, r.width), y = clamp(e.clientY - r.top, 0, r.height);
      Object.assign(g.box.style, { left: Math.min(x, g.x) + 'px', top: Math.min(y, g.y) + 'px', width: Math.abs(x - g.x) + 'px', height: Math.abs(y - g.y) + 'px' });
    } else if (g.type === 'group') {
      g.ds = at.col - g.at.col; g.dr = at.row - g.at.row;
      const out = shifted(g.items, g.ds, g.dr) || g.items, rh = lane.clientHeight / R.rows_.length;
      g.items.forEach((it, k) => {
        const el = lane.querySelector('.note[data-s="' + it.s + '"][data-n="' + it.n + '"]');
        if (el) { el.style.left = (out[k].s - base) / 16 * 100 + '%'; el.style.top = (R.rows_.indexOf(out[k].n) * rh + 1) + 'px'; }
      });
    } else if (g.type === 'draw') {
      const len = Math.max(g.len, at.col - g.at.col + 1);
      if (len === (g.last || g.len)) return;
      g.last = len;
      for (const el of lane.querySelectorAll('.note[data-s="' + g.s + '"]')) el.style.width = 'calc(' + len / 16 * 100 + '% - 1px)';
    } else if (g.type === 'resize') {
      const len = clamp(base + at.col + 1 - g.s, 1, 64 - g.s);
      g.to.len = len;
      for (const el of lane.querySelectorAll('.note[data-s="' + g.s + '"]')) el.style.width = 'calc(' + Math.min(16 - (g.s - base), len) / 16 * 100 + '% - 1px)';
    } else {
      const ns = clamp(g.s + at.col - g.at.col, 0, P().patterns[ui.slot].bars * 16 - 1);
      let nn = R.rows_[clamp(R.rows_.indexOf(g.n) + at.row - g.at.row, 0, R.rows_.length - 1)];
      const range = S.RANGES[roleOf(ui.track)];
      if (range) nn = clamp(nn, Math.min(range[0], g.n), Math.max(range[1], g.n));
      if (R.rows_.indexOf(nn) < 0) nn = g.to.n;
      if (ns === g.to.s && nn === g.to.n) return;
      if (nn !== g.to.n) listen([nn], g.ev.v);
      g.to.s = ns; g.to.n = nn; g.moved = true;
      const el = lane.querySelector('.note[data-s="' + g.s + '"][data-n="' + g.n + '"]');
      if (el) { el.style.left = (ns - base) / 16 * 100 + '%'; el.style.top = (R.rows_.indexOf(nn) * (lane.clientHeight / R.rows_.length) + 1) + 'px'; }
    }
  });
  function end() {
    if (!g) return;
    const c = g; g = null;
    if (c.type === 'lasso') {
      const b = c.box.getBoundingClientRect(), keys = c.keep;
      for (const el of lane.querySelectorAll('.note')) {
        const r = el.getBoundingClientRect();
        if (b.width + b.height > 4 && r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) keys.add(noteKey(+el.dataset.s, +el.dataset.n));
      }
      c.box.remove(); setMulti(keys);
    } else if (c.type === 'group') {
      if (c.ds || c.dr) moveMulti(c.ds, c.dr);
    } else if (c.type === 'draw') {
      if (c.last) editTrack('Longueur', a => { const ev = a[c.s]; ev.len = c.last; placeEvent(a, c.s, ev); });
    } else if (c.type === 'resize') {
      if (c.to.len !== c.ev.len) editTrack('Longueur', a => { const ev = a[c.s]; ev.len = c.to.len; placeEvent(a, c.s, ev); });
    } else if (c.moved && (c.to.s !== c.s || c.to.n !== c.n)) {
      last = null;
      ui.sel = { step: c.to.s, n: c.to.n };
      editTrack('Déplacer', (a, p) => {
        const ev = a[c.s]; if (!ev) return;
        if (c.to.s !== c.s) St.move(p.patterns[ui.slot], ui.track, c.s, null, c.to.s);
        if (Array.isArray(ev.n)) ev.n = Array.from(new Set(ev.n.map(x => x === c.n ? c.to.n : x))).sort((x, y) => x - y);
        else ev.n = c.to.n;
        if (c.to.s !== c.s) { a[c.s] = null; placeEvent(a, c.to.s, ev); }
      });
    }
    renderRoll(true); paintHead();
  }
  lane.addEventListener('pointerup', end);
  lane.addEventListener('pointercancel', end);
  const noteDetails = (el, field) => {
    ui.sel = { step: +el.dataset.s, n: +el.dataset.n };
    renderRoll();
    stepPanel(ui.track, ui.sel.step, field);
  };
  lane.addEventListener('contextmenu', e => {
    const el = e.target.closest('.note'); if (!el) return;
    e.preventDefault();
    if (Zik.phone && Zik.phone()) return;           // un appui long pour faire défiler n'efface rien
    if (!document.querySelector('dialog[open]')) removeNote(el);
  });
  lane.addEventListener('keydown', e => {
    const el = e.target.closest('.note'); if (!el) return;
    if (multiKeys().size) return;                    // le groupe : voir multiKey
    ui.sel = { step: +el.dataset.s, n: +el.dataset.n };
    const f = { p: 'p', c: 'c' }[e.key.toLowerCase()];
    if (f && !e.ctrlKey && !e.metaKey && !ui.kbd) { e.preventDefault(); noteDetails(el, f); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(false); }
    else if (e.key === 'Enter') { e.preventDefault(); listen([ui.sel.n], trackArr()[ui.sel.step].v); renderRoll(true); }
  });
}
function veloEvents() {
  let g = null;
  const apply = e => {
    const r = R.velo.getBoundingClientRect();
    const col = clamp(Math.floor((e.clientX - r.left) / r.width * 16), 0, 15);
    const v = clamp(+((r.bottom - e.clientY) / r.height).toFixed(2), 0.1, 1);
    const step = ui.bar * 16 + col;
    if (!trackArr()[step]) return;
    g.set(step, v);
    R.velo.children[col].firstChild.style.height = v * 100 + '%';
  };
  R.velo.addEventListener('pointerdown', e => { e.preventDefault(); g = new Map(); R.velo.setPointerCapture(e.pointerId); apply(e); });
  R.velo.addEventListener('pointermove', e => { if (g) apply(e); });
  const end = () => {
    if (!g) return;
    const m = g; g = null;
    if (m.size) editTrack('Force des notes', a => { for (const [s, v] of m) if (a[s]) a[s].v = v; });
  };
  R.velo.addEventListener('pointerup', end);
  R.velo.addEventListener('pointercancel', end);
}

/* ---------- Clavier joué ---------- */
const KEYMAP = { KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12, KeyO: 13, KeyL: 14, KeyP: 15, Semicolon: 16 };
const AZERTY = { KeyA: 'Q', KeyW: 'Z', KeyS: 'S', KeyE: 'E', KeyD: 'D', KeyF: 'F', KeyT: 'T', KeyG: 'G', KeyY: 'Y', KeyH: 'H', KeyU: 'U', KeyJ: 'J', KeyK: 'K', KeyO: 'O', KeyL: 'L', KeyP: 'P', Semicolon: 'M' };
let keyLabels = AZERTY;
if (navigator.keyboard && navigator.keyboard.getLayoutMap) navigator.keyboard.getLayoutMap().then(m => {
  keyLabels = {};
  for (const c in KEYMAP) keyLabels[c] = (m.get(c) || '').toUpperCase();
  renderKeyboard(true);
}).catch(() => {});
const held = new Map(); /* identifiant de geste ou de touche -> note tenue */
const baseNote = () => 12 * (ui.oct[ui.track] + 1);
function noteStart(id, midi, vel, track) {
  if (held.has(id)) return;
  const t = track || ui.track;
  const n = { t, midi, vel: vel || null };
  const at = priseNow();
  if (at != null) { n.take = prise.id; n.s = at; }
  held.set(id, n);
  lightKey(midi, true);
  withAudio(() => { if (held.get(id) === n) engine.noteOn(t, midi, n.vel || 0.85); });
}
function noteEnd(id) {
  const n = held.get(id); if (!n) return;
  held.delete(id);
  if (!Array.from(held.values()).some(o => o.midi === n.midi)) lightKey(n.midi, false);
  /* la même note reste tenue ailleurs (autre clavier) : elle continue de sonner */
  const still = Array.from(held.values()).some(o => o.t === n.t && o.midi === n.midi);
  if (audioReady && !still) engine.noteOff(n.t, n.midi);
  if (n.s != null) priseNote(n);
}
function endHeldNotes() { for (const id of Array.from(held.keys())) noteEnd(id); }
function lightKey(midi, on) { const k = R.built && $('[data-midi="' + midi + '"]', R.kbd); if (k) k.classList.toggle('down', on); }
function renderRecBar() {
  pressed(R.kbdBtn, ui.kbd);
  renderPrise();
  R.octLbl.textContent = 'Do' + ui.oct[ui.track];
}
function renderKeyboard(force) {
  if (!R.built) return;
  const sig = ui.track + ui.oct[ui.track] + ui.kbd;
  renderRecBar();
  if (!force && R.kbd.dataset.sig === sig) return;
  R.kbd.dataset.sig = sig;
  R.kbd.textContent = '';
  const small = matchMedia('(max-width:759px)').matches, count = small ? 17 : 25, base = baseNote();
  const whites = [], blacks = [];
  for (let i = 0; i < count; i++) {
    const code = ui.kbd && Object.keys(KEYMAP).find(c => KEYMAP[c] === i);
    const black = [1, 3, 6, 8, 10].includes(i % 12);
    const b = h('button', { type: 'button', class: black ? 'b' : 'w', 'data-midi': base + i, 'aria-label': noteName(base + i), text: code ? keyLabels[code] : i % 12 ? '' : noteName(base + i) });
    if (black) blacks.push([b, whites.length]); else whites.push(b);
  }
  R.kbd.append(...whites);
  for (const [b, w] of blacks) { b.style.left = (w - 0.32) / whites.length * 100 + '%'; b.style.width = 64 / whites.length + '%'; R.kbd.append(b); }
}
function keyboardEvents(el) {
  const at = e => { const x = document.elementFromPoint(e.clientX, e.clientY); return x && x.closest('.kbd button'); };
  el.addEventListener('pointerdown', e => {
    const k = e.target.closest('button'); if (!k) return;
    e.preventDefault();
    try { e.target.releasePointerCapture(e.pointerId); } catch (err) { /* sans capture */ }
    noteStart('p' + e.pointerId, +k.dataset.midi);
  });
  el.addEventListener('pointermove', e => {
    const id = 'p' + e.pointerId, n = held.get(id); if (!n) return;
    const k = at(e);
    if (k && +k.dataset.midi !== n.midi) { noteEnd(id); noteStart(id, +k.dataset.midi); }
  });
  for (const t of ['pointerup', 'pointercancel']) window.addEventListener(t, e => noteEnd('p' + e.pointerId));
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.midi && !e.repeat) { e.preventDefault(); noteStart('enter', +e.target.dataset.midi); } });
  el.addEventListener('keyup', e => { if (e.key === 'Enter') noteEnd('enter'); });
}

/* ---------- Prise ---------- */
/* Le rond de la barre Motif : métronome, une mesure de décompte, puis tout ce qu'on joue (piano, ordinateur, MIDI,
   pads, noms des voix) s'écrit dans le motif affiché, chacun dans sa partie. La prise garde les instants bruts : le
   calage et la gamme se rejouent depuis le motif d'avant (base) jusqu'à « Garder ». Dans l'historique elle ne compte
   que pour une entrée (Zik.state, squash). quant null : double croche pour la batterie, croche pour les notes.
   prise : { id, slot, base, events, state: 'count' | 'rec' | 'review', drums, loop, quant, gamme, click, kbd, mode, lost } */
let prise = null, priseSeq = 0, priseTimer = 0;
const QUANTS = [[4, 'Noire'], [2, 'Croche'], [1, 'Double croche']];
const recordingPrise = () => !!(prise && prise.state !== 'review');
const priseTotal = () => prise.base.bars * 16;
/* instant entendu, en doubles croches, si une note jouée maintenant entre dans la prise (sinon null).
   Un quart de temps d'avance sur le 1 est admis. */
function priseNow() {
  if (!recordingPrise() || !engine || !engine.heardStep) return null;
  const at = engine.heardStep();
  return at == null || at < -1 || (!prise.loop && at >= priseTotal()) ? null : at;
}
const priseEnd = () => {
  const at = engine && engine.heardStep ? engine.heardStep() : null;
  return at == null || prise.loop ? at : Math.min(at, priseTotal());
};
function priseNote(n) {
  if (!recordingPrise() || n.take !== prise.id) return;
  const end = priseEnd();
  prise.events.push({ key: n.t, midi: n.midi, v: n.vel ? Math.round(n.vel * 100) / 100 : 0.8, s: n.s, len: end == null ? 1 : end - n.s, loop: prise.loop });
  priseWrite();
}
/* coup de batterie ou tranche (i) */
function priseHit(key, v, i) {
  const at = priseNow();
  if (at == null) return;
  prise.events.push({ key, v, i, s: at, len: 1, loop: prise.loop });
  priseWrite();
}
/* la note de la gamme la plus proche (à égalité, celle du dessous) */
function inScale(midi) {
  const steps = scaleSteps(), root = P().root;
  for (const d of [0, -1, 1, -2, 2, -3, 3]) if (steps.includes((midi + d - root + 1200) % 12)) return midi + d;
  return midi;
}
/* le calage d'une note ou d'un coup : celui qu'on a choisi, sinon selon sa partie */
const quantOf = key => prise.quant || (TRACKS.includes(key) ? 2 : 1);
/* la case où le calage met une note de la prise. e.loop : jouée en boucle, la fin du motif revient au début */
function priseStep(e) {
  const total = priseTotal(), q = quantOf(e.key), step = Math.round((e.s >= total ? e.s % total : e.s) / q) * q;
  return step <= 0 ? 0 : e.loop ? step % total : Math.min(step, total - q);
}
/* après le jeu, la grille des notes va jusqu'à ce qui vient d'être enregistré (mesure, hauteur, et en largeur
   sur un écran étroit). La page, elle, ne bouge pas. */
function priseShow() {
  const got = prise.events.filter(e => e.key === ui.track)
    .map(e => ({ s: priseStep(e), n: prise.gamme ? inScale(e.midi) : e.midi })).sort((a, b) => a.s - b.s);
  if (!got.length) return;
  if (!got.some(e => Math.floor(e.s / 16) === ui.bar)) ui.bar = Math.floor(got[0].s / 16);
  render(); renderRoll(true);
  const here = got.filter(e => Math.floor(e.s / 16) === ui.bar), rows = here.map(e => R.rows_.indexOf(e.n)).filter(i => i >= 0);
  const box = R.rollbox;
  if (!rows.length || !box.clientHeight) return;
  const rh = parseFloat(box.style.getPropertyValue('--rh')) || 18;
  const top = Math.min(...rows) * rh, bottom = (Math.max(...rows) + 1) * rh;
  /* tout tient : au milieu ; sinon on part de la première note */
  const y = bottom - top <= box.clientHeight ? (top + bottom) / 2 : R.rows_.indexOf(here[0].n) * rh + rh / 2;
  box.scrollTop = Math.max(0, y - box.clientHeight / 2);
  const col = R.lane.clientWidth / 16, x = R.keysCol.offsetWidth + (here[0].s % 16) * col;
  box.scrollLeft = Math.max(0, x + col - box.clientWidth);
}
/* le motif d'avant, avec la prise calée ; lost : les notes tombées sur la même case */
function priseBuild() {
  const pat = clone(prise.base), total = priseTotal(), lost = [], taken = new Set();
  const where = step => ' au pas ' + (step + 1);
  for (const e of prise.events.slice().sort((a, b) => a.s - b.s)) {
    const step = priseStep(e), q = quantOf(e.key);
    const len = Math.min(Math.max(q, Math.round(e.len / q) * q), total - step);
    if (TRACKS.includes(e.key)) {
      const midi = prise.gamme ? inScale(e.midi) : e.midi, arr = pat[e.key], cur = arr[step];
      if (!cur) St.set(pat, e.key, step, null);
      if (roleOf(e.key) === 'chords') {
        if (!cur) placeEvent(arr, step, { n: [midi], v: e.v, len });
        else if (cur.n.includes(midi)) lost.push(noteName(midi) + ' en double' + where(step));
        else cur.n = [...cur.n, midi].sort((a, b) => a - b);
      } else {
        if (cur) lost.push((cur.n === midi ? noteName(midi) + ' en double' : noteName(cur.n) + ' remplacé par ' + noteName(midi)) + where(step));
        placeEvent(arr, step, Object.assign({ n: midi, v: e.v, len }, e.key === 'bass' ? { slide: false } : {}));
      }
    } else {
      const id = e.key + ':' + step;
      if (taken.has(id)) lost.push((e.key === 'slices' ? 'Tranche' : VNAME[e.key]) + ' en double' + where(step));
      taken.add(id);
      St.set(pat, e.key, step, null);
      if (e.key === 'slices') { if (!pat.slices) pat.slices = Array(64).fill(null); pat.slices[step] = { s: e.i, v: e.v, len: 1 }; }
      else pat.drums[e.key][step] = e.v;
    }
  }
  return { pat, lost };
}
function priseWrite() {
  const built = priseBuild(), slot = prise.slot;
  prise.lost = built.lost;
  commit('Prise', p => { p.patterns[slot] = built.pat; }, { take: prise.id, played: true });
  renderPrise();
}
function priseRestore() {
  const slot = prise.slot, base = prise.base;
  commit('Prise annulée', p => { p.patterns[slot] = clone(base); }, { take: prise.id, raw: true });
}

function priseButton() {
  if (recordingPrise()) { priseStopRec(); return; }
  if (prise) return;
  endHeldNotes();
  /* lancée depuis la batterie : on pose un rythme, la boucle est cochée d'avance */
  const drums = Zik.phone && Zik.phone() ? R.view.dataset.m === 'drums' : ui.gview === 'rythme' || (ui.gview === 'tout' && ui.zone === 'drums');
  prise = { id: ++priseSeq, slot: ui.slot, base: clone(P().patterns[ui.slot]), events: [], lost: [], quant: null, gamme: false, drums, loop: drums, mode: ui.mode };
  priseRun();
}
/* (re)part avec le décompte : métronome et clavier de l'ordinateur le temps de la prise */
function priseRun() {
  const mine = prise;
  Object.assign(mine, { state: 'count', events: [], lost: [], click: true, kbd: ui.kbd });
  if (!Zik.touch()) ui.kbd = true;
  applyMetro(); renderKeyboard(true); renderPrise();
  priseReach();
  ensureAudio().then(() => {
    if (prise !== mine || mine.state !== 'count') return;
    endHeldNotes();
    if (engine.playing) { engine.stop(); recStop(); }
    ui.mode = 'pattern';
    applyMetro();
    engine.play({ mode: 'pattern', slot: mine.slot, countIn: true });
    startLoop(); renderTransport();
    clearInterval(priseTimer);
    priseTimer = setInterval(priseTick, 30);
    priseTick();
  }).catch(() => { if (prise === mine) priseClose(); });
}
/* au décompte, les pads ou le piano viennent à l'écran, juste ce qu'il faut */
function priseReach() {
  const el = prise.drums ? (Zik.phone && Zik.phone() ? $('#drums .m-pads') : $('#drums')) : R.kbd;
  if (el && el.getClientRects().length) el.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
}
function priseTick() {
  if (!recordingPrise()) return;
  const at = engine && engine.playing && engine.mode === 'pattern' && engine.slot === prise.slot ? engine.heardStep() : null;
  if (at == null) { priseStopRec(); return; }
  const n = at < 0 ? clamp(Math.ceil(-at / 4), 1, 4) : 0;
  showCount(n);
  if (!n && prise.state === 'count') { prise.state = 'rec'; renderPrise(); }
  if (!prise.loop && at >= priseTotal()) priseStopRec();      // le motif tourne toujours : on entend le résultat
}
function showCount(n) {
  if (!R.count) { R.count = h('div', { id: 'takecount', class: 'take-count', 'aria-live': 'assertive', hidden: true }); document.body.append(R.count); }
  R.count.hidden = !n;
  if (n && R.count.textContent !== String(n)) R.count.textContent = n;
}
/* métronome et clavier reviennent à leur réglage d'avant */
function priseRelease() {
  clearInterval(priseTimer);
  showCount(0);
  if (!prise.click) return;
  prise.click = false;
  applyMetro();
  if (!metro.on && engine && engine._stopClicks) engine._stopClicks();
  if (ui.kbd !== prise.kbd) { for (const id of Array.from(held.keys())) if (/^Key|^Semi/.test(id)) noteEnd(id); ui.kbd = prise.kbd; }
  renderKeyboard(true);
}
/* fin du jeu : on passe au choix (calage, garder, refaire, annuler). write : faux quand un autre changement
   est déjà en train de s'écrire. */
function priseStopRec(write = true) {
  if (!recordingPrise()) return;
  if (prise.state === 'count' && !prise.events.length) { priseRelease(); priseClose(); return; }
  const end = priseEnd();
  let late = false;
  for (const n of held.values()) {
    if (n.take !== prise.id || n.s == null) continue;
    if (write) { prise.events.push({ key: n.t, midi: n.midi, v: n.vel ? Math.round(n.vel * 100) / 100 : 0.8, s: n.s, len: end == null ? 1 : end - n.s, loop: prise.loop }); late = true; }
    n.s = null;
  }
  prise.state = 'review';
  priseRelease();
  if (late) priseWrite();
  if (!prise.events.length) { priseClose(); toast('Aucune note jouée : rien n\u2019a changé.'); return; }
  renderPrise();
  if (write) priseShow();
}
/* oublie la prise en cours (l'historique est déjà réglé) */
function priseClose() {
  if (!prise) return;
  priseRelease();
  history.squash(prise.id, prise.slot, prise.base, 'Enregistrer une prise');
  if (!playing() && ui.mode === 'pattern' && prise.mode !== ui.mode) ui.mode = prise.mode;
  prise = null;
  applyMetro(); renderTransport(); renderPrise(); renderTop();
}
function priseKeep(write) {
  if (!prise) return;
  priseStopRec(write);
  if (!prise) return;
  priseClose();
  toast('Prise gardée. Le bouton Annuler la retire.');
}
function priseCancel() {
  if (!prise) return;
  priseStopRec(false);
  if (!prise) { stop(); return; }
  stop();
  priseRestore();
  priseClose();
}
function priseRedo() {
  if (!prise) return;
  priseRestore();
  priseRun();
}
/* tout autre changement du motif, annuler ou rétablir : la prise est d'abord gardée */
history.guard((cur, next) => {
  if (!prise) return;
  if (next && next.patterns.length === cur.patterns.length && JSON.stringify(next.patterns[prise.slot]) === JSON.stringify(cur.patterns[prise.slot])) return;
  priseKeep(false);
});
/* calage ou gamme changés : réécrit, et se fait entendre aussitôt */
function priseReplay() {
  priseWrite();
  if (prise && prise.state === 'review' && !playing()) play();
}
function priseSetLoop(on) {
  if (!prise) return;
  /* décochée après le premier tour : la prise s'arrête là */
  if (!on && prise.state === 'rec' && engine.heardStep() >= priseTotal()) { priseStopRec(); if (!prise) return; }
  prise.loop = on;
  renderPrise();
}
function buildPriseBar() {
  R.priseMsg = h('span', { class: 'lbl', id: 'takemsg', role: 'status' });
  R.priseQ = QUANTS.map(([q, name]) => btn(name, { 'data-q': q, onclick: () => { if (prise) { prise.quant = q; priseReplay(); } } }));
  R.priseScale = h('input', { type: 'checkbox', id: 'takescale', onchange: () => { if (prise) { prise.gamme = R.priseScale.checked; priseReplay(); } } });
  R.loopBox = h('input', { type: 'checkbox', id: 'takeloop', onchange: () => priseSetLoop(R.loopBox.checked) });
  R.priseCal = h('span', { class: 'take-cal' }, h('span', { class: 'lbl', text: 'Calage' }), h('span', { class: 'seg', role: 'group', 'aria-label': 'Calage de la prise' }, R.priseQ));
  R.priseGamme = h('label', { class: 'check', title: 'Ramène les notes jouées dans la tonalité du morceau' }, R.priseScale, 'Rester dans la gamme');
  R.priseEnd = h('span', { class: 'take-end' },
    btn('Garder', { id: 'takekeep', class: 'btn accent', onclick: () => { if (prise) { stop(); priseKeep(); } } }),
    btn('Refaire', { id: 'takeredo', onclick: priseRedo }),
    btn('Annuler', { id: 'takecancel', title: 'Rend le motif comme avant la prise', onclick: priseCancel }));
  R.priseBar = h('div', { class: 'row take-bar', id: 'takebar', role: 'group', 'aria-label': 'Prise', hidden: true },
    R.priseCal, h('label', { class: 'check', title: 'La prise continue à chaque tour : on ajoute, jusqu\u2019à l\u2019arrêt' }, R.loopBox, 'En boucle'), R.priseGamme, R.priseEnd, R.priseMsg);
  return R.priseBar;
}
function renderPrise() {
  if (!R.priseBar) return;
  const on = recordingPrise(), review = !!prise && !on;
  R.recBtn.classList.toggle('on', on);
  R.recBtn.disabled = review;
  R.recBtn.setAttribute('aria-label', on ? 'Arrêter la prise' : 'Prise');
  R.recBtn.title = on ? 'Arrêter la prise' : review ? 'Choisissez d\u2019abord : Garder, Refaire ou Annuler' : 'Prise (Maj + Espace) : ce que vous jouez s\u2019écrit dans le motif, après une mesure de décompte';
  R.priseBar.hidden = !prise;
  if (!prise) return;
  R.priseCal.hidden = R.priseEnd.hidden = !review;
  const notes = prise.events.some(e => TRACKS.includes(e.key)), coups = prise.events.some(e => !TRACKS.includes(e.key));
  R.priseGamme.hidden = !review || !notes;
  R.loopBox.checked = prise.loop;
  const q = prise.quant || (notes && coups ? 0 : notes ? 2 : 1);
  R.priseQ.forEach(b => pressed(b, +b.dataset.q === q));
  R.priseScale.checked = prise.gamme;
  const n = prise.lost.length;
  const lost = n ? (n > 1 ? n + ' notes fondues par le calage : ' : '1 note fondue par le calage : ') + prise.lost.slice(0, 4).join(', ') + (n > 4 ? ' et ' + (n - 4) + ' autres' : '') + '.' : '';
  R.priseMsg.textContent = lost || (on ? (prise.state === 'count' ? 'Préparez-vous.' : prise.loop ? 'Jouez, le motif tourne. Le carré ou Stop pour finir.' : 'Jouez jusqu\u2019à la fin du motif.') :
    q ? 'Gardez cette prise ?' : 'Batterie à la double croche, notes à la croche. Gardez cette prise ?');
}

/* ---------- Clavier MIDI (midi.js) ---------- */
const GM_PADS = { 35: 'kick', 36: 'kick', 37: 'perc', 38: 'snare', 39: 'clap', 40: 'snare', 41: 'tom', 42: 'chh', 43: 'tom', 44: 'chh', 45: 'tom', 46: 'ohh', 47: 'tom', 48: 'tom', 49: 'ride', 50: 'tom', 51: 'ride', 52: 'ride', 53: 'ride', 54: 'perc', 56: 'perc', 75: 'perc' };
const midiPlaying = new Map();          // identifiant MIDI -> comment l'arrêter
const scoreTrack = () => { const t = (Zik.tabs || []).find(x => x.id === 'partition'); return t && t.midiTrack ? t.midiTrack() : ui.track; };
/* want : la piste choisie pour l'appareil qui joue (Réglages) */
function midiTarget(ch, want) {
  if (want !== 'auto') return want;
  if (ch === 9) return 'drums';
  if (ui.tab === 'decoupe') return 'slices';
  if (ui.tab === 'groovebox' && ui.zone === 'drums') return 'drums';
  return 'melodic';
}
const melodicShown = () => (ui.tab === 'partition' ? scoreTrack() : ui.track);
const midiTrack = to => (TRACKS.includes(to) ? to : melodicShown());
/* pad : le préréglage de l'appareil a reconnu un pad ; il joue la batterie même si les touches jouent une piste */
function midiNoteOn(id, note, vel, ch, want, pad) {
  const to = pad && want !== 'slices' ? 'drums' : midiTarget(ch, want), v = Math.round(vel * 100) / 100;
  if (to === 'drums') {
    const voice = (pad && pad.voice) || GM_PADS[note];
    if (!voice) return;
    withAudio(() => engine.trigger(voice, vel));
    priseHit(voice, v);
  } else if (to === 'slices') {
    const i = note - 36, s = P().slicer;
    if (i < 0 || !s || !s.sample || i >= sliceCount()) return;
    const slicer = (Zik.tabs || []).find(x => x.id === 'decoupe');
    /* les pads de la découpe n'écrivent qu'avec leur propre enregistrement */
    if (ui.tab === 'decoupe' && slicer && slicer.midiHit) {
      slicer.midiHit(i, vel);
      midiPlaying.set(id, () => slicer.midiRelease(i));
      return;
    }
    withAudio(() => engine.playSlice(i, vel));
    priseHit('slices', v, i);
    midiPlaying.set(id, () => { if (P().slicer.gate && audioReady) engine.stopSlice(i); });
  } else {
    noteStart('midi:' + id, note, vel, midiTrack(to));
    midiPlaying.set(id, () => noteEnd('midi:' + id));
  }
}
function midiNoteOff(id) {
  const stopNote = midiPlaying.get(id);
  midiPlaying.delete(id);
  if (stopNote) stopNote();
}
/* molette : ouvre le filtre de la piste jouée ; une seule entrée dans l'historique */
const wheelTimers = {};
function midiMod(x, want) {
  if (want === 'drums' || want === 'slices') return;   // pas de filtre de synthé à ouvrir
  const t = midiTrack(want);
  const synth = !/^(smp|user|mod):/.test(P().sound[t]);
  const value = synth ? Math.round(80 * Math.pow(225, x)) : Math.round(x * 100) / 100;
  const apply = p => { if (synth) p.params[t].cut = value; else setMix(p, t, 'cut', value); };
  preview(apply);
  clearTimeout(wheelTimers[t]);
  wheelTimers[t] = setTimeout(() => commit('Molette de filtre', apply), 400);
}
/* potard d'un préréglage (midi-presets.js) : x de 0 à 1 ; une seule entrée dans l'historique par geste */
function midiParam(name, x, want) {
  const t = want === 'drums' || want === 'slices' ? want : midiTrack(want);
  if (name === 'cut' && TRACKS.includes(t)) { midiMod(x, want); return; }
  const v = Math.round(x * 100) / 100;
  const [kind, key] = name.split(/[.:]/);
  const apply = kind === 'master' ? p => { p.master[key] = v; }
    : kind === 'vol' ? p => setMix(p, key, 'vol', v)
      : p => setMix(p, t, name, name === 'pan' ? Math.round((x * 2 - 1) * 100) / 100 : v);
  const slot = kind === 'master' || kind === 'vol' ? name : name + t;
  preview(apply);
  clearTimeout(wheelTimers[slot]);
  wheelTimers[slot] = setTimeout(() => commit('Potard du clavier', apply), 400);
}
if (Zik.midi) Zik.midi.init({
  toast, hush: () => { if (playing()) stop(); }, noteOn: midiNoteOn, noteOff: midiNoteOff, mod: midiMod, param: midiParam,
  bend: (semis, want) => {
    if (want === 'drums' || want === 'slices') return null;
    const t = midiTrack(want);
    if (audioReady) engine.bend(t, semis);
    return t;
  }
});

/* ---------- Son de la piste ---------- */
const MAIN_KNOBS = ['cut', 'res', 'fenv', 'fd', 'aa', 'ar', 'drive', 'uni', 'spread', 'width', 'sub', 'glide'];
const sec = v => v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
const pct = v => Math.round(v * 100) + ' %';
const PARAMS = {
  cut: ['Filtre', 20, 18000, 1, 'log', v => v >= 1000 ? (v / 1000).toFixed(1) + ' kHz' : Math.round(v) + ' Hz'],
  res: ['Résonance', 0, 1, 0.01, 0, pct], fenv: ['Env. filtre', -2, 7, 0.1], fa: ['Attaque filtre', 0.001, 4, 0.001, 'log', sec],
  fd: ['Decay filtre', 0.005, 6, 0.001, 'log', sec], fs: ['Sustain filtre', 0, 1, 0.01, 0, pct], fr: ['Relâche filtre', 0.005, 8, 0.001, 'log', sec],
  aa: ['Attaque', 0.001, 4, 0.001, 'log', sec], ad: ['Decay', 0.005, 6, 0.001, 'log', sec], as: ['Sustain', 0, 1, 0.01, 0, pct], ar: ['Relâche', 0.005, 8, 0.001, 'log', sec],
  drive: ['Drive', 0, 1, 0.01, 0, pct], uni: ['Unisson', 1, 7, 1], spread: ['Désaccord', 0, 50, 1], width: ['Largeur', 0, 1, 0.01, 0, pct],
  sub: ['Sub', 0, 1, 0.01, 0, pct], glide: ['Glissé', 0, 1, 0.005, 0, sec], noise: ['Bruit', 0, 1, 0.01, 0, pct], mix2: ['Mélange osc. 2', 0, 1, 0.01, 0, pct],
  oct2: ['Octave osc. 2', -2, 2, 1], det2: ['Accord osc. 2', -100, 100, 1], pw: ['Impulsion', 0.05, 0.95, 0.01, 0, pct], fm: ['FM', 0, 1, 0.01, 0, pct],
  key: ['Suivi clavier', 0, 1, 0.01, 0, pct], vcut: ['Force sur filtre', 0, 4, 0.1], lfoRate: ['Vitesse LFO', 0.02, 20, 0.01, 'log'],
  lfoCut: ['LFO filtre', 0, 4, 0.05], lfoPitch: ['Vibrato', 0, 100, 1], drift: ['Dérive', 0, 1, 0.01, 0, pct], gain: ['Niveau', -24, 12, 0.5]
};
const MIXK = { pan: ['Pan', -1, 1, 0.01, 0, v => Math.abs(v) < 0.01 ? 'centre' : (v < 0 ? 'G ' : 'D ') + Math.round(Math.abs(v) * 100)], rev: ['Réverbe', 0, 1, 0.01, 0, pct], dly: ['Délai', 0, 1, 0.01, 0, pct], duck: ['Pompe', 0, 1, 0.01, 0, pct], cut: ['Filtre', 0, 1, 0.01, 0, pct], drive: ['Drive', 0, 1, 0.01, 0, pct] };
const MIXDEF = { vol: 0.8, pan: 0, mute: false, solo: false, rev: 0, dly: 0, duck: 0, cut: 1, drive: 0 };
const mixOf = (p, id) => (p.mix && p.mix[id]) || MIXDEF;
/* pourquoi une piste ne s'entend pas à la lecture : 'mute', 'solo' (celui d'une autre) ou null */
const trackOff = (p, id) => mixOf(p, id).mute ? 'mute' : !mixOf(p, id).solo && TRACKS.concat('drums', 'slices').some(t => mixOf(p, t).solo) ? 'solo' : null;
/* le signe près des grilles : un clic rétablit la piste, sans toucher aux sons de la batterie */
function offSign(id, track) {
  return btn('', { id, class: 'btn off-sign', hidden: true, onclick: () => { const t = track(); commit('Rétablir la piste', p => {
    if (trackOff(p, t) === 'solo' || TRACKS.concat('drums', 'slices').some(k => k !== t && mixOf(p, k).solo)) for (const k of TRACKS.concat('drums', 'slices')) setMix(p, k, 'solo', false);
    setMix(p, t, 'mute', false);
  }); } });
}
function renderOffSign(b, p, id, name) {
  const why = trackOff(p, id);
  b.hidden = !why;
  if (!why) return;
  b.textContent = (name ? name + ' : ' : '') + (why === 'mute' ? (name ? 'muettes' : 'Muette') : 'hors solo');
  if (!name && why === 'solo') b.textContent = 'Hors solo';
  b.title = (why === 'mute' ? 'Piste coupée à la console' : 'Une autre piste est écoutée seule') + ' : la lecture ne la joue pas, le jeu à la main reste audible. Cliquer pour la rétablir.';
  b.setAttribute('aria-label', TNAME[id] + ' : ' + (why === 'mute' ? 'piste muette' : 'écartée par un solo') + ', rétablir');
}
const setMix = (p, id, key, v) => { if (!p.mix[id]) p.mix[id] = Object.assign({}, MIXDEF); p.mix[id][key] = v; };
function mixKnob(id, key, label) {
  const d = MIXK[key];
  return Zik.knob({ label: label || d[0], min: d[1], max: d[2], step: d[3], format: d[5], def: MIXDEF[key], value: mixOf(P(), id)[key],
    onInput: v => preview(p => setMix(p, id, key, v)), onCommit: v => commit('Console', p => setMix(p, id, key, v)) });
}
function buildSoundPanel() {
  R.preset = h('select', { class: 'select', id: 'preset', onchange: () => choosePreset(R.preset.value) });
  R.soundKnobs = h('div', { class: 'knobs' });
  R.soundNote = h('p', { class: 'lbl' });
  R.soundExtra = h('div', { class: 'row' });
  R.allBtn = btn('Tout afficher', { id: 'allknobs', onclick: () => { ui.allKnobs = !ui.allKnobs; renderSoundPanel(true); } });
  R.soundTitle = h('h2');
  return h('section', { class: 'panel sound', 'aria-label': 'Son de la piste' },
    h('div', { class: 'row' }, R.soundTitle, h('span', { class: 'grow' }),
      btn('Écouter', { onclick: () => withAudio(() => { const t = ui.track, base = baseNote(); engine.preview(t, roleOf(t) === 'chords' ? chordFrom(base + P().root, 'triad') : [base + P().root], 0.85, 0.7); }) })),
    h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'preset', text: 'Son' }), h('span', { class: 'grow row' }, R.preset)),
    R.soundNote, R.soundKnobs, R.soundExtra, h('div', { class: 'row' }, R.allBtn));
}
function choosePreset(value) {
  const t = ui.track;
  if (value === 'import') { R.preset.value = P().sound[t]; Zik.importUI.open(); return; }
  commit('Choisir un son', p => {
    if (value.startsWith('modpreset:')) {
      const m = Zik.modular.PRESETS[+value.slice(10)];
      const id = m.id || 'preset-' + value.slice(10);
      p.patches = p.patches || [];
      if (!p.patches.some(x => x.id === id)) p.patches.push({ id, name: m.name, patch: clone(m.patch || { modules: m.modules, cables: m.cables }) });
      p.sound[t] = 'mod:' + id;
      return;
    }
    p.sound[t] = value;
    const pre = S.SYNTH_PRESETS.find(x => x.id === value);
    if (pre) p.params[t] = clone(pre.p);
  });
  loadSounds(P());
}
function renderSoundPanel(force) {
  if (!R.built) return;
  const p = P(), t = ui.track, cur = p.sound[t];
  const patches = p.patches || [];
  const mods = (Zik.modular && Zik.modular.PRESETS) || [];
  const sig = [t, cur, ui.allKnobs, manifest.instruments.length, soundsRev, patches.map(x => x.id + x.name).join()].join('|');
  if (force || R.preset.dataset.sig !== sig) {
    R.preset.dataset.sig = sig;
    R.soundTitle.textContent = 'Son : ' + TNAME[t];
    R.preset.textContent = '';
    const group = (label, items) => { if (items.length) R.preset.append(h('optgroup', { label }, items.map(([v, n]) => opt(v, n)))); };
    group('Synthé', S.SYNTH_PRESETS.filter(x => x.role === roleOf(t)).map(x => [x.id, x.name]));
    group('Instruments', manifest.instruments.map(x => ['smp:' + x.id, x.name]));
    for (const [bank, list] of soundGroups(userSounds)) group(bank ? 'Banque : ' + bank : 'Mes sons', list.map(x => ['user:' + x.id, x.name]));
    group('Patchs du synthé', [...patches.map(x => ['mod:' + x.id, x.name]),
      ...mods.map((m, i) => ({ m, i })).filter(({ m, i }) => !patches.some(x => x.id === (m.id || 'preset-' + i))).map(({ m, i }) => ['modpreset:' + i, m.name])]);
    R.preset.append(opt('import', 'Importer\u2026'));
    if (!Array.from(R.preset.options).some(o => o.value === cur)) R.preset.prepend(opt(cur, cur.startsWith('smp:') ? 'Instrument ' + cur.slice(4) : 'Son actuel'));
    const synth = !/^(smp|user|mod):/.test(cur);
    R.soundKnobs.textContent = ''; R.soundExtra.textContent = '';
    R.knobs = [];
    R.allBtn.hidden = !synth;
    R.allBtn.textContent = ui.allKnobs ? 'Réglages principaux' : 'Tout afficher';
    R.soundNote.textContent = synth ? '' : cur.startsWith('mod:') ? 'Ce son se règle dans l\u2019onglet Synthé. Voici les réglages de la piste.' : 'Son échantillonné : voici les réglages de la piste.';
    R.soundNote.hidden = synth;
    if (synth) {
      const keys = ui.allKnobs ? [...MAIN_KNOBS, ...Object.keys(PARAMS).filter(k => !MAIN_KNOBS.includes(k))] : MAIN_KNOBS;
      const pre = S.SYNTH_PRESETS.find(x => x.id === cur);
      for (const key of keys) {
        const d = PARAMS[key];
        const k = Zik.knob({ label: d[0], min: d[1], max: d[2], step: d[3], curve: d[4] || 'lin', format: d[5], def: pre ? pre.p[key] : undefined, value: p.params[t][key],
          onInput: v => preview(x => { x.params[t][key] = v; }), onCommit: v => commit('Réglage du son', x => { x.params[t][key] = v; }) });
        R.knobs.push([k, () => P().params[t][key]]);
        R.soundKnobs.append(k);
      }
      if (ui.allKnobs) {
        for (const [key, label] of [['osc1', 'Onde 1'], ['osc2', 'Onde 2']]) {
          const s = h('select', { class: 'select', 'aria-label': label, onchange: () => commit('Réglage du son', x => { x.params[t][key] = s.value; }) },
            opt('saw', 'Scie'), opt('pulse', 'Carrée'), opt('tri', 'Triangle'), opt('sine', 'Sinus'));
          R.knobs.push([{ set: v => { s.value = v; } }, () => P().params[t][key]]);
          R.soundExtra.append(h('label', { class: 'check' }, label, s));
        }
        const mono = h('input', { type: 'checkbox', onchange: () => commit('Réglage du son', x => { x.params[t].mono = mono.checked; }) });
        R.knobs.push([{ set: v => { mono.checked = !!v; } }, () => P().params[t].mono]);
        R.soundExtra.append(h('label', { class: 'check' }, mono, 'Une note à la fois'));
      }
    } else {
      for (const key of ['cut', 'drive', 'rev', 'dly']) {
        const k = mixKnob(t, key);
        R.knobs.push([k, () => mixOf(P(), t)[key]]);
        R.soundKnobs.append(k);
      }
    }
  }
  R.preset.value = cur;
  for (const [k, get] of R.knobs) k.set(get());
}

/* ---------- Console, effets, sortie ---------- */
const meterBar = id => h('div', { class: 'lvl', 'data-lvl': id, 'aria-hidden': 'true', title: 'Niveau de la piste ; rouge : elle sature, baissez son volume' }, h('i'));
/* Niveaux de la console : seulement quand elle est à l'écran. Le rouge tient une seconde pour avoir le temps de le voir. */
function paintLevels(on) {
  if (!R.mix || !R.mix[0].lvl.getClientRects().length) return;
  const v = on && engine.levels ? engine.levels() : null, now = performance.now();
  for (const m of R.mix) {
    const peak = v && v[m.id] || 0;
    const part = peak > 0.002 ? clamp((20 * Math.log10(peak) + 48) / 48, 0, 1) : 0;
    m.lvl.firstChild.style.width = Math.round(part * 100) + '%';
    if (peak >= 0.99) m.hot = now + 1000;
    m.lvl.classList.toggle('hot', !!v && now < (m.hot || 0));
  }
}
function buildMixer() {
  R.mix = [];
  const strips = h('div', { class: 'strips' });
  for (const id of ['drums', 'bass', 'chords', 'lead', 'slices']) {
    const vol = h('input', { type: 'range', min: 0, max: 1, step: 0.005, 'aria-label': 'Volume ' + TNAME[id],
      oninput: () => { preview(p => setMix(p, id, 'vol', +vol.value)); out.textContent = dbText(+vol.value); },
      onchange: () => commit('Console', p => setMix(p, id, 'vol', +vol.value)) });
    const out = h('output', { class: 'mono' });
    const mute = btn('M', { 'aria-label': 'Couper ' + TNAME[id], title: 'Couper', onclick: () => commit('Console', p => setMix(p, id, 'mute', !mixOf(p, id).mute)) });
    const solo = btn('S', { 'aria-label': 'Écouter seule : ' + TNAME[id], title: 'Seule', onclick: () => commit('Console', p => setMix(p, id, 'solo', !mixOf(p, id).solo)) });
    const knobs = Object.keys(MIXK).map(key => [key, mixKnob(id, key)]);
    const el = h('div', { class: 'ch', 'data-ch': id }, h('div', { class: 'chead' }, h('h3', { text: TNAME[id] }), mute, solo),
      h('div', { class: 'vol' }, vol, out), meterBar(id), h('div', { class: 'knobs' }, knobs.map(k => k[1])));
    strips.append(el);
    R.mix.push({ id, el, vol, out, mute, solo, knobs, lvl: el.querySelector('.lvl') });
  }
  R.glob = [];
  const gk = (obj, key, label, max, def, format) => {
    const k = Zik.knob({ label, min: 0, max, step: 0.01, def, format: format || pct, value: P()[obj][key],
      onInput: v => preview(p => { p[obj][key] = v; }), onCommit: v => commit('Sortie et effets', p => { p[obj][key] = v; }) });
    R.glob.push([k, () => P()[obj][key]]);
    return k;
  };
  R.ir = h('select', { class: 'select', 'aria-label': 'Type de réverbe', onchange: () => { commit('Réverbe', p => { p.fx.ir = R.ir.value; }); loadSounds(P()); } });
  R.dlyTime = h('select', { class: 'select', 'aria-label': 'Durée du délai', onchange: () => commit('Délai', p => { p.fx.dlyTime = R.dlyTime.value; }) },
    opt('1/16', '1/16'), opt('1/8', '1/8'), opt('1/8d', '1/8 pointée'), opt('1/4', '1/4'));
  strips.append(h('div', { class: 'ch' }, h('h3', { text: 'Effets et sortie' }),
    h('div', { class: 'row' }, h('span', { class: 'lbl', text: 'Réverbe' }), R.ir),
    h('div', { class: 'row' }, h('span', { class: 'lbl', text: 'Délai' }), R.dlyTime),
    h('div', { class: 'knobs' }, gk('fx', 'revTime', 'Durée réverbe', 1, 0.5), gk('fx', 'dlyFb', 'Répétitions', 0.9, 0.35),
      gk('master', 'vol', 'Volume général', 1, 0.8), gk('master', 'drive', 'Saturation', 1, 0), gk('master', 'glue', 'Liant', 1, 0.3))));
  return h('section', { class: 'panel', 'aria-label': 'Console' }, h('h2', { text: 'Console' }), strips);
}
const dbText = v => v <= 0.001 ? 'coupé' : (v >= 0.8 ? '+' : '') + (40 * Math.log10(v / 0.8)).toFixed(1);
function renderMixer() {
  const p = P();
  for (const m of R.mix) {
    const c = mixOf(p, m.id);
    setVal(m.vol, c.vol); m.out.textContent = dbText(c.vol);
    pressed(m.mute, c.mute); pressed(m.solo, c.solo);
    for (const [key, k] of m.knobs) k.set(c[key]);
    const off = m.id === 'slices' && !(p.slicer && p.slicer.sample);
    m.el.classList.toggle('off', off);
    m.el.title = off ? 'Choisissez un échantillon dans l\u2019onglet Découpe pour utiliser cette piste.' : '';
  }
  const irs = manifest.irs.length ? manifest.irs : [{ id: p.fx.ir, name: p.fx.ir }];
  if (R.ir.dataset.sig !== irs.map(x => x.id).join()) {
    R.ir.dataset.sig = irs.map(x => x.id).join();
    R.ir.textContent = '';
    for (const x of irs) R.ir.append(opt(x.id, x.name));
  }
  R.ir.value = p.fx.ir;
  R.dlyTime.value = p.fx.dlyTime;
  for (const [k, get] of R.glob) k.set(get());
}

/* ---------- En direct : boutons maintenus, au pointeur (plusieurs doigts) et au clavier ---------- */
/* Touches physiques libres dans tous les modes (mode clavier compris) ; libellés d'un clavier français à défaut. */
const HOLDKEYS = { KeyV: 'V', KeyB: 'B', KeyN: 'N', KeyM: ',', Comma: ';', Period: ':', Slash: '!', Quote: 'ù' };
const holds = new Map();                 // touche -> bouton
const releaseHolds = () => { for (const b of holds.values()) b.release(); };
function holdButton(label, code, on, off) {
  const sources = new Set();             // pointeurs, touche, Entrée ou Espace : le bouton tient tant qu'il en reste un
  const b = btn(label, { class: 'btn hold', 'aria-label': label, 'data-key': HOLDKEYS[code], 'aria-keyshortcuts': HOLDKEYS[code] });
  let byMouse = false;           // après un clic, Espace reste la lecture
  b.addEventListener('pointerdown', () => { byMouse = true; });
  const start = src => {
    const first = !sources.size;
    sources.add(src);
    if (first) { b.classList.add('on'); withAudio(() => { if (sources.size) { on(); b.held = true; recSync(); } }); }
  };
  const end = src => { if (!sources.delete(src) || sources.size) return; b.classList.remove('on'); b.held = false; if (audioReady) off(); recSync(); };
  b.start = start; b.end = end;
  b.release = () => { for (const src of Array.from(sources)) end(src); };
  b.addEventListener('pointerdown', e => { if (e.button === 0) { try { b.setPointerCapture(e.pointerId); } catch (x) { /* pointeur déjà levé */ } start('p' + e.pointerId); } });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, e => end('p' + e.pointerId));
  b.addEventListener('keydown', e => { if ((e.key === 'Enter' || (e.key === ' ' && !byMouse)) && !e.repeat) { e.preventDefault(); e.stopPropagation(); start('focus'); } });
  b.addEventListener('keyup', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); end('focus'); } });
  b.addEventListener('blur', () => { byMouse = false; end('focus'); });
  b.addEventListener('contextmenu', e => e.preventDefault());
  holds.set(code, b);
  return b;
}
/* deux rolls tenus : le dernier appuyé l'emporte, puis l'autre reprend */
let rolls = [];
const rollButton = (label, code, n) => holdButton(label, code,
  () => { rolls = rolls.filter(x => x !== n).concat(n); engine.setRoll(n); },
  () => { rolls = rolls.filter(x => x !== n); engine.setRoll(rolls.length ? rolls[rolls.length - 1] : null); });
const fxButton = (label, code, name) => {
  const b = holdButton(label, code, () => engine.gesture(name, true), () => engine.gesture(name, false));
  b.fx = name;
  return b;
};

/* ---------- Enregistrer les gestes ---------- */
/* Pendant la lecture du morceau, ce qu'on joue dans « En direct » s'écrit dans la frise (project.gestes).
   rec.open : effet tenu -> mesure de départ ; rec.dj : filtre en cours, { at, pts }. Une prise = une annulation. */
let rec = null, recEngine = null;
const heldEffects = () => {
  const out = new Set();
  for (const b of holds.values()) if (b.held && b.fx) out.add(b.fx);
  if (rolls.length) out.add('roll' + rolls[rolls.length - 1]);
  return out;
};
const recording = () => !!(rec && engine && engine.songBar() != null);
/* bloc terminé à la mesure end (depuis le départ, boucles comprises) */
const takeOf = (n, at, end, pts) => (end != null && end - at >= 0.001 ? { n, at, len: end - at, pts } : null);
function recCommit(list) {
  list = list.filter(Boolean);
  if (list.length) commit('Geste enregistré', p => { for (const g of list) Zik.song.addGeste(p, g); });
}
/* ferme le filtre ; end : mesure de fin */
function recEndDj(end) {
  const d = rec && rec.dj;
  if (!d) return null;
  rec.dj = null;
  if (end != null && end > d.at) d.pts.push([end - d.at, d.pts[d.pts.length - 1][1]]);
  engine.gesture('dj', null);
  R.dj.value = P().master.dj;
  return takeOf('dj', d.at, end, d.pts);
}
/* aligne les blocs ouverts sur les effets réellement tenus */
function recSync() {
  if (!rec || !engine || !engine.playing || engine.mode !== 'song') return;
  const want = heldEffects(), done = [];
  for (const n of want) if (!rec.open.has(n)) rec.open.set(n, engine.songBar(n.startsWith('roll')));
  for (const [n, at] of rec.open) {
    if (want.has(n)) continue;
    rec.open.delete(n);
    done.push(takeOf(n, at, engine.songBar(n.startsWith('roll'))));
  }
  recCommit(done);
}
/* v : position du filtre (déjà ramenée à 0 près du centre) */
function recDj(v) {
  engine.gesture('dj', v);
  const u = engine.songBar();
  if (!rec.dj) { rec.dj = { at: u, pts: [[0, v]] }; return; }
  const pts = rec.dj.pts, x = u - rec.dj.at, last = pts[pts.length - 1];
  if (x - last[0] < 1 / 64 && pts.length > 1) { last[1] = v; return; }
  if (x - last[0] > 1 / 16) pts.push([x - 1 / 64, last[1]]);       // tenu sans bouger : la valeur reste, sans pente
  pts.push([x, v]);
}
/* ferme tout ; bar : fin des effets et du filtre, next : fin des rolls (prochain pas) */
function recClose(bar, next) {
  if (!rec) return;
  const done = [];
  for (const [n, at] of rec.open) done.push(takeOf(n, at, n.startsWith('roll') ? next : bar));
  rec.open.clear();
  done.push(recEndDj(bar));
  recCommit(done);
}
function recStop(bar, next) {
  if (!rec) return;
  if (bar === undefined && engine) { bar = engine.songBar(); next = engine.songBar(true); }
  recClose(bar, next);
  rec = null;
  paintRec();
}
function recEvent(ev) {
  if (!rec) return;
  if (ev.type === 'stop') recStop(ev.bar, ev.next);
  else if (ev.type === 'seek') recClose(ev.bar, ev.next);
  else if (ev.type === 'start') { if (engine.mode === 'song') recSync(); else recStop(); }
}
function paintRec() {
  if (!R.rec) return;
  R.rec.textContent = rec ? 'Arrêter la capture' : 'Capter les gestes';
  R.rec.setAttribute('aria-pressed', String(!!rec));
  R.rec.classList.toggle('on', !!rec);
  R.recNote.textContent = rec ? 'Capture en cours : jouez, le morceau tourne.' : '';
}
function toggleRec() {
  if (rec) { recStop(); return; }
  rec = { open: new Map(), dj: null };
  paintRec();
  ensureAudio().then(() => {
    if (!rec) return;
    if (recEngine !== engine) { recEngine = engine; engine.onTransport(recEvent); }
    if (engine.playing && engine.mode === 'song') recSync(); else playFrom(0);
  }).catch(() => { rec = null; paintRec(); });
}
function buildPerf() {
  R.dj = h('input', { type: 'range', class: 'dj', id: 'dj', min: -1, max: 1, step: 0.01, 'aria-label': 'Filtre DJ : à gauche passe-bas, à droite passe-haut' });
  const set = (label, v) => commit(label, p => { p.master.dj = v; });
  const value = () => (Math.abs(+R.dj.value) < 0.04 ? 0 : +R.dj.value);
  /* pendant l'enregistrement, le filtre s'écrit dans les gestes et la console ne change pas */
  R.dj.addEventListener('input', () => { if (recording()) recDj(value()); else preview(p => { p.master.dj = value(); }); });
  R.dj.addEventListener('change', () => {
    if (recording() && rec.dj) { if (!value()) recCommit([recEndDj(engine.songBar())]); }
    else set('Filtre DJ', value());
  });
  const center = () => {
    R.dj.value = 0;
    if (recording()) { if (rec.dj) { recDj(0); recCommit([recEndDj(engine.songBar())]); } }
    else set('Filtre DJ au centre', 0);
  };
  R.rec = btn('', { id: 'gesterec', class: 'btn', 'aria-pressed': 'false', onclick: toggleRec,
    title: 'Ce que vous jouez ici pendant le morceau s\u2019écrit dans la frise' });
  R.recNote = h('span', { class: 'lbl', id: 'gesterecnote', role: 'status' });
  paintRec();
  R.dj.addEventListener('dblclick', center);
  if (navigator.keyboard && navigator.keyboard.getLayoutMap) navigator.keyboard.getLayoutMap().then(m => {
    for (const [code, b] of holds) { const k = (m.get(code) || '').toUpperCase(); if (k) { b.dataset.key = k; b.setAttribute('aria-keyshortcuts', k); } }
  }).catch(() => {});
  return h('section', { class: 'panel', 'aria-label': 'Jeu en direct' }, h('h2', { text: 'En direct' }),
    h('div', { class: 'row gest-bar' }, R.rec, R.recNote),
    h('div', { class: 'live' },
      h('div', { class: 'live-dj' },
        h('div', { class: 'djl' }, h('span', { text: 'Passe-bas' }), h('span', { text: Zik.touch() ? 'Filtre DJ' : 'Filtre DJ (double-clic : centre)' }), h('span', { text: 'Passe-haut' })), R.dj,
        btn('Recentrer', { onclick: center })),
      h('div', { class: 'holds' },
        rollButton('Roll 1/8', 'KeyV', 2), rollButton('Roll 1/16', 'KeyB', 4),
        holdButton('Réverbe', 'KeyN', () => engine.throwFx('rev', true), () => engine.throwFx('rev', false)),
        holdButton('Délai', 'KeyM', () => engine.throwFx('dly', true), () => engine.throwFx('dly', false)),
        fxButton('Sans grave', 'Comma', 'low'), fxButton('Arrêt de bande', 'Period', 'stop'),
        fxButton('Hachoir', 'Slash', 'chop'), fxButton('Écrasé', 'Quote', 'crush'))),
    h('p', { class: 'drop-note', text: Zik.touch() ? 'Les boutons agissent tant qu\u2019ils sont maintenus, plusieurs à la fois si on veut.' : 'Les boutons agissent tant qu\u2019ils sont maintenus, à la souris ou avec la touche marquée, plusieurs à la fois si on veut.' }));
}
/* Tout l'export dans une fenêtre, ouverte par le bouton « Export » de l'en-tête. */
const durText = s => { const t = Math.max(1, Math.round(s)); return t < 60 ? t + ' s' : Math.floor(t / 60) + ' min ' + String(t % 60).padStart(2, '0'); };
function exportDialog() {
  dialog('Export', (body, d) => {
    d.id = 'expdlg';
    const p0 = P(), barSec = 240 / p0.bpm;
    /* le morceau est proposé d'office s'il est en cours d'écoute ou fait de plusieurs motifs différents */
    ui.expSource = ui.mode === 'song' || new Set(p0.chain).size > 1 ? 'song' : 'pattern';
    const radio = (id, value) => h('input', { type: 'radio', name: 'expsource', id, value, checked: ui.expSource === value,
      onchange: () => { ui.expSource = value; loops.disabled = exact.disabled = value === 'song'; } });
    const patTxt = h('span', { id: 'exppattxt' }), songTxt = h('span', { id: 'expsongtxt' });
    const source = h('div', { class: 'row', role: 'radiogroup', 'aria-label': 'Ce qui est exporté' },
      h('label', { class: 'check' }, radio('exppat', 'pattern'), patTxt), h('label', { class: 'check' }, radio('expsong', 'song'), songTxt));
    const durations = () => {
      patTxt.textContent = 'Motif ' + LETTERS[ui.slot] + ', ' + durText(ui.loops * p0.patterns[ui.slot].bars * barSec);
      songTxt.textContent = 'Morceau entier, ' + durText(Zik.song.barStarts(p0).pop() * barSec);
    };
    /* une fenêtre refermée pendant le calcul : la phrase passe en message */
    const say = text => { if (d.open) msg.textContent = text; else toast(text); };
    const exact = h('input', { type: 'checkbox', id: 'expexact' });
    const byVoice = h('input', { type: 'checkbox', id: 'stemvoices' });
    const stems = btn('Pistes séparées', { id: 'expstems', onclick: async () => {
      stems.disabled = true; bar.hidden = false; bar.value = 0;
      try {
        await ensureAudio();
        msg.textContent = 'Calcul des pistes';
        const p = clone(P()), mode = ui.expSource;
        const r = await Zik.export.stems(engine, p, { mode, slot: ui.slot, loops: ui.loops, voices: byVoice.checked, exact: exact.checked }, x => { bar.value = x; });
        const files = [];
        for (const s of r.stems) files.push({ name: s.name + '.wav', data: new Uint8Array(await (await Zik.export.wav(s.buffer, 24)).arrayBuffer()) });
        const done = await save(fileName('zip').replace(/\.zip$/, '-pistes.zip'), Zik.export.zip(files));
        say(done + ' ' + files.length + ' piste(s)' + (r.gain < 1 ? ', toutes baissées de ' + (-20 * Math.log10(r.gain)).toFixed(1).replace('.', ',') + ' dB pour ne pas saturer.' : '.') +
          (p.strudel ? ' Strudel n\u2019est pas inclus.' : ''));
      } catch (e) { console.warn(e); say('Export impossible : ' + ((e && e.message) || 'erreur inconnue')); }
      stems.disabled = false; bar.hidden = true;
    } });
    const loops = h('input', { class: 'field num', id: 'loops', type: 'number', min: 1, max: 16, value: ui.loops, onchange: () => { ui.loops = clamp(Math.round(+loops.value) || 1, 1, 16); loops.value = ui.loops; saveUi(); durations(); } });
    const bar = h('progress', { max: 1, value: 0, hidden: true });
    const msg = h('p', { class: 'lbl', id: 'expmsg', role: 'status' });
    const kbps = h('select', { class: 'select', id: 'expkbps', 'aria-label': 'Débit du MP3', onchange: () => { ui.kbps = +kbps.value; saveUi(); } },
      Zik.mp3.RATES.map(k => opt(k, k + ' kbit/s')));
    kbps.value = Zik.mp3.RATES.includes(ui.kbps) ? ui.kbps : 192;
    /* WAV et MP3 : même rendu, toujours en pleine qualité (même en mode Léger) */
    const audio = async format => {
      const NAME = format.toUpperCase();
      wav.disabled = mp3.disabled = true; bar.hidden = false;
      /* sans rendu découpé (Firefox), l'avancement n'est pas connu : barre animée plutôt que figée à zéro */
      if (window.OfflineAudioContext && OfflineAudioContext.prototype.suspend) bar.value = 0; else bar.removeAttribute('value');
      try {
        await ensureAudio();
        msg.textContent = 'Calcul du fichier audio';
        const mode = ui.expSource;
        const external = Zik.strudel ? Zik.strudel.exporter(engine) : null;
        const p = clone(P()), loop = exact.checked && mode !== 'song';
        let buffer = await engine.render(p, { mode, slot: ui.slot, loops: mode === 'song' ? 1 : ui.loops, sampleRate: 44100, tail: loop ? 4 : 2, external },
          ratio => { bar.value = ratio; });
        if (loop) {                       // longueur exacte, la queue revient au début
          const chans = Zik.export.foldTail(buffer, Math.round(ui.loops * p.patterns[ui.slot].bars * 16 * (60 / p.bpm / 4) * 44100));
          const peak = Zik.export.peakOf(chans);
          if (peak > 0.99) for (const d of chans) for (let i = 0; i < d.length; i++) d[i] *= 0.99 / peak;
          buffer = Zik.export.toBuffer(chans, 44100);
        }
        let file;
        if (format === 'mp3') {
          msg.textContent = 'Encodage en MP3';
          bar.value = 0;
          file = await Zik.mp3.encode(buffer, { kbps: +kbps.value, title: p.name || 'Zik byMdS' }, ratio => { bar.value = ratio; });
        } else file = await Zik.export.wav(buffer, 24);
        const done = await save(fileName(format), file);
        say(done + (external ? ' Strudel est inclus dans le ' + NAME + '.' : (P().strudel ? (advanced ? ' Strudel n\u2019est pas inclus : appliquez le code avant d\u2019exporter.' : ' Le code Strudel gardé dans ce projet n\u2019est pas inclus, car il n\u2019est pas appliqué (mode Avancé, onglet Code).') : '')) +
          (loop && format === 'mp3' ? ' Le MP3 ajoute un très court blanc : pour une boucle sans couture, prenez le WAV.' : ''));
      } catch (e) { console.warn(e); say('Export impossible : ' + ((e && e.message) || 'erreur inconnue')); }
      wav.disabled = mp3.disabled = false; bar.hidden = true;
    };
    const wav = btn('Audio WAV', { id: 'expwav', onclick: () => audio('wav') });
    const mp3 = btn('Audio MP3', { id: 'expmp3', onclick: () => audio('mp3') });
    const midi = btn('MIDI', { id: 'expmidi', onclick: async () => {
      try { say(await save(fileName('mid'), await Zik.export.midi(P(), ui.expSource, ui.slot))); }
      catch (e) { console.warn(e); say(e.message || 'Export MIDI impossible.'); }
    } });
    loops.disabled = exact.disabled = ui.expSource === 'song';
    durations();
    body.append(source,
      h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'loops', text: 'Boucles du motif' }), loops),
      h('div', { class: 'row exp-line' }, wav, mp3, kbps),
      h('div', { class: 'row exp-line' }, midi, btn('Fichier du morceau (.zik.json)', { id: 'expjson', onclick: () => exportJson(say) })),
      h('div', { class: 'row exp-line' }, h('label', { class: 'check' }, exact, 'Boucle exacte (motif : la fin revient au début)')),
      h('div', { class: 'row exp-line' }, stems, h('label', { class: 'check' }, byVoice, 'Une piste par voix de batterie')),
      h('p', { class: 'lbl simple-only', text: 'Les pistes séparées (un .zip, sans compresseur ni limiteur généraux) et le MIDI ne contiennent que la groovebox.' }),
      h('p', { class: 'lbl adv-only', text: 'Le WAV et le MP3 reprennent Strudel s\u2019il est appliqué (onglet Code). Les pistes séparées (un .zip, sans compresseur ni limiteur généraux) et le MIDI ne contiennent que la groovebox : Strudel n\u2019y est pas.' }),
      bar, msg);
  });
}
/* ---------- Réenregistrer la boucle ---------- */
/* Rend le motif sur exactement N mesures, l'ajoute à « Mes sons » et l'ouvre dans la découpe. */
async function resample(o) {
  const slot = o.slot == null ? ui.slot : o.slot, what = o.what || 'all';
  if (!Zik.library) throw new Error('La bibliothèque de sons est indisponible.');
  const p = clone(P()), pat = p.patterns[slot], bars = pat.bars || 1;
  const every = ['drums', ...TRACKS, 'slices'];
  const keep = what === 'all' ? every : [what];
  const has = t => t === 'drums' ? VOICES.some(v => pat.drums[v].slice(0, bars * 16).some(x => x > 0)) : (pat[t] || []).slice(0, bars * 16).some(Boolean);
  if (!keep.some(has)) throw new Error('Rien à rendre : le motif ' + LETTERS[slot] + ' est vide pour ce choix.');
  for (const t of every) {
    const m = p.mix[t];
    if (!keep.includes(t)) { m.mute = true; m.solo = false; }
    else if (what !== 'all') { m.mute = false; m.solo = false; }
  }
  if (!o.fx) {
    for (const t in p.mix) Object.assign(p.mix[t], { rev: 0, dly: 0, duck: 0, cut: 1, drive: 0 });
    Object.assign(p.master, { drive: 0, glue: 0, dj: 0 });
    delete p.fxchain;
  }
  await ensureAudio();
  await engine.loadFor(p);
  const sr = 44100, tail = o.wrap === false ? 0 : 4;
  const buf = await engine.render(p, { mode: 'pattern', slot, loops: 1, sampleRate: sr, tail }, o.onProgress);
  const n = Math.round(bars * 16 * (60 / p.bpm / 4) * sr);
  const chans = Zik.export.foldTail(buf, n);                 // avec queue : la fin revient au début
  if (!tail) for (const d of chans) for (let i = 0, f = Math.min(220, n); i < f; i++) d[n - 1 - i] *= i / f;
  const peak = Zik.export.peakOf(chans);
  if (peak > 0.99) for (const d of chans) for (let i = 0; i < n; i++) d[i] *= 0.99 / peak;
  const label = what === 'all' ? 'Boucle' : what === 'drums' ? 'Batterie' : TNAME[what];
  const name = (o.name || '').trim() || label + ' ' + LETTERS[slot] + ' de ' + (p.name || 'Zik byMdS') + ', ' + Math.round(p.bpm) + ' BPM';
  const meta = await Zik.library.add(Zik.library.wav(chans, sr), { name, kind: 'loop', bpm: p.bpm });
  goTo('decoupe');
  const slicer = tabs.find(t => t.id === 'decoupe');
  // une coupe par croche, 32 au plus
  if (slicer && slicer.openLoop) await slicer.openLoop('user:' + meta.id, { bpm: p.bpm, parts: Math.min(32, bars * 8), mode: what === 'drums' || what === 'slices' ? 'perc' : 'melo' });
  return meta;
}
function resampleDialog(slot) {
  if (slot == null) slot = ui.slot;
  dialog('Motif en audio', (body, d) => {
    const what = h('select', { class: 'select', id: 'rs-what' }, opt('all', 'Tout'), opt('drums', 'Batterie'), TRACKS.map(t => opt(t, TNAME[t])), opt('slices', 'Tranches'));
    const motif = h('select', { class: 'select', id: 'rs-slot' }, P().patterns.map((x, i) => opt(i, 'Motif ' + LETTERS[i] + (x.name ? ' ' + x.name : ''))));
    motif.value = slot;
    const fx = h('input', { type: 'checkbox', id: 'rs-fx', checked: true });
    const wrap = h('select', { class: 'select', id: 'rs-wrap' }, opt('wrap', 'Repliée au début (sans couture)'), opt('cut', 'Coupée net'));
    const name = h('input', { class: 'field grow', id: 'rs-name', maxlength: 80, placeholder: 'Nom automatique', 'aria-label': 'Nom du son' });
    const msg = h('p', { class: 'lbl', role: 'status' });
    const go = btn('Créer le son et le découper', { id: 'rs-go', class: 'btn accent', onclick: async () => {
      go.disabled = true; msg.textContent = 'Calcul de la boucle';
      try {
        const meta = await resample({ what: what.value, slot: +motif.value, fx: fx.checked, wrap: wrap.value === 'wrap', name: name.value });
        d.close(); toast('« ' + meta.name + ' » ajouté à vos sons.');
      } catch (e) { console.warn(e); msg.textContent = (e && e.message) || 'Impossible de créer le son.'; go.disabled = false; }
    } });
    body.append(h('section', { class: 'rs-form' },
      h('label', { class: 'row' }, h('span', { class: 'lbl', text: 'Motif' }), motif),
      h('label', { class: 'row' }, h('span', { class: 'lbl', text: 'Contenu' }), what),
      h('label', { class: 'check' }, fx, 'Avec les effets'),
      h('label', { class: 'row' }, h('span', { class: 'lbl', text: 'Fin des sons' }), wrap),
      h('label', { class: 'row' }, h('span', { class: 'lbl', text: 'Nom' }), name)),
      h('div', { class: 'row' }, go), msg);
    d.classList.add('step-dlg');
  });
}

/* Une boucle personnelle remise au tempo du projet, sans changer sa hauteur : nouveau son */
async function fitLoop(s) {
  await ensureAudio();
  const got = await Zik.library.get(s.id);
  if (!got) throw new Error('Ce son n\u2019existe plus.');
  const buf = await Zik.library.decode(got.arrayBuffer), bpm = P().bpm, ratio = s.bpm / bpm;
  if (ratio < 0.5 || ratio > 2) throw new Error('Écart de tempo trop grand : de la moitié au double au plus.');
  const chans = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c).slice());
  const out = await Zik.stretch.run(chans, buf.sampleRate, { ratio, mode: 'perc' });
  return Zik.library.add(Zik.library.wav(out, buf.sampleRate), { name: s.name.slice(0, 60) + ' à ' + Math.round(bpm) + ' BPM', kind: 'loop', bpm });
}

/* ---------- Fichier de morceau (.zik.json) : le projet, avec ses sons personnels ----------
   Même format que le programme Windows. */
const SOUND_MAX = 30 * 1024 * 1024, SOUNDS_MAX = 42 * 1024 * 1024;
const USER_REF = /user:([a-z0-9]{4,32})/g;
const slug = name => String(name).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\.[a-z0-9]{2,4}$/, '')
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'son';
function toBase64(buffer) {
  const u = new Uint8Array(buffer);
  let out = '';
  for (let i = 0; i < u.length; i += 32768) out += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
  return btoa(out);
}
async function projectFile() {
  const p = P(), text = S.serialize(p), left = [], missing = [];
  const wanted = new Set(Array.from(text.matchAll(USER_REF), m => m[1]));
  const sounds = [], defs = [];
  if (Zik.library) {
    let total = 0;
    const take = async id => {
      if (sounds.some(x => x.id === id)) return true;
      const got = await Zik.library.get(id);
      if (!got) { if (!missing.includes(id)) missing.push(id); return true; }
      const size = got.arrayBuffer.byteLength, m = got.meta;
      if (size > SOUND_MAX || total + size > SOUNDS_MAX || sounds.length >= 200) return false;
      total += size;
      sounds.push({ id, name: m.name, kind: m.kind, root: m.root, bpm: m.bpm, type: m.type, bank: m.bank, cat: m.cat, hidden: m.hidden, data: toBase64(got.arrayBuffer) });
      return true;
    };
    /* kit et instruments créés par l'utilisateur : la définition et tous ses sons, ou rien */
    const used = new Set([p.kit, ...TRACKS.map(t => String(p.sound[t]).replace(/^smp:/, ''))]);
    for (const def of (await Zik.library.defs()).filter(d => used.has(d.id))) {
      const before = sounds.length, was = total;
      let ok = true;
      for (const ref of new Set(Zik.banks.refsOfDef(def))) if (!(ok = await take(ref.slice(5)))) break;
      if (ok) defs.push(def);
      else { sounds.length = before; total = was; left.push((def.type === 'kit' ? 'kit ' : 'instrument ') + def.name + ' (plus de 42 Mo de sons, ou un son de plus de 30 Mo)'); }
    }
    /* Strudel désigne les sons personnels par leur nom */
    if (p.strudel) for (const s of await Zik.library.list()) if (new RegExp('(^|[^a-z0-9])' + slug(s.name) + '([^a-z0-9]|$)').test(p.strudel)) wanted.add(s.id);
    for (const id of wanted) {
      if (!await take(id)) left.push((await Zik.library.get(id)).meta.name);
    }
  }
  const data = sounds.length || defs.length ? JSON.stringify(Object.assign({}, p, { sounds, defs })) : text;
  return { blob: new Blob([data], { type: 'application/json' }), count: sounds.length, left, missing: missing.length };
}
/* ce qui est parti avec le morceau, et ce qui n'a pas pu */
const fileNotes = f => (f.count ? ' ' + f.count + ' son(s) personnel(s) inclus.' : '') +
  (f.left.length ? ' Trop gros pour le fichier : ' + f.left.join(', ') + '. Exportez-les en paquet depuis l\u2019onglet Sons.' : '') +
  (f.missing ? ' ' + f.missing + ' son(s) personnel(s) introuvable(s) dans ce navigateur, absent(s) du fichier.' : '');
/* une copie, depuis la fenêtre Exporter : le fichier lié ne change pas */
async function exportJson(say) {
  const tell = typeof say === 'function' ? say : toast;
  try {
    const f = await projectFile();
    tell(await save(fileName('zik.json'), f.blob) + fileNotes(f));
  } catch (e) { tell((e && e.message) || 'Export impossible.'); }
}

/* ---------- Enregistrer et ouvrir sur l'ordinateur ---------- */
/* fichier lié au morceau à l'écran : { name, handle (null : téléchargé ou ouvert sans accès), saved } */
let link = null, saving = false;
const REPLACES = ['Nouveau projet', 'Ouvrir un projet', 'Ouvrir un fichier', 'Ouvrir un lien', 'Charger l\u2019autre version', 'Nouveau morceau'];
const FILE_TYPES = [{ description: 'Morceau Zik byMdS', accept: { 'application/json': ['.json', '.zik'] } }];
/* le programme Windows a ses propres boutons : on lui laisse les fichiers */
const desktop = id => $('#top #' + id);
const canPick = name => !HOSTED && !(Zik.phone && Zik.phone()) && typeof window[name] === 'function';
const dirty = () => !!link && S.serialize(P()) !== link.saved;
function paintFile() {
  const more = $('#pmore');
  if (more) more.title = dirty() ? 'Point rouge : des changements ne sont pas encore dans le fichier (Ctrl+S)' : 'Nouveau, ouvrir, enregistrer, renommer';
  const wrap = $('.namewrap'), note = $('#nm-file'), changed = dirty();
  const text = !link ? 'Pas encore de fichier sur l\u2019ordinateur.'
    : 'Sur l\u2019ordinateur : ' + link.name + (changed ? ', changements non enregistrés.' : ', à jour.');
  if (note) { note.textContent = text; note.hidden = !!desktop('enregistrer'); }
  if (wrap) { wrap.classList.toggle('dirty', changed); $('#pmore').title = 'Nouveau, ouvrir, enregistrer, renommer' + (link ? '. ' + text : ''); }
}
function setLink(next) { link = next; paintFile(); }
/* as : choisir le fichier, même si un fichier est déjà lié (dans ce cas il est sinon réécrit) */
async function saveToDisk({ as = false } = {}) {
  if (desktop('enregistrer')) { desktop('enregistrer').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: as })); return; }
  if (saving) return;
  saving = true;
  try {
    let handle = !as && link ? link.handle : null;
    if (!handle && canPick('showSaveFilePicker')) {
      /* avant tout autre await : le sélecteur exige un geste récent */
      try { handle = await window.showSaveFilePicker({ suggestedName: fileName('zik.json'), types: [{ description: FILE_TYPES[0].description, accept: { 'application/json': ['.json'] } }] }); }
      catch (e) { if (e && e.name === 'AbortError') return; console.warn(e); }
    }
    const saved = S.serialize(P()), f = await projectFile();
    if (handle) {
      let out = null;
      try { out = await handle.createWritable(); await out.write(f.blob); await out.close(); }
      catch (e) {
        if (out) try { await out.abort(); } catch (x) { /* déjà fermé */ }
        console.warn(e);
        throw new Error('Enregistrement impossible dans « ' + handle.name + ' ». Choisissez « Enregistrer sur l\u2019ordinateur » pour un autre fichier.');
      }
      setLink({ name: handle.name, handle, saved });
      toast('« ' + handle.name + ' » enregistré sur l\u2019ordinateur.' + fileNotes(f));
    } else {
      const name = fileName('zik.json'), said = await save(name, f.blob);
      setLink({ name, handle: null, saved });
      toast((HOSTED ? said : '« ' + name + ' » téléchargé.') + fileNotes(f));
    }
  } catch (e) { toast((e && e.message) || 'Enregistrement impossible.'); }
  finally { saving = false; }
}
/* Fichier choisi ou glissé : lu et vérifié en entier avant de remplacer quoi que ce soit. */
async function openFile(file, handle) {
  try {
    if (file.size > S.FILE_MAX) throw new Error('Fichier trop volumineux pour un morceau Zik byMdS.');
    const done = await switchProject(await importProject(await file.text()), 'Ouvrir un fichier');
    if (!done) return false;
    setLink({ name: file.name, handle: handle || null, saved: S.serialize(P()) });
    toast('« ' + file.name + ' » ouvert.' + done.note);
    return true;
  } catch (e) { toast((e && e.message) || 'Ce fichier n\u2019est pas un morceau Zik byMdS.'); return false; }
}
/* glisser un fichier de morceau sur la page, hors des zones qui prennent des sons */
document.addEventListener('dragover', e => { if (!e.defaultPrevented && Array.from(e.dataTransfer.types).includes('Files')) e.preventDefault(); });
document.addEventListener('drop', e => {
  if (e.defaultPrevented || !e.dataTransfer.files.length) return;
  e.preventDefault();
  const f = e.dataTransfer.files[0];
  if (/\.(zik|json)$/i.test(f.name) && !document.querySelector('dialog[open]')) openFile(f);
});

/* Range les sons joints dans la bibliothèque ; un identifiant déjà pris par un autre son est remplacé. */
async function importProject(text) {
  const { project, sounds, defs } = S.parseFile(text);
  if (!sounds.length && !defs.length) return project;
  if (!Zik.library) throw new Error('La bibliothèque de sons est indisponible.');
  let metas = [];
  if (sounds.length) {
    const data = sounds.map(s => Uint8Array.from(atob(s.data), c => c.charCodeAt(0)));
    const head = new TextEncoder().encode(JSON.stringify({ v: 1, sounds: sounds.map(s => Object.assign({}, s, { data: undefined, size: s.size })) }));
    const pre = new Uint8Array(12);
    pre.set(new TextEncoder().encode('ZIKPACK1'));
    new DataView(pre.buffer).setUint32(8, head.length, true);
    if (sounds.length > 200) throw new Error('Ce projet joint trop de sons.');
    metas = await Zik.library.importPack(new Blob([pre, head, ...data]));
  }
  const ids = new Map(sounds.map((s, i) => [s.id, metas[i].id]));
  const remap = o => JSON.parse(JSON.stringify(o).replace(USER_REF, (all, id) => 'user:' + (ids.get(id) || id)));
  /* un identifiant de kit déjà pris par un kit différent est remplacé */
  let out = JSON.stringify(remap(project));
  const have = await Zik.library.defs();
  for (const def of defs.map(remap)) {
    const old = have.find(d => d.id === def.id);
    if (old && JSON.stringify(Zik.banks.checkDef(old)) !== JSON.stringify(def)) {
      const id = def.id.slice(0, 3) + Zik.library.newId();
      out = out.split(def.id).join(id);
      def.id = id;
    }
    await Zik.library.putDef(def);
  }
  await refreshSounds();
  return S.normalize(JSON.parse(out));
}

/* ---------- Rendu ---------- */
function renderGroovebox() {
  checkTrack();   // le programme Windows change de piste sans passer par les boutons : octave des pistes en plus
  ui.slot = clamp(ui.slot, 0, P().patterns.length - 1);
  const p = P(), pat = p.patterns[ui.slot];
  ui.bar = Math.min(ui.bar, pat.bars - 1);
  renderStyle(); renderKit();
  for (const part of $$('.part', R.view)) {
    const locked = !!p.locks[part.dataset.part];
    const [lock, again] = $$('.btn', part);
    pressed(lock, locked); lock.textContent = locked ? 'Bloqué' : 'Bloquer';
    again.disabled = locked;
  }
  renderSlots();
  $$('[data-bars]', R.view).forEach(b => pressed(b, +b.dataset.bars === pat.bars));
  const n = viewBars(), first = pageBar();
  R.barLbl.textContent = R.barNow.textContent = (n > 1 ? 'Mesures ' + (first + 1) + ' à ' + (first + n) : 'Mesure ' + (first + 1)) + ' sur ' + pat.bars;
  $('#barprev').disabled = first === 0;
  $('#barnext').disabled = first + n >= pat.bars;
  R.viewBtns.forEach(b => { pressed(b, +b.dataset.view === n); b.disabled = +b.dataset.view > pat.bars; });
  renderFollow();
  R.paste.disabled = !ui.clip;
  R.arr.render(); renderGrid(); renderRoll(); renderKeyboard(); renderSoundPanel(); renderMixer();
  if (!(rec && rec.dj)) setVal(R.dj, p.master.dj);
  paintHead();
}
function render() {
  if (prise && !shownIn('melodie') && !shownIn('rythme')) priseKeep();   // grille et piano masqués
  renderTop(); renderTransport();
  if (ui.tab === 'groovebox' && R.built) renderGroovebox();
  if (ui.tab === 'sons') renderSons();
}

/* ---------- Écoute des sons ---------- */
let sonsEl = null, auditionKit = null;
/* Écoute d'une boucle avec un autre son, sans toucher au projet. */
function auditionLoop(key, change) {
  if (auditionKit === key) { stop(); push(P()); renderSons(); return; }
  auditionKit = key;
  withAudio(async () => {
    const p = clone(P()); change(p);
    push(p);
    await loadSounds(p);
    if (auditionKit !== key) return;
    if (engine.playing) engine.stop();
    engine.play({ mode: 'pattern', slot: ui.slot });
    startLoop(); renderTransport(); renderSons();
  });
}
function padButton(label, aria, play) {
  const b = h('button', { type: 'button', class: 'pad', text: label, 'aria-label': aria });
  const flash = () => { b.classList.add('down'); setTimeout(() => b.classList.remove('down'), 120); };
  b.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    const r = b.getBoundingClientRect();
    play(clamp(1 - (e.clientY - r.top) / r.height * 0.7, 0.25, 1)); flash();
  });
  b.addEventListener('click', e => { if (e.detail === 0) { play(0.85); flash(); } });
  return b;
}
function playInstrument(inst, midi) {
  if (inst.user) {
    const z = inst.zones.find(q => midi >= q.lo && midi <= q.hi) || inst.zones[0];
    auditionRef(Zik.refOf(z.layers[0].files[0]), { tune: midi - z.root + z.play.tune / 100, dur: 1.2 });
    return;
  }
  const zone = inst.zones.find(z => midi >= z.lo && midi <= z.hi) || inst.zones.reduce((a, z) => Math.abs(z.root - midi) < Math.abs(a.root - midi) ? z : a);
  auditionRef('file:' + zone.layers[zone.layers.length - 1].files[0], { tune: midi - zone.root, dur: 1.2 });
}
function renderSons(force) {
  if (!sonsEl) return;
  const p = P();
  const sig = [manifest.kits.length, manifest.instruments.length, p.kit, auditionKit, p.sound.bass, p.sound.chords, p.sound.lead, soundsRev].join('|');
  if (!force && sonsEl.dataset.sig === sig) return;
  sonsEl.dataset.sig = sig;
  const kits = R.sonsKits, insts = R.sonsInst, own = R.sonsOwn;
  kits.textContent = ''; insts.textContent = ''; own.textContent = '';
  if (!manifest.kits.length) kits.append(h('p', { class: 'panel', text: 'Les kits ne sont pas encore disponibles.' }));
  for (const k of manifest.kits) {
    const cur = k.id === p.kit;
    kits.append(h('section', { class: 'panel kit' + (cur ? ' cur' : '') + (openPads.has('kit:' + k.id) ? ' open' : ''), 'data-kit': k.id },
      h('div', { class: 'row' }, h('h3', { text: k.name }), h('span', { class: 'lbl grow', text: k.desc || '' }), padsToggle('kit:' + k.id),
        btn(auditionKit === 'kit:' + k.id ? 'Arrêter' : 'Écouter une boucle', { class: 'btn loop' + (auditionKit === 'kit:' + k.id ? ' accent' : ''), onclick: () => auditionLoop('kit:' + k.id, d => { d.kit = k.id; VOICES.forEach(v => { d.voices[v].sample = null; }); }) }),
        btn(cur ? 'Kit utilisé' : 'Utiliser ce kit', { class: 'btn use' + (cur ? ' on' : ''), onclick: () => {
          auditionKit = null;
          commit('Changer de kit', d => { d.kit = k.id; VOICES.forEach(v => { d.voices[v].sample = null; }); });
          loadSounds(P()); toast('Kit ' + k.name + ' choisi pour les huit voix.');
        } }),
        k.user && btn('Supprimer', { onclick: () => removeDef(k, 'Supprimer le kit « ' + k.name + ' » ? Ses sons restent dans vos sons.') })),
      h('div', { class: 'pads' }, VOICES.filter(v => k.voices[v]).map(v => padButton(VNAME[v], k.name + ', ' + VNAME[v], vel => withAudio(() => engine.playKit(k.id, v, vel)))))));
  }
  if (!manifest.instruments.length) insts.append(h('p', { class: 'panel', text: 'Les instruments ne sont pas encore disponibles.' }));
  for (const inst of manifest.instruments) {
    const lo = Math.min(...inst.zones.map(z => z.lo)), hi = Math.max(...inst.zones.map(z => z.hi));
    const start = clamp(48, Math.ceil(lo / 12) * 12, Math.max(Math.ceil(lo / 12) * 12, Math.floor((hi - 12) / 12) * 12));
    const keys = h('div', { class: 'kbd' }), whites = [], blacks = [];
    for (let i = 0; i <= 12; i++) {
      const black = [1, 3, 6, 8, 10].includes(i % 12);
      const b = h('button', { type: 'button', class: black ? 'b' : 'w', 'aria-label': inst.name + ', ' + noteName(start + i), text: i % 12 ? '' : noteName(start + i),
        onpointerdown: e => { if (e.button === 0) playInstrument(inst, start + i); }, onclick: e => { if (e.detail === 0) playInstrument(inst, start + i); } });
      if (black) blacks.push([b, whites.length]); else whites.push(b);
    }
    keys.append(...whites);
    for (const [b, w] of blacks) { b.style.left = (w - 0.32) / whites.length * 100 + '%'; b.style.width = 64 / whites.length + '%'; keys.append(b); }
    const key = 'inst:' + inst.id;
    insts.append(h('section', { class: 'panel kit' + (openPads.has(key) ? ' open' : ''), 'data-inst': inst.id },
      h('div', { class: 'row' }, h('h3', { class: 'grow', text: inst.name }), padsToggle(key),
        btn(auditionKit === key ? 'Arrêter' : 'Écouter une boucle', { class: 'btn' + (auditionKit === key ? ' accent' : ''), onclick: () => auditionLoop(key, d => { d.sound.lead = 'smp:' + inst.id; }) }),
        inst.user && btn('Supprimer', { onclick: () => removeDef(inst, 'Supprimer l\u2019instrument « ' + inst.name + ' » ? Les pistes qui l\u2019utilisent deviendront muettes.') })),
      keys,
      h('div', { class: 'row' }, h('span', { class: 'lbl', text: 'Utiliser pour' }), TRACKS.map(t => btn(TNAME[t], {
        class: 'btn' + (p.sound[t] === 'smp:' + inst.id ? ' on' : ''), onclick: () => { auditionKit = null; commit('Changer de son', d => { d.sound[t] = 'smp:' + inst.id; }); loadSounds(P()); } })))));
  }
  if (!userSounds.length) own.append(h('li', { text: 'Aucun son pour le moment. Importez vos fichiers : ils restent sur cet appareil.' }));
  for (const s of userSounds) if (!s.bank && matches(s)) own.append(soundRow(s));
  renderBanks();
}
const openBanks = new Set(), openPads = new Set();
/* téléphone : les pads et les claviers des sons se déplient un par un (mobile.css) */
function padsToggle(key) {
  const b = btn(openPads.has(key) ? 'Replier' : 'Jouer', { class: 'btn tel-seul pads-toggle', 'aria-expanded': String(openPads.has(key)), onclick: () => {
    const on = !openPads.has(key);
    if (on) openPads.add(key); else openPads.delete(key);
    b.textContent = on ? 'Replier' : 'Jouer';
    b.setAttribute('aria-expanded', String(on));
    b.closest('.kit').classList.toggle('open', on);
  } });
  return b;
}
let soundQuery = '';
const plainText = t => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const matches = s => !soundQuery || plainText(s.name + ' ' + (s.cat || '') + ' ' + (s.bank || '')).includes(plainText(soundQuery));
/* les lignes d'une banque ne sont construites qu'à son ouverture */
function renderBanks() {
  R.sonsBanks.textContent = '';
  for (const [bank, all] of soundGroups(userSounds)) {
    if (!bank) continue;
    const list = all.filter(matches);
    if (!list.length) continue;
    const content = h('div', { class: 'bank-body' });
    const fill = () => {
      content.textContent = '';
      content.append(h('div', { class: 'row' },
        btn('Créer un kit', { class: 'btn on mkkit', onclick: () => Zik.importUI.kitDialog(bank) }),
        btn('Renommer', { onclick: () => renameBank(bank) }),
        btn('Supprimer la banque', { onclick: () => removeBank(bank, all) })));
      const cats = new Map();
      for (const s of list) { const c = s.cat || ''; if (!cats.has(c)) cats.set(c, []); cats.get(c).push(s); }
      for (const [cat, sounds] of [...cats].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (cat) content.append(h('h4', { text: cat }));
        content.append(h('ul', { class: 'sounds' }, sounds.map(soundRow)));
      }
    };
    const box = h('details', { class: 'bank', 'data-bank': bank }, h('summary', null, h('strong', { text: bank }), h('span', { class: 'lbl', text: ' ' + list.length + ' son(s)' })), content);
    if (soundQuery || openBanks.has(bank)) { box.open = true; fill(); }
    box.addEventListener('toggle', () => {
      if (box.open) { openBanks.add(bank); if (!content.firstChild) fill(); } else openBanks.delete(bank);
    });
    R.sonsBanks.append(box);
  }
}
function renameBank(bank) {
  dialog('Renommer la banque', (body, d) => {
    const name = h('input', { class: 'field grow', id: 'bankname', value: bank, maxlength: 76, 'aria-label': 'Nom de la banque' });
    const go = async () => {
      let n = name.value.trim();
      if (!n || n === bank) return d.close();
      if (userSounds.some(s => s.bank === n)) return toast('Une banque porte déjà ce nom.');
      openBanks.add(n); d.close();
      try { await Zik.library.renameBank(bank, n); await refreshSounds(); } catch (e) { toast(e.message || 'Modification impossible.'); }
    };
    body.append(h('form', { class: 'row', onsubmit: e => { e.preventDefault(); go(); } }, name, h('button', { class: 'btn on', type: 'submit', text: 'Renommer' })));
  });
}
async function removeBank(bank, list) {
  if (!await confirmBox('Supprimer la banque « ' + bank + ' » (' + list.length + ' sons) ? Les pistes et les kits qui utilisent ces sons les perdront.', 'Supprimer')) return;
  const refs = new Set(list.map(s => 'user:' + s.id));
  try {
    await Zik.library.removeMany(list.map(s => s.id));
    if (VOICES.some(v => refs.has(P().voices[v].sample))) commit('Retirer des sons', p => { VOICES.forEach(v => { if (refs.has(p.voices[v].sample)) p.voices[v].sample = null; }); });
    await refreshSounds();
  } catch (e) { toast('Suppression impossible.'); }
}
async function removeDef(x, question) {
  if (!await confirmBox(question, 'Supprimer')) return;
  try { await Zik.banks.removeDef(x.id); await refreshSounds(); loadSounds(P()); }
  catch (e) { toast('Suppression impossible.'); }
}
function soundRow(s) {
  const update = meta => Zik.library.update(s.id, meta).then(refreshSounds).catch(e => toast(e.message || 'Modification impossible.'));
  const name = h('input', { class: 'field', value: s.name, 'aria-label': 'Nom du son', maxlength: 80, onchange: () => update({ name: name.value.trim() || s.name }) });
  const kind = h('select', { class: 'select', 'aria-label': 'Type', onchange: () => update({ kind: kind.value }) }, opt('hit', 'Coup'), opt('loop', 'Boucle'), opt('tone', 'Note'));
  kind.value = s.kind || 'hit';
  const root = h('select', { class: 'select', 'aria-label': 'Note d\u2019origine', onchange: () => update({ root: +root.value }) });
  for (let m = 24; m <= 96; m++) root.append(opt(m, noteName(m)));
  root.value = s.root == null ? 60 : s.root;
  const assign = h('select', { class: 'select', 'aria-label': 'Utiliser ce son sur', onchange: () => {
    const to = assign.value; if (!to) return;
    const track = TRACKS.includes(to);
    commit('Utiliser un son', p => { if (track) p.sound[to] = 'user:' + s.id; else p.voices[to].sample = 'user:' + s.id; });
    loadSounds(P()); assign.value = '';
    toast('« ' + s.name + ' » utilisé sur ' + (track ? TNAME[to] : VNAME[to]) + '.');
  } }, opt('', 'Utiliser sur…'), h('optgroup', { label: 'Batterie' }, VOICES.map(v => opt(v, VNAME[v]))), h('optgroup', { label: 'Pistes' }, TRACKS.map(t => opt(t, TNAME[t]))));
  return h('li', { 'data-sound': s.id }, btn('Écouter', { onclick: () => auditionRef('user:' + s.id) }), name,
    h('span', { class: 'lbl mono', text: s.dur ? s.dur.toFixed(2) + ' s' : '' }), kind, root, assign,
    s.kind === 'loop' && s.bpm && Zik.stretch && btn('Adapter au tempo', { title: 'Copie au tempo du projet, hauteur inchangée', onclick: async () => {
      try { const m = await fitLoop(s); await refreshSounds(); toast('« ' + m.name + ' » ajouté à vos sons.'); }
      catch (e) { toast(e.message || 'Calage impossible.'); }
    } }),
    btn('Supprimer', { onclick: async () => {
      if (!await confirmBox('Supprimer « ' + s.name + ' » de vos sons ? Les pistes qui l\u2019utilisent deviendront muettes ou reviendront au kit.', 'Supprimer')) return;
      try {
        await Zik.library.remove(s.id);
        const ref = 'user:' + s.id;
        if (VOICES.some(v => P().voices[v].sample === ref)) commit('Retirer un son', p => { VOICES.forEach(v => { if (p.voices[v].sample === ref) p.voices[v].sample = null; }); });
        await refreshSounds();
      } catch (e) { toast('Suppression impossible.'); }
    } }));
}
async function importSounds(files) {
  let n = 0;
  for (const f of files) {
    if (/\.zikpack$/i.test(f.name)) { try { await Zik.library.importPack(f); n++; } catch (e) { toast(e.message || 'Paquet illisible.'); } }
    else if (await addSound(f)) n++;
  }
  await refreshSounds();
  if (n) toast(n + ' fichier(s) importé(s).');
}
function buildSons(root) {
  sonsEl = root;
  R.sonsKits = h('div', { class: 'view' });
  R.sonsInst = h('div', { class: 'inst-grid' });
  R.sonsOwn = h('ul', { class: 'sounds' });
  R.sonsBanks = h('div', { id: 'banks' });
  const search = h('input', { class: 'field', type: 'search', id: 'soundsearch', placeholder: 'Chercher dans mes sons', 'aria-label': 'Chercher dans mes sons',
    oninput: () => { soundQuery = search.value.trim(); renderSons(true); } });
  const file = h('input', { type: 'file', id: 'soundfiles', multiple: true, accept: 'audio/*', hidden: true, onchange: () => { importSounds(Array.from(file.files)); file.value = ''; } });
  const pack = h('input', { type: 'file', accept: '.zikpack', hidden: true, onchange: () => { importSounds(Array.from(pack.files)); pack.value = ''; } });
  const zone = h('div', { class: 'dropzone' }, h('p', { text: Zik.touch() ? 'Ajoutez vos fichiers audio, un .zip ou une SoundFont .sf2 (30 Mo au plus par son).' : 'Déposez ici vos fichiers audio, un dossier, un .zip ou une SoundFont .sf2 (30 Mo au plus par son).' }),
    btn('Choisir des fichiers', { class: 'btn zone-pick', onclick: () => file.click() }), file);
  zone.addEventListener('dragover', e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); zone.classList.add('drop'); } });
  zone.addEventListener('dragleave', e => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('drop'); });
  zone.addEventListener('drop', e => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault(); zone.classList.remove('drop');
    Zik.banks.fromDrop(e.dataTransfer).then(list => Zik.importUI.receive(list)).catch(err => toast(err.message || 'Dossier illisible.'));
  });
  root.append(h('div', { class: 'row sons-import' }, btn('Importer des sons', { class: 'btn on', id: 'sonsimport', onclick: () => Zik.importUI.open() }),
      h('span', { class: 'lbl', text: 'Fichiers, dossier, .zip, SoundFont .sf2 ou paquet.' })),
    h('h2', { text: 'Kits de batterie' }), h('p', { class: 'lbl', text: 'Frappez plus haut sur un pad pour jouer plus fort.' }), R.sonsKits,
    h('h2', { text: 'Instruments' }), R.sonsInst,
    h('section', { class: 'panel view', id: 'mysounds' }, h('h2', { text: 'Mes sons' }),
      Zik.library ? [zone, search, R.sonsOwn, R.sonsBanks, h('div', { class: 'row' },
        btn('Exporter un paquet', { onclick: async () => {
          if (!userSounds.length) return toast('Aucun son à exporter.');
          try { toast(await save('mes-sons.zikpack', await Zik.library.exportPack(userSounds.map(s => s.id)))); } catch (e) { toast(e.message || 'Export impossible.'); }
        } }),
        btn('Importer un paquet', { onclick: () => pack.click() }), pack)]
        : h('p', { text: 'La bibliothèque de sons est indisponible.' })));
}

/* ---------- Onglets ---------- */
const app = {
  get engine() { return engine; }, history, ensureAudio, resetAudio,
  /* programme Windows : son écran remplace certains cadres de la Groovebox */
  cadres: blocks => { if (R.frames) { Object.assign(R.frames, blocks); applyLayout(); } },
  /* programme de bureau : la piste de synthé qu'un clavier réglé sur « want » jouerait sur ce canal, sinon null
     (piste muette : la page la joue elle-même, par sa préécoute) */
  midiSynth: (ch, want) => {
    const to = midiTarget(ch, want);
    if (to === 'drums' || to === 'slices') return null;
    const t = midiTrack(to);
    const vst = engine && engine.ctx && engine.ctx.instrument && engine.ctx.instrument(t);
    if (!vst && trackOff(P(), t)) return null;
    return !vst && /^(smp|user|mod):/.test(String(P().sound[t])) ? null : t;
  }, toast, confirm: confirmBox, goTo, save,
  // un onglet a lancé ou arrêté le moteur lui-même : le bouton Lecture et le vumètre suivent
  transport: () => { renderTransport(); if (playing()) startLoop(); },
  resample: slot => resampleDialog(slot), renderLoop: resample, importSounds: () => Zik.importUI.open(), trackOff: t => trackOff(P(), t),
  /* le programme Windows (natif/zik/web/pont.js) lit et écrit les fichiers lui-même avec ceci */
  files: {
    project: projectFile,
    name: () => fileName('x').slice(0, -2),
    open: async text => replaceProject(await importProject(text), 'Ouvrir un fichier')
  }
};
if (Zik.perf) Zik.perf.setup({ h, btn, engine: () => engine, restart: () => resetAudio() });
/* Sauvegarde complète : après une restauration, ce qui peut suivre tout de suite le fait (le reste au rechargement). */
if (Zik.backup) Zik.backup.setup({
  h, btn, dialog, toast, save, current: () => P(),
  apply(s) {
    applyTheme();
    if (s['zik.cadres']) applyLayout();
    if (s['zik.qualite'] && Zik.perf) Zik.perf.apply();
    if (s['zik.avance']) setAdvanced(s['zik.avance'] === '1', false);
    try {
      if (s['zik.metro']) { Object.assign(metro, JSON.parse(s['zik.metro'])); applyMetro(); }
      if (s['zik.ui']) {                                 // sinon le prochain saveUi écraserait les valeurs restaurées
        const v = JSON.parse(s['zik.ui']);
        for (const k of ['view', 'follow', 'mode', 'track', 'chromatic', 'loops', 'kbps']) if (v[k] != null) ui[k] = v[k];
        render();
      }
    } catch (e) { console.warn(e); }
  },
  async open(id, name) {
    if (await openSavedProject(id, name)) $$('dialog[open]').forEach(d => d.close());
  }
});
Zik.importUI.setup({
  h, btn, opt, dialog, toast, refresh: refreshSounds, kits: () => manifest.kits, currentKit: () => P().kit, voiceName: v => VNAME[v], audition: auditionRef,
  useKit
});
$('#importbtn').addEventListener('click', () => Zik.importUI.open());
const tabs = [
  { id: 'groovebox', name: 'Groovebox', mount: el => buildGroovebox(el), show() { renderGroovebox(); scrollRoll(); } },
  { id: 'sons', name: 'Sons', mount: el => buildSons(el), show() { manifestReady.then(() => renderSons()); refreshSounds(); renderSons(); },
    hide() { if (auditionKit) { stop(); push(P()); } } },
  ...(Zik.tabs || [])
];
/* La partition se range juste après la groovebox. */
const score = tabs.findIndex(t => t.id === 'partition');
if (score > 1) tabs.splice(1, 0, ...tabs.splice(score, 1));
for (const t of tabs) {
  t.button = h('button', { type: 'button', class: 'tab', role: 'tab', id: 'tabbtn-' + t.id, 'data-tab': t.id, 'aria-selected': 'false', text: t.name, onclick: () => {
    goTo(t.id);
  } });
  $('#tablist').append(t.button);
  if (t.id === 'groovebox') { t.button.setAttribute('aria-controls', 'gviews'); $('#tablist').append(gvBox); markGView(); }
  t.el = h('div', { class: 'view', id: 'view-' + t.id, role: 'tabpanel', 'aria-labelledby': 'tabbtn-' + t.id, hidden: true });
  $('#main').append(t.el);
}
function goTo(id) {
  const next = tabs.find(t => t.id === id);
  if (!next || (id === 'code' && !advanced)) return;
  const prev = tabs.find(t => t.id === ui.tab);
  try { if (prev && prev !== next && prev.mounted && prev.hide) prev.hide(); } catch (e) { console.warn(e); }
  if (prev && prev !== next) { priseKeep(); endHeldNotes(); releaseHolds(); }
  ui.tab = id;
  if (prev && prev !== next) window.scrollTo(0, 0);
  gvBox.hidden = id !== 'groovebox';
  for (const t of tabs) { t.el.hidden = t !== next; t.button.setAttribute('aria-selected', t === next ? 'true' : 'false'); }
  try {
    if (!next.mounted) { next.mounted = true; next.mount(next.el, app); }
    if (next.show) next.show();
  } catch (e) {
    console.warn(e);
    next.el.append(h('p', { class: 'panel', text: 'Cet outil n\u2019a pas pu s\u2019ouvrir. Les autres restent utilisables.' }));
  }
}

/* ---------- Mode avancé ---------- */
/* Ne fait que montrer ou cacher l'onglet Code et la vue Câbles (style.css) : le projet et le son ne changent pas. */
let advanced = store.get('zik.avance') === '1';
function setAdvanced(on, keep) {
  advanced = !!on;
  if (keep !== false) store.set('zik.avance', advanced ? '1' : '0');
  document.documentElement.classList.toggle('avance', advanced);
  $('#advanced').setAttribute('aria-checked', String(advanced));
  if (!advanced && ui.tab === 'code') goTo('groovebox');
  window.dispatchEvent(new Event('zik:avance'));
  strudelNote();
}
async function toggleAdvanced() {
  if (advanced) return setAdvanced(false);
  if (await confirmBox('Le mode avancé ajoute l\u2019onglet Code, pour écrire la musique en texte (langage Zik ou Strudel), et la vue Câbles du synthé, pour brancher les modules à la main. Votre morceau ne change pas, et vous pouvez refermer tout ça quand vous voulez.', 'Activer')) setAdvanced(true);
}
/* En mode simple, un code Strudel appliqué continue de jouer : on dit d'où vient le son et on permet de le couper. */
function strudelNote() {
  let bar = $('#strudelnote');
  const s = Zik.strudel;
  if (advanced || !s || !s.active || s.engine !== engine) { if (bar) bar.remove(); return; }
  if (!bar) {
    bar = h('div', { class: 'banner', id: 'strudelnote', role: 'status' }, h('p'),
      btn('Couper Strudel', { id: 'strudeloff', class: 'btn on', onclick: () => Zik.strudel.stop() }),
      btn('Voir le code', { id: 'strudelsee', onclick: async () => { await toggleAdvanced(); if (advanced) goTo('code'); } }));
    $('#main').prepend(bar);
  }
  bar.firstChild.textContent = 'Du code Strudel appliqué joue avec ce morceau' + (s.solo ? ', et la groovebox est coupée tant qu\u2019il joue' : '') +
    '. Il est repris dans le WAV et le MP3, pas dans les pistes séparées ni le MIDI.';
}

/* ---------- Menu du nom du morceau ---------- */
async function saveProjectAs(raw) {
  const n = raw.trim();
  if (!n) { toast('Donnez un nom au projet.'); return false; }
  if (S.listSaved().some(x => x.name === n) && !await confirmBox('Remplacer le projet « ' + n + ' » ?', 'Remplacer')) return false;
  commit('Nommer le projet', p => { p.name = n; });
  try { S.saveAs(n, P()); toast('Projet « ' + n + ' » rangé dans ce navigateur.'); }
  catch (e) { toast((e && e.message) || 'Enregistrement impossible : enregistrez le morceau sur l\u2019ordinateur (Ctrl+S).'); return false; }
  return true;
}
/* Avant de remplacer le travail en cours : le ranger dans les projets s'il n'y est pas déjà.
   Renvoie false si l'on renonce ; sinon '' ou le nom sous lequel il a été rangé. */
async function secureWork() {
  if (isFresh(P())) return '';
  const now = S.serialize(S.normalize(P()));
  try {
    if (S.listSaved().some(x => { try { return S.serialize(S.openSaved(x.id)) === now; } catch (e) { return false; } })) return '';
    return keepWork('avant de changer de projet');
  } catch (e) {
    return await confirmBox('Votre travail actuel ne peut pas être conservé. ' + e.message +
      ' Continuer quand même ? Le bouton Annuler ne le rétablira que tant que la page reste ouverte.', 'Continuer quand même') ? '' : false;
  }
}
/* Tout remplacement de projet passe par ici : false si l'on renonce, sinon la mention du rangement. */
async function switchProject(p, label) {
  const kept = await secureWork();
  if (kept === false) return false;
  replaceProject(p, label);
  return { note: kept ? ' Le précédent est rangé sous « ' + kept + ' ».' : '' };
}
/* « Nouveau morceau » : un nom, puis une page blanche ou une boucle dans un style. Null si l'on renonce. */
function askNew() {
  return new Promise(resolve => {
    let out = null;
    const d = dialog('Nouveau morceau', (body, dlg) => {
      dlg.id = 'newdlg';
      const name = nameField();
      const style = h('select', { class: 'select', id: 'newstyle', 'aria-label': 'Style', onchange: () => { styled.checked = true; } });
      for (const s of G.STYLES) style.append(opt(s.id, s.name));
      style.value = R.style.value;
      const radio = (id, on) => h('input', { type: 'radio', name: 'newkind', id, checked: on });
      const empty = radio('newempty', true), styled = radio('newstyled', false);
      const ok = () => { out = { name: name.value.trim() || 'Sans titre', style: styled.checked ? style.value : null }; dlg.close(); };
      name.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
      body.append(nameRow(name),
        h('label', { class: 'check' }, empty, 'Vide : rien sur les grilles'),
        h('div', { class: 'row' }, h('label', { class: 'check' }, styled, 'Dans un style'), style),
        h('p', { class: 'lbl', text: 'Votre travail actuel est d\u2019abord rangé dans ce navigateur (nom du morceau, Ouvrir).' }),
        h('div', { class: 'row' }, btn('Créer le morceau', { id: 'newok', class: 'btn accent', onclick: ok }), btn('Annuler', { onclick: () => dlg.close() })));
      dlg.querySelector('.dlg-head .btn').remove();
      dlg.classList.add('confirm');
      setTimeout(() => { name.focus(); name.select(); }, 0);
    });
    d.addEventListener('close', () => resolve(out));
  });
}
async function newProject() {
  const c = await askNew();
  if (!c) return false;
  let next = S.blank();
  if (c.style) {
    next = clone(G.generate(next, { style: c.style, seed: Math.floor(Math.random() * 2 ** 31), newStyle: true }));
    next.style = c.style;
  }
  next.name = c.name;
  const done = await switchProject(next, 'Nouveau projet');
  if (done && done.note) toast('Nouveau morceau.' + done.note);
  return !!done;
}
async function openSavedProject(id, name) {
  let next;
  try { next = S.openSaved(id); } catch (e) { toast(e.message || 'Projet illisible.'); return false; }
  const done = await switchProject(next, 'Ouvrir un projet');
  if (done) toast('Projet « ' + name + ' » ouvert.' + done.note);
  return !!done;
}
function openDialog() {
  dialog('Ouvrir un morceau', (body, d) => {
    const list = h('ul', { class: 'list', id: 'openlist' });
    const fill = () => {
      list.textContent = '';
      for (const item of S.listSaved()) list.append(h('li', null, h('span', { text: item.name }),
        h('span', { class: 'lbl', text: item.date ? new Date(item.date).toLocaleDateString('fr-FR') : '' }),
        btn('Ouvrir', { onclick: async () => { if (await openSavedProject(item.id, item.name)) d.close(); } }),
        btn('Supprimer', { 'aria-label': 'Supprimer : ' + item.name, onclick: async () => { if (!await confirmBox('Supprimer le projet « ' + item.name + ' » ?', 'Supprimer')) return; S.removeSaved(item.id); fill(); } })));
      if (!list.children.length) list.append(h('li', { text: 'Aucun morceau rangé dans ce navigateur.' }));
    };
    fill();
    const read = async (file, handle) => { if (await openFile(file, handle) && d.open) d.close(); };
    const input = h('input', { type: 'file', id: 'openfile', accept: '.zik,.json,application/json', hidden: true, onchange: () => {
      const f = input.files[0]; input.value = ''; if (f) read(f);
    } });
    const pick = async () => {
      if (desktop('ouvrir')) { d.close(); desktop('ouvrir').click(); return; }
      if (!canPick('showOpenFilePicker')) { input.click(); return; }
      try { const [handle] = await window.showOpenFilePicker({ types: FILE_TYPES }); await read(await handle.getFile(), handle); }
      catch (e) { if (!e || e.name !== 'AbortError') { console.warn(e); input.click(); } }
    };
    body.append(h('section', null, h('h3', { text: 'Sur l\u2019ordinateur' }), h('div', { class: 'row' }, btn('Choisir un fichier…', { id: 'openpick', onclick: pick }), input)),
      h('section', null, h('h3', { text: 'Dans ce navigateur' }), list));
  });
}
function saveAsDialog() {
  dialog('Ranger dans ce navigateur', (body, d) => {
    const input = h('input', { class: 'field', id: 'saveasname', maxlength: 60, value: P().name || '', 'aria-label': 'Nom sous lequel ranger' });
    const ok = async () => { if (await saveProjectAs(input.value)) d.close(); };
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    body.append(input, h('div', { class: 'row' }, btn('Ranger', { class: 'btn accent', id: 'saveasok', onclick: ok })));
  });
}
/* Cliquer le nom ouvre la liste, et le champ garde le curseur : taper renomme tout de suite. */
async function importMidi(file) {
  let got;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('Fichier MIDI trop gros (2 Mo au plus).');
    got = Zik.midiImport.toProject(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (e) { console.warn(e); toast(e.message || 'Ce fichier n\u2019est pas un MIDI lisible.'); return; }
  const done = await switchProject(got.project, 'Ouvrir un fichier');
  if (done) toast('« ' + got.project.name + ' » importé, avec les sons par défaut.' + (got.notes.length ? ' ' + got.notes.join(' ') : '') + done.note);
}
const midiFile = h('input', { type: 'file', id: 'midifile', accept: '.mid,.midi,audio/midi', hidden: true, onchange: () => { const f = midiFile.files[0]; midiFile.value = ''; if (f) importMidi(f); } });
function buildNameMenu() {
  const input = $('#pname'), more = $('#pmore'), wrap = input.parentElement;
  const box = h('div', { class: 'popbox', id: 'namemenu' },
    btn('Nouveau morceau\u2026', { id: 'nm-new', onclick: newProject }),
    btn('Ouvrir…', { id: 'nm-open', onclick: openDialog }),
    btn('Importer un MIDI\u2026', { id: 'nm-midi', title: 'Un fichier .mid devient un nouveau morceau', onclick: () => midiFile.click() }), midiFile,
    btn('Enregistrer sur l\u2019ordinateur', { id: 'nm-disk', title: 'Ctrl + S', onclick: () => saveToDisk({ as: false }) }),
    btn('Enregistrer sous\u2026', { id: 'nm-saveas', title: 'Dans un autre fichier (Ctrl + Maj + S)', onclick: () => saveToDisk({ as: true }) }),
    btn('Ranger dans ce navigateur\u2026', { id: 'nm-save', onclick: saveAsDialog }),
    btn('Renommer', { id: 'nm-rename', onclick: () => setTimeout(() => { input.focus(); input.select(); }, 0) }),
    h('p', { class: 'popnote', text: 'Votre travail est gardé automatiquement dans ce navigateur.' }),
    h('p', { class: 'popnote', id: 'nm-file', role: 'status' }));
  wrap.append(box);
  paintFile();
  const set = popMenu(wrap, [more, input], box);
  more.addEventListener('click', () => { paintFile(); set(box.hidden); });
  input.addEventListener('click', () => { paintFile(); set(true); });
  input.addEventListener('input', () => set(false));
  input.addEventListener('keydown', e => { if (e.key === 'Enter') set(false); else if (e.key === 'ArrowDown') { e.preventDefault(); set(true); box.querySelector('button').focus(); } });
}

/* ---------- Réglages, projets, aide ---------- */
const SKINS = [['acier', 'Acier'], ['nuit', 'Nuit bleue'], ['sable', 'Sable'], ['foret', 'Forêt'], ['craie', 'Craie, contraste fort']];
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
/* les dessins sur canevas relisent les variables CSS après chaque changement */
function applyTheme() {
  const root = document.documentElement, t = store.get('zik.theme'), s = store.get('zik.skin');
  if (t === 'light' || t === 'dark') root.dataset.theme = t; else delete root.dataset.theme;
  if (s !== 'acier' && SKINS.some(x => x[0] === s)) root.dataset.skin = s; else delete root.dataset.skin;
  root.dataset.shade = t === 'light' || t === 'dark' ? t : darkQuery.matches ? 'dark' : 'light';
  if (engine && audioReady) drawMeter(); else paintMeter(null);
}
applyTheme();
darkQuery.addEventListener('change', applyTheme);
function replaceProject(p, label) {
  stop();
  loopRange = null; if (engine) engine.loopRange = null;
  ui.slot = 0; ui.bar = 0; ui.sel = null; ui.multi = null; ui.box = null; ui.solo = null; ui.style = null;
  commit(label, d => { for (const k of Object.keys(d)) delete d[k]; Object.assign(d, clone(p)); }, { raw: true });
  loadSounds(P());
}
function creditSections() {
  const credits = h('ul', { class: 'list', id: 'credits' });
  const fillCredits = () => {
    credits.textContent = '';
    const seen = new Set();
    for (const x of [...manifest.kits, ...manifest.instruments]) {
      const by = /CC[ -]BY/i.test(x.license || '');
      const from = x.source || 'source non précisée', lic = x.license || 'licence non précisée';
      credits.append(h('li', null, h('span', { text: x.name + ' : ' + from + (from.includes(lic) ? '' : ' (' + lic + ')') })));
      if (by) seen.add((x.source || x.name) + ', licence ' + x.license);
    }
    if (seen.size) credits.prepend(h('li', null, h('span', { text: 'Attribution requise : ' + Array.from(seen).join(' ; ') + '.' })));
    if (!credits.children.length) credits.append(h('li', { text: 'Crédits indisponibles : les sons ne sont pas encore installés.' }));
  };
  fillCredits(); manifestReady.then(fillCredits);
  const ext = (href, text) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', text });
  return [
    h('section', null, h('h3', { text: 'Crédits des sons' }), credits),
    ...(Zik.visu ? Zik.visu.credits(h, ext) : []),
    h('section', null, h('h3', { text: 'Logiciels libres' }),
      h('p', null, 'Zik byMdS est sous licence AGPL 3.0. Son code source est public : ', ext('https://github.com/michelcarreras/zik', 'github.com/michelcarreras/zik'), '.'),
      h('p', null, 'Le langage Strudel et le moteur de son superdough (AGPL 3.0 ou ultérieure) sont l\u2019œuvre des contributeurs de Strudel : ',
        ext('https://codeberg.org/uzu/strudel', 'codeberg.org/uzu/strudel'), '. Son éditeur utilise CodeMirror (MIT, Marijn Haverbeke et contributeurs) : ',
        ext('https://codemirror.net', 'codemirror.net'), '.'),
      h('p', null, 'Export MP3 : lamejs, portage en JavaScript de LAME (LGPL 3.0), version entretenue @breezystack/lamejs : ',
        ext('https://github.com/shijinyu/lamejs', 'code source'), ', ', ext('https://lame.sourceforge.net', 'lame.sourceforge.net'), ', ', ext('vendor/lamejs/LICENSE.txt', 'texte de la licence'), '.'),
      h('p', { class: 'lbl', text: 'Aussi : VexFlow (MIT), police Bravura (SIL OFL), acorn, tonal, fraction.js et nanostores (MIT), chord-voicings (ISC).' }),
      h('p', { class: 'lbl' }, 'Polices Inter et Inter Tight, des auteurs du projet Inter (SIL OFL 1.1) : ', ext('fonts/LICENSE.txt', 'texte de la licence'), '.'))
  ];
}
function creditsPanel() { dialog('Crédits', body => body.append(...creditSections())); }
/* La liste « Ordre des cadres » : glisser à la souris, ou Monter et Descendre (clavier, doigt). */
function framesEditor() {
  const list = h('ul', { class: 'list', id: 'cadres' });
  const ids = () => Array.from(list.children, li => li.dataset.cadre);
  const changed = (order, off) => { saveLayout(order, off); if (R.built) { render(); renderRoll(true); if (shownIn('melodie')) scrollRoll(); } };
  const move = (id, d) => {
    const { order, off } = layout(), i = order.indexOf(id);
    order.splice(i, 1); order.splice(i + d, 0, id);
    changed(order, off); fill();
    const b = list.querySelector('[data-cadre="' + id + '"] [data-move="' + d + '"]');
    (b.disabled ? list.querySelector('[data-cadre="' + id + '"] [data-move="' + -d + '"]') : b).focus();
  };
  const drag = (li, e) => {
    if (e.pointerType === 'touch' || e.button !== 0 || e.target.closest('button,input')) return;
    e.preventDefault();
    const over = ev => {
      const next = Array.from(list.children).find(x => { if (x === li) return false; const r = x.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
      if (next !== li.nextElementSibling) list.insertBefore(li, next || null);
    };
    const end = () => {
      window.removeEventListener('pointermove', over); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
      li.classList.remove('drag');
      changed(ids(), layout().off); fill();
    };
    li.classList.add('drag');
    window.addEventListener('pointermove', over); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  };
  const fill = () => {
    const { order, off } = layout();
    list.textContent = '';
    order.forEach((id, i) => {
      const name = FRAMES.find(f => f[0] === id)[1];
      const box = h('input', { type: 'checkbox', checked: !off.includes(id), 'aria-label': 'Afficher : ' + name, onchange: () => {
        const now = layout();
        changed(now.order, box.checked ? now.off.filter(x => x !== id) : now.off.concat(id));
      } });
      const li = h('li', { 'data-cadre': id }, h('label', { class: 'check' }, box), h('span', { class: 'cadre-name', text: name }),
        btn('Monter', { 'data-move': '-1', 'aria-label': 'Monter : ' + name, disabled: i === 0, onclick: () => move(id, -1) }),
        btn('Descendre', { 'data-move': '1', 'aria-label': 'Descendre : ' + name, disabled: i === order.length - 1, onclick: () => move(id, 1) }));
      li.addEventListener('pointerdown', e => drag(li, e));
      list.append(li);
    });
  };
  fill();
  return h('section', { id: 'layout' }, h('h3', { text: 'Ordre des cadres' }),
    h('p', { class: 'lbl', text: 'Ceux de la Groovebox. La barre Motif reste en haut. Décochez un cadre pour le masquer.' }), list,
    h('div', { class: 'row' }, btn('Remettre par défaut', { id: 'defaultlayout', title: 'Ordre et cadres de départ, panneaux réduits rouverts',
      onclick: () => { resetLayout(); fill(); toast('Disposition par défaut rétablie.'); } })));
}
const SETTABS = [['sauvegarde', 'Sauvegarde'], ['son', 'Son et MIDI'], ['apparence', 'Apparence'], ['apropos', 'À propos']];
function settingsPanel() {
  dialog('Réglages', (body, d) => {
    const theme = h('select', { class: 'select', id: 'theme', onchange: () => { store.set('zik.theme', theme.value); applyTheme(); } },
      opt('auto', 'Comme l\u2019appareil'), opt('light', 'Clair'), opt('dark', 'Sombre'));
    theme.value = store.get('zik.theme') || 'auto';
    const skins = h('div', { class: 'skins', role: 'group', 'aria-label': 'Thème de couleur' });
    const current = () => document.documentElement.dataset.skin || 'acier';
    const mark = () => $$('.skin', skins).forEach(b => pressed(b, b.dataset.skinChoice === current()));
    for (const [id, name] of SKINS) skins.append(h('button', { type: 'button', class: 'btn skin', 'data-skin-choice': id,
      onclick: () => { store.set('zik.skin', id); applyTheme(); mark(); } },
    h('span', { class: 'swatch', 'data-skin': id, 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), name));
    mark();
    const ctx = engine && (engine.ctx || engine.context);
    const latency = ctx && audioReady ? 'Latence annoncée par le navigateur : ' + Math.round(((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) * 1000) + ' ms, à ' + (ctx.sampleRate / 1000) + ' kHz.'
      : 'La latence s\u2019affiche après le premier son. Un casque Bluetooth ajoute souvent un retard sensible.';
    const bak = h('input', { type: 'file', id: 'restorefile', accept: '.zip,application/zip', hidden: true, onchange: () => {
      const f = bak.files[0]; bak.value = ''; if (!f) return;
      d.close(); Zik.backup.restoreFile(f);
    } });
    const pages = {
      sauvegarde: [
        Zik.backup && h('section', { id: 'backup' }, h('h3', { text: 'Sauvegarde complète' }),
          h('div', { class: 'row' }, btn('Tout sauvegarder', { id: 'backupall', onclick: () => { d.close(); Zik.backup.saveAll(); } }),
            btn('Tout restaurer', { id: 'restoreall', onclick: () => bak.click() }), bak),
          h('p', { class: 'lbl', text: 'Un fichier .zip avec vos projets, vos sons, vos kits et vos réglages, pour les retrouver sur un autre ordinateur. Restaurer ajoute sans rien écraser.' })),
        h('section', null, h('h3', { text: 'Morceaux' }),
          h('p', { class: 'lbl', text: 'Nouveau, ouvrir, supprimer, enregistrer : par le nom du morceau, ' + (Zik.phone && Zik.phone() ? 'dans le menu.' : 'en haut.') }))],
      son: [
        h('section', null, h('h3', { text: 'Audio' }), h('p', { text: latency }),
          h('div', { class: 'row' }, btn('Relancer l\u2019audio', { onclick: () => { d.close(); resetAudio(); } }))),
        Zik.perf && Zik.perf.panel(),
        Zik.midi && Zik.midi.panel(() => d.close())],
      apparence: [
        h('section', { id: 'appearance' }, h('h3', { text: 'Couleurs' }), h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'theme', text: 'Clair ou sombre' }), theme), skins),
        framesEditor()],
      apropos: [
        h('section', null, h('h3', { text: 'Aide' }), h('div', { class: 'row' }, btn('Aide et raccourcis', { onclick: () => { d.close(); helpPanel(); } }))),
        ...creditSections()]
    };
    const bar = h('div', { class: 'set-tabs', role: 'tablist', 'aria-label': 'Rubriques des réglages' });
    const show = id => {
      for (const [k] of SETTABS) {
        const t = bar.querySelector('#set-tab-' + k);
        t.setAttribute('aria-selected', String(k === id));
        t.tabIndex = k === id ? 0 : -1;
        body.querySelector('#set-' + k).hidden = k !== id;
      }
      store.set('zik.reglages', id);
    };
    for (const [id, name] of SETTABS) bar.append(btn(name, { class: 'set-tab', role: 'tab', id: 'set-tab-' + id, 'aria-controls': 'set-' + id, onclick: () => show(id) }));
    bar.addEventListener('keydown', e => {
      const n = SETTABS.length, i = SETTABS.findIndex(t => 'set-tab-' + t[0] === e.target.id);
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1 + n, Home: 0, End: n - 1 }[e.key];
      if (i < 0 || to === undefined) return;
      e.preventDefault();
      const id = SETTABS[to % n][0];
      show(id); bar.querySelector('#set-tab-' + id).focus();
    });
    body.append(bar, ...SETTABS.map(([id]) => h('div', { class: 'set-page', role: 'tabpanel', id: 'set-' + id, 'aria-labelledby': 'set-tab-' + id }, pages[id].filter(Boolean))));
    const last = store.get('zik.reglages');
    show(SETTABS.some(t => t[0] === last) ? last : 'sauvegarde');
  });
}
/* ---------- Aide ---------- */
const firstSteps = () => [
  h('p', null, h('strong', { text: 'Pour commencer : ' }), Zik.phone && Zik.phone() ? 'choisissez Style pour obtenir une boucle, puis appuyez sur le bouton de lecture en bas à droite. Dans Batterie, touchez les cases pour ajouter ou enlever des coups.' : 'appuyez sur Lecture (ou Espace), puis cliquez les cases de la grille pour ajouter ou enlever des coups.'),
  h('p', null, h('strong', { text: 'Motif' }), ' : une boucle de 1, 2 ou 4 mesures (A à P). ', h('strong', { text: 'Morceau' }), ' : les motifs mis bout à bout.'),
  h('p', null, h('strong', { text: 'Swing' }), ' : retarde un coup sur deux, pour balancer. ', h('strong', { text: 'Bloquer' }), ' : garde une partie telle quelle quand vous relancez.'),
  h('p', null, h('strong', { text: 'Créer' }), ' (barre Motif, à côté du style) : réécrit le motif affiché (parties non bloquées), sans toucher au tempo, à la tonalité, aux sons ni au morceau ; sur un projet neuf ou vide, installe le style en entier. ', h('strong', { text: 'Nouveau morceau dans ce style' }), ' (▾) : remplace tout, après avoir rangé votre travail dans les projets.'),
  h('p', null, h('strong', { text: 'Bloquer' }), ' et ', h('strong', { text: 'Relancer' }), ' : au-dessus de la batterie pour le kick et les autres percussions, dans les notes pour la basse, les accords et la mélodie. ', h('strong', { text: 'Kit' }), ' : au-dessus de la batterie.'),
  h('p', null, h('strong', { text: 'Longueur' }), ' : la durée du motif. ', h('strong', { text: 'Voir' }), ' : les mesures affichées dans la grille. ', h('strong', { text: 'Écouter' }), ', en haut : le motif affiché ou le morceau entier.'),
  h('p', null, Zik.touch() ? 'En touchant le ' : 'Un clic sur le ', h('strong', { text: 'nom du morceau' }), Zik.phone && Zik.phone() ? ' (dans le menu) : nouveau,' : ' : nouveau, ouvrir, enregistrer, renommer. Votre travail est gardé automatiquement dans ce navigateur. ', h('strong', { text: 'Enregistrer sur l\u2019ordinateur' }), Zik.phone && Zik.phone() ? ' : télécharge un fichier avec vos sons, à rouvrir par Ouvrir.' : ' : un fichier avec vos sons, où vous voulez (Ctrl+S le réécrit) ; Ouvrir le relit.'),
  h('p', null, h('strong', { text: 'Prise' }), ' (le rond rouge, à gauche des motifs A, B, C, D) : quatre temps de décompte avec le métronome, puis tout ce que vous jouez s\u2019écrit dans le motif, chacun dans sa partie : piano ' + (Zik.touch() ? 'à l\u2019écran' : 'à l\u2019écran, clavier de l\u2019ordinateur') + ', clavier MIDI, pads et noms des voix. Vous pouvez changer de piste ou passer de la batterie aux notes sans arrêter. La prise s\u2019arrête à la fin du motif, ou continue avec ', h('strong', { text: 'En boucle' }), ' (coché d\u2019avance depuis la batterie) jusqu\u2019au carré ou Stop, puis se rejoue. Choisissez alors le calage (au départ : double croche pour la batterie, croche pour les notes), au besoin ', h('strong', { text: 'Rester dans la gamme' }), ', puis ', h('strong', { text: 'Garder' }), ', ', h('strong', { text: 'Refaire' }), ' ou ', h('strong', { text: 'Annuler' }), '. Changer de motif, de morceau ou d\u2019onglet garde la prise ; le bouton Annuler d\u2019en haut la retire.'),
  h('p', null, h('strong', { text: 'Export' }), Zik.phone && Zik.phone() ? ' : dans le menu. WAV, MP3, MIDI, fichier du morceau ou pistes séparées.' : ' : en haut. WAV, MP3, MIDI, fichier du morceau ou pistes séparées.'),
  h('p', null, h('strong', { text: 'Partager' }), ' : un lien qui contient le morceau ; son contenu ne passe pas par le serveur.'),
  !(Zik.phone && Zik.phone()) && h('p', null, h('strong', { text: 'Groovebox' }), ' : ' + (Zik.touch() ? 'touchez' : 'cliquez') + ' une vue sous son onglet, à gauche, pour n\u2019afficher que le rythme, la mélodie, l\u2019arrangement ou le mixage. Dans la frise, ' + (Zik.touch() ? 'toucher deux fois' : 'un double-clic sur') + ' un bloc ouvre son motif dans Rythme.')
];
const SHORTCUTS = [
  ['Partout', [
    ['Espace', 'lecture ou arrêt'], ['Maj + Espace', 'prise : le rond rouge'], ['Ctrl ou Cmd + S', 'enregistrer sur l\u2019ordinateur (avec Maj : dans un autre fichier)'], ['Ctrl ou Cmd + Z', 'annuler'], ['Ctrl ou Cmd + Maj + Z, ou + Y', 'rétablir'], ['?', 'afficher cette aide'], ['Échap', 'fermer la fenêtre'],
    ['Flèches, Début, Fin, Page haut et bas', 'tourner le bouton rond sélectionné']
  ]],
  ['Groovebox', [
    ['Flèches', 'se déplacer dans la grille'], ['Entrée', 'allumer ou éteindre le pas'],
    ['Maj + clic, Maj + glisser, Maj + flèches', 'sélectionner un bloc de cases de la batterie'], ['Suppr', 'vider les cases sélectionnées'],
    ['Ctrl ou Cmd + C, X, V', 'copier, couper, coller les cases ou les notes'],
    ['Maj + glisser ou Maj + clic sur les notes', 'en choisir plusieurs (Ctrl ou Cmd + A : toutes)'], ['Flèches, Maj + haut ou bas', 'déplacer les notes choisies, d\u2019une octave avec Maj'], ['Échap', 'désélectionner'], ['Ctrl + molette sur la grille', 'afficher 1, 2 ou 4 mesures'], ['Ctrl + molette sur la frise', 'zoomer le morceau'], ['1 à 9, 0', 'force du coup survolé ou sélectionné, 0 l\u2019efface'],
    ['P, R, C', 'sur un coup : probabilité, répétition, condition'], ['P, C', 'sur une note : probabilité, condition (hors mode clavier)'],
    ['1 à 9', 'sur la ligne des tranches : choisir la tranche'], ['Suppr, double-clic, clic droit', 'effacer la note'],
    ['Mode clavier : rangées Q et Z', 'jouer la piste choisie'], ['Mode clavier : W et X', 'octave plus bas, plus haut'],
    ['V, B, N, virgule (maintenues)', 'En direct : Roll 1/8, Roll 1/16, Réverbe, Délai'],
    ['Point-virgule, deux-points, !, ù (maintenues)', 'En direct : Sans grave, Arrêt de bande, Hachoir, Écrasé']
  ]],
  ['Frise du morceau', [
    ['Flèches gauche et droite, Début, Fin', 'changer de bloc, avec Maj pour en prendre plusieurs'], ['Alt + flèches gauche et droite', 'déplacer les blocs'],
    ['Entrée, double-clic', 'ouvrir le motif du bloc dans la vue Rythme'], ['Ctrl ou Cmd + D', 'répéter les blocs'], ['Inser', 'insérer un bloc'], ['Suppr', 'retirer les blocs'],
    ['Sur les mesures : flèches, Page haut et bas', 'changer de mesure'], ['Sur un point de courbe : flèches, Suppr', 'le déplacer (Maj : plus finement), le retirer']
  ]],
  ['Partition', [
    ['C D E F G A B', 'écrire une note'], ['1 à 5', 'durée'], ['.', 'note pointée'], ['0 ou R', 'silence'], ['L', 'liaison'],
    ['Flèches gauche et droite', 'note précédente ou suivante'], ['Flèches haut et bas', 'monter ou descendre la note (Maj : d\u2019un demi-ton, Ctrl : d\u2019une octave)'],
    ['Suppr', 'effacer la note'], ['Échap', 'désélectionner']
  ]],
  ['Découpe', [
    ['1 à 4, A Z E R, Q S D F, W X C V', 'jouer les pads'], ['Sur l\u2019onde : flèches, Entrée', 'choisir une tranche, l\u2019écouter'],
    ['Sur l\u2019onde : + et -, Suppr', 'zoomer, retirer un repère']
  ]],
  ['Synthé', [['Rangées du bas et du haut (W et A)', 'jouer le synthé']]],
  ['Code et Strudel (mode Avancé)', [['Ctrl ou Cmd + Entrée', 'appliquer le code'], ['Ctrl ou Cmd + Espace', 'suggestions (onglet Code)']], 'adv-only']
];
function helpPanel() {
  const phone = Zik.phone && Zik.phone();
  dialog(phone ? 'Aide' : 'Aide et raccourcis clavier', (body, d) => {
    body.append(h('section', { id: 'helpsteps' }, h('h3', { text: 'Premiers pas' }), firstSteps(),
      Zik.pages && h('p', null, btn('Une remarque, un bug ?', { class: 'link', id: 'helpcontact', onclick: () => { d.close(); Zik.pages.contact(); } }))));
    if (!phone) body.append(h('section', { id: 'helpkeys' }, h('h3', { text: 'Raccourcis clavier' }),
      SHORTCUTS.map(([title, list, cls]) => h('div', { class: cls }, h('h4', { text: title }), h('ul', { class: 'list' },
        list.map(([k, v]) => h('li', null, h('strong', { text: k }), h('span', { text: v }))))))));
  });
}

/* ---------- Premiers pas, à la première visite ---------- */
let intro = null;
function showIntro() {
  if (intro) return;
  const close = () => { intro.remove(); intro = null; store.set('zik.help', 'vu'); };
  intro = h('section', { class: 'panel intro', id: 'intro', 'aria-label': 'Premiers pas' },
    h('p', { text: Zik.phone && Zik.phone()
      ? 'Lancez la lecture en bas à droite, puis touchez les cases de la batterie pour changer le rythme. Tout le reste est expliqué sous « ? », dans le menu.'
      : 'Appuyez sur Lecture (ou Espace), puis ' + (Zik.touch() ? 'touchez' : 'cliquez') + ' les cases pour changer le rythme. Tout le reste est expliqué sous « ? », en haut.' }),
    btn('Compris', { id: 'introclose', onclick: close }));
  $('#main').prepend(intro);
}
/* Deux onglets ont divergé : rien n'est écrasé tant que l'on n'a pas choisi. */
function conflictBanner() {
  if (!S.conflict) return;
  const run = fn => { try { fn(); } catch (e) { toast((e && e.message) || 'Enregistrement impossible : enregistrez le morceau sur l\u2019ordinateur (Ctrl+S).'); } };
  const bar = h('div', { class: 'banner', id: 'conflict', role: 'alert', hidden: true },
    h('p', { text: 'Ce morceau a changé dans un autre onglet. Rien n\u2019est écrasé : choisissez la version à garder. L\u2019autre sera rangée avec vos morceaux (nom du morceau, Ouvrir).' }),
    btn('Charger l\u2019autre version', { id: 'loadother', onclick: () => run(() => {
      const r = S.conflict.loadOther();
      replaceProject(r.project, 'Charger l\u2019autre version');
      toast('Autre version chargée. La vôtre est rangée sous « ' + r.copy + ' ».');
    }) }),
    btn('Garder celle-ci', { id: 'keepmine', class: 'btn on', onclick: () => run(() => {
      const name = S.conflict.keepMine();
      toast(name ? 'Version gardée. L\u2019autre est rangée sous « ' + name + ' ».' : 'Version gardée.');
    }) }));
  $('#main').prepend(bar);
  S.conflict.on(active => { bar.hidden = !active; });
}

/* ---------- Branchements ---------- */
NOTES.forEach((n, i) => $('#root').append(opt(i, n)));
for (const k in S.SCALES || SCALE_FR) $('#scale').append(opt(k, SCALE_FR[k] || k));
$('#metro').addEventListener('click', () => {
  if (prise && prise.click) { prise.click = false; applyMetro(); return; }   // coupé pour cette prise seulement
  setMetro({ on: !metro.on });
});
const metroBox = show => { $('#metrobox').hidden = !show; $('#metromore').setAttribute('aria-expanded', String(show)); };
$('#metromore').addEventListener('click', () => metroBox($('#metrobox').hidden));
document.addEventListener('pointerdown', e => { if (!e.target.closest('#metrobox,#metromore')) metroBox(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#metrobox').hidden) { metroBox(false); $('#metromore').focus(); } });
$('#metrovol').addEventListener('input', e => setMetro({ vol: +e.target.value }));
applyMetro();
$('#play').addEventListener('click', togglePlay);
$('#play2').addEventListener('click', togglePlay);
$$('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#pname').addEventListener('change', e => commit('Renommer', p => { p.name = e.target.value.trim() || 'Sans titre'; }));
$('#bpm').addEventListener('change', e => { const v = clamp(Math.round(+e.target.value) || P().bpm, 60, 180); e.target.value = v; commit('Tempo', p => { p.bpm = v; }); });
let taps = [];
$('#tap').addEventListener('click', () => {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now); taps = taps.slice(-5);
  if (taps.length < 2) return;
  const v = clamp(Math.round(60000 * (taps.length - 1) / (now - taps[0])), 60, 180);
  commit('Tempo', p => { p.bpm = v; });
  $('#bpm').value = v;
});
$('#swing').addEventListener('input', e => { preview(p => { p.swing = +e.target.value; }); $('#swingv').textContent = Math.round(e.target.value / 0.6 * 100) + ' %'; });
$('#swing').addEventListener('change', e => commit('Swing', p => { p.swing = +e.target.value; }));
$('#root').addEventListener('change', e => commit('Tonalité', p => transpose(p, +e.target.value, p.scale), { raw: true }));
$('#scale').addEventListener('change', e => commit('Gamme', p => transpose(p, p.root, e.target.value), { raw: true }));
/* Changer de tonalité emmène les notes déjà écrites. */
function transpose(p, root, scale) {
  let d = (root - p.root + 12) % 12; if (d > 6) d -= 12;
  const from = SCALE_STEPS[p.scale] || SCALE_STEPS.minor, to = SCALE_STEPS[scale] || from;
  const map = n => {
    const rel = (n - p.root + 1200) % 12, i = from.indexOf(rel);
    const shift = scale !== p.scale && from.length === to.length && i >= 0 ? to[i] - rel : 0;
    return n + d + shift;
  };
  for (const pat of p.patterns) for (const t of TRACKS) for (const ev of pat[t]) if (ev) ev.n = Array.isArray(ev.n) ? ev.n.map(map) : map(ev.n);
  p.root = root; p.scale = scale;
}
const undo = () => { draft = null; history.undo(); };
const redo = () => { draft = null; history.redo(); };
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#settings').addEventListener('click', settingsPanel);
$('#help').addEventListener('click', helpPanel);
$('#advanced').addEventListener('click', toggleAdvanced);
if (Zik.pages) {
  Zik.pages.setup({ h, btn, dialog });
  $('#lk-legal').addEventListener('click', Zik.pages.mentions);
  $('#lk-contact').addEventListener('click', Zik.pages.contact);
  if (Zik.mesure) Zik.mesure.init();
}
$('#lk-credits').addEventListener('click', creditsPanel);
if (Zik.strudel) Zik.strudel.on(ev => { if (ev.type === 'state') strudelNote(); });

/* Seuls les champs où l'on tape gardent le clavier : listes, boutons, curseurs et cases laissent passer les raccourcis. */
const typing = el => el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
  (el.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].includes(el.type)));
/* Une liste choisie à la souris rend le clavier tout de suite ; au clavier, elle le garde. */
let mouseSelect = null;
document.addEventListener('pointerdown', e => { mouseSelect = e.target.closest ? e.target.closest('select') : null; }, true);
document.addEventListener('keydown', e => { if (e.target === mouseSelect && e.code !== 'Space' && !e.ctrlKey && !e.metaKey) mouseSelect = null; }, true);
document.addEventListener('change', e => {
  const el = e.target;
  if (el !== mouseSelect || el.closest('dialog')) return;
  /* certaines vues reconstruisent la liste et lui rendent le focus : on libère aussi sa remplaçante */
  setTimeout(() => {
    const a = document.activeElement;
    if (a === el || (a && a.tagName === 'SELECT' && !el.isConnected)) a.blur();
  }, 0);
}, true);
/* Le cadre de focus ne sert qu'à la navigation au clavier : on le masque (style.css) après un usage de la souris,
   sans toucher au focus. Espace et les lettres sont des raccourcis et ne le font pas revenir. */
const NAV_KEYS = ['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown'];
document.addEventListener('pointerdown', () => document.documentElement.classList.add('souris'), true);
document.addEventListener('keydown', e => { if (NAV_KEYS.includes(e.key)) document.documentElement.classList.remove('souris'); }, true);
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's') return;
  e.preventDefault();                                   // jamais « Enregistrer la page » du navigateur
  if (!e.repeat && !document.querySelector('dialog[open]')) saveToDisk({ as: e.shiftKey });
});
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey, key = e.key.toLowerCase();
  /* dans un champ de nombre, Espace ne s'écrit pas : il lance la lecture */
  if (typing(e.target) && !(e.target.type === 'number' && e.code === 'Space' && !mod)) return;
  if (ui.tab === 'groovebox' && R.built && (boxKey(e) || multiKey(e))) { e.preventDefault(); return; }
  if (mod) {
    if (key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
    else if (key === 'y') { e.preventDefault(); redo(); }
    return;
  }
  if (e.altKey) return;
  if (e.code === 'Space') {
    e.preventDefault();
    if (e.repeat) return;
    /* Maj + Espace : le rond rouge, seulement s'il est à l'écran (pendant une prise, il l'arrête) */
    if (e.shiftKey && ui.tab === 'groovebox' && R.built && (prise || R.recBtn.getClientRects().length)) { if (!R.recBtn.disabled) priseButton(); return; }
    togglePlay(); return;
  }
  if (e.key === '?') { e.preventDefault(); helpPanel(); return; }
  if (ui.tab !== 'groovebox') return;
  if (ui.kbd && shownIn('melodie')) {
    if (e.code in KEYMAP) { e.preventDefault(); if (!e.repeat) noteStart(e.code, baseNote() + KEYMAP[e.code]); return; }
    if (e.code === 'KeyZ' || e.code === 'KeyX') { e.preventDefault(); R.shiftOct(e.code === 'KeyZ' ? -1 : 1); return; }
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && ui.sel && ui.zone === 'melo') { e.preventDefault(); deleteSelected(false); return; }
  /* le reste (flèches, lettres, chiffres) appartient à la liste qui a le focus */
  if (e.target.tagName === 'SELECT') return;
  /* En direct : seulement si le bouton est à l'écran (vue, cadre masqué ou réduit) */
  const hb = holds.get(e.code);
  if (hb && shownIn('mixage') && hb.getClientRects().length) { e.preventDefault(); if (!e.repeat) hb.start('key'); return; }
  if (cellKey(e)) e.preventDefault();
});
/* Espace ne doit pas en plus « cliquer » le bouton qui a le focus. */
document.addEventListener('keyup', e => {
  if (e.code === 'Space' && !typing(e.target) && !document.querySelector('dialog[open]')) e.preventDefault();
  noteEnd(e.code);
  const hb = holds.get(e.code);
  if (hb) hb.end('key');
});
/* la fenêtre perd le focus : les touches de l'ordinateur ne reviendront pas, le clavier MIDI oui */
window.addEventListener('blur', () => { for (const id of Array.from(held.keys())) if (!String(id).startsWith('midi:')) noteEnd(id); });
/* aucun effet maintenu ne reste coincé : fenêtre quittée, onglet caché, touche Cmd (les relâchements se perdent) */
window.addEventListener('blur', releaseHolds);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseHolds(); });
document.addEventListener('keydown', e => { if (e.key === 'Meta') releaseHolds(); });

buildNameMenu();
$('#export').addEventListener('click', () => exportDialog());
if (Zik.share) $('#share').addEventListener('click', () => Zik.share.open());

history.on((p, info) => {
  draft = null;
  checkTrack();
  if (link && REPLACES.includes(info.label.replace(/ \d+$/, ''))) setLink(null);     // un autre morceau : ne plus réécrire ce fichier
  else if (link) paintFile();
  ui.slot = Math.min(ui.slot, P().patterns.length - 1);      // annuler peut retirer un motif
  push(P());
  render();
});
if (Zik.library && Zik.library.on) Zik.library.on(() => refreshSounds());
let small = matchMedia('(max-width:759px)');
small.addEventListener('change', () => { if (R.built) { render(); renderRoll(true); renderKeyboard(true); paintHead(); } });
const top = $('#top'), list = $('#tablist');
/* « Importer » et « Partager » restent collés sous les onglets, sous-liste comprise */
if (window.ResizeObserver) {
  new ResizeObserver(() => document.documentElement.style.setProperty('--toph', top.offsetHeight + 'px')).observe(top);
  new ResizeObserver(() => document.documentElement.style.setProperty('--tabsh', list.offsetHeight + 'px')).observe(list);
}

ui.slot = clamp(ui.slot | 0, 0, P().patterns.length - 1);
checkTrack();
push(P());
setAdvanced(advanced, false);
if (store.get('zik.help') !== 'vu') showIntro();
conflictBanner();
goTo('groovebox');
render();
manifestReady.then(() => { render(); });
refreshSounds();

Zik.app = Object.assign(app, { ui, play, stop, setSlot, render, countIn: wantsCountIn, get manifest() { return manifest; } });

/* en dernier : un lien reçu s'ouvre une fois l'interface prête */
if (Zik.share) Zik.share.init({
  h, btn, dialog, toast, confirm: confirmBox, current: () => P(), exportFile: () => saveToDisk({ as: true }),
  closeDialogs: () => $$('dialog[open]').forEach(d => d.close()),
  load(p) {
    if (Zik.strudel) Zik.strudel.stop();             // le code Strudel d'avant ne continue pas sur le morceau reçu
    replaceProject(p, 'Ouvrir un lien');
  },
  names: { voice: v => VNAME[v], track: t => TNAME[t] },
  /* Strudel désigne les sons personnels par leur nom */
  strudelSounds: async code => !!Zik.library && (await Zik.library.list()).some(s => new RegExp('(^|[^a-z0-9])' + slug(s.name) + '([^a-z0-9]|$)').test(code))
});
})();
