#!/usr/bin/env python3
"""Lot B : synthèse des batteries électroniques et des réponses impulsionnelles de Zik.

Tout est calculé à 176,4 kHz (x4), non-linéarités comprises, puis décimé en
44,1 kHz / 16 bits avec dither TPDF. Sons originaux, aucune source externe.
Usage : python3 tools/render_electronic.py
"""
import json, os, shutil, zlib
import numpy as np
import soundfile as sf
from scipy import signal

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app', 'samples')
SR_OUT = 44100
OS = 4
SR = SR_OUT * OS
DEC_FIR = signal.firwin(511, 20600, fs=SR, window=('kaiser', 9.0))
VOICES = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride']
STEREO = {'clap', 'chh', 'ohh', 'ride'}
NRR = {'snare': 3, 'clap': 3, 'chh': 3, 'ohh': 3}

# ---------------------------------------------------------------- outils de base
def T(dur):
    return np.arange(int(dur * SR)) / SR

def ex(t, tau):
    return np.exp(-t / tau)

def phase(f, p0=0.0):
    """Phase en cycles à partir d'une fréquence (scalaire ou tableau)."""
    f = np.asarray(f, float)
    return p0 + np.concatenate(([0.0], np.cumsum(f[:-1]))) / SR

def sine(f, t, p0=0.0):
    return np.sin(2 * np.pi * phase(np.broadcast_to(f, t.shape), p0))

def tri(f, t, p0=0.0):
    return 2 / np.pi * np.arcsin(np.clip(sine(f, t, p0), -1, 1) * 0.995)

def blep(p, dt):
    out = np.zeros_like(p)
    a = p < dt
    x = p[a] / dt[a]
    out[a] = x + x - x * x - 1
    b = p > 1 - dt
    x = (p[b] - 1) / dt[b]
    out[b] = x * x + x + x + 1
    return out

def square(f, t, p0=0.0):
    f = np.broadcast_to(f, t.shape)
    p = phase(f, p0) % 1.0
    dt = f / SR
    return np.where(p < 0.5, 1.0, -1.0) + blep(p, dt) - blep((p + 0.5) % 1.0, dt)

def noise(t, rng):
    return rng.standard_normal(len(t))

def filt(x, kind, f, order=2):
    return signal.sosfilt(signal.butter(order, f, kind, fs=SR, output='sos'), x, axis=0)

def hp(x, f, order=2): return filt(x, 'highpass', f, order)
def lp(x, f, order=2): return filt(x, 'lowpass', f, order)
def bp(x, lo, hi, order=2): return filt(x, 'bandpass', [lo, hi], order)

def biquad(x, kind, f, gain=0.0, q=0.707):
    """Égaliseurs RBJ : 'peak', 'lowshelf', 'highshelf', 'bp' (crête 0 dB)."""
    A = 10 ** (gain / 40)
    w = 2 * np.pi * f / SR
    c, s = np.cos(w), np.sin(w)
    al = s / (2 * q)
    if kind == 'peak':
        b = [1 + al * A, -2 * c, 1 - al * A]; a = [1 + al / A, -2 * c, 1 - al / A]
    elif kind == 'bp':
        b = [al, 0, -al]; a = [1 + al, -2 * c, 1 - al]
    else:
        k = 2 * np.sqrt(A) * al
        g = 1 if kind == 'highshelf' else -1
        b = [A * ((A + 1) + g * (A - 1) * c + k),
             -2 * g * A * ((A - 1) + g * (A + 1) * c),
             A * ((A + 1) + g * (A - 1) * c - k)]
        a = [(A + 1) - g * (A - 1) * c + k,
             2 * g * ((A - 1) - g * (A + 1) * c),
             (A + 1) - g * (A - 1) * c - k]
    return signal.lfilter(np.array(b) / a[0], np.array(a) / a[0], x, axis=0)

def norm(x):
    return x / (np.max(np.abs(x)) + 1e-12)

def sat(x, drive, bias=0.0):
    """tanh asymétrique, entrée normalisée, sortie à peu près dans [-1, 1]."""
    x = norm(x)
    y = np.tanh(drive * (x + bias)) - np.tanh(drive * bias)
    return y / np.max(np.abs(y))

def follower(x, rel):
    """Détecteur de crête à relâchement exponentiel, vectorisé."""
    a = np.log(np.abs(x) + 1e-9)
    ramp = np.arange(len(x)) / (rel * SR)
    env = np.exp(np.maximum.accumulate(a + ramp) - ramp)
    k = np.exp(-1 / (0.0004 * SR))
    return signal.lfilter([1 - k], [1, -k], env)

def parcomp(x, mix=0.3, thr=-18.0, ratio=4.0, rel=0.06):
    """Compression parallèle douce."""
    x = norm(x)
    env = 20 * np.log10(follower(x, rel) + 1e-9)
    g = 10 ** (-np.maximum(env - thr, 0) * (1 - 1 / ratio) / 20)
    wet = x * g
    wet *= 1 / (np.max(np.abs(wet)) + 1e-12)
    return (1 - mix) * x + mix * wet

def punch(x, db=2.0, tau=0.008):
    """Façonneur de transitoire : remonte les premières millisecondes."""
    t = np.arange(len(x)) / SR
    return x * (1 + (10 ** (db / 20) - 1) * ex(t, tau))

def at(t, start, tau, attack=0.0002):
    """Enveloppe exponentielle démarrant à `start`."""
    u = t - start
    return np.where(u >= 0, np.clip(u / attack, 0, 1) * ex(np.maximum(u, 0), tau), 0.0)

def widen(m, rng, amount, fc=500.0):
    """Largeur décorrélée au-dessus de fc ; la somme mono reste égale à m."""
    s = hp(m, fc, 4)
    for _ in range(6):                       # passe-tout du second ordre
        f = rng.uniform(600, 9000); r = rng.uniform(0.93, 0.985)
        w = 2 * np.pi * f / SR
        a = np.array([1, -2 * r * np.cos(w), r * r])
        s = signal.lfilter(a[::-1], a, s)
    return np.stack([m + amount * s, m - amount * s], axis=1)

