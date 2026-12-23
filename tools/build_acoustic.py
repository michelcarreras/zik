#!/usr/bin/env python3
"""Lot A : construit les kits acoustiques et les instruments à partir des banques libres.

Usage : python3 -I tools/build_acoustic.py [dossier_des_sources]   (défaut /tmp/src)
Les sources sont des clones git partiels (<src>/<nom>/r) : seuls les fichiers utiles sont extraits.
Les fichiers téléchargés ne sont que des données audio, jamais exécutées.
"""
import json, os, re, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from math import gcd
import numpy as np
import soundfile as sf
from scipy import signal

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'app', 'samples')
SRC = sys.argv[1] if len(sys.argv) > 1 else '/tmp/src'
SR = 44100
RNG = np.random.default_rng(1)

# ---------------------------------------------------------------- sources
VC = 'Idiophones/Struck Idiophones/'
CONGA = 'Membranophones/Struck Membranophones/Conga/Conga_HitN_v%d_rr%d_Sum.wav'
CLAP = VC + 'Claps/Clap_rr%d.wav'
SOLO = VC + 'Claps/SoloClap_vl%d.wav'
TAMB = VC + 'Tambourine %d/Tamb%d_Hit_v%d_rr%d_Mid.wav'


def virt(piece, name, mics):
    return [('virt', f'Samples/{m}/{piece}/{m}_{name}.flac', g) for m, g in mics]


def rusty(folder, name, mics):
    return [('rusty', f'Samples/{folder}/{m}/{name}.flac', g) for m, g in mics]


V_KICK = (('kickmic', 1.0), ('mid', .5), ('oh', .35))
V_SNARE = (('snaremic', 1.0), ('mid', .45), ('oh', .6))
V_CYM = (('oh', 1.0), ('mid', .55), ('room', .2))
V_TOM = (('mid', 1.0), ('oh', .7), ('room', .25))


def club():
    k = lambda v: [virt('kick', f'kick_snoff_vl{v}_rr{r}', V_KICK) for r in (1, 2)]
    s = lambda a, b: [virt('snare', f'snare_center_vl{v}', V_SNARE) for v in (a, b)]
    h = lambda v: [virt('hh', f'hh_closed_vl{v}_rr{r}', V_CYM) for r in (1, 2)]
    o = lambda v: [virt('hh', f'hh_open_vl{v}_rr{r}', V_CYM) for r in (1, 2)]
    t = lambda a: [virt('htom', f'htom_center_vl{a}', V_TOM)]
    rd = lambda v: [virt('ride', f'ride_ride_vl{v}_rr1', V_CYM)]
    cl = lambda *a: [[('vcsl', CLAP % r, 1.0)] for r in a]
    cg = lambda v: [[('vcsl', CONGA % (v, r), 1.0)] for r in (1, 2)]
    return {'kick': [k(2), k(3), k(4)], 'snare': [s(13, 14), s(23, 24), s(33, 34)],
            'clap': [cl(5, 6), cl(1, 2)], 'chh': [h(2), h(3), h(4)], 'ohh': [o(2), o(4)],
            'tom': [t(8), t(15)], 'perc': [cg(2), cg(3)], 'ride': [rd(2), rd(3)]}


