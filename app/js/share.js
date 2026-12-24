/* Zik.share : partage d'un morceau par lien. Le projet, réduit à ce qui diffère des valeurs par défaut,
   est compressé après le # de l'adresse : le navigateur n'envoie jamais cette partie au serveur.
   Un lien reçu est une donnée non fiable : tailles bornées, même validation que l'import d'un fichier. */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});
  const SITE = 'https://zik.tarkalys.com/';
  const VERSION = 1;
  const LINK_MAX = 200000;          // caractères après « #z1. »
  const JSON_MAX = 1500000;         // octets une fois décompressé
  const LONG = 4000, HUGE = 16000;  // seuils d'avertissement sur la longueur du lien
  const DEFAULT_KIT = 'neuf';

  /* ---------- Réduction ---------- */
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /* les clés de o qui diffèrent de ref, ou undefined */
  function diff(o, ref) {
    const out = {};
    for (const k in o) if (!ref || !eq(o[k], ref[k])) out[k] = o[k];
    return Object.keys(out).length ? out : undefined;
  }
  const trim = (a, empty) => {
    let n = a.length;
    while (n && a[n - 1] === empty) n--;
    return n ? a.slice(0, n) : undefined;
  };
  function slimNote(e) {
    if (!e) return e;
    const o = Object.assign({}, e);
    if (o.v === 0.8) delete o.v;
    if (o.len === 1) delete o.len;
    if (o.slide === false) delete o.slide;
    return o;
  }
  function slimPattern(p) {
    const out = {}, drums = {};
    if (p.bars !== 4) out.bars = p.bars;
    for (const v in p.drums) { const a = trim(p.drums[v], 0); if (a) drums[v] = a; }
    if (Object.keys(drums).length) out.drums = drums;
    for (const k of ['bass', 'chords', 'lead', 'slices']) { const a = trim(p[k].map(slimNote), null); if (a) out[k] = a; }
    if (p.mods && Object.keys(p.mods).length) out.mods = p.mods;
    if (p.hand) out.hand = true;
    if (p.name) out.name = p.name;
    return out;
  }
  /* Forme courte d'un projet : S.normalize() la relit telle quelle. Vérifiée, sinon projet entier. */
  function slim(project) {
    const S = Zik.state;
    const p = S.normalize(project), d = S.normalize({ patterns: [] });
    const out = { v: 1, patterns: p.patterns.map(slimPattern) };
    for (const k of ['name', 'style', 'bpm', 'swing', 'root', 'scale', 'kit', 'chain', 'auto', 'patches', 'code', 'strudel']) if (!eq(p[k], d[k])) out[k] = p[k];
    const set = (k, v) => { if (v && Object.keys(v).length) out[k] = v; };
    set('sound', diff(p.sound, d.sound));
    for (const k of ['fx', 'master', 'locks', 'slicer']) set(k, diff(p[k], d[k]));
    const each = (src, ref) => {
      const o = {};
      for (const t in src) { const x = diff(src[t], ref(t)); if (x) o[t] = x; }
      return o;
    };
    set('params', each(p.params, t => { const pr = S.preset(p.sound[t]); return pr ? pr.p : d.params[t]; }));
    set('mix', each(p.mix, t => d.mix[t]));
    set('voices', each(p.voices, v => d.voices[v]));
    return S.serialize(S.normalize(out)) === S.serialize(p) ? out : p;
  }

  /* ---------- Compression et base64url ---------- */
  const supported = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
  async function pipe(bytes, stream, max) {
    const w = stream.writable.getWriter();
    w.write(bytes).catch(() => {});
    w.close().catch(() => {});
    const r = stream.readable.getReader(), parts = [];
    let total = 0;
    for (;;) {
      const { done, value } = await r.read();
      if (done) break;
      total += value.length;
      if (max && total > max) { r.cancel().catch(() => {}); throw new RangeError('trop gros'); }
      parts.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const x of parts) { out.set(x, at); at += x.length; }
    return out;
  }
  function toText(u) {
    let s = '';
    for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  async function encode(project) {
    const bytes = new TextEncoder().encode(JSON.stringify(slim(project)));
    return 'z' + VERSION + '.' + toText(await pipe(bytes, new CompressionStream('deflate-raw')));
  }
  /* true si l'adresse porte un morceau (même d'une version inconnue) */
  const isLink = hash => /^#z\d{1,3}\./.test(String(hash));
  async function decode(hash) {
    const fail = m => new Error(m);
    const broken = 'Ce lien est abîmé ou incomplet. Demandez qu’on vous le renvoie en entier, ou le fichier du projet.';
    const m = /^#z(\d{1,3})\.([\s\S]*)$/.exec(String(hash));
    if (!m) throw fail(broken);
    if (+m[1] !== VERSION) throw fail('Ce lien vient d’une version plus récente de Zik byMdS : rechargez la page, puis rouvrez-le.');
    if (m[2].length > LINK_MAX) throw fail('Ce lien est trop long pour un morceau Zik byMdS : il n’a pas été ouvert.');
    /* des messageries ajoutent des espaces ou des retours à la ligne */
    const b64 = m[2].replace(/%(20|0A|0D)|\s/gi, '');
    if (!/^[A-Za-z0-9_-]+$/.test(b64) || b64.length % 4 === 1) throw fail(broken);
    if (!supported()) throw fail('Ce navigateur est trop ancien pour ouvrir un lien de partage : mettez-le à jour.');
    try {
      const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
      const bytes = await pipe(Uint8Array.from(bin, c => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), JSON_MAX);
      return Zik.state.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (e) {
      throw fail(e instanceof RangeError ? 'Ce lien cache un contenu bien trop gros pour un morceau : il n’a pas été ouvert.' : broken);
    }
  }
  /* depuis claude.ai, un fichier ou la machine, le lien vise le site public */
  function base() {
    const local = !/^https?:$/.test(location.protocol) || /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$|\.(local|localhost)$/.test(location.hostname);
    return local || (window.claude && window.claude.use) ? SITE : location.origin + location.pathname;
  }
  const link = async project => base() + '#' + await encode(project);

  /* ---------- Sons personnels : ils ne tiennent pas dans un lien ---------- */
  const userRef = x => typeof x === 'string' && x.startsWith('user:');
  const ownInst = x => /^smp:ui-/.test(x);
  const usesSlices = p => p.patterns.some(q => q.slices.some(Boolean));

  /* Remplace ce que has(identifiant) ne trouve pas, et dit quoi. */
  function replaceMissing(project, has, names) {
    const S = Zik.state, p = S.normalize(project), d = S.normalize({ patterns: [] }), said = [];
    if (/^uk-/.test(p.kit) && !has(p.kit)) { p.kit = DEFAULT_KIT; said.push('Batterie : le kit personnel est remplacé par le kit « Neuf ».'); }
    for (const v of S.VOICES) {
      const s = p.voices[v].sample;
      if (userRef(s) && !has(s.slice(5))) { p.voices[v].sample = null; said.push(names.voice(v) + ' : le son personnel est remplacé par celui du kit.'); }
    }
    for (const t of S.TRACKS) {
      const s = p.sound[t];
      if ((userRef(s) && !has(s.slice(5))) || (ownInst(s) && !has(s.slice(4)))) {
        p.sound[t] = d.sound[t];
        p.params[t] = Object.assign({}, S.preset(d.sound[t]).p);
        said.push(names.track(t) + ' : le son personnel est remplacé par le synthé « ' + S.preset(d.sound[t]).name + ' ».');
      }
    }
    const s = p.slicer.sample;
    if (userRef(s) && !has(s.slice(5))) {
      p.slicer.sample = null;
      if (usesSlices(p)) said.push('Découpe : le son découpé manque, les tranches sont muettes.');
    }
    return { project: p, said };
  }

  /* ---------- Interface ---------- */
  let u = null, busy = false, next = null;

  /* pistes qui perdraient leur son chez quelqu'un d'autre */
  async function personal(p) {
    const S = Zik.state, out = [];
    if (/^uk-/.test(p.kit)) out.push('Batterie (kit personnel)');
    for (const v of S.VOICES) if (userRef(p.voices[v].sample)) out.push(u.names.voice(v));
    for (const t of S.TRACKS) if (userRef(p.sound[t]) || ownInst(p.sound[t])) out.push(u.names.track(t));
    if (userRef(p.slicer.sample) && usesSlices(p)) out.push('Découpe');
    if (p.strudel && await u.strudelSounds(p.strudel)) out.push('Code Strudel');
    return out;
  }

  /* le programme Windows y dit ce que le lien ne porte pas (natif/zik/web/pistes.js) ; vide sur le site */
  const ext = {};

  async function open() {
    if (!supported()) return u.toast('Ce navigateur est trop ancien pour créer un lien : envoyez le fichier du projet.');
    const p = Zik.state.normalize(u.current());
    let mine = [], url;
    try { mine = await personal(p); url = await link(p); }
    catch (e) { console.warn(e); return u.toast('Le lien n’a pas pu être préparé : envoyez le fichier du projet.'); }
    u.dialog('Partager le morceau', (body, d) => {
      d.id = 'sharedlg';
      const { h, btn } = u;
      const showLink = () => {
        const area = h('textarea', { class: 'field mono', id: 'sharelink', readonly: true, 'aria-label': 'Lien du morceau' });
        area.value = url;
        const msg = h('p', { class: 'lbl', role: 'status', id: 'sharemsg' });
        const copy = btn('Copier', { id: 'sharecopy', class: 'btn accent', onclick: async () => {
          let ok = false;
          try { await navigator.clipboard.writeText(url); ok = true; }
          catch (e) {
            area.select();
            try { ok = document.execCommand('copy'); } catch (x) { /* copie à la main */ }
          }
          msg.textContent = ok ? 'Lien copié.' : 'Copie refusée par le navigateur : le lien est sélectionné, copiez-le à la main.';
        } });
        const long = url.length > LONG ? h('p', { id: 'sharelong', text: 'Ce lien est long (' + url.length.toLocaleString('fr-FR') + ' caractères) : certaines messageries coupent les longs liens. ' +
          (url.length > HUGE ? 'Pour ce morceau, mieux vaut envoyer le fichier du projet.' : 'Vérifiez qu’il arrive entier, ou envoyez le fichier du projet.') }) : null;
        body.replaceChildren(
          h('p', { text: 'Le morceau tient tout entier dans ce lien : son contenu ne passe pas par le serveur et rien n’y est gardé. Toute personne qui a le lien peut l’ouvrir.' }),
          area, h('div', { class: 'row' }, copy, url.length > LONG ? btn('Fichier du projet (.json)', { onclick: u.exportFile }) : null), msg);
        if (long) body.append(long);
        copy.focus();
      };
      const lost = ext.pertes ? ext.pertes(p) : [];
      if (!mine.length && !lost.length) return showLink();
      if (lost.length) body.append(
        h('p', { id: 'sharelost', text: 'Le lien ouvre le morceau sur le site, qui n’a pas tout ce que sait faire le programme. Ne suivront pas : ' + lost.join(', ') + '.' }),
        h('p', { text: 'Pour tout garder, envoyez le fichier du morceau à quelqu’un qui a Zik pour Windows.' }));
      if (mine.length) body.append(
        h('p', { id: 'sharewarn', text: 'Vos sons personnels ne tiennent pas dans un lien. Pistes concernées : ' + mine.join(', ') + '.' }),
        h('p', { text: 'La personne qui reçoit le lien entendra un son de remplacement, ou rien. Le fichier du projet, lui, emporte vos sons.' }));
      body.append(
        h('div', { class: 'row' }, btn('Fichier du projet (.json)', { id: 'sharefile', class: 'btn accent', onclick: u.exportFile }),
          btn('Partager quand même', { id: 'shareanyway', onclick: showLink })));
    });
  }

  /* retire le # pour qu'un rechargement ne rouvre pas le lien */
  function clearHash() {
    try { window.history.replaceState(null, '', location.pathname + location.search); }
    catch (e) { /* page isolée : l'adresse reste */ }
  }
  const notice = (title, ...texts) => u.dialog(title, (body, d) => {
    d.id = 'linkdlg';
    for (const t of texts) if (t) body.append(u.h('p', { text: t }));
    body.append(u.h('div', { class: 'row' }, u.btn('Fermer', { class: 'btn accent', onclick: () => d.close() })));
  });

  /* Garde le travail en cours sous un nom explicite. null : rien à garder ; lève si impossible. */
  function keep(incoming) {
    const S = Zik.state, now = S.normalize(u.current()), text = S.serialize(now);
    if (text === S.serialize(incoming) || text === S.serialize(S.normalize(S.create()))) return null;
    const when = new Date();
    const stamp = when.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) + ' à ' + when.toLocaleTimeString('fr-FR');
    const stem = (now.name || 'Sans titre').slice(0, 40) + ' (avant un lien, ' + stamp;
    const taken = new Set(S.listSaved().map(x => x.name));
    let name = stem + ')';
    for (let i = 2; taken.has(name); i++) name = stem + ', ' + i + ')';
    return S.saveAs(name, now).name;
  }

  async function receive(hash) {
    let got;
    try { got = await decode(hash); }
    catch (e) {
      clearHash();
      return notice('Lien illisible', e.message, 'Votre travail n’a pas été touché.');
    }
    const ids = new Set();
    try { if (Zik.library) for (const x of [...await Zik.library.list(), ...await Zik.library.defs()]) ids.add(x.id); }
    catch (e) { console.warn(e); }
    const { project, said } = replaceMissing(got, id => ids.has(id), u.names);
    u.closeDialogs();
    let kept = null, lost = false;
    try { kept = keep(project); }
    catch (e) {
      lost = true;
      const yes = await u.confirm('Un lien veut ouvrir « ' + project.name + ' », mais votre travail en cours ne peut pas être conservé. ' + e.message +
        ' Ouvrir quand même ? Le bouton Annuler, en haut, ne le rétablira que tant que la page reste ouverte.', 'Ouvrir quand même');
      if (!yes) { clearHash(); return u.toast('Lien non ouvert : votre travail est intact.'); }
    }
    u.load(project);
    clearHash();
    notice('Morceau reçu par lien', '« ' + project.name + ' » est ouvert.',
      kept ? 'Votre travail précédent est conservé sous « ' + kept + ' » (Réglages, Projets).'
        : lost ? 'Votre travail précédent n’a pas pu être enregistré : le bouton Annuler le rétablit.' : null,
      said.length ? 'Sons absents de cet ordinateur. ' + said.join(' ') : null,
      project.strudel.trim() ? 'Ce morceau contient du code Strudel. Il n’a pas été lancé : aucun code reçu ne s’exécute sans vous. Tant qu’il n’est pas appliqué (mode Avancé, onglet Code, Strudel, « Appliquer »), le son peut différer de celui entendu par la personne qui l’envoie.' : null);
  }

  /* un seul lien à la fois ; le dernier arrivé pendant ce temps passe ensuite */
  async function check() {
    if (!isLink(location.hash)) return;
    if (busy) { next = location.hash; return; }
    busy = true;
    let hash = location.hash;
    try {
      while (hash) { next = null; await receive(hash); hash = next; }
    } catch (e) { console.error(e); u.toast('Ce lien n’a pas pu être ouvert.'); }
    busy = false;
  }

  /* hooks : h, btn, dialog, confirm, toast, closeDialogs, current, load, exportFile, names, strudelSounds */
  function init(hooks) {
    u = hooks;
    window.addEventListener('hashchange', check);
    check();
  }

  Zik.share = { init, open, encode, decode, link, slim, isLink, replaceMissing, LINK_MAX, JSON_MAX, ext };
})();
