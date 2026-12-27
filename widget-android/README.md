# Zik Visu : application Android

La visualisation du site en plein écran, avec un widget qui l’ouvre. Son : sortie du téléphone (`Visualizer`, session 0), sinon le micro. Aucune permission réseau.

Les visuels sont ceux du site : effets classiques (`app/js/visu-effets.js`) et MilkDrop de `app/vendor/butterchurn/` sans les lourds, copiés à la fabrication (`fabriquer.sh`, sans Gradle). La clé de signature n’est pas dans le dépôt ; une mise à jour doit être signée avec la même, avec un `versionCode` plus grand.
