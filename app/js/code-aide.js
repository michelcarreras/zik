/* Aide à la composition de l'onglet Code : des images de la ligne choisie (curseurs, cases, accords,
 * propositions). Le texte reste la seule source : chaque geste réécrit le texte, rien d'autre.
 * tab-code.js fournit « api » : text(), compile(text), preview(text), write(text). */
(function () {
  'use strict';
  const Zik = window.Zik = window.Zik || {};
  const E = () => Zik.codeEdit;

  const TRACK_LABEL = {
    kick: 'Grosse caisse', snare: 'Caisse claire', clap: 'Clap', chh: 'Charleston fermé', ohh: 'Charleston ouvert',
    tom: 'Tom', perc: 'Percussion', ride: 'Ride', bass: 'Basse', chords: 'Accords', lead: 'Mélodie', slices: 'Tranches'
  };
  const ADD = [['kick', 'x...x...x...x...'], ['clap', '....x.......x...'], ['snare', '....x.......x...'], ['chh', '..x...x...x...x.'],
    ['ohh', '..x...x...x...x.'], ['perc', '......x.......x.'], ['basse', 'la1 . . la1 . . la1 .'], ['accords', 'Am'], ['melodie', '1 . 3 . 5 . 3 .']];
  // [mot, nom affiché, min, max, pas, valeur quand on l'ajoute, champ du mixage]
  const SOUND = [
    ['coupe', 'Filtre', 0, 1, 0.01, 0.6, 'cut'], ['reso', 'Résonance', 0, 1, 0.01, 0.3],
    ['reverbe', 'Réverbération', 0, 1, 0.01, 0.3, 'rev'], ['echo', 'Écho', 0, 1, 0.01, 0.3, 'dly'],
    ['volume', 'Volume', 0, 1, 0.01, 0.7, 'vol'], ['pan', 'Gauche / droite', -1, 1, 0.05, 0.3, 'pan']];
  const FX = [['force', 'Intensité', 0, 1.5, 0.05], ['hasard', 'Coups enlevés au hasard', 0, 1, 0.05], ['decale', 'Décalage en pas', -8, 8, 1],
    ['octave', 'Octave', -3, 3, 1], ['vite', 'Fois plus vite', 1, 4, 1], ['transpose', 'Demi-tons', -12, 12, 1], ['longueur', 'Durée des notes', 0.5, 16, 0.5]];
  const ROOTS = ['do', 'do#', 'ré', 'mib', 'mi', 'fa', 'fa#', 'sol', 'lab', 'la', 'sib', 'si'];
  const MODES = [['mineur', 'minor'], ['majeur', 'major'], ['dorien', 'dorian'], ['phrygien', 'phrygian'], ['mixolydien', 'mixolydian'], ['penta', 'minorPent']];
  const KINDS = [['x', 'Coup'], ['X', 'Accent'], ['o', 'Léger']];

  let api, app, box, chips, body, visible = false, dragging = false;
  let sel = null;                 // ligne choisie : { i, head }
  let sign = 'x', chordAt = 0, chordMode = '', style = '', open = {};
  let trying = null;              // proposition en écoute

  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v === false || v == null) continue;
      if (k === 'text') n.textContent = v;
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : v);
    }
    n.append(...kids.filter(x => x != null && x !== false));
    return n;
  }
  const btn = (label, key, onclick, attrs) => el('button', Object.assign({ type: 'button', class: 'btn', 'data-k': key, onclick }, attrs), label);
  const select = (label, value, options, onchange) => {
    const s = el('select', { class: 'select', 'aria-label': label, 'data-k': 'sel:' + label, onchange: () => onchange(s.value) },
      ...options.map(([v, t]) => el('option', { value: v, text: t })));
    s.value = value;
    return s;
  };

  const write = text => { stopTry(); api.write(text); };

  /* ---------- écoute d'une proposition, sans rien changer au morceau ---------- */
  async function toggleTry(key, text) {
    if (trying && trying.key === key) { stopTry(); render(); return; }
    const r = api.compile(text), engine = app.engine;
    if (r.errors.length || !engine) { app.toast('Cette proposition ne peut pas être jouée tant que le texte contient une erreur.'); return; }
    if (!trying) trying = { wasPlaying: engine.playing, mode: engine.mode, slot: engine.slot };
    trying.key = key;
    render();
    try { await app.ensureAudio(); } catch (e) { trying = null; render(); return; }
    if (!trying || trying.key !== key) return;
    engine.setProject(r.project);
    const slot = api.slot();
    if (!engine.playing || engine.mode !== 'pattern' || engine.slot !== slot) engine.play({ mode: 'pattern', slot });
    app.transport();
  }

  function stopTry() {
    if (!trying) return;
    const t = trying, engine = app.engine;
    trying = null;
    if (!engine) return;
    engine.setProject(app.history.get());
    if (!t.wasPlaying) engine.stop();
    else if (engine.playing && (engine.mode !== t.mode || (t.mode === 'pattern' && engine.slot !== t.slot))) engine.play({ mode: t.mode, slot: t.slot });
    app.transport();
  }

  // une proposition : ce qu'elle est, l'écouter, la prendre
  function idea(key, label, detail, text, take) {
    const on = trying && trying.key === key;
    return el('li', { class: on ? 'ai-on' : null },
      el('div', { class: 'ai-what' }, el('code', { text: label }), detail && el('span', { text: detail })),
      btn(on ? 'Arrêter' : 'Écouter', 'try:' + key, () => toggleTry(key, text).then(render), { 'aria-pressed': String(!!on) }),
      btn('Prendre', 'take:' + key, () => write(take || text)));
  }

  const fold = (name, title, ...kids) => el('details', {
    class: 'ai-fold', open: !!open[name], ontoggle: e => {
      if (e.target.open === !!open[name]) return;
      open[name] = e.target.open;
      if (!e.target.open) stopTry();
      render();
    }
  }, el('summary', { text: title, 'data-k': 'fold:' + name }), ...(open[name] ? kids.map(k => typeof k === 'function' ? k() : k) : []));

  /* ---------- curseurs ---------- */
  function slider(key, label, value, min, max, step, edit, remove) {
    const out = el('output', { text: String(value) });
    const input = el('input', {
      type: 'range', min, max, step, 'aria-label': label, 'data-k': 'range:' + key,
      oninput: () => { dragging = true; stopTry(); out.textContent = input.value; api.preview(edit(+input.value)); },
      onchange: () => { dragging = false; api.write(edit(+input.value)); }
    });
    input.value = value;
    return el('div', { class: 'ai-slide' }, el('span', { text: label }), input, out,
      remove ? btn('Retirer', 'del:' + key, () => write(remove()), { class: 'btn ai-del', 'aria-label': 'Retirer : ' + label }) : el('span'));
  }

  function settings(text, p) {
    const value = (key, def) => { const f = E().findSetting(text, key); const v = f ? parseFloat(f.value.replace(',', '.')) : NaN; return isNaN(v) ? def : v; };
    const set = (key, v) => E().setSetting(api.text(), key, v);
    const mode = (MODES.find(m => m[1] === p.scale) || MODES[0])[0];
    const kits = (Zik.code.kits || []).map(k => [k.id, k.name]);
    if (p.kit && !kits.some(k => k[0] === p.kit)) kits.push([p.kit, p.kit]);
    return [
      slider('tempo', 'Tempo', value('tempo', p.bpm || 120), 60, 180, 1, v => set('tempo', String(v))),
      slider('swing', 'Swing', value('swing', p.swing || 0), 0, 0.6, 0.01, v => set('swing', String(v))),
      el('div', { class: 'row' }, el('span', { class: 'ai-name', text: 'Gamme' }),
        select('Note de la gamme', ROOTS[p.root | 0], ROOTS.map(r => [r, r]), r => write(set('gamme', r + ' ' + mode))),
        select('Mode de la gamme', mode, MODES.map(m => [m[0], m[0]]), m => write(set('gamme', ROOTS[p.root | 0] + ' ' + m)))),
      el('div', { class: 'row' }, el('span', { class: 'ai-name', text: 'Kit' }),
        select('Kit de batterie', p.kit || '', kits, k => write(set('kit', k))))
    ];
  }

  function soundControls(text, info, p) {
    const drum = info.kind === 'drum', track = info.track;
    const mix = (p.mix && p.mix[drum ? 'drums' : track]) || {};
    const nodes = [], add = [];
    const now = () => E().lines(api.text()).find(l => l.i === info.i) || info;
    for (const [word, label, min, max, step] of FX) {
      const f = E().findParam(text, info, word);
      if (f) nodes.push(slider(word, label, f.value, min, max, step, v => E().setParam(api.text(), now(), word, v),
        () => E().removeParam(api.text(), now(), word)));
    }
    for (const [word, label, min, max, step, def, field] of SOUND) {
      if (word === 'reso' && (drum || track === 'slices')) continue;
      const f = E().findParam(text, info, word);
      const top = word === 'volume' && drum ? 1.5 : max;
      if (f) {
        nodes.push(slider(word, label, f.value, min, top, step, v => E().setParam(api.text(), now(), word, v),
          () => E().removeParam(api.text(), now(), word)));
      } else {
        const own = field && (word === 'volume' && drum ? (p.voices && p.voices[track] || {}).vol : mix[field]);
        add.push(btn('+ ' + label.toLowerCase(), 'add:' + word,
          () => write(E().setParam(api.text(), now(), word, typeof own === 'number' && word !== 'coupe' && own ? own : def))));
      }
    }
    return [...nodes, el('div', { class: 'row ai-add' }, el('span', { class: 'lbl', text: drum ? 'Ajouter (reverbe, écho et filtre valent pour toute la batterie)' : 'Ajouter' }), ...add)];
  }

  /* ---------- batterie ---------- */
  function grid(text, info) {
    const bars = E().drumGrid(text, info);
    if (!bars) return [el('p', { class: 'lbl', text: 'Ce rythme est calculé ou change d’une mesure à l’autre : il se modifie dans le texte. Une proposition ci-dessous peut le remplacer.' })];
    const kinds = el('div', { class: 'seg', role: 'group', 'aria-label': 'Force du coup' },
      ...KINDS.map(([s, name]) => btn(name, 'kind:' + s, () => { sign = s; render(); }, { class: 'btn' + (sign === s ? ' on' : ''), 'aria-pressed': String(sign === s) })));
    return [kinds, ...bars.map((bar, b) => el('div', { class: 'ai-bar' },
      bars.length > 1 && el('span', { class: 'lbl', text: 'Mesure ' + (b + 1) }),
      el('div', { class: 'ai-grid', role: 'group', 'aria-label': 'Mesure ' + (b + 1) }, ...bar.steps.map((v, k) => {
        const kind = v[0] === 'X' ? 'ai-X' : v[0] === 'o' ? 'ai-o' : v[0] === 'x' ? 'ai-x' : '';
        return el('button', {
          type: 'button', class: 'ai-cell ' + kind + (k % 4 ? '' : ' ai-beat'), 'data-k': `cell:${b}:${k}`,
          'aria-pressed': String(!!kind), 'aria-label': `Pas ${k + 1}` + (kind ? ', ' + KINDS.find(x => x[0] === v[0])[1].toLowerCase() : ', silence'),
          onclick: () => write(E().setStep(api.text(), info, b, k, v[0] === sign ? '.' : sign))
        });
      }))))];
  }

  // rythmes et basses : tirés du générateur de Zik, à partir de ce que le texte contient déjà
  function generated(project, part, tries, read) {
    const found = [], base = JSON.parse(JSON.stringify(project));
    base.locks = {};
    for (let seed = 1; seed <= tries && found.length < 4; seed++) {
      const out = Zik.generator.generate(base, { style, seed, slot: api.slot(), parts: [part] });
      const pattern = read(out);
      if (pattern && !found.includes(pattern)) found.push(pattern);
    }
    return found;
  }

  function styleSelect() {
    return el('div', { class: 'row' }, el('span', { class: 'ai-name', text: 'Style' }),
      select('Style des propositions', style, Zik.generator.STYLES.map(s => [s.id, s.name]), v => { stopTry(); style = v; render(); }));
  }

  function proposals(text, info, project) {
    const voice = info.track, drum = info.kind === 'drum';
    const list = generated(project, drum ? (voice === 'kick' ? 'kick' : 'tops') : 'bass', 10, out => {
      const pat = out.patterns[api.slot()];
      if (drum) {
        const g = (pat.drums[voice] || []).slice(0, 16);
        return g.some(v => v > 0) ? g.map(v => v >= 0.95 ? 'X' : v >= 0.55 ? 'x' : v > 0 ? 'o' : '.').join('') : null;
      }
      const line = Zik.code.fromProject(out, api.slot()).split('\n').find(l => /^basse /.test(l));
      return line ? line.slice(9).split(' | ')[0].trim() : null;
    });
    if (!list.length) return el('p', { class: 'lbl', text: 'Ce style n’utilise pas cet élément. Essayez un autre style.' });
    return el('ul', { class: 'ai-ideas' }, ...list.map((pat, n) =>
      idea(`${drum ? voice : 'bass'}:${style}:${n}`, pat.split(' / ')[0], pat.includes(' / ') && `1re mesure sur ${pat.split(' / ').length}`,
        E().setPattern(text, info, pat))));
  }

  /* ---------- accords ---------- */
  function chordTools(text, info, p) {
    const ctx = { root: p.root | 0, scale: p.scale || 'minor' };
    const list = E().chordGroups(text, info, ctx);
    const short = name => name.replace('no5', '');
    chordAt = Math.min(Math.max(0, chordAt), Math.max(0, list.length - 1));
    const chosen = list[chordAt];
    const seventh = list.some(c => c.chord.iv.length > 3);
    const roman = !!(chosen && chosen.roman);
    const nodes = [];
    if (list.length) {
      nodes.push(el('div', { class: 'row ai-chords', role: 'group', 'aria-label': 'Accords de la ligne' },
        ...list.map((c, k) => btn(short(c.name), 'chord:' + k, () => { stopTry(); chordAt = k; render(); }, { class: 'btn' + (k === chordAt ? ' on' : ''), 'aria-pressed': String(k === chordAt) })),
        btn('Retirer ' + short(chosen.name), 'chord:del', () => write(E().removeChord(api.text(), info, chosen)), { class: 'btn ai-del' })));
    }
    let mode = 'bar';
    const modes = list.length ? [['bar', 'Nouvelle mesure'], ['same', 'Même mesure'], ['swap', 'À la place']] : [];
    if (modes.length) {
      const full = E().segments(text.split('\n')[info.i], info.from, info.to).length >= 4;
      // un motif rythmé (silences, tenues) garde son rythme : on change l'accord ; sinon on continue la suite
      const rhythm = /[.~]/.test(text.split('\n')[info.i].slice(info.from, info.to));
      mode = chordMode || (rhythm ? 'swap' : full ? 'same' : 'bar');
      if (full && mode === 'bar') mode = 'same';
      nodes.push(el('div', { class: 'seg', role: 'group', 'aria-label': 'Où mettre le nouvel accord' },
        ...modes.map(([id, name]) => btn(name, 'mode:' + id, () => { stopTry(); chordMode = id; render(); },
          { class: 'btn' + (mode === id ? ' on' : ''), 'aria-pressed': String(mode === id), disabled: id === 'bar' && full }))));
    }
    const swap = list.length && mode === 'swap';
    const prev = swap ? list[chordAt - 1] : chosen;
    const next = E().nextChords(ctx, prev && prev.chord, seventh);
    nodes.push(el('p', { class: 'lbl', text: !prev ? 'Pour commencer :' : swap ? `À la place de ${short(chosen.name)}, après ${short(prev.name)} :` : `Après ${short(prev.name)} :` }),
      el('ul', { class: 'ai-ideas' }, ...next.map((c, n) => {
        const word = roman ? c.roman : c.name;
        const out = swap ? E().replaceChord(text, info, chosen, word) : E().insertChord(text, info, chosen, word, !!list.length && mode === 'bar');
        return idea(`chord:${n}:${word}:${chordAt}:${mode}`, word, c.effect, out);
      })));
    nodes.push(fold('prog', 'Enchaînements tout faits', () => el('ul', { class: 'ai-ideas' },
      ...E().progressions(ctx, seventh, roman).map((g, n) => idea('prog:' + n, g.pattern, g.name, E().setPattern(text, info, g.pattern))))));
    return nodes;
  }

  /* ---------- affichage ---------- */
  function labels(list) {
    const seen = {};
    let settingsShown = false;
    return list.filter(l => {
      if (l.kind === 'pas') return false;
      if (l.kind !== 'set') return true;
      const first = !settingsShown;
      settingsShown = true;
      return first;
    }).map(l => {
      const base = l.kind === 'set' ? 'Réglages' : l.head + (l.cont ? ' (suite)' : '');
      seen[base] = (seen[base] || 0) + 1;
      return Object.assign({ label: seen[base] > 1 ? base + ' ' + seen[base] : base }, l);
    });
  }

  function render() {
    if (!visible || dragging) return;
    const had = box.contains(document.activeElement) ? document.activeElement.getAttribute('data-k') : null;
    const text = api.text();
    const result = api.compile(text), p = result.project;
    if (!style) style = Zik.generator.STYLES.some(s => s.id === p.style) ? p.style : 'house';
    const list = labels(E().lines(text));
    const all = E().lines(text);
    let info = sel && all.find(l => l.i === sel.i && l.head === sel.head);
    if (!info && sel) info = all.find(l => l.head === sel.head);
    if (info && info.kind === 'set') info = list.find(l => l.kind === 'set');
    if (!info || info.kind === 'pas') info = list[0];
    sel = info ? { i: info.i, head: info.head } : null;

    const add = select('Ajouter une ligne', '', [['', 'Ajouter une ligne…'], ...ADD.map(([n]) => [n, n])], name => {
      const found = ADD.find(a => a[0] === name);
      if (!found) return;
      const next = E().addTrack(api.text(), name, found[1]);
      sel = { i: next.replace(/\n+$/, '').split('\n').length - 1, head: name };
      write(next);
    });
    chips.replaceChildren(...list.map(l => btn(l.label, 'line:' + l.i, () => { stopTry(); sel = { i: l.i, head: l.head }; chordAt = 0; render(); },
      { class: 'btn' + (info && l.i === info.i ? ' on' : ''), 'aria-pressed': String(!!info && l.i === info.i) })), add);

    let nodes;
    if (!info) nodes = [el('p', { class: 'lbl', text: 'Ajoutez une ligne pour commencer.' })];
    else if (info.kind === 'set') nodes = settings(text, p);
    else {
      nodes = [el('h3', { text: TRACK_LABEL[info.track] + (info.muted ? ' (muette)' : '') })];
      if (info.kind === 'drum') {
        nodes.push(...grid(text, info));
        nodes.push(fold('drum', 'Rythmes proposés', styleSelect, () => proposals(text, info, p)));
      } else if (info.track === 'chords') nodes.push(...chordTools(text, info, p));
      else if (info.track === 'bass') nodes.push(fold('bass', 'Lignes de basse proposées, sur vos accords', styleSelect, () => proposals(text, info, p)));
      nodes.push(fold('sound', 'Réglages du son', () => el('div', { class: 'ai-stack' }, ...soundControls(text, info, p))));
    }
    body.replaceChildren(...nodes);
    if (had) { const again = box.querySelector(`[data-k="${CSS.escape(had)}"]`); if (again) again.focus({ preventScroll: true }); }
  }

  // le curseur du texte choisit la ligne
  function caret(text, at) {
    const i = text.slice(0, at).split('\n').length - 1;
    const info = E().lines(text).find(l => l.i === i);
    if (!info || info.kind === 'pas' || (sel && sel.i === i)) return;
    stopTry();
    sel = { i, head: info.head };
    chordAt = 0;
    render();
  }

  function mount(host, theApi, theApp) {
    api = theApi; app = theApp;
    chips = el('div', { class: 'row ai-lines', role: 'group', 'aria-label': 'Ligne à modifier' });
    body = el('div', { class: 'ai-body' });
    box = el('section', { class: 'panel co-aide', 'aria-label': 'Aide à la composition' }, chips, body);
    host.append(box);
  }

  Zik.codeAide = {
    mount, render, caret, stop: () => { stopTry(); },
    show: () => { visible = true; render(); },
    hide: () => { stopTry(); visible = false; dragging = false; }
  };
})();
