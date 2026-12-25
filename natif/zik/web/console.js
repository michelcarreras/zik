/* Programme Windows : l'écran à pistes libres. Grille de la piste choisie en haut, ses réglages et ses
   effets à droite, console en bas. Il réarrange l'écran construit par ui.js sans le recopier ;
   l'apparence est toute entière dans console.css. Jamais chargé par le site. */
(() => {
'use strict';
const Zik = window.Zik, app = Zik && Zik.app;
const vue = document.querySelector('#view-groovebox');
if (!app || !vue || !Zik.pistes) return;
const { EFFETS, nouvelEffet, pistes, ajouter, oter, MAX_PISTES, MAX_EFFETS } = Zik.pistes;
const S = Zik.state;
const P = () => app.history.get();
const clone = (x) => structuredClone(x);

function el(nom, props, ...enfants) {
  const e = document.createElement(nom);
  for (const k in props || {}) {
    if (k === 'class') e.className = props[k];
    else if (k === 'text') e.textContent = props[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), props[k]);
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'for') e.setAttribute(k, props[k]);
    else e[k] = props[k];
  }
  e.append(...enfants.flat().filter((x) => x != null && x !== false));
  return e;
}
const bouton = (texte, faire, props) => el('button', Object.assign({ type: 'button', class: 'btn', text: texte, onclick: faire }, props));

/* chaque geste a son libellé, pour ne pas être fondu avec le précédent dans Annuler */
let gestes = 0;
const valider = (label, fn) => app.history.commit(label + ' ' + (++gestes) + ' ', (d) => { fn(d); });
/* pendant qu'on glisse : entendu tout de suite, enregistré au relâchement */
let brouillon = null;
function essayer(fn) {
  brouillon = brouillon || clone(P());
  fn(brouillon);
  if (app.engine) try { app.engine.setProject(brouillon); } catch (e) { console.warn(e); }
}

const estMelodie = (id) => S.live.includes(id);
const nomDe = (id) => (id === 'master' ? 'Général' : S.names[id] || id);
const toutes = () => ['drums', ...S.live, 'slices'];
/* noms des kits et des instruments */
let manifeste = { kits: [], instruments: [] };
let choisie = app.ui.track, ajoutEffet = false, ajoutPiste = false;

/* ---------- la disposition ---------- */
const sections = (label) => vue.querySelector(':scope [aria-label="' + label + '"]');
const grille = vue.querySelector('#drums'), notes = vue.querySelector('.panel.melo'), son = vue.querySelector('.panel.sound');
const ancienne = sections('Console'), general = ancienne.querySelector('.strips > .ch:not([data-ch])');
const enveloppe = vue.querySelector('.melo-wrap');

const titrePiste = el('h2', {});
const teteP = el('div', { class: 'z-tete row' }, titrePiste);
const messageP = el('p', { class: 'lbl' });
const envois = el('div', { class: 'z-envois' });
const effets = el('div', { class: 'z-effets' });
const blocGeneral = el('section', { class: 'panel z-general', 'aria-label': 'Sortie du morceau' }, general);
const panneau = el('aside', { class: 'z-piste', 'aria-label': 'Piste choisie' },
  el('section', { class: 'panel' }, teteP, messageP), blocGeneral,
  el('section', { class: 'panel' }, effets), son, el('section', { class: 'panel z-mix' }, envois));
const gauche = el('div', { class: 'z-grille' }, grille, notes);
const haut = el('div', { class: 'z-haut' }, gauche, panneau);
const bandes = el('div', { class: 'z-bandes' });
const compte = el('span', { class: 'lbl' });
const ajout = el('div', { class: 'row z-ajout' });
const console_ = el('section', { class: 'panel z-console', 'aria-label': 'Table de mixage' },
  el('div', { class: 'row' }, el('h2', { text: 'Console' }), compte, el('span', { class: 'grow' }), ajout), bandes);
enveloppe.replaceWith(haut);
haut.after(console_);
/* le générateur passe sous la console : la grille et la table de mixage restent ensemble à l'écran */
const generateur = vue.querySelector('.panel.gen');
if (generateur) console_.after(generateur);
ancienne.hidden = true;
/* ordre et masquage des cadres (Réglages, Apparence) : la grille et les notes partagent un bloc */
app.cadres({ batterie: haut, notes: haut, console: console_ });

