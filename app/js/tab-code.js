/* Onglet « Code » : écrire la musique, l'appliquer à la prochaine mesure, voir les notes s'allumer. */
(function () {
  'use strict';
  const Zik = window.Zik = window.Zik || {};
  const C = () => Zik.code;
  const LETTERS = 'ABCDEFGHIJKLMNOP';
  const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? 'Cmd' : 'Ctrl';

  // lignes d'aide : [texte inséré, explication, genre] ; genre : 'ligne', 'fin' (fin de ligne) ou rien (au curseur)
  const HELP = [
    ['Réglages', [
      ['tempo 126   swing 0.2', 'vitesse et balancement', 'ligne'],
      ['gamme la mineur', 'majeur, dorien, phrygien, mixolydien, penta', 'ligne'],
      ['kit neuf', 'huit, neuf, acier, velours, basse808, club…', 'ligne'],
      ['graine 7', 'change le tirage de « hasard »', 'ligne'],
      ['mesures 2', 'longueur du motif : 1, 2 ou 4', 'ligne'],
      ['pas chh 5=x3+50 13=50% 15=2:4', 'détails d’un pas : roulement, chance, une fois sur', 'ligne']]],
    ['Batterie, un signe par double croche', [
      ['kick     x...x...x...x...', 'x coup, X accent, o fantôme, . silence', 'ligne'],
      ['clap     ....x.......x...', 'aussi snare, tom, perc, ride', 'ligne'],
      ['chh      ..x.*4', '*4 répète le groupe', 'ligne'],
      ['ohh      <..x. ....>*4', '< > change à chaque mesure', 'ligne'],
      ['kick     x...x... / x..x..x.', '/ sépare les mesures (4 au plus)', 'ligne']]],
    ['Notes et accords, répartis sur la mesure', [
      ['basse    la1 . la1 do2 ~ sol1 . la2', '. silence, ~ tenue ; do ré mi ou c d e', 'ligne'],
      ['melodie  <mi4 sol4> [la4 si4] . do#5', '[ ] partage un temps, # dièse, b bémol', 'ligne'],
      ['melodie  1 3 5 8', 'degrés de la gamme', 'ligne'],
      ['accords  Am7 . Fmaj7 .', 'accords par leur nom', 'ligne'],
      ['accords  i VI III VII', 'ou par degrés (I, vi, ii7)', 'ligne'],
      ['accords  do3+sol3+mi4', 'notes exactes d’un accord', 'ligne'],
      ['basse    la1! la1? la2_ la1=0.5', '! accent, ? doux, _ glissé, = durée en pas', 'ligne'],
      ['/        do2 . do2 .', 'ligne qui commence par / : mesure suivante', 'ligne']]],
    ['Transformations, après « | »', [
      ['| vite 2', 'deux fois plus vite (aussi lent 2)', 'fin'],
      ['| inverse', 'à l’envers', 'fin'],
      ['| decale 2', 'décale de deux pas', 'fin'],
      ['| chaque 4 inverse', 'une mesure sur quatre', 'fin'],
      ['| hasard 0.2', 'enlève 20 % des coups', 'fin'],
      ['| force 0.6', 'plus doux', 'fin'],
      ['| octave 1', 'aussi transpose 7', 'fin'],
      ['| longueur 2', 'durée des notes, en pas', 'fin'],
      ['| arpege monte 2', 'monte, descend ou alterne', 'fin'],
      ['| euclide 5 16', 'cinq coups répartis sur seize pas', 'fin']]],
    ['Son', [
      ['| acide', 'un preset ou un instrument (rhodes, vibes…)', 'fin'],
      ['| coupe 0.4', 'filtre, 1 = ouvert ; aussi reso', 'fin'],
      ['| reverbe 0.4', 'aussi echo', 'fin'],
      ['| volume 0.6', 'aussi pan, de -1 à 1', 'fin'],
      ['muet ', 'au début d’une ligne : elle se tait', ''],
      ['# ', 'commentaire', '']]]
  ];

  const HEADS = [
    ['kick', 'grosse caisse'], ['snare', 'caisse claire'], ['clap', 'clap'], ['chh', 'charleston fermé'], ['ohh', 'charleston ouvert'],
    ['tom', 'tom'], ['perc', 'percussion'], ['ride', 'cymbale ride'], ['basse', 'ligne de basse'], ['accords', 'accords'],
    ['melodie', 'mélodie'], ['tranches', 'tranches découpées'], ['tempo', 'réglage'], ['swing', 'réglage'], ['gamme', 'réglage'],
    ['kit', 'réglage'], ['graine', 'réglage'], ['mesures', 'réglage'], ['muet', 'faire taire']];
  const AFTER = [
    ['vite', 'plus vite'], ['lent', 'plus lent'], ['inverse', 'à l’envers'], ['decale', 'décaler'], ['chaque', 'une mesure sur n'],
    ['hasard', 'enlever au hasard'], ['force', 'intensité'], ['octave', 'octave'], ['transpose', 'demi-tons'], ['longueur', 'durée'],
    ['arpege', 'arpège'], ['euclide', 'rythme réparti'], ['swing', 'balancement'], ['son', 'choisir un son'], ['coupe', 'filtre'],
    ['reso', 'résonance'], ['reverbe', 'réverbération'], ['echo', 'délai'], ['volume', 'niveau'], ['pan', 'gauche, droite']];
  const KEYS = ['x', 'X', 'o', '.', '~', '|', '/', '[', ']', '<', '>', '*', '#', '!', '_'];

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), attrs[k]);
      else n.setAttribute(k, attrs[k]);
    }
    n.append(...kids.filter(x => x != null));
    return n;
  }

  let app, ta, pre, gutter, statusBox, errorList, pop, keys, beat, slotLabel, autoBox, applyBtn, scroller;
  let synced = '', auto = true;          // auto : texte écrit par le site, pas encore touché
  let live = null;                       // version qui correspond à ce qui joue : {lines, marks, slot}
  let result = null, spans = new Map(), pending = null, timer = 0, storeTimer = 0;
  let visible = false, raf = 0, lastKey = '', escaped = false, choices = [], chosen = 0, chW = 8, lineH = 22;
  const confirmed = new Set();
  // aide à la composition (code-aide.js) : ses gestes passent par l'historique, « Annuler » rend aussi le texte
  const aideSteps = new Map();           // libellé -> { before, beforeCode, after }
  let inSync = false, quiet = false, aideCount = 0;
  // deux langages : « Zik » (ce fichier) et « Strudel » (tab-strudel.js, construit à la première ouverture)
  let lang = 'zik', zikView, strudelView, strudel = null, langBtns = [], tabShown = false;

  /* ---------- motif courant ---------- */
  function currentSlot() {
    const buttons = [...document.querySelectorAll('#view-groovebox .slot')];
    let i = buttons.findIndex(b => b.getAttribute('aria-pressed') === 'true');
    if (i < 0) try { i = JSON.parse(localStorage.getItem('zik.ui')).slot | 0; } catch (e) { i = 0; }
    return Math.max(0, Math.min(app.history.get().patterns.length - 1, i));
  }

  function refreshLists() {
    const m = app.engine && app.engine.manifest;
    if (m && m.instruments && m.instruments.length) C().instruments = m.instruments;
    if (m && m.kits && m.kits.length) C().kits = m.kits;
  }

  const compile = () => C().compile(ta.value, app.history.get(), currentSlot());

  // mêmes coups et mêmes notes (les nuances ne comptent pas)
  function shape(project, slot) {
    const p = project.patterns[slot] || {}, len = (p.bars || 1) * 16;
    const notes = k => (p[k] || []).slice(0, len).map(e => e ? [].concat(e.n != null ? e.n : e.s).slice().sort() : 0);
    return JSON.stringify([len, C().DRUMS.map(d => (((p.drums || {})[d]) || []).slice(0, len).map(v => v > 0 ? 1 : 0)),
      notes('bass'), notes('chords'), notes('lead'), notes('slices').some(Boolean) ? notes('slices') : 0,
      [...C().DRUMS, 'bass', 'chords', 'lead', 'slices'].map(k => Object.entries((p.mods || {})[k] || {}).filter(([s]) => +s < len))]);
  }

  /* ---------- coloration ---------- */
  function paint(source = ta.value) {
    const lines = source.split('\n');
    const byLine = new Map();
    const range = (line, from, to, cls, key) => {
      if (!byLine.has(line)) byLine.set(line, []);
      byLine.get(line).push({ from, to, cls, key });
    };
    const slot = currentSlot();
    if (live && live.slot === slot) for (const m of live.marks)
      if (live.lines[m.line - 1] === lines[m.line - 1]) range(m.line, m.from, m.to, '', m.line + ':' + m.from);
    const bad = new Set();
    for (const e of result.errors) {
      const text = lines[e.line - 1] || '';
      let from = Math.min(e.col - 1, Math.max(0, text.length - 1));
      const word = /^\S+/.exec(text.slice(from));
      range(e.line, from, from + (word ? word[0].length : 1), 'co-err');
      bad.add(e.line);
    }
    spans = new Map();
    const frag = document.createDocumentFragment();
    lines.forEach((text, i) => {
      const cls = new Array(text.length).fill('');
      const put = (a, b, c) => { for (let k = a; k < b && k < text.length; k++) cls[k] = c; };
      const comment = /(^\s*(#|--)|\s#|\s--(?=\s|$))/.exec(text);
      const end = comment ? comment.index : text.length;
      const head = /^\s*(muet\s+)?([^\s|]+)/.exec(text.slice(0, end));
      let setting = false, drum = false;
      if (head) {
        const name = head[2].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
        setting = C().SETTINGS.includes(name);
        drum = C().DRUMS.includes(C().TRACKS[name]);
        if (setting || Object.prototype.hasOwnProperty.call(C().TRACKS, name)) put(head[0].length - head[2].length, head[0].length, 'co-head');
      }
      const re = /[|/]|[.~\-](?!\d)|[\[\]<>]|\*\d+|\d+(\.\d+)?|[^\s|/.~\[\]<>*-]+/g;
      let m, piped = false;
      re.lastIndex = head ? head[0].length : 0;
      while ((m = re.exec(text)) && m.index < end) {
        const t = m[0];
        let c = '';
        if (t === '|') { piped = true; c = 'co-op'; }
        else if (piped || setting) c = /^\d/.test(t) ? 'co-num' : 'co-word';
        else if (/^[\/\[\]<>]|^\*/.test(t)) c = 'co-op';
        else if (t === '.' || t === '~' || t === '-') c = 'co-rest';
        else if (drum && /X/.test(t)) c = 'co-accent';
        put(m.index, m.index + t.length, c);
      }
      if (head && /^muet/i.test(head[0].trim())) put(0, end, 'co-com');
      if (comment) put(end, text.length, 'co-com');

      const marks = byLine.get(i + 1) || [];
      const keyAt = new Array(text.length).fill(null), errAt = new Array(text.length).fill(false);
      for (const r of marks) for (let k = r.from; k < r.to && k < text.length; k++) r.cls ? errAt[k] = true : keyAt[k] = r.key;
      let k = 0;
      while (k < text.length) {
        let j = k + 1;
        while (j < text.length && cls[j] === cls[k] && keyAt[j] === keyAt[k] && errAt[j] === errAt[k]) j++;
        const c = (cls[k] + (errAt[k] ? ' co-err' : '')).trim();
        if (c || keyAt[k]) {
          const s = el('span', c ? { class: c } : null, text.slice(k, j));
          if (keyAt[k]) { if (!spans.has(keyAt[k])) spans.set(keyAt[k], []); spans.get(keyAt[k]).push(s); }
          frag.append(s);
        } else frag.append(text.slice(k, j));
        k = j;
      }
      frag.append('\n');
    });
    pre.replaceChildren(frag);
    gutter.replaceChildren(...lines.map((_, i) => el('div', bad.has(i + 1) ? { class: 'co-bad' } : null, String(i + 1))));
    // la zone grandit avec le texte : un seul défilement, celui de la page
    const longest = lines.reduce((a, l) => Math.max(a, l.length), 0);
    ta.rows = lines.length + 1;
    scroller.firstChild.style.width = `calc(${longest + 4}ch + 16px)`;
    lastKey = '';
  }

  /* ---------- état et erreurs ---------- */
  function showStatus() {
    const slot = currentSlot(), letter = LETTERS[slot];
    slotLabel.textContent = 'Motif ' + letter;
    const n = result.errors.length;
    let text, kind = '';
    if (pending) { text = 'Appliqué à la prochaine mesure…'; kind = 'wait'; }
    else if (n) { text = (n > 1 ? n + ' erreurs' : '1 erreur') + ' : la dernière version valide continue de jouer.'; kind = 'err'; }
    else if (matches()) {
      text = 'Ce texte correspond au motif ' + letter + '.'; kind = 'ok';
    } else text = `Pas encore appliqué au motif ${letter} : ${Zik.touch() ? 'touchez « Appliquer »' : MOD + '+Entrée'}.`;
    statusBox.textContent = text;
    statusBox.className = 'co-status co-' + (kind || 'new');
    errorList.replaceChildren(...result.errors.slice(0, 6).map(e => el('li', null,
      el('button', { type: 'button', class: 'co-errbtn', onclick: () => jump(e) },
        el('span', { class: 'co-where', text: 'Ligne ' + e.line }), el('span', { text: e.msg })))));
    errorList.hidden = !n;
  }
  // le texte dit la même chose que le motif de la groovebox
  function matches() {
    const slot = currentSlot(), now = app.history.get();
    return !result.errors.length && shape(result.project, slot) === shape(now, slot) && settingsOf(result.project) === settingsOf(now);
  }
  const settingsOf = p => JSON.stringify([p.bpm, p.swing, p.root, p.scale, p.kit, p.sound]);

  function jump(e) {
    const lines = ta.value.split('\n');
    const at = lines.slice(0, e.line - 1).reduce((a, l) => a + l.length + 1, 0) + Math.min(e.col - 1, (lines[e.line - 1] || '').length);
    ta.focus();
    ta.setSelectionRange(at, at);
  }

  function update() {
    result = compile();
    const slot = currentSlot();
    if (!result.errors.length && shape(result.project, slot) === shape(app.history.get(), slot))
      live = { lines: ta.value.split('\n'), marks: result.marks, slot };
    paint();
    inSync = matches();
    showStatus();
    if (topApply) topApply.classList.toggle('accent', !inSync);
    Zik.codeAide.render();
  }

  /* ---------- gestes de l'aide à la composition ---------- */
  function aidePreview(text) {
    result = C().compile(text, app.history.get(), currentSlot());
    paint(text);
    if (inSync && !result.errors.length && app.engine) app.engine.setProject(result.project);
  }

  // inscrit le texte dans l'historique, avec le motif si le texte précédent était appliqué
  function aideCommit(before, apply) {
    const after = ta.value, label = 'Aide code ' + (++aideCount);
    const beforeCode = app.history.get().code || '';
    const r = apply && !result.errors.length ? compile() : null;
    if (r) {
      confirmed.add(currentSlot());
      live = { lines: after.split('\n'), marks: r.marks, slot: currentSlot() };
    }
    synced = after;
    aideSteps.set(label, { before, beforeCode, after });
    app.history.commit(label, p => r ? Object.assign(r.project, { code: after }) : void (p.code = after));
    update();
  }

  function aideWrite(next) {
    cancelPending();
    clearTimeout(timer); clearTimeout(storeTimer);
    const text = ta.value, apply = inSync;
    if (next === text) { update(); if (app.engine) app.engine.setProject(app.history.get()); return; }
    store();
    auto = false;
    quiet = true;
    // au doigt, pas de focus : le clavier ne doit pas s'ouvrir
    if (matchMedia('(pointer:coarse)').matches) ta.value = next;
    else {
      let a = 0, b = 0;
      while (a < text.length && text[a] === next[a]) a++;
      while (b < text.length - a && b < next.length - a && text[text.length - 1 - b] === next[next.length - 1 - b]) b++;
      const focus = document.activeElement, x = window.scrollX, y = window.scrollY;
      insert(next.slice(a, next.length - b), a, text.length - b);
      if (focus !== ta) { if (focus && focus.isConnected && focus !== document.body) focus.focus({ preventScroll: true }); else ta.blur(); }
      window.scrollTo(x, y);
    }
    quiet = false;
    closePop();
    result = compile();
    aideCommit(text, apply);
  }

  // « Annuler » ou « Rétablir » sur un geste de l'aide : le texte suit
  function aideHistory(p, label) {
    const step = aideSteps.get(label);
    const code = p.code || '';
    if (!step || ta.value === code) return false;
    let text = null;
    if (ta.value === step.after && code === step.beforeCode) text = step.before;
    else if (ta.value === step.before && code === step.after) text = step.after;
    if (text === null) return false;
    cancelPending();
    ta.value = text; synced = code; auto = !code;
    if (visible) update();
    return true;
  }

  /* ---------- texte ---------- */
  function store() {
    if (quiet) return;
    clearTimeout(storeTimer);
    const p = app.history.get();
    if (auto || p.code === ta.value) return;
    p.code = ta.value.slice(0, 20000);
    synced = p.code;
    Zik.state.save(p);
  }

  function mirror() {   // texte intact : il suit la groovebox
    auto = true;
    synced = '';
    ta.value = C().fromProject(app.history.get(), currentSlot());
  }

  function sync() {
    const code = app.history.get().code || '';
    if (code && code !== synced) { ta.value = code; synced = code; auto = false; }
    else if (!code && (auto || synced)) mirror();
    update();
  }

  // passe par execCommand pour garder l'annulation naturelle de la zone de texte
  function insert(text, from, to) {
    const had = document.activeElement === ta;
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(from == null ? ta.selectionStart : from, to == null ? ta.selectionEnd : to);
    let done = false;
    try { done = document.execCommand(text ? 'insertText' : 'delete', false, text); } catch (e) { done = false; }
    if (!done) { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
    return had;
  }
  function replaceAll(text) {
    if (!insert(text, 0, ta.value.length)) ta.blur();
    ta.setSelectionRange(0, 0);
    scroller.scrollLeft = 0;
  }

  // un autre texte à la place du nôtre ; au doigt, « Annuler » doit pouvoir le rendre
  function load(text) {
    if (!Zik.touch()) { replaceAll(text); store(); update(); return; }
    store();
    const before = ta.value;
    auto = false; ta.value = text; scroller.scrollLeft = 0;
    result = compile();
    aideCommit(before, false);
  }

  function fromHelp(text, kind) {
    const v = ta.value, at = ta.selectionStart;
    const eol = v.indexOf('\n', at) < 0 ? v.length : v.indexOf('\n', at);
    const bol = v.lastIndexOf('\n', at - 1) + 1;
    if (kind === 'ligne') insert((v.slice(bol, eol).trim() ? '\n' : '') + text, v.slice(bol, eol).trim() ? eol : bol, eol);
    else if (kind === 'fin') insert((/\s$/.test(v.slice(0, eol)) || eol === bol ? '' : ' ') + text, eol, eol);
    else insert(text);
    closePop();
  }

  /* ---------- appliquer ---------- */
  async function apply(explicit) {
    clearTimeout(timer);
    store();
    update();
    const slot = currentSlot(), r = result;
    if (r.errors.length) {
      if (explicit) app.toast('Le code contient une erreur : la version précédente continue.');
      return false;
    }
    const before = app.history.get();
    const replaces = shape(r.project, slot) !== shape(before, slot);
    const empty = shape(before, slot) === shape(emptyProject(before, slot), slot);
    if (replaces && !empty && !confirmed.has(slot)) {
      if (!explicit) return false;
      const yes = await app.confirm(`Le motif ${LETTERS[slot]} de la groovebox va être remplacé par votre code. Vous pourrez revenir en arrière avec « Annuler ».`);
      if (!yes) return false;
    }
    confirmed.add(slot);
    const text = ta.value;
    const run = () => {
      cancelPending();
      // recompilé au dernier moment : la groovebox a pu changer entre-temps
      const last = C().compile(text, app.history.get(), slot);
      if (last.errors.length) return;
      live = { lines: text.split('\n'), marks: last.marks, slot };
      auto = false; synced = text;
      app.history.get().code = text;
      app.history.commit(`Code vers motif ${LETTERS[slot]} ${Date.now()}`, p => Object.assign(last.project, { code: text }));
      Zik.state.save(app.history.get());
      update();
    };
    cancelPending();
    const engine = app.engine;
    const pos = engine && engine.playing ? engine.position() : null;
    if (pos && pos.slot === slot) {
      // le moteur prépare les pas un peu à l'avance : on change quand le prochain pas à préparer ouvre une mesure
      const boundary = () => typeof engine._step === 'number' ? engine._step % 16 === 0 : Math.floor(engine.position().step) % 16 === 15;
      pending = setInterval(() => { if (!engine.playing || boundary()) run(); }, 15);
      showStatus();
    } else run();
    return true;
  }
  function cancelPending() { if (pending) clearInterval(pending); pending = null; }
  function emptyProject(p, slot) {
    const patterns = p.patterns.slice();
    patterns[slot] = { bars: patterns[slot].bars, drums: {}, bass: [], chords: [], lead: [] };
    for (const k of ['bass', 'chords', 'lead']) patterns[slot][k] = new Array(64).fill(null);
    for (const d of C().DRUMS) patterns[slot].drums[d] = new Array(64).fill(0);
    return { patterns };
  }

  async function applyAndPlay() {
    if (app.engine && !app.engine.playing) app.ensureAudio().catch(() => {});
    if (await apply(true)) {
      const play = document.getElementById('play');
      if (play && app.engine && !app.engine.playing) play.click();
      refreshLists();
    }
  }

  function onInput(e) {
    if (quiet) return;
    const was = inSync, before = synced;
    Zik.codeAide.stop();
    auto = false;
    update();
    // Annuler dans la zone de texte : le son revient aussi
    if (was && !inSync && /^history/.test((e && e.inputType) || '') && !result.errors.length) {
      clearTimeout(timer);
      aideCommit(before || ta.value, true);
      return;
    }
    clearTimeout(storeTimer);
    storeTimer = setTimeout(store, 300);
    clearTimeout(timer);
    if (autoBox.checked) timer = setTimeout(() => { if (!result.errors.length) apply(false); }, 700);
    suggest(false);
  }

  /* ---------- complétion ---------- */
  function context() {
    const at = ta.selectionStart;
    if (at !== ta.selectionEnd) return null;
    const line = ta.value.slice(ta.value.lastIndexOf('\n', at - 1) + 1, at);
    if (/(^\s*(#|--)|\s#)/.test(line)) return null;
    const word = /[^\s|]*$/.exec(line)[0];
    const before = line.slice(0, line.length - word.length);
    const head = (/^\s*(?:muet\s+)?(\S+)/.exec(line) || [])[1] || '';
    const track = C().TRACKS[head.toLowerCase().replace('é', 'e')];
    const sounds = () => C().DRUMS.includes(track) ? [] : [...new Set(C().soundNames(track))].map(id => [id, 'son']);
    let list = null;
    if (/^\s*(muet\s+)?$/.test(before)) list = HEADS;
    else if (/\|\s*son\s+$/.test(before)) list = sounds();
    else if (/\|\s*$/.test(before)) list = AFTER.concat(track && track !== 'slices' ? sounds() : []);
    else if (/\bkit\s+$/.test(before)) list = (C().kits || []).map(k => [k.id, k.name]);
    else if (/\bgamme\s+(\S+\s+)?$/.test(before)) list = ['mineur', 'majeur', 'dorien', 'phrygien', 'mixolydien', 'penta'].map(x => [x, 'gamme']);
    else if (/\|\s*chaque\s+\d\s+$/.test(before)) list = AFTER.filter(a => ['inverse', 'vite', 'decale', 'octave', 'hasard', 'force'].includes(a[0]));
    return list && { word, list, at };
  }

  function suggest(forced) {
    const c = context();
    if (!c || (!forced && !c.word)) return closePop();
    const w = c.word.toLowerCase();
    choices = c.list.filter(x => x[0].toLowerCase().startsWith(w)).slice(0, 8);
    if (!choices.length || (!forced && choices.some(x => x[0].toLowerCase() === w))) return closePop();
    chosen = 0;
    drawPop(c);
  }

  function drawPop(c) {
    c = c || context();
    if (!c) return closePop();
    pop.replaceChildren(...choices.map((x, i) => el('li', {
      id: 'co-opt-' + i, role: 'option', 'aria-selected': String(i === chosen),
      onpointerdown: e => { e.preventDefault(); accept(i); }
    }, el('span', { class: 'co-opt', text: x[0] }), el('span', { class: 'co-hint', text: x[1] }))));
    pop.hidden = false;
    const before = ta.value.slice(0, c.at - c.word.length).split('\n');
    const box = pop.parentElement.getBoundingClientRect(), sc = scroller.getBoundingClientRect();
    const x = sc.left - box.left + 8 + before[before.length - 1].length * chW - scroller.scrollLeft;
    pop.style.left = Math.max(0, Math.min(x, box.width - pop.offsetWidth - 2)) + 'px';
    pop.style.top = (sc.top - box.top + 6 + before.length * lineH) + 'px';
    ta.setAttribute('aria-expanded', 'true');
    ta.setAttribute('aria-activedescendant', 'co-opt-' + chosen);
  }

  function closePop() {
    if (!pop) return;
    pop.hidden = true;
    choices = [];
    ta.setAttribute('aria-expanded', 'false');
    ta.removeAttribute('aria-activedescendant');
  }

  function accept(i) {
    const c = context(), x = choices[i];
    closePop();
    if (!c || !x) return;
    insert(x[0] + ' ', c.at - c.word.length, c.at);
    closePop();
  }

  function onKey(e) {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); closePop(); applyAndPlay(); return; }
    if (mod && e.code === 'Space') { e.preventDefault(); suggest(true); return; }
    if (!pop.hidden && !mod) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        chosen = (chosen + (e.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length;
        drawPop();
        return;
      }
      if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); accept(chosen); return; }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(); escaped = true; return; }
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) closePop();
    }
    if (e.key === 'Escape') { escaped = true; return; }
    if (e.key === 'Tab' && !e.shiftKey && !mod && !e.altKey) {
      if (!escaped) { e.preventDefault(); insert('  '); closePop(); }
      escaped = false;
      return;
    }
    if (e.key !== 'Shift') escaped = false;
  }

  /* ---------- lecture : les notes s'allument ---------- */
  function frame() {
    raf = 0;
    if (!visible) return;
    raf = requestAnimationFrame(frame);
    const engine = app.engine;
    const pos = engine && engine.playing ? engine.position() : null;
    const on = pos && pos.playing !== false && pos.slot === currentSlot();
    const step = on ? Math.floor(pos.step) : -1;
    const key = String(step);
    if (key === lastKey) return;
    lastKey = key;
    for (const s of pre.querySelectorAll('.co-on')) s.classList.remove('co-on');
    [...beat.children].forEach((b, i) => b.classList.toggle('co-on', step >= 0 && i === step % 16));
    if (step < 0 || !live) return;
    for (const m of live.marks) {
      if (step >= m.step && step < m.step + Math.max(1, m.len))
        for (const s of spans.get(m.line + ':' + m.from) || []) s.classList.add('co-on');
    }
  }

  /* Sur téléphone, la rangée de symboles reste au ras du clavier. */
  function placeKeys() {
    const vv = window.visualViewport;
    const floating = matchMedia('(max-width:759px)').matches && document.activeElement === ta;
    keys.classList.toggle('co-float', floating);
    if (!floating) { keys.style.bottom = ''; return; }
    const hidden = vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
    keys.style.bottom = (hidden > 80 ? hidden : 56) + 'px';
  }

  /* Sur téléphone, « Appliquer » passe dans la barre du haut dès que celui de l'onglet n'est plus visible. */
  let topApply = null, watcher = null;
  const applyHere = () => (lang === 'zik' ? zikView : strudelView).querySelector('.co-apply');
  function watchApply() {
    if (watcher) watcher.disconnect();
    watcher = null;
    if (topApply) topApply.remove();
    const target = tabShown && Zik.phone() && applyHere(), menu = document.getElementById('menubtn');
    if (!target || !menu || !window.IntersectionObserver) return;
    if (!topApply) topApply = el('button', { type: 'button', class: 'btn co-topapply', onpointerdown: e => e.preventDefault(), onclick: () => applyHere().click() }, 'Appliquer');
    watcher = new IntersectionObserver(list => {
      const seen = list[list.length - 1].isIntersecting;
      if (seen) topApply.remove();
      else { topApply.classList.toggle('accent', lang !== 'zik' || !inSync); menu.before(topApply); }
    }, { rootMargin: `-${document.getElementById('top').offsetHeight}px 0px -56px 0px` });
    watcher.observe(target);
  }

  /* ---------- construction ---------- */
  function mount(root, theApp) {
    app = theApp;
    applyBtn = el('button', { type: 'button', class: 'btn accent co-apply', onclick: applyAndPlay, title: MOD + '+Entrée' }, 'Appliquer');
    const read = el('button', {
      type: 'button', class: 'btn', onclick: () => {
        const text = C().fromProject(app.history.get(), currentSlot());
        confirmed.add(currentSlot());
        load(text);
        app.toast(`Motif ${LETTERS[currentSlot()]} écrit en code. ${Zik.touch() ? '« Annuler »' : MOD + '+Z dans le texte'} revient à la version d’avant.`);
      }
    }, 'Écrire la groovebox en code');
    const menu = el('select', {
      class: 'select', 'aria-label': 'Charger un exemple', onchange: () => {
        const ex = C().EXAMPLES.find(x => x.id === menu.value);
        menu.value = '';
        if (!ex) return;
        load(ex.code);
        app.toast(Zik.touch() ? `« ${ex.name} » chargé. Touchez « Appliquer » pour l’écouter.` : `« ${ex.name} » : ${ex.desc} ${MOD}+Entrée pour l’écouter.`);
      }
    }, el('option', { value: '', text: 'Exemples…' }), ...C().EXAMPLES.map(x => el('option', { value: x.id, text: x.name })));
    autoBox = el('input', { type: 'checkbox', onchange: async () => {
        // refuser la confirmation décoche la case
        if (autoBox.checked && !await apply(true) && !result.errors.length) autoBox.checked = false;
      } });
    slotLabel = el('strong', { class: 'co-slot' });

    gutter = el('div', { class: 'co-gutter', 'aria-hidden': 'true' });
    pre = el('pre', { class: 'co-pre', 'aria-hidden': 'true' });
    ta = el('textarea', {
      class: 'co-ta', spellcheck: 'false', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off', wrap: 'off', maxlength: '20000',
      'aria-label': 'Code de la musique', 'aria-describedby': 'co-tip', 'aria-controls': 'co-pop', 'aria-expanded': 'false', 'aria-autocomplete': 'list'
    });
    ta.addEventListener('input', onInput);
    ta.addEventListener('keydown', onKey);
    ta.addEventListener('click', closePop);
    ta.addEventListener('focus', placeKeys);
    ta.addEventListener('blur', () => { closePop(); store(); setTimeout(placeKeys, 100); });
    scroller = el('div', { class: 'co-scroll', onscroll: closePop }, el('div', { class: 'co-stack' }, pre, ta));
    pop = el('ul', { class: 'co-pop', id: 'co-pop', role: 'listbox', 'aria-label': 'Propositions' });
    pop.hidden = true;
    beat = el('div', { class: 'co-beat', 'aria-hidden': 'true' }, ...Array.from({ length: 16 }, () => el('i')));
    statusBox = el('p', { class: 'co-status', role: 'status' });
    errorList = el('ul', { class: 'co-errors' });
    keys = el('div', { class: 'co-keys', role: 'toolbar', 'aria-label': 'Symboles' },
      ...[['espace', ' ']].concat(KEYS.map(k => [k, k])).map(([label, k]) => el('button', {
        type: 'button', class: 'btn co-key', onpointerdown: e => e.preventDefault(), onclick: () => insert(k)
      }, label)),
      el('button', { type: 'button', class: 'btn accent co-key', onpointerdown: e => e.preventDefault(), onclick: applyAndPlay }, 'Appliquer'));

    const aideBox = el('div');
    Zik.codeAide.mount(aideBox, {
      text: () => ta.value, slot: currentSlot, preview: aidePreview, write: aideWrite,
      compile: text => C().compile(text, app.history.get(), currentSlot())
    }, app);
    document.addEventListener('selectionchange', () => { if (visible && !quiet && document.activeElement === ta) Zik.codeAide.caret(ta.value, ta.selectionStart); });
    const help = el('details', { class: 'panel co-help' }, el('summary', { text: 'Aide-mémoire' }),
      el('p', { class: 'lbl', text: 'Touchez un exemple pour l’ajouter au texte. Une piste absente du texte se tait dans le motif.' }),
      ...HELP.map(([title, items]) => el('section', null, el('h3', { text: title }),
        ...items.map(([code, what, kind]) => el('button', { type: 'button', class: 'co-item', onclick: () => fromHelp(code, kind) },
          el('code', { text: code.trim().replace(/ {2,}/g, '  ') }), el('span', { text: what }))))));
    help.open = matchMedia('(min-width:1000px)').matches;

    langBtns = [['zik', 'Zik'], ['strudel', 'Strudel']].map(([id, name]) =>
      el('button', { type: 'button', class: 'btn', 'data-lang': id, onclick: () => setLang(id) }, name));
    strudelView = el('div', { class: 'co-lang' });
    zikView = el('div', { class: 'co-lang' });
    root.append(el('div', { class: 'row co-switch' }, el('span', { class: 'lbl', text: 'Langage' }),
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Langage du code' }, ...langBtns)), zikView, strudelView);
    zikView.append(el('div', { class: 'panel row co-bar' }, applyBtn, read, menu,
      el('label', { class: 'check co-auto' }, autoBox, 'Appliquer pendant la frappe'), slotLabel),
      el('div', { class: 'co-wrap' },
        el('div', { class: 'co-main' },
          el('div', { class: 'panel co-editor' }, beat,
            el('div', { class: 'co-code' }, gutter, scroller), pop),
          keys, statusBox, errorList, aideBox,
          el('p', { class: 'lbl co-tip', id: 'co-tip', text: Zik.touch() ? '« Appliquer » change le son à la mesure suivante. Des mots sont proposés pendant la frappe.'
            : `${MOD}+Entrée applique à la prochaine mesure. ${MOD}+Espace propose des mots. Tab décale ; Échap puis Tab quitte le texte.` })),
        help));

    app.history.on((p, info) => {
      const label = (info && info.label) || '';
      Zik.codeAide.stop();
      if (aideHistory(p, label)) return;
      if (/^(Nouveau|Ouvrir|Importer) /.test(label)) {   // un autre projet : son texte remplace le nôtre
        cancelPending(); confirmed.clear(); live = null; synced = ''; auto = true;
        if (visible) sync();
        return;
      }
      if (!auto && p.code !== ta.value) { p.code = ta.value; synced = ta.value; Zik.state.save(p); }
      if (!visible) return;
      if (auto) mirror();
      update();
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', placeKeys);
      window.visualViewport.addEventListener('scroll', placeKeys);
    }
    window.addEventListener('pagehide', store);
    matchMedia('(pointer:coarse)').addEventListener('change', watchApply);
    window.addEventListener('resize', () => { if (tabShown) watchApply(); });
  }

  function show() {
    tabShown = true;
    setLang(Zik.strudelUI && Zik.strudelUI.readPrefs().lang === 'strudel' ? 'strudel' : 'zik', true);
  }

  function setLang(next, quiet) {
    if (next === 'strudel' && !Zik.strudelUI) return;
    if (lang !== next) { if (lang === 'zik') hideZik(); else if (strudel) strudel.hide(); }
    lang = next;
    if (!quiet) Zik.strudelUI.writePrefs({ lang });
    zikView.hidden = lang !== 'zik';
    strudelView.hidden = lang !== 'strudel';
    for (const b of langBtns) { const on = b.dataset.lang === lang; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    if (!tabShown) return;
    if (lang === 'zik') showZik();
    else { if (!strudel) strudel = Zik.strudelUI.mount(strudelView, app); strudel.show(); }
    watchApply();
  }

  function showZik() {
    visible = true;
    refreshLists();
    const probe = el('span', { class: 'co-probe', text: '0000000000' });
    pre.parentElement.append(probe);
    chW = probe.getBoundingClientRect().width / 10 || 8;
    lineH = parseFloat(getComputedStyle(probe).lineHeight) || 22;
    probe.remove();
    sync();
    Zik.codeAide.show();
    if (!raf) raf = requestAnimationFrame(frame);
  }

  function hide() {
    tabShown = false;
    if (strudel) strudel.hide();
    hideZik();
    watchApply();
  }

  function hideZik() {
    if (!visible) return;
    visible = false;
    Zik.codeAide.hide();
    store();
    closePop();
    cancelAnimationFrame(raf);
    raf = 0;
  }

  (Zik.tabs = Zik.tabs || []).push({ id: 'code', name: 'Code', mount, show, hide });
})();
