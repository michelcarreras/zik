/* Construit app/vendor/strudel/. À lancer depuis un dossier neuf contenant les paquets npm :
   node build.mjs <dossier node_modules> <dossier de sortie>   (voir tools/build-strudel.md) */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NM = path.resolve(process.argv[2]), OUT = path.resolve(process.argv[3]);
const esbuild = createRequire(NM + '/x.js')('esbuild');
const file = (p) => path.join(NM, p);

/* remplacement obligatoire : la construction échoue si la source a changé */
function patch(src, from, to, what) {
  if (!from.test(src)) throw new Error('correctif introuvable : ' + what);
  return src.replace(from, to);
}

const zik = {
  name: 'zik',
  setup(b) {
    // @strudel/core réduit à ce qui sert : ni repl ni evaluate (qui utilise Function)
    b.onResolve({ filter: /^@strudel\/core$/ }, () => ({ path: 'core', namespace: 'shim' }));
    b.onLoad({ filter: /.*/, namespace: 'shim' }, () => ({
      resolveDir: NM, loader: 'js',
      contents: "export * from '@strudel/pattern';\nexport * from './@strudel/core/controls.mjs';"
    }));
    b.onResolve({ filter: /^superdough$/ }, () => ({ path: file('superdough/superdough.mjs') }));
    b.onResolve({ filter: /\?audioworklet$/ }, () => ({ path: 'none', namespace: 'none' }));
    b.onLoad({ filter: /.*/, namespace: 'none' }, () => ({ contents: "export default '';", loader: 'js' }));
    // superdough ne doit jamais fermer le contexte audio de Zik
    b.onLoad({ filter: /superdough[\\/]audioContext\.mjs$/ }, (a) => ({
      loader: 'js', contents: patch(fs.readFileSync(a.path, 'utf8'), /audioContext\.close\(\);/, '', 'close()')
    }));
    b.onLoad({ filter: /pattern[\\/]index\.mjs$/ }, (a) => ({
      loader: 'js', contents: patch(fs.readFileSync(a.path, 'utf8'), /globalThis\._strudelLoaded = true;/, '', '_strudelLoaded')
    }));
    // bytebeat compile du texte avec Function : retiré
    b.onLoad({ filter: /superdough[\\/]worklets\.mjs$/ }, (a) => ({
      loader: 'js', contents: patch(fs.readFileSync(a.path, 'utf8'),
        /function getByteBeatFunc\(codetext\) \{[\s\S]*?\n\}\n/, 'function getByteBeatFunc() {\n  return () => 0;\n}\n', 'bytebeat')
    }));
  }
};

const versions = ['@strudel/pattern', '@strudel/core', '@strudel/mini', '@strudel/tonal', 'superdough', 'acorn']
  .map((p) => p + ' ' + JSON.parse(fs.readFileSync(file(p + '/package.json'))).version).join(', ');
const head = '/*! Strudel pour Zik, AGPL-3.0-or-later. Source : https://codeberg.org/uzu/strudel\n' +
  '   Versions : ' + versions + '. Construit avec tools/strudel/build.mjs, voir tools/build-strudel.md.\n' +
  '   Licences des composants : vendor/strudel/LICENSE.js */\n';

const common = { bundle: true, minify: true, format: 'iife', target: 'es2022', legalComments: 'none', charset: 'utf8',
  nodePaths: [NM], plugins: [zik], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' };
fs.mkdirSync(OUT, { recursive: true });
await esbuild.build({ ...common, entryPoints: [path.join(HERE, 'entry.mjs')], globalName: 'ZikStrudel',
  outfile: path.join(OUT, 'strudel.js'), define: { ...common.define, fetch: '__zikSansReseau' },
  banner: { js: head + '(function(){function __zikSansReseau(){return Promise.reject(new Error("reseau"))}' },
  footer: { js: 'window.ZikStrudel=ZikStrudel;})();' } });
await esbuild.build({ ...common, entryPoints: [file('superdough/worklets.mjs')], outfile: path.join(OUT, 'worklets.js'), banner: { js: head } });

for (const f of ['strudel.js', 'worklets.js']) {
  const s = fs.readFileSync(path.join(OUT, f), 'utf8');
  const bad = s.match(/\beval\(|\bnew Function\b|[^.\w$]Function\(["'`a-z]/g);
  if (bad) throw new Error(f + ' contient ' + bad.join(' '));
  console.log(f, (s.length / 1024).toFixed(0) + ' Kio');
}

/* licences */
const agpl = fs.readFileSync(path.join(HERE, '../../LICENSE'), 'utf8');
const others = ['acorn', 'fraction.js', 'nanostores', 'chord-voicings', '@tonaljs/tonal'].map((p) => {
  const dir = file(p), j = JSON.parse(fs.readFileSync(dir + '/package.json'));
  const lic = fs.readdirSync(dir).find((n) => /^licen[sc]e/i.test(n));
  const who = typeof j.author === 'string' ? j.author : (j.author && j.author.name) || '';
  return '--- ' + p + ' ' + j.version + ' (' + j.license + ') ' + who + '\n' + (lic ? fs.readFileSync(dir + '/' + lic, 'utf8') : '');
});
fs.writeFileSync(path.join(OUT, 'LICENSE.js'), head + '/*\nStrudel, superdough : Copyright (C) Strudel contributors, AGPL-3.0-or-later.\n\n' +
  (agpl + '\n\n' + others.join('\n\n')).replace(/\*\//g, '* /') + '\n*/\n');
