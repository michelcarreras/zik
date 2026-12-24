//! La partie Windows des VST, sur la boucle du moteur.

use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::Sender;
use std::sync::Arc;
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::Engine as _;
use serde_json::{json, Value};
use vst3_host::midi::{MidiChannel, MidiEvent};
use vst3_host::{discovery, AudioBuffers, ControlLink, Plugin, Vst3Host, WindowHandle};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows_sys::Win32::System::Ole::OleInitialize;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::*;
use windows_sys::Win32::UI::WindowsAndMessaging::*;

use super::{emplacement, Emplacement, BLOC};
use crate::notes::Midi;
use crate::{dire, Evenement};

/// Ce que le fil du son détient : le plugin et ses tampons.
pub struct Actif {
    plugin: Plugin,
    tampons: AudioBuffers,
}

impl Actif {
    pub fn traiter(&mut self, notes: &[(u32, Midi)], il: Option<&[f32]>, ir: Option<&[f32]>, ol: &mut [f32], or: &mut [f32]) -> bool {
        let n = ol.len();
        if n != BLOC {
            return false;
        }
        let ch = MidiChannel::Ch1;
        for &(quand, m) in notes {
            let e = match m {
                Midi::On(note, velocity) => MidiEvent::NoteOn { channel: ch, note, velocity },
                Midi::Off(note) => MidiEvent::NoteOff { channel: ch, note, velocity: 0 },
                Midi::Molette(value) => MidiEvent::PitchBend { channel: ch, value },
            };
            let _ = self.plugin.send_midi_event_at(e, quand as i32);
        }
        for (i, e) in [il, ir].into_iter().enumerate() {
            if let Some(c) = self.tampons.inputs.get_mut(i) {
                match e {
                    Some(e) => c.copy_from_slice(e),
                    None => c.fill(0.0),
                }
            }
        }
        self.tampons.outputs.iter_mut().for_each(|c| c.fill(0.0));
        if self.plugin.process_audio(&mut self.tampons).is_err() {
            return false;
        }
        let propre = |x: &f32| if x.is_finite() { x.clamp(-4.0, 4.0) } else { 0.0 };
        let Some(g) = self.tampons.outputs.first() else { return false };
        let d = self.tampons.outputs.get(1).unwrap_or(g);
        ol.iter_mut().zip(g).for_each(|(s, x)| *s = propre(x));
        or.iter_mut().zip(d).for_each(|(s, x)| *s = propre(x));
        true
    }
}

/// Ce que la boucle du moteur garde d'un VST chargé.
struct Charge {
    uid: String,
    nom: String,
    lien: ControlLink,
    fenetre: Option<HWND>,
    a_noter: bool,
}

pub struct Hote {
    charges: HashMap<String, (Arc<Emplacement>, Charge)>,
    /// uid -> (chemin, fiche)
    liste: BTreeMap<String, (PathBuf, Value)>,
    frequence: f64,
    tempo: f64,
    envoi: Sender<Evenement>,
    recherche: bool,
    attendent: Vec<Value>,
    note: Instant,
}

fn donnees() -> PathBuf {
    std::env::var_os("ZIK_DONNEES").map(PathBuf::from).unwrap_or_else(std::env::temp_dir)
}

/// Les deux emplacements prévus par Steinberg : pour tout l'ordinateur et pour l'utilisateur.
fn dossiers() -> Vec<PathBuf> {
    let mut d = vec![];
    if let Some(p) = std::env::var_os("CommonProgramW6432").or_else(|| std::env::var_os("CommonProgramFiles")) {
        d.push(Path::new(&p).join("VST3"));
    }
    if let Some(p) = std::env::var_os("LOCALAPPDATA") {
        d.push(Path::new(&p).join(r"Programs\Common\VST3"));
    }
    d
}

/// `zik.exe --sonde <chemin>` : lit la fiche d'un VST dans un processus qu'on peut perdre.
pub fn sonder(chemin: &str) {
    unsafe { OleInitialize(std::ptr::null()) };
    let fiche = match discovery::get_plugin_info(Path::new(chemin)) {
        Ok(i) => {
            let instrument = i.category.contains("Instrument") || (i.audio_inputs == 0 && i.has_midi_input);
            json!({ "uid": i.uid, "nom": i.name, "editeur": i.vendor, "instrument": instrument })
        }
        Err(e) => json!({ "erreur": e.to_string() }),
    };
    dire(fiche);
    // pas de déchargement : certains plugins plantent en partant
    std::process::exit(0);
}

