//! zik-glue et zik-master : port de app/js/worklets.js (Comp, HP, ZikGlue, ZikMaster).


const PI: f64 = std::f64::consts::PI;

struct Comp {
    env: f64, hp: f64, x1: f64, th: f64, ratio: f64, knee: f64, makeup: f64, ca: f64, cr: f64, hc: f64,
}
impl Comp {
    fn nouveau(sr: f64) -> Comp {
        Comp { env: 0.0, hp: 0.0, x1: 0.0, th: 0.0, ratio: 1.0, knee: 0.0, makeup: 1.0, ca: 0.0, cr: 0.0, hc: (-2.0 * PI * 90.0 / sr).exp() }
    }
    #[allow(clippy::too_many_arguments)]
    fn regler(&mut self, sr: f64, th: f64, ratio: f64, att: f64, rel: f64, knee: f64, makeup: f64) {
        self.th = th;
        self.ratio = ratio;
        self.knee = knee;
        self.makeup = 10f64.powf(makeup / 20.0);
        self.ca = (-1.0 / (att * sr)).exp();
        self.cr = (-1.0 / (rel * sr)).exp();
    }
    fn gain(&mut self, mono: f64, peak: f64) -> f64 {
        self.hp = self.hc * (self.hp + mono - self.x1);
        self.x1 = mono;
        let d = self.hp.abs().max(peak * 0.5);
        let db = if d > 1e-6 { 8.685889638 * d.ln() } else { -120.0 };
        let over = db - self.th;
        let kn = self.knee;
        let mut red = 0.0;
        if over > kn / 2.0 {
            red = over * (1.0 - 1.0 / self.ratio);
        } else if over > -kn / 2.0 {
            let q = over + kn / 2.0;
            red = (1.0 - 1.0 / self.ratio) * q * q / (2.0 * kn);
        }
        let c = if red > self.env { self.ca } else { self.cr };
        self.env = red + (self.env - red) * c;
        if self.env < 1e-6 {
            self.env = 0.0;
        }
        if self.env != 0.0 { (-self.env * 0.1151292546).exp() } else { 1.0 }
    }
}

pub struct Glue {
    c: Comp,
}
impl Glue {
    pub fn nouveau(sr: f64) -> Glue {
        let mut c = Comp::nouveau(sr);
        c.regler(sr, -16.0, 3.0, 0.012, 0.11, 6.0, 2.0);
        Glue { c }
    }
    pub fn traiter(&mut self, il: Option<&[f32]>, ir: Option<&[f32]>, ol: &mut [f32], or: &mut [f32]) {
        for i in 0..ol.len() {
            let l = il.map_or(0.0, |c| c[i]) as f64;
            let r = ir.map_or(0.0, |c| c[i]) as f64;
            let g = self.c.gain((l + r) * 0.5, l.abs().max(r.abs())) * self.c.makeup;
            ol[i] = (l * g) as f32;
            or[i] = (r * g) as f32;
        }
    }
}

/// passe-haut de Butterworth
struct Hp {
    b0: f64, b1: f64, a1: f64, a2: f64, z1: f64, z2: f64,
}
impl Hp {
    fn nouveau(f: f64, sr: f64) -> Hp {
        let w = 2.0 * PI * f / sr;
        let (c, al) = (w.cos(), w.sin() / std::f64::consts::SQRT_2);
        let a0 = 1.0 + al;
        Hp { b0: (1.0 + c) / 2.0 / a0, b1: -(1.0 + c) / a0, a1: -2.0 * c / a0, a2: (1.0 - al) / a0, z1: 0.0, z2: 0.0 }
    }
    fn run(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b0 * x - self.a2 * y;
        if self.z1 < 1e-20 && self.z1 > -1e-20 {
            self.z1 = 0.0;
        }
        if self.z2 < 1e-20 && self.z2 > -1e-20 {
            self.z2 = 0.0;
        }
        y
    }
}

/// Effets maintenus « En direct » (port de la classe Jeu de worklets.js) : Sans grave, Arrêt de bande,
/// Hachoir, Écrasé, à l'entrée du maître. Au repos rien n'est calculé et le son passe sans être touché.
const LOWCUT: f64 = 220.0;
const CRUSH_RATE: f64 = 7500.0;
const CRUSH_STEPS: f64 = 24.0;