# ---------------------------------------------------------------- banques métalliques
def squarebank(t, rng, freqs, jit=0.004):
    out = 0
    for f in freqs:
        out = out + square(f * (1 + rng.uniform(-jit, jit)), t, rng.random())
    return out / len(freqs)

def partials(t, rng, n, lo, hi, tau, tilt=0.0, seed=1, spread=0.6):
    """Grappe dense de partiels inharmoniques ; fréquences stables d'un round robin à l'autre."""
    fix = np.random.default_rng(seed)
    out = np.zeros(len(t))
    for _ in range(n):
        f = np.exp(fix.uniform(np.log(lo), np.log(hi))) * (1 + rng.uniform(-0.003, 0.003))
        a = (f / lo) ** (-tilt) * fix.uniform(0.4, 1.0)
        d = tau * fix.uniform(1 - spread, 1 + spread) * (lo / f) ** 0.25 * (hi / lo) ** 0.12
        m = min(len(t), int(9 * d * SR) + 1)
        out[:m] += a * np.sin(2 * np.pi * (f * t[:m] + rng.random())) * ex(t[:m], d)
    return out / np.sqrt(n)

def fmcluster(t, rng, base):
    """Paires FM à rapports irrationnels : texture de métal."""
    out = 0
    for r, q, i in ((1.0, 1.4142, 2.3), (1.342, 2.236, 1.7), (1.877, 0.7071, 2.0), (2.618, 1.732, 1.2)):
        f = base * r * (1 + rng.uniform(-0.004, 0.004))
        m = np.sin(2 * np.pi * (f * q * t + rng.random()))
        out = out + np.sin(2 * np.pi * (f * t + rng.random()) + i * m)
    return out / 4

def crush(x, bits=6, rate=33000.0):
    """Caractère d'échantillonneur ancien : échantillonnage-blocage et quantification compandée."""
    idx = np.floor(np.floor(np.arange(len(x)) * rate / SR) * SR / rate).astype(int)
    y = norm(x)[idx]
    mu = 255.0
    c = np.sign(y) * np.log1p(mu * np.abs(y)) / np.log1p(mu)
    c = np.round(c * 2 ** (bits - 1)) / 2 ** (bits - 1)
    return np.sign(c) * np.expm1(np.abs(c) * np.log1p(mu)) / mu

# ---------------------------------------------------------------- voix
# Chaque fonction reçoit v (0 = couche douce, 1 = forte), rng, et j(x) = petite variation.
def k_huit(v, rng, j):
    # grave court et lisible sur petites enceintes : fondamentale vers 58 Hz,
    # glissé plus long à travers 60-120 Hz, harmoniques de saturation, rien sous 35 Hz
    t = T(0.6)
    f = 57 * j(.003) * (1 + (0.7 + 0.6 * v) * ex(t, 0.0025) + 0.75 * ex(t, 0.028))
    body = sine(f, t) * ex(t, (0.095 + 0.025 * v) * j(.02))
    click = lp((t < 0.0009).astype(float), 2500 + 2500 * v)
    click += 0.25 * lp(noise(t, rng), 3000) * ex(t, 0.0015)
    x = norm(body) + (0.18 + 0.2 * v) * norm(click)
    x = sat(x, 1.6 + 0.9 * v, 0.22)
    x = biquad(x, 'peak', 100, 3.0, 0.9)
    x = biquad(x, 'peak', 320, -1.5, 1.0)
    return lp(hp(punch(parcomp(x, 0.2), 1.5), 38, 4), 9000 if v else 3000)

def k_neuf(v, rng, j):
    t = T(0.55)
    f = 54 * j(.004) + (130 + 75 * v) * ex(t, 0.011) + 34 * ex(t, 0.055)
    body = 0.75 * sine(f, t, 0.02) + 0.25 * tri(f, t, 0.02)
    body *= np.where(t < 0.025, 1, ex(t - 0.025, 0.105 * j(.03)))
    click = bp(noise(t, rng), 900, 7000) * ex(t, 0.0018) + 3 * lp((t < 0.0006).astype(float), 6000)
    x = norm(body) + (0.15 + 0.3 * v) * norm(click)
    x = sat(x, 1.3 + 1.3 * v, 0.06)
    x = biquad(x, 'peak', 90, 2.0, 1.0)
    x = biquad(x, 'peak', 380, -3.5, 1.0)
    x = biquad(x, 'peak', 3600, 2.0 + 2 * v, 1.0)
    return lp(hp(punch(parcomp(x, 0.25), 1.5), 35, 4), 11000 if v else 3500)

def k_acier(v, rng, j):
    t = T(0.55)
    f = 54 * j(.003) + (190 + 120 * v) * ex(t, 0.008) + 38 * ex(t, 0.038)
    amp = np.where(t < 0.045, 1, ex(t - 0.045, 0.11 * j(.02)))
    body = sine(f, t)
    d = body * amp + 0.12 * lp(noise(t, rng), 5000) * ex(t, 0.004)
    d = sat(d, 2.0 + 2.5 * v, 0.1)
    d = biquad(d, 'peak', 180, -4, 0.8)
    d = biquad(d, 'peak', 1400, 5 + 3 * v, 0.7)
    d = np.sin(np.pi / 2 * norm(d) * (1.1 + 0.5 * v))          # repliement doux
    d = biquad(d, 'peak', 3200, 3, 1.2)
    d = sat(d, 1.5 + v)
    d = lp(hp(d, 130, 4), 5000 + 5000 * v, 4) * ex(t, 0.085)
    sub = sine(f, t) * amp
    x = norm(sub) + (0.22 + 0.2 * v) * d
    return hp(punch(sat(x, 1.25), 1.5), 28)

