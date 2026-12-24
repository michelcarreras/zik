//! Habille les calculs de zik-calcul en processeurs du graphe.

use std::any::Any;

use serde_json::Value;
use web_audio_api::worklet::{AudioParamValues, AudioWorkletGlobalScope, AudioWorkletProcessor};
use web_audio_api::{AudioParamDescriptor, AutomationRate};
use zik_calcul::{forme, maitre, synthe};

fn entree<'a>(inputs: &'a [&[&[f32]]]) -> (Option<&'a [f32]>, Option<&'a [f32]>) {
    let e = inputs.first().copied().unwrap_or(&[]);
    let l = e.first().copied().filter(|c| !c.is_empty());
    let r = e.get(1).copied().filter(|c| !c.is_empty()).or(l);
    (l, r)
}

pub struct Synthe(synthe::Synthe);
impl AudioWorkletProcessor for Synthe {
    /// réglages et notes en JSON, fréquence
    type ProcessorOptions = (String, String, f64);
    fn constructor((params, events, sample_rate): Self::ProcessorOptions) -> Self {
        let lire = |s: &str| serde_json::from_str(s).unwrap_or(Value::Null);
        Synthe(synthe::Synthe::nouveau(synthe::Options { params: lire(&params), events: lire(&events), sample_rate }))
    }
    fn process<'a, 'b>(&mut self, _inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, scope: &'b AudioWorkletGlobalScope) -> bool {
        if let Some([l, r, ..]) = outputs.first_mut().map(|o| &mut **o) {
            self.0.traiter(scope.current_frame, l, r);
        }
        true
    }
    fn onmessage(&mut self, msg: &mut dyn Any) {
        if let Some(m) = msg.downcast_ref::<synthe::Message>() {
            self.0.message(m);
        }
    }
}

pub struct Glue(maitre::Glue);
impl AudioWorkletProcessor for Glue {
    type ProcessorOptions = f64;
    fn constructor(sr: f64) -> Self {
        Glue(maitre::Glue::nouveau(sr))
    }
    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], _p: AudioParamValues<'b>, _s: &'b AudioWorkletGlobalScope) -> bool {
        let (il, ir) = entree(inputs);
        if let Some([ol, or, ..]) = outputs.first_mut().map(|o| &mut **o) {
            self.0.traiter(il, ir, ol, or);
        }
        true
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
        vec![AudioParamDescriptor { name: "level".into(), default_value: -1.0, min_value: f32::MIN, max_value: f32::MAX, automation_rate: AutomationRate::A }]
    }
    fn process<'a, 'b>(&mut self, inputs: &'b [&'a [&'a [f32]]], outputs: &'b mut [&'a mut [&'a mut [f32]]], params: AudioParamValues<'b>, scope: &'b AudioWorkletGlobalScope) -> bool {
        let level = params.get("level");
        let (il, ir) = entree(inputs);
        if let Some([ol, or, ..]) = outputs.first_mut().map(|o| &mut **o) {
            if let Some(n) = self.0.traiter(&level, il, ir, ol, or) {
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
