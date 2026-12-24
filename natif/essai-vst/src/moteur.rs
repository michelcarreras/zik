// Le moteur : processus enfant qui charge le plugin sur son fil principal, ouvre le son,
// le MIDI et la fenêtre du plugin, et fait tourner la boucle de messages de Windows.
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering::Relaxed;
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex, TryLockError};
use std::time::{Duration, Instant};

use vst3_host::midi::{note_to_name, MidiChannel, MidiEvent};
use vst3_host::midi_input::{self, MidiInputConnection};
use vst3_host::{AudioBuffers, AudioHandle, MidiSink, Plugin, PluginWindow, Vst3Host};

use windows_sys::Win32::Media::timeBeginPeriod;
use windows_sys::Win32::System::Ole::OleInitialize;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

use crate::audio::{Mesures, Sortie};
use crate::proto::{Commande, Etat, Evenement, Infos, PREFIXE};
use crate::{journal, option, win};

/// Positions physiques des touches (rangée du milieu : blanches, rangée du dessus : noires)
/// et demi-tons correspondants.
const TOUCHES: [(u32, u8); 18] = [
    (0x1E, 0), (0x11, 1), (0x1F, 2), (0x12, 3), (0x20, 4), (0x21, 5), (0x14, 6), (0x22, 7),
    (0x15, 8), (0x23, 9), (0x16, 10), (0x24, 11), (0x25, 12), (0x18, 13), (0x26, 14),
    (0x19, 15), (0x27, 16), (0x28, 17),
];
const OCTAVE_BAS: u32 = 0x2C;
const OCTAVE_HAUT: u32 = 0x2D;
const ACCORD: [u8; 3] = [60, 64, 67];

fn dire(e: &Evenement) {
    let mut s = std::io::stdout().lock();
    let _ = writeln!(s, "{PREFIXE}{}", serde_json::to_string(e).unwrap_or_default());
    let _ = s.flush();
}

fn noter(m: &str) {
    journal::noter("moteur", m);
}

fn on(note: u8) -> MidiEvent {
    MidiEvent::NoteOn { channel: MidiChannel::Ch1, note, velocity: 100 }
}
fn off(note: u8) -> MidiEvent {
    MidiEvent::NoteOff { channel: MidiChannel::Ch1, note, velocity: 0 }
}

fn pomper() {
    unsafe {
        let mut m: MSG = std::mem::zeroed();
        while PeekMessageW(&mut m, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
            TranslateMessage(&m);
            DispatchMessageW(&m);
        }
    }
}

fn patienter(ms: u32) {
    unsafe { MsgWaitForMultipleObjects(0, std::ptr::null(), 0, ms, QS_ALLINPUT) };
}

fn lire_commandes() -> Receiver<Commande> {
    let (envoi, reception) = channel();
    std::thread::spawn(move || {
        for ligne in std::io::stdin().lock().lines() {
            let Ok(ligne) = ligne else { break };
            if let Ok(c) = serde_json::from_str(&ligne) {
                if envoi.send(c).is_err() {
                    break;
                }
            }
        }
        // Entrée fermée : la fenêtre de commande n'est plus là.
        let _ = envoi.send(Commande::Quitter);
        std::thread::sleep(Duration::from_secs(5));
        journal::noter("moteur", "arrêt forcé : le plugin ne rendait pas la main");
        std::process::exit(3);
    });
    reception
}

