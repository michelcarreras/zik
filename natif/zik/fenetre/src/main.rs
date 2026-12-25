//! Zik byMdS en programme de bureau, étape 1 : la fenêtre affiche le site embarqué dans l'exécutable.
//! La fenêtre s'occupe des fichiers ; elle ne fait aucun son (celui de l'étape 1 vient de la page).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod moteur;
mod systeme;

use std::{borrow::Cow, fs, io, path::{Path, PathBuf}, time::{Duration, Instant}};

use base64::Engine as _;
use rfd::{FileDialog, MessageDialog};
use serde_json::{json, Value};
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::{Window, WindowBuilder},
};
use wry::{http, NewWindowResponse, WebContext, WebView, WebViewBuilder};

include!(concat!(env!("OUT_DIR"), "/fichiers.rs"));

/// Les mêmes protections que sur le site (deploy/.htaccess).
const CSP: &str = "default-src 'self'; script-src 'self' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/// les premiers sont ceux que wry pose de lui-même
#[cfg(windows)]
const REGLAGES_NAVIGATEUR: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --autoplay-policy=no-user-gesture-required --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

enum Demande {
    Page(String),
    /// une ligne venue du moteur de son ; None : le moteur s'est arrêté
    Son(u32, Option<String>),
    Quitter,
}

fn servir(chemin: &str) -> http::Response<Cow<'static, [u8]>> {
    let nom = match chemin.trim_start_matches('/') {
        "" => "index.html",
        n => n,
    };
    let Ok(i) = FICHIERS.binary_search_by(|(n, _)| (*n).cmp(nom)) else {
        return http::Response::builder().status(404).body(Cow::Borrowed(&b""[..])).unwrap();
    };
    let mut corps: Cow<'static, [u8]> = Cow::Borrowed(FICHIERS[i].1);
    if nom == "index.html" {
        // le pont vient après l'interface ; le site, lui, ne le charge jamais
        // pistes.js précède la lecture du morceau sauvegardé (ui.js), sinon ses pistes en plus seraient perdues
        let page = String::from_utf8_lossy(FICHIERS[i].1)
            .replace("<script src=\"js/state.js\"></script>", "<script src=\"js/state.js\"></script>\n<script src=\"pistes.js\"></script>")
            .replace("</head>", "<link rel=\"stylesheet\" href=\"console.css\">\n</head>")
            .replace("</body>", "<script src=\"natif.js\"></script>\n<script src=\"vst.js\"></script>\n<script src=\"console.js\"></script>\n<script src=\"pont.js\"></script>\n</body>");
        corps = Cow::Owned(page.into_bytes());
    }
    let genre = match nom.rsplit('.').next().unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "wav" => "audio/wav",
        "mp3" => "audio/mpeg",
        "woff2" => "font/woff2",
        "svg" => "image/svg+xml",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };
    http::Response::builder()
        .header("Content-Type", genre)
        .header("Content-Security-Policy", CSP)
        .header("X-Content-Type-Options", "nosniff")
        .body(corps)
        .unwrap()
}

/// Écrit à côté puis renomme : une panne en route ne détruit pas l'ancien fichier.
fn ecrire(chemin: &Path, contenu: &[u8]) -> io::Result<()> {
    let mut provisoire = chemin.as_os_str().to_owned();
    provisoire.push(".tmp");
    let mut f = fs::File::create(&provisoire)?;
    io::Write::write_all(&mut f, contenu)?;
    // sur le disque avant de prendre la place de l'ancien : une coupure de courant ne laisse pas un fichier vide
    f.sync_all()?;
    drop(f);
    fs::rename(&provisoire, chemin)
}

/// Les fichiers. La page ne donne jamais de chemin : seuls ceux choisis dans une fenêtre
/// « Ouvrir » ou « Enregistrer » sont lus ou écrits.
#[derive(Default)]
struct Fichiers {
    courant: Option<PathBuf>,
    propose: Option<PathBuf>,
}

