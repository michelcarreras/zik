//! Les synthés d'un même contexte sont calculés à plusieurs, sur plusieurs cœurs.
//!
//! Un synthé n'a pas d'entrée : sa sortie ne dépend que de ses notes et de ses réglages, et
//! web-audio-api les livre toujours entre deux blocs de 128, jamais pendant. Le premier synthé
//! appelé pour un bloc calcule donc tous ceux qui jouaient au bloc d'avant, avec l'aide de quelques
//! fils ; les suivants n'ont qu'à recopier leur sortie. Même son au bit près, sans retard ajouté.
//!
//! Aucune tâche ne déborde du bloc : le fil du son prend tout ce qui n'est pas pris, puis attend
//! (sans dormir) les seules tâches en cours. Une aide en retard ne coûte que son aide.

use std::cell::UnsafeCell;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicPtr, AtomicU32, AtomicU64, Ordering::*};
use std::sync::{Arc, Mutex};
use std::thread::Thread;
use std::time::{Duration, Instant};

use zik_calcul::synthe::Synthe;

const BLOC: usize = 128;
/// au-delà, les synthés en trop se calculent eux-mêmes
const PLACES: usize = 128;
/// en dessous, réveiller les aides coûte plus qu'il ne rapporte
const SEUIL: usize = 3;
const AUCUN: u64 = u64::MAX;

struct Etat {
    synthe: Synthe,
    l: [f32; BLOC],
    r: [f32; BLOC],
}

/// Un synthé et sa sortie. Alignée pour que deux cœurs ne se disputent pas la même ligne de cache.
#[repr(align(128))]
pub struct Case {
    etat: UnsafeCell<Etat>,
    /// dernier bloc demandé par le graphe
    demande: AtomicU64,
    /// bloc dont `etat.l` et `etat.r` portent la sortie
    fait: AtomicU64,
    inscrit: AtomicBool,
    mort: AtomicBool,
    casse: AtomicBool,
}
// `etat` n'est touché que par le fil du son entre les lots, et par le seul preneur de la tâche pendant un lot
unsafe impl Sync for Case {}

impl Case {
    pub fn nouvelle(synthe: Synthe) -> Arc<Case> {
        Arc::new(Case {
            etat: UnsafeCell::new(Etat { synthe, l: [0.0; BLOC], r: [0.0; BLOC] }),
            demande: AtomicU64::new(AUCUN),
            fait: AtomicU64::new(AUCUN),
            inscrit: AtomicBool::new(false),
            mort: AtomicBool::new(false),
            casse: AtomicBool::new(false),
        })
    }
    /// Le synthé, à n'utiliser que depuis le fil du son, entre deux blocs.
    #[allow(clippy::mut_from_ref)]
    pub fn synthe(&self) -> &mut Synthe {
        unsafe { &mut (*self.etat.get()).synthe }
    }
    pub fn abandonner(&self) {
        self.mort.store(true, Release);
    }
    fn calculer(&self, trame: u64) {
        let e = unsafe { &mut *self.etat.get() };
        if !self.casse.load(Relaxed) && catch_unwind(AssertUnwindSafe(|| e.synthe.traiter(trame, &mut e.l, &mut e.r))).is_err() {
            self.casse.store(true, Relaxed);
        }
        if self.casse.load(Relaxed) {
            e.l.fill(0.0);
            e.r.fill(0.0);
        }
        self.fait.store(trame, Release);
    }
}

struct Commun {
    /// numéro du lot (32 bits), nombre de tâches (16), prochaine à prendre (16)
    mot: AtomicU64,
    faites: AtomicU32,
    trame: AtomicU64,
    taches: [AtomicPtr<Case>; PLACES],
    fin: AtomicBool,
}

impl Commun {
    /// Prend et calcule des tâches du lot en cours tant qu'il en reste. Faux s'il n'y avait rien.
    fn servir(&self) -> bool {
        let mut servi = false;
        let mut mot = self.mot.load(Acquire);
        loop {
            let (nombre, suivante) = ((mot >> 16) & 0xffff, mot & 0xffff);
            if suivante >= nombre {
                return servi;
            }
            match self.mot.compare_exchange_weak(mot, mot + 1, AcqRel, Acquire) {
                Ok(_) => {
                    let case = self.taches[suivante as usize].load(Relaxed);
                    // le lot ne se ferme pas avant que cette tâche soit comptée
                    unsafe { &*case }.calculer(self.trame.load(Relaxed));
                    self.faites.fetch_add(1, Release);
                    servi = true;
                    mot = self.mot.load(Acquire);
                }
                Err(m) => mot = m,
            }
        }
    }
}

