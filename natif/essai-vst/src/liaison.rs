// Côté fenêtre de commande : lance un moteur, lui parle, constate sa fin.
use std::io::{BufRead, BufReader, Write};
use std::os::windows::io::AsRawHandle;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver};
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::proto::{Commande, Evenement, PREFIXE};
use crate::{journal, win};

const SANS_CONSOLE: u32 = 0x0800_0000;

#[derive(Default, Clone)]
pub struct Reglages {
    pub sortie: Option<String>,
    pub tampon: Option<u32>,
    pub midi: Option<String>,
    pub rendu: Option<PathBuf>,
}

pub enum Message {
    Evenement(Evenement),
    /// Le moteur est terminé, avec ce code de sortie.
    Mort(i32),
}

pub struct Liaison {
    enfant: Child,
    entree: Option<ChildStdin>,
    lignes: Receiver<Evenement>,
    fini: bool,
    echeance: Option<Instant>,
}

impl Liaison {
    pub fn lancer(
        job: Option<&win::Job>,
        plugin: &Path,
        r: &Reglages,
        reveil: Arc<dyn Fn() + Send + Sync>,
    ) -> Result<Liaison, String> {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let mut c = Command::new(exe);
        c.arg("--moteur").arg(plugin).arg("--parent").arg(std::process::id().to_string());
        if let Some(s) = &r.sortie {
            c.arg("--sortie-son").arg(s);
        }
        if let Some(t) = r.tampon {
            c.arg("--tampon").arg(t.to_string());
        }
        if let Some(m) = &r.midi {
            c.arg("--midi").arg(m);
        }
        if let Some(w) = &r.rendu {
            c.arg("--rendu").arg(w);
        }
        journal::noter("commande", &format!("lancement du moteur pour {}", plugin.display()));
        let mut enfant = c
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .creation_flags(SANS_CONSOLE)
            .spawn()
            .map_err(|e| format!("Impossible de lancer le moteur : {e}"))?;
        if let Some(j) = job {
            if !j.adopter(enfant.as_raw_handle()) {
                journal::noter("commande", "le moteur n'a pas pu être rattaché au job");
            }
        }
        win::autoriser_premier_plan(enfant.id());
        let sortie = enfant.stdout.take().ok_or("pas de sortie du moteur")?;
        let (envoi, lignes) = channel();
        std::thread::spawn(move || {
            for ligne in BufReader::new(sortie).split(b'\n') {
                let Ok(ligne) = ligne else { break };
                let ligne = String::from_utf8_lossy(&ligne);
                let Some(json) = ligne.find(PREFIXE).map(|i| &ligne[i + PREFIXE.len()..]) else {
                    continue;
                };
                if let Ok(e) = serde_json::from_str(json.trim()) {
                    if envoi.send(e).is_err() {
                        break;
                    }
                    reveil();
                }
            }
            reveil();
        });
        let entree = enfant.stdin.take();
        Ok(Liaison { enfant, entree, lignes, fini: false, echeance: None })
    }

    pub fn pid(&self) -> u32 {
        self.enfant.id()
    }

    pub fn envoyer(&mut self, c: &Commande) {
        if let (Some(e), Ok(s)) = (self.entree.as_mut(), serde_json::to_string(c)) {
            let _ = writeln!(e, "{s}").and_then(|_| e.flush());
        }
    }

    /// Demande l'arrêt ; le moteur est tué s'il ne répond pas.
    pub fn fermer(&mut self) {
        self.envoyer(&Commande::Quitter);
        self.echeance = Some(Instant::now() + Duration::from_secs(10));
    }

    pub fn lire(&mut self) -> Vec<Message> {
        let mut v: Vec<Message> = self.lignes.try_iter().map(Message::Evenement).collect();
        if self.fini {
            return v;
        }
        if self.echeance.is_some_and(|e| Instant::now() > e) {
            journal::noter("commande", "le moteur ne répond pas : arrêt forcé");
            let _ = self.enfant.kill();
            self.echeance = None;
        }
        if let Ok(Some(statut)) = self.enfant.try_wait() {
            self.fini = true;
            // Laisse le fil de lecture vider le tuyau.
            while let Ok(e) = self.lignes.recv_timeout(Duration::from_millis(200)) {
                v.push(Message::Evenement(e));
            }
            let code = statut.code().unwrap_or(-1);
            journal::noter("commande", &format!("moteur terminé, code de sortie {} (0x{:08X})", code, code as u32));
            v.push(Message::Mort(code));
        }
        v
    }
}

impl Drop for Liaison {
    fn drop(&mut self) {
        if !self.fini {
            self.envoyer(&Commande::Quitter);
            drop(self.entree.take());
            let fin = Instant::now() + Duration::from_secs(5);
            while Instant::now() < fin {
                if matches!(self.enfant.try_wait(), Ok(Some(_))) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(30));
            }
            let _ = self.enfant.kill();
        }
    }
}
