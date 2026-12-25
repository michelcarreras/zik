//! Le graphe de son décrit par la page. web/pont.js imite Web Audio : chaque nœud créé,
//! branché ou réglé par engine.js arrive ici sous forme d'opération, et elle est rejouée
//! sur une implémentation de Web Audio en Rust.

use std::collections::HashMap;
use std::sync::mpsc::Sender;
use std::sync::Arc;

use base64::Engine as _;
use serde_json::{json, Value};
use web_audio_api::context::{AudioContext, BaseAudioContext, OfflineAudioContext};
use web_audio_api::node::*;
use web_audio_api::worklet::{AudioWorkletNode, AudioWorkletNodeOptions};
use web_audio_api::{AudioBuffer, AudioParam};

use zik_calcul::maitre::{Niveaux, OptionsMaitre};
use zik_calcul::synthe;

use crate::notes;
use crate::peloton::{self, Peloton};
use crate::processeurs::{Arret, Crete, Forme, Fx, Glue, Maitre, Reglage, ReglagesFx, Saturation, Synthe, Vu};
use crate::vst;

pub enum Contexte {
    Direct(AudioContext),
    HorsLigne(Option<OfflineAudioContext>),
}

macro_rules! avec {
    ($ctx:expr, $c:ident => $e:expr) => {
        match $ctx {
            Contexte::Direct($c) => $e,
            Contexte::HorsLigne(Some($c)) => $e,
            Contexte::HorsLigne(None) => return Err("rendu déjà fait".into()),
        }
    };
}

enum Noeud {
    Sortie(AudioDestinationNode),
    Gain(GainNode),
    Filtre(BiquadFilterNode),
    Retard(DelayNode),
    Panoramique(StereoPannerNode),
    Separer(ChannelSplitterNode),
    Joindre(ChannelMergerNode),
    Convolution(ConvolverNode),
    Source(Box<AudioBufferSourceNode>),
    Oscillateur(OscillatorNode),
    Analyse(AnalyserNode),
    Forme(AudioWorkletNode),
    Synthe(AudioWorkletNode),
    Glue(AudioWorkletNode),
    Maitre(AudioWorkletNode),
    Vst(AudioWorkletNode),
    Effet(AudioWorkletNode),
    Vu(AudioWorkletNode),
}

impl Noeud {
    fn audio(&self) -> &dyn AudioNode {
        match self {
            Noeud::Sortie(n) => n,
            Noeud::Gain(n) => n,
            Noeud::Filtre(n) => n,
            Noeud::Retard(n) => n,
            Noeud::Panoramique(n) => n,
            Noeud::Separer(n) => n,
            Noeud::Joindre(n) => n,
            Noeud::Convolution(n) => n,
            Noeud::Source(n) => n.as_ref(),
            Noeud::Oscillateur(n) => n,
            Noeud::Analyse(n) => n,
            Noeud::Forme(n) | Noeud::Synthe(n) | Noeud::Glue(n) | Noeud::Maitre(n) | Noeud::Vst(n) | Noeud::Effet(n) | Noeud::Vu(n) => n,
        }
    }
    fn param(&self, nom: &str) -> Option<&AudioParam> {
        Some(match (self, nom) {
            (Noeud::Gain(n), "gain") => n.gain(),
            (Noeud::Filtre(n), "frequency") => n.frequency(),
            (Noeud::Filtre(n), "Q") => n.q(),
            (Noeud::Retard(n), "delayTime") => n.delay_time(),
            (Noeud::Panoramique(n), "pan") => n.pan(),
            (Noeud::Source(n), "playbackRate") => n.playback_rate(),
            (Noeud::Source(n), "detune") => n.detune(),
            (Noeud::Oscillateur(n), "frequency") => n.frequency(),
            (Noeud::Maitre(n), p) => return n.parameters().get(p),
            _ => return None,
        })
    }
}

/// Ce qui revient à la page.
pub enum Retour {
    Fin(u32),
    Niveaux(Niveaux),
    /// crête d'une piste (nom, valeur)
    Crete(String, f32),
}

