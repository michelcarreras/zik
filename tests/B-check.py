#!/usr/bin/env python3
"""Lot B : mesures des batteries et des réponses impulsionnelles, spectrogrammes dans /tmp/zikB/.
Usage : python3 tests/B-check.py [-q]   (code de sortie 1 si une cible n'est pas tenue)"""
import importlib.util, json, os, sys
import numpy as np
import soundfile as sf
from scipy import signal
from PIL import Image, ImageDraw

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
S = os.path.join(HERE, '..', 'app', 'samples')
spec_ = importlib.util.spec_from_file_location('R', os.path.join(HERE, '..', 'tools', 'render_electronic.py'))
R = importlib.util.module_from_spec(spec_); spec_.loader.exec_module(R)
OUT = '/tmp/zikB'
os.makedirs(OUT, exist_ok=True)
SR = 44100
QUIET = '-q' in sys.argv
fails = []

# cibles plausibles par type : centroïde (Hz), T40 (s), fréquence grave dominante (Hz), bande (indices, % min)
TARGET = {
    'kick':  dict(cent=(25, 450), t40=(.15, 1.7), dom=(30, 75), band=((0,), 70)),
    'snare': dict(cent=(300, 7000), t40=(.07, .45), dom=(140, 450), band=((1, 2, 3), 55)),
    'clap':  dict(cent=(900, 4500), t40=(.1, .5), band=((2, 3), 70)),
    'chh':   dict(cent=(6500, 13000), t40=(.02, .14), band=((3, 4), 95)),
    'ohh':   dict(cent=(6500, 13000), t40=(.2, .8), band=((3, 4), 95)),
    'tom':   dict(cent=(60, 500), t40=(.2, .8), dom=(70, 180), band=((0, 1), 70)),
    'perc':  dict(cent=(300, 4000), t40=(.02, .4), band=((1, 2, 3), 80)),
    'ride':  dict(cent=(3500, 11000), t40=(.5, 1.6), band=((3, 4), 80)),
}
BANDS = (0, 120, 500, 2000, 8000, 22050)

def measure(x):
    m = x if x.ndim == 1 else x.mean(axis=1)
    pk = np.max(np.abs(x))
    mag = np.abs(x) if x.ndim == 1 else np.abs(x).max(axis=1)
    onset = np.argmax(mag > pk * 10 ** (-30 / 20)) / SR * 1000
    P = np.abs(np.fft.rfft(m, max(len(m), 1 << 16))) ** 2
    f = np.fft.rfftfreq(max(len(m), 1 << 16), 1 / SR)
    cent = np.sum(f * P) / np.sum(P)
    low = (f >= 20) & (f < 500)
    dom = f[low][np.argmax(P[low])]
    bands = [100 * P[(f >= a) & (f < b)].sum() / P.sum() for a, b in zip(BANDS, BANDS[1:])]
    n = 441 if np.sum(f * P) / np.sum(P) > 400 else 1323
    env = np.sqrt(signal.fftconvolve(m ** 2, np.ones(n) / n, 'same').clip(0))
    t40 = np.nonzero(env > env.max() * 0.01)[0][-1] / SR
    dc = abs(x.mean(axis=0)).max()
    end = mag[-32:].max() / pk
    return dict(peak=20 * np.log10(pk), lk=R.loudness(x), onset=onset, dc=dc, cent=cent, dom=dom,
                bands=bands, t40=t40, end=end, len=len(x) / SR)

def check(cond, msg):
    if not cond:
        fails.append(msg)