function choisir(id) {
  choisie = id; ajoutEffet = false;
  if (estMelodie(id)) app.ui.track = id;
  app.ui.sel = null;
  if (app.ui.tab === 'groovebox') app.goTo('groovebox');        // redessine et recentre la grille
  dessiner();
}

/* ---------- la console ---------- */
const metres = new Map();
let formeBandes = '';
const PCT = (v) => Math.round(v * 100) + ' %';

function sonDe(p, id) {
  if (id === 'drums') { const k = manifeste.kits.find((x) => x.id === p.kit); return k ? k.name : p.kit; }
  if (id === 'slices') return p.slicer && p.slicer.sample ? 'Boucle découpée' : 'Rien à jouer';
  if (id === 'master') return 'Tout le morceau';
  if (p.vst && p.vst[id]) return p.vst[id].nom + ' (VST)';
  const s = String(p.sound[id] || '');
  if (s.startsWith('smp:')) { const i = manifeste.instruments.find((x) => x.id === s.slice(4)); return i ? i.name : 'Instrument'; }
  if (s.startsWith('mod:')) { const q = (p.patches || []).find((x) => 'mod:' + x.id === s); return q ? q.name : 'Patch'; }
  if (s.startsWith('user:')) return 'Mon son';
  const pr = S.preset(s);
  return pr ? pr.name : s;
}
const effetsDe = (p, id) => (p.fxchain && p.fxchain[id]) || [];
const nomEffet = (e, p, id) => (e.type === 'vst' ? ((p.vst && p.vst['fx:' + id]) || { nom: 'Effet VST' }).nom : EFFETS[e.type].nom);
/* un effet VST choisi mais pas placé passe en premier */
function chaineVue(p, id) {
  const c = effetsDe(p, id).slice();
  if (p.vst && p.vst['fx:' + id] && !c.some((e) => e.type === 'vst')) c.unshift({ type: 'vst' });
  return c;
}

function bande(id) {
  const b = { id };
  const master = id === 'master';
  b.tete = el('button', { type: 'button', class: 'z-nom', onclick: () => choisir(id) }, el('strong', {}), el('span', {}));
  b.liste = el('div', { class: 'z-liste' });
  const volume = (label) => {
    const v = el('input', { type: 'range', class: 'z-vol', min: 0, max: 1, step: 0.005, 'aria-label': label });
    const ecrire = (d) => { if (master) d.master.vol = +v.value; else d.mix[id].vol = +v.value; };
    v.addEventListener('input', () => essayer(ecrire));
    v.addEventListener('change', () => { brouillon = null; valider('Volume', ecrire); });
    return v;
  };
  b.vol = volume('Volume ' + nomDe(id));
  b.metre = el('i', {});
  const colonne = el('div', { class: 'z-metre', 'aria-hidden': 'true' }, b.metre);
  let boutons = null;
  if (!master) {
    b.pan = el('input', { type: 'range', class: 'z-pan', min: -1, max: 1, step: 0.01, 'aria-label': 'Gauche ou droite, ' + nomDe(id) });
    const ecrire = (d) => { d.mix[id].pan = +b.pan.value; };
    b.pan.addEventListener('input', () => essayer(ecrire));
    b.pan.addEventListener('change', () => { brouillon = null; valider('Panoramique', ecrire); });
    b.pan.addEventListener('dblclick', () => { b.pan.value = 0; valider('Panoramique', ecrire); });
    b.muet = bouton('Couper', () => valider('Couper', (d) => { d.mix[id].mute = !d.mix[id].mute; }));
    b.seule = bouton('Seule', () => valider('Seule', (d) => { d.mix[id].solo = !d.mix[id].solo; }));
    boutons = el('div', { class: 'z-ms' }, b.muet, b.seule);
  }
  b.el = el('div', { class: 'z-bande' + (master ? ' z-maitre' : ''), 'data-piste': id }, b.tete, b.liste,
    master ? el('div', { class: 'z-pan' }) : el('label', { class: 'z-gd' }, 'G', b.pan, 'D'),
    el('div', { class: 'z-bas' }, boutons, b.vol, colonne));
  metres.set(id, b);
  return b;
}