fn interroger(chemin: &Path) -> Option<Value> {
    use std::os::windows::process::CommandExt;
    let mut enfant = Command::new(std::env::current_exe().ok()?)
        .arg("--sonde").arg(chemin)
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
        .creation_flags(0x0800_0000) // sans console
        .spawn().ok()?;
    let sortie = enfant.stdout.take()?;
    let (envoi, reponse) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for l in BufReader::new(sortie).lines().map_while(Result::ok) {
            if let Some(m) = l.strip_prefix(crate::PREFIXE) {
                let _ = envoi.send(m.to_string());
            }
        }
    });
    let lu = reponse.recv_timeout(Duration::from_secs(30)).ok();
    let _ = enfant.kill();
    let _ = enfant.wait();
    serde_json::from_str(&lu?).ok().filter(|v: &Value| v["uid"].is_string())
}

/// Tous les VST des dossiers connus. Les fiches sont gardées d'une fois sur l'autre.
fn chercher(tout_relire: bool) -> (Vec<(PathBuf, Value)>, Vec<String>) {
    let fichier = donnees().join("vst-liste.json");
    let cache: Value = std::fs::read(&fichier).ok().and_then(|o| serde_json::from_slice(&o).ok()).unwrap_or_default();
    let mut neuf = serde_json::Map::new();
    let (mut trouves, mut refuses) = (Vec::new(), Vec::new());
    for chemin in discovery::scan_directories(&dossiers()).unwrap_or_default() {
        let cle = chemin.to_string_lossy().into_owned();
        let date = std::fs::metadata(&chemin).and_then(|m| m.modified()).ok()
            .and_then(|d| d.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs());
        let connu = &cache[&cle];
        let fiche = if !tout_relire && connu["date"] == date { Some(connu["fiche"].clone()) } else { interroger(&chemin) };
        match fiche.filter(|f| f.is_object()) {
            Some(f) => {
                neuf.insert(cle, json!({ "date": date, "fiche": f }));
                trouves.push((chemin, f));
            }
            None => refuses.push(chemin.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()),
        }
    }
    let _ = std::fs::create_dir_all(donnees());
    let _ = std::fs::write(fichier, Value::Object(neuf).to_string());
    (trouves, refuses)
}

fn large(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(Some(0)).collect()
}

unsafe extern "system" fn procedure(h: HWND, m: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if m == WM_CLOSE {
        // la boucle détache l'éditeur avant de détruire la fenêtre
        SetWindowLongPtrW(h, GWLP_USERDATA, 1);
        return 0;
    }
    DefWindowProcW(h, m, w, l)
}

const STYLE: u32 = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_CLIPCHILDREN;

