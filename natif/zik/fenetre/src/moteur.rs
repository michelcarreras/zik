//! Lance le moteur de son (ce même exécutable avec --moteur) et lui parle par ses entrées.

use std::io::{BufRead, BufReader, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{channel, Sender};

pub struct Moteur {
    enfant: Option<Child>,
    /// un fil écrit : un moteur figé ne doit pas figer la fenêtre
    entree: Option<Sender<String>>,
}

impl Moteur {
    /// `recu` est appelé pour chaque message, puis avec None si le moteur s'arrête.
    pub fn lancer(recu: impl Fn(Option<String>) + Send + 'static) -> Moteur {
        let mut commande = match std::env::current_exe() {
            Ok(exe) => Command::new(exe),
            Err(_) => return Moteur { enfant: None, entree: None },
        };
        // ZIK_JOURNAL : garder les messages d'erreur du moteur (essai automatique, dépannage)
        let journal = std::env::var_os("ZIK_JOURNAL").and_then(|f| std::fs::OpenOptions::new().create(true).append(true).open(f).ok());
        commande.arg("--moteur").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(journal.map_or_else(Stdio::null, Stdio::from));
        let Ok(mut enfant) = commande.spawn() else { return Moteur { enfant: None, entree: None } };
        let entree = enfant.stdin.take().map(|mut tuyau| {
            let (envoi, lignes) = channel::<String>();
            std::thread::spawn(move || {
                for l in lignes {
                    if writeln!(tuyau, "{l}").and_then(|_| tuyau.flush()).is_err() {
                        break;
                    }
                }
            });
            envoi
        });
        if let Some(sortie) = enfant.stdout.take() {
            std::thread::spawn(move || {
                // un plugin peut écrire sur la sortie, même des octets quelconques
                let mut lecteur = BufReader::new(sortie);
                let mut octets = Vec::new();
                while lecteur.read_until(b'\n', &mut octets).is_ok_and(|n| n > 0) {
                    let ligne = String::from_utf8_lossy(&octets);
                    if let Some(i) = ligne.find(zik_son::PREFIXE) {
                        recu(Some(ligne[i + zik_son::PREFIXE.len()..].trim_end().to_string()));
                    }
                    octets.clear();
                }
                recu(None);
            });
        }
        Moteur { enfant: Some(enfant), entree }
    }

    pub fn numero(&self) -> u32 {
        self.enfant.as_ref().map_or(0, Child::id)
    }

    pub fn envoyer(&mut self, message: &str) {
        if let Some(e) = self.entree.as_ref() {
            if e.send(message.to_string()).is_err() {
                self.entree = None;
            }
        }
    }

    pub fn arreter(&mut self) {
        if let Some(e) = self.enfant.as_mut() {
            let _ = e.kill();
        }
    }
}

impl Drop for Moteur {
    fn drop(&mut self) {
        // fermer son entrée suffit ; on l'arrête s'il traîne
        self.entree = None;
        self.arreter();
        if let Some(mut e) = self.enfant.take() {
            let _ = e.wait();
        }
    }
}
