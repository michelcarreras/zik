//! zik-synth : port de la classe ZikSynth de app/js/worklets.js. Mêmes calculs, en f64.
//! Toute correction là-bas doit être reportée ici.

use std::sync::OnceLock;

use serde_json::Value;

const CTRL: usize = 16;
const POLY: usize = 8;
const SLOTS: usize = 14;
const MAXUNI: usize = 7;
const LN2: f64 = std::f64::consts::LN_2;
const PI: f64 = std::f64::consts::PI;
const SINN: usize = 4096;

fn sint() -> &'static [f32] {
    static T: OnceLock<Vec<f32>> = OnceLock::new();
    T.get_or_init(|| (0..=SINN).map(|i| (2.0 * PI * i as f64 / SINN as f64).sin() as f32).collect())
}
fn sinc01(p: f64) -> f64 {
    let t = sint();
    let x = p * SINN as f64;
    let i = (x as usize).min(SINN - 1);
    t[i] as f64 + (t[i + 1] as f64 - t[i] as f64) * (x - i as f64)
}

fn blep(a: f64) -> f64 {
    if a >= 1.0 {
        let b = 2.0 - a;
        let b2 = b * b;
        return b2 * b2 * (1.0 / 24.0);
    }
    let a3 = a * a * a;
    0.5 - a * (2.0 / 3.0) + a3 * (1.0 / 3.0) - a3 * a * 0.125
}
fn blamp(a: f64) -> f64 {
    if a >= 1.0 {
        let b = 2.0 - a;
        let b2 = b * b;
        return b2 * b2 * b * (1.0 / 120.0);
    }
    let a2 = a * a;
    let a4 = a2 * a2;
    7.0 / 30.0 - a * 0.5 + a2 * (1.0 / 3.0) - a4 * (1.0 / 12.0) + a4 * a * (1.0 / 40.0)
}

/// forme d'onde à la phase p, avec correction anti-repliement
#[inline(always)]
fn onde(kind: u8, p: f64, dt: f64, pw: f64) -> f64 {
    match kind {
        0 => {
            let mut y = 2.0 * p - 1.0;
            if p < 2.0 * dt {
                y += 2.0 * blep(p / dt);
            } else if p > 1.0 - 2.0 * dt {
                y -= 2.0 * blep((1.0 - p) / dt);
            }
            y
        }
        1 => {
            let mut y = (if p < pw { 1.0 } else { -1.0 }) - (2.0 * pw - 1.0);
            let w = 2.0 * dt;
            if p < w {
                y -= 2.0 * blep(p / dt);
            }
            if p > 1.0 - w {
                y += 2.0 * blep((1.0 - p) / dt);
            }
            let d = p - pw;
            if d >= 0.0 {
                if d < w {
                    y += 2.0 * blep(d / dt);
                }
            } else if -d < w {
                y -= 2.0 * blep(-d / dt);
            }
            y
        }
        2 => {
            let mut y = if p < 0.5 { 4.0 * p - 1.0 } else { 3.0 - 4.0 * p };
            let w = 2.0 * dt;
            if p < w {
                y += 8.0 * dt * blamp(p / dt);
            } else if p > 1.0 - w {
                y += 8.0 * dt * blamp((1.0 - p) / dt);
            }
            let d = (p - 0.5).abs();
            if d < w {
                y -= 8.0 * dt * blamp(d / dt);
            }
            y
        }
        _ => sinc01(p),
    }
}

/// Valeur brute utilisée par la modulation de fréquence (comme waveAt)
fn onde_fm(kind: u8, q: f64, dt: f64, pw: f64) -> f64 {
    match kind {
        3 => sinc01(q),
        2 => {
            if q < 0.5 {
                4.0 * q - 1.0
            } else {
                3.0 - 4.0 * q
            }
        }
        0 => onde(0, q, dt, pw),
        _ => (if q < pw { 1.0 } else { -1.0 }) - (2.0 * pw - 1.0),
    }
}

/// Un groupe de N oscillateurs de même forme, calculés ensemble : le processeur les mène de front au
/// lieu d'attendre chaque phase. Les sommes se font dans le même ordre qu'un par un : même son au bit près.
#[inline(always)]
#[allow(clippy::too_many_arguments)]
fn groupe<const K: u8, const N: usize>(l: &mut [f64], r: &mut [f64], ph: &mut [f64], dt: &[f64], ddt: &[f64], gl: &[f64], gr: &[f64], pw: f64) {
    let mut p: [f64; N] = std::array::from_fn(|u| ph[u]);
    let mut d: [f64; N] = std::array::from_fn(|u| dt[u]);
    let dd: [f64; N] = std::array::from_fn(|u| ddt[u]);
    let gl: [f64; N] = std::array::from_fn(|u| gl[u]);
    let gr: [f64; N] = std::array::from_fn(|u| gr[u]);
    for (a, b) in l.iter_mut().zip(r.iter_mut()) {
        let (mut x, mut z) = (*a, *b);
        for u in 0..N {
            d[u] += dd[u];
            p[u] += d[u];
            if p[u] >= 1.0 {
                p[u] -= 1.0;
            }
            let y = onde(K, p[u], d[u], pw);
            x += y * gl[u];
            z += y * gr[u];
        }
        *a = x;
        *b = z;
    }
    ph[..N].copy_from_slice(&p);
}

