/* Langage Strudel de l'onglet « Code » : éditeur, exemples, aide-mémoire. Le son est dans strudel-play.js. */
(function () {
'use strict';
const Zik = window.Zik = window.Zik || {};
const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl';
const LIMIT = 20000;
const ROUND = new Set(['pitchwheel', 'spiral']);       // ronds : un peu plus hauts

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
  ['Glissières et dessins, après « Appliquer »', [
    ['.lpf(slider(800, 100, 4000))', 'une glissière dans le texte : valeur, minimum, maximum'],
    ['._pianoroll()', 'les notes qui défilent sous la ligne ; aussi ._punchcard()'],
    ['._scope()', 'la forme de l’onde ; ._spectrum() pour les fréquences'],
    ['._pitchwheel()', 'les notes sur une roue ; ._spiral() en spirale'],
    ['.pianoroll()', 'sans « _ » : le même dessin, en plus grand']]],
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

function mount(root, app) {
  const S = () => Zik.strudel;
  let editor, statusBox, errorList, beat, host, soloBtns, examples;
  let visible = false, raf = 0, pause = 0, lastStep = -2, storeTimer = 0, busy = 0;
  let synced = '', edited = false, applied = null, errors = [], runtime = '';
  let sent = [];                        // les derniers programmes envoyés au moteur (celui qui joue, celui qui attend)
  let shown = null;                     // erreurs affichées
  let drawings = [], colors = null, colorsAt = 0, drawnAt = 0, dirty = false;

  const starter = () => Zik.strudelExamples[0].code;

  /* le texte appliqué, avec les glissières là où elles sont maintenant */
  function appliedText() {
    if (!applied) return null;
    let out = '', at = 0;
    for (const s of applied.sliders.slice().sort((a, b) => a.from - b.from)) {
      if (!s.live || s.text === undefined) continue;
      out += applied.snap.text.slice(at, s.from) + s.text;
      at = s.to;
    }
    return out + applied.snap.text.slice(at);
  }
  /* une glissière a bougé : les notes suivantes lisent la nouvelle valeur */
  function slide(text) {
    for (const program of sent) {
      for (const s of program.sliders) {
        if (!s.live) continue;
        const m = /^-?\s*(\d*\.?\d+)/.exec(text.slice(program.snap.map(s.from), program.snap.map(s.from) + 40));
        if (!m) continue;
        s.value = Number(m[0].replace(/\s/g, ''));
        s.text = m[0];
      }
    }
    dirty = true;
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
    else if (editor.get() === appliedText()) { text = 'Strudel joue ce texte.'; kind = 'ok'; }
    else text = `Texte modifié, pas encore appliqué : ${Zik.touch() ? 'touchez « Appliquer »' : MOD + '+Entrée'}.`;
    // appelée à chaque double croche : on ne touche à la page que si quelque chose change
    if (statusBox.textContent !== text) statusBox.textContent = text;
    if (statusBox.className !== 'co-status co-' + kind) statusBox.className = 'co-status co-' + kind;
    if (shown !== errors) {
      shown = errors;
      errorList.replaceChildren(...errors.map((e) => el('li', null, el('button', { type: 'button', class: 'co-errbtn', onclick: () => jump(e) },
        el('span', { class: 'co-where', text: 'Ligne ' + e.line + ', colonne ' + e.col }), el('span', { text: e.msg })))));
      errorList.hidden = !errors.length;
    }
    if (stopBtn.disabled !== !s.active) stopBtn.disabled = !s.active;
  }

  function jump(e) {
    const lines = editor.get().split('\n');
    const at = lines.slice(0, e.line - 1).reduce((a, l) => a + l.length + 1, 0) + Math.min(e.col - 1, (lines[e.line - 1] || '').length);
    editor.caret(at);
  }
  const markErrors = () => editor.setBad(errors.map((e) => e.line));

  /* ---------- texte, gardé dans le projet ---------- */
  function store() {
    clearTimeout(storeTimer);
    const p = app.history.get(), text = editor.get();
    if (!edited || p.strudel === text) return;
    p.strudel = text.slice(0, LIMIT);
    synced = p.strudel;
    Zik.state.save(p);
  }
  function sync() {
    const code = app.history.get().strudel || '';
    if (code && code !== synced) { editor.reset(code); synced = code; edited = true; }
    else if (!code && !edited) editor.reset(starter());
    markErrors();
    showStatus();
  }
  function changed(text, reason) {
    edited = true;
    errors = []; runtime = '';
    markErrors();
    if (reason === 'slider') slide(text);
    showStatus();
    clearTimeout(storeTimer);
    storeTimer = setTimeout(store, 300);
  }

  /* ---------- dessins ---------- */
  /* aucun en mode Léger choisi ; deux au plus sur téléphone */
  function refreshDrawings() {
    const off = !!(Zik.perf && Zik.perf.choice() === 'leger');
    let list = applied && !off ? applied.visuals : [];
    const skipped = applied ? applied.visuals.length - (off ? 0 : Math.min(list.length, Zik.phone && Zik.phone() ? 2 : 12)) : 0;
    list = list.slice(0, list.length - (off ? 0 : skipped));
    const rank = {};
    drawings = list.map((v) => {
      const n = rank[v.kind] = (rank[v.kind] || 0) + 1;
      return { key: v.kind + ':' + n + (v.small ? '' : ':grand'), pos: applied.snap.map(v.pos), small: v.small, kind: v.kind,
        round: ROUND.has(v.kind),
        id: v.id, options: v.options, program: applied };
    });
    editor.setDrawings(drawings);
    S().setAnalysed(drawings.filter((d) => d.kind === 'scope' || d.kind === 'spectrum').map((d) => d.id));
    drawNote.hidden = !skipped;
    drawNote.textContent = !skipped ? '' : off ? 'Dessins coupés en mode Léger (Réglages, Son et MIDI).'
      : skipped === 1 ? 'Un dessin de plus est écrit : il n’est pas affiché.' : skipped + ' dessins de plus sont écrits : ils ne sont pas affichés.';
    dirty = true;
  }

  function paintDrawings(now, live) {
    // 30 images par seconde en lecture ; à l'arrêt, une seule image après un changement
    if (!drawings.length || now - drawnAt < 32 || (!live && !dirty)) return;
    drawnAt = now;
    if (!colors || now - colorsAt > 1000) {
      const css = getComputedStyle(host), v = (name) => css.getPropertyValue(name).trim();
      colors = { ink: v('--ink'), accent: v('--accent'), hair: v('--hair') || v('--line'), bg: v('--panel2') };
      colorsAt = now;
    }
    const view = editor.view;
    if (!view) return;
    const gutters = view.dom.querySelector('.cm-gutters');
    const width = Math.max(120, view.scrollDOM.clientWidth - (gutters ? gutters.offsetWidth : 0) - 16);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    for (const d of drawings) {
      const box = editor.drawing(d.key);
      if (!box) continue;                       // hors de l'écran : le défilement redemandera une image
      const r = box.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) continue;
      const canvas = box.firstChild, height = d.small ? (ROUND.has(d.kind) ? 112 : 72) : 152;
      if (gutters) box.style.left = gutters.offsetWidth + 'px';
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      const g = canvas.getContext('2d');
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
        canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
      }
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      const playing = !!live && live.program === d.program;
      try {
        Zik.strudelDraw.draw(d.kind, g, width, height, { program: d.program, id: d.id, options: d.options, colors,
          cycle: playing ? live.cycle : 0, active: playing, analysers: playing ? S().analysersFor(d.id) : [] });
      } catch (e) { console.warn(e); }
    }
    dirty = false;
  }

  /* ---------- appliquer ---------- */
  async function apply() {
    const ticket = ++busy;
    errors = []; runtime = '';
    markErrors();
    showStatus();
    const audio = app.ensureAudio();      // dans le geste de l'utilisateur
    try {
      await editor.ready;
      await audio;
      await S().attach(app.engine);
      if (ticket !== busy) return;
      edited = true;
      store();
      const snap = editor.snapshot(), text = snap.text;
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
      program.snap = snap;
      const error = await S().play(program);
      if (ticket !== busy) return;
      if (error) { errors = [{ line: 1, col: 1, msg: error }]; return; }
      applied = program;
      sent = sent.concat(program).slice(-2);
      // le texte a pu bouger pendant le chargement des sons
      slide(editor.get());
      refreshDrawings();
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
      if (ticket === busy) { busy = 0; if (visible) { markErrors(); showStatus(); } }
    }
  }

  function onKey(e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); apply(); return true; }
    return false;
  }

  function frame(now) {
    raf = 0;
    if (!visible) return;
    // en Léger, une quinzaine à une vingtaine d'images par seconde, comme le reste de Zik
    if (app.engine && app.engine.light) raf = 0, pause = setTimeout(() => { pause = 0; raf = requestAnimationFrame(frame); }, 45);
    else raf = requestAnimationFrame(frame);
    const engine = app.engine;
    // la barre des temps suit la lecture, que Strudel soit appliqué ou non, comme pour le langage Zik
    const step = engine && engine.playing ? Math.floor(engine.position().step) % 16 : -1;
    const key = engine && engine.playing ? step : -2;
    const live = S().live();
    // les sons en train de jouer, encadrés là où ils sont écrits
    editor.setLit(live && live.program.snap ? live.notes.flatMap((n) => n.locations.map((l) =>
      [live.program.snap.map(l.start), live.program.snap.map(l.end)])) : []);
    paintDrawings(now || 0, live);
    if (key === lastStep) return;
    if (lastStep > -2 !== key > -2) dirty = true;        // départ ou arrêt : une image de plus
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
      editor.replaceAll(ex.code);
      editor.blur();
      if (editor.view) editor.view.scrollDOM.scrollLeft = 0;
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

  host = el('div', { class: 'co-code st-code' });
  editor = Zik.strudelEditor.create(host, { label: 'Code Strudel', limit: LIMIT, onChange: changed, onKey, onBlur: store });
  editor.ready.then(() => { dirty = true; }, () => {});
  const drawNote = el('p', { class: 'lbl st-drawnote' });
  drawNote.hidden = true;
  Zik.strudelUI.editor = editor;          // pour les essais
  beat = el('div', { class: 'co-beat', 'aria-hidden': 'true' }, ...Array.from({ length: 16 }, () => el('i')));
  statusBox = el('p', { class: 'co-status', role: 'status' });
  errorList = el('ul', { class: 'co-errors' });
  const keys = el('div', { class: 'co-keys', role: 'toolbar', 'aria-label': 'Symboles' },
    ...['"', '$:', '.', '(', ')', '[', ']', '<', '>', '~', '*', ',', '!', '/'].map((k) => el('button', {
      type: 'button', class: 'btn co-key', onpointerdown: (e) => e.preventDefault(), onclick: () => editor.insert(k)
    }, k)));

  const help = el('details', { class: 'panel co-help' }, el('summary', { text: 'Aide-mémoire Strudel' }),
    el('p', { class: 'lbl' }, 'Touchez un exemple pour l’insérer à l’endroit du curseur. Pour tout apprendre : ',
      el('a', { href: 'https://strudel.cc/learn', target: '_blank', rel: 'noopener noreferrer', text: 'strudel.cc/learn' }), ' (en anglais).'),
    ...HELP.map(([title, items]) => el('section', null, el('h3', { text: title }),
      ...items.map(([code, what]) => el('button', { type: 'button', class: 'co-item', onclick: () => editor.insert(code) },
        el('code', { text: code }), el('span', { text: what }))))),
    el('p', { class: 'lbl', text: 'Dans Zik byMdS, les fichiers distants (samples("github:…")), les boucles « for » et « function » ne sont pas pris en charge.' }));
  help.open = matchMedia('(min-width:1000px)').matches;

  root.append(
    el('div', { class: 'panel row co-bar' }, applyBtn, stopBtn, examples,
      el('div', { class: 'seg st-solo', role: 'group', 'aria-label': 'Écoute' }, ...soloBtns),
      el('label', { class: 'st-volume', for: 'st-vol' }, el('span', { class: 'lbl', text: 'Volume' }), vol)),
    el('div', { class: 'co-wrap' },
      el('div', { class: 'co-main' },
        el('div', { class: 'panel co-editor' }, beat, host),
        keys, statusBox, errorList, drawNote,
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
      busy = 0; S().stop(); synced = ''; edited = false; applied = null; sent = []; errors = []; runtime = '';
      refreshDrawings();
      if (visible) sync();
      return;
    }
    const text = editor.get();
    if (edited && p.strudel !== text) { p.strudel = text; synced = text; Zik.state.save(p); }
    if (visible) showStatus();
  });
  window.addEventListener('pagehide', store);
  window.addEventListener('resize', () => { dirty = true; });
  window.addEventListener('scroll', () => { if (drawings.length) dirty = true; }, { passive: true });

  return {
    show() {
      visible = true; lastStep = -3; sync();
      if (applied) refreshDrawings();        // le mode Léger a pu changer
      if (!raf && !pause) raf = requestAnimationFrame(frame);
    },
    hide() { visible = false; store(); cancelAnimationFrame(raf); clearTimeout(pause); raf = pause = 0; }
  };
}

Zik.strudelUI = { mount, readPrefs, writePrefs };
})();
