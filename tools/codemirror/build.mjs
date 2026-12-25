/* Construit app/vendor/codemirror/. À lancer avec le dossier node_modules des paquets npm :
   node build.mjs <dossier node_modules> <dossier de sortie>   (voir tools/build-codemirror.md) */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NM = path.resolve(process.argv[2]), OUT = path.resolve(process.argv[3]);
const esbuild = createRequire(NM + '/x.js')('esbuild');

const out = await esbuild.build({
  entryPoints: [path.join(HERE, 'entry.mjs')], bundle: true, minify: true, write: false, metafile: true,
  format: 'iife', globalName: 'ZikCM', nodePaths: [NM], legalComments: 'none', charset: 'utf8', target: 'es2020'
});
const code = out.outputFiles[0].text;
if (/\beval\(|new Function\b/.test(code)) throw new Error('eval ou new Function dans le paquet');

const names = [...new Set(Object.keys(out.metafile.inputs).map((f) => /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f)).filter(Boolean).map((m) => m[1]))].sort();
const pkg = (n) => JSON.parse(fs.readFileSync(path.join(NM, n, 'package.json')));
const head = '/*! CodeMirror pour Zik, licence MIT. Source : https://codemirror.net\n   Versions : ' +
  names.map((n) => n + ' ' + pkg(n).version).join(', ') + '.\n   Licences : vendor/codemirror/LICENSE.txt */\n';
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'codemirror.js'), head + code);
fs.writeFileSync(path.join(OUT, 'LICENSE.txt'), names.map((n) => {
  const dir = path.join(NM, n), lic = fs.readdirSync(dir).find((f) => /^licen[sc]e/i.test(f));
  return '--- ' + n + ' ' + pkg(n).version + ' (' + pkg(n).license + ')\n' + (lic ? fs.readFileSync(path.join(dir, lic), 'utf8') : '');
}).join('\n\n'));
console.log('codemirror.js', (code.length / 1024).toFixed(0) + ' Kio', names.join(' '));
