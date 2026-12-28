# Quelques précisions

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
