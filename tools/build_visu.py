#!/usr/bin/env python3
"""Fabrique app/vendor/butterchurn/ depuis les paquets npm butterchurn (le moteur MilkDrop pour le navigateur, MIT)
et butterchurn-presets (MIT).  python3 -I tools/build_visu.py   (réseau)

Les équations des visuels sont livrées en texte, que le moteur transforme en code à l'exécution. La CSP du site
l'interdit, à raison : on les écrit ici en vraies fonctions, après avoir vérifié qu'elles ne contiennent que du
calcul, et on retire du moteur les endroits qui fabriquaient du code."""
import base64
import hashlib
import io
import json
import re
import tarfile
import urllib.request
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'app' / 'vendor' / 'butterchurn'
ENGINE = ('butterchurn', '2.6.7', 'BJiRA8L0L2+84uoG2SSfkp0kclBuN+vQKf217pK7pMlwEO2ZEg3MtO2/o+l8Qpr8Nbejg8tmL1ZHD1jmhiaaqg==')
PRESETS = ('butterchurn-presets', '2.4.7', '4MdM8ripz/VfH1BCldrIKdAc/1ryJFBDvqlyow6Ivo1frwj0H3duzvSMFC7/wIjAjxb1QpwVHVqGqS9uAFKhpg==')

# Choisis parmi les calmes : ni éclairs, ni sauts de luminosité d'une image à l'autre.
# (fichier dans le paquet, titre affiché, auteurs tels que notés dans le nom d'origine)
CHOIX = [
    ('Martin - liquid arrows', 'Liquid arrows', 'Martin'),
    ('martin - witchcraft reloaded', 'Witchcraft reloaded', 'Martin'),
    ('Eo.S. + Phat - cubetrace - v2', 'Cubetrace', 'Eo.S. et Phat'),
    ('martin - The Bridge of Khazad-Dum', 'The bridge of Khazad-Dum', 'Martin'),
    ('martin, flexi, fishbrain + sto - enterstate [random mashup]', 'Enterstate', 'Martin, Flexi, Fishbrain et Sto'),
    ('_Mig_085', 'Mig 085', 'Mig'),
    ('martin [shadow harlequins shape code] - fata morgana', 'Fata morgana', 'Martin'),
    ('martin - ghost city', 'Ghost city', 'Martin'),
    ('_Aderrasi - Wanderer in Curved Space - mash0000 - faclempt kibitzing meshuggana schmaltz (Geiss color mix)',
     'Wanderer in curved space', 'Aderrasi et Geiss'),
]

# Choisis parmi les moins coûteux (mesurés un par un sans carte graphique) : montrés partout, téléphone compris.
# Ceux de CHOIX sont plus lourds : marqués « lourd », le téléphone et Zik Visu les laissent de côté.
LEGERS = [
    ('Geiss - Beat Dots 2', 'Beat dots', 'Geiss'),
    ('Geiss - MicroCheckers 3', 'Micro checkers', 'Geiss'),
    ('Rovastar + Geiss - Hurricane Nightmare (Gold Chrome Mix)', 'Hurricane nightmare', 'Rovastar et Geiss'),
    ('Aderrasi - Songflower (Moss Posy)', 'Songflower', 'Aderrasi'),
    ('Bmelgren - Pentultimate Nerual Slipstream (Tweak 2)', 'Neural slipstream', 'Bmelgren'),
    ('Rovastar - Sunflower Passion (Simple Mix)', 'Sunflower passion', 'Rovastar'),
    ('flexi - the prayerwheel', 'The prayerwheel', 'Flexi'),
    ('flexi + goody - the prayerwheel - misplaced prayers', 'Misplaced prayers', 'Flexi et Goody'),
    ('Aderrasi - Causeway of Dreams (Point Mix)', 'Causeway of dreams', 'Aderrasi'),
    ('Ishan - Anuera', 'Anuera', 'Ishan'),
    ('Aderrasi - Bitterfeld (Crystal Border Mix)', 'Bitterfeld', 'Aderrasi'),
    ('Phat_Eo.S. - our own personal demon', 'Our own personal demon', 'Phat et Eo.S.'),
    ('Krash - Swelling Spiral 2', 'Swelling spiral', 'Krash'),
    ('beta106i - Potion of Ink', 'Potion of ink', 'beta106i'),
    ('Eo.S. - Gases Beyond', 'Gases beyond', 'Eo.S.'),
    ('PieturP - IT_MIGHT_BE_EVIL_phat_remix', 'It might be evil', 'PieturP et Phat'),
    ('Krash + Rovastar - Rainbow Orb', 'Rainbow orb', 'Krash et Rovastar'),
    ('ORB - Slippery Snakes', 'Slippery snakes', 'ORB'),
]

