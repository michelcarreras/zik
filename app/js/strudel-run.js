/* Zik.strudelRun : lit un morceau écrit en Strudel sans jamais évaluer de texte (ni eval ni Function).
   acorn donne l'arbre de syntaxe, puis un petit interprète ne connaît que ce qui est autorisé ci-dessous.
   Chargeable dans node ; la bibliothèque Strudel (window.ZikStrudel) est passée en paramètre. */
(function () {
'use strict';
const root = typeof window !== 'undefined' ? window : globalThis;
const Zik = root.Zik = root.Zik || {};

const MAX_STEPS = 200000, MAX_DEPTH = 80, MAX_ARRAY = 10000, MAX_STRING = 20000, MAX_NUMBER = 100000;

/* Fonctions Strudel disponibles (les réglages du son, « controls », sont ajoutés en plus) */
const FUNCTIONS = ('silence pure reify stack stackLeft stackRight stackCentre stackBy slowcat slowcatPrime fastcat cat seq sequence ' +
  'timeCat timecat stepcat arrange polymeter polyrhythm pr pm choose chooseCycles wchoose wchooseCycles randcat wrandcat run ' +
  'binary binaryN zip stepalt saw saw2 isaw sine sine2 cosine cosine2 square square2 tri tri2 rand rand2 irand perlin berlin ' +
  'brand brandBy time mouseX mouseY ' +
  'fast slow rev revv every firstOf lastOf off superimpose layer early late ply iter iterBack palindrome sometimes sometimesBy ' +
  'often rarely almostAlways almostNever always never someCycles someCyclesBy degrade degradeBy undegrade undegradeBy ' +
  'euclid euclidRot euclidLegato chunk chunkBack linger zoom compress struct mask when add sub mul div mod pow range rangex ' +
  'range2 segment seg echo echoWith stut swing swingBy press pressBy inside outside repeatCycles fastGap focus ribbon apply arp ' +
  'arpWith brak inv invert bite pick pickmod pickRestart pickReset inhabit squeeze shuffle scramble set keep keepif').split(' ');
const TONAL = ['scale', 'scaleTranspose', 'transpose', 'trans', 'voicing', 'voicings', 'rootNotes'];
/* réglages écartés : ils branchent du code ou du matériel extérieur */
const NO_CONTROL = /^(create|register|get|set|is)[A-Z]|^(source|src|byteBeat|bbexpr|bbst|analyze|fft|channels|channel|osc|oscport|oschost|midi|sysex|nrpn|ctl|ccn|ccv|progNum|polyTouch|miditouch|frameRate|frames|hours|minutes|seconds)/;

/* méthodes d'un motif refusées */
const NO_METHOD = new Set(('constructor prototype query queryArc withState onSchedule onTrigger onTriggerTime onFrame onPaint ' +
  'draw animate speak midi osc mqtt serial serialwrite csound soundfont rawdsp webaudio dough worklet kabelsalat play ' +
  'source src p q setContext register analyze').split(' '));
const NEVER = new Set(['constructor', '__proto__', 'prototype', 'caller', 'callee', 'arguments', 'call', 'apply', 'bind',
  '__defineGetter__', '__defineSetter__', '__lookupGetter__', '__lookupSetter__']);
/* dessins de strudel.cc : ils marquent les notes à dessiner, le son reste le même.
   Nom écrit -> dessin de strudel-draw.js ; « _ » devant : petit dessin sous la ligne. */
const VISUALS = new Map(Object.entries({ pianoroll: 'pianoroll', punchcard: 'punchcard', wordfall: 'pianoroll', scope: 'scope',
  tscope: 'scope', fscope: 'spectrum', spectrum: 'spectrum', spiral: 'spiral', pitchwheel: 'pitchwheel' })
  .flatMap(([name, kind]) => [[name, kind], ['_' + name, kind]]));
const VISUAL_OPTIONS = ['cycles', 'playhead', 'fold', 'labels'];
const COMPOSERS = new Set(['in', 'out', 'mix', 'squeeze', 'squeezein', 'squeezeout', 'reset', 'restart', 'poly']);
const ARRAY_METHODS = new Set(['map', 'filter', 'reduce', 'join', 'concat', 'slice', 'reverse', 'includes', 'indexOf', 'forEach',
  'flat', 'flatMap', 'some', 'every', 'find', 'length']);
const STRING_METHODS = new Set(['split', 'length', 'toUpperCase', 'toLowerCase', 'trim', 'slice', 'concat', 'repeat', 'padStart',
  'padEnd', 'includes', 'indexOf', 'startsWith', 'endsWith']);
const NETWORK = new Set(['samples', 'aliasBank', 'soundAlias', 'loadSamples', 'registerSamples', 'loadSoundFont', 'loadsoundfont',
  'tables', 'importScripts', 'fetch']);
const NETWORK_MSG = 'Les sons distants ne sont pas chargés (ni « github: » ni adresse web). ' +
  'Importez vos fichiers dans l’onglet « Sons », puis appelez-les par leur nom.';
const UNSUPPORTED = {
  ForStatement: 'les boucles « for »', ForOfStatement: 'les boucles « for »', ForInStatement: 'les boucles « for »',
  WhileStatement: 'les boucles « while »', DoWhileStatement: 'les boucles « do »', FunctionDeclaration: 'les « function » (écrivez une flèche : x => …)',
  FunctionExpression: 'les « function » (écrivez une flèche : x => …)', ClassDeclaration: 'les classes', ClassExpression: 'les classes',
  NewExpression: '« new »', ThisExpression: '« this »', AssignmentExpression: 'les affectations (déclarez avec « const »)',
  UpdateExpression: '« ++ » et « -- »', TryStatement: '« try »', ThrowStatement: '« throw »', SwitchStatement: '« switch »',
  ImportDeclaration: '« import »', ImportExpression: '« import() »', ExportNamedDeclaration: '« export »',
  SequenceExpression: 'les virgules entre expressions', RegExpLiteral: 'les expressions régulières', YieldExpression: '« yield »',
  ObjectPattern: 'la déstructuration', ArrayPattern: 'la déstructuration', RestElement: '« ... » dans les paramètres',
  ChainExpression: '« ?. »', MetaProperty: '« import.meta »', Super: '« super »', MemberExpression: 'cette écriture', WithStatement: '« with »'
};

class ZikError extends Error {
  constructor(msg, node) { super(msg); this.node = node || null; }
}
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* Deuxième barrière : Strudel lit parfois un objet avec une clé venue du morceau (pick, registres).
   Pendant que le code de la personne s'exécute, « .constructor » d'une fonction ne mène plus à Function. */
const PROTOS = [function () {}, async function () {}, function* () {}, async function* () {}].map((f) => Object.getPrototypeOf(f));
/* Function et ses cousines, relevées avant tout masquage */
const FUNCTIONS_OF_FUNCTIONS = PROTOS.map((p) => p.constructor);
function shield(run) {
  const saved = PROTOS.map((p) => Object.getOwnPropertyDescriptor(p, 'constructor'));
  PROTOS.forEach((p) => Object.defineProperty(p, 'constructor', { configurable: true, writable: false, value: undefined }));
  try { return run(); } finally { PROTOS.forEach((p, i) => Object.defineProperty(p, 'constructor', saved[i])); }
}

let prepared = null;   // réglages faits une fois par bibliothèque
function prepare(lib) {
  if (prepared && prepared.lib === lib) return prepared;
  const { pattern, mini, controls, tonal } = lib;
  const cps = { value: 0.5 };
  pattern.setStringParser(mini.mini);
  pattern.register('cpm', (c, pat) => pat._fast(c / 60 / cps.value));
  const globals = new Map();
  for (const n of Object.keys(controls)) if (typeof controls[n] === 'function' && !NO_CONTROL.test(n)) globals.set(n, controls[n]);
  const all = Object.assign({}, pattern.strudelScope, pattern, tonal);
  for (const n of FUNCTIONS.concat(TONAL, ['cpm'])) if (all[n] !== undefined && !globals.has(n)) globals.set(n, all[n]);
  globals.set('mini', mini.mini);
  globals.set('m', mini.mini);
  prepared = { lib, globals, cps };
  return prepared;
}

/* texte -> { ok, pattern, cpm, errors:[{line,col,msg}], names } ; runtime() : erreur survenue pendant la lecture */
function compile(code, lib, opts) {
  prepare(lib);
  return shield(() => build(code, lib, opts));
}
function build(code, lib, opts) {
  const env = prepare(lib);
  const Pattern = lib.pattern.Pattern;
  const isPat = (v) => v instanceof Pattern;
  let steps = 0, depth = 0, cpm = null, late = null;
  /* glissières et dessins écrits dans le texte, repérés par leur place (from, to, at, pos) */
  const sliders = new Map(), visuals = new Map(), sliderOf = new WeakMap();
  const budget = () => {
    if (++steps > MAX_STEPS) throw new ZikError('Le code tourne sans fin (trop d’étapes de calcul).');
  };

  /* aucune valeur ne doit donner accès à la page ni à Function */
  function safe(v, node) {
    if (v === null || (typeof v !== 'object' && typeof v !== 'function')) {
      if (typeof v === 'string' && v.length > MAX_STRING) throw new ZikError('Texte trop long.', node);
      return v;
    }
    if (FUNCTIONS_OF_FUNCTIONS.includes(v) || v === Object || v === root || v === globalThis ||
      (typeof document !== 'undefined' && v === document) || (typeof EventTarget !== 'undefined' && v instanceof EventTarget)) {
      throw new ZikError('Accès refusé.', node);
    }
    if (Array.isArray(v) && v.length > MAX_ARRAY) throw new ZikError('Liste trop longue.', node);
    return v;
  }

  /* « at » : place du guillemet dans le morceau, pour encadrer les sons pendant qu'ils jouent */
  const miniOf = (text, node, at) => {
    if (text.length > MAX_STRING) throw new ZikError('Texte trop long.', node);
    if (/[*!\/:(,]\s*\d{5,}/.test(text) || /\.\.\s*\d{4,}/.test(text)) throw new ZikError('Nombre trop grand dans la mini-notation.', node);
    try { return at === undefined ? lib.mini.mini(text) : lib.mini.m(text, at); }
    catch (e) { throw new ZikError('Mini-notation illisible : ' + e.message, node); }
  };

  const plain = (v) => {
    if (v === null || typeof v !== 'object') return false;
    const p = Object.getPrototypeOf(v);
    return p === null || p === Object.prototype || Object.getPrototypeOf(p) === null;
  };

  /* ---- accès à une propriété ---- */
  function member(obj, key, node) {
    if (typeof key !== 'string' && typeof key !== 'number') throw new ZikError('Nom de propriété refusé.', node);
    const k = String(key);
    // « .apply » est aussi une transformation Strudel : permis sur un motif seulement
    if (NEVER.has(k) && !(k === 'apply' && isPat(obj))) throw new ZikError('Accès à « ' + k + ' » refusé.', node);
    if (obj === null || obj === undefined) throw new ZikError('Impossible de lire « ' + k + ' » : il n’y a rien avant le point.', node);
    if (isPat(obj)) {
      if (VISUALS.has(k)) return (opts) => visual(obj, k, opts, node);
      if (k === 'slider') return () => obj;
      if (NETWORK.has(k)) throw new ZikError(NETWORK_MSG, node);
      if (NO_METHOD.has(k) || k[0] === '_' || /^[dpq]\d+$/.test(k)) throw new ZikError('« .' + k + ' » n’est pas disponible dans Zik byMdS.', node);
      if (!(k in Pattern.prototype)) throw new ZikError('« .' + k + ' » n’existe pas.', node);
      return safe(obj[k], node);
    }
    if (typeof obj === 'string') {
      if (/^\d+$/.test(k)) return obj[k];
      if (!STRING_METHODS.has(k)) throw new ZikError('« .' + k + ' » n’existe pas sur un texte (entre guillemets doubles, il devient un motif).', node);
      return obj[k];
    }
    if (Array.isArray(obj)) {
      if (/^\d+$/.test(k)) return safe(obj[k], node);
      if (!ARRAY_METHODS.has(k)) throw new ZikError('« .' + k + ' » n’est pas disponible sur une liste.', node);
      return obj[k];
    }
    if (typeof obj === 'number') {
      if (k !== 'toFixed' && k !== 'toString') throw new ZikError('« .' + k + ' » n’existe pas sur un nombre.', node);
      return obj[k];
    }
    if (typeof obj === 'function') {
      if (!COMPOSERS.has(k) || !has(obj, k)) throw new ZikError('« .' + k + ' » n’est pas disponible ici.', node);
      return safe(obj[k], node);
    }
    if (plain(obj)) {
      if (!has(obj, k)) return undefined;
      const d = Object.getOwnPropertyDescriptor(obj, k);
      if (!('value' in d)) throw new ZikError('Accès refusé.', node);
      return safe(d.value, node);
    }
    throw new ZikError('« .' + k + ' » n’est pas disponible ici.', node);
  }

  function visual(pat, name, opts, node) {
    const id = node.start, options = {};
    if (opts && plain(opts)) {
      for (const k of VISUAL_OPTIONS) {
        const d = Object.getOwnPropertyDescriptor(opts, k);
        if (d && (typeof d.value === 'boolean' || (typeof d.value === 'number' && Math.abs(d.value) <= 64))) options[k] = d.value;
      }
    }
    visuals.set(id, { id, kind: VISUALS.get(name), pos: id, small: name[0] === '_', options });
    return pat.withContext((c) => Object.assign({}, c, { zikViz: (c.zikViz || []).concat(id) }));
  }

  /* « slider(valeur, min, max, pas) » : la valeur est relue à chaque note, on la change sans réappliquer */
  function slider(node, scope) {
    const args = list(node.arguments, scope);
    let a = node.arguments[0];
    const literal = a && (a.type === 'UnaryExpression' && a.operator === '-' ? a.argument : a);
    if (!literal || literal.type !== 'Literal' || typeof literal.value !== 'number') return safe(args[0], node);
    let slot = sliders.get(node.start);
    if (!slot) {
      const num = (v, d) => (typeof v === 'number' && Math.abs(v) <= MAX_NUMBER ? v : d);
      slot = { from: a.start, to: a.end, value: num(args[0], 0), min: num(args[1], 0), max: num(args[2], 1),
        step: num(args[3], 0) > 0 ? args[3] : null, live: true };
      slot.pattern = lib.pattern.ref(() => slot.value);
      sliders.set(node.start, slot);
      sliderOf.set(slot.pattern, slot);
    }
    return slot.pattern;
  }

  function guardArgs(name, args, node) {
    for (const a of args) if (typeof a === 'number' && Math.abs(a) > MAX_NUMBER) throw new ZikError('Nombre trop grand : ' + a, node);
    if (/^(fast|ply|segment|seg|echo|stut|chunk|iter|run|hurry|chop|striate|slice|euclid|euclidRot|euclidLegato|repeatCycles|echoWith|stutWith|press)$/.test(name)) {
      for (const a of args) if (typeof a === 'number' && Math.abs(a) > 512) throw new ZikError('Nombre trop grand pour « ' + name + ' » (512 au plus).', node);
    }
    if (name === 'repeat' || name === 'padStart' || name === 'padEnd') {
      if (!(args[0] <= 1000)) throw new ZikError('« ' + name + ' » : 1000 au plus.', node);
    }
  }

  function invoke(fn, self, args, node, name) {
    if (typeof fn !== 'function') throw new ZikError('« ' + (name || 'cette valeur') + ' » n’est pas une fonction.', node);
    safe(fn, node);
    guardArgs(name, args, node);
    try { return safe(Reflect.apply(fn, self, args), node); }
    catch (e) {
      if (e instanceof ZikError) { if (!e.node) e.node = node; throw e; }
      if (e instanceof RangeError && /call stack/i.test(e.message)) throw new ZikError('Le code tourne sans fin (trop d’appels imbriqués).', node);
      throw new ZikError(e && e.message || String(e), node);
    }
  }

  /* ---- portées ---- */
  const special = new Map();
  const tempo = (factor, name) => (v) => {
    let x = v;
    if (isPat(v)) {
      const slot = sliderOf.get(v);
      if (slot) slot.live = false;         // le tempo ne se change qu'en appliquant à nouveau
      x = slot ? slot.value : v.__pure !== undefined ? v.__pure : NaN;
    }
    x = Number(x) * factor;
    if (!(x > 0) || x > 1000) throw new ZikError('« ' + name + ' » attend un nombre positif.');
    cpm = x;
    return env.lib.pattern.silence;
  };
  special.set('setcpm', tempo(1, 'setcpm'));
  special.set('setCpm', tempo(1, 'setCpm'));
  special.set('setcps', tempo(60, 'setcps'));
  special.set('setCps', tempo(60, 'setCps'));
  const transforms = [];
  special.set('all', (f) => {
    if (typeof f !== 'function') throw new ZikError('« all » attend une fonction, par exemple all(x => x.lpf(800)).');
    transforms.push(f);
    return env.lib.pattern.silence;
  });
  special.set('hush', () => env.lib.pattern.silence);
  special.set('slider', (v) => v);
  const math = Object.create(null);
  for (const k of Object.getOwnPropertyNames(Math)) math[k] = Math[k];
  special.set('Math', Object.freeze(math));
  special.set('Number', (v) => Number(v));
  special.set('String', (v) => String(v).slice(0, MAX_STRING));
  special.set('parseInt', (v, r) => parseInt(String(v), r));
  special.set('parseFloat', (v) => parseFloat(String(v)));
  special.set('console', Object.freeze(Object.assign(Object.create(null), { log: () => {} })));
  special.set('undefined', undefined);
  special.set('Infinity', Infinity);
  special.set('NaN', NaN);

  function lookup(name, scope, node) {
    for (let s = scope; s; s = s.parent) if (s.vars.has(name)) return s.vars.get(name);
    if (NETWORK.has(name)) throw new ZikError(NETWORK_MSG, node);
    if (special.has(name)) return special.get(name);
    if (env.globals.has(name)) return env.globals.get(name);
    throw new ZikError('« ' + name + ' » est inconnu ou n’est pas disponible dans Zik byMdS.', node);
  }

  function declared(name, scope) {
    for (let s = scope; s; s = s.parent) if (s.vars.has(name)) return true;
    return false;
  }

  const unsupported = (node) => new ZikError('Non pris en charge : ' + (UNSUPPORTED[node.type] || '« ' + node.type + ' »') + '.', node);

  function list(nodes, scope) {
    const out = [];
    for (const n of nodes) {
      if (n === null) { out.push(undefined); continue; }
      if (n.type === 'SpreadElement') {
        const v = ev(n.argument, scope);
        if (!Array.isArray(v) && typeof v !== 'string') throw new ZikError('« ... » attend une liste.', n);
        if (out.length + v.length > MAX_ARRAY) throw new ZikError('Liste trop longue.', n);
        out.push(...v);
      } else out.push(ev(n, scope));
      if (out.length > MAX_ARRAY) throw new ZikError('Liste trop longue.', n);
    }
    return out;
  }

  function makeArrow(node, scope) {
    for (const p of node.params) if (p.type !== 'Identifier' && !(p.type === 'AssignmentPattern' && p.left.type === 'Identifier')) throw unsupported(p);
    return (...args) => {
      budget();
      if (++depth > MAX_DEPTH) { depth = 0; throw new ZikError('Le code tourne sans fin (trop d’appels imbriqués).', node); }
      try {
        const inner = { parent: scope, vars: new Map() };
        node.params.forEach((p, i) => {
          if (p.type === 'Identifier') inner.vars.set(p.name, args[i]);
          else inner.vars.set(p.left.name, args[i] === undefined ? ev(p.right, inner) : args[i]);
        });
        if (node.body.type !== 'BlockStatement') return ev(node.body, inner);
        const r = block(node.body.body, inner);
        return r ? r.value : undefined;
      } catch (e) {
        late = late || e;          // erreur pendant la lecture : Strudel l'avale, on la garde
        throw e;
      } finally { depth = Math.max(0, depth - 1); }
    };
  }

  function block(body, scope) {
    for (const s of body) {
      budget();
      if (s.type === 'ReturnStatement') return { value: s.argument ? ev(s.argument, scope) : undefined };
      if (s.type === 'IfStatement') {
        const branch = ev(s.test, scope) ? s.consequent : s.alternate;
        if (branch) {
          const r = block(branch.type === 'BlockStatement' ? branch.body : [branch], { parent: scope, vars: new Map() });
          if (r) return r;
        }
      } else statement(s, scope);
    }
    return null;
  }

  function statement(s, scope) {
    budget();
    switch (s.type) {
      case 'ExpressionStatement': return ev(s.expression, scope);
      case 'VariableDeclaration':
        if (s.kind !== 'const' && s.kind !== 'let') throw new ZikError('Utilisez « const » ou « let ».', s);
        for (const d of s.declarations) {
          if (d.id.type !== 'Identifier') throw unsupported(d.id);
          scope.vars.set(d.id.name, d.init ? ev(d.init, scope) : undefined);
        }
        return undefined;
      case 'EmptyStatement': return undefined;
      default: throw unsupported(s);
    }
  }

  function binary(op, a, b, node) {
    switch (op) {
      case '+': { const r = a + b; if (typeof r === 'string' && r.length > MAX_STRING) throw new ZikError('Texte trop long.', node); return r; }
      case '-': return a - b;
      case '*': return a * b;
      case '/': return a / b;
      case '%': return a % b;
      case '**': return a ** b;
      case '==': return a == b;
      case '!=': return a != b;
      case '===': return a === b;
      case '!==': return a !== b;
      case '<': return a < b;
      case '<=': return a <= b;
      case '>': return a > b;
      case '>=': return a >= b;
      case '&': return a & b;
      case '|': return a | b;
      case '^': return a ^ b;
      case '<<': return a << b;
      case '>>': return a >> b;
      case '>>>': return a >>> b;
      default: throw new ZikError('Opérateur « ' + op + ' » non pris en charge.', node);
    }
  }

  function ev(node, scope) {
    budget();
    switch (node.type) {
      case 'Literal':
        if (node.regex || node.bigint) throw new ZikError('Non pris en charge : ' + (node.regex ? 'les expressions régulières' : 'les grands entiers') + '.', node);
        // comme sur strudel.cc : guillemets doubles = mini-notation, simples = texte
        if (typeof node.value === 'string' && node.raw[0] === '"') return miniOf(node.value, node, node.start);
        return node.value;
      case 'TemplateLiteral': {
        let s = node.quasis[0].value.cooked;
        node.expressions.forEach((x, i) => {
          s += String(ev(x, scope)) + node.quasis[i + 1].value.cooked;
          if (s.length > MAX_STRING) throw new ZikError('Texte trop long.', node);
        });
        return miniOf(s, node, node.expressions.length ? undefined : node.start);
      }
      case 'TaggedTemplateExpression': {
        const tag = node.tag.type === 'Identifier' && node.tag.name;
        if (tag !== 'mini' && tag !== 'm') throw new ZikError('Seuls mini`…` et m`…` sont pris en charge.', node);
        if (node.quasi.expressions.length) throw new ZikError('Pas de ${…} dans mini`…`.', node);
        return miniOf(node.quasi.quasis[0].value.cooked, node, node.quasi.start);
      }
      case 'Identifier': return safe(lookup(node.name, scope, node), node);
      case 'ArrayExpression': return list(node.elements, scope);
      case 'ObjectExpression': {
        const o = Object.create(null);
        for (const p of node.properties) {
          if (p.type === 'SpreadElement') {
            const v = ev(p.argument, scope);
            if (!plain(v)) throw new ZikError('« ... » attend un objet.', p);
            for (const k of Object.keys(v)) if (!NEVER.has(k)) o[k] = member(v, k, p);
            continue;
          }
          if (p.kind !== 'init' || p.method) throw new ZikError('Non pris en charge : les méthodes et accesseurs dans un objet.', p);
          let k;
          if (p.computed) k = ev(p.key, scope);
          else k = p.key.type === 'Identifier' ? p.key.name : p.key.value;
          if (typeof k !== 'string' && typeof k !== 'number') throw new ZikError('Nom de propriété refusé.', p);
          if (NEVER.has(String(k))) throw new ZikError('Nom de propriété refusé : « ' + k + ' ».', p);
          o[k] = ev(p.value, scope);
        }
        return o;
      }
      case 'ArrowFunctionExpression': return makeArrow(node, scope);
      case 'MemberExpression': {
        if (node.optional) throw new ZikError('Non pris en charge : « ?. ».', node);
        const obj = ev(node.object, scope);
        return member(obj, node.computed ? ev(node.property, scope) : node.property.name, node.property);
      }
      case 'CallExpression': {
        if (node.optional) throw new ZikError('Non pris en charge : « ?. ».', node);
        const c = node.callee;
        if (c.type === 'Identifier' && c.name === 'slider' && !declared('slider', scope)) return slider(node, scope);
        let self, fn, name;
        if (c.type === 'MemberExpression') {
          self = ev(c.object, scope);
          name = c.computed ? ev(c.property, scope) : c.property.name;
          fn = member(self, name, c.property);
          name = String(name);
        } else {
          fn = ev(c, scope);
          name = c.type === 'Identifier' ? c.name : '';
        }
        return invoke(fn, self, list(node.arguments, scope), c.type === 'MemberExpression' ? c.property : node, name);
      }
      case 'UnaryExpression': {
        const v = ev(node.argument, scope);
        if (node.operator === '-') return -v;
        if (node.operator === '+') return +v;
        if (node.operator === '!') return !v;
        if (node.operator === '~') return ~v;
        if (node.operator === 'typeof') return typeof v;
        throw new ZikError('Opérateur « ' + node.operator + ' » non pris en charge.', node);
      }
      case 'BinaryExpression': return binary(node.operator, ev(node.left, scope), ev(node.right, scope), node);
      case 'LogicalExpression': {
        const a = ev(node.left, scope);
        if (node.operator === '&&') return a && ev(node.right, scope);
        if (node.operator === '||') return a || ev(node.right, scope);
        return a ?? ev(node.right, scope);
      }
      case 'ConditionalExpression': return ev(node.test, scope) ? ev(node.consequent, scope) : ev(node.alternate, scope);
      case 'ParenthesizedExpression': return ev(node.expression, scope);
      case 'AwaitExpression': return ev(node.argument, scope);
      default: throw unsupported(node);
    }
  }

  const fail = (e, tree) => {
    let line = 1, col = 1, msg;
    const at = e && e.node && e.node.loc;
    if (at) { line = at.start.line; col = at.start.column + 1; }
    msg = e instanceof ZikError ? e.message : 'Erreur : ' + (e && e.message || e);
    if (e instanceof RangeError) msg = 'Le code tourne sans fin (trop d’appels imbriqués).';
    return { line, col, msg };
  };

  const out = {
    ok: false, pattern: null, cpm: null, errors: [], cps: env.cps, sliders: [], visuals: [],
    /* à appeler avant chaque interrogation du motif */
    reset() { steps = 0; depth = 0; late = null; },
    runtime() { return late ? fail(late) : null; }
  };
  let tree;
  try {
    if (String(code).length > MAX_STRING) throw new ZikError('Texte trop long (20 000 caractères au plus).');
    tree = lib.parse(String(code), { ecmaVersion: 'latest', sourceType: 'script', locations: true, allowAwaitOutsideFunction: true });
  } catch (e) {
    const loc = e.loc || { line: 1, column: 0 };
    out.errors.push({ line: loc.line, col: loc.column + 1, msg: 'Erreur de syntaxe : ' + String(e.message).replace(/ \(\d+:\d+\)$/, '') });
    return out;
  }

  env.cps.value = (opts && opts.cps) || 0.5;
  let current = tree;
  try {
    const scope = { parent: null, vars: new Map() };
    const labels = [];
    let last = null;
    for (const s of tree.body) {
      current = s;
      if (s.type === 'LabeledStatement') {
        if (s.body.type !== 'ExpressionStatement') throw new ZikError('Après « ' + s.label.name + ': » il faut un motif.', s);
        labels.push([s.label.name, ev(s.body.expression, scope), s]);
      } else {
        const v = statement(s, scope);
        if (s.type === 'ExpressionStatement' && isPat(v) && v !== lib.pattern.silence) last = v;
      }
    }
    let pattern = last;
    if (labels.length) {
      // « _nom: » ou « nom_: » se tait ; « S… » joue seul, comme sur strudel.cc
      let live = labels.filter(([n]) => !(n.startsWith('_') || n.endsWith('_')));
      const solo = live.filter(([n]) => n.length > 1 && n[0] === 'S');
      if (solo.length) live = solo;
      for (const [n, v, s] of live) if (!isPat(v)) throw new ZikError('« ' + n + ': » n’est pas un motif.', s);
      pattern = lib.pattern.stack(...live.map((x) => x[1]));
    }
    if (!pattern) pattern = lib.pattern.silence;
    for (const t of transforms) pattern = invoke(t, undefined, [pattern], null, 'all');
    if (!isPat(pattern)) pattern = lib.pattern.silence;
    out.pattern = pattern;
    out.cpm = cpm;
    // un premier tour à blanc fait remonter les erreurs des fonctions
    const probe = query(out, 0, 2);
    const err = out.runtime() || probe.error;
    if (err) { out.errors.push(err); return out; }
    out.ok = true;
    out.sliders = [...sliders.values()];
    out.visuals = [...visuals.values()].sort((a, b) => a.pos - b.pos);
  } catch (e) {
    const err = fail(e, tree);
    if (!(e && e.node) && current && current.loc) { err.line = current.loc.start.line; err.col = current.loc.start.column + 1; }
    out.errors.push(err);
  }
  return out;
}

/* évènements dont le début tombe dans [begin, end[ ; ne lève jamais d'exception */
function query(program, begin, end) {
  return shield(() => ask(program, begin, end));
}
function ask(program, begin, end) {
  program.reset();
  try {
    const haps = program.pattern.queryArc(begin, end, { _cps: program.cps.value, propagateExceptions: true }).filter((h) => h.hasOnset());
    if (haps.length > 2000 * Math.max(1, end - begin)) return { haps: [], error: { line: 1, col: 1, msg: 'Trop de notes à la fois : le motif est trop dense.' } };
    return { haps, error: program.runtime() };
  } catch (e) {
    return { haps: [], error: program.runtime() || { line: 1, col: 1, msg: 'Erreur : ' + (e && e.message || e) } };
  }
}

Zik.strudelRun = { compile, query, ZikError };
if (typeof module !== 'undefined' && module.exports) module.exports = Zik.strudelRun;
})();
