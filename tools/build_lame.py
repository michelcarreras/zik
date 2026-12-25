#!/usr/bin/env python3
"""Fabrique app/vendor/lamejs/ (encodeur MP3) depuis le paquet npm @breezystack/lamejs, version entretenue de
lamejs (LGPL 3.0).  python3 -I tools/build_lame.py   (réseau, et textes des licences de /usr/share/common-licenses)

Le paquet est vérifié contre son empreinte, puis dist/lamejs.js (non minifié) est repris tel quel : seule la
dernière instruction « export » est remplacée, et le tout est placé dans une fonction, dont le texte sert aussi
à créer le Worker (aucune requête, donc utilisable partout)."""
import base64
import hashlib
import io
import re
import tarfile
import urllib.request
from pathlib import Path

VERSION = '1.2.7'
URL = f'https://registry.npmjs.org/@breezystack/lamejs/-/lamejs-{VERSION}.tgz'
SHA512 = '6wc7ck65ctA75Hq7FYHTtTvGnYs6msgdxiSUICQ+A01nVOWg6rqouZB8IdyteRlfpYYiFovkf67dIeOgWIUzTA=='
OUT = Path(__file__).resolve().parent.parent / 'app' / 'vendor' / 'lamejs'
COMMON = Path('/usr/share/common-licenses')


def main():
    data = urllib.request.urlopen(URL).read()
    assert base64.b64encode(hashlib.sha512(data).digest()).decode() == SHA512, 'empreinte du paquet inattendue'
    with tarfile.open(fileobj=io.BytesIO(data)) as tar:
        read = lambda name: tar.extractfile('package/' + name).read().decode('utf-8')
        source, notice = read('dist/lamejs.js'), read('LICENSE')
    body, n = re.subn(r'\nexport \{\n\s*Sr as Mp3Encoder,\n\s*dr as WavHeader,\n\s*fa as default\n\};\s*$', '\n', source)
    assert n == 1, 'fin du fichier inattendue'
    assert not re.search(r'\beval\b|\bFunction\s*\(|^import\b', body, re.M), 'eval, Function ou import dans le paquet'
    OUT.mkdir(parents=True, exist_ok=True)
    head = f'''/* Encodeur MP3 : @breezystack/lamejs {VERSION}, version entretenue de lamejs (Alex Zhukov), portage de LAME.
   Licence LGPL 3.0, texte dans LICENSE.txt. Sources : https://github.com/shijinyu/lamejs
   Fichier produit par tools/build_lame.py : ne pas modifier à la main. */
window.zikLame = function () {{
'use strict';
'''
    (OUT / 'lame.js').write_text(head + body + 'return { Mp3Encoder: Sr };\n};\n', encoding='utf-8')
    texts = [f'@breezystack/lamejs {VERSION} (https://github.com/shijinyu/lamejs), licence LGPL 3.0.\n'
             'Avis joint au paquet :\n\n' + notice]
    texts += [(COMMON / name).read_text(encoding='utf-8') for name in ('LGPL-3', 'GPL-3')]
    (OUT / 'LICENSE.txt').write_text(('\n\n' + '-' * 72 + '\n\n').join(texts), encoding='utf-8')
    print('écrit :', OUT)


if __name__ == '__main__':
    main()
