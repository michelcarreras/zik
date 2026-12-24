//! Les effets maison qu'on empile sur les pistes : égaliseur, compresseur, filtre, saturation,
//! chorus, phaser, délai, réverbération. Des blocs stéréo traités sur place, sans retard ajouté
//! (les pistes restent alignées). L'ordre des réglages est celui de web/pistes.js (EFFETS).

const PI: f64 = std::f64::consts::PI;

/// Une valeur qui glisse vers sa cible : pas de clic quand on tourne un bouton.
#[derive(Clone, Copy)]
struct Lisse {
    v: f64,
    cible: f64,
    a: f64,
}
impl Lisse {
    fn nouveau(x: f64, sr: f64) -> Lisse {
        Lisse { v: x, cible: x, a: 1.0 - (-1.0 / (0.02 * sr)).exp() }
    }
    fn suivre(&mut self) -> f64 {
        self.v += (self.cible - self.v) * self.a;
        self.v
    }
}

fn sans_denormaux(x: f64) -> f64 {
    if x.abs() < 1e-20 { 0.0 } else { x }
}

/// Filtre du second ordre (formules « Audio EQ Cookbook »).
#[derive(Clone, Copy, Default)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z: [[f64; 2]; 2],
}
enum Bande {
    Bas,
    Cloche,
    Haut,
}
impl Biquad {
    fn regler(&mut self, bande: Bande, f: f64, db: f64, sr: f64) {
        let w = 2.0 * PI * f.min(sr * 0.45) / sr;
        let (c, s) = (w.cos(), w.sin());
        let a = 10f64.powf(db / 40.0);
        let (b0, b1, b2, a0, a1, a2) = match bande {
            Bande::Cloche => {
                let al = s / (2.0 * 0.9);
                (1.0 + al * a, -2.0 * c, 1.0 - al * a, 1.0 + al / a, -2.0 * c, 1.0 - al / a)
            }
            Bande::Bas | Bande::Haut => {
                let signe = if matches!(bande, Bande::Bas) { 1.0 } else { -1.0 };
                let k = 2.0 * a.sqrt() * s / 2.0 * std::f64::consts::SQRT_2;
                let (p, m) = (a + 1.0, a - 1.0);
                (
                    a * (p - signe * m * c + k),
                    signe * 2.0 * a * (m - signe * p * c),
                    a * (p - signe * m * c - k),
                    p + signe * m * c + k,
                    -signe * 2.0 * (m + signe * p * c),
                    p + signe * m * c - k,
                )
            }
        };
        self.b0 = b0 / a0;
        self.b1 = b1 / a0;
        self.b2 = b2 / a0;
        self.a1 = a1 / a0;
        self.a2 = a2 / a0;
    }
    fn run(&mut self, c: usize, x: f64) -> f64 {
        let z = &mut self.z[c];
        let y = self.b0 * x + z[0];
        z[0] = sans_denormaux(self.b1 * x - self.a1 * y + z[1]);
        z[1] = sans_denormaux(self.b2 * x - self.a2 * y);
        y
    }
}

/// Ligne à retard avec lecture entre deux échantillons.
struct Ligne {
    d: Vec<f64>,
    ecrit: usize,
}
impl Ligne {
    fn nouvelle(longueur: usize) -> Ligne {
        Ligne { d: vec![0.0; longueur.max(4)], ecrit: 0 }
    }
    fn lire(&self, retard: f64) -> f64 {
        let n = self.d.len();
        let retard = retard.clamp(1.0, (n - 2) as f64);
        let i = retard as usize;
        let f = retard - i as f64;
        let a = self.d[(self.ecrit + n - i) % n];
        let b = self.d[(self.ecrit + n - i - 1) % n];
        a + (b - a) * f
    }
    fn ecrire(&mut self, x: f64) {
        self.d[self.ecrit] = sans_denormaux(x);
        self.ecrit = (self.ecrit + 1) % self.d.len();
    }
}

