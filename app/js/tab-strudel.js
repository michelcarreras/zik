/* Langage Strudel de l'onglet « Code » : éditeur, exemples, aide-mémoire. Le son est dans strudel-play.js. */
(function () {
'use strict';
const Zik = window.Zik = window.Zik || {};
const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl';
const LIMIT = 20000;

const HELP = [
  ['Mini-notation, entre guillemets doubles', [
    ['s("bd sd")', 'les éléments se partagent la mesure'],
    ['s("bd*4")', '* répète ; / ralentit'],
    ['s("bd [sd sd]")', '[ ] partage un temps ; , superpose'],
    ['s("<bd sd>")', '< > un par mesure'],
    ['s("bd ~ sd ~")', '~ silence ; @3 dure trois fois plus ; !3 répète'],
    ['s("bd(3,8)")', 'trois coups répartis sur huit (euclidien)'],
    ['s("hh*8?")', '? joue une fois sur deux ; | choisit au hasard']]],
  ['Sons de Zik byMdS', [
    ['s("bd sd cp hh oh lt perc rd")', 'batterie du kit du projet'],
    ['s("bd*4").bank("acier")', 'huit, neuf, acier, velours, basse808, club, rouille, poussiere'],
    ['s("bd*4").n("0 1")', 'couche de vélocité : 0 douce, 1 forte'],
    ['note("c3 e3 g3").s("piano")', 'aussi rhodes, bass, vibes, strings, kalimba'],
    ['note("c2*4").s("sawtooth")', 'synthés : sine, triangle, square, sawtooth, supersaw, pulse, sbd'],
    ['s("white*8").decay(.05).sustain(0)', 'bruits : white, pink, brown'],
    ['s("mon_son")', 'un son de « Sons » : son nom en minuscules, espaces remplacés par _']]],
  ['Hauteurs', [
    ['note("c3 eb3 g3")', 'notes ; c3 = do central du piano Strudel (48)'],
    ['n("0 2 4").scale("C4:minor")', 'degrés d’une gamme : major, minor, dorian, minor:pentatonic…'],
    ['chord("<Am7 F^7>").voicing()', 'accords : m7, ^7 (majeur 7), 7, sus…'],
    ['.add(note(12))', 'transposer (ici une octave)']]],
  ['Son et effets', [
    ['.gain(.5)', 'niveau ; aussi .velocity(.8), .pan(.2)'],
    ['.lpf(800).lpq(8)', 'filtre passe-bas et résonance ; .hpf() passe-haut'],
    ['.lpenv(4).lpd(.1).lps(0)', 'enveloppe du filtre'],
    ['.attack(.01).decay(.2).sustain(0).release(.3)', 'enveloppe du volume'],
    ['.room(.5).rsize(4)', 'réverbération'],
    ['.delay(.5).delaytime(.25).delayfeedback(.5)', 'écho'],
    ['.fm(4).fmh(2)', 'modulation de fréquence'],
    ['.lpf(sine.range(200,2000).slow(4))', 'signal qui bouge : sine, saw, tri, square, rand, perlin']]],
  ['Temps et transformations', [
    ['setcpm(128/4)', 'tempo : 128 à la noire (change le tempo du projet)'],
    ['.fast(2)', 'deux fois plus vite ; .slow(2) deux fois plus lent'],
    ['.every(4, rev)', 'une mesure sur quatre ; aussi .lastOf(4, x => x.ply(2))'],
    ['.jux(rev)', 'la transformation à droite seulement'],
    ['.sometimes(x => x.ply(2))', 'au hasard ; .degradeBy(.3) enlève des notes'],
    ['stack(s("bd*4"), s("hh*8"))', 'jouer ensemble ; cat(a, b) l’un après l’autre'],
    ['.struct("x ~ x x")', 'rythme imposé ; .swingBy(1/6, 4) balancement']]],
  ['Plusieurs voix', [
    ['$: s("bd*4")', 'chaque « $: » est une voix'],
    ['_$: s("hh*8")', '« _ » devant : la voix se tait'],
    ['all(x => x.lpf(1200))', 'transforme toutes les voix']]]
];

function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const k in attrs || {}) {
    if (k === 'text') n.textContent = attrs[k];
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), attrs[k]);
    else n.setAttribute(k, attrs[k]);
  }
  n.append(...kids.filter((x) => x != null));
  return n;
}

/* préférences : gardées aussi en mémoire (stockage refusé dans certaines pages) */
const memory = {};
const readPrefs = () => {
  try { return Object.assign(JSON.parse(localStorage.getItem('zik.strudel')) || {}, memory); } catch (e) { return memory; }
};
function writePrefs(p) {
  Object.assign(memory, p);
  try { localStorage.setItem('zik.strudel', JSON.stringify(readPrefs())); } catch (e) { /* stockage refusé */ }
}

