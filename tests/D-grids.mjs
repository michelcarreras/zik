// Affiche les grilles ASCII : node tests/D-grids.mjs [style] [graine] [motif]
import '../app/js/state.js';
import '../app/js/generator.js';
const Z = globalThis.Zik;
const names = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const nn = m => names[m % 12] + (Math.floor(m / 12) - 1);
const [style, seed, slot] = process.argv.slice(2);
for (const s of style ? [style] : Z.generator.STYLES.map(x => x.id)) {
  for (const sd of seed ? [+seed] : [1, 2]) {
    const p = Z.generator.generate(Z.state.blank(), { style: s, seed: sd, newStyle: true });
    console.log(`\n=== ${s} #${sd} ${p.bpm}bpm sw${p.swing} ${names[p.root]} ${p.scale} kit ${p.kit} | ${Object.values(p.sound).join(' ')} | chain ${p.chain.join('')}`);
    for (const i of slot === undefined ? [0] : [+slot]) {
      const pat = p.patterns[i], n = pat.bars * 16;
      console.log('--- motif', 'ABCD'[i]);
      for (const v of Z.state.VOICES) {
        const a = pat.drums[v].slice(0, n);
        if (a.some(x => x)) console.log(v.padEnd(6), a.map((x, i) => (i % 16 ? '' : '|') + (x >= 0.93 ? 'X' : x >= 0.75 ? 'x' : x >= 0.55 ? 'o' : x >= 0.34 ? '-' : x ? ',' : '.')).join(''));
      }
      for (const t of ['bass', 'chords', 'lead']) {
        console.log(t + ':', pat[t].map((e, i) => e && `${i}:${t === 'chords' ? '[' + e.n.map(nn).join(' ') + ']' : nn(e.n)}/${e.len}${e.slide ? '~' : ''}`).filter(Boolean).join('  '));
      }
    }
  }
}