/// Les paramètres fx* de zik-master pour un bloc (une valeur par bloc ou par échantillon).
pub struct Gestes<'a> {
    pub low: &'a [f32],
    pub stop: &'a [f32],
    pub chop: &'a [f32],
    pub crush: &'a [f32],
    /// durée de l'arrêt de bande, période et phase du hachoir, en secondes
    pub stop_dur: f64,
    pub chop_per: f64,
    pub chop_off: f64,
    /// numéro du premier échantillon du bloc depuis le début du contexte
    pub trame: u64,
}

/// vers 0 ou 1 en `temps` secondes
fn vers(v: f64, haut: bool, temps: f64, sr: f64) -> f64 {
    let pas = 1.0 / (temps * sr);
    if haut { (v + pas).min(1.0) } else { (v - pas).max(0.0) }
}

struct Jeu {
    sr: f64,
    masque: usize,
    tl: Vec<f32>,
    tr: Vec<f32>,
    low: f64,
    chop: f64,
    crush: f64,
    stop: f64,
    bande: bool,
    // écrasé
    ph: f64, ms_d: f64, ms_w: f64, cg: f64, cg_t: f64, cn: u32, hl: f64, hr: f64,
    passe_haut: Option<[Hp; 4]>,
    // arrêt de bande
    w: usize, rd: f64, x: f64, longueur: f64,
}

impl Jeu {
    fn nouveau(sr: f64) -> Jeu {
        let mut taille = 1usize;
        while (taille as f64) < sr * 0.75 {
            taille <<= 1;
        }
        Jeu {
            sr, masque: taille - 1, tl: vec![0.0; taille], tr: vec![0.0; taille], low: 0.0, chop: 0.0, crush: 0.0, stop: 0.0, bande: false,
            ph: 0.0, ms_d: 0.0, ms_w: 0.0, cg: 1.0, cg_t: 1.0, cn: 0, hl: 0.0, hr: 0.0, passe_haut: None, w: 0, rd: 0.0, x: 0.0, longueur: 1.0,
        }
    }

    /// vrai s'il y a quelque chose à faire dans ce bloc
    fn utile(&self, p: &Gestes) -> bool {
        self.low > 0.0 || self.chop > 0.0 || self.crush > 0.0 || self.bande
            || [p.low, p.stop, p.chop, p.crush].iter().any(|a| a.first().is_some_and(|x| *x > 0.5) || a.last().is_some_and(|x| *x > 0.5))
    }

