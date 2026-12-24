//! Le moteur de son de Zik byMdS : un processus à part, piloté par la page de la fenêtre.
//! Une ligne JSON par message, sur l'entrée et la sortie standard.

mod graphe;
mod materiel;
#[cfg_attr(not(windows), allow(dead_code))]
mod notes;
mod peloton;
mod processeurs;
mod vst;

pub use vst::sonder;

use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant};

use base64::Engine as _;
use serde_json::{json, Value};
use web_audio_api::context::{AudioContext, AudioContextLatencyCategory, AudioContextOptions, BaseAudioContext, OfflineAudioContext};

use graphe::{Contexte, Graphe, Retour};

/// Préfixe des messages du moteur : le reste de sa sortie (journaux) est ignoré.
pub const PREFIXE: &str = "@@zik ";

fn dire(v: Value) {
    let mut s = std::io::stdout().lock();
    let _ = writeln!(s, "{PREFIXE}{v}");
    let _ = s.flush();
}

fn ouvrir(sortie: &str) -> Result<AudioContext, String> {
    AudioContext::try_new(AudioContextOptions { latency_hint: AudioContextLatencyCategory::Interactive, sink_id: sortie.into(), ..Default::default() })
        .map_err(|e| e.to_string())
}

/// Ce qui réveille la boucle.
enum Evenement {
    Ligne(String),
    Midi(String, Vec<u8>),
    Fin,
    /// résultat de la recherche des VST (faite à côté)
    #[cfg(windows)]
    Liste(Vec<(std::path::PathBuf, Value)>, Vec<String>),
}

/// Où envoyer directement les notes d'un clavier. La page décide ; le moteur en garde une copie.
struct Route {
    clavier: String,
    synthe: u32,
    canaux: Vec<u8>,
    pads: Vec<String>,
}

fn routes(v: &Value) -> Vec<Route> {
    let textes = |v: &Value| v.as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect();
    v.as_array().into_iter().flatten().map(|r| Route {
        clavier: r["id"].as_str().unwrap_or("").into(),
        synthe: r["noeud"].as_u64().unwrap_or(0) as u32,
        canaux: r["canaux"].as_array().into_iter().flatten().filter_map(|c| c.as_u64().map(|c| c as u8)).collect(),
        pads: textes(&r["pads"]),
    }).collect()
}

/// Retard du suréchantillonnage de la saturation, en échantillons (la page aligne les pistes dessus).
fn retard_saturation() -> usize {
    let mut f = zik_calcul::forme::Forme::nouvelle();
    f.courbe(&mut vec![-1.0, 0.0, 1.0]);
    f.surechantillonner(true);
    let mut entree = vec![0.0f32; 1024];
    entree[100] = 0.5;
    let mut sortie = vec![0.0f32; 1024];
    f.traiter(0, &entree, &mut sortie);
    let pic = (0..1024).max_by(|&a, &b| sortie[a].abs().total_cmp(&sortie[b].abs())).unwrap_or(100);
    pic.saturating_sub(100)
}