#[allow(clippy::too_many_arguments)]
fn banc<const K: u8>(l: &mut [f64], r: &mut [f64], ph: &mut [f64], dt: &[f64], ddt: &[f64], gl: &[f64], gr: &[f64], pw: f64) {
    let n = ph.len();
    let mut u = 0;
    while n - u >= 4 {
        groupe::<K, 4>(l, r, &mut ph[u..], &dt[u..], &ddt[u..], &gl[u..], &gr[u..], pw);
        u += 4;
    }
    match n - u {
        3 => groupe::<K, 3>(l, r, &mut ph[u..], &dt[u..], &ddt[u..], &gl[u..], &gr[u..], pw),
        2 => groupe::<K, 2>(l, r, &mut ph[u..], &dt[u..], &ddt[u..], &gl[u..], &gr[u..], pw),
        1 => groupe::<K, 1>(l, r, &mut ph[u..], &dt[u..], &ddt[u..], &gl[u..], &gr[u..], pw),
        _ => {}
    }
}

/// Les oscillateurs d'un même timbre (un par voix d'unisson).
#[allow(clippy::too_many_arguments)]
fn oscs(kind: u8, l: &mut [f64], r: &mut [f64], ph: &mut [f64], dt: &[f64], ddt: &[f64], gl: &[f64], gr: &[f64], pw: f64) {
    match kind {
        0 => banc::<0>(l, r, ph, dt, ddt, gl, gr, pw),
        1 => banc::<1>(l, r, ph, dt, ddt, gl, gr, pw),
        2 => banc::<2>(l, r, ph, dt, ddt, gl, gr, pw),
        _ => banc::<3>(l, r, ph, dt, ddt, gl, gr, pw),
    }
}

fn decimateur() -> &'static [f64; 12] {
    static H: OnceLock<[f64; 12]> = OnceLock::new();
    H.get_or_init(|| {
        fn i0(x: f64) -> f64 {
            let (mut s, mut t) = (1.0, 1.0);
            for k in 1..30 {
                t *= (x / (2.0 * k as f64)) * (x / (2.0 * k as f64));
                s += t;
            }
            s
        }
        let beta = 7.0;
        let mut c = [0.0; 12];
        let mut sum = 0.0;
        for (j, v) in c.iter_mut().enumerate() {
            let k = (2 * j + 1) as f64;
            let r = k / 23.0;
            *v = (PI * k / 2.0).sin() / (PI * k) * i0(beta * (1.0 - r * r * 0.999).sqrt()) / i0(beta);
            sum += 2.0 * *v;
        }
        for v in c.iter_mut() {
            *v *= 0.5 / sum;
        }
        c
    })
}
const HB_N: usize = 47;
const HB_M: usize = 23;

#[derive(Clone)]
pub struct Reglages {
    osc1: u8, osc2: u8, pw: f64, mix2: f64, oct2: f64, det2: f64, sub: f64, noise: f64, uni: f64, spread: f64, width: f64,
    cut: f64, res: f64, fenv: f64, fa: f64, fd: f64, fs: f64, fr: f64, aa: f64, ad: f64, a_s: f64, ar: f64,
    key: f64, vcut: f64, drive: f64, glide: f64, mono: bool, lfo_rate: f64, lfo_cut: f64, lfo_pitch: f64, drift: f64, fm: f64, gain: f64,
}
impl Default for Reglages {
    fn default() -> Self {
        Reglages { osc1: 0, osc2: 0, pw: 0.5, mix2: 0.0, oct2: 0.0, det2: 0.0, sub: 0.0, noise: 0.0, uni: 1.0, spread: 10.0, width: 0.5,
            cut: 2000.0, res: 0.2, fenv: 0.0, fa: 0.002, fd: 0.3, fs: 0.0, fr: 0.2, aa: 0.002, ad: 0.3, a_s: 0.8, ar: 0.15,
            key: 0.3, vcut: 0.0, drive: 0.0, glide: 0.0, mono: false, lfo_rate: 1.0, lfo_cut: 0.0, lfo_pitch: 0.0, drift: 0.1, fm: 0.0, gain: 0.0 }
    }
}
impl Reglages {
    pub fn appliquer(&mut self, v: &Value) {
        let Some(o) = v.as_object() else { return };
        for (k, v) in o {
            let n = v.as_f64().or_else(|| v.as_bool().map(|b| b as u8 as f64));
            let onde = || match v.as_str() {
                Some("pulse") => 1,
                Some("tri") => 2,
                Some("sine") => 3,
                _ => 0,
            };
            match (k.as_str(), n) {
                ("osc1", _) => self.osc1 = onde(),
                ("osc2", _) => self.osc2 = onde(),
                ("mono", Some(x)) => self.mono = x != 0.0,
                (cle, Some(x)) => {
                    let c = match cle {
                        "pw" => &mut self.pw, "mix2" => &mut self.mix2, "oct2" => &mut self.oct2, "det2" => &mut self.det2,
                        "sub" => &mut self.sub, "noise" => &mut self.noise, "uni" => &mut self.uni, "spread" => &mut self.spread,
                        "width" => &mut self.width, "cut" => &mut self.cut, "res" => &mut self.res, "fenv" => &mut self.fenv,
                        "fa" => &mut self.fa, "fd" => &mut self.fd, "fs" => &mut self.fs, "fr" => &mut self.fr, "aa" => &mut self.aa,
                        "ad" => &mut self.ad, "as" => &mut self.a_s, "ar" => &mut self.ar, "key" => &mut self.key,
                        "vcut" => &mut self.vcut, "drive" => &mut self.drive, "glide" => &mut self.glide, "lfoRate" => &mut self.lfo_rate,
                        "lfoCut" => &mut self.lfo_cut, "lfoPitch" => &mut self.lfo_pitch, "drift" => &mut self.drift,
                        "fm" => &mut self.fm, "gain" => &mut self.gain,
                        _ => continue,
                    };
                    *c = x;
                }
                _ => {}
            }
        }
    }
    fn unisson(&self) -> usize {
        (self.uni as i64).clamp(1, MAXUNI as i64) as usize
    }
}