function dessinerConsole(p) {
  const ids = [...toutes(), 'master'];
  const forme = ids.join();
  if (forme !== formeBandes) {
    formeBandes = forme;
    metres.clear();
    bandes.replaceChildren(...ids.map((id) => bande(id).el));
  }
  for (const b of metres.values()) {
    const id = b.id, m = id === 'master' ? p.master : p.mix[id];
    if (!m) continue;
    b.el.classList.toggle('z-choisie', id === choisie);
    b.tete.setAttribute('aria-pressed', id === choisie);
    b.tete.children[0].textContent = nomDe(id);
    b.tete.children[1].textContent = sonDe(p, id);
    b.liste.replaceChildren(...chaineVue(p, id).map((e) => el('span', { class: e.on === false ? 'z-coupe' : '', text: nomEffet(e, p, id) })));
    if (document.activeElement !== b.vol) b.vol.value = m.vol;
    if (b.pan) {
      if (document.activeElement !== b.pan) b.pan.value = m.pan;
      b.muet.classList.toggle('on', !!m.mute); b.muet.setAttribute('aria-pressed', !!m.mute);
      b.seule.classList.toggle('on', !!m.solo); b.seule.setAttribute('aria-pressed', !!m.solo);
    }
  }
  const n = toutes().length;
  compte.textContent = n + ' pistes';
  ajout.replaceChildren(...(ajoutPiste
    ? [el('span', { class: 'lbl', text: 'Elle jouera' }),
      bouton('Une mélodie', () => nouvellePiste('melodie')), bouton('Des accords', () => nouvellePiste('accords')),
      bouton('Annuler', () => { ajoutPiste = false; dessiner(); })]
    : [bouton('Ajouter une piste', () => { ajoutPiste = true; dessiner(); }, { id: 'ajouter-piste', disabled: pistes(p).length >= MAX_PISTES })]));
}

function nouvellePiste(kind) {
  ajoutPiste = false;
  let id = null;
  valider('Ajouter une piste', (d) => { id = ajouter(d, kind); });
  if (id) choisir(id);
}

/* crêtes envoyées par le moteur ; elles retombent d'elles-mêmes */
const niveaux = new Map();
const hauteur = (v) => Math.max(0, Math.min(1, (20 * Math.log10(v || 1e-6) + 48) / 48));
Zik.cretes = (v) => { for (const id in v) niveaux.set(id, Math.max(hauteur(v[id]), niveaux.get(id) || 0)); };
setInterval(() => {
  if (document.hidden) return;
  const m = app.engine && app.engine.meter && app.engine.meter();
  if (m && m.peak) niveaux.set('master', Math.max(hauteur(m.peak), niveaux.get('master') || 0));
  for (const b of metres.values()) {
    const x = niveaux.get(b.id) || 0;
    b.metre.style.height = (x * 100).toFixed(1) + '%';
    niveaux.set(b.id, x > 0.01 ? x - 0.04 : 0);
  }
}, 50);

/* ---------- le panneau de la piste choisie ---------- */
const UNITES = {
  db: (v) => (v > 0 ? '+' : '') + String(Math.round(v * 10) / 10).replace('.', ',') + ' dB',
  hz: (v) => (v >= 1000 ? (v / 1000).toFixed(1).replace('.', ',') + ' kHz' : Math.round(v) + ' Hz'),
  hzl: (v) => v.toFixed(2).replace('.', ',') + ' Hz',
  ms: (v) => (v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v)) + ' ms',
  x: (v) => v.toFixed(1).replace('.', ',') + ' : 1',
  pc: PCT
};

function reglage(id, i, k) {
  const e = effetsDe(P(), id)[i], [nom, min, max, def, pas, courbe, unite] = EFFETS[e.type].r[k];
  const ecrire = (v) => (d) => { d.fxchain[id][i].p[k] = v; };
  if (Array.isArray(unite)) {
    const s = el('select', { class: 'select', 'aria-label': nom }, unite.map((t, n) => el('option', { value: n, text: t })));
    s.value = e.p[k];
    s.addEventListener('change', () => valider(nom, ecrire(+s.value)));
    return el('label', { class: 'z-choix' }, nom, s);
  }
  return Zik.knob({ label: nom, min, max, step: pas, def, curve: courbe || 'lin', format: UNITES[unite], value: e.p[k],
    onInput: (v) => essayer(ecrire(v)), onCommit: (v) => { brouillon = null; valider(nom, ecrire(v)); } });
}

