/* Zik.importUI : fenêtres d'importation (fichiers, dossier, .zip, .sf2, paquet) et création d'un kit. */
(function () {
  'use strict';
  const Zik = window.Zik = window.Zik || {};

  /* u : outils fournis par ui.js (h, btn, opt, dialog, toast, refresh, kits, voiceName, useKit, useInstrument, audition) */
  let u = null, busy = false;
  const setup = tools => { u = tools; };
  const say = (e, other) => u.toast((e && e.message) || other);

  /* ---------- Choix de la source ---------- */
  function open() {
    const { h, btn } = u;
    u.dialog('Importer des sons', (body, d) => {
      d.id = 'importdlg';
      const status = h('p', { class: 'lbl', role: 'status', id: 'impstatus' });
      const ui = { d, status, after: h('div', { class: 'row', id: 'impafter' }) };
      const pick = (id, label, attrs, cls) => {
        const input = h('input', Object.assign({ type: 'file', id, hidden: true, onchange: () => {
          const files = Array.from(input.files);
          input.value = '';
          receive(files.map(f => ({ path: f.webkitRelativePath || f.name, file: f })), ui);
        } }, attrs));
        return [btn(label, { class: cls || 'btn', onclick: () => input.click() }), input];
      };
      const zone = h('div', { class: 'dropzone', id: 'impdrop' },
        h('p', { text: Zik.touch() ? 'Ajoutez des fichiers audio, une archive .zip ou une SoundFont .sf2.' : 'Déposez ici des fichiers, un dossier entier, une archive .zip ou une SoundFont .sf2.' }),
        h('div', { class: 'row imp-picks' },
          pick('imp-files', 'Fichiers audio', { multiple: true, accept: 'audio/*' }, 'btn on'),
          pick('imp-folder', 'Un dossier', { webkitdirectory: true, multiple: true }),
          pick('imp-zip', 'Une archive .zip', { accept: '.zip' }),
          pick('imp-sf2', 'Une SoundFont .sf2', { accept: '.sf2' }),
          pick('imp-pack', 'Un paquet .zikpack', { accept: '.zikpack' })));
      dropZone(zone, ui);
      body.append(zone, h('p', { class: 'lbl', text: 'Les sons restent sur cet appareil. Un dossier ou un .zip devient une banque (500 sons, 30 Mo par son et 300 Mo au plus).' }), status, ui.after);
    });
  }

  function dropZone(el, ui) {
    const has = e => e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    el.addEventListener('dragover', e => { if (has(e)) { e.preventDefault(); el.classList.add('drop'); } });
    el.addEventListener('dragleave', e => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
    el.addEventListener('drop', e => {
      if (!has(e)) return;
      e.preventDefault(); el.classList.remove('drop');
      Zik.banks.fromDrop(e.dataTransfer).then(list => receive(list, ui), err => say(err, 'Dossier illisible.'));
    });
  }

  /* entrées [{path, file}] venant d'un choix ou d'un dépôt */
  async function receive(entries, ui) {
    if (!entries.length) return;
    if (!Zik.library) return u.toast('La bibliothèque de sons est indisponible.');
    if (busy) return u.toast('Un import est déjà en cours.');
    busy = true;
    const status = t => { if (ui && ui.status) ui.status.textContent = t; };
    const progress = (i, n) => status('Lecture des sons : ' + (i + 1) + ' sur ' + n);
    if (ui && ui.after) ui.after.textContent = '';
    const banks = [], rest = [];
    let added = 0, ignored = 0;
    try {
      for (const e of entries) {
        const name = e.file.name;
        if (/\.zikpack$/i.test(name)) added += (await Zik.library.importPack(e.file)).length;
        else if (/\.sf2$/i.test(name)) await soundFont(e.file, ui);
        else if (/\.zip$/i.test(name)) {
          if (e.file.size > Zik.banks.LIMITS.totalBytes) throw new Error('Archive trop grosse : 300 Mo au plus.');
          const list = Zik.banks.readZip(await e.file.arrayBuffer());
          const r = await Zik.banks.importBank(list, name.replace(/\.zip$/i, '').slice(0, 76), progress);
          added += r.metas.length; ignored += r.ignored; if (r.bank) banks.push(r.bank);
        } else rest.push(e);
      }
      /* les fichiers d'un dossier forment une banque ; des fichiers isolés restent isolés */
      if (rest.length) {
        const folder = rest.some(e => e.path.replace(/^\//, '').includes('/'));
        if (folder) {
          const r = await Zik.banks.importBank(rest, null, progress);
          added += r.metas.length; ignored += r.ignored; if (r.bank) banks.push(r.bank);
        } else {
          const res = await Zik.library.addMany(rest.map(e => ({ file: e.file, name: e.file.name, kind: /loop|boucle/i.test(e.file.name) ? 'loop' : 'hit' })), progress);
          added += res.metas.length; ignored += res.failed.length;
          if (!res.metas.length) throw new Error('« ' + res.failed[0] + ' » est illisible, vide ou trop gros (30 Mo au plus).');
        }
      }
      await u.refresh();
      const msg = added ? added + ' son(s) importé(s)' + (banks.length ? ' dans « ' + banks.join(' », « ') + ' »' : '') + '.' + (ignored ? ' ' + ignored + ' fichier(s) ignoré(s).' : '') : '';
      status(msg);
      if (msg) u.toast(msg);
      if (ui && ui.after && banks.length) ui.after.append(u.btn('Créer un kit avec cette banque', { class: 'btn on', id: 'impkit', onclick: () => { ui.d.close(); kitDialog(banks[0]); } }));
    } catch (e) {
      status((e && e.message) || 'Import impossible.');
      say(e, 'Import impossible.');
      await u.refresh();
    } finally { busy = false; }
  }

  /* ---------- SoundFont ---------- */
  async function soundFont(file, from) {
    if (file.size > Zik.banks.LIMITS.sf2Bytes) throw new Error('SoundFont trop grosse : 200 Mo au plus.');
    const font = Zik.sf2.parse(await file.arrayBuffer());
    const { h, btn } = u;
    u.dialog('Presets de la SoundFont', (body, d) => {
      d.id = 'sf2dlg';
      const boxes = [];
      const search = h('input', { class: 'field', type: 'search', placeholder: 'Chercher un preset', 'aria-label': 'Chercher un preset', oninput: () => {
        const q = search.value.toLowerCase();
        for (const [, li, p] of boxes) li.hidden = !p.name.toLowerCase().includes(q);
      } });
      const list = h('ul', { class: 'list sf-list' }, font.presets.map(p => {
        const box = h('input', { type: 'checkbox', value: p.index });
        const li = h('li', null, h('label', { class: 'check' }, box, h('span', { text: p.name })), h('span', { class: 'lbl mono', text: p.bank + ':' + p.preset }));
        boxes.push([box, li, p]);
        return li;
      }));
      if (font.presets.length === 1) boxes[0][0].checked = true;
      const status = h('p', { class: 'lbl', role: 'status' });
      const go = btn('Importer les presets cochés', { class: 'btn on', id: 'sfgo', onclick: async () => {
        const chosen = boxes.filter(b => b[0].checked);
        if (!chosen.length) return u.toast('Cochez au moins un preset.');
        if (chosen.length > 16) return u.toast('16 presets à la fois au plus.');
        go.disabled = true;
        const done = [], errors = [];
        for (const [, , p] of chosen) {
          status.textContent = 'Import de « ' + p.name + ' »';
          try { done.push(await Zik.sf2.importPreset(font, p.index)); }
          catch (e) { errors.push((e && e.message) || p.name); }
        }
        await u.refresh();
        d.close();
        if (from && from.d && done.length) from.d.close();
        u.toast((done.length ? done.length + ' instrument(s) ajouté(s) : ' + done.map(x => x.name).join(', ') + '. Choisissez-les dans la liste des sons ou dans l’onglet Sons.' : '') + (errors.length ? ' ' + errors.join(' ') : ''));
      } });
      body.append(search, list, h('div', { class: 'row' }, go), status);
    });
  }

  /* ---------- Créer un kit ---------- */
  async function kitDialog(bank) {
    const metas = (await Zik.library.list()).filter(m => m.bank === bank && !m.hidden);
    if (!metas.length) return u.toast('Cette banque est vide.');
    const { h, btn, opt } = u;
    const proposed = Zik.banks.propose(metas);
    u.dialog('Créer un kit', (body, d) => {
      d.id = 'kitdlg';
      const name = h('input', { class: 'field grow', id: 'kitname', value: bank.slice(0, 60), maxlength: 60, 'aria-label': 'Nom du kit' });
      const fill = h('select', { class: 'select', id: 'kitfill' }, opt('', 'Rester muettes'), u.kits().filter(k => !k.user).map(k => opt(k.id, 'Prendre celles du kit ' + k.name)));
      const now = u.currentKit();
      fill.value = u.kits().some(k => k.id === now && !k.user) ? now : fill.options.length > 1 ? fill.options[1].value : '';
      const summary = h('p', { class: 'lbl', id: 'kitsum', role: 'status' });
      const selects = [];
      const sum = () => {
        summary.textContent = Zik.banks.VOICES.map(v => u.voiceName(v) + ' : ' + selects.filter(s => s[1].value === v).length).join(', ');
      };
      const rows = metas.slice().sort((a, b) => (proposed.has(b.id) - proposed.has(a.id)) || (a.cat || '').localeCompare(b.cat || '') || a.name.localeCompare(b.name, 'fr', { numeric: true })).map(m => {
        const sel = h('select', { class: 'select', 'aria-label': 'Voix de ' + m.name, onchange: sum }, opt('', 'Aucune'), Zik.banks.VOICES.map(v => opt(v, u.voiceName(v))));
        sel.value = proposed.get(m.id) || '';
        selects.push([m.id, sel]);
        const k = Zik.banks.marks(m.name);
        const info = [m.cat, k.vel != null ? 'force ' + k.vel : '', k.rr != null ? 'variante ' + k.rr : ''].filter(Boolean).join(', ');
        return h('li', { 'data-name': m.name }, btn('Écouter', { onclick: () => u.audition('user:' + m.id) }), h('span', { text: m.name }), h('span', { class: 'lbl', text: info }), sel);
      });
      const go = btn('Créer le kit', { class: 'btn on', id: 'kitgo', onclick: async () => {
        go.disabled = true;
        try {
          const def = await Zik.banks.createKit(name.value, new Map(selects.filter(s => s[1].value).map(s => [s[0], s[1].value])), fill.value);
          await u.refresh();
          d.close();
          u.useKit(def.id);
          u.toast('Kit « ' + def.name + ' » créé et choisi.');
        } catch (e) { go.disabled = false; say(e, 'Création impossible.'); }
      } });
      body.append(
        h('p', { text: 'Voici les voix reconnues d’après les noms. Corrigez au besoin. Plusieurs sons sur une même voix alternent ; des noms comme v1, v2 ou rr1, rr2 donnent des couches de force ou des variantes.' }),
        h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'kitname', text: 'Nom' }), name),
        h('div', { class: 'row' }, h('label', { class: 'lbl', for: 'kitfill', text: 'Voix sans son' }), fill),
        h('ul', { class: 'list kit-map' }, rows), summary, h('div', { class: 'row' }, go));
      sum();
    });
  }

  Zik.importUI = { setup, open, receive, kitDialog };
})();