pub struct Graphe {
    pub ctx: Contexte,
    noeuds: HashMap<u32, Noeud>,
    sons: HashMap<u32, AudioBuffer>,
    retour: Sender<Retour>,
    pub analyseur: Option<u32>,
    /// les synthés de ce contexte, calculés à plusieurs
    peloton: Option<Arc<Peloton>>,
}

fn f32s(b64: &str) -> Vec<f32> {
    let octets = base64::engine::general_purpose::STANDARD.decode(b64).unwrap_or_default();
    octets.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}

fn nombres(v: &Value) -> Vec<f64> {
    v.as_array().into_iter().flatten().take(16).map(|x| x.as_f64().unwrap_or(0.0)).collect()
}

/// Rééchantillonnage droit : suffisant pour une queue de réverbération.
fn a_la_frequence(b: &AudioBuffer, frequence: f32) -> AudioBuffer {
    let pas = b.sample_rate() as f64 / frequence as f64;
    let longueur = ((b.length() as f64 / pas) as usize).max(1);
    let canaux = (0..b.number_of_channels()).map(|c| {
        let d = b.get_channel_data(c);
        (0..longueur).map(|i| {
            let x = i as f64 * pas;
            let (j, r) = (x as usize, x.fract() as f32);
            let a = d.get(j).copied().unwrap_or(0.0);
            a + (d.get(j + 1).copied().unwrap_or(a) - a) * r
        }).collect()
    }).collect();
    AudioBuffer::from(canaux, frequence)
}

fn options<C>(entrees: usize, processeur: C) -> AudioWorkletNodeOptions<C> {
    AudioWorkletNodeOptions {
        number_of_inputs: entrees,
        number_of_outputs: 1,
        output_channel_count: vec![2],
        parameter_data: HashMap::new(),
        processor_options: processeur,
        audio_node_options: AudioNodeOptions {
            channel_count: 2,
            channel_count_mode: ChannelCountMode::Explicit,
            channel_interpretation: ChannelInterpretation::Speakers,
        },
    }
}

impl Graphe {
    pub fn nouveau(ctx: Contexte, sons: HashMap<u32, AudioBuffer>, retour: Sender<Retour>) -> Result<Graphe, String> {
        let mut g = Graphe { ctx, noeuds: HashMap::new(), sons, retour, analyseur: None, peloton: None };
        let sortie = avec!(&g.ctx, c => c.destination());
        g.noeuds.insert(0, Noeud::Sortie(sortie));
        Ok(g)
    }

    /// Les sons déjà envoyés restent valables d'un graphe à l'autre.
    /// Ferme aussi le graphe : une AudioContext seulement lâchée continue de jouer (et de calculer).
    pub fn sons(self) -> HashMap<u32, AudioBuffer> {
        if let Contexte::Direct(c) = &self.ctx {
            c.close_sync();
        }
        self.sons
    }

    pub fn analyse(&mut self, tampon: &mut [f32]) -> bool {
        match self.analyseur.and_then(|id| self.noeuds.get_mut(&id)) {
            Some(Noeud::Analyse(a)) => {
                a.get_float_time_domain_data(tampon);
                true
            }
            _ => false,
        }
    }