impl Fichiers {
    fn traiter(&mut self, message: &str, fenetre: &Window) -> Option<Value> {
        let m: Value = serde_json::from_str(message).ok()?;
        let texte = |cle: &str| m.get(cle).and_then(Value::as_str).unwrap_or("");
        let morceau = || FileDialog::new().set_parent(fenetre).add_filter("Morceau Zik", &["json", "zik"]);
        match texte("t") {
            "ouvrir" => {
                let chemin = morceau().pick_file()?;
                let lu = match fs::metadata(&chemin) {
                    Ok(f) if f.len() > 64 << 20 => Err("fichier trop gros".to_string()),
                    _ => fs::read_to_string(&chemin).map_err(|e| e.to_string()),
                };
                match lu {
                    Ok(contenu) => {
                        let nom = nom_de(&chemin);
                        self.propose = Some(chemin);
                        Some(json!({ "t": "ouvert", "nom": nom, "texte": contenu }))
                    }
                    Err(e) => Some(erreur(format!("Impossible de lire ce fichier : {e}"))),
                }
            }
            "adopter" => {
                self.courant = self.propose.take();
                self.titrer(fenetre);
                None
            }
            "oublier" => {
                self.courant = None;
                self.titrer(fenetre);
                None
            }
            "enregistrer" => {
                let sous = m.get("sous").and_then(Value::as_bool).unwrap_or(false);
                let chemin = match self.courant.clone().filter(|_| !sous) {
                    Some(c) => c,
                    None => {
                        let mut c = morceau().set_file_name(format!("{}.zik.json", nom_sur(texte("nom")))).save_file()?;
                        if c.extension().is_none() {
                            c.set_extension("json");
                        }
                        c
                    }
                };
                Some(match ecrire(&chemin, texte("texte").as_bytes()) {
                    Ok(()) => {
                        let nom = nom_de(&chemin);
                        self.courant = Some(chemin);
                        self.titrer(fenetre);
                        json!({ "t": "enregistre", "nom": nom })
                    }
                    Err(e) => erreur(format!("Enregistrement impossible : {e}")),
                })
            }
            // copie de secours du travail en cours, à un endroit que le navigateur intégré ne gère pas
            "reprise" => {
                let copie = json!({ "date": m.get("date"), "texte": texte("texte") });
                let dossier = systeme::dossier_donnees();
                let _ = fs::create_dir_all(&dossier).and_then(|_| ecrire(&dossier.join("reprise.json"), copie.to_string().as_bytes()));
                None
            }
            "reprise_lire" => {
                let lu = fs::read_to_string(systeme::dossier_donnees().join("reprise.json")).ok()?;
                let mut copie: Value = serde_json::from_str(&lu).ok()?;
                copie["t"] = "reprise".into();
                Some(copie)
            }
            // les exports de la page (WAV, MIDI, paquets, sauvegarde complète)
            "exporter" => {
                let propose = nom_sur(texte("nom"));
                let extension = propose.rsplit('.').next().unwrap_or("").to_string();
                let chemin = FileDialog::new()
                    .set_parent(fenetre)
                    .add_filter(extension.to_uppercase(), &[extension.as_str()])
                    .set_file_name(&propose)
                    .save_file()?;
                let fait = base64::engine::general_purpose::STANDARD
                    .decode(texte("b64"))
                    .map_err(|e| e.to_string())
                    .and_then(|octets| ecrire(&chemin, &octets).map_err(|e| e.to_string()));
                Some(match fait {
                    Ok(()) => json!({ "t": "exporte", "nom": nom_de(&chemin) }),
                    Err(e) => erreur(format!("Enregistrement impossible : {e}")),
                })
            }
            _ => None,
        }
    }

    fn titrer(&self, fenetre: &Window) {
        match &self.courant {
            Some(c) => fenetre.set_title(&format!("{} - Zik byMdS", nom_de(c))),
            None => fenetre.set_title("Zik byMdS"),
        }
    }
}

fn erreur(message: String) -> Value {
    json!({ "t": "erreur", "message": message })
}

