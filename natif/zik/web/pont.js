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
    const f = await app.files.project();
    if (f.left.length) app.toast('Trop gros pour le fichier : ' + f.left.join(', ') + '. Exportez-les en paquet depuis l’onglet Sons.');
    envoyer({ t: 'enregistrer', sous: !!sous, nom: app.files.name(), texte: await f.blob.text() });
  } catch (e) { app.toast((e && e.message) || 'Enregistrement impossible.'); }
  finally { enCours = false; }
}

Zik.pont = {
  async recu(m) {
    if (m.t === 'ouvert') {
      try {
        await app.files.open(m.texte);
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

/* page neuve (ou rechargée après une restauration) : aucun fichier n'est considéré comme ouvert */
envoyer({ t: 'oublier' });
})();