    pub fn operation(&mut self, op: &[Value]) -> Result<(), String> {
        let texte = |i: usize| op.get(i).and_then(Value::as_str).unwrap_or("");
        let nombre = |i: usize| op.get(i).and_then(Value::as_f64).unwrap_or(0.0);
        let id = |i: usize| op.get(i).and_then(Value::as_u64).unwrap_or(u64::MAX) as u32;
        let nul = Value::Null;
        let arg = |i: usize| op.get(i).unwrap_or(&nul);
        match texte(0) {
            "new" => self.creer(id(1), texte(2), arg(3))?,
            "con" => {
                let (a, b) = (self.noeuds.get(&id(1)), self.noeuds.get(&id(2)));
                if let (Some(a), Some(b)) = (a, b) {
                    a.audio().connect_from_output_to_input(b.audio(), nombre(3) as usize, nombre(4) as usize);
                }
            }
            "dis" => {
                if let Some(a) = self.noeuds.get(&id(1)) {
                    match op.get(2).map(|_| self.noeuds.get(&id(2))) {
                        None => a.audio().disconnect(),
                        Some(Some(b)) => a.audio().disconnect_dest(b.audio()),
                        Some(None) => {}
                    }
                }
            }
            "free" => {
                self.noeuds.remove(&id(1));
            }
            "set" => self.regler(id(1), texte(2), arg(3)),
            "p" => {
                if let Some(p) = self.noeuds.get(&id(1)).and_then(|n| n.param(texte(2))) {
                    let (a, b, c) = (nombre(4) as f32, nombre(5), nombre(6));
                    match texte(3) {
                        "v" => { p.set_value(a); }
                        "sv" => { p.set_value_at_time(a, b.max(0.0)); }
                        "lin" => { p.linear_ramp_to_value_at_time(a, b.max(0.0)); }
                        "exp" => { p.exponential_ramp_to_value_at_time(a, b.max(0.0)); }
                        "tgt" => { p.set_target_at_time(a, b.max(0.0), c.max(0.0)); }
                        "cancel" => { p.cancel_scheduled_values(nombre(4).max(0.0)); }
                        "hold" => { p.cancel_and_hold_at_time(nombre(4).max(0.0)); }
                        _ => {}
                    }
                }
            }
            "start" => {
                let (quand, debut) = (nombre(2).max(0.0), nombre(3).max(0.0));
                let duree = op.get(4).and_then(Value::as_f64);
                match self.noeuds.get_mut(&id(1)) {
                    Some(Noeud::Source(s)) => match duree {
                        Some(d) => s.start_at_with_offset_and_duration(quand, debut, d),
                        None => s.start_at_with_offset(quand, debut),
                    },
                    Some(Noeud::Oscillateur(o)) => o.start_at(quand),
                    _ => {}
                }
            }
            "stop" => {
                let quand = nombre(2).max(0.0);
                match self.noeuds.get_mut(&id(1)) {
                    Some(Noeud::Source(s)) => s.stop_at(quand),
                    Some(Noeud::Oscillateur(o)) => o.stop_at(quand),
                    _ => {}
                }
            }
            "msg" => self.message(id(1), arg(2)),
            "pcm" => {
                let canaux: Vec<Vec<f32>> = arg(3).as_array().map(|a| a.iter().map(|c| f32s(c.as_str().unwrap_or(""))).collect()).unwrap_or_default();
                if canaux.first().is_some_and(|c| !c.is_empty()) {
                    self.sons.insert(id(1), AudioBuffer::from(canaux, nombre(2) as f32));
                }
            }
            "unpcm" => {
                self.sons.remove(&id(1));
            }
            autre => return Err(format!("opération inconnue : {autre}")),
        }
        Ok(())
    }