#[derive(Clone)]
pub struct Evenement {
    off: bool,
    t: f64,
    n: f64,
    v: f64,
    end: Option<f64>,
    legato: bool,
    key: Option<i64>,
}
pub fn evenements(v: &Value) -> Vec<Evenement> {
    let mut liste: Vec<Evenement> = v.as_array().map(|a| {
        a.iter().map(|e| Evenement {
            off: e["type"] == "off",
            t: e["t"].as_f64().unwrap_or(0.0),
            n: e["n"].as_f64().unwrap_or(60.0),
            v: e["v"].as_f64().unwrap_or(0.8),
            end: e["end"].as_f64(),
            legato: e["legato"].as_bool().unwrap_or(false),
            key: e["key"].as_i64(),
        }).collect()
    }).unwrap_or_default();
    liste.sort_by(|a, b| a.t.total_cmp(&b.t));
    liste
}

#[derive(Clone, Default)]
struct Voix {
    ph1: [f64; MAXUNI], ph2: [f64; MAXUNI], sl: [f64; 4], sr: [f64; 4],
    active: bool, gate: bool, fading: bool,
    note: f64, pitch: f64, vel: f64, vel_s: f64, key: Option<i64>, end: f64, age: u64,
    amp: f64, astage: u8, fe: f64, fstage: u8,
    kill: f64, kill_step: f64, dr: f64, dr_t: f64, sph: f64, rng: i32, g: f64, dt: f64, glide_t: f64,
}

struct Lisse { lcut: f64, res: f64, drive: f64, mix2: f64, sub: f64, noise: f64, pw: f64, gain: f64, fm: f64, width: f64, spread: f64, det2: f64 }

#[derive(Default)]
struct Bloc {
    uni: usize, stereo: bool, cle_uni: Option<(u64, u64, usize, bool)>, r2: f64, g1: f64, g2: f64,
    cle_env: Option<[u64; 6]>, fa: f64, fd: f64, fr: f64, aa: f64, ad: f64, ar: f64, k: f64, in_g: f64, level: f64,
}

struct Tampons {
    ol: [f64; CTRL * 2], or: [f64; CTRL * 2], modu: [f64; CTRL * 2],
    bl: [f64; HB_N - 1 + CTRL * 2], br: [f64; HB_N - 1 + CTRL * 2],
    ua: [f64; MAXUNI], ul: [f64; MAXUNI], ur: [f64; MAXUNI],
}

pub struct Synthe {
    p: Reglages,
    file: Vec<Evenement>,
    qi: usize,
    voix: Vec<Voix>,
    count: u64,
    tenues: Vec<(i64, f64)>,
    graine: i32,
    bend: f64,
    last_note: Option<f64>,
    t: Box<Tampons>,
    tail: isize,
    c: Bloc,
    sm: Lisse,
    sr: f64,
}

pub enum Message {
    Evenements(Vec<Evenement>),
    Bend(f64),
    Reglages(Value),
    Relacher,
}

pub struct Options {
    pub params: Value,
    pub events: Value,
    pub sample_rate: f64,
}

fn xorshift(x: &mut i32) -> f64 {
    let mut v = *x;
    v ^= v.wrapping_shl(13);
    v ^= ((v as u32) >> 17) as i32;
    v ^= v.wrapping_shl(5);
    *x = v;
    (v as u32) as f64 / 4294967296.0
}

