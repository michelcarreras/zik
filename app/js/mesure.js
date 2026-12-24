/* Zik.mesure : statistiques de visite anonymes (nombre de visites et temps passé), sans accord préalable.
   Rien n'est écrit chez le visiteur, sauf son opposition ; le numéro de visite reste en mémoire.
   Le serveur (deploy/stats.php) calcule lui-même le temps et ne garde que des totaux par jour.
   L'opposition (mentions légales) n'entre pas dans « Tout sauvegarder » : elle vaut pour ce navigateur. */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});
  const KEY = 'zik.mesure', BEAT = 30000;

  let memory = false;         // si le stockage est refusé, l'opposition vaut le temps de la page
  let id = '';                // identifiant de la visite, gardé en mémoire seulement
  let timer = 0, sending = false, present = null;

  /* ni sur claude.ai, ni en local (fichier, adresse de la machine) */
  function eligible() {
    if (window.claude && window.claude.use) return false;
    if (!/^https?:$/.test(location.protocol)) return false;
    return !/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|0\.0\.0\.0)$|\.(local|localhost)$/.test(location.hostname);
  }
  /* la mesure existe-t-elle ici ? La question ne note rien sur le serveur. */
  function available() {
    if (!eligible()) return Promise.resolve(false);
    if (!present) {
      present = fetch('stats.php?etat=1', { credentials: 'omit' })
        .then(r => r.json()).then(j => !!(j && j.zik === 'stats' && j.ok)).catch(() => false);
    }
    return present;
  }

  /* le navigateur demande à ne pas être suivi (Global Privacy Control ou Do Not Track) */
  function signal() {
    return navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
  }
  function opposed() {
    try { return localStorage.getItem(KEY) === 'non'; } catch (e) { return memory; }
  }
  /* 'signal', 'non' (opposition) ou 'oui' (visite comptée) */
  function state() {
    return signal() ? 'signal' : memory || opposed() ? 'non' : 'oui';
  }

  function send(end) {
    if (state() !== 'oui') return stop();
    const fields = { action: 'battre', id };
    if (end) fields.fin = '1';
    fetch('stats.php', { method: 'POST', body: new URLSearchParams(fields), credentials: 'omit', keepalive: true }).catch(() => {});
  }
  /* le temps compte tant que l'onglet est visible ou que le son joue */
  function tick() {
    const app = Zik.app, playing = !!(app && app.engine && app.engine.playing);
    const active = document.visibilityState === 'visible' || playing;
    if (active) send(false);
    else if (sending) send(true);
    sending = active && !!timer;
  }
  function start() {
    if (timer || !eligible() || state() !== 'oui') return;
    if (!id) id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    timer = setInterval(tick, BEAT);
    tick();
  }
  function stop() {
    clearInterval(timer);
    timer = 0; sending = false;
  }

  /* la visite ne commence que si le serveur sait la compter */
  function begin() {
    if (state() === 'oui') available().then(ok => { if (ok) start(); });
  }
  /* counted : false pour s'opposer, true pour revenir */
  function set(counted) {
    memory = !counted;
    try {
      if (counted) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, 'non');
    } catch (e) { /* gardé en mémoire */ }
    if (counted) begin();
    else { stop(); id = ''; }
  }

  function init() {
    if (!eligible()) return;
    document.addEventListener('visibilitychange', () => { if (timer) tick(); });
    window.addEventListener('pagehide', () => { if (timer && sending) { send(true); sending = false; } });
    window.addEventListener('pageshow', e => { if (e.persisted && timer) tick(); });
    /* une opposition faite dans un autre onglet vaut aussitôt ici */
    window.addEventListener('storage', e => {
      if (e.key !== KEY && e.key !== null) return;
      memory = opposed();
      if (memory) { stop(); id = ''; } else begin();
    });
    begin();
  }

  Zik.mesure = { init, available, state, set };
})();