    fn creer(&mut self, id: u32, genre: &str, arg: &Value) -> Result<(), String> {
        let sr = avec!(&self.ctx, c => c.sample_rate()) as f64;
        let noeud = avec!(&self.ctx, c => match genre {
            "gain" => Noeud::Gain(c.create_gain()),
            "biquad" => Noeud::Filtre(c.create_biquad_filter()),
            "delay" => Noeud::Retard(c.create_delay(arg.as_f64().unwrap_or(1.0))),
            "panner" => Noeud::Panoramique(c.create_stereo_panner()),
            "splitter" => Noeud::Separer(c.create_channel_splitter(arg.as_u64().unwrap_or(2) as usize)),
            "merger" => Noeud::Joindre(c.create_channel_merger(arg.as_u64().unwrap_or(2) as usize)),
            "conv" => Noeud::Convolution(c.create_convolver()),
            "source" => {
                let s = c.create_buffer_source();
                let r = self.retour.clone();
                s.set_onended(move |_| { let _ = r.send(Retour::Fin(id)); });
                Noeud::Source(Box::new(s))
            }
            "osc" => {
                let o = c.create_oscillator();
                let r = self.retour.clone();
                o.set_onended(move |_| { let _ = r.send(Retour::Fin(id)); });
                Noeud::Oscillateur(o)
            }
            "analyser" => {
                self.analyseur = Some(id);
                Noeud::Analyse(c.create_analyser())
            }
            "shaper" => {
                let mut o = options(1, ());
                // le nombre de canaux suit l'entrée, comme un WaveShaper
                o.output_channel_count = Vec::new();
                o.audio_node_options.channel_count_mode = ChannelCountMode::Max;
                Noeud::Forme(AudioWorkletNode::new::<Forme>(c, o))
            }
            "zik-synth" => {
                let o = &arg["processorOptions"];
                let direct = matches!(self.ctx, Contexte::Direct(_));
                let peloton = self.peloton.get_or_insert_with(|| Peloton::nouveau(direct, peloton::aides_conseillees())).clone();
                let donnees = (o["params"].to_string(), o["events"].to_string(), sr, peloton);
                Noeud::Synthe(AudioWorkletNode::new::<Synthe>(c, options(0, donnees)))
            }
            "zik-vst" => {
                let o = &arg["processorOptions"];
                let instrument = o["instrument"].as_bool() == Some(true);
                let donnees = (o["slot"].as_str().unwrap_or("").to_string(), instrument, o["events"].to_string());
                Noeud::Vst(AudioWorkletNode::new::<vst::Processeur>(c, options(if instrument { 0 } else { 1 }, donnees)))
            }
            "zik-fx" => {
                let o = &arg["processorOptions"];
                let donnees = (o["type"].as_str().unwrap_or("").to_string(), nombres(&o["p"]), o["bpm"].as_f64().unwrap_or(120.0), sr);
                Noeud::Effet(AudioWorkletNode::new::<Fx>(c, options(1, donnees)))
            }
            "zik-vu" => {
                let piste = arg["processorOptions"]["piste"].as_str().unwrap_or("").to_string();
                let n = AudioWorkletNode::new::<Vu>(c, options(1, sr));
                let r = self.retour.clone();
                n.port().set_onmessage(move |msg| {
                    if let Ok(v) = msg.downcast::<Crete>() {
                        let _ = r.send(Retour::Crete(piste.clone(), v.0));
                    }
                });
                Noeud::Vu(n)
            }
            "zik-glue" => Noeud::Glue(AudioWorkletNode::new::<Glue>(c, options(1, sr))),
            "zik-master" => {
                let o = &arg["processorOptions"];
                let vumetre = o["meter"].as_bool() != Some(false);
                let m = OptionsMaitre { sample_rate: sr, glue: o["params"]["glue"].as_f64().unwrap_or(0.3), vol: o["params"]["vol"].as_f64().unwrap_or(1.0), vumetre };
                let n = AudioWorkletNode::new::<Maitre>(c, options(1, m));
                if vumetre {
                    let r = self.retour.clone();
                    n.port().set_onmessage(move |msg| {
                        if let Ok(v) = msg.downcast::<Niveaux>() {
                            let _ = r.send(Retour::Niveaux(*v));
                        }
                    });
                }
                Noeud::Maitre(n)
            }
            autre => return Err(format!("nœud inconnu : {autre}")),
        });
        self.noeuds.insert(id, noeud);
        Ok(())
    }

    fn regler(&mut self, id: u32, nom: &str, v: &Value) {
        let son = v.as_u64().and_then(|b| self.sons.get(&(b as u32)));
        let frequence = match &self.ctx {
            Contexte::Direct(c) => Some(c.sample_rate()),
            Contexte::HorsLigne(c) => c.as_ref().map(|c| c.sample_rate()),
        };
        let Some(n) = self.noeuds.get_mut(&id) else { return };
        match (nom, n) {
            ("cc", n) => n.audio().set_channel_count((v.as_u64().unwrap_or(2) as usize).clamp(1, 32)),
            ("ccm", n) => n.audio().set_channel_count_mode(match v.as_str() {
                Some("explicit") => ChannelCountMode::Explicit,
                Some("clamped-max") => ChannelCountMode::ClampedMax,
                _ => ChannelCountMode::Max,
            }),
            ("type", Noeud::Filtre(f)) => f.set_type(match v.as_str() {
                Some("highpass") => BiquadFilterType::Highpass,
                Some("allpass") => BiquadFilterType::Allpass,
                Some("bandpass") => BiquadFilterType::Bandpass,
                Some("notch") => BiquadFilterType::Notch,
                Some("peaking") => BiquadFilterType::Peaking,
                Some("lowshelf") => BiquadFilterType::Lowshelf,
                Some("highshelf") => BiquadFilterType::Highshelf,
                _ => BiquadFilterType::Lowpass,
            }),
            ("curve", Noeud::Forme(f)) => f.port().post_message(Saturation::Courbe(f32s(v.as_str().unwrap_or("")))),
            ("oversample", Noeud::Forme(f)) => f.port().post_message(Saturation::Sur(v.as_str() != Some("none"))),
            ("buffer", Noeud::Source(s)) => {
                if let Some(b) = son {
                    s.set_buffer(b.clone());
                }
            }
            ("buffer", Noeud::Convolution(c)) => {
                // la convolution exige la fréquence du contexte (sinon elle fait tomber le moteur)
                if let (Some(b), Some(f)) = (son, frequence) {
                    c.set_buffer(if b.sample_rate() == f { b.clone() } else { a_la_frequence(b, f) });
                }
            }
            ("loop", Noeud::Source(s)) => s.set_loop(v.as_bool().unwrap_or(false)),
            ("loopStart", Noeud::Source(s)) => s.set_loop_start(v.as_f64().unwrap_or(0.0)),
            ("loopEnd", Noeud::Source(s)) => s.set_loop_end(v.as_f64().unwrap_or(0.0)),
            ("fftSize", Noeud::Analyse(a)) => a.set_fft_size(v.as_u64().unwrap_or(2048) as usize),
            _ => {}
        }
    }