struct Aide {
    fil: Thread,
    dort: Arc<AtomicBool>,
}

struct Registre {
    cases: Vec<Arc<Case>>,
    lot: Vec<*const Case>,
    trame: u64,
    numero: u32,
}
// les pointeurs de `lot` ne servent que le temps d'un bloc
unsafe impl Send for Registre {}

pub struct Peloton {
    commun: Arc<Commun>,
    aides: Vec<Aide>,
    registre: Mutex<Registre>,
}

/// Nombre de fils d'aide : on laisse un cœur au fil du son et un au reste de la machine.
pub fn aides_conseillees() -> usize {
    if let Some(n) = std::env::var("ZIK_AIDES").ok().and_then(|v| v.parse::<usize>().ok()) {
        return n.min(15);
    }
    std::thread::available_parallelism().map_or(1, |n| n.get()).saturating_sub(2).min(3)
}

impl Peloton {
    /// `direct` : le son part sur la carte son, les aides ont la priorité du son.
    pub fn nouveau(direct: bool, aides: usize) -> Arc<Peloton> {
        let commun = Arc::new(Commun {
            mot: AtomicU64::new(0),
            faites: AtomicU32::new(0),
            trame: AtomicU64::new(0),
            taches: std::array::from_fn(|_| AtomicPtr::new(std::ptr::null_mut())),
            fin: AtomicBool::new(false),
        });
        let aides = (0..aides)
            .filter_map(|_| {
                let (c, dort) = (commun.clone(), Arc::new(AtomicBool::new(false)));
                let d = dort.clone();
                let fil = std::thread::Builder::new().name("zik-synthe".into()).spawn(move || aider(&c, &d, direct)).ok()?;
                Some(Aide { fil: fil.thread().clone(), dort })
            })
            .collect();
        Arc::new(Peloton { commun, aides, registre: Mutex::new(Registre { cases: Vec::with_capacity(PLACES), lot: Vec::with_capacity(PLACES), trame: AUCUN, numero: 0 }) })
    }

    /// La sortie de `case` pour le bloc qui commence à `trame`.
    pub fn tirer(&self, case: &Arc<Case>, trame: u64, l: &mut [f32], r: &mut [f32]) {
        if l.len() != BLOC || r.len() != BLOC {
            case.synthe().traiter(trame, l, r);
            return;
        }
        case.demande.store(trame, Relaxed);
        if case.fait.load(Acquire) != trame {
            self.lancer(case, trame);
        }
        let e = unsafe { &*case.etat.get() };
        l.copy_from_slice(&e.l);
        r.copy_from_slice(&e.r);
    }

    fn lancer(&self, case: &Arc<Case>, trame: u64) {
        let Ok(mut reg) = self.registre.try_lock().or_else(|_| self.registre.lock()) else { return case.calculer(trame) };
        if !case.inscrit.load(Relaxed) && !self.aides.is_empty() && reg.cases.len() < PLACES {
            case.inscrit.store(true, Relaxed);
            reg.cases.push(case.clone());
        }
        if reg.trame == trame || self.aides.is_empty() {
            return case.calculer(trame);
        }
        reg.trame = trame;
        reg.cases.retain(|c| !c.mort.load(Acquire));
        let Registre { cases, lot, numero, .. } = &mut *reg;
        lot.clear();
        lot.extend(cases.iter().filter(|c| !Arc::ptr_eq(c, case) && c.demande.load(Relaxed) == trame.wrapping_sub(BLOC as u64)).map(Arc::as_ptr));
        if lot.len() + 1 < SEUIL {
            return case.calculer(trame);
        }
        lot.truncate(PLACES - 1);
        lot.push(Arc::as_ptr(case));
        // les plus lourds d'abord : ils ne traînent pas en fin de bloc
        lot.sort_unstable_by_key(|&c| std::cmp::Reverse(unsafe { &*(*c).etat.get() }.synthe.charge()));
        let c = &*self.commun;
        for (place, &tache) in c.taches.iter().zip(lot.iter()) {
            place.store(tache as *mut Case, Relaxed);
        }
        c.trame.store(trame, Relaxed);
        c.faites.store(0, Relaxed);
        *numero = numero.wrapping_add(1);
        c.mot.store((*numero as u64) << 32 | (lot.len() as u64) << 16, SeqCst);
        // le fil du son en prend aussi : une aide de moins à réveiller que de tâches
        for a in self.aides.iter().take(lot.len() - 1) {
            if a.dort.swap(false, SeqCst) {
                a.fil.unpark();
            }
        }
        c.servir();
        let mut tours = 0u32;
        while c.faites.load(Acquire) < lot.len() as u32 {
            tours += 1;
            if tours > 20_000 {
                std::thread::yield_now();
            } else {
                std::hint::spin_loop();
            }
        }
    }
}

