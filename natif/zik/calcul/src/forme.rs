//! Saturation (WaveShaper) avec suréchantillonnage x4, sur le modèle de Chromium :
//! deux interpolations x2 puis deux décimations x2 à noyaux sinus fenêtrés (Blackman).
//! Le WaveShaper de la bibliothèque rééchantillonne par FFT et ne sonne pas pareil.

use std::sync::OnceLock;


const PI: f64 = std::f64::consts::PI;
const DEMI: usize = 128; // 64 valeurs de part et d'autre du centre

/// coefficients aux positions k + 0,5, k = -N/2..N/2 (interpolation et décimation demi-bande)
fn noyau(n: usize) -> Vec<f32> {
    (0..n)
        .map(|i| {
            let x = i as f64 - n as f64 / 2.0 + 0.5;
            let s = (PI * x).sin() / (PI * x);
            let a = (i as f64 + 0.5) / n as f64;
            (s * (0.42 - 0.5 * (2.0 * PI * a).cos() + 0.08 * (4.0 * PI * a).cos())) as f32
        })
        .collect()
}
fn noyau_fin() -> &'static [f32] {
    static N: OnceLock<Vec<f32>> = OnceLock::new();
    N.get_or_init(|| noyau(DEMI))
}

/// produit scalaire par paquets de 8 : le compilateur peut alors le calculer en parallèle
#[inline]
fn produit(a: &[f32], b: &[f32]) -> f32 {
    let mut s = [0.0f32; 8];
    for (x, y) in a.chunks_exact(8).zip(b.chunks_exact(8)) {
        for i in 0..8 {
            s[i] += x[i] * y[i];
        }
    }
    s.iter().sum()
}

/// ligne à retard double : les `n` derniers échantillons sont toujours contigus
#[derive(Clone)]
struct Ligne {
    d: Vec<f32>,
    i: usize,
    n: usize,
}
impl Ligne {
    fn new(n: usize) -> Ligne {
        Ligne { d: vec![0.0; 2 * n], i: 0, n }
    }
    #[inline]
    fn pousser(&mut self, x: f32) -> &[f32] {
        self.d[self.i] = x;
        self.d[self.i + self.n] = x;
        self.i = (self.i + 1) % self.n;
        &self.d[self.i..self.i + self.n]
    }
}

/// x2 : l'échantillon retardé, puis le point à mi-chemin
#[derive(Clone)]
struct Monter(Ligne);
impl Monter {
    #[inline]
    fn pas(&mut self, x: f32) -> [f32; 2] {
        let h = noyau_fin();
        let l = self.0.pousser(x);
        [l[DEMI / 2 - 1], produit(l, h)]
    }
}

/// /2 : demi-bande, même retard à chaque appel
#[derive(Clone)]
struct Descendre {
    pairs: Ligne,
    impairs: Ligne,
}
impl Descendre {
    fn new() -> Descendre {
        Descendre { pairs: Ligne::new(DEMI), impairs: Ligne::new(DEMI) }
    }
    #[inline]
    fn pas(&mut self, a: f32, b: f32) -> f32 {
        let h = noyau_fin();
        let p = self.pairs.pousser(a)[DEMI / 2];
        let l = self.impairs.pousser(b);
        0.5 * (p + produit(l, h))
    }
}

#[derive(Clone)]
struct Canal {
    m1: Monter,
    m2: Monter,
    d2: Descendre,
    d1: Descendre,
}
impl Canal {
    fn new() -> Canal {
        Canal { m1: Monter(Ligne::new(DEMI)), m2: Monter(Ligne::new(DEMI)), d2: Descendre::new(), d1: Descendre::new() }
    }
}

#[inline]
fn courbe(c: &[f32], x: f32) -> f32 {
    let n = c.len();
    let v = (n - 1) as f32 * 0.5 * (x + 1.0);
    if v <= 0.0 {
        c[0]
    } else if v >= (n - 1) as f32 {
        c[n - 1]
    } else {
        let k = v as usize;
        let f = v - k as f32;
        c[k] * (1.0 - f) + c[k + 1] * f
    }
}

pub struct Forme {
    courbe: Vec<f32>,
    quatre: bool,
    canaux: [Canal; 2],
}

impl Forme {
    pub fn nouvelle() -> Forme {
        noyau_fin();
        Forme { courbe: Vec::new(), quatre: false, canaux: [Canal::new(), Canal::new()] }
    }
    /// échange la courbe : l'ancienne est libérée hors du fil audio
    pub fn courbe(&mut self, c: &mut Vec<f32>) {
        std::mem::swap(&mut self.courbe, c);
    }
    pub fn surechantillonner(&mut self, quatre: bool) {
        self.quatre = quatre;
    }
    pub fn traiter(&mut self, c: usize, inp: &[f32], out: &mut [f32]) {
        if self.courbe.len() < 2 {
            out.copy_from_slice(inp);
            return;
        }
        let t = &self.courbe;
        if !self.quatre {
            for (o, &x) in out.iter_mut().zip(inp) {
                *o = courbe(t, x);
            }
            return;
        }
        let k = &mut self.canaux[c];
        for (o, &x) in out.iter_mut().zip(inp) {
            let deux = k.m1.pas(x);
            let mut bas = [0.0f32; 2];
            for (j, v) in deux.into_iter().enumerate() {
                let [a, b] = k.m2.pas(v);
                bas[j] = k.d2.pas(courbe(t, a), courbe(t, b));
            }
            *o = k.d1.pas(bas[0], bas[1]);
        }
    }
}
