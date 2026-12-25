/* Zik.arrange : la frise du morceau (blocs, numéros de mesure, tête de lecture) et les courbes d'automation.
   Monté par ui.js dans la Groovebox ; toute modification passe par commit (annulable). */
(function () {
'use strict';
const Zik = (window.Zik = window.Zik || {});
const NS = 'http://www.w3.org/2000/svg';
const LANE_H = 56, PAD = 7;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fr = (x) => String(Math.round(x * 100) / 100).replace('.', ',');

/* api : { h, btn, opt, P, commit(label, fn), preview(fn), toast, ui, setSlot(i), playFrom(mesure), store } */
Zik.arrange = function (api) {
  const { h, btn, opt, P, commit, toast, ui } = api;
  const So = Zik.song, L = So.LETTERS;
  let anchor = 0, focus = 0, ppb = 32, barFocus = 0, sig = '', drag = null, head = null, pointFocus = null;
  let open = api.store.get('zik.auto') === '1';
  /* zoom de la frise : null (automatique), 'tout' (tout le morceau dans la largeur) ou des pixels par mesure */
  const PPB_MAX = 432;
  const saved = api.store.get('zik.frise');
  let zoom = saved === 'tout' ? 'tout' : +saved >= 1 ? Math.min(PPB_MAX, +saved) : null;
  const shown = new Set();                    // courbes ouvertes sans point encore

  const range = () => [Math.min(anchor, focus), Math.max(anchor, focus)];
  const starts = () => So.barStarts(P());
  const total = () => starts().pop();
  const label = (pi) => { const p = P().patterns[pi]; return L[pi] + (p.name ? ' ' + p.name : ''); };
  const svg = (tag, at, parent) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); if (parent) parent.append(e); return e; };

  /* ---------- Actions sur les blocs ---------- */
  /* from[i] : ancien bloc devenu le bloc i (null : bloc neuf) ; les courbes suivent */
  function setChain(name, chain, from, sel) {
    if (chain.length > So.CHAIN_MAX) { toast('Le morceau est limité à ' + So.CHAIN_MAX + ' blocs.'); return false; }
    if (So.planChain(P(), chain, from).over) { toast('Une courbe dépasserait 512 points : simplifiez-la avant.'); return false; }
    if (sel) { anchor = sel[0]; focus = sel[1]; }
    commit(name, (p) => So.setChain(p, chain, from));
    render();
    return true;
  }
  const chain = () => P().chain.slice();
  const origin = () => P().chain.map((_, i) => i);
  /* même découpe sur les motifs et sur les origines */
  function splice(c, f, at, count, blocks, from) { c.splice(at, count, ...blocks); f.splice(at, count, ...from); }
  function append() { const c = chain(), f = origin(); splice(c, f, c.length, 0, [ui.slot], [null]); setChain('Ajouter au morceau', c, f, [c.length - 1, c.length - 1]); }
  function insert() { const c = chain(), f = origin(), [a] = range(); splice(c, f, a, 0, [ui.slot], [null]); setChain('Insérer un bloc', c, f, [a, a]); }
  function repeat(times) {
    const c = chain(), f = origin(), [a, b] = range(), part = c.slice(a, b + 1), src = f.slice(a, b + 1), more = [], moreFrom = [];
    for (let i = 1; i < times; i++) { more.push(...part); moreFrom.push(...src); }
    splice(c, f, b + 1, 0, more, moreFrom);
    return setChain(times === 2 ? 'Dupliquer' : 'Répéter', c, f, [b + 1, b + more.length]);
  }
  function remove() {
    const c = chain(), f = origin(), [a, b] = range();
    if (b - a + 1 >= c.length) { toast('Le morceau garde au moins un bloc.'); return; }
    splice(c, f, a, b - a + 1, [], []);
    const i = Math.min(a, c.length - 1);
    setChain('Retirer du morceau', c, f, [i, i]);
  }
  /* déplace la sélection pour qu'elle commence à la position « to » (dans la liste sans elle) */
  function moveTo(to) {
    const c = chain(), f = origin(), [a, b] = range(), part = c.splice(a, b - a + 1), src = f.splice(a, b - a + 1);
    to = clamp(to, 0, c.length);
    if (to === a) return;
    splice(c, f, to, 0, part, src);
    setChain('Réordonner le morceau', c, f, [to, to + part.length - 1]);
  }
  function clearSong() {
    anchor = focus = 0; shown.clear();
    commit('Vider le morceau', (p) => { p.chain = [ui.slot]; p.auto = {}; delete p.gestes; });
    render();
    toast('Arrangement vidé : il reste un bloc ' + L[ui.slot] + '. Annuler permet de tout retrouver.');
  }

  /* ---------- Structure ---------- */
  const R = {};
  R.info = h('span', { class: 'lbl mono', id: 'arrinfo' });
  R.add = btn('', { id: 'addchain', onclick: append });
  R.insert = btn('', { id: 'arrinsert', title: 'Place le motif choisi avant le bloc sélectionné', onclick: insert });
  R.dup = btn('Dupliquer', { id: 'arrdup', title: 'Copie la sélection juste après (Ctrl+D)', onclick: () => repeat(2) });
  R.times = h('input', { class: 'field num', id: 'arrtimes', type: 'number', min: 2, max: 64, value: 4, 'aria-label': 'Nombre de fois' });
  R.rep = btn('Répéter', { id: 'arrrep', title: 'La sélection est jouée ce nombre de fois de suite', onclick: () => repeat(clamp(Math.round(+R.times.value) || 2, 2, 64)) });
  R.del = btn('Retirer', { id: 'arrdel', title: 'Retire les blocs sélectionnés (Suppr)', onclick: remove });
  R.loop = btn('Boucler', { id: 'arrloop', 'aria-pressed': 'false', onclick: () => {
    if (api.loop()) { api.setLoop(null); return; }
    const [a, z] = range(), s = So.barStarts(P());
    api.setLoop([s[a], s[z + 1]]);
  } });
  R.clear = btn('Vider l\u2019arrangement', { id: 'arrclear', onclick: clearSong });
  R.toggle = btn('Automation', { id: 'autotoggle', onclick: () => { open = !open; api.store.set('zik.auto', open ? '1' : '0'); render(); } });
  R.zoomOut = btn('−', { class: 'btn arr-zoom', 'aria-label': 'Réduire la frise', onclick: () => zoomBy(1 / 1.5) });
  R.zoomIn = btn('+', { class: 'btn arr-zoom', 'aria-label': 'Agrandir la frise', onclick: () => zoomBy(1.5) });
  R.fit = btn('Tout voir', { id: 'arrfit', 'aria-pressed': 'false', title: 'Tout le morceau tient dans la largeur', onclick: () => setZoom('tout') });
  const view = h('div', { class: 'row arr-view', title: 'Aussi avec Ctrl + molette sur la frise' }, h('span', { class: 'lbl', text: 'Zoom' }), h('span', { class: 'seg' }, R.zoomOut, R.zoomIn), R.fit);

  R.pick = h('select', { class: 'select', id: 'autopick', 'aria-label': 'Ajouter une courbe', onchange: () => { if (R.pick.value) shown.add(R.pick.value); R.pick.value = ''; render(); } });
  R.pick.append(opt('', 'Ajouter une courbe…'), ...Object.entries(So.TARGETS).map(([k, t]) => opt(k, t.name)));
  const helper = (name, key, fn) => () => {
    const s = starts(), [a, b] = range();
    shown.add(key);
    commit(name, (p) => fn(p, s[a], s[b + 1]));
    render();
    toast(name + ' : mesures ' + (s[a] + 1) + ' à ' + s[b + 1] + '. La courbe se règle à la main.');
  };
  R.tools = h('div', { class: 'row arr-tools' }, R.pick,
    btn('Montée de filtre', { id: 'riser', title: 'Sur les blocs sélectionnés : le filtre monte puis s’ouvre', onclick: helper('Montée de filtre', 'dj', So.riser) }),
    btn('Fondu de sortie', { id: 'fadeout', title: 'Sur les blocs sélectionnés : le volume descend jusqu’au silence', onclick: helper('Fondu de sortie', 'vol', So.fadeOut) }),
    h('span', { class: 'drop-note', text: 'Les courbes suivent les blocs : un bloc déplacé, copié ou retiré emporte sa portion de courbe. Elles jouent en mode Morceau.' }));

  R.names = h('div', { class: 'arr-names' });
  R.ruler = h('div', { class: 'arr-ruler', role: 'group', 'aria-label': 'Mesures : ' + (Zik.touch() ? 'touchez' : 'cliquez') + ' pour lire à partir de là' });
  R.blocks = h('div', { class: 'arr-blocks', role: 'listbox', 'aria-label': 'Blocs du morceau', 'aria-multiselectable': 'true' });
  R.lanes = h('div', { class: 'arr-lanes' });
  R.gestes = h('div', { class: 'arr-gestes', hidden: true });
  R.head = h('div', { class: 'arr-head', hidden: true, 'aria-hidden': 'true' });
  R.content = h('div', { class: 'arr-content' }, R.ruler, R.blocks, R.gestes, R.lanes, R.head);
  R.scroll = h('div', { class: 'arr-scroll' }, R.content);
  const el = h('section', { class: 'panel arr', 'aria-label': 'Arrangement' },
    h('div', { class: 'row arr-bar' }, h('h2', { text: 'Arrangement' }), R.info, R.add, R.insert, R.dup,
      h('span', { class: 'row arr-rep' }, R.rep, R.times), R.del, R.clear, R.loop, h('span', { class: 'grow' }), R.toggle),
    R.tools, view, h('div', { class: 'arr-body' }, R.names, R.scroll));
  el.addEventListener('focusin', () => { ui.zone = 'arr'; });
  el.addEventListener('pointerdown', () => { ui.zone = 'arr'; }, true);

  /* ---------- Blocs : souris, glisser, clavier ---------- */
  function select(i, extend, show) {
    focus = i; if (!extend) anchor = i;
    if (show && ui.slot !== P().chain[i]) api.setSlot(P().chain[i]);
    render();
    const b = R.blocks.children[i];
    if (b) { b.focus({ preventScroll: true }); reveal(b.offsetLeft, b.offsetWidth); }
  }
  const blockAt = (e) => e.target.closest('.arr-block');
  R.blocks.addEventListener('click', (e) => { const b = blockAt(e); if (b) select(+b.dataset.i, e.shiftKey, !e.shiftKey); });
  R.blocks.addEventListener('dblclick', (e) => { const b = blockAt(e); if (b && !e.shiftKey) api.openRhythm(P().chain[+b.dataset.i]); });
  R.blocks.addEventListener('keydown', (e) => {
    const b = blockAt(e); if (!b) return;
    const i = +b.dataset.i, n = P().chain.length, [a, z] = range(), mod = e.ctrlKey || e.metaKey;
    const go = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: n - 1 }[e.key];
    if (go !== undefined) {
      if (e.altKey) { moveTo(a + (e.key === 'ArrowLeft' ? -1 : 1)); const f = R.blocks.children[focus]; if (f) f.focus(); }
      else select(clamp(go, 0, n - 1), e.shiftKey, false);
    } else if (e.key === 'Delete' || e.key === 'Backspace') { remove(); const f = R.blocks.children[focus]; if (f) f.focus(); }
    else if (mod && e.key.toLowerCase() === 'd') { repeat(2); const f = R.blocks.children[focus]; if (f) f.focus(); }
    else if (e.key === 'Insert') { insert(); const f = R.blocks.children[focus]; if (f) f.focus(); }
    else if (e.key === 'Enter') { select(i, false, false); api.openRhythm(P().chain[i]); }
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  const unmark = () => { for (const x of R.blocks.querySelectorAll('.before,.after')) x.classList.remove('before', 'after'); };
  R.blocks.addEventListener('dragstart', (e) => {
    const b = blockAt(e); if (!b) return;
    const i = +b.dataset.i, [a, z] = range();
    if (i < a || i > z) { anchor = focus = i; }
    drag = i;
    e.dataTransfer.setData('text/plain', 'bloc'); e.dataTransfer.effectAllowed = 'move';
  });
  const dropIndex = (b, e) => { const r = b.getBoundingClientRect(); return +b.dataset.i + (e.clientX > r.left + r.width / 2 ? 1 : 0); };
  R.blocks.addEventListener('dragover', (e) => {
    const b = blockAt(e); if (drag == null || !b) return;
    e.preventDefault(); unmark();
    b.classList.add(dropIndex(b, e) > +b.dataset.i ? 'after' : 'before');
  });
  R.blocks.addEventListener('drop', (e) => {
    const b = blockAt(e); if (drag == null || !b) return;
    e.preventDefault();
    const to = dropIndex(b, e), [a, z] = range();
    drag = null; unmark();
    if (to >= a && to <= z + 1) return;
    moveTo(to > z ? to - (z - a + 1) : to);
  });
  R.blocks.addEventListener('dragend', () => { drag = null; unmark(); });

  /* ---------- Numéros de mesure ---------- */
  /* à la souris, tirer d'un numéro à l'autre répète ce passage ; un clic lit à partir de la mesure */
  let span = null, spanned = false;
  const barAt = (x) => { const r = R.ruler.getBoundingClientRect(); return clamp(Math.floor((x - r.left) / ppb), 0, total() - 1); };
  const markLoop = (range) => { for (const b of R.ruler.children) b.classList.toggle('loop', !!range && +b.dataset.bar >= range[0] && +b.dataset.bar < range[1]); };
  R.ruler.addEventListener('pointerdown', (e) => {
    spanned = false;
    const b = e.target.closest('button');
    if (b && e.button === 0 && e.pointerType === 'mouse') span = { a: +b.dataset.bar, z: +b.dataset.bar, x: e.clientX };
  });
  window.addEventListener('pointermove', (e) => {
    if (!span || Math.abs(e.clientX - span.x) < 5) return;
    span.z = barAt(e.clientX); spanned = true;
    markLoop([Math.min(span.a, span.z), Math.max(span.a, span.z) + 1]);
  });
  window.addEventListener('pointerup', () => {
    const s = span; span = null;
    if (s && spanned) api.setLoop([Math.min(s.a, s.z), Math.max(s.a, s.z) + 1]);
  });
  R.ruler.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || spanned) { spanned = false; return; }
    barFocus = +b.dataset.bar; api.playFrom(barFocus);
  });
  R.ruler.addEventListener('keydown', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: -4, PageDown: 4 }[e.key];
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const next = R.ruler.children[clamp(+b.dataset.bar + d, 0, total() - 1)];
    b.tabIndex = -1; next.tabIndex = 0; barFocus = +next.dataset.bar; next.focus();
  });

  /* ---------- Courbes ---------- */
  const lanes = () => Object.keys(So.TARGETS).filter((k) => (P().auto || {})[k] || shown.has(k));
  const valueText = (key, v) => key === 'dj'
    ? (Math.abs(v) < 0.02 ? 'ouvert' : (v < 0 ? 'passe-bas ' : 'passe-haut ') + Math.round(Math.abs(v) * 100) + ' %')
    : Math.round(v * 100) + ' %';
  const yOf = (t, v) => PAD + (1 - (v - t.min) / (t.max - t.min)) * (LANE_H - 2 * PAD);
  const vOf = (t, y) => clamp(t.min + (1 - (y - PAD) / (LANE_H - 2 * PAD)) * (t.max - t.min), t.min, t.max);

  function drawLane(box, key, points) {
    const t = So.TARGETS[key], w = total() * ppb;
    box.textContent = '';
    const s = svg('svg', { width: w, height: LANE_H, class: 'arr-svg' }, box);
    const gap = ppb >= 8 ? 1 : ppb >= 2 ? 4 : 16;
    for (let b = 0; b <= total(); b += gap) svg('line', { x1: b * ppb, x2: b * ppb, y1: 0, y2: LANE_H, class: b % (gap === 1 ? 4 : gap * 4) ? 'g' : 'g g4' }, s);
    const mixer = yOf(t, t.mixer(P()));
    svg('line', { x1: 0, x2: w, y1: mixer, y2: mixer, class: 'mixer' }, s);
    if (!points.length) return;
    const line = [[0, points[0][1]], ...points, [Math.max(total(), points[points.length - 1][0]), points[points.length - 1][1]]];
    svg('polyline', { points: line.map(([x, v]) => x * ppb + ',' + yOf(t, v)).join(' '), class: 'curve' }, s);
    points.forEach(([x, v], i) => {
      const c = svg('circle', { cx: x * ppb, cy: yOf(t, v), r: 5, class: 'pt', tabindex: 0, role: 'slider', 'data-i': i,
        'aria-label': t.name + ', point ' + (i + 1), 'aria-valuemin': t.min, 'aria-valuemax': t.max, 'aria-valuenow': v,
        'aria-valuetext': 'mesure ' + fr(x + 1) + ', ' + valueText(key, v) }, s);
      svg('title', {}, c).textContent = 'Mesure ' + fr(x + 1) + ' : ' + valueText(key, v);
    });
  }
  const pointsOf = (key) => ((P().auto || {})[key] || []).map((x) => x.slice());
  function commitLane(name, key, points) {
    shown.add(key);
    commit(name, (p) => So.setLane(p, key, points));
    render();
  }
  const focusPoint = (key, i) => { const c = R.lanes.querySelector('[data-key="' + key + '"] .pt[data-i="' + i + '"]'); if (c) c.focus({ preventScroll: true }); };
  function removePoint(key, i) {
    const pts = pointsOf(key); pts.splice(i, 1);
    commitLane('Retirer un point', key, pts);
    if (pts.length) focusPoint(key, Math.min(i, pts.length - 1));
  }
  let lastDown = null;
  R.lanes.addEventListener('pointerdown', (e) => {
    const box = e.target.closest('.arr-lane'); if (!box || e.button !== 0) return;
    e.preventDefault();
    const key = box.dataset.key, t = So.TARGETS[key], left = box.getBoundingClientRect().left, top = box.getBoundingClientRect().top;
    const snap = (x, fine) => { const q = fine ? 64 : 4; return clamp(Math.round(x / ppb * q) / q, 0, total()); };
    const pts = pointsOf(key);
    let i, added = false;
    if (e.target.classList.contains('pt')) {
      i = +e.target.dataset.i;
      // second appui rapproché sur le même point : il disparaît
      if (lastDown && lastDown.key === key && lastDown.i === i && e.timeStamp - lastDown.t < 400) { lastDown = null; removePoint(key, i); return; }
      lastDown = { key, i, t: e.timeStamp };
    } else {
      const x = snap(e.clientX - left, e.shiftKey), v = Math.round(vOf(t, e.clientY - top) * 100) / 100;
      i = pts.findIndex((q) => q[0] > x); if (i < 0) i = pts.length;
      pts.splice(i, 0, [x, v]); added = true; lastDown = null;
      drawLane(box, key, pts);
    }
    let moved = false;
    const x0 = e.clientX, y0 = e.clientY;
    const move = (ev) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true; lastDown = null;
      const lo = i > 0 ? pts[i - 1][0] : 0, hi = i < pts.length - 1 ? pts[i + 1][0] : total();
      let v = Math.round(vOf(t, ev.clientY - top) * 100) / 100;
      if (key === 'dj' && Math.abs(v) < 0.05) v = 0;
      pts[i] = [clamp(snap(ev.clientX - left, ev.shiftKey), lo, Math.max(lo, hi)), v];
      drawLane(box, key, pts);
      api.preview((p) => So.setLane(p, key, pts));
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (added || moved) commitLane(added ? 'Ajouter un point' : 'Déplacer un point', key, pts);
      focusPoint(key, i);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });
  R.lanes.addEventListener('keydown', (e) => {
    const c = e.target.closest('.pt'); if (!c) return;
    const key = c.closest('.arr-lane').dataset.key, t = So.TARGETS[key], i = +c.dataset.i, pts = pointsOf(key);
    if (e.key === 'Delete' || e.key === 'Backspace') removePoint(key, i);
    else {
      const dx = { ArrowLeft: -1, ArrowRight: 1 }[e.key], dy = { ArrowUp: 1, ArrowDown: -1 }[e.key];
      if (!dx && !dy) return;
      const lo = i > 0 ? pts[i - 1][0] : 0, hi = i < pts.length - 1 ? pts[i + 1][0] : total();
      if (dx) pts[i][0] = clamp(pts[i][0] + dx / (e.shiftKey ? 16 : 4), lo, Math.max(lo, hi));
      else pts[i][1] = clamp(pts[i][1] + dy * (t.max - t.min) * (e.shiftKey ? 0.01 : 0.05), t.min, t.max);
      commitLane('Régler un point', key, pts);
      focusPoint(key, i);
    }
    e.preventDefault(); e.stopPropagation();
  });
  /* au clavier : un point au début du bloc sélectionné, à la valeur du moment */
  function addPoint(key) {
    const t = So.TARGETS[key], pts = pointsOf(key), x = starts()[range()[0]];
    const v = pts.length ? So.valueAt(pts, x) : t.mixer(P());
    let i = pts.findIndex((q) => q[0] > x); if (i < 0) i = pts.length;
    pts.splice(i, 0, [x, v]);
    commitLane('Ajouter un point', key, pts);
    focusPoint(key, i);
  }

  /* ---------- Gestes enregistrés ---------- */
  /* une ligne par effet présent ; les deux rolls partagent la leur ; le filtre montre sa courbe */
  let selected = -1;
  const ROWS = ['roll2', 'rev', 'dly', 'low', 'stop', 'chop', 'crush', 'dj'];
  const rowName = (k) => (k === 'roll2' ? 'Roll' : So.GESTES[k]);
  const gestes = () => P().gestes || [];
  const geText = (g) => So.GESTES[g.n] + ', mesure ' + fr(g.at + 1) + ', durée ' + fr(g.len) + ' mesure' + (g.len >= 2 ? 's' : '');
  const geEl = (i) => R.gestes.querySelector('[data-i="' + i + '"]');
  function drawCurve(box, g) {
    const w = g.len * ppb, hh = 38, y = (v) => 3 + (1 - (v + 1) / 2) * (hh - 6);
    const old = box.querySelector('svg'); if (old) old.remove();
    const s = svg('svg', { width: w, height: hh, 'aria-hidden': 'true' }, box);
    svg('line', { x1: 0, x2: w, y1: y(0), y2: y(0), class: 'mid' }, s);
    const line = [[0, g.pts[0][1]], ...g.pts, [g.len, g.pts[g.pts.length - 1][1]]];
    svg('polyline', { points: line.map(([x, v]) => x * ppb + ',' + y(v)).join(' '), class: 'curve' }, s);
  }
  const place = (box, g) => { box.style.left = g.at * ppb + 'px'; box.style.width = Math.max(4, g.len * ppb) + 'px'; if (g.pts) drawCurve(box, g); };
  function renderGestes(names) {
    const list = gestes();
    R.gestes.hidden = !list.length;
    R.gestes.textContent = '';
    if (selected >= list.length) selected = -1;
    if (!list.length) return;
    names.append(h('div', { class: 'arr-n-gtitle arr-n-geste' }, h('span', { text: 'Gestes' }),
      btn('Effacer les gestes', { id: 'gesteclear', class: 'btn arr-mini', onclick: () => { selected = -1; commit('Effacer les gestes', (p) => { delete p.gestes; }); render(); } })));
    R.gestes.append(h('div', { class: 'arr-grow arr-gtitle' }));
    for (const key of ROWS) {
      const mine = list.map((g, i) => [g, i]).filter(([g]) => So.laneOf(g.n) === key);
      if (!mine.length) continue;
      const tall = key === 'dj' ? ' tall' : '';
      names.append(h('div', { class: 'arr-n-geste arr-n-grow' + tall }, h('span', { text: rowName(key) })));
      const row = h('div', { class: 'arr-grow' + tall, role: 'group', 'aria-label': 'Gestes : ' + rowName(key) });
      for (const [g, i] of mine) {
        const box = h('div', { class: 'arr-geste', tabindex: 0, role: 'button', 'data-i': i, 'data-n': g.n, 'aria-pressed': String(i === selected),
          'aria-label': geText(g) + '. Flèches : déplacer ; Maj et flèches : allonger ou raccourcir ; Suppr : retirer.', title: geText(g) },
          h('i', { class: 'edge l' }), g.n === 'roll2' || g.n === 'roll4' ? h('span', { text: g.n === 'roll2' ? '1/8' : '1/16' }) : null, h('i', { class: 'edge r' }));
        place(box, g);
        row.append(box);
      }
      R.gestes.append(row);
    }
  }
  function selectGeste(i) {
    selected = i;
    for (const b of R.gestes.querySelectorAll('.arr-geste')) b.setAttribute('aria-pressed', String(+b.dataset.i === i));
    const b = geEl(i);
    if (b) b.focus({ preventScroll: true });
  }
  function removeGeste(i) {
    selected = -1;
    commit('Retirer un geste', (p) => So.setGestes(p, gestes().filter((_, k) => k !== i)));
    render();
    const next = geEl(Math.min(i, gestes().length - 1));
    if (next) { selectGeste(+next.dataset.i); }
  }
  function applyGeste(name, i, at, len) {
    let next = -1;
    commit(name, (p) => { next = So.moveGeste(p, i, at, len); });
    selected = next;
    render();
    selectGeste(next);
  }
  R.gestes.addEventListener('pointerdown', (e) => {
    const box = e.target.closest('.arr-geste'); if (!box || e.button !== 0) return;
    e.preventDefault();
    const i = +box.dataset.i, g = gestes()[i], edge = e.target.classList.contains('edge') ? (e.target.classList.contains('l') ? 'l' : 'r') : '';
    selectGeste(i);
    const x0 = e.clientX;
    let at = g.at, len = g.len, moved = false;
    const move = (ev) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      /* aimanté à la double croche ; Maj : quatre fois plus fin */
      const q = ev.shiftKey ? 64 : 16, d = (ev.clientX - x0) / ppb, snap = (x) => Math.round(x * q) / q, end = g.at + g.len;
      at = g.at; len = g.len;
      if (edge === 'r') len = clamp(snap(end + d), g.at + 1 / q, total()) - g.at;
      else if (edge === 'l') { at = clamp(snap(g.at + d), 0, end - 1 / q); len = end - at; }
      else at = clamp(snap(g.at + d), 0, Math.max(0, total() - g.len));
      place(box, { at, len, pts: g.pts && g.pts.map((q2) => [q2[0] * len / g.len, q2[1]]) });
      api.preview((p) => { p.gestes = gestes().map((o) => Object.assign({}, o)); So.moveGeste(p, i, at, len); });
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
      if (moved) applyGeste(edge ? 'Retailler un geste' : 'Déplacer un geste', i, at, len);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  });
  R.gestes.addEventListener('focusin', (e) => { const b = e.target.closest('.arr-geste'); if (b && +b.dataset.i !== selected) selectGeste(+b.dataset.i); });
  R.gestes.addEventListener('keydown', (e) => {
    const box = e.target.closest('.arr-geste'); if (!box) return;
    const i = +box.dataset.i, g = gestes()[i], d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (e.key === 'Delete' || e.key === 'Backspace') removeGeste(i);
    else if (d) {
      const step = d / (e.altKey ? 64 : 16);
      if (e.shiftKey) applyGeste('Retailler un geste', i, g.at, g.len + step);
      else applyGeste('Déplacer un geste', i, g.at + step, g.len);
    } else return;
    e.preventDefault(); e.stopPropagation();
  });

  /* ---------- Zoom ---------- */
  function setZoom(z) {
    zoom = z;
    api.store.set('zik.frise', String(z));
    render();
  }
  /* x : position à l'écran qui doit rester sur la même mesure (sinon le milieu de la frise) */
  function zoomBy(k, x) {
    const box = R.scroll.getBoundingClientRect();
    const at = x === undefined ? box.width / 2 : x - box.left, bar = (R.scroll.scrollLeft + at) / ppb;
    const low = Math.min(6, (R.scroll.clientWidth - 6) / total());
    const next = Math.round(clamp(ppb * k, Math.min(low, ppb), PPB_MAX) * 1000) / 1000;
    if (next === ppb) return;
    setZoom(next);
    R.scroll.scrollLeft = bar * ppb - at;
  }
  /* Ctrl + molette (et pincement au pavé tactile) : zoom sous le pointeur. Molette seule : défile en largeur, puis rend la main à la page. */
  R.scroll.addEventListener('wheel', (e) => {
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? R.scroll.clientWidth : 1, dy = e.deltaY * unit;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      if (dy) zoomBy(Math.exp(-clamp(dy, -100, 100) * 0.004), e.clientX);
      return;
    }
    if (e.shiftKey || Math.abs(dy) <= Math.abs(e.deltaX * unit)) return;
    const s = R.scroll, max = s.scrollWidth - s.clientWidth;
    if (max <= 1 || (dy < 0 ? s.scrollLeft <= 0 : s.scrollLeft >= max - 1)) return;
    e.preventDefault();
    s.scrollLeft += dy;
  }, { passive: false });

  /* ---------- Affichage ---------- */
  function reveal(x, w) {
    const s = R.scroll;
    if (x < s.scrollLeft || x + w > s.scrollLeft + s.clientWidth) s.scrollLeft = Math.max(0, x - 40);
  }
  function render() {
    const p = P(), n = p.chain.length, s = starts(), bars = s[n];
    anchor = clamp(anchor, 0, n - 1); focus = clamp(focus, 0, n - 1);
    /* un seul bloc choisi : il suit le motif affiché */
    if (anchor === focus && p.chain[focus] !== ui.slot && p.chain.includes(ui.slot)) anchor = focus = p.chain.indexOf(ui.slot);
    const [a, z] = range(), letter = L[ui.slot];
    const sec = bars * 4 * 60 / p.bpm;
    R.info.textContent = bars + (bars > 1 ? ' mesures, ' : ' mesure, ') + Math.floor(sec / 60) + ':' + String(Math.round(sec % 60)).padStart(2, '0');
    R.add.textContent = 'Ajouter ' + letter + ' à la fin';
    R.insert.textContent = 'Insérer ' + letter + ' avant';
    R.del.disabled = z - a + 1 >= n;
    const loop = api.loop();
    R.loop.textContent = loop ? 'Quitter la boucle' : 'Boucler';
    R.loop.title = loop ? 'Mesures ' + (loop[0] + 1) + ' à ' + Math.min(loop[1], bars) + ' répétées' : 'Répéter à l\u2019écoute les blocs choisis (ou tirez sur les numéros de mesure)';
    R.loop.setAttribute('aria-pressed', String(!!loop));
    R.loop.classList.toggle('on', !!loop);
    R.toggle.setAttribute('aria-expanded', String(open));
    R.toggle.classList.toggle('on', open);
    R.tools.hidden = !open;
    R.lanes.hidden = !open;
    const list = open ? lanes() : [];
    const room = R.scroll.clientWidth || 900;
    /* 6 px de marge : le point d'une courbe posé à la toute fin ne crée pas de défilement */
    ppb = zoom === 'tout' ? Math.floor(Math.min(200, (room - 6) / bars) * 1000) / 1000
      : zoom || Math.round(clamp(room / Math.max(bars, 16), 22, 72));
    R.fit.setAttribute('aria-pressed', String(zoom === 'tout'));
    R.fit.classList.toggle('on', zoom === 'tout');
    const next = JSON.stringify([api.loop(), p.chain, p.patterns.map((x) => [x.bars, x.name]), open ? p.auto : 0, list, ppb, a, z, focus,
      list.map((k) => So.TARGETS[k].mixer(p)), p.gestes]);
    if (next === sig) return;
    sig = next;
    const scrollLeft = R.scroll.scrollLeft, hadFocus = R.blocks.contains(document.activeElement);
    R.content.style.width = bars * ppb + 'px';
    R.ruler.textContent = '';
    barFocus = Math.min(barFocus, bars - 1);
    /* un numéro toutes les 1, 2, 4, 8… mesures : au moins 24 px entre deux, et pas de numéro coupé au bout */
    let every = 1;
    while (every * ppb < 24) every *= 2;
    const tight = ppb < 24;
    R.ruler.classList.toggle('tight', tight);
    for (let i = 0; i < bars; i++) {
      const num = i % every === 0 && (!i || (bars - i) * ppb >= 20);
      R.ruler.append(h('button', { type: 'button', 'data-bar': i, tabindex: i === barFocus ? '0' : '-1', style: 'width:' + ppb + 'px',
        class: ((tight ? num : i % 4 === 0) ? 'b4' : '') + (num ? ' num' : ''), text: num ? String(i + 1) : '', 'aria-label': 'Lire à partir de la mesure ' + (i + 1), title: 'Lire à partir de la mesure ' + (i + 1) }));
    }
    markLoop(api.loop());
    R.blocks.textContent = '';
    p.chain.forEach((pi, i) => {
      const w = p.patterns[pi].bars;
      R.blocks.append(h('div', { role: 'option', class: 'arr-block' + (w * ppb < 12 ? ' tight tiny' : w * ppb < 34 ? ' tight' : ''), draggable: 'true', 'data-i': i, 'data-p': pi,
        'aria-selected': String(i >= a && i <= z), tabindex: i === focus ? '0' : '-1', style: 'width:' + w * ppb + 'px',
        'aria-label': 'Bloc ' + (i + 1) + ' sur ' + n + ', motif ' + label(pi) + ', ' + w + ' mesure(s), à la mesure ' + (s[i] + 1),
        title: 'Motif ' + label(pi) + ', ' + w + ' mesure(s)' }, h('b', { text: L[pi] }), p.patterns[pi].name ? h('span', { text: p.patterns[pi].name }) : null));
    });
    R.names.textContent = '';
    R.names.append(h('div', { class: 'arr-n-ruler lbl', text: 'Mesure' }), h('div', { class: 'arr-n-blocks lbl', text: 'Blocs' }));
    renderGestes(R.names);
    R.lanes.textContent = '';
    for (const key of list) {
      const t = So.TARGETS[key];
      R.names.append(h('div', { class: 'arr-n-lane', 'data-name': key }, h('span', { text: t.name }),
        h('span', { class: 'row' }, btn('+ point', { class: 'btn arr-mini', 'aria-label': 'Ajouter un point : ' + t.name, onclick: () => addPoint(key) }),
          btn('Effacer', { class: 'btn arr-mini', 'aria-label': 'Effacer la courbe : ' + t.name, onclick: () => { shown.delete(key); if ((P().auto || {})[key]) commit('Effacer une courbe', (q) => So.setLane(q, key, [])); render(); } }))));
      const box = h('div', { class: 'arr-lane', 'data-key': key, role: 'group', 'aria-label': 'Courbe ' + t.name });
      R.lanes.append(box);
      drawLane(box, key, pointsOf(key));
    }
    R.scroll.scrollLeft = scrollLeft;
    if (hadFocus && R.blocks.children[focus]) R.blocks.children[focus].focus({ preventScroll: true });
    paintHead();
  }
  function paintHead() {
    for (const x of R.blocks.querySelectorAll('.playing')) x.classList.remove('playing');
    R.head.hidden = !head;
    if (!head) return;
    const s = starts(), i = head.chainIndex;
    if (i >= s.length - 1) return;
    const x = (s[i] + head.step / 16) * ppb;
    R.head.style.transform = 'translateX(' + x + 'px)';
    if (R.blocks.children[i]) R.blocks.children[i].classList.add('playing');
    if (ui.follow && drag == null) reveal(x, ppb);
  }
  if (window.ResizeObserver) new ResizeObserver(() => { if (R.scroll.clientWidth) render(); }).observe(R.scroll);

  return { el, render, head(pos) { head = pos; paintHead(); } };
};
})();