def k_velours(v, rng, j):
    t = T(0.65)
    f = 60 * j(.003) + (55 + 40 * v) * ex(t, 0.016) + 40 * ex(t, 0.003)
    body = sine(f, t, 0.03) * ex(t, (0.12 + 0.025 * v) * j(.02))
    click = lp(noise(t, rng), 2200) * ex(t, 0.0022) + 2 * lp((t < 0.0008).astype(float), 2000)
    x = norm(body) + (0.10 + 0.12 * v) * norm(click)
    x = sat(x, 1.0 + 0.5 * v, 0.15)
    x = biquad(x, 'peak', 100, 2.0, 1.0)
    x = biquad(x, 'peak', 280, -1.5, 1.0)
    return hp(lp(parcomp(x, 0.2), 6000 if v else 2000), 35, 4)

def k_basse808(v, rng, j):
    t = T(2.15)
    f0 = 32.703
    f = f0 * (1 + 1.0 * ex(t, 0.055) + (3.0 + 2 * v) * ex(t, 0.007)) * j(.001)
    amp = ex(t, 0.62 * j(.015)) * np.clip((2.15 - t) / 0.4, 0, 1)
    body = sine(f, t) * amp
    click = bp(noise(t, rng), 700, 5000) * ex(t, 0.002) + 2.5 * lp((t < 0.0007).astype(float), 4000)
    x = norm(body) + (0.12 + 0.18 * v) * norm(click)
    x = sat(x, 1.7 + 0.9 * v, 0.3)
    # voie parallèle : harmoniques audibles sur de petits haut-parleurs
    up = sat(body, 4.0, 0.35)
    up = lp(hp(up, 90, 4), 900 + 900 * v) * ex(t, 0.7)
    x = x + 0.28 * up
    x = biquad(x, 'peak', 200, -1.5, 1.0)
    return hp(x, 20)

def snare_common(v, t, rng, body, ns, lvl, drive=1.3, air=2.0):
    x = body + lvl * ns
    x = sat(x, drive if v else 1.05, 0.05)
    x = biquad(x, 'highshelf', 6500, air if v else -1.5)
    return hp(punch(parcomp(x, 0.3), 2.0), 110)

def s_huit(v, rng, j):
    t = T(0.45)
    b = sine(180 * j(.006) * (1 + 0.25 * ex(t, 0.006)), t) * ex(t, 0.055 * j(.05)) \
        + 0.6 * sine(331 * j(.006) * (1 + 0.15 * ex(t, 0.005)), t) * ex(t, 0.038 * j(.05))
    ns = lp(hp(noise(t, rng), 1700), 6500 + 4500 * v) * at(t, 0, (0.06 + 0.025 * v) * j(.06))
    ns = biquad(ns, 'peak', 4200 * j(.02), 3, 1.0)
    return snare_common(v, t, rng, norm(b), norm(ns), 0.9 + 0.35 * v)

def s_neuf(v, rng, j):
    t = T(0.45)
    pe = 1 + (0.35 + 0.35 * v) * ex(t, 0.011)
    b = tri(178 * j(.006) * pe, t) * ex(t, 0.06 * j(.04)) + 0.7 * tri(274 * j(.006) * pe, t) * ex(t, 0.042)
    n1 = bp(noise(t, rng), 500, 8500) * ex(t, 0.045 * j(.05))
    n2 = hp(noise(t, rng), 3200) * ex(t, (0.07 + 0.04 * v) * j(.06))
    ns = lp(0.8 * n1 + 0.7 * n2, 8000 + 6000 * v)
    return snare_common(v, t, rng, norm(b), norm(ns), 1.0 + 0.35 * v, 1.9)

def s_acier(v, rng, j):
    t = T(0.45)
    b = tri(205 * j(.006) * (1 + 0.8 * ex(t, 0.012)), t) * ex(t, 0.06)
    n = bp(noise(t, rng), 800, 9000) * ex(t, 0.07 * j(.07))
    d = int(SR / (780 * j(.004)))                               # peigne métallique
    n = n + 0.55 * np.concatenate((np.zeros(d), n[:-d]))
    ring = fmcluster(t, rng, 640) * ex(t, 0.045)
    x = sat(norm(b) + (1.0 + 0.4 * v) * norm(n) + 0.3 * ring, 1.6 + 2.2 * v, 0.08)
    x = biquad(x, 'peak', 2500, 3, 0.9)
    x = lp(x, 7000 + 6000 * v)
    return hp(punch(x * ex(t, 0.14), 2.5), 130)

def s_velours(v, rng, j):
    t = T(0.45)
    b = sine(192 * j(.005) * (1 + 0.2 * ex(t, 0.01)), t) * ex(t, 0.045)
    rim = sine(428 * j(.004), t) * ex(t, 0.02) + 0.6 * sine(1745 * j(.004), t) * ex(t, 0.008)
    ns = bp(noise(t, rng), 2200, 9000 + 4000 * v, 1) * at(t, 0, 0.08 * j(.07), 0.0004)
    x = 0.8 * norm(b) + (0.3 + 0.3 * v) * norm(rim) + (0.85 + 0.35 * v) * norm(ns)
    return snare_common(v, t, rng, x, 0, 0, 1.2, 1.0)

def bursts(t, rng, times, btau, tail_start, tail_tau, tail_lvl):
    env = 0
    for i, s in enumerate(times):
        env = env + at(t, s + (rng.uniform(-.0007, .0007) if i else 0), btau) * (1 - 0.1 * i)
    n = noise(t, rng)
    return n * env + tail_lvl * noise(t, rng) * at(t, tail_start, tail_tau, 0.002)

