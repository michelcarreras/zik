//! Lance le moteur de son (ce même exécutable avec --moteur) et lui parle par ses entrées.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};

pub struct Moteur {
    enfant: Option<Child>,
    entree: Option<ChildStdin>,
}

impl Moteur {
    /// `recu` est appelé pour chaque message, puis avec None si le moteur s'arrête.
    pub fn lancer(recu: impl Fn(Option<String>) + Send + 'static) -> Moteur {
        let mut commande = match std::env::current_exe() {
            Ok(exe) => Command::new(exe),
            Err(_) => return Moteur { enfant: None, entree: None },
        };
        commande.arg("--moteur").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        let Ok(mut enfant) = commande.spawn() else { return Moteur { enfant: None, entree: None } };
        let entree = enfant.stdin.take();
        if let Some(sortie) = enfant.stdout.take() {
            std::thread::spawn(move || {
                for ligne in BufReader::new(sortie).lines() {
                    let Ok(ligne) = ligne else { break };
                    if let Some(message) = ligne.strip_prefix(zik_son::PREFIXE) {
                        recu(Some(message.to_string()));
                    }
                }
                recu(None);
            });
        }
        Moteur { enfant: Some(enfant), entree }
    }

    pub fn envoyer(&mut self, message: &str) {
        if let Some(e) = self.entree.as_mut() {
            if writeln!(e, "{message}").and_then(|_| e.flush()).is_err() {
                self.entree = None;
            }
        }
    }
}

impl Drop for Moteur {
    fn drop(&mut self) {
        // fermer son entrée suffit ; on l'arrête s'il traîne
        self.entree = None;
        if let Some(e) = self.enfant.as_mut() {
            let _ = e.kill();
        }
    }
}
