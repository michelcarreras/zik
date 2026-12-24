// Dialogue entre la fenêtre de commande et le moteur : une ligne JSON par message.
use serde::{Deserialize, Serialize};

/// Préfixe des lignes du moteur : un plugin peut lui aussi écrire sur la sortie standard.
pub const PREFIXE: &str = "@@zik ";

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(tag = "c")]
pub enum Commande {
    Fenetre { devant: bool },
    Accord,
    Silence,
    Midi { port: Option<String> },
    Clavier { actif: bool },
    Planter,
    Quitter,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
pub struct Infos {
    pub nom: String,
    pub editeur: String,
    pub version: String,
    pub sortie: String,
    pub frequence: u32,
    pub canaux: u16,
    pub tampon_demande: Option<u32>,
    pub tampon_annonce: Option<u32>,
    pub latence_plugin: u32,
    pub son_actif: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
pub struct Etat {
    /// Crête de sortie depuis le message précédent.
    pub pic: f32,
    pub appels: u64,
    pub trames_min: u32,
    pub trames_max: u32,
    pub charge: f32,
    pub duree_max_ms: f32,
    pub depassements: u64,
    pub xruns: u64,
    pub notes: u64,
    pub derniere_note: String,
    pub source: String,
    pub fenetre_ouverte: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(tag = "e")]
pub enum Evenement {
    Charge { infos: Infos },
    Rendu { ok: bool, detail: String },
    Fenetre { ok: bool, detail: String, zone: Option<[i32; 4]> },
    Etat { etat: Etat },
    Erreur { message: String },
}