def s_basse808(v, rng, j):
    t = T(0.5)
    b = tri(222 * j(.005) * (1 + 0.5 * ex(t, 0.009)), t) * ex(t, 0.048)
    ns = hp(noise(t, rng), 2000) * ex(t, (0.075 + 0.02 * v) * j(.05))
    cl = bp(bursts(t, rng, (0.001, 0.011), 0.0035, 0.018, 0.07, 0.35), 900, 4200)
    x = 0.85 * norm(b) + (0.9 + 0.3 * v) * norm(ns) + 0.6 * norm(cl)
    return snare_common(v, t, rng, x, 0, 0, 2.1, 3.0)

def clap(v, rng, j, times, centre, tau, drive, top, dur=0.55, q=1.1):
    t = T(dur)
    x = bursts(t, rng, times, 0.0042, times[-1] + 0.009, tau * (0.75 + 0.25 * v) * j(.07), 0.55)
    y = biquad(x, 'bp', centre * j(.025), q=q) + 0.45 * biquad(x, 'bp', centre * 2.35 * j(.025), q=1.4) \
        + 0.12 * hp(x, 3500)
    y = sat(y, drive if v else 1.0)
    y = hp(lp(y, top if v else top * 0.55), 450)
    # queue de pièce courte, indépendante à gauche et à droite au-dessus de 500 Hz
    side = hp(lp(noise(t, rng), top * 0.8), 700) * at(t, times[-1] + 0.006, tau * 1.15, 0.006)
    y = norm(parcomp(y, 0.25))
    st = widen(y, rng, 0.25)
    s = 0.07 * side / (np.std(side[:int(0.1 * SR)]) + 1e-9) * np.std(y[:int(0.1 * SR)])
    st[:, 0] += s
    st[:, 1] -= s
    return st

def c_huit(v, rng, j): return clap(v, rng, j, (0, .0102, .0205, .0305), 1050, 0.085, 1.4, 9000)
def c_neuf(v, rng, j): return clap(v, rng, j, (0, .0093, .0188), 1200, 0.095, 1.7, 11000, q=0.9)
def c_acier(v, rng, j): return clap(v, rng, j, (0, .0085, .017, .027), 1500, 0.06, 4.5, 9000, q=0.8)
def c_velours(v, rng, j): return clap(v, rng, j, (0, .012, .023), 1150, 0.08, 1.15, 8000, q=1.0)
def c_basse808(v, rng, j): return clap(v, rng, j, (0, .009, .019, .029), 1350, 0.09, 1.9, 13000, q=0.9)

HAT808 = (205.3, 304.4, 369.6, 522.7, 540.0, 800.0)

def hat_huit(v, rng, j, tau, dur):
    t = T(dur)
    m = squarebank(t, rng, HAT808)
    y = biquad(m, 'bp', 3440 * j(.01), q=3.0) * 0.55 + biquad(m, 'bp', 7100 * j(.01), q=2.5) \
        + 0.6 * hp(m, 9000)
    y = hp(y, 6000, 4)
    y = y + 0.2 * np.std(y) * hp(noise(t, rng), 8000)
    y = y * at(t, 0, tau * j(.06), 0.0003)
    y = biquad(sat(y, 1.2), 'highshelf', 11000, 1 if v else -5)
    return lp(hp(y, 5500), 17000 if v else 10000)

def hat_neuf(v, rng, j, tau, dur):
    t = T(dur)
    m = partials(t, rng, 70, 3000, 14500, 9.0, 0.1, seed=909, spread=0.2) \
        + 0.35 * fmcluster(t, rng, 3900) + 0.45 * norm(hp(noise(t, rng), 6000))
    m = crush(m, 6, 33500 * j(.006))
    env = 0.6 * ex(t, tau * 0.5 * j(.05)) + 0.4 * ex(t, tau * 1.4 * j(.05))
    y = hp(m * env, 5200, 4)
    y = biquad(y, 'peak', 4300, -2, 1.2)
    y = biquad(y, 'peak', 9800 * j(.02), 2, 1.0)
    return lp(y, 14500 if v else 9000, 3)

def hat_acier(v, rng, j, tau, dur):
    t = T(dur)
    m = noise(t, rng) * (0.6 + 0.4 * square(5231 * j(.004), t, rng.random())) \
        + 1.4 * fmcluster(t, rng, 5100)
    y = sat(hp(m, 5500, 4), 2.0 + 1.5 * v)
    y = biquad(y, 'peak', 8200 * j(.015), 4, 1.5)
    y = y * (0.7 * ex(t, tau * j(.05)) + 0.3 * ex(t, tau * 1.8))
    return lp(hp(y, 5800, 3), 15500 if v else 9500, 3)

def hat_velours(v, rng, j, tau, dur):
    t = T(dur)
    m = noise(t, rng) + 0.9 * partials(t, rng, 30, 5000, 13000, 9.0, 0, seed=55, spread=0.2)
    y = bp(m, 6200 * j(.015), 13500) * at(t, 0, tau * j(.07), 0.0007)
    y = biquad(y, 'peak', 8500, 2, 1.0)
    return hp(lp(y, 15000 if v else 9500), 4500)

def hat_basse808(v, rng, j, tau, dur):
    t = T(dur)
    sq = hp(squarebank(t, rng, [f * 1.42 for f in HAT808]), 7000, 4)
    m = norm(sq) + 0.35 * norm(hp(noise(t, rng), 9000))
    y = biquad(m, 'peak', 10500 * j(.015), 4, 1.2) * at(t, 0, tau * j(.05), 0.00015)
    y = biquad(sat(y, 1.3), 'highshelf', 12000, 2 if v else -5)
    return lp(hp(y, 7200, 3), 17500 if v else 11000)

HATS = {  # tau fermé, durée, tau ouvert, durée, largeur
    'huit': (hat_huit, .019, .13, .125, .60), 'neuf': (hat_neuf, .020, .13, .14, .62),
    'acier': (hat_acier, .017, .12, .12, .58), 'velours': (hat_velours, .022, .14, .12, .58),
    'basse808': (hat_basse808, .011, .09, .19, .78)}

