#!/usr/bin/env python3
"""Fabrique widget-android/assets/visuels.js : les préréglages MilkDrop de l'application, pris dans le paquet npm
butterchurn-presets (MIT) parmi les moins coûteux à calculer (mesurés un par un, sans carte graphique).
python3 -B widget-android/choisir_visuels.py   (réseau). Le calcul de sûreté est celui de tools/build_visu.py."""
import json
import sys
from pathlib import Path

ICI = Path(__file__).resolve().parent
sys.path.insert(0, str(ICI.parent / 'tools'))
import build_visu as B

# (fichier dans le paquet, titre affiché, auteurs tels que notés dans le nom d'origine)
CHOIX = [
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


def main():
    paquet = B.package(*B.PRESETS)
    out = []
    for nom, titre, auteurs in CHOIX:
        p = json.loads(paquet(f'presets/converted/{nom}.json'))
        out.append('{titre:%s,auteurs:%s,visuel:%s}' % (json.dumps(titre), json.dumps(auteurs), B.preset(p)))
    (ICI / 'assets' / 'visuels.js').write_text(
        f'/* Visuels MilkDrop tirés de butterchurn-presets {B.PRESETS[1]} (MIT), œuvres des auteurs nommés.\n'
        '   Fichier produit par widget-android/choisir_visuels.py : ne pas modifier à la main. */\n'
        'window.zikVisuels = [\n' + ',\n'.join(out) + '\n];\n', encoding='utf-8')


if __name__ == '__main__':
    main()