fn lisse_de(p: &Reglages) -> Lisse {
    Lisse { lcut: p.cut.log2(), res: p.res, drive: p.drive, mix2: p.mix2, sub: p.sub, noise: p.noise, pw: p.pw, gain: p.gain, fm: p.fm, width: p.width, spread: p.spread, det2: p.det2 }
}

impl Synthe {
    pub fn nouveau(o: Options) -> Self {
        let mut p = Reglages::default();
        p.appliquer(&o.params);
        let sm = lisse_de(&p);
        let mut file = evenements(&o.events);
        file.reserve(4096);
        Synthe {
            p, file, qi: 0, voix: vec![Voix::default(); SLOTS], count: 0, tenues: Vec::with_capacity(64), graine: 0x2545F491, bend: 0.0,
            last_note: None,
            t: Box::new(Tampons { ol: [0.0; 32], or: [0.0; 32], modu: [0.0; 32], bl: [0.0; 78], br: [0.0; 78], ua: [0.0; 7], ul: [0.0; 7], ur: [0.0; 7] }),
            tail: 0, c: Bloc::default(), sm, sr: o.sample_rate,
        }
    }

    /// Ordre de grandeur du travail du prochain bloc : voix actives fois voix d'unisson.
    pub fn charge(&self) -> usize {
        self.voix.iter().filter(|v| v.active).count() * self.p.unisson()
    }

    pub fn message(&mut self, m: &Message) {
        match m {
            Message::Evenements(e) => {
                self.file.drain(..self.qi);
                self.qi = 0;
                self.file.extend(e.iter().cloned());
                self.file.sort_by(|a, b| a.t.total_cmp(&b.t));
            }
            Message::Bend(v) => self.bend = *v,
            Message::Reglages(v) => {
                self.p.appliquer(v);
                if !self.voix.iter().any(|v| v.active) {
                    self.sm = lisse_de(&self.p);
                }
            }
            Message::Relacher => {
                self.file.clear();
                self.qi = 0;
                self.tenues.clear();
                for v in &mut self.voix {
                    if v.active {
                        relacher(v);
                    }
                }
            }
        }
    }

    fn allouer(&mut self) -> usize {
        let (mut audibles, mut victime, mut score) = (0, None, -1.0f64);
        for (i, v) in self.voix.iter().enumerate() {
            if !v.active || v.fading {
                continue;
            }
            audibles += 1;
            let s = if v.gate { 0.0 } else { 1e9 } + (self.count - v.age) as f64;
            if s > score {
                score = s;
                victime = Some(i);
            }
        }
        if audibles >= POLY {
            if let Some(i) = victime {
                let pas = self.voix[i].kill / (0.003 * self.sr * 2.0).max(1.0);
                let v = &mut self.voix[i];
                v.fading = true;
                v.gate = false;
                v.key = None;
                v.end = f64::INFINITY;
                v.kill_step = pas;
            }
        }
        if let Some(i) = self.voix.iter().position(|v| !v.active) {
            return i;
        }
        let mut bas = 0;
        for i in 1..SLOTS {
            if self.voix[i].fading && self.voix[i].kill < self.voix[bas].kill {
                bas = i;
            }
        }
        self.voix[bas].active = false;
        bas
    }

    fn note_on(&mut self, e: &Evenement, frame: f64) {
        let end = match e.end {
            None => f64::INFINITY,
            Some(t) => (frame + 8.0).max((t * self.sr).round()),
        };
        self.count += 1;
        if e.end.is_none() {
            if let Some(k) = e.key {
                self.tenues.push((k, e.n));
            }
        }
        // liaison ou mode mono : on reprend la voix en cours
        if self.p.mono || e.legato {
            let mut choix = None;
            let mut age = 0;
            for (i, w) in self.voix.iter().enumerate() {
                if w.active && !w.fading && (choix.is_none() || w.age > age) && (self.p.mono || w.gate) {
                    choix = Some(i);
                    age = w.age;
                }
            }
            if let Some(i) = choix {
                let (glide, count) = (self.p.glide, self.count);
                let v = &mut self.voix[i];
                let legato = e.legato && v.gate;
                v.glide_t = if legato { glide.max(0.055) } else { glide };
                v.note = e.n;
                v.key = e.key;
                v.end = end;
                v.age = count;
                if !(v.glide_t > 0.0) {
                    v.pitch = e.n;
                }
                if !legato {
                    v.vel = e.v;
                    v.astage = 0;
                    v.fstage = 0;
                }
                v.gate = true;
                return;
            }
        }
        let i = self.allouer();
        let uni = self.p.unisson();
        let (glide, mono, last, count) = (self.p.glide, self.p.mono, self.last_note, self.count);
        let v = &mut self.voix[i];
        v.active = true;
        v.gate = true;
        v.fading = false;
        v.kill = 1.0;
        v.note = e.n;
        v.glide_t = glide;
        v.pitch = match last {
            Some(n) if glide > 0.0 && mono => n,
            _ => e.n,
        };
        v.vel = e.v;
        v.vel_s = e.v;
        v.key = e.key;
        v.end = end;
        v.age = count;
        v.amp = 0.0;
        v.astage = 0;
        v.fe = 0.0;
        v.fstage = 0;
        v.sl = [0.0; 4];
        v.sr = [0.0; 4];
        v.sph = 0.0;
        v.g = -1.0;
        v.dt = -1.0;
        for k in 0..MAXUNI {
            v.ph1[k] = if uni > 1 { xorshift(&mut self.graine) } else { 0.0 };
            v.ph2[k] = if uni > 1 { xorshift(&mut self.graine) } else { 0.0 };
        }
        v.rng = ((self.graine as i64) ^ ((count as f64 * 2654435761.0) as i64 as i32 as i64)) as i32 | 1;
        v.dr = (xorshift(&mut self.graine) - 0.5) * 2.0;
        v.dr_t = (xorshift(&mut self.graine) - 0.5) * 2.0;
        self.last_note = Some(e.n);
    }

