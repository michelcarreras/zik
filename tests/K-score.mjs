/* Logique de la partition : node tests/K-score.mjs */
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const require = createRequire(import.meta.url);
const S = require('../app/js/score.js');

let fails = 0;
const check = (ok, label, extra) => { console.log((ok ? 'ok    ' : 'ÉCHEC ') + label + (ok || extra === undefined ? '' : ' : ' + JSON.stringify(extra))); if (!ok) fails++; };
let seed = 12345;
const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648, Math.floor(seed / 2147483648 * n));
const SCALES = ['minor', 'major', 'dorian', 'phrygian', 'mixolydian', 'minorPent'];

function melody() {
  const lead = new Array(64).fill(null);
  const density = 1 + rnd(8);
  for (let s = 0; s < 64; s++) if (rnd(density) === 0) lead[s] = { n: 36 + rnd(60), v: 0.8, len: 1 + rnd(rnd(3) ? 6 : 30) };
  return lead;
}
const simple = l => JSON.stringify(l.map(e => e && [e.n, e.len]));

/* aller-retour dans toutes les tonalités et gammes */
let count = 0; const bad = { round: null, sum: null, value: null, spell: null, acc: null, rest: null };
for (let root = 0; root < 12; root++) for (const scale of SCALES) {
  const key = S.keyInfo(root, scale);
  for (let k = 0; k < 200; k++) {
    const lead = melody(), bars = [1, 2, 4][rnd(3)];
    const m = S.notate(lead, bars, key);
    const want = new Array(64).fill(null);
    for (const e of S.events(lead, bars * 16)) want[e.s] = { n: e.n, len: e.len };
    if (simple(S.decode(m)) !== simple(want)) bad.round = bad.round || { root, scale, lead };
    for (const bar of m) {
      let at = 0; const memory = {};
      for (const it of bar.items) {
        if (it.start !== at) bad.sum = bad.sum || { root, scale, bar };
        if (!S.VALUES[it.len] || !S.allowed(it.start, it.len, it.rest)) bad.value = bad.value || { it };
        at += it.len;
        if (it.rest) continue;
        if (S.midiOf(it.sp.letter, it.sp.alter, it.sp.octave) !== it.midi || Math.abs(it.sp.alter) > 1) bad.spell = bad.spell || { root, scale, it };
        /* relecture de l'altération comme un musicien : armure, puis mémoire de la mesure */
        const id = S.diatonic(it.sp);
        if (!it.cont) {
          if (it.acc) memory[id] = { bb: -2, b: -1, n: 0, '#': 1, '##': 2 }[it.acc];
          const heard = memory[id] === undefined ? key.sig[it.sp.letter] : memory[id];
          if (heard !== it.sp.alter) bad.acc = bad.acc || { root, scale, it };
        }
      }
      if (at !== 16) bad.sum = bad.sum || { root, scale, bar };
      if (bar.items.every(i => i.rest) && !(bar.items.length === 1 && bar.items[0].len === 16)) bad.rest = bar;
    }
    count++;
  }
}
check(!bad.round, 'aller-retour sur ' + count + ' mélodies', bad.round);
check(!bad.sum, 'chaque mesure fait 16 pas, sans trou', bad.sum);
check(!bad.value, 'figures écrivables et bien placées', bad.value);
check(!bad.spell, 'orthographe fidèle à la hauteur', bad.spell);
check(!bad.acc, 'altérations accidentelles justes', bad.acc);
check(!bad.rest, 'mesure vide = une pause', bad.rest);

