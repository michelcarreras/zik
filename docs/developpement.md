# Développement et mise en ligne

## Lancer le site

Site statique, sans étape de construction : servir le dossier `app/`.

    python3 -m http.server --directory app

`python3 tools/pack.py` produit `dist/`, la version à mettre en ligne, avec les samples regroupés par kit.
L'organisation du code est décrite dans [ARCHITECTURE.md](../ARCHITECTURE.md).

## Mise en ligne

Chaque envoi sur `main` qui touche le site déclenche `.github/workflows/mise-en-ligne.yml`, qui dépose `dist/` dans le dossier `zik` de l'hébergement. Secrets du dépôt : `FTP_SERVER`, `FTP_USER`, `FTP_PASSWORD` et `CONTACT_EMAIL` (adresse qui reçoit le formulaire de contact et le lien de connexion aux statistiques). Facultatif mais conseillé : `SFTP_KNOWN_HOSTS` (ligne au format `known_hosts`), pour vérifier l'identité du serveur en SFTP. Rien n'est supprimé sur le serveur.

Le formulaire de contact est un petit script PHP (`deploy/contact.php`, copié dans `dist/` par `tools/pack.py`). L'adresse de réception est écrite au déploiement dans un fichier que le serveur ne sert pas ; elle n'est jamais dans le dépôt.

### Statistiques de visite

Sur le site seulement (ni en local, ni sur claude.ai, ni sans PHP), les visites sont comptées sans accord préalable, au titre des statistiques anonymes exemptées de consentement par la CNIL : `deploy/stats.php` ne garde que des totaux par jour (nombre de visites, temps passé onglet visible ou son en cours), pendant 25 mois au plus, sans adresse IP ni liste des visites. Pour calculer le temps, l'empreinte d'un numéro aléatoire (gardé en mémoire dans la page) est suivie jusqu'à trente minutes de silence ; contre les abus, un compteur à part, par empreinte chiffrée de l'adresse IP, ne vaut que pour le jour (effacement au passage suivant). Les mentions légales portent l'information et le bouton « Ne pas compter mes visites » (réversible, mémorisé dans le navigateur) ; Global Privacy Control et Do Not Track sont respectés. Destinataire : l'éditeur seul ; hébergement OVH.

Consultation : `https://zik.tarkalys.com/stats.php`, bouton « Recevoir un lien ». Le lien, envoyé à `CONTACT_EMAIL`, vaut quinze minutes et une seule fois ; la connexion dure deux heures (un cookie, pour cet accès seulement). Export CSV des totaux.