    fn note_off(&mut self, e: &Evenement) {
        self.tenues.retain(|(k, _)| Some(*k) != e.key);
        let tenue = self.tenues.last().copied();
        let (mono, glide) = (self.p.mono, self.p.glide);
        for v in &mut self.voix {
            if !v.active || v.fading || !v.gate || v.key != e.key {
                continue;
            }
            match tenue {
                Some((k, n)) if mono => {
                    v.note = n;
                    v.key = Some(k);
                    v.glide_t = glide;
                    if !(glide > 0.0) {
                        v.pitch = n;
                    }
                }
                _ => relacher(v),
            }
        }
    }

    fn preparer(&mut self) {
        let (p, sm, c, sr, sr2) = (&self.p, &self.sm, &mut self.c, self.sr, self.sr * 2.0);
        c.uni = p.unisson();
        c.stereo = c.uni > 1 && sm.width > 0.005;
        let cle = (sm.spread.to_bits(), sm.width.to_bits(), c.uni, c.stereo);
        if c.cle_uni != Some(cle) {
            c.cle_uni = Some(cle);
            let uni = c.uni;
            for u in 0..uni {
                let x = if uni == 1 { 0.0 } else { (u as f64 / (uni - 1) as f64) * 2.0 - 1.0 };
                self.t.ua[u] = (x * sm.spread * (LN2 / 1200.0)).exp();
                let sign = if (u as f64) < (uni - 1) as f64 / 2.0 {
                    if u & 1 == 1 { 1.0 } else { -1.0 }
                } else if (uni - 1 - u) & 1 == 1 {
                    -1.0
                } else {
                    1.0
                };
                let pan: f64 = if c.stereo { sign * x.abs() * sm.width } else { 0.0 };
                self.t.ul[u] = (1.0 - pan).sqrt();
                self.t.ur[u] = (1.0 + pan).sqrt();
            }
        }
        c.r2 = ((p.oct2 * 1200.0 + sm.det2) * (LN2 / 1200.0)).exp();
        let norm = 1.0 / (c.uni as f64).sqrt();
        c.g1 = (sm.mix2 * PI / 2.0).cos() * norm;
        c.g2 = (sm.mix2 * PI / 2.0).sin() * norm;
        let cle = [p.fa, p.fd, p.fr, p.aa, p.ad, p.ar].map(f64::to_bits);
        if c.cle_env != Some(cle) {
            c.cle_env = Some(cle);
            c.fa = (-1.466 / (p.fa.max(0.0008) * sr)).exp();
            c.fd = (-4.6 / (p.fd.max(0.002) * sr)).exp();
            c.fr = (-4.6 / (p.fr.max(0.004) * sr)).exp();
            c.aa = (-1.466 / (p.aa.max(0.0008) * sr2)).exp();
            c.ad = (-4.6 / (p.ad.max(0.002) * sr2)).exp();
            c.ar = (-4.6 / (p.ar.max(0.006) * sr2)).exp();
        }
        c.k = sm.res * 4.15;
        let pre = 0.45 + sm.drive * sm.drive * 2.6 + sm.drive * 0.5;
        c.in_g = pre * (1.0 + 0.45 * c.k);
        c.level = 1.0 / (0.45 + sm.drive * 0.75) * 10f64.powf(sm.gain / 20.0);
    }

