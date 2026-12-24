//! Tout ce qui dépend du système d'exploitation est ici. Le reste (tao, wry, rfd) existe aussi sous Linux.
use std::path::PathBuf;

/// Adresse de la page. Elle doit rester la même d'une version à l'autre : le navigateur intégré
/// range les morceaux et les sons de l'utilisateur sous ce nom.
pub const RACINE: &str = if cfg!(windows) { "https://zik.localhost/" } else { "zik://localhost/" };

/// Dossier des données du navigateur intégré.
pub fn dossier_donnees() -> PathBuf {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
    };
    base.unwrap_or_else(std::env::temp_dir).join("Zik byMdS")
}

/// Ouvre un lien http(s) dans le navigateur habituel.
pub fn ouvrir_lien(adresse: &str) {
    if !(adresse.starts_with("https://") || adresse.starts_with("http://")) {
        return;
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
        let (verbe, cible) = (large("open"), large(adresse));
        unsafe {
            ShellExecuteW(std::ptr::null_mut(), verbe.as_ptr(), cible.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL);
        }
    }
    #[cfg(not(windows))]
    let _ = std::process::Command::new("xdg-open").arg(adresse).spawn();
}

#[cfg(windows)]
fn large(texte: &str) -> Vec<u16> {
    texte.encode_utf16().chain(Some(0)).collect()
}

/// Laisse le moteur de son amener devant la fenêtre d'un VST.
pub fn premier_plan(processus: u32) {
    #[cfg(windows)]
    unsafe {
        windows_sys::Win32::UI::WindowsAndMessaging::AllowSetForegroundWindow(processus);
    }
    #[cfg(not(windows))]
    let _ = processus;
}
