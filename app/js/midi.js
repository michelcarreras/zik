/* Zik.midi : clavier MIDI (Web MIDI). Entrées, pédale, molettes, association d'un bouton à l'écran.
 * Ce fichier ne sait rien des pistes : ui.js lui donne un « hôte » qui joue les notes. */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});
  const MAP_KEY = 'zik.midimap', TARGET_KEY = 'zik.miditarget';
  const TARGETS = [['auto', 'Ce que je regarde'], ['melodic', 'La piste mélodique'], ['drums', 'La batterie'], ['slices', 'Les tranches']];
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
    for (const k in m) if (/^\d{1,2}:\d{1,3}$/.test(k) && typeof m[k] === 'string') map[k] = m[k].slice(0, 200);
  } catch (e) { /* associations illisibles : on repart de zéro */ }
  let target = TARGETS.some(t => t[0] === read(TARGET_KEY)) ? read(TARGET_KEY) : 'auto';

  const held = new Map();        // identifiant -> {input, ch, sustained}
  const pedals = new Set();      // « entrée:canal » avec la pédale enfoncée

  const changed = () => { if (onUpdate) onUpdate(); };
  const inputs = () => (access ? Array.from(access.inputs.values()).filter(i => i.state !== 'disconnected') : []);

  function release(id) {
    if (!held.delete(id)) return;
    host.noteOff(id);
  }
  function releaseWhere(test) { for (const [id, n] of Array.from(held)) if (test(n)) release(id); }

  /* un message MIDI d'une entrée */
  function handle(input, data) {
    if (!host || !data || data.length < 2) return;
    const status = data[0] & 0xf0, ch = data[0] & 0x0f, a = data[1] & 0x7f, b = (data[2] || 0) & 0x7f;
    const id = input + ':' + ch + ':' + a, pedal = input + ':' + ch;
    if (status === 0x90 && b > 0) {
      release(id);
      held.set(id, { input, ch, sustained: false });
      host.noteOn(id, a, b / 127, ch);
    } else if (status === 0x80 || status === 0x90) {
      const n = held.get(id);
      if (!n) return;
      if (pedals.has(pedal)) n.sustained = true; else release(id);
    } else if (status === 0xe0) {
      host.bend((((b << 7) | a) - 8192) / 8192 * 2);       // ± 2 demi-tons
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
    const key = ch + ':' + cc;
    if (learning && learning.knob) {
      for (const k in map) if (map[k] === learning.knob) delete map[k];
      map[key] = learning.knob;
      write(MAP_KEY, JSON.stringify(map));
      const label = describe(learning.knob);
      stopLearn();
      host.toast('Bouton du clavier associé à « ' + label + ' ».');
      changed();
    }
    if (map[key]) {
      const el = findKnob(map[key]);
      if (el && el.midi) el.midi(value / 127);
      return;
    }
    if (cc === 1) host.mod(value / 127);                   // molette de modulation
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
    const alive = new Set();
    for (const input of inputs()) {
      alive.add(input.id);
      input.onmidimessage = e => handle(input.id, e.data);
    }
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
      const select = el('select', { class: 'select', id: 'miditarget', onchange: () => { target = select.value; write(TARGET_KEY, target); } },
        ...TARGETS.map(([v, t]) => el('option', { value: v, text: t })));
      select.value = target;
      const bound = Object.keys(map).map(k => el('li', null,
        el('span', { text: describe(map[k]) + ' : commande ' + k.split(':')[1] + ', canal ' + (+k.split(':')[0] + 1) }),
        el('button', { type: 'button', class: 'btn', text: 'Retirer', onclick: () => { delete map[k]; write(MAP_KEY, JSON.stringify(map)); paint(); } })));
      const can = state !== 'ready' && typeof navigator.requestMIDIAccess === 'function';
      section.replaceChildren(...[
        el('h3', { text: 'Clavier MIDI' }),
        el('p', { id: 'midistatus', role: 'status', text: statusText() }),
        can ? el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn on', id: 'midiallow', text: 'Autoriser le clavier MIDI', onclick: () => request() })) : null,
        state === 'ready' && inputs().length ? el('ul', { class: 'list', id: 'midiinputs' }, ...inputs().map(i => el('li', null, el('span', { text: i.name || 'Entrée sans nom' })))) : null,
        state === 'ready' ? el('div', { class: 'row' }, el('label', { class: 'lbl', for: 'miditarget', text: 'Le clavier joue' }), select) : null,
        state === 'ready' ? el('div', { class: 'row' }, el('button', { type: 'button', class: 'btn', id: 'midilearn', text: 'Associer un bouton', onclick: () => { close(); learn(); } })) : null,
        bound.length ? el('ul', { class: 'list', id: 'midimap' }, ...bound) : null,
        state === 'ready' ? el('p', { class: 'lbl', text: 'Canal 10 : batterie. Pads à partir de la note 36 : batterie ou tranches. La pédale tient les notes, la molette ouvre le filtre.' }) : null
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
