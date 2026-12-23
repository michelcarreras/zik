#!/usr/bin/env python3
"""Chaque son des manifestes se retrouve à l'identique dans dist/.  python3 tools/pack.py && python3 tests/J-packs.py"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC, OUT = ROOT / 'app' / 'samples', ROOT / 'dist' / 'samples'


def paths(x):
    if isinstance(x, str):
        if x.lower().endswith(('.wav', '.mp3')):
            yield x
    elif isinstance(x, (dict, list)):
        for v in (x.values() if isinstance(x, dict) else x):
            yield from paths(v)


index = json.loads((OUT / 'packs' / 'index.json').read_text(encoding='utf-8'))
refs, bad = set(), []
for name in ('manifest-electronic.json', 'manifest-acoustic.json'):
    refs.update(paths(json.loads((SRC / name).read_text(encoding='utf-8'))))
    if (SRC / name).read_bytes() != (OUT / name).read_bytes():
        bad.append(name)
for ref in sorted(refs):
    source = (SRC / ref).read_bytes()
    if ref in index:
        pack, offset, length = index[ref]
        with open(OUT / 'packs' / pack, 'rb') as f:
            f.seek(offset)
            data = f.read(length)
    else:
        data = (OUT / ref).read_bytes() if ref.startswith('ir/') and (OUT / ref).is_file() else None
    if data != source:
        bad.append(ref)
print(('ÉCHEC ' if bad or not refs else 'OK   ') + f'{len(refs)} chemins, {len(bad)} différents', bad[:5] if bad else '')
sys.exit(1 if bad or not refs else 0)
