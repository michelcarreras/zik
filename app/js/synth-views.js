// Zik : les autres façons de voir le synthé (façade, courbes, chaîne, carré). Même patch que les câbles.
(function () {
  'use strict';
  var Zik = window.Zik = window.Zik || {};
  var SVG = 'http://www.w3.org/2000/svg';
  var W = 320, H = 150, PAD = 8;

  var HELP = {
    facade: 'Tous les réglages sur un panneau, dans le sens du son. Les courbes se tirent au ' + (window.Zik.touch() ? 'doigt' : 'pointeur') + '.',
    courbes: 'Tirez les points : le filtre change la couleur du son, l’enveloppe sa forme dans le temps.',
    chaine: 'Le son va de gauche à droite. Glissez un effet par son titre pour le déplacer, tirez le fond pour défiler.',
    carre: 'Un son dans chaque coin. Déplacez le point pour les mélanger, en tenant une note.'
  };
  var TITLES = { filtre: 'Filtre', vca: 'Volume (VCA)', disto: 'Distorsion', chorus: 'Chorus', delai: 'Délai', reverbe: 'Réverbe' };

  function h(tag, attrs) {
    var el = document.createElement(tag), k;
    for (k in attrs) {
      var v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'text') el.textContent = v;
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (var i = 2; i < arguments.length; i++) if (arguments[i] != null) el.append(arguments[i]);
    return el;
  }
  function svg(tag, attrs) {
    var el = document.createElementNS(SVG, tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    return el;
  }
  function btn(text, fn, attrs) {
    var a = { type: 'button', class: 'btn', text: text, onclick: fn };
    for (var k in attrs) a[k] = k === 'class' ? 'btn ' + attrs[k] : attrs[k];
    return h('button', a);
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ctx (fourni par tab-modular.js) : patch(), label(m, p), knob(q, v, onInput, onCommit), live(id, param, v),
     save(liste de [id, param, v]), edit(nom, fn(patch)), seqBody(m, controls), play(), sources() */
  Zik.synthViews = function (host, ctx) {
    var Mod = Zik.modular, Model = Zik.synthModel;
    var mode = 'facade', corner = 1, shown = null, sig = '', binds = {}, vals = {}, curves = [], scope = null;

    function def(type) { return Mod.MODULES[type]; }
    function param(type, id) { return def(type).params.find(function (q) { return q.id === id; }); }
    function mod(id) { return ctx.patch().modules.find(function (m) { return m.id === id; }); }
    function value(id, pid) {
      var k = id + ':' + pid;
      if (k in vals) return vals[k];
      var m = mod(id);
      if (!m) return 0;
      return m.params && typeof m.params[pid] === 'number' ? m.params[pid] : param(m.type, pid).def;
    }
    function bind(id, pid, fn) { (binds[id + ':' + pid] = binds[id + ':' + pid] || []).push(fn); }
    // pendant qu'on tourne ou qu'on tire : le son et tous les dessins suivent, sans toucher à l'historique
    function live(id, pid, v) {
      vals[id + ':' + pid] = v;
      ctx.live(id, pid, v);
      (binds[id + ':' + pid] || []).forEach(function (fn) { fn(v); });
    }
    function save(list) {
      list.forEach(function (x) { delete vals[x[0] + ':' + x[1]]; });
      ctx.save(list);
    }

    /* ---------------- réglages d'un module ---------------- */
    function controls(m, skip) {
      var box = h('div', {});
      if (m.type === 'seq') {
        var list = [];
        box.append(ctx.seqBody(m, list));
        list.forEach(function (c) { bind(m.id, c.q.id, c.set); });
        return box;
      }
      var choices = h('div', { class: 'mo-choices' }), knobs = h('div', { class: 'mo-params' });
      def(m.type).params.forEach(function (q) {
        if (skip && skip.indexOf(q.id) >= 0) return;
        if (q.options) {
          var sel = h('select', { class: 'select', 'data-key': 'v:' + m.id + ':' + q.id });
          q.options.forEach(function (o, i) { sel.append(h('option', { value: i, text: o })); });
          sel.value = value(m.id, q.id);
          sel.addEventListener('change', function () { live(m.id, q.id, +sel.value); save([[m.id, q.id, +sel.value]]); });
          bind(m.id, q.id, function (v) { sel.value = v; });
          choices.append(h('label', { class: 'mo-choice' }, h('span', { text: q.label }), sel));
        } else {
          var k = ctx.knob(q, value(m.id, q.id), function (v) { live(m.id, q.id, v); }, function (v) { save([[m.id, q.id, v]]); });
          k.el.dataset.key = 'v:' + m.id + ':' + q.id;
          bind(m.id, q.id, k.set);
          knobs.append(k.el);
        }
      });
      if (choices.childNodes.length) box.append(choices);
      if (knobs.childNodes.length) box.append(knobs);
      return box;
    }
    function title(m) {
      // numérotés parmi les modules montrés : dans un carré, chaque coin compte à part
      var p = ctx.patch(), name = ctx.label(m, shown ? { modules: shown } : p);
      if (m.type !== 'env' && m.type !== 'lfo') return name;
      var r = Model.role(p, m.id);
      return r ? def(m.type).name + ' du ' + r.replace(' et ', ' et du ') : name;
    }
    function block(m, extra) {
      var el = h('section', { class: 'sv-block sv-t-' + m.type, 'data-id': m.id, 'aria-label': title(m) },
        h('h4', { text: title(m), title: def(m.type).desc }));
      if (m.type === 'filtre') el.append(filterCurve(m));
      if (m.type === 'env') el.append(envCurve(m));
      el.append(controls(m));
      if (extra) el.append(extra);
      return el;
    }

    /* ---------------- courbe du filtre : glisser = coupure et résonance ---------------- */
    var FMIN = 20, FMAX = 18000, DBMIN = -36, DBMAX = 18;
    function fx(f) { return PAD + Math.log(f / FMIN) / Math.log(FMAX / FMIN) * (W - 2 * PAD); }
    function dy(db) { return PAD + (DBMAX - clamp(db, -90, DBMAX)) / (DBMAX - DBMIN) * (H - 2 * PAD); }
    // réponse d'un filtre en échelle à quatre pôles : H = N(s) / ((1+s)^4 + k)
    function response(f, fc, res, type) {
      var w = f / fc, k = res * 4.15;
      var re = 1 - 6 * w * w + w * w * w * w + k, im = 4 * w - 4 * w * w * w;
      var den = Math.sqrt(re * re + im * im) || 1e-6;
      var num = type === 0 ? 1 + k * 0.45 : type === 1 ? 4 * w * w : w * w * w * w;
      return 20 * Math.log10(num / den + 1e-9);
    }
    function filterCurve(m) {
      var fill = svg('path', { class: 'sv-fill' }), line = svg('path', { class: 'sv-line' }),
        dot = svg('circle', { class: 'sv-dot', r: 7, tabindex: 0, role: 'slider', 'data-key': 'v:' + m.id + ':courbe' });
      var box = svg('svg', { class: 'sv-curve', viewBox: '0 0 ' + W + ' ' + H, 'data-curve': 'filtre', 'data-id': m.id });
      [100, 1000, 10000].forEach(function (f) {
        var t = svg('text', { x: fx(f) + 3, y: H - 3 });
        t.textContent = f < 1000 ? f + ' Hz' : f / 1000 + ' kHz';
        box.append(svg('line', { x1: fx(f), x2: fx(f), y1: 0, y2: H, class: 'sv-grid' }), t);
      });
      box.append(fill, line, dot);
      var qc = param('filtre', 'coupure');
      function paint() {
        var fc = value(m.id, 'coupure'), res = value(m.id, 'res'), type = value(m.id, 'mode') | 0, d = '';
        for (var x = PAD; x <= W - PAD; x += 3) {
          var f = FMIN * Math.pow(FMAX / FMIN, (x - PAD) / (W - 2 * PAD));
          d += (d ? 'L' : 'M') + x + ' ' + dy(response(f, fc, res, type)).toFixed(1);
        }
        line.setAttribute('d', d);
        fill.setAttribute('d', d + 'L' + (W - PAD) + ' ' + H + 'L' + PAD + ' ' + H + 'Z');
        dot.setAttribute('cx', fx(clamp(fc, FMIN, FMAX)));
        dot.setAttribute('cy', PAD + (1 - res) * (H - 2 * PAD));
        var text = 'Coupure ' + Math.round(fc) + ' Hz, résonance ' + Math.round(res * 100) + ' %';
        dot.setAttribute('aria-label', 'Courbe du filtre. ' + text);
        dot.setAttribute('aria-valuenow', Math.round(fc));
        dot.setAttribute('aria-valuetext', text);
      }
      ['coupure', 'res', 'mode'].forEach(function (p) { bind(m.id, p, paint); });
      paint();
      function set(x, y) {
        live(m.id, 'coupure', Math.round(clamp(FMIN * Math.pow(FMAX / FMIN, (x - PAD) / (W - 2 * PAD)), qc.min, qc.max)));
        live(m.id, 'res', Math.round(clamp(1 - (y - PAD) / (H - 2 * PAD), 0, 1) * 100) / 100);
      }
      function done() { save([[m.id, 'coupure', value(m.id, 'coupure')], [m.id, 'res', value(m.id, 'res')]]); }
      drag(box, function (pt) { set(pt.x, pt.y); }, done);
      dot.addEventListener('keydown', function (e) {
        var v = { ArrowLeft: [-6, 0], ArrowRight: [6, 0], ArrowUp: [0, -6], ArrowDown: [0, 6] }[e.key];
        if (!v) return;
        e.preventDefault();
        set(+dot.getAttribute('cx') + v[0], +dot.getAttribute('cy') + v[1]);
        done();
      });
      return box;
    }

    // glisser dans un dessin : coordonnées du viewBox, le point saisi est choisi au départ
    function drag(box, move, done, start) {
      var id = null;
      function point(e) {
        var r = box.getBoundingClientRect(), vb = box.viewBox.baseVal;
        return { x: (e.clientX - r.left) / r.width * vb.width, y: (e.clientY - r.top) / r.height * vb.height };
      }
      box.addEventListener('pointerdown', function (e) {
        if (e.button) return;
        e.preventDefault();
        var pt = point(e);
        if (start) start(pt);
        id = e.pointerId;
        try { box.setPointerCapture(id); } catch (x) { /* pointeur déjà relâché */ }
        move(pt);
      });
      box.addEventListener('pointermove', function (e) { if (e.pointerId === id) move(point(e)); });
      var end = function (e) { if (e.pointerId === id) { id = null; done(); } };
      box.addEventListener('pointerup', end);
      box.addEventListener('pointercancel', end);
    }

    /* ---------------- enveloppe : trois points à tirer ---------------- */
    function envCurve(m) {
      var seg = (W - 2 * PAD) / 3.5, base = H - PAD, top = PAD + 6;
      var box = svg('svg', { class: 'sv-curve', viewBox: '0 0 ' + W + ' ' + H, 'data-curve': 'env', 'data-id': m.id });
      var fill = svg('path', { class: 'sv-fill' }), line = svg('path', { class: 'sv-line' });
      box.append(fill, line);
      var names = ['Attaque', 'Déclin et maintien', 'Relâche'];
      var dots = names.map(function (n, i) {
        var d = svg('circle', { class: 'sv-dot', r: 7, tabindex: 0, role: 'slider', 'data-h': i, 'data-key': 'v:' + m.id + ':h' + i });
        box.append(d);
        return d;
      });
      // temps <-> largeur, en échelle logarithmique
      function width(pid) { var q = param('env', pid); return 4 + Math.log(value(m.id, pid) / q.min) / Math.log(q.max / q.min) * (seg - 4); }
      function time(pid, w) {
        var q = param('env', pid);
        return +(q.min * Math.pow(q.max / q.min, clamp((w - 4) / (seg - 4), 0, 1))).toFixed(4);
      }
      var at = [];
      function paint() {
        var s = value(m.id, 's'), xa = PAD + width('a'), ys = base - s * (base - top), xd = xa + width('d'),
          xs = xd + seg / 2, xr = xs + width('r');
        var d = 'M' + PAD + ' ' + base + 'L' + xa + ' ' + top + 'C' + (xa + (xd - xa) * 0.2) + ' ' + ys + ' ' + (xa + (xd - xa) * 0.5) + ' ' + ys + ' ' + xd + ' ' + ys +
          'L' + xs + ' ' + ys + 'C' + (xs + (xr - xs) * 0.2) + ' ' + base + ' ' + (xs + (xr - xs) * 0.5) + ' ' + base + ' ' + xr + ' ' + base;
        line.setAttribute('d', d);
        fill.setAttribute('d', d + 'Z');
        at = [[xa, top], [xd, ys], [xr, base]];
        var texts = [ms(value(m.id, 'a')), ms(value(m.id, 'd')) + ', maintien ' + Math.round(s * 100) + ' %', ms(value(m.id, 'r'))];
        dots.forEach(function (c, i) {
          c.setAttribute('cx', at[i][0]);
          c.setAttribute('cy', at[i][1]);
          c.setAttribute('aria-label', names[i] + ' : ' + texts[i]);
          c.setAttribute('aria-valuetext', texts[i]);
          c.setAttribute('aria-valuenow', value(m.id, ['a', 'd', 'r'][i]));
        });
      }
      ['a', 'd', 's', 'r'].forEach(function (p) { bind(m.id, p, paint); });
      paint();
      var held = 0;
      var PARAMS = [['a'], ['d', 's'], ['r']];
      function set(x, y) {
        if (held === 0) live(m.id, 'a', time('a', x - PAD));
        else if (held === 1) {
          live(m.id, 'd', time('d', x - at[0][0]));
          live(m.id, 's', Math.round(clamp((base - y) / (base - top), 0, 1) * 100) / 100);
        } else live(m.id, 'r', time('r', x - at[1][0] - seg / 2));
      }
      function done() { save(PARAMS[held].map(function (p) { return [m.id, p, value(m.id, p)]; })); }
      drag(box, function (pt) { set(pt.x, pt.y); }, done, function (pt) {
        var best = 1e9;
        at.forEach(function (a, i) { var d = Math.hypot(a[0] - pt.x, a[1] - pt.y); if (d < best) { best = d; held = i; } });
      });
      dots.forEach(function (c, i) {
        c.addEventListener('keydown', function (e) {
          var v = { ArrowLeft: [-4, 0], ArrowRight: [4, 0], ArrowUp: [0, -6], ArrowDown: [0, 6] }[e.key];
          if (!v) return;
          e.preventDefault();
          held = i;
          set(at[i][0] + v[0], at[i][1] + v[1]);
          done();
        });
      });
      return box;
    }
    function ms(t) { return t < 1 ? Math.round(t * 1000) + ' ms' : t.toFixed(2).replace('.', ',') + ' s'; }

    /* ---------------- façade : tout, rangé par étage ---------------- */
    function section(name, list) {
      if (!list.length) return null;
      var row = h('div', { class: 'sv-row' });
      list.forEach(function (m) { row.append(block(m)); });
      return h('div', { class: 'sv-section' }, h('h3', { text: name }), row);
    }
    function facade(box, a) {
      var mods = a.modules.filter(function (m) { return m.id !== Model.MIX; });
      var of = function () { var t = Array.from(arguments); return mods.filter(function (m) { return t.indexOf(m.type) >= 0; }); };
      if (!mods.length) return box.append(h('p', { class: 'sv-empty', text: 'Ce patch est vide. Choisissez un son dans la liste.' }));
      [section('Sources', of('osc', 'super', 'bruit', 'mix', 'anneau')), section('Filtre', of('filtre')),
        section('Volume dans le temps', of('env')), section('Mouvement', of('lfo', 'att', 'eb', 'seq')),
        section('Effets', of('disto', 'chorus', 'delai', 'reverbe')), section('Jeu et sortie', of('clavier', 'vca', 'sortie'))]
        .forEach(function (s) { if (s) box.append(s); });
    }

    /* ---------------- courbes : en grand, avec la forme d'onde ---------------- */
    function curvesView(box, a) {
      scope = h('canvas', { class: 'sv-scope', role: 'img', 'aria-label': 'Forme d’onde en direct' });
      box.append(h('div', { class: 'sv-section' }, h('h3', { text: 'Ce que vous entendez' }), scope));
      var grid = h('div', { class: 'sv-curves' });
      var list = a.modules.filter(function (m) { return m.type === 'filtre'; }).concat(a.modules.filter(function (m) { return m.type === 'env'; }));
      list.forEach(function (m) {
        grid.append(h('section', { class: 'sv-block', 'data-id': m.id }, h('h4', { text: title(m) }), m.type === 'filtre' ? filterCurve(m) : envCurve(m)));
      });
      if (!list.length) grid.append(h('p', { class: 'sv-empty', text: 'Ce son n’a ni filtre ni enveloppe. Ajoutez un filtre dans la vue Chaîne.' }));
      box.append(grid);
    }

    /* ---------------- chaîne : des pédales dans l'ordre du son ---------------- */
    function chainView(box, a) {
      var p = ctx.patch();
      if (!a.end) return box.append(h('p', { class: 'sv-empty' }, 'Ce patch n’a pas de module Sortie. ',
        h('span', { class: 'adv-only', text: 'Ajoutez-en un dans la vue Câbles.' }), h('span', { class: 'simple-only', text: 'Chargez un autre son, ou réparez-le avec le mode Avancé.' })));
      var c = isSquare() ? corner : 0;
      var row = h('div', { class: 'sv-chain' });
      var src = h('div', { class: 'sv-pedal sv-source' }, h('h4', { text: 'Source' }));
      var sources = a.sources.filter(function (m) { return m.id !== Model.MIX; });
      sources.forEach(function (m) { src.append(h('h5', { text: title(m) }), controls(m)); });
      if (!a.headFrom) src.append(h('p', { class: 'sv-empty', text: 'Rien n’arrive à la sortie.' }));
      row.append(src);
      function adder(at) {
        var sel = h('select', { class: 'select sv-add', 'aria-label': 'Ajouter un effet ici', 'data-key': 'v:add:' + at });
        sel.append(h('option', { value: '', text: '+' }));
        Model.PEDALS.forEach(function (t) { sel.append(h('option', { value: t, text: TITLES[t] })); });
        sel.addEventListener('change', function () {
          var t = sel.value;
          if (t && p.modules.length >= 64) { sel.value = ''; return ctx.toast('64 modules au maximum.'); }
          if (t) ctx.edit('ajouter un effet', function (patch) { Model.addPedal(patch, t, at, c); });
        });
        return sel;
      }
      function movePedal(id, by) { ctx.edit('déplacer un effet', function (patch) { Model.movePedal(patch, id, by, c); }); }
      a.chain.forEach(function (m, i) {
        row.append(adder(i));
        var move = function (by) { movePedal(m.id, by); };
        var bar = h('div', { class: 'sv-moves' },
          btn('◀', function () { move(-1); }, { 'aria-label': 'Avancer ' + title(m), disabled: i === 0, 'data-key': 'v:left:' + m.id }),
          btn('▶', function () { move(1); }, { 'aria-label': 'Reculer ' + title(m), disabled: i === a.chain.length - 1, 'data-key': 'v:right:' + m.id }),
          Model.removable(p, m.id)
            ? btn('Retirer', function () { ctx.edit('retirer un effet', function (patch) { Model.removePedal(patch, m.id, c); }); }, { 'data-key': 'v:del:' + m.id })
            : h('span', { class: 'sv-note', text: 'coupe la note' }));
        var el = block(m, bar);
        el.classList.add('sv-pedal');
        row.append(el);
      });
      row.append(adder(a.chain.length), h('div', { class: 'sv-end', text: 'Sortie' }));
      chainPointer(row, movePedal);
      box.append(row);
      // le curseur en main n'est montré que s'il y a de quoi défiler
      if (window.ResizeObserver) new ResizeObserver(function () { row.classList.toggle('sv-can', overflows(row)); }).observe(row);
      var others = a.others.filter(function (m) { return m.type !== 'clavier' && a.chain.indexOf(m) < 0; });
      var s = section('Ce qui les fait bouger', others);
      if (s) box.append(s);
    }

    /* ---------------- chaîne : défiler à la souris, déplacer un module par son titre ---------------- */
    function room(el, d) { return d > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0; }
    function overflows(el) { return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1; }

    // La molette fait défiler la chaîne en largeur, sauf s'il reste à descendre (ou monter) pour la voir en entier
    function chainWheel(row, e) {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey) return; // un bouton rotatif a déjà pris la molette
      if (!e.shiftKey && Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // pavé tactile horizontal : natif
      var d = e.deltaY || e.deltaX; // avec Maj, certains systèmes donnent deltaX
      if (!e.shiftKey) {
        if (room(row, d)) return;
        var r = row.getBoundingClientRect(), v = host.getBoundingClientRect(), page = document.scrollingElement;
        var hidden = d > 0 ? r.bottom > Math.min(v.bottom, window.innerHeight) + 1 : r.top < Math.max(v.top, 0) - 1;
        if (hidden && (room(host, d) || room(page, d))) return;
      }
      if (d > 0 ? row.scrollLeft + row.clientWidth >= row.scrollWidth - 1 : row.scrollLeft <= 0) return;
      e.preventDefault();
      row.scrollLeft += d * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? row.clientWidth : 1);
    }

    // move(id, pas) : la même règle que les flèches ◀ ▶
    function chainPointer(row, move) {
      var NOPAN = 'button,select,input,textarea,label,a,.knob,.sv-curve,.sv-moves,[role="slider"],[tabindex]';
      row.addEventListener('wheel', function (e) { chainWheel(row, e); }, { passive: false });
      row.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        var head = e.target.closest('.sv-pedal:not(.sv-source) > h4');
        if (head) return lift(e, head.parentNode);
        // au doigt, le défilement natif suffit ; un clic sur la barre de défilement reste au navigateur
        if (e.pointerType === 'touch' || e.target.closest(NOPAN) || !overflows(row)) return;
        var r = row.getBoundingClientRect();
        if (e.clientX - r.left > row.clientWidth || e.clientY - r.top > row.clientHeight) return;
        var x = e.clientX + row.scrollLeft, y = e.clientY + row.scrollTop;
        follow(e, function (ev) { row.scrollLeft = x - ev.clientX; row.scrollTop = y - ev.clientY; }, function () {});
        row.classList.add('sv-panning');
      });

      // suit le pointeur jusqu'au relâchement ; end(false) si le geste est abandonné
      function follow(e, moved, end) {
        e.preventDefault();
        var id = e.pointerId;
        try { row.setPointerCapture(id); } catch (x) { /* pointeur déjà relâché */ }
        function onMove(ev) { if (ev.pointerId === id) moved(ev); }
        function stop(ok) {
          row.removeEventListener('pointermove', onMove);
          row.removeEventListener('pointerup', onUp);
          row.removeEventListener('pointercancel', onCancel);
          row.removeEventListener('lostpointercapture', onCancel);
          window.removeEventListener('keydown', onEsc, true);
          row.classList.remove('sv-panning');
          end(ok && row.isConnected);
        }
        function onUp(ev) { if (ev.pointerId === id) stop(true); }
        function onCancel(ev) { if (ev.pointerId === id) stop(false); }
        function onEsc(ev) { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stop(false); } }
        row.addEventListener('pointermove', onMove);
        row.addEventListener('pointerup', onUp);
        row.addEventListener('pointercancel', onCancel);
        row.addEventListener('lostpointercapture', onCancel);
        window.addEventListener('keydown', onEsc, true);
      }

      function lift(e, el) {
        var pedals = Array.from(row.querySelectorAll('.sv-pedal:not(.sv-source)')), gaps = row.querySelectorAll('.sv-add');
        var from = pedals.indexOf(el), to = from, x0 = e.clientX, y0 = e.clientY, x = x0, on = false, frame = 0;
        function aim() {
          // la place visée : autant de modules à gauche que de centres dépassés par le pointeur
          var gap = pedals.filter(function (m) { var r = m.getBoundingClientRect(); return r.left + r.width / 2 < x; }).length;
          to = gap > from ? gap - 1 : gap;
          gaps.forEach(function (g, i) { g.classList.toggle('sv-drop', to !== from && i === gap); });
        }
        // près d'un bord, la chaîne défile toute seule
        function auto() {
          var r = row.getBoundingClientRect(), edge = 60;
          var v = x < r.left + edge ? x - r.left - edge : x > r.right - edge ? x - r.right + edge : 0;
          if (v) { row.scrollLeft += clamp(v / 4, -18, 18); aim(); }
          frame = requestAnimationFrame(auto);
        }
        follow(e, function (ev) {
          x = ev.clientX;
          if (!on) {
            if (Math.hypot(x - x0, ev.clientY - y0) < 6) return;
            on = true;
            el.classList.add('sv-lifted');
            row.classList.add('sv-lifting');
            frame = requestAnimationFrame(auto);
          }
          aim();
        }, function (ok) {
          cancelAnimationFrame(frame);
          el.classList.remove('sv-lifted');
          row.classList.remove('sv-lifting');
          gaps.forEach(function (g) { g.classList.remove('sv-drop'); });
          if (ok && on && to !== from) move(el.dataset.id, to - from);
        });
      }
    }

    /* ---------------- carré de sons ---------------- */
    var CORNERS = ['Haut gauche', 'Haut droite', 'Bas gauche', 'Bas droite'];
    function isSquare() { return Model.isSquare(ctx.patch()); }
    function squareView(box) {
      var p = ctx.patch(), on = isSquare(), sources = ctx.sources();
      var mix = on ? mod(Model.MIX) : null;
      var picks = ['r:nappe', 'r:acide', 'r:cloche', 'r:pluck'];
      var selects = CORNERS.map(function (name, i) {
        var sel = h('select', { class: 'select', 'aria-label': 'Son du coin ' + name.toLowerCase(), 'data-key': 'v:coin' + i });
        sources.forEach(function (s) { sel.append(h('option', { value: s.ref, text: s.name })); });
        var ref = on ? mix.params['coin' + (i + 1)] : picks[i];
        // le son d'un coin peut avoir disparu de la liste : on garde son nom
        if (on && !sources.some(function (s) { return s.ref === ref; })) sel.append(h('option', { value: ref, text: mix.params['nom' + (i + 1)] || 'Son gardé' }));
        sel.value = ref;
        sel.addEventListener('change', function () {
          var s = sources.find(function (x) { return x.ref === sel.value; });
          if (s && on) ctx.edit('carré, changer un coin', function (patch) { Model.setCorner(patch, i + 1, s); });
        });
        return h('label', { class: 'mo-choice sv-c' + (i + 1) }, h('span', { text: name }), sel);
      });
      var pad = svg('svg', { class: 'sv-pad', viewBox: '0 0 200 200', 'data-curve': 'carre' });
      pad.append(svg('line', { x1: 100, x2: 100, y1: 0, y2: 200, class: 'sv-grid' }), svg('line', { x1: 0, x2: 200, y1: 100, y2: 100, class: 'sv-grid' }));
      var dot = svg('circle', { class: 'sv-dot', r: 9, tabindex: 0, role: 'slider', 'aria-label': 'Point de mélange, flèches pour déplacer', 'data-key': 'v:point' });
      pad.append(dot);
      var shares = h('p', { class: 'sv-shares mono' });
      var x = on ? mix.params.x : 0.5, y = on ? mix.params.y : 0.5;
      function paint() {
        dot.setAttribute('cx', 10 + x * 180);
        dot.setAttribute('cy', 10 + y * 180);
        dot.setAttribute('aria-valuetext', 'horizontal ' + Math.round(x * 100) + ' %, vertical ' + Math.round(y * 100) + ' %');
        dot.setAttribute('aria-valuenow', Math.round(x * 100));
        var w = Model.weights(x, y);
        shares.textContent = selects.map(function (l, i) { var s = l.lastChild; return s.options[s.selectedIndex].text + ' ' + Math.round(w[i] * 100) + ' %'; }).join('  ·  ');
      }
      function levels() {
        var q = mix.params;
        return Model.levels([q.vol1, q.vol2, q.vol3, q.vol4], x, y);
      }
      function set(px, py) {
        x = Math.round(clamp((px - 10) / 180, 0, 1) * 100) / 100;
        y = Math.round(clamp((py - 10) / 180, 0, 1) * 100) / 100;
        paint();
        if (on) levels().forEach(function (v, i) { ctx.live(Model.MIX, 'n' + (i + 1), v); });
      }
      function done() {
        if (!on) return;
        var list = [[Model.MIX, 'x', x], [Model.MIX, 'y', y]];
        levels().forEach(function (v, i) { list.push([Model.MIX, 'n' + (i + 1), v]); });
        save(list);
      }
      paint();
      if (on) {
        drag(pad, function (pt) { set(pt.x, pt.y); }, done);
        dot.addEventListener('keydown', function (e) {
          var v = { ArrowLeft: [-9, 0], ArrowRight: [9, 0], ArrowUp: [0, -9], ArrowDown: [0, 9] }[e.key];
          if (!v) return;
          e.preventDefault();
          set(10 + x * 180 + v[0], 10 + y * 180 + v[1]);
          done();
        });
      } else pad.classList.add('sv-off');
      var grid = h('div', { class: 'sv-square' }, selects[0], selects[1], pad, selects[2], selects[3]);
      box.append(grid);
      if (on) box.append(shares);
      else box.append(h('div', { class: 'sv-start' }, btn('Mélanger ces quatre sons', function () {
        var chosen = selects.map(function (l) { return sources.find(function (s) { return s.ref === l.lastChild.value; }); });
        ctx.create(Model.square(chosen));
      }, { class: 'accent', 'data-key': 'v:creer' }), h('p', { class: 'sv-note', text: 'Le mélange remplace le son en cours. « Annuler » le fait revenir.' })));
    }

    // sur un carré, façade, courbes et chaîne montrent un coin à la fois
    function cornerPicker(box) {
      var mix = mod(Model.MIX), bar = h('div', { class: 'sv-corners', role: 'group', 'aria-label': 'Coin du carré à régler' }, h('span', { text: 'Régler le son' }));
      [1, 2, 3, 4].forEach(function (i) {
        bar.append(btn(mix.params['nom' + i] || String(i), function () { corner = i; sig = ''; api.update(); },
          { class: i === corner ? 'on' : '', 'aria-pressed': i === corner ? 'true' : 'false', 'data-key': 'v:corner' + i }));
      });
      box.append(bar);
    }

    function render() {
      var focus = host.contains(document.activeElement) && document.activeElement.closest('[data-key]');
      var key = focus && focus.getAttribute('data-key'), top = host.scrollTop, left = host.querySelector('.sv-chain');
      var down = left ? left.scrollTop : 0;
      left = left ? left.scrollLeft : 0;
      binds = {}; vals = {}; scope = null; shown = null;
      host.textContent = '';
      var box = h('div', { class: 'sv sv-' + mode });
      host.append(box);
      if (mode === 'carre') squareView(box);
      else {
        var square = isSquare();
        if (square) cornerPicker(box);
        var a = Model.analyse(ctx.patch(), square ? corner : 0);
        shown = a.modules;
        if (mode === 'facade') facade(box, a);
        else if (mode === 'courbes') curvesView(box, a);
        else chainView(box, a);
      }
      host.scrollTop = top;
      var row = host.querySelector('.sv-chain');
      if (row) { row.scrollLeft = left; row.scrollTop = down; }
      if (key) {
        var again = host.querySelector('[data-key="' + key + '"]');
        if (again) (again.matches('button,select,circle') ? again : again.querySelector('[tabindex],input') || again).focus({ preventScroll: true });
      }
    }

    var api = {
      HELP: HELP,
      show: function (m) { mode = m; sig = ''; host.scrollTop = 0; },
      // reconstruit si la structure a changé, sinon ne met à jour que les valeurs
      update: function () {
        var p = ctx.patch(), sq = isSquare() ? mod(Model.MIX).params : null;
        var next = JSON.stringify([mode, corner, ctx.id(), p.modules.map(function (m) { return [m.id, m.type]; }), p.cables,
          sq ? [sq.coin1, sq.coin2, sq.coin3, sq.coin4] : 0, mode === 'carre' ? ctx.sources().map(function (s) { return s.ref + s.name; }).concat(sq ? [sq.x, sq.y] : []) : 0]);
        if (next !== sig) { sig = next; return render(); }
        vals = {};
        Object.keys(binds).forEach(function (k) {
          var i = k.lastIndexOf(':'), v = value(k.slice(0, i), k.slice(i + 1));
          binds[k].forEach(function (fn) { fn(v); });
        });
      },
      scope: function () { return scope; }
    };
    return api;
  };
})();
