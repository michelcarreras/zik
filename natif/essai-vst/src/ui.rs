// La fenêtre de commande. Elle ne charge jamais de plugin : tout passe par le moteur.
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use eframe::egui;

use crate::liaison::{Liaison, Message, Reglages};
use crate::proto::{Commande, Etat, Evenement, Infos};
use crate::{audio, journal, option, win};

const QUESTIONS: [&str; 3] = [
    "Tu entends le son",
    "La fenêtre du plugin s'affiche et réagit bien",
    "Le son suit les touches sans retard gênant",
];
const REPONSES: [&str; 3] = ["Pas essayé", "Oui", "Non"];
const TAMPONS: [u32; 5] = [128, 256, 480, 512, 1024];

fn dossiers_standard() -> Vec<PathBuf> {
    let mut v = vst3_host::discovery::scan_standard_paths();
    if let Some(l) = std::env::var_os("LOCALAPPDATA") {
        v.push(PathBuf::from(l).join(r"Programs\Common\VST3"));
    }
    v
}

/// Simple liste de fichiers : rien n'est chargé.
fn chercher(dossiers: &[PathBuf]) -> Vec<PathBuf> {
    vst3_host::discovery::scan_directories(dossiers).unwrap_or_default()
}

fn midi_disponibles() -> Vec<String> {
    vst3_host::midi_input::list_midi_input_ports()
        .map(|p| p.iter().map(|p| p.name().to_string()).collect())
        .unwrap_or_default()
}

