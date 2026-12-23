#!/usr/bin/env python3
"""Contrôle des sorties du lot A. Usage : python3 -I tests/A-check.py"""
import json, os, subprocess, sys
import numpy as np
import soundfile as sf

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.append(os.path.join(ROOT, 'tools'))
sys.dont_write_bytecode = True
import build_acoustic as B  # noqa: E402  (notre propre script : mesures de niveau et de hauteur)

S = os.path.join(ROOT, 'app', 'samples')
VOICES = 'kick snare clap chh ohh tom perc ride'.split()
errors, warns, listed = [], [], set()


def check(ok, msg):
    if not ok:
        errors.append(msg)


def read(rel):
    path = os.path.join(S, rel)
    listed.add(rel)
    if not os.path.isfile(path):
        errors.append(f'absent : {rel}')
        return None
    if rel.endswith('.wav'):
        info = sf.info(path)
        check(info.samplerate == 44100 and info.subtype == 'PCM_16', f'format {rel}')
        x, _ = sf.read(path, dtype='float64', always_2d=True)
    else:
        # nombre de canaux d'origine : un fichier mono est joué tel quel par le navigateur
        ch = int(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=channels', '-of', 'csv=p=0', path],
                                capture_output=True, check=True, timeout=60).stdout.split()[0])
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ar', '44100', '-'],
                             capture_output=True, check=True, timeout=60).stdout
        x = np.frombuffer(raw, '<f4').reshape(-1, ch).astype(float)
    a = np.abs(x)
    check(np.isfinite(x).all(), f'NaN {rel}')
    check(a.max() <= 10 ** (-.5 / 20), f'crête trop haute {rel} : {20 * np.log10(a.max()):.2f} dB')
    check(a.max() > .05, f'trop faible {rel}')
    check(np.sum(a >= .999) == 0, f'écrêtage {rel}')
    check(np.abs(x.mean(0)).max() < .002, f'composante continue {rel} : {np.abs(x.mean(0)).max():.4f}')
    check(a[-20:].max() < .01, f'fin non fondue {rel}')
    if rel.endswith('.wav'):
        i = int(np.argmax(a.max(1) > a.max() * .051))
        check(i <= 44, f'attaque à {i / 44.1:.2f} ms : {rel}')
    return x


man = json.load(open(os.path.join(S, 'manifest-acoustic.json'), encoding='utf-8'))
check([k['id'] for k in man['kits']] == ['club', 'rouille', 'poussiere'], 'liste des kits')
table = {}
for kit in man['kits']:
    check(list(kit['voices']) == VOICES, f'voix {kit["id"]}')
    for v, d in kit['voices'].items():
        check(0 < d['gain'] <= 1.6, f'gain {kit["id"]} {v}')
        vm = [l['vmax'] for l in d['layers']]
        check(vm == sorted(vm) and vm[-1] == 1, f'vmax {kit["id"]} {v}')
        peaks, loud = [], []
        for layer in d['layers']:
            xs = [x for x in map(read, layer['files']) if x is not None]
            peaks.append(max(20 * np.log10(np.abs(x).max()) for x in xs))
            loud = [B.kloud(x) for x in xs]
        check(peaks[-1] > -1.5, f'crête couche forte {kit["id"]} {v} {peaks[-1]:.1f}')
        check(peaks[-1] - min(peaks) <= 9, f'écart entre couches {kit["id"]} {v}')
        # niveau joué : couche forte, gain du manifeste, vélocité 0,8
        table[kit['id'], v] = np.mean(loud) + 20 * np.log10(d['gain'])

check([i['id'] for i in man['instruments']] == ['rhodes', 'piano', 'bass', 'vibes', 'strings', 'kalimba'], 'instruments')
inst_levels = {}
for inst in man['instruments']:
    z = inst['zones']
    check(z[0]['lo'] == 24 and z[-1]['hi'] == 108, f'couverture {inst["id"]}')
    check(all(a['hi'] + 1 == b['lo'] for a, b in zip(z, z[1:])), f'trous {inst["id"]}')
    per_layer, cents = {}, []
    for zone in z:
        check(isinstance(zone['root'], int) and zone['lo'] <= zone['root'] <= zone['hi'], f'zone {inst["id"]} {zone["root"]}')
        for li, layer in enumerate(zone['layers']):
            for rel in layer['files']:
                x = read(rel)
                if x is None:
                    continue
                start, win = (.4, 2.5) if inst['id'] == 'strings' else (0, .5 if inst['id'] == 'kalimba' else 1.0)
                lv = B.kloud(x, start, win) + 20 * np.log10(inst['gain'])
                per_layer.setdefault(li, []).append(lv)
                dev, q = B.detect_near(x, zone['root'])
                cents.append(abs(dev) * 100)
                check(abs(dev) * 100 <= 9, f'hauteur {rel} : {dev * 100:+.0f} cents')
                free = B.detect_free(x)
                if abs(free - zone['root']) > .6:
                    warns.append(f'{rel} : détection libre {free:.1f} pour {zone["root"]}')
    for li, l in per_layer.items():
        check(max(l) - min(l) <= 2.0, f'niveaux inégaux {inst["id"]} couche {li} : {max(l) - min(l):.1f} dB')
    inst_levels[inst['id']] = (np.median(per_layer[max(per_layer)]), len(z), [zz['root'] for zz in z], max(cents))

for d in ('acoustic', 'instruments'):
    for base, _, files in os.walk(os.path.join(S, d)):
        for f in files:
            rel = os.path.relpath(os.path.join(base, f), S)
            check(rel in listed, f'fichier hors manifeste : {rel}')
size = sum(os.path.getsize(os.path.join(S, r)) for r in listed if os.path.isfile(os.path.join(S, r)))
size += os.path.getsize(os.path.join(S, 'manifest-acoustic.json'))
check(size <= 28e6, f'taille {size / 1e6:.1f} Mo')

print('Niveau par kit (dB pondéré K, 100 ms, gain appliqué) / relatif à la grosse caisse')
print('voix    ' + ''.join(f'{k["id"]:>16}' for k in man['kits']))
for v in VOICES:
    print(f'{v:8}' + ''.join(f'{table[k["id"], v]:9.1f} {table[k["id"], v] - table[k["id"], "kick"]:+6.1f}' for k in man['kits']))
for i, (lv, n, roots, c) in inst_levels.items():
    print(f'{i:8} niveau {lv:6.1f}  zones {n:2}  écart max {c:.0f} cents  fondamentales {roots}')
print(f'{len(listed)} fichiers, {size / 1e6:.1f} Mo ({size / 2**20:.1f} Mio)')
for w in warns:
    print('note :', w)
for e in errors:
    print('ERREUR :', e)
print('OK' if not errors else f'{len(errors)} erreur(s)')
sys.exit(1 if errors else 0)