/* cas musicaux précis */
const name = (m, r, s) => S.nameFr(m, S.keyInfo(r, s));
check(S.keyInfo(2, 'minor').spec === 'F' && S.keyInfo(9, 'minor').fifths === 0 && S.keyInfo(2, 'dorian').fifths === 0 && S.keyInfo(4, 'phrygian').fifths === 0 && S.keyInfo(7, 'mixolydian').fifths === 0, 'armures des modes');
check(S.keyInfo(10, 'major').spec === 'Bb' && S.keyInfo(1, 'minor').spec === 'E' && S.keyInfo(3, 'minor').spec === 'F#', 'tonalités enharmoniques', [S.keyInfo(10, 'major').spec, S.keyInfo(3, 'minor').spec]);
check(name(73, 2, 'minor') === 'Do dièse 5', 'sensible de ré mineur', name(73, 2, 'minor'));
check(name(71, 2, 'minor') === 'Si bécarre 4' && name(70, 2, 'minor') === 'Si bémol 4', 'si bécarre et si bémol');
check(name(70, 0, 'major') === 'Si bémol 4' && name(68, 9, 'minor') === 'Sol dièse 4', 'chromatismes usuels');
check(name(77, 6, 'major') === 'Mi dièse 5', 'mi dièse en fa dièse majeur', name(77, 6, 'major'));
const durs = (p, l, r) => S.split(p, l, r).join(' ');
check(durs(2, 4) === '4' && durs(6, 4) === '2 2' && durs(4, 8) === '8' && durs(0, 12) === '12' && durs(3, 4) === '1 3', 'découpage des valeurs', [durs(6, 4), durs(3, 4)]);
check(durs(0, 14, true) === '8 4 2' && durs(4, 12, true) === '4 8', 'découpage des silences', durs(0, 14, true));
check(S.durationFr(12, 8) === 'noire liée à noire' && S.durationFr(0, 5) === 'noire liée à double croche', 'durées en français', [S.durationFr(12, 8), S.durationFr(0, 5)]);

/* modifications */
const L = () => new Array(64).fill(null);
let a = L(); S.place(a, 16, 0, { n: 60, len: 8 }); S.place(a, 16, 2, { n: 62, len: 2 });
check(a[0].len === 2 && a[2].len === 2 && !a[4], 'poser au milieu raccourcit la note');
a = L(); S.place(a, 16, 4, { n: 60, len: 4 }); S.place(a, 16, 0, { n: 62, len: 6 });
check(a[0].len === 6 && !a[4] && a[6].n === 60 && a[6].len === 2, 'recouvrir le début décale le reste');
a = L(); S.place(a, 16, 0, { n: 60, len: 16 }); S.erase(a, 16, 4, 4);
check(a[0].len === 4 && !a[8], 'silence au milieu : la note est coupée');
a = L(); a[40] = { n: 50, len: 2 }; S.place(a, 32, 30, { n: 60, len: 8 });
check(a[30].len === 2 && a[40].n === 50, 'jamais au-delà du motif, le reste est conservé');

/* MusicXML : bien formé, mesures complètes, liaisons appariées */
const dir = mkdtempSync(path.join(tmpdir(), 'zik-k-'));
const py = `
import sys, xml.etree.ElementTree as E
for f in sys.argv[1:]:
    r = E.parse(f).getroot()
    assert r.tag == 'score-partwise' and r.find('.//divisions').text == '4'
    assert -7 <= int(r.find('.//key/fifths').text) <= 7
    open_tie = None
    for m in r.iter('measure'):
        assert sum(int(n.find('duration').text) for n in m.findall('note')) == 16, m.get('number')
        for n in m.findall('note'):
            kinds = [t.get('type') for t in n.findall('tie')]
            pitch = None if n.find('pitch') is None else E.tostring(n.find('pitch')).strip()
            if 'stop' in kinds: assert open_tie == pitch
            else: assert open_tie is None
            open_tie = pitch if 'start' in kinds else None
    assert open_tie is None
print('ok')
`;
const files = [];
let n = 0;
for (let root = 0; root < 12; root++) for (const scale of SCALES) {
  const f = path.join(dir, 'x' + (n++) + '.musicxml');
  writeFileSync(f, S.musicXML({ title: 'A & <B> "c"', bpm: 120, root, scale, clef: root % 2 ? 'bass' : 'treble', patterns: [0, 1, 2, 3].map(i => ({ bars: [1, 2, 4][i % 3], lead: melody(), label: 'ABCD'[i] })) }));
  files.push(f);
}
let out = '';
try { out = execFileSync('python3', ['-I', '-c', py, ...files]).toString().trim(); } catch (e) { out = String(e.stderr || e); }
check(out === 'ok', 'MusicXML bien formé sur ' + files.length + ' fichiers', out);
rmSync(dir, { recursive: true, force: true });

console.log(fails ? fails + ' échec(s)' : 'Tout est bon.');
process.exit(fails ? 1 : 0);
