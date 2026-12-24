// Essai de faisabilité : charger un VST3, afficher sa fenêtre, le jouer.
// Un seul exe, deux rôles : la fenêtre de commande (sans argument), qui ne charge
// jamais de plugin, et le moteur (--moteur), processus enfant qui peut planter seul.
#![windows_subsystem = "windows"]

mod audio;
mod autotest;
mod journal;
mod liaison;
mod moteur;
mod proto;
mod ui;
mod win;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args.first().map(String::as_str) {
        Some("--moteur") => moteur::lancer(&args[1..]),
        Some("--autotest") => autotest::lancer(&args[1..]),
        _ => ui::lancer(&args),
    };
    std::process::exit(code);
}

/// Valeur qui suit une option sur la ligne de commande.
pub fn option(args: &[String], nom: &str) -> Option<String> {
    args.iter().position(|a| a == nom).and_then(|i| args.get(i + 1)).cloned()
}