/// Boucle du moteur. Se termine quand l'entrée standard se ferme.
pub fn lancer() {
    materiel::journal();
    let (lignes, entree) = channel::<Evenement>();
    let mut midi = materiel::Claviers::nouveaux(lignes.clone());
    let mut vst = vst::Hote::nouveau(lignes.clone());
    let (mut vie, mut avance, mut temps) = (Instant::now(), Instant::now(), 0.0);
    std::thread::spawn(move || {
        for l in std::io::stdin().lock().lines() {
            let Ok(l) = l else { break };
            if lignes.send(Evenement::Ligne(l)).is_err() {
                break;
            }
        }
        let _ = lignes.send(Evenement::Fin);
    });
    let (retour, retours) = channel::<Retour>();
    let mut table: Vec<Route> = Vec::new();
    let mut graphe: Option<Graphe> = None;
    let mut sons = HashMap::new();
    let mut sortie = materiel::Sortie::default();
    let (mut horloge, mut scope, mut veille) = (Instant::now(), Instant::now(), Instant::now() - Duration::from_secs(2));
    let mut tampon = vec![0.0f32; 2048];
    let mut erreurs = 0;
    // numéro du contexte : la page ignore ce qui vient d'un contexte qu'elle a remplacé
    let mut numero = 0;
    loop {
        match entree.recv_timeout(Duration::from_millis(4)) {
            Ok(Evenement::Fin) => break,
            #[cfg(windows)]
            Ok(Evenement::Liste(trouves, refuses)) => vst.liste_prete(trouves, refuses),
            Ok(Evenement::Midi(clavier, d)) => {
                let mut joue = None;
                if let (Some(g), [statut, note, force]) = (graphe.as_mut(), d.as_slice()) {
                    let canal = statut & 0x0f;
                    let pad = format!("{canal}:{note}");
                    let route = table.iter().find(|r| r.clavier == clavier && !r.canaux.contains(&canal) && !r.pads.contains(&pad));
                    if statut & 0xf0 == 0x90 && *force > 0 {
                        joue = route.filter(|r| g.jouer(r.synthe, *note, *force)).map(|r| r.synthe);
                    }
                }
                dire(json!({ "t": "midi", "id": clavier, "d": d, "joue": joue }));
            }
            Ok(Evenement::Ligne(ligne)) => {
                let Ok(m) = serde_json::from_str::<Value>(&ligne) else { continue };
                match m["t"].as_str().unwrap_or("") {
                    // nouveau contexte : en direct (sur la carte son) ou hors ligne
                    "contexte" => {
                        table.clear();
                        numero = m["n"].as_u64().unwrap_or(0);
                        if let Some(g) = graphe.take() {
                            sons = g.sons();
                        }
                        let ctx = if let Some(longueur) = m["longueur"].as_u64() {
                            let sr = m["frequence"].as_f64().unwrap_or(44100.0) as f32;
                            Ok(Contexte::HorsLigne(Some(OfflineAudioContext::new(2, longueur as usize, sr))))
                        } else {
                            ouvrir("").map(Contexte::Direct)
                        };
                        // les VST doivent tourner à la fréquence du graphe
                        if let Ok(c) = &ctx {
                            vst.frequence(match c {
                                Contexte::Direct(c) => c.sample_rate() as f64,
                                Contexte::HorsLigne(_) => m["frequence"].as_f64().unwrap_or(44100.0),
                            });
                        }
                        match ctx.and_then(|c| Graphe::nouveau(c, std::mem::take(&mut sons), retour.clone())) {
                            Ok(g) => {
                                if let Contexte::Direct(c) = &g.ctx {
                                    sortie.suivre();
                                    dire(json!({ "t": "pret", "frequence": c.sample_rate(), "attente": c.base_latency(), "sortie": sortie.nom(), "retard": retard_saturation(), "n": numero }));
                                } else {
                                    dire(json!({ "t": "pret", "retard": retard_saturation(), "n": numero }));
                                }
                                graphe = Some(g);
                            }
                            Err(e) => dire(json!({ "t": "panne", "message": e })),
                        }
                    }
                    "son" => {
                        let Some(g) = graphe.as_mut() else { continue };
                        for op in m["ops"].as_array().into_iter().flatten() {
                            if let Some(op) = op.as_array() {
                                if let Err(e) = g.operation(op) {
                                    erreurs += 1;
                                    if erreurs < 20 {
                                        dire(json!({ "t": "erreur", "message": e }));
                                    }
                                }
                            }
                        }
                    }
                    "rendre" => {
                        if let Some(g) = graphe.as_mut() {
                            // un long export avec des VST n'est pas un moteur figé (10 min au plus)
                            let (fini, attente) = channel::<()>();
                            std::thread::spawn(move || {
                                for _ in 0..120 {
                                    if attente.recv_timeout(Duration::from_secs(5)) != Err(RecvTimeoutError::Timeout) {
                                        break;
                                    }
                                    dire(json!({ "t": "vie" }));
                                }
                            });
                            let _fini = fini;
                            match g.rendre() {
                                Ok(v) => dire(v),
                                Err(e) => dire(json!({ "t": "panne", "message": e })),
                            }
                        }
                    }
                    "midi" => midi.demarrer(),
                    "vst" | "vst_liste" | "vst_fenetre" | "vst_etat" | "tempo" => vst.ordre(&m),
                    // pour l'essai automatique : un moteur qui meurt ou se fige
                    "essai_plantage" => std::process::abort(),
                    "essai_gel" => std::thread::sleep(Duration::from_secs(600)),
                    "routes" => table = routes(&m["routes"]),
                    "fermer" => {
                        if let Some(g) = graphe.take() {
                            sons = g.sons();
                        }
                    }
                    "essai" => dire(json!({ "t": "echo", "n": m["n"] })),
                    _ => {}
                }
            }
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {}
        }
        midi.surveiller();
        vst.tourner();
        // signe de vie : sans lui, la fenêtre considère le moteur figé et le relance
        if vie.elapsed() >= Duration::from_secs(1) {
            vie = Instant::now();
            match vst::RATES.swap(0, std::sync::atomic::Ordering::Relaxed) {
                0 => dire(json!({ "t": "vie" })),
                n => dire(json!({ "t": "vie", "rates": n })),
            }
            // le fil du son n'avance plus alors que des VST sont chargés : l'un d'eux est bloqué
            if let Some(Graphe { ctx: Contexte::Direct(c), .. }) = &graphe {
                let t = c.current_time();
                if t != temps || !vst.occupe() {
                    temps = t;
                    avance = Instant::now();
                } else if avance.elapsed() >= Duration::from_secs(8) {
                    std::process::abort();
                }
            }
        }
        let Some(g) = graphe.as_mut() else { continue };
        let mut finis = Vec::new();
        let mut cretes = Vec::new();
        for r in retours.try_iter() {
            match r {
                Retour::Fin(id) => finis.push(id),
                Retour::Niveaux(n) => dire(json!({ "t": "vu", "l": n.l, "r": n.r, "peak": n.peak, "gr": n.gr, "n": numero })),
                Retour::Crete(piste, v) => cretes.push((piste, v)),
            }
        }
        if !cretes.is_empty() {
            // un seul message pour toutes les pistes
            let v: serde_json::Map<String, Value> = cretes.into_iter().map(|(p, v)| (p, json!(v))).collect();
            dire(json!({ "t": "cretes", "v": v, "n": numero }));
        }
        if !finis.is_empty() {
            dire(json!({ "t": "fin", "ids": finis, "n": numero }));
        }
        if let Contexte::Direct(c) = &g.ctx {
            if horloge.elapsed() >= Duration::from_millis(15) {
                horloge = Instant::now();
                dire(json!({ "t": "h", "s": c.current_time(), "l": c.output_latency(), "n": numero }));
            }
            // la sortie de Windows a changé (casque branché, enceinte éteinte) : on la suit
            if veille.elapsed() >= Duration::from_secs(1) {
                veille = Instant::now();
                match sortie.changement() {
                    Some(true) => match materiel::suivre_sortie(c, &sortie) {
                        Ok(()) => dire(json!({ "t": "sortie", "nom": sortie.nom() })),
                        Err(e) => dire(json!({ "t": "perdu", "message": e })),
                    },
                    Some(false) | None => {}
                }
            }
        }
        if scope.elapsed() >= Duration::from_millis(33) {
            scope = Instant::now();
            if g.analyse(&mut tampon) && tampon.iter().any(|x| x.abs() > 1e-4) {
                let octets: Vec<u8> = tampon.iter().flat_map(|x| ((x.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()).collect();
                dire(json!({ "t": "onde", "d": base64::engine::general_purpose::STANDARD.encode(octets) }));
            }
        }
    }
}
