# Zik byMdS

[![Mise en ligne](https://github.com/michelcarreras/zik/actions/workflows/mise-en-ligne.yml/badge.svg)](https://github.com/michelcarreras/zik/actions)
![Version Windows](https://img.shields.io/badge/Windows-v0.7.1-orange)
![Téléchargements](https://img.shields.io/github/downloads/michelcarreras/zik/total?label=t%C3%A9l%C3%A9chargements)
![Licence](https://img.shields.io/badge/licence-AGPL--3.0-orange)
![Plateformes](https://img.shields.io/badge/plateformes-Web%20%7C%20Windows%20%7C%20Android-blue)

Un studio de création musicale dans le navigateur, surtout pour l'électro, mais pas seulement. Rien à installer.

- **Groovebox** : batterie, basse, accords et mélodie sur une grille de pas, avec un générateur qui relance ce qu'on n'a pas verrouillé.
- **Morceau** : jusqu'à 16 motifs (A à P), une frise où l'on déplace, insère et répète les blocs, des courbes d'automation
  (filtre DJ, volume général, filtre et volume de chaque piste), métronome et décompte.
- **Partition** : la mélodie sur une vraie portée, en clé de sol.
- **Sons** : 8 kits de batterie, 6 instruments, et tes propres fichiers, dossiers, archives .zip ou SoundFont .sf2 (kits personnels compris).
- **Apparence** : clair ou sombre, cinq thèmes de couleur (dans Réglages).
- **Découpe** : couper un son en tranches et les rejouer.
- **Synthé** : fabriquer un son, au choix sur une façade à potentiomètres, en tirant des courbes, en enchaînant des
  effets, en mélangeant quatre sons dans un carré ou en branchant des câbles.
- **Code** : écrire la musique en petites lignes, au choix dans le langage de Zik ou en [Strudel](https://strudel.cc/learn),
  joué avec les sons du site, au même tempo que la groovebox et repris dans les exports WAV et MP3.

Sur chaque pas : une chance de jouer, un roulement, « une fois sur ». Un clavier MIDI peut jouer le site
(Réglages ; Chrome, Edge ou Firefox, pas Safari) ; avec deux claviers branchés, chacun peut jouer sa piste.
Des claviers courants (Akai, Arturia, Novation, Korg, Alesis, M-Audio) sont reconnus à leur nom et préréglés ; on peut le
désactiver. « à confirmer » : les valeurs ne viennent pas du fabricant (sources dans `app/js/midi-presets.js`). Pour tout clavier,
« Détecter pads et potards » permet de les taper et de les tourner soi-même ; les boutons sans fin à pas relatifs ne sont pas suivis. Une boucle suit le tempo sans changer de hauteur, et
« Réenregistrer la boucle » transforme un motif en son à redécouper.

« Qualité du son » (Réglages) : Automatique, Léger ou Complet. Léger saccade moins sur un téléphone ou un ordinateur modeste
(aigus un peu moins ouverts, réverbe plus courte, son moins large) ; les exports restent en pleine qualité.

Un morceau s’enregistre aussi sur l’ordinateur, dans un fichier `.zik.json` qui emporte ses sons et kits (menu du nom du morceau, ou Ctrl+S) et se rouvre par « Ouvrir… » ou en le glissant sur la page.

Dans Réglages, « Tout sauvegarder » réunit projets, travail en cours, sons, kits et réglages dans un .zip ; « Tout restaurer » les ajoute sur un autre
ordinateur sans rien écraser (les réglages, eux, sont remplacés).

L'interrupteur « Avancé », en haut à droite, ajoute l'onglet Code et les câbles du synthé.

Export en WAV, MP3 (stéréo, 44,1 kHz, 128, 192 ou 320 kbit/s, avec le titre du morceau), MIDI, SVG et MusicXML. « Boucle exacte » donne un WAV de motif à la mesure près, prêt à boucler ;
« Pistes séparées » donne un .zip avec un WAV par piste (sans compresseur ni limiteur généraux ; Strudel n'y est pas).

## Partager un morceau

Le bouton « Partager » crée un lien qui contient tout le morceau, compressé après le signe # : rien n'est envoyé ni gardé sur le serveur. Les sons personnels n'y tiennent pas (envoyer alors le fichier du morceau), et le code Strudel reçu n'est jamais lancé sans la personne.

## Lancer le site

Site statique, sans étape de construction : servir le dossier `app/`.

    python3 -m http.server --directory app

`python3 tools/pack.py` produit `dist/`, la version à mettre en ligne, avec les samples regroupés par kit.
L'organisation du code est décrite dans `ARCHITECTURE.md`.

## Mise en ligne

Chaque envoi sur `main` qui touche le site déclenche `.github/workflows/mise-en-ligne.yml`, qui dépose `dist/` dans le dossier `zik` de l'hébergement. Secrets du dépôt : `FTP_SERVER`, `FTP_USER`, `FTP_PASSWORD` et `CONTACT_EMAIL` (adresse qui reçoit le formulaire de contact et le lien de connexion aux statistiques). Facultatif mais conseillé : `SFTP_KNOWN_HOSTS` (ligne au format `known_hosts`), pour vérifier l'identité du serveur en SFTP. Rien n'est supprimé sur le serveur.

Le formulaire de contact est un petit script PHP (`deploy/contact.php`, copié dans `dist/` par `tools/pack.py`). L'adresse de réception est écrite au déploiement dans un fichier que le serveur ne sert pas ; elle n'est jamais dans le dépôt.

### Statistiques de visite

Sur le site seulement (ni en local, ni sur claude.ai, ni sans PHP), les visites sont comptées sans accord préalable, au titre des statistiques anonymes exemptées de consentement par la CNIL : `deploy/stats.php` ne garde que des totaux par jour (nombre de visites, temps passé onglet visible ou son en cours), pendant 25 mois au plus, sans adresse IP ni liste des visites. Pour calculer le temps, l'empreinte d'un numéro aléatoire (gardé en mémoire dans la page) est suivie jusqu'à trente minutes de silence ; contre les abus, un compteur à part, par empreinte chiffrée de l'adresse IP, ne vaut que pour le jour (effacement au passage suivant). Les mentions légales portent l'information et le bouton « Ne pas compter mes visites » (réversible, mémorisé dans le navigateur) ; Global Privacy Control et Do Not Track sont respectés. Destinataire : l'éditeur seul ; hébergement OVH.

Consultation : `https://zik.tarkalys.com/stats.php`, bouton « Recevoir un lien ». Le lien, envoyé à `CONTACT_EMAIL`, vaut quinze minutes et une seule fois ; la connexion dure deux heures (un cookie, pour cet accès seulement). Export CSV des totaux.

## Licences

Le code est sous licence AGPL 3.0 (voir `LICENSE`).

| Élément | Source | Licence |
|---|---|---|
| Kits Club, Rouillé, Poussière | Virtuosity Drums (Versilian Studios), Big Rusty Drums (Karoryfer), VCSL | CC0 |
| Piano, vibraphone, kalimba | VCSL (Versilian Studios) | CC0 |
| Cordes | VSCO 2 Community Edition | CC0 |
| Basse | Swagbass (D. Smolken, Karoryfer) | CC0 |
| Rhodes | [jRhodes3d](https://github.com/sfzinstruments/jlearman.jRhodes3d), Jeff Learman, convertis et raccourcis | CC BY 4.0 |
| Kits Huit, Neuf, Acier, Velours, Trap et réverbérations | Fabriqués pour Zik byMdS (`tools/render_electronic.py`) | AGPL 3.0 |
| Langage Strudel et moteur de son superdough (`app/vendor/strudel/`) | [Strudel](https://codeberg.org/uzu/strudel), contributeurs de Strudel | AGPL 3.0 ou ultérieure |
| Embarqués avec Strudel | acorn, @tonaljs/tonal, fraction.js, nanostores ; chord-voicings | MIT ; ISC |
| Éditeur de l'onglet Code, côté Strudel (`app/vendor/codemirror/`, voir `tools/build-codemirror.md`) | [CodeMirror](https://codemirror.net) 6, Marijn Haverbeke et contributeurs | MIT (`app/vendor/codemirror/LICENSE.txt`) |
| Encodeur MP3 (`app/vendor/lamejs/`, produit par `tools/build_lame.py`) | [@breezystack/lamejs](https://github.com/shijinyu/lamejs) 1.2.7, version entretenue de lamejs, portage de [LAME](https://lame.sourceforge.net) | LGPL 3.0 (`app/vendor/lamejs/LICENSE.txt`) |
| Visualisation (`app/vendor/butterchurn/`, produit par `tools/build_visu.py`) | [Butterchurn](https://github.com/jberg/butterchurn) 2.6.7 (MilkDrop pour le navigateur) et des visuels de [butterchurn-presets](https://github.com/jberg/butterchurn-presets) 2.4.7 | MIT (`app/vendor/butterchurn/LICENSE.txt`). Les visuels sont des réglages MilkDrop partagés par leurs auteurs, sans licence individuelle. |
| Gravure musicale | [VexFlow](https://github.com/0xfe/vexflow), police Bravura | MIT, SIL OFL |
| Polices de l'interface (`app/fonts/`) | [Inter](https://github.com/rsms/inter) et [Inter Tight](https://github.com/rsms/inter-tight), The Inter Project Authors, fichiers des paquets @fontsource | SIL OFL 1.1 (`app/fonts/LICENSE.txt`) |

La musique faite avec Zik byMdS appartient à la personne qui l'a faite.