def make_hat(kit, opened):
    fn, ct, cd, ot, od, = HATS[kit]
    def f(v, rng, j):
        k = 0.75 + 0.25 * v
        y = fn(v, rng, j, ot * k, od) if opened else fn(v, rng, j, ct * k, cd)
        return widen(norm(y), rng, 0.3, 500)
    return f

def tom(v, rng, j, f0, drop, tau, drive, wave=0.0, click=0.15, dur=0.65):
    t = T(dur)
    f = f0 * j(.004) * (1 + drop * (0.6 + 0.4 * v) * ex(t, 0.03))
    b = (1 - wave) * sine(f, t) + wave * tri(f, t)
    b = b * ex(t, tau * (0.85 + 0.15 * v) * j(.03)) + 0.12 * sine(f * 1.58, t) * ex(t, tau * 0.3)
    c = bp(noise(t, rng), 300, 3000 + 3000 * v) * ex(t, 0.006)
    x = norm(b) + click * (0.5 + 0.5 * v) * norm(c)
    x = sat(x, drive * (0.7 + 0.3 * v), 0.08)
    return lp(hp(punch(parcomp(x, 0.2), 1.5), 45), 9000 if v else 2500)

def t_huit(v, rng, j): return tom(v, rng, j, 98, 0.45, 0.14, 1.1)
def t_neuf(v, rng, j): return tom(v, rng, j, 105, 0.7, 0.12, 1.7, 0.3, 0.3)
def t_acier(v, rng, j): return tom(v, rng, j, 88, 1.3, 0.11, 3.2, 0.2, 0.35)
def t_velours(v, rng, j): return tom(v, rng, j, 112, 0.3, 0.12, 1.0, 0.0, 0.12)
def t_basse808(v, rng, j): return tom(v, rng, j, 82, 0.6, 0.17, 1.8)

def p_huit(v, rng, j):
    """Cloche de vache."""
    t = T(0.45)
    m = square(540 * j(.003), t, rng.random()) + square(800 * j(.003), t, rng.random())
    y = biquad(m, 'bp', 850, q=2.2) + 0.3 * biquad(m, 'bp', 2600, q=2.0)
    y *= 0.65 * ex(t, 0.012) + 0.35 * ex(t, 0.085 * j(.05))
    return hp(lp(sat(y, 1.4), 9000 if v else 4000), 350)

def p_neuf(v, rng, j):
    """Coup sur le cercle."""
    t = T(0.25)
    y = sine(1720 * j(.004), t) * ex(t, 0.009) + 0.8 * sine(487 * j(.004), t) * ex(t, 0.016) \
        + 0.5 * tri(1105 * j(.004), t) * ex(t, 0.007) + 0.6 * bp(noise(t, rng), 2000, 9000) * ex(t, 0.0025)
    return hp(lp(sat(y, 1.3 + 1.2 * v), 12000 if v else 4500), 300)

def p_acier(v, rng, j):
    """Frappe de tôle."""
    t = T(0.45)
    f = 387 * j(.003)
    idx = (2.0 + 2.5 * v) * ex(t, 0.05)
    y = np.sin(2 * np.pi * f * t + idx * sine(f * 1.414, t)) + 0.7 * sine(f * 2.76, t) * ex(t, 0.06) \
        + 0.5 * sine(f * 5.4, t) * ex(t, 0.03) + 0.3 * bp(noise(t, rng), 1500, 7000) * ex(t, 0.006)
    y = sat(y * ex(t, 0.09 * j(.04)), 2.2)
    return hp(lp(y, 12000 if v else 5000), 220)

def p_velours(v, rng, j):
    """Bois FM."""
    t = T(0.3)
    f = 392 * j(.004)
    idx = (0.9 + 1.2 * v) * ex(t, 0.008)
    y = np.sin(2 * np.pi * phase(f * (1 + 0.08 * ex(t, 0.004))) + idx * sine(f * 2.41, t)) * ex(t, 0.042 * j(.05)) \
        + 0.25 * sine(f * 3.93, t) * ex(t, 0.012) + 0.2 * bp(noise(t, rng), 1500, 6000) * ex(t, 0.002)
    return hp(lp(y, 10000 if v else 4000), 180)

def p_basse808(v, rng, j):
    """Cloche FM courte."""
    t = T(0.45)
    f = 698.46 * j(.002)
    idx = (1.0 + 1.5 * v) * ex(t, 0.03)
    y = np.sin(2 * np.pi * f * t + idx * sine(f * 3.5, t)) * ex(t, 0.085 * j(.04)) \
        + 0.35 * sine(f * 2.0, t) * ex(t, 0.04)
    return hp(lp(sat(y, 1.2), 12000 if v else 5000), 300)

