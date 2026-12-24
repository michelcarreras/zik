// Sortie son : une implémentation de l'AudioBackend de vst3-host par-dessus cpal, pour
// choisir la sortie et le tampon, et mesurer le traitement et les décrochages.
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering::Relaxed};
use std::sync::Arc;
use std::time::Instant;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use vst3_host::{AudioBackend, AudioConfig, AudioStream, Error, Result};

#[derive(Default)]
pub struct Mesures {
    pic: AtomicU32,
    pub appels: AtomicU64,
    trames_min: AtomicU32,
    trames_max: AtomicU32,
    charge: AtomicU32,
    duree_max: AtomicU32,
    pub depassements: AtomicU64,
    pub xruns: AtomicU64,
    pub tampon_annonce: AtomicU32,
}

impl Mesures {
    pub fn prendre_pic(&self) -> f32 {
        f32::from_bits(self.pic.swap(0, Relaxed))
    }
    pub fn trames(&self) -> (u32, u32) {
        (self.trames_min.load(Relaxed), self.trames_max.load(Relaxed))
    }
    /// Charge lissée (1.0 : tout le temps disponible) et durée maximale en millisecondes.
    pub fn charge(&self) -> (f32, f32) {
        (
            f32::from_bits(self.charge.load(Relaxed)),
            f32::from_bits(self.duree_max.load(Relaxed)),
        )
    }
}

pub fn sorties() -> Vec<String> {
    cpal::default_host()
        .output_devices()
        .map(|d| d.map(|d| d.to_string()).collect())
        .unwrap_or_default()
}

pub fn sortie_par_defaut() -> Option<String> {
    cpal::default_host().default_output_device().map(|d| d.to_string())
}

pub struct Sortie {
    pub nom: Option<String>,
    pub tampon: Option<u32>,
    pub mesures: Arc<Mesures>,
}

impl Sortie {
    fn appareil(&self) -> Option<cpal::Device> {
        let hote = cpal::default_host();
        if let Some(nom) = &self.nom {
            if let Some(d) = hote.output_devices().ok()?.find(|d| &d.to_string() == nom) {
                return Some(d);
            }
        }
        hote.default_output_device()
    }

    /// Nom, fréquence et nombre de canaux de la sortie qui sera ouverte.
    pub fn reglage(&self) -> Option<(String, u32, u16)> {
        let d = self.appareil()?;
        let c = d.default_output_config().ok()?;
        Some((d.to_string(), c.sample_rate(), c.channels()))
    }
}

pub struct Flux(cpal::Stream);

impl AudioStream for Flux {
    fn play(&self) -> std::result::Result<(), Box<dyn std::error::Error>> {
        self.0.play().map_err(|e| Box::new(e) as Box<dyn std::error::Error>)
    }
    fn pause(&self) -> std::result::Result<(), Box<dyn std::error::Error>> {
        self.0.pause().map_err(|e| Box::new(e) as Box<dyn std::error::Error>)
    }
}

fn erreur(contexte: &str, e: impl std::fmt::Display) -> Error {
    Error::AudioBackendError(format!("{contexte} : {e}"))
}

impl AudioBackend for Sortie {
    type Stream = Flux;
    type Device = cpal::Device;
    type Error = Error;

    fn enumerate_output_devices(&self) -> Result<Vec<cpal::Device>> {
        Ok(cpal::default_host().output_devices().map_err(|e| erreur("sorties", e))?.collect())
    }
    fn enumerate_input_devices(&self) -> Result<Vec<cpal::Device>> {
        Ok(Vec::new())
    }
    fn default_output_device(&self) -> Option<cpal::Device> {
        self.appareil()
    }
    fn default_input_device(&self) -> Option<cpal::Device> {
        None
    }

    fn create_output_stream(
        &self,
        appareil: &cpal::Device,
        config: AudioConfig,
        mut donnees: Box<dyn FnMut(&mut [f32]) + Send>,
        mut erreurs: Box<dyn FnMut(Error) + Send>,
    ) -> Result<Flux> {
        let canaux = appareil
            .default_output_config()
            .map_err(|e| erreur("réglage de la sortie", e))?
            .channels()
            .max(1) as usize;
        let demandes = config.output_channels;
        let frequence = config.sample_rate as f32;
        let mesures = self.mesures.clone();
        let xruns = self.mesures.clone();
        // La bibliothèque produit de la stéréo ; on la répartit sur les canaux de la sortie.
        let mut stereo = vec![0.0f32; 16384 * demandes];
        let rappel = move |sortie: &mut [f32], _: &cpal::OutputCallbackInfo| {
            let trames = sortie.len() / canaux;
            if trames * demandes > stereo.len() {
                stereo.resize(trames * demandes, 0.0);
            }
            let bloc = &mut stereo[..trames * demandes];
            let debut = Instant::now();
            donnees(bloc);
            let duree = debut.elapsed().as_secs_f32();
            let disponible = trames as f32 / frequence;

            sortie.fill(0.0);
            let mut pic = 0.0f32;
            for (s, b) in sortie.chunks_exact_mut(canaux).zip(bloc.chunks_exact(demandes)) {
                for (i, v) in b.iter().enumerate() {
                    let v = if v.is_finite() { v.clamp(-1.0, 1.0) } else { 0.0 };
                    pic = pic.max(v.abs());
                    if canaux == 1 {
                        s[0] += v / demandes as f32;
                    } else if i < canaux {
                        s[i] = v;
                    }
                }
            }
            mesures.pic.fetch_max(pic.to_bits(), Relaxed);
            let n = mesures.appels.fetch_add(1, Relaxed);
            let t = trames as u32;
            if n == 0 {
                mesures.trames_min.store(t, Relaxed);
            }
            mesures.trames_min.fetch_min(t, Relaxed);
            mesures.trames_max.fetch_max(t, Relaxed);
            if disponible > 0.0 {
                let c = f32::from_bits(mesures.charge.load(Relaxed));
                mesures.charge.store((c * 0.95 + duree / disponible * 0.05).to_bits(), Relaxed);
                if duree > disponible {
                    mesures.depassements.fetch_add(1, Relaxed);
                }
            }
            mesures.duree_max.fetch_max((duree * 1000.0).to_bits(), Relaxed);
        };
        let sur_erreur = move |e: cpal::Error| {
            if e.kind() == cpal::ErrorKind::Xrun {
                xruns.xruns.fetch_add(1, Relaxed);
            } else {
                erreurs(erreur("flux", e));
            }
        };
        let taille = self.tampon.map_or(cpal::BufferSize::Default, cpal::BufferSize::Fixed);
        let flux = appareil
            .build_output_stream(
                cpal::StreamConfig {
                    channels: canaux as u16,
                    sample_rate: config.sample_rate as u32,
                    buffer_size: taille,
                },
                rappel,
                sur_erreur,
                None,
            )
            .map_err(|e| erreur("ouverture de la sortie", e))?;
        if let Ok(n) = flux.buffer_size() {
            self.mesures.tampon_annonce.store(n, Relaxed);
        }
        Ok(Flux(flux))
    }

    fn create_input_stream(
        &self,
        _: &cpal::Device,
        _: AudioConfig,
        _: Box<dyn FnMut(&[f32]) + Send>,
        _: Box<dyn FnMut(Error) + Send>,
    ) -> Result<Flux> {
        Err(erreur("entrée", "non utilisée"))
    }
}
