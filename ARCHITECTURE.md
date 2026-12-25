# Zik byMdS : architecture du site

Site statique, sans build ; seules bibliothèques : celles de `app/vendor/` (Strudel, VexFlow). Scripts classiques (PAS de modules ES), chacun une IIFE qui ajoute à `window.Zik`.
Interface en français. Code lisible, non minifié, commentaires brefs en français. Jamais de tiret long dans les textes.
Découpe, synthé modulaire, code et partition passent par le même moteur. Consignes de travail et essais : `CLAUDE.md`.

## Arborescence de départ (les lots suivants sont listés plus bas)
```
tools/build_acoustic.py      lot A   -> app/samples/acoustic/**, app/samples/instruments/**, app/samples/manifest-acoustic.json
tools/render_electronic.py   lot B   -> app/samples/electronic/**, app/samples/ir/**, app/samples/manifest-electronic.json
app/js/worklets.js           lot C   (zik-synth, zik-master)
app/js/engine.js             lot C
app/js/export.js             lot C   (WAV 24 bits, MIDI)
app/js/state.js              lot D   (modèle, presets, sauvegarde, annuler/rétablir)
app/js/generator.js          lot D
app/index.html, app/style.css, app/js/ui.js   lot E
tests/                       chaque lot : tests/<lot>-*.{py,js}
```
L'ordre de chargement est celui des `<script>` d'`app/index.html` (voir Révision 3).

## Voix de batterie (ordre fixe)
`kick snare clap chh ohh tom perc ride`. chh étouffe ohh.