def ride(v, rng, j, dur, tau, seed, bell, wash, cl_lo, cl_hi, top, fm, crushed=False, sq=False):
    t = T(dur)
    fix = np.random.default_rng(seed)
    m = np.zeros(len(t))
    for i in range(150):
        # quelques modes dominants, beaucoup de modes faibles ; les aigus s'éteignent plus vite
        f = np.exp(fix.uniform(np.log(cl_lo * 0.45), np.log(cl_hi))) * (1 + rng.uniform(-.002, .002))
        a = fix.random() ** 3 * min(1.0, (f / cl_lo) ** 2) * min(1.0, (cl_lo * 2 / f) ** 0.6)
        d = tau * fix.uniform(0.6, 1.5) * min(1.8, (cl_lo * 1.6 / f) ** 0.75)
        m += a * np.sin(2 * np.pi * (f * t + rng.random())) * ex(t, d)
    if sq:
        m = norm(m) * 0.6 + 0.5 * norm(hp(squarebank(t, rng, HAT808), 2800, 4)) * ex(t, tau * 0.8)
    ping = 0
    for k, (f, a) in enumerate(bell):
        ping = ping + a * sine(f * j(.0015), t, rng.random()) * ex(t, tau * (0.95 - 0.15 * k))
    n = noise(t, rng)
    w = hp(n, 7000) * ex(t, tau * 0.35) + 0.8 * bp(n, 3000, 8000) * ex(t, tau * 0.8)
    stick = bp(noise(t, rng), 2500, 9000) * ex(t, 0.004)
    y = norm(m) + 0.4 * norm(ping) * (0.6 + 0.4 * v) + wash * norm(w) + (0.35 + 0.35 * v) * norm(stick) \
        + fm * fmcluster(t, rng, 3100) * ex(t, tau * 0.3)
    if crushed:
        y = 0.55 * y + 0.45 * crush(y, 7, 34000) * ex(t, tau * 1.2)
    y = hp(y, 1500, 2)
    y = biquad(y, 'peak', 3800, -2, 0.9)
    y = lp(y, top if v else top * 0.62, 2)
    # deux temps : l'impact s'efface vite, la queue reste en retrait
    y = y * (0.45 + 0.55 * ex(t, 0.07))
    y = punch(norm(y), 2.0, 0.012)
    return widen(y, rng, 0.35, 500)

R = {  # durée forte, tau, graine, partiels de cloche, souffle, bas, haut, coupure, fm, options
    'huit':     (1.25, .38, 11, ((3440, 1), (5120, .5)), .15, 2600, 11000, 13000, .15, False, True),
    'neuf':     (1.35, .44, 12, ((2870, 1), (4310, .7), (6210, .4)), .35, 2500, 13000, 14000, .2, True, False),
    'acier':    (1.2, .38, 13, ((2230, 1), (3170, .8)), .25, 1800, 10000, 12000, .45, False, False),
    'velours':  (1.3, .42, 14, ((3010, 1), (4730, .35)), .22, 2800, 11000, 11000, .05, False, False),
    'basse808': (1.2, .38, 15, ((3520, 1), (5280, .8), (7040, .3)), .2, 3000, 14000, 15500, .12, False, False)}

def make_ride(kit):
    dur, tau, seed, bell, wash, lo, hi, top, fm, cr, sq = R[kit]
    def f(v, rng, j):
        return ride(v, rng, j, dur if v else dur * 0.72, tau * (0.8 + 0.2 * v), seed, bell, wash, lo, hi, top, fm, cr, sq)
    return f

KITS = {
    'huit': ('Huit', 'Esprit boîte analogique de 1980 : grave rond et court, percussions sèches.'),
    'neuf': ('Neuf', 'Esprit hybride house et techno de 1983 : grosse caisse nerveuse, métal granuleux.'),
    'acier': ('Acier', 'Techno industrielle : grosse caisse saturée et propre dans le grave, métal dur.'),
    'velours': ('Velours', 'Deep house et électronica : sons ronds, aérés et chauds.'),
    'basse808': ('Trap', 'Grosse caisse très longue accordée en do, caisse claire claquante, charlestons brillants.'),
}

def voice_fn(kit, voice):
    g = globals()
    if voice == 'kick': return g['k_' + kit]
    if voice == 'snare': return g['s_' + kit]
    if voice == 'clap': return g['c_' + kit]
    if voice == 'chh': return make_hat(kit, False)
    if voice == 'ohh': return make_hat(kit, True)
    if voice == 'tom': return g['t_' + kit]
    if voice == 'perc': return g['p_' + kit]
    return make_ride(kit)

