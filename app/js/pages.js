/* Zik.pages : mentions légales et formulaire de contact, en fenêtres dans l'appli (la copie claude.ai n'a qu'une page).
   Le formulaire parle à contact.php (deploy/), présent seulement sur l'hébergement du site. */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});
  const SITE = 'https://zik.tarkalys.com';
  let u = null;
  const draft = { nom: '', email: '', message: '' };   // gardé si la fenêtre se ferme avant l'envoi

  const link = (href, text) => u.h('a', { href, target: '_blank', rel: 'noopener noreferrer', text });
  const part = (title, ...kids) => u.h('section', null, u.h('h3', { text: title }), ...kids);
  const p = (...kids) => u.h('p', null, ...kids);

  function mentions() {
    u.dialog('Mentions légales', (body, d) => body.append(
      part('Qui publie ce site',
        p('Zik byMdS (zik.tarkalys.com) est un site personnel, sans but commercial.'),
        p('Éditeur et directeur de la publication : Michel Carreras.'),
        p('Pour me joindre : ', u.h('button', { type: 'button', class: 'link', id: 'legal-contact', text: 'le formulaire de contact', onclick: () => { d.close(); contact(); } }), '.')),
      part('Hébergeur',
        p('OVH SAS (OVHcloud), 2 rue Kellermann, 59100 Roubaix, France.'),
        p('Téléphone : 1007. Site : ', link('https://www.ovhcloud.com', 'ovhcloud.com'), '.'),
        p('Si vous utilisez la copie publiée sur claude.ai, elle est hébergée par Anthropic, avec ses propres règles.')),
      part('Vos données',
        p('Vos morceaux, vos sons et vos réglages restent dans le stockage de votre navigateur, sur votre ordinateur. Je n’y ai pas accès. Le micro et le clavier MIDI ne servent que si vous l’autorisez, et ce qu’ils captent reste chez vous.'),
        p('Un lien de partage contient le morceau après le signe # : ce contenu ne passe pas par le serveur. Seules les personnes à qui vous donnez le lien, et les services par lesquels vous l’envoyez, peuvent le lire.'),
        p('Pas de compte, pas de publicité, aucun cookie pour les visiteurs.'),
        p('Comme tout hébergeur, OVH tient des journaux de connexion (adresse IP, date, page demandée, navigateur) pour faire fonctionner et protéger le site.')),
      visits(),
      part('Le formulaire de contact',
        p('Votre nom, votre adresse e-mail et votre message me sont envoyés par e-mail. Ils me servent seulement à vous lire et à vous répondre, parce que vous me le demandez. Je suis le seul destinataire ; ils passent par le serveur d’OVH et par mon service de courrier. Je les garde le temps de notre échange, et au plus un an après le dernier message.'),
        p('Pour freiner les abus, le serveur note pendant 24 heures une empreinte chiffrée de votre adresse IP, jamais l’adresse elle-même. Elle est effacée lors d’un envoi suivant.'),
        p('Vous pouvez me demander à voir, corriger ou effacer ces informations, à en limiter l’usage ou vous y opposer : passez par le formulaire. Si ma réponse ne vous convient pas, vous pouvez saisir la CNIL (', link('https://www.cnil.fr', 'cnil.fr'), ').')),
      part('Licence',
        p('Le code de Zik est libre (AGPL 3.0). La musique que vous faites avec vous appartient.'))));
  }

  /* Mesure des visites : ce qui est compté, et l'opposition, réversible ici à tout moment. */
  function visits() {
    const box = u.h('div', { id: 'legal-mesure' });
    const el = part('La mesure des visites',
      p('Sur zik.tarkalys.com, je compte les visites et le temps passé (onglet visible ou son en cours), pour savoir si le site sert et combien de temps. Il n’en reste que des totaux par jour : nombre de visites et temps passé, sans adresse IP ni rien qui vous désigne. Ces statistiques anonymes ne sont croisées avec rien d’autre et ne servent qu’à moi ; le fondement est mon intérêt légitime à connaître la fréquentation du site.'),
      p('Pendant la visite, votre navigateur envoie un signal toutes les trente secondes avec un numéro tiré au hasard, gardé en mémoire seulement, sans cookie. Le serveur en note une empreinte, avec le jour, la durée en cours et l’heure du dernier signal ; il les oublie après trente minutes de silence (au passage suivant sur le serveur).'),
      p('Pour freiner les abus, le serveur compte aussi les nouvelles visites par jour avec une empreinte chiffrée de votre adresse IP, jamais l’adresse elle-même, dans un fichier à part, sans lien avec les totaux. Ce compteur est effacé un autre jour, au passage suivant sur le serveur.'),
      p('Les totaux sont gardés 25 mois au plus, chez OVH. Je suis le seul à les consulter et je peux les exporter en tableau.'),
      p('Vous pouvez vous y opposer avec le bouton ci-dessous : votre navigateur retient ce choix et n’envoie plus rien. Ce qui est déjà dans les totaux y reste, anonyme. Les signaux « Global Privacy Control » et « Do Not Track » sont aussi respectés. Pour toute question, passez par le formulaire de contact ; vous pouvez saisir la CNIL (', link('https://www.cnil.fr', 'cnil.fr'), ').'),
      box);
    const show = ok => {
      if (!ok) return box.replaceChildren(p('La mesure n’est pas active sur cette copie de Zik.'));
      const state = Zik.mesure.state();
      const text = state === 'signal' ? 'Votre navigateur demande à ne pas être suivi : vos visites ne sont pas comptées.'
        : state === 'non' ? 'Vos visites ne sont pas comptées.' : 'Vos visites sont comptées.';
      box.replaceChildren(u.h('p', { role: 'status', text }));
      if (state === 'signal') return;
      const off = state === 'non';
      box.append(u.h('div', { class: 'row' }, u.h('button', {
        type: 'button', class: 'btn', id: off ? 'mesure-oui' : 'mesure-non',
        text: off ? 'Compter de nouveau mes visites' : 'Ne pas compter mes visites',
        onclick: () => { Zik.mesure.set(off); show(true); box.querySelector('button').focus(); }
      })));
    };
    if (Zik.mesure) Zik.mesure.available().then(show);
    return el;
  }

  /* Réponse du script, ou null si ce n'est pas lui qui répond (hôte sans PHP, réseau coupé). */
  async function post(fields) {
    try {
      const r = await fetch('contact.php', { method: 'POST', body: new URLSearchParams(fields), credentials: 'omit' });
      const j = await r.json();
      return j && j.zik === 'contact' ? j : null;
    } catch (e) { return null; }
  }

  function elsewhere(box) {
    if (location.origin === SITE) {
      box.replaceChildren(p('Le formulaire ne répond pas pour le moment. Réessayez un peu plus tard.'));
    } else {
      box.replaceChildren(p('Le formulaire ne fonctionne pas depuis cette copie de Zik. Écrivez-moi depuis le site : ', link(SITE, 'zik.tarkalys.com'), ', lien « Contact » en bas à gauche.'));
    }
  }

  function contact() {
    u.dialog('Contact', body => {
      const box = u.h('div', { id: 'contactbox' }, p('Un instant…'));
      body.append(box);
      /* la page hébergée sur claude.ai n'a pas de PHP : inutile d'essayer */
      if (window.claude && window.claude.use) return elsewhere(box);
      post({ action: 'ouvrir' }).then(r => {
        if (!r) return elsewhere(box);
        if (!r.ok) return box.replaceChildren(p(r.message));
        form(box, r.jeton);
      });
    });
  }

  function form(box, jeton) {
    const { h } = u;
    const field = (id, label, attrs, tag) => {
      const el = h(tag || 'input', Object.assign({ class: 'field', id: 'ct-' + id, name: id, required: true }, attrs));
      el.value = draft[id] || '';
      el.addEventListener('input', () => { draft[id] = el.value; });
      return [el, h('label', null, h('span', { class: 'lbl', text: label }), el)];
    };
    const [nom, l1] = field('nom', 'Votre nom', { type: 'text', maxlength: 80, autocomplete: 'name' });
    const [email, l2] = field('email', 'Votre adresse e-mail', { type: 'email', maxlength: 254, autocomplete: 'email' });
    const [message, l3] = field('message', 'Votre message', { maxlength: 5000 }, 'textarea');
    const trap = h('input', { type: 'text', name: 'site_web', tabindex: '-1', autocomplete: 'off' });
    const msg = h('p', { id: 'ct-msg', role: 'status' });
    const send = h('button', { type: 'submit', class: 'btn accent', id: 'ct-send', text: 'Envoyer' });
    const el = h('form', { class: 'contact', onsubmit: async e => {
      e.preventDefault();
      send.disabled = true; msg.textContent = 'Envoi en cours…';
      const r = await post({ jeton, nom: nom.value, email: email.value, message: message.value, site_web: trap.value });
      if (r && r.ok) {
        draft.message = '';
        box.replaceChildren(h('p', { id: 'ct-done', role: 'status', text: 'Message envoyé, merci. Je vous répondrai à l’adresse indiquée.' }));
        return;
      }
      send.disabled = false;
      msg.textContent = r ? r.message : 'Pas de réponse du serveur : je ne peux pas vous assurer que le message est parti. Réessayez dans un moment.';
    } }, l1, l2, l3, h('div', { class: 'piege', 'aria-hidden': 'true' }, h('label', null, 'Laissez ce champ vide', trap)),
    h('p', { class: 'lbl', text: 'Ces informations servent seulement à vous répondre. Détails dans les mentions légales.' }),
    h('div', { class: 'row' }, send), msg);
    box.replaceChildren(el);
    nom.focus();
  }

  Zik.pages = { setup: x => { u = x; }, mentions, contact };
})();
