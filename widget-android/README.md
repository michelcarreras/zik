# Zik Visu : application Android

La visualisation du site en plein écran, avec un widget qui l’ouvre. Son : sortie du téléphone (`Visualizer`, session 0), sinon le micro. Aucune permission réseau.

Le moteur et les visuels viennent de `app/vendor/butterchurn/`, copiés à la fabrication (`fabriquer.sh`, sans Gradle). La clé de signature n’est pas dans le dépôt ; une mise à jour doit être signée avec la même, avec un `versionCode` plus grand.
