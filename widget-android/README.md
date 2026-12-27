# Zik Visu : application Android

La visualisation du site en plein écran, avec un widget qui l’ouvre. Son : sortie du téléphone (`Visualizer`, session 0), sinon le micro. Aucune permission réseau.

Douze effets classiques écrits ici (`assets/effets.js`) et des préréglages MilkDrop légers (`assets/visuels.js`, produit par `choisir_visuels.py`). Le moteur MilkDrop vient de `app/vendor/butterchurn/`, copié à la fabrication (`fabriquer.sh`, sans Gradle). La clé de signature n’est pas dans le dépôt ; une mise à jour doit être signée avec la même, avec un `versionCode` plus grand.
