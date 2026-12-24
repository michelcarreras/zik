/* Programme Windows : choisir des VST, garder leurs réglages dans le morceau, les redonner au moteur.
   Jamais chargé par le site. Le morceau retient { uid, nom, etat } par place ; les réglages eux-mêmes
   (parfois des centaines de Ko) sont rangés à part sous leur empreinte, et joints au fichier enregistré. */
(() => {
'use strict';
const Zik = window.Zik, app = Zik && Zik.app;
if (!app || !window.ipc) return;

/* les places : un instrument par piste mélodique, un effet par piste et un pour le général */
const places = () => {
  const plus = (app.history.get().tracks || []).map((t) => [t.id, t.name]);
  const melodiques = [['bass', 'Basse'], ['chords', 'Accords'], ['lead', 'Mélodie'], ...plus];
  return [...melodiques.map(([id, nom]) => [id, nom, true]),
    ...[['drums', 'Batterie'], ...melodiques, ['slices', 'Tranches'], ['master', 'Tout le morceau']].map(([id, nom]) => ['fx:' + id, nom, false])];
};

/* ---------- les réglages, hors du morceau ---------- */
const memoire = new Map();
let base = null;
const ouvrirBase = () => base || (base = new Promise((ok, ko) => {
  const r = indexedDB.open('zik-vst', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('etats');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ko(r.error);
}));
const dans = async (mode, faire) => {
  const b = await ouvrirBase();
  return new Promise((ok, ko) => {
    const t = b.transaction('etats', mode), r = faire(t.objectStore('etats'));
    t.oncomplete = () => ok(r.result);
    t.onerror = () => ko(t.error);
  });
};
async function ranger(b64) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(b64));
  const cle = Array.from(new Uint8Array(h), (x) => x.toString(16).padStart(2, '0')).join('');
  memoire.set(cle, b64);
  await dans('readwrite', (s) => s.put(b64, cle)).catch(() => app.toast('Réglages du VST non gardés : stockage plein ?'));
  return cle;
}
const relire = async (cle) => (!cle ? null : memoire.get(cle) || (await dans('readonly', (s) => s.get(cle)).catch(() => null)) || null);

/* ---------- ce qu'on sait du moteur ---------- */
let envoyer = () => {}, liste = null, dossiers = [], refuses = [], risque = null, tempo = 0;
let envoye = {}, statut = {}, suspendu = false, numero = 0;
const attentes = new Map();
const coupes = new Set();
try { for (const u of JSON.parse(localStorage.getItem('zik.vst.coupes') || '[]')) coupes.add(String(u)); } catch (e) { /* rien */ }
const noterCoupes = () => localStorage.setItem('zik.vst.coupes', JSON.stringify(Array.from(coupes)));

const voulu = () => app.history.get().vst || {};
const pret = (place) => {
  const v = voulu()[place], s = statut[place];
  return !!(v && s && s.ok && s.uid === v.uid);
};
const prets = () => places().map((p) => p[0]).filter(pret).join();

/* le graphe change de forme quand un VST arrive ou part : on le reconstruit */
let forme = '', reconstruction = null;
function reconstruire() {
  if (prets() === forme) return;
  forme = prets();
  clearTimeout(reconstruction);
  reconstruction = setTimeout(() => { if (app.engine && app.engine.ctx) app.resetAudio(); }, 100);
}

function synchroniser() {
  const v = voulu();
  // les places d'une piste ôtée sont vidées elles aussi
  for (const place of new Set(places().map((p) => p[0]).concat(Object.keys(envoye)))) {
    const x = !suspendu && v[place] && !coupes.has(v[place].uid) ? v[place] : null;
    const cle = x ? x.uid + ' ' + (x.etat || '') : '';
    if (cle === (envoye[place] || '')) continue;
    envoye[place] = cle;
    if (!x) { delete statut[place]; envoyer({ t: 'vst', slot: place, uid: null }); continue; }
    if (statut[place] && statut[place].uid !== x.uid) delete statut[place];
    relire(x.etat).then((etat) => { if (envoye[place] === cle) envoyer({ t: 'vst', slot: place, uid: x.uid, etat }); });
  }
  const bpm = app.history.get().bpm;
  if (bpm !== tempo) { tempo = bpm; envoyer({ t: 'tempo', bpm }); }
  reconstruire();
}

/* les réglages que le moteur renvoie (fenêtre fermée, toutes les 10 s, avant d'enregistrer) */
async function etatRecu(m) {
  if (m.etat) {
    const cle = await ranger(m.etat), x = voulu()[m.slot];
    if (x && x.uid === m.uid && x.etat !== cle) {
      envoye[m.slot] = x.uid + ' ' + cle;        // le moteur les a déjà
      app.history.commit('Réglages du VST', (d) => { d.vst[m.slot].etat = cle; }, { raw: true });
    }
  }
  const fini = attentes.get(m.n);
  if (fini) { attentes.delete(m.n); fini(); }
}
/* avant d'enregistrer : redemander à chaque VST, sans attendre un moteur qui ne répond pas */
const collecter = () => Promise.all(places().map(([place]) => place).filter(pret).map((place) => new Promise((ok) => {
  const n = ++numero;
  attentes.set(n, ok);
  setTimeout(() => { attentes.delete(n); ok(); }, 4000);
  envoyer({ t: 'vst_etat', slot: place, n });
})));

/* ---------- le fichier du morceau ---------- */
const valide = (e) => typeof e === 'string' && e.length < 32e6 && /^[A-Za-z0-9+/]+={0,2}$/.test(e);
async function joindre(texte) {
  const d = JSON.parse(texte), etats = {};
  for (const x of Object.values(d.vst || {})) {
    const e = await relire(x.etat);
    if (e) etats[x.etat] = e;
  }
  if (Object.keys(etats).length) d.vstEtats = etats;
  return JSON.stringify(d);
}
async function detacher(texte) {
  let d;
  try { d = JSON.parse(texte); } catch (e) { return texte; }
  if (!d || typeof d !== 'object' || !d.vstEtats) return texte;
  for (const e of Object.values(d.vstEtats).slice(0, 80)) {
    if (valide(e)) await ranger(e);
  }
  delete d.vstEtats;
  return JSON.stringify(d);
}

/* ---------- « Tout sauvegarder » et « Tout restaurer » : les réglages des VST voyagent avec ---------- */
if (Zik.backup) {
  Zik.backup.ext.sauvegarder = async (morceaux, ajouterFichier, manque) => {
    await collecter();
    const cles = new Set();
    for (const m of morceaux) for (const x of Object.values((m && m.vst) || {})) if (x.etat) cles.add(x.etat);
    // le travail en cours a pu changer en redemandant les réglages
    for (const x of Object.values(voulu())) if (x.etat) cles.add(x.etat);
    for (const cle of cles) {
      const e = await relire(cle);
      if (e) ajouterFichier('vst/' + cle, new TextEncoder().encode(e));
      else manque.push('Réglages d’un VST : introuvables, absents du fichier.');
    }
  };
  Zik.backup.ext.restaurer = async (info) => {
    const rates = [];
    let n = 0, total = 0;
    for (const [nom, entree] of info.entries) {
      if (!nom.startsWith(info.root + 'vst/') || ++n > 2000 || (total += entree.size) > 512e6) continue;
      try {
        const e = new TextDecoder().decode(await info.read(entree, 32e6));
        if (!valide(e)) throw new Error('illisibles');
        await ranger(e);     // rangés sous leur propre empreinte : un fichier trafiqué ne remplace rien
      } catch (x) { rates.push('Réglages d’un VST : illisibles dans le fichier.'); }
    }
    return rates;
  };
}

/* ---------- la fenêtre « VST » ---------- */
const el = (nom, props, ...enfants) => {
  const e = Object.assign(document.createElement(nom), props);
  e.append(...enfants.filter(Boolean));
  return e;
};
let boite = null, corps = null, dessin = '';

function etatDe(place) {
  const x = voulu()[place], s = statut[place];
  if (!x) return '';
  if (coupes.has(x.uid)) return 'Coupé après un plantage : le son Zik joue à la place.';
  if (suspendu) return 'VST mis de côté après un plantage du moteur.';
  if (s && s.uid === x.uid && !s.ok) return 'Ne se charge pas (' + s.message + ') : le son Zik joue à la place.';
  if (!pret(place)) return 'Chargement…';
  const ms = Math.round((s.latence || 0) / 48);
  return ms > 2 ? 'Chargé. Son retard d’environ ' + ms + ' ms est compensé à la lecture et à l’export ; au clavier, il reste.' : 'Chargé.';
}

function ligne(place, nom, instrument) {
  const x = voulu()[place];
  const choix = el('select', { id: 'vst-' + place.replace(':', '-') });
  choix.append(el('option', { value: '', textContent: instrument ? 'Son Zik' : 'Aucun effet' }));
  for (const f of liste || []) if (f.instrument === instrument) choix.append(el('option', { value: f.uid, textContent: f.nom + ' (' + f.editeur + ')' }));
  if (x && !(liste || []).some((f) => f.uid === x.uid)) choix.append(el('option', { value: x.uid, textContent: x.nom + (liste ? ' (absent)' : '') }));
  choix.value = x ? x.uid : '';
  choix.addEventListener('change', () => {
    const f = (liste || []).find((g) => g.uid === choix.value);
    if (f) { coupes.delete(f.uid); noterCoupes(); suspendu = false; }
    app.history.commit('Choisir un VST', (d) => {
      d.vst = Object.assign({}, d.vst);
      if (f) d.vst[place] = { uid: f.uid, nom: f.nom };
      else delete d.vst[place];
    }, { raw: true });
    synchroniser();
    peindre();
  });
  let bouton = null;
  if (x && (coupes.has(x.uid) || suspendu)) {
    bouton = el('button', { type: 'button', className: 'btn', textContent: 'Réessayer' });
    bouton.onclick = () => { coupes.delete(x.uid); noterCoupes(); suspendu = false; envoye = {}; synchroniser(); peindre(); };
  } else if (pret(place) && statut[place].fenetre) {
    bouton = el('button', { type: 'button', className: 'btn', textContent: 'Ouvrir sa fenêtre' });
    bouton.onclick = () => envoyer({ t: 'vst_fenetre', slot: place });
  }
  const message = etatDe(place);
  return el('div', { className: 'vst-ligne' },
    el('label', { htmlFor: choix.id, textContent: nom }), choix, bouton || el('span', {}),
    message ? el('p', { className: 'vst-etat', textContent: message }) : null);
}

function peindre() {
  if (!boite || !boite.open) return;
  const sig = JSON.stringify([voulu(), app.history.get().tracks, statut, liste && liste.length, refuses, suspendu, Array.from(coupes)]);
  if (sig === dessin) return;
  dessin = sig;
  const toutes = places();
  const chercher = el('button', { type: 'button', className: 'btn', textContent: 'Chercher à nouveau' });
  chercher.onclick = () => { liste = null; dessin = ''; envoyer({ t: 'vst_liste', relire: true }); peindre(); };
  corps.replaceChildren(...[
    el('p', { textContent: 'Un VST est un instrument ou un effet installé sur l’ordinateur, comme Vital ou Surge XT. Choisissez-en un dans une liste : il remplace le son Zik de la piste, ou traite ce son. Ses boutons sont dans sa propre fenêtre.' }),
    !liste ? el('p', { textContent: 'Recherche des VST sur cet ordinateur…' }) :
      !liste.length ? el('p', { textContent: 'Aucun VST trouvé pour l’instant.' }) : null,
    el('h3', { textContent: 'Instruments' }), ...toutes.filter((p) => p[2]).map((p) => ligne(...p)),
    el('h3', { textContent: 'Effets' }), ...toutes.filter((p) => !p[2]).map((p) => ligne(...p)),
    el('p', { className: 'lbl', textContent: 'Zik cherche la version « VST3 » dans ces dossiers, là où les installateurs la mettent d’eux-mêmes : ' + (dossiers.join(' et ') || '…') + '.' }),
    refuses.length ? el('p', { className: 'lbl', textContent: 'Illisibles, laissés de côté : ' + refuses.join(', ') + '.' }) : null,
    el('p', { className: 'lbl', textContent: 'Les patchs du synthé, Strudel et la Découpe gardent leur son habituel, sans VST tant qu’ils jouent.' }),
    chercher].filter(Boolean));
}

function ouvrir() {
  if (!boite) {
    const fermer = el('button', { type: 'button', className: 'btn', textContent: 'Fermer' });
    corps = el('div', { className: 'dlg-body' });
    boite = el('dialog', { id: 'vst-dlg' }, el('div', { className: 'dlg-head' }, el('h2', { textContent: 'VST' }), fermer), corps);
    boite.setAttribute('aria-label', 'VST');
    fermer.onclick = () => boite.close();
    document.head.append(el('style', { textContent: '#vst-dlg .vst-ligne{display:grid;grid-template-columns:9rem 1fr 11rem;gap:4px 10px;align-items:center;margin:6px 0}#vst-dlg .vst-etat{grid-column:2/4;margin:0;font-size:.85em;opacity:.75}#vst-dlg{width:min(720px,94vw)}' }));
    document.body.append(boite);
  }
  dessin = '';
  boite.showModal();
  if (!liste) envoyer({ t: 'vst_liste' });
  peindre();
}

const bouton = el('button', { id: 'vst', type: 'button', className: 'btn', textContent: 'VST', title: 'Instruments et effets VST installés sur l’ordinateur' });
bouton.onclick = ouvrir;
document.querySelector('#top .top-end').insertBefore(bouton, document.querySelector('#undo'));

Zik.vst = {
  pret, collecter, joindre, detacher, ouvrir,
  latence: (place) => (statut[place] && statut[place].latence) || 0,
  actifs: () => !!prets(),
  brancher(f) { envoyer = f; },
  tourner() { synchroniser(); peindre(); },
  recu(m) {
    if (m.t === 'vst_liste') { liste = m.liste; dossiers = m.dossiers; refuses = m.refuses; }
    else if (m.t === 'vst_ok') statut[m.slot] = { ok: true, uid: m.uid, fenetre: m.fenetre, latence: m.latence };
    else if (m.t === 'vst_ko') {
      statut[m.slot] = { ok: false, uid: m.uid, message: m.message };
      app.toast('Ce VST ne se charge pas (' + m.message + '). Le son Zik joue à la place.');
    } else if (m.t === 'vst_etat') etatRecu(m);
    else if (m.t === 'vst_erreur') app.toast(m.message);
    else if (m.t === 'risque') risque = m.uid;
    else return false;
    reconstruire();
    peindre();
    return true;
  },
  /* le moteur est mort : le coupable connu est coupé, sinon tous les VST sont mis de côté */
  mort() {
    let message = '';
    if (risque) {
      coupes.add(risque); noterCoupes();
      message = 'Un VST a fait planter le son : il est coupé.';
    } else if (Object.values(statut).some((s) => s.ok)) {
      suspendu = true;
      message = 'Le son a planté. Les VST sont mis de côté : bouton « VST » pour les relancer.';
    }
    risque = null; envoye = {}; statut = {}; forme = ''; tempo = 0;
    return message;
  }
};
})();