struct Egaliseur {
    bandes: [Biquad; 3],
    db: [Lisse; 3],
    milieu: Lisse,
    compte: u32,
}
struct Compresseur {
    env: f64,
    seuil: f64,
    taux: f64,
    ca: f64,
    cr: f64,
    gain: Lisse,
}
struct Filtre {
    f: Lisse,
    res: Lisse,
    genre: u8,
    ic: [[f64; 2]; 2],
}
struct Saturation {
    force: Lisse,
    dosage: Lisse,
    coupure: Lisse,
    avant: [f64; 2],
    ton: [f64; 2],
}
struct Chorus {
    lignes: [Ligne; 2],
    phase: f64,
    vitesse: Lisse,
    profondeur: Lisse,
    dosage: Lisse,
}
struct Phaser {
    etages: [[f64; 6]; 2],
    retour: [f64; 2],
    phase: f64,
    vitesse: Lisse,
    profondeur: Lisse,
    renvoi: Lisse,
    dosage: Lisse,
}
struct Delai {
    lignes: [Ligne; 2],
    temps: Lisse,
    repetitions: Lisse,
    coupure: Lisse,
    dosage: Lisse,
    ton: [f64; 2],
}
/// Réverbération à huit lignes à retard croisées (matrice de Hadamard), précédées de diffuseurs.
struct Reverbe {
    diffuseurs: [[Ligne; 4]; 2],
    lignes: Vec<Ligne>,
    longueurs: [f64; 8],
    amortis: [f64; 8],
    taille: Lisse,
    amorti: Lisse,
    dosage: Lisse,
    phase: f64,
}

enum Sorte {
    Egaliseur(Box<Egaliseur>),
    Compresseur(Compresseur),
    Filtre(Filtre),
    Saturation(Saturation),
    Chorus(Box<Chorus>),
    Phaser(Phaser),
    Delai(Box<Delai>),
    Reverbe(Box<Reverbe>),
    Rien,
}

pub struct Effet {
    sorte: Sorte,
    sr: f64,
}

/// longueurs des lignes de la réverbération, en secondes (nombres premiers entre eux à 48 kHz)
const RESEAU: [f64; 8] = [0.0297, 0.0371, 0.0411, 0.0437, 0.0533, 0.0617, 0.0683, 0.0797];
const DIFFUSION: [f64; 4] = [0.0047, 0.0036, 0.0127, 0.0093];

impl Effet {
    pub fn nouveau(genre: &str, p: &[f64], bpm: f64, sr: f64) -> Effet {
        let l = |x: f64| Lisse::nouveau(x, sr);
        let s = |x: f64| (x * sr) as usize;
        let sorte = match genre {
            "egaliseur" => Sorte::Egaliseur(Box::new(Egaliseur { bandes: Default::default(), db: [l(0.0); 3], milieu: l(1000.0), compte: 0 })),
            "compresseur" => Sorte::Compresseur(Compresseur { env: 0.0, seuil: -18.0, taux: 3.0, ca: 0.0, cr: 0.0, gain: l(1.0) }),
            "filtre" => Sorte::Filtre(Filtre { f: l(2000.0), res: l(0.2), genre: 0, ic: [[0.0; 2]; 2] }),
            "saturation" => Sorte::Saturation(Saturation { force: l(0.4), dosage: l(1.0), coupure: l(9000.0), avant: [0.0; 2], ton: [0.0; 2] }),
            "chorus" => Sorte::Chorus(Box::new(Chorus { lignes: [Ligne::nouvelle(s(0.05)), Ligne::nouvelle(s(0.05))], phase: 0.0, vitesse: l(0.6), profondeur: l(0.5), dosage: l(0.5) })),
            "phaser" => Sorte::Phaser(Phaser { etages: [[0.0; 6]; 2], retour: [0.0; 2], phase: 0.0, vitesse: l(0.3), profondeur: l(0.8), renvoi: l(0.4), dosage: l(0.5) }),
            "delai" => Sorte::Delai(Box::new(Delai { lignes: [Ligne::nouvelle(s(2.1)), Ligne::nouvelle(s(2.1))], temps: l(s(0.375) as f64), repetitions: l(0.4), coupure: l(5000.0), dosage: l(0.3), ton: [0.0; 2] })),
            "reverbe" => Sorte::Reverbe(Box::new(Reverbe {
                diffuseurs: [0, 1].map(|c| DIFFUSION.map(|d| Ligne::nouvelle(s(d * (1.0 + 0.11 * c as f64)) + 2))),
                lignes: RESEAU.iter().map(|d| Ligne::nouvelle(s(d * 1.7) + 64)).collect(),
                longueurs: RESEAU,
                amortis: [0.0; 8],
                taille: l(0.5),
                amorti: l(0.5),
                dosage: l(0.25),
                phase: 0.0,
            })),
            _ => Sorte::Rien,
        };
        let mut e = Effet { sorte, sr };
        e.regler(p, bpm);
        // au départ, pas de glissement : on est tout de suite à la valeur voulue
        e.caler();
        e
    }