/// Rend un accord hors ligne, l'écrit en WAV et vérifie qu'il est exploitable.
fn rendre(plugin: &mut Plugin, frequence: f64, wav: &Path) -> Result<String, String> {
    let bloc = 512;
    let total = (frequence * 2.0) as usize;
    let fin_notes = (frequence * 1.5) as usize;
    let texte = |e: vst3_host::Error| e.to_string();
    plugin.start_processing().map_err(texte)?;
    for n in ACCORD {
        plugin.send_midi_event(on(n)).map_err(texte)?;
    }
    let mut pistes = vec![Vec::with_capacity(total); 2];
    let mut relache = false;
    let mut fait = 0;
    while fait < total {
        if !relache && fait >= fin_notes {
            for n in ACCORD {
                plugin.send_midi_event(off(n)).map_err(texte)?;
            }
            relache = true;
        }
        let trames = bloc.min(total - fait);
        let mut t = AudioBuffers::new(0, 2, trames, frequence);
        plugin.process_audio(&mut t).map_err(texte)?;
        for (piste, sortie) in pistes.iter_mut().zip(&t.outputs) {
            piste.extend_from_slice(&sortie[..trames]);
        }
        fait += trames;
        pomper();
    }
    let _ = plugin.midi_panic();
    plugin.stop_processing().map_err(texte)?;
    vst3_host::audio::write_wav(wav, &pistes, frequence as u32).map_err(texte)?;

    let tous = || pistes.iter().flatten().copied();
    let invalides = tous().filter(|v| !v.is_finite()).count();
    let pic = tous().filter(|v| v.is_finite()).fold(0.0f32, |a, v| a.max(v.abs()));
    let satures = tous().filter(|v| v.abs() >= 0.999).count();
    let n = tous().count().max(1);
    let efficace = (tous().filter(|v| v.is_finite()).map(|v| (v as f64).powi(2)).sum::<f64>() / n as f64).sqrt();
    let detail = format!(
        "{n} échantillons à {frequence} Hz, crête {pic:.4}, efficace {efficace:.4}, saturés {satures}, invalides {invalides}"
    );
    if invalides > 0 || pic < 1e-4 || satures * 1000 > n {
        Err(format!("son inexploitable : {detail}"))
    } else {
        Ok(detail)
    }
}

/// Une note tenue : d'où elle vient et comment la relâcher.
struct Clavier {
    actif: bool,
    octave: i32,
    tenues: [Option<u8>; TOUCHES.len()],
    octaves_avant: [bool; 2],
}

struct Moteur {
    plugin: Arc<Mutex<Plugin>>,
    audio: Option<AudioHandle>,
    fenetre: PluginWindow,
    fenetre_ouverte: bool,
    mesures: Arc<Mesures>,
    /// Dernière note, partagée avec le fil MIDI : (nombre, note, source).
    derniere: Arc<Mutex<(u64, String, &'static str)>>,
    midi: Option<MidiInputConnection>,
    clavier: Clavier,
    accord_fin: Option<Instant>,
    parent: u32,
}

impl Moteur {
    fn jouer(&self, e: MidiEvent) {
        if let Some(a) = &self.audio {
            a.send_midi(e);
        }
    }

    fn noter_note(&self, note: u8, source: &'static str) {
        if let Ok(mut d) = self.derniere.lock() {
            d.0 += 1;
            d.1 = note_to_name(note);
            d.2 = source;
        }
    }

    fn relacher_tout(&mut self) {
        for i in 0..TOUCHES.len() {
            if let Some(n) = self.clavier.tenues[i].take() {
                self.jouer(off(n));
            }
        }
    }

    fn lire_clavier(&mut self) {
        let devant = win::processus_au_premier_plan();
        let ecoute = self.clavier.actif
            && (devant == self.parent || devant == std::process::id())
            && !win::ctrl_ou_alt();
        if !ecoute {
            self.relacher_tout();
            return;
        }
        for (i, position) in [OCTAVE_BAS, OCTAVE_HAUT].into_iter().enumerate() {
            let bas = win::touche_enfoncee(position);
            if bas && !self.clavier.octaves_avant[i] {
                self.clavier.octave = (self.clavier.octave + if i == 0 { -1 } else { 1 }).clamp(-3, 3);
            }
            self.clavier.octaves_avant[i] = bas;
        }
        for (i, (position, demi)) in TOUCHES.into_iter().enumerate() {
            let bas = win::touche_enfoncee(position);
            match (bas, self.clavier.tenues[i]) {
                (true, None) => {
                    let note = (60 + self.clavier.octave * 12 + demi as i32).clamp(0, 127) as u8;
                    self.clavier.tenues[i] = Some(note);
                    self.jouer(on(note));
                    self.noter_note(note, "ordinateur");
                }
                (false, Some(n)) => {
                    self.clavier.tenues[i] = None;
                    self.jouer(off(n));
                }
                _ => {}
            }
        }
    }