fn nom_court(p: &std::path::Path) -> String {
    p.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

struct Capture {
    png: PathBuf,
    a: Instant,
    faite: bool,
}

struct App {
    job: Option<win::Job>,
    plugins: Vec<PathBuf>,
    choisi: Option<PathBuf>,
    sorties: Vec<String>,
    midis: Vec<String>,
    reglages: Reglages,
    moteur: Option<Liaison>,
    charge: Option<PathBuf>,
    infos: Option<Infos>,
    etat: Etat,
    niveau: f32,
    message: String,
    plantage: Option<String>,
    clavier: bool,
    clavier_envoye: bool,
    saisie: bool,
    reponses: [usize; 3],
    commentaire: String,
    historique: Vec<String>,
    capture: Option<Capture>,
}

impl App {
    fn nouvelle(args: &[String]) -> App {
        let plugins = chercher(&dossiers_standard());
        let midis = midi_disponibles();
        let sorties = audio::sorties();
        journal::noter("commande", &format!("sorties son : {sorties:?}, par défaut : {:?}", audio::sortie_par_defaut()));
        journal::noter("commande", &format!("entrées MIDI : {midis:?}"));
        journal::noter("commande", &format!("{} fichiers .vst3 dans les dossiers standard", plugins.len()));
        let mut app = App {
            job: win::Job::nouveau(),
            choisi: plugins.first().cloned(),
            plugins,
            sorties,
            reglages: Reglages { midi: midis.first().cloned(), ..Default::default() },
            midis,
            moteur: None,
            charge: None,
            infos: None,
            etat: Etat::default(),
            niveau: 0.0,
            message: String::new(),
            plantage: None,
            clavier: true,
            clavier_envoye: true,
            saisie: false,
            reponses: [0; 3],
            commentaire: String::new(),
            historique: Vec::new(),
            capture: option(args, "--capture").map(|p| Capture {
                png: p.into(),
                a: Instant::now() + Duration::from_secs(12),
                faite: false,
            }),
        };
        if let Some(p) = option(args, "--charger") {
            app.choisi = Some(p.into());
        }
        app
    }

    fn charger(&mut self, ctx: &egui::Context) {
        let Some(chemin) = self.choisi.clone() else { return };
        self.moteur = None;
        self.infos = None;
        self.plantage = None;
        self.etat = Etat::default();
        self.clavier_envoye = true;
        let c = ctx.clone();
        match Liaison::lancer(self.job.as_ref(), &chemin, &self.reglages, Arc::new(move || c.request_repaint())) {
            Ok(l) => {
                self.moteur = Some(l);
                self.message = format!("Chargement de {}...", nom_court(&chemin));
                self.charge = Some(chemin);
            }
            Err(e) => self.message = e,
        }
    }

    fn envoyer(&mut self, c: Commande) {
        if let Some(m) = &mut self.moteur {
            m.envoyer(&c);
        }
    }

    fn recevoir(&mut self) {
        let messages = self.moteur.as_mut().map(|m| m.lire()).unwrap_or_default();
        for m in messages {
            match m {
                Message::Evenement(Evenement::Charge { infos }) => {
                    self.message = format!("{} est chargé.", infos.nom);
                    self.historique.push(format!(
                        "Chargé : {} {} ({}), sortie « {} » {} Hz, tampon demandé {}, annoncé {}, latence interne {}, son {}",
                        infos.nom, infos.version, infos.editeur, infos.sortie, infos.frequence,
                        infos.tampon_demande.map_or("automatique".into(), |t| t.to_string()),
                        infos.tampon_annonce.map_or("non communiqué".into(), |t| t.to_string()),
                        infos.latence_plugin,
                        if infos.son_actif { "actif" } else { "absent" }
                    ));
                    self.infos = Some(infos);
                    if self.capture.is_none() {
                        self.envoyer(Commande::Fenetre { devant: false });
                    }
                }
                Message::Evenement(Evenement::Etat { etat }) => {
                    self.niveau = etat.pic.max(self.niveau * 0.8);
                    self.etat = etat;
                }
                Message::Evenement(Evenement::Fenetre { ok, detail, .. }) => {
                    if !ok {
                        self.message = format!("Fenêtre du plugin : {detail}");
                        self.historique.push(self.message.clone());
                    }
                }
                Message::Evenement(Evenement::Erreur { message }) => {
                    self.historique.push(format!("Erreur : {message}"));
                    self.message = message;
                }
                Message::Evenement(Evenement::Rendu { .. }) => {}
                Message::Mort(code) => {
                    self.moteur = None;
                    self.infos = None;
                    self.etat = Etat::default();
                    self.niveau = 0.0;
                    if code == 0 {
                        self.message = "Plugin fermé.".into();
                    } else if code != 2 {
                        let t = format!(
                            "Le moteur du plugin s'est arrêté (code 0x{:08X}). La fenêtre de commande continue : tu peux relancer.",
                            code as u32
                        );
                        self.historique.push(t.clone());
                        self.plantage = Some(t);
                        self.message.clear();
                    }
                }
            }
        }
    }

    fn rapport(&self) -> String {
        let mut r = format!(
            "Rapport d'essai VST (zik-essai-vst {})\n{}\n{}\n\n",
            env!("CARGO_PKG_VERSION"),
            win::version_windows(),
            win::processeur()
        );
        for (q, rep) in QUESTIONS.iter().zip(self.reponses) {
            r += &format!("{q} : {}\n", REPONSES[rep]);
        }
        r += &format!("Commentaire : {}\n\n", self.commentaire.trim());
        r += &format!("Sorties son : {}\nEntrées MIDI : {}\n", self.sorties.join(" ; "), self.midis.join(" ; "));
        for l in &self.historique {
            r += l;
            r += "\n";
        }
        if let Some(c) = journal::chemin() {
            r += &format!("\nJournal : {}\n", c.display());
            let texte = std::fs::read(&c).map(|t| String::from_utf8_lossy(&t).into_owned()).unwrap_or_default();
            let lignes: Vec<&str> = texte.lines().collect();
            r += "Fin du journal :\n";
            r += &lignes[lignes.len().saturating_sub(80)..].join("\n");
        }
        journal::masquer(&r)
    }

    fn faire_capture(&mut self, ctx: &egui::Context) {
        let Some(c) = &mut self.capture else { return };
        ctx.request_repaint_after(Duration::from_millis(100));
        let Some(h) = win::fenetre_du_processus(std::process::id()) else { return };
        let reste = c.a.saturating_duration_since(Instant::now());
        if reste > Duration::from_secs(2) {
            return;
        }
        win::mettre_devant(h, true);
        if !reste.is_zero() || c.faite {
            return;
        }
        c.faite = true;
        let resultat = win::capturer_ecran().and_then(|i| {
            let image = win::zone_interieure(h).and_then(|z| i.decouper(z)).ok_or("zone introuvable")?;
            image.ecrire_png(&c.png)?;
            let (couleurs, dominante) = image.variete();
            journal::noter("commande", &format!("capture de la fenêtre de commande : {couleurs} couleurs, dominante {dominante:.2}"));
            (couleurs > 8).then_some(()).ok_or_else(|| "image unie".to_string())
        });
        let code = match resultat {
            Err(e) => {
                journal::noter("commande", &format!("capture : ÉCHEC : {e}"));
                1
            }
            Ok(()) if self.infos.is_none() => 3,
            Ok(()) => 0,
        };
        self.moteur = None;
        std::process::exit(code);
    }

    fn contenu(&mut self, ui: &mut egui::Ui) {
        let ctx = ui.ctx().clone();
        ui.heading("Essai VST");
        ui.add_space(4.0);

        ui.strong("Plugin");
        if self.plugins.is_empty() {
            ui.label("Aucun fichier .vst3 trouvé dans les dossiers habituels. Utilise « Choisir un fichier » ou « Choisir un dossier .vst3 ».");
        }
        let courant = self.choisi.as_deref().map(nom_court).unwrap_or_else(|| "(aucun)".into());
        egui::ComboBox::from_id_salt("plugin").width(360.0).selected_text(courant).show_ui(ui, |ui| {
            for p in &self.plugins {
                let actif = self.choisi.as_ref() == Some(p);
                if ui.selectable_label(actif, nom_court(p)).on_hover_text(p.display().to_string()).clicked() {
                    self.choisi = Some(p.clone());
                }
            }
        });
        ui.horizontal(|ui| {
            let depart = PathBuf::from(r"C:\Program Files\Common Files\VST3");
            let mut ajout = None;
            if ui.button("Choisir un fichier").clicked() {
                ajout = rfd::FileDialog::new().add_filter("Plugin VST3", &["vst3"]).set_directory(&depart).pick_file();
            }
            if ui.button("Choisir un dossier .vst3").clicked() {
                if let Some(d) = rfd::FileDialog::new().set_directory(&depart).pick_folder() {
                    if d.extension().is_some_and(|e| e.eq_ignore_ascii_case("vst3")) {
                        ajout = Some(d);
                    } else {
                        let trouves = chercher(std::slice::from_ref(&d));
                        if trouves.is_empty() {
                            self.message = "Aucun .vst3 dans ce dossier.".into();
                        }
                        ajout = trouves.first().cloned();
                        for t in trouves {
                            if !self.plugins.contains(&t) {
                                self.plugins.push(t);
                            }
                        }
                    }
                }
            }
            if let Some(a) = ajout {
                if !self.plugins.contains(&a) {
                    self.plugins.push(a.clone());
                }
                self.choisi = Some(a);
            }
        });

        ui.add_space(6.0);
        egui::Grid::new("reglages").num_columns(2).show(ui, |ui| {
            ui.label("Sortie son");
            let s = self.reglages.sortie.clone().unwrap_or_else(|| "Celle de Windows".into());
            egui::ComboBox::from_id_salt("sortie").width(300.0).selected_text(s).show_ui(ui, |ui| {
                ui.selectable_value(&mut self.reglages.sortie, None, "Celle de Windows");
                for n in &self.sorties {
                    ui.selectable_value(&mut self.reglages.sortie, Some(n.clone()), n);
                }
            });
            ui.end_row();
            ui.label("Tampon (trames)");
            let t = self.reglages.tampon.map_or("Automatique".to_string(), |t| t.to_string());
            egui::ComboBox::from_id_salt("tampon").selected_text(t).show_ui(ui, |ui| {
                ui.selectable_value(&mut self.reglages.tampon, None, "Automatique");
                for n in TAMPONS {
                    ui.selectable_value(&mut self.reglages.tampon, Some(n), n.to_string());
                }
            });
            ui.end_row();
            ui.label("Entrée MIDI");
            ui.horizontal(|ui| {
                let avant = self.reglages.midi.clone();
                let m = avant.clone().unwrap_or_else(|| "Aucune".into());
                egui::ComboBox::from_id_salt("midi").width(220.0).selected_text(m).show_ui(ui, |ui| {
                    ui.selectable_value(&mut self.reglages.midi, None, "Aucune");
                    for n in &self.midis {
                        ui.selectable_value(&mut self.reglages.midi, Some(n.clone()), n);
                    }
                });
                if ui.button("Actualiser").clicked() {
                    self.midis = midi_disponibles();
                    self.sorties = audio::sorties();
                }
                if self.reglages.midi != avant {
                    self.envoyer(Commande::Midi { port: self.reglages.midi.clone() });
                }
            });
            ui.end_row();
        });
        ui.small("La sortie son et le tampon prennent effet au prochain chargement.");

        ui.add_space(6.0);
        let ouvert = self.moteur.is_some();
        let pret = self.infos.is_some();
        ui.horizontal_wrapped(|ui| {
            if ui.add_enabled(self.choisi.is_some(), egui::Button::new("Charger")).clicked() {
                self.charger(&ctx);
            }
            if ui.add_enabled(ouvert, egui::Button::new("Fermer")).clicked() {
                if let Some(m) = &mut self.moteur {
                    m.fermer();
                }
            }
            if ui.add_enabled(pret, egui::Button::new("Afficher la fenêtre du plugin")).clicked() {
                if let Some(m) = &self.moteur {
                    win::autoriser_premier_plan(m.pid());
                }
                self.envoyer(Commande::Fenetre { devant: false });
            }
            if ui.add_enabled(pret, egui::Button::new("Jouer un accord d'essai")).clicked() {
                self.envoyer(Commande::Accord);
            }
            if ui.add_enabled(pret, egui::Button::new("Couper toutes les notes")).clicked() {
                self.envoyer(Commande::Silence);
            }
            if ui.add_enabled(pret, egui::Button::new("Provoquer un plantage")).clicked() {
                self.envoyer(Commande::Planter);
            }
        });
        if !self.message.is_empty() {
            ui.label(&self.message);
        }
        if let Some(p) = self.plantage.clone() {
            ui.colored_label(egui::Color32::from_rgb(220, 70, 60), p);
            if ui.button("Relancer").clicked() {
                self.choisi = self.charge.clone();
                self.charger(&ctx);
            }
        }

        ui.separator();
        ui.checkbox(&mut self.clavier, "Jouer avec le clavier de l'ordinateur");
        ui.small("Rangée du milieu (Q S D F... sur un clavier français) : touches blanches. Rangée du dessus : noires. Les deux premières lettres du bas (W et X) : octave.");
        let db = if self.niveau > 0.0 { 20.0 * self.niveau.log10() } else { -90.0 };
        ui.horizontal(|ui| {
            ui.label("Niveau");
            ui.add(egui::ProgressBar::new(((db + 60.0) / 60.0).clamp(0.0, 1.0)).desired_width(280.0));
            ui.label(if db <= -60.0 { "silence".to_string() } else { format!("{db:.0} dB") });
        });
        let e = &self.etat;
        if e.notes > 0 {
            ui.label(format!("Dernière note : {} (reçue par : {})", e.derniere_note, e.source));
        } else {
            ui.label("Dernière note : aucune");
        }
        if let Some(i) = &self.infos {
            if i.son_actif {
                let f = i.frequence.max(1) as f32;
                ui.label(format!(
                    "Sortie « {} », {} Hz. Blocs réels de {} à {} trames ({:.1} à {:.1} ms).",
                    i.sortie, i.frequence, e.trames_min, e.trames_max,
                    e.trames_min as f32 * 1000.0 / f, e.trames_max as f32 * 1000.0 / f
                ));
                ui.label(format!(
                    "Charge du traitement {:.1} %, durée max {:.2} ms, dépassements {}, décrochages signalés {}.",
                    e.charge * 100.0, e.duree_max_ms, e.depassements, e.xruns
                ));
            } else {
                ui.label("Pas de sortie son : la fenêtre du plugin reste utilisable, sans rien entendre.");
            }
        }

        ui.separator();
        ui.strong("Ton avis");
        for (i, q) in QUESTIONS.iter().enumerate() {
            ui.label(*q);
            ui.horizontal(|ui| {
                for v in [1, 2, 0] {
                    ui.radio_value(&mut self.reponses[i], v, REPONSES[v]);
                }
            });
        }
        ui.label("Autre chose à signaler");
        let champ = ui.add(egui::TextEdit::multiline(&mut self.commentaire).desired_rows(3).desired_width(f32::INFINITY));
        self.saisie = champ.has_focus();
        if ui.button("Copier le rapport").clicked() {
            let r = self.rapport();
            ui.ctx().copy_text(r);
            self.message = "Rapport copié : colle-le dans la conversation.".into();
        }
        if let Some(c) = journal::chemin() {
            ui.small(format!("Journal : {}", journal::masquer(&c.display().to_string())));
        }
    }
}

impl eframe::App for App {
    fn logic(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
        if self.capture.is_some() && self.moteur.is_none() && self.charge.is_none() && self.choisi.is_some() {
            self.charger(ctx);
        }
        self.recevoir();
        let voulu = self.clavier && !self.saisie;
        if self.infos.is_some() && voulu != self.clavier_envoye {
            self.clavier_envoye = voulu;
            self.envoyer(Commande::Clavier { actif: voulu });
        }
        if self.moteur.is_some() {
            ctx.request_repaint_after(Duration::from_millis(100));
        }
        self.faire_capture(ctx);
    }

    fn ui(&mut self, ui: &mut egui::Ui, _: &mut eframe::Frame) {
        egui::CentralPanel::default().show_inside(ui, |ui| {
            egui::ScrollArea::vertical().auto_shrink([false, false]).show(ui, |ui| self.contenu(ui));
        });
    }
}

pub fn lancer(args: &[String]) -> i32 {
    journal::demarrer(option(args, "--journal").map(Into::into));
    win::noter_les_plantages();
    journal::noter("commande", &format!("zik-essai-vst {} : {}", env!("CARGO_PKG_VERSION"), win::version_windows()));
    journal::noter("commande", &format!("processeur : {}", win::processeur()));
    let args = args.to_vec();
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_title("Essai VST")
            .with_inner_size([620.0, 700.0])
            .with_position([0.0, 0.0]),
        renderer: eframe::Renderer::Wgpu,
        ..Default::default()
    };
    journal::noter("commande", "ouverture de la fenêtre de commande");
    match eframe::run_native("Essai VST", options, Box::new(move |_| Ok(Box::new(App::nouvelle(&args))))) {
        Ok(()) => 0,
        Err(e) => {
            journal::noter("commande", &format!("fenêtre de commande : ÉCHEC : {e}"));
            1
        }
    }
}
