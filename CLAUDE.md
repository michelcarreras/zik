# Zik byMdS : consignes pour les sessions d'IA

Studio de musique dans le navigateur, affiché « Zik byMdS » (le dépôt, les clés de stockage et `window.Zik` restent « zik »). **N'ouvre que les fichiers concernés** : trouve l'endroit par recherche ciblée (`grep -n`), lis seulement la zone utile, ne relis pas tout le code. Détails (format du projet, API, moteur) dans `ARCHITECTURE.md`.

## Règles
- Site statique sans build : scripts classiques (pas de modules ES), une IIFE par fichier sur `window.Zik`, ordre des `<script>` dans `app/index.html`.
- Interface et commentaires en français naturel, **jamais de tiret long**. Design sobre (variables CSS de `style.css`, un seul accent rouge, pas de dégradés ni d'icônes décoratives).
- Ordinateur d'abord. Au téléphone (`html.phone`, écran tactile étroit) : `js/mobile.js` + `app/mobile.css`, essai `tests/AC-telephone.js`. L'affichage sur ordinateur ne doit pas en être touché. Au doigt, rien ne se pose ni ne se déplace en faisant défiler. Seule l'automation est réservée à l'ordinateur.
- Code sous AGPL 3.0. Toute licence de sample doit être vérifiée à la source avant ajout, puis notée dans `README.md`.
- Jamais d'`eval` ni de `Function`.
- Tout le code est écrit par des sous-agents Sonnet ; le coordinateur planifie et décide.

## Fichiers (`app/js/`)
- `ui.js` : coque, onglets, raccourcis, aide, groovebox, onglet Sons, console, réenregistrement.
- `state.js` : modèle du projet, préréglages, validation, annuler/rétablir, sauvegarde, détails des pas.
- `generator.js` : générateur de boucles par style.
- `engine.js` : moteur audio, séquenceur, rendu hors ligne.
- `worklets.js` : synthé `zik-synth`, compresseur, limiteur.
- `perf.js` : qualité du son (`zik.qualite` : Automatique, Léger, Complet) et proposition quand le son accroche (`zik.qualite.non`). Léger ne touche qu'à la lecture (32 kHz, gros tampon, pas de suréchantillonnage ni d'élargisseur, 5 voix, unisson 3, réverbe 1,6 s, synthé modulaire allégé : variantes `LIGHT` dans `modular.js`, carré calculé à demi-fréquence, rack endormi en silence ; écran moins redessiné) ; `render` (exports) reste en pleine qualité et Complet ne doit pas changer d'un nœud. Essai `tests/AB-leger.js` (compare à `HEAD`).
- `export.js` : fichiers WAV et MIDI.
- `library.js` : sons de l'utilisateur (IndexedDB, `.zikpack`), banques et définitions des kits et instruments.
- `backup.js` : « Tout sauvegarder » / « Tout restaurer » (Réglages). Toute nouvelle donnée persistante doit y entrer (liste `SETTINGS` ou contenu).
- `banks.js` (dossiers, `.zip`, reconnaissance des voix, kits), `sf2.js` (lecture des SoundFont), `import-ui.js` (fenêtres d'importation).
- `tab-slicer.js` : onglet Découpe.
- `stretch.js` : calage de durée sans changer la hauteur.
- `modular.js` / `tab-modular.js` : son du synthé modulaire / onglet Synthé.
- `synth-model.js`, `synth-views.js`, `app/synth-views.css` : vues du synthé (façade, courbes, chaîne, carré de sons), essai `tests/G-views.js`.
- `code.js` / `tab-code.js` : langage Zik / onglet Code.
- `strudel-run.js`, `strudel-play.js`, `tab-strudel.js`, `strudel-examples.js` : interprète, son, éditeur, exemples Strudel.
- `score.js` / `tab-score.js` : logique de la partition / onglet Partition.
- `midi.js` : claviers MIDI ; une piste par appareil (`zik.mididevices`, reconnu par identifiant puis par nom), `zik.miditarget` pour les autres ; associations « canal:commande@appareil » (sans « @ » : tous). Préréglages par nom d'appareil : `midi-presets.js` (documentation du fabricant, sinon deux sources concordantes et `check: true`, affiché « à confirmer » ; sources notées, rien de deviné). Ordre de priorité : association à la main, détection guidée (`learned` dans `zik.mididevices`), préréglage. Essai `tests/AA-midi.js`.
- `share.js` : partage d'un morceau par lien (tout après le #, rien sur le serveur ; lien = donnée non fiable). Aucun code Strudel reçu n'est lancé seul. Essai `tests/Z-partage.js`.
- `mesure.js` + `deploy/stats.php` : statistiques anonymes (totaux par jour : visites, temps passé), sans accord préalable mais avec opposition dans les mentions ; aucune IP gardée ; `zik.mesure` (opposition) reste hors de la sauvegarde complète. Essai `tests/Y-stats.js` ; toute nouvelle donnée collectée doit être dite dans les mentions (`pages.js`) et le README.
- `pages.js` : mentions légales et formulaire de contact (liens en bas à gauche) ; crédits : `creditSections` dans `ui.js`.
- Mode « Avancé » (interrupteur en haut à droite, `zik.avance`, désactivé par défaut) : ne fait que montrer l'onglet Code et la vue Câbles (classe `avance` sur `<html>`, classes `adv-only` et `simple-only`). Il ne doit jamais changer le son ni les exports.
- `arrange.js` (+ `app/arrange.css`) : frise du morceau et courbes d'automation ; motifs et courbes (logique) : `Zik.song` dans `state.js`.

Ailleurs : `app/style.css`, `app/themes.css` (thèmes de couleur, variables seulement) et `app/tab-*.css` (apparence), `app/fonts.css` et `app/fonts/` (polices Inter hébergées avec le site), `app/samples/` (sons et `manifest-*.json`), `app/vendor/` (Strudel, VexFlow, ne pas modifier à la main), `tools/` (fabrication des sons, de Strudel, `pack.py`), `deploy/` (envoi, `.htaccess` : en-têtes, CSP ; `contact.php` du formulaire et `config-contact.py`), `dist/` (généré, ne pas modifier).

## Où travailler
- Raccourci, bouton, grille, dialogue, aide : `ui.js` (+ `style.css`).
- Son, mixage, effets, export audio : `engine.js`, `worklets.js`.
- Nouvelle donnée dans un projet : `state.js` d'abord (validation).
- Rythmes et styles : `generator.js`. Sons et kits : `tools/build_acoustic.py`, `tools/render_electronic.py`, manifestes.
- Un onglet : son `tab-*.js`, sa feuille CSS et son fichier de logique.

## Essais (ne lancer que les suites concernées)
`node tests/<fichier>` (Playwright : `/opt/node-tools`), `python3 -I tests/<fichier>.py`.
- Interface générale et groovebox : `E-test.js`, `N-ui.js`, `M-app.js` (détails des pas, MIDI, calage, réenregistrement).
- Projet et générateur : `D-test.mjs`, `M-steps.mjs`. Étirement : `M-stretch.mjs`.
- Moteur : `C-run.js` (filtre possible), `C-bench.js`. Niveaux et stéréo : `O-mix.js`.
- Découpe et bibliothèque : `F-app.js`, `F-ui.js`, `F-library.js`, `F-onsets.js`.
- Sauvegarde complète et restauration : `S-backup.js`.
- Banques, `.zip`, kits, SoundFont : `P-banks.js`. Thèmes et contraste : `Q-themes.js`.
- Synthé : `G-audio.js`, `G-ui.js`, `G-views.js`. Code : `H-code.js`, `H-ui.js`. Strudel : `L-strudel.js` (`--node` : interprète seul).
- Partition : `K-score.mjs`, `K-ui.js`.
- Motifs, frise, automation, métronome, pistes séparées, anciens projets : `R-song.js` (filtre possible ; ne pas réenregistrer `tests/fixtures/`).
- En-têtes et CSP de `deploy/.htaccess` : `T-headers.js`, après `tools/pack.py` (avec une adresse en argument : contre un vrai Apache). Toute nouvelle source (réseau, police, Worker) doit y passer.
- Partage par lien : `Z-partage.js` (un nouveau champ du projet doit survivre à `Zik.share.slim`).
- Mode avancé, liens du bas : `V-avance.js`. Formulaire, PHP et envoi : `U-contact.js` (demande `php-cli`, après `tools/pack.py`).
- Sécurité (fichiers piégés, serveur, formulaire) : `W-securite.js`.
- Sons : `A-check.py` (acoustiques), `B-check.py` (électroniques), `J-packs.py` (après `tools/pack.py`). Hébergement en iframe et CSP : `I-sandbox.js`.

- Vrais navigateurs, parcours complet (après `tools/pack.py`) : `X-navigateurs.js chromium|firefox|webkit` (préparation en tête du fichier). Ordinateur modeste, mesures : `X-modeste.js`.
- Firefox ne sait pas suspendre un rendu hors ligne ni glisser un bouton : ne pas compter sur l’un ni l’autre.

Dans les essais d'interface, attendre un élément ou un focus posé en différé (`waitFor`) au lieu de le compter aussitôt.

## Programme Windows (`natif/zik/`)
Fenêtre (`fenetre/`, Rust, wry) qui embarque `app/` à la compilation ; `web/pont.js` (ajouté par la fenêtre, jamais par le site) fait Ouvrir, Enregistrer et les exports via `Zik.app.files`. La page ne donne jamais de chemin. Ce qui dépend du système est dans `fenetre/src/systeme.rs` (Linux envisagé plus tard). Compilé et essayé sous Windows par `.github/workflows/windows.yml` (`essai/essai.mjs`).
- Son : `engine.js` est repris tel quel ; `web/natif.js` imite Web Audio et envoie chaque opération au processus `zik.exe --moteur` (`son/` : graphe sur la crate `web-audio-api`, carte son, claviers MIDI). L'export WAV reste rendu par la fenêtre, comme sur le site, sauf avec un VST chargé : le moteur le calcule alors (`pont.js`). Modulaire et Strudel gardent le son de la fenêtre.
- VST3 (Windows) : `son/src/vst.rs` (nœud) et `vst/hote.rs` (recherche, chargement, fenêtres), tous dans le processus du moteur avec `vst3-host` (la pièce de Maolan est écartée : états limités à 64 Ko) ; `web/vst.js` (écran, réglages rangés sous leur empreinte, plantages). Le morceau ne retient que `uid`, jamais un chemin (`state.js`, champ `vst`). Essai avec Surge XT et Dexed dans `essai/essai.mjs`.
- Pistes libres et effets (logiciel seulement) : `web/pistes.js` (effets, champs `tracks`, `fxchain` ; branché sur `state.js` par `Zik.state.ext`, chargé juste après lui), `web/console.js` + `console.css` (écran ; toute l'apparence dans le CSS). Liste des pistes : `Zik.state.live`, jamais une liste en dur. Effets : `calcul/src/effets.rs` (ordre des réglages identique à `EFFETS`).
- Synthés calculés à plusieurs (`son/src/peloton.rs`, `ZIK_AIDES` pour régler le nombre de fils, 0 = seul) : même son au bit près (`cargo test -p zik-son`). Latence des VST compensée dans `natif.js` (`retards`). Ce qui manque au site est branché par `Zik.backup.ext`, `Zik.share.ext`, vides sur le site. Installateur : `installeur.nsi` (NSIS, par compte).
- `calcul/` : synthé, compresseur, limiteur, saturation, **port de `worklets.js` à reporter à chaque changement**. Règle : ni carte son, ni fichiers, ni threads, rien de propre à un système (WebAssembly pour le site un jour).
- Tout ce qu'`engine.js` emploie de neuf dans Web Audio doit exister dans `natif.js` et `son/src/graphe.rs`. Comparaison avec le site : `cargo build --release -p zik-son` puis `node natif/zik/essai/comparer.mjs`.

## Mise en ligne
Un envoi sur `main` touchant `app/`, `deploy/`, `tools/pack.py` ou le workflow déclenche `.github/workflows/mise-en-ligne.yml` : `tools/pack.py` produit `dist/` à partir d'`app/`, le secret `CONTACT_EMAIL` devient `dist/contact-config.php` (jamais dans le dépôt), puis `deploy/envoyer.sh` envoie le tout (FTPS, sinon SFTP) sur zik.tarkalys.com. **Dépôt public : ne jamais écrire dans les journaux un nom de fichier du serveur.**
