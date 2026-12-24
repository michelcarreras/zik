/* Lien entre la page et la fenêtre du programme de bureau. Jamais chargé par le site.
   La fenêtre lit et écrit les fichiers ; la page leur donne leur contenu. */
(() => {
'use strict';
const Zik = window.Zik, app = Zik && Zik.app;
if (!app || !window.ipc) return;
const envoyer = (m) => window.ipc.postMessage(JSON.stringify(m));
/* actions qui mettent un autre morceau à l'écran : le fichier ouvert n'est plus le bon */
const AUTRE_MORCEAU = ['Importer un projet', 'Ouvrir un projet', 'Nouveau projet', 'Ouvrir un lien', 'Charger l’autre version', 'Ouvrir un fichier'];
app.history.on((p, info) => { if (AUTRE_MORCEAU.includes(info.label)) envoyer({ t: 'oublier' }); });

const ouvrir = () => envoyer({ t: 'ouvrir' });
let enCours = false;
async function enregistrer(sous) {
  if (enCours) return;
  enCours = true;
  try {
    if (Zik.vst) await Zik.vst.collecter();
    const f = await app.files.project();
    if (f.left.length) app.toast('Trop gros pour le fichier : ' + f.left.join(', ') + '. Exportez-les en paquet depuis l’onglet Sons.');
    envoyer({ t: 'enregistrer', sous: !!sous, nom: app.files.name(), texte: await Zik.vst.joindre(await f.blob.text()) });
  } catch (e) { app.toast((e && e.message) || 'Enregistrement impossible.'); }
  finally { enCours = false; }
}

Zik.pont = {
  async recu(m) {
    if (m.t === 'ouvert') {
      try {
        await app.files.open(await Zik.vst.detacher(m.texte));
        envoyer({ t: 'adopter' });
        app.toast('« ' + m.nom + ' » ouvert.');
      } catch (e) { app.toast((e && e.message) || 'Ce fichier n’est pas un projet Zik byMdS.'); }
    } else if (m.t === 'enregistre' || m.t === 'exporte') app.toast('« ' + m.nom + ' » enregistré.');
    else if (m.t === 'erreur') app.toast(m.message);
  }
};

/* Les exports de la page (un lien de téléchargement) passent par « Enregistrer sous ». */
function base64(blob) {
  return new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => ko(r.error);
    r.readAsDataURL(blob);
  });
}
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[download]');
  if (!a || !a.href.startsWith('blob:')) return;
  e.preventDefault();
  const nom = a.download;
  fetch(a.href).then((r) => r.blob()).then(base64)
    .then((b64) => envoyer({ t: 'exporter', nom, b64 }))
    .catch(() => app.toast('Enregistrement impossible.'));
}, true);

const fin = document.querySelector('#top .top-end');
const bouton = (id, texte, titre, faire) => {
  const b = document.createElement('button');
  b.id = id; b.type = 'button'; b.className = 'btn'; b.textContent = texte; b.title = titre;
  b.addEventListener('click', faire);
  return b;
};
fin.insertBefore(bouton('ouvrir', 'Ouvrir', 'Ouvrir un morceau enregistré sur l’ordinateur (Ctrl+O)', ouvrir), document.querySelector('#undo'));
fin.insertBefore(bouton('enregistrer', 'Enregistrer', 'Enregistrer sur l’ordinateur (Ctrl+S ; avec Maj : sous un autre nom)', () => enregistrer(false)), document.querySelector('#undo'));

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (!(e.ctrlKey || e.metaKey) || e.altKey || (k !== 's' && k !== 'o')) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat || document.querySelector('dialog[open]')) return;
  if (k === 'o') ouvrir(); else enregistrer(e.shiftKey);
}, true);

/* ---------- Le son et les claviers : le moteur Rust, à côté de la page ----------
   La page garde son séquenceur et son mélange (engine.js) ; natif.js lui fait croire à un
   navigateur. Sans réponse du moteur, le son du navigateur reste en place. */
