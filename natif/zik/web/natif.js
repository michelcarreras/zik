/* Imitation de Web Audio : engine.js construit son graphe comme dans un navigateur, et chaque
   opération part au moteur Rust (natif/zik/son). Rien ici ne fait de son.
   Zik.natif.creer(envoyer, options) ; envoyer(objet) transmet un message au moteur. */
(() => {
'use strict';
const Zik = (window.Zik = window.Zik || {});

const octets = (f32) => {
  const u = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
};
const lire = (b64) => {
  const s = atob(b64), u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u.buffer;
};

/* transformée de Fourier en place, taille puissance de deux */
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
    const w = -2 * Math.PI * k / len, wr = Math.cos(w), wi = Math.sin(w), p = i + k, q = p + len / 2;
    const xr = re[q] * wr - im[q] * wi, xi = re[q] * wi + im[q] * wr;
    re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi;
  }
}

function creer(envoyer, reglages) {
  const etat = { frequence: reglages.frequence, attente: reglages.attente || 0, retard: reglages.retard || 0 };
  let courant = null;                       // le contexte qui reçoit les réponses du moteur
  let prochainSon = 1, numero = 0;
  const sons = new WeakMap();               // AudioBuffer -> identifiant chez le moteur
  const oublierSon = new FinalizationRegistry((id) => { if (courant) courant.op(['unpcm', id]); });
  const envoyes = new Set();                // sons connus du moteur (ils survivent aux contextes)

  /* un réglage automatisable : on garde la même chronologie que lui pour pouvoir le relire */
  class Reglage {
    constructor(noeud, nom, defaut) { this.n = noeud; this.nom = nom; this.base = defaut; this.ev = []; }
    _op(m, ...a) { this.n.ctx.op(['p', this.n.id, this.nom, m, ...a]); return this; }
    get value() { return this._calcul(this.n.ctx.currentTime); }
    set value(v) { this.base = v; this.ev = []; this._op('v', v); }
    _ajouter(e) {
      const l = this.ev;
      let i = l.length;
      while (i && l[i - 1].t > e.t) i--;
      l.splice(i, 0, e);
      if (l.length > 64) {                  // le passé est résumé par sa valeur
        const maintenant = this.n.ctx.currentTime;
        while (l.length > 1 && l[1].t < maintenant) { const x = l.shift(); this.base = x.v; }
      }
    }
    _calcul(t) {
      let v = this.base, t0 = 0, cible = null;
      for (const e of this.ev) {
        if (e.t > t) {
          if (e.type === 'lin') return v + (e.v - v) * (t - t0) / (e.t - t0 || 1);
          if (e.type === 'exp' && v > 0 && e.v > 0) return v * Math.pow(e.v / v, (t - t0) / (e.t - t0 || 1));
          break;
        }
        if (cible) v = cible.v + (v - cible.v) * Math.exp(-(e.t - cible.t) / (cible.tau || 1e-6));
        cible = e.type === 'tgt' ? e : null;
        if (!cible) v = e.v;
        t0 = e.t;
      }
      return cible ? cible.v + (v - cible.v) * Math.exp(-Math.max(0, t - cible.t) / (cible.tau || 1e-6)) : v;
    }
    setValueAtTime(v, t) { this._ajouter({ type: 'sv', v, t }); return this._op('sv', v, t); }
    linearRampToValueAtTime(v, t) { this._ajouter({ type: 'lin', v, t }); return this._op('lin', v, t); }
    exponentialRampToValueAtTime(v, t) { this._ajouter({ type: 'exp', v, t }); return this._op('exp', v, t); }
    setTargetAtTime(v, t, tau) { this._ajouter({ type: 'tgt', v, t, tau }); return this._op('tgt', v, t, tau); }
    cancelScheduledValues(t) { this.ev = this.ev.filter((e) => e.t < t); return this._op('cancel', t); }
    cancelAndHoldAtTime(t) { const v = this._calcul(t); this.ev = this.ev.filter((e) => e.t < t); this._ajouter({ type: 'sv', v, t }); return this._op('hold', t); }
  }

  class Noeud {
    constructor(ctx, genre, arg, params) {
      this.ctx = ctx; this.id = ctx.prochain++;
      this._cc = 2; this._ccm = 'max';
      ctx.op(['new', this.id, genre, arg === undefined ? null : arg]);
      for (const k in params || {}) this[k] = new Reglage(this, k, params[k]);
      ctx.liberation.register(this, this.id);
    }
    connect(dest, sortie = 0, entree = 0) { this.ctx.op(['con', this.id, dest.id, sortie, entree]); return dest; }
    disconnect(dest) { this.ctx.op(dest ? ['dis', this.id, dest.id] : ['dis', this.id]); }
    set channelCount(v) { this._cc = v; this.ctx.op(['set', this.id, 'cc', v]); }
    get channelCount() { return this._cc; }
    set channelCountMode(v) { this._ccm = v; this.ctx.op(['set', this.id, 'ccm', v]); }
    get channelCountMode() { return this._ccm; }
  }
  /* propriété simple d'un nœud, transmise telle quelle */
  const prop = (classe, nom, defaut, conv = (v) => v) => Object.defineProperty(classe.prototype, nom, {
    get() { return this['_' + nom] === undefined ? defaut : this['_' + nom]; },
    set(v) { this['_' + nom] = v; this.ctx.op(['set', this.id, nom, conv(v, this.ctx)]); }
  });

  class Filtre extends Noeud {}
  prop(Filtre, 'type', 'lowpass');
  class Forme extends Noeud {}
  prop(Forme, 'curve', null, (c) => (c ? octets(c) : ''));
  prop(Forme, 'oversample', 'none');
  class Convolution extends Noeud {}
  prop(Convolution, 'buffer', null, (b, ctx) => ctx.son(b));
  /* La forme d'onde vient du moteur (30 fois par seconde, rien pendant un silence). Le spectre, pour la
     visualisation, se calcule ici, avec les réglages par défaut d'un AnalyserNode (fenêtre de Blackman,
     lissage 0,8). */
  class Analyse extends Noeud {
    get context() { return this.ctx; }
    get frequencyBinCount() { return this.fftSize / 2; }
    getFloatTimeDomainData(a) {
      const c = this.ctx, o = performance.now() - c.ondeRecue < 150 ? c.onde : null;
      a.fill(0);
      if (o) for (let i = 0; i < a.length && i < o.length; i++) a[i] = o[i] / 32767;
    }
    getByteTimeDomainData(a) {
      const x = new Float32Array(a.length);
      this.getFloatTimeDomainData(x);
      for (let i = 0; i < a.length; i++) a[i] = Math.max(0, Math.min(255, Math.floor(128 * (1 + x[i]))));
    }
    getFloatFrequencyData(db) {
      const n = this.fftSize, re = new Float32Array(n), im = new Float32Array(n);
      this.getFloatTimeDomainData(re);
      for (let i = 0; i < n; i++) re[i] *= 0.42 - 0.5 * Math.cos(2 * Math.PI * i / n) + 0.08 * Math.cos(4 * Math.PI * i / n);
      fft(re, im);
      if (!this.lisse || this.lisse.length !== n / 2) this.lisse = new Float32Array(n / 2);
      for (let k = 0; k < db.length && k < n / 2; k++) {
        this.lisse[k] = 0.8 * this.lisse[k] + 0.2 * Math.hypot(re[k], im[k]) / n;
        db[k] = 20 * Math.log10(this.lisse[k]);
      }
    }
  }
  prop(Analyse, 'fftSize', 2048);

  class Source extends Noeud {
    constructor(ctx, genre, params) { super(ctx, genre, undefined, params); this.onended = null; }
    start(quand = 0, debut = 0, duree) {
      this.ctx.jouent.set(this.id, this);
      this.ctx.op(['start', this.id, quand, debut, duree === undefined ? null : duree]);
    }
    stop(quand = 0) { this.ctx.op(['stop', this.id, quand]); }
  }
  class Lecteur extends Source {}
  prop(Lecteur, 'buffer', null, (b, ctx) => ctx.son(b));
  prop(Lecteur, 'loop', false);
  prop(Lecteur, 'loopStart', 0);
  prop(Lecteur, 'loopEnd', 0);

  class Worklet extends Noeud {
    constructor(ctx, nom, options) {
      super(ctx, nom, { processorOptions: (options && options.processorOptions) || {} });
      const id = this.id;
      this.port = { onmessage: null, postMessage: (m) => ctx.op(['msg', id, m]) };
      /* mêmes paramètres que zik-master dans worklets.js (son/src/processeurs.rs) */
      const defauts = nom === 'zik-master'
        ? { level: -1, fxLow: 0, fxStop: 0, fxChop: 0, fxCrush: 0, fxStopDur: 0.5, fxChopPer: 0.125, fxChopOff: 0 } : {};
      this.parameters = new Map(Object.entries(defauts).map(([k, v]) => [k, new Reglage(this, k, v)]));
      if (nom === 'zik-master') ctx.maitre = this;
      if (nom === 'zik-synth') ctx.synthes.push(this);
    }
  }

  class Contexte {
    /* horsLigne : { longueur, frequence } pour les essais de comparaison */
    constructor(horsLigne) {
      this.frequence = horsLigne ? horsLigne.frequence : etat.frequence;
      this.horsLigne = !!horsLigne; this.length = horsLigne ? horsLigne.longueur : 0;
      this.prochain = 1; this.ops = []; this.jouent = new Map(); this.synthes = [];
      this.destination = { ctx: this, id: 0 };
      this.state = 'running';
      this.audioWorklet = { addModule: async () => {} };
      this._moteur = 0; this._recu = 0; this._dernier = 0;
      this.baseLatency = etat.attente; this.outputLatency = 0;
      this.shaperLatency = etat.retard;
      this.horizon = horsLigne ? 0 : 0.25;      // un peu d'avance : la fenêtre peut ramer sans que le son bronche
      this.liberation = new FinalizationRegistry((id) => { if (courant === this) this.op(['free', id]); });
      this.dejaJouees = new Set();
      courant = this;
      this.numero = ++numero;
      envoyer(Object.assign({ t: 'contexte', n: this.numero }, horsLigne));
    }
    get sampleRate() { return this.frequence; }
    /* l'heure du moteur, prolongée entre deux messages ; elle ne recule jamais */
    get currentTime() {
      if (this.horsLigne || !this._recu) return 0;
      const t = this._moteur + Math.min(0.1, (performance.now() - this._recu) / 1000);
      return (this._dernier = Math.max(this._dernier, t));
    }
    op(o) {
      if (courant !== this) return;
      if (!this.ops.length) queueMicrotask(() => this.vider());
      this.ops.push(o);
    }
    vider() {
      if (!this.ops.length || courant !== this) return;
      const ops = this.ops; this.ops = [];
      envoyer({ t: 'son', ops });
    }
    son(b) {
      if (!b) return null;
      let id = sons.get(b);
      if (!id) { id = prochainSon++; sons.set(b, id); oublierSon.register(b, id); }
      if (!envoyes.has(id)) {
        envoyes.add(id);
        const canaux = [];
        for (let c = 0; c < b.numberOfChannels; c++) canaux.push(octets(b.getChannelData(c)));
        this.op(['pcm', id, b.sampleRate, canaux]);
      }
      return id;
    }

    createGain() { return new Noeud(this, 'gain', undefined, { gain: 1 }); }
    createBiquadFilter() { return new Filtre(this, 'biquad', undefined, { frequency: 350, Q: 1 }); }
    createDelay(max = 1) { return new Noeud(this, 'delay', max, { delayTime: 0 }); }
    createStereoPanner() { return new Noeud(this, 'panner', undefined, { pan: 0 }); }
    createChannelSplitter(n) { return new Noeud(this, 'splitter', n); }
    createChannelMerger(n) { return new Noeud(this, 'merger', n); }
    createConvolver() { return new Convolution(this, 'conv'); }
    createWaveShaper() { return new Forme(this, 'shaper'); }
    createAnalyser() { return new Analyse(this, 'analyser'); }
    createBufferSource() { return new Lecteur(this, 'source', { playbackRate: 1, detune: 0 }); }
    createOscillator() { return new Source(this, 'osc', { frequency: 440 }); }
    createBuffer(canaux, longueur, frequence) { return new AudioBuffer({ numberOfChannels: canaux, length: longueur, sampleRate: frequence }); }
    createWorklet(nom, options) {
      const o = (options && options.processorOptions) || {};
      if (nom === 'zik-synth' && this.instrument(o.piste)) {
        return new Worklet(this, 'zik-vst', { processorOptions: { slot: o.piste, instrument: true, events: o.events || [] } });
      }
      return new Worklet(this, nom, options);
    }

    /* la piste joue-t-elle un VST prêt ? (web/vst.js le sait) */
    instrument(piste) { return !!(Zik.vst && Zik.vst.pret(piste)); }

    /* un point d'entrée fixe par piste (et un pour le général) : la chaîne d'effets se glisse
       derrière et change sans toucher aux sources ni arrêter la lecture ; et les vumètres */
    brancher(graphe) {
      graphe.chaines = [];
      for (const piste of graphe.names) {
        const s = graphe.strip[piste], entree = this.createGain();
        entree.connect(s.input);
        graphe.chaines.push({ piste, entree, sortie: s.input, noeuds: [], forme: '', reglages: '' });
        s.input = entree;
        if (!graphe.offline) {
          const vu = new Worklet(this, 'zik-vu', { processorOptions: { piste } });
          s.vol.connect(vu);
          vu.connect(this.destination);
        }
      }
      const entree = this.createGain();
      graphe.sum.disconnect(graphe.djLP);
      graphe.sum.connect(entree);
      entree.connect(graphe.djLP);
      graphe.chaines.push({ piste: 'master', entree, sortie: graphe.djLP, noeuds: [], forme: '', reglages: '' });
    }

    /* Compensation de latence des VST : chaque piste est retardée de ce qui lui manque pour arriver
       en même temps que la plus lente. Le général, après le mélange, retarde tout le monde pareil. */
    retards(graphe) {
      const de = (place) => (Zik.vst && Zik.vst.pret(place) && Zik.vst.latence ? Zik.vst.latence(place) : 0);
      const par = new Map(graphe.chaines.filter((c) => c.piste !== 'master').map((c) => [c.piste, de(c.piste) + de('fx:' + c.piste)]));
      const max = Math.max(0, ...par.values());
      for (const [piste, l] of par) par.set(piste, Math.min(max - l, this.sampleRate - 1));
      return par;
    }
    /* retard de tout le morceau dû aux VST, en échantillons : l'export le retire du début */
    avance(graphe) {
      const de = (place) => (Zik.vst && Zik.vst.pret(place) && Zik.vst.latence ? Zik.vst.latence(place) : 0);
      return Math.max(0, ...graphe.chaines.filter((c) => c.piste !== 'master').map((c) => de(c.piste) + de('fx:' + c.piste))) + de('fx:master');
    }

    /* appelé par engine.apply : met les chaînes d'accord avec le morceau */
    effets(graphe, p) {
      const bpm = p.bpm || 120, retards = this.retards(graphe);
      this.decalage = this.avance(graphe);
      for (const c of graphe.chaines) {
        // l'export d'une piste seule se fait sans les effets du général
        const liste = c.piste === 'master' && graphe.stem ? [] : ((p.fxchain && p.fxchain[c.piste]) || []).slice();
        const place = 'fx:' + c.piste, vst = !!(Zik.vst && Zik.vst.pret(place));
        if (vst && !liste.some((e) => e.type === 'vst')) liste.unshift({ type: 'vst' });
        const actifs = liste.filter((e) => (e.type === 'vst' ? vst : e.on));
        const retard = retards.get(c.piste) || 0;
        const forme = actifs.map((e) => e.type).join() + (retard ? '|' + retard : '');
        const reglages = JSON.stringify([bpm, actifs.map((e) => e.p)]);
        if (forme !== c.forme) {
          c.entree.disconnect();
          for (const n of c.noeuds) n.disconnect();
          c.noeuds = actifs.map((e) => (e.type === 'vst'
            ? new Worklet(this, 'zik-vst', { processorOptions: { slot: place, instrument: false } })
            : new Worklet(this, 'zik-fx', { processorOptions: { type: e.type, p: e.p, bpm } })));
          if (c.retard) { c.retard.disconnect(); c.retard = null; }
          if (retard) { c.retard = this.createDelay(1); c.retard.delayTime.value = retard / this.sampleRate; }
          [c.entree, ...(c.retard ? [c.retard] : []), ...c.noeuds, c.sortie].reduce((a, b) => (a.connect(b), b));
          c.forme = forme;
        } else if (reglages !== c.reglages) {
          actifs.forEach((e, i) => { if (e.type !== 'vst') c.noeuds[i].port.postMessage({ type: 'params', p: e.p, bpm }); });
        }
        c.reglages = reglages;
      }
    }

    /* une note déjà partie au synthé depuis le clavier : engine.noteOn ne la rejoue pas */
    played(piste, note) { return this.dejaJouees.delete(piste + ':' + note); }

    addEventListener() {}
    removeEventListener() {}
    async resume() {}
    async close() {
      if (courant !== this) return;
      this.ops = []; courant = null; envoyes.clear();
      this.state = 'closed';
      envoyer({ t: 'fermer' });
    }
    startRendering() {
      this.vider();
      return new Promise((ok, ko) => {
        this._rendu = (m) => {
          const c = m.canaux.map((x) => new Float32Array(lire(x)));
          const b = new AudioBuffer({ numberOfChannels: c.length, length: c[0].length, sampleRate: this.frequence });
          c.forEach((d, i) => b.getChannelData(i).set(d));
          ok(b);
        };
        this._echec = ko;
        envoyer({ t: 'rendre' });
      });
    }
  }

  return {
    etat,
    get courant() { return courant; },
    AudioContext: class extends Contexte { constructor() { super(null); } },
    horsLigne: (longueur, frequence) => new Contexte({ longueur, frequence }),
    /* un message du moteur */
    recu(m) {
      const c = courant;
      if (m.t === 'pret' && m.frequence) Object.assign(etat, { frequence: m.frequence, attente: m.attente, retard: m.retard });
      if (!c || (m.n !== undefined && m.n !== c.numero)) return;      // réponse d'un contexte remplacé
      if (m.t === 'h') { c._moteur = m.s; c._recu = performance.now(); c.outputLatency = m.l; }
      else if (m.t === 'cretes') { if (Zik.cretes) Zik.cretes(m.v); }
      else if (m.t === 'fin') {
        for (const id of m.ids) {
          const s = c.jouent.get(id);
          if (!s) continue;
          c.jouent.delete(id);
          if (s.onended) s.onended();
        }
      } else if (m.t === 'vu') { const port = c.maitre && c.maitre.port; if (port && port.onmessage) port.onmessage({ data: m }); }
      else if (m.t === 'onde') { c.onde = new Int16Array(lire(m.d)); c.ondeRecue = performance.now(); }
      else if (m.t === 'rendu' && c._rendu) c._rendu(m);
      else if (m.t === 'panne' && c._echec) c._echec(new Error(m.message));
    }
  };
}

Zik.natifCreer = creer;
})();