    fn run(&mut self, p: &Gestes, i: usize, mut l: f64, mut r: f64) -> (f64, f64) {
        let sr = self.sr;
        let tenu = |a: &[f32]| a.get(if a.len() > 1 { i } else { 0 }).is_some_and(|x| *x > 0.5);

        // Écrasé : échantillonneur-bloqueur et quantification, niveau efficace rendu égal à celui de l'entrée
        let crush = tenu(p.crush);
        if crush || self.crush > 0.0 {
            if self.crush == 0.0 {
                (self.ph, self.ms_d, self.ms_w, self.cg, self.cg_t, self.cn, self.hl, self.hr) = (1.0, 0.0, 0.0, 1.0, 1.0, 0, 0.0, 0.0);
            }
            self.crush = vers(self.crush, crush, 0.008, sr);
            self.ph += CRUSH_RATE / sr;
            if self.ph >= 1.0 {
                self.ph %= 1.0;
                // comme Math.round : la moitié va vers le haut
                self.hl = (l * CRUSH_STEPS + 0.5).floor() / CRUSH_STEPS;
                self.hr = (r * CRUSH_STEPS + 0.5).floor() / CRUSH_STEPS;
            }
            let k = 30.0 / sr;
            self.ms_d += (l * l + r * r - self.ms_d) * k;
            self.ms_w += (self.hl * self.hl + self.hr * self.hr - self.ms_w) * k;
            if self.cn & 31 == 0 {
                self.cg_t = if self.ms_w > 1e-9 { (self.ms_d / self.ms_w).sqrt().clamp(0.6, 1.5) } else { 1.0 };
            }
            self.cn = self.cn.wrapping_add(1);
            self.cg += (self.cg_t - self.cg) * 0.004;
            l += self.crush * (self.hl * self.cg - l);
            r += self.crush * (self.hr * self.cg - r);
        }

        // Sans grave : passe-haut à 24 dB par octave sur tout le mixage
        let low = tenu(p.low);
        if low || self.low > 0.0 {
            if self.low == 0.0 {
                self.passe_haut = Some(std::array::from_fn(|_| Hp::nouveau(LOWCUT, sr)));
            }
            self.low = vers(self.low, low, 0.025, sr);
            if let Some([a, b, c, d]) = self.passe_haut.as_mut() {
                l += self.low * (b.run(a.run(l)) - l);
                r += self.low * (d.run(c.run(r)) - r);
            }
        }

        // Arrêt de bande : on enregistre depuis l'appui et on relit de plus en plus lentement ; au relâchement,
        // fondu vers le direct, qui n'a jamais cessé d'avancer : le morceau revient en mesure
        let stop = tenu(p.stop);
        if stop && !self.bande {
            (self.bande, self.stop, self.w, self.rd, self.x) = (true, 1.0, 0, 0.0, 0.0);
            self.longueur = (p.stop_dur * sr).min(self.masque as f64 * 1.8);
        }
        if self.bande {
            self.stop = if stop { 1.0 } else { vers(self.stop, false, 0.015, sr) };
            let m = self.masque;
            self.tl[self.w & m] = l as f32;
            self.tr[self.w & m] = r as f32;
            self.w += 1;
            let v = (1.0 - self.x / self.longueur).max(0.0);
            self.x += 1.0;
            let g = (v / 0.3).min(1.0);
            let a = self.rd.floor() as usize;
            let f = self.rd - a as f64;
            let lire = |t: &[f32]| g * (t[a & m] as f64 * (1.0 - f) + if f != 0.0 { t[(a + 1) & m] as f64 * f } else { 0.0 });
            let (yl, yr) = (lire(&self.tl), lire(&self.tr));
            self.rd += v;
            l += self.stop * (yl - l);
            r += self.stop * (yr - r);
            if self.stop == 0.0 {
                self.bande = false;
            }
        }

        // Hachoir : ouvert la première moitié de chaque double croche, calé sur la grille
        let chop = tenu(p.chop);
        if chop || self.chop > 0.0 {
            self.chop = vers(self.chop, chop, 0.005, sr);
            let per = p.chop_per;
            let mut at = ((p.trame + i as u64) as f64 / sr - p.chop_off) % per;
            if at < 0.0 {
                at += per;
            }
            let g = (at / 0.002).min((per * 0.5 - at) / 0.005).clamp(0.0, 1.0);
            let k = 1.0 - self.chop * (1.0 - g);
            l *= k;
            r *= k;
        }
        (l, r)
    }
}

const TP_T: usize = 48;
const TP_D: usize = 24;
fn filtres_cretes() -> [[f64; TP_T]; 7] {
    let mut tout = [[0.0; TP_T]; 7];
    for (p, c) in tout.iter_mut().enumerate() {
        let ph = (p + 1) as f64;
        let mut sum = 0.0;
        for (j, v) in c.iter_mut().enumerate() {
            let x = j as f64 - (TP_D as f64 - 1.0) - ph / 8.0;
            let w = 0.5 + 0.5 * (PI * x / TP_D as f64).cos();
            *v = if x == 0.0 { 1.0 } else { (PI * x).sin() / (PI * x) } * w;
            sum += *v;
        }
        for v in c.iter_mut() {
            *v /= sum;
        }
    }
    tout
}

/// Niveaux à afficher, trente fois par seconde.
pub struct Niveaux {
    pub l: f64,
    pub r: f64,
    pub peak: f64,
    pub gr: f64,
}

