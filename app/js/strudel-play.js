/* Zik.strudel : joue les motifs Strudel dans le moteur de Zik.
   Même contexte audio, même horloge (1 tour = 1 mesure du projet), sortie par le mixage de Zik,
   sons produits par superdough avec les kits, instruments et sons personnels de Zik. */
(function () {
'use strict';
const Zik = window.Zik = window.Zik || {};
const SCRIPT = (document.currentScript && document.currentScript.src) || location.href;
const BASE = new URL('../vendor/strudel/', SCRIPT).href;

/* nom Strudel -> voix de Zik */
const DRUMS = { bd: 'kick', sd: 'snare', cp: 'clap', hh: 'chh', oh: 'ohh', lt: 'tom', perc: 'perc', rd: 'ride' };
const INSTRUMENTS = ['piano', 'rhodes', 'bass', 'vibes', 'strings', 'kalimba'];
const LEVEL = { bus: 1, sample: 1.3 };
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

let lib = null, loading = null;
let engine = null, unlisten = null, attachedCtx = null, attaching = null;
let ctx = null;                 // contexte où superdough construit ses nœuds (direct, ou hors ligne pendant un export)
let session = null, current = null, pending = null, active = false, solo = false, volume = 0.8, exporting = false;
let refs = new Map();           // nom de son -> fonction qui donne les fichiers à charger
let userNames = [], libWatched = false;
const listeners = new Set();
const cuts = new Map();
/* pour l'éditeur : ce qui a été programmé, avec son heure (rien n'est gardé pendant un export) */
let notes = [], clock = [], analysed = new Set();
const analyserKeys = new Set();

const emit = (ev) => { for (const fn of listeners) try { fn(ev); } catch (e) { console.warn(e); } };
const report = (msg) => emit({ type: 'error', msg });

/* ---------- bibliothèque, chargée au premier usage ---------- */
function load() {
  if (lib) return Promise.resolve(lib);
  if (!loading) {
    loading = new Promise((ok, ko) => {
      const done = () => {
        lib = window.ZikStrudel;
        if (!lib) return ko(new Error('Strudel n’a pas pu être chargé.'));
        lib.sd.setLogger((msg) => {
          const m = String(msg);
          if (/error|not found/i.test(m)) report(translate(m));
        });
        ok(lib);
      };
      if (window.ZikStrudel) return done();
      const s = document.createElement('script');
      s.src = BASE + 'strudel.js';
      s.onload = done;
      s.onerror = () => { s.remove(); ko(new Error('Strudel n’a pas pu être chargé. Vérifiez la connexion puis réessayez.')); };
      document.head.append(s);
    });
    loading.catch(() => { loading = null; });
  }
  return loading;
}

function translate(m) {
  const unknown = /sound (\S+) not found/.exec(m);
  if (unknown) return 'Son inconnu : « ' + unknown[1] + ' ».';
  if (/expected hap\.value to be an object/.test(m)) return 'Un motif n’a pas de son : ajoutez .s("…") ou note("…").';
  return 'Strudel : ' + m.replace(/^\[\w+\]\s*(error:\s*)?/, '');
}

/* ---------- sons de Zik ---------- */
const slug = (name) => String(name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\.[a-z0-9]{2,4}$/, '')
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'son';

const buffer = (ref) => {
  const c = ctx, b = engine.cached(ref, c.sampleRate);
  return b || engine._decode(ref, c.sampleRate);
};

/* lit un tampon à la façon d'un son superdough : enveloppe, clip, coupure, vitesse */
function voice(t, value, onended, o) {
  const sd = lib.sd, c = ctx;
  let buf = o.buf;
  const speed = value.speed === undefined ? 1 : Number(value.speed);
  if (!buf || !speed) return undefined;
  if (speed < 0) buf = engine.reversed(buf);
  const src = c.createBufferSource();
  src.buffer = buf;
  const rate = o.rate * Math.abs(speed) * (value.unit === 'c' ? buf.duration : 1);
  src.playbackRate.value = rate;
  const begin = clamp(Number(value.begin) || 0, 0, 1), end = value.end === undefined ? 1 : clamp(Number(value.end), 0, 1);
  const offset = begin * buf.duration + (begin ? 0 : buf._onset || 0);
  const slice = Math.max(0.005, (end - begin) * buf.duration / rate);
  if (value.loop) {
    src.loop = true;
    src.loopStart = (value.loopBegin || 0) * buf.duration;
    src.loopEnd = (value.loopEnd === undefined ? 1 : value.loopEnd) * buf.duration;
  }
  const [attack, decay, sustain, release] = sd.getADSRValues([value.attack, value.decay, value.sustain, value.release],
    'linear', [o.attack, 0.001, 1, o.release]);
  // percussions : le son entier ; instruments : la durée de la note puis son relâchement
  let dur = o.held || value.clip != null || value.release != null || value.loop ? value.duration : slice;
  if (!value.loop && !(value.end === undefined && !o.held)) dur = Math.min(dur, slice);
  const env = c.createGain(), out = c.createGain(), level = c.createGain();
  level.gain.value = o.gain;
  src.connect(env); env.connect(level); level.connect(out);
  const stopAt = t + dur + release + 0.01;
  sd.getParamADSR(env.gain, attack, decay, sustain, release, 0, 1, t, t + dur, 'linear');
  sd.getPitchEnvelope(src.detune, value, t, t + dur);
  const vib = sd.getVibratoOscillator(src.detune, value, t);
  src.start(t, offset);
  src.stop(stopAt);
  const handle = {
    node: out, nodes: { source: [src], ...(vib && vib.nodes) },
    stop: (at) => src.stop(at)
  };
  const cut = value.cut !== undefined ? 'c' + value.cut : o.cut;
  if (cut) {
    const prev = cuts.get(cut);
    if (prev && prev.ctx === c && prev.end > t) {
      prev.gain.setValueAtTime(1, t);
      prev.gain.linearRampToValueAtTime(0, t + 0.008);
    }
    cuts.set(cut, { gain: out.gain, end: stopAt, ctx: c });
  }
  sd.onceEnded(src, () => {
    sd.releaseAudioNode(src);
    if (vib) vib.stop();
    env.disconnect(); level.disconnect(); out.disconnect();
    onended();
  });
  return handle;
}

const midiOf = (value, fallback) => {
  if (typeof value.freq === 'number') return 69 + 12 * Math.log2(value.freq / 440);
  if (typeof value.note === 'number') return value.note;
  if (typeof value.note === 'string') return lib.pattern.noteToMidi(value.note);
  return fallback;
};
const layerOf = (layers, value) => {
  if (value.n !== undefined) return ((Math.round(Number(value.n)) % layers.length) + layers.length) % layers.length || 0;
  const vel = value.velocity === undefined ? 1 : Number(value.velocity);
  const i = layers.findIndex((l) => vel <= l.vmax + 1e-6);
  return i < 0 ? layers.length - 1 : i;
};
const octave = (value) => Math.pow(2, Number(value.octave) || 0);

function drumSound(kitId, name) {
  const v = DRUMS[name], round = new Map();
  const find = () => {
    const p = engine.project || {};
    const own = !kitId && p.voices && p.voices[v] && p.voices[v].sample;
    if (own) return { own };
    const kit = engine.kit(kitId || p.kit) || engine.manifest.kits[0];
    return { kit, kv: kit && kit.voices && kit.voices[v] };
  };
  const refsOf = () => {
    const f = find();
    if (f.own) return [f.own];
    return f.kv ? f.kv.layers.flatMap((l) => l.files).map(Zik.refOf) : [];
  };
  const trigger = async (t, value, onended) => {
    const f = find();
    let ref = f.own, gain = 1;
    if (!ref) {
      if (!f.kv) return undefined;
      const li = layerOf(f.kv.layers, value), files = f.kv.layers[li].files;
      // tour de rôle calé sur le temps : l'export donne le même résultat que l'écoute
      const k = li + ':' + f.kit.id, n = round.get(k) || 0;
      round.set(k, n + 1);
      ref = Zik.refOf(files[n % files.length]);
      gain = (f.kv.gain || 1) * (f.kit.gain || 1);
    }
    const buf = await buffer(ref);
    const midi = midiOf(value, 36);
    return voice(t, value, onended, { buf, gain, rate: Math.pow(2, (midi - 36) / 12) * octave(value), attack: 0.001, release: 0.01,
      cut: name === 'hh' || name === 'oh' ? 'hat:' + (kitId || '') : null });
  };
  return { trigger, refsOf };
}

function instrumentSound(id) {
  const refsOf = () => {
    const inst = engine.instrument(id);
    return inst ? inst.zones.flatMap((z) => z.layers.flatMap((l) => l.files)).map(Zik.refOf) : [];
  };
  const trigger = async (t, value, onended) => {
    const inst = engine.instrument(id);
    if (!inst) return undefined;
    const midi = midiOf(value, 48) + 12 * (Number(value.octave) || 0);
    let z = inst.zones.find((q) => midi >= q.lo && midi <= q.hi);
    if (!z) z = inst.zones.reduce((a, b) => (Math.abs(b.root - midi) < Math.abs(a.root - midi) ? b : a));
    const files = z.layers[layerOf(z.layers, value)].files;
    const buf = await buffer(Zik.refOf(files[0]));
    return voice(t, value, onended, { buf, gain: (inst.gain || 1) * LEVEL.sample, rate: Math.pow(2, (midi - z.root) / 12),
      attack: 0.002, release: inst.release || 0.25, held: true });
  };
  return { trigger, refsOf };
}

function userSound(ref) {
  const trigger = async (t, value, onended) => {
    const buf = await buffer(ref);
    const meta = engine.meta.get(ref), rootNote = meta && meta.root != null ? meta.root : 60;
    const midi = midiOf(value, rootNote);
    return voice(t, value, onended, { buf, gain: 1, rate: Math.pow(2, (midi - rootNote) / 12) * octave(value), attack: 0.001, release: 0.02 });
  };
  return { trigger, refsOf: () => [ref] };
}

function register(name, s) {
  refs.set(name, s.refsOf);
  lib.sd.registerSound(name, s.trigger, { type: 'sample', zik: true });
}

async function registerUserSounds() {
  if (!Zik.library) return;
  const all = lib.sd.soundMap.get();
  for (const n of userNames) { delete all[n]; refs.delete(n); }
  userNames = [];
  let list = [];
  try { list = await Zik.library.list(); } catch (e) { console.warn(e); }
  for (const s of list) {
    if (s.hidden) continue;
    let name = slug(s.name), i = 2;
    if (lib.sd.soundMap.get()[name]) name += '_moi';
    while (lib.sd.soundMap.get()[name]) name = slug(s.name) + '_' + i++;
    userNames.push(name);
    register(name, userSound('user:' + s.id));
  }
}

async function registerSounds() {
  refs = new Map();
  lib.sd.registerSynthSounds();
  lib.sd.registerZZFXSounds();
  delete lib.sd.soundMap.get().bytebeat;
  await engine.loadManifest();
  for (const name of Object.keys(DRUMS)) {
    register(name, drumSound(null, name));
    for (const kit of engine.manifest.kits) register(kit.id.toLowerCase() + '_' + name, drumSound(kit.id, name));
  }
  for (const id of INSTRUMENTS) if (engine.instrument(id)) register(id, instrumentSound(id));
  await registerUserSounds();
  if (!libWatched && Zik.library && Zik.library.on) {
    libWatched = true;
    Zik.library.on(() => { if (engine && lib) registerUserSounds(); });
  }
}

/* ---------- branchement sur le moteur ---------- */
async function attach(theEngine) {
  await load();
  await theEngine.init();
  if (engine === theEngine && attachedCtx === theEngine.ctx) return;
  if (attaching) await attaching.catch(() => {});
  if (engine === theEngine && attachedCtx === theEngine.ctx) return;
  attaching = (async () => {
    await Zik.addWorklet(theEngine.ctx, BASE + 'worklets.js');
    if (unlisten) unlisten();
    drop(true);
    active = false; current = pending = null;
    engine = theEngine; ctx = engine.ctx; attachedCtx = ctx;
    lib.sd.setAudioContext(ctx);
    await registerSounds();
    unlisten = engine.onTransport(onTransport);
  })();
  await attaching;
}

/* la sortie de superdough : des bus stéréo qui arrivent sur l'entrée Strudel du mixage */
function makeController(context, input) {
  const out = context.createGain();
  out.gain.value = fader();
  out.connect(input);
  const c = Object.create(lib.sd.SuperdoughAudioController.prototype);
  c.audioContext = context;
  c.nodes = {}; c.buses = {};
  c.output = { connectToDestination: (node) => node.connect(out), reset() {}, disconnect() {} };
  return { ctrl: c, out };
}
const fader = () => LEVEL.bus * Math.pow(volume / 0.8, 2);

function open() {
  drop();
  session = makeController(ctx, engine.externalInput('strudel'));
  if (!exporting) lib.sd.setSuperdoughAudioController(session.ctrl);
}

/* coupe tout ce qui sonne ou attend de sonner */
function drop(now) {
  const s = session;
  session = null;
  notes = []; clock = [];
  cuts.clear();
  if (!s) return;
  const t = s.out.context.currentTime;
  s.out.gain.setValueAtTime(s.out.gain.value, t);
  s.out.gain.linearRampToValueAtTime(0, t + 0.03);
  setTimeout(() => {
    s.out.disconnect();
    for (const n of Object.values(s.ctrl.nodes)) try { n.disconnect(); } catch (e) { /* déjà débranché */ }
  }, now ? 0 : 80);
}

/* ---------- ce que l'on entend : sons à encadrer, tour en cours, dessins ---------- */
function live() {
  if (!engine || !engine.playing || !session) return null;
  const now = engine.heardTime();
  while (notes.length && notes[0].end < now - 0.05) notes.shift();
  while (clock.length > 1 && clock[1].time <= now) clock.shift();
  const c = clock[0];
  if (!c || c.time > now + 0.5) return null;
  return { program: c.program, cycle: c.cycle + (now - c.time) * c.cps,
    notes: notes.filter((n) => n.start <= now && n.end > now && n.program === c.program) };
}

/* dessins d'onde ou de spectre à l'écran : leurs notes sont aussi envoyées à un analyseur, le son ne change pas */
function setAnalysed(ids) { analysed = new Set(ids); }
function analysersFor(id) {
  if (!lib) return [];
  return [...analyserKeys].filter((k) => k.slice(4).split(',').includes(String(id))).map((k) => lib.sd.getAnalyserById(k, 8192));
}

/* mode Léger, à l'écoute seulement : la réverbération et le supersaw, comme ceux de la groovebox */
function lighten(note) {
  const max = Zik.perf.LIGHT;
  if (note.room > 0) note.roomsize = Math.min(Number(note.roomsize) || 2, max.reverb);
  if (note.s === 'supersaw') note.unison = Math.min(Number(note.unison) || 5, max.unison);
}

/* les notes d'une double croche : index depuis le départ, instant et durée donnés par le moteur */
function schedule(program, index, time, dur) {
  const begin = index / 16, cps = 1 / (16 * dur);
  program.cps.value = cps;
  const { haps, error } = lib && Zik.strudelRun.query(program, begin, (index + 1) / 16);
  const jobs = [];
  haps.sort((a, b) => a.whole.begin.valueOf() - b.whole.begin.valueOf());
  for (const hap of haps) {
    const value = hap.value;
    if (typeof value !== 'object' || value === null) {
      report('Un motif n’a pas de son : ajoutez .s("…") ou note("…").');
      break;
    }
    const at = hap.whole.begin.valueOf();
    const t = time + (at - begin) / cps;
    const note = { ...value };
    if (!exporting && engine.light) lighten(note);
    if (!exporting) {
      const marks = hap.context || {};
      const viz = (marks.zikViz || []).filter((id) => analysed.has(id));
      if (viz.length) {
        note.analyze = 'zik:' + viz.join(',');
        note.fft = 8;                 // 2^13 = 8192 échantillons, comme demandé à la lecture
        analyserKeys.add(note.analyze);
      }
      // en Léger, rien n'est gardé pour encadrer les sons : l'écran cède avant le son
      if (!engine.light && marks.locations && marks.locations.length && notes.length < 2000) {
        notes.push({ program, start: t, end: t + Math.max(0.08, hap.duration.valueOf() / cps), locations: marks.locations });
      }
    }
    jobs.push(lib.sd.superdough(note, t, hap.duration.valueOf() / cps, cps, at)
      .catch((e) => report(translate(String(e && e.message || e)))));
  }
  return { error, done: jobs.length ? Promise.all(jobs) : null };
}

function onTransport(ev) {
  if (ev.type === 'stop') { drop(); return; }
  if (!active) return;
  if (ev.type === 'start') {
    if (pending) { current = pending; pending = null; }
    open();
    engine.setExternalSolo(solo);
    emit({ type: 'swap' });
    return;
  }
  if (exporting || !session) return;
  if (pending && ev.index % 16 === 0) {
    const previous = current;
    current = pending; pending = null;
    if (previous) previous.previous = null;
    current.previous = previous;
    engine.setExternalSolo(solo);
    emit({ type: 'swap' });
  }
  if (!current) return;
  clock.push({ program: current, time: ev.time, cycle: ev.index / 16, cps: 1 / (16 * ev.dur) });
  if (clock.length > 64) clock.shift();
  const r = schedule(current, ev.index, ev.time, ev.dur);
  if (r.error) {
    report(r.error.msg);
    // le motif précédent reprend la main
    if (current.previous) { current = current.previous; schedule(current, ev.index, ev.time, ev.dur); }
  }
}

/* charge les sons utilisés par les premiers tours ; renvoie les noms inconnus */
async function preload(program) {
  const need = new Set(), unknown = new Set();
  let bare = false;
  const { haps } = Zik.strudelRun.query(program, 0, 8);
  const sounds = lib.sd.soundMap.get();
  for (const h of haps) {
    const v = h.value;
    if (!v || typeof v !== 'object') { bare = true; continue; }
    let s = v.s === undefined ? 'triangle' : String(v.s);
    if (['-', '~', '_'].includes(s)) continue;
    if (v.bank) s = v.bank + '_' + s;
    s = s.toLowerCase();
    if (!sounds[s]) unknown.add(s);
    else if (refs.has(s)) need.add(s);
  }
  const files = new Set([...need].flatMap((n) => refs.get(n)()));
  const list = [...files];
  let i = 0;
  const worker = async () => { while (i < list.length) await engine._decode(list[i++], ctx.sampleRate); };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (bare) return 'Un motif n’a pas de son : ajoutez .s("…") ou note("…").';
  return unknown.size ? 'Son inconnu : ' + [...unknown].map((s) => '« ' + s + ' »').join(', ') + '.' : null;
}

/* ---------- commandes ---------- */
/* programme compilé par Zik.strudelRun ; renvoie une erreur en français ou null */
async function play(program) {
  const problem = await preload(program);
  if (problem) return problem;
  active = true;
  if (engine.playing) {
    if (!session) open();
    pending = program;
  } else { current = program; pending = null; }
  emit({ type: 'state' });
  return null;
}

function stop() {
  active = false; current = pending = null;
  drop();
  if (engine) engine.setExternalSolo(false);
  emit({ type: 'state' });
}

function setSolo(on) {
  solo = !!on;
  if (engine && active) engine.setExternalSolo(solo);
}

function setVolume(v) {
  volume = clamp(Number(v), 0, 1);
  if (session) session.out.gain.setTargetAtTime(fader(), session.out.context.currentTime, 0.015);
}

/* pour l'export : le même enchaînement, hors ligne. null si Strudel ne joue pas. */
function exporter(now) {
  const program = pending || current;
  if (!active || !program || !engine || (now && now !== engine)) return null;
  let off = null;
  return {
    solo,
    async prepare(offline, input) {
      exporting = true;
      await Zik.addWorklet(offline, BASE + 'worklets.js');
      ctx = offline;
      lib.sd.setAudioContext(offline);
      off = makeController(offline, input);
      lib.sd.setSuperdoughAudioController(off.ctrl);
    },
    async step(index, time, dur) {
      const r = schedule(program, index, time, dur);
      if (r.done) await r.done;
      // les réverbérations de superdough se calculent à part : laisser le temps de les poser
      if (index % 16 === 0) await new Promise((ok) => setTimeout(ok, 60));
    },
    finish() {
      ctx = engine.ctx;
      cuts.clear();
      lib.sd.setAudioContext(ctx);
      lib.sd.setSuperdoughAudioController(session ? session.ctrl : null);
      exporting = false;
    }
  };
}

Zik.strudel = {
  load, attach, play, stop, setSolo, setVolume, exporter, live, setAnalysed, analysersFor,
  on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  get active() { return active; },
  get engine() { return engine; },
  get pending() { return !!pending; },
  get solo() { return solo; },
  get lib() { return lib; },
  get userNames() { return userNames.slice(); },
  DRUMS: Object.keys(DRUMS), INSTRUMENTS
};
})();