    fn rendre_voix(&mut self, idx: usize, n: usize, lfo: f64) {
        let offset = HB_N - 1;
        let (p, sm, c, sr, sr2) = (&self.p, &self.sm, &self.c, self.sr, self.sr * 2.0);
        let t = &mut *self.t;
        let v = &mut self.voix[idx];
        let n2 = n * 2;
        let nf = n as f64;
        let (uni, stereo) = (c.uni, c.stereo);
        t.ol[..n2].fill(0.0);
        t.or[..n2].fill(0.0);

        if v.pitch != v.note {
            if v.glide_t > 0.0 {
                v.pitch += (v.note - v.pitch) * (1.0 - (-nf / (v.glide_t * 0.33 * sr)).exp());
            } else {
                v.pitch = v.note;
            }
            if (v.note - v.pitch).abs() < 0.001 {
                v.pitch = v.note;
            }
        }
        v.dr += (v.dr_t - v.dr) * (nf / (0.6 * sr));
        if (v.dr_t - v.dr).abs() < 0.15 {
            v.dr_t = xorshift(&mut v.rng) * 2.0 - 1.0;
        }
        let cents = v.dr * p.drift * 7.0 + lfo * p.lfo_pitch + self.bend * 100.0;
        let f0 = 440.0 * ((v.pitch - 69.0 + cents / 100.0) * (LN2 / 12.0)).exp();
        let dt_new = f0 / sr2;
        if v.dt < 0.0 {
            v.dt = dt_new;
        }
        let dt_old = v.dt;
        v.dt = dt_new;

        let (t1, t2) = (p.osc1, p.osc2);
        let fm = sm.fm;
        let pw = sm.pw.clamp(0.05, 0.95);
        let (r2, g1, g2) = (c.r2, c.g1, c.g2);
        let n2f = n2 as f64;
        if fm > 0.0005 {
            let depth = fm * fm * 0.5 + fm * 0.3;
            for u in 0..uni {
                let (det, pl, pr) = (t.ua[u], t.ul[u], t.ur[u]);
                let a = (dt_old * det).min(0.22);
                let d = ((dt_new * det).min(0.22) - a) / n2f;
                let mut dq = (dt_old * det * r2).min(0.22);
                let dd = ((dt_new * det * r2).min(0.22) - dq) / n2f;
                let mut q = v.ph2[u];
                for i in 0..n2 {
                    dq += dd;
                    q += dq;
                    if q >= 1.0 {
                        q -= 1.0;
                    }
                    t.modu[i] = onde_fm(t2, q, dq, pw);
                }
                v.ph2[u] = q;
                let (mut ph, mut dp) = (v.ph1[u], a);
                for i in 0..n2 {
                    dp += d;
                    ph += dp;
                    if ph >= 1.0 {
                        ph -= 1.0;
                    }
                    let mut w = ph + t.modu[i] * depth;
                    // w - w.floor(), sans appeler la bibliothèque mathématique
                    let mut e = w as i64 as f64;
                    if e > w {
                        e -= 1.0;
                    }
                    w -= e;
                    let y = onde_fm(t1, w, dp, pw) * g1 + t.modu[i] * g2;
                    t.ol[i] += y * pl;
                    t.or[i] += y * pr;
                }
                v.ph1[u] = ph;
            }
        } else {
            for (gain, kind, ratio, ph) in [(g1, t1, 1.0, &mut v.ph1), (g2, t2, r2, &mut v.ph2)] {
                if gain <= 0.0005 {
                    continue;
                }
                let (mut dt, mut ddt, mut gl, mut gr) = ([0.0; MAXUNI], [0.0; MAXUNI], [0.0; MAXUNI], [0.0; MAXUNI]);
                for u in 0..uni {
                    dt[u] = (dt_old * t.ua[u] * ratio).min(0.22);
                    ddt[u] = ((dt_new * t.ua[u] * ratio).min(0.22) - dt[u]) / n2f;
                    gl[u] = gain * t.ul[u];
                    gr[u] = gain * t.ur[u];
                }
                oscs(kind, &mut t.ol[..n2], &mut t.or[..n2], &mut ph[..uni], &dt, &ddt, &gl, &gr, pw);
            }
        }
        if sm.sub > 0.001 {
            let a = dt_old * 0.5;
            let d = (dt_new - dt_old) * 0.5 / n2f;
            let g = [sm.sub * 0.9];
            let mut ph = [v.sph];
            oscs(3, &mut t.ol[..n2], &mut t.or[..n2], &mut ph, &[a], &[d], &g, &g, 0.5);
            v.sph = ph[0];
        }
        if sm.noise > 0.001 {
            let gn = sm.noise * 0.7;
            for i in 0..n2 {
                xorshift(&mut v.rng);
                let y = v.rng as f64 * (gn / 2147483648.0);
                t.ol[i] += y;
                t.or[i] += y;
            }
        }

        for _ in 0..n {
            if v.fstage == 0 {
                v.fe = 1.3 + (v.fe - 1.3) * c.fa;
                if v.fe >= 1.0 {
                    v.fe = 1.0;
                    v.fstage = 1;
                }
            } else if v.fstage == 1 {
                v.fe = p.fs + (v.fe - p.fs) * c.fd;
            } else {
                v.fe *= c.fr;
            }
        }
        v.vel_s += (v.vel - v.vel_s) * (nf / (0.004 * sr)).min(1.0);

        let oct = sm.lcut + p.fenv * v.fe + p.key * (v.pitch - 60.0) / 12.0 + p.vcut * v.vel_s + p.lfo_cut * lfo + v.dr * p.drift * 0.04;
        let mut fc = (oct * LN2).exp().clamp(16.0, 20000.0);
        if fc > sr2 * 0.45 {
            fc = sr2 * 0.45;
        }
        let g = (PI * fc / sr2).tan();
        let gn = g / (1.0 + g);
        if v.g < 0.0 {
            v.g = gn;
        }
        let g0 = v.g;
        let dg = (gn - g0) / n2f;
        v.g = gn;

        let (k, in_g, a_s) = (c.k, c.in_g, p.a_s);
        let lvl = c.level * (0.25 * v.vel_s + 0.75 * v.vel_s * v.vel_s);
        let (mut amp, mut stage, mut kill) = (v.amp, v.astage, v.kill);
        for i in 0..n2 {
            if stage == 0 {
                amp = 1.3 + (amp - 1.3) * c.aa;
                if amp >= 1.0 {
                    amp = 1.0;
                    stage = 1;
                }
            } else if stage == 1 {
                amp = a_s + (amp - a_s) * c.ad;
            } else {
                amp *= c.ar;
            }
            if v.fading {
                kill -= v.kill_step;
                if kill < 0.0 {
                    kill = 0.0;
                }
            }
            t.modu[i] = amp * kill * lvl;
        }
        v.amp = amp;
        v.astage = stage;
        v.kill = kill;

        if stereo {
            echelles(&t.ol, &t.or, &mut t.bl, &mut t.br, offset, n2, g0, dg, k, in_g, &t.modu, &mut v.sl, &mut v.sr);
        } else {
            // voix mono : la même sortie dans les deux canaux
            let mut sortie = [0.0; HB_N - 1 + CTRL * 2];
            echelle(&t.ol, &mut sortie, offset, n2, g0, dg, k, in_g, &t.modu, &mut v.sl);
            for i in offset..offset + n2 {
                t.bl[i] += sortie[i];
                t.br[i] += sortie[i];
            }
            v.sr = v.sl;
        }

        if (v.fading && kill <= 0.0) || (stage == 2 && amp < 3e-5) || (stage == 1 && a_s < 1e-4 && amp < 3e-5 && v.key.is_none()) {
            v.active = false;
            v.gate = false;
            v.fading = false;
            v.amp = 0.0;
        }
    }

