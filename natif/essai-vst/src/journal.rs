// Journal commun aux deux processus. Chaque ligne est écrite et vidée sur disque
// avant de tenter l'étape suivante, pour savoir où ça a planté.
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

const VARIABLE: &str = "ZIK_ESSAI_JOURNAL";

static JOURNAL: OnceLock<(PathBuf, Mutex<File>)> = OnceLock::new();

fn ouvrir_fichier(chemin: &Path) -> Option<File> {
    OpenOptions::new().create(true).append(true).open(chemin).ok()
}

/// À côté de l'exe, sinon dans %LOCALAPPDATA%.
fn emplacement_par_defaut() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if let Some(d) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        v.push(d.join("zik-essai-journal.txt"));
    }
    if let Some(d) = std::env::var_os("LOCALAPPDATA") {
        v.push(PathBuf::from(d).join("zik-essai-journal.txt"));
    }
    v.push(std::env::temp_dir().join("zik-essai-journal.txt"));
    v
}

/// Côté fenêtre de commande : repart d'un journal neuf (l'ancien est gardé à côté)
/// et transmet l'emplacement aux moteurs lancés ensuite.
pub fn demarrer(force: Option<PathBuf>) {
    let candidats = force.map(|f| vec![f]).unwrap_or_else(emplacement_par_defaut);
    for chemin in candidats {
        if chemin.exists() {
            let _ = std::fs::rename(&chemin, chemin.with_extension("precedent.txt"));
        }
        if let Some(f) = ouvrir_fichier(&chemin) {
            std::env::set_var(VARIABLE, &chemin);
            let _ = JOURNAL.set((chemin, Mutex::new(f)));
            return;
        }
    }
}

/// Côté moteur : écrit à la suite du journal du parent.
pub fn rejoindre() {
    let chemin = std::env::var_os(VARIABLE)
        .map(PathBuf::from)
        .unwrap_or_else(|| emplacement_par_defaut().remove(0));
    if let Some(f) = ouvrir_fichier(&chemin) {
        let _ = JOURNAL.set((chemin, Mutex::new(f)));
    }
}

pub fn chemin() -> Option<PathBuf> {
    JOURNAL.get().map(|j| j.0.clone())
}

/// Remplace le dossier de l'utilisateur par %USERPROFILE%.
pub fn masquer(texte: &str) -> String {
    let Ok(profil) = std::env::var("USERPROFILE") else {
        return texte.to_string();
    };
    if profil.len() < 4 {
        return texte.to_string();
    }
    let mut r = texte.to_string();
    for forme in [profil.replace('\\', "\\\\"), profil.clone(), profil.replace('\\', "/")] {
        let cible = forme.to_ascii_lowercase();
        // La casse ASCII ne change pas les longueurs : les positions restent valables.
        while let Some(i) = r.to_ascii_lowercase().find(&cible) {
            r.replace_range(i..i + cible.len(), "%USERPROFILE%");
        }
    }
    r
}

pub fn noter(role: &str, message: &str) {
    let Some((_, fichier)) = JOURNAL.get() else {
        return;
    };
    let ligne = format!("{} [{role}] {}\r\n", crate::win::heure(), masquer(message));
    if let Ok(mut f) = fichier.try_lock().or_else(|_| fichier.lock()) {
        let _ = f.write_all(ligne.as_bytes());
        let _ = f.sync_data();
    }
}

/// Reprend aussi les messages de la bibliothèque d'hébergement.
struct Relais;

impl log::Log for Relais {
    fn enabled(&self, m: &log::Metadata) -> bool {
        m.level() <= log::Level::Warn || m.target().starts_with("vst3_host")
    }
    fn log(&self, r: &log::Record) {
        if self.enabled(r.metadata()) {
            noter("lib", &format!("{} {}", r.level(), r.args()));
        }
    }
    fn flush(&self) {}
}

pub fn brancher_log() {
    static RELAIS: Relais = Relais;
    let _ = log::set_logger(&RELAIS);
    log::set_max_level(log::LevelFilter::Debug);
}
