// Zik : ce que les vues du synthé lisent et modifient dans un patch. Logique pure, sans page.
(function (root) {
  'use strict';
  var Zik = root.Zik = root.Zik || {};

  // modules à une seule entrée son : ceux qu'on peut enfiler comme des pédales
  var PEDALS = ['filtre', 'vca', 'disto', 'chorus', 'delai', 'reverbe'];
  var SOURCES = ['osc', 'super', 'bruit', 'mix', 'anneau'];
  var MIX = 'carre';                 // mélangeur d'un carré de sons
  var OUT = 'sortie-carre';

  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function byId(p, id) { return p.modules.find(function (m) { return m.id === id; }); }
  function into(p, id, port) { return p.cables.find(function (c) { return c.to[0] === id && c.to[1] === port; }); }
  function prefix(corner) { return corner ? 'c' + corner + '-' : ''; }

  /* Découpe le patch (ou un coin du carré) en sources, chaîne d'effets et commandes. */
  function analyse(p, corner) {
    var pre = prefix(corner);
    var mods = p.modules.filter(function (m) { return !pre || m.id.indexOf(pre) === 0; });
    var sortie = p.modules.find(function (m) { return m.type === 'sortie'; });
    var end = corner ? [MIX, 'e' + corner] : sortie ? [sortie.id, 'entree'] : null;
    var chain = [], seen = {}, cable = end && into(p, end[0], end[1]), headFrom = null;
    while (cable) {
      var m = byId(p, cable.from[0]);
      if (!m || PEDALS.indexOf(m.type) < 0 || seen[m.id]) { headFrom = cable.from.slice(); break; }
      seen[m.id] = true;
      chain.unshift(m);
      cable = into(p, m.id, 'entree');
    }
    var sources = mods.filter(function (m) { return SOURCES.indexOf(m.type) >= 0; });
    var others = mods.filter(function (m) { return !seen[m.id] && m.type !== 'sortie' && SOURCES.indexOf(m.type) < 0; });
    return { modules: mods, chain: chain, sources: sources, others: others, end: end, headFrom: headFrom, sortie: corner ? null : sortie };
  }

  // Recâble la chaîne dans l'ordre donné
  function rewire(p, a, ids) {
    if (!a.end) return;
    var targets = a.chain.map(function (m) { return m.id; }).concat(ids);
    p.cables = p.cables.filter(function (c) {
      if (c.to[0] === a.end[0] && c.to[1] === a.end[1]) return false;
      return !(c.to[1] === 'entree' && targets.indexOf(c.to[0]) >= 0);
    });
    var from = a.headFrom;
    ids.forEach(function (id) {
      if (from) p.cables.push({ from: from, to: [id, 'entree'] });
      from = [id, 'sortie'];
    });
    if (from) p.cables.push({ from: from.slice(), to: a.end.slice() });
  }
  function chainIds(a) { return a.chain.map(function (m) { return m.id; }); }

  function addPedal(p, type, at, corner) {
    var a = analyse(p, corner), def = Zik.modular.MODULES[type], n = 1;
    while (byId(p, prefix(corner) + type + n)) n++;
    var id = prefix(corner) + type + n, params = {};
    def.params.forEach(function (q) { params[q.id] = q.def; });
    if (type === 'vca') params.base = 1;          // sans commande, un VCA fermé coupe tout
    var last = p.modules[p.modules.length - 1];
    p.modules.push({ id: id, type: type, x: (last ? last.x : 0) + 40, y: (last ? last.y : 0) + 40, params: params });
    var ids = chainIds(a);
    ids.splice(at == null ? ids.length : at, 0, id);
    rewire(p, a, ids);
    return id;
  }
  // Le VCA commandé par une enveloppe arrête la note : sans lui elle ne finirait jamais
  function removable(p, id) {
    var m = byId(p, id);
    return !!m && !(m.type === 'vca' && into(p, id, 'cv'));
  }
  function removePedal(p, id, corner) {
    var a = analyse(p, corner);
    rewire(p, a, chainIds(a).filter(function (x) { return x !== id; }));
    p.modules = p.modules.filter(function (m) { return m.id !== id; });
    p.cables = p.cables.filter(function (c) { return c.from[0] !== id && c.to[0] !== id; });
  }
  function movePedal(p, id, by, corner) {
    var a = analyse(p, corner), ids = chainIds(a), i = ids.indexOf(id), j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    ids.splice(i, 1);
    ids.splice(j, 0, id);
    rewire(p, a, ids);
  }

  // À quoi sert une commande, d'après ses câbles
  function role(p, id) {
    var names = [];
    p.cables.forEach(function (c) {
      if (c.from[0] !== id) return;
      var t = byId(p, c.to[0]);
      if (!t) return;
      var n = t.type === 'vca' ? 'volume' : t.type === 'filtre' ? 'filtre' : t.type === 'osc' ? 'oscillateur' : '';
      if (n && names.indexOf(n) < 0) names.push(n);
    });
    return names.join(' et ');
  }

  /* ---------------- carré de sons ---------------- */
  // coins : 1 haut gauche, 2 haut droite, 3 bas gauche, 4 bas droite ; x, y entre 0 et 1
  function weights(x, y) { return [(1 - x) * (1 - y), x * (1 - y), (1 - x) * y, x * y]; }
  function levels(vols, x, y) {
    return weights(x, y).map(function (w, i) {
      var v = (vols[i] == null ? 0.8 : vols[i]) / 0.8;
      return Math.min(1, Math.round(Math.sqrt(w) * 0.64 * v * v * 1000) / 1000);
    });
  }
  function isSquare(p) {
    var m = byId(p, MIX);
    return !!(m && m.type === 'mix' && m.params && m.params.coin1);
  }
  function cornerPart(p, i, src) {
    var pre = prefix(i), mix = byId(p, MIX), sortie = src.modules.find(function (m) { return m.type === 'sortie'; });
    src.modules.forEach(function (m) {
      if (m.type === 'sortie') return;
      var c = clone(m);
      c.id = pre + m.id;
      c.y += (i - 1) * 900;
      p.modules.push(c);
    });
    src.cables.forEach(function (c) {
      if (sortie && c.to[0] === sortie.id) p.cables.push({ from: [pre + c.from[0], c.from[1]], to: [MIX, 'e' + i] });
      else p.cables.push({ from: [pre + c.from[0], c.from[1]], to: [pre + c.to[0], c.to[1]] });
    });
    mix.params['vol' + i] = sortie && sortie.params && sortie.params.volume != null ? sortie.params.volume : 0.8;
  }
  function applyLevels(p) {
    var mix = byId(p, MIX), q = mix.params;
    levels([q.vol1, q.vol2, q.vol3, q.vol4], q.x, q.y).forEach(function (v, i) { q['n' + (i + 1)] = v; });
  }
  // corners : quatre { ref, name, patch }
  function square(corners) {
    var p = { modules: [{ id: MIX, type: 'mix', x: 1600, y: 24, params: { x: 0.5, y: 0.5 } },
      { id: OUT, type: 'sortie', x: 1900, y: 24, params: { volume: 1 } }], cables: [{ from: [MIX, 'sortie'], to: [OUT, 'entree'] }] };
    var q = p.modules[0].params;
    corners.forEach(function (c, k) {
      q['coin' + (k + 1)] = c.ref;
      q['nom' + (k + 1)] = c.name;
      cornerPart(p, k + 1, c.patch);
    });
    applyLevels(p);
    return p;
  }
  function setCorner(p, i, c) {
    var pre = prefix(i), mix = byId(p, MIX);
    p.modules = p.modules.filter(function (m) { return m.id.indexOf(pre) !== 0; });
    p.cables = p.cables.filter(function (x) { return x.from[0].indexOf(pre) !== 0 && x.to[0].indexOf(pre) !== 0; });
    mix.params['coin' + i] = c.ref;
    mix.params['nom' + i] = c.name;
    cornerPart(p, i, c.patch);
    applyLevels(p);
  }

  Zik.synthModel = {
    PEDALS: PEDALS, MIX: MIX, analyse: analyse, addPedal: addPedal, removable: removable, removePedal: removePedal,
    movePedal: movePedal, role: role, weights: weights, levels: levels, isSquare: isSquare, square: square, setCorner: setCorner
  };
})(typeof window !== 'undefined' ? window : globalThis);
