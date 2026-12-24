#!/usr/bin/env python3
"""Produit dist/ : copie de app/ où les sons sont regroupés en un paquet par kit ou instrument.
Les réverbérations (samples/ir) restent des fichiers séparés.  python3 tools/pack.py"""
import json
import re
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP, DIST = ROOT / 'app', ROOT / 'dist'


def main():
    if DIST.exists():
        shutil.rmtree(DIST)
    samples = APP / 'samples'
    folders = sorted((d for group in ('acoustic', 'electronic', 'instruments')
                      for d in (samples / group).iterdir() if d.is_dir()), key=lambda d: d.as_posix())
    packed = {d.relative_to(APP).as_posix() for d in folders}
    shutil.copytree(APP, DIST, ignore=lambda d, names: [
        n for n in names if (Path(d) / n).relative_to(APP).as_posix() in packed])
    for group in ('acoustic', 'electronic', 'instruments'):
        g = DIST / 'samples' / group
        if g.exists() and not any(g.iterdir()):
            g.rmdir()
    # les scripts PHP restent hors d'app/ : un hôte sans PHP n'en a que faire
    for name in ('contact.php', 'stats.php'):
        shutil.copy2(ROOT / 'deploy' / name, DIST / name)
    out = DIST / 'samples' / 'packs'
    out.mkdir()
    index = {}
    for d in folders:
        files = sorted((f for f in d.rglob('*') if f.is_file()), key=lambda f: f.as_posix())
        if not files:
            continue
        ext = {f.suffix for f in files}
        assert ext in ({'.wav'}, {'.mp3'}), f'{d} : extensions mêlées ou inattendues {ext}'
        name = d.name + ext.pop()
        assert not (out / name).exists(), f'deux dossiers nommés {d.name}'
        offset = 0
        with open(out / name, 'wb') as pack:
            for f in files:
                data = f.read_bytes()
                pack.write(data)
                index[f.relative_to(samples).as_posix()] = [name, offset, len(data)]
                offset += len(data)
    (out / 'index.json').write_text(json.dumps(index, sort_keys=True, separators=(',', ':')), encoding='utf-8')

    page = DIST / 'index.html'
    html, n = re.subn(r'(<meta name="claude:search"[^>]*>\n)', r'\1<meta name="zik-packs" content="1">\n',
                      page.read_text(encoding='utf-8'), count=1)
    assert n == 1, 'balise claude:search introuvable dans index.html'
    page.write_text(html, encoding='utf-8')

    all_files = [f for f in DIST.rglob('*') if f.is_file()]
    print(f'dist : {len(all_files)} fichiers, {sum(f.stat().st_size for f in all_files) / 1048576:.2f} Mio')


if __name__ == '__main__':
    main()