    pub fn regler(&mut self, p: &[f64], bpm: f64) {
        let sr = self.sr;
        let v = |i: usize, d: f64| p.get(i).copied().filter(|x| x.is_finite()).unwrap_or(d);
        match &mut self.sorte {
            Sorte::Egaliseur(e) => {
                for i in 0..3 {
                    e.db[i].cible = v(i, 0.0).clamp(-12.0, 12.0);
                }
                e.milieu.cible = v(3, 1000.0).clamp(100.0, 8000.0);
                e.compte = 0;
            }
            Sorte::Compresseur(c) => {
                c.seuil = v(0, -18.0).clamp(-60.0, 0.0);
                c.taux = v(1, 3.0).clamp(1.0, 30.0);
                c.ca = (-1.0 / (v(2, 10.0).clamp(0.05, 500.0) / 1000.0 * sr)).exp();
                c.cr = (-1.0 / (v(3, 150.0).clamp(5.0, 3000.0) / 1000.0 * sr)).exp();
                c.gain.cible = 10f64.powf(v(4, 0.0).clamp(-24.0, 24.0) / 20.0);
            }
            Sorte::Filtre(f) => {
                f.f.cible = v(0, 2000.0).clamp(20.0, 20000.0);
                f.res.cible = v(1, 0.2).clamp(0.0, 1.0);
                f.genre = v(2, 0.0).clamp(0.0, 2.0).round() as u8;
            }
            Sorte::Saturation(s) => {
                s.force.cible = v(0, 0.4).clamp(0.0, 1.0);
                s.coupure.cible = v(1, 9000.0).clamp(200.0, 20000.0);
                s.dosage.cible = v(2, 1.0).clamp(0.0, 1.0);
            }
            Sorte::Chorus(c) => {
                c.vitesse.cible = v(0, 0.6).clamp(0.01, 10.0);
                c.profondeur.cible = v(1, 0.5).clamp(0.0, 1.0);
                c.dosage.cible = v(2, 0.5).clamp(0.0, 1.0);
            }
            Sorte::Phaser(h) => {
                h.vitesse.cible = v(0, 0.3).clamp(0.01, 10.0);
                h.profondeur.cible = v(1, 0.8).clamp(0.0, 1.0);
                h.renvoi.cible = v(2, 0.4).clamp(0.0, 0.9);
                h.dosage.cible = v(3, 0.5).clamp(0.0, 1.0);
            }
            Sorte::Delai(d) => {
                // en temps (noires) du morceau : 1/16, 1/8, 1/8 pointée, 1/4
                let temps = [0.25, 0.5, 0.75, 1.0][v(0, 2.0).clamp(0.0, 3.0).round() as usize];
                d.temps.cible = (temps * 60.0 / bpm.clamp(40.0, 240.0)).min(2.0) * sr;
                d.repetitions.cible = v(1, 0.4).clamp(0.0, 0.92);
                d.coupure.cible = v(2, 5000.0).clamp(200.0, 20000.0);
                d.dosage.cible = v(3, 0.3).clamp(0.0, 1.0);
            }
            Sorte::Reverbe(r) => {
                r.taille.cible = v(0, 0.5).clamp(0.0, 1.0);
                r.amorti.cible = v(1, 0.5).clamp(0.0, 1.0);
                r.dosage.cible = v(2, 0.25).clamp(0.0, 1.0);
            }
            Sorte::Rien => {}
        }
    }

    fn caler(&mut self) {
        let poser = |l: &mut Lisse| l.v = l.cible;
        match &mut self.sorte {
            Sorte::Egaliseur(e) => {
                e.db.iter_mut().for_each(poser);
                poser(&mut e.milieu);
            }
            Sorte::Compresseur(c) => poser(&mut c.gain),
            Sorte::Filtre(f) => {
                poser(&mut f.f);
                poser(&mut f.res);
            }
            Sorte::Saturation(s) => [&mut s.force, &mut s.dosage, &mut s.coupure].into_iter().for_each(poser),
            Sorte::Chorus(c) => [&mut c.vitesse, &mut c.profondeur, &mut c.dosage].into_iter().for_each(poser),
            Sorte::Phaser(h) => [&mut h.vitesse, &mut h.profondeur, &mut h.renvoi, &mut h.dosage].into_iter().for_each(poser),
            Sorte::Delai(d) => [&mut d.temps, &mut d.repetitions, &mut d.coupure, &mut d.dosage].into_iter().for_each(poser),
            Sorte::Reverbe(r) => [&mut r.taille, &mut r.amorti, &mut r.dosage].into_iter().for_each(poser),
            Sorte::Rien => {}
        }
    }