    fn brancher_midi(&mut self, port: Option<String>) {
        self.midi = None;
        let Some(nom) = port else { return };
        noter(&format!("MIDI : ouverture de « {nom} »"));
        let ports = midi_input::list_midi_input_ports().unwrap_or_default();
        let Some(p) = ports.iter().find(|p| p.name() == nom) else {
            dire(&Evenement::Erreur { message: format!("Entrée MIDI introuvable : {nom}") });
            return;
        };
        let puits: Option<MidiSink> = self.audio.as_ref().map(|a| a.midi_sink());
        let derniere = self.derniere.clone();
        let r = midi_input::connect(p, move |e| {
            if let MidiEvent::NoteOn { note, velocity, .. } = e {
                if velocity > 0 {
                    if let Ok(mut d) = derniere.lock() {
                        d.0 += 1;
                        d.1 = note_to_name(note);
                        d.2 = "MIDI";
                    }
                }
            }
            if let Some(s) = &puits {
                s.send_live_midi(e);
            }
        });
        match r {
            Ok(c) => {
                self.midi = Some(c);
                noter("MIDI : ouvert");
            }
            Err(e) => {
                noter(&format!("MIDI : ÉCHEC : {e}"));
                dire(&Evenement::Erreur { message: format!("Entrée MIDI : {e}") });
            }
        }
    }

    fn montrer_fenetre(&mut self, devant: bool) {
        if !self.fenetre_ouverte {
            noter("fenêtre du plugin : ouverture");
            if let Err(e) = self.fenetre.open() {
                noter(&format!("fenêtre du plugin : ÉCHEC : {e}"));
                dire(&Evenement::Fenetre { ok: false, detail: e.to_string(), zone: None });
                return;
            }
            self.fenetre_ouverte = true;
        }
        pomper();
        let h = win::fenetre_plugin();
        if let Some(h) = h {
            win::mettre_devant(h, devant);
        }
        pomper();
        let zone = h.and_then(win::zone_interieure);
        let detail = match zone {
            Some([x, y, l, h]) => format!("{l} x {h} en {x},{y}"),
            None => "fenêtre introuvable".into(),
        };
        noter(&format!("fenêtre du plugin : ouverte, {detail}"));
        dire(&Evenement::Fenetre { ok: zone.is_some(), detail, zone });
    }

    fn etat(&self) -> Etat {
        let (notes, derniere_note, source) = self
            .derniere
            .lock()
            .map(|d| (d.0, d.1.clone(), d.2.to_string()))
            .unwrap_or_default();
        let (trames_min, trames_max) = self.mesures.trames();
        let (charge, duree_max_ms) = self.mesures.charge();
        Etat {
            pic: self.mesures.prendre_pic(),
            appels: self.mesures.appels.load(Relaxed),
            trames_min,
            trames_max,
            charge,
            duree_max_ms,
            depassements: self.mesures.depassements.load(Relaxed),
            xruns: self.mesures.xruns.load(Relaxed),
            notes,
            derniere_note,
            source,
            fenetre_ouverte: self.fenetre_ouverte,
        }
    }

