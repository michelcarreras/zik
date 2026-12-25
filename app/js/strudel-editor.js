/* Zik.strudelEditor : l'éditeur de texte de Strudel (CodeMirror, chargé au premier usage).
   Il montre des glissières dans le texte, encadre les sons qui jouent et place les dessins sous les lignes.
   Le texte reste la seule source : une glissière ne réécrit que son nombre. Rien ici n'exécute le texte. */
(function () {
'use strict';
const Zik = window.Zik = window.Zik || {};
const SCRIPT = (document.currentScript && document.currentScript.src) || location.href;
const SRC = new URL('../vendor/codemirror/codemirror.js', SCRIPT).href;

let loading = null;
function load() {
  if (window.ZikCM) return Promise.resolve(window.ZikCM);
  if (!loading) {
    loading = new Promise((ok, ko) => {
      const s = document.createElement('script');
      s.src = SRC;
      s.onload = () => (window.ZikCM ? ok(window.ZikCM) : ko(new Error('L’éditeur n’a pas pu être chargé.')));
      s.onerror = () => { s.remove(); ko(new Error('L’éditeur n’a pas pu être chargé. Vérifiez la connexion puis rechargez.')); };
      document.head.append(s);
    });
    loading.catch(() => { loading = null; });
  }
  return loading;
}

const decimals = (step) => Math.min(4, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
const stepOf = (s) => s.step || (s.max - s.min >= 100 ? 1 : (s.max - s.min) / 1000 || 0.001);
const format = (v, step) => String(Number(v.toFixed(decimals(step))));

/* les « slider(nombre, min, max, pas) » présents dans une partie du texte */
function findSliders(cm, state, from, to) {
  const out = [];
  const tree = cm.ensureSyntaxTree(state, to, 50) || cm.syntaxTree(state);
  const text = (n) => state.doc.sliceString(n.from, n.to);
  const number = (n) => {
    if (!n) return null;
    if (n.name !== 'Number' && !(n.name === 'UnaryExpression' && /^-\s*[\d.]/.test(text(n)))) return null;
    const v = Number(text(n).replace(/\s+/g, ''));
    return Number.isFinite(v) && Math.abs(v) <= 100000 ? v : null;
  };
  tree.iterate({
    from, to,
    enter(node) {
      if (node.name !== 'CallExpression') return;
      const callee = node.node.firstChild;
      if (!callee || callee.name !== 'VariableName' || text(callee) !== 'slider') return;
      const list = callee.nextSibling;
      if (!list || list.name !== 'ArgList') return;
      const args = [];
      for (let c = list.firstChild; c; c = c.nextSibling) if (!/^[(),]$/.test(c.name) && !/Comment/.test(c.name)) args.push(c);
      const value = number(args[0]);
      if (value === null) return;
      const min = number(args[1]), max = number(args[2]), step = number(args[3]);
      out.push({ from: args[0].from, to: args[0].to, value, min: min === null ? 0 : min, max: max === null ? 1 : max, step: step > 0 ? step : null });
    }
  });
  return out;
}

/* parent : élément qui reçoit l'éditeur ; opts : { label, limit, onChange(texte, raison), onKey(e), onBlur() } */
function create(parent, opts) {
  let view = null, cm = null, pendingText = '', bad = new Set(), vizList = [], lit = '';
  let wanted = null;                                     // curseur demandé avant que l'éditeur soit là
  let setBadFx, setVizFx, setLitFx;
  const snapshots = [];                                  // textes appliqués, suivis à travers les retouches
  const wraps = new Map();                               // dessin n° -> boîte, gardée d'un affichage à l'autre

  function extensions() {
    const { StateEffect, StateField, RangeSet, Decoration, WidgetType, EditorView, GutterMarker } = cm;
    setBadFx = StateEffect.define(); setVizFx = StateEffect.define(); setLitFx = StateEffect.define();

    class Slider extends WidgetType {
      constructor(s) { super(); this.s = s; }
      eq(o) { const a = this.s, b = o.s; return a.value === b.value && a.min === b.min && a.max === b.max && a.step === b.step; }
      toDOM(v) {
        const input = document.createElement('input');
        input.type = 'range';
        input.className = 'cm-slider';
        input.setAttribute('aria-label', 'Glissière');
        const box = document.createElement('span');
        box.className = 'cm-slider-box';
        box.append(input);
        this.fill(input);
        let before = null;
        const write = (value) => {
          const at = v.posAtDOM(box);
          const s = findSliders(cm, v.state, Math.max(0, at - 1), Math.min(v.state.doc.length, at + 40)).find((x) => x.from === at);
          if (!s) return;
          const text = format(Number(value), stepOf(s));
          if (text !== v.state.doc.sliceString(s.from, s.to)) v.dispatch({ changes: { from: s.from, to: s.to, insert: text }, userEvent: 'input.slider' });
        };
        input.addEventListener('pointerdown', () => { before = input.value; });
        // au doigt : si le geste devient un défilement de la page, la valeur revient
        input.addEventListener('pointercancel', () => { if (before !== null) { input.value = before; write(before); } });
        input.addEventListener('input', () => write(input.value));
        return box;
      }
      fill(input) {
        const s = this.s;
        input.min = s.min; input.max = s.max; input.step = stepOf(s);
        input.value = s.value;
      }
      updateDOM(dom) {
        const input = dom.firstChild;
        if (!input || input.type !== 'range') return false;
        this.fill(input);
        return true;
      }
      ignoreEvent() { return true; }
    }

    class Drawing extends WidgetType {
      constructor(v) { super(); this.v = v; }
      eq(o) { return o.v.key === this.v.key && o.v.small === this.v.small; }
      get estimatedHeight() { return this.v.small ? (this.v.round ? 116 : 76) : 156; }
      toDOM() {
        let w = wraps.get(this.v.key);
        if (!w) {
          w = document.createElement('div');
          w.append(document.createElement('canvas'));
          wraps.set(this.v.key, w);
        }
        w.className = 'cm-viz' + (this.v.small ? ' cm-viz-small' + (this.v.round ? ' cm-viz-round' : '') : '');
        w.setAttribute('aria-hidden', 'true');
        return w;
      }
      ignoreEvent() { return true; }
    }

    /* les glissières, refaites à chaque changement du texte */
    const sliderDeco = (state) => Decoration.set(findSliders(cm, state, 0, state.doc.length)
      .map((s) => Decoration.widget({ widget: new Slider(s), side: -1 }).range(s.from)), true);
    const sliderField = StateField.define({
      create: sliderDeco,
      update: (value, tr) => (tr.docChanged || cm.syntaxTree(tr.startState) !== cm.syntaxTree(tr.state) ? sliderDeco(tr.state) : value),
      provide: (f) => EditorView.decorations.from(f)
    });

    /* les dessins : une boîte sous la ligne de chacun */
    const vizField = StateField.define({
      create: () => Decoration.none,
      update(value, tr) {
        value = value.map(tr.changes);
        for (const fx of tr.effects) {
          if (!fx.is(setVizFx)) continue;
          value = Decoration.set(fx.value.map((v) => {
            const line = tr.state.doc.lineAt(Math.min(v.pos, tr.state.doc.length));
            return Decoration.widget({ widget: new Drawing(v), block: true, side: 1 }).range(line.to);
          }), true);
        }
        return value;
      },
      provide: (f) => EditorView.decorations.from(f)
    });

    const litMark = Decoration.mark({ class: 'cm-on' });
    const litField = StateField.define({
      create: () => Decoration.none,
      update(value, tr) {
        value = value.map(tr.changes);
        for (const fx of tr.effects) if (fx.is(setLitFx)) value = Decoration.set(fx.value.map(([a, b]) => litMark.range(a, b)), true);
        return value;
      },
      provide: (f) => EditorView.decorations.from(f)
    });

    /* numéros des lignes en erreur */
    const badMarker = new (class extends GutterMarker { get elementClass() { return 'co-bad'; } })();
    const badSet = (state) => RangeSet.of([...bad].filter((n) => n >= 1 && n <= state.doc.lines).sort((a, b) => a - b)
      .map((n) => badMarker.range(state.doc.line(n).from)));
    const badField = StateField.define({
      create: badSet,
      update: (value, tr) => (tr.docChanged || tr.effects.some((e) => e.is(setBadFx)) ? badSet(tr.state) : value),
      provide: (f) => cm.gutterLineClass.from(f)
    });

    const t = cm.tags;
    const style = cm.HighlightStyle.define([
      { tag: t.comment, class: 'co-com' },
      { tag: [t.string, t.special(t.string)], class: 'co-word' },
      { tag: [t.number, t.bool, t.null], class: 'co-num' },
      { tag: t.keyword, class: 'co-op st-kw' },
      { tag: t.labelName, class: 'co-head' },
      { tag: [t.operator, t.punctuation, t.bracket], class: 'co-op' }
    ]);

    let escaped = false;
    return [
      cm.lineNumbers(), cm.history(), cm.drawSelection(), cm.bracketMatching(), cm.javascript(), cm.syntaxHighlighting(style),
      sliderField, vizField, litField, badField,
      EditorView.contentAttributes.of({ 'aria-label': opts.label, 'aria-describedby': 'st-tip', spellcheck: 'false',
        autocorrect: 'off', autocapitalize: 'off', autocomplete: 'off' }),
      EditorView.domEventHandlers({
        keydown(e) {
          if (opts.onKey && opts.onKey(e)) return true;
          const mod = e.ctrlKey || e.metaKey;
          if (e.key === 'Escape') { escaped = true; return false; }
          if (e.key === 'Tab' && !e.shiftKey && !mod && !e.altKey) {
            if (escaped) { escaped = false; return false; }      // Échap puis Tab quitte le texte
            e.preventDefault();
            insert('  ');
            return true;
          }
          if (e.key !== 'Shift') escaped = false;
          return false;
        },
        blur() { if (opts.onBlur) opts.onBlur(); return false; }
      }),
      cm.keymap.of([...cm.historyKeymap, ...cm.defaultKeymap.filter((k) => k.key !== 'Mod-Enter')]),
      cm.EditorState.transactionFilter.of((tr) => (tr.docChanged && tr.newDoc.length > opts.limit && tr.newDoc.length > tr.startState.doc.length ? [] : tr)),
      EditorView.updateListener.of((u) => {
        if (!u.docChanged) return;
        for (const tr of u.transactions) if (tr.docChanged) for (const s of snapshots) s.changes = s.changes.compose(tr.changes);
        if (opts.onChange) opts.onChange(u.state.doc.toString(), u.transactions.some((tr) => tr.isUserEvent('input.slider')) ? 'slider' : 'text');
      })
    ];
  }

  const newState = (text) => cm.EditorState.create({ doc: text, extensions: extensions() });

  const ready = load().then((lib) => {
    cm = lib;
    view = new cm.EditorView({ state: newState(pendingText), parent });
    if (vizList.length) view.dispatch({ effects: setVizFx.of(vizList) });
    if (wanted !== null) caret(wanted);
  });
  ready.catch((e) => { parent.textContent = e.message; });

  const get = () => (view ? view.state.doc.toString() : pendingText);
  /* un autre projet : on repart d'un historique vide */
  function reset(text) {
    pendingText = text;
    snapshots.length = 0;
    if (!view) return;
    lit = '';
    view.setState(newState(text));
  }
  /* une retouche que l'on peut annuler */
  function replaceAll(text) {
    if (!view) { pendingText = text; if (opts.onChange) opts.onChange(text, 'text'); return; }
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: 0 }, userEvent: 'input' });
  }
  function insert(text) {
    if (!view) return;
    view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: 'input' });
    view.focus();
  }
  function caret(pos) {
    if (!view) { wanted = pos; return; }
    view.focus();
    view.dispatch({ selection: { anchor: Math.min(pos, view.state.doc.length) }, scrollIntoView: true });
  }
  function setBad(lines) {
    const next = new Set(lines);
    if (next.size === bad.size && [...next].every((n) => bad.has(n))) return;
    bad = next;
    if (view) view.dispatch({ effects: setBadFx.of(null) });
  }

  /* photo du texte appliqué : les places dans ce texte se retrouvent après des retouches */
  function snapshot() {
    const text = get();
    const snap = { text, changes: cm ? cm.RangeSet && view.state.changes() : null };
    snap.map = (pos) => (snap.changes ? snap.changes.mapPos(Math.min(pos, snap.changes.length)) : pos);
    snapshots.push(snap);
    while (snapshots.length > 3) snapshots.shift();
    return snap;
  }

  /* [{ key, pos, small }] : pos est la place dans le texte d'aujourd'hui */
  function setDrawings(list) {
    vizList = list;
    for (const key of wraps.keys()) if (!list.some((v) => v.key === key)) wraps.delete(key);
    if (view) view.dispatch({ effects: setVizFx.of(list) });
  }
  /* [[début, fin]] : sons en train de jouer */
  function setLit(ranges) {
    if (!view) return;
    const len = view.state.doc.length;
    const clean = ranges.filter(([a, b]) => a >= 0 && b > a && b <= len).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const key = clean.join(';');
    if (key === lit) return;
    lit = key;
    view.dispatch({ effects: setLitFx.of(clean) });
  }

  return {
    ready, get, reset, replaceAll, insert, caret, setBad, snapshot, setDrawings, setLit,
    focus: () => { if (view) view.focus(); },
    blur: () => { if (view) view.contentDOM.blur(); },
    get view() { return view; },
    drawing: (key) => { const w = wraps.get(key); return w && w.isConnected ? w : null; }
  };
}

Zik.strudelEditor = { load, create };
})();
