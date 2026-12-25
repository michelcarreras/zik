/* Onglet « Partition » : la mélodie (ou la basse) des motifs, gravée et modifiable.
   Mêmes données que la groovebox ; la logique est dans score.js, la gravure est faite par VexFlow. */
(function () {
  'use strict';
  const Zik = window.Zik = window.Zik || {};
  const S = () => Zik.score;
  const NS = 'http://www.w3.org/2000/svg';
  const VENDOR = 'vendor/vexflow/vexflow-bravura.js';
  const LETTERS = 'ABCDEFGHIJKLMNOP';
  const TOP = { treble: 38, bass: 26 };               // note écrite sur la ligne du haut (fa 5, la 3)
  // tessiture jouable (hauteurs entendues) : la même que le piano-roll et la validation du projet
  const DURS = [[16, 'ronde', '\uE1D2'], [8, 'blanche', '\uE1D3'], [4, 'noire', '\uE1D5'], [2, 'croche', '\uE1D7'], [1, 'double croche', '\uE1D9']];
  const INSTRUMENTS = ['piano', 'vibes', 'rhodes', 'kalimba', 'strings'];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.flat().filter(x => x != null && x !== false));
    return n;
  }
  function svgEl(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs || {}) n.setAttribute(k, attrs[k]);
    if (parent) parent.append(n);
    return n;
  }
  const btn = (text, attrs, ...kids) => el('button', Object.assign({ type: 'button', class: 'btn', text }, attrs), ...kids);
  const press = (b, on) => { b.classList.toggle('on', !!on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); };

  let app, root, R = {};
  const opt = { view: 'one', track: 'lead', names: false, entry: false, dur: 4, dot: false };
  try { Object.assign(opt, JSON.parse(localStorage.getItem('zik.score') || '{}')); } catch (e) { /* défauts */ }
  const remember = () => { try { localStorage.setItem('zik.score', JSON.stringify(opt)); } catch (e) { /* sans stockage */ } };

  let tool = 'note', acc = null;                       // outil : note, silence, gomme ; altération du prochain geste
  let sel = null;                                      // {slot, s, explicit}
  let caret = null;                                    // {slot, step}
  let visible = false, loaded = null, raf = 0, sig = '', systems = [], actions = 0;
  let instruments = [];                               // noms des instruments, avant même le premier son
  let playKey = '', lit = [], solo = null, lastSys = null;

  /* ---------- Données ---------- */
  const project = () => app.history.get();
  const clef = () => opt.track === 'bass' ? 'bass' : 'treble';
  const shift = () => S().octaveOf(clef());           // la basse s'écrit une octave plus haut qu'elle ne sonne
  const range = () => Zik.state.RANGES[opt.track];
  const keyNow = () => S().keyInfo(project().root, project().scale);
  const slot = () => clamp((app.ui && app.ui.slot) | 0, 0, project().patterns.length - 1);
  /* « Quatre motifs » : la série de quatre qui contient le motif choisi (A à D, E à H…) */
  const bank = () => { const a = slot() - slot() % 4; return [0, 1, 2, 3].map(i => a + i).filter(i => i < project().patterns.length); };
  const slots = () => opt.view === 'four' ? bank() : [slot()];
  const patOf = i => project().patterns[i];
  const totalOf = i => patOf(i).bars * 16;
  const notesOf = i => S().events(patOf(i)[opt.track], totalOf(i));
  const noteAt = (i, s) => notesOf(i).find(e => e.s === s) || null;
  const length = () => opt.dot && opt.dur > 1 ? opt.dur * 1.5 : opt.dur;

  function commit(label, fn) { app.history.commit(label + ' (partition ' + (++actions) + ')', p => { fn(p); }); }
  const edit = (label, i, fn) => commit(label, p => fn(p.patterns[i][opt.track], p.patterns[i].bars * 16, p));
  const event = (midi, len, old) => Object.assign({ v: 0.8 }, old, { n: midi, len }, opt.track === 'bass' && !(old && 'slide' in old) ? { slide: false } : {});

  /* muette pendant la lecture : la boucle joue déjà les notes (pas de doublon) */
  function listen(midi, v = 0.8) {
    const track = opt.track;
    if (midi == null || (app.engine.playing && !app.trackOff(track))) return;
    app.ensureAudio().then(() => app.engine.preview(track, [midi], v, 0.35)).catch(() => {});
  }

  /* ---------- Chargement de VexFlow ---------- */
  function load() {
    if (loaded) return loaded;
    loaded = new Promise((ok, ko) => {
      if (window.VexFlow) return ok();
      const s = el('script', { src: VENDOR });
      s.onload = () => ok();
      s.onerror = () => { s.remove(); ko(new Error('chargement')); };
      document.head.append(s);
    }).then(() => Promise.all([document.fonts.load('30px Bravura', '\uE050'), document.fonts.load('14px Academico')]));
    loaded.catch(() => { loaded = null; });
    return loaded;
  }
  const ready = () => !!window.VexFlow && document.fonts.check('30px Bravura');

  /* ---------- Gravure ---------- */
  function measureList() {
    const key = keyNow(), out = [];
    for (const i of slots()) {
      S().notate(patOf(i)[opt.track], patOf(i).bars, key, shift()).forEach((m, b) => out.push({ slot: i, bar: b, items: m.items }));
    }
    return out;
  }

  function buildVoice(V, measure) {
    const notes = measure.items.map(it => {
      const v = S().VALUES[it.len], whole = it.rest && measure.items.length === 1;
      const spec = { clef: clef(), duration: v.dur, dots: v.dots };
      if (it.rest) {
        spec.type = 'r';
        spec.keys = [clef() === 'bass' ? (v.dur === 'w' ? 'f/3' : 'd/3') : (v.dur === 'w' ? 'd/5' : 'b/4')];
        if (whole) { spec.alignCenter = true; spec.duration = 'w'; }
      } else {
        spec.keys = ['cdefgab'[it.sp.letter] + ({ '-2': 'bb', '-1': 'b', 1: '#', 2: '##' }[it.sp.alter] || '') + '/' + it.sp.octave];
        spec.autoStem = true;
      }
      const n = new V.StaveNote(spec);
      if (v.dots) V.Dot.buildAndAttach([n], { all: true });
      if (it.acc) n.addModifier(new V.Accidental(it.acc), 0);
      return n;
    });
    const voice = new V.Voice({ numBeats: 4, beatValue: 4 }).addTickables(notes);
    return { notes, voice };
  }

  const addClef = (stave, kind) => stave.addClef(kind, 'default', kind === 'bass' ? '8vb' : undefined);

  function engrave() {
    const V = window.VexFlow, key = keyNow(), paper = R.paper;
    const avail = paper.clientWidth - 2;
    if (avail < 100) return;
    const zoom = avail < 560 ? 0.9 : 1.2, width = Math.floor(avail / zoom);
    const list = measureList(), kind = clef();

    const preamble = (time) => {
      const st = new V.Stave(0, 0, 400);
      addClef(st, kind).addKeySignature(key.spec);
      if (time) st.addTimeSignature('4/4');
      return st.getNoteStartX() + 6;
    };
    const need = list.map(m => {
      const { voice, notes } = buildVoice(V, m);
      V.Beam && S().beamGroups(m.items).forEach(g => new V.Beam(g.map(i => notes[i]), true));
      const f = new V.Formatter().joinVoices([voice]);
      return Math.ceil(Math.max(f.preCalculateMinTotalWidth([voice]) + 34, width < 500 ? 150 : 190));
    });

    // mise en systèmes : quatre mesures au plus, un motif commence toujours à la ligne
    const lines = [];
    list.forEach((m, i) => {
      const line = lines[lines.length - 1];
      const fits = line && line.slot === m.slot && line.ids.length < 4 && line.used + need[i] <= width;
      if (fits && !(line.ids.length === 2 && lineCannotTakeTwo(list, need, i, line, width))) { line.ids.push(i); line.used += need[i]; }
      else lines.push({ slot: m.slot, ids: [i], used: preamble(i === 0) + need[i] });
    });

    paper.textContent = '';
    systems = [];
    lines.forEach((line, li) => {
      const first = line.ids[0], head = preamble(first === 0);
      const box = el('div', { class: 'sc-sys' });
      const newSlot = li === 0 || lines[li - 1].slot !== line.slot;
      if (opt.view === 'four' && newSlot) box.append(el('h3', { class: 'sc-slot', text: 'Motif ' + LETTERS[line.slot] }));
      paper.append(box);
      const renderer = new V.Renderer(box, V.Renderer.Backends.SVG);
      renderer.resize(width, 160);
      const ctx = renderer.getContext();
      ctx.setFillStyle('currentColor'); ctx.setStrokeStyle('currentColor');

      const sum = line.ids.reduce((a, i) => a + need[i], 0);
      // on justifie, sans étirer à l'excès une ligne presque vide
      const room = Math.max(sum, Math.min(width - head - 2, line.ids.length * 430));
      const total = Math.max(width, Math.ceil(head + sum + 2));
      const svg = box.querySelector('svg');
      const sys = { box, svg, ctx, width: total, bars: [], notes: [], slot: line.slot };
      let x = 1, lo = Infinity, hi = -Infinity;
      for (const i of line.ids) {
        const m = list[i];
        const w = need[i] / sum * room + (i === first ? head : 0);
        const stave = new V.Stave(x, 40, w);
        if (i === first) {
          addClef(stave, kind).addKeySignature(key.spec);
          if (first === 0) stave.addTimeSignature('4/4');
        }
        const lastOfSlot = m.bar === patOf(m.slot).bars - 1;
        if (i === list.length - 1) stave.setEndBarType(V.Barline.type.END);
        else if (lastOfSlot) stave.setEndBarType(V.Barline.type.DOUBLE);
        stave.setStyle({ strokeStyle: 'currentColor', fillStyle: 'currentColor' });
        stave.setContext(ctx).draw();
        const { voice, notes } = buildVoice(V, m);
        const beams = S().beamGroups(m.items).map(g => new V.Beam(g.map(k => notes[k]), true));
        notes.forEach(n => n.setStave(stave));
        const f = new V.Formatter().joinVoices([voice]);
        f.format([voice], stave.getNoteEndX() - stave.getNoteStartX() - 12);
        voice.draw(ctx, stave);
        beams.forEach(b => b.setContext(ctx).draw());

        const top = stave.getYForLine(0);
        sys.top = top;
        const bar = { slot: m.slot, bar: m.bar, x0: x, x1: x + w, start: stave.getNoteStartX(), anchors: [], items: m.items };
        m.items.forEach((it, k) => {
          const n = notes[k];
          const centred = it.rest && m.items.length === 1;
          const cx = centred ? stave.getNoteStartX() + 12 : (n.getNoteHeadBeginX() + n.getNoteHeadEndX()) / 2;
          bar.anchors.push({ x: cx, step: it.start });
          if (it.rest) return;
          const y = top + (TOP[kind] - S().diatonic(it.sp)) * 5;
          lo = Math.max(lo === Infinity ? -Infinity : lo, y); hi = Math.min(hi === -Infinity ? Infinity : hi, y);
          sys.notes.push({ x: cx, y, slot: m.slot, s: it.src, start: m.bar * 16 + it.start, len: it.len, item: it, note: n, g: n.getSVGElement() });
        });
        bar.anchors.push({ x: stave.getNoteEndX() - 6, step: 16 });
        sys.bars.push(bar);
        x += w;
      }
      sys.end = x;
      sys.lowest = lo === Infinity ? sys.top + 40 : lo;
      sys.highest = hi === -Infinity ? sys.top : hi;
      systems.push(sys);
    });
    drawTies(V);
    for (const sys of systems) finish(sys, zoom);
    marks();
  }
  /* quatre mesures se lisent en 4, sinon 2 + 2 plutôt que 3 + 1 */
  function lineCannotTakeTwo(list, need, i, line, width) {
    const rest = list.filter((m, k) => k >= i && m.slot === line.slot);
    return rest.length === 2 && line.used + need[i] + need[i + 1] > width;
  }

  function drawTies(V) {
    const all = [];
    systems.forEach(sys => sys.notes.forEach(n => all.push({ sys, n })));
    all.forEach((a, k) => {
      if (!a.n.item.tie) return;
      const b = all[k + 1];
      if (!b) return;
      const draw = (sys, first, last) => new V.StaveTie({ firstNote: first, lastNote: last, firstIndexes: [0], lastIndexes: [0] }).setContext(sys.ctx).draw();
      if (a.sys === b.sys) draw(a.sys, a.n.note, b.n.note);
      else { draw(a.sys, a.n.note, null); draw(b.sys, null, b.n.note); }
    });
  }

  function finish(sys, zoom) {
    const names = opt.names && sys.notes.length;
    const nameY = Math.max(sys.top + 40 + 22, sys.lowest + 22);
    if (names) for (const n of sys.notes) if (!n.item.cont) {
      svgEl('text', { x: n.x, y: nameY, class: 'sc-name', 'text-anchor': 'middle' }, sys.svg).textContent = S().shortFr(n.item.midi, keyNow());
    }
    const y0 = Math.floor(Math.min(sys.top - 20, sys.highest - 38));
    const y1 = Math.ceil(Math.max(sys.top + 62, sys.lowest + 38, names ? nameY + 8 : 0));
    const h = y1 - y0;
    sys.y0 = y0; sys.h = h;
    sys.svg.setAttribute('viewBox', '0 ' + y0 + ' ' + sys.width + ' ' + h);
    sys.svg.setAttribute('width', Math.floor(sys.width * zoom));
    sys.svg.setAttribute('height', Math.ceil(h * zoom));
    sys.box.removeAttribute('style');
    sys.svg.setAttribute('style', 'width:' + Math.floor(sys.width * zoom) + 'px;max-width:100%;height:auto');
    /* VexFlow écrit du noir en dur (hampes, ligatures) : on suit la couleur du texte */
    for (const node of [sys.svg, ...sys.svg.querySelectorAll('[fill],[stroke]')]) for (const a of ['fill', 'stroke']) {
      if (/^(black|#000|#000000|#999999|#444|#444444)$/i.test(node.getAttribute(a) || '')) node.setAttribute(a, 'currentColor');
    }
    sys.svg.setAttribute('role', 'img');
    sys.svg.setAttribute('aria-label', 'Portée, motif ' + LETTERS[sys.slot] + ', mesure ' + (sys.bars[0].bar + 1) + (sys.bars.length > 1 ? ' à ' + (sys.bars[sys.bars.length - 1].bar + 1) : ''));
    sys.head = svgEl('line', { class: 'sc-head', y1: sys.top - 14, y2: sys.top + 54 }, sys.svg);
    sys.caret = svgEl('line', { class: 'sc-caret', y1: sys.top - 10, y2: sys.top + 50 }, sys.svg);
    sys.ghost = svgEl('g', { class: 'sc-ghost' }, sys.svg);
    for (const n of sys.notes) if (n.g) { n.g.classList.add('sc-note'); n.g.dataset.slot = n.slot; n.g.dataset.s = n.s; }
  }

  /* ---------- Positions ---------- */
  function xOfStep(bar, step) {
    const a = bar.anchors;
    let i = 0;
    while (i < a.length - 2 && a[i + 1].step <= step) i++;
    const p = a[i], q = a[i + 1];
    return p.x + (q.x - p.x) * (step - p.step) / (q.step - p.step);
  }
  /* Le début d'une note tombe sur un multiple de la durée choisie ; Alt : à la double croche près. */
  function stepOfX(bar, x, grid) {
    const a = bar.anchors;
    let i = 0;
    while (i < a.length - 2 && a[i + 1].x <= x) i++;
    const p = a[i], q = a[i + 1];
    const raw = p.step + (q.step - p.step) * (x - p.x) / (q.x - p.x || 1);
    for (let k = 0; k < a.length - 1; k++) if (Math.abs(a[k].x - x) <= 7 && a[k].step % grid === 0) return a[k].step;
    return clamp(Math.round(raw / grid) * grid, 0, 16 - grid);
  }
  const gridOf = len => [16, 8, 4, 2, 1].find(g => g <= len);
  /* Ramène une note écrite dans la tessiture, degré par degré : elle reste dans la gamme.
     old : hauteur actuelle d'une note ancienne hors tessiture, qu'on ne force pas à sauter. */
  function fit(midi, old) {
    let [lo, hi] = range();
    if (old != null) { lo = Math.min(lo, old); hi = Math.max(hi, old); }
    if (midi >= lo && midi <= hi) return midi;
    const key = keyNow(), edge = midi > hi ? hi : lo, dir = midi > hi ? -1 : 1;
    let d = S().diatonic(S().spell(edge + shift(), key));
    for (;;) {
      const m = S().midiOf(((d % 7) + 7) % 7, key.sig[((d % 7) + 7) % 7], Math.floor(d / 7)) - shift();
      if (m >= lo && m <= hi) return m;
      d += dir;
    }
  }
  const diatOf = midi => S().diatonic(S().spell(midi + shift(), keyNow()));
  function barAt(slotIndex, step) {
    for (const sys of systems) for (const bar of sys.bars) if (bar.slot === slotIndex && bar.bar === Math.floor(step / 16)) return { sys, bar };
    return null;
  }
  function pointer(sys, e) {
    const m = sys.svg.getScreenCTM();
    return { x: (e.clientX - m.e) / m.a, y: (e.clientY - m.f) / m.d, scale: m.a };
  }
  function systemAt(e) {
    let best = null, d = 30;
    for (const sys of systems) {
      const r = sys.svg.getBoundingClientRect();
      const dist = e.clientY < r.top ? r.top - e.clientY : e.clientY > r.bottom ? e.clientY - r.bottom : 0;
      if (dist < d) { d = dist; best = sys; }
    }
    return best;
  }
  function hitNote(sys, p, touch) {
    const dx = (touch ? 22 : 11) / p.scale, dy = (touch ? 22 : 7) / p.scale;
    let best = null, score = Infinity;
    for (const n of sys.notes) {
      const a = Math.abs(n.x - p.x), b = Math.abs(n.y - p.y);
      if (a <= Math.max(dx, 7) && b <= Math.max(dy, 6) && a + b < score) { best = n; score = a + b; }
    }
    return best;
  }
  /* Où poserait-on une note sous le pointeur ? */
  function target(sys, p, free) {
    const bar = sys.bars.find(b => p.x >= b.x0 && p.x < b.x1);
    if (!bar || p.x < bar.start - 14) return null;
    const step = bar.bar * 16 + stepOfX(bar, p.x, free ? 1 : gridOf(opt.dot ? opt.dur / 2 : opt.dur));
    let diat = TOP[clef()] - Math.round((p.y - sys.top) / 5);
    const octave = Math.floor(diat / 7), letter = diat - octave * 7;
    const key = keyNow();
    const alter = acc != null ? acc : S().alterAt({ items: bar.items }, key, diat, step % 16);
    let midi = S().midiOf(letter, alter, octave) - shift();
    const fitted = fit(midi);
    if (fitted !== midi) { midi = fitted; diat = diatOf(midi); }
    return { sys, bar, slot: bar.slot, step, diat, midi, alter };
  }

  function ghost(t, len) {
    for (const s of systems) s.ghost.textContent = '';
    if (!t) { R.live.textContent = ''; return; }
    const { sys, bar } = t, x = xOfStep(bar, t.step % 16), y = sys.top + (TOP[clef()] - t.diat) * 5;
    for (let ly = sys.top - 10; ly >= y - 1; ly -= 10) svgEl('line', { x1: x - 10, x2: x + 10, y1: ly, y2: ly }, sys.ghost);
    for (let ly = sys.top + 50; ly <= y + 1; ly += 10) svgEl('line', { x1: x - 10, x2: x + 10, y1: ly, y2: ly }, sys.ghost);
    const glyph = (txt, gx, gy) => { svgEl('text', { x: gx, y: gy, class: 'sc-glyph', 'text-anchor': 'middle' }, sys.ghost).textContent = txt; };
    if (tool === 'erase') return;
    if (tool === 'rest') { glyph({ 16: '\uE4E3', 8: '\uE4E4', 4: '\uE4E5', 2: '\uE4E6', 1: '\uE4E7' }[opt.dur], x, sys.top + 20); return; }
    svgEl('ellipse', { cx: x, cy: y, rx: 6, ry: 4.4, transform: 'rotate(-20 ' + x + ' ' + y + ')', class: len >= 8 ? 'open' : 'full' }, sys.ghost);
    if (len < 16) { const up = y > sys.top + 20; svgEl('line', { x1: x + (up ? 5.6 : -5.6), x2: x + (up ? 5.6 : -5.6), y1: y, y2: y + (up ? -32 : 32) }, sys.ghost); }
    if (acc != null) glyph({ '-1': '\uE260', 0: '\uE261', 1: '\uE262' }[acc], x - 16, y);
    R.live.textContent = S().nameFr(t.midi, keyNow()) + ', mesure ' + (bar.bar + 1) + ', temps ' + temps(t.step);
  }
  const temps = s => {
    const beat = Math.floor(s % 16 / 4) + 1, sub = s % 4;
    return beat + ['', ' et quart', ' et demi', ' et trois quarts'][sub];
  };

  /* ---------- Sélection, curseur, informations ---------- */
  function marks() {
    if (sel && (!slots().includes(sel.slot) || !noteAt(sel.slot, sel.s))) sel = null;
    if (caret && (!slots().includes(caret.slot) || caret.step > totalOf(caret.slot))) caret = null;
    if (opt.entry && !caret) caret = { slot: slots()[0], step: 0 };
    for (const sys of systems) {
      for (const n of sys.notes) if (n.g) n.g.classList.toggle('sc-sel', !!sel && n.slot === sel.slot && n.s === sel.s);
      sys.caret.classList.remove('on');
    }
    if (caret) {
      const at = barAt(caret.slot, Math.min(caret.step, totalOf(caret.slot) - 1));
      if (at) {
        const x = caret.step >= totalOf(caret.slot) ? at.bar.x1 - 4 : xOfStep(at.bar, caret.step % 16) - 9;
        at.sys.caret.setAttribute('x1', x); at.sys.caret.setAttribute('x2', x);
        at.sys.caret.classList.add('on');
      }
    }
    info();
  }
  function info() {
    const e = sel && noteAt(sel.slot, sel.s);
    R.del.hidden = !e;
    R.tie.disabled = !e;
    const empty = slots().every(i => !notesOf(i).length);
    R.hint.hidden = !empty;
    R.info.textContent = e
      ? S().nameFr(e.n, keyNow()) + ', ' + S().durationFr(e.s, e.len) + ' (motif ' + LETTERS[sel.slot] + ', mesure ' + (Math.floor(e.s / 16) + 1) + ', temps ' + temps(e.s) + ')'
      : empty ? '' : (Zik.touch() ? 'Touchez' : 'Cliquez') + ' la portée pour écrire.';
  }
  function select(slotIndex, s, explicit) {
    sel = { slot: slotIndex, s, explicit };
    if (explicit) caret = opt.entry || caret ? { slot: slotIndex, step: s } : null;
    marks();
  }

  /* ---------- Gestes d'écriture ---------- */
  function put(slotIndex, step, midi) {
    const len = Math.min(length(), totalOf(slotIndex) - step);
    if (len <= 0) return;
    sel = { slot: slotIndex, s: step, explicit: false };
    caret = { slot: slotIndex, step: step + len };
    setAcc(null);
    edit('Poser une note', slotIndex, (a, total) => S().place(a, total, step, event(midi, len)));
    advanceSlot();
    marks();
    listen(midi);
  }
  function rest(slotIndex, step) {
    const len = Math.min(length(), totalOf(slotIndex) - step);
    if (len <= 0) return;
    sel = null;
    caret = { slot: slotIndex, step: step + len };
    edit('Poser un silence', slotIndex, (a, total) => S().erase(a, total, step, len));
    advanceSlot();
    marks();
  }
  function advanceSlot() {
    if (caret && opt.view === 'four' && caret.step >= totalOf(caret.slot) && caret.slot < slots()[slots().length - 1]) caret = { slot: caret.slot + 1, step: 0 };
  }
  function remove() {
    if (!sel) return;
    const { slot: i, s } = sel;
    sel = null;
    if (caret) caret = { slot: i, step: s };
    edit('Supprimer une note', i, a => { a[s] = null; });
  }
  function modify(label, fn) {
    if (!sel) return;
    const { slot: i, s } = sel, e = noteAt(i, s);
    if (e) edit(label, i, (a, total) => fn(a, total, e));
  }
  function setPitch(midi) {
    const e = sel && noteAt(sel.slot, sel.s);
    if (!e) return;
    midi = fit(midi, e.n);
    if (midi === e.n) return;
    modify('Changer la hauteur', (a, total, e) => { a[e.s] = Object.assign({}, a[e.s], { n: midi }); });
    listen(midi, e.v);
  }
  function move(dir, chromatic, octave) {
    const e = sel && noteAt(sel.slot, sel.s);
    if (!e) return;
    if (octave) return setPitch(e.n + 12 * dir);
    if (chromatic) return setPitch(e.n + dir);
    const key = keyNow(), diat = diatOf(e.n) + dir;
    const letter = ((diat % 7) + 7) % 7;
    setPitch(S().midiOf(letter, key.sig[letter], Math.floor(diat / 7)) - shift());
  }
  function neighbour(dir) {
    const all = [];
    for (const i of slots()) for (const e of notesOf(i)) all.push({ slot: i, s: e.s, n: e.n, v: e.v });
    if (!all.length) return;
    const at = sel || caret;
    const pos = at ? at.slot * 64 + (sel ? sel.s : caret.step - (dir > 0 ? 0.5 : 0)) : dir > 0 ? -1 : 1e9;
    const next = dir > 0 ? all.find(e => e.slot * 64 + e.s > pos) : all.filter(e => e.slot * 64 + e.s < pos).pop();
    if (!next) return;
    select(next.slot, next.s, true);
    listen(next.n, next.v);
    reveal(next.slot, next.s);
  }
  function reveal(i, step) {
    const at = barAt(i, step);
    if (at) at.sys.box.scrollIntoView({ block: 'nearest', behavior: 'auto' });
  }
  /* saisie au clavier : la note la plus proche de la précédente */
  function type(letter) {
    if (!caret) caret = sel ? { slot: sel.slot, step: sel.s } : { slot: slots()[0], step: 0 };
    if (caret.step >= totalOf(caret.slot)) { app.toast('Fin du motif. Allongez-le avec « Mesures », ou revenez en arrière avec ' + (Zik.touch() ? '« Précédente ».' : 'la flèche gauche.')); return; }
    const key = keyNow(), before = notesOf(caret.slot).filter(e => e.s < caret.step).pop();
    const ref = before ? diatOf(before.n) : clef() === 'bass' ? 22 : 34;
    let octave = Math.floor(ref / 7);
    const d = octave * 7 + letter - ref;
    if (d > 3) octave--; else if (d < -3) octave++;
    const diat = octave * 7 + letter;
    const at = barAt(caret.slot, caret.step);
    const alter = acc != null ? acc : at ? S().alterAt({ items: at.bar.items }, key, diat, caret.step % 16) : key.sig[letter];
    const i = caret.slot, step = caret.step;
    put(i, step, fit(S().midiOf(letter, alter, octave) - shift()));
    reveal(i, step);
  }
  function silence() {
    if (sel && sel.explicit) return remove();
    if (!caret) caret = { slot: slots()[0], step: 0 };
    if (caret.step >= totalOf(caret.slot)) return;
    rest(caret.slot, caret.step);
  }
  /* liaison : la note dure la valeur choisie en plus, ou absorbe la même note qui suit */
  function tie() {
    const e = sel && noteAt(sel.slot, sel.s);
    if (!e) return app.toast('Choisissez d\u2019abord la note à prolonger.');
    const next = notesOf(sel.slot).find(x => x.s > e.s), end = e.s + e.len;
    let len;
    if (next && next.s === end && next.n === e.n) len = e.len + next.len;
    else len = Math.min(e.len + length(), (next ? next.s : totalOf(sel.slot)) - e.s);
    if (len === e.len) return app.toast('Pas de place après cette note : supprimez ou déplacez la suivante.');
    caret = caret ? { slot: sel.slot, step: e.s + len } : null;
    modify('Liaison', (a, total) => {
      if (next && next.s === end && next.n === e.n) a[next.s] = null;
      a[e.s] = Object.assign({}, a[e.s], { len });
    });
  }
  function setDur(d, dot) {
    opt.dur = d; opt.dot = dot && d > 1;
    if (tool === 'erase') tool = 'note';
    remember();
    paintPalette();
    if (sel && sel.explicit) {
      const e = noteAt(sel.slot, sel.s);
      if (e) modify('Changer la durée', (a, total) => S().place(a, total, e.s, Object.assign({}, a[e.s], { len: length() })));
    }
  }
  function setAcc(a) { acc = a; paintPalette(); }
  function accidental(a) {
    const e = sel && sel.explicit && noteAt(sel.slot, sel.s);
    if (!e) return setAcc(acc === a ? null : a);
    const sp = S().spell(e.n + shift(), keyNow());
    setPitch(S().midiOf(sp.letter, a, sp.octave) - shift());
  }
  function setTool(t) { tool = tool === t ? 'note' : t; paintPalette(); }

  /* ---------- Pointeur ---------- */
  let gesture = null;
  let lastHit = null;                                  // pour le double-clic
  const removeHit = hit => { lastHit = null; sel = { slot: hit.slot, s: hit.s }; remove(); };
  function onDown(e) {
    if (e.button !== 0) return;
    const sys = systemAt(e);
    if (!sys) return;
    const p = pointer(sys, e), touch = e.pointerType !== 'mouse';
    const hit = hitNote(sys, p, touch);
    if (document.activeElement && document.activeElement.tagName === 'SELECT') document.activeElement.blur();
    const now = performance.now();
    if (hit && !touch && tool === 'note' && lastHit && lastHit.slot === hit.slot && lastHit.s === hit.s && now - lastHit.t < 450) { e.preventDefault(); removeHit(hit); return; }
    lastHit = hit ? { slot: hit.slot, s: hit.s, t: now } : null;
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, sys, hit, touch, moved: false, to: null };
    if (!touch) e.preventDefault();
    if (hit && tool === 'note') {
      const ev = noteAt(hit.slot, hit.s);
      gesture.ev = ev;
      gesture.offset = p.x - hit.x;
      select(hit.slot, hit.s, true);
      if (ev && !touch) listen(ev.n, ev.v);   // au doigt : au lever, voir onUp
      try { R.paper.setPointerCapture(e.pointerId); } catch (err) { /* sans capture */ }
    }
  }
  function onMove(e) {
    const g = gesture;
    if (!g) {
      if (e.pointerType !== 'mouse' || !systems.length) return;
      const sys = systemAt(e);
      if (!sys) return ghost(null);
      const p = pointer(sys, e), hit = hitNote(sys, p, false);
      R.paper.classList.toggle('over-note', !!hit);
      ghost(hit && tool !== 'erase' ? null : target(sys, p, e.altKey), length());
      return;
    }
    if (e.pointerId !== g.id) return;
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) < 5) return;
    g.moved = true;
    lastHit = null;
    if (!g.hit || !g.ev || tool !== 'note') return;
    const sys = systemAt(e) || g.sys;
    const p = pointer(sys, e), steps = Math.round((e.clientY - g.y) / p.scale / 5);
    const horizontal = Math.abs(e.clientX - g.x) > 9 || sys !== g.sys;
    const key = keyNow(), from = diatOf(g.ev.n);
    const bar = sys.bars.find(b => p.x >= b.x0 && p.x < b.x1);
    let step = g.ev.s, at = barAt(g.hit.slot, g.ev.s);
    if (horizontal && bar) {
      const grid = e.altKey ? 1 : Math.min(gridOf(g.ev.len), g.ev.s % 4 ? g.ev.s % 2 ? 1 : 2 : 16);
      step = bar.bar * 16 + stepOfX(bar, p.x - g.offset, grid);
      at = { sys, bar };
    }
    if (!at) return;
    let diat = from - (sys === g.sys ? steps : Math.round((p.y - sys.top - (TOP[clef()] - from) * 5) / 5));
    const letter = ((diat % 7) + 7) % 7;
    let midi = diat === from ? g.ev.n : S().midiOf(letter, key.sig[letter], Math.floor(diat / 7)) - shift();
    const fitted = fit(midi, g.ev.n);
    if (fitted !== midi) { midi = fitted; diat = diatOf(midi); }
    if (midi !== (g.to ? g.to.midi : g.ev.n)) listen(midi, g.ev.v);
    g.to = { slot: at.bar.slot, step, midi };
    ghost({ sys: at.sys, bar: at.bar, slot: at.bar.slot, step, diat, midi }, g.ev.len);
  }
  function onUp(e) {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    gesture = null;
    ghost(null);
    if (g.hit) {
      if (tool === 'erase') { if (!g.moved) { sel = { slot: g.hit.slot, s: g.hit.s }; remove(); } return; }
      if (tool === 'rest') { if (!g.moved) rest(g.hit.slot, g.hit.start); return; }
      const to = g.to, ev = g.ev;
      if (g.touch && !g.moved && ev) listen(ev.n, ev.v);
      if (!to || !ev || (to.slot === g.hit.slot && to.step === ev.s && to.midi === ev.n)) return;
      sel = { slot: to.slot, s: to.step, explicit: true };
      if (caret) caret = { slot: to.slot, step: to.step };
      commit('Déplacer une note', p => {
        const src = p.patterns[g.hit.slot], dst = p.patterns[to.slot];
        const old = src[opt.track][ev.s], mod = Zik.steps.get(src, opt.track, ev.s);
        src[opt.track][ev.s] = null;
        Zik.steps.set(src, opt.track, ev.s, null);
        S().place(dst[opt.track], dst.bars * 16, to.step, Object.assign({}, old, { n: to.midi, len: ev.len }));
        Zik.steps.set(dst, opt.track, to.step, mod);
      });
      return;
    }
    if (g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 9) return;
    const p = pointer(g.sys, e), t = target(g.sys, p, e.altKey);
    if (!t) { sel = null; marks(); return; }
    if (tool === 'erase') { sel = null; marks(); return; }
    if (tool === 'rest') return rest(t.slot, t.step);
    put(t.slot, t.step, t.midi);
  }
  function onCancel() { gesture = null; ghost(null); }
  function onMenu(e) {
    const sys = systemAt(e);
    const hit = sys && hitNote(sys, pointer(sys, e), false);
    if (!hit) return;
    e.preventDefault();
    gesture = null;
    removeHit(hit);
  }

  /* ---------- Clavier ---------- */
  function onKey(e) {
    if (!visible || e.defaultPrevented || document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t && (t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type !== 'checkbox') || t.getAttribute('role') === 'slider')) return;
    const k = e.key, mod = e.ctrlKey || e.metaKey;
    const done = () => e.preventDefault();
    if (k === 'ArrowUp' || k === 'ArrowDown') {
      if (!sel) return;
      done(); move(k === 'ArrowUp' ? 1 : -1, e.shiftKey, mod);
      return;
    }
    if (mod || e.altKey) return;
    if (k === 'ArrowLeft' || k === 'ArrowRight') { done(); neighbour(k === 'ArrowRight' ? 1 : -1); return; }
    if ((k === 'Delete' || k === 'Backspace') && sel) { done(); remove(); return; }
    if (k === 'Escape') { sel = null; if (!opt.entry) caret = null; tool = 'note'; setAcc(null); marks(); return; }
    const digit = /^(?:Digit|Numpad)([0-5])$/.exec(e.code);
    if (digit) { done(); if (digit[1] === '0') silence(); else setDur(DURS[+digit[1] - 1][0], opt.dot); return; }
    if (k === '.') { done(); setDur(opt.dur, !opt.dot); return; }
    const letter = k.length === 1 ? 'cdefgab'.indexOf(k.toLowerCase()) : -1;
    if (letter >= 0) { done(); if (!e.repeat) type(letter); return; }
    if (k === 'r' || k === 'R') { done(); silence(); }
    else if (k === 'l' || k === 'L') { done(); tie(); }
  }

  /* ---------- Lecture ---------- */
  function clearPlaying() {
    for (const g of lit) g.classList.remove('sc-playing');
    lit = []; playKey = ''; lastSys = null;
    for (const s of systems) if (s.head) s.head.classList.remove('on');
  }
  function follow() {
    const eng = app.engine;
    if (solo && solo.started && eng && !eng.playing) endSolo();
    if (solo && eng && eng.playing) solo.started = true;
    if (!eng || !eng.playing) { if (playKey) clearPlaying(); return; }
    const pos = eng.position();
    if (!pos || pos.playing === false) return;
    const step = Math.floor(pos.step), key = pos.slot + ':' + step;
    if (key === playKey) return;
    clearPlaying();
    playKey = key;
    if (!slots().includes(pos.slot)) return;
    const e = notesOf(pos.slot).find(x => x.s <= step && step < x.s + x.len);
    const at = barAt(pos.slot, step);
    for (const sys of systems) for (const n of sys.notes) if (e && n.g && n.slot === pos.slot && n.s === e.s) { n.g.classList.add('sc-playing'); lit.push(n.g); }
    if (!at) return;
    const x = xOfStep(at.bar, step % 16);
    at.sys.head.setAttribute('x1', x); at.sys.head.setAttribute('x2', x);
    at.sys.head.classList.add('on');
    if (lastSys !== at.sys) {
      const r = at.sys.box.getBoundingClientRect();
      const top = (document.querySelector('#top') || { getBoundingClientRect: () => ({ bottom: 0 }) }).getBoundingClientRect().bottom;
      if (!gesture && (r.top < Math.max(0, top) || r.bottom > innerHeight - 60)) at.sys.box.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
      lastSys = at.sys;
    }
  }
  function loop() {
    raf = 0;
    if (!visible) return;
    try { follow(); } catch (e) { console.warn(e); }
    raf = requestAnimationFrame(loop);
  }

  /* Écoute de la piste seule : le projet n'est pas modifié, seul le moteur reçoit la variante. */
  function pushSolo() {
    if (!solo || !app.engine) return;
    const p = structuredClone(project());
    for (const k in p.mix) p.mix[k].solo = false;
    p.mix[solo.track].solo = true; p.mix[solo.track].mute = false;
    app.engine.setProject(p);
  }
  function endSolo() {
    if (!solo) return;
    const s = solo;
    solo = null;
    press(R.solo, false);
    if (app.engine) app.engine.setProject(project());
    if (s.own && app.engine && app.engine.playing && app.stop) app.stop();
  }
  function toggleSolo() {
    if (solo) return endSolo();
    const already = !!(app.engine && app.engine.playing);
    solo = { track: opt.track, own: !already, started: already };
    press(R.solo, true);
    app.ensureAudio().then(() => {
      if (!solo) return;
      pushSolo();
      if (!app.engine.playing && app.play) app.play();
    }).catch(() => endSolo());
  }

  /* ---------- Sons ---------- */
  function soundOptions() {
    const man = app.engine && app.engine.manifest;
    const inst = ((man && man.instruments && man.instruments.length ? man.instruments : instruments) || []).slice().sort((a, b) => {
      const i = x => { const k = INSTRUMENTS.indexOf(x.id); return k < 0 ? 99 : k; };
      return i(a) - i(b);
    });
    const synths = Zik.state.SYNTH_PRESETS.filter(x => x.role === opt.track);
    const cur = project().sound[opt.track];
    const mine = man && man.instruments.some(x => x.user) ? [] : (Zik.banks ? Zik.banks.userInstruments() : []);
    const groups = [['Instruments', [...inst, ...mine].map(x => ['smp:' + x.id, x.name])], ['Synthés', synths.map(x => [x.id, x.name])]];
    if (!groups.some(g => g[1].some(o => o[0] === cur))) groups.unshift(['Actuel', [[cur, 'Son choisi ailleurs']]]);
    const mark = JSON.stringify(groups);
    if (R.sound.dataset.sig !== mark) {
      R.sound.dataset.sig = mark;
      R.sound.textContent = '';
      for (const [label, list] of groups) if (list.length) R.sound.append(el('optgroup', { label }, list.map(([value, text]) => el('option', { value, text }))));
      R.sound.append(el('option', { value: 'import', text: 'Importer\u2026' }));
    }
    R.sound.value = cur;
  }
  function chooseSound() {
    const value = R.sound.value, track = opt.track;
    if (value === 'import') { R.sound.value = project().sound[track]; app.importSounds(); return; }
    commit('Choisir un son', p => {
      p.sound[track] = value;
      const pre = Zik.state.SYNTH_PRESETS.find(x => x.id === value);
      if (pre) p.params[track] = structuredClone(pre.p);
    });
    app.ensureAudio().then(async () => {
      await app.engine.loadFor(project(), () => {});
      const e = sel && noteAt(sel.slot, sel.s);
      app.engine.preview(track, [e ? e.n : track === 'bass' ? 45 : 72], 0.8, 0.4);
    }).catch(() => {});
  }

  /* ---------- Fichiers ---------- */
  const fileName = ext => ((project().name || 'zik').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).toLowerCase() || 'zik') +
    '-' + (opt.track === 'bass' ? 'basse' : 'melodie') + '.' + ext;
  const save = (name, blob) => app.save(name, blob).then(m => app.toast(m), e => app.toast((e && e.message) || 'Enregistrement impossible.'));

  function scoreSvg() {
    if (!systems.length) return null;
    const W = Math.max(...systems.map(s => s.width)) + 40;
    const fonts = window.ZikFontData || {};
    const css = ['Bravura', 'Academico'].filter(n => fonts[n]).map(n => '@font-face{font-family:' + n + ';src:url(' + fonts[n] + ') format("woff2")}').join('') +
      '.sc-name{font:11px sans-serif;fill:#000;stroke:none}';
    const ser = new XMLSerializer();
    let y = 56, body = '';
    let last = -1;
    for (const sys of systems) {
      if (opt.view === 'four' && sys.slot !== last) { body += '<text x="20" y="' + (y + 14) + '" font-family="sans-serif" font-size="14" font-weight="bold">Motif ' + LETTERS[sys.slot] + '</text>'; y += 20; }
      last = sys.slot;
      const copy = sys.svg.cloneNode(true);
      copy.querySelectorAll('.sc-head,.sc-caret,.sc-ghost').forEach(x => x.remove());
      copy.querySelectorAll('.sc-sel,.sc-playing').forEach(x => x.classList.remove('sc-sel', 'sc-playing'));
      copy.setAttribute('x', 20); copy.setAttribute('y', y);
      copy.setAttribute('width', sys.width); copy.setAttribute('height', sys.h);
      body += ser.serializeToString(copy);
      y += sys.h + 10;
    }
    const title = (project().name || 'Zik byMdS').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
    return '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="' + NS + '" width="' + W + '" height="' + y + '" viewBox="0 0 ' + W + ' ' + y + '" color="#000">' +
      '<style>' + css + '</style><rect width="100%" height="100%" fill="#fff"/><text x="' + W / 2 + '" y="34" text-anchor="middle" font-family="sans-serif" font-size="20">' + title + '</text>' + body + '</svg>\n';
  }
  function exportSvg() {
    const s = scoreSvg();
    if (!s) return app.toast('La partition n\u2019est pas encore affichée.');
    save(fileName('svg'), new Blob([s], { type: 'image/svg+xml' }));
  }
  function exportXml() {
    const p = project();
    const xml = S().musicXML({
      title: p.name, part: opt.track === 'bass' ? 'Basse' : 'Mélodie', bpm: p.bpm, root: p.root, scale: p.scale, clef: clef(),
      patterns: slots().map(i => ({ bars: p.patterns[i].bars, lead: p.patterns[i][opt.track], label: opt.view === 'four' ? LETTERS[i] : '' }))
    });
    save(fileName('musicxml'), new Blob([xml], { type: 'application/vnd.recordare.musicxml+xml' }));
  }
  async function clearAll() {
    const list = slots(), what = opt.track === 'bass' ? 'la basse' : 'la mélodie';
    if (list.every(i => !notesOf(i).length)) return app.toast('La partition est déjà vide.');
    const where = opt.view === 'four' ? 'des quatre motifs' : 'du motif ' + LETTERS[list[0]];
    if (!await app.confirm('Effacer ' + what + ' ' + where + ' ? Annuler permet de la retrouver.')) return;
    sel = null; caret = null;
    commit('Vider la partition', p => { for (const i of list) p.patterns[i][opt.track] = Array(64).fill(null); });
  }

  /* ---------- Affichage ---------- */
  function paintPalette() {
    if (!R.durs) return;
    for (const [d, b] of R.durs) press(b, opt.dur === d && tool !== 'erase');
    press(R.dot, opt.dot); R.dot.disabled = opt.dur === 1;
    press(R.rest, tool === 'rest'); press(R.erase, tool === 'erase');
    for (const [a, b] of R.accs) press(b, acc === a);
  }
  function update() {
    if (!visible) return;
    const p = project();
    for (const [v, b] of R.views) press(b, opt.view === v);
    for (const [v, b] of R.tracks) press(b, opt.track === v);
    R.slots.forEach((b, i) => { press(b, i === slot()); b.hidden = i >= p.patterns.length; });
    // avec plus de quatre motifs, le choix reste visible pour changer de série
    R.slotBox.hidden = opt.view === 'four' && p.patterns.length <= 4;
    for (const [n, b] of R.bars) press(b, p.patterns[slot()].bars === n);
    R.solo.textContent = opt.track === 'bass' ? 'Écouter la basse seule' : 'Écouter la mélodie seule';
    press(R.names, opt.names); press(R.entry, opt.entry);
    R.keys.hidden = !opt.entry;
    paintPalette();
    soundOptions();
    if (!ready()) return;
    const next = JSON.stringify([opt.view, opt.track, opt.names, p.root, p.scale, R.paper.clientWidth,
      slots().map(i => [i, p.patterns[i].bars, p.patterns[i][opt.track].slice(0, p.patterns[i].bars * 16).map(e => e ? [e.n, e.len] : 0)])]);
    if (next !== sig) {
      sig = next;
      // la page ne doit pas sauter pendant qu'on regrave
      R.paper.style.minHeight = R.paper.offsetHeight + 'px';
      clearPlaying();
      try { engrave(); }
      catch (e) { console.error(e); sig = ''; R.paper.textContent = 'La partition n\u2019a pas pu être dessinée.'; }
      R.paper.style.minHeight = '';
    } else marks();
  }
  function setView(v) { opt.view = v; sel = null; caret = null; remember(); update(); }
  function setTrack(t) { endSolo(); opt.track = t; sel = null; caret = null; remember(); update(); }
  function setSlot(i) { sel = null; caret = null; app.setSlot(i); update(); }
  function setBars(n) {
    const i = slot();
    commit('Longueur du motif', p => {
      const pat = p.patterns[i], old = pat.bars;
      pat.bars = n;
      if (n <= old) return;
      // comme dans la groovebox : un motif allongé répète ce qu'il contenait
      const arrs = [...Object.values(pat.drums), pat.bass, pat.chords, pat.lead, pat.slices].filter(Boolean);
      if (!arrs.every(a => a.slice(old * 16, n * 16).every(x => !x))) return;
      for (const a of arrs) for (let s = old * 16; s < n * 16; s++) a[s] = structuredClone(a[s % (old * 16)]);
      for (const key of Zik.steps.KEYS) for (let s = old * 16; s < n * 16; s++) Zik.steps.set(pat, key, s, Zik.steps.get(pat, key, s % (old * 16)));
    });
  }

  function mount(host, a) {
    app = a; root = host;
    const seg = list => el('span', { class: 'seg' }, list);
    R.views = [['one', btn('Motif', { onclick: () => setView('one') })], ['four', btn('Quatre motifs', { onclick: () => setView('four') })]];
    R.tracks = [['lead', btn('Mélodie', { onclick: () => setTrack('lead') })], ['bass', btn('Basse', { onclick: () => setTrack('bass') })]];
    R.slots = Array.from(LETTERS, (x, i) => btn(LETTERS[i], { class: 'btn sc-slotbtn', 'aria-label': 'Motif ' + LETTERS[i], onclick: () => setSlot(i) }));
    R.bars = [1, 2, 4].map(n => [n, btn(String(n), { 'data-bars': n, 'aria-label': n + ' mesure(s)', onclick: () => setBars(n) })]);
    R.slotBox = el('span', { class: 'row' }, seg(R.slots), el('span', { class: 'sc-bars' }, el('span', { class: 'lbl', text: 'Mesures' }), seg(R.bars.map(x => x[1]))));
    R.sound = el('select', { class: 'select sc-sound', 'aria-label': 'Son de la piste', onchange: chooseSound });
    R.solo = btn('Écouter la mélodie seule', { id: 'sc-solo', onclick: toggleSolo });
    const bar = el('div', { class: 'panel row sc-bar' }, seg(R.views.map(x => x[1])), R.slotBox, seg(R.tracks.map(x => x[1])),
      el('label', { class: 'row' }, el('span', { class: 'lbl', text: 'Son' }), R.sound), R.solo);

    const tile = (glyph, label, attrs) => btn('', Object.assign({ class: 'btn sc-tile', 'aria-label': label, title: label }, attrs),
      el('span', { class: 'sc-g', 'aria-hidden': 'true', text: glyph }), el('span', { class: 'sc-t', text: label }));
    R.durs = DURS.map(([d, name, g], i) => [d, tile(g, name, { 'data-dur': d, title: name + ' (touche ' + (i + 1) + ')', onclick: () => setDur(d, opt.dot) })]);
    R.dot = tile('\uE1E7', 'pointée', { id: 'sc-dot', onclick: () => setDur(opt.dur, !opt.dot) });
    R.rest = tile('\uE4E5', 'silence', { id: 'sc-rest', onclick: () => { if (sel && sel.explicit) return remove(); if (opt.entry) return silence(); setTool('rest'); } });
    R.accs = [[1, tile('\uE262', 'dièse', { onclick: () => accidental(1) })], [-1, tile('\uE260', 'bémol', { onclick: () => accidental(-1) })], [0, tile('\uE261', 'bécarre', { onclick: () => accidental(0) })]];
    R.tie = btn('Liaison', { id: 'sc-tie', class: 'btn sc-tile', title: 'Prolonge la note choisie de la durée sélectionnée (L)', onclick: tie });
    R.erase = btn('Gomme', { id: 'sc-erase', class: 'btn sc-tile', onclick: () => setTool('erase') });
    R.entry = btn(Zik.touch() ? 'Saisie pas à pas' : 'Saisie au clavier', { id: 'sc-entry', onclick: () => { opt.entry = !opt.entry; if (!opt.entry) caret = null; remember(); update(); } });
    R.names = btn('Noms des notes', { id: 'sc-names', onclick: () => { opt.names = !opt.names; remember(); update(); } });
    const palette = el('div', { class: 'panel row sc-palette', role: 'toolbar', 'aria-label': 'Durées et signes' },
      el('span', { class: 'sc-group' }, R.durs.map(x => x[1]), R.dot, R.rest),
      el('span', { class: 'sc-group' }, R.accs.map(x => x[1]), R.tie, R.erase),
      el('span', { class: 'sc-group' }, R.entry, R.names));

    R.paper = el('div', { class: 'sc-paper' });
    R.paper.textContent = 'Chargement de la partition';
    R.hint = el('p', { class: 'sc-hint', text: 'La partition est vide : choisissez une durée puis touchez la portée, ou tapez les lettres A à G au clavier (A = la).' });
    if (Zik.touch()) R.hint.textContent = 'La partition est vide : choisissez une durée puis touchez la portée.';
    R.info = el('span', { class: 'sc-info', role: 'status' });
    R.live = el('span', { class: 'lbl sc-live', 'aria-hidden': 'true' });
    R.del = btn('Supprimer', { id: 'sc-del', onclick: remove });
    const help = el('p', { class: 'drop-note sc-help', text: (Zik.touch() ? 'Touchez une note pour la choisir, puis « Supprimer » pour l\u2019effacer. Glissez-la pour la déplacer. Une note commence sur un multiple de sa durée.'
      : 'Clic sur une note : la choisir. Glisser : la déplacer. Double-clic, clic droit ou Suppr : l\u2019effacer. Une note commence sur un multiple de sa durée (Alt : à la double croche près).') +
      ' La basse s\u2019écrit une octave au-dessus de ce qu\u2019on entend (8vb).' });
    R.keys = el('div', { class: 'panel sc-keys', role: 'toolbar', 'aria-label': 'Saisie des notes' },
      ['do', 'ré', 'mi', 'fa', 'sol', 'la', 'si'].map((n, i) => btn(n, { 'data-letter': i, onclick: () => type(i) })),
      btn('silence', { onclick: () => { sel = null; silence(); } }),
      btn('Précédente', { onclick: () => neighbour(-1) }), btn('Suivante', { onclick: () => neighbour(1) }),
      btn('Plus haut', { onclick: () => move(1) }), btn('Plus bas', { onclick: () => move(-1) }),
      btn('Octave -', { onclick: () => move(-1, false, true) }), btn('Octave +', { onclick: () => move(1, false, true) }));

    R.paper.addEventListener('contextmenu', onMenu);
    R.paper.addEventListener('pointerdown', onDown);
    R.paper.addEventListener('pointermove', onMove);
    R.paper.addEventListener('pointerup', onUp);
    R.paper.addEventListener('pointercancel', onCancel);
    R.paper.addEventListener('pointerleave', () => { if (!gesture) ghost(null); });
    // le doigt posé sur une note la déplace ; ailleurs, la page défile
    R.paper.addEventListener('touchstart', e => {
      if (tool !== 'note' || e.touches.length !== 1) return;
      const t = e.touches[0], sys = systemAt(t);
      if (sys && hitNote(sys, pointer(sys, t), true)) e.preventDefault();
    }, { passive: false });

    root.append(bar, palette, R.paper,
      el('div', { class: 'row sc-status' }, R.info, R.del, el('span', { class: 'grow' }), R.live), help, R.hint, R.keys,
      el('div', { class: 'panel row sc-files' }, el('span', { class: 'lbl', text: 'Exporter' }),
        btn('Partition (.svg)', { id: 'sc-svg', onclick: exportSvg }), btn('MusicXML (.musicxml)', { id: 'sc-xml', onclick: exportXml }),
        el('span', { class: 'grow' }), btn('Vider la partition', { id: 'sc-clear', onclick: clearAll })));

    fetch('samples/manifest-acoustic.json').then(r => r.json()).then(m => { instruments = m.instruments || []; if (visible) soundOptions(); }).catch(() => {});
    app.history.on(() => { pushSolo(); update(); });
    document.addEventListener('keydown', onKey);
    if (window.ResizeObserver) {
      let timer = 0;
      new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(update, 80); }).observe(R.paper);
    }
  }

  function show() {
    visible = true;
    update();
    load().then(() => { if (visible) { sig = ''; update(); } }, () => {
      R.paper.textContent = '';
      R.paper.append(el('p', { text: 'Le dessin de la partition n\u2019a pas pu se charger.' }), btn('Réessayer', { onclick: () => { R.paper.textContent = 'Chargement de la partition'; show(); } }));
    });
    if (!raf) raf = requestAnimationFrame(loop);
  }
  function hide() {
    visible = false;
    endSolo();
    cancelAnimationFrame(raf); raf = 0;
    gesture = null;
    clearPlaying();
  }

  /* Point de l'écran d'un pas et d'une note écrite (rang diatonique), pour les essais. */
  Zik.scoreTab = {
    point(slotIndex, step, diat) {
      const at = barAt(slotIndex, step);
      if (!at) return null;
      const m = at.sys.svg.getScreenCTM(), x = xOfStep(at.bar, step % 16), y = at.sys.top + (TOP[clef()] - diat) * 5;
      return { x: x * m.a + m.e, y: y * m.d + m.f };
    }
  };

  (Zik.tabs = Zik.tabs || []).push({ id: 'partition', name: 'Partition', mount, show, hide, midiTrack: () => opt.track });
})();