/* les gestes sur la chaîne partent de ce qu'on voit (l'effet VST compris) */
function changer(id, label, fn) {
  ajoutEffet = false;
  valider(label, (d) => {
    d.fxchain = d.fxchain || {};
    d.fxchain[id] = chaineVue(d, id).map((e) => clone(e));
    fn(d.fxchain[id], d);
  });
  dessiner();
}

let formeEffets = '';
function dessinerEffets(p, id) {
  const chaine = chaineVue(p, id);
  const forme = JSON.stringify([id, ajoutEffet, chaine, p.vst && p.vst['fx:' + id]]);
  if (forme === formeEffets || effets.contains(document.activeElement) && document.activeElement.matches('select')) return;
  formeEffets = forme;
  /* les réglages se font sur la chaîne enregistrée : l'effet VST non placé y entre au premier geste */
  const decalage = chaine.length - effetsDe(p, id).length;
  const lignes = chaine.map((e, i) => el('div', { class: 'z-effet' },
    el('div', { class: 'row' },
      el('span', { class: 'lbl', text: i + 1 }), el('strong', { text: nomEffet(e, p, id) }), el('span', { class: 'grow' }),
      e.type === 'vst'
        ? bouton('Réglages VST', () => Zik.vst && Zik.vst.ouvrir())
        : bouton(e.on ? 'Actif' : 'Coupé', () => changer(id, 'Effet', (c) => { c[i].on = !c[i].on; }), { class: 'btn' + (e.on ? ' on' : ''), 'aria-pressed': e.on }),
      bouton('↑', () => changer(id, 'Ordre des effets', (c) => { c.splice(i - 1, 0, c.splice(i, 1)[0]); }), { disabled: !i, title: 'Passer avant', 'aria-label': 'Passer avant, ' + nomEffet(e, p, id) }),
      bouton('Ôter', () => changer(id, 'Ôter un effet', (c, d) => { c.splice(i, 1); if (e.type === 'vst' && d.vst) delete d.vst['fx:' + id]; }))),
    e.type === 'vst' || i < decalage ? null : el('div', { class: 'z-reglages' }, EFFETS[e.type].r.map((r, k) => reglage(id, i - decalage, k)))));
  const choix = ajoutEffet ? el('div', { class: 'row' },
    Object.keys(EFFETS).map((t) => bouton(EFFETS[t].nom, () => changer(id, 'Ajouter un effet', (c) => { c.push(nouvelEffet(t)); }))),
    chaine.some((e) => e.type === 'vst') ? null : bouton('Effet VST', () => { changer(id, 'Ajouter un effet VST', (c) => { c.push({ type: 'vst' }); }); if (Zik.vst) Zik.vst.ouvrir(); })) : null;
  effets.replaceChildren(...[
    el('div', { class: 'row' }, el('h3', { text: 'Effets, dans l’ordre' }), el('span', { class: 'grow' }),
      bouton('Ajouter un effet', () => { ajoutEffet = !ajoutEffet; dessiner(); }, { id: 'ajouter-effet', class: 'btn' + (ajoutEffet ? ' on' : ''), 'aria-expanded': ajoutEffet, disabled: chaine.length >= MAX_EFFETS })),
    choix,
    chaine.length ? null : el('p', { class: 'lbl', text: id === 'master' ? 'Le général passe déjà par un compresseur doux et un limiteur.' : 'Aucun effet sur cette piste.' }),
    ...lignes].filter(Boolean));
}