def rouille():
    k = lambda v: [rusty('kick_24/kick', f'k_vl{v}_rr{r}', (('kick', 1.0), ('oh', .55), ('sn', .2))) for r in (1, 2)]
    s = lambda v: [rusty('snare_14/center', f'sn_center_vl{v}_rr{r}', (('top', 1.0), ('btm', .55), ('oh', .8))) for r in (1, 2)]
    h = lambda art, n, v, rr=(1, 2): [rusty(f'hihat_14/{art}', f'{n}_vl{v}_rr{r}', (('cl', .8), ('oh', 1.0))) for r in rr]
    t = lambda v: [rusty('tom_15/center', f't15_vl{v}_rr1', (('cl', 1.0), ('oh', .7), ('sn', .15)))]
    rd = lambda v: [rusty('ride_22/rd', f'rd_vl{v}_rr1', (('cl', .5), ('oh', 1.0)))]
    # clap : clap de groupe et clap seul superposés
    cl = lambda pairs: [[('vcsl', CLAP % a, 1.0), ('vcsl', SOLO % b, .6)] for a, b in pairs]
    tb = lambda v, r2: [[('vcsl', TAMB % (1, 1, v, 1), 1.0)], [('vcsl', TAMB % (2, 2, v, r2), 1.0)]]
    return {'kick': [k(8), k(11), k(14)], 'snare': [s(5), s(7), s(10)],
            'clap': [cl([(5, 2), (6, 1)]), cl([(3, 3), (4, 4)])],
            'chh': [h('cl', 'ht_cl', 2), h('cl', 'ht_cl', 4), h('cl', 'ht_cl', 6)],
            'ohh': [h('open', 'ht_open', 3, (1,)), h('open', 'ht_open', 6, (1, 2))],
            'tom': [t(4), t(7)], 'perc': [tb(1, 1), tb(2, 2)], 'ride': [rd(5), rd(9)]}


KITS = {'club': club(), 'rouille': rouille()}

NOTE = {'c': 0, 'd': 2, 'e': 4, 'f': 5, 'g': 7, 'a': 9, 'b': 11}


def name_midi(s):
    m = re.match(r'^([a-gA-G])(#|b)?(-?\d)$', s)
    return 12 * (int(m[3]) + 1) + NOTE[m[1].lower()] + {'#': 1, 'b': -1, None: 0}[m[2]]


def tree(repo):
    return subprocess.run(['git', '-C', f'{SRC}/{repo}/r', 'ls-tree', '-r', '--name-only', 'HEAD'],
                          capture_output=True, text=True, check=True, timeout=300).stdout.splitlines()


def instrument_sources():
    """Liste (chemin, note selon le nom, couche, round robin) par instrument."""
    out = {}
    out['rhodes'] = [('rhodes', f'jRhodes3d-mono/A_{m:03d}__{n}_{f}.flac', m, lay, 0)
                     for m, n in ((35, 'B1'), (40, 'E2'), (45, 'A2'), (50, 'D3'), (55, 'G3'), (59, 'B3'), (62, 'D4'),
                                  (65, 'F4'), (71, 'B4'), (76, 'E5'), (81, 'A5'), (86, 'D6'))
                     for lay, f in enumerate((5, 4, 2))]
    st = 'Chordophones/Zithers/Grand Piano, Steinway B/Sus/JHPiano_Sus_Close_%s_vl%d_rr1.wav'
    out['piano'] = [('vcsl', st % (n, v), name_midi(n), lay, 0)
                    for n in 'A#1 D2 F#2 A#2 D3 F#3 A#3 D4 F#4 A#4 D5 F#5 A#5 D6'.split()
                    for lay, v in enumerate((2, 4))]
    out['bass'] = [('swag', f'notes/{n}_{d}_rr{r}.wav', name_midi(n), lay, r - 1)
                   for n in 'c2 eb2 gb2 a2 c3 eb3 gb3 a3 c4 eb4'.split()
                   for lay, d in enumerate(('f', 'fff')) for r in (1, 2)]
    vcsl = tree('vcsl')
    out['vibes'] = []
    for p in vcsl:
        m = re.search(r'Vibraphone/Soft Mallets/Vibes_soft_(\w\d)_v(\d)_rr\d_Main\.wav$', p)
        if m:
            out['vibes'].append(('vcsl', p, name_midi(m[1]), int(m[2]) - 1, 0))
    out['kalimba'] = []
    seen = set()
    for p in vcsl:
        m = re.search(r'Kalimba, Kenya/.*_MainSpirit_(\w#?\d)_k\d+_vl3_rr2\.wav$', p)
        if m and m[1] not in seen:
            seen.add(m[1])
            out['kalimba'].append(('vcsl', p, name_midi(m[1]), 0, 0))
    out['strings'] = []
    for p in tree('vsco'):
        m = (re.search(r'Cello Section/susvib/susvib_(\w#?\d)_v3_1\.wav$', p)
             or re.search(r'Viola Section/susvib/ViolaEns_susvib_(\w#?\d)_v2_1\.wav$', p)
             or re.search(r'Violin Section/susVib/VlnEns_susVib_(\w#?\d)_v2\.wav$', p))
        if m:
            sec = 'cello' if 'Cello' in p else 'viola' if 'Viola' in p else 'violin'
            out['strings'].append(('vsco', p, name_midi(m[1]), sec, 0))
    return out


