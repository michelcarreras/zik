/* Zik.perf : qualité du son en direct (Automatique, Léger, Complet). Le mode Léger ne touche qu'à la lecture :
   le projet ne change pas et les exports (WAV, pistes séparées, réenregistrement) restent en pleine qualité. */
(function () {
'use strict';
const Zik = (window.Zik = window.Zik || {});
const KEY = 'zik.qualite', REFUS = 'zik.qualite.non';

/* ce que le mode Léger allège (lu par engine.js) */
const LIGHT = { rate: 32000, latencyHint: 'playback', unison: 3, poly: 5, reverb: 1.6, horizon: 0.25 };

const get = (k) => { try { return window.localStorage.getItem(k); } catch (e) { return null; } };
const put = (k, v) => { try { window.localStorage.setItem(k, v); } catch (e) { /* le choix vaut pour cette visite */ } };

let kept = null;              // choix fait pendant la visite, si le stockage est refusé
const choice = () => { const v = get(KEY) || kept; return v === 'leger' || v === 'complet' ? v : 'auto'; };
function phone() {
  const uad = navigator.userAgentData;
  if (uad && uad.mobile) return true;
  if (/iPhone|iPod|Android.+Mobile/.test(navigator.userAgent)) return true;
  return !!(window.matchMedia && matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600);
}
const light = () => (choice() === 'auto' ? phone() : choice() === 'leger');

/* contexte audio du mode Léger ; un navigateur qui refuse la fréquence garde la sienne */
function context(AC) {
  try { return new AC({ latencyHint: LIGHT.latencyHint, sampleRate: LIGHT.rate }); }
  catch (e) { return new AC({ latencyHint: LIGHT.latencyHint }); }
}

/* ---------- branchement sur l'interface ---------- */
let ui = null;                // { h, btn, engine, restart }
/* relance le son si le mode voulu n'est plus celui qui joue */
function apply() {
  const e = ui && ui.engine();
  if (e && e.ctx && !!e.light !== light()) ui.restart();
}
function setChoice(v) { kept = v; put(KEY, v); closeOffer(); apply(); }

/* image suivante du vumètre et de la tête de lecture ; en Léger, une quinzaine à une vingtaine par seconde, et
   le navigateur ne compose rien entre deux */
function next(draw) {
  const e = ui && ui.engine();
  if (e && e.light) setTimeout(() => requestAnimationFrame(draw), 45);
  else requestAnimationFrame(draw);
}

/* ---------- Réglages ---------- */
function panel() {
  const h = ui.h;
  const sel = h('select', { class: 'select', id: 'qualite', onchange: () => setChoice(sel.value) },
    [['auto', 'Automatique'], ['leger', 'Léger'], ['complet', 'Complet']].map(([v, t]) => h('option', { value: v, text: t })));
  sel.value = choice();
  return h('section', { id: 'quality' }, h('h3', { text: 'Qualité du son' }),
    h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'qualite', text: 'Pendant la lecture' }), sel),
    h('p', { class: 'lbl', text: 'Léger saccade moins sur un téléphone ou un ordinateur modeste : aigus un peu moins ouverts, réverbe plus courte, son moins large, synthé plus simple (le carré de sons est plus mat), pads et clavier un peu moins immédiats. Dans Strudel, les sons qui jouent ne sont plus encadrés. ' +
      'Automatique choisit Léger sur téléphone. Les exports restent toujours en pleine qualité. Changer de mode arrête la lecture.' }));
}

/* ---------- craquements : proposer Léger, une seule fois ---------- */
let offer = null, watch = null, bad = [];
function closeOffer() { if (offer) { offer.remove(); offer = null; } }
function propose() {
  if (offer) return;
  const h = ui.h;
  offer = h('div', { class: 'panel perf-offre', id: 'perfoffer', role: 'status' },
    h('span', { text: 'Le son accroche sur cet appareil.' }),
    ui.btn('Passer en Léger', { id: 'perfyes', class: 'btn on', onclick: () => setChoice('leger') }),
    ui.btn('Non merci', { id: 'perfno', onclick: () => { put(REFUS, '1'); refused = true; closeOffer(); } }));
  document.body.append(offer);
}
let refused = false;
function stats(ctx) {
  const s = ctx.playbackStats || ctx.playoutStats;
  if (!s) return 0;
  return (s.underrunEvents !== undefined ? s.underrunEvents : s.fallbackFramesEvents) || 0;
}
/* Trois signes en douze secondes : sous-alimentations comptées par le navigateur, horloge audio qui
   prend du retard sur l'horloge réelle, ou notes programmées trop tard. */
function check() {
  const e = ui.engine();
  if (!e || !e.ctx || !e.playing || e.light || document.hidden || choice() !== 'auto' || refused || get(REFUS)) { watch = null; bad = []; return; }
  const now = { e, t: performance.now(), a: e.ctx.currentTime, late: e.late || 0, under: stats(e.ctx) };
  if (!watch || watch.e !== e) { watch = now; watch.since = now.t; return; }
  const wall = (now.t - watch.t) / 1000, since = watch.since;
  const slow = wall > 0.3 && (now.a - watch.a) / wall < 0.95;
  const sign = now.t - since > 3000 && (slow || now.late > watch.late || now.under > watch.under);   // le démarrage ne compte pas
  watch = now; watch.since = since;
  bad = bad.filter((t) => now.t - t < 12000);
  if (sign) bad.push(now.t);
  if (bad.length >= 3) propose();
}
function setup(x) {
  ui = x;
  setInterval(check, 500);
  /* revenir sur l'onglet : le navigateur a pu ralentir les horloges */
  document.addEventListener('visibilitychange', () => { watch = null; });
}

Zik.perf = { LIGHT, choice, phone, light, context, setup, apply, panel, next };
})();