impl Drop for Peloton {
    fn drop(&mut self) {
        // sans les attendre : ce dernier abandon peut avoir lieu sur le fil du son
        self.commun.fin.store(true, SeqCst);
        for a in &self.aides {
            a.fil.unpark();
        }
    }
}

fn aider(c: &Commun, dort: &AtomicBool, direct: bool) {
    if direct {
        priorite_du_son();
    }
    // les mêmes arrondis que le fil du son (valeurs minuscules mises à zéro)
    let mut repos = Instant::now();
    while !c.fin.load(Relaxed) {
        if unsafe { no_denormals::no_denormals(|| c.servir()) } {
            repos = Instant::now();
        } else if repos.elapsed() < Duration::from_micros(80) {
            std::hint::spin_loop();
        } else {
            dort.store(true, SeqCst);
            let mot = c.mot.load(SeqCst);
            if (mot & 0xffff) >= ((mot >> 16) & 0xffff) && !c.fin.load(SeqCst) {
                std::thread::park_timeout(Duration::from_millis(200));
            }
            dort.store(false, SeqCst);
            repos = Instant::now();
        }
    }
}

/// Windows traite ce fil comme un fil du son (MMCSS « Pro Audio ») et ne le ralentit pas pour économiser.
fn priorite_du_son() {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::System::Threading::*;
        let nom: Vec<u16> = "Pro Audio".encode_utf16().chain(Some(0)).collect();
        let mut numero = 0u32;
        AvSetMmThreadCharacteristicsW(nom.as_ptr(), &mut numero);
        let etat = THREAD_POWER_THROTTLING_STATE { Version: THREAD_POWER_THROTTLING_CURRENT_VERSION, ControlMask: THREAD_POWER_THROTTLING_EXECUTION_SPEED, StateMask: 0 };
        SetThreadInformation(GetCurrentThread(), ThreadPowerThrottling, (&etat as *const THREAD_POWER_THROTTLING_STATE).cast(), std::mem::size_of_val(&etat) as u32);
    }
}

#[cfg(test)]
mod essais {
    use super::*;
    use serde_json::{json, Value};
    use zik_calcul::synthe::Options;

    fn synthe(k: usize) -> Arc<Case> {
        let notes: Vec<Value> = (0..40).map(|i| json!({ "type": "on", "t": i as f64 * 0.05, "n": 48 + (i * 7 + k * 3) % 24, "v": 0.8, "end": i as f64 * 0.05 + 0.2 })).collect();
        let params = json!({ "osc1": "saw", "osc2": "pulse", "mix2": 0.4, "uni": 1 + k % 5, "width": 0.8, "noise": 0.05, "cut": 900 + k * 300, "res": 0.3, "fenv": 2 });
        Case::nouvelle(Synthe::nouveau(Options { params, events: Value::Array(notes), sample_rate: 44100.0 }))
    }

    /// Des synthés ajoutés et retirés en cours de route : même sortie avec et sans aides, au bit près.
    #[test]
    fn meme_son_avec_des_aides() {
        let rendre = |aides| {
            let p = Peloton::nouveau(false, aides);
            let mut cases: Vec<(usize, Arc<Case>)> = (0..8).map(|k| (k, synthe(k))).collect();
            let mut sortie = vec![Vec::new(); 12];
            for bloc in 0..900u64 {
                if bloc == 200 {
                    cases.extend((8..12).map(|k| (k, synthe(k))));
                }
                if bloc == 400 {
                    cases.drain(2..6).for_each(|(_, c)| c.abandonner());
                }
                for (k, c) in &cases {
                    let (mut l, mut r) = ([0.0; BLOC], [0.0; BLOC]);
                    unsafe { no_denormals::no_denormals(|| p.tirer(c, bloc * 128, &mut l, &mut r)) };
                    sortie[*k].extend(l.iter().chain(&r).map(|x| x.to_bits()));
                }
            }
            sortie
        };
        let seul = rendre(0);
        assert!(seul.iter().all(|s| s.iter().any(|&x| x != 0)));
        for aides in [1, 3] {
            assert!(rendre(aides) == seul, "{aides} aides");
        }
    }
}