    /// Un quantum de 128 échantillons, `debut` = numéro du premier.
    pub fn traiter(&mut self, debut: u64, sortie_l: &mut [f32], sortie_r: &mut [f32]) {
        let frames = sortie_l.len();
        let mut i = 0;
        while i < frames {
            let f = (debut + i as u64) as f64;
            while self.qi < self.file.len() && (self.file[self.qi].t * self.sr).round() <= f {
                let e = self.file[self.qi].clone();
                self.qi += 1;
                if e.off {
                    self.note_off(&e);
                } else {
                    self.note_on(&e, f);
                }
            }
            let mut n = CTRL.min(frames - i);
            let mut any = false;
            if self.qi < self.file.len() {
                n = n.min(((self.file[self.qi].t * self.sr).round() - f) as usize);
            }
            for v in &mut self.voix {
                if !v.active {
                    continue;
                }
                any = true;
                if v.gate && v.end <= f {
                    relacher(v);
                } else if v.gate && v.end - f < n as f64 {
                    n = (v.end - f) as usize;
                }
            }
            let n = n.max(1);
            if !any && self.tail <= 0 {
                let saut = if self.qi < self.file.len() {
                    (frames - i).min((((self.file[self.qi].t * self.sr).round() - f) as usize).max(1))
                } else {
                    frames - i
                };
                sortie_l[i..i + saut].fill(0.0);
                sortie_r[i..i + saut].fill(0.0);
                i += saut;
                continue;
            }
            let a = 1.0 - (-(n as f64) / (0.012 * self.sr)).exp();
            {
                let (p, sm) = (&self.p, &mut self.sm);
                sm.lcut += (p.cut.max(16.0).log2() - sm.lcut) * a;
                sm.res += (p.res - sm.res) * a;
                sm.drive += (p.drive - sm.drive) * a;
                sm.mix2 += (p.mix2 - sm.mix2) * a;
                sm.sub += (p.sub - sm.sub) * a;
                sm.noise += (p.noise - sm.noise) * a;
                sm.pw += (p.pw - sm.pw) * a;
                sm.gain += (p.gain - sm.gain) * a;
                sm.fm += (p.fm - sm.fm) * a;
                sm.width += (p.width - sm.width) * a;
                sm.spread += (p.spread - sm.spread) * a;
                sm.det2 += (p.det2 - sm.det2) * a;
            }
            let t = (f / self.sr) * self.p.lfo_rate;
            let lfo = if self.p.lfo_cut != 0.0 || self.p.lfo_pitch != 0.0 { sinc01(t - t.floor()) } else { 0.0 };
            if any {
                self.preparer();
            }
            for k in 0..SLOTS {
                if self.voix[k].active {
                    self.rendre_voix(k, n, lfo);
                }
            }
            self.tail = if any { HB_N as isize } else { self.tail - n as isize };
            decimer(&mut self.t.bl, &mut sortie_l[i..i + n]);
            decimer(&mut self.t.br, &mut sortie_r[i..i + n]);
            i += n;
        }
        if self.qi > 256 {
            self.file.drain(..self.qi);
            self.qi = 0;
        }
    }
}

