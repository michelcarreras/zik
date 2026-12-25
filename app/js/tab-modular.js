// Zik : onglet « Synthé » (lot G). Un petit rack modulaire : modules, jacks, câbles.
(function () {
  'use strict';
  var Zik = window.Zik = window.Zik || {};
  var app, root, els = {}, visible = false, raf = 0;

  var DRAFT = 'atelier';
  var TRACKS = [['bass', 'Basse'], ['chords', 'Accords'], ['lead', 'Mélodie']];
  var FAMILIES = ['Jeu', 'Sources', 'Traitement', 'Modulation', 'Effets', 'Sortie'];
  var KINDS = { audio: 'son', pitch: 'hauteur', gate: 'gate (déclencheur)', mod: 'modulation' };
  var HELP = 'Tirez un câble d’une sortie vers une entrée. ' + (window.Zik.touch() ? 'Touchez' : 'Cliquez sur') + ' un câble pour le retirer.';
  var COARSE = window.matchMedia('(pointer: coarse)');
  var PHONE = window.matchMedia('(max-width: 759px)');
  var VIEWS = [['facade', 'Façade'], ['courbes', 'Courbes'], ['chaine', 'Chaîne'], ['carre', 'Carré'], ['cables', 'Câbles']];
  var views;                         // toutes les vues sauf les câbles (synth-views.js)
  function savedView() {
    var v = null;
    try { v = localStorage.getItem('zik.synthview'); } catch (x) { /* stockage fermé */ }
    return VIEWS.some(function (q) { return q[0] === v; }) ? v : 'facade';
  }

  var S = {
    id: DRAFT, virtual: null, sig: '', json: '', view: { x: 0, y: 0, z: 1 },
    armed: null,                      // jack choisi en attente du second clic
    mods: {},                         // id -> {el, controls}
    held: [], hold: false, holdNote: 48, octave: 0, serial: 0, preset: ''
  };
  var audio = { inst: null, promise: null, an: null, ctx: null, json: '' };

  /* ---------------- outils ---------------- */
  function h(tag, attrs) {
    var el = document.createElement(tag), k;
    for (k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c != null) el.append(c);
    }
    return el;
  }
  function btn(label, fn, attrs) {
    var a = { type: 'button', class: 'btn', text: label, onclick: fn };
    for (var k in attrs) a[k] = k === 'class' ? 'btn ' + attrs[k] : attrs[k];
    return h('button', a);
  }
  var SVG = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    var el = document.createElementNS(SVG, tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }
  function M() { return Zik.modular; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function def(type) { return M().MODULES[type]; }
  function project() { return app.history.get(); }
  function stored() { return (project().patches || []).find(function (p) { return p.id === S.id; }); }
  function current() {
    var p = stored();
    if (p) return p;
    S.id = DRAFT;
    p = (project().patches || []).find(function (q) { return q.id === DRAFT; });
    return p || S.virtual;
  }
  function patch() { return current().patch; }
  function modById(p, id) { return p.modules.find(function (m) { return m.id === id; }); }
  function value(m, q) { return m.params && typeof m.params[q.id] === 'number' ? m.params[q.id] : q.def; }
  function label(m, p) {
    var same = p.modules.filter(function (x) { return x.type === m.type; });
    return def(m.type).name + (same.length > 1 ? ' ' + (same.indexOf(m) + 1) : '');
  }

  // Toute modification passe par l'historique du projet.
  function commit(name, fn, merge) {
    var id = S.id, base = clone(current());
    app.history.commit('Synthé : ' + name + (merge ? '' : ' #' + (++S.serial)), function (pr) {
      pr.patches = pr.patches || [];
      var e = pr.patches.find(function (x) { return x.id === id; });
      if (!e) { e = base; e.id = id; pr.patches.push(e); }
      fn(e, pr);
    });
    sync();
  }

  /* ---------------- audio ---------------- */
  function ensureInst() {
    // le son relancé (changement de qualité) : l'instance de l'ancien contexte ne sonne plus
    if (audio.inst && app.engine.ctx && audio.inst.node.context !== app.engine.ctx) { audio.inst.dispose(); audio.inst = audio.an = audio.promise = null; }
    if (audio.inst) return Promise.resolve(audio.inst);
    if (audio.promise) return audio.promise;
    audio.promise = Promise.resolve(app.ensureAudio()).then(function () {
      var e = app.engine, ctx = e.ctx || e.context;
      if (!ctx) ctx = audio.ctx || (audio.ctx = new AudioContext({ latencyHint: 'interactive' }));
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume();
      return M().prepare(ctx).then(function () {
        var dest = null;
        if (e.trackInput) try { dest = e.trackInput('lead'); } catch (x) { dest = null; }
        if (dest && dest.context && dest.context !== ctx) dest = null;
        var safe = !dest;
        var inst = M().create(ctx, patch(), null, { bpm: project().bpm, light: !!app.engine.light });
        var an = ctx.createAnalyser();
        an.fftSize = 2048; an.smoothingTimeConstant = 0.7;
        if (safe) inst.output.gain.value = 0.7;
        inst.output.connect(an);
        inst.output.connect(dest || ctx.destination);
        audio.dest = dest;
        audio.inst = inst; audio.an = an; audio.ctx = ctx; audio.json = JSON.stringify(patch());
        return inst;
      });
    }).catch(function (err) {
      audio.promise = null;
      app.toast(err && err.message ? err.message : String(err));
      throw err;
    });
    return audio.promise;
  }
  /* piste Mélodie muette ou écartée : ce qu'on joue ici passe par la préécoute du moteur */
  function route() {
    var d = audio.dest && app.engine.liveInput && app.engine.liveInput('lead');
    if (!d || d === audio.dest || d.context !== audio.inst.node.context) return;
    try { audio.inst.output.disconnect(audio.dest); } catch (e) { /* déjà débranché */ }
    audio.inst.output.connect(d); audio.dest = d;
  }
  function refreshAudio() {
    if (!audio.inst) return;
    var j = JSON.stringify(patch());
    if (j !== audio.json) { audio.json = j; audio.inst.update(patch()); }
    audio.inst.setTempo(project().bpm);
  }

  /* ---------------- jeu : note la plus récente prioritaire ---------------- */
  function sounding() { return S.held.length ? S.held[S.held.length - 1].note : null; }
  function press(key, note) {
    if (S.held.some(function (x) { return x.key === key; })) return;
    if (S.hold) S.held = [];
    S.held.push({ key: key, note: note });
    S.holdNote = note;
    lightKeys();
    ensureInst().then(function (inst) {
      var n = sounding();
      if (n != null) { route(); inst.noteOn(n, 0.8); }
    }).catch(function () {});
  }
  function release(key) {
    if (S.hold) return;
    var before = sounding();
    var i = S.held.findIndex(function (x) { return x.key === key; });
    if (i < 0) return;
    S.held.splice(i, 1);
    lightKeys();
    if (!audio.inst) return;
    var n = sounding();
    if (n == null) audio.inst.noteOff();
    else if (n !== before) { route(); audio.inst.noteOn(n, 0.8); }
  }
  function allOff() {
    S.held = []; S.hold = false;
    if (els.hold) { els.hold.classList.remove('on'); els.hold.setAttribute('aria-pressed', 'false'); }
    lightKeys();
    if (audio.inst) audio.inst.noteOff();
  }
  function toggleHold() {
    if (S.hold) return allOff();
    var n = sounding();
    S.hold = true;
    els.hold.classList.add('on'); els.hold.setAttribute('aria-pressed', 'true');
    if (n == null) {
      S.held = [{ key: 'tenu', note: S.holdNote }];
      lightKeys();
      ensureInst().then(function (inst) { if (S.hold) { route(); inst.noteOn(sounding(), 0.8); } }).catch(function () {});
    }
  }
  function baseNote() { return 48 + 12 * S.octave; }
  function lightKeys() {
    if (!els.keys) return;
    var on = S.held.map(function (x) { return x.note - baseNote(); });
    els.keys.querySelectorAll('[data-i]').forEach(function (k) {
      k.classList.toggle('down', on.indexOf(+k.dataset.i) >= 0);
    });
  }

  var CODES = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM',
    'KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU'];
  function onKey(e) {
    if (!visible) return;
    if (e.type === 'keydown' && e.key === 'Escape' && S.armed) { arm(null); return; }
    var i = CODES.indexOf(e.code);
    if (i < 0 || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.type === 'keyup') { release('c' + i); return; }
    var t = e.target;
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName) && t.type !== 'range') return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) press('c' + i, baseNote() + i);
  }

  function buildKeyboard() {
    var box = h('div', { class: 'mo-keys', role: 'group', 'aria-label': 'Clavier de deux octaves' });
    var NAMES = ['do', 'do dièse', 'ré', 'ré dièse', 'mi', 'fa', 'fa dièse', 'sol', 'sol dièse', 'la', 'la dièse', 'si'];
    var pointers = {};
    for (var o = 0; o < 2; o++) {
      var oct = h('div', { class: 'mo-oct' }), white = 0;
      for (var n = 0; n < 12; n++) {
        var black = NAMES[n].indexOf('dièse') > 0, i = o * 12 + n;
        var k = h('button', { type: 'button', class: black ? 'mo-bk' : 'mo-wk', 'data-i': i, 'aria-label': NAMES[n] + ' ' + (o + 1), tabindex: black || n ? null : '0' });
        if (black) k.style.left = 'calc(' + (white * 100 / 7) + '% - 4.6%)'; else white++;
        oct.append(k);
      }
      box.append(oct);
    }
    var keyAt = function (e) {
      var el = document.elementFromPoint(e.clientX, e.clientY);
      return el && el.closest && el.closest('.mo-keys [data-i]');
    };
    box.addEventListener('pointerdown', function (e) {
      var k = e.target.closest('[data-i]');
      if (!k) return;
      e.preventDefault();
      try { box.setPointerCapture(e.pointerId); } catch (x) { /* pointeur déjà relâché */ }
      pointers[e.pointerId] = +k.dataset.i;
      press('p' + e.pointerId, baseNote() + +k.dataset.i);
    });
    box.addEventListener('pointermove', function (e) {
      if (!(e.pointerId in pointers)) return;
      var k = keyAt(e);
      if (k && +k.dataset.i !== pointers[e.pointerId]) {
        var old = 'p' + e.pointerId;
        pointers[e.pointerId] = +k.dataset.i;
        press(old + 'x', baseNote() + +k.dataset.i);
        release(old);
        S.held.forEach(function (x) { if (x.key === old + 'x') x.key = old; });
      }
    });
    var up = function (e) { if (e.pointerId in pointers) { delete pointers[e.pointerId]; release('p' + e.pointerId); } };
    box.addEventListener('pointerup', up);
    box.addEventListener('pointercancel', up);
    box.addEventListener('keydown', function (e) {
      var k = e.target.closest('[data-i]');
      if (k && (e.code === 'Space' || e.code === 'Enter')) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) press('a' + k.dataset.i, baseNote() + +k.dataset.i); }
    });
    box.addEventListener('keyup', function (e) {
      var k = e.target.closest('[data-i]');
      if (k && (e.code === 'Space' || e.code === 'Enter')) { e.preventDefault(); release('a' + k.dataset.i); }
    });
    return box;
  }

  /* ---------------- barre d'outils ---------------- */
  function loadPreset(id) {
    var pr = M().PRESETS.find(function (p) { return p.id === id; });
    if (!pr) return;
    S.id = DRAFT;
    S.holdNote = pr.note;
    S.octave = Math.max(-2, Math.min(2, Math.floor((pr.note - 48) / 12)));
    els.octv.textContent = 'Do ' + (3 + S.octave);
    var p = clone(pr.patch);
    var had = S.hold;
    commit('préréglage', function (e) { e.name = pr.name; e.patch = p; });
    tidyWhenVisible();
    if (had && audio.inst) { S.held = [{ key: 'tenu', note: pr.note }]; route(); audio.inst.noteOn(pr.note, 0.8); lightKeys(); }
    els.help.textContent = pr.name + ' : ' + pr.desc;
  }
  function tidyWhenVisible() {
    S.untidy = true;
    if (S.mode === 'cables') tidyNow();
  }
  function tidyNow() {
    if (!S.untidy || !visible) return;
    S.untidy = false;
    if (stored()) return tidy(true);
    // son d'origine jamais modifié : on le range sans créer d'entrée dans l'historique
    M().arrange(S.virtual.patch, function (m) { var x = S.mods[m.id]; return x ? x.el.offsetHeight : 240; }, Math.max(720, els.view.clientHeight * 1.75));
    sync();
    fit();
  }

  /* ---------------- les autres vues ---------------- */
  // les sons qu'on peut mettre aux coins du carré
  function cornerSources() {
    var list = [];
    var cur = current();
    if (!Zik.synthModel.isSquare(cur.patch)) list.push({ ref: 'actuel', name: 'Son actuel (' + cur.name + ')', patch: cur.patch });
    M().PRESETS.forEach(function (p) { list.push({ ref: 'r:' + p.id, name: p.name, patch: p.patch }); });
    (project().patches || []).forEach(function (p) {
      if (p.id !== DRAFT && !Zik.synthModel.isSquare(p.patch)) list.push({ ref: 'u:' + p.id, name: p.name, patch: p.patch });
    });
    // « Son actuel » n'est qu'un raccourci : dans le carré, on garde son vrai nom
    if (list[0].ref === 'actuel') list[0] = { ref: 'actuel', name: cur.name, patch: cur.patch };
    return list;
  }
  // en Léger, un doigt qui glisse n'envoie ses réglages au son qu'une vingtaine de fois par seconde
  var pending = {}, sendTimer = 0;
  function flushLive() {
    clearTimeout(sendTimer); sendTimer = 0;
    var list = pending; pending = {};
    if (audio.inst) Object.keys(list).forEach(function (k) { audio.inst.setParam(list[k][0], list[k][1], list[k][2]); });
  }
  function sendLive(id, pid, v) {
    if (!audio.inst) return;
    if (!app.engine.light) return audio.inst.setParam(id, pid, v);
    pending[id + ':' + pid] = [id, pid, v];
    if (!sendTimer) sendTimer = setTimeout(flushLive, 50);
  }
  var viewCtx = {
    id: function () { return current().id; },
    patch: patch, label: label, knob: knob, toast: function (t) { app.toast(t); }, seqBody: seqBody, sources: cornerSources,
    live: sendLive,
    save: function (list) {
      flushLive();
      var key = list.map(function (x) { return x[0] + ' ' + x[1]; }).join(' ');
      commit('réglage ' + S.id + ' ' + key, function (e) {
        list.forEach(function (x) { var m = modById(e.patch, x[0]); if (m) { m.params = m.params || {}; m.params[x[1]] = x[2]; } });
      }, true);
    },
    edit: function (name, fn) { commit(name, function (e) { fn(e.patch); }); S.untidy = true; },
    create: function (p) {
      S.id = DRAFT;
      commit('carré de sons', function (e) { e.name = 'Carré de sons'; e.patch = p; });
      S.untidy = true;
    }
  };
  // En mode simple la vue câbles est cachée : la façade la remplace, sans oublier le choix mémorisé.
  function allowed(mode) { return mode === 'cables' && !document.documentElement.classList.contains('avance') ? 'facade' : mode; }
  function chooseView(mode) {
    S.want = mode;
    try { localStorage.setItem('zik.synthview', mode); } catch (x) { /* stockage fermé */ }
    setView(mode);
  }
  function followMode() {
    if (allowed(S.want) !== S.mode) setView(allowed(S.want));
  }
  function setView(mode) {
    S.mode = mode;
    els.viewbtns.forEach(function (b) {
      var on = b.dataset.view === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var cables = mode === 'cables';
    root.classList.toggle('mo-other', !cables);
    els.view.hidden = !cables;
    els.panel.hidden = cables;
    els.panel.dataset.view = mode;
    arm(null);
    S.sig = '';
    if (!cables) views.show(mode);
    els.help.textContent = cables ? HELP : views.HELP[mode];
    sync();
    if (cables) { tidyNow(); fit(); requestAnimationFrame(drawCables); }
  }
  function freshId() { return 'mo' + Date.now().toString(36) + (++S.serial); }
  function copyToOwn(pr) {
    if (pr.patches.length >= 32) { app.toast('32 patchs au maximum. Supprimez-en un.'); return null; }
    var id = freshId();
    var names = pr.patches.map(function (p) { return p.name; });
    var base = (els.name.value.trim() || 'Mon patch').slice(0, 55), name = base, n = 2;
    while (names.indexOf(name) >= 0 && pr.patches.some(function (p) { return p.name === name && p.id !== DRAFT; })) name = base + ' ' + n++;
    pr.patches.push({ id: id, name: name, patch: clone(patch()) });
    return id;
  }
  function saveOwn() {
    var made = null;
    app.history.commit('Synthé : enregistrer #' + (++S.serial), function (pr) { pr.patches = pr.patches || []; made = copyToOwn(pr); });
    if (made) { S.id = made; sync(); app.toast('Patch enregistré : ' + current().name + '.'); }
  }
  function removeOwn() {
    var p = current();
    if (p.id === DRAFT) return;
    var used = TRACKS.filter(function (t) { return project().sound[t[0]] === 'mod:' + p.id; });
    var q = 'Supprimer le patch « ' + p.name + ' » ?' + (used.length ? ' Il est utilisé par : ' + used.map(function (t) { return t[1]; }).join(', ') + '. Le son d’origine reviendra.' : '');
    app.confirm(q).then(function (yes) {
      if (!yes) return;
      app.history.commit('Synthé : supprimer #' + (++S.serial), function (pr) {
        pr.patches = pr.patches.filter(function (x) { return x.id !== p.id; });
        used.forEach(function (t) {
          var sp = ((Zik.state && Zik.state.SYNTH_PRESETS) || []).find(function (s) { return s.role === t[0]; });
          if (sp) pr.sound[t[0]] = sp.id;
        });
      });
      S.id = DRAFT;
      sync();
    });
  }
  function useInSong() {
    var track = els.track.value, made = S.id;
    app.history.commit('Synthé : utiliser #' + (++S.serial), function (pr) {
      pr.patches = pr.patches || [];
      if (S.id === DRAFT) made = copyToOwn(pr);
      else if (!pr.patches.some(function (x) { return x.id === S.id; })) made = null;
      if (made) pr.sound[track] = 'mod:' + made;
    });
    if (!made) return;
    S.id = made;
    sync();
    var name = TRACKS.find(function (t) { return t[0] === track; })[1];
    app.toast('« ' + current().name + ' » joue maintenant la piste ' + name + (track === 'chords' ? ', une note à la fois.' : '.'));
  }
  function fillPresets() {
    var sel = els.preset, own = (project().patches || []), cur = current();
    var sig = JSON.stringify(own.map(function (p) { return [p.id, p.name]; })) + cur.id;
    if (sel.dataset.sig !== sig) {
      sel.dataset.sig = sig;
      sel.textContent = '';
      var g1 = h('optgroup', { label: 'Préréglages' });
      M().PRESETS.forEach(function (p) { g1.append(h('option', { value: 'r:' + p.id, text: p.name })); });
      var g2 = h('optgroup', { label: 'Mes patchs' });
      own.forEach(function (p) { if (p.id !== DRAFT) g2.append(h('option', { value: 'u:' + p.id, text: p.name })); });
      sel.append(h('option', { value: '', text: cur.id === DRAFT ? 'Choisir un son' : cur.name }), g1);
      if (g2.childNodes.length) sel.append(g2);
    }
    var match = cur.id === DRAFT ? M().PRESETS.find(function (p) { return p.name === cur.name; }) : null;
    sel.value = cur.id !== DRAFT ? 'u:' + cur.id : match ? 'r:' + match.id : '';
    els.del.hidden = cur.id === DRAFT;
    if (document.activeElement !== els.name) els.name.value = cur.name;
  }

  /* ---------------- édition du patch ---------------- */
  function connect(from, to) {
    commit('brancher', function (e) {
      e.patch.cables = e.patch.cables.filter(function (c) { return !(c.to[0] === to[0] && c.to[1] === to[1]); });
      e.patch.cables.push({ from: from.slice(), to: to.slice() });
    });
  }
  function unplug(to) {
    commit('débrancher', function (e) {
      e.patch.cables = e.patch.cables.filter(function (c) { return !(c.to[0] === to[0] && c.to[1] === to[1]); });
    });
  }
  function newId(p, type) {
    var n = 1;
    while (p.modules.some(function (m) { return m.id === type + n; })) n++;
    return type + n;
  }
  function freeSpot(w, hgt) {
    var v = S.view, r = els.view.getBoundingClientRect();
    var x0 = Math.round(-v.x / v.z + 24), y0 = Math.round(-v.y / v.z + 24);
    var boxes = patch().modules.map(function (m) {
      var el = S.mods[m.id] && S.mods[m.id].el;
      return el ? [m.x, m.y, el.offsetWidth, el.offsetHeight] : [m.x, m.y, 232, 200];
    });
    for (var x = x0; x < x0 + Math.max(r.width / v.z, 800) + 600; x += 40)
      for (var y = y0; y < y0 + Math.max(r.height / v.z - hgt, 1); y += 40)
        if (!boxes.some(function (b) { return x < b[0] + b[2] + 12 && x + w + 12 > b[0] && y < b[1] + b[3] + 12 && y + hgt + 12 > b[1]; })) return [x, y];
    return [x0 + 40, y0 + 40];
  }
  function addModule(type, src) {
    var p = patch();
    if (p.modules.length >= 32) { app.toast('32 modules au maximum.'); return; }
    var id = newId(p, type), params = {};
    def(type).params.forEach(function (q) { params[q.id] = src ? value(src, q) : q.def; });
    var at = freeSpot(type === 'seq' ? 472 : 232, 240);
    commit('ajouter', function (e) { e.patch.modules.push({ id: id, type: type, x: at[0], y: at[1], params: params }); });
    var box = S.mods[id] && S.mods[id].el;
    if (box) { box.querySelector('.mo-head').focus({ preventScroll: true }); if (PHONE.matches) box.scrollIntoView({ block: 'center' }); else reveal(box); }
  }
  function reveal(box) {
    var r = els.view.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (b.right > r.right) S.view.x -= b.right - r.right + 16;
    if (b.bottom > r.bottom) S.view.y -= Math.min(b.bottom - r.bottom + 16, b.top - r.top - 16);
    applyView();
  }
  function removeModule(id) {
    commit('retirer', function (e) {
      e.patch.modules = e.patch.modules.filter(function (m) { return m.id !== id; });
      e.patch.cables = e.patch.cables.filter(function (c) { return c.from[0] !== id && c.to[0] !== id; });
    });
    els.add.focus({ preventScroll: true });
  }
  function setParam(mid, q, v, done) {
    sendLive(mid, q.id, v);
    if (done) flushLive();
    if (done) commit('réglage ' + S.id + ' ' + mid + ' ' + q.id, function (e) { var m = modById(e.patch, mid); if (m) { m.params = m.params || {}; m.params[q.id] = v; } }, true);
  }
  // Range en colonnes avec les hauteurs réelles, puis montre tout
  function tidy(merge) {
    var p = clone(patch());
    var room = Math.max(720, els.view.clientHeight * 1.75);
    M().arrange(p, function (m) { var x = S.mods[m.id]; return x ? x.el.offsetHeight : 240; }, room);
    // le séquenceur est deux fois plus large : on décale les colonnes suivantes
    p.modules.forEach(function (s) {
      if (s.type !== 'seq') return;
      p.modules.forEach(function (m) { if (m !== s && m.x > s.x) m.x += 240; });
    });
    var same = p.modules.every(function (m) { var c = modById(patch(), m.id); return c.x === m.x && c.y === m.y; });
    if (!same) commit('ranger', function (e) {
      e.patch.modules.forEach(function (m) { var n = modById(p, m.id); if (n) { m.x = n.x; m.y = n.y; } });
    }, merge);
    fit();
  }

  /* ---------------- vue : déplacement et zoom ---------------- */
  function applyView() {
    if (PHONE.matches) { els.world.style.transform = ''; return; }
    var v = S.view;
    els.world.style.transform = 'translate(' + v.x + 'px,' + v.y + 'px) scale(' + v.z + ')';
    els.zoomv.textContent = Math.round(v.z * 100) + ' %';
  }
  function zoomAt(z, cx, cy) {
    var v = S.view, r = els.view.getBoundingClientRect();
    if (cx == null) { cx = r.width / 2; cy = r.height / 2; }
    z = Math.max(0.35, Math.min(1.6, z));
    v.x = cx - (cx - v.x) * z / v.z; v.y = cy - (cy - v.y) * z / v.z; v.z = z;
    applyView();
  }
  function fit() {
    if (PHONE.matches || !els.view.clientWidth) return;
    var x1 = 1e9, y1 = 1e9, x2 = 0, y2 = 0;
    patch().modules.forEach(function (m) {
      var x = S.mods[m.id]; if (!x) return;
      x1 = Math.min(x1, m.x); y1 = Math.min(y1, m.y);
      x2 = Math.max(x2, m.x + x.el.offsetWidth); y2 = Math.max(y2, m.y + x.el.offsetHeight);
    });
    if (x2 === 0) { S.view = { x: 0, y: 0, z: 1 }; return applyView(); }
    var W = els.view.clientWidth, H = els.view.clientHeight;
    var z = Math.max(0.5, Math.min(1, (W - 24) / (x2 - x1), (H - 24) / (y2 - y1)));
    S.view = { z: z, x: Math.max(12 - x1 * z, (W - (x2 - x1) * z) / 2 - x1 * z), y: 12 - y1 * z };
    applyView();
  }
  function bindView() {
    var view = els.view, pts = new Map(), start = null;
    view.addEventListener('pointerdown', function (e) {
      if (PHONE.matches || e.target.closest('.mo-mod') || e.target.closest('.mo-hit')) return;
      if (e.button > 1) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      view.setPointerCapture(e.pointerId);
      start = snapshot();
      arm(null);
    });
    function snapshot() {
      var a = Array.from(pts.values());
      return { x: S.view.x, y: S.view.y, z: S.view.z, a: a.map(function (p) { return { x: p.x, y: p.y }; }) };
    }
    view.addEventListener('pointermove', function (e) {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      var a = Array.from(pts.values()), r = view.getBoundingClientRect();
      if (a.length > 1 && start.a.length > 1) {
        var d = function (q) { return Math.hypot(q[0].x - q[1].x, q[0].y - q[1].y) || 1; };
        var z = Math.max(0.35, Math.min(1.6, start.z * d(a) / d(start.a)));
        var c0x = (start.a[0].x + start.a[1].x) / 2 - r.left, c0y = (start.a[0].y + start.a[1].y) / 2 - r.top;
        var c1x = (a[0].x + a[1].x) / 2 - r.left, c1y = (a[0].y + a[1].y) / 2 - r.top;
        S.view = { z: z, x: c1x - (c0x - start.x) * z / start.z, y: c1y - (c0y - start.y) * z / start.z };
      } else {
        S.view.x = start.x + a[0].x - start.a[0].x;
        S.view.y = start.y + a[0].y - start.a[0].y;
      }
      applyView();
    });
    var end = function (e) { if (pts.delete(e.pointerId) && pts.size) start = snapshot(); };
    view.addEventListener('pointerup', end);
    view.addEventListener('pointercancel', end);
    view.addEventListener('wheel', function (e) {
      if (PHONE.matches) return;
      e.preventDefault();
      var r = view.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomAt(S.view.z * Math.exp(-e.deltaY * 0.004), e.clientX - r.left, e.clientY - r.top);
      else { S.view.x -= e.shiftKey ? e.deltaY || e.deltaX : e.deltaX; /* avec Maj, certains systèmes donnent deltaX */ S.view.y -= e.shiftKey ? 0 : e.deltaY; applyView(); }
    }, { passive: false });
  }

  /* ---------------- jacks et câbles ---------------- */
  function jackKind(mid, port, dir) {
    var m = modById(patch(), mid);
    var j = m && def(m.type)[dir === 'out' ? 'outputs' : 'inputs'].find(function (x) { return x.id === port; });
    return j ? j.kind : 'audio';
  }
  function compatible(a, b) {
    if (a === b) return true;
    var soft = { audio: 1, mod: 1 };
    return !!(soft[a] && soft[b]) || (a === 'mod' && b === 'pitch') || (a === 'pitch' && b === 'mod') || (a === 'gate' && b === 'mod');
  }
  function highlight(from) {
    els.world.querySelectorAll('.mo-jack').forEach(function (j) {
      var yes = from && j.dataset.dir !== from.dir && compatible(from.kind, j.dataset.kind);
      j.classList.toggle('mo-ok', !!yes);
      j.classList.toggle('mo-no', !!(from && j.dataset.dir !== from.dir && !yes));
      j.classList.toggle('mo-armed', !!(from && j.dataset.dir === from.dir && j.dataset.mod === from.mod && j.dataset.port === from.port));
    });
  }
  function info(j) { return { mod: j.dataset.mod, port: j.dataset.port, dir: j.dataset.dir, kind: j.dataset.kind }; }
  function arm(a) {
    S.armed = a;
    highlight(a);
    els.armed.hidden = !a;
    if (a) {
      var m = modById(patch(), a.mod);
      els.armedtxt.textContent = label(m, patch()) + ' choisi. Touchez maintenant ' + (a.dir === 'out' ? 'une entrée.' : 'une sortie.');
    }
  }
  function join(a, b) {
    if (a.dir === b.dir) return false;
    var out = a.dir === 'out' ? a : b, inp = a.dir === 'out' ? b : a;
    connect([out.mod, out.port], [inp.mod, inp.port]);
    return true;
  }
  function worldPoint(clientX, clientY) {
    var r = els.world.getBoundingClientRect(), z = S.view.z;
    return { x: (clientX - r.left) / z, y: (clientY - r.top) / z };
  }
  function cablePath(a, b) {
    var sag = Math.min(150, 28 + Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
    return 'M' + a.x + ' ' + a.y + ' C' + (a.x + (b.x - a.x) * 0.2) + ' ' + (a.y + sag) + ' ' + (a.x + (b.x - a.x) * 0.8) + ' ' + (b.y + sag) + ' ' + b.x + ' ' + b.y;
  }
  function jackEl(mid, port, dir) {
    return els.world.querySelector('.mo-jack[data-mod="' + mid + '"][data-port="' + port + '"][data-dir="' + dir + '"]');
  }
  function center(el) {
    var r = el.getBoundingClientRect();
    return worldPoint(r.left + r.width / 2, r.top + r.height / 2);
  }
  function drawCables() {
    if (PHONE.matches || !els.world.offsetParent) return;
    els.svg.textContent = '';
    els.hits.textContent = '';
    var p = patch(), used = {};
    p.cables.forEach(function (c) {
      var a = jackEl(c.from[0], c.from[1], 'out'), b = jackEl(c.to[0], c.to[1], 'in');
      if (!a || !b) return;
      used[c.from.join('.')] = used[c.to.join('.') + '.in'] = true;
      var kind = a.dataset.kind, d = cablePath(center(a), center(b));
      var g = svg('g', { class: 'mo-cable mo-k-' + kind });
      var line = svg('path', { d: d, class: 'mo-line' });
      var hit = svg('path', { d: d, class: 'mo-hit' });
      var t = svg('title', {});
      t.textContent = 'Retirer ce câble';
      hit.append(t);
      hit.addEventListener('click', function () { unplug(c.to); });
      var pa = center(a), pb = center(b);
      els.hits.append(hit);
      g.append(line, svg('circle', { cx: pa.x, cy: pa.y, r: 6, class: 'mo-plug' }), svg('circle', { cx: pb.x, cy: pb.y, r: 6, class: 'mo-plug' }));
      els.svg.append(g);
    });
    els.world.querySelectorAll('.mo-jack').forEach(function (j) {
      j.classList.toggle('mo-used', !!used[j.dataset.mod + '.' + j.dataset.port + (j.dataset.dir === 'in' ? '.in' : '')]);
    });
  }
  function bindJack(j) {
    var drag = null;
    j.addEventListener('pointerdown', function (e) {
      if (e.button) return;
      if (PHONE.matches) return;                       // sur téléphone : toucher puis toucher
      e.preventDefault();
      j.focus({ preventScroll: true });
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, line: null };
      j.setPointerCapture(e.pointerId);
    });
    j.addEventListener('pointermove', function (e) {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        highlight(info(j));
        drag.line = svg('path', { class: 'mo-line mo-temp mo-k-' + j.dataset.kind });
        els.svg.append(drag.line);
      }
      drag.line.setAttribute('d', cablePath(center(j), worldPoint(e.clientX, e.clientY)));
    });
    var finish = function (e, ok) {
      if (!drag || e.pointerId !== drag.id) return;
      var d = drag;
      drag = null;
      if (!d.moved) return;
      d.line.remove();
      j.dataset.dragged = '1';
      setTimeout(function () { delete j.dataset.dragged; }, 0);
      arm(null);
      if (!ok) return;
      var t = document.elementsFromPoint(e.clientX, e.clientY).find(function (x) { return x.classList && x.classList.contains('mo-jack'); });
      if (!t) {   // lâché sur la ligne d'une entrée : on vise son jack
        var row = document.elementFromPoint(e.clientX, e.clientY);
        row = row && row.closest && row.closest('.mo-io');
        t = row && row.querySelector('.mo-jack');
      }
      if (t) join(info(j), info(t));
    };
    j.addEventListener('pointerup', function (e) { finish(e, true); });
    j.addEventListener('pointercancel', function (e) { finish(e, false); });
    j.addEventListener('click', function () {
      if (j.dataset.dragged) return;
      var me = info(j);
      if (S.armed && S.armed.dir !== me.dir) { var a = S.armed; arm(null); join(a, me); }
      else if (S.armed && S.armed.mod === me.mod && S.armed.port === me.port && S.armed.dir === me.dir) arm(null);
      else arm(me);
    });
  }

  /* ---------------- modules ---------------- */
  function fmt(q, v) {
    var a = Math.abs(v), s;
    if (q.unit === 'Hz') s = v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : (v < 10 ? v.toFixed(2) : Math.round(v) + '') + ' Hz';
    else if (q.unit === 's') s = v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
    else if (q.step >= 1) s = (v > 0 && q.min < 0 ? '+' : '') + Math.round(v);
    else if (a >= 10) s = Math.round(v) + (q.unit ? ' ' + q.unit : '');
    else s = v.toFixed(2) + (q.unit && q.unit !== 's' ? ' ' + q.unit : '');
    return s.replace('.', ',');
  }
  // Potentiomètre commun (ui.js), ou curseur simple s'il manque
  function knob(q, v, onInput, onCommit) {
    if (Zik.knob) {
      var k = Zik.knob({ label: q.label, min: q.min, max: q.max, value: v, step: q.step || undefined, curve: q.curve, unit: q.unit,
        def: q.def, format: function (x) { return fmt(q, x); }, onInput: onInput, onCommit: onCommit });
      return { el: k, set: function (x) { k.set(x); } };
    }
    var log = q.curve === 'log';
    var toPos = function (x) { return log ? Math.log(x / q.min) / Math.log(q.max / q.min) : (x - q.min) / (q.max - q.min); };
    var toVal = function (t) {
      var x = log ? q.min * Math.pow(q.max / q.min, t) : q.min + t * (q.max - q.min);
      return q.step ? Math.round(x / q.step) * q.step : x;
    };
    var out = h('output', { text: fmt(q, v) });
    var inp = h('input', { type: 'range', min: 0, max: 1, step: q.step ? q.step / (q.max - q.min) : 0.001, 'aria-label': q.label });
    inp.value = toPos(v);
    inp.addEventListener('input', function () { var x = toVal(+inp.value); out.textContent = fmt(q, x); onInput(x); });
    inp.addEventListener('change', function () { onCommit(toVal(+inp.value)); });
    return { el: h('label', { class: 'mo-slider' }, h('span', { text: q.label }), inp, out), set: function (x) { inp.value = toPos(x); out.textContent = fmt(q, x); } };
  }
  function choice(mid, q, v, aria) {
    var sel = h('select', { class: 'select', 'aria-label': aria || q.label, 'data-key': mid + ':' + q.id });
    q.options.forEach(function (o, i) { sel.append(h('option', { value: i, text: o })); });
    sel.value = v;
    sel.addEventListener('change', function () { setParam(mid, q, +sel.value, true); });
    return sel;
  }

  function seqBody(m, controls) {
    var d = def('seq'), by = {};
    d.params.forEach(function (q) { by[q.id] = q; });
    var grid = h('div', { class: 'mo-steps' });
    [1, 2, 3, 4, 5, 6, 7, 8].forEach(function (i) {
      var nq = by['n' + i], pq = by['p' + i];
      var sel = h('select', { class: 'select', 'aria-label': 'Note du pas ' + i + ', en demi-tons', title: 'Demi-tons au-dessus de la note jouée', 'data-key': m.id + ':n' + i });
      for (var n = 24; n >= -24; n--) sel.append(h('option', { value: n, text: (n > 0 ? '+' : '') + n }));
      sel.value = value(m, nq);
      sel.addEventListener('change', function () { setParam(m.id, nq, +sel.value, true); });
      var on = btn(String(i), function () { setParam(m.id, pq, on.classList.contains('on') ? 0 : 1, true); }, { 'data-key': m.id + ':p' + i, 'aria-label': 'Pas ' + i + ' joué' });
      var setOn = function (x) { on.classList.toggle('on', x > 0.5); on.setAttribute('aria-pressed', x > 0.5 ? 'true' : 'false'); };
      setOn(value(m, pq));
      controls.push({ q: nq, set: function (x) { sel.value = x; } }, { q: pq, set: setOn });
      grid.append(h('div', { class: 'mo-step' }, on, sel));
    });
    var row = h('div', { class: 'mo-params' });
    var c = choice(m.id, by.division, value(m, by.division));
    controls.push({ q: by.division, set: function (x) { c.value = x; } });
    var k = knob(by.duree, value(m, by.duree), function (v) { setParam(m.id, by.duree, v); }, function (v) { setParam(m.id, by.duree, v, true); });
    controls.push({ q: by.duree, set: k.set });
    row.append(h('label', { class: 'mo-choice' }, h('span', { text: 'Division' }), c), k.el);
    return h('div', {}, grid, row);
  }

  function buildModule(m, p) {
    var d = def(m.type), controls = [], name = label(m, p);
    var el = h('section', { class: 'mo-mod mo-t-' + m.type, 'aria-label': name, 'data-id': m.id });
    var title = h('h3', { class: 'mo-head', tabindex: 0, text: name, title: 'Glissez pour déplacer (ou flèches du clavier)' });
    var head = h('div', { class: 'mo-bar' }, title,
      btn('Copier', function () { addModule(m.type, modById(patch(), m.id)); }, { class: 'mo-small', 'aria-label': 'Dupliquer ' + name }),
      btn('Retirer', function () { removeModule(m.id); }, { class: 'mo-small', 'aria-label': 'Retirer ' + name }));
    el.append(head);

    if (m.type === 'seq') el.append(seqBody(m, controls));
    else {
      var choices = h('div', { class: 'mo-choices' }), knobs = h('div', { class: 'mo-params' });
      d.params.forEach(function (q) {
        if (q.options) {
          var c = choice(m.id, q, value(m, q));
          controls.push({ q: q, set: function (x) { c.value = x; } });
          choices.append(h('label', { class: 'mo-choice' }, h('span', { text: q.label }), c));
        } else {
          var k = knob(q, value(m, q), function (v) { setParam(m.id, q, v); }, function (v) { setParam(m.id, q, v, true); });
          k.el.dataset.key = m.id + ':' + q.id;
          controls.push({ q: q, set: k.set });
          knobs.append(k.el);
        }
      });
      if (choices.childNodes.length) el.append(choices);
      if (knobs.childNodes.length) el.append(knobs);
    }

    var jack = function (j, dir) {
      var b = h('button', { type: 'button', class: 'mo-jack', 'data-mod': m.id, 'data-port': j.id, 'data-dir': dir, 'data-kind': j.kind,
        'data-key': m.id + ':' + dir + ':' + j.id, 'aria-label': (dir === 'in' ? 'Entrée ' : 'Sortie ') + j.label + ' de ' + name + ', ' + KINDS[j.kind] });
      bindJack(b);
      return b;
    };
    var ins = h('div', { class: 'mo-ins' });
    d.inputs.forEach(function (j) {
      var sel = h('select', { class: 'select mo-src', 'aria-label': 'Source de l’entrée ' + j.label + ' de ' + name, 'data-key': m.id + ':src:' + j.id });
      sel.append(h('option', { value: '', text: 'libre' }));
      p.modules.forEach(function (o) {
        var outs = def(o.type).outputs;
        outs.forEach(function (oj) {
          sel.append(h('option', { value: o.id + ' ' + oj.id, text: label(o, p) + (outs.length > 1 ? ' : ' + oj.label : '') }));
        });
      });
      var cab = p.cables.find(function (c) { return c.to[0] === m.id && c.to[1] === j.id; });
      sel.value = cab ? cab.from.join(' ') : '';
      sel.addEventListener('change', function () {
        if (sel.value) connect(sel.value.split(' '), [m.id, j.id]); else unplug([m.id, j.id]);
      });
      ins.append(h('div', { class: 'mo-io' }, jack(j, 'in'), h('span', { text: j.label }), sel));
    });
    if (d.inputs.length) el.append(ins);
    if (d.outputs.length) {
      var outs = h('div', { class: 'mo-outs' });
      d.outputs.forEach(function (j) { outs.append(h('div', { class: 'mo-io mo-out' }, h('span', { text: j.label }), jack(j, 'out'))); });
      el.append(outs);
    }

    var tell = function () { els.help.textContent = d.name + ' : ' + d.desc; };
    el.addEventListener('pointerenter', tell);
    el.addEventListener('focusin', tell);
    el.addEventListener('pointerleave', function () { if (!el.contains(document.activeElement)) els.help.textContent = HELP; });
    bindDrag(el, title, m.id);
    return { el: el, controls: controls };
  }

  function place(el, x, y) { el.style.left = x + 'px'; el.style.top = y + 'px'; }
  function bindDrag(el, title, id) {
    var d = null;
    title.addEventListener('pointerdown', function (e) {
      if (PHONE.matches || e.button) return;
      e.preventDefault();
      var m = modById(patch(), id);
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, mx: m.x, my: m.y, nx: m.x, ny: m.y };
      title.setPointerCapture(e.pointerId);
      title.focus({ preventScroll: true });
      el.classList.add('mo-drag');
    });
    title.addEventListener('pointermove', function (e) {
      if (!d || e.pointerId !== d.id) return;
      d.nx = Math.round((d.mx + (e.clientX - d.x) / S.view.z) / 8) * 8;
      d.ny = Math.round((d.my + (e.clientY - d.y) / S.view.z) / 8) * 8;
      place(el, d.nx, d.ny);
      drawCables();
    });
    var end = function (e) {
      if (!d || e.pointerId !== d.id) return;
      var x = d.nx, y = d.ny, moved = x !== d.mx || y !== d.my;
      d = null;
      el.classList.remove('mo-drag');
      if (moved) commit('déplacer', function (en) { var m = modById(en.patch, id); if (m) { m.x = x; m.y = y; } });
    };
    title.addEventListener('pointerup', end);
    title.addEventListener('pointercancel', end);
    title.addEventListener('keydown', function (e) {
      var v = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] }[e.key];
      if (!v || PHONE.matches) return;
      e.preventDefault();
      commit('flèches ' + id, function (en) { var m = modById(en.patch, id); if (m) { m.x += v[0]; m.y += v[1]; } }, true);
    });
  }

  /* ---------------- mise à jour de l'affichage ---------------- */
  function sync() {
    if (!root) return;
    var p = patch();
    fillPresets();
    els.undo.disabled = !app.history.canUndo;
    els.redo.disabled = !app.history.canRedo;
    if (S.mode !== 'cables') {
      // les modules de la vue câbles seront reconstruits quand on y reviendra
      els.world.querySelectorAll('.mo-mod').forEach(function (x) { x.remove(); });
      S.mods = {}; S.sig = '';
      views.update();
      refreshAudio();
      return;
    }
    // la structure change : on reconstruit ; sinon on met juste les valeurs à jour
    var sig = current().id + JSON.stringify([p.modules.map(function (m) { return [m.id, m.type]; }), p.cables]);
    if (sig !== S.sig) {
      S.sig = sig;
      var focus = document.activeElement && root.contains(document.activeElement) && document.activeElement.closest('[data-key]');
      var key = focus && focus.dataset.key, sy = window.scrollY;
      els.world.querySelectorAll('.mo-mod').forEach(function (x) { x.remove(); });
      S.mods = {};
      p.modules.forEach(function (m) {
        if (!def(m.type)) return;
        S.mods[m.id] = buildModule(m, p);
        place(S.mods[m.id].el, m.x, m.y);
        els.world.append(S.mods[m.id].el);
      });
      if (key) {
        var again = els.world.querySelector('[data-key="' + key + '"]');
        if (again) (again.matches('button,select') ? again : again.querySelector('[tabindex],input') || again).focus({ preventScroll: true });
      }
      if (PHONE.matches) window.scrollTo(window.scrollX, sy);
      arm(null);
      if (!p.modules.some(function (m) { return m.type === 'sortie'; })) els.help.textContent = 'Aucun module Sortie : ajoutez-en un pour entendre quelque chose.';
    } else {
      p.modules.forEach(function (m) {
        var x = S.mods[m.id]; if (!x) return;
        place(x.el, m.x, m.y);
        x.controls.forEach(function (c) { c.set(value(m, c.q)); });
      });
    }
    drawCables();
    refreshAudio();
  }

  /* ---------------- oscilloscope et spectre ---------------- */
  var wave = new Float32Array(2048), freq = new Float32Array(1024);
  function sizeCanvas(c) {
    var dpr = window.devicePixelRatio || 1, w = Math.round(c.clientWidth * dpr), hh = Math.round(c.clientHeight * dpr);
    if (c.width !== w || c.height !== hh) { c.width = w; c.height = hh; }
    var g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, c.clientWidth, c.clientHeight);
    return g;
  }
  function drawScope() {
    var cs = getComputedStyle(root), ink = cs.getPropertyValue('--ink'), line = cs.getPropertyValue('--hair') || cs.getPropertyValue('--ink2'), acc = cs.getPropertyValue('--accent');
    var a = els.wave, g = sizeCanvas(a), W = a.clientWidth, H = a.clientHeight, i, x;
    g.strokeStyle = line; g.lineWidth = 1; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    var an = audio.an;
    if (an) {
      an.getFloatTimeDomainData(wave);
      var s = 0, max = 0.25;
      for (i = 1; i < 1000; i++) if (wave[i - 1] <= 0 && wave[i] > 0) { s = i; break; }
      for (i = 0; i < 2048; i++) max = Math.max(max, Math.abs(wave[i]));
      g.strokeStyle = ink; g.lineWidth = 1.5; g.beginPath();
      for (x = 0; x <= W; x++) { var y = H / 2 - wave[s + Math.floor(x / W * 1000)] / max * (H / 2 - 3); if (x) g.lineTo(x, y); else g.moveTo(x, y); }
      g.stroke();
    }
    var b = els.spec;
    g = sizeCanvas(b); W = b.clientWidth; H = b.clientHeight;
    g.strokeStyle = line; g.lineWidth = 1; g.fillStyle = cs.getPropertyValue('--ink2'); g.font = '10px sans-serif';
    [100, 1000, 10000].forEach(function (f) {
      var px = Math.round(Math.log(f / 30) / Math.log(600) * W) + 0.5;
      g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke();
      g.fillText(f < 1000 ? f + ' Hz' : f / 1000 + ' kHz', px + 3, 11);
    });
    if (an) {
      an.getFloatFrequencyData(freq);
      var hz = audio.ctx.sampleRate / 2048;
      g.strokeStyle = acc; g.lineWidth = 1.5; g.beginPath();
      for (x = 0; x <= W; x += 2) {
        var lo = Math.floor(30 * Math.pow(600, x / W) / hz), hi = Math.max(lo + 1, Math.floor(30 * Math.pow(600, (x + 2) / W) / hz)), m = -200;
        for (i = lo; i < hi && i < 1024; i++) m = Math.max(m, freq[i]);
        var yy = Math.max(0, Math.min(H - 1, (-12 - m) / 84 * H));
        if (x) g.lineTo(x, yy); else g.moveTo(x, yy);
      }
      g.stroke();
    }
  }
  // grande forme d'onde de la vue Courbes
  function drawBig() {
    var c = S.mode === 'courbes' && views.scope();
    if (!c) return;
    var cs = getComputedStyle(root), g = sizeCanvas(c), W = c.clientWidth, H = c.clientHeight, i, x, s = 0, max = 0.25;
    g.strokeStyle = cs.getPropertyValue('--hair'); g.lineWidth = 1; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    if (!audio.an) return;
    audio.an.getFloatTimeDomainData(wave);
    for (i = 1; i < 1000; i++) if (wave[i - 1] <= 0 && wave[i] > 0) { s = i; break; }
    for (i = 0; i < 2048; i++) max = Math.max(max, Math.abs(wave[i]));
    g.strokeStyle = cs.getPropertyValue('--accent'); g.lineWidth = 2; g.beginPath();
    for (x = 0; x <= W; x++) { var y = H / 2 - wave[s + Math.floor(x / W * 1000)] / max * (H / 2 - 6); if (x) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
  }
  var lastDraw = 0;
  function frame(t) {
    raf = 0;
    if (!visible) return;
    var every = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 250 : app.engine.light ? 120 : 30;
    if (t - lastDraw > every) { lastDraw = t; drawScope(); drawBig(); }
    if (app.engine.light) raf = setTimeout(function () { raf = requestAnimationFrame(frame); }, 100);
    else raf = requestAnimationFrame(frame);
  }

  /* ---------------- montage ---------------- */
  function build() {
    els.preset = h('select', { class: 'select mo-preset', 'aria-label': 'Son à charger', onchange: function () {
      var v = els.preset.value;
      if (v.slice(0, 2) === 'r:') loadPreset(v.slice(2));
      else if (v.slice(0, 2) === 'u:') { S.id = v.slice(2); sync(); fit(); }
    } });
    els.name = h('input', { class: 'field mo-name', type: 'text', maxlength: 60, 'aria-label': 'Nom du patch', onchange: function () {
      var v = els.name.value.trim();
      if (v) commit('renommer', function (e) { e.name = v; }); else els.name.value = current().name;
    } });
    els.del = btn('Supprimer', removeOwn);
    els.track = h('select', { class: 'select', 'aria-label': 'Piste du morceau' });
    TRACKS.forEach(function (t) { els.track.append(h('option', { value: t[0], text: t[1] })); });
    els.track.value = 'lead';
    els.add = h('select', { class: 'select mo-add', 'aria-label': 'Ajouter un module', onchange: function () {
      var t = els.add.value; els.add.value = ''; if (t) addModule(t);
    } });
    els.add.append(h('option', { value: '', text: 'Ajouter un module' }));
    FAMILIES.forEach(function (f) {
      var g = h('optgroup', { label: f });
      M().TYPES.forEach(function (t) { if (def(t).family === f) g.append(h('option', { value: t, text: def(t).name })); });
      els.add.append(g);
    });
    els.undo = btn('Annuler', function () { app.history.undo(); });
    els.redo = btn('Rétablir', function () { app.history.redo(); });
    els.zoomv = h('output', { class: 'mono mo-zoomv', text: '100 %' });

    var top = h('div', { class: 'mo-tools' },
      h('div', { class: 'mo-group' }, els.preset, els.name, btn('Enregistrer', saveOwn, { title: 'Garder une copie dans Mes patchs' }), els.del),
      h('div', { class: 'mo-group' }, els.add, btn('Ranger', function () { tidy(); }, { class: 'mo-desk mo-cab' }), els.undo, els.redo),
      h('div', { class: 'mo-group mo-desk mo-cab' }, btn('−', function () { zoomAt(S.view.z / 1.2); }, { 'aria-label': 'Dézoomer', class: 'mo-sq' }), els.zoomv,
        btn('+', function () { zoomAt(S.view.z * 1.2); }, { 'aria-label': 'Zoomer', class: 'mo-sq' }), btn('Tout voir', fit)),
      h('div', { class: 'mo-group mo-use' }, els.track, btn('Utiliser dans le morceau', useInSong, { class: 'accent' })));

    els.help = h('p', { class: 'mo-help', 'aria-live': 'polite', text: HELP });
    els.svg = svg('svg', { class: 'mo-svg', 'aria-hidden': 'true' });
    els.hits = svg('svg', { class: 'mo-svg mo-hits', 'aria-hidden': 'true' });   // sous les prises branchées
    els.world = h('div', { class: 'mo-world' });
    els.world.append(els.hits, els.svg);
    els.view = h('div', { class: 'mo-view' }, els.world);
    els.armedtxt = h('span', {});
    els.armed = h('div', { class: 'mo-armedbar', role: 'status' }, els.armedtxt, btn('Annuler', function () { arm(null); }));
    els.armed.hidden = true;

    els.hold = btn('Tenir la note', toggleHold, { 'aria-pressed': 'false', class: 'mo-hold' });
    els.octv = h('span', { class: 'mono', text: 'Do 3' });
    var shift = function (d) {
      var n = Math.max(-2, Math.min(2, S.octave + d));
      if (n === S.octave) return;
      if (!S.hold) allOff();
      S.octave = n; els.octv.textContent = 'Do ' + (3 + n); lightKeys();
    };
    els.wave = h('canvas', { class: 'mo-scope', role: 'img', 'aria-label': 'Forme d’onde de la sortie' });
    els.spec = h('canvas', { class: 'mo-scope', role: 'img', 'aria-label': 'Spectre de la sortie' });
    els.keys = buildKeyboard();
    var play = h('div', { class: 'mo-play' },
      h('div', { class: 'mo-playside' },
        h('div', { class: 'mo-group' }, els.hold, h('span', { class: 'mo-octs' },
          btn('−', function () { shift(-1); }, { 'aria-label': 'Octave plus grave', class: 'mo-sq' }), els.octv,
          btn('+', function () { shift(1); }, { 'aria-label': 'Octave plus aiguë', class: 'mo-sq' }))),
        h('div', { class: 'mo-scopes' }, els.wave, els.spec)),
      els.keys);

    els.viewbtns = VIEWS.map(function (v) {
      return btn(v[1], function () { chooseView(v[0]); }, { 'data-view': v[0], 'aria-pressed': 'false' });
    });
    var switcher = h('div', { class: 'mo-views', role: 'group', 'aria-label': 'Façon de voir le synthé' });
    els.viewbtns.forEach(function (b) { switcher.append(b); });
    els.panel = h('div', { class: 'mo-panel' });
    views = Zik.synthViews(els.panel, viewCtx);

    root.append(switcher, top, els.help, els.view, els.panel, els.armed, play);
    bindView();
  }

  function layout() {
    if (!root || !visible) return;
    if (PHONE.matches) els.world.style.transform = '';
    S.sig = '';
    sync();
    fit();
  }

  (Zik.tabs = Zik.tabs || []).push({
    id: 'synthe',
    name: 'Synthé',
    mount: function (el, a) {
      app = a;
      var p = clone(M().defaultPatch());
      S.virtual = { id: DRAFT, name: 'Premier son', patch: p };
      root = h('div', { class: 'mo-root' });
      el.append(root);
      build();
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('keyup', onKey, true);
      window.addEventListener('blur', function () { if (!S.hold) allOff(); });
      PHONE.addEventListener('change', layout);
      window.addEventListener('zik:avance', function () { if (visible) followMode(); });
      app.history.on(function () { sync(); });
      if (window.ResizeObserver) new ResizeObserver(function () { if (visible) drawCables(); }).observe(els.world);
    },
    show: function () {
      visible = true;
      if (!S.shown) {
        S.shown = true;
        // premier affichage : le patch d'origine sera rangé avec les vraies hauteurs
        S.untidy = !stored();
        S.want = savedView();
        setView(allowed(S.want));
      } else {
        S.sig = '';
        sync();
        followMode();
      }
      // les polices et la mise en page peuvent encore bouger
      requestAnimationFrame(drawCables);
      if (!raf) raf = requestAnimationFrame(frame);
    },
    hide: function () {
      visible = false;
      arm(null);
      allOff();
    }
  });
})();