    /// Message destiné à un processeur (le « port » des worklets).
    fn message(&mut self, id: u32, m: &Value) {
        match (self.noeuds.get(&id), m["type"].as_str().unwrap_or("")) {
            (Some(Noeud::Vst(n)), t) => n.port().post_message(match t {
                "events" => notes::Message::Evenements(notes::evenements(&m["events"])),
                "bend" => notes::Message::Molette(m["v"].as_f64().unwrap_or(0.0)),
                "release" => notes::Message::Relacher,
                _ => return,
            }),
            (Some(Noeud::Synthe(n)), "dispose") | (Some(Noeud::Glue(n)), "dispose") => n.port().post_message(Arret),
            (Some(Noeud::Synthe(n)), t) => {
                let msg = match t {
                    "events" => synthe::Message::Evenements(synthe::evenements(&m["events"])),
                    "bend" => synthe::Message::Bend(m["v"].as_f64().unwrap_or(0.0)),
                    "params" => synthe::Message::Reglages(m["p"].clone()),
                    "release" => synthe::Message::Relacher,
                    _ => return,
                };
                n.port().post_message(msg);
            }
            (Some(Noeud::Effet(n)), "params") => {
                n.port().post_message(ReglagesFx { p: nombres(&m["p"]), bpm: m["bpm"].as_f64().unwrap_or(120.0) });
            }
            (Some(Noeud::Maitre(n)), "params") => {
                n.port().post_message(Reglage { glue: m["p"]["glue"].as_f64(), vol: m["p"]["vol"].as_f64() });
            }
            _ => {}
        }
    }

    /// Une touche enfoncée part au synthé sans attendre la page.
    pub fn jouer(&mut self, synthe_id: u32, note: u8, force: u8) -> bool {
        let ev = json!([{ "type": "on", "t": 0, "n": note, "v": force as f64 / 127.0, "key": note }]);
        match self.noeuds.get(&synthe_id) {
            Some(Noeud::Synthe(n)) => n.port().post_message(synthe::Message::Evenements(synthe::evenements(&ev))),
            Some(Noeud::Vst(n)) => n.port().post_message(notes::Message::Evenements(notes::evenements(&ev))),
            _ => return false,
        }
        true
    }

    /// Rendu hors ligne (essais de comparaison).
    pub fn rendre(&mut self) -> Result<Value, String> {
        let Contexte::HorsLigne(c) = &mut self.ctx else { return Err("pas un contexte hors ligne".into()) };
        let mut c = c.take().ok_or("rendu déjà fait")?;
        let son = c.start_rendering_sync();
        let canaux: Vec<String> = (0..son.number_of_channels())
            .map(|i| {
                let octets: Vec<u8> = son.get_channel_data(i).iter().flat_map(|x| x.to_le_bytes()).collect();
                base64::engine::general_purpose::STANDARD.encode(octets)
            })
            .collect();
        Ok(json!({ "t": "rendu", "canaux": canaux }))
    }
}
