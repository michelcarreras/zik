/* Téléphone : menu, une tâche par écran dans la groovebox, gros pads. L'ordinateur n'est pas concerné. */
'use strict';
(function () {
  const Zik = window.Zik = window.Zik || {};
  /* écran tactile et étroit (ou bas, téléphone couché) : une fenêtre d'ordinateur réduite garde sa mise en page */
  const mq = window.matchMedia('(pointer:coarse) and (max-width:759px), (pointer:coarse) and (max-height:500px)');
  Zik.phone = () => mq.matches;
  /* au doigt (téléphone ou tablette) : les textes ne parlent ni de clavier ni de souris */
  const coarse = window.matchMedia('(pointer:coarse)');
  Zik.touch = () => coarse.matches;

  const $ = s => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const button = (text, cls, onclick) => { const b = el('button', cls, text); b.type = 'button'; if (onclick) b.addEventListener('click', onclick); return b; };
  const root = document.documentElement;

  /* ---------- En-tête et menu ---------- */
  const moved = [];
  function move(node, to, before) {
    if (!node) return;
    const mark = document.createComment('tel');
    node.before(mark); to.insertBefore(node, before || null);
    moved.push([mark, node]);
  }
  let menu = null, menuBtn = null;
  function openMenu(on) {
    root.classList.toggle('m-open', !!on);
    if (menuBtn) menuBtn.setAttribute('aria-expanded', String(!!on));
    if (menu) menu.hidden = !on;
  }
  const closeMenu = () => openMenu(false);
  function buildMenu() {
    menu = el('div', 'm-menu'); menu.id = 'mmenu'; menu.hidden = true;
    menuBtn = button('Menu', 'btn m-menubtn', () => openMenu(menu.hidden));
    menuBtn.id = 'menubtn'; menuBtn.setAttribute('aria-expanded', 'false'); menuBtn.setAttribute('aria-controls', 'mmenu');
  }
  function enter() {
    root.classList.add('phone');
    if (!menu) buildMenu();
    const top = $('#top');
    top.append(menu, menuBtn);
    move($('#bpm') && $('#bpm').closest('.top-g'), top, menuBtn);
    move($('[data-mode]') && $('[data-mode]').closest('.seg'), top, menuBtn);
    move($('#undo'), top, menuBtn);
    move($('#status'), top, menuBtn);
    move($('.top-id'), menu);
    move($('.top-transport'), menu);
    move($('#swing').closest('.top-g'), menu);
    move($('#root').closest('.top-g'), menu);
    move($('.top-end'), menu);
    $('#export').addEventListener('click', closeMenu);
    move($('#importbtn'), menu);
    move($('#share'), menu);
    move($('.tabs .foot'), menu);
    menu.append(el('p', 'm-note m-only', 'L\u2019automation (la frise détaillée) se dessine sur ordinateur. Votre morceau sonne pareil ici.'));
    sections();
  }
  function leave() {
    openMenu(false);
    for (let i = moved.length - 1; i >= 0; i--) { const [mark, node] = moved[i]; mark.replaceWith(node); }
    moved.length = 0;
    if (menu) { menu.querySelectorAll('.m-only').forEach(n => n.remove()); menu.remove(); menuBtn.remove(); }
    root.classList.remove('phone', 'm-fine');
  }

  /* ---------- Groovebox : un écran à la fois ---------- */
  const SECTIONS = [['style', 'Style'], ['drums', 'Batterie'], ['notes', 'Notes'], ['song', 'Arrangement'], ['mix', 'Mixage']];
  let section = 'drums', voice = 'kick';
  function fineButton() {
    const b = button('Réglages fins', 'btn m-finebtn m-only', () => {
      const on = root.classList.toggle('m-fine');
      document.querySelectorAll('.m-finebtn').forEach(x => { x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); });
    });
    b.setAttribute('aria-pressed', 'false');
    return b;
  }
  function show(id) {
    section = id;
    const view = $('#view-groovebox');
    view.dataset.m = id;
    view.querySelectorAll('.m-nav button').forEach(b => { b.classList.toggle('on', b.dataset.s === id); b.setAttribute('aria-pressed', String(b.dataset.s === id)); });
    if (id === 'notes') { const lane = $('#lane'); if (lane) { const n = lane.querySelector('.note'); if (n) n.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } }
    window.scrollTo(0, 0);
  }
  function selectVoice(id) {
    voice = id;
    const drums = $('#drums');
    drums.querySelectorAll('.drow[data-row]').forEach(r => r.classList.toggle('m-cur', r.dataset.row === id));
    drums.querySelectorAll('.m-pad').forEach(p => { p.classList.toggle('on', p.dataset.p === id); p.setAttribute('aria-pressed', String(p.dataset.p === id)); });
  }
  function sections() {
    const view = $('#view-groovebox'), drums = $('#drums');
    if (!root.classList.contains('phone') || !view || !drums || view.querySelector('.m-nav')) return;
    const mark = (node, list) => { if (node) node.dataset.msec = list; };
    /* le style et les parties, répartis sur ordinateur, forment ici l'écran « Style » */
    const gen = el('section', 'panel row gen m-only'); gen.setAttribute('aria-label', 'Style');
    gen.append(el('h2', '', 'Style'));
    view.prepend(gen);
    move($('#stylebox'), gen);
    view.querySelectorAll('.part').forEach(p => move(p, gen));
    mark(gen, 'style');
    mark(view.querySelector('[aria-label="Motifs"]'), 'drums notes song');
    mark(view.querySelector('.arr'), 'song');
    mark(drums, 'drums');
    mark(view.querySelector('.melo-wrap'), 'notes');
    mark(view.querySelector('[aria-label="Console"]'), 'mix');
    mark(view.querySelector('.fx-wrap'), 'mix');

    const nav = el('nav', 'm-nav m-only'); nav.setAttribute('aria-label', 'Parties de la groovebox');
    for (const [id, name] of SECTIONS) { const b = button(name, 'btn', () => show(id)); b.dataset.s = id; nav.append(b); }
    view.prepend(nav);

    const pads = el('div', 'm-pads m-only'); pads.setAttribute('role', 'group'); pads.setAttribute('aria-label', 'Pads : jouer et choisir la voix');
    drums.querySelectorAll('.drow[data-row]').forEach(row => {
      const name = row.querySelector('.name');
      const b = button(name.textContent, 'm-pad');
      b.dataset.p = row.dataset.row;
      /* au contact pour la réactivité ; le clic sans souris (detail 0) fait sonner la voix */
      b.addEventListener('pointerdown', () => { selectVoice(b.dataset.p); name.click(); });
      b.addEventListener('click', e => { if (e.detail === 0) { selectVoice(b.dataset.p); name.click(); } });
      pads.append(b);
    });
    drums.prepend(pads);
    drums.append(el('p', 'm-note m-only', 'Touchez une case pour ajouter ou enlever un coup. Appui long sur un coup : force, chance et roulement.'));

    const console_ = view.querySelector('[aria-label="Console"] h2');
    if (console_) console_.after(fineButton());
    const sound = view.querySelector('.melo-wrap .sound');
    if (sound) sound.prepend(fineButton());
    const lane = $('#lane');
    if (lane) lane.closest('.melo').querySelector('.rollbox').before(el('p', 'm-note m-only', 'Touchez la grille pour poser une note, une note pour la choisir, deux fois pour l\u2019effacer.'));
    selectVoice(voice);
    show(section);
  }

  /* le synthé s'ouvre sur le carré de sons, le plus commode au doigt */
  if (mq.matches) { try { if (!localStorage.getItem('zik.synthview')) localStorage.setItem('zik.synthview', 'carre'); } catch (e) { /* stockage fermé */ } }

  window.addEventListener('DOMContentLoaded', () => {
    if (mq.matches) enter();
    const change = () => { if (mq.matches) enter(); else { leave(); document.querySelectorAll('#main .m-only').forEach(n => n.remove()); } };
    if (mq.addEventListener) mq.addEventListener('change', change);
    $('#tablist').addEventListener('click', () => { openMenu(false); setTimeout(() => { if (mq.matches) sections(); }, 0); });
    document.addEventListener('pointerdown', e => { if (menu && !menu.hidden && !e.target.closest('#mmenu,#menubtn,dialog')) openMenu(false); });
    document.addEventListener('click', e => { if (e.target.closest('#help,#settings,#importbtn,#share,#mmenu .link')) openMenu(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') openMenu(false); });
  });
})();
