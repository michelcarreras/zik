// Zik : synthétiseur modulaire (lot G).
// Tout le patch tourne dans UN SEUL AudioWorklet (« mo-rack »), échantillon par échantillon :
// les boucles de câbles sont possibles, et le rendu hors ligne est identique au temps réel.
//
// Signaux (tous des nombres, un câble les transporte tels quels) :
//   hauteur : en octaves (1 V/octave), 0 = do central (MIDI 60), 1 = une octave au-dessus
//   gate    : 0 (touche levée) ou 1 (touche enfoncée)
//   modulation : -1..1 (enveloppe et vélocité : 0..1)
//   audio   : -1..1 environ
//
// Ce même fichier est chargé deux fois : dans la page, et dans l'AudioWorklet.
function zikModularMain() {
  'use strict';
  var inWorklet = typeof registerProcessor === 'function';
  var root = typeof window !== 'undefined' ? window : globalThis;

  /* ---------------- Description des modules ---------------- */
  function P(id, label, min, max, def, o) {
    var p = { id: id, label: label, min: min, max: max, def: def, step: 0, curve: 'lin', unit: '' };
    for (var k in o) p[k] = o[k];
    return p;
  }
  function C(id, label, options, def) {
    return { id: id, label: label, min: 0, max: options.length - 1, def: def || 0, step: 1, curve: 'lin', unit: '', options: options };
  }
  function J(id, label, kind) { return { id: id, label: label, kind: kind }; }

  var SYNC = ['libre', '1/1', '1/2', '1/4', '1/8 pointée', '1/8', '1/16', '2 mesures'];
  var SYNC_BEATS = [0, 4, 2, 1, 0.75, 0.5, 0.25, 8];

  var MODULES = {
    clavier: { name: 'Clavier', family: 'Jeu', desc: 'Envoie la note jouée : sa hauteur, un signal tant que la touche est enfoncée et la force de frappe.',
      inputs: [], outputs: [J('hauteur', 'Hauteur', 'pitch'), J('gate', 'Gate', 'gate'), J('velo', 'Vélocité', 'mod')],
      params: [P('glide', 'Glissé', 0, 1, 0, { unit: 's' }), C('legato', 'Liaison', ['non', 'oui']), P('octave', 'Octave', -3, 3, 0, { step: 1 })] },
    osc: { name: 'Oscillateur', family: 'Sources', desc: 'Produit le son de base : une onde qui se répète à la hauteur de la note.',
      inputs: [J('hauteur', 'Hauteur', 'pitch'), J('fm', 'FM', 'audio'), J('pwm', 'Largeur', 'mod')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [C('forme', 'Forme', ['scie', 'impulsion', 'triangle', 'sinus']), P('oct', 'Octave', -4, 4, 0, { step: 1 }), P('demi', 'Demi-tons', -24, 24, 0, { step: 1 }),
        P('fin', 'Accord fin', -50, 50, 0, { unit: 'cents' }), P('pw', 'Largeur', 0.05, 0.95, 0.5), P('pwm', 'Effet largeur', 0, 1, 0), P('fm', 'Effet FM', 0, 1, 0), P('niveau', 'Niveau', 0, 1, 1)] },
    super: { name: 'Suroscillateur', family: 'Sources', desc: 'Sept ondes en dents de scie légèrement désaccordées : un son large et épais.',
      inputs: [J('hauteur', 'Hauteur', 'pitch')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [P('oct', 'Octave', -4, 4, 0, { step: 1 }), P('demi', 'Demi-tons', -24, 24, 0, { step: 1 }), P('desaccord', 'Désaccord', 0, 1, 0.35),
        P('melange', 'Mélange', 0, 1, 0.7), P('largeur', 'Stéréo', 0, 1, 0.8), P('niveau', 'Niveau', 0, 1, 1)] },
    bruit: { name: 'Bruit', family: 'Sources', desc: 'Du souffle : blanc (brillant) ou rose (plus doux). Pour le vent, la mer, les percussions.',
      inputs: [], outputs: [J('blanc', 'Blanc', 'audio'), J('rose', 'Rose', 'audio')], params: [P('niveau', 'Niveau', 0, 1, 1)] },
    lfo: { name: 'LFO', family: 'Modulation', desc: 'Une onde lente qui fait bouger un réglage toute seule : vibrato, balayage, wobble.',
      inputs: [J('reset', 'Relance', 'gate')], outputs: [J('sortie', 'Sortie', 'mod')],
      params: [C('forme', 'Forme', ['sinus', 'triangle', 'rampe', 'carré', 'hasard']), P('vitesse', 'Vitesse', 0.02, 40, 2, { curve: 'log', unit: 'Hz' }), C('sync', 'Tempo', SYNC), P('niveau', 'Niveau', 0, 1, 1)] },
    env: { name: 'Enveloppe', family: 'Modulation', desc: 'Dessine le volume dans le temps à chaque note : attaque, déclin, maintien, relâchement.',
      inputs: [J('gate', 'Gate', 'gate')], outputs: [J('sortie', 'Sortie', 'mod')],
      params: [P('a', 'Attaque', 0.001, 8, 0.005, { curve: 'log', unit: 's' }), P('d', 'Déclin', 0.005, 8, 0.3, { curve: 'log', unit: 's' }),
        P('s', 'Maintien', 0, 1, 0.7), P('r', 'Relâche', 0.005, 12, 0.3, { curve: 'log', unit: 's' })] },
    filtre: { name: 'Filtre', family: 'Traitement', desc: 'Enlève une partie des fréquences. La coupure assombrit ou éclaircit, la résonance fait chanter.',
      inputs: [J('entree', 'Entrée', 'audio'), J('coupure', 'Coupure', 'mod'), J('env', 'Enveloppe', 'mod'), J('clavier', 'Clavier', 'pitch')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [C('mode', 'Type', ['passe-bas', 'passe-bande', 'passe-haut']), P('coupure', 'Coupure', 20, 18000, 1200, { curve: 'log', unit: 'Hz' }), P('res', 'Résonance', 0, 1, 0.2),
        P('qmod', 'Effet mod.', -6, 6, 0, { unit: 'oct' }), P('qenv', 'Effet env.', -7, 7, 0, { unit: 'oct' }), P('suivi', 'Suivi clavier', 0, 1, 0.5), P('drive', 'Saturation', 0, 1, 0.1)] },
    vca: { name: 'VCA', family: 'Traitement', desc: 'Un robinet de volume commandé : branchez une enveloppe sur CV pour façonner la note.',
      inputs: [J('entree', 'Entrée', 'audio'), J('cv', 'CV', 'mod')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [P('base', 'Ouverture', 0, 1, 0), P('cv', 'Effet CV', 0, 1, 1)] },
    mix: { name: 'Mélangeur', family: 'Traitement', desc: 'Additionne jusqu’à quatre signaux, chacun avec son volume.',
      inputs: [J('e1', '1', 'audio'), J('e2', '2', 'audio'), J('e3', '3', 'audio'), J('e4', '4', 'audio')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [P('n1', 'Voie 1', 0, 1, 0.7), P('n2', 'Voie 2', 0, 1, 0.7), P('n3', 'Voie 3', 0, 1, 0.7), P('n4', 'Voie 4', 0, 1, 0.7)] },
    anneau: { name: 'Anneau', family: 'Traitement', desc: 'Multiplie deux signaux : des timbres métalliques, de cloche ou de robot.',
      inputs: [J('a', 'A', 'audio'), J('b', 'B', 'audio')], outputs: [J('sortie', 'Sortie', 'audio')], params: [P('dosage', 'Dosage', 0, 1, 1)] },
    att: { name: 'Atténuverseur', family: 'Modulation', desc: 'Dose, inverse ou décale un signal avant de l’envoyer ailleurs.',
      inputs: [J('entree', 'Entrée', 'mod')], outputs: [J('sortie', 'Sortie', 'mod')],
      params: [P('gain', 'Dosage', -1, 1, 0.5), P('decal', 'Décalage', -1, 1, 0)] },
    eb: { name: 'Échantillonneur-bloqueur', family: 'Modulation', desc: 'Capture le signal d’entrée à intervalles réguliers et le garde : des marches aléatoires avec du bruit.',
      inputs: [J('entree', 'Entrée', 'audio'), J('horloge', 'Horloge', 'gate')], outputs: [J('sortie', 'Sortie', 'mod')],
      params: [P('vitesse', 'Vitesse', 0.2, 40, 6, { curve: 'log', unit: 'Hz' }), P('lissage', 'Lissage', 0, 1, 0)] },
    seq: { name: 'Pas de séquence', family: 'Jeu', desc: 'Joue en boucle huit pas. Chaque pas a sa note et peut être muet.',
      inputs: [J('horloge', 'Horloge', 'gate'), J('reset', 'Relance', 'gate'), J('transpose', 'Transpose', 'pitch')], outputs: [J('hauteur', 'Hauteur', 'pitch'), J('gate', 'Gate', 'gate'), J('mod', 'Mod.', 'mod')],
      params: [C('division', 'Division', ['1/4', '1/8', '1/16'], 2), P('duree', 'Durée', 0.05, 0.95, 0.5)].concat(
        [1, 2, 3, 4, 5, 6, 7, 8].map(function (i) { return P('n' + i, 'Note ' + i, -24, 24, 0, { step: 1 }); }),
        [1, 2, 3, 4, 5, 6, 7, 8].map(function (i) { return C('p' + i, 'Pas ' + i, ['muet', 'joué'], 1); })) },
    disto: { name: 'Distorsion', family: 'Effets', desc: 'Salit et grossit le son : chaude, dure, ou repliée sur elle-même.',
      inputs: [J('entree', 'Entrée', 'audio')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [C('type', 'Type', ['chaude', 'dure', 'repli']), P('drive', 'Force', 0, 1, 0.4), P('niveau', 'Niveau', 0, 1, 0.7)] },
    chorus: { name: 'Chorus', family: 'Effets', desc: 'Double le son avec de légers décalages : plus large, plus mouvant.',
      inputs: [J('entree', 'Entrée', 'audio')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [P('vitesse', 'Vitesse', 0.05, 6, 0.6, { curve: 'log', unit: 'Hz' }), P('prof', 'Profondeur', 0, 1, 0.5), P('dosage', 'Dosage', 0, 1, 0.5)] },
    delai: { name: 'Délai', family: 'Effets', desc: 'Des échos qui se répètent, calables sur le tempo.',
      inputs: [J('entree', 'Entrée', 'audio')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [P('temps', 'Temps', 0.01, 1.5, 0.35, { curve: 'log', unit: 's' }), C('sync', 'Tempo', SYNC.slice(0, 7)), P('retour', 'Répétitions', 0, 0.95, 0.4),
        P('clarte', 'Clarté', 0, 1, 0.5), P('dosage', 'Dosage', 0, 1, 0.3), C('pingpong', 'Ping-pong', ['non', 'oui'], 1)] },
    reverbe: { name: 'Réverbe', family: 'Effets', desc: 'Place le son dans une pièce, de la petite salle à la cathédrale.',
      inputs: [J('entree', 'Entrée', 'audio')], outputs: [J('sortie', 'Sortie', 'audio')],
      params: [P('taille', 'Taille', 0, 1, 0.55), P('sombre', 'Assourdi', 0, 1, 0.4), P('dosage', 'Dosage', 0, 1, 0.25)] },
    sortie: { name: 'Sortie', family: 'Sortie', desc: 'Ce qui arrive ici s’entend. Un limiteur protège vos oreilles.',
      inputs: [J('entree', 'Entrée', 'audio')], outputs: [], params: [P('volume', 'Volume', 0, 1, 0.8)] }
  };
  var TYPES = Object.keys(MODULES);

  /* ---------------- DSP (uniquement dans l'AudioWorklet) ---------------- */
  if (inWorklet) {
    var SR = sampleRate, TAU = Math.PI * 2, C4 = 261.6255653;
    var tanh = Math.tanh;
    var clamp = function (x, a, b) { return x < a ? a : x > b ? b : x; };
    var smoothK = function (s) { return 1 - Math.exp(-1 / (s * SR)); };
    var KP = smoothK(0.012);
    var seed = 1;
    var rnd = function () { seed ^= seed << 13; seed |= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed |= 0; return (seed >>> 0) / 4294967296; };

    // Demi-bande pour redescendre du suréchantillonnage x2
    var HB = (function () {
      var h = [], sum = 0, n;
      for (n = -11; n <= 11; n++) {
        var x = n / 2, s = n === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
        var w = 0.42 + 0.5 * Math.cos(Math.PI * n / 12) + 0.08 * Math.cos(TAU * n / 12);
        h.push(0.5 * s * w); sum += 0.5 * s * w;
      }
      return h.map(function (v) { return v / sum; });
    })();
    function Decim() { this.b = new Float64Array(64); this.i = 0; }
    Decim.prototype.run = function (a, c) {
      var b = this.b; b[this.i] = a; this.i = (this.i + 1) & 63; b[this.i] = c; this.i = (this.i + 1) & 63;
      var j = this.i - 1, y = 0.0;
      y += HB[11] * b[(j - 11) & 63];
      for (var k = 0; k < 11; k += 2) y += HB[k] * (b[(j - k) & 63] + b[(j - 22 + k) & 63]);
      return y;
    };

    var blep = function (t, dt) {
      if (t < dt) { t /= dt; return t + t - t * t - 1; }
      if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
      return 0;
    };
    var blamp = function (t, dt) {
      if (t < dt) { t = t / dt - 1; return -t * t * t / 3; }
      if (t > 1 - dt) { t = (t - 1) / dt + 1; return t * t * t / 3; }
      return 0;
    };

    /* Chaque module : def, v (valeurs lissées), t (cibles), in (sources), o (sorties {l,r}) */
    var IMPL = {};

    IMPL.clavier = {
      init: function () { this.p = 0; this.first = true; this.trig = 0; this.g = 0; },
      tick: function (R) {
        var v = this.v, target = R.pitch + v[2];
        if (R.trig !== this.trig) {
          if (this.first) { this.p = target; this.first = false; }
          // front montant à chaque nouvelle note, sauf en liaison
          if (this.g > 0.5 && v[1] < 0.5) this.retrig = 1;
          this.trig = R.trig;
        }
        var g = this.t[0] > 0.001 ? smoothK(this.t[0] / 4) : 1;
        this.p += (target - this.p) * g;
        this.g = R.gate;
        var out = R.gate > 0.5 ? 1 : 0;
        if (this.retrig) { out = 0; this.retrig = 0; }
        this.o[0].l = this.first ? v[2] : this.p; this.o[1].l = out; this.o[2].l = R.vel;
      }
    };

    IMPL.osc = {
      init: function () { this.ph = 0; },
      tick: function () {
        var v = this.v, inp = this.in;
        var oct = (inp[0] ? inp[0].l : 0) + v[1] + v[2] / 12 + v[3] / 1200;
        var f = C4 * Math.pow(2, clamp(oct, -9, 7));
        var shape = v[0] | 0, fm = inp[1] ? inp[1].l * v[6] * v[6] : 0;
        var dt = f / SR, t = this.ph, y;
        if (shape === 3) {
          var a = t + fm * 1.6;
          y = Math.sin(TAU * a);
        } else {
          if (fm) dt *= 1 + fm * 6;                  // FM linéaire, peut traverser zéro
          var ad = Math.abs(dt); if (ad > 0.45) { ad = 0.45; dt = dt < 0 ? -0.45 : 0.45; }
          if (ad < 1e-7) ad = 1e-7;
          if (shape === 0) y = 2 * t - 1 - blep(t, ad);
          else if (shape === 1) {
            var pw = clamp(v[4] + (inp[2] ? inp[2].l * v[5] * 0.45 : 0), 0.05, 0.95);
            var t2 = t - pw; if (t2 < 0) t2 += 1;
            y = (t < pw ? 1 : -1) + blep(t, ad) - blep(t2, ad) - (2 * pw - 1);
          } else {
            var tb = t + 0.5; if (tb >= 1) tb -= 1;
            y = 1 - 4 * Math.abs(t - 0.5);
            y += 4 * ad * (blamp(t, ad) - blamp(tb, ad)) * 1;
          }
        }
        t += dt; t -= Math.floor(t); this.ph = t;
        this.o[0].l = this.o[0].r = y * v[7];
      }
    };

    var SUP = [-0.11, -0.0628, -0.0195, 0, 0.0199, 0.0622, 0.1074];
    var PAN = [-1, 0.7, -0.4, 0, 0.4, -0.7, 1];
    IMPL.super = {
      stereo: true,
      init: function () { this.ph = []; for (var i = 0; i < 7; i++) this.ph.push(rnd()); this.hl = 0; this.hr = 0; },
      tick: function () {
        var v = this.v, oct = (this.in[0] ? this.in[0].l : 0) + v[0] + v[1] / 12;
        var f = C4 * Math.pow(2, clamp(oct, -9, 7)), base = f / SR;
        var det = v[2] * v[2] * 0.9 + v[2] * 0.1, mix = v[3], w = v[4], l = 0, r = 0;
        for (var i = 0; i < 7; i++) {
          var dt = Math.min(0.45, base * (1 + SUP[i] * det)), t = this.ph[i];
          var y = 2 * t - 1 - blep(t, dt);
          t += dt; if (t >= 1) t -= 1; this.ph[i] = t;
          var g = i === 3 ? 1 - 0.45 * mix : 0.62 * mix;
          var p = PAN[i] * w;
          l += y * g * (1 - p * 0.8); r += y * g * (1 + p * 0.8);
        }
        // léger passe-haut pour éviter la bouillie dans le grave
        var k = Math.min(1, TAU * f * 0.5 / SR);
        this.hl += (l - this.hl) * k; this.hr += (r - this.hr) * k;
        var s = v[5] * 0.5;
        this.o[0].l = (l - this.hl * 0.6) * s; this.o[0].r = (r - this.hr * 0.6) * s;
      }
    };

    IMPL.bruit = {
      init: function () { this.b0 = this.b1 = this.b2 = 0; },
      tick: function () {
        var w = rnd() * 2 - 1, n = this.v[0];
        this.b0 = 0.99765 * this.b0 + w * 0.099046;
        this.b1 = 0.963 * this.b1 + w * 0.2965164;
        this.b2 = 0.57 * this.b2 + w * 1.0526913;
        this.o[0].l = w * n; this.o[1].l = (this.b0 + this.b1 + this.b2 + w * 0.1848) * 0.2 * n;
      }
    };

    IMPL.lfo = {
      init: function () { this.ph = 0; this.gate = 0; this.h = rnd() * 2 - 1; this.y = 0; },
      tick: function (R) {
        var v = this.v, g = this.in[0] ? this.in[0].l : 0;
        if (g > 0.5 && this.gate <= 0.5) this.ph = 0;
        this.gate = g;
        var s = this.t[2] | 0, f = s ? R.bpm / 60 / SYNC_BEATS[s] : v[1];
        var t = this.ph, shape = v[0] | 0, y;
        if (shape === 0) y = Math.sin(TAU * t);
        else if (shape === 1) y = t < 0.25 ? 4 * t : t < 0.75 ? 2 - 4 * t : 4 * t - 4;
        else if (shape === 2) y = 2 * t - 1;
        else if (shape === 3) y = t < 0.5 ? 1 : -1;
        else y = this.h;
        t += f / SR; if (t >= 1) { t -= 1; this.h = rnd() * 2 - 1; } this.ph = t;
        this.y += (y - this.y) * 0.08;               // arrondit les marches
        this.o[0].l = this.y * v[3];
      }
    };

    IMPL.env = {
      init: function () { this.y = 0; this.st = 0; this.gate = 0; },
      tick: function () {
        var v = this.v, g = this.in[0] ? this.in[0].l : 0, y = this.y;
        if (g > 0.5 && this.gate <= 0.5) this.st = 1;
        else if (g <= 0.5 && this.gate > 0.5) this.st = 3;
        this.gate = g;
        if (this.a !== v[0] || this.d !== v[1] || this.r !== v[3]) {
          this.a = v[0]; this.d = v[1]; this.r = v[3];
          this.ka = smoothK(Math.max(0.001, v[0]) / 1.45); this.kd = smoothK(v[1] / 4); this.kr = smoothK(v[3] / 4);
        }
        if (this.st === 1) { y += (1.3 - y) * this.ka; if (y >= 1) { y = 1; this.st = 2; } }
        else if (this.st === 2) y += (v[2] - y) * this.kd;
        else if (this.st === 3) { y += (0 - y) * this.kr; if (y < 1e-5) { y = 0; this.st = 0; } }
        this.y = y; this.o[0].l = y;
      }
    };

    function Ladder() { this.s1 = this.s2 = this.s3 = this.s4 = 0; this.x = 0; this.dec = new Decim(); }
    Ladder.prototype.core = function (x, G, g, k, mode) {
      var G2 = G * G, S = (G2 * G * this.s1 + G2 * this.s2 + G * this.s3 + this.s4) / (1 + g);
      var u = tanh((x - k * S) / (1 + k * G2 * G2));
      var v1 = (u - this.s1) * G, y1 = v1 + this.s1; this.s1 = y1 + v1;
      var v2 = (y1 - this.s2) * G, y2 = v2 + this.s2; this.s2 = y2 + v2;
      var v3 = (y2 - this.s3) * G, y3 = v3 + this.s3; this.s3 = y3 + v3;
      var v4 = (y3 - this.s4) * G, y4 = v4 + this.s4; this.s4 = y4 + v4;
      if (mode === 0) return y4;
      if (mode === 1) return 4 * (y2 - 2 * y3 + y4);
      return u - 4 * y1 + 6 * y2 - 4 * y3 + y4;
    };
    Ladder.prototype.run = function (x, G, g, k, mode) {
      var a = this.core(0.5 * (x + this.x), G, g, k, mode), b = this.core(x, G, g, k, mode);
      this.x = x; return this.dec.run(a, b);
    };
    IMPL.filtre = {
      init: function () { this.fl = new Ladder(); this.fr = new Ladder(); },
      tick: function () {
        var v = this.v, inp = this.in;
        var oct = (inp[1] ? inp[1].l * v[3] : 0) + (inp[2] ? inp[2].l * v[4] : 0) + (inp[3] ? inp[3].l * v[5] : 0);
        var fc = clamp(v[1] * Math.pow(2, oct), 16, Math.min(19000, SR * 0.45));
        var g = Math.tan(Math.PI * fc / (SR * 2)), G = g / (1 + g);
        var res = v[2], k = res * 4.15, mode = v[0] | 0, drive = 0.6 + v[6] * v[6] * 5;
        var comp = (mode === 0 ? 1 + k * 0.45 : 1) * drive, make = 1 / Math.pow(drive, 0.7);
        var a = inp[0] ? inp[0].l : 0;
        // un souffle imperceptible permet l'auto-oscillation
        this.o[0].l = this.fl.run(a * comp * 0.8 + (rnd() - 0.5) * 2e-5, G, g, k, mode) * make * 1.15;
        if (this.st) this.o[0].r = this.fr.run((inp[0] ? inp[0].r : 0) * comp * 0.8, G, g, k, mode) * make * 1.15;
        else this.o[0].r = this.o[0].l;
      }
    };

    IMPL.vca = {
      init: function () { this.g = 0; },
      tick: function () {
        var v = this.v, inp = this.in, cv = inp[1] ? inp[1].l : 0;
        var g = clamp(v[0] + cv * v[1], 0, 1.5);
        this.g += (g - this.g) * 0.06;               // environ 0,4 ms : pas de clic
        var i = inp[0];
        this.o[0].l = i ? i.l * this.g : 0; this.o[0].r = i ? i.r * this.g : 0;
      }
    };
    IMPL.mix = {
      tick: function () {
        var l = 0, r = 0;
        for (var i = 0; i < 4; i++) { var s = this.in[i]; if (s) { var g = this.v[i]; l += s.l * g; r += s.r * g; } }
        this.o[0].l = l; this.o[0].r = r;
      }
    };
    IMPL.anneau = {
      tick: function () {
        var a = this.in[0], b = this.in[1], m = this.v[0];
        if (!a) { this.o[0].l = this.o[0].r = 0; return; }
        this.o[0].l = a.l * (1 - m + m * (b ? b.l : 0)); this.o[0].r = a.r * (1 - m + m * (b ? b.r : 0));
      }
    };
    IMPL.att = { tick: function () { this.o[0].l = clamp((this.in[0] ? this.in[0].l : 0) * this.v[0] + this.v[1], -4, 4); } };

    IMPL.eb = {
      init: function () { this.ph = 1; this.h = 0; this.y = 0; this.gate = 0; },
      tick: function () {
        var src = this.in[0], x = src ? src.l : rnd() * 2 - 1, take = false;
        if (this.in[1]) { var g = this.in[1].l; take = g > 0.3 && this.gate <= 0.3; this.gate = g; }
        else { this.ph += this.v[0] / SR; if (this.ph >= 1) { this.ph -= 1; take = true; } }
        if (take) this.h = x;
        var l = this.v[1];
        this.y += (this.h - this.y) * (l > 0.001 ? smoothK(l * l * 0.3 + 0.0005) : 0.1);
        this.o[0].l = this.y;
      }
    };

    IMPL.seq = {
      init: function () { this.ph = 0; this.i = -1; this.clk = 0; this.rst = 0; this.p = 0; this.since = 0; this.period = 6000; },
      tick: function (R) {
        var v = this.v, t = this.t, inp = this.in, step = false, gate = 0;
        if (inp[1]) { var rs = inp[1].l; if (rs > 0.5 && this.rst <= 0.5) { this.i = -1; this.ph = 0; } this.rst = rs; }
        if (inp[0]) {
          var c = inp[0].l; this.since++;
          if (c > 0.3 && this.clk <= 0.3) { step = true; this.period = this.since; this.since = 0; }
          this.clk = c;
          gate = this.since < this.period * t[1] ? 1 : 0;
        } else {
          var beats = [1, 0.5, 0.25][t[0] | 0];
          if (this.i < 0 || this.ph >= 1) { step = true; this.ph = this.i < 0 ? 0 : this.ph - 1; }
          gate = this.ph < t[1] ? 1 : 0;
          this.ph += R.bpm / 60 / beats / SR;
        }
        if (step) this.i = (this.i + 1) % 8;
        if (this.i < 0) gate = 0;
        var i = Math.max(0, this.i), on = t[10 + i] > 0.5;
        if (on) this.p = t[2 + i] / 12;
        this.o[0].l = this.p + (inp[2] ? inp[2].l : 0);
        this.o[1].l = on ? gate : 0;
        this.o[2].l = t[2 + i] / 24;
      }
    };

    function Shaper() { this.h = [0, 0, 0, 0]; this.dec = new Decim(); this.dc = 0; }
    var shape = function (x, type) {
      if (type === 0) return tanh(x + 0.18) - 0.178;
      if (type === 1) return clamp(x, -0.8, 0.8) * 1.15;
      return Math.sin(x * 1.5707963);
    };
    Shaper.prototype.run = function (x, gain, type) {
      var h = this.h; h[0] = h[1]; h[1] = h[2]; h[2] = h[3]; h[3] = x;
      var mid = (-h[0] + 9 * h[1] + 9 * h[2] - h[3]) / 16;
      var y = this.dec.run(shape(h[1] * gain, type), shape(mid * gain, type));
      this.dc += (y - this.dc) * 0.001; return y - this.dc;
    };
    IMPL.disto = {
      init: function () { this.a = new Shaper(); this.b = new Shaper(); },
      tick: function () {
        var v = this.v, type = v[0] | 0, i = this.in[0];
        var gain = 1 + v[1] * v[1] * (type === 2 ? 8 : 24), make = v[2] / (type === 2 ? 1 : Math.pow(gain, 0.22));
        this.o[0].l = this.a.run(i ? i.l : 0, gain, type) * make;
        this.o[0].r = this.st ? this.b.run(i ? i.r : 0, gain, type) * make : this.o[0].l;
      }
    };

    function Line(sec) { this.n = Math.ceil(sec * SR) + 4; this.b = new Float32Array(this.n); this.w = 0; }
    Line.prototype.write = function (x) { this.b[this.w] = x; if (++this.w >= this.n) this.w = 0; };
    Line.prototype.read = function (d) {             // retard en échantillons, interpolé
      var p = this.w - d; while (p < 0) p += this.n;
      var i = p | 0, f = p - i, j = i + 1 >= this.n ? 0 : i + 1;
      return this.b[i] + (this.b[j] - this.b[i]) * f;
    };

    IMPL.chorus = {
      stereo: true,
      init: function () { this.a = new Line(0.05); this.b = new Line(0.05); this.ph = 0; },
      tick: function () {
        var v = this.v, i = this.in[0], l = i ? i.l : 0, r = i ? i.r : 0;
        this.a.write(l); this.b.write(r);
        this.ph += v[0] / SR; if (this.ph >= 1) this.ph -= 1;
        var d = v[1] * 0.0042 * SR, base = 0.011 * SR, p = TAU * this.ph;
        var wl = (this.a.read(base + d * Math.sin(p)) + this.a.read(base * 1.5 + d * Math.sin(p + 2.1))) * 0.6;
        var wr = (this.b.read(base + d * Math.sin(p + Math.PI)) + this.b.read(base * 1.5 + d * Math.sin(p + 5.2))) * 0.6;
        var m = v[2];
        this.o[0].l = l * (1 - m * 0.5) + wl * m; this.o[0].r = r * (1 - m * 0.5) + wr * m;
      }
    };

    IMPL.delai = {
      stereo: true,
      init: function () { this.a = new Line(3.1); this.b = new Line(3.1); this.d = 0; this.fl = 0; this.fr = 0; },
      tick: function (R) {
        var v = this.v, i = this.in[0], l = i ? i.l : 0, r = i ? i.r : 0, s = this.t[1] | 0;
        var sec = s ? Math.min(3, SYNC_BEATS[s] * 60 / R.bpm) : v[0], want = sec * SR;
        if (!this.d) this.d = want;
        this.d += (want - this.d) * 0.0004;          // glisse comme une bande
        var yl = this.a.read(this.d), yr = this.b.read(this.d), k = 0.08 + v[3] * v[3] * 0.85, fb = v[2];
        this.fl += (yl - this.fl) * k; this.fr += (yr - this.fr) * k;
        if (this.t[5] > 0.5) { this.a.write((l + r) * 0.5 + tanh(this.fr * fb)); this.b.write(tanh(this.fl * fb)); }
        else { this.a.write(l + tanh(this.fl * fb)); this.b.write(r + tanh(this.fr * fb)); }
        var m = v[4];
        this.o[0].l = l * (1 - m * 0.3) + this.fl * m; this.o[0].r = r * (1 - m * 0.3) + this.fr * m;
      }
    };

    // Réverbe : réseau de 8 retards croisés (Hadamard), diffusion en entrée, amortissement
    var REV = [1433, 1601, 1867, 2053, 2251, 2399, 2617, 2797];
    var APS = [142, 107, 379, 277];
    IMPL.reverbe = {
      stereo: true,
      init: function () {
        var sc = SR / 44100;
        this.len = REV.map(function (n) { return Math.round(n * sc * 1.15); });
        this.lines = this.len.map(function (n) { return new Line((n + 40) / SR); });
        this.ap = APS.map(function (n) { return { b: new Float32Array(Math.round(n * sc)), i: 0 }; });
        this.lp = new Float64Array(8); this.g = new Float64Array(8); this.x = new Float64Array(8); this.size = -1; this.ph = 0; this.hp = 0;
      },
      tick: function () {
        var v = this.v, i = this.in[0], l = i ? i.l : 0, r = i ? i.r : 0, k, x = this.x;
        if (Math.abs(v[0] - this.size) > 0.001) {
          this.size = v[0];
          var t60 = 0.35 * Math.pow(26, v[0]);
          for (k = 0; k < 8; k++) this.g[k] = Math.pow(10, -3 * this.len[k] / SR / t60);
        }
        var inx = (l + r) * 0.5;
        this.hp += (inx - this.hp) * 0.025; inx -= this.hp;
        for (k = 0; k < 4; k++) {
          var a = this.ap[k], d = a.b[a.i], y = d - 0.62 * inx;
          a.b[a.i] = inx + 0.62 * y; if (++a.i >= a.b.length) a.i = 0; inx = y;
        }
        this.ph += 0.7 / SR; if (this.ph >= 1) this.ph -= 1;
        var wob = Math.sin(TAU * this.ph) * 7, damp = 1 - v[1] * 0.82;
        for (k = 0; k < 8; k++) {
          var s = this.lines[k].read(this.len[k] + (k === 2 ? wob : k === 5 ? -wob : 0));
          this.lp[k] += (s - this.lp[k]) * damp; x[k] = this.lp[k] * this.g[k];
        }
        var outL = x[0] - x[2] + x[4] - x[6], outR = x[1] - x[3] + x[5] - x[7];
        for (var step = 1; step < 8; step <<= 1)
          for (var p = 0; p < 8; p += step << 1)
            for (k = p; k < p + step; k++) { var u = x[k], w = x[k + step]; x[k] = u + w; x[k + step] = u - w; }
        for (k = 0; k < 8; k++) this.lines[k].write(x[k] * 0.35355339 + (k & 1 ? -inx : inx) * 0.5);
        var m = v[2];
        this.o[0].l = l * (1 - m * 0.6) + outL * m * 0.9; this.o[0].r = r * (1 - m * 0.6) + outR * m * 0.9;
      }
    };

    /* ---- Mode Léger (téléphone, en direct seulement) : mêmes modules, calculs moins chers. Les réglages lents
       (hauteur du filtre, chorus) sont recalculés toutes les 16 valeurs (R.ctl), pas de suréchantillonnage,
       trois ondes au lieu de sept, réverbe à quatre retards. Complet et les exports ne passent jamais ici. ---- */
    var soft = function (x) { return x > 3 ? 1 : x < -3 ? -1 : x * (27 + x * x) / (27 + 9 * x * x); };
    var LIGHT = {};
    LIGHT.osc = function () {
      var v = this.v, inp = this.in;
      var oct = (inp[0] ? inp[0].l : 0) + v[1] + v[2] / 12 + v[3] / 1200;
      if (oct !== this.oct) { this.oct = oct; this.f = C4 * Math.pow(2, clamp(oct, -9, 7)); }
      var shape = v[0] | 0, fm = inp[1] ? inp[1].l * v[6] * v[6] : 0;
      var dt = this.f / SR, t = this.ph, y;
      if (shape === 3) y = Math.sin(TAU * (t + fm * 1.6));
      else {
        if (fm) dt *= 1 + fm * 6;
        var ad = Math.abs(dt); if (ad > 0.45) { ad = 0.45; dt = dt < 0 ? -0.45 : 0.45; }
        if (ad < 1e-7) ad = 1e-7;
        if (shape === 0) y = 2 * t - 1 - blep(t, ad);
        else if (shape === 1) {
          var pw = clamp(v[4] + (inp[2] ? inp[2].l * v[5] * 0.45 : 0), 0.05, 0.95);
          var t2 = t - pw; if (t2 < 0) t2 += 1;
          y = (t < pw ? 1 : -1) + blep(t, ad) - blep(t2, ad) - (2 * pw - 1);
        } else y = 1 - 4 * Math.abs(t - 0.5);
      }
      t += dt; t -= Math.floor(t); this.ph = t;
      this.o[0].l = this.o[0].r = y * v[7];
    };
    LIGHT.super = function (R) {
      var v = this.v, oct = (this.in[0] ? this.in[0].l : 0) + v[0] + v[1] / 12;
      if (oct !== this.oct) { this.oct = oct; this.f = C4 * Math.pow(2, clamp(oct, -9, 7)); }
      var base = this.f / SR, det = v[2] * v[2] * 0.9 + v[2] * 0.1, mix = v[3], w = v[4], l = 0, r = 0;
      for (var i = 0; i < 7; i += 3) {             // les deux extrêmes et le centre
        var dt = Math.min(0.45, base * (1 + SUP[i] * det)), t = this.ph[i];
        var y = 2 * t - 1 - blep(t, dt);
        t += dt; if (t >= 1) t -= 1; this.ph[i] = t;
        var g = i === 3 ? 1 - 0.45 * mix : 0.85 * mix;   // à peu près le niveau des sept ondes
        var p = PAN[i] * w * 0.8;
        l += y * g * (1 - p * 0.8); r += y * g * (1 + p * 0.8);
      }
      var k = Math.min(1, TAU * this.f * 0.5 / SR);
      this.hl += (l - this.hl) * k; this.hr += (r - this.hr) * k;
      var s = v[5] * 0.5;
      this.o[0].l = (l - this.hl * 0.6) * s; this.o[0].r = (r - this.hr * 0.6) * s;
    };
    var ladder = function (f, x, G, g, k, mode) {
      var G2 = G * G, S = (G2 * G * f.s1 + G2 * f.s2 + G * f.s3 + f.s4) / (1 + g);
      var u = soft((x - k * S) / (1 + k * G2 * G2));
      var v1 = (u - f.s1) * G, y1 = v1 + f.s1; f.s1 = y1 + v1;
      var v2 = (y1 - f.s2) * G, y2 = v2 + f.s2; f.s2 = y2 + v2;
      var v3 = (y2 - f.s3) * G, y3 = v3 + f.s3; f.s3 = y3 + v3;
      var v4 = (y3 - f.s4) * G, y4 = v4 + f.s4; f.s4 = y4 + v4;
      if (mode === 0) return y4;
      if (mode === 1) return 4 * (y2 - 2 * y3 + y4);
      return u - 4 * y1 + 6 * y2 - 4 * y3 + y4;
    };
    LIGHT.filtre = function (R) {
      var v = this.v, inp = this.in, c = this.c || (this.c = new Float64Array(6));
      if (R.ctl || !c[1]) {
        var oct = (inp[1] ? inp[1].l * v[3] : 0) + (inp[2] ? inp[2].l * v[4] : 0) + (inp[3] ? inp[3].l * v[5] : 0);
        var fc = clamp(v[1] * Math.pow(2, oct), 16, SR * 0.42);
        var g = Math.tan(Math.PI * fc / SR), k = v[2] * 4.15, mode = v[0] | 0, drive = 0.6 + v[6] * v[6] * 5;
        c[0] = g; c[1] = g / (1 + g); c[2] = k; c[3] = mode; c[4] = (mode === 0 ? 1 + k * 0.45 : 1) * drive * 0.8;
        c[5] = 1.15 / Math.pow(drive, 0.7);
      }
      var a = inp[0] ? inp[0].l : 0;
      this.o[0].l = ladder(this.fl, a * c[4] + (rnd() - 0.5) * 2e-5, c[1], c[0], c[2], c[3]) * c[5];
      this.o[0].r = this.st ? ladder(this.fr, (inp[0] ? inp[0].r : 0) * c[4], c[1], c[0], c[2], c[3]) * c[5] : this.o[0].l;
    };
    var sat = function (s, x, gain, type) {
      var y = type === 0 ? soft(x * gain + 0.18) - 0.178 : shape(x * gain, type);
      s.dc += (y - s.dc) * 0.001; return y - s.dc;
    };
    LIGHT.disto = function (R) {
      var v = this.v, type = v[0] | 0, i = this.in[0];
      if (R.ctl || !this.gain) {
        this.gain = 1 + v[1] * v[1] * (type === 2 ? 8 : 24);
        this.make = v[2] / (type === 2 ? 1 : Math.pow(this.gain, 0.22));
      }
      this.o[0].l = sat(this.a, i ? i.l : 0, this.gain, type) * this.make;
      this.o[0].r = this.st ? sat(this.b, i ? i.r : 0, this.gain, type) * this.make : this.o[0].l;
    };
    LIGHT.chorus = function (R) {
      var v = this.v, i = this.in[0], l = i ? i.l : 0, r = i ? i.r : 0, k;
      var at = this.at || (this.at = new Float64Array(4)), by = this.by || (this.by = new Float64Array(4));
      this.a.write(l); this.b.write(r);
      if (R.ctl || !at[0]) {
        this.ph += v[0] * 16 / SR; if (this.ph >= 1) this.ph -= 1;
        var d = v[1] * 0.0042 * SR, base = 0.011 * SR, p = TAU * this.ph;
        for (k = 0; k < 4; k++) {
          var to = base * (k & 1 ? 1.5 : 1) + d * Math.sin(p + (k === 0 ? 0 : k === 1 ? 2.1 : k === 2 ? Math.PI : 5.2));
          if (!at[k]) at[k] = to;
          by[k] = (to - at[k]) / 16;
        }
      }
      for (k = 0; k < 4; k++) at[k] += by[k];
      var wl = (this.a.read(at[0]) + this.a.read(at[1])) * 0.6, wr = (this.b.read(at[2]) + this.b.read(at[3])) * 0.6, m = v[2];
      this.o[0].l = l * (1 - m * 0.5) + wl * m; this.o[0].r = r * (1 - m * 0.5) + wr * m;
    };
    LIGHT.reverbe = function (R) {
      var v = this.v, i = this.in[0], l = i ? i.l : 0, r = i ? i.r : 0, k, x = this.x;
      if (Math.abs(v[0] - this.size) > 0.001) {
        this.size = v[0];
        var t60 = 0.35 * Math.pow(26, v[0]);
        for (k = 0; k < 8; k++) this.g[k] = Math.pow(10, -3 * this.len[k] / SR / t60);
      }
      var inx = (l + r) * 0.5;
      this.hp += (inx - this.hp) * 0.025; inx -= this.hp;
      for (k = 0; k < 2; k++) {
        var a = this.ap[k], d = a.b[a.i], y = d - 0.62 * inx;
        a.b[a.i] = inx + 0.62 * y; if (++a.i >= a.b.length) a.i = 0; inx = y;
      }
      var damp = 1 - v[1] * 0.82;
      for (k = 0; k < 4; k++) {
        var line = this.lines[k * 2 + 1], q = line.w - this.len[k * 2 + 1]; if (q < 0) q += line.n;
        this.lp[k] += (line.b[q] - this.lp[k]) * damp; x[k] = this.lp[k] * this.g[k * 2 + 1];
      }
      var s0 = x[0] + x[1], s1 = x[0] - x[1], s2 = x[2] + x[3], s3 = x[2] - x[3], f = inx * 0.707;
      this.lines[1].write((s0 + s2) * 0.5 + f); this.lines[3].write((s1 + s3) * 0.5 - f);
      this.lines[5].write((s0 - s2) * 0.5 + f); this.lines[7].write((s1 - s3) * 0.5 - f);
      var m = v[2], outL = (x[0] - x[2]) * 0.65, outR = (x[1] - x[3]) * 0.65;
      this.o[0].l = l * (1 - m * 0.6) + outL * m * 0.9; this.o[0].r = r * (1 - m * 0.6) + outR * m * 0.9;
    };
    /* ceux-là ne font que du son : on peut les arrêter dans un coin du carré qu'on n'entend pas */
    var SOUND = { osc: 1, super: 1, bruit: 1, filtre: 1, vca: 1, mix: 1, anneau: 1, disto: 1, chorus: 1, delai: 1, reverbe: 1 };

    IMPL.sortie = {
      tick: function (R) {
        var i = this.in[0], g = this.v[0] / 0.8;
        if (i) { g *= g * 0.5; R.outL += i.l * g; R.outR += i.r * g; }
      }
    };

    /* ---- Le rack : construit le graphe et le fait tourner ---- */
    var NAMES = ['pitch', 'gate', 'vel', 'trig'], SLOTS = 8;
    var KNAMES = [], VNAMES = [];
    for (var sl = 0; sl < SLOTS; sl++) { KNAMES.push('k' + sl); VNAMES.push('v' + sl); }

    class MoRack extends AudioWorkletProcessor {
      static get parameterDescriptors() {
        var d = NAMES.map(function (n) { return { name: n, defaultValue: n === 'vel' ? 0.8 : 0, automationRate: 'a-rate' }; });
        for (var i = 0; i < SLOTS; i++) {
          d.push({ name: 'k' + i, defaultValue: -1, automationRate: 'k-rate' });
          d.push({ name: 'v' + i, defaultValue: 0, automationRate: 'k-rate' });
        }
        return d;
      }
      constructor(opts) {
        super();
        var o = opts.processorOptions || {};
        seed = 0x2f6e2b1 | 0;
        this.R = { pitch: 0, gate: 0, vel: 0.8, trig: 0, bpm: o.bpm || 120, outL: 0, outR: 0, ctl: false };
        this.light = !!o.light; this.quiet = 0; this.asleep = false;
        this.sr = sampleRate; this.kpl = 0; this.pl = 0; this.pr = 0;
        this.byId = new Map(); this.mods = []; this.fbs = [];
        this.fade = 1; this.pending = null; this.alive = true;
        this.dcl = [0, 0]; this.dcr = [0, 0]; this.lim = 1; this.seen = [];
        this.build(o.patch || { modules: [], cables: [] });
        this.port.onmessage = (e) => {
          var m = e.data;
          this.asleep = false; this.quiet = 0;
          if (m.type === 'patch') this.change(m.patch);
          else if (m.type === 'param') this.set(m.id, m.param, m.value);
          else if (m.type === 'bpm') this.R.bpm = m.bpm;
          else if (m.type === 'dispose') this.alive = false;
        };
      }
      change(patch) {
        if (this.pending || this.signature(patch) !== this.sig) { this.pending = patch; return; }
        patch.modules.forEach((m) => {
          var def = MODULES[m.type];
          if (def) def.params.forEach((p) => this.set(m.id, p.id, m.params && m.params[p.id] != null ? m.params[p.id] : p.def));
        });
        if (patch.bpm) this.R.bpm = patch.bpm;
      }
      // tout ce qui ne peut pas être changé sans un bref silence
      signature(patch) {
        return JSON.stringify([patch.modules.map(function (m) {
          var def = MODULES[m.type];
          return [m.id, m.type, def ? def.params.filter(function (p) { return p.options; }).map(function (p) { return m.params && m.params[p.id]; }) : 0];
        }), patch.cables]);
      }
      set(id, param, value) {
        var mod = this.byId.get(id); if (!mod) return;
        var i = mod.pidx[param]; if (i == null || !isFinite(value)) return;
        var p = mod.def.params[i];
        value = clamp(value, p.min, p.max);
        mod.t[i] = value; if (p.options || p.step) mod.v[i] = value;
      }
      build(patch) {
        var old = this.byId, byId = new Map(), list = [];
        if (this.light) {
          // un carré fait tourner quatre sons à la fois : en Léger il est calculé à demi-fréquence (aigus jusqu'à 7 kHz)
          var sr = patch.modules.some(function (m) { return m.id === 'carre' && m.type === 'mix'; }) ? sampleRate / 2 : sampleRate;
          if (sr !== this.sr) { this.sr = sr; old = new Map(); }
          SR = this.sr; this.kpl = 1 - Math.pow(1 - smoothK(0.012), 16);
        }
        this.sig = this.signature(patch);
        if (patch.bpm) this.R.bpm = patch.bpm;
        patch.modules.forEach(function (m) {
          var def = MODULES[m.type]; if (!def) return;
          var mod = old.get(m.id);
          var fresh = !mod || mod.type !== m.type;
          if (fresh) {
            var impl = IMPL[m.type];
            mod = { type: m.type, id: m.id, def: def, tick: impl.tick, own: !!impl.stereo,
              v: new Float64Array(def.params.length), t: new Float64Array(def.params.length), pidx: {},
              o: def.outputs.map(function () { return { l: 0, r: 0, mod: null }; }) };
            mod.o.forEach(function (o) { o.mod = mod; });
            if (impl.init) impl.init.call(mod);
          }
          def.params.forEach(function (p, i) {
            mod.pidx[p.id] = i;
            var val = m.params && isFinite(m.params[p.id]) ? m.params[p.id] : p.def;
            mod.t[i] = clamp(val, p.min, p.max);
            if (fresh || p.options || p.step) mod.v[i] = mod.t[i];
          });
          mod.in = def.inputs.map(function () { return null; });
          mod.srcs = [];
          byId.set(m.id, mod); list.push(mod);
        });
        var cables = [];
        (patch.cables || []).forEach(function (c) {
          var a = byId.get(c.from[0]), b = byId.get(c.to[0]); if (!a || !b) return;
          var oi = a.def.outputs.findIndex(function (j) { return j.id === c.from[1]; });
          var ii = b.def.inputs.findIndex(function (j) { return j.id === c.to[1]; });
          if (oi < 0 || ii < 0) return;
          var cab = { a: a, b: b, oi: oi, ii: ii, fb: false };
          b.srcs.push(cab); cables.push(cab);
        });
        // ordre de calcul ; un câble qui referme une boucle lit l'échantillon précédent, adouci
        var order = [], state = new Map();
        var visit = function (mod) {
          state.set(mod, 1);
          mod.srcs.forEach(function (c) {
            var s = state.get(c.a);
            if (s === 1) c.fb = true; else if (!s) visit(c.a);
          });
          state.set(mod, 2); order.push(mod);
        };
        list.forEach(function (m) { if (m.type === 'sortie' && !state.get(m)) visit(m); });
        list.forEach(function (m) { if (!state.get(m)) visit(m); });
        var fbs = [];
        cables.forEach(function (c) {
          if (c.fb) { var px = { l: 0, r: 0, src: c.a.o[c.oi] }; fbs.push(px); c.b.in[c.ii] = px; }
          else c.b.in[c.ii] = c.a.o[c.oi];
        });
        order.forEach(function (m) { m.st = m.own; });
        for (var pass = 0; pass < 3; pass++) order.forEach(function (m) {
          if (m.srcs.some(function (c) { return c.a.st; })) m.st = true;
        });
        this.byId = byId; this.mods = order; this.list = list; this.fbs = fbs;
        if (this.light) {
          var carre = byId.get('carre');
          this.carre = carre && carre.type === 'mix' ? carre : null;
          this.seq = list.some(function (m) { return m.type === 'seq'; });
          order.forEach(function (m) {
            m.tick = LIGHT[m.type] || IMPL[m.type].tick;
            var c = /^c([1-4])-/.exec(m.id);
            m.corner = c && SOUND[m.type] ? +c[1] - 1 : -1;
          });
        }
      }
      process(inputs, outputs, params) {
        if (!this.alive) return false;
        var out = outputs[0], L = out[0], Rr = out[1] || out[0], R = this.R, n = L.length, i, m, k;
        for (i = 0; i < SLOTS; i++) {                // automations planifiées (setParam avec une date)
          var key = params[KNAMES[i]][0], val = params[VNAMES[i]][0];
          if (key >= 0) {
            var s = this.seen[i];
            if (!s || s[0] !== key || s[1] !== val) {
              this.seen[i] = [key, val];
              this.asleep = false; this.quiet = 0;
              var mm = this.list[Math.floor(key / 64)];
              if (mm) { var pd = mm.def.params[key % 64]; if (pd) this.set(mm.id, pd.id, val); }
            }
          }
        }
        if (this.pending && this.fade <= 0) { this.build(this.pending); this.pending = null; }
        var pi = params.pitch, ga = params.gate, ve = params.vel, tr = params.trig;
        var light = this.light;
        if (light) {                                 // plus de note et plus d'écho : le rack dort
          var on = ga[ga.length - 1] > 0.5 || ga[0] > 0.5;
          if (on) { this.asleep = false; this.quiet = 0; }
          if (this.asleep) { L.fill(0); Rr.fill(0); return true; }
        }
        SR = this.sr;                                // chaque rack a sa fréquence de calcul
        var half = SR < sampleRate ? 2 : 1;
        if (half === 2) n >>= 1;
        var fadeDown = 1 / (0.005 * SR), fadeUp = 1 / (0.015 * SR), rel = smoothK(0.12);
        var kp = light ? this.kpl : KP, loud = 0;
        for (var j = 0; j < n; j++) {
          var at = j * half;
          R.pitch = pi.length > 1 ? pi[at] : pi[0]; R.gate = ga.length > 1 ? ga[at] : ga[0];
          R.vel = ve.length > 1 ? ve[at] : ve[0]; R.trig = tr.length > 1 ? tr[at] : tr[0];
          R.outL = 0; R.outR = 0;
          var fbs = this.fbs;
          for (i = 0; i < fbs.length; i++) { var px = fbs[i]; px.l = tanh(px.src.l); px.r = tanh(px.src.mod.st ? px.src.r : px.src.l); }
          var mods = this.mods, smooth = !light || (j & 15) === 0, mute = 0;
          R.ctl = smooth;
          if (light && this.carre) {                 // coins qu'on n'entend pas : leur son n'est pas calculé
            var cv = this.carre.v, ct = this.carre.t;
            for (k = 0; k < 4; k++) if (cv[k] < 0.02 && ct[k] < 0.02) mute |= 1 << k;
          }
          for (i = 0; i < mods.length; i++) {
            m = mods[i];
            var v = m.v, t = m.t;
            if (smooth) for (k = 0; k < v.length; k++) if (v[k] !== t[k]) { v[k] += (t[k] - v[k]) * kp; if (Math.abs(t[k] - v[k]) < 1e-6) v[k] = t[k]; }
            if (mute && m.corner >= 0 && mute & (1 << m.corner)) { var z = m.o[0]; z.l = z.r = 0; continue; }
            m.tick(R);
            var os = m.o;
            for (k = 0; k < os.length; k++) {
              var o = os[k];
              if (!m.st) o.r = o.l;
              // garde-fou : jamais de valeur folle dans une boucle
              if (!(o.l > -16 && o.l < 16 && o.r > -16 && o.r < 16)) {
                o.l = o.l > 0 ? 16 : o.l < 0 ? -16 : 0; o.r = o.r > 0 ? 16 : o.r < 0 ? -16 : 0;
              }
            }
          }
          // sortie : coupe la composante continue, limiteur de sécurité, plafond -1 dBFS
          var l = R.outL, r = R.outR;
          var hl = l - this.dcl[0] + 0.9989 * this.dcl[1]; this.dcl[0] = l; this.dcl[1] = hl;
          var hr = r - this.dcr[0] + 0.9989 * this.dcr[1]; this.dcr[0] = r; this.dcr[1] = hr;
          var peak = Math.max(Math.abs(hl), Math.abs(hr));
          var want = peak > 0.75 ? 0.75 / peak : 1;
          if (want < this.lim) this.lim += (want - this.lim) * 0.12; else this.lim += (want - this.lim) * rel * 0.3;
          hl *= this.lim; hr *= this.lim;
          if (hl > 0.75) hl = 0.75 + 0.14 * tanh((hl - 0.75) / 0.14); else if (hl < -0.75) hl = -0.75 + 0.14 * tanh((hl + 0.75) / 0.14);
          if (hr > 0.75) hr = 0.75 + 0.14 * tanh((hr - 0.75) / 0.14); else if (hr < -0.75) hr = -0.75 + 0.14 * tanh((hr + 0.75) / 0.14);
          if (this.pending) this.fade = Math.max(0, this.fade - fadeDown);
          else if (this.fade < 1) this.fade = Math.min(1, this.fade + fadeUp);
          hl *= this.fade; hr *= this.fade;
          if (half === 1) { L[j] = hl; Rr[j] = hr; }
          else {
            L[at] = (this.pl + hl) * 0.5; Rr[at] = (this.pr + hr) * 0.5; L[at + 1] = hl; Rr[at + 1] = hr;
            this.pl = hl; this.pr = hr;
          }
          if (light && (hl > 1e-4 || hl < -1e-4 || hr > 1e-4 || hr < -1e-4)) loud = 1;
        }
        if (light) {
          if (loud || this.pending || this.seq || R.gate > 0.5) this.quiet = 0;
          else if ((this.quiet += n) > 2 * SR) this.asleep = true;
        }
        return true;
      }
    }
    registerProcessor('mo-rack', MoRack);
    return;
  }

  /* ---------------- Page : préréglages et instance ---------------- */
  var Zik = root.Zik = root.Zik || {};

  // M(id, type, params) et "a.sortie>b.entree"
  function patch(mods, cables, bpm) {
    var p = {
      modules: mods.map(function (m) {
        var def = MODULES[m[1]], params = {};
        def.params.forEach(function (q) { params[q.id] = q.def; });
        for (var k in m[2]) params[k] = m[2][k];
        return { id: m[0], type: m[1], x: 0, y: 0, params: params };
      }),
      cables: cables.map(function (s) {
        var a = s.split('>');
        return { from: a[0].split('.'), to: a[1].split('.') };
      })
    };
    if (bpm) p.bpm = bpm;
    arrange(p);
    return p;
  }

  // Range les modules en colonnes, de la source vers la sortie
  var SIZE = { w: 232, gap: 40 };
  function arrange(p, heightOf, maxH) {
    var depth = {};
    p.modules.forEach(function (m) { depth[m.id] = m.type === 'clavier' ? 0 : 1; });
    for (var n = 0; n < p.modules.length; n++) {
      p.cables.forEach(function (c) {
        var a = c.from[0], b = c.to[0];
        if (depth[b] < depth[a] + 1 && depth[a] + 1 <= n + 2) depth[b] = depth[a] + 1;
      });
    }
    p.modules.forEach(function (m) { if (m.type === 'sortie') depth[m.id] = 99; });
    var cols = {};
    p.modules.forEach(function (m) { (cols[depth[m.id]] = cols[depth[m.id]] || []).push(m); });
    var x = 24, y = 24, limit = maxH || 700;
    var h = heightOf || function (m) {
      var d = MODULES[m.type];
      return 70 + Math.ceil(d.params.length / (m.type === 'seq' ? 4 : 2)) * 62 + Math.max(d.inputs.length, d.outputs.length) * 30;
    };
    // petites colonnes empilées : on n'avance que lorsqu'elles débordent
    Object.keys(cols).map(Number).sort(function (a, b) { return a - b; }).forEach(function (k) {
      if (y > 24) { x += SIZE.w + SIZE.gap; y = 24; }
      cols[k].forEach(function (m) {
        var hm = h(m);
        if (y > 24 && y + hm > limit) { x += SIZE.w + 16; y = 24; }
        m.x = x; m.y = y; y += hm + 16;
      });
    });
    return p;
  }

  function preset(id, name, desc, note, mods, cables, bpm) {
    return { id: id, name: name, desc: desc, note: note, patch: patch(mods, cables, bpm) };
  }

  var PRESETS = [
    preset('acide', 'Basse acide', 'La basse qui couine, à jouer avec des notes liées.', 36, [
      ['kb', 'clavier', { glide: 0.07, legato: 1 }], ['o', 'osc', { forme: 0 }],
      ['ef', 'env', { a: 0.001, d: 0.32, s: 0.05, r: 0.12 }], ['ea', 'env', { a: 0.002, d: 0.6, s: 0.75, r: 0.08 }],
      ['f', 'filtre', { coupure: 260, res: 0.82, qenv: 3.6, suivi: 0.3, drive: 0.45 }], ['a', 'vca', {}],
      ['d', 'disto', { type: 0, drive: 0.45, niveau: 0.75 }], ['s', 'sortie', { volume: 0.68 }]],
      ['kb.hauteur>o.hauteur', 'kb.hauteur>f.clavier', 'kb.gate>ef.gate', 'kb.gate>ea.gate', 'o.sortie>f.entree', 'ef.sortie>f.env',
        'f.sortie>a.entree', 'ea.sortie>a.cv', 'a.sortie>d.entree', 'd.sortie>s.entree']),
    preset('reese', 'Reese', 'Basse épaisse et mouvante de drum and bass.', 33, [
      ['kb', 'clavier', { glide: 0.05, legato: 1 }], ['o1', 'osc', { forme: 0, fin: -14 }], ['o2', 'osc', { forme: 0, fin: 14 }], ['o3', 'osc', { forme: 3, oct: -1 }],
      ['m', 'mix', { n1: 0.55, n2: 0.55, n3: 0.5 }], ['l', 'lfo', { forme: 1, vitesse: 0.13 }],
      ['f', 'filtre', { coupure: 620, res: 0.3, qmod: 1.3, suivi: 0.2, drive: 0.35 }], ['e', 'env', { a: 0.006, d: 0.4, s: 0.9, r: 0.12 }], ['a', 'vca', {}],
      ['s', 'sortie', { volume: 0.80 }]],
      ['kb.hauteur>o1.hauteur', 'kb.hauteur>o2.hauteur', 'kb.hauteur>o3.hauteur', 'kb.hauteur>f.clavier', 'o1.sortie>m.e1', 'o2.sortie>m.e2', 'o3.sortie>m.e3',
        'm.sortie>f.entree', 'l.sortie>f.coupure', 'kb.gate>e.gate', 'e.sortie>a.cv', 'f.sortie>a.entree', 'a.sortie>s.entree']),
    preset('nappe', 'Nappe évolutive', 'Un tapis large qui s’ouvre et se referme lentement.', 57, [
      ['kb', 'clavier', { glide: 0.25 }], ['o', 'super', { desaccord: 0.42, melange: 0.8, largeur: 1 }],
      ['l', 'lfo', { forme: 1, vitesse: 0.07 }], ['f', 'filtre', { coupure: 1100, res: 0.22, qmod: 1.6, qenv: 1.2, suivi: 0.4 }],
      ['e', 'env', { a: 1.4, d: 3, s: 0.8, r: 3.2 }], ['a', 'vca', {}], ['c', 'chorus', { vitesse: 0.35, prof: 0.6, dosage: 0.5 }],
      ['r', 'reverbe', { taille: 0.8, sombre: 0.45, dosage: 0.4 }], ['s', 'sortie', { volume: 0.87 }]],
      ['kb.hauteur>o.hauteur', 'kb.hauteur>f.clavier', 'o.sortie>f.entree', 'l.sortie>f.coupure', 'e.sortie>f.env', 'kb.gate>e.gate', 'e.sortie>a.cv',
        'f.sortie>a.entree', 'a.sortie>c.entree', 'c.sortie>r.entree', 'r.sortie>s.entree']),
    preset('cloche', 'Cloche FM', 'Une cloche cristalline : un sinus qui en module un autre.', 72, [
      ['kb', 'clavier', {}], ['mo', 'osc', { forme: 3, oct: 1, demi: 7, fin: 2 }], ['em', 'env', { a: 0.001, d: 1.6, s: 0, r: 1.4 }], ['am', 'vca', {}],
      ['o', 'osc', { forme: 3, oct: 0, fm: 0.55 }], ['e', 'env', { a: 0.002, d: 2.8, s: 0, r: 2.2 }], ['a', 'vca', {}],
      ['r', 'reverbe', { taille: 0.7, sombre: 0.25, dosage: 0.32 }], ['s', 'sortie', { volume: 0.51 }]],
      ['kb.hauteur>o.hauteur', 'kb.hauteur>mo.hauteur', 'mo.sortie>am.entree', 'em.sortie>am.cv', 'kb.gate>em.gate', 'am.sortie>o.fm',
        'kb.gate>e.gate', 'o.sortie>a.entree', 'e.sortie>a.cv', 'a.sortie>r.entree', 'r.sortie>s.entree']),
    preset('pluck', 'Corde pincée', 'Notes courtes et claires avec écho au tempo.', 60, [
      ['kb', 'clavier', {}], ['o1', 'osc', { forme: 0 }], ['o2', 'osc', { forme: 1, oct: 1, pw: 0.3, fin: 6 }], ['m', 'mix', { n1: 0.75, n2: 0.35 }],
      ['ef', 'env', { a: 0.001, d: 0.22, s: 0, r: 0.2 }], ['f', 'filtre', { coupure: 420, res: 0.25, qenv: 4.2, suivi: 0.7 }],
      ['ea', 'env', { a: 0.001, d: 0.7, s: 0, r: 0.45 }], ['a', 'vca', {}],
      ['d', 'delai', { sync: 4, retour: 0.42, clarte: 0.55, dosage: 0.32 }], ['r', 'reverbe', { taille: 0.45, dosage: 0.18 }], ['s', 'sortie', { volume: 1.00 }]],
      ['kb.hauteur>o1.hauteur', 'kb.hauteur>o2.hauteur', 'kb.hauteur>f.clavier', 'o1.sortie>m.e1', 'o2.sortie>m.e2', 'm.sortie>f.entree',
        'kb.gate>ef.gate', 'ef.sortie>f.env', 'kb.gate>ea.gate', 'ea.sortie>a.cv', 'f.sortie>a.entree', 'a.sortie>d.entree', 'd.sortie>r.entree', 'r.sortie>s.entree']),
    preset('drone', 'Bourdon profond', 'Un drone grave qui respire. Activez « Tenir la note ».', 36, [
      ['kb', 'clavier', { glide: 0.6, legato: 1 }], ['o1', 'osc', { forme: 0, fin: -6 }], ['o2', 'osc', { forme: 1, demi: 7, fin: 5, pw: 0.4, pwm: 0.6 }], ['n', 'bruit', {}],
      ['l1', 'lfo', { forme: 0, vitesse: 0.05 }], ['l2', 'lfo', { forme: 1, vitesse: 0.11 }], ['m', 'mix', { n1: 0.6, n2: 0.35, n3: 0.25 }],
      ['f', 'filtre', { coupure: 480, res: 0.55, qmod: 2, suivi: 0.3, drive: 0.25 }], ['e', 'env', { a: 2.5, d: 2, s: 1, r: 5 }], ['a', 'vca', {}],
      ['r', 'reverbe', { taille: 0.92, sombre: 0.5, dosage: 0.5 }], ['s', 'sortie', { volume: 0.81 }]],
      ['kb.hauteur>o1.hauteur', 'kb.hauteur>o2.hauteur', 'l2.sortie>o2.pwm', 'o1.sortie>m.e1', 'o2.sortie>m.e2', 'n.rose>m.e3', 'm.sortie>f.entree',
        'l1.sortie>f.coupure', 'kb.hauteur>f.clavier', 'kb.gate>e.gate', 'e.sortie>a.cv', 'f.sortie>a.entree', 'a.sortie>r.entree', 'r.sortie>s.entree']),
    preset('metal', 'Percussion métallique', 'Coups de métal : deux ondes multipliées entre elles.', 65, [
      ['kb', 'clavier', {}], ['o1', 'osc', { forme: 1, oct: 1, demi: 1, fin: 17 }], ['o2', 'osc', { forme: 1, oct: 2, demi: 6, fin: -23 }],
      ['x', 'anneau', {}], ['n', 'bruit', {}], ['m', 'mix', { n1: 0.8, n2: 0.18 }],
      ['f', 'filtre', { mode: 2, coupure: 900, res: 0.3, suivi: 0.6 }],
      ['e', 'env', { a: 0.001, d: 0.45, s: 0, r: 0.35 }], ['a', 'vca', {}], ['r', 'reverbe', { taille: 0.4, sombre: 0.2, dosage: 0.22 }], ['s', 'sortie', { volume: 0.87 }]],
      ['kb.hauteur>o1.hauteur', 'kb.hauteur>o2.hauteur', 'o1.sortie>x.a', 'o2.sortie>x.b', 'x.sortie>m.e1', 'n.blanc>m.e2', 'm.sortie>f.entree',
        'kb.hauteur>f.clavier', 'kb.gate>e.gate', 'e.sortie>a.cv', 'f.sortie>a.entree', 'a.sortie>r.entree', 'r.sortie>s.entree']),
    preset('pwm', 'Lead à largeur mouvante', 'Une voix de lead chantante, avec glissé et écho.', 64, [
      ['kb', 'clavier', { glide: 0.09, legato: 1 }], ['lv', 'lfo', { forme: 1, vitesse: 0.9 }],
      ['o1', 'osc', { forme: 1, pw: 0.5, pwm: 0.75 }], ['o2', 'osc', { forme: 0, demi: 12, fin: 9 }], ['m', 'mix', { n1: 0.7, n2: 0.4 }],
      ['ef', 'env', { a: 0.01, d: 0.8, s: 0.4, r: 0.4 }], ['f', 'filtre', { coupure: 1500, res: 0.35, qenv: 2, suivi: 0.6, drive: 0.25 }],
      ['ea', 'env', { a: 0.012, d: 0.5, s: 0.85, r: 0.3 }], ['a', 'vca', {}],
      ['d', 'delai', { sync: 4, retour: 0.38, dosage: 0.26 }], ['r', 'reverbe', { taille: 0.55, dosage: 0.18 }], ['s', 'sortie', { volume: 0.66 }]],
      ['kb.hauteur>o1.hauteur', 'kb.hauteur>o2.hauteur', 'lv.sortie>o1.pwm', 'o1.sortie>m.e1', 'o2.sortie>m.e2', 'm.sortie>f.entree', 'kb.hauteur>f.clavier',
        'kb.gate>ef.gate', 'ef.sortie>f.env', 'kb.gate>ea.gate', 'ea.sortie>a.cv', 'f.sortie>a.entree', 'a.sortie>d.entree', 'd.sortie>r.entree', 'r.sortie>s.entree']),
    preset('wobble', 'Wobble', 'La basse qui ondule en rythme. Changez la division du LFO.', 33, [
      ['kb', 'clavier', { glide: 0.04 }], ['o1', 'osc', { forme: 0, fin: -8 }], ['o2', 'osc', { forme: 1, oct: -1, fin: 7 }], ['m', 'mix', { n1: 0.65, n2: 0.6 }],
      ['l', 'lfo', { forme: 1, sync: 5 }], ['f', 'filtre', { coupure: 480, res: 0.62, qmod: 2.8, suivi: 0.1, drive: 0.5 }],
      ['d', 'disto', { type: 0, drive: 0.5 }], ['e', 'env', { a: 0.004, d: 0.3, s: 1, r: 0.1 }], ['a', 'vca', {}], ['s', 'sortie', { volume: 0.76 }]],
      ['kb.hauteur>o1.hauteur', 'kb.hauteur>o2.hauteur', 'kb.gate>l.reset', 'o1.sortie>m.e1', 'o2.sortie>m.e2', 'm.sortie>f.entree', 'l.sortie>f.coupure',
        'f.sortie>d.entree', 'kb.gate>e.gate', 'e.sortie>a.cv', 'd.sortie>a.entree', 'a.sortie>s.entree'], 140),
    preset('vent', 'Vent et vagues', 'Du souffle sculpté, avec des hauteurs au hasard.', 60, [
      ['kb', 'clavier', {}], ['n', 'bruit', {}], ['h', 'eb', { vitesse: 2.5, lissage: 0.75 }], ['l', 'lfo', { forme: 0, vitesse: 0.12 }],
      ['f', 'filtre', { mode: 1, coupure: 900, res: 0.72, qmod: 1.8, qenv: 1.2, suivi: 1 }],
      ['e', 'env', { a: 1.2, d: 2, s: 0.85, r: 3 }], ['cv', 'att', { gain: 0.3, decal: 0.6 }], ['a1', 'vca', {}], ['a', 'vca', {}],
      ['dl', 'delai', { temps: 0.47, retour: 0.45, dosage: 0.25 }], ['r', 'reverbe', { taille: 0.85, dosage: 0.42 }], ['s', 'sortie', { volume: 0.81 }]],
      ['n.rose>f.entree', 'h.sortie>f.coupure', 'l.sortie>f.env', 'kb.hauteur>f.clavier', 'f.sortie>a1.entree', 'l.sortie>cv.entree', 'cv.sortie>a1.cv',
        'kb.gate>e.gate', 'e.sortie>a.cv', 'a1.sortie>a.entree', 'a.sortie>dl.entree', 'dl.sortie>r.entree', 'r.sortie>s.entree']),
    preset('sequence', 'Séquence hypnotique', 'Huit pas qui tournent. Gardez une touche : elle transpose.', 48, [
      ['kb', 'clavier', {}], ['q', 'seq', { division: 2, duree: 0.45, n1: 0, n2: 12, n3: 0, n4: 7, n5: 3, n6: 0, n7: 10, n8: 7, p6: 0 }],
      ['o', 'osc', { forme: 1, pw: 0.35 }], ['ef', 'env', { a: 0.001, d: 0.16, s: 0.05, r: 0.1 }], ['l', 'lfo', { forme: 1, vitesse: 0.08 }],
      ['f', 'filtre', { coupure: 520, res: 0.6, qmod: 1.2, qenv: 2.8, suivi: 0.4, drive: 0.25 }], ['ea', 'env', { a: 0.002, d: 0.25, s: 0.5, r: 0.08 }], ['a', 'vca', {}],
      ['eg', 'env', { a: 0.005, d: 0.2, s: 1, r: 0.4 }], ['ag', 'vca', {}],
      ['d', 'delai', { sync: 4, retour: 0.45, dosage: 0.3 }], ['s', 'sortie', { volume: 0.76 }]],
      ['kb.hauteur>q.transpose', 'kb.gate>q.reset', 'q.hauteur>o.hauteur', 'q.hauteur>f.clavier', 'q.gate>ef.gate', 'q.gate>ea.gate', 'o.sortie>f.entree',
        'l.sortie>f.coupure', 'ef.sortie>f.env', 'f.sortie>a.entree', 'ea.sortie>a.cv', 'kb.gate>eg.gate', 'eg.sortie>ag.cv', 'a.sortie>ag.entree', 'ag.sortie>d.entree', 'd.sortie>s.entree']),
    preset('ronde', 'Basse ronde', 'Grave chaud et simple, pour soutenir un morceau.', 36, [
      ['kb', 'clavier', { glide: 0.02 }], ['o1', 'osc', { forme: 2 }], ['o2', 'osc', { forme: 3, oct: -1 }], ['o3', 'osc', { forme: 0, niveau: 1 }],
      ['m', 'mix', { n1: 0.7, n2: 0.55, n3: 0.22 }], ['ef', 'env', { a: 0.002, d: 0.25, s: 0.2, r: 0.15 }],
      ['f', 'filtre', { coupure: 340, res: 0.12, qenv: 2, suivi: 0.5, drive: 0.3 }], ['ea', 'env', { a: 0.003, d: 0.9, s: 0.7, r: 0.1 }], ['a', 'vca', {}], ['s', 'sortie', { volume: 0.83 }]],
      ['kb.hauteur>o1.hauteur', 'kb.hauteur>o2.hauteur', 'kb.hauteur>o3.hauteur', 'kb.hauteur>f.clavier', 'o1.sortie>m.e1', 'o2.sortie>m.e2', 'o3.sortie>m.e3',
        'm.sortie>f.entree', 'kb.gate>ef.gate', 'ef.sortie>f.env', 'kb.gate>ea.gate', 'ea.sortie>a.cv', 'f.sortie>a.entree', 'a.sortie>s.entree'])
  ];

  function defaultPatch() {
    return patch([
      ['kb', 'clavier', {}], ['o', 'osc', {}], ['e', 'env', { a: 0.005, d: 0.4, s: 0.6, r: 0.35 }],
      ['f', 'filtre', { coupure: 900, res: 0.25, qenv: 2.5 }], ['a', 'vca', {}], ['s', 'sortie', {}]],
      ['kb.hauteur>o.hauteur', 'kb.gate>e.gate', 'o.sortie>f.entree', 'e.sortie>f.env', 'f.sortie>a.entree', 'e.sortie>a.cv', 'a.sortie>s.entree']);
  }

  /* ---- Chargement du worklet : URL directe, puis Blob, puis data: ---- */
  var SCRIPT_URL = typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : '';
  var ready = new WeakMap();

  function prepare(ctx) {
    if (ready.has(ctx)) return ready.get(ctx);
    var p = (async function () {
      if (!ctx.audioWorklet) throw new Error('Ce navigateur ne permet pas le synthé (AudioWorklet absent). Essayez une version récente, en https.');
      var tries = [];
      if (SCRIPT_URL) tries.push(function () { return ctx.audioWorklet.addModule(SCRIPT_URL); });
      var text = async function () {
        try { var r = await fetch(SCRIPT_URL); if (r.ok) return await r.text(); } catch (e) { /* page locale ou CSP */ }
        return '(' + zikModularMain.toString() + ')();';
      };
      tries.push(async function () {
        var url = URL.createObjectURL(new Blob([await text()], { type: 'text/javascript' }));
        try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
      });
      tries.push(async function () { await ctx.audioWorklet.addModule('data:text/javascript;charset=utf-8,' + encodeURIComponent(await text())); });
      var last;
      for (var i = 0; i < tries.length; i++) {
        try { await tries[i](); return; } catch (e) { last = e; }
      }
      throw new Error('Le synthé n’a pas pu démarrer dans ce navigateur (' + (last && last.message) + ').');
    })();
    ready.set(ctx, p);
    p.catch(function () { ready.delete(ctx); });
    return p;
  }

  function create(ctx, patchIn, destination, opts) {
    var current = JSON.parse(JSON.stringify(patchIn || defaultPatch()));
    var node = new AudioWorkletNode(ctx, 'mo-rack', {
      numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2],
      processorOptions: { patch: current, bpm: (opts && opts.bpm) || current.bpm || 120, light: !!(opts && opts.light) }
    });
    var output = ctx.createGain();
    node.connect(output);
    if (destination) output.connect(destination);
    var par = function (n) { return node.parameters.get(n); };
    var offline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
    var trig = 0, slots = [], clock = 0, dead = false;
    var when = function (t) { return Math.max(t == null ? ctx.currentTime : t, ctx.currentTime, 0); };

    return {
      node: node, output: output,
      noteOn: function (midi, vel, time) {
        if (dead) return;
        var t = when(time);
        ['gate', 'pitch', 'vel', 'trig'].forEach(function (n) { par(n).cancelScheduledValues(t); });
        par('pitch').setValueAtTime((midi - 60) / 12, t);
        par('vel').setValueAtTime(vel == null ? 0.8 : Math.max(0, Math.min(1, vel)), t);
        par('gate').setValueAtTime(1, t);
        par('trig').setValueAtTime(++trig, t);
      },
      noteOff: function (time) { if (!dead) par('gate').setValueAtTime(0, when(time)); },
      setParam: function (moduleId, param, value, time) {
        if (dead) return;
        var idx = -1, m;
        for (var i = 0; i < current.modules.length; i++) if (current.modules[i].id === moduleId) { idx = i; m = current.modules[i]; }
        if (!m || !MODULES[m.type]) return;
        var pi = MODULES[m.type].params.findIndex(function (q) { return q.id === param; });
        if (pi < 0) return;
        (m.params = m.params || {})[param] = value;
        if (!offline && (time == null || time <= ctx.currentTime + 0.005)) {
          node.port.postMessage({ type: 'param', id: moduleId, param: param, value: value });
          return;
        }
        var key = idx * 64 + pi, s = slots.findIndex(function (x) { return x.key === key; });
        if (s < 0) {
          if (slots.length < 8) s = slots.push({ key: key }) - 1;
          else s = slots.reduce(function (best, x, j) { return x.used < slots[best].used ? j : best; }, 0);
          slots[s].key = key;
        }
        slots[s].used = ++clock;
        var t = when(time);
        par('k' + s).setValueAtTime(key, t); par('v' + s).setValueAtTime(value, t);
      },
      update: function (p) {
        if (dead) return;
        current = JSON.parse(JSON.stringify(p));
        // les anciennes automations ne doivent pas viser les nouveaux modules
        for (var i = 0; i < 8; i++) { par('k' + i).cancelScheduledValues(0); par('k' + i).value = -1; }
        slots = [];
        node.port.postMessage({ type: 'patch', patch: current });
      },
      setTempo: function (bpm) { if (!dead) node.port.postMessage({ type: 'bpm', bpm: bpm }); },
      dispose: function () {
        if (dead) return;
        dead = true;
        // court fondu pour ne pas claquer, puis on débranche
        if (!offline) {
          output.gain.setTargetAtTime(0, ctx.currentTime, 0.008);
          setTimeout(function () { node.port.postMessage({ type: 'dispose' }); node.disconnect(); output.disconnect(); }, 60);
        } else { node.port.postMessage({ type: 'dispose' }); node.disconnect(); output.disconnect(); }
      }
    };
  }

  Zik.modular = {
    MODULES: MODULES, TYPES: TYPES, PRESETS: PRESETS, defaultPatch: defaultPatch,
    arrange: arrange, prepare: prepare, create: create
  };
}
zikModularMain();
