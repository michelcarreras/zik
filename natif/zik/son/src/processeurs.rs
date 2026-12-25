//! Habille les calculs de zik-calcul en processeurs du graphe.

use std::any::Any;
use std::sync::Arc;

use serde_json::Value;
use web_audio_api::worklet::{AudioParamValues, AudioWorkletGlobalScope, AudioWorkletProcessor};
use web_audio_api::{AudioParamDescriptor, AutomationRate};
use zik_calcul::{effets, forme, maitre, synthe};

use crate::peloton::{Case, Peloton};

fn entree<'a>(inputs: &'a [&[&[f32]]]) -> (Option<&'a [f32]>, Option<&'a [f32]>) {
    let e = inputs.first().copied().unwrap_or(&[]);
    let l = e.first().copied().filter(|c| !c.is_empty());
    let r = e.get(1).copied().filter(|c| !c.is_empty()).or(l);
    (l, r)
}

/// Le synthé de calcul/, calculé avec les autres par le peloton (peloton.rs).
pub struct Synthe {
    case: Arc<Case>,
    peloton: Arc<Peloton>,
    fini: bool,
}
/// message « dispose » de la page : le processeur peut être retiré
pub struct Arret;
impl AudioWorkletProcessor for Synthe {
    /// réglages et notes en JSON, fréquence, peloton du contexte
    type ProcessorOptions = (String, String, f64, Arc<Peloton>);
    fn constructor((params, events, sample_rate, peloton): Self::ProcessorOptions) -> Self {
        let lire = |s: &str| serde_json::from_str(s).unwrap_or(Value::Null);
        let synthe = synthe::Synthe::nouveau(synthe::Options { params: lire(&params), events: lire(&events), sample_rate });
        Synthe { case: Case::nouvelle(synthe), peloton, fini: false }
    }
    fn process<'a, 'b>(&mut self, _inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, scope: &'b AudioWorkletGlobalScope) -> bool {
        if let Some([l, r, ..]) = outputs.first_mut().map(|o| &mut **o) {
            if !self.fini {
                self.peloton.tirer(&self.case, scope.current_frame, l, r);
            }
        }
        !self.fini
    }
    fn onmessage(&mut self, msg: &mut dyn Any) {
        if msg.is::<Arret>() {
            self.fini = true;
        }
        if let Some(m) = msg.downcast_ref::<synthe::Message>() {
            self.case.synthe().message(m);
        }
    }
}
impl Drop for Synthe {
    fn drop(&mut self) {
        self.case.abandonner();
    }
}

/// Un effet maison sur une piste (calcul/src/effets.rs).
pub struct Fx {
    e: effets::Effet,
    reste: u32,
    queue: u32,
}
/// réglages d'un effet envoyés par la page
pub struct ReglagesFx {
    pub p: Vec<f64>,
    pub bpm: f64,
}
impl AudioWorkletProcessor for Fx {
    /// genre, réglages, tempo, fréquence
    type ProcessorOptions = (String, Vec<f64>, f64, f64);
    fn constructor((genre, p, bpm, sr): Self::ProcessorOptions) -> Self {
        // temps pendant lequel l'effet continue de sonner après la dernière note (blocs de 128)
        let secondes = match genre.as_str() {
            "delai" => 30.0,
            "reverbe" => 12.0,
            _ => 0.5,
        };
        Fx { e: effets::Effet::nouveau(&genre, &p, bpm, sr), reste: 0, queue: (secondes * sr / 128.0) as u32 }
    }
    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, _s: &'b AudioWorkletGlobalScope) -> bool {
        let (il, ir) = entree(inputs);
        self.reste = if il.is_some() { self.queue } else { self.reste.saturating_sub(1) };
        if let Some([ol, or, ..]) = outputs.first_mut().map(|o| &mut **o) {
            match il {
                Some(c) if c.len() == ol.len() => ol.copy_from_slice(c),
                _ => ol.fill(0.0),
            }
            match ir {
                Some(c) if c.len() == or.len() => or.copy_from_slice(c),
                _ => or.fill(0.0),
            }
            if self.reste > 0 {
                self.e.traiter(ol, or);
            }
        }
        true
    }
    fn onmessage(&mut self, msg: &mut dyn Any) {
        if let Some(r) = msg.downcast_ref::<ReglagesFx>() {
            self.e.regler(&r.p, r.bpm);
        }
    }
}

/// Vumètre d'une piste : la crête, envoyée environ vingt fois par seconde. Ne produit aucun son.
pub struct Vu {
    crete: f32,
    compte: u32,
    pas: u32,
    dit: f32,
}
pub struct Crete(pub f32);
impl AudioWorkletProcessor for Vu {
    type ProcessorOptions = f64;
    fn constructor(sr: f64) -> Self {
        Vu { crete: 0.0, compte: 0, pas: (sr / 128.0 / 20.0) as u32, dit: 0.0 }
    }
    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, scope: &'b AudioWorkletGlobalScope) -> bool {
        for c in inputs.first().copied().unwrap_or(&[]) {
            for x in *c {
                self.crete = self.crete.max(x.abs());
            }
        }
        for o in outputs.iter_mut().flat_map(|o| o.iter_mut()) {
            o.fill(0.0);
        }
        self.compte += 1;
        if self.compte >= self.pas {
            self.compte = 0;
            // une piste qui reste muette ne dit rien
            if self.crete > 1e-4 || self.dit > 1e-4 {
                scope.post_message(Box::new(Crete(self.crete)));
                self.dit = self.crete;
            }
            self.crete = 0.0;
        }
        true
    }
}