fn nom_de(chemin: &Path) -> String {
    chemin.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Un nom de fichier proposé, sans rien qui puisse désigner un autre dossier.
fn nom_sur(nom: &str) -> String {
    let propre: String = nom.chars().filter(|c| !c.is_control() && !"<>:\"/\\|?*".contains(*c)).take(80).collect();
    let propre = propre.trim().trim_matches('.').to_string();
    if propre.is_empty() { "morceau".into() } else { propre }
}

fn lancer() -> Result<(), Box<dyn std::error::Error>> {
    let boucle = EventLoopBuilder::<Demande>::with_user_event().build();
    let fenetre = WindowBuilder::new()
        .with_title("Zik byMdS")
        .with_inner_size(LogicalSize::new(1360.0, 860.0))
        .with_min_inner_size(LogicalSize::new(900.0, 600.0))
        .with_maximized(true)
        .build(&boucle)?;

    let mut contexte = WebContext::new(Some(systeme::dossier_donnees()));
    let (messages, quitter) = (boucle.create_proxy(), boucle.create_proxy());
    let constructeur = WebViewBuilder::new_with_web_context(&mut contexte)
        .with_custom_protocol("zik".into(), |_, requete| servir(requete.uri().path()))
        .with_url(format!("{}index.html", systeme::RACINE))
        .with_ipc_handler(move |requete| {
            // traité hors de l'appel du navigateur : une fenêtre « Enregistrer » bloquerait celui-ci
            if requete.uri().to_string().starts_with(systeme::RACINE) {
                let _ = messages.send_event(Demande::Page(requete.into_body()));
            }
        })
        .with_navigation_handler(|adresse| adresse.starts_with(systeme::RACINE))
        .with_new_window_req_handler(|adresse, _| {
            systeme::ouvrir_lien(&adresse);
            NewWindowResponse::Deny
        });
    #[cfg(windows)]
    let constructeur = {
        use wry::WebViewBuilderExtWindows;
        // pas de F5, Ctrl+P ni Ctrl+F du navigateur dans le studio ; et pas de ralentissement quand la
        // fenêtre est cachée : c'est la page qui tient le séquenceur
        let constructeur = constructeur.with_https_scheme(true).with_browser_accelerator_keys(false)
            .with_additional_browser_args(REGLAGES_NAVIGATEUR);
        // pour l'essai automatique (essai/essai.mjs), qui ouvre le port de débogage du navigateur ;
        // les premiers réglages sont ceux que wry pose de lui-même
        match std::env::var("ZIK_ARGS_NAVIGATEUR") {
            Ok(plus) => constructeur.with_additional_browser_args(format!("{REGLAGES_NAVIGATEUR} {plus}")),
            Err(_) => constructeur,
        }
    };
    #[cfg(windows)]
    let page: WebView = constructeur.build(&fenetre)?;
    #[cfg(not(windows))]
    let page: WebView = {
        use tao::platform::unix::WindowExtUnix;
        use wry::WebViewBuilderExtUnix;
        constructeur.build_gtk(fenetre.default_vbox().ok_or("pas de zone d'affichage")?)?
    };

    std::env::set_var("ZIK_DONNEES", systeme::dossier_donnees());
    // chaque moteur a un numéro : ce qui vient d'un ancien est ignoré
    let son = boucle.create_proxy();
    let demarrer = move |n: u32| {
        let son = son.clone();
        moteur::Moteur::lancer(move |ligne| {
            let _ = son.send_event(Demande::Son(n, ligne));
        })
    };
    let mut generation = 0;
    let mut moteur = demarrer(generation);
    let mut vie = Instant::now();
    let mut morts: Vec<Instant> = Vec::new();
    // l'essai automatique raccourcit l'attente
    let gel = Duration::from_secs(std::env::var("ZIK_GEL").ok().and_then(|v| v.parse().ok()).unwrap_or(120));

    let mut fichiers = Fichiers::default();
    let mut fermeture = false;
    boucle.run(move |evenement, _, suite| {
        *suite = ControlFlow::WaitUntil(Instant::now() + Duration::from_secs(2));
        // moteur figé (un VST bloqué) : on l'arrête ; sa fin le fera relancer
        if vie.elapsed() >= gel {
            vie = Instant::now();
            moteur.arreter();
        }
        match evenement {
            Event::WindowEvent { event: WindowEvent::CloseRequested, .. } => {
                // le dernier changement est écrit avant de fermer ; un second clic ferme sans attendre
                let q = quitter.clone();
                let demande = page.evaluate_script_with_callback("Zik.state.flush()", move |_| {
                    let _ = q.send_event(Demande::Quitter);
                });
                if fermeture || demande.is_err() {
                    *suite = ControlFlow::Exit;
                }
                fermeture = true;
            }
            Event::UserEvent(Demande::Quitter) => *suite = ControlFlow::Exit,
            Event::UserEvent(Demande::Son(n, ligne)) if n == generation => {
                vie = Instant::now();
                let message = match ligne {
                    Some(l) => l,
                    None => {
                        // relancé tout de suite, sauf s'il meurt en boucle
                        morts.retain(|t| t.elapsed() < Duration::from_secs(60));
                        morts.push(Instant::now());
                        let relance = morts.len() <= 3;
                        if relance {
                            generation += 1;
                            moteur = demarrer(generation);
                        }
                        format!("{{\"t\":\"mort\",\"relance\":{relance}}}")
                    }
                };
                if message != "{\"t\":\"vie\"}" {
                    let _ = page.evaluate_script(&format!("Zik.pont && Zik.pont.son && Zik.pont.son({message})"));
                }
            }
            Event::UserEvent(Demande::Page(message)) => {
                // « S » : un message pour le moteur, transmis sans le relire
                if let Some(ordre) = message.strip_prefix('S') {
                    if ordre.contains("\"vst_fenetre\"") {
                        systeme::premier_plan(moteur.numero());
                    }
                    moteur.envoyer(ordre);
                } else if let Some(reponse) = fichiers.traiter(&message, &fenetre) {
                    let _ = page.evaluate_script(&format!("Zik.pont.recu({reponse})"));
                }
            }
            _ => {}
        }
    });
}

fn main() {
    // le même exécutable sert de moteur de son, dans un processus à part
    // et de sonde : lire la fiche d'un VST sans risquer le reste
    if std::env::args().nth(1).as_deref() == Some("--sonde") {
        zik_son::sonder(&std::env::args().nth(2).unwrap_or_default());
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--moteur") {
        zik_son::lancer();
        return;
    }
    if let Err(e) = lancer() {
        MessageDialog::new()
            .set_title("Zik byMdS")
            .set_description(format!("Zik n'a pas pu démarrer : {e}\n\nSous Windows, il faut le composant « WebView2 » de Microsoft, déjà présent dans Windows 11."))
            .show();
    }
}
