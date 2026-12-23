# Construire `app/vendor/strudel/`

Strudel est publié sous AGPL-3.0-or-later. Source : https://codeberg.org/uzu/strudel

Versions utilisées : `@strudel/pattern` 1.3.0, `@strudel/core` 1.3.0, `@strudel/mini` 1.3.0, `@strudel/tonal` 1.3.0,
`superdough` 1.4.0, `acorn` 8.19.2, `esbuild` 0.28.2.

Dans un dossier neuf, hors du dépôt, sans exécuter les scripts d'installation des paquets :

```sh
mkdir /tmp/strudel-build && cd /tmp/strudel-build
echo '{ "private": true }' > package.json
npm i --ignore-scripts --no-audit --no-fund --save-exact \
  @strudel/pattern@1.3.0 @strudel/core@1.3.0 @strudel/mini@1.3.0 @strudel/tonal@1.3.0 \
  superdough@1.4.0 acorn@8.19.2 esbuild@0.28.2
node CHEMIN_DU_DEPOT/tools/strudel/build.mjs node_modules CHEMIN_DU_DEPOT/app/vendor/strudel
```

Avec `--ignore-scripts`, esbuild utilise tout de même son binaire, installé comme dépendance optionnelle.

Le script (`tools/strudel/build.mjs`, entrée `tools/strudel/entry.mjs`) applique ces écarts avec les paquets d'origine,
et s'arrête si l'un d'eux ne s'applique plus :

- `@strudel/core` réduit aux motifs et aux réglages : ni `repl` ni `evaluate` (qui utilise `Function`) ;
- `superdough` ne ferme plus le contexte audio qu'on lui donne ;
- le processeur « bytebeat », qui compile du texte, est vidé ;
- `fetch` est remplacé par un refus : le paquet ne fait aucune requête ;
- les worklets sont écrits dans un fichier à part, `worklets.js` ;
- un seul nom global : `window.ZikStrudel`.

Il vérifie enfin que les fichiers produits ne contiennent ni `eval(` ni `new Function`, et écrit `LICENSE.js`.
Après une mise à jour : `node tests/L-strudel.js` puis `node tests/I-sandbox.js`.