# ---------------------------------------------------------------- sortie
def kweight(x, sr=SR_OUT):
    """Pondération K (BS.1770), coefficients recalculés pour la fréquence donnée."""
    f0, G, Q = 1681.974, 3.99984, 0.70718
    K = np.tan(np.pi * f0 / sr); Vh = 10 ** (G / 20); Vb = Vh ** 0.49967
    a0 = 1 + K / Q + K * K
    x = signal.lfilter([(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0],
                       [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0], x, axis=0)
    f0, Q = 38.1355, 0.50033
    K = np.tan(np.pi * f0 / sr); a0 = 1 + K / Q + K * K
    return signal.lfilter([1, -2, 1], [1, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0], x, axis=0)

def loudness(x, win=0.12):
    """Sonie pondérée K maximale sur une fenêtre courte (perception d'un coup isolé)."""
    y = kweight(x)
    p = y ** 2 if y.ndim == 1 else np.mean(y ** 2, axis=1)
    n = int(win * SR_OUT)
    p = np.concatenate((p, np.zeros(n)))
    c = np.concatenate(([0], np.cumsum(p)))
    return 10 * np.log10(np.max(c[n:] - c[:-n]) / n + 1e-12)

def finalize(x, stereo_voice):
    """Décimation, recentrage, rognage de la queue et fondus."""
    x = signal.resample_poly(x, 1, OS, axis=0, window=DEC_FIR)
    x = signal.sosfilt(signal.butter(2, 18, 'highpass', fs=SR_OUT, output='sos'), x, axis=0)
    mag = np.abs(x) if x.ndim == 1 else np.max(np.abs(x), axis=1)
    pk = mag.max()
    last = np.nonzero(mag > pk * 10 ** (-54 / 20))[0][-1]
    n = min(len(x), last + 1)
    x = x[:n].copy()
    fade = max(int(0.006 * SR_OUT), int(n * 0.18))
    w = 0.5 + 0.5 * np.cos(np.linspace(0, np.pi, fade))
    fin = 6
    ramp = np.linspace(0.3, 1, fin)
    env = np.ones(n)
    env[-fade:] = w
    env[:fin] = ramp
    x = x * (env if x.ndim == 1 else env[:, None])
    # retrait du résidu continu sans toucher aux extrémités
    bump = np.sin(np.linspace(0, np.pi, n)) ** 2 * env
    for c in ([x] if x.ndim == 1 else [x[:, 0], x[:, 1]]):
        c -= bump * c.sum() / bump.sum()
    return x

def write(path, x, seed):
    rng = np.random.default_rng(seed)
    d = (rng.random(x.shape) - rng.random(x.shape)) / 32768.0
    d[-1] = 0
    y = np.clip(np.round((x + d) * 32767), -32768, 32767).astype(np.int16)
    sf.write(path, y, SR_OUT, subtype='PCM_16')

# sonie cible de chaque voix par rapport à la grosse caisse (dB)
BALANCE = {'kick': 0, 'snare': -2.5, 'clap': -4.0, 'chh': -14.0, 'ohh': -12.0, 'tom': -4.0, 'perc': -9.0, 'ride': -14.0}
TRIM = {('velours', 'snare'): -1.0, ('velours', 'ride'): -1.0, ('velours', 'chh'): -1.0,
        ('acier', 'ride'): -0.5, ('basse808', 'chh'): 0.5}
PEAK = {0: 10 ** (-3.5 / 20), 1: 10 ** (-1.0 / 20)}

def render_kit(kit):
    outdir = os.path.join(ROOT, 'electronic', kit)
    shutil.rmtree(outdir, ignore_errors=True)
    os.makedirs(outdir)
    voices, loud = {}, {}
    for voice in VOICES:
        fn = voice_fn(kit, voice)
        layers = []
        for v in (0, 1):
            takes = []
            for r in range(NRR.get(voice, 2)):
                rng = np.random.default_rng(zlib.crc32(f'{kit}/{voice}/{v}/{r}'.encode()))
                j = lambda a, rng=rng: 1 + rng.uniform(-a, a)
                x = fn(v, rng, j)
                if not v and x.ndim == 2:        # couche douce en mono : budget de taille
                    x = x.mean(axis=1)
                takes.append(finalize(x, voice in STEREO))
            # round robins à sonie égale, puis crête de couche commune
            l = np.array([loudness(x) for x in takes])
            takes = [x * 10 ** ((l.mean() - li) / 20) for x, li in zip(takes, l)]
            g = PEAK[v] / max(np.max(np.abs(x)) for x in takes)
            files = []
            for r, x in enumerate(takes):
                name = f'electronic/{kit}/{voice}-{"sf"[v]}{r + 1}.wav'
                write(os.path.join(ROOT, name), x * g, zlib.crc32(name.encode()))
                files.append(name)
            if v:
                loud[voice] = np.mean([loudness(x * g) for x in takes])
            layers.append({'vmax': 1 if v else 0.55, 'files': files})
        voices[voice] = {'gain': 1, 'layers': layers}
    return voices, loud

def render_kits():
    res = {k: render_kit(k) for k in KITS}
    # référence commune : la plus haute qui garde tous les gains <= 1
    ref = min(loud[v] - BALANCE[v] - TRIM.get((k, v), 0) for k, (_, loud) in res.items() for v in ('kick', 'snare', 'clap', 'tom'))
    kits = []
    for k, (voices, loud) in res.items():
        for v in VOICES:
            g = 10 ** ((ref + BALANCE[v] + TRIM.get((k, v), 0) - loud[v]) / 20)
            voices[v]['gain'] = round(float(min(1.0, g)), 3)
        kits.append({'id': k, 'name': KITS[k][0], 'desc': KITS[k][1],
                     'source': 'Synthèse originale Zik', 'license': 'Création Zik', 'voices': voices})
    return kits

# ---------------------------------------------------------------- réponses impulsionnelles
ISR = SR_OUT

def decay_noise(rng, dur, bands, build=0.0):
    """Bruit stéréo à décroissance dépendant de la fréquence. bands = [(bas, haut, rt60, gain)]."""
    n = int(dur * ISR)
    t = np.arange(n) / ISR
    out = np.zeros((n, 2))
    src = rng.standard_normal((n, 2))
    spec = np.fft.rfft(src, n, axis=0)
    f = np.fft.rfftfreq(n, 1 / ISR)
    lf = np.log2(np.maximum(f, 1))
    # poids de bandes en cosinus sur l'axe logarithmique : recouvrement sans creux
    cent = np.array([np.log2(np.sqrt(lo * hi)) for lo, hi, _, _ in bands])
    for i, (lo, hi, rt, g) in enumerate(bands):
        w = np.interp(lf, cent, np.eye(len(bands))[i])
        b = np.fft.irfft(spec * w[:, None], n, axis=0)
        out += g * b * 10 ** (-3 * t / rt)[:, None]
    if build:
        out *= (1 - np.exp(-t / build))[:, None]
    return out

def allpass_chain(x, a, n):
    for _ in range(n):
        x = signal.lfilter([a, 1], [1, a], x, axis=0)
    return x

def ir_finish(x, lo=60, hi=18000, energy=1.0):
    x = signal.sosfilt(signal.butter(2, lo, 'highpass', fs=ISR, output='sos'), x, axis=0)
    x = signal.sosfilt(signal.butter(2, hi, 'lowpass', fs=ISR, output='sos'), x, axis=0)
    n = len(x)
    f = int(n * 0.15)
    x[-f:] *= (0.5 + 0.5 * np.cos(np.linspace(0, np.pi, f)))[:, None]
    x -= x.mean(axis=0)
    x[:4] *= np.linspace(0, 1, 4)[:, None]
    x[-1] = 0
    return x * np.sqrt(energy / (np.sum(x ** 2, axis=0)))

def ir_plaque(rng):
    bands = [(60, 150, 1.6, .7), (150, 400, 2.3, .9), (400, 1200, 2.4, 1), (1200, 3500, 2.0, 1),
             (3500, 8000, 1.4, .85), (8000, 18000, 0.8, .6)]
    x = decay_noise(rng, 2.2, bands, 0.004)
    # dispersion : les graves arrivent après les aigus
    d = np.stack([allpass_chain(x[:, c], a, 90) for c, a in enumerate((-0.62, -0.60))], axis=1)
    d[:int(.5 * ISR)] += 0.35 * x[:int(.5 * ISR)]
    return ir_finish(d, 90, 16000)

def ir_chambre(rng):
    bands = [(80, 250, .55, .8), (250, 1000, .65, 1), (1000, 4000, .55, .9), (4000, 9000, .4, .7), (9000, 18000, .25, .45)]
    x = decay_noise(rng, 0.7, bands, 0.012)
    x /= np.sqrt(np.sum(x ** 2, axis=0))
    early = np.zeros_like(x)
    for c in range(2):
        for k in range(14):
            d = 0.0025 + 0.04 * (k / 14) ** 1.3 + rng.uniform(0, 0.003)
            i = int(d * ISR)
            h = np.zeros(24); h[0] = 1
            h = signal.lfilter([1 - 0.04 * k], [1, -0.04 * k], h)
            early[i:i + 24, c] += h * rng.choice((-1, 1)) * 0.28 * (1 - k / 18)
    return ir_finish(x * 0.75 + early, 100, 15000)

def ir_hall(rng):
    bands = [(60, 200, 3.6, .9), (200, 700, 3.5, 1), (700, 2000, 3.0, .85), (2000, 5000, 2.0, .6),
             (5000, 10000, 1.1, .35), (10000, 18000, .6, .18)]
    x = decay_noise(rng, 3.5, bands, 0.06)
    for c in range(2):
        for k in range(10):
            i = int(rng.uniform(.012, .09) * ISR)
            x[i, c] += rng.choice((-1, 1)) * 0.5 * np.std(x[:ISR // 4]) * 6
    return ir_finish(x, 70, 12000)

def ir_ressort(rng):
    dur = 1.8
    n = int(dur * ISR)
    out = np.zeros((n, 2))
    for c in range(2):
        for spring, (delay, a, g) in enumerate(((0.033, 0.64, 0.80), (0.041, 0.60, 0.78))):
            delay *= 1 + 0.045 * (c * 2 - 1) * (1 if spring else -1)
            imp = np.zeros(int(0.09 * ISR)); imp[0] = 1
            chirp = allpass_chain(imp, a, 110)
            chirp = signal.sosfilt(signal.butter(4, [120, 4800], 'bandpass', fs=ISR, output='sos'), chirp)
            pulse = chirp.copy()
            pos = 0.004 + 0.005 * spring + 0.002 * c
            k = 0
            while pos < dur and k < 60:
                i = int(pos * ISR)
                m = min(len(pulse), n - i)
                out[i:i + m, c] += pulse[:m] * g ** k * rng.choice((1.0, 1.0, 0.8))
                # chaque aller-retour disperse et assombrit un peu plus
                if k < 14:
                    pulse = allpass_chain(np.concatenate((pulse, np.zeros(200))), a, 14)[:int(0.11 * ISR)]
                    pulse = signal.lfilter([0.8], [1, -0.2], pulse)
                pos += delay * (1 + rng.uniform(-0.025, 0.025))
                k += 1
    diff = decay_noise(rng, dur, [(120, 500, 1.6, .8), (500, 1800, 1.7, 1), (1800, 5000, 1.1, .6), (5000, 9000, .5, .1)], 0.08)
    out = out / np.sqrt(np.sum(out ** 2, axis=0)) + 0.55 * diff / np.sqrt(np.sum(diff ** 2, axis=0))
    return ir_finish(out, 130, 6000)

def ir_abysse(rng):
    bands = [(40, 150, 6.0, .8), (150, 500, 6.5, 1), (500, 1500, 5.0, .8), (1500, 4000, 3.2, .45),
             (4000, 9000, 1.8, .22), (9000, 16000, 1.0, .08)]
    x = decay_noise(rng, 6.0, bands, 0.35)
    t = np.arange(len(x)) / ISR
    for c in range(2):   # lente ondulation d'amplitude, différente à gauche et à droite
        x[:, c] *= 1 + 0.18 * np.sin(2 * np.pi * (0.31 + 0.12 * c) * t + 2.1 * c)
    return ir_finish(x, 50, 11000)

IRS = [('plaque', 'Plaque', ir_plaque), ('chambre', 'Chambre', ir_chambre), ('hall', 'Hall', ir_hall),
       ('ressort', 'Ressort', ir_ressort), ('abysse', 'Abysse', ir_abysse)]

def render_irs():
    os.makedirs(os.path.join(ROOT, 'ir'), exist_ok=True)
    out = []
    for i, (iid, name, fn) in enumerate(IRS):
        x = fn(np.random.default_rng(7000 + i))
        pk = np.max(np.abs(x))
        assert pk < 0.99, (iid, pk)
        write(os.path.join(ROOT, 'ir', iid + '.wav'), x, 90 + i)
        out.append({'id': iid, 'name': name, 'file': f'ir/{iid}.wav'})
    return out

def main():
    os.makedirs(ROOT, exist_ok=True)
    kits = render_kits()
    irs = render_irs()
    with open(os.path.join(ROOT, 'manifest-electronic.json'), 'w', encoding='utf-8') as f:
        json.dump({'kits': kits, 'instruments': [], 'irs': irs}, f, ensure_ascii=False, indent=1)
    total = sum(os.path.getsize(os.path.join(d, n)) for sub in ('electronic', 'ir')
                for d, _, fs in os.walk(os.path.join(ROOT, sub)) for n in fs)
    print(f'taille totale : {total / 1e6:.2f} Mo')
    for k in kits:
        print(k['id'], {v: k['voices'][v]['gain'] for v in VOICES})

if __name__ == '__main__':
    main()