def fetch(files):
    """Un seul git checkout groupé par dépôt."""
    per = {}
    for repo, path in files:
        if not os.path.isfile(f'{SRC}/{repo}/r/{path}'):
            per.setdefault(repo, set()).add(path)

    def one(item):
        repo, paths = item
        print('extraction', repo, len(paths), flush=True)
        subprocess.run(['git', '-C', f'{SRC}/{repo}/r', 'checkout', 'HEAD', '--'] + sorted(paths),
                       check=True, timeout=520)
    with ThreadPoolExecutor(2) as ex:
        list(ex.map(one, per.items()))


# ---------------------------------------------------------------- traitements
def load(repo, path):
    x, sr = sf.read(f'{SRC}/{repo}/r/{path}', dtype='float64', always_2d=True)
    if x.shape[1] == 1:
        x = np.repeat(x, 2, 1)
    x = x[:, :2]
    if sr != SR:
        g = gcd(sr, SR)
        x = signal.resample_poly(x, SR // g, sr // g, axis=0)
    return x


def filt(x, kind, f, order=2):
    return signal.sosfilt(signal.butter(order, f, kind, fs=SR, output='sos'), x, axis=0)


def biquad(x, kind, f, db, q=0.9):
    A = 10 ** (db / 40)
    w = 2 * np.pi * f / SR
    c, al = np.cos(w), np.sin(w) / (2 * q)
    if kind == 'peak':
        b = [1 + al * A, -2 * c, 1 - al * A]
        a = [1 + al / A, -2 * c, 1 - al / A]
    else:  # étagère basse ou haute
        s = 1 if kind == 'low' else -1
        r = 2 * np.sqrt(A) * al
        b = [A * ((A + 1) - s * (A - 1) * c + r), s * 2 * A * ((A - 1) - s * (A + 1) * c), A * ((A + 1) - s * (A - 1) * c - r)]
        a = [(A + 1) + s * (A - 1) * c + r, -s * 2 * ((A - 1) + s * (A + 1) * c), (A + 1) + s * (A - 1) * c - r]
    return signal.lfilter(np.array(b) / a[0], np.array(a) / a[0], x, axis=0)


def mix_mics(parts):
    """Somme des micros : la polarité de chaque micro est choisie pour garder le plus de grave."""
    sigs = [load(r, p) * g for r, p, g in parts]
    n = max(len(s) for s in sigs)
    sigs = [np.pad(s, ((0, n - len(s)), (0, 0))) for s in sigs]
    acc = sigs[0].copy()
    head = int(.15 * SR)
    for s in sigs[1:]:
        lo_a = filt(acc[:head].mean(1), 'lowpass', 250, 4)
        lo_s = filt(s[:head].mean(1), 'lowpass', 250, 4)
        acc += s if np.dot(lo_a, lo_s) >= 0 else -s
    return acc


def compress(x, thr_db=-18, ratio=4.0, att=.004, rel=.09):
    """Compresseur simple (sur le signal normalisé), utilisé en parallèle."""
    lvl = np.abs(x).max(1)
    ca, cr = np.exp(-1 / (att * SR)), np.exp(-1 / (rel * SR))
    env = np.empty(len(lvl))
    e = 0.0
    for i, v in enumerate(lvl.tolist()):
        k = ca if v > e else cr
        e = k * e + (1 - k) * v
        env[i] = e
    over = np.maximum(20 * np.log10(env + 1e-9) - thr_db, 0)
    return x * (10 ** (-over * (1 - 1 / ratio) / 20))[:, None]


def norm(x, db=0.0):
    return x * (10 ** (db / 20) / (np.abs(x).max() + 1e-12))


def onset_trim(x, rel=.05, pre=.0005):
    a = np.abs(x).max(1)
    i = int(np.argmax(a > a.max() * rel))
    s = max(0, i - int(pre * SR))
    y = x[s:].copy()
    k = i - s
    if k > 1:
        y[:k] *= np.sin(np.linspace(0, np.pi / 2, k))[:, None] ** 2
    return y


def tail(x, maxlen, floor_db=-60, fade=.3):
    """Coupe la queue au niveau du plancher, avec un fondu doux."""
    w = int(.01 * SR)
    env = np.sqrt(np.convolve((x ** 2).mean(1), np.ones(w) / w, 'same'))
    idx = np.nonzero(env > np.abs(x).max() * 10 ** (floor_db / 20))[0]
    end = min(len(x), int(maxlen * SR), int(idx[-1]) + w if len(idx) else len(x))
    y = x[:end].copy()
    n = max(int(.02 * SR), int(end * fade))
    y[-n:] *= (np.cos(np.linspace(0, np.pi / 2, n)) ** 2)[:, None]
    return y


def undc(x):
    w = np.hanning(len(x))
    w[:len(w) // 2] = np.minimum(w[:len(w) // 2] * 4, 1)
    return x - x.mean(0) * (w / w.mean())[:, None]


def is_mono(x, db=-18):
    m, s = x.mean(1), (x[:, 0] - x[:, 1]) / 2
    return np.sum(s ** 2) < np.sum(m ** 2) * 10 ** (db / 10)


def kloud(x, start=0.0, win=None):
    """Niveau pondéré K (approché). win=None : maximum sur fenêtres de 100 ms."""
    y = biquad(filt(x, 'highpass', 60), 'high', 1500, 4, .7)
    p = (y ** 2).mean(1)
    if win is None:
        w = int(.1 * SR)
        p = np.pad(p, (0, w))
        c = np.concatenate([[0], np.cumsum(p)])
        v = (c[w:] - c[:-w]).max() / w
    else:
        seg = p[int(start * SR):int((start + win) * SR)]
        v = seg.sum() / max(len(seg), int(.3 * SR))
    return 10 * np.log10(v + 1e-12)


def write_wav(rel, x):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    lsb = 1 / 32768
    d = (RNG.random(x.shape) - RNG.random(x.shape)) * lsb   # dither TPDF
    y = np.clip(np.round((x + d) * 32768), -32768, 32767).astype(np.int16)
    sf.write(path, y, SR, subtype='PCM_16')


# réglages par voix : durée maxi, passe-haut, égalisation, compression parallèle, saturation
VOICE = {
    'kick': (.7, 25, [('low', 80, 2.5, .7), ('peak', 380, -4, 1.1), ('peak', 3500, 2.5, .9)], .45, 1.5),
    'snare': (.6, 70, [('peak', 200, 1.5, 1.0), ('peak', 450, -2.5, 1.2), ('high', 6000, 2, .7)], .45, 1.4),
    'clap': (.45, 150, [('high', 5000, 1.5, .7)], .25, 1.2),
    'chh': (.35, 300, [('high', 8000, 1.5, .7)], .2, 1.1),
    'ohh': (1.7, 250, [('high', 8000, 1.0, .7)], .15, 1.05),
    'tom': (1.0, 45, [('peak', 450, -3, 1.0), ('peak', 4000, 2, .9)], .35, 1.3),
    'perc': (.5, 90, [], .2, 1.15),
    'ride': (2.5, 250, [('high', 7000, 1.0, .7)], .12, 1.0),
}
LAYER_DB = {1: [-1], 2: [-4, -1], 3: [-5.5, -3, -1]}
VMAX = {1: [1], 2: [.6, 1], 3: [.45, .72, 1]}


def process_hit(voice, parts):
    maxlen, hp, eq, par, drive = VOICE[voice]
    x = mix_mics(parts) if len(parts) > 1 and parts[0][0] != 'vcsl' else None
    if x is None:  # sources VCSL : simple superposition, attaques alignées
        sigs = [norm(onset_trim(load(r, p), .08)) * g for r, p, g in parts]
        n = max(map(len, sigs))
        x = sum(np.pad(s, ((0, n - len(s)), (0, 0))) for s in sigs)
    x = x[:int((maxlen + 1.0) * SR)]
    x = norm(filt(x, 'highpass', hp))
    for kind, f, db, q in eq:
        x = biquad(x, kind, f, db, q)
    x = norm(x)
    x = x + par * norm(compress(x))
    x = norm(x)
    if drive > 1:
        x = np.tanh(drive * x) / np.tanh(drive)
    x = onset_trim(filt(x, 'highpass', 18, 1))
    x = tail(x, maxlen, fade=.45 if voice in ('kick', 'ride', 'ohh') else .3)
    x = norm(undc(x))
    if voice == 'kick' or is_mono(x):
        x = norm(x.mean(1, keepdims=True))
    return x


def lofi(x, voice, semis):
    """Couleur échantillonneur : léger désaccord, bande, 26 kHz, 12 bits, passe-bas."""
    y = x.mean(1)
    if semis:
        y = signal.resample(y, int(round(len(y) * 2 ** (semis / 12))))
    y = y / np.abs(y).max()
    y = np.tanh(1.8 * (y + .04)) - np.tanh(1.8 * .04)          # bande, légère dissymétrie
    y = signal.resample_poly(y, 62, 105)                       # 26 040 Hz
    y = y / np.abs(y).max()
    y = np.round(y * 2047) / 2047                              # 12 bits
    y = signal.resample_poly(y, 105, 62)[:, None]
    y = filt(y, 'lowpass', 9500 if voice in ('chh', 'ohh', 'ride', 'perc', 'clap') else 7500, 3)
    if voice in ('kick', 'snare', 'tom'):
        y = biquad(y, 'low', 130, 2.0, .7)
    y = onset_trim(filt(y, 'highpass', 25))
    y = tail(y, VOICE[voice][0] * (.9 if voice in ('ride', 'ohh') else 1), -52)
    return norm(undc(y))


# cible de niveau (dB, relative à la grosse caisse) à vélocité égale
TARGET = {'kick': 0, 'snare': -2, 'clap': -4, 'chh': -13, 'ohh': -12, 'tom': -3, 'perc': -8.5, 'ride': -13.5}
KICK_LEVEL = -11.8


def build_kits():
    fetch([(r, p) for kit in KITS.values() for layers in kit.values() for rrs in layers for parts in rrs
           for r, p, _ in parts])
    built = {}
    for kid, kit in KITS.items():
        built[kid] = {}
        for voice, layers in kit.items():
            built[kid][voice] = [[process_hit(voice, parts) * 10 ** (db / 20) for parts in rrs]
                                 for rrs, db in zip(layers, LAYER_DB[len(layers)])]
        print('kit', kid, flush=True)
    # Poussière : dérivé des deux autres
    pick = {'kick': ('rouille', 0), 'snare': ('club', -2), 'clap': ('rouille', -1), 'chh': ('club', 0),
            'ohh': ('rouille', 0), 'tom': ('club', -2), 'perc': ('rouille', 0), 'ride': ('club', 0)}
    built['poussiere'] = {}
    for voice, (src, semis) in pick.items():
        layers = built[src][voice]
        sel = [layers[0] if len(layers) < 3 else layers[1], layers[-1]]
        nrr = 2 if voice in ('kick', 'snare', 'chh') else 1
        built['poussiere'][voice] = [[lofi(x, voice, semis) * 10 ** (db / 20) for x in rrs[:nrr]]
                                     for rrs, db in zip(sel, LAYER_DB[2])]
    meta = {
        'club': ('Club', 'Batterie acoustique nette et précise, micros proches et aériens.',
                 'Virtuosity Drums (Versilian Studios, CC0), claps et conga VCSL (CC0)'),
        'rouille': ('Rouillé', 'Gros kit rock et hip-hop, joué aux baguettes.',
                    'Big Rusty Drums (Karoryfer, CC0), claps et tambourins VCSL (CC0)'),
        'poussiere': ('Poussière', 'Couleur échantillonneur 12 bits et bande, pour lo-fi et boom bap.',
                      'Dérivé des kits Club et Rouillé (sources CC0)'),
    }
    loud = {kid: {v: float(np.mean([kloud(x) for x in lay[-1]])) for v, lay in kit.items()} for kid, kit in built.items()}
    # référence commune, calée sur les kits électroniques : même niveau de grosse caisse partout
    ref = KICK_LEVEL
    kits = []
    for kid, kit in built.items():
        voices = {}
        for voice in TARGET:
            layers = kit[voice]
            man = []
            for li, (rrs, vmax) in enumerate(zip(layers, VMAX[len(layers)])):
                files = []
                for ri, x in enumerate(rrs):
                    rel = f'acoustic/{kid}/{voice}-{li + 1}-{ri + 1}.wav'
                    write_wav(rel, x)
                    files.append(rel)
                man.append({'vmax': vmax, 'files': files})
            voices[voice] = {'gain': round(float(10 ** ((ref + TARGET[voice] - loud[kid][voice]) / 20)), 3), 'layers': man}
        name, desc, source = meta[kid]
        kits.append({'id': kid, 'name': name, 'desc': desc, 'source': source, 'license': 'CC0', 'voices': voices})
    return kits


# ---------------------------------------------------------------- hauteur
def yin_frames(m, fmin, fmax, start, dur):
    """Fréquences (Hz) et netteté par trames, méthode YIN."""
    lmin, lmax = max(2, int(SR / fmax)), int(np.ceil(SR / fmin)) + 2
    W = max(4096, 4 * lmax)
    res = []
    pos = int(start * SR)
    while pos < int((start + dur) * SR) and pos + W + lmax < len(m):
        a, b = m[pos:pos + W], m[pos:pos + W + lmax]
        cross = signal.fftconvolve(b, a[::-1], 'valid')[:lmax + 1]
        c = np.concatenate([[0], np.cumsum(b ** 2)])
        energy = c[W:W + lmax + 1] - c[:lmax + 1]
        d = energy[0] + energy - 2 * cross
        cmnd = d * np.arange(len(d)) / np.maximum(np.cumsum(d), 1e-12)
        cmnd[0] = 1
        res.append((d, cmnd, lmin, lmax))
        pos += W // 2
    return res


def refine(d, i):
    a, b, c = d[i - 1], d[i], d[i + 1]
    den = a - 2 * b + c
    return i + (0.5 * (a - c) / den if den else 0)


def detect_near(x, midi):
    """Écart mesuré (en demi-tons) autour de la note attendue."""
    f = 440 * 2 ** ((midi - 69) / 12)
    m = x.mean(1)
    vals = []
    for d, cmnd, _, lmax in yin_frames(m, f / 1.12, f * 1.12, .08, min(1.5, len(m) / SR)):
        lo, hi = int(SR / (f * 1.075)), min(int(np.ceil(SR / (f / 1.075))), lmax - 1)
        i = lo + int(np.argmin(d[lo:hi + 1]))
        if lo < i < hi:
            vals.append((12 * np.log2(SR / refine(d, i) / f), cmnd[i]))
    if not vals:
        return 0.0, 1.0
    return float(np.median([v for v, _ in vals])), float(np.median([q for _, q in vals]))


def detect_free(x):
    """Note MIDI estimée sans a priori (sert à fixer la convention d'octave)."""
    m = x.mean(1)
    vals = []
    for d, cmnd, lmin, lmax in yin_frames(m, 25, 2600, .08, min(.8, len(m) / SR)):
        under = np.nonzero(cmnd[lmin:lmax] < .2)[0]
        i = lmin + (int(under[0]) if len(under) else int(np.argmin(cmnd[lmin:lmax])))
        while i + 1 < lmax and cmnd[i + 1] < cmnd[i]:
            i += 1
        vals.append(69 + 12 * np.log2(SR / refine(d, min(i, lmax - 1)) / 440))
    return float(np.median(vals))


# ---------------------------------------------------------------- instruments
# nom, licence, source, relâchement, durée maxi, fondu (s), passe-haut, seuil d'attaque, décalage des couches (dB)
INST = {
    'rhodes': ('Rhodes', 'CC BY 4.0', 'jRhodes3d, échantillons de Jeff Learman (CC BY 4.0, https://github.com/sfzinstruments/jlearman.jRhodes3d), convertis et raccourcis', .3, 6.0, 1.5, 25, .03, [-5, -2.5, 0]),
    'piano': ('Piano à queue', 'CC0', 'VCSL, Steinway B (Versilian Studios, CC0)', .35, 7.0, 2.0, 22, .02, [-4, 0]),
    'bass': ('Basse électrique', 'CC0', 'Swagbass (D. Smolken, Karoryfer, CC0)', .12, 3.0, .7, 28, .04, [-2.5, 0]),
    'vibes': ('Vibraphone', 'CC0', 'VCSL, vibraphone, mailloches douces (CC0)', .4, 5.0, 1.5, 60, .03, [-3.5, 0]),
    'strings': ('Cordes', 'CC0', 'VSCO 2 Community Edition, pupitres de cordes (CC0)', .5, 6.0, .4, 30, .02, [0]),
    'kalimba': ('Kalimba', 'CC0', 'VCSL, kalimba du Kenya (CC0)', .25, 3.0, .8, 60, .05, [0]),
}


def write_mp3(rel, x):
    path = os.path.join(OUT, rel)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', '-',
                    '-c:a', 'libmp3lame', '-b:a', '160k', path],
                   input=x.astype('<f4').tobytes(), check=True, timeout=120)