# tout ce qu'une équation a le droit de nommer, hors des champs de son objet « a »
MOTS = {'a', 'b', 'c', 'd', 'var', 'for', 'do', 'while', 'Math', 'above', 'below', 'equal', 'bnot', 'div', 'mod', 'pow',
        'sqr', 'sqrt', 'randint'}


def package(name, version, sha):
    data = urllib.request.urlopen(f'https://registry.npmjs.org/{name}/-/{name}-{version}.tgz').read()
    assert base64.b64encode(hashlib.sha512(data).digest()).decode() == sha, f'{name} : empreinte inattendue'
    tar = tarfile.open(fileobj=io.BytesIO(data))
    return lambda path: tar.extractfile('package/' + path).read().decode('utf-8')


def function(code):
    """Le texte d'une équation, vérifié puis mis dans une fonction."""
    assert not re.search(r'`|=>|//|/\*|\\', code), 'équation inattendue'
    assert all(s == '"new"' for s in re.findall(r'"[^"]*"|\'[^\']*\'', code)), 'chaîne inattendue'
    bare = re.sub(r'"new"', '0', code)
    assert not re.search(r'[\'"]', bare), 'guillemet seul'
    for word in re.findall(r'(?<![\w$.])([A-Za-z_$][\w$]*)', bare):
        assert word in MOTS, f'mot inattendu dans une équation : {word}'
    for member in re.findall(r'\.\s*([A-Za-z_$][\w$]*)', bare):
        assert member not in ('constructor', 'prototype', '__proto__'), 'accès interdit'
    return 'function(a){' + code + '\nreturn a;}'


def value(o):
    """Un visuel en JavaScript : du JSON, sauf les équations qui deviennent des fonctions."""
    if isinstance(o, dict):
        parts = []
        for k, v in o.items():
            if k.endswith('_eqs_str'):
                name = k[:-4]
                parts.append(f'{name}:' + (function(v) if v else "''"))
            else:
                parts.append(json.dumps(k) + ':' + value(v))
        return '{' + ','.join(parts) + '}'
    if isinstance(o, list):
        return '[' + ',\n'.join(value(v) for v in o) + ']'
    return json.dumps(o)


def preset(p):
    # le moteur ne complète plus rien quand les fonctions sont déjà là
    p.setdefault('pixel_eqs_str', '')
    for wave in p['waves']:
        wave.setdefault('point_eqs_str', '')
    for part in p['shapes'] + p['waves']:
        if not part['baseVals'].get('enabled'):
            for k in [k for k in part if k.endswith('_eqs_str')]:
                del part[k]
    return value(p)


def main():
    engine, presets = package(*ENGINE), package(*PRESETS)
    source = engine('lib/butterchurn.min.js')
    source, n = re.subn(r'\bnew Function\(', 'zikSansCode(', source)
    assert n == 8, f'fabriques de code : {n} au lieu de 8'
    assert not re.search(r'\beval\b|\bFunction\s*\(', source), 'il reste eval ou Function'
    source = re.sub(r'\n//# sourceMappingURL=\S+\s*$', '\n', source)
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'butterchurn.js').write_text(
        f'/* butterchurn {ENGINE[1]} (Jordan Berg), licence MIT, texte dans LICENSE.txt.\n'
        '   Fichier produit par tools/build_visu.py : ne pas modifier à la main. */\n'
        "window.zikSansCode = function () { throw new Error('Visuel non préparé : le site ne fabrique pas de code.'); };\n"
        + source, encoding='utf-8')
    out = []
    for name, title, authors in CHOIX + LEGERS:
        p = json.loads(presets(f'presets/converted/{name}.json'))
        heavy = 'lourd:1,' if (name, title, authors) in CHOIX else ''
        out.append('{titre:%s,auteurs:%s,%svisuel:%s}' % (json.dumps(title), json.dumps(authors), heavy, preset(p)))
    (OUT / 'visuels.js').write_text(
        f'/* Visuels MilkDrop tirés de butterchurn-presets {PRESETS[1]} (MIT), œuvres des auteurs nommés.\n'
        '   Fichier produit par tools/build_visu.py : ne pas modifier à la main. */\n'
        'window.zikVisuels = [\n' + ',\n'.join(out) + '\n];\n', encoding='utf-8')
    (OUT / 'LICENSE.txt').write_text(
        f'butterchurn {ENGINE[1]} (https://github.com/jberg/butterchurn)\n\n' + engine('LICENSE')
        + f'\n\nbutterchurn-presets {PRESETS[1]} (https://github.com/jberg/butterchurn-presets)\n\n' + presets('LICENSE')
        + '\n\nVisuels repris et leurs auteurs :\n' + ''.join(f'- {t} : {a}\n' for _, t, a in CHOIX + LEGERS), encoding='utf-8')
    for f in sorted(OUT.iterdir()):
        print(f.name, f.stat().st_size)


if __name__ == '__main__':
    main()
