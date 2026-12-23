/* Banc d'essai de zik-synth sous node : node tests/C-bench.js */
'use strict';
const path = require('path');
const reg = {};
global.sampleRate = 44100; global.currentFrame = 0;
global.AudioWorkletProcessor = class { constructor() { this.port = {}; } };
global.registerProcessor = (n, c) => { reg[n] = c; };
require(path.join(__dirname, '../app/js/worklets.js'));
const full = { osc1: 'saw', osc2: 'saw', mix2: 0.5, uni: 5, spread: 20, width: 1, cut: 3000, res: 0.4, sub: 0.3, noise: 0.05, as: 1, drive: 0.3 };
const events = []; for (let i = 0; i < 8; i++) events.push({ type: 'on', t: 0, n: 40 + i * 3, v: 0.8, end: null });
const s = new reg['zik-synth']({ processorOptions: { params: full, events } });
const out = [[new Float32Array(128), new Float32Array(128)]];
for (let pass = 0; pass < 3; pass++) {
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 2756; i++) { s.process([], out); global.currentFrame += 128; }
  console.log('part du temps réel :', (Number(process.hrtime.bigint() - t0) / 1e9 / 8).toFixed(4));
}
