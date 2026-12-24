/* Zik.library : bibliothèque des sons de l'utilisateur (IndexedDB, repli en mémoire). */
(function () {
  'use strict';
  var Zik = window.Zik = window.Zik || {};

  var MAX_BYTES = 30 * 1024 * 1024;
  var MAX_PACK_SOUNDS = 200;
  var MAX_PACK_BYTES = 300 * 1024 * 1024;
  var MAX_HEADER = 1024 * 1024;
  var MAGIC = 'ZIKPACK1';
  var KINDS = ['hit', 'loop', 'tone'];
  var listeners = [];
  var mem = { meta: new Map(), data: new Map(), defs: new Map() };
  var dbPromise = null;

  /* ---------- Stockage ---------- */
  // Renvoie la base, ou null si IndexedDB est indisponible (iframe isolée, navigation privée).
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      var done = false;
      function finish(db) {
        if (done) { if (db) db.close(); return; }
        done = true;
        api.persistent = !!db;
        resolve(db);
      }
      try {
        var req = window.indexedDB.open('zik-sons', 2);
        req.onupgradeneeded = function () {
          var names = req.result.objectStoreNames;
          if (!names.contains('meta')) req.result.createObjectStore('meta', { keyPath: 'id' });
          if (!names.contains('data')) req.result.createObjectStore('data');
          if (!names.contains('defs')) req.result.createObjectStore('defs', { keyPath: 'id' });
        };
        req.onsuccess = function () { req.result.onversionchange = function () { req.result.close(); }; finish(req.result); };
        req.onerror = function (e) { if (e && e.preventDefault) e.preventDefault(); finish(null); };
        setTimeout(function () { finish(null); }, 3000);
      } catch (e) { finish(null); }
    });
    return dbPromise;
  }

  function tx(db, mode, run) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction(['meta', 'data'], mode), out;
      try { out = run(t.objectStore('meta'), t.objectStore('data')); }
      catch (e) {
        try { t.abort(); } catch (x) { /* déjà close */ }
        return reject(new Error(e && e.name === 'QuotaExceededError' ? 'Il n\'y a plus de place pour enregistrer des sons dans ce navigateur.'
          : 'Le navigateur n\'a pas pu enregistrer le son.'));
      }
      t.oncomplete = function () { resolve(out && out.result); };
      t.onabort = t.onerror = function () {
        var full = t.error && t.error.name === 'QuotaExceededError';
        reject(new Error(full ? 'Il n\'y a plus de place pour enregistrer des sons dans ce navigateur.'
          : 'Le navigateur n\'a pas pu enregistrer le son.'));
      };
    });
  }

  function writeMany(records) {
    return openDb().then(function (db) {
      if (!db) {
        records.forEach(function (r) { mem.meta.set(r.meta.id, r.meta); mem.data.set(r.meta.id, r.data); });
        return;
      }
      return tx(db, 'readwrite', function (m, d) {
        records.forEach(function (r) { m.put(r.meta); d.put(r.data, r.meta.id); });
      });
    });
  }

  function readMeta(id) {
    return openDb().then(function (db) {
      if (!db) return mem.meta.get(id);
      return tx(db, 'readonly', function (m) { return m.get(id); });
    });
  }

  function readData(id) {
    return openDb().then(function (db) {
      if (!db) { var b = mem.data.get(id); return b && b.slice(0); }
      return tx(db, 'readonly', function (m, d) { return d.get(id); });
    });
  }

  // définitions des kits et instruments créés par l'utilisateur
  function defsTx(mode, run) {
    return openDb().then(function (db) {
      if (!db) return run(null);
      return new Promise(function (resolve, reject) {
        var t = db.transaction(['defs'], mode), out = run(t.objectStore('defs'));
        t.oncomplete = function () { resolve(out && out.result); };
        t.onabort = t.onerror = function () { reject(new Error('Le navigateur n\'a pas pu enregistrer le kit.')); };
      });
    });
  }

  function extra(m, o) {
    if (typeof o.bank === 'string' && o.bank) m.bank = o.bank.slice(0, 80);
    if (typeof o.cat === 'string' && o.cat) m.cat = o.cat.slice(0, 120);
    if (o.hidden === true) m.hidden = true;
    return m;
  }

  function emit() {
    listeners.slice().forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
  }

  function newId() {
    var a = new Uint8Array(10), s = '';
    window.crypto.getRandomValues(a);
    for (var i = 0; i < a.length; i++) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[a[i] % 36];
    return s;
  }

  function copyMeta(m) { return Object.assign({}, m); }

  function cleanName(n) {
    n = String(n == null ? '' : n).replace(/[\u0000-\u001f]/g, ' ').replace(/\.(wav|mp3|ogg|oga|flac|aif|aiff|m4a|aac|webm|opus|mp4)$/i, '').trim();
    return n.slice(0, 80) || 'Son sans nom';
  }

  /* ---------- Décodage et analyse ---------- */
  function decode(arrayBuffer) {
    return new Promise(function (resolve, reject) {
      var Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!Ctx) return reject(new Error('Ce navigateur ne sait pas lire le son.'));
      var ctx = new Ctx(1, 1, 44100);
      // la forme à rappels marche partout ; decodeAudioData détache le tampon, d'où la copie
      var p = ctx.decodeAudioData(arrayBuffer.slice(0), resolve, reject);
      if (p && p.catch) p.catch(reject);
    });
  }

  function monoOf(buf) {
    var n = buf.length, out = new Float32Array(n);
    for (var c = 0; c < buf.numberOfChannels; c++) {
      var d = buf.getChannelData(c);
      for (var i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
    }
    return out;
  }

  // Hauteur d'une fenêtre par la méthode YIN ; 0 si le son n'est pas assez périodique.
  function yin(x, start, sr) {
    var W = 1024, maxLag = Math.floor(sr / 40), minLag = Math.floor(sr / 1500);
    if (start + W + maxLag >= x.length) return 0;
    var d = new Float32Array(maxLag + 1), sum = 0, energy = 0, i, lag;
    for (i = 0; i < W; i++) energy += x[start + i] * x[start + i];
    if (energy / W < 1e-5) return 0;
    var cm = new Float32Array(maxLag + 1); cm[0] = 1;
    for (lag = 1; lag <= maxLag; lag++) {
      var s = 0;
      for (i = 0; i < W; i++) { var v = x[start + i] - x[start + i + lag]; s += v * v; }
      d[lag] = s; sum += s; cm[lag] = sum > 0 ? s * lag / sum : 1;
    }
    for (lag = minLag; lag < maxLag; lag++) {
      if (cm[lag] < 0.15) {
        while (lag + 1 < maxLag && cm[lag + 1] < cm[lag]) lag++;
        var a = cm[lag - 1], b = cm[lag], c = cm[lag + 1], den = a - 2 * b + c;
        var shift = den ? 0.5 * (a - c) / den : 0;
        return sr / (lag + shift);
      }
    }
    return 0;
  }

  // Note fondamentale (MIDI) si le son est tenu et stable, sinon null.
  function detectRoot(buf) {
    var full = monoOf(buf), sr = buf.sampleRate, step = sr > 30000 ? 2 : 1;
    var x = new Float32Array(Math.floor(Math.min(full.length, sr * 12) / step));
    for (var i = 0; i < x.length; i++) x[i] = step === 2 ? (full[2 * i] + full[2 * i + 1]) / 2 : full[i];
    var rate = sr / step, peak = 0, first = 0;
    for (i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    while (first < x.length && Math.abs(x[first]) < peak * 0.1) first++;
    var from = first + Math.floor(rate * 0.04), room = x.length - from - 1700, notes = [];
    if (room <= 0 || !peak) return null;
    var count = 9;
    for (var k = 0; k < count; k++) {
      var f = yin(x, from + Math.floor(room * k / count), rate);
      if (f) notes.push(69 + 12 * Math.log2(f / 440));
    }
    if (notes.length < 4) return null;
    notes.sort(function (a, b) { return a - b; });
    var med = notes[notes.length >> 1];
    var close = notes.filter(function (n) { return Math.abs(n - med) < 0.6; }).length;
    if (close < Math.max(4, count * 0.6)) return null;
    return Math.max(0, Math.min(127, Math.round(med)));
  }

  function analyze(buf, kind, root) {
    var detected = null;
    if (!kind) {
      if (buf.duration < 1.5) kind = 'hit';
      else { detected = detectRoot(buf); kind = detected == null ? 'loop' : 'tone'; }
    } else if (kind === 'tone' && root == null) detected = detectRoot(buf);
    if (root == null) root = detected != null ? detected : 60;
    return { kind: kind, root: root };
  }

  // Encode des canaux flottants en WAV PCM 16 bits.
  function wav(channels, sampleRate) {
    var nc = channels.length, n = channels[0].length, ab = new ArrayBuffer(44 + n * nc * 2), v = new DataView(ab);
    function str(o, s) { for (var i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); }
    str(0, 'RIFF'); v.setUint32(4, 36 + n * nc * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * nc * 2, true);
    v.setUint16(32, nc * 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * nc * 2, true);
    var o = 44;
    for (var i = 0; i < n; i++) for (var c = 0; c < nc; c++, o += 2) {
      var s = Math.max(-1, Math.min(1, channels[c][i]));
      v.setInt16(o, Math.round(s * 32767), true);
    }
    return new Blob([ab], { type: 'audio/wav' });
  }

  function buildRecord(data, opts, type) {
    return decode(data).catch(function () {
      throw new Error('« ' + cleanName(opts.name) + ' » est illisible : ce n\'est pas un son que ce navigateur sait lire (essayez WAV ou MP3).');
    }).then(function (buf) {
      if (!buf.length || buf.duration <= 0) throw new Error('« ' + cleanName(opts.name) + ' » ne contient aucun son.');
      var kind = KINDS.indexOf(opts.kind) >= 0 ? opts.kind : null;
      var root = Number.isFinite(opts.root) ? Math.max(0, Math.min(127, Math.round(opts.root))) : null;
      var a = analyze(buf, kind, root);
      var meta = {
        id: opts.id || newId(), name: cleanName(opts.name), dur: buf.duration, kind: a.kind, root: a.root,
        type: String(type || '').slice(0, 60), size: data.byteLength, added: Date.now()
      };
      if (Number.isFinite(opts.bpm)) meta.bpm = opts.bpm;
      extra(meta, opts);
      return { meta: meta, data: data };
    });
  }

  function readBlob(blob) {
    if (blob.arrayBuffer) return blob.arrayBuffer();
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(new Error('Impossible de lire le fichier.')); };
      r.readAsArrayBuffer(blob);
    });
  }

  /* ---------- Paquet .zikpack ----------
     8 octets « ZIKPACK1 », longueur de l'en-tête (uint32 petit-boutiste), en-tête JSON UTF-8,
     puis les octets bruts de chaque son, dans l'ordre de l'en-tête. */
  function bad(why) { return new Error('Paquet de sons invalide : ' + why + '.'); }

  function parsePack(ab) {
    if (ab.byteLength < 12) throw bad('fichier trop court');
    var u8 = new Uint8Array(ab), magic = String.fromCharCode.apply(null, u8.subarray(0, 8));
    if (magic !== MAGIC) throw bad('ce n\'est pas un fichier .zikpack');
    var hl = new DataView(ab).getUint32(8, true);
    if (hl < 2 || hl > MAX_HEADER || 12 + hl > ab.byteLength) throw bad('en-tête tronqué');
    var head;
    try { head = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(u8.subarray(12, 12 + hl))); }
    catch (e) { throw bad('en-tête illisible'); }
    if (!head || head.v !== 1 || !Array.isArray(head.sounds)) throw bad('version ou contenu non reconnu');
    if (!head.sounds.length || head.sounds.length > MAX_PACK_SOUNDS) throw bad('nombre de sons incorrect');
    var off = 12 + hl, ids = new Set();
    var out = head.sounds.map(function (s) {
      if (!s || typeof s !== 'object' || typeof s.id !== 'string' || !/^[a-z0-9]{4,32}$/.test(s.id) || ids.has(s.id) ||
        typeof s.name !== 'string' || KINDS.indexOf(s.kind) < 0 ||
        !Number.isInteger(s.root) || s.root < 0 || s.root > 127 ||
        !Number.isInteger(s.size) || s.size <= 0 || s.size > MAX_BYTES) throw bad('description d\'un son incorrecte');
      ids.add(s.id);
      if (off + s.size > ab.byteLength) throw bad('fichier incomplet');
      var rec = { id: s.id, name: s.name, kind: s.kind, root: s.root, type: typeof s.type === 'string' ? s.type : '', data: ab.slice(off, off + s.size) };
      if (Number.isFinite(s.bpm)) rec.bpm = s.bpm;
      extra(rec, s);
      off += s.size;
      return rec;
    });
    if (off !== ab.byteLength) throw bad('des données en trop à la fin');
    return out;
  }

  function sameBytes(a, b) {
    if (a.byteLength !== b.byteLength) return false;
    var x = new Uint8Array(a), y = new Uint8Array(b);
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }

  /* ---------- API ---------- */
  var api = {
    persistent: null,   // false : les sons seront perdus à la fermeture de la page
    MAX_BYTES: MAX_BYTES,
    ready: function () { return openDb().then(function () { return api.persistent; }); },

    add: function (fileOrBlob, opts) {
      opts = Object.assign({}, opts);
      delete opts.id;
      if (!opts.name) opts.name = fileOrBlob && fileOrBlob.name;
      if (!fileOrBlob || !fileOrBlob.size) return Promise.reject(new Error('Ce fichier est vide.'));
      if (fileOrBlob.size > MAX_BYTES) return Promise.reject(new Error('Fichier trop gros (' + Math.ceil(fileOrBlob.size / 1048576) + ' Mo) : la limite est de 30 Mo.'));
      return readBlob(fileOrBlob).then(function (data) {
        return buildRecord(data, opts, fileOrBlob.type);
      }).then(function (rec) {
        return writeMany([rec]).then(function () { emit(); return copyMeta(rec.meta); });
      });
    },

    // sauvegarde complète : remet un son avec ses réglages et sa date ; changed() à appeler une fois à la fin
    restore: function (data, m) {
      return buildRecord(data, { id: m.id, name: m.name, kind: m.kind, root: m.root, bpm: m.bpm, bank: m.bank, cat: m.cat, hidden: m.hidden }, m.type).then(function (rec) {
        if (Number.isFinite(m.added)) rec.meta.added = m.added;
        return writeMany([rec]).then(function () { return copyMeta(rec.meta); });
      });
    },
    changed: emit,

    // items : [{file, name, bank, cat, hidden, kind, root}] ; un seul avertissement à la fin
    addMany: function (items, onProgress) {
      var records = [], failed = [];
      return items.reduce(function (chain, it, i) {
        return chain.then(function () {
          if (onProgress) onProgress(i, items.length);
          if (!it.file || !it.file.size || it.file.size > MAX_BYTES) { failed.push(it.name); return; }
          return readBlob(it.file).then(function (data) {
            var o = Object.assign({}, it);
            delete o.id; delete o.file;
            return buildRecord(data, o, it.file.type);
          }).then(function (rec) { records.push(rec); }, function () { failed.push(it.name); });
        });
      }, Promise.resolve()).then(function () {
        return records.length ? writeMany(records).then(emit) : null;
      }).then(function () { return { metas: records.map(function (r) { return copyMeta(r.meta); }), failed: failed }; });
    },

    removeMany: function (ids) {
      return openDb().then(function (db) {
        if (!db) { ids.forEach(function (id) { mem.meta.delete(id); mem.data.delete(id); }); return; }
        return tx(db, 'readwrite', function (m, d) { ids.forEach(function (id) { m.delete(id); d.delete(id); }); });
      }).then(emit);
    },

    renameBank: function (bank, name) {
      name = cleanName(name);
      return api.list().then(function (all) {
        var mine = all.filter(function (m) { return m.bank === bank; });
        mine.forEach(function (m) { m.bank = name; });
        return openDb().then(function (db) {
          if (!db) { mine.forEach(function (m) { mem.meta.set(m.id, m); }); return; }
          return tx(db, 'readwrite', function (st) { mine.forEach(function (m) { st.put(m); }); });
        });
      }).then(emit).then(function () { return name; });
    },

    defs: function () {
      return defsTx('readonly', function (st) { return st ? st.getAll() : Array.from(mem.defs.values()); })
        .then(function (l) { return (l || []).slice(); });
    },
    putDef: function (def) {
      return defsTx('readwrite', function (st) { if (st) st.put(def); else mem.defs.set(def.id, def); }).then(emit);
    },
    removeDef: function (id) {
      return defsTx('readwrite', function (st) { if (st) st.delete(id); else mem.defs.delete(id); }).then(emit);
    },
    newId: newId,

    list: function () {
      return openDb().then(function (db) {
        if (!db) return Array.from(mem.meta.values());
        return tx(db, 'readonly', function (m) { return m.getAll(); });
      }).then(function (all) {
        return all.map(copyMeta).sort(function (a, b) { return a.added - b.added || (a.name < b.name ? -1 : 1); });
      });
    },

    get: function (id) {
      return Promise.all([readMeta(id), readData(id)]).then(function (r) {
        return r[0] && r[1] ? { meta: copyMeta(r[0]), arrayBuffer: r[1] } : null;
      });
    },

    remove: function (id) {
      return openDb().then(function (db) {
        if (!db) { mem.meta.delete(id); mem.data.delete(id); return; }
        return tx(db, 'readwrite', function (m, d) { m.delete(id); d.delete(id); });
      }).then(emit);
    },

    update: function (id, changes) {
      return readMeta(id).then(function (old) {
        if (!old) throw new Error('Ce son n\'existe plus.');
        var m = copyMeta(old);
        changes = changes || {};
        if (changes.name != null) m.name = cleanName(changes.name);
        if (KINDS.indexOf(changes.kind) >= 0) m.kind = changes.kind;
        if (Number.isFinite(changes.root)) m.root = Math.max(0, Math.min(127, Math.round(changes.root)));
        if (Number.isFinite(changes.bpm)) m.bpm = changes.bpm;
        return openDb().then(function (db) {
          if (!db) { mem.meta.set(id, m); return; }
          return tx(db, 'readwrite', function (st) { st.put(m); });
        }).then(function () { emit(); return copyMeta(m); });
      });
    },

    on: function (fn) {
      listeners.push(fn);
      return function () { var i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); };
    },

    // ids : liste d'identifiants (tous les sons si absente)
    exportPack: function (ids) {
      var pick = ids ? Promise.resolve(ids) : api.list().then(function (l) { return l.map(function (m) { return m.id; }); });
      return pick.then(function (list) {
        list = list.map(function (i) { return String(i).replace(/^user:/, ''); });
        if (!list.length) throw new Error('Aucun son à sauvegarder.');
        if (list.length > MAX_PACK_SOUNDS) throw new Error('Un paquet contient au plus ' + MAX_PACK_SOUNDS + ' sons.');
        return Promise.all(list.map(api.get));
      }).then(function (items) {
        items = items.filter(Boolean);
        if (!items.length) throw new Error('Aucun son à sauvegarder.');
        var head = {
          v: 1, sounds: items.map(function (it) {
            var m = it.meta;
            return { id: m.id, name: m.name, kind: m.kind, root: m.root, dur: m.dur, bpm: m.bpm, type: m.type, bank: m.bank, cat: m.cat, hidden: m.hidden, size: it.arrayBuffer.byteLength };
          })
        };
        var hb = new TextEncoder().encode(JSON.stringify(head)), pre = new Uint8Array(12);
        for (var i = 0; i < 8; i++) pre[i] = MAGIC.charCodeAt(i);
        new DataView(pre.buffer).setUint32(8, hb.length, true);
        return new Blob([pre, hb].concat(items.map(function (it) { return it.arrayBuffer; })), { type: 'application/octet-stream' });
      });
    },

    // Tout est vérifié avant d'écrire : un paquet abîmé n'ajoute rien.
    importPack: function (file) {
      if (!file || !file.size) return Promise.reject(bad('fichier vide'));
      if (file.size > MAX_PACK_BYTES) return Promise.reject(bad('fichier trop gros'));
      return readBlob(file).then(function (ab) {
        var items = parsePack(ab), records = [], metas = [];
        return items.reduce(function (chain, it) {
          return chain.then(function () {
            return Promise.all([readMeta(it.id), readData(it.id)]).then(function (r) {
              if (r[0] && r[1] && sameBytes(r[1], it.data)) { metas.push(copyMeta(r[0])); return; }
              // on garde l'identifiant du paquet quand il est libre : les projets restent reliés
              var opts = extra({ id: r[0] ? newId() : it.id, name: it.name, kind: it.kind, root: it.root, bpm: it.bpm }, it);
              return buildRecord(it.data, opts, it.type).then(function (rec) { records.push(rec); metas.push(copyMeta(rec.meta)); });
            });
          });
        }, Promise.resolve()).then(function () {
          return records.length ? writeMany(records).then(emit) : null;
        }).then(function () { return metas; });
      });
    },

    decode: decode,
    detectRoot: detectRoot,
    wav: wav
  };

  Zik.library = api;
})();