def melspec(x, w=330, h=200, dur=1.6):
    m = x if x.ndim == 1 else x.mean(axis=1)
    m = np.concatenate((np.zeros(256), m, np.zeros(int(dur * SR))))[:int(dur * SR)]
    nfft, hop = 1024, max(1, len(m) // w)
    fr = np.stack([m[i:i + nfft] if i + nfft <= len(m) else np.zeros(nfft) for i in range(0, hop * w, hop)])
    P = np.abs(np.fft.rfft(fr * np.hanning(nfft), 4096)) ** 2
    f = np.fft.rfftfreq(4096, 1 / SR)
    mel = lambda v: 2595 * np.log10(1 + v / 700)
    edges = 700 * (10 ** (np.linspace(mel(20), mel(20000), h + 2) / 2595) - 1)
    fb = np.stack([np.clip(np.minimum((f - a) / (b - a), (c - f) / (c - b)), 0, None) for a, b, c in zip(edges, edges[1:], edges[2:])])
    fb /= fb.sum(axis=1, keepdims=True) + 1e-12
    db = 10 * np.log10(P @ fb.T + 1e-12)
    db = np.clip((db - db.max() + 80) / 80, 0, 1).T[::-1]
    rgb = np.stack([np.clip(db * 2.2, 0, 1), np.clip(db * 2 - 0.7, 0, 1), np.clip(np.where(db < .45, db * 1.5, 1.35 - db * 1.5) + (db - .8) * 4, 0, 1)], axis=2)
    return Image.fromarray((rgb * 255).astype(np.uint8))

man = json.load(open(os.path.join(S, 'manifest-electronic.json'), encoding='utf-8'))
kitloud = {}
for kit in man['kits']:
    img = Image.new('RGB', (4 * 334, 2 * 216), (60, 60, 60))
    draw = ImageDraw.Draw(img)
    print(f"== {kit['id']}")
    print('fichier          peak   LK  gain  onset  cent   dom  <120 120-500 .5-2k 2-8k >8k  T40  durée')
    mix = np.zeros((SR * 3, 2))
    for i, v in enumerate(R.VOICES):
        vc = kit['voices'][v]
        tg = dict(TARGET[v])
        if kit['id'] == 'basse808':           # voulu : grosse caisse et charleston ouvert longs
            if v == 'kick': tg['t40'] = (1.5, 2.1)
            if v == 'ohh': tg['t40'] = (.4, 1.0)
        peaks = []
        for li, layer in enumerate(vc['layers']):
            for fi, name in enumerate(layer['files']):
                x, sr = sf.read(os.path.join(S, name))
                check(sr == SR and sf.info(os.path.join(S, name)).subtype == 'PCM_16', name + ' format')
                a = measure(x)
                peaks.append(a['peak'])
                if li == 1 and fi == 0:
                    img.paste(melspec(x), ((i % 4) * 334, (i // 4) * 216 + 14))
                    draw.text(((i % 4) * 334 + 3, (i // 4) * 216 + 2), v, fill=(255, 255, 255))
                    mix[:len(x)] += vc['gain'] * 0.8 * (x if x.ndim == 2 else x[:, None])
                    kitloud.setdefault(kit['id'], {})[v] = a['lk'] + 20 * np.log10(vc['gain'])
                if not QUIET and fi == 0 or (not QUIET and '-a' in sys.argv):
                    print(f"{name.split('/')[-1]:15s}{a['peak']:6.1f}{a['lk']:6.1f}{vc['gain']:6.2f}{a['onset']:6.2f}{a['cent']:7.0f}{a['dom']:6.0f} "
                          + ' '.join(f'{b:5.1f}' for b in a['bands']) + f"{a['t40']:6.2f}{a['len']:6.2f}")
                nm = name
                check(a['onset'] < 1.0 or (v == 'kick' and a['onset'] < 1.5), f"{nm} attaque {a['onset']:.2f} ms")
                check(a['dc'] < 2e-4, f"{nm} continu {a['dc']:.1e}")
                check(a['end'] < 0.01, f"{nm} fin non fondue {a['end']:.3f}")
                check(a['peak'] <= -0.8, f"{nm} crête {a['peak']:.2f}")
                if li == 1:
                    for key in ('cent', 't40', 'dom'):
                        if key in tg:
                            check(tg[key][0] <= a[key] <= tg[key][1], f"{nm} {key} {a[key]:.2f} hors {tg[key]}")
                    idx, mn = tg['band']
                    got = sum(a['bands'][k] for k in idx)
                    check(got >= mn, f"{nm} énergie bandes {idx} {got:.0f}% < {mn}%")
        check(max(peaks) - min(peaks) <= 9, f"{kit['id']}/{v} écart de couches")
    img.save(f"{OUT}/{kit['id']}.png")
    print('sonie relative au grave :', {v: round(float(kitloud[kit['id']][v] - kitloud[kit['id']]['kick']), 1) for v in R.VOICES})
    print(f"mix toutes voix vel .8 : crête {20*np.log10(np.abs(mix).max()):.1f} dBFS, sonie {R.loudness(mix, .4):.1f}")
k = [kitloud[i]['kick'] for i in kitloud]
check(max(k) - min(k) < 1.0, 'sonie inégale entre kits')
print('sonie grosse caisse par kit', {i: round(float(kitloud[i]['kick']), 1) for i in kitloud})

# --- repliement : porteuse saturée à x4 puis décimée, raies hors harmoniques
t = R.T(1.0)
for f0, name in ((4186.0, 'carré'), (1244.5, 'sinus saturé')):
    x = R.square(f0, t) if name == 'carré' else R.sat(R.sine(f0, t), 3.0, 0.2)
    y = R.signal.resample_poly(x, 1, 4, window=R.DEC_FIR)[4000:-4000]
    Y = np.abs(np.fft.rfft(y * signal.windows.kaiser(len(y), 20))); Y /= Y.max()
    f = np.fft.rfftfreq(len(y), 1 / SR)
    harm = np.abs(f - np.round(f / f0) * f0) < 15
    al = 20 * np.log10(Y[~harm & (f > 30) & (f < 18000)].max() + 1e-12)
    print(f'repliement {name} : {al:.0f} dB')
    check(al < -60, f'repliement {name} {al:.0f} dB')
# queue des sons graves : rien ne doit traîner dans l'aigu
for kit in man['kits']:
    for v in ('kick', 'tom'):
        x, _ = sf.read(os.path.join(S, kit['voices'][v]['layers'][1]['files'][0]))
        seg = x[int(.08 * SR):int(.2 * SR)]
        P = np.abs(np.fft.rfft(seg * np.hanning(len(seg)))) ** 2
        f = np.fft.rfftfreq(len(seg), 1 / SR)
        r = 10 * np.log10(P[f > 10000].sum() / P.sum() + 1e-20)
        check(r < -50, f"{kit['id']}/{v} aigu dans la queue {r:.0f} dB")

# --- réponses impulsionnelles
print('== IR   énergie  crête  corrG/D  platitude  autocorr  RT60 grave/médium/aigu')
img = Image.new('RGB', (len(man['irs']) * 334, 216), (60, 60, 60))
for i, ir in enumerate(man['irs']):
    x, sr = sf.read(os.path.join(S, ir['file']))
    img.paste(melspec(x, dur=len(x) / SR), (i * 334, 14))
    ImageDraw.Draw(img).text((i * 334 + 3, 2), f"{ir['id']} {len(x)/SR:.1f}s", fill=(255, 255, 255))
    E = np.sum(x ** 2, axis=0)
    corr = np.corrcoef(x[:, 0], x[:, 1])[0, 1]
    # queue blanchie par son enveloppe : platitude spectrale et pic d'autocorrélation (résonances métalliques)
    seg = x[int(.2 * len(x)):int(.6 * len(x)), 0]
    env = np.sqrt(signal.fftconvolve(seg ** 2, np.ones(2205) / 2205, 'same').clip(1e-14))
    w = seg / env
    f, P = signal.welch(w, SR, nperseg=4096)
    # on retire la couleur générale (spectre lissé) pour ne juger que les raies
    P = P / np.convolve(np.pad(P, 20, 'edge'), np.ones(41) / 41, 'valid')
    band = P[(f > 300) & (f < 5000)]
    flat = np.exp(np.mean(np.log(band))) / band.mean()
    w2 = signal.sosfilt(signal.butter(2, [300, 6000], 'bandpass', fs=SR, output='sos'), w)
    ac = signal.fftconvolve(w2, w2[::-1])[len(w2) - 1:]
    ac = np.abs(ac[int(.002 * SR):int(.05 * SR)]).max() / ac[0]
    rts = []
    for lo, hi in ((100, 400), (600, 2000), (5000, 10000)):
        y = signal.sosfilt(signal.butter(4, [lo, hi], 'bandpass', fs=SR, output='sos'), x[:, 0])
        edc = np.cumsum(y[::-1] ** 2)[::-1]; db = 10 * np.log10(edc / edc[0] + 1e-20)
        a, b = np.argmax(db < -5), np.argmax(db < -25)
        rts.append(3 * (b - a) / SR)
    print(f"{ir['id']:9s}{E.mean():6.3f}{20*np.log10(np.abs(x).max()):7.1f}{corr:8.2f}{flat:9.2f}{ac:10.2f}   " + ' / '.join(f'{r:.2f}' for r in rts))
    check(abs(corr) < 0.25, f"{ir['id']} canaux corrélés {corr:.2f}")
    check(abs(E.mean() - 1.0) < .02, f"{ir['id']} énergie")
    if ir['id'] != 'ressort':
        check(ac < 0.15 and flat > 0.7, f"{ir['id']} résonances ({flat:.2f}, {ac:.2f})")
img.save(f'{OUT}/ir.png')
total = sum(os.path.getsize(os.path.join(d, n)) for sub in ('electronic', 'ir') for d, _, fs in os.walk(os.path.join(S, sub)) for n in fs)
print(f'taille totale : {total/1e6:.2f} Mo')
check(total <= 16e6, 'budget de taille dépassé')
print(f'{len(fails)} écart(s)'); print('\n'.join(fails[:60]))
sys.exit(1 if fails else 0)