def build_instruments():
    srcs = instrument_sources()
    fetch([(s[0], s[1]) for lst in srcs.values() for s in lst])
    out = []
    for iid, lst in srcs.items():
        name, lic, credit, release, maxlen, fade, hp, thr, offs = INST[iid]
        notes = []
        for repo, path, midi, lay, rr in lst:
            x = load(repo, path)
            x = onset_trim(filt(x, 'highpass', hp), thr, .001)[:int((maxlen + .5) * SR)]
            notes.append({'x': x, 'midi': midi, 'lay': lay, 'rr': rr, 'path': path, 'sec': lay})
        # convention d'octave : écart médian entre hauteur mesurée et nom, par section
        groups = {}
        for n in notes:
            n['group'] = n['sec'] if iid == 'strings' else iid
            groups.setdefault(n['group'], []).append(detect_free(n['x']) - n['midi'])
        offset = {g: 12 * int(round(np.median(v) / 12)) for g, v in groups.items()}
        print(iid, 'décalage d\'octave', offset, flush=True)
        for n in notes:
            n['midi'] += offset[n['group']]
        if iid == 'strings':   # violoncelles en bas, altos au milieu, violons en haut
            rng = {'cello': (0, 54), 'viola': (55, 66), 'violin': (67, 127)}
            notes = [n for n in notes if rng[n['sec']][0] <= n['midi'] <= rng[n['sec']][1]]
            last, kept = -9, []
            for n in sorted(notes, key=lambda n: n['midi']):
                if n['midi'] - last >= 3:
                    kept.append(n)
                    last = n['midi']
            notes = kept
            for n in notes:
                n['lay'] = 0
        keep = []
        for n in notes:
            dev, q = detect_near(n['x'], n['midi'])
            if q > .6:           # hauteur illisible : échantillon écarté
                print(f'  {iid} {n["midi"]} écarté (netteté {q:.2f})')
                continue
            if abs(dev) > .5:    # plus proche de la note voisine : on change la fondamentale
                n['midi'] += int(round(dev))
                dev, q = detect_near(n['x'], n['midi'])
            keep.append(n)
            if abs(dev) > .06:
                n['x'] = signal.resample(n['x'], int(round(len(n['x']) * 2 ** (dev / 12))))
                n['x'] = onset_trim(n['x'], thr, .001)
                left, _ = detect_near(n['x'], n['midi'])
                if abs(left) > .05:     # seconde passe pour les hauteurs instables
                    n['x'] = signal.resample(n['x'], int(round(len(n['x']) * 2 ** (left / 12))))
                    n['x'] = onset_trim(n['x'], thr, .001)
                    left, _ = detect_near(n['x'], n['midi'])
                print(f'  {iid} {n["midi"]} retouche {dev * 100:+.0f} cents, reste {left * 100:+.0f} (netteté {q:.2f})')
            elif q > .35:
                print(f'  {iid} {n["midi"]} mesure incertaine (netteté {q:.2f})')
            x = n['x'][:int(maxlen * SR)].copy()
            k = min(int(fade * SR), len(x) // 2)
            x[-k:] *= (np.cos(np.linspace(0, np.pi / 2, k)) ** 2)[:, None]
            x = undc(x)
            if is_mono(x, -30):
                x = x.mean(1, keepdims=True)
            start, win = (.4, 2.5) if iid == 'strings' else (0, 1.0 if iid != 'kalimba' else .5)
            x *= 10 ** ((offs[n['lay']] - kloud(x, start, win)) / 20)
            n['x'] = x
        notes = keep
        peak = max(np.abs(n['x']).max() for n in notes)
        scale = 10 ** (-1.8 / 20) / peak
        for n in notes:
            n['x'] = n['x'] * scale
        roots = sorted({n['midi'] for n in notes})
        zones = []
        for i, r in enumerate(roots):
            lo = 24 if i == 0 else zones[-1]['hi'] + 1
            hi = 108 if i == len(roots) - 1 else (r + roots[i + 1]) // 2
            layers = []
            mine = [n for n in notes if n['midi'] == r]
            lays = sorted({n['lay'] for n in mine})
            for li, lay in enumerate(lays):
                files = []
                for ri, n in enumerate(sorted((n for n in mine if n['lay'] == lay), key=lambda n: (n['rr'], n['path']))):
                    rel = f'instruments/{iid}/{r}-{li + 1}-{ri + 1}.mp3'
                    write_mp3(rel, n['x'])
                    files.append(rel)
                layers.append({'vmax': {1: [1], 2: [.65, 1], 3: [.4, .72, 1]}[len(lays)][li], 'files': files})
            zones.append({'root': r, 'lo': lo, 'hi': hi, 'layers': layers})
        # niveau de la couche forte avant gain, pour équilibrer les instruments entre eux
        level = 20 * np.log10(scale)
        out.append(({'id': iid, 'name': name, 'source': credit, 'license': lic, 'gain': 1, 'release': release,
                     'zones': zones}, level))
    ref = min(l for _, l in out) + 4.0
    for inst, level in out:
        inst['gain'] = round(float(min(1.6, 10 ** ((ref - level) / 20))), 3)
    order = list(INST)
    return sorted((i for i, _ in out), key=lambda i: order.index(i['id']))


def main():
    for d in ('acoustic', 'instruments'):
        shutil.rmtree(os.path.join(OUT, d), ignore_errors=True)
    os.makedirs(OUT, exist_ok=True)
    man = {'kits': build_kits(), 'instruments': build_instruments(), 'irs': []}
    with open(os.path.join(OUT, 'manifest-acoustic.json'), 'w', encoding='utf-8') as f:
        json.dump(man, f, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    main()
