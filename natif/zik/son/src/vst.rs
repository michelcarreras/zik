//! Les VST3 (Windows) : la liste, le chargement, les réglages, les fenêtres et le nœud de son.
//!
//! Deux fils seulement : la boucle du moteur (chargement, réglages, fenêtres) et le fil du son,
//! qui ne fait que `try_lock` puis traiter. S'il ne l'obtient pas, il laisse passer un bloc.

use std::any::Any;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use web_audio_api::worklet::{AudioParamValues, AudioWorkletGlobalScope, AudioWorkletProcessor};

use crate::notes::{Message, Sequence};

pub const BLOC: usize = 128;

/// Blocs passés sans le VST parce que la boucle le tenait (chargement, réglages, fenêtre).
pub static RATES: AtomicU32 = AtomicU32::new(0);

/// Une place où un VST peut se brancher (« bass », « fx:drums »…). Elle survit aux graphes.
#[derive(Default)]
pub struct Emplacement {
    #[cfg(windows)]
    pub actif: Mutex<Option<hote::Actif>>,
}

pub fn emplacement(nom: &str) -> Arc<Emplacement> {
    static TOUS: OnceLock<Mutex<HashMap<String, Arc<Emplacement>>>> = OnceLock::new();
    let mut tous = TOUS.get_or_init(Default::default).lock().unwrap_or_else(|p| p.into_inner());
    tous.entry(nom.into()).or_default().clone()
}

/// Le nœud du graphe : instrument (aucune entrée) ou effet.
pub struct Processeur {
    emplacement: Arc<Emplacement>,
    instrument: bool,
    notes: Sequence,
    tampon: Vec<(u32, crate::notes::Midi)>,
}

impl AudioWorkletProcessor for Processeur {
    /// nom de la place, instrument ?, évènements connus d'avance (rendu hors ligne)
    type ProcessorOptions = (String, bool, String);
    fn constructor((nom, instrument, events): Self::ProcessorOptions) -> Self {
        let mut notes = Sequence::default();
        if let Ok(v) = serde_json::from_str(&events) {
            notes.message(&Message::Evenements(crate::notes::evenements(&v)));
        }
        Processeur { emplacement: emplacement(&nom), instrument, notes, tampon: Vec::with_capacity(256) }
    }

    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, scope: &'b AudioWorkletGlobalScope) -> bool {
        let Some([ol, or, ..]) = outputs.first_mut().map(|o| &mut **o) else { return true };
        let entree = inputs.first().copied().unwrap_or(&[]);
        let il = entree.first().copied().filter(|c| c.len() == ol.len());
        let ir = entree.get(1).copied().filter(|c| c.len() == or.len()).or(il);
        #[cfg(windows)]
        match self.emplacement.actif.try_lock() {
            Ok(mut actif) => {
                if let Some(a) = actif.as_mut() {
                    self.tampon.clear();
                    self.notes.prendre(scope.current_frame, ol.len() as u32, scope.sample_rate as f64, &mut self.tampon);
                    if a.traiter(&self.tampon, il, ir, ol, or) {
                        return true;
                    }
                }
            }
            Err(_) => {
                RATES.fetch_add(1, Ordering::Relaxed);
            }
        }
        #[cfg(not(windows))]
        let _ = (&self.emplacement, &mut self.tampon, &mut self.notes, scope, BLOC, &RATES, Ordering::Relaxed);
        // pas de VST (ou occupé) : un effet laisse passer le son, un instrument se tait
        match (self.instrument, il, ir) {
            (false, Some(il), Some(ir)) => {
                ol.copy_from_slice(il);
                or.copy_from_slice(ir);
            }
            _ => {
                ol.fill(0.0);
                or.fill(0.0);
            }
        }
        true
    }

    fn onmessage(&mut self, msg: &mut dyn Any) {
        if let Some(m) = msg.downcast_ref::<Message>() {
            self.notes.message(m);
        }
    }
}

#[cfg(windows)]
mod hote;
#[cfg(windows)]
pub use hote::{sonder, Hote};

#[cfg(not(windows))]
pub use ailleurs::{sonder, Hote};
#[cfg(not(windows))]
mod ailleurs {
    use serde_json::{json, Value};

    /// Hors de Windows : aucun VST, et on le dit.
    pub struct Hote;
    impl Hote {
        pub fn nouveau(_envoi: std::sync::mpsc::Sender<crate::Evenement>) -> Self {
            Hote
        }
        pub fn ordre(&mut self, m: &Value) {
            if m["t"] == "vst" && m["uid"].is_string() {
                crate::dire(json!({ "t": "vst_ko", "slot": m["slot"], "uid": m["uid"], "message": "les VST ne marchent que sous Windows" }));
            }
        }
        pub fn tourner(&mut self) {}
        pub fn occupe(&self) -> bool {
            false
        }
        pub fn frequence(&mut self, _f: f64) {}
    }
    pub fn sonder(_chemin: &str) {}
}