## Manifestes (même schéma pour les deux, fusionnés par le moteur)
```json
{"kits":[{"id":"neuf","name":"Neuf","desc":"une phrase","source":"texte crédit","license":"CC0",
  "voices":{"kick":{"gain":1,"layers":[{"vmax":0.5,"files":["electronic/neuf/kick-1.wav"]},{"vmax":1,"files":["…rr1.wav","…rr2.wav"]}]}}}],
 "instruments":[{"id":"rhodes","name":"Rhodes","source":"…","license":"CC BY 4.0","gain":1,"release":0.25,
  "zones":[{"root":60,"lo":58,"hi":61,"layers":[{"vmax":0.6,"files":["…"]},{"vmax":1,"files":["…"]}]}]}],
 "irs":[{"id":"plaque","name":"Plaque","file":"ir/plaque.wav"}]}
```
Chemins relatifs à `samples/`. `files` = round robin. vmax croissant, dernier = 1. Batteries en WAV 44,1 kHz 16 bits avec dither, stéréo sauf si réellement mono. Instruments en MP3 (le moteur cale le début à l'attaque). Coups calés : attaque à moins de 1 ms du début, fondu de fin propre, pas de composante continue.
Niveaux : chaque kit doit sonner équilibré avec toutes les voix à vélocité 0,8 et gain du manifeste. Crête des fichiers environ -1 dBFS pour la couche forte ; l'équilibre se règle par `gain`. Les couches douces gardent leur timbre mais restent à niveau proche de la forte (écart max 9 dB), car le moteur applique déjà la vélocité.

## État (Zik.state)
```js
project = { v:1, name, style, bpm:60..180, swing:0..0.6, root:0..11, scale:'minor'|'major'|'dorian'|'phrygian'|'mixolydian'|'minorPent',
  kit:'neuf',
  patterns:[4 x { bars:1|2|4,
     drums:{kick:Array(64) de 0..1, …8 voix},
     bass :Array(64) de null|{n:midi, v:0..1, len:pas, slide:bool},
     chords:Array(64) de null|{n:[midi…], v, len},
     lead :Array(64) de null|{n:midi, v, len} }],
  chain:[0,0,1,…],                 // ordre du morceau, indices de patterns
  sound:{ bass:'id', chords:'id', lead:'id' },   // preset synthé OU 'smp:<instrument id>'
  params:{ bass:{…}, chords:{…}, lead:{…} },     // paramètres de synthé, copiés du preset puis modifiés
  mix:{ drums|bass|chords|lead:{vol:0..1, pan:-1..1, mute, solo, rev:0..1, dly:0..1, duck:0..1, cut:0..1 (1=ouvert), drive:0..1} },
  voices:{ kick|…:{vol:0..1.5, tune:-12..12, decay:0.05..1, mute} },
  fx:{ ir:'plaque', revTime:0..1, dlyTime:'1/8'|'1/8d'|'1/4'|'1/16', dlyFb:0..0.9 },
  master:{ vol:0..1, drive:0..1, glue:0..1, dj:-1..1 },   // dj<0 passe-bas, dj>0 passe-haut
  locks:{ kick:false, tops:false, bass:false, chords:false, lead:false } }
```
vol 0..1 : gain = (vol/0.8)^2, donc 0.8 = 0 dB.

Paramètres de synthé (tous plats, numériques sauf mention) :
`osc1:'saw'|'pulse'|'tri'|'sine', osc2 idem, pw:0.05..0.95, mix2:0..1, oct2:-2..2, det2 (cents), sub:0..1, noise:0..1, uni:1..7, spread (cents 0..50), width:0..1, cut (Hz 20..18000), res:0..1, fenv (octaves -2..7), fa fd fs fr, aa ad as ar (secondes ; fs/as 0..1), key:0..1 (suivi clavier filtre), vcut (octaves ajoutées par la vélocité), drive:0..1, glide (s), mono:bool, lfoRate (Hz), lfoCut (octaves), lfoPitch (cents), drift:0..1, fm:0..1 (osc2 module osc1), gain (dB)`

API lot D :
```js
Zik.state.create()               // projet par défaut, issu du générateur, qui sonne bien
Zik.state.SYNTH_PRESETS          // [{id,name,role:'bass'|'chords'|'lead',p:{…}}], au moins 6 par rôle
Zik.state.SCALES, NOTE_NAMES, VOICES
Zik.state.history(project)       // {get(), commit(label, fn) , undo(), redo(), canUndo, canRedo, on(fn)}
Zik.state.save(p), load(), serialize(p), parse(text) -> projet validé ou erreur claire
Zik.generator.STYLES             // [{id,name,desc,bpm:[min,max],…}]
Zik.generator.generate(project, {style, seed, parts?:['kick','tops','bass','chords','lead'], newStyle:bool, slot:0..3}) -> nouveau projet (pur)
```

API lot C :
```js
engine = new Zik.Engine()
await engine.init()                         // dans un geste utilisateur ; charge worklets et manifestes
engine.manifest                             // fusionné
await engine.loadFor(project, onProgress)   // kit + instruments + IR nécessaires, cache
engine.setProject(project)                  // appliqué à chaud, lissé, sans clic ; diff interne
engine.play({mode:'pattern'|'song', slot}), engine.stop(), engine.playing
engine.queueSlot(i)                         // changement en fin de motif
engine.trigger(voice, vel), engine.noteOn(track, midi, vel), engine.noteOff(track, midi), engine.preview(track, notes, vel, dur)
engine.playKit(kitId, voice, vel)           // écoute d'un kit non sélectionné
engine.setRoll(null|2|4)                    // roulement : répète les 1/8 ou 1/16 en cours
engine.throwFx('rev'|'dly', on)             // envoi maximal temporaire
engine.position()                           // {slot, step (0..63), chainIndex, playing} calé sur l'audio, pour rAF
engine.meter()                              // {l,r,peak,gr} ; engine.scope(Float32Array)
await engine.render(project,{mode,loops,sampleRate:44100,tail}, onProgress) -> AudioBuffer   // même graphe hors ligne
Zik.export.wav(buffer, 24) -> Blob ; Zik.export.midi(project, mode) -> Blob
```

## Moteur : exigences sonores
Le projet précédent de l'utilisateur a déçu par le son. C'est LA priorité.
- `zik-synth` (AudioWorklet, un nœud par piste, sortie stéréo) : oscillateurs PolyBLEP/polyBLAMP, unisson stéréo, filtre ladder 4 pôles TPT/ZDF avec saturation tanh dans la boucle, suréchantillonné x2, compensation des graves quand la résonance monte, enveloppes exponentielles, dérive analogique lente par voix, glide exponentiel, vol de voix avec fondu de 3 ms. 8 voix poly. Lissage de tous les paramètres. Zéro allocation dans process().
- Évènements horodatés à l'échantillon, envoyés par port en temps réel. HORS LIGNE : passés par `processorOptions.events` et `processorOptions.params` (les messages de port ne sont pas garantis dans un OfflineAudioContext).
- `zik-master` : compresseur de bus doux (glue), passe-haut 25 Hz, grave mono sous 120 Hz, limiteur à anticipation 3 ms, plafond -1 dBFS (vérifier inter-échantillons x4). Renvoie la réduction de gain et les crêtes.
- Bus batterie : saturation parallèle (WaveShaper oversample 4x) et compression. Piste : drive, passe-bas `cut`, pan, volume, `duck` programmé sur les kicks (attaque 2 ms, retour environ 180 ms adapté au tempo), départs réverbe/délai. Réverbe : ConvolverNode avec IR, pré-délai 15 ms, passe-haut 220 Hz sur le départ. Délai ping-pong synchronisé, filtré et légèrement saturé dans la boucle.
- Lecture des samples : AudioBufferSourceNode + gain, choix de couche par vélocité, round robin sans répétition, micro-variation (±0,4 dB, ±3 cents), decay = enveloppe exponentielle, tune = playbackRate. Fondus de 3 ms, jamais de clic.
- Ordonnanceur à anticipation (tick 25 ms, horizon 120 ms ; 600 ms si l'onglet est caché). Swing sur les doubles croches impaires : décalage = swing * durée du pas * 0.66.
- `latencyHint:'interactive'`. Pads et clavier : moins de 10 ms ajoutés.
- addModule doit marcher dans une iframe sandbox d'origine opaque sous CSP : essayer l'URL directe, puis fetch du texte vers Blob URL, puis data: URL. Échec : erreur française claire.
- Cible de sortie en lecture normale : -12 à -9 LUFS intégrés, crête -1 dBFS, sans pompage.

## Interface
Sobre, comme une vraie machine : aplat gris acier clair #d5dbe0, noir #111, blanc, un seul accent rouge #e8251a. Inter Tight 600 pour les titres et Inter pour le texte (Google Fonts, avec repli). Pas de dégradés, pas de cartes arrondies, pas d'icônes décoratives, pas de texte marketing, pas de capitales espacées. Rayons 2 px max. Thème sombre #16191c selon prefers-color-scheme et `data-theme` sur la racine.
Conçu d'abord pour l'ordinateur (la version téléphone est abandonnée). Onglets en colonne à gauche. Réglages en haut à droite. Aide « ? » avec un lien vers le formulaire de contact. Panneaux réductibles à leur titre (`Zik.fold`, `zik.replie`). Signature « byMdS » discrète en bas à gauche, à côté des mentions légales, des crédits et du contact.
La liste des onglets est donnée plus bas. Rien pour les fonctions non codées.

## Jeu en direct (cadre « En direct »)
- `engine.gesture(name, value, t)` : `t` = instant du contexte audio (absent ou passé : tout de suite). Noms dans `Zik.Engine.GESTURES` : `roll` (2 = 1/8, 4 = 1/16, null), `rev`, `dly`, `low`, `stop`, `chop`, `crush` (vrai = tenu), `dj` (-1 à 1, null = réglage du projet).
- Rendu hors ligne : `engine.render(projet, { gestures: [{ t, name, value }] })`, `t` en secondes depuis le début. Même code que le direct (`Graph.gesture`) ; le roll réécrit les pas du séquenceur. Sans `gestures`, le rendu est inchangé ; les exports n'en passent pas (les gestes enregistrés viennent du projet, voir plus bas). Les pistes séparées ignorent `low`, `stop`, `chop`, `crush` (effets du maître). Ils ne sont pas enregistrés : c'est la section suivante.
- `low`, `stop`, `chop`, `crush` sont dans `zik-master` (classe `Jeu`, avant le limiteur), pilotés par les paramètres `fxLow`, `fxStop`, `fxChop`, `fxCrush`, `fxStopDur`, `fxChopPer`, `fxChopOff`. Au repos, rien n'est calculé et aucun nœud n'est ajouté. Ordre : Écrasé, Sans grave, Arrêt de bande, Hachoir.
  - Sans grave : passe-haut 220 Hz, 24 dB par octave, sur tout le mixage (boucles et Strudel compris), fondu 25 ms.
  - Arrêt de bande : vitesse de 1 à 0 en ligne droite sur un temps (0,35 à 1 s), volume baissé sous 30 % de la vitesse, silence tant que tenu ; au relâchement, fondu de 15 ms vers le direct qui n'a pas cessé d'avancer.
  - Hachoir : double croche, ouvert la première moitié (2 ms d'ouverture, 5 ms de fermeture), calé sur la grille sans swing.
  - Écrasé : 7500 Hz, pas de 1/24, niveau efficace ramené à celui de l'entrée (gain borné 0,6 à 1,5).

### Gestes enregistrés dans le morceau
- Format : `project.gestes` (absent s'il n'y en a pas, les anciens projets ne changent pas) = `[{ n, at, len, pts? }]`, trié par `at` ; `n` : `roll2`, `roll4`, `rev`, `dly`, `low`, `stop`, `chop`, `crush`, `dj` ; `at`, `len` en mesures depuis le début du morceau ; `pts` (filtre seulement) = `[[mesure depuis le début du bloc, -1..1]]`. Jamais de chevauchement sur une même ligne (les deux rolls n'en font qu'une). Bornes : 512 blocs, 256 points par courbe, 4096 en tout. Nettoyage : `tidyGestes` (state.js), appelé par `normalize`.
- Aides pures (`Zik.song`) : `GESTES` (noms), `laneOf`, `setGestes`, `addGeste(p, g)` (remplace sur sa seule durée ; replie au début ce qui dépasse la fin), `moveGeste(p, i, at, len)` (étire la courbe), `gestesAt(p, x, avant)`. `setChain` et un changement de longueur de motif font suivre les gestes aux blocs, comme les courbes.
- Lecture et rendu, mode Morceau seulement : `songFx` (engine.js) compare à chaque double croche ce qui doit être actif à ce qui est engagé, et envoie `Graph.gesture` à l'instant exact : un effet commencé avant le départ est repris, et un tour de boucle aussi (l'Arrêt de bande repart alors du début de son ralentissement). Un roll vaut à partir du premier pas couvert. Le filtre est suivi comme une automation de `dj` (`curveValue` : geste, sinon courbe, sinon console).
- La main a la priorité : `engine.gesture` retient les effets tenus ; le morceau ne les relâche pas, et `'dj'` tenu suspend la courbe (`graph.handDj`). `stop` et les départs déplacés (`play`) annulent ce qui était programmé.
- Enregistrement (`ui.js`, « Enregistrer les gestes », ordinateur seulement) : `engine.songBar(roll)` donne la mesure depuis le départ, boucles comprises (`roll` : prochain pas, sinon l'instant présent) ; évènements `stop` et `seek` de `onTransport` avec `bar` et `next`. Une prise = une annulation. Pendant qu'il enregistre, le filtre ne change pas `master.dj`.
- Frise (`arrange.js`) : piste « Gestes » (déplacer, retailler, retirer, « Effacer les gestes ») ; cachée au téléphone, où les gestes sont rejoués.
- Limites : les points d'une courbe ne se retouchent pas un à un (rejouer le passage) ; MIDI et export de la boucle seule sans gestes ; pistes séparées sans les effets du maître.

# Révision 2 : les cinq outils dans la même version (prime sur ce qui précède en cas d'écart)

Consigne de l'utilisateur : tout livrer maintenant ; les sons doivent pouvoir être remplacés ou ajoutés directement dans le site.

## Lots supplémentaires
```
app/js/library.js, app/js/tab-slicer.js, app/tab-slicer.css    lot F
app/js/modular.js, app/js/tab-modular.js, app/tab-modular.css  lot G
app/js/code.js, app/js/tab-code.js, app/tab-code.css           lot H
```
Onglets : « Groovebox », « Partition », « Sons », « Découpe », « Synthé », « Code ».

## Contrat des onglets
Chaque tab-*.js fait `(Zik.tabs = Zik.tabs || []).push({id, name, mount(el, app), show(), hide()})`. Le lot E les monte (mount une seule fois, à la première ouverture) dans l'ordre ci-dessus.
```js
app = { engine, history,                    // history.get() = projet courant ; toute modif passe par history.commit(label, p => {…mutation d'un clone…})
        ensureAudio(),                      // promesse ; à appeler dans le geste utilisateur, démarre l'audio et charge les sons
        toast(texte), confirm(texte) -> Promise<bool>, goTo(tabId),
        save(filename, blob) -> Promise }   // téléchargement : capacité claude « downloads » si présente, sinon <a download>
```
Ni alert, ni confirm, ni prompt natifs. Couleurs et polices uniquement par les variables CSS de style.css : `--bg --panel --panel2 --line --ink --ink2 --accent --accent-ink --ok --font-title --font`. Classes partagées fournies par style.css : `.btn .btn.on .btn.accent .field .select .knob .panel .row .lbl .mono`. Préfixer ses propres classes (`sl- mo- co-`). Cibles tactiles 44 px, focus visible, clavier utilisable, rien ne déborde à 360 px, `prefers-reduced-motion` respecté. Dessin par rAF seulement quand l'onglet est visible.
Potentiomètre partagé (lot E, défini dans ui.js, appelé seulement au mount) : `Zik.knob({label,min,max,value,step,curve:'lin'|'log',unit,format,def,onInput(v),onCommit(v)}) -> HTMLElement avec .set(v)`.

## Sons remplaçables (lot F : Zik.library)
IndexedDB (repli mémoire si indisponible), sons décodables par le navigateur.
```js
await Zik.library.add(fileOrBlob, {name, kind:'hit'|'loop'|'tone', root}) -> {id,name,dur,kind,root}   // max 30 Mo, erreur française claire
await Zik.library.list(), get(id) -> {meta, arrayBuffer}, remove(id), update(id, meta), on(fn)
await Zik.library.exportPack(ids), importPack(file)      // sauvegarde dans un seul fichier .zikpack
```
Référence de son = chaîne : `'user:<id>'`, ou `'file:<chemin relatif à samples/>'`.
Ajouts au projet :
- `voices[v].sample : null | référence` : remplace le son du kit pour cette voix.
- `sound.<piste>` accepte aussi `'user:<id>'` (échantillonneur chromatique depuis `root` de la bibliothèque) et `'mod:<id de patch>'`.
- `patches: [{id,name,patch}]` (synthé visuel).
- Piste supplémentaire `slices` : `patterns[i].slices : Array(64) de null|{s:indice, v, len}`, `mix.slices` comme les autres, `locks.slices` inutile. `slicer:{ sample:null|référence, points:[secondes], gate:bool, tune:-12..12, decay:0..1, rev:[indices], stretch:null|bpm d'origine }`.
- `code: string` (texte de l'onglet Code).
Moteur (lot C) : charge ces références dans loadFor (ne casse jamais si un son manque : piste muette et `engine.missing` listé), joue la piste slices, `engine.playRef(ref, {vel, tune, offset, dur})` pour l'écoute, `engine.buffer(ref) -> AudioBuffer`, `engine.playSlice(i, vel)`, entrée `engine.trackInput('lead')` si besoin, et délègue aux patchs modulaires ci-dessous, y compris hors ligne. `engine.setProject` précharge en arrière-plan ce qui manque puis applique.

## Synthé visuel (lot G : Zik.modular)
```js
Zik.modular.MODULES, Zik.modular.PRESETS (au moins 8 patchs qui sonnent), Zik.modular.defaultPatch()
await Zik.modular.prepare(ctx)                       // worklets propres (mo-vco, mo-ladder…), même stratégie addModule à trois essais
inst = Zik.modular.create(ctx, patch, destination)   // BaseAudioContext, temps réel ou hors ligne
inst.noteOn(midi, vel, time) ; inst.noteOff(time) ; inst.setParam(moduleId, param, value, time) ; inst.update(patch) ; inst.dispose()
```
Monophonique. Hauteur et gate portés par ConstantSourceNode/AudioParam planifiables, donc rendu hors ligne identique. patch = {modules:[{id,type,x,y,params}], cables:[{from:[id,'sortie'], to:[id,'entrée']}]}. Boucles de rétroaction : autorisées avec DelayNode implicite et saturation douce, jamais d'explosion de niveau (limiteur de sécurité en sortie).

## Code (lot H : Zik.code)
Petit langage français, sans eval (la CSP l'interdit). Compile vers le projet, donc même moteur et mêmes sons.
```js
Zik.code.compile(text, project, slot) -> {project, errors:[{line,col,msg}], marks:[{line, from, to, step, track}]}   // pur
Zik.code.fromProject(project, slot) -> texte     // la groovebox écrite en code
Zik.code.EXAMPLES (au moins 6)
```
Erreur : la dernière version valide continue de jouer. Application à la prochaine mesure.

## Onglet Partition
`app/js/score.js` (logique pure, chargeable dans node), `app/js/tab-score.js`, `app/tab-score.css`, `app/vendor/vexflow/` (VexFlow 5, chargé à la première ouverture). Il écrit dans `patterns[i].lead` ou `.bass`, comme la groovebox. Placé juste après « Groovebox ».

## Strudel (second langage de l'onglet Code)
```
app/vendor/strudel/          strudel.js (window.ZikStrudel), worklets.js, LICENSE.js ; chargé au premier usage
tools/strudel/, tools/build-strudel.md   construction reproductible
app/js/strudel-run.js        Zik.strudelRun : acorn + interprète à liste blanche, sans eval ni Function (pur, testable dans node)
app/js/strudel-examples.js   Zik.strudelExamples
app/js/strudel-play.js       Zik.strudel : sons de Zik dans superdough, synchronisation, export
app/js/tab-strudel.js        Zik.strudelUI : éditeur, monté par tab-code.js (interrupteur Zik / Strudel)
app/js/strudel-editor.js     Zik.strudelEditor : CodeMirror (app/vendor/codemirror/), glissières, sons encadrés, dessins
app/js/strudel-draw.js       Zik.strudelDraw : les dessins (canvas)
tests/L-strudel.js, tests/AO-strudel-editeur.js
```
Projet : `strudel: string` (20 000 caractères au plus). Un tour Strudel = une mesure ; le tour 0 tombe au départ de la lecture.
Câblage : superdough construit ses nœuds dans le contexte du moteur et sort sur `externalInput('strudel')`,
retardé comme les pistes, puis saturation et limiteur généraux (réverbération et écho de Strudel sont ceux de superdough).

API du moteur pour une source extérieure :
```js
engine.externalInput(name)          // GainNode avant la sortie générale ; null avant init()
engine.onTransport(fn)              // fn({type:'start'|'step'|'stop', index, time, dur}) ; index = doubles croches depuis le départ ; renvoie le désabonnement
engine.setExternalSolo(on)          // coupe les pistes de la groovebox sans toucher au projet
engine.render(projet, {…, external:{solo, prepare(ctx, entrée), step(index, temps, durée), finish()}})
Zik.addWorklet(ctx, url)            // addModule à trois essais
```
Glissières et dessins : l'interprète repère `slider(nombre, min, max, pas)` et les dessins par leur place dans le texte
(`program.sliders`, `program.visuals`). La valeur d'une glissière est relue à chaque note (`ref`) ; la bouger réécrit le
nombre seul, sans réappliquer (sauf `setcpm(slider(…))`). Les notes d'un dessin portent `context.zikViz` ; la mini-notation
garde ses places (`mini.m`), d'où les sons encadrés (`Zik.strudel.live()`). Onde et spectre passent par un analyseur de
superdough (`analyze`), en direct seulement : les exports ne changent pas.

Sécurité : le morceau n'est jamais évalué. Seuls les noms de la liste blanche sont visibles, `constructor`, `__proto__`,
`prototype` sont refusés, `Function.prototype.constructor` est masqué pendant l'exécution, et un budget d'étapes coupe les
récursions. Aucun son distant (`fetch` est neutralisé dans le paquet). Limite connue : un motif volontairement démesuré
(plusieurs `fast` enchaînés, par exemple) peut encore figer l'onglet, sans rien exposer.

# Révision 3 : détails des pas, clavier MIDI, calage sans changer la hauteur, réenregistrement

Ordre de chargement actuel (index.html) : state, library, banks, sf2, import-ui, generator, code, modular, stretch, engine, export, tab-slicer, tab-modular, strudel-run, strudel-examples, strudel-play, tab-strudel, tab-code, score, tab-score, midi, ui.

## Détails d'un pas
`patterns[i].mods = { kick:{"12":{p:0.5, r:3, ra:-0.5, c:"2:4"}}, bass:{…}, slices:{…} }`, creux, clé = indice de pas.
`p` 0..1 (défaut 1) ; `r` 1..8 coups dans le pas et `ra` -1..1 (force descendante ou montante), pour la batterie et les tranches seulement ; `c` "a:b" = joue au passage a tous les b passages. Validé par state.js ; `history.commit` retire les détails des pas vides (versions 1 sans `mods` acceptées).
`Zik.steps` : get, set, move, prune, plays(motif, indice, piste, pas, passage), hits(mod, vel). Le tirage est un hachage de (motif, piste, pas, passage) : lecture depuis le début, export WAV et export MIDI donnent les mêmes coups.
Code Zik : lignes `pas <piste> <pas 1..64>=60%,x3+50,2:4 …` (aller-retour complet).

## Clavier MIDI (app/js/midi.js, Zik.midi)
Accès demandé sur clic seulement. Mélodie vers la piste affichée ; pads General MIDI (note 36+) pour la batterie et les tranches ; pédale (CC64), molette de hauteur (±2 demi-tons, `engine.bend(piste, demiTons)`), molette CC1 vers le filtre, association d'un CC à un potentiomètre (`localStorage` zik.midimap, zik.miditarget). L'enregistrement passe par le même chemin que le rond d'enregistrement.

## Calage sans changement de hauteur (app/js/stretch.js, Zik.stretch)
Code maison dans un Worker Blob (repli sur le fil principal). `run(canaux, sr, {ratio, pitch, mode:'perc'|'melo'})`, ratio 0,5..2 (rapport des durées), hauteur en demi-tons. Percussif : attaques recopiées et WSOLA ; mélodique : vocodeur de phase à verrouillage d'identité, attaques préservées. Les canaux partagent les mêmes décisions.
Projet : `slicer.mode:'perc'|'melo'|'speed'` (absent dans un ancien fichier : 'speed'), `slicer.pitch:-12..12`. Le moteur garde 8 résultats par (son, ratio, mode, hauteur), joue la version précédente pendant le calcul et met les points de coupe à l'échelle. Au-delà de 0,5..2, le reste passe par la vitesse.

## Réenregistrer la boucle
`app.resample({what, slot, fx, wrap, name})` (ui.js) : `engine.render` sur N mesures exactes, queue repliée au début ou coupée, ajout à la bibliothèque avec le tempo, ouverture dans Découpe en parts égales. Strudel n'est pas compris.

Essais : tests/M-steps.mjs, tests/M-stretch.mjs, tests/M-app.js (MIDI simulé).

## Vues du synthé

`app/js/synth-model.js` (logique pure : chaîne d'effets, carré de sons), `app/js/synth-views.js` et `app/synth-views.css`.
Cinq vues sur le même patch : Façade (défaut), Courbes, Chaîne, Carré, Câbles (`tab-modular.js`). Choix gardé dans `localStorage` `zik.synthview`.
Le carré de sons est un patch ordinaire : quatre patchs préfixés `c1-`..`c4-`, mélangés par le module `carre` (ses réglages `x`, `y`, `coin1..4`,
`nom1..4`, `vol1..4` gardent l'état du carré). Il se joue, s'enregistre et s'exporte donc comme les autres.
Ordre : synth-model, synth-views avant tab-modular. Essai : tests/G-views.js.

# Révision 4 : banques de sons, SoundFont, thèmes

## Banques et kits (`app/js/banks.js`, `import-ui.js`, `library.js`)
- Sons : champs facultatifs `bank`, `cat` (sous-dossier), `hidden` (échantillons d'un instrument). IndexedDB `zik-sons` version 2, magasin `defs`.
- Import : dossier (choix ou dépôt), `.zip` (lecteur maison, stockage et deflate par `DecompressionStream`, tailles vérifiées), fichiers, `.zikpack`, `.sf2`.
  Limites : `Zik.banks.LIMITS`. Les noms de fichiers ne servent que d'étiquettes.
- Kit : `{id:'uk-…', type:'kit', name, fill:'<kit livré>'|null, voices:{kick:[{vmax, refs:['user:…']}]}}`. Couches de force et variantes lues dans les noms (`v1`, `soft`, `rr2`).
- Instrument : `{id:'ui-…', type:'inst', name, gain, zones:[{ref, lo, hi, vlo, vhi, root, tune (cents), gain, a, h, d, s, r, ls, le}]}`.
- `Zik.banks.merge(manifest)` ajoute les uns et les autres au manifeste (`user:true`) : le projet les désigne par `kit:'uk-…'` et `smp:ui-…`.
  Dans un manifeste, un fichier peut être `user:…` : passer par `Zik.refOf`.
- Fichier de morceau `.zik.json` (anciens `.json` lus de même) : le projet, plus `sounds` (base64) et `defs` qu'il utilise (30 Mo par son, 42 Mo et 200 sons au plus, 64 Mo pour le fichier) ; un kit trop gros est laissé entier de côté, avec un message. Relu par `Zik.state.parseFile`, donnée non fiable.
  Le paquet `.zikpack` ne contient que des sons, pas les définitions.

## SoundFont (`app/js/sf2.js`)
Analyseur maison (RIFF, phdr à shdr), tout est borné. Repris : notes et forces par zone, note d'origine, accord, atténuation, boucle, enveloppe
(attaque, maintien, décroissance, relâchement), paires stéréo. Ignorés : filtres, modulateurs, LFO, couches superposées, échantillons 24 bits.

## Morceau long (révision 5)
- `patterns` : 4 à 16 (A à P), `patterns[i].name` facultatif. `chain` : 256 blocs au plus. Aides pures dans `Zik.song` (state.js) : `addPattern`, `removePattern` (recale les indices), `barStarts`, `valueAt`, `setLane`, `riser`, `fadeOut`, `TARGETS`, `setChain`, `planChain`, `remapAuto`.
- Les courbes suivent les blocs : le format reste en mesures absolues, les opérations les transforment (`remapAuto`, pure : découpe par bloc, recomposition, points redondants retirés sur les bords de bloc seulement). Changer `chain` passe par `Zik.song.setChain(p, chain, from)` (`from[i]` = ancien bloc repris, ou `null` = bloc neuf à la valeur de la console). Un changement de longueur d'un motif est rattrapé par `history.commit` (hors `raw` et `generated`), qui étire les portions. Les points au-delà de la fin du morceau sont abandonnés. Au-delà de 512 points : la frise refuse l'opération, un changement de longueur ou une suppression de motif réduit la courbe. « Vider le morceau » efface les courbes ; « nouveau style » les laisse aux mêmes numéros de mesure.
- `auto = { cible: [[mesure, valeur], …] }`, cibles `dj`, `vol`, `<piste>.cut`, `<piste>.vol` ; 512 points au plus, mesure depuis le début du morceau, interpolation linéaire, avant le premier point = sa valeur, deux points à la même mesure = saut. Courbe absente = console. Lecture du morceau seulement. Les anciens fichiers (4 motifs, sans `auto`) se chargent et sonnent comme avant.
- Moteur : `Graph.setAuto` et `Graph.autoStep` programment les mêmes rampes en direct et hors ligne (4 par double croche). Le volume général passe par le paramètre audio `level` de `zik-master` (-1 = console).
- `engine.play({mode, slot, bar, countIn})`, `engine.countingIn()`, `engine.metronome = {on, vol}` (clics en direct seulement, branchés après le limiteur), `engine.dropSlot(i)`.
- `engine.render(p, {stem:{track?, voice?}})` : sans `zik-master` ni saturation générale ; `track` isole une piste (les autres restent calculées pour la pompe et les tirages), `voice` une voix de batterie.
- `Zik.export.stems(engine, p, {mode, slot, loops, voices, exact, tail})` -> `{stems:[{name, buffer}], gain}` (gain commun : ni piste ni somme au-dessus de -1 dBFS) ; `foldTail(buffer, n)` (boucle exacte) ; `zip([{name, data}])`.
- Interface : `app/js/arrange.js` (`Zik.arrange`, frise et courbes), `app/arrange.css` ; métronome : `localStorage` `zik.metro`.
- Enregistrement de ce qu'on joue (`ui.js`, « Prise ») : chaque évènement porte sa partie (`key`), son instant brut et s'il a été joué en boucle ; le calage se choisit par partie tant que `quant` est vide. `engine.heardStep()` (doubles croches entendues depuis le premier pas, négatif au décompte) ; `history.commit(.., { take })` regroupe les écritures en une entrée, `history.squash` la clôt, `history.guard` la fait garder avant tout autre changement du motif.
- Limites : la somme des pistes par voix diffère du mixage (compression et saturation du bus batterie, non linéaires) ; la saturation générale, la compression et le limiteur ne sont pas dans les pistes ; Strudel non plus.
- Essai : `tests/R-song.js` (référence du son d'un projet d'avant : `tests/fixtures/`).

## Thèmes (`app/themes.css`)
`data-skin` (acier par défaut, sans attribut ; nuit, sable, foret, craie), `data-shade` = light ou dark réellement affiché, `data-theme` si le choix est explicite.
Uniquement des variables CSS ; contraste d'au moins 4,5 vérifié par `tests/Q-themes.js`. Choix : `localStorage` `zik.theme`, `zik.skin`.

## Sauvegarde complète (`backup.js`)

Un `.zip` sans compression : `sauvegarde.json` (`{app:'zik', type:'sauvegarde', v:1, date, current, projects:[{name,date,data}], sounds, defs, settings, left}`) et `sons/<id>` (octets bruts). `left` nomme ce qui n'a pas pu entrer. Le fichier est lu par tranches et traité comme non fiable : projets par `Zik.state.parse`, kits par `Zik.banks.checkDef`, CRC de chaque entrée, réglages limités à la liste `SETTINGS`.

La restauration n'écrase aucun projet ni son : sons identiques réutilisés (octets comparés), identifiants pris remplacés et références recâblées, noms pris suivis de « (restauré) », travail en cours ajouté comme projet. Les réglages (`localStorage`) sont remplacés. Ordre d'écriture : sons, kits, projets, réglages ; chaque échec est nommé dans le bilan.

## Mode Léger (`app/js/perf.js`, `Zik.perf`)
Choix `zik.qualite` (`auto` par défaut : Léger sur téléphone). Le moteur le lit à `init()` (`engine.light`) ; changer de mode relance le contexte audio. Réglages dans `Zik.perf.LIGHT`. Le graphe hors ligne n'est jamais léger : exports et pistes séparées ne dépendent pas du mode. La découpe redécode ses fichiers à 44,1 kHz avant d'enregistrer un son. En automatique sur ordinateur, trois signes en 12 s (sous-alimentations comptées par le navigateur, horloge audio en retard, `engine.late`) font proposer Léger.

## Mode avancé, pages et formulaire de contact

- `ui.js` : `setAdvanced` pose la classe `avance` sur `<html>`, émet `zik:avance` sur `window` et mémorise `zik.avance` (repris par la sauvegarde complète). En mode simple, `style.css` cache `#tabbtn-code`, `[data-view="cables"]` et `.adv-only` ; le synthé montre la façade sans oublier la vue mémorisée ; un bandeau `#strudelnote` signale un code Strudel encore appliqué.
- `pages.js` : fenêtres « Mentions légales » et « Contact ».
- `mesure.js` : battement toutes les 30 s tant que l'onglet est visible ou que `engine.playing`, sans accord préalable. Opposition : `zik.mesure` = `'non'` (volontairement hors de la sauvegarde complète), bouton dans les mentions ; rien non plus avec Global Privacy Control ou Do Not Track, sur claude.ai, en local, ou si `stats.php?etat=1` ne répond pas.
- `deploy/stats.php` : battements (`action=battre`, même origine, temps compté côté serveur, écart de 90 s au plus, 12 h par visite). `stats-totaux.dat` : `jours` (visites et secondes, 25 mois) et `cours` (empreinte du numéro de visite, oubliée après 30 min de silence). `stats-debit.dat` : 100 nouvelles visites par adresse et par jour, empreintes seulement, à part. Consultation par lien à usage unique, empreintes des liens et sessions dans `stats-acces.dat`. Même configuration que le contact. Essai : `tests/Y-stats.js`.
- `deploy/contact.php` : POST seulement, même origine, réponses JSON `{zik:'contact', ok, message}`. `action=ouvrir` donne un jeton daté et signé (délai minimal) ; champ piège `site_web` ; 5 messages par heure et par visiteur, 30 par jour, empreintes dans `contact-debit.dat`. Configuration : `contact-config.php`, écrit par `deploy/config-contact.py`. Les deux fichiers sont refusés par `.htaccess` et connus de `envoyer.sh`. Sans ce script (autre hôte), la page renvoie vers zik.tarkalys.com.

## Partage par lien (`app/js/share.js`, `Zik.share`)

- Adresse : `https://zik.tarkalys.com/#z1.<données>`. `z1` = version ; données = JSON du projet, deflate-raw, base64url. La partie après # n'est jamais envoyée au serveur.
- `slim(projet)` ne garde que ce qui diffère de `S.normalize({patterns:[]})` (préréglage du son pour `params`), sans les zéros ni les vides de fin de grille. Le résultat doit redonner le même `normalize`, sinon le projet entier est gardé.
- `decode(hash)` : 200 000 caractères et 1,5 Mo décompressés au plus (lecture par morceaux), puis `S.parse` comme un fichier importé.
- À l'ouverture : travail en cours enregistré sous « nom (avant un lien, date) » (confirmation si impossible), `#` retiré, `hashchange` géré. Sons personnels absents chez le destinataire remplacés et nommés. Strudel non lancé.
- Essai : `tests/Z-partage.js`.