pub struct Maitre {
    sr: f64,
    p_glue: f64,
    p_vol: f64,
    vumetre: bool,
    hpl: Hp, hpr: Hp, hps: Hp, hps2: Hp,
    comp: Comp,
    jeu: Jeu,
    vol: f64,
    glue: f64,
    ceil: f64,
    w: usize,
    d: usize,
    mask: usize,
    dl: Vec<f32>,
    dr: Vec<f32>,
    n: u64,
    prev_tp: f64,
    pk_now: f64,
    pk_old: f64,
    qv: Vec<f64>,
    qt: Vec<i64>,
    qh: usize,
    qn: usize,
    boite: Vec<f64>,
    bi: usize,
    somme: f64,
    env: f64,
    hold: u32,
    hold_n: u32,
    rel: f64,
    ml: f64, mr: f64, mpeak: f64, mgr: f64, mc: usize,
    tp: [[f64; TP_T]; 7],
}

pub struct OptionsMaitre {
    pub sample_rate: f64,
    pub glue: f64,
    pub vol: f64,
    pub vumetre: bool,
}

impl Maitre {
    pub fn nouveau(o: OptionsMaitre) -> Self {
        let sr = o.sample_rate;
        let w = ((0.003 * sr).round() as usize).max(8);
        let d = w - 1 + TP_D;
        let mut size = 1;
        while size < d + TP_T + 2 {
            size <<= 1;
        }
        let mut m = Maitre {
            sr, p_glue: o.glue, p_vol: o.vol, vumetre: o.vumetre,
            hpl: Hp::nouveau(30.0, sr), hpr: Hp::nouveau(30.0, sr), hps: Hp::nouveau(120.0, sr), hps2: Hp::nouveau(120.0, sr),
            comp: Comp::nouveau(sr), jeu: Jeu::nouveau(sr), vol: o.vol, glue: o.glue, ceil: 10f64.powf(-1.15 / 20.0), w, d, mask: size - 1,
            dl: vec![0.0; size], dr: vec![0.0; size], n: 0, prev_tp: 0.0, pk_now: 0.0, pk_old: 0.0,
            qv: vec![0.0; w + 1], qt: vec![0; w + 1], qh: 0, qn: 0, boite: vec![1.0; w], bi: 0, somme: w as f64,
            env: 1.0, hold: 0, hold_n: (0.022 * sr).round() as u32, rel: 1.0 - (-1.0 / (0.11 * sr)).exp(),
            ml: 0.0, mr: 0.0, mpeak: 0.0, mgr: 1.0, mc: 0, tp: filtres_cretes(),
        };
        m.regler_glue();
        m
    }

    pub fn regler(&mut self, glue: Option<f64>, vol: Option<f64>) {
        if let Some(g) = glue {
            self.p_glue = g;
        }
        if let Some(v) = vol {
            self.p_vol = v;
        }
    }

