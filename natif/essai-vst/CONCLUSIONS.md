# Essai VST3 en Rust : conclusions

24 décembre 2026. Question posée : Rust peut-il porter un Zik natif sous Windows avec des plugins VST3, ou faut-il prendre C++ et JUCE ?

**Réponse : oui, Rust tient la route.** Rien dans l'essai n'oblige à passer à JUCE. Trois points sont à régler avant un vrai logiciel (plus bas), et le clavier MIDI n'a jamais été essayé.

## Ce qui a tourné

| | PC de Tototo | Windows en ligne (GitHub Actions) |
|---|---|---|
| Machine | Windows 11 26H2, Snapdragon X (ARM) | Windows Server 2025, carte son virtuelle |
| Plugin | Vital 1.6.4 | Surge XT 1.3.4, Dexed 1.1.1 |
| Fenêtre du plugin | s'affiche et réagit bien | s'affiche (captures vérifiées) |
| Son | entendu | mesuré, ni muet ni saturé |
| Retard | pas gênant, sauf en Bluetooth | non mesurable |
| Charge du traitement | 1,2 % | 0,1 à 0,5 % |
| Plantage provoqué | non rapporté | la fenêtre de commande survit et recharge |

Une seule machine réelle, un seul plugin dessus, et une seule réponse sur le retard, donnée à l'oreille.

## À régler avant un vrai logiciel

1. **Le flux audio peut mourir en route.** Sur le PC de Tototo, à 19:26 : « The stream configuration is no longer valid and must be rebuilt », deux fois. Le mini-programme ne reconstruit pas le flux : il faut recharger le plugin. La cause la plus probable est un changement de sortie son (passage des écouteurs Bluetooth à autre chose), ce que le journal ne prouve pas. Zik devra rouvrir le son tout seul, sans perdre le plugin ni ses réglages.
2. **Coupure à l'ouverture de la fenêtre du plugin.** Un traitement de 68 ms chez Tototo, 98 ms avec Surge XT, au lieu de 10 ms disponibles. vst3-host garde le verrou du plugin pendant qu'il crée la fenêtre (`PluginWindow::open`), c'est l'explication très probable. À corriger dans la bibliothèque ou en gérant la fenêtre nous-mêmes.
3. **Le PC est en ARM, le programme en x64.** L'essai a donc tourné par l'émulation de Windows, sans difficulté visible. Garder le x64 est le choix simple : un processus ARM64 pur ne peut pas charger un plugin x64, et beaucoup de VST n'existent qu'en x64. Si l'émulation devenait trop lourde, on peut compiler la fenêtre principale en ARM64 et laisser le moteur des plugins en x64, puisque ce sont déjà deux processus. Microsoft propose aussi [Arm64EC](https://learn.microsoft.com/en-us/windows/arm/arm64ec), prévu pour ce cas, non étudié ici en Rust.

## Jamais essayé

- Un clavier MIDI (aucun n'était branché, ni chez Tototo ni en ligne).
- Plusieurs plugins à la fois, un effet, la sauvegarde des réglages d'un plugin.
- L'ASIO et les petits tampons. Le tampon automatique est de 480 trames, soit 10 ms à 48 kHz.
- Le redimensionnement de la fenêtre du plugin à la souris. D'après le code de vst3-host, il n'est pas transmis au plugin.

## Choix à garder

- Le plugin vit dans un processus à part, avec sa fenêtre, le son et le MIDI. L'isolation fournie par vst3-host n'affiche pas les fenêtres sous Windows, d'où notre propre processus.
- Dans un vrai Zik, plusieurs plugins devront être mélangés avec le reste du morceau. Soit ils partagent un même moteur, et un plantage les coupe tous, soit chacun a le sien et il faut faire passer le son d'un processus à l'autre. Cette question d'architecture vient en premier, et l'essai n'y répond pas.
- `vst3-host` 0.12.0 est jeune : version épinglée, et prévoir de la corriger nous-mêmes au besoin.
- Prévenir que le Bluetooth ajoute un retard que Zik ne peut pas supprimer. Pour jouer en direct : filaire ou haut-parleurs.
