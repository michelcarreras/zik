# Zik byMdS

Faire de la musique dans le navigateur, surtout électro mais pas seulement. Gratuit, sans compte, rien à installer.

**[Ouvrir Zik byMdS](https://zik.tarkalys.com)** · [Version Windows](https://zik.tarkalys.com/windows.html) · [Zik Visu pour Android](https://github.com/michelcarreras/zik/releases/tag/zik-visu-1.4)

[![Mise en ligne](https://github.com/michelcarreras/zik/actions/workflows/mise-en-ligne.yml/badge.svg)](https://github.com/michelcarreras/zik/actions)
![Version Windows](https://img.shields.io/badge/Windows-v0.7.1-orange)
![Téléchargements](https://img.shields.io/github/downloads/michelcarreras/zik/total?label=t%C3%A9l%C3%A9chargements)
![Licence](https://img.shields.io/badge/licence-AGPL--3.0-orange)
![Plateformes](https://img.shields.io/badge/plateformes-Web%20%7C%20Windows%20%7C%20Android-blue)

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/images/groovebox-clair.png">
  <img src="docs/images/groovebox-sombre.png" alt="La groovebox : les motifs, l'arrangement, la grille de batterie et les notes de basse">
</picture>

Choisissez un style, cliquez sur « Créer », puis changez ce qui vous plaît. La batterie, la basse, les accords et la mélodie se règlent sur une grille, les motifs s'enchaînent sur une frise, et le tout s'exporte en WAV, MP3 ou MIDI.

<table>
  <tr>
    <td width="50%"><img src="docs/images/synthe.png" alt="Le synthé et ses potentiomètres"><br><b>Synthé.</b> Fabriquer ses sons, au potentiomètre ou à la courbe.</td>
    <td width="50%"><img src="docs/images/partition.png" alt="La mélodie écrite sur une portée en clé de sol"><br><b>Partition.</b> La mélodie sur une vraie portée.</td>
  </tr>
  <tr>
    <td><img src="docs/images/code.png" alt="L'onglet Code avec ses curseurs et son aide-mémoire"><br><b>Code.</b> Écrire la musique en texte, en langage Zik ou en Strudel.</td>
    <td><img src="docs/images/visualisation.jpg" alt="Un visuel animé par la musique"><br><b>Visualisation.</b> Des formes à la Winamp qui suivent le son.</td>
  </tr>
</table>

## Aussi

- 9 styles de départ, de la house à l'ambient, avec les parties qu'on garde bloquées pendant qu'on relance le reste.
- Enregistrement de ce qu'on joue au clavier, recalé ensuite sur la noire, la croche ou la double croche.
- Jusqu'à 16 motifs, des courbes d'automation et des effets à jouer en direct (arrêt de bande, hachoir).
- 8 kits et 6 instruments, vos propres sons à découper, et les SoundFont.
- Claviers MIDI, deux à la fois si on veut.
- Un morceau se partage par un simple lien et s'ouvre aussi sur téléphone.

La version Windows et Zik Visu sont encore à l'essai.

[Quelques précisions](docs/guide.md) · [Développement et mise en ligne](docs/developpement.md) · [Architecture](ARCHITECTURE.md)

<details>
<summary>Licences du code, des sons et des bibliothèques</summary>

Le code est sous licence AGPL 3.0 (voir [LICENSE](LICENSE)).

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

</details>
