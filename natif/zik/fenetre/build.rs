// Met tout app/ du site (et pont.js) dans l'exécutable : un seul fichier, aucune connexion.
use std::{env, fs, path::Path};

fn parcourir(dossier: &Path, racine: &Path, liste: &mut Vec<(String, String)>) {
    for entree in fs::read_dir(dossier).expect("dossier app/ illisible") {
        let chemin = entree.unwrap().path();
        if chemin.is_dir() {
            parcourir(&chemin, racine, liste);
        } else {
            let nom = chemin.strip_prefix(racine).unwrap().to_string_lossy().replace('\\', "/");
            liste.push((nom, chemin.to_string_lossy().into_owned()));
        }
    }
}

fn main() {
    let ici = env::var("CARGO_MANIFEST_DIR").unwrap();
    let app = Path::new(&ici).join("../../../app");
    let pont = Path::new(&ici).join("../web/pont.js");
    let mut liste = Vec::new();
    parcourir(&app, &app, &mut liste);
    liste.push(("pont.js".into(), pont.to_string_lossy().into_owned()));
    let natif = Path::new(&ici).join("../web/natif.js");
    liste.push(("natif.js".into(), natif.to_string_lossy().into_owned()));
    for nom in ["vst.js", "pistes.js", "console.js", "console.css"] {
        let chemin = Path::new(&ici).join("../web").join(nom);
        liste.push((nom.into(), chemin.to_string_lossy().into_owned()));
        println!("cargo:rerun-if-changed={}", chemin.display());
    }
    liste.sort();
    let mut code = String::from("static FICHIERS: &[(&str, &[u8])] = &[\n");
    for (nom, chemin) in liste {
        code += &format!("    ({nom:?}, include_bytes!({chemin:?})),\n");
    }
    code += "];\n";
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("fichiers.rs"), code).unwrap();
    println!("cargo:rerun-if-changed={}", app.display());
    println!("cargo:rerun-if-changed={}", pont.display());
    println!("cargo:rerun-if-changed={}", natif.display());
}