fn ajuster(h: HWND, largeur: i32, hauteur: i32) {
    if largeur <= 0 || hauteur <= 0 {
        return;
    }
    unsafe {
        let mut r = RECT { left: 0, top: 0, right: largeur, bottom: hauteur };
        AdjustWindowRectExForDpi(&mut r, STYLE, 0, 0, GetDpiForWindow(h));
        SetWindowPos(h, std::ptr::null_mut(), 0, 0, r.right - r.left, r.bottom - r.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
}

fn creer_fenetre(titre: &str) -> Result<HWND, String> {
    unsafe {
        let classe = large("ZikVST");
        let instance = GetModuleHandleW(std::ptr::null());
        let mut c: WNDCLASSW = std::mem::zeroed();
        c.lpfnWndProc = Some(procedure);
        c.hInstance = instance;
        c.hCursor = LoadCursorW(std::ptr::null_mut(), IDC_ARROW);
        c.lpszClassName = classe.as_ptr();
        RegisterClassW(&c); // échoue sans dommage la deuxième fois
        let h = CreateWindowExW(0, classe.as_ptr(), large(titre).as_ptr(), STYLE, CW_USEDEFAULT, CW_USEDEFAULT, 800, 600,
            std::ptr::null_mut(), std::ptr::null_mut(), instance, std::ptr::null());
        if h.is_null() { Err("impossible de créer la fenêtre".into()) } else { Ok(h) }
    }
}

impl Charge {
    fn ouvrir(&mut self) -> Result<(), String> {
        if let Some(h) = self.fenetre {
            unsafe {
                ShowWindow(h, SW_RESTORE);
                SetForegroundWindow(h);
            }
            return Ok(());
        }
        if !self.lien.has_editor() {
            return Err("ce VST n'a pas de fenêtre".into());
        }
        let h = creer_fenetre(&self.nom)?;
        unsafe {
            let _ = self.lien.set_editor_scale_factor(GetDpiForWindow(h) as f32 / 96.0);
            // par le lien de contrôle : le verrou que prend le fil du son n'est pas tenu
            if let Err(e) = self.lien.open_editor(WindowHandle::from_hwnd(h as *mut _)) {
                DestroyWindow(h);
                return Err(e.to_string());
            }
            if let Some(Ok((l, ht))) = self.lien.editor_size() {
                ajuster(h, l, ht);
            }
            ShowWindow(h, SW_SHOW);
            SetForegroundWindow(h);
        }
        self.fenetre = Some(h);
        Ok(())
    }

    fn fermer(&mut self) {
        if let Some(h) = self.fenetre.take() {
            let _ = self.lien.close_editor();
            unsafe { DestroyWindow(h) };
        }
    }

    /// Les réglages du VST, au format .vstpreset, en base64.
    fn etat(&self) -> Option<String> {
        let f = donnees().join("vst-etat.tmp");
        self.lien.save_vstpreset(&f).ok()?;
        let octets = std::fs::read(&f).ok()?;
        let _ = std::fs::remove_file(f);
        Some(base64::engine::general_purpose::STANDARD.encode(octets))
    }
}

fn risque(uid: Option<&str>) {
    dire(json!({ "t": "risque", "uid": uid }));
}

impl Hote {
    pub fn nouveau(envoi: Sender<Evenement>) -> Self {
        unsafe {
            OleInitialize(std::ptr::null());
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        }
        let _ = std::fs::create_dir_all(donnees());
        Hote { charges: HashMap::new(), liste: BTreeMap::new(), frequence: 48000.0, tempo: 120.0, envoi, recherche: false, attendent: Vec::new(), note: Instant::now() }
    }

    fn lancer_recherche(&mut self, tout_relire: bool) {
        if self.recherche {
            return;
        }
        self.recherche = true;
        let envoi = self.envoi.clone();
        std::thread::spawn(move || {
            let (trouves, refuses) = chercher(tout_relire);
            let _ = envoi.send(Evenement::Liste(trouves, refuses));
        });
    }

    pub fn liste_prete(&mut self, trouves: Vec<(PathBuf, Value)>, refuses: Vec<String>) {
        self.recherche = false;
        self.liste.clear();
        for (chemin, f) in trouves {
            self.liste.entry(f["uid"].as_str().unwrap_or("").into()).or_insert((chemin, f));
        }
        let fiches: Vec<&Value> = self.liste.values().map(|x| &x.1).collect();
        let noms: Vec<String> = dossiers().iter().map(|d| d.to_string_lossy().into_owned()).collect();
        dire(json!({ "t": "vst_liste", "liste": fiches, "refuses": refuses, "dossiers": noms }));
        for m in std::mem::take(&mut self.attendent) {
            self.mettre(&m);
        }
    }

    pub fn ordre(&mut self, m: &Value) {
        let slot = m["slot"].as_str().unwrap_or("").to_string();
        match m["t"].as_str().unwrap_or("") {
            "vst_liste" => self.lancer_recherche(m["relire"].as_bool().unwrap_or(false)),
            "vst" if !m["uid"].is_string() => self.retirer(&slot),
            "vst" if self.liste.is_empty() => {
                self.attendent.push(m.clone());
                self.lancer_recherche(false);
            }
            "vst" => self.mettre(m),
            "tempo" => {
                self.tempo = m["bpm"].as_f64().unwrap_or(120.0).clamp(20.0, 400.0);
                for (e, _) in self.charges.values() {
                    if let Some(a) = e.actif.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
                        let _ = a.plugin.set_tempo(self.tempo);
                    }
                }
            }
            "vst_fenetre" => {
                if let Some((_, c)) = self.charges.get_mut(&slot) {
                    risque(Some(&c.uid));
                    if let Err(e) = c.ouvrir() {
                        dire(json!({ "t": "vst_erreur", "slot": slot, "message": e }));
                    }
                    risque(None);
                }
            }
            "vst_etat" => self.envoyer_etat(&slot, m["n"].as_u64()),
            _ => {}
        }
    }

    fn envoyer_etat(&mut self, slot: &str, n: Option<u64>) {
        let Some((_, c)) = self.charges.get_mut(slot) else {
            dire(json!({ "t": "vst_etat", "slot": slot, "etat": null, "n": n }));
            return;
        };
        risque(Some(&c.uid));
        dire(json!({ "t": "vst_etat", "slot": slot, "uid": c.uid, "etat": c.etat(), "n": n }));
        c.a_noter = false;
        risque(None);
    }

    fn retirer(&mut self, slot: &str) {
        if let Some((e, mut c)) = self.charges.remove(slot) {
            risque(Some(&c.uid));
            c.fermer();
            // sorti sous verrou, détruit ensuite, sur ce fil
            let ancien = e.actif.lock().unwrap_or_else(|p| p.into_inner()).take();
            drop(ancien);
            risque(None);
        }
    }

    fn charger(&self, chemin: &Path, etat: Option<&[u8]>) -> Result<Plugin, String> {
        let texte = |e: vst3_host::Error| e.to_string();
        let mut hote = Vst3Host::builder().sample_rate(self.frequence).block_size(BLOC).input_channels(2).output_channels(2).build().map_err(texte)?;
        let mut p = hote.load_plugin(chemin).map_err(texte)?;
        let _ = p.set_tempo(self.tempo);
        if let Some(octets) = etat {
            let f = donnees().join("vst-charge.tmp");
            std::fs::write(&f, octets).map_err(|e| e.to_string())?;
            if let Err(e) = p.load_vstpreset(&f) {
                dire(json!({ "t": "erreur", "message": format!("réglages du VST non repris : {e}") }));
            }
            let _ = std::fs::remove_file(f);
        }
        p.start_processing().map_err(texte)?;
        Ok(p)
    }

    fn mettre(&mut self, m: &Value) {
        let slot = m["slot"].as_str().unwrap_or("").to_string();
        let uid = m["uid"].as_str().unwrap_or("").to_string();
        self.retirer(&slot);
        let echec = |message: String| dire(json!({ "t": "vst_ko", "slot": slot, "uid": uid, "message": message }));
        // jamais de chemin venu d'un morceau : seulement ce que la recherche a trouvé ici
        let Some((chemin, fiche)) = self.liste.get(&uid).cloned() else { return echec("absent de cet ordinateur".into()) };
        let etat = m["etat"].as_str().and_then(|t| base64::engine::general_purpose::STANDARD.decode(t).ok());
        risque(Some(&uid));
        let charge = self.charger(&chemin, etat.as_deref()).and_then(|p| Ok((p.control_link().ok_or("plugin sans lien de contrôle")?, p)));
        risque(None);
        match charge {
            Err(e) => echec(e),
            Ok((lien, p)) => {
                let latence = p.latency_samples();
                let fenetre = p.info().has_gui;
                let e = emplacement(&slot);
                let tampons = AudioBuffers::new(2, 2, BLOC, self.frequence);
                *e.actif.lock().unwrap_or_else(|p| p.into_inner()) = Some(Actif { plugin: p, tampons });
                let nom = fiche["nom"].as_str().unwrap_or("VST").to_string();
                dire(json!({ "t": "vst_ok", "slot": slot, "uid": uid, "nom": nom, "fenetre": fenetre, "latence": latence }));
                self.charges.insert(slot, (e, Charge { uid, nom, lien, fenetre: None, a_noter: false }));
            }
        }
    }

    /// La carte son ou un export change de fréquence : on recharge, avec les mêmes réglages.
    pub fn frequence(&mut self, f: f64) {
        let change = f != self.frequence;
        self.frequence = f;
        let places: Vec<(String, String, Option<String>)> =
            self.charges.iter().map(|(s, (_, c))| (s.clone(), c.uid.clone(), if change { c.etat() } else { None })).collect();
        for (slot, uid, etat) in places {
            if change {
                self.mettre(&json!({ "slot": slot, "uid": uid, "etat": etat }));
            } else if let Some((e, _)) = self.charges.get(&slot) {
                // nouveau graphe : aucune note ne doit rester tenue
                if let Some(a) = e.actif.lock().unwrap_or_else(|p| p.into_inner()).as_mut() {
                    let _ = a.plugin.midi_panic();
                }
            }
        }
    }

    pub fn occupe(&self) -> bool {
        !self.charges.is_empty()
    }

    /// À chaque tour de boucle : messages de Windows, fenêtres, demandes des plugins.
    pub fn tourner(&mut self) {
        unsafe {
            let mut m: MSG = std::mem::zeroed();
            while PeekMessageW(&mut m, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
                TranslateMessage(&m);
                DispatchMessageW(&m);
            }
        }
        let mut fermees = Vec::new();
        for (slot, (e, c)) in &mut self.charges {
            c.lien.service();
            c.a_noter |= c.lien.take_dirty();
            if let Some(h) = c.fenetre {
                if unsafe { GetWindowLongPtrW(h, GWLP_USERDATA) } == 1 {
                    c.fermer();
                    fermees.push(slot.clone());
                } else if let Some((l, ht)) = c.lien.take_editor_resize_request() {
                    ajuster(h, l, ht);
                }
            }
            if let Ok(mut a) = e.actif.try_lock() {
                if let Some(a) = a.as_mut() {
                    let _ = a.plugin.service_host_requests();
                }
            }
        }
        // réglages : à la fermeture de la fenêtre, et toutes les 10 s tant qu'elle reste ouverte
        if self.note.elapsed() >= Duration::from_secs(10) {
            self.note = Instant::now();
            fermees.extend(self.charges.iter().filter(|(_, (_, c))| c.fenetre.is_some()).map(|(s, _)| s.clone()));
        }
        for slot in fermees {
            self.envoyer_etat(&slot, None);
        }
    }
}
