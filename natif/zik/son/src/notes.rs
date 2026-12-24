//! Traduit les évènements de synthé de la page en notes MIDI calées au échantillon près.
//! Aucun lien avec Windows ni avec les VST : se vérifie avec `cargo test`.

use serde_json::Value;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Midi {
    On(u8, u8),
    Off(u8),
    /// 0 à 16383, 8192 au repos
    Molette(u16),
}

#[derive(Clone, Debug)]
pub struct Note {
    t: f64,
    on: bool,
    note: u8,
    force: u8,
    fin: Option<f64>,
    liee: bool,
    cle: Option<i64>,
}

pub enum Message {
    Evenements(Vec<Note>),
    Molette(f64),
    Relacher,
}

pub fn evenements(v: &Value) -> Vec<Note> {
    v.as_array().into_iter().flatten().map(|e| Note {
        t: e["t"].as_f64().unwrap_or(0.0),
        on: e["type"] != "off",
        note: e["n"].as_f64().unwrap_or(60.0).round().clamp(0.0, 127.0) as u8,
        force: (e["v"].as_f64().unwrap_or(0.8) * 127.0).round().clamp(1.0, 127.0) as u8,
        fin: e["end"].as_f64(),
        liee: e["legato"].as_bool().unwrap_or(false),
        cle: e["key"].as_i64(),
    }).collect()
}

#[derive(Default)]
pub struct Sequence {
    file: Vec<Note>,
    /// notes qui sonnent : (note, clé de la touche, heure de fin prévue)
    sonnent: Vec<(u8, Option<i64>, f64)>,
    attente: Vec<Midi>,
}

impl Sequence {
    pub fn message(&mut self, m: &Message) {
        match m {
            Message::Evenements(e) => {
                self.file.extend(e.iter().cloned());
                self.file.sort_by(|a, b| a.t.total_cmp(&b.t));
            }
            Message::Molette(v) => self.attente.push(Midi::Molette((8192.0 + v / 2.0 * 8191.0).clamp(0.0, 16383.0) as u16)),
            Message::Relacher => {
                self.file.clear();
                self.attente.extend(self.sonnent.drain(..).map(|(n, _, _)| Midi::Off(n)));
            }
        }
    }

    fn couper(&mut self, i: usize, quand: u32, sortie: &mut Vec<(u32, Midi)>) {
        let (n, _, _) = self.sonnent.remove(i);
        sortie.push((quand, Midi::Off(n)));
    }

    /// Les messages du bloc qui commence à l'échantillon `debut`, avec leur décalage.
    pub fn prendre(&mut self, debut: u64, taille: u32, frequence: f64, sortie: &mut Vec<(u32, Midi)>) {
        sortie.extend(self.attente.drain(..).map(|m| (0, m)));
        let limite = debut + taille as u64;
        let echantillon = |t: f64| (t * frequence).round().max(0.0) as u64;
        let decalage = |e: u64| e.saturating_sub(debut).min(taille as u64 - 1) as u32;
        loop {
            let prochaine = self.file.first().map(|e| echantillon(e.t));
            let fin = self.sonnent.iter().enumerate().filter(|(_, s)| s.2.is_finite())
                .map(|(i, s)| (echantillon(s.2), i)).min();
            match (prochaine, fin) {
                (p, Some((f, i))) if f < limite && p.is_none_or(|p| f <= p) => self.couper(i, decalage(f), sortie),
                (Some(p), _) if p < limite => {
                    let e = self.file.remove(0);
                    let quand = decalage(p);
                    if !e.on {
                        let i = self.sonnent.iter().position(|s| if e.cle.is_some() { s.1 == e.cle } else { s.0 == e.note });
                        if let Some(i) = i {
                            self.couper(i, quand, sortie);
                        }
                        continue;
                    }
                    while let Some(i) = self.sonnent.iter().position(|s| s.0 == e.note) {
                        self.couper(i, quand, sortie);
                    }
                    // liaison : la nouvelle note part avant que l'ancienne soit lâchée
                    sortie.push((quand, Midi::On(e.note, e.force)));
                    if e.liee {
                        while !self.sonnent.is_empty() {
                            self.couper(0, quand, sortie);
                        }
                    }
                    self.sonnent.push((e.note, e.cle, e.fin.unwrap_or(f64::INFINITY)));
                }
                _ => break,
            }
        }
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::json;

    fn blocs(s: &mut Sequence, n: u64) -> Vec<(u64, Midi)> {
        let mut tout = Vec::new();
        for b in 0..n {
            let mut v = Vec::new();
            s.prendre(b * 128, 128, 1280.0, &mut v);
            tout.extend(v.into_iter().map(|(d, m)| (b * 128 + d as u64, m)));
        }
        tout
    }

    #[test]
    fn note_avec_fin_puis_liaison_et_touche() {
        let mut s = Sequence::default();
        s.message(&Message::Evenements(evenements(&json!([
            {"type":"on","t":0.1,"n":40,"v":1.0,"end":0.3},
            {"type":"on","t":0.2,"n":43,"v":1.0,"end":0.4,"legato":true},
            {"type":"on","t":0.5,"n":60,"v":0.5,"key":60},
            {"type":"off","t":0.6,"key":60}
        ]))));
        assert_eq!(blocs(&mut s, 10), vec![
            (128, Midi::On(40, 127)), (256, Midi::On(43, 127)), (256, Midi::Off(40)),
            (512, Midi::Off(43)), (640, Midi::On(60, 64)), (768, Midi::Off(60)),
        ]);
    }

    #[test]
    fn relacher_vide_tout() {
        let mut s = Sequence::default();
        s.message(&Message::Evenements(evenements(&json!([{"type":"on","t":0,"n":50},{"type":"on","t":9,"n":51}]))));
        blocs(&mut s, 1);
        s.message(&Message::Relacher);
        assert_eq!(blocs(&mut s, 200), vec![(0, Midi::Off(50))]);
    }
}