    /// Traite un bloc stéréo sur place.
    pub fn traiter(&mut self, gauche: &mut [f32], droite: &mut [f32]) {
        let sr = self.sr;
        let n = gauche.len().min(droite.len());
        for i in 0..n {
            let mut x = [gauche[i] as f64, droite[i] as f64];
            // une valeur folle venue d'ailleurs (un VST) ne doit pas rester dans les filtres
            for v in &mut x {
                if !v.is_finite() {
                    *v = 0.0;
                }
            }
            match &mut self.sorte {
                Sorte::Egaliseur(e) => {
                    let db = [e.db[0].suivre(), e.db[1].suivre(), e.db[2].suivre()];
                    let milieu = e.milieu.suivre();
                    // les coefficients sont recalculés toutes les 32 valeurs pendant qu'un bouton glisse
                    if e.compte % 32 == 0 {
                        e.bandes[0].regler(Bande::Bas, 120.0, db[0], sr);
                        e.bandes[1].regler(Bande::Cloche, milieu, db[1], sr);
                        e.bandes[2].regler(Bande::Haut, 6000.0, db[2], sr);
                    }
                    e.compte = e.compte.wrapping_add(1);
                    for (c, v) in x.iter_mut().enumerate() {
                        for b in &mut e.bandes {
                            *v = b.run(c, *v);
                        }
                    }
                }
                Sorte::Compresseur(c) => {
                    let pic = x[0].abs().max(x[1].abs());
                    let db = if pic > 1e-6 { 20.0 * pic.log10() } else { -120.0 };
                    // genou doux de 6 dB
                    let dessus = db - c.seuil;
                    let pente = 1.0 - 1.0 / c.taux;
                    let red = if dessus > 3.0 { dessus * pente } else if dessus > -3.0 { pente * (dessus + 3.0) * (dessus + 3.0) / 12.0 } else { 0.0 };
                    let a = if red > c.env { c.ca } else { c.cr };
                    c.env = sans_denormaux(red + (c.env - red) * a);
                    let g = 10f64.powf(-c.env / 20.0) * c.gain.suivre();
                    x = [x[0] * g, x[1] * g];
                }
                Sorte::Filtre(f) => {
                    // filtre à variable d'état (topologie « trapèze ») : stable quand la coupure bouge vite
                    let g = (PI * f.f.suivre().min(sr * 0.45) / sr).tan();
                    let k = 2.0 - 1.9 * f.res.suivre();
                    let a1 = 1.0 / (1.0 + g * (g + k));
                    let (a2, a3) = (g * a1, g * g * a1);
                    for (c, v) in x.iter_mut().enumerate() {
                        let z = &mut f.ic[c];
                        let v3 = *v - z[1];
                        let v1 = a1 * z[0] + a2 * v3;
                        let v2 = z[1] + a2 * z[0] + a3 * v3;
                        z[0] = sans_denormaux(2.0 * v1 - z[0]);
                        z[1] = sans_denormaux(2.0 * v2 - z[1]);
                        *v = match f.genre {
                            0 => v2,
                            1 => *v - k * v1 - v2,
                            _ => k * v1,
                        };
                    }
                }
                Sorte::Saturation(s) => {
                    let force = s.force.suivre();
                    let d = 1.0 + 20.0 * force * force;
                    let dosage = s.dosage.suivre();
                    let a = 1.0 - (-2.0 * PI * s.coupure.suivre().min(sr * 0.45) / sr).exp();
                    // tanh « à primitive » (ADAA) : bien moins de repliement, sans suréchantillonner
                    let primitive = |u: f64| u.abs() + (-2.0 * u.abs()).exp().ln_1p() - std::f64::consts::LN_2;
                    let niveau = 1.0 / d.tanh().max(0.25) * (1.0 - 0.35 * force);
                    for (c, v) in x.iter_mut().enumerate() {
                        let u = *v * d;
                        let u0 = s.avant[c];
                        s.avant[c] = u;
                        let y = if (u - u0).abs() > 1e-5 { (primitive(u) - primitive(u0)) / (u - u0) } else { (0.5 * (u + u0)).tanh() };
                        s.ton[c] = sans_denormaux(s.ton[c] + a * (y * niveau - s.ton[c]));
                        *v += (s.ton[c] - *v) * dosage;
                    }
                }
                Sorte::Chorus(c) => {
                    c.phase = (c.phase + c.vitesse.suivre() / sr).fract();
                    let (prof, dosage) = (c.profondeur.suivre(), c.dosage.suivre());
                    for (k, v) in x.iter_mut().enumerate() {
                        let onde = (2.0 * PI * (c.phase + 0.25 * k as f64)).sin();
                        let retard = (0.012 + 0.006 * prof * onde) * sr;
                        let y = c.lignes[k].lire(retard);
                        c.lignes[k].ecrire(*v);
                        *v = *v * (1.0 - 0.4 * dosage) + y * 0.9 * dosage;
                    }
                }
                Sorte::Phaser(h) => {
                    h.phase = (h.phase + h.vitesse.suivre() / sr).fract();
                    let (prof, renvoi, dosage) = (h.profondeur.suivre(), h.renvoi.suivre(), h.dosage.suivre());
                    for (k, v) in x.iter_mut().enumerate() {
                        let onde = 0.5 + 0.5 * (2.0 * PI * (h.phase + 0.25 * k as f64)).sin();
                        let f = 200.0 * 20f64.powf(onde * prof);
                        let t = (PI * f.min(sr * 0.45) / sr).tan();
                        let a = (t - 1.0) / (t + 1.0);
                        let mut y = *v + h.retour[k] * renvoi;
                        for z in &mut h.etages[k] {
                            let s = a * y + *z;
                            *z = sans_denormaux(y - a * s);
                            y = s;
                        }
                        h.retour[k] = sans_denormaux(y);
                        *v = *v * (1.0 - 0.5 * dosage) + y * 0.5 * dosage;
                    }
                }
                Sorte::Delai(d) => {
                    let (temps, rep, dosage) = (d.temps.suivre(), d.repetitions.suivre(), d.dosage.suivre());
                    let a = 1.0 - (-2.0 * PI * d.coupure.suivre().min(sr * 0.45) / sr).exp();
                    let y = [d.lignes[0].lire(temps), d.lignes[1].lire(temps)];
                    for k in 0..2 {
                        d.ton[k] = sans_denormaux(d.ton[k] + a * (y[k] - d.ton[k]));
                    }
                    // va-et-vient : l'entrée part à gauche, chaque répétition change de côté
                    d.lignes[0].ecrire((x[0] + x[1]) * 0.5 + d.ton[1] * rep);
                    d.lignes[1].ecrire(d.ton[0] * rep);
                    for k in 0..2 {
                        x[k] += d.ton[k] * dosage;
                    }
                }
                Sorte::Reverbe(r) => {
                    let (taille, amorti, dosage) = (r.taille.suivre(), r.amorti.suivre(), r.dosage.suivre());
                    let mut e = x;
                    for (c, v) in e.iter_mut().enumerate() {
                        for l in r.diffuseurs[c].iter_mut() {
                            let retard = (l.d.len() - 2) as f64;
                            let y = l.lire(retard);
                            let dedans = *v - 0.62 * y;
                            l.ecrire(dedans);
                            *v = y + 0.62 * dedans;
                        }
                    }
                    r.phase = (r.phase + 0.7 / sr).fract();
                    let echelle = 0.6 + 1.1 * taille;
                    let duree = 0.4 + 7.0 * taille * taille;
                    let a = 1.0 - (-2.0 * PI * (16000.0 * (1.0 - amorti) + 1500.0) / sr).exp();
                    let mut y = [0.0f64; 8];
                    for j in 0..8 {
                        // une légère ondulation sur deux lignes évite les résonances métalliques
                        let ondule = if j < 2 { 6.0 * (2.0 * PI * (r.phase + 0.5 * j as f64)).sin() } else { 0.0 };
                        let longueur = r.longueurs[j] * echelle * sr;
                        let brut = r.lignes[j].lire(longueur + ondule);
                        r.amortis[j] = sans_denormaux(r.amortis[j] + a * (brut - r.amortis[j]));
                        // perte pour descendre de 60 dB en « duree » secondes
                        y[j] = r.amortis[j] * 10f64.powf(-3.0 * r.longueurs[j] * echelle / duree);
                    }
                    let sortie = [y[0] - y[2] + y[4] - y[6], y[1] - y[3] + y[5] - y[7]];
                    let mut h = y;
                    let mut pas = 1;
                    while pas < 8 {
                        for j in 0..8 {
                            if j & pas == 0 {
                                let (u, v) = (h[j], h[j + pas]);
                                h[j] = u + v;
                                h[j + pas] = u - v;
                            }
                        }
                        pas *= 2;
                    }
                    for j in 0..8 {
                        r.lignes[j].ecrire(h[j] / 8f64.sqrt() + e[j % 2] * 0.5);
                    }
                    for k in 0..2 {
                        x[k] = x[k] * (1.0 - 0.3 * dosage) + sortie[k] * 0.55 * dosage;
                    }
                }
                Sorte::Rien => {}
            }
            gauche[i] = x[0] as f32;
            droite[i] = x[1] as f32;
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;

    const GENRES: [&str; 8] = ["egaliseur", "compresseur", "filtre", "saturation", "chorus", "phaser", "delai", "reverbe"];

    fn passer(e: &mut Effet, blocs: usize, entree: impl Fn(usize) -> f32) -> (f64, f64) {
        let (mut pic, mut fin) = (0.0f64, 0.0f64);
        for b in 0..blocs {
            let mut l: Vec<f32> = (0..128).map(|i| entree(b * 128 + i)).collect();
            let mut r = l.clone();
            e.traiter(&mut l, &mut r);
            for x in l.iter().chain(&r) {
                assert!(x.is_finite());
                pic = pic.max(x.abs() as f64);
                if b + 10 >= blocs {
                    fin = fin.max(x.abs() as f64);
                }
            }
        }
        (pic, fin)
    }

    /// Chaque effet, réglages par défaut puis poussés à fond : niveau borné, et le silence revient.
    #[test]
    fn stables() {
        let fond: [(&str, Vec<f64>); 8] = [
            ("egaliseur", vec![12.0, 12.0, 12.0, 5000.0]),
            ("compresseur", vec![-40.0, 20.0, 0.1, 20.0, 18.0]),
            ("filtre", vec![18000.0, 1.0, 2.0]),
            ("saturation", vec![1.0, 18000.0, 1.0]),
            ("chorus", vec![5.0, 1.0, 1.0]),
            ("phaser", vec![5.0, 1.0, 0.9, 1.0]),
            ("delai", vec![3.0, 0.9, 16000.0, 1.0]),
            ("reverbe", vec![1.0, 0.0, 1.0]),
        ];
        let son = |i: usize| if i < 24000 { (i as f32 * 0.057).sin() * 0.7 } else { 0.0 };
        for (g, (_, p)) in GENRES.iter().zip(&fond) {
            for reglages in [&[][..], &p[..]] {
                let mut e = Effet::nouveau(g, reglages, 122.0, 48000.0);
                let (pic, fin) = passer(&mut e, 12000, son);
                assert!(pic < 12.0, "{g} : pic {pic}");
                assert!(fin < 0.05, "{g} : il reste {fin}");
            }
        }
    }

    #[test]
    fn filtre_coupe_les_aigus() {
        let aigu = |i: usize| if i % 2 == 0 { 0.5 } else { -0.5 };
        let mut e = Effet::nouveau("filtre", &[500.0, 0.0, 0.0], 120.0, 48000.0);
        assert!(passer(&mut e, 200, aigu).1 < 0.01);
    }
}
#[cfg(test)]
mod temps {
    use super::*;
    #[test]
    #[ignore]
    fn mesure() {
        for g in ["egaliseur", "compresseur", "filtre", "saturation", "chorus", "phaser", "delai", "reverbe"] {
            let mut e = Effet::nouveau(g, &[], 120.0, 48000.0);
            let t = std::time::Instant::now();
            for b in 0..3750 {
                let mut l: Vec<f32> = (0..128).map(|i| (((b * 128 + i) as f32) * 0.05).sin() * 0.3).collect();
                let mut r = l.clone();
                e.traiter(&mut l, &mut r);
            }
            println!("{g} : {:.1} ms pour 10 s de son", t.elapsed().as_secs_f64() * 1000.0);
        }
    }
}
