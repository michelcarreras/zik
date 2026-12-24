//! Carte son de sortie et claviers MIDI.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait};
use midir::{MidiInput, MidiInputConnection};
use serde_json::{json, Value};
use web_audio_api::context::AudioContext;
use web_audio_api::media_devices::{enumerate_devices_sync, MediaDeviceInfoKind};

use crate::Evenement;

/// Levé quand la bibliothèque signale que le flux de sortie est mort.
static FLUX_PERDU: AtomicBool = AtomicBool::new(false);

struct Journal;
impl log::Log for Journal {
    fn enabled(&self, m: &log::Metadata) -> bool {
        m.level() <= log::Level::Warn
    }
    fn log(&self, r: &log::Record) {
        if !self.enabled(r.metadata()) {
            return;
        }
        let texte = r.args().to_string();
        // un simple trou dans le son (« underrun ») n'est pas une sortie perdue
        if texte.contains("audio stream") && !texte.contains("underrun") {
            FLUX_PERDU.store(true, Ordering::Relaxed);
        }
        eprintln!("{texte}");
    }
    fn flush(&self) {}
}
pub fn journal() {
    if log::set_logger(&Journal).is_ok() {
        log::set_max_level(log::LevelFilter::Warn);
    }
}

/// La sortie par défaut du système, telle qu'on l'a ouverte.
#[derive(Default)]
pub struct Sortie {
    id: String,
    nom: String,
}

fn par_defaut() -> Option<(String, String)> {
    let d = cpal::default_host().default_output_device()?;
    let id = d.id().map(|i| i.to_string()).unwrap_or_default();
    let nom = d.description().map(|x| x.name().to_string()).unwrap_or_default();
    Some((id, nom))
}

impl Sortie {
    pub fn suivre(&mut self) {
        FLUX_PERDU.store(false, Ordering::Relaxed);
        if let Some((id, nom)) = par_defaut() {
            self.id = id;
            self.nom = nom;
        }
    }
    pub fn nom(&self) -> &str {
        &self.nom
    }
    /// Some(true) : une autre sortie est devenue la sortie par défaut, ou le flux est mort.
    pub fn changement(&mut self) -> Option<bool> {
        let (id, nom) = par_defaut()?;
        let perdu = FLUX_PERDU.swap(false, Ordering::Relaxed);
        let change = id != self.id || perdu;
        if change {
            eprintln!("sortie : {} -> {id} (flux perdu : {perdu})", self.id);
        }
        self.id = id;
        self.nom = nom;
        Some(change)
    }
}

/// Rouvre le flux sur la nouvelle sortie sans toucher au graphe.
pub fn suivre_sortie(ctx: &AudioContext, sortie: &Sortie) -> Result<(), String> {
    let cible = enumerate_devices_sync()
        .into_iter()
        .find(|d| d.kind() == MediaDeviceInfoKind::AudioOutput && d.label() == sortie.nom())
        .map(|d| d.device_id().to_string())
        .unwrap_or_default();
    // même nom qu'avant (flux mort) : passer par « aucune » force la réouverture
    if ctx.sink_id() == cible {
        ctx.set_sink_id_sync("none".into()).map_err(|e| e.to_string())?;
    }
    ctx.set_sink_id_sync(cible).map_err(|e| e.to_string())
}

/// Les claviers MIDI branchés. Chaque message est envoyé tel quel à la page, qui sait déjà
/// quel clavier joue quelle piste (app/js/midi.js).
pub struct Claviers {
    actif: bool,
    liens: Vec<(String, String, MidiInputConnection<()>)>,
    envoi: Sender<Evenement>,
    vu: Instant,
}
impl Claviers {
    pub fn nouveaux(envoi: Sender<Evenement>) -> Self {
        Claviers { actif: false, liens: Vec::new(), envoi, vu: Instant::now() }
    }
    pub fn demarrer(&mut self) {
        self.actif = true;
        self.chercher(true);
    }

    /// branchements et débranchements
    pub fn surveiller(&mut self) {
        if self.actif && self.vu.elapsed() >= Duration::from_secs(1) {
            self.chercher(false);
        }
    }

    fn chercher(&mut self, dire_quand_meme: bool) {
        self.vu = Instant::now();
        let Ok(scrutateur) = MidiInput::new("Zik byMdS") else { return };
        let presents: Vec<(String, String, midir::MidiInputPort)> = scrutateur
            .ports()
            .into_iter()
            .map(|p| (p.id(), scrutateur.port_name(&p).unwrap_or_default(), p))
            .collect();
        let avant = self.liens.len();
        self.liens.retain(|(id, _, _)| presents.iter().any(|(i, _, _)| i == id));
        let mut change = self.liens.len() != avant;
        for (id, nom, port) in presents {
            if self.liens.iter().any(|(i, _, _)| *i == id) {
                continue;
            }
            let Ok(mut entree) = MidiInput::new("Zik byMdS") else { continue };
            entree.ignore(midir::Ignore::All);
            let (envoi, qui) = (self.envoi.clone(), id.clone());
            let lien = entree.connect(&port, "zik", move |_, octets, _| {
                let _ = envoi.send(Evenement::Midi(qui.clone(), octets.to_vec()));
            }, ());
            if let Ok(lien) = lien {
                self.liens.push((id, nom, lien));
                change = true;
            }
        }
        if change || dire_quand_meme {
            let ports: Vec<Value> = self.liens.iter().map(|(id, nom, _)| json!({ "id": id, "nom": nom })).collect();
            super::dire(json!({ "t": "claviers", "ports": ports }));
        }
    }
}
