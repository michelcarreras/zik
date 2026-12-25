/* Zik.midi : clavier MIDI (Web MIDI). Entrées, pédale, molettes, association d'un bouton à l'écran.
 * Ce fichier ne sait rien des pistes : ui.js lui donne un « hôte » qui joue les notes. */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});
  const MAP_KEY = 'zik.midimap', TARGET_KEY = 'zik.miditarget', DEV_KEY = 'zik.mididevices';
  const TARGETS = [['auto', 'Ce que je regarde'], ['drums', 'La batterie'], ['bass', 'La basse'], ['chords', 'Les accords'], ['lead', 'La mélodie'], ['slices', 'Les tranches']];
  /* ancien réglage global, encore accepté comme valeur */
  const OLD = ['melodic', 'La piste mélodique affichée'];
  const isTarget = v => v === OLD[0] || TARGETS.some(t => t[0] === v);
  const MAX_DEVICES = 32;
  /* commande associée : « canal:numéro », suivie de « @appareil » (sans lui : valable pour tous les claviers) */
  const MAP_RE = /^\d{1,2}:\d{1,3}(@[a-z0-9]{1,12})?$/;
  const UNSUPPORTED = 'Ce navigateur ne donne pas accès au MIDI (Safari, par exemple). Essayez Chrome, Edge ou Firefox. ' +
    'Dans une page intégrée à un autre site, il peut aussi être bloqué : il fonctionnera quand le site aura sa propre adresse.';
  const REFUSED = 'L’accès au MIDI a été refusé. Une page intégrée à un autre site peut le bloquer : il fonctionnera quand le site aura sa propre adresse. ' +
    'Sinon, autorisez le MIDI dans les réglages du navigateur.';

  /* ---------- Réglages détectés (saisis par la personne) ---------- */
  const VOICE_STEPS = [['kick', 'la grosse caisse'], ['snare', 'la caisse claire'], ['clap', 'le clap'], ['chh', 'le charleston fermé'],
    ['ohh', 'le charleston ouvert'], ['tom', 'le tom'], ['perc', 'la percussion'], ['ride', 'la ride']];
  const KNOB_STEPS = [['cut', 'Filtre'], ['drive', 'Drive'], ['pan', 'Pan'], ['duck', 'Pompe'], ['dly', 'Délai'], ['rev', 'Réverbe'],
    ['vol:drums', 'Volume de la batterie'], ['vol:bass', 'Volume de la basse'], ['vol:chords', 'Volume des accords'], ['vol:lead', 'Volume de la mélodie'],
    ['master.vol', 'Volume général'], ['master.drive', 'Drive général'], ['master.glue', 'Compression générale']];
  const LEARN_RE = /^(1[0-5]|\d):(1[01]\d|12[0-7]|\d{1,2})$/;
  /* relecture : {pads: {"canal:note": voix}, knobs: {"canal:commande": réglage}}, ou null */
  function cleanLearned(o) {
    const part = (src, list) => {
      const out = {};
      if (src && typeof src === 'object') for (const k of Object.keys(src).slice(0, 64)) if (LEARN_RE.test(k) && list.some(x => x[0] === src[k])) out[k] = src[k];
      return out;
    };
    const pads = part(o && o.pads, VOICE_STEPS), knobs = part(o && o.knobs, KNOB_STEPS);
    return Object.keys(pads).length || Object.keys(knobs).length ? { pads, knobs } : null;
  }
  /* valeurs typiques d'un bouton sans fin qui envoie des pas (1/127, ou autour de 64) */
  const near = v => v <= 3 || v >= 125 || (v >= 61 && v <= 67 && v !== 64);
  const looksRelative = (last, v) => near(v) && (v === last || (last >= 1 && last <= 3 && v >= 125) || (last >= 125 && v >= 1 && v <= 3));
  const RELATIVE = 'Ce bouton envoie des pas relatifs, que Zik byMdS ne suit pas. Réglez-le en mode absolu dans l’éditeur du clavier.';

  const read = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } };

  let host = null, access = null, state = 'idle', learning = null, detecting = null, onUpdate = null;
  let map = {};
  try {
    const m = JSON.parse(read(MAP_KEY) || '{}');
    for (const k in m) if (MAP_RE.test(k) && typeof m[k] === 'string') map[k] = m[k].slice(0, 200);
  } catch (e) { /* associations illisibles : on repart de zéro */ }
  let target = isTarget(read(TARGET_KEY)) ? read(TARGET_KEY) : 'auto';   // pour un appareil sans choix

  /* appareils déjà vus : {k: repère stable, id, name, maker, target (null : la valeur par défaut), preset (false : préréglage désactivé)} */
  let devices = [];
  try {
    const list = JSON.parse(read(DEV_KEY) || '[]'), str = v => (typeof v === 'string' ? v.slice(0, 200) : '');
    for (const d of Array.isArray(list) ? list.slice(0, MAX_DEVICES) : []) {
      if (!d || !/^[a-z0-9]{1,12}$/.test(d.k) || devices.some(x => x.k === d.k)) continue;
      devices.push({ k: d.k, id: str(d.id), name: str(d.name), maker: str(d.maker), target: isTarget(d.target) ? d.target : null, preset: d.preset !== false,
        variant: /^[a-z0-9]{1,8}$/.test(d.variant) ? d.variant : '', learned: cleanLearned(d.learned) });
    }
  } catch (e) { /* liste illisible : on repart de zéro */ }
  const saveDevices = () => write(DEV_KEY, JSON.stringify(devices));
  const plugged = new Map();     // identifiant d'entrée -> appareil
  const bent = new Map();        // identifiant d'entrée -> piste dont la hauteur est décalée

  const held = new Map();        // identifiant -> {input, ch, sustained}
  const pedals = new Set();      // « entrée:canal » avec la pédale enfoncée

  const changed = () => { if (onUpdate) onUpdate(); };
  const inputs = () => (access ? Array.from(access.inputs.values()).filter(i => i.state !== 'disconnected') : []);

  function release(id) {
    if (!held.delete(id)) return;
    host.noteOff(id);
  }
  function releaseWhere(test) { for (const [id, n] of Array.from(held)) if (test(n)) release(id); }

  const targetOf = input => { const d = plugged.get(input); return (d && d.target) || target; };
  /* préréglage connu pour un appareil, d'après son nom (midi-presets.js) */
  const presetFor = d => (d && (Zik.midiPresets || []).find(p => p.match.test(d.name) && !(p.skip && p.skip.test(d.name)))) || null;
  const presetOf = input => {
    const d = plugged.get(input), p = d && d.preset ? presetFor(d) : null;
    return p && p.variants ? p.variants.find(v => v.id === d.variant) || null : p;
  };
  const seen = new Map();        // « entrée:canal:commande » -> dernière valeur d'un potard préréglé, ou 'rel'
  /* rend faux tant qu'on ne sait pas si la commande est absolue, pour ne pas faire sauter le réglage */
  function absolute(key, value) {
    const last = seen.get(key);
    if (last === 'rel') return false;
    if (last !== undefined && looksRelative(last, value)) { seen.set(key, 'rel'); host.toast(RELATIVE); return false; }
    seen.set(key, value);
    return last !== undefined || !near(value);
  }
  function unbend(input) {
    if (!bent.has(input)) return;
    host.bend(0, bent.get(input));
    bent.delete(input);
  }

  /* reconnaît chaque entrée branchée : d'abord par son identifiant, sinon par son nom (il change parfois au rebranchement) */
  function identify(list) {
    const alive = new Set(list.map(i => i.id));
    for (const id of Array.from(plugged.keys())) if (!alive.has(id)) {
      plugged.delete(id);
      for (const k of Array.from(seen.keys())) if (k.startsWith(id + ':')) seen.delete(k);
    }
    const fresh = list.filter(i => !plugged.has(i.id));
    if (!fresh.length) return;
    const free = d => !Array.from(plugged.values()).includes(d);
    const same = (d, i) => d.name === String(i.name || '').slice(0, 200) && d.maker === String(i.manufacturer || '').slice(0, 200);
    for (const i of fresh) {
      const d = devices.find(x => x.id === i.id && same(x, i) && free(x));
      if (d) plugged.set(i.id, d);
    }
    for (const i of fresh) {
      if (plugged.has(i.id)) continue;
      let d = devices.find(x => same(x, i) && free(x));
      if (!d) {
        if (devices.length >= MAX_DEVICES) {
          const used = x => x.target || !x.preset || x.learned || x.variant || Object.keys(map).some(key => key.endsWith('@' + x.k));
          const old = devices.find(x => free(x) && !used(x)) || devices.find(free);
          if (old) devices.splice(devices.indexOf(old), 1);
        }
        d = { k: Math.random().toString(36).slice(2, 10), id: '', name: String(i.name || '').slice(0, 200), maker: String(i.manufacturer || '').slice(0, 200), target: null, preset: true, variant: '', learned: null };
        devices.push(d);
      }
      d.id = String(i.id).slice(0, 200);
      plugged.set(i.id, d);
    }
    saveDevices();
  }

  /* nom affiché, numéroté quand deux appareils branchés portent le même */
  function label(d) {
    const name = d.name || 'Entrée sans nom';
    const twins = devices.filter(x => x.name === d.name && Array.from(plugged.values()).includes(x));
    return twins.length > 1 && twins.includes(d) ? name + ' (' + (twins.indexOf(d) + 1) + ')' : name;
  }

  /* repère l'appareil qui joue dans les Réglages */
  function blink(input) {
    const d = plugged.get(input), li = d && document.querySelector('#midiinputs li[data-dev="' + d.k + '"]');
    if (!li) return;
    li.classList.add('midi-joue');
    clearTimeout(li.blinkTimer);
    li.blinkTimer = setTimeout(() => li.classList.remove('midi-joue'), 300);
  }

  /* un message MIDI d'une entrée */
  function handle(input, data) {
    if (!host || !data || data.length < 2) return;
    if (detecting) { detecting.hear(input, data); return; }              // rien ne joue ni ne s'enregistre
    const status = data[0] & 0xf0, ch = data[0] & 0x0f, a = data[1] & 0x7f, b = (data[2] || 0) & 0x7f;
    const id = input + ':' + ch + ':' + a, pedal = input + ':' + ch;
    if (status === 0x90 && b > 0) {
      release(id);
      held.set(id, { input, ch, sustained: false });
      /* pad reconnu par le préréglage : son canal (et ses notes, si elles sont documentées) */
      const own = (plugged.get(input) || {}).learned, pre = presetOf(input);
      let pad = null;
      if (own && Object.keys(own.pads).length) {                            // les pads détectés remplacent le préréglage
        const voice = own.pads[ch + ':' + a];
        if (voice) pad = { voice };
      } else {
        const pads = pre && pre.pads;
        if (pads && ch === pads.ch && (!pads.notes || pads.notes[a])) pad = { voice: pads.notes ? pads.notes[a] : null };
      }
      host.noteOn(id, a, b / 127, ch, targetOf(input), pad);
      blink(input);
    } else if (status === 0x80 || status === 0x90) {
      const n = held.get(id);
      if (!n) return;
      if (pedals.has(pedal)) n.sustained = true; else release(id);
    } else if (status === 0xe0) {
      const semis = (((b << 7) | a) - 8192) / 8192 * 2;   // ± 2 demi-tons
      const track = host.bend(semis, targetOf(input));
      if (track && semis) bent.set(input, track); else bent.delete(input);
    } else if (status === 0xb0) control(input, ch, a, b);
  }

  function control(input, ch, cc, value) {
    const pedal = input + ':' + ch;
    if (cc === 64) {                                       // pédale de tenue
      if (value >= 64) pedals.add(pedal);
      else { pedals.delete(pedal); releaseWhere(n => n.sustained && n.input === input && n.ch === ch); }
      return;
    }
    if (cc === 120 || cc === 123) { pedals.delete(pedal); releaseWhere(n => n.input === input); return; }
    const dev = plugged.get(input), shared = ch + ':' + cc, key = dev ? shared + '@' + dev.k : shared;
    if (learning && learning.knob) {
      /* seul clavier branché : l'ancienne association commune de ce bouton est remplacée aussi */
      const alone = plugged.size < 2;
      for (const k in map) if (map[k] === learning.knob && (k.split('@')[1] === (dev && dev.k) || (alone && !k.includes('@')))) delete map[k];
      map[key] = learning.knob;
      write(MAP_KEY, JSON.stringify(map));
      const name = describe(learning.knob);
      stopLearn();
      host.toast('Bouton du clavier associé à « ' + name + ' ».');
      changed();
    }
    const knob = map[key] || map[shared];
    if (knob) {
      const el = findKnob(knob);
      if (el && el.midi) el.midi(value / 127);
      return;
    }
    /* une association à la main passe avant, puis les potards détectés, qui remplacent ceux du préréglage */
    const own = dev && dev.learned && dev.learned.knobs, pre = presetOf(input);
    const set = own && Object.keys(own).length ? own[shared] : pre && pre.knobs && pre.knobs[cc];
    if (set) { if (absolute(input + ':' + shared, value)) host.param(set, value / 127, targetOf(input)); return; }
    if (cc === 1) host.mod(value / 127, targetOf(input));                   // molette de modulation
  }

  /* programme de bureau : ce qu'une touche jouerait sur chaque entrée, pour qu'elle parte sans détour.
     Les pads sont exclus : « canaux » entiers ou « canal:note ». Rien pendant une détection ou une association. */
  function routes() {
    if (detecting || learning) return [];
    return inputs().map(input => {
      const own = (plugged.get(input.id) || {}).learned, pre = presetOf(input.id);
      let canaux = [], pads = [];
      if (own && Object.keys(own.pads).length) pads = Object.keys(own.pads);
      else if (pre && pre.pads) {
        if (pre.pads.notes) pads = Object.keys(pre.pads.notes).map(n => pre.pads.ch + ':' + n);
        else canaux = [pre.pads.ch];
      }
      return { id: input.id, want: targetOf(input.id), canaux, pads };
    });
  }

  /* ---------- Boutons à l'écran ---------- */
  function knobKey(el) {
    const view = el.closest('[role="tabpanel"]');
    const zone = el.closest('[data-ch]') || el.closest('section[aria-label]');
    const name = el.querySelector('.k-name');
    return [view ? view.id : '', zone ? zone.dataset.ch || zone.getAttribute('aria-label') : '', name ? name.textContent : ''].join('|');
  }
  const findKnob = key => Array.from(document.querySelectorAll('.knob')).find(el => knobKey(el) === key) || null;
  function describe(key) {
    const [, zone, label] = key.split('|');
    const names = { drums: 'Batterie', bass: 'Basse', chords: 'Accords', lead: 'Mélodie', slices: 'Tranches' };
    return label + (zone ? ' (' + (names[zone] || zone) + ')' : '');
  }

  function stopLearn() {
    if (!learning) return;
    document.removeEventListener('pointerdown', learning.pick, true);
    document.removeEventListener('keydown', learning.key, true);
    if (learning.el) learning.el.classList.remove('midi-pick');
    learning.bar.remove();
    learning = null;
  }
  function learn() {
    stopLearn();
    const text = document.createElement('span');
    text.textContent = 'Touchez un bouton rond à l’écran.';
    const cancel = document.createElement('button');
    cancel.type = 'button'; cancel.className = 'btn'; cancel.textContent = 'Annuler'; cancel.onclick = stopLearn;
    const bar = document.createElement('div');
    bar.className = 'midi-learn'; bar.setAttribute('role', 'status');
    bar.append(text, cancel);
    const choose = el => {
      if (learning.el) learning.el.classList.remove('midi-pick');
      learning.el = el; learning.knob = knobKey(el);
      el.classList.add('midi-pick');
      text.textContent = '« ' + describe(learning.knob) + ' » choisi : tournez maintenant un bouton du clavier.';
    };
    learning = {
      bar, knob: null, el: null,
      pick(e) {
        const k = e.target.closest && e.target.closest('.knob');
        if (!k) return;
        e.preventDefault(); e.stopPropagation();
        choose(k);
      },
      key(e) {
        if (e.key === 'Escape') { e.preventDefault(); stopLearn(); return; }
        const k = (e.key === 'Enter' || e.key === ' ') && e.target.closest && e.target.closest('.knob');
        if (k) { e.preventDefault(); e.stopPropagation(); choose(k); }
      }
    };
    document.addEventListener('pointerdown', learning.pick, true);
    document.addEventListener('keydown', learning.key, true);
    document.body.append(bar);
  }

  /* ---------- Détection guidée ---------- */
  function stopDetect() { if (detecting) detecting.dlg.close(); }
  function detect(input) {
    const d = plugged.get(input);
    if (!d) return;
    stopLearn(); stopDetect();
    host.hush(); Zik.midi.allOff();
    for (const id of Array.from(bent.keys())) unbend(id);

    const el = (tag, attrs, ...kids) => {
      const n = document.createElement(tag);
      for (const k in attrs || {}) if (k === 'text') n.textContent = attrs[k]; else if (k.startsWith('on')) n[k] = attrs[k]; else n.setAttribute(k, attrs[k]);
      n.append(...kids);
      return n;
    };
    let pads, knobs, step, last, rel;
    const text = el('p', { id: 'detect-ask', role: 'status' });
    const note = el('p', { id: 'detect-note', class: 'lbl', role: 'status' });
    const count = el('p', { id: 'detect-count', class: 'lbl' });
    const select = el('select', { class: 'select', id: 'detect-target', 'aria-label': 'Réglage à associer' },
      ...KNOB_STEPS.map(([v, t]) => el('option', { value: v, text: t })));
    const choice = el('div', { class: 'row' }, select);
    const button = (id, label, run, cls) => el('button', { type: 'button', class: cls || 'btn', id, text: label, onclick: run });
    const skip = button('detect-skip', 'Passer cette étape', () => next());
    const restart = button('detect-restart', 'Recommencer', () => reset());
    const save = button('detect-save', 'Enregistrer', () => {
      d.learned = cleanLearned({ pads, knobs }) || d.learned;
      saveDevices(); dlg.close(); changed();
      host.toast('Réglages du clavier enregistrés.');
    }, 'btn on');
    const cancel = button('detect-cancel', 'Annuler', () => dlg.close());
    const dlg = el('dialog', { id: 'detect', 'aria-label': 'Détecter les pads et les potards' },
      el('div', { class: 'dlg-head' }, el('h2', { text: 'Détection : ' + label(d) })),
      el('div', { class: 'dlg-body' }, text, choice, note, count,
        el('div', { class: 'row' }, skip, restart, save, cancel)));

    function paint() {
      const knob = step >= VOICE_STEPS.length, done = step >= VOICE_STEPS.length + KNOB_STEPS.length;
      choice.hidden = !knob || done;
      skip.disabled = done;
      if (done) text.textContent = 'Tout est passé. Enregistrez, ou recommencez.';
      else if (knob) text.textContent = 'Tournez d’un bout à l’autre le potard ou le curseur qui doit régler :';
      else text.textContent = 'Tapez le pad pour ' + VOICE_STEPS[step][1] + '.';
      const n = Object.keys(pads).length, m = Object.keys(knobs).length;
      count.textContent = n + (n > 1 ? ' pads' : ' pad') + ', ' + m + (m > 1 ? ' potards ou curseurs' : ' potard ou curseur') + '.';
      save.disabled = !n && !m;
    }
    function next() {
      step++; last = new Map(); note.textContent = '';
      /* réglage proposé : le premier de la liste qui n'est pas encore pris */
      if (step >= VOICE_STEPS.length) {
        const taken = Object.values(knobs), free = KNOB_STEPS.slice(step - VOICE_STEPS.length).find(x => !taken.includes(x[0]));
        if (free) select.value = free[0];
      }
      paint();
    }
    function reset() { pads = {}; knobs = {}; step = -1; rel = new Set(); next(); }
    function hear(from, data) {
      if (from !== input) return;
      const status = data[0] & 0xf0, ch = data[0] & 0x0f, a = data[1] & 0x7f, b = (data[2] || 0) & 0x7f, key = ch + ':' + a;
      if (step < VOICE_STEPS.length) {
        if (status !== 0x90 || !b) return;
        if (pads[key]) { note.textContent = 'Ce pad est déjà pris : tapez-en un autre, ou passez.'; return; }
        pads[key] = VOICE_STEPS[step][0];
        next();
      } else if (step < VOICE_STEPS.length + KNOB_STEPS.length) {
        if (status !== 0xb0 || a === 64 || a === 120 || a === 123 || knobs[key] || rel.has(key)) return;
        const values = last.get(key) || [];
        if (values.length && looksRelative(values[values.length - 1], b)) { rel.add(key); note.textContent = RELATIVE + ' Choisissez-en un autre, ou passez.'; return; }
        values.push(b); last.set(key, values);
        /* un bouton poussoir n'envoie que 0 et 127 ; un potard passe par des valeurs intermédiaires */
        if (new Set(values).size < 2 || near(b)) return;
        knobs[key] = select.value;
        next();
      }
    }
    dlg.addEventListener('close', () => { dlg.remove(); if (detecting && detecting.dlg === dlg) detecting = null; });
    detecting = { dlg, input, hear };
    document.body.append(dlg);
    reset();
    dlg.showModal();
  }

  /* ---------- Accès ---------- */
  function bind() {
    const list = inputs(), alive = new Set(list.map(i => i.id));
    identify(list);
    if (detecting && !alive.has(detecting.input)) stopDetect();
    for (const input of list) input.onmidimessage = e => handle(input.id, e.data);
    for (const id of Array.from(bent.keys())) if (!alive.has(id)) unbend(id);
    // entrée débranchée : ses notes ne restent pas coincées
    releaseWhere(n => !alive.has(n.input));
    for (const p of Array.from(pedals)) if (!alive.has(p.slice(0, p.lastIndexOf(':')))) pedals.delete(p);
    changed();
  }
  /* Demande sans réponse : au bout de quelques secondes, dire où regarder. */
  const STALL = {
    prompt: 'Toujours pas de réponse. Le navigateur attend votre accord : cherchez une icône dans la barre d\u2019adresse, à gauche ou à droite, et autorisez le MIDI.',
    denied: 'L\u2019accès MIDI est bloqué pour ce site. Autorisez-le de nouveau dans les réglages du site, dans le navigateur, puis réessayez.',
    granted: 'L\u2019accès est autorisé, mais le système MIDI ne répond pas. Redémarrez le navigateur, rebranchez le clavier, puis réessayez.',
    other: 'Le navigateur ne répond pas. Regardez si une demande attend dans la barre d\u2019adresse, sinon redémarrez le navigateur, puis réessayez.'
  };
  let attempt = 0, stall = null, stallTimer = 0;

  function stalled(n) {
    const show = text => { if (n === attempt && state === 'waiting') { stall = text; changed(); } };
    show(STALL.other);
    try { navigator.permissions.query({ name: 'midi' }).then(p => show(STALL[p.state] || STALL.other), () => {}); } catch (e) { /* non géré : message générique */ }
  }

  /* à appeler seulement depuis un clic */
  function request() {
    if (typeof navigator.requestMIDIAccess !== 'function') { state = 'unsupported'; changed(); return Promise.resolve(false); }
    const n = ++attempt;
    clearTimeout(stallTimer); stall = null;
    state = 'waiting'; changed();
    stallTimer = setTimeout(() => stalled(n), 4000);
    let ask;
    try { ask = navigator.requestMIDIAccess({ sysex: false }); } catch (e) { ask = Promise.reject(e); }
    return Promise.resolve(ask).then(a => {
      clearTimeout(stallTimer);
      access = a; state = 'ready';
      access.onstatechange = bind;
      bind();
      return true;
    }, () => {
      // un refus tardif d'une demande remplacée ne compte plus
      if (n === attempt && state !== 'ready') { clearTimeout(stallTimer); state = 'refused'; changed(); }
      return false;
    });
  }

  function statusText() {
    if (state === 'idle' && typeof navigator.requestMIDIAccess !== 'function') return UNSUPPORTED;
    if (state === 'unsupported') return UNSUPPORTED;
    if (state === 'refused') return REFUSED;
    if (state === 'waiting') return stall || 'Le navigateur demande votre accord.';
    if (state === 'ready') {
      const n = inputs().length;
      return n ? (n > 1 ? n + ' entrées branchées. Jouez.' : 'Une entrée branchée. Jouez.') : 'Accès autorisé, aucun clavier détecté. Branchez-en un : il sera reconnu tout seul.';
    }
    return 'Zik byMdS ne touche à vos appareils MIDI qu’après votre accord.';
  }

  /* panneau des Réglages ; close() ferme la boîte pour associer un bouton */
  function panel(close) {
    const el = (tag, attrs, ...kids) => {
      const n = document.createElement(tag);
      for (const k in attrs || {}) if (k === 'text') n.textContent = attrs[k]; else if (k.startsWith('on')) n[k] = attrs[k]; else n.setAttribute(k, attrs[k]);
      n.append(...kids.filter(Boolean));
      return n;
    };
    const section = el('section', { id: 'midipanel' });
    const paint = () => {
      if (!section.isConnected && section.childNodes.length) return;
      const choice = (value, attrs, set) => {
        const s = el('select', Object.assign({ class: 'select', onchange: () => set(s.value) }, attrs),
          ...TARGETS.concat(value === OLD[0] ? [OLD] : []).map(([v, t]) => el('option', { value: v, text: t })));
        s.value = value;
        return s;
      };
      const select = choice(target, { id: 'miditarget' }, v => {
        for (const [id, d] of plugged) if (!d.target) unbend(id);
        target = v; write(TARGET_KEY, v); paint();
      });
      const rows = inputs().map(i => {
        const d = plugged.get(i.id);
        if (!d) return null;
        const pre = presetFor(d);
        let toggle = null, variant = null;
        if (pre) {
          const box = el('input', { type: 'checkbox', onchange: () => { d.preset = box.checked; saveDevices(); } });
          box.checked = d.preset;
          toggle = el('label', { class: 'check midi-preset' }, box, el('span', { text: 'Préréglage : ' + pre.name + (pre.check ? ' (à confirmer)' : '') }));
          if (pre.variants) {
            variant = el('select', { class: 'select midi-variant', 'aria-label': 'Programme chargé sur ' + label(d), onchange: () => { d.variant = variant.value; saveDevices(); } },
              el('option', { value: '', text: 'Programme du clavier : à choisir' }), ...pre.variants.map(v => el('option', { value: v.id, text: v.name })));
            variant.value = d.variant;
          }
        }
        const tools = el('div', { class: 'row midi-detect' },
          el('button', { type: 'button', class: 'btn', text: 'Détecter pads et potards', onclick: () => { close(); detect(i.id); } }),
          d.learned ? el('span', { class: 'lbl', text: 'Réglages détectés : ils remplacent le préréglage.' }) : null,
          d.learned ? el('button', { type: 'button', class: 'btn', text: 'Effacer', onclick: () => { d.learned = null; saveDevices(); paint(); } }) : null);
        return el('li', { 'data-dev': d.k }, el('span', { text: label(d) }),
          choice(d.target || target, { 'aria-label': 'Piste jouée par ' + label(d) }, v => { unbend(i.id); d.target = v; saveDevices(); }), toggle, variant, tools);
      });
      const owner = k => {
        const dev = k.split('@')[1], d = dev && devices.find(x => x.k === dev);
        return !dev ? 'tous les claviers' : d ? label(d) : 'clavier oublié';
      };
      const bound = Object.keys(map).map(k => {
        const [ch, cc] = k.split('@')[0].split(':');
        return el('li', null,
          el('span', { text: describe(map[k]) + ' : commande ' + cc + ', canal ' + (+ch + 1) + ', ' + owner(k) }),
          el('button', { type: 'button', class: 'btn', text: 'Retirer', onclick: () => { delete map[k]; write(MAP_KEY, JSON.stringify(map)); paint(); } }));
      });
      const can = state !== 'ready' && typeof navigator.requestMIDIAccess === 'function';
      section.replaceChildren(...[
        el('h3', { text: 'Clavier MIDI' }),
        el('p', { id: 'midistatus', role: 'status', text: statusText() }),
        can ? el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn on', id: 'midiallow', text: state === 'waiting' && stall ? 'Réessayer' : 'Autoriser le clavier MIDI', onclick: () => request() })) : null,
        state === 'ready' && inputs().length ? el('ul', { class: 'list', id: 'midiinputs' }, ...rows) : null,
        state === 'ready' ? el('div', { class: 'row' }, el('label', { class: 'lbl', for: 'miditarget', text: 'Un nouveau clavier joue' }), select) : null,
        state === 'ready' ? el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn', id: 'midilearn', text: 'Associer un bouton', onclick: () => { close(); learn(); } })) : null,
        bound.length ? el('ul', { class: 'list', id: 'midimap' }, ...bound) : null,
        state === 'ready' ? el('p', { class: 'lbl', text: 'Avec « Ce que je regarde », le canal 10 joue la batterie ; une piste choisie reçoit tous les canaux. Pads à partir de la note 36 : batterie ou tranches. La pédale tient les notes, la molette ouvre le filtre. Un clavier reconnu reçoit un préréglage : ses pads jouent la batterie, parfois ses potards règlent le mixage ; « à confirmer » signale des valeurs qui ne viennent pas du fabricant. S’il est faux ou absent, utilisez « Détecter pads et potards ». Les boutons associés à la main passent avant.' }) : null
      ].filter(Boolean));
    };
    paint();
    onUpdate = paint;
    return section;
  }

  Zik.midi = { routes,
    init(h) { host = h; },
    request, panel, learn, stopLearn, detect, cleanLearned, handle,
    get state() { return state; },
    get target() { return target; },
    statusText, inputs,
    allOff() { if (host) releaseWhere(() => true); pedals.clear(); }
  };
})();