    /// Entretien périodique demandé par la bibliothèque.
    fn entretenir(&mut self) {
        if self.fenetre_ouverte {
            if let Err(e) = self.fenetre.service_platform_events() {
                noter(&format!("fenêtre du plugin : {e}"));
            }
            if self.fenetre.closed_by_user() {
                self.fenetre.close();
                self.fenetre_ouverte = false;
                noter("fenêtre du plugin : fermée par l'utilisateur");
            }
        }
        // Sans attendre : si le fil du son tient le plugin, on repassera.
        let verrou = match self.plugin.try_lock() {
            Ok(p) => Some(p),
            Err(TryLockError::Poisoned(p)) => Some(p.into_inner()),
            Err(TryLockError::WouldBlock) => None,
        };
        if let Some(mut p) = verrou {
            if let Ok(f) = p.service_host_requests() {
                if !f.is_empty() {
                    noter(&format!("le plugin demande une mise à jour (drapeaux {})", f.bits()));
                }
            }
        }
        if let Some(a) = &self.audio {
            a.drain_parameter_changes();
            a.drain_output_midi();
        }
    }
}

struct Demande {
    chemin: PathBuf,
    sortie: Option<String>,
    tampon: Option<u32>,
    rendu: Option<PathBuf>,
}

fn charger(d: &Demande, frequence: f64) -> Result<Plugin, String> {
    let mut hote = Vst3Host::builder()
        .sample_rate(frequence)
        .block_size(d.tampon.unwrap_or(512) as usize)
        .output_channels(2)
        .build()
        .map_err(|e| e.to_string())?;
    hote.load_plugin(&d.chemin).map_err(|e| e.to_string())
}

fn demarrer(d: &Demande, parent: u32) -> Result<Moteur, String> {
    let mesures = Arc::new(Mesures::default());
    let sortie = Sortie { nom: d.sortie.clone(), tampon: d.tampon, mesures: mesures.clone() };
    let reglage = sortie.reglage();
    match &reglage {
        Some((n, f, c)) => noter(&format!("sortie son : « {n} », {f} Hz, {c} canaux")),
        None => noter("sortie son : aucune"),
    }
    let frequence = reglage.as_ref().map_or(48000.0, |r| r.1 as f64);

    noter(&format!("chargement : tentative de {}", d.chemin.display()));
    let mut plugin = charger(d, frequence)?;
    let i = plugin.info().clone();
    let latence_plugin = plugin.latency_samples();
    noter(&format!(
        "chargement : OK, « {} » de {}, version {}, latence interne {latence_plugin} échantillons, fenêtre : {}",
        i.name, i.vendor, i.version, if i.has_gui { "oui" } else { "non" }
    ));

    if let Some(wav) = &d.rendu {
        // Laisse au plugin le temps de finir sa préparation.
        let fin = Instant::now() + Duration::from_millis(500);
        while Instant::now() < fin {
            patienter(20);
            pomper();
        }
        noter("rendu hors ligne : tentative");
        let (ok, detail) = match rendre(&mut plugin, frequence, wav) {
            Ok(d) => (true, d),
            Err(e) => (false, e),
        };
        noter(&format!("rendu hors ligne : {} {detail}", if ok { "OK" } else { "ÉCHEC" }));
        dire(&Evenement::Rendu { ok, detail });
    }

    let mut infos = Infos {
        nom: i.name.clone(),
        editeur: i.vendor,
        version: i.version,
        sortie: reglage.as_ref().map(|r| r.0.clone()).unwrap_or_default(),
        frequence: frequence as u32,
        canaux: reglage.as_ref().map_or(0, |r| r.2),
        tampon_demande: d.tampon,
        tampon_annonce: None,
        latence_plugin,
        son_actif: false,
    };

    // La bibliothèque consomme le plugin : en cas d'échec de la sortie, on le recharge.
    let mut audio = None;
    let mut reste = Some(plugin);
    if reglage.is_some() {
        noter("son : ouverture du flux");
        let lancement = vst3_host::play_with_backend(
            &sortie,
            reste.take().unwrap(),
            vst3_host::AudioConfig {
                sample_rate: frequence,
                block_size: d.tampon.unwrap_or(512) as usize,
                output_channels: 2,
                input_channels: 0,
                ..Default::default()
            },
        );
        match lancement {
            Ok(a) => {
                infos.son_actif = true;
                let n = mesures.tampon_annonce.load(Relaxed);
                infos.tampon_annonce = (n > 0).then_some(n);
                noter(&format!("son : OK, tampon demandé {:?}, annoncé {:?} trames", d.tampon, infos.tampon_annonce));
                audio = Some(a);
            }
            Err(e) => {
                noter(&format!("son : ÉCHEC : {e}"));
                dire(&Evenement::Erreur { message: format!("Sortie son : {e}") });
                reste = Some(charger(d, frequence)?);
            }
        }
    }
    let plugin = match &audio {
        Some(a) => a.plugin(),
        None => Arc::new(Mutex::new(reste.ok_or("plugin perdu")?)),
    };
    let lien = plugin.lock().ok().and_then(|p| p.control_link());
    let fenetre = PluginWindow::with_link(plugin.clone(), lien.map(|l| (l, i.name)));
    log::set_max_level(log::LevelFilter::Warn);
    dire(&Evenement::Charge { infos });

    Ok(Moteur {
        plugin,
        audio,
        fenetre,
        fenetre_ouverte: false,
        mesures,
        derniere: Arc::default(),
        midi: None,
        clavier: Clavier { actif: true, octave: 0, tenues: [None; TOUCHES.len()], octaves_avant: [false; 2] },
        accord_fin: None,
        parent,
    })
}

pub fn lancer(args: &[String]) -> i32 {
    journal::rejoindre();
    journal::brancher_log();
    win::noter_les_plantages();
    let Some(chemin) = args.first() else { return 2 };
    let demande = Demande {
        chemin: PathBuf::from(chemin),
        sortie: option(args, "--sortie-son"),
        tampon: option(args, "--tampon").and_then(|t| t.parse().ok()),
        rendu: option(args, "--rendu").map(PathBuf::from),
    };
    let parent = option(args, "--parent").and_then(|p| p.parse().ok()).unwrap_or(0);

    win::dpi_par_ecran();
    let ole = unsafe { OleInitialize(std::ptr::null()) };
    noter(&format!("démarrage du moteur (OleInitialize 0x{ole:08X})"));
    unsafe { timeBeginPeriod(1) };
    let commandes = lire_commandes();

    let mut m = match demarrer(&demande, parent) {
        Ok(m) => m,
        Err(e) => {
            noter(&format!("chargement : ÉCHEC : {e}"));
            dire(&Evenement::Erreur { message: journal::masquer(&e) });
            return 2;
        }
    };
    m.brancher_midi(option(args, "--midi"));

    let (mut entretien, mut envoi, mut bilan) = (Instant::now(), Instant::now(), Instant::now());
    let mut duree_max_notee = 0.0f32;
    'boucle: loop {
        patienter(4);
        pomper();
        while let Ok(c) = commandes.try_recv() {
            match c {
                Commande::Fenetre { devant } => m.montrer_fenetre(devant),
                Commande::Accord => {
                    for n in ACCORD {
                        m.jouer(on(n));
                    }
                    m.noter_note(ACCORD[0], "accord d'essai");
                    m.accord_fin = Some(Instant::now() + Duration::from_millis(1500));
                }
                Commande::Silence => {
                    m.relacher_tout();
                    m.accord_fin = None;
                    if let Some(a) = &m.audio {
                        a.midi_panic();
                    }
                }
                Commande::Midi { port } => m.brancher_midi(port),
                Commande::Clavier { actif } => m.clavier.actif = actif,
                Commande::Planter => {
                    noter("plantage provoqué : violation d'accès volontaire");
                    win::planter();
                }
                Commande::Quitter => break 'boucle,
            }
        }
        m.lire_clavier();
        if m.accord_fin.is_some_and(|t| Instant::now() >= t) {
            m.accord_fin = None;
            for n in ACCORD {
                m.jouer(off(n));
            }
        }
        if entretien.elapsed() >= Duration::from_millis(15) {
            entretien = Instant::now();
            m.entretenir();
        }
        if envoi.elapsed() >= Duration::from_millis(80) {
            envoi = Instant::now();
            dire(&Evenement::Etat { etat: m.etat() });
        }
        if bilan.elapsed() >= Duration::from_secs(5) {
            bilan = Instant::now();
            let (charge, max) = m.mesures.charge();
            if max > duree_max_notee {
                duree_max_notee = max;
                let (a, b) = m.mesures.trames();
                noter(&format!(
                    "traitement : durée max {max:.2} ms, charge {:.1} %, blocs de {a} à {b} trames, dépassements {}, décrochages signalés {}",
                    charge * 100.0,
                    m.mesures.depassements.load(Relaxed),
                    m.mesures.xruns.load(Relaxed)
                ));
            }
        }
    }

    let (charge, max) = m.mesures.charge();
    let (a, b) = m.mesures.trames();
    noter(&format!(
        "fermeture : tentative (durée max {max:.2} ms, charge {:.1} %, blocs de {a} à {b} trames, dépassements {}, décrochages signalés {})",
        charge * 100.0,
        m.mesures.depassements.load(Relaxed),
        m.mesures.xruns.load(Relaxed)
    ));
    m.midi = None;
    m.relacher_tout();
    if m.fenetre_ouverte {
        m.fenetre.close();
        noter("fermeture : fenêtre fermée");
    }
    pomper();
    drop(m);
    noter("fermeture : plugin et son libérés");
    0
}
