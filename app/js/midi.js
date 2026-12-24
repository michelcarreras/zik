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

  const read = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } };

  let host = null, access = null, state = 'idle', learning = null, onUpdate = null;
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
      devices.push({ k: d.k, id: str(d.id), name: str(d.name), maker: str(d.maker), target: isTarget(d.target) ? d.target : null, preset: d.preset !== false });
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
  const presetOf = input => { const d = plugged.get(input); return d && d.preset ? presetFor(d) : null; };
  function unbend(input) {
    if (!bent.has(input)) return;
    host.bend(0, bent.get(input));
    bent.delete(input);
  }

  /* reconnaît chaque entrée branchée : d'abord par son identifiant, sinon par son nom (il change parfois au rebranchement) */
  function identify(list) {
    const alive = new Set(list.map(i => i.id));
    for (const id of Array.from(plugged.keys())) if (!alive.has(id)) plugged.delete(id);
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
          const used = x => x.target || !x.preset || Object.keys(map).some(key => key.endsWith('@' + x.k));
          const old = devices.find(x => free(x) && !used(x)) || devices.find(free);
          if (old) devices.splice(devices.indexOf(old), 1);
        }
        d = { k: Math.random().toString(36).slice(2, 10), id: '', name: String(i.name || '').slice(0, 200), maker: String(i.manufacturer || '').slice(0, 200), target: null, preset: true };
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
    const status = data[0] & 0xf0, ch = data[0] & 0x0f, a = data[1] & 0x7f, b = (data[2] || 0) & 0x7f;
    const id = input + ':' + ch + ':' + a, pedal = input + ':' + ch;
    if (status === 0x90 && b > 0) {
      release(id);
      held.set(id, { input, ch, sustained: false });
      /* pad reconnu par le préréglage : son canal (et ses notes, si elles sont documentées) */
      const pre = presetOf(input), pads = pre && pre.pads;
      const pad = pads && ch === pads.ch && (!pads.notes || pads.notes[a]) ? { voice: pads.notes ? pads.notes[a] : null } : null;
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
    const pre = presetOf(input), set = pre && pre.knobs && pre.knobs[cc];   // une association à la main passe avant
    if (set) { host.param(set, value / 127, targetOf(input)); return; }
    if (cc === 1) host.mod(value / 127, targetOf(input));                   // molette de modulation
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

  /* ---------- Accès ---------- */
  function bind() {
    const list = inputs(), alive = new Set(list.map(i => i.id));
    identify(list);
    for (const input of list) input.onmidimessage = e => handle(input.id, e.data);
    for (const id of Array.from(bent.keys())) if (!alive.has(id)) unbend(id);
    // entrée débranchée : ses notes ne restent pas coincées
    releaseWhere(n => !alive.has(n.input));
    for (const p of Array.from(pedals)) if (!alive.has(p.slice(0, p.lastIndexOf(':')))) pedals.delete(p);
    changed();
  }
  /* à appeler seulement depuis un clic */
  function request() {
    if (typeof navigator.requestMIDIAccess !== 'function') { state = 'unsupported'; changed(); return Promise.resolve(false); }
    state = 'waiting'; changed();
    let ask;
    try { ask = navigator.requestMIDIAccess({ sysex: false }); } catch (e) { ask = Promise.reject(e); }
    return Promise.resolve(ask).then(a => {
      access = a; state = 'ready';
      access.onstatechange = bind;
      bind();
      return true;
    }, () => { state = 'refused'; changed(); return false; });
  }

  function statusText() {
    if (state === 'idle' && typeof navigator.requestMIDIAccess !== 'function') return UNSUPPORTED;
    if (state === 'unsupported') return UNSUPPORTED;
    if (state === 'refused') return REFUSED;
    if (state === 'waiting') return 'Le navigateur demande votre accord.';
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
        let toggle = null;
        if (pre) {
          const box = el('input', { type: 'checkbox', onchange: () => { d.preset = box.checked; saveDevices(); } });
          box.checked = d.preset;
          toggle = el('label', { class: 'check midi-preset' }, box, el('span', { text: 'Préréglage : ' + pre.name }));
        }
        return el('li', { 'data-dev': d.k }, el('span', { text: label(d) }),
          choice(d.target || target, { 'aria-label': 'Piste jouée par ' + label(d) }, v => { unbend(i.id); d.target = v; saveDevices(); }), toggle);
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
        can ? el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn on', id: 'midiallow', text: 'Autoriser le clavier MIDI', onclick: () => request() })) : null,
        state === 'ready' && inputs().length ? el('ul', { class: 'list', id: 'midiinputs' }, ...rows) : null,
        state === 'ready' ? el('div', { class: 'row' }, el('label', { class: 'lbl', for: 'miditarget', text: 'Un nouveau clavier joue' }), select) : null,
        state === 'ready' ? el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn', id: 'midilearn', text: 'Associer un bouton', onclick: () => { close(); learn(); } })) : null,
        bound.length ? el('ul', { class: 'list', id: 'midimap' }, ...bound) : null,
        state === 'ready' ? el('p', { class: 'lbl', text: 'Avec « Ce que je regarde », le canal 10 joue la batterie ; une piste choisie reçoit tous les canaux. Pads à partir de la note 36 : batterie ou tranches. La pédale tient les notes, la molette ouvre le filtre. Un clavier reconnu reçoit un préréglage : ses pads jouent la batterie, parfois ses potards règlent le mixage. Les boutons associés à la main passent avant.' }) : null
      ].filter(Boolean));
    };
    paint();
    onUpdate = paint;
    return section;
  }

  Zik.midi = {
    init(h) { host = h; },
    request, panel, learn, stopLearn, handle,
    get state() { return state; },
    get target() { return target; },
    statusText, inputs,
    allOff() { if (host) releaseWhere(() => true); pedals.clear(); }
  };
})();