const ENVOIS = [['cut', 'Filtre'], ['drive', 'Drive'], ['rev', 'Réverbe'], ['dly', 'Délai'], ['duck', 'Pompe']];
let formeEnvois = '', boutonsEnvois = [];
function dessinerEnvois(p, id) {
  envois.parentNode.hidden = id === 'master';
  if (id === 'master' || !p.mix[id]) return;
  if (formeEnvois !== id) {
    formeEnvois = id;
    boutonsEnvois = ENVOIS.map(([k, nom]) => {
      const ecrire = (v) => (d) => { d.mix[id][k] = v; };
      return [k, Zik.knob({ label: nom, min: 0, max: 1, step: 0.01, def: k === 'cut' ? 1 : 0, format: PCT, value: p.mix[id][k],
        onInput: (v) => essayer(ecrire(v)), onCommit: (v) => { brouillon = null; valider(nom, ecrire(v)); } })];
    });
    envois.replaceChildren(el('h3', { text: 'Réglages de la piste dans le mélange' }), el('div', { class: 'z-reglages' }, boutonsEnvois.map((x) => x[1])));
  }
  for (const [k, knob] of boutonsEnvois) knob.set(p.mix[id][k]);
}

let formeTete = '';
function dessinerTete(p, id) {
  const piste = pistes(p).find((t) => t.id === id);
  const forme = [id, piste && piste.name, p.vst && p.vst[id] && p.vst[id].nom].join('|');
  if (forme === formeTete || teteP.contains(document.activeElement) && document.activeElement.matches('input')) return;
  formeTete = forme;
  const enfants = [];
  if (piste) {
    const nom = el('input', { type: 'text', class: 'field', maxLength: 24, value: piste.name, 'aria-label': 'Nom de la piste' });
    nom.addEventListener('change', () => { const v = nom.value.trim(); if (v) valider('Nommer une piste', (d) => { d.tracks.find((t) => t.id === id).name = v; }); nom.blur(); dessiner(); });
    enfants.push(el('h2', { text: 'Piste' }), nom, el('span', { class: 'grow' }),
      bouton('Ôter la piste', async () => {
        if (!await app.confirm('Ôter « ' + piste.name + ' », ses notes et ses effets ? Annuler permet de la retrouver.', 'Ôter')) return;
        valider('Ôter une piste', (d) => oter(d, id));
        choisir('lead');
      }));
  } else {
    titrePiste.textContent = id === 'master' ? 'Général' : 'Piste : ' + nomDe(id);
    enfants.push(titrePiste);
  }
  if (estMelodie(id) && Zik.vst) enfants.push(bouton(p.vst && p.vst[id] ? 'Instrument VST' : 'Jouer avec un VST', () => Zik.vst.ouvrir()));
  teteP.replaceChildren(...enfants);
}

/* ---------- tout redessiner ---------- */
function dessiner() {
  const p = P();
  if (estMelodie(choisie) && choisie !== app.ui.track) choisie = app.ui.track;
  if (choisie !== 'master' && !toutes().includes(choisie)) choisie = app.ui.track;
  const id = choisie;
  grille.hidden = !(id === 'drums' || id === 'master' || id === 'slices');
  notes.hidden = !estMelodie(id);
  son.hidden = !estMelodie(id);
  blocGeneral.hidden = id !== 'master';
  messageP.textContent = id === 'slices' ? 'Les tranches se posent et se jouent dans l’onglet Découpe.'
    : p.vst && p.vst[id] ? 'Le VST ' + p.vst[id].nom + ' remplace le son Zik de cette piste.' : '';
  messageP.hidden = !messageP.textContent;
  dessinerTete(p, id);
  dessinerConsole(p);
  dessinerEffets(p, id);
  dessinerEnvois(p, id);
}

app.history.on(() => { brouillon = null; dessiner(); });
/* vues Rythme et Mélodie : la grille montrée est celle de la piste choisie */
new MutationObserver(() => {
  const v = vue.dataset.gv;
  if (v === 'rythme' && choisie !== 'drums') choisir('drums');
  else if (v === 'melodie' && !estMelodie(choisie)) choisir(app.ui.track);
}).observe(vue, { attributes: true, attributeFilter: ['data-gv'] });
/* les noms des kits et des instruments arrivent après le premier dessin ; les VST aussi changent l'écran */
setTimeout(dessiner, 600);
if (app.engine) app.engine.loadManifest().then((m) => { manifeste = m; dessiner(); });
setInterval(() => {
  if (app.ui.tab === 'groovebox' && estMelodie(choisie) && choisie !== app.ui.track) dessiner();
}, 250);
dessiner();

Zik.ecran = { choisir, dessiner, get choisie() { return choisie; } };
})();
