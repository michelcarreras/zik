// Essai automatique pour la CI : la fenêtre de commande sans fenêtre, avec le même
// moteur que l'usage normal. Chaque étape est OK, ECHEC ou NON ESSAYE.
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::liaison::{Liaison, Message, Reglages};
use crate::proto::{Commande, Etat, Evenement, Infos};
use crate::{journal, option, win};

#[derive(Serialize)]
struct Etape {
    nom: &'static str,
    obligatoire: bool,
    resultat: &'static str,
    detail: String,
}

#[derive(Serialize, Default)]
struct Bilan {
    plugin: String,
    windows: String,
    processeur: String,
    sorties_son: Vec<String>,
    entrees_midi: Vec<String>,
    infos: Option<Infos>,
    mesures: Option<Etat>,
    etapes: Vec<Etape>,
}

/// Ce que le moteur a dit jusqu'ici.
#[derive(Default)]
struct Recu {
    infos: Option<Infos>,
    rendu: Option<(bool, String)>,
    fenetre: Option<(bool, String, Option<[i32; 4]>)>,
    etat: Etat,
    pic_max: f32,
    erreurs: Vec<String>,
    mort: Option<i32>,
}

struct Essai {
    dossier: PathBuf,
    bilan: Bilan,
    job: Option<win::Job>,
}

impl Essai {
    fn noter(&mut self, nom: &'static str, obligatoire: bool, resultat: &'static str, detail: impl Into<String>) {
        let detail = journal::masquer(&detail.into());
        journal::noter("autotest", &format!("{nom} : {resultat} ({detail})"));
        self.bilan.etapes.push(Etape { nom, obligatoire, resultat, detail });
        self.ecrire();
    }

    fn verdict(&mut self, nom: &'static str, obligatoire: bool, ok: bool, detail: impl Into<String>) {
        self.noter(nom, obligatoire, if ok { "OK" } else { "ECHEC" }, detail);
    }

    fn ecrire(&self) {
        let json = serde_json::to_string_pretty(&self.bilan).unwrap_or_default();
        let _ = std::fs::write(self.dossier.join("resultat.json"), journal::masquer(&json));
    }

    fn lancer(&self, plugin: &Path, r: &Reglages) -> Result<Liaison, String> {
        Liaison::lancer(self.job.as_ref(), plugin, r, Arc::new(|| {}))
    }
}

