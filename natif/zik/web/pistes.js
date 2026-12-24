/* Programme Windows : pistes en plus et effets sur chaque piste. Chargé juste après state.js, donc avant
   que le morceau sauvegardé ne soit relu. Jamais chargé par le site, qui ignore ces champs.
   Morceau : tracks = [{ id:'t1', name, kind:'melodie'|'accords' }], tseq (dernier numéro donné),
   motif[id] = 64 pas, sound/params/mix[id], fxchain = { piste|'master': [ {type, on, p:[…]} | {type:'vst'} ] } */
(() => {
'use strict';
const Zik = window.Zik, S = Zik.state, O = S.outils;
const { note, soundId, synthParams, cleanMod, cleanPoints, defaultMix, num, bool, str, obj, arr, own, int } = O;

const MAX_PISTES = 32, MAX_EFFETS = 12;
const ID = /^t[1-9]\d{0,3}$/;
const BASE = ['drums', 'bass', 'chords', 'lead', 'slices'];
const GENRES = { melodie: { role: 'lead', son: 'lead-glide', nom: 'Mélodie' }, accords: { role: 'chords', son: 'nappe-chaude', nom: 'Accords' } };

/* ---------- les effets : réglages [nom, min, max, défaut, pas, courbe, unité] ----------
   L'ordre des réglages est celui qu'attend calcul/src/effets.rs. */
const EFFETS = {
  egaliseur: { nom: 'Égaliseur', r: [['Graves', -12, 12, 0, 0.5, '', 'db'], ['Médiums', -12, 12, 0, 0.5, '', 'db'], ['Aigus', -12, 12, 0, 0.5, '', 'db'], ['Fréquence des médiums', 200, 5000, 1000, 1, 'log', 'hz']] },
  compresseur: { nom: 'Compresseur', r: [['Seuil', -40, 0, -18, 0.5, '', 'db'], ['Taux', 1, 20, 3, 0.1, '', 'x'], ['Attaque', 0.1, 100, 10, 0.1, 'log', 'ms'], ['Relâche', 20, 1000, 150, 1, 'log', 'ms'], ['Rattrapage', 0, 18, 3, 0.5, '', 'db']] },
  filtre: { nom: 'Filtre', r: [['Coupure', 30, 18000, 2000, 1, 'log', 'hz'], ['Résonance', 0, 1, 0.2, 0.01, '', 'pc'], ['Type', 0, 2, 0, 1, '', ['Passe-bas', 'Passe-haut', 'Passe-bande']]] },
  saturation: { nom: 'Saturation', r: [['Force', 0, 1, 0.4, 0.01, '', 'pc'], ['Brillance', 1000, 18000, 9000, 1, 'log', 'hz'], ['Dosage', 0, 1, 1, 0.01, '', 'pc']] },
  chorus: { nom: 'Chorus', r: [['Vitesse', 0.05, 5, 0.6, 0.01, 'log', 'hzl'], ['Profondeur', 0, 1, 0.5, 0.01, '', 'pc'], ['Dosage', 0, 1, 0.5, 0.01, '', 'pc']] },
  phaser: { nom: 'Phaser', r: [['Vitesse', 0.02, 5, 0.3, 0.01, 'log', 'hzl'], ['Profondeur', 0, 1, 0.8, 0.01, '', 'pc'], ['Retour', 0, 0.9, 0.4, 0.01, '', 'pc'], ['Dosage', 0, 1, 0.5, 0.01, '', 'pc']] },
  delai: { nom: 'Délai', r: [['Durée', 0, 3, 2, 1, '', ['1/16', '1/8', '1/8 pointée', '1/4']], ['Répétitions', 0, 0.9, 0.4, 0.01, '', 'pc'], ['Brillance', 500, 16000, 5000, 1, 'log', 'hz'], ['Dosage', 0, 1, 0.3, 0.01, '', 'pc']] },
  reverbe: { nom: 'Réverbe', r: [['Taille', 0, 1, 0.5, 0.01, '', 'pc'], ['Amorti', 0, 1, 0.5, 0.01, '', 'pc'], ['Dosage', 0, 1, 0.25, 0.01, '', 'pc']] }
};
const nouvelEffet = (type) => ({ type, on: true, p: EFFETS[type].r.map((r) => r[3]) });

const pistes = (p) => (p && Array.isArray(p.tracks) ? p.tracks : []);
const chaine = (p, piste) => (p && p.fxchain && p.fxchain[piste]) || [];
const aDesEffets = (p) => !!p && Object.values(p.fxchain || {}).some((c) => c.some((e) => e.type !== 'vst' && e.on));

function lireChaine(src) {
  const out = [];
  let vst = false;
  for (const e of arr(src).slice(0, MAX_EFFETS)) {
    const o = obj(e);
    if (o.type === 'vst') { if (!vst) out.push({ type: 'vst' }); vst = true; continue; }
    if (typeof o.type !== 'string' || !Object.prototype.hasOwnProperty.call(EFFETS, o.type)) continue;
    const def = EFFETS[o.type].r;
    out.push({ type: o.type, on: bool(o.on, true), p: def.map((r, i) => num(arr(o.p)[i], r[1], r[2], r[3])) });
  }
  return out;
}

function lireMix(src) {
  const m = obj(src), o = defaultMix();
  o.vol = num(m.vol, 0, 1, o.vol); o.pan = num(m.pan, -1, 1, o.pan);
  o.mute = bool(m.mute, false); o.solo = bool(m.solo, false);
  for (const k of ['rev', 'dly', 'duck', 'cut', 'drive']) o[k] = num(m[k], 0, 1, o[k]);
  return o;
}

/* à la fin de la validation d'un morceau : les champs en plus, lus dans la source (non fiable) */
S.ext.normaliser = (src, out) => {
  const liste = [], vus = new Set();
  for (const e of arr(src.tracks).slice(0, MAX_PISTES)) {
    const t = obj(e);
    if (typeof t.id !== 'string' || !ID.test(t.id) || vus.has(t.id)) continue;
    vus.add(t.id);
    const kind = t.kind === 'accords' ? 'accords' : 'melodie';
    liste.push({ id: t.id, name: str(t.name, 24, '').trim() || GENRES[kind].nom, kind });
  }
  const dernier = Math.max(int(src.tseq, 0, 9999, 0), ...liste.map((t) => +t.id.slice(1)));
  if (liste.length) out.tracks = liste;
  if (dernier) out.tseq = dernier;
  for (const t of liste) {
    const g = GENRES[t.kind];
    out.sound[t.id] = soundId(own(obj(src.sound), t.id), g.son);
    const pr = S.preset(out.sound[t.id]) || S.preset(g.son);
    out.params[t.id] = synthParams(own(obj(src.params), t.id), pr.p);
    out.mix[t.id] = lireMix(own(obj(src.mix), t.id));
    const genreNote = t.kind === 'accords' ? 'chords' : 'lead';
    out.patterns.forEach((pat, i) => {
      const s = obj(arr(src.patterns)[i]), a = arr(own(s, t.id));
      pat[t.id] = Array.from({ length: 64 }, (_, k) => note(a[k], genreNote));
      const details = obj(own(obj(s.mods), t.id));
      for (let k = 0; k < 64; k++) {
        const m = cleanMod(own(details, k), t.id);
        if (m && pat[t.id][k]) (pat.mods[t.id] || (pat.mods[t.id] = {}))[k] = m;
      }
    });
    for (const k of ['cut', 'vol']) {
      const c = cleanPoints(own(obj(src.auto), t.id + '.' + k), { min: 0, max: 1 });
      if (c.length) out.auto[t.id + '.' + k] = c;
    }
  }
  const effets = {};
  for (const piste of BASE.concat('master', liste.map((t) => t.id))) {
    const c = lireChaine(own(obj(src.fxchain), piste));
    if (c.length) effets[piste] = c;
  }
  if (Object.keys(effets).length) out.fxchain = effets;
  /* VST des pistes en plus : mêmes règles que state.js (jamais de chemin) */
  for (const t of liste) for (const place of [t.id, 'fx:' + t.id]) {
    const v = obj(own(obj(src.vst), place));
    if (typeof v.uid !== 'string' || !/^[A-Za-z0-9{}-]{1,64}$/.test(v.uid)) continue;
    out.vst = out.vst || {};
    out.vst[place] = { uid: v.uid, nom: str(v.nom, 80, 'VST') };
    if (typeof v.etat === 'string' && /^[0-9a-f]{64}$/.test(v.etat)) out.vst[place].etat = v.etat;
  }
};

/* après une modification : ce qui manque est complété, les restes d'une piste ôtée disparaissent */
S.ext.reparer = (cur, next, o) => {
  const ids = pistes(next).map((t) => t.id);
  for (const id of pistes(cur).map((t) => t.id).filter((x) => !ids.includes(x))) {
    for (const pat of next.patterns) { delete pat[id]; if (pat.mods) delete pat.mods[id]; }
    for (const k of ['sound', 'params', 'mix', 'fxchain']) if (next[k]) delete next[k][id];
    for (const k of ['cut', 'vol']) if (next.auto) delete next.auto[id + '.' + k];
    if (next.vst) { delete next.vst[id]; delete next.vst['fx:' + id]; }
  }
  /* le générateur refait des motifs sans connaître les pistes en plus : leurs notes restent */
  for (const id of ids) {
    next.patterns.forEach((pat, i) => {
      if (Array.isArray(pat[id])) return;
      const avant = o && o.generated && cur.patterns[i];
      if (avant && avant[id]) {
        pat[id] = structuredClone(avant[id]);
        if (avant.mods && avant.mods[id]) (pat.mods || (pat.mods = {}))[id] = structuredClone(avant.mods[id]);
      } else pat[id] = new Array(64).fill(null);
    });
  }
  if (next.fxchain) for (const k of Object.keys(next.fxchain)) if (!next.fxchain[k].length) delete next.fxchain[k];
};

/* les listes partagées suivent le morceau à l'écran */
S.ext.synchroniser = (p) => {
  const liste = pistes(p);
  for (const id of S.live.slice(3)) {
    delete S.roles[id]; delete S.names[id];
    delete Zik.song.TARGETS[id + '.cut']; delete Zik.song.TARGETS[id + '.vol'];
  }
  S.live.length = 3;
  const cles = Zik.steps.KEYS;
  for (let i = cles.length - 1; i >= 0; i--) if (ID.test(cles[i])) cles.splice(i, 1);
  for (const t of liste) {
    const id = t.id;
    S.live.push(id); cles.push(id);
    S.roles[id] = GENRES[t.kind].role; S.names[id] = t.name;
    Zik.song.TARGETS[id + '.cut'] = { name: t.name + ' : filtre', min: 0, max: 1, track: id, key: 'cut', mixer: (x) => x.mix[id].cut };
    Zik.song.TARGETS[id + '.vol'] = { name: t.name + ' : volume', min: 0, max: 1, track: id, key: 'vol', mixer: (x) => x.mix[id].vol };
  }
};

/* ---------- actions (utilisées par l'écran) : à appeler dans history.commit ---------- */
function ajouter(d, kind) {
  d.tracks = d.tracks || [];
  if (d.tracks.length >= MAX_PISTES) return null;
  const n = (d.tseq || 0) + 1, id = 't' + n, g = GENRES[kind] || GENRES.melodie;
  d.tseq = n;
  d.tracks.push({ id, name: g.nom + ' ' + (d.tracks.length + 2), kind: GENRES[kind] ? kind : 'melodie' });
  d.sound[id] = g.son;
  d.params[id] = Object.assign({}, S.preset(g.son).p);
  d.mix[id] = defaultMix();
  for (const pat of d.patterns) pat[id] = new Array(64).fill(null);
  return id;
}
const oter = (d, id) => { d.tracks = pistes(d).filter((t) => t.id !== id); };

Zik.pistes = { EFFETS, nouvelEffet, pistes, chaine, aDesEffets, ajouter, oter, MAX_PISTES, MAX_EFFETS };
})();