(() => {
  const natifVers = (m) => window.ipc.postMessage('S' + JSON.stringify(m));
  let natif = null, pret = false, strudel = false, enBascule = false, pertes = [];
  const dejaLu = Zik.perf && Zik.perf.light;
  if (dejaLu) Zik.perf.light = () => !Zik.natif && dejaLu();   // le mode Léger ne concerne que le navigateur

  /* le synthé modulaire et Strudel gardent le son du navigateur (voir le plan) */
  const besoinNavigateur = () => {
    const p = app.history.get();
    return strudel || app.ui.tab === 'synthe' || Zik.state.live.some((t) => !Zik.vst.pret(t) && String(p.sound[t]).startsWith('mod:'));
  };
  async function choisir(force) {
    if (!pret || enBascule) return;
    const navigateur = besoinNavigateur();
    Zik.natif = navigateur ? null : natif;
    const ctx = app.engine && app.engine.ctx;
    if (!ctx || !!ctx.createWorklet === !navigateur) return;
    if (!navigateur && app.engine.playing && !force) return;    // on revient au moteur à l'arrêt seulement
    enBascule = true;
    try { await app.resetAudio(); } finally { enBascule = false; }
  }

  /* un seul redémarrage du son à la fois : deux ensemble fermeraient deux fois le même contexte */
  const redemarrer = app.resetAudio;
  let suite = Promise.resolve();
  app.resetAudio = () => (suite = suite.then(redemarrer).then(() => app.ensureAudio()).catch((e) => console.warn(e)));

  /* claviers : une imitation de Web MIDI, alimentée par le moteur */
  const acces = { inputs: new Map(), outputs: new Map(), onstatechange: null };
  const claviers = (ports) => {
    const la = new Set(ports.map((p) => p.id));
    for (const id of Array.from(acces.inputs.keys())) if (!la.has(id)) acces.inputs.delete(id);
    for (const p of ports) if (!acces.inputs.has(p.id)) acces.inputs.set(p.id, { id: p.id, name: p.nom, manufacturer: '', state: 'connected', onmidimessage: null });
    if (acces.onstatechange) acces.onstatechange({});
  };
  function touche(m) {
    const port = acces.inputs.get(m.id), e = app.engine, ctx = e && e.ctx;
    if (m.joue != null && ctx && e.graph) {
      const piste = e.graph.melodic.find((t) => e.graph.synth[t] && e.graph.synth[t].id === m.joue);
      const cle = piste + ':' + m.d[1];
      ctx.dejaJouees.add(cle);
      /* la page n'a finalement pas pris la note (dialogue ouvert…) : on ne la laisse pas tenue */
      setTimeout(() => {
        if (ctx.dejaJouees.delete(cle) && e.graph) e.graph.synth[piste].port.postMessage({ type: 'events', events: [{ type: 'off', t: 0, key: m.d[1] }] });
      }, 500);
    }
    if (port && port.onmidimessage) port.onmidimessage({ data: new Uint8Array(m.d) });
  }
  let envoyees = '';
  function routes() {
    const e = app.engine, g = e && e.graph, actif = Zik.natif && g && e.ctx.createWorklet && Zik.midi && !document.querySelector('dialog[open]');
    const liste = !actif ? [] : Zik.midi.routes().map((r) => {
      const piste = app.midiSynth(0, r.want);
      if (!piste || !g.synth[piste]) return null;
      const canaux = app.midiSynth(9, r.want) === piste ? r.canaux : r.canaux.concat(9);
      return { id: r.id, noeud: g.synth[piste].id, canaux, pads: r.pads };
    }).filter(Boolean);
    const texte = JSON.stringify(liste);
    if (texte !== envoyees) { envoyees = texte; natifVers({ t: 'routes', routes: liste }); }
  }

  /* le moteur est tombé ou s'est figé : la fenêtre l'a relancé, on reprend avec un contexte neuf */
  async function relancer(relance) {
    pret = false; Zik.natif = null; envoyees = '';
    const message = Zik.vst.mort() || 'Le moteur de son a redémarré.';
    app.toast(relance ? message : 'Le moteur de son ne répond plus : retour au son de la fenêtre.');
    if (app.engine && app.engine.ctx) await app.resetAudio();
    if (!relance) return;
    natif = Zik.natifCreer(natifVers, { frequence: 48000 });
    natifVers({ t: 'contexte', n: 0 });
  }

  /* avec des VST, l'export WAV est calculé par le moteur, seul à pouvoir les faire sonner */
  let retour = null;
  const rendre = Zik.Engine.prototype.render;
  Zik.Engine.prototype.render = async function (projet, o) {
    if (!(Zik.natif && (Zik.vst.actifs() || Zik.pistes.aDesEffets(projet))) || (o && o.context)) return rendre.call(this, projet, o);
    clearTimeout(retour);
    await Zik.vst.collecter();
    /* le rendu aligne ses pistes sur le retard de la saturation du contexte qu'on lui donne */
    const contexte = Object.assign((l, sr) => Zik.natif.horsLigne(l, sr), { shaperLatency: natif.etat.retard });
    try { return await rendre.call(this, projet, Object.assign({}, o, { context: contexte })); }
    catch (e) { console.warn('export par le moteur : ' + ((e && e.stack) || e)); throw e; }
    finally { retour = setTimeout(() => app.resetAudio(), 800); }     // le son en direct reprend
  };

  Zik.pont.son = (m) => {
    if (m.t === 'mort') return relancer(m.relance);
    if (m.t === 'vie') { Zik.pont.rates = (Zik.pont.rates || 0) + (m.rates || 0); return; }
    if (Zik.vst.recu(m)) return;
    if (m.t === 'midi') return touche(m);
    if (m.t === 'echo') { if (Zik.pont.echo) Zik.pont.echo(m.n); return; }
    if (m.t === 'claviers') return claviers(m.ports);
    if (m.t === 'sortie') return app.toast('Le son sort maintenant sur ' + m.nom + '.');
    if (m.t === 'perdu' || (m.t === 'panne' && !(natif.courant && natif.courant.horsLigne))) {
      /* trois pertes en une minute : la carte son ne veut pas de nous, on laisse la main à la fenêtre */
      pertes = pertes.filter((t) => t > Date.now() - 60000).concat(Date.now());
      if (m.t === 'perdu' && pertes.length >= 3) m = { t: 'panne' };
      if (m.t !== 'perdu') { pret = false; Zik.natif = null; }
      app.toast(m.t === 'perdu' ? 'Sortie son perdue : le son redémarre. Relancez la lecture.' : 'Le moteur de son ne répond plus : retour au son de la fenêtre.');
      if (app.engine && app.engine.ctx) app.resetAudio();
      return;
    }
    if (natif) natif.recu(m);
    if (m.t === 'pret' && !pret && m.frequence) {
      pret = true;
      Object.assign(natif.etat, { frequence: m.frequence, attente: m.attente, retard: m.retard });
      navigator.requestMIDIAccess = () => Promise.resolve(acces);
      natifVers({ t: 'midi' });
      if (Zik.midi) Zik.midi.request();
      choisir(true);
    }
  };

  /* une piste ajoutée ou ôtée change le mélange : on le reconstruit, et la lecture reprend */
  app.history.on((p) => {
    const g = app.engine && app.engine.graph;
    const voulu = (p.tracks || []).map((t) => t.id + t.kind).join();
    if (!g || voulu === g.extra.map((t) => t.id + (t.role === 'chords' ? 'accords' : 'melodie')).join()) return;
    const jouait = app.engine.playing;
    app.resetAudio().then(() => { if (jouait && !app.engine.playing) app.play(); });
  });

  Zik.vst.brancher(natifVers);
  natif = Zik.natifCreer(natifVers, { frequence: 48000 });
  natifVers({ t: 'contexte', n: 0 });  // le moteur démarre-t-il ? Sa réponse donne la fréquence de la carte son.
  app.history.on(() => choisir(false));
  setInterval(() => { choisir(false); routes(); if (pret) Zik.vst.tourner(); }, 150);
  if (Zik.strudel) {
    const jouer = Zik.strudel.play, taire = Zik.strudel.stop;
    Zik.strudel.play = async (p) => { strudel = true; await choisir(true); return jouer(p); };
    Zik.strudel.stop = () => { strudel = false; return taire(); };
  }
})();

/* page neuve (ou rechargée après une restauration) : aucun fichier n'est considéré comme ouvert */
envoyer({ t: 'oublier' });
})();