/* coloration JavaScript, assez simple pour ne pas se tromper de ligne */
const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|`(?:\\.|[^`\\])*`?)|((?:^|(?<=\n))[ \t]*[\w$]+(?=\s*:))|\b(const|let|true|false|null|undefined)\b|(\b\d+(?:\.\d+)?\b|(?<![\w)])\.\d+\b)|(=>|[()[\]{}.,;:+\-*\/=<>?!&|])/g;
const CLASSES = ['co-com', 'co-word', 'co-head', 'co-op st-kw', 'co-num', 'co-op'];

function mount(root, app) {
  const S = () => Zik.strudel;
  let ta, pre, gutter, statusBox, errorList, beat, scroller, soloBtns, examples;
  let visible = false, raf = 0, lastStep = -2, storeTimer = 0, escaped = false, busy = 0;
  let synced = '', edited = false, applied = null, sent = null, errors = [], runtime = '';

  const starter = () => Zik.strudelExamples[0].code;

  function paint() {
    const text = ta.value, frag = document.createDocumentFragment();
    let at = 0, m;
    TOKEN.lastIndex = 0;
    while ((m = TOKEN.exec(text))) {
      if (m.index > at) frag.append(text.slice(at, m.index));
      const kind = m.slice(1).findIndex((x) => x !== undefined);
      frag.append(el('span', { class: CLASSES[kind], text: m[0] }));
      at = m.index + m[0].length;
    }
    frag.append(text.slice(at) + '\n');
    pre.replaceChildren(frag);
    const lines = text.split('\n'), bad = new Set(errors.map((e) => e.line));
    gutter.replaceChildren(...lines.map((_, i) => el('div', bad.has(i + 1) ? { class: 'co-bad' } : null, String(i + 1))));
    ta.rows = lines.length + 1;
    scroller.firstChild.style.width = `calc(${lines.reduce((a, l) => Math.max(a, l.length), 0) + 4}ch + 16px)`;
  }

  function showStatus() {
    const s = S(), playing = !!(app.engine && app.engine.playing);
    if (s.active && s.engine !== app.engine) s.stop();       // audio relancé : il faut appliquer à nouveau
    let text, kind = 'new';
    if (busy) { text = 'Préparation du son…'; kind = 'wait'; }
    else if (errors.length) { text = s.active ? 'Erreur : la dernière version valide continue de jouer.' : 'Erreur dans le code.'; kind = 'err'; }
    else if (runtime) { text = runtime; kind = 'err'; }
    else if (!s.active) text = applied === null ? (Zik.touch() ? 'Touchez « Appliquer » pour écouter.' : `${MOD}+Entrée ou « Appliquer » pour écouter.`) : 'Strudel est arrêté.';
    else if (s.pending && playing) { text = 'Appliqué à la prochaine mesure…'; kind = 'wait'; }
    else if (!playing) { text = 'Strudel est prêt : appuyez sur Lecture.'; kind = 'ok'; }
    else if (ta.value === applied) { text = 'Strudel joue ce texte.'; kind = 'ok'; }
    else text = `Texte modifié, pas encore appliqué : ${Zik.touch() ? 'touchez « Appliquer »' : MOD + '+Entrée'}.`;
    statusBox.textContent = text;
    statusBox.className = 'co-status co-' + kind;
    errorList.replaceChildren(...errors.map((e) => el('li', null, el('button', { type: 'button', class: 'co-errbtn', onclick: () => jump(e) },
      el('span', { class: 'co-where', text: 'Ligne ' + e.line + ', colonne ' + e.col }), el('span', { text: e.msg })))));
    errorList.hidden = !errors.length;
    stopBtn.disabled = !s.active;
  }

  function jump(e) {
    const lines = ta.value.split('\n');
    const at = lines.slice(0, e.line - 1).reduce((a, l) => a + l.length + 1, 0) + Math.min(e.col - 1, (lines[e.line - 1] || '').length);
    ta.focus();
    ta.setSelectionRange(at, at);
  }

  /* ---------- texte, gardé dans le projet ---------- */
  function store() {
    clearTimeout(storeTimer);
    const p = app.history.get();
    if (!edited || p.strudel === ta.value) return;
    p.strudel = ta.value.slice(0, LIMIT);
    synced = p.strudel;
    Zik.state.save(p);
  }
  function sync() {
    const code = app.history.get().strudel || '';
    if (code && code !== synced) { ta.value = code; synced = code; edited = true; }
    else if (!code && !edited) ta.value = starter();
    paint();
    showStatus();
  }
  function changed() {
    edited = true;
    errors = []; runtime = '';
    paint();
    showStatus();
    clearTimeout(storeTimer);
    storeTimer = setTimeout(store, 300);
  }
  // execCommand garde l'annulation naturelle de la zone de texte
  function insert(text, from, to) {
    ta.focus({ preventScroll: true });
    if (from != null) ta.setSelectionRange(from, to);
    let done = false;
    try { done = document.execCommand('insertText', false, text); } catch (e) { done = false; }
    if (!done) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); changed(); }
  }

  /* ---------- appliquer ---------- */
  async function apply() {
    const ticket = ++busy;
    const text = ta.value;
    errors = []; runtime = '';
    edited = true;
    store();
    paint();
    showStatus();
    const audio = app.ensureAudio();      // dans le geste de l'utilisateur
    try {
      await audio;
      await S().attach(app.engine);
      if (ticket !== busy) return;
      const project = app.history.get();
      let bpm = project.bpm;
      const program = Zik.strudelRun.compile(text, S().lib, { cps: bpm / 240 });
      if (!program.ok) { errors = program.errors; return; }
      if (program.cpm) {
        const wanted = program.cpm * 4;
        bpm = Math.round(Math.min(180, Math.max(60, wanted)));
        // hors des tempos de Zik : on garde la vitesse demandée en accélérant le motif
        if (wanted < 59.5 || wanted > 180.5) program.pattern = program.pattern._fast(wanted / bpm);
        program.cps.value = bpm / 240;
      }
      const error = await S().play(program);
      if (ticket !== busy) return;
      if (error) { errors = [{ line: 1, col: 1, msg: error }]; return; }
      applied = text; sent = program;
      if (bpm !== project.bpm) {
        app.history.commit('Tempo depuis Strudel ' + Date.now(), (p) => { p.bpm = bpm; p.strudel = text; });
        app.toast('Tempo du projet : ' + bpm + ' (setcpm).');
      }
      if (!app.engine.playing) document.getElementById('play').click();
    } catch (e) {
      console.warn(e);
      runtime = (e && e.message) || 'Strudel n’a pas pu démarrer.';
      app.toast(runtime);
    } finally {
      if (ticket === busy) { busy = 0; if (visible) { paint(); showStatus(); } }
    }
  }

  function onKey(e) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); apply(); return; }
    if (e.key === 'Escape') { escaped = true; return; }
    if (e.key === 'Tab' && !e.shiftKey && !mod && !e.altKey) {
      if (!escaped) { e.preventDefault(); insert('  '); }
      escaped = false;
      return;
    }
    if (e.key !== 'Shift') escaped = false;
  }

  function frame() {
    raf = 0;
    if (!visible) return;
    raf = requestAnimationFrame(frame);
    const engine = app.engine;
    const step = engine && engine.playing && S().active ? Math.floor(engine.position().step) % 16 : -1;
    const key = engine && engine.playing ? step : -2;
    if (key === lastStep) return;
    lastStep = key;
    [...beat.children].forEach((b, i) => b.classList.toggle('co-on', i === step));
    showStatus();
  }

  /* ---------- construction ---------- */
  const prefs = readPrefs();
  S().setSolo(!!prefs.solo);
  S().setVolume(prefs.vol == null ? 0.8 : prefs.vol);

  const applyBtn = el('button', { type: 'button', class: 'btn accent co-apply', title: MOD + '+Entrée', onclick: apply }, 'Appliquer');
  const stopBtn = el('button', { type: 'button', class: 'btn st-stop', onclick: () => { busy = 0; S().stop(); runtime = ''; showStatus(); } }, 'Arrêter Strudel');
  examples = el('select', {
    class: 'select', 'aria-label': 'Charger un exemple Strudel', onchange: () => {
      const ex = Zik.strudelExamples.find((x) => x.id === examples.value);
      examples.value = '';
      if (!ex) return;
      insert(ex.code, 0, ta.value.length);
      ta.blur();
      ta.setSelectionRange(0, 0);
      scroller.scrollLeft = 0;
      app.toast(Zik.touch() ? `« ${ex.name} » chargé. Touchez « Appliquer » pour l’écouter.` : `« ${ex.name} » chargé. ${MOD}+Entrée pour l’écouter ; ${MOD}+Z dans le texte revient en arrière.`);
    }
  }, el('option', { value: '', text: 'Exemples…' }), ...Zik.strudelExamples.map((x) => el('option', { value: x.id, text: x.name })));
  const setSolo = (on) => {
    S().setSolo(on);
    writePrefs({ solo: on });
    soloBtns.forEach((b, i) => { const me = (i === 1) === on; b.classList.toggle('on', me); b.setAttribute('aria-pressed', String(me)); });
  };
  soloBtns = [['Avec la groovebox', false], ['Seul', true]].map(([label, v]) => el('button', { type: 'button', class: 'btn', onclick: () => setSolo(v) }, label));
  const vol = el('input', { type: 'range', min: '0', max: '1', step: '0.01', id: 'st-vol', class: 'st-vol',
    oninput: () => { S().setVolume(vol.value); writePrefs({ vol: +vol.value }); } });
  vol.value = prefs.vol == null ? 0.8 : prefs.vol;

  gutter = el('div', { class: 'co-gutter', 'aria-hidden': 'true' });
  pre = el('pre', { class: 'co-pre', 'aria-hidden': 'true' });
  ta = el('textarea', { class: 'co-ta', spellcheck: 'false', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', wrap: 'off',
    maxlength: String(LIMIT), 'aria-label': 'Code Strudel', 'aria-describedby': 'st-tip' });
  ta.addEventListener('input', changed);
  ta.addEventListener('keydown', onKey);
  ta.addEventListener('blur', store);
  scroller = el('div', { class: 'co-scroll' }, el('div', { class: 'co-stack' }, pre, ta));
  beat = el('div', { class: 'co-beat', 'aria-hidden': 'true' }, ...Array.from({ length: 16 }, () => el('i')));
  statusBox = el('p', { class: 'co-status', role: 'status' });
  errorList = el('ul', { class: 'co-errors' });
  const keys = el('div', { class: 'co-keys', role: 'toolbar', 'aria-label': 'Symboles' },
    ...['"', '$:', '.', '(', ')', '[', ']', '<', '>', '~', '*', ',', '!', '/'].map((k) => el('button', {
      type: 'button', class: 'btn co-key', onpointerdown: (e) => e.preventDefault(), onclick: () => insert(k)
    }, k)));

  const help = el('details', { class: 'panel co-help' }, el('summary', { text: 'Aide-mémoire Strudel' }),
    el('p', { class: 'lbl' }, 'Touchez un exemple pour l’insérer à l’endroit du curseur. Pour tout apprendre : ',
      el('a', { href: 'https://strudel.cc/learn', target: '_blank', rel: 'noopener noreferrer', text: 'strudel.cc/learn' }), ' (en anglais).'),
    ...HELP.map(([title, items]) => el('section', null, el('h3', { text: title }),
      ...items.map(([code, what]) => el('button', { type: 'button', class: 'co-item', onclick: () => insert(code) },
        el('code', { text: code }), el('span', { text: what }))))),
    el('p', { class: 'lbl', text: 'Dans Zik byMdS, les fichiers distants (samples("github:…")), les boucles « for » et « function » ne sont pas pris en charge.' }));
  help.open = matchMedia('(min-width:1000px)').matches;

  root.append(
    el('div', { class: 'panel row co-bar' }, applyBtn, stopBtn, examples,
      el('div', { class: 'seg st-solo', role: 'group', 'aria-label': 'Écoute' }, ...soloBtns),
      el('label', { class: 'st-volume', for: 'st-vol' }, el('span', { class: 'lbl', text: 'Volume' }), vol)),
    el('div', { class: 'co-wrap' },
      el('div', { class: 'co-main' },
        el('div', { class: 'panel co-editor' }, beat, el('div', { class: 'co-code' }, gutter, scroller)),
        keys, statusBox, errorList,
        el('p', { class: 'lbl co-tip', id: 'st-tip', text: 'Un tour Strudel dure une mesure au tempo du projet. ' + (Zik.touch() ? '« Appliquer » change le son à la mesure suivante.'
          : `${MOD}+Entrée applique à la mesure suivante. Tab décale ; Échap puis Tab quitte le texte.`) })),
      help));
  setSolo(!!prefs.solo);

  S().on((ev) => {
    if (ev.type === 'error') runtime = ev.msg;
    if (visible) showStatus();
  });
  app.history.on((p, info) => {
    const label = (info && info.label) || '';
    if (/^(Nouveau|Ouvrir|Importer) /.test(label)) {      // un autre projet : son texte remplace le nôtre
      busy = 0; S().stop(); synced = ''; edited = false; applied = null; errors = []; runtime = '';
      if (visible) sync();
      return;
    }
    if (edited && p.strudel !== ta.value) { p.strudel = ta.value; synced = ta.value; Zik.state.save(p); }
    if (visible) showStatus();
  });
  window.addEventListener('pagehide', store);

  return {
    show() { visible = true; lastStep = -3; sync(); if (!raf) raf = requestAnimationFrame(frame); },
    hide() { visible = false; store(); cancelAnimationFrame(raf); raf = 0; }
  };
}

Zik.strudelUI = { mount, readPrefs, writePrefs };
})();