fn relacher(v: &mut Voix) {
    v.gate = false;
    v.astage = 2;
    v.fstage = 2;
    v.end = f64::INFINITY;
    v.key = None;
}

/// filtre en échelle 4 pôles ZDF, saturation dans la boucle (voix mono)
#[allow(clippy::too_many_arguments)]
fn echelle(inp: &[f64], bus: &mut [f64], off: usize, n2: usize, mut g: f64, dg: f64, k: f64, in_g: f64, env: &[f64], s: &mut [f64; 4]) {
    let [mut s1, mut s2, mut s3, mut s4] = *s;
    let mut q = 1.0 / (1.0 + k * g * g * g * g);
    let ge = g + dg * n2 as f64;
    let dq = (1.0 / (1.0 + k * ge * ge * ge * ge) - q) / n2 as f64;
    let (inp, env, bus) = (&inp[..n2], &env[..n2], &mut bus[off..off + n2]);
    for i in 0..n2 {
        g += dg;
        q += dq;
        let mut u = (inp[i] * in_g - k * (((s1 * g + s2) * g + s3) * g + s4) * (1.0 - g)) * q;
        // en mono, au-delà de la borne la valeur est 1 (comme ladder) ; en stéréo, ladder2 borne puis courbe
        if u > 1.5 {
            u = 1.0;
        } else if u < -1.5 {
            u = -1.0;
        } else {
            u -= u * u * u * (4.0 / 27.0);
        }
        let mut w = (u - s1) * g;
        let y1 = w + s1;
        s1 = y1 + w;
        w = (y1 - s2) * g;
        let y2 = w + s2;
        s2 = y2 + w;
        w = (y2 - s3) * g;
        let y3 = w + s3;
        s3 = y3 + w;
        w = (y3 - s4) * g;
        let y4 = w + s4;
        s4 = y4 + w;
        bus[i] += y4 * env[i];
    }
    if !(s4 > 1e-18 || s4 < -1e-18) {
        s4 = 0.0;
    }
    if !(s1 > 1e-18 || s1 < -1e-18) {
        s1 = 0.0;
    }
    *s = [s1, s2, s3, s4];
}

/// Le même en stéréo : gauche et droite partagent le réglage, les calculer ensemble coûte à peu près un canal.
#[allow(clippy::too_many_arguments)]
fn echelles(il: &[f64], ir: &[f64], bl: &mut [f64], br: &mut [f64], off: usize, n2: usize, mut g: f64, dg: f64, k: f64, in_g: f64, env: &[f64], sl: &mut [f64; 4], sr: &mut [f64; 4]) {
    let mut s: [[f64; 2]; 4] = std::array::from_fn(|j| [sl[j], sr[j]]);
    let mut q = 1.0 / (1.0 + k * g * g * g * g);
    let ge = g + dg * n2 as f64;
    let dq = (1.0 / (1.0 + k * ge * ge * ge * ge) - q) / n2 as f64;
    let (il, ir, env) = (&il[..n2], &ir[..n2], &env[..n2]);
    let (bl, br) = (&mut bl[off..off + n2], &mut br[off..off + n2]);
    for i in 0..n2 {
        g += dg;
        q += dq;
        let x = [il[i], ir[i]];
        let mut y = [0.0; 2];
        for c in 0..2 {
            let mut u = (x[c] * in_g - k * (((s[0][c] * g + s[1][c]) * g + s[2][c]) * g + s[3][c]) * (1.0 - g)) * q;
            u = u.clamp(-1.5, 1.5);
            u -= u * u * u * (4.0 / 27.0);
            let mut v = u;
            for etage in &mut s {
                let w = (v - etage[c]) * g;
                v = w + etage[c];
                etage[c] = v + w;
            }
            y[c] = v;
        }
        bl[i] += y[0] * env[i];
        br[i] += y[1] * env[i];
    }
    for (j, etat) in [sl, sr].into_iter().enumerate() {
        *etat = std::array::from_fn(|i| s[i][j]);
        if !(etat[3] > 1e-18 || etat[3] < -1e-18) {
            etat[3] = 0.0;
        }
        if !(etat[0] > 1e-18 || etat[0] < -1e-18) {
            etat[0] = 0.0;
        }
    }
}

fn decimer(bus: &mut [f64], out: &mut [f32]) {
    let h = HB_N - 1;
    let n = out.len();
    let hb = decimateur();
    for (i, o) in out.iter_mut().enumerate() {
        let c = h + 2 * i + 1 - HB_M;
        let mut y = 0.5 * bus[c];
        for j in 0..12 {
            y += hb[j] * (bus[c - 2 * j - 1] + bus[c + 2 * j + 1]);
        }
        *o = y as f32;
    }
    bus.copy_within(2 * n..2 * n + h, 0);
    bus[h..].fill(0.0);
}
