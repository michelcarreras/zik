# Construire `app/vendor/codemirror/`

CodeMirror 6 (licence MIT, https://codemirror.net) est l'éditeur de l'onglet Code, côté Strudel.
Dans un dossier neuf, hors du dépôt, sans exécuter les scripts d'installation des paquets :

```sh
mkdir /tmp/cm-build && cd /tmp/cm-build
echo '{ "private": true }' > package.json
npm i --ignore-scripts --no-audit --no-fund --save-exact \
  @codemirror/state@6.7.6 @codemirror/view@6.44.5 @codemirror/commands@6.11.2 @codemirror/language@6.13.1 \
  @codemirror/lang-javascript@6.2.5 @lezer/highlight@1.2.5 esbuild@0.28.2
node CHEMIN_DU_DEPOT/tools/codemirror/build.mjs node_modules CHEMIN_DU_DEPOT/app/vendor/codemirror
```

Un seul nom global : `window.ZikCM`. Après une mise à jour : `node tests/L-strudel.js` puis `node tests/AO-strudel-editeur.js`.
