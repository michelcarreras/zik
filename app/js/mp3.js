/* Zik.mp3 : fichier MP3 stéréo (débit constant), titre en étiquette ID3. L'encodeur (vendor/lamejs, LGPL) n'est
   chargé qu'à la première demande ; il travaille dans un Worker, ou dans la page par petits morceaux sinon. */
(function () {
'use strict';
const Zik = (window.Zik = window.Zik || {});
const RATES = [128, 192, 320];

let loading = null;
function load() {
  if (window.zikLame) return Promise.resolve();
  if (!loading) loading = new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = 'vendor/lamejs/lame.js';
    s.onload = () => ok();
    s.onerror = () => { loading = null; s.remove(); ko(new Error('L\u2019encodeur MP3 n\u2019a pas pu être chargé.')); };
    document.head.append(s);
  });
  return loading;
}

/* Sert dans la page comme dans le Worker (recopiée par son texte) : rend les trames, et l'avancement au passage. */
function* encodeSteps(lame, left, right, rate, kbps) {
  const enc = new lame.Mp3Encoder(2, rate, kbps), parts = [], size = 1152;
  const L = new Int16Array(size), R = new Int16Array(size);
  const pcm = (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32768)));
  for (let at = 0, k = 0; at < left.length; at += size, k++) {
    const n = Math.min(size, left.length - at);
    for (let i = 0; i < n; i++) { L[i] = pcm(left[at + i]); R[i] = pcm(right[at + i]); }
    const out = enc.encodeBuffer(L.subarray(0, n), R.subarray(0, n));
    if (out.length) parts.push(new Uint8Array(out));
    if (k % 40 === 39) yield at / left.length;
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return parts;
}

function inWorker(chans, rate, kbps, onProgress) {
  const code = 'const lame = (' + window.zikLame + ')();\n' + encodeSteps + '\n' +
    'onmessage = (e) => { const m = e.data, it = encodeSteps(lame, m.left, m.right, m.rate, m.kbps);\n' +
    'let r; while (!(r = it.next()).done) postMessage({ p: r.value }); postMessage({ parts: r.value }); };';
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  let w = null;
  const end = () => { if (w) w.terminate(); URL.revokeObjectURL(url); };
  return new Promise((ok, ko) => {
    w = new Worker(url);
    w.onmessage = (e) => { if (e.data.parts) ok(e.data.parts); else if (onProgress) onProgress(e.data.p); };
    w.onerror = (e) => { e.preventDefault(); ko(new Error(e.message || 'Worker refusé')); };
    w.postMessage({ left: chans[0], right: chans[1], rate, kbps });
  }).finally(end);
}

async function inPage(chans, rate, kbps, onProgress) {
  const it = encodeSteps(window.zikLame(), chans[0], chans[1], rate, kbps);
  let r;
  while (!(r = it.next()).done) {
    if (onProgress) onProgress(r.value);
    await new Promise((ok) => setTimeout(ok, 0));
  }
  return r.value;
}

/* Étiquette ID3v2.3 réduite au titre, en UTF-16 pour les accents. */
function id3(title) {
  const text = String(title || '').slice(0, 200);
  if (!text) return new Uint8Array(0);
  const body = [1, 0xff, 0xfe];                              // UTF-16, petit-boutiste
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); body.push(c & 255, c >> 8); }
  const n = body.length, size = n + 10;
  const syncsafe = [21, 14, 7, 0].map((s) => (size >>> s) & 127);
  return new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, ...syncsafe,
    0x54, 0x49, 0x54, 0x32, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, 0, 0, ...body]);
}

/* buffer : AudioBuffer à 44,1 kHz (mono ou stéréo) ; options : {kbps, title} */
async function encode(buffer, { kbps = 192, title = '' } = {}, onProgress) {
  await load();
  const rate = buffer.sampleRate, k = RATES.includes(+kbps) ? +kbps : 192;
  const chans = [buffer.getChannelData(0), buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0)];
  let parts;
  try { parts = await inWorker(chans, rate, k, onProgress); }
  catch (e) { console.warn(e); parts = await inPage(chans, rate, k, onProgress); }
  if (onProgress) onProgress(1);
  return new Blob([id3(title), ...parts], { type: 'audio/mpeg' });
}

Zik.mp3 = { encode, RATES };
})();