    /// `level` : volume imposé par l'automation (une valeur par bloc ou par échantillon), négatif = console.
    pub fn traiter(&mut self, level: &[f32], gestes: Option<&Gestes>, il: Option<&[f32]>, ir: Option<&[f32]>, ol: &mut [f32], or: &mut [f32]) -> Option<Niveaux> {
                if self.n == 0 && level[0] >= 0.0 {
            self.vol = level[0] as f64;
        }
        let mut niveaux = None;
        let (mask, w, d, ceil) = (self.mask, self.w, self.d, self.ceil);
        if (self.p_glue - self.glue).abs() > 0.002 {
            self.glue += (self.p_glue - self.glue) * 0.2;
            self.regler_glue();
        }
        let vs = 1.0 - (-1.0 / (0.015 * self.sr)).exp();
        let gestes = gestes.filter(|p| self.jeu.utile(p));
        for i in 0..ol.len() {
            let mut l = il.map_or(0.0, |c| c[i]) as f64;
            let mut r = ir.map_or(0.0, |c| c[i]) as f64;
            if !l.is_finite() {
                l = 0.0;
            }
            if !r.is_finite() {
                r = 0.0;
            }
            if let Some(p) = gestes {
                (l, r) = self.jeu.run(p, i, l, r);
            }
            l = self.hpl.run(l);
            r = self.hpr.run(r);
            let mid = (l + r) * 0.5;
            let s = self.hps.run((l - r) * 0.5);
            let side = self.hps2.run(s);
            l = mid + side;
            r = mid - side;
            let lv = (if level.len() > 1 { level[i] } else { level[0] }) as f64;
            self.vol += ((if lv >= 0.0 { lv } else { self.p_vol }) - self.vol) * vs;
            let cg = self.comp.gain(mid, l.abs().max(r.abs())) * self.comp.makeup * self.vol;
            l *= cg;
            r *= cg;

            let n = self.n as i64;
            self.n += 1;
            let idx = |k: i64| (k as usize) & mask;
            self.dl[idx(n)] = l as f32;
            self.dr[idx(n)] = r as f32;
            let abs2 = |m: &Maitre, k: i64| (m.dl[idx(k)].abs().max(m.dr[idx(k)].abs())) as f64;
            let tp = abs2(self, n - TP_D as i64);
            let mut inter = abs2(self, n - TP_D as i64 + 1);
            let local = tp.max(inter);
            if local > self.pk_now {
                self.pk_now = local;
            }
            if n & 31 == 31 {
                self.pk_old = self.pk_now;
                self.pk_now = 0.0;
            }
            if local > ceil * 0.6 && local >= 0.68 * self.pk_now.max(self.pk_old) {
                for c in &self.tp {
                    let (mut a, mut b) = (0.0f64, 0.0f64);
                    for (j, cj) in c.iter().enumerate() {
                        let k = idx(n - TP_T as i64 + 1 + j as i64);
                        a += cj * self.dl[k] as f64;
                        b += cj * self.dr[k] as f64;
                    }
                    inter = inter.max(a.abs()).max(b.abs());
                }
            } else {
                inter = 0.0;
            }
            let peak = tp.max(inter).max(self.prev_tp);
            self.prev_tp = inter;
            let need = if peak > ceil { ceil / peak } else { 1.0 };
            let cap = w + 1;
            while self.qn > 0 && self.qv[(self.qh + self.qn - 1) % cap] >= need {
                self.qn -= 1;
            }
            let queue = (self.qh + self.qn) % cap;
            self.qv[queue] = need;
            self.qt[queue] = n;
            self.qn += 1;
            if self.qt[self.qh] <= n - w as i64 {
                self.qh = (self.qh + 1) % cap;
                self.qn -= 1;
            }
            let m = self.qv[self.qh];
            if m <= self.env {
                self.env = m;
                self.hold = self.hold_n;
            } else if self.hold > 0 {
                self.hold -= 1;
            } else {
                self.env += (m - self.env) * self.rel;
            }
            self.somme += self.env - self.boite[self.bi];
            self.boite[self.bi] = self.env;
            self.bi += 1;
            if self.bi == w {
                self.bi = 0;
            }
            let gain = (self.somme / w as f64).min(1.0);
            let k = idx(n - d as i64);
            let yl = (self.dl[k] as f64 * gain).clamp(-ceil, ceil);
            let yr = (self.dr[k] as f64 * gain).clamp(-ceil, ceil);
            ol[i] = yl as f32;
            or[i] = yr as f32;
            if self.vumetre {
                self.ml = self.ml.max(yl.abs());
                self.mr = self.mr.max(yr.abs());
                self.mgr = self.mgr.min(gain);
            }
        }
        if self.vumetre {
            self.mc += ol.len();
            if self.mc as f64 >= self.sr / 30.0 {
                self.mpeak = self.ml.max(self.mr).max(self.mpeak * 0.93);
                niveaux = Some(Niveaux { l: self.ml, r: self.mr, peak: self.mpeak, gr: -20.0 * self.mgr.max(1e-4).log10() });
                self.ml = 0.0;
                self.mr = 0.0;
                self.mgr = 1.0;
                self.mc = 0;
            }
        }
        niveaux
    }

    fn regler_glue(&mut self) {
        let g = self.glue;
        self.comp.regler(self.sr, -9.0 - g * 11.0, 1.3 + g * 1.7, 0.025, 0.22, 8.0, g * 3.0);
    }
}