pub struct Glue(maitre::Glue, bool);
impl AudioWorkletProcessor for Glue {
    type ProcessorOptions = f64;
    fn constructor(sr: f64) -> Self {
        Glue(maitre::Glue::nouveau(sr), false)
    }
    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, _s: &'b AudioWorkletGlobalScope) -> bool {
        let (il, ir) = entree(inputs);
        if let Some([ol, or, ..]) = outputs.first_mut().map(|o| &mut **o) {
            self.0.traiter(il, ir, ol, or);
        }
        !self.1
    }
    fn onmessage(&mut self, msg: &mut dyn Any) {
        if msg.is::<Arret>() {
            self.1 = true;
        }
    }
}

/// Volume et dosage du compresseur venant de la console.
pub struct Reglage {
    pub glue: Option<f64>,
    pub vol: Option<f64>,
}

pub struct Maitre(maitre::Maitre);
impl AudioWorkletProcessor for Maitre {
    type ProcessorOptions = maitre::OptionsMaitre;
    fn constructor(o: maitre::OptionsMaitre) -> Self {
        Maitre(maitre::Maitre::nouveau(o))
    }
    fn parameter_descriptors() -> Vec<AudioParamDescriptor> {
        // mêmes paramètres que zik-master dans worklets.js
        let p = |nom: &str, defaut: f32, automation_rate: AutomationRate| AudioParamDescriptor { name: nom.into(), default_value: defaut, min_value: f32::MIN, max_value: f32::MAX, automation_rate };
        use AutomationRate::{A, K};
        vec![p("level", -1.0, A), p("fxLow", 0.0, A), p("fxStop", 0.0, A), p("fxChop", 0.0, A), p("fxCrush", 0.0, A),
            p("fxStopDur", 0.5, K), p("fxChopPer", 0.125, K), p("fxChopOff", 0.0, K)]
    }
    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], params: AudioParamValues<'b>, scope: &'b AudioWorkletGlobalScope) -> bool {
        let level = params.get("level");
        let (low, stop, chop, crush) = (params.get("fxLow"), params.get("fxStop"), params.get("fxChop"), params.get("fxCrush"));
        let un = |nom: &str| params.get(nom).first().copied().unwrap_or(0.0) as f64;
        let gestes = maitre::Gestes {
            low: &low, stop: &stop, chop: &chop, crush: &crush,
            stop_dur: un("fxStopDur"), chop_per: un("fxChopPer"), chop_off: un("fxChopOff"), trame: scope.current_frame,
        };
        let (il, ir) = entree(inputs);
        if let Some([ol, or, ..]) = outputs.first_mut().map(|o| &mut **o) {
            if let Some(n) = self.0.traiter(&level, Some(&gestes), il, ir, ol, or) {
                scope.post_message(Box::new(n));
            }
        }
        true
    }
    fn onmessage(&mut self, msg: &mut dyn Any) {
        if let Some(r) = msg.downcast_ref::<Reglage>() {
            self.0.regler(r.glue, r.vol);
        }
    }
}

pub enum Saturation {
    Courbe(Vec<f32>),
    Sur(bool),
}

pub struct Forme {
    f: forme::Forme,
    reste: u32,
}
impl AudioWorkletProcessor for Forme {
    type ProcessorOptions = ();
    fn constructor(_: ()) -> Self {
        Forme { f: forme::Forme::nouvelle(), reste: 0 }
    }
    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, _s: &'b AudioWorkletGlobalScope) -> bool {
        let e = inputs.first().copied().unwrap_or(&[]);
        let present = e.first().is_some_and(|c| !c.is_empty());
        let silence = [0.0f32; 128];
        if let Some(out) = outputs.first_mut() {
            for (c, o) in out.iter_mut().enumerate().take(2) {
                let inp = e.get(c).or(e.first()).copied().filter(|x| !x.is_empty()).unwrap_or(&silence[..o.len()]);
                self.f.traiter(c, inp, o);
            }
        }
        // la queue du filtre est rendue avant que le nœud puisse être retiré
        self.reste = if present { 4 } else { self.reste.saturating_sub(1) };
        self.reste > 0
    }
    fn onmessage(&mut self, msg: &mut dyn Any) {
        if let Some(m) = msg.downcast_mut::<Saturation>() {
            match m {
                Saturation::Courbe(c) => self.f.courbe(c),
                Saturation::Sur(q) => self.f.surechantillonner(*q),
            }
        }
    }
}