/// Lit le moteur jusqu'à ce que la condition soit remplie, qu'il meure, ou le délai.
fn attendre(l: &mut Liaison, r: &mut Recu, delai: Duration, fini: impl Fn(&Recu) -> bool) -> bool {
    let fin = Instant::now() + delai;
    loop {
        for m in l.lire() {
            match m {
                Message::Evenement(Evenement::Charge { infos }) => r.infos = Some(infos),
                Message::Evenement(Evenement::Rendu { ok, detail }) => r.rendu = Some((ok, detail)),
                Message::Evenement(Evenement::Fenetre { ok, detail, zone }) => r.fenetre = Some((ok, detail, zone)),
                Message::Evenement(Evenement::Etat { etat }) => {
                    r.pic_max = r.pic_max.max(etat.pic);
                    r.etat = etat;
                }
                Message::Evenement(Evenement::Erreur { message }) => r.erreurs.push(message),
                Message::Mort(c) => r.mort = Some(c),
            }
        }
        if fini(r) {
            return true;
        }
        if r.mort.is_some() || Instant::now() > fin {
            return false;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn pause(l: &mut Liaison, r: &mut Recu, secondes: f32) {
    attendre(l, r, Duration::from_secs_f32(secondes), |_| false);
}

fn pourquoi(r: &Recu) -> String {
    match r.mort {
        Some(c) => format!("le moteur s'est arrêté (0x{:08X}) {}", c as u32, r.erreurs.join(" ; ")),
        None if !r.erreurs.is_empty() => r.erreurs.join(" ; "),
        None => "pas de réponse dans le délai".into(),
    }
}

fn charger(l: &mut Liaison, r: &mut Recu) -> bool {
    attendre(l, r, Duration::from_secs(120), |r| r.infos.is_some())
}

fn fermer(l: &mut Liaison, r: &mut Recu) -> bool {
    l.fermer();
    attendre(l, r, Duration::from_secs(20), |r| r.mort.is_some()) && r.mort == Some(0)
}

fn fenetre_et_capture(e: &mut Essai, l: &mut Liaison, r: &mut Recu) {
    l.envoyer(&Commande::Fenetre { devant: true });
    attendre(l, r, Duration::from_secs(60), |r| r.fenetre.is_some());
    let Some((ok, detail, zone)) = r.fenetre.clone() else {
        let p = pourquoi(r);
        e.noter("fenetre", true, "ECHEC", p);
        return;
    };
    e.verdict("fenetre", true, ok, detail);
    let Some(zone) = zone else {
        e.noter("capture", true, "ECHEC", "pas de fenêtre à capturer");
        return;
    };
    pause(l, r, 6.0);
    if r.mort.is_some() {
        let p = pourquoi(r);
        e.noter("capture", true, "ECHEC", p);
        return;
    }
    let dossier = e.dossier.clone();
    let resultat = win::capturer_ecran().and_then(|ecran| {
        ecran.ecrire_png(&dossier.join("ecran.png"))?;
        let f = ecran.decouper(zone).ok_or("fenêtre hors de l'écran")?;
        f.ecrire_png(&dossier.join("fenetre-plugin.png"))?;
        let (couleurs, dominante) = f.variete();
        Ok((ecran.largeur, ecran.hauteur, f.largeur, f.hauteur, couleurs, dominante))
    });
    match resultat {
        Ok((el, eh, l_, h_, couleurs, dominante)) => e.verdict(
            "capture",
            true,
            couleurs >= 32 && dominante < 0.98,
            format!("écran {el} x {eh}, zone visible {l_} x {h_}, {couleurs} couleurs, couleur dominante {:.0} %", dominante * 100.0),
        ),
        Err(m) => e.noter("capture", true, "ECHEC", m),
    }
}

fn temps_reel(e: &mut Essai, l: &mut Liaison, r: &mut Recu) {
    let infos = r.infos.clone().unwrap_or_default();
    if infos.sortie.is_empty() {
        e.noter("temps_reel", false, "NON ESSAYE", "aucune sortie son sur cette machine");
        return;
    }
    if !infos.son_actif {
        e.noter("temps_reel", false, "ECHEC", format!("sortie présente mais non ouverte : {}", r.erreurs.join(" ; ")));
        return;
    }
    pause(l, r, 1.0);
    r.pic_max = 0.0;
    l.envoyer(&Commande::Accord);
    pause(l, r, 2.5);
    let s = r.etat.clone();
    let detail = format!(
        "crête {:.4}, {} appels, blocs de {} à {} trames, charge {:.1} %, durée max {:.2} ms, dépassements {}, décrochages {}",
        r.pic_max, s.appels, s.trames_min, s.trames_max, s.charge * 100.0, s.duree_max_ms, s.depassements, s.xruns
    );
    e.verdict("temps_reel", false, r.mort.is_none() && s.appels > 0 && r.pic_max > 0.001, detail);
}

fn note_au_clavier(e: &mut Essai, l: &mut Liaison, r: &mut Recu) {
    if r.mort.is_some() {
        e.noter("note_clavier", false, "NON ESSAYE", "moteur arrêté");
        return;
    }
    win::autoriser_premier_plan(l.pid());
    l.envoyer(&Commande::Silence);
    l.envoyer(&Commande::Fenetre { devant: true });
    pause(l, r, 3.0);
    let devant = win::processus_au_premier_plan();
    if devant != l.pid() {
        e.noter("note_clavier", false, "NON ESSAYE", "Windows n'a pas donné le premier plan à la fenêtre du plugin");
        return;
    }
    let avant = r.etat.notes;
    r.pic_max = 0.0;
    // Position 0x1E : la touche « Q » d'un clavier français.
    if !win::frapper(0x1E, false) {
        e.noter("note_clavier", false, "NON ESSAYE", "SendInput refusé");
        return;
    }
    pause(l, r, 0.8);
    win::frapper(0x1E, true);
    pause(l, r, 0.5);
    let recu = r.etat.notes > avant && r.etat.source == "ordinateur";
    let son = !r.infos.as_ref().is_some_and(|i| i.son_actif) || r.pic_max > 0.001;
    let detail = format!("note reçue : {} {}, crête {:.4}", recu, r.etat.derniere_note, r.pic_max);
    e.verdict("note_clavier", false, recu && son, detail);
}

pub fn lancer(args: &[String]) -> i32 {
    let (Some(plugin), Some(dossier)) = (args.first().map(PathBuf::from), option(args, "--sortie").map(PathBuf::from)) else {
        return 2;
    };
    if std::fs::create_dir_all(&dossier).is_err() {
        return 2;
    }
    let dossier = std::path::absolute(&dossier).unwrap_or(dossier);
    journal::demarrer(Some(dossier.join("zik-essai-journal.txt")));
    win::noter_les_plantages();
    win::dpi_par_ecran();
    let mut e = Essai {
        bilan: Bilan {
            plugin: plugin.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            windows: win::version_windows(),
            processeur: win::processeur(),
            sorties_son: crate::audio::sorties(),
            entrees_midi: vst3_host::midi_input::list_midi_input_ports()
                .map(|p| p.iter().map(|p| p.name().to_string()).collect())
                .unwrap_or_default(),
            ..Default::default()
        },
        dossier,
        job: win::Job::nouveau(),
    };
    journal::noter("autotest", &format!("{}, {}", e.bilan.windows, e.bilan.processeur));
    journal::noter("autotest", &format!("sorties son : {:?}, entrées MIDI : {:?}", e.bilan.sorties_son, e.bilan.entrees_midi));
    e.noter("midi", false, "NON ESSAYE", "aucun clavier MIDI ni port virtuel sur cette machine");

    let reglages = Reglages { rendu: Some(e.dossier.join("accord.wav")), ..Default::default() };
    match e.lancer(&plugin, &reglages) {
        Err(m) => e.noter("chargement", true, "ECHEC", m),
        Ok(mut l) => {
            let mut r = Recu::default();
            let charge = charger(&mut l, &mut r);
            match &r.infos {
                Some(i) => {
                    let d = format!("{} {} ({})", i.nom, i.version, i.editeur);
                    e.bilan.infos = Some(i.clone());
                    e.noter("chargement", true, "OK", d);
                }
                None => e.noter("chargement", true, "ECHEC", pourquoi(&r)),
            }
            match r.rendu.clone() {
                Some((ok, d)) => e.verdict("rendu_hors_ligne", true, ok, d),
                None => e.noter("rendu_hors_ligne", true, "ECHEC", pourquoi(&r)),
            }
            if charge {
                fenetre_et_capture(&mut e, &mut l, &mut r);
                temps_reel(&mut e, &mut l, &mut r);
                note_au_clavier(&mut e, &mut l, &mut r);
                e.bilan.mesures = Some(r.etat.clone());
                let deja_mort = r.mort;
                let ok = deja_mort.is_none() && fermer(&mut l, &mut r);
                let code = r.mort.map_or("aucun".to_string(), |c| format!("0x{:08X}", c as u32));
                e.verdict("fermeture", true, ok, format!("code de sortie {code}"));
            }
        }
    }

    // Plantage pour de vrai, puis rechargement par le même parent.
    let reglages = Reglages::default();
    let plante = e.lancer(&plugin, &reglages).and_then(|mut l| {
        let mut r = Recu::default();
        if !charger(&mut l, &mut r) {
            return Err(pourquoi(&r));
        }
        l.envoyer(&Commande::Planter);
        attendre(&mut l, &mut r, Duration::from_secs(30), |r| r.mort.is_some());
        r.mort.ok_or_else(|| "le moteur ne s'est pas arrêté".to_string())
    });
    match plante {
        Ok(c) => {
            let trace = journal::chemin()
                .and_then(|j| std::fs::read(j).ok())
                .is_some_and(|t| String::from_utf8_lossy(&t).contains("PLANTAGE : exception 0xC0000005"));
            let d = format!("code de sortie 0x{:08X}, noté dans le journal : {trace}, fenêtre de commande toujours en vie", c as u32);
            e.verdict("plantage", true, c as u32 == 0xC000_0005 && trace, d);
        }
        Err(m) => e.noter("plantage", true, "ECHEC", m),
    }
    let recharge = e.lancer(&plugin, &reglages).and_then(|mut l| {
        let mut r = Recu::default();
        if !charger(&mut l, &mut r) {
            return Err(pourquoi(&r));
        }
        if !fermer(&mut l, &mut r) {
            return Err(format!("rechargé, mais fermeture anormale : {}", pourquoi(&r)));
        }
        Ok(())
    });
    match recharge {
        Ok(()) => e.noter("rechargement", true, "OK", "rechargé puis fermé avec le code 0"),
        Err(m) => e.noter("rechargement", true, "ECHEC", m),
    }

    let manquantes = ["chargement", "rendu_hors_ligne", "fenetre", "capture", "fermeture", "plantage", "rechargement"]
        .iter()
        .any(|n| !e.bilan.etapes.iter().any(|x| x.nom == *n));
    let echec = e.bilan.etapes.iter().any(|x| x.resultat == "ECHEC");
    i32::from(manquantes || echec)
}
