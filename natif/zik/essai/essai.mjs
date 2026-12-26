// Essai du programme Windows sur un vrai Windows (GitHub Actions) : node essai.mjs <zik.exe> <dossier>
// Pilote l'exe par le port de débogage de WebView2 et les fenêtres de fichiers au clavier.
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const [exe, sortie] = process.argv.slice(2).map((p) => path.resolve(p));
fs.mkdirSync(sortie, { recursive: true });
const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ps = (code) => execFileSync('powershell', ['-NoProfile', '-Command', code], { encoding: 'utf8' });
let echecs = 0;
const verifier = (nom, ok, detail = '') => { console.log(`${ok ? 'ok   ' : 'ECHEC'} ${nom} ${detail}`); if (!ok) echecs++; };
const attendre = async (cond, ms = 15000) => { for (let t = 0; t < ms; t += 250) { if (await cond()) return true; await pause(250); } return false; };
/* Windows crée puis efface le fichier en validant « Enregistrer sous » : il peut disparaître entre deux lectures */
const taille = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };

const ecran = (nom) => ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing
$r=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=[Drawing.Bitmap]::new($r.Width,$r.Height)
[Drawing.Graphics]::FromImage($i).CopyFromScreen($r.Location,[Drawing.Point]::Empty,$r.Size)
$i.Save('${path.join(sortie, nom)}')`);

/* Tape un chemin dans la fenêtre « Ouvrir » ou « Enregistrer » qui vient de s'ouvrir. */
async function dialogue(chemin, capture) {
  await pause(2500);
  /* une fenêtre de VST qui se ferme peut laisser le clavier à un autre programme */
  ps(`(New-Object -ComObject WScript.Shell).AppActivate(${programme.pid}) | Out-Null`);
  await pause(500);
  if (capture) ecran(capture);
  ps(`Add-Type -AssemblyName System.Windows.Forms
[Windows.Forms.SendKeys]::SendWait('%n'); Start-Sleep -Milliseconds 300
[Windows.Forms.SendKeys]::SendWait('^a'); [Windows.Forms.SendKeys]::SendWait('${chemin}'); Start-Sleep -Milliseconds 300
[Windows.Forms.SendKeys]::SendWait('{ENTER}')`);
}

let programme;
/* Un WAV 24 bits stéréo exporté : durée, fenêtres muettes hors de la queue, échantillons saturés, largeur stéréo. */
function analyser(fichier) {
  const o = fs.readFileSync(fichier), sr = o.readUInt32LE(24), n = Math.floor(o.readUInt32LE(40) / 6);
  const fenetre = Math.round(sr / 2), rms = [];
  let somme = 0, satures = 0, largeur = 0, g = new Float64Array(n), d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    g[i] = o.readIntLE(44 + i * 6, 3) / 8388608; d[i] = o.readIntLE(47 + i * 6, 3) / 8388608;
    if (Math.abs(g[i]) > 0.99999 || Math.abs(d[i]) > 0.99999) satures++;
    somme += g[i] * g[i] + d[i] * d[i]; largeur += Math.abs(g[i] - d[i]);
    if ((i + 1) % fenetre === 0) { rms.push(Math.sqrt(somme / (2 * fenetre))); somme = 0; }
  }
  /* les deux dernières secondes et demie sont la queue */
  const muettes = rms.slice(0, -5).filter((x) => x < 0.001).length;
  return { duree: +(n / sr).toFixed(2), muettes, satures, largeur: +(largeur / n).toFixed(4), crete: +Math.max(...rms).toFixed(3), g };
}
const resume = ({ g, ...r }) => JSON.stringify(r);
const sainWav = (a) => a.duree > 3 && a.muettes === 0 && a.satures < 10 && a.crete > 0.02 && a.largeur > 0;

async function ouvrirZik() {
  programme = spawn(exe, [], { env: { ...process.env, ZIK_ARGS_NAVIGATEUR: '--remote-debugging-port=9222', ZIK_GEL: '20', ZIK_JOURNAL: path.join(sortie, 'moteur.log') }, stdio: 'ignore' });
  let nav;
  if (!await attendre(async () => { try { nav = await chromium.connectOverCDP('http://127.0.0.1:9222'); return true; } catch { return false; } }, 60000)) throw new Error('WebView2 ne répond pas');
  let page;
  await attendre(() => (page = nav.contexts()[0].pages().find((p) => p.url().includes('zik.localhost'))));
  await page.waitForSelector('#enregistrer', { timeout: 60000 });
  return { nav, page };
}
async function fermerZik(nav) {
  await nav.close();
  ps(`(Get-Process -Id ${programme.pid}).CloseMainWindow() | Out-Null`);
  return attendre(() => programme.exitCode !== null, 10000);
}

try {
  let { nav, page } = await ouvrirZik();
  const erreurs = [], ailleurs = [];
  page.on('console', (m) => { if (m.type() === 'error') erreurs.push(m.text()); });
  page.on('pageerror', (e) => erreurs.push(String(e)));
  page.on('request', (r) => { if (!/^(https:\/\/zik\.localhost\/|blob:|data:)/.test(r.url())) ailleurs.push(r.url()); });
  await page.reload();
  await page.waitForSelector('#enregistrer');
  const infos = await page.evaluate(async () => {
    await document.fonts.ready;
    return { url: location.href, sur: isSecureContext, midi: typeof navigator.requestMIDIAccess, police: document.fonts.check('16px Inter'), agent: navigator.userAgent };
  });
  console.log(JSON.stringify(infos));
  verifier('page servie par le programme, contexte sûr', infos.sur && infos.url.startsWith('https://zik.localhost/'));
  verifier('Web MIDI présent', infos.midi === 'function');
  // l'aide du premier lancement
  for (let i = 0; i < 3 && await page.locator('dialog[open]').count(); i++) await page.keyboard.press('Escape');

  /* le moteur Rust doit avoir répondu : la page ne fabrique plus le son elle-même */
  verifier('moteur de son prêt', await attendre(() => page.evaluate(() => !!Zik.natif)));
  const processus = () => ps(`(Get-CimInstance Win32_Process -Filter "Name='Zik.exe'" | Where-Object { $_.CommandLine -like '*--moteur*' }).ProcessId`).trim();
  const pid = processus();
  verifier('le moteur tourne dans un processus à part', /^\d+$/.test(pid), pid);
  await page.click('#play');
  await pause(5000);
  let crete = 0;
  for (let i = 0; i < 20; i++) {
    crete = Math.max(crete, await page.evaluate(() => Math.max(...Zik.app.engine.scope(new Float32Array(2048)).map(Math.abs))));
    await pause(150);
  }
  const contexte = await page.evaluate(() => ({ etat: Zik.app.engine.ctx.state, temps: Zik.app.engine.ctx.currentTime }));
  verifier('le son tourne', contexte.etat === 'running' && contexte.temps > 2 && crete > 0.02, `${JSON.stringify(contexte)} crête ${crete.toFixed(3)}`);
  const moteur = await page.evaluate(() => ({ natif: !!Zik.app.engine.ctx.createWorklet, frequence: Zik.app.engine.ctx.sampleRate, attente: Zik.app.engine.ctx.outputLatency, niveau: Zik.app.engine.meter().peak, retards: Zik.app.engine.late || 0, pas: Zik.app.engine.position().step }));
  verifier('le son vient du moteur Rust', moteur.natif && moteur.niveau > 0.02, JSON.stringify(moteur));
  const cpu = () => Number(ps(`(Get-Process -Id ${pid}).TotalProcessorTime.TotalMilliseconds`).trim().replace(',', '.'));
  const c0 = cpu(), t0 = Date.now();
  await pause(10000);
  console.log(`processeur du moteur en lecture : ${((cpu() - c0) / (Date.now() - t0) * 100).toFixed(1)} % d'un cœur`);
  const apres = await page.evaluate(() => ({ retards: Zik.app.engine.late || 0, voix: Zik.app.engine.player.active.size }));
  verifier('lecture sans note en retard', apres.retards <= moteur.retards + 1, JSON.stringify(apres));
  const allers = await page.evaluate(async () => {
    const temps = [];
    for (let n = 0; n < 40; n++) {
      const t = performance.now();
      await new Promise((ok) => { Zik.pont.echo = ok; window.ipc.postMessage('S' + JSON.stringify({ t: 'essai', n })); });
      temps.push(performance.now() - t);
      await new Promise((ok) => setTimeout(ok, 20));
    }
    return temps.sort((a, b) => a - b);
  });
  console.log(`aller-retour page - moteur : médiane ${allers[20].toFixed(1)} ms, pire ${allers[39].toFixed(1)} ms`);
  /* fenêtre réduite : le séquenceur de la page doit continuer d'alimenter le moteur */
  ps(`Add-Type -Name W -Namespace U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'
[U.W]::ShowWindow((Get-Process -Id ${programme.pid}).MainWindowHandle, 6) | Out-Null`);
  await pause(6000);
  const reduit = await page.evaluate(() => ({ niveau: Zik.app.engine.meter().peak, retards: Zik.app.engine.late || 0, cachee: document.hidden }));
  verifier('lecture fenêtre réduite', reduit.niveau > 0.02 && reduit.retards <= apres.retards + 2, JSON.stringify(reduit));
  ps(`Add-Type -Name W -Namespace U -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);'
[U.W]::ShowWindow((Get-Process -Id ${programme.pid}).MainWindowHandle, 3) | Out-Null`);
  await page.screenshot({ path: path.join(sortie, 'zik.png') });
  await page.click('#play');

  /* le moteur meurt : la fenêtre doit le relancer et revenir à son son */
  ps(`Stop-Process -Id ${pid} -Force`);
  verifier('moteur arrêté : relancé tout seul', await attendre(async () => /^\d+$/.test(processus()) && processus() !== pid && await page.evaluate(() => !!(Zik.natif && Zik.app.engine.ctx && Zik.app.engine.ctx.createWorklet)), 30000));

  const tempo = async (v) => { await page.fill('#bpm', String(v)); await page.press('#bpm', 'Enter'); await page.locator('#bpm').blur(); await pause(600); };
  const un = path.join(sortie, 'un.zik.json'), deux = path.join(sortie, 'deux.zik.json');
  await tempo(111);
  await page.keyboard.press('Control+s');
  await dialogue(un, 'dialogue.png');
  verifier('Enregistrer (nouveau fichier)', await attendre(() => fs.existsSync(un)) && JSON.parse(fs.readFileSync(un)).bpm === 111);
  await tempo(112);
  await page.click('#enregistrer');
  verifier('Enregistrer réécrit le même fichier sans rien demander', await attendre(() => JSON.parse(fs.readFileSync(un)).bpm === 112));
  const autre = JSON.parse(fs.readFileSync(un)); autre.bpm = 133; fs.writeFileSync(deux, JSON.stringify(autre));
  await page.keyboard.press('Control+o');
  await dialogue(deux);
  verifier('Ouvrir', await attendre(async () => await page.inputValue('#bpm') === '133'));
  const titre = () => ps(`(Get-Process -Id ${programme.pid}).MainWindowTitle`).trim();
  verifier('titre de la fenêtre', await attendre(() => titre().startsWith('deux.zik.json')), titre());

  const midi = path.join(sortie, 'export.mid'), wav = path.join(sortie, 'export.wav');
  const fermerDialogue = () => page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  /* les exports sont dans la fenêtre « Export » : on la rouvre à chaque fois et on la referme après */
  const exporter = async (bouton) => { await fermerDialogue(); await page.click('#export'); await page.click(bouton); };
  await exporter('#expmidi');
  await dialogue(midi);
  verifier('export MIDI', await attendre(() => taille(midi) > 20) && fs.readFileSync(midi).subarray(0, 4).toString() === 'MThd');
  await exporter('#expwav');
  await pause(8000);
  await dialogue(wav);
  verifier('export WAV', await attendre(() => taille(wav) > 100000, 60000), fs.existsSync(wav) ? `${taille(wav)} octets` : '');
  await fermerDialogue();

  /* ---------- les VST ---------- */
  const choisir = (place, nom) => page.evaluate(([place, nom]) => {
    const s = document.querySelector('#vst-' + place);
    const o = [...s.options].find((o) => o.textContent.startsWith(nom + ' ('));
    if (!o) return false;
    s.value = o.value; s.dispatchEvent(new Event('change'));
    return true;
  }, [place, nom]);
  const prets = () => page.evaluate(() => ['bass', 'lead', 'fx:drums', 'fx:master'].map((p) => Zik.vst.pret(p)));
  const solo = (piste) => page.evaluate((piste) => Zik.app.history.commit('essai', (d) => { for (const [k, m] of Object.entries(d.mix)) m.mute = !!piste && k !== piste; }, { raw: true }), piste);
  const niveau = async (ms = 6000) => {
    let max = 0;
    for (let t = 0; t < ms; t += 150) { max = Math.max(max, await page.evaluate(() => Math.max(...Zik.app.engine.scope(new Float32Array(2048)).map(Math.abs)))); await pause(150); }
    return max;
  };
  const jouer = async () => { if (!await page.evaluate(() => Zik.app.engine.playing)) await page.click('#play'); };
  const taire = async () => { if (await page.evaluate(() => Zik.app.engine.playing)) await page.click('#play'); };
  await page.click('#vst');
  const trouves = await attendre(() => page.evaluate(() => [...document.querySelectorAll('#vst-bass option')].some((o) => o.textContent.startsWith('Surge XT ('))), 120000);
  const options = await page.evaluate(() => ({ instruments: [...document.querySelectorAll('#vst-bass option')].map((o) => o.textContent), effets: [...document.querySelectorAll('#vst-fx-master option')].map((o) => o.textContent), bas: document.querySelector('#vst-dlg .dlg-body').textContent }));
  console.log(JSON.stringify(options));
  verifier('VST trouvés', trouves);
  verifier('un faux VST est laissé de côté sans rien casser', options.bas.includes('Illisibles') && options.bas.includes('Faux.vst3'));
  verifier('choix des instruments', await choisir('bass', 'Surge XT') && await choisir('lead', 'Dexed'));
  verifier('choix des effets', await choisir('fx-drums', 'Surge XT Effects') && await choisir('fx-master', 'Surge XT Effects'));
  verifier('quatre VST chargés ensemble', await attendre(async () => (await prets()).every(Boolean), 90000), JSON.stringify(await prets()));
  await page.screenshot({ path: path.join(sortie, 'vst.png') });
  await fermerDialogue();
  await pause(1500);
  for (const piste of ['bass', 'lead', 'drums']) {
    await solo(piste); await jouer();
    const n = await niveau();
    verifier(`son de la piste ${piste} à travers son VST`, n > 0.01, n.toFixed(3));
  }
  await solo(null); await jouer();
  const cpuMoteur = () => { const p = processus(); const lu = () => Number(ps(`(Get-Process -Id ${p}).TotalProcessorTime.TotalMilliseconds`).trim().replace(',', '.')); return [lu, Date.now()]; };
  const [lu, d0] = cpuMoteur(), v0 = lu();
  await pause(10000);
  console.log(`processeur du moteur avec quatre VST : ${((lu() - v0) / (Date.now() - d0) * 100).toFixed(1)} % d'un cœur`);
  /* ouvrir une fenêtre pendant la lecture ne doit pas couper le son */
  await pause(1500);
  /* d'abord sans rien toucher, pour savoir ce que la lecture seule manque déjà */
  await page.evaluate(() => { Zik.pont.rates = 0; });
  await pause(5000);
  const repos = await page.evaluate(() => Zik.pont.rates);
  await page.evaluate(() => { Zik.pont.rates = 0; });
  await page.click('#vst');
  await page.locator('#vst-dlg .vst-ligne').nth(0).locator('button').click();
  await pause(5000);
  ecran('fenetre-vst.png');
  const titreVst = () => ps(`(Get-Process -Id ${processus()}).MainWindowTitle`).trim();
  verifier('la fenêtre du VST s’ouvre', titreVst().startsWith('Surge XT'), titreVst());
  const rates = await page.evaluate(() => Zik.pont.rates);
  verifier('pas de coupure à l’ouverture de la fenêtre', rates - repos <= 2, `${rates} blocs de 128 échantillons manqués, contre ${repos} sans rien toucher`);
  ps(`(Get-Process -Id ${processus()}).CloseMainWindow() | Out-Null`);
  verifier('réglages notés à la fermeture', await attendre(() => page.evaluate(() => !!Zik.app.history.get().vst.bass.etat)));
  await fermerDialogue();
  await taire();
  const trois = path.join(sortie, 'vst.zik.json'), wavVst = path.join(sortie, 'vst.wav');
  await page.keyboard.press('Control+Shift+s');
  await dialogue(trois);
  verifier('le fichier enregistré contient les réglages des VST', await attendre(() => fs.existsSync(trois)) && Object.keys(JSON.parse(fs.readFileSync(trois)).vstEtats || {}).length >= 1, fs.existsSync(trois) ? `${taille(trois)} octets` : '');
  await page.evaluate(() => { window.exportPret = false; window.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('a[download]')) window.exportPret = true; }, true); });
  const messages = [];
  page.on('console', (m) => messages.push(m.type() + ' ' + m.text().slice(0, 500)));
  await page.evaluate(() => { const t = document.querySelector('#toast'); new MutationObserver(() => console.log('toast ' + t.textContent)).observe(t, { childList: true, characterData: true, subtree: true }); });
  const pidAvant = processus();
  await exporter('#expwav');
  const calcule = await attendre(() => page.evaluate(() => window.exportPret), 150000);
  console.log('export avec VST : ' + JSON.stringify({ calcule, message: await page.locator('#toast').textContent() }));
  console.log(`moteur ${pidAvant} puis ${processus()}\n${messages.join('\n')}`);
  if (fs.existsSync(path.join(sortie, 'moteur.log'))) console.log('journal du moteur :\n' + fs.readFileSync(path.join(sortie, 'moteur.log'), 'utf8').slice(-4000));
  if (calcule) await dialogue(wavVst);
  const creteWav = () => { const o = fs.readFileSync(wavVst); let max = 0; for (let i = 44; i + 3 <= o.length; i += 99) max = Math.max(max, Math.abs(o.readIntLE(i, 3))); return max; };
  verifier('export WAV avec les VST', await attendre(() => taille(wavVst) > 100000, 90000) && creteWav() > 80000, fs.existsSync(wavVst) ? `${taille(wavVst)} octets, crête ${creteWav()}` : 'pas de fichier');
  await pause(2000);
  if (fs.existsSync(wavVst)) { const a = analyser(wavVst); verifier('export avec VST : pas de trou ni de saturation, stéréo', sainWav(a), resume(a)); }
  await pause(4000);
  await fermerDialogue();
  /* le moteur plante, puis se fige : le morceau reste, Zik continue */
  const sain = async () => await page.evaluate(() => !!(Zik.natif && Zik.app.engine.ctx && Zik.app.engine.ctx.createWorklet));
  const panne = async (ordre) => {
    const avant = processus();
    await page.evaluate((o) => window.ipc.postMessage('S' + JSON.stringify({ t: o })), ordre);
    return attendre(async () => /^\d+$/.test(processus()) && processus() !== avant && await sain(), 60000);
  };
  verifier('après un plantage : moteur relancé', await panne('essai_plantage'));
  verifier('les VST sont mis de côté, le morceau les garde', await page.evaluate(() => !Zik.vst.actifs() && !!Zik.app.history.get().vst.bass));
  await page.click('#vst');
  await page.locator('#vst-dlg button', { hasText: 'Réessayer' }).first().click();
  verifier('Réessayer les recharge', await attendre(async () => (await prets()).every(Boolean), 90000));
  await fermerDialogue();
  await fermerDialogue();
  verifier('après un gel : moteur relancé', await panne('essai_gel'));
  await page.click('#vst');
  await page.locator('#vst-dlg button', { hasText: 'Réessayer' }).first().click();
  await attendre(async () => (await prets()).every(Boolean), 90000);
  await fermerDialogue();
  /* un morceau qui demande un VST absent */
  await page.evaluate(() => Zik.app.history.commit('essai', (d) => { d.vst = { bass: { uid: 'ABSENT', nom: 'Disparu' } }; }, { raw: true }));
  await pause(3000);
  await page.click('#vst');
  const texte = await page.locator('#vst-dlg .dlg-body').textContent();
  verifier('un VST absent est annoncé', texte.includes('Disparu (absent)') && texte.includes('absent de cet ordinateur'), '');
  await fermerDialogue();
  await solo('bass'); await jouer();
  verifier('et le son Zik joue à la place', await niveau() > 0.01);
  await taire(); await solo(null);
  await page.evaluate(() => Zik.app.history.commit('essai', (d) => { delete d.vst; }, { raw: true }));

  /* ---------- pistes libres et effets (étape 4) ---------- */
  const projet = () => page.evaluate(() => Zik.app.history.get());
  const effet = async (piste, nom) => {
    await page.click(`.z-bande[data-piste="${piste}"] .z-nom`);
    await page.click('#ajouter-effet');
    await page.click(`.z-effets >> text="${nom}"`);
  };
  await page.click('#ajouter-piste');
  await page.click('text=Des accords');
  verifier('ajouter une piste', await attendre(async () => (await projet()).tracks?.length === 1));
  await page.click('.z-bande[data-piste="t1"] .z-nom');
  verifier('piste ajoutée : son clavier à l’écran a des noms de notes', !/undefined|NaN/.test(await page.locator('#view-groovebox').textContent()));
  await page.evaluate(() => Zik.app.history.commit('essai notes', (d) => { for (const p of d.patterns) p.t1 = structuredClone(p.chords); }, { raw: true }));
  await effet('drums', 'Compresseur');
  for (const nom of ['Égaliseur', 'Délai', 'Réverbe']) await effet('t1', nom);
  await effet('master', 'Chorus');
  const chaines = (await projet()).fxchain;
  verifier('effets empilés', chaines?.t1?.length === 3 && chaines.drums?.length === 1 && chaines.master?.length === 1, JSON.stringify(Object.keys(chaines || {})));
  await solo('t1'); await jouer();
  const sec = await niveau();
  verifier('la piste en plus sonne à travers ses effets', sec > 0.01, sec.toFixed(3));
  await page.click('#vst');
  verifier('VST sur la piste en plus', await choisir('t1', 'Dexed') && await choisir('fx-t1', 'Surge XT Effects')
    && await attendre(() => page.evaluate(() => Zik.vst.pret('t1') && Zik.vst.pret('fx:t1')), 90000));
  await fermerDialogue();
  await pause(1500);
  /* charger un VST reconstruit le son, ce qui arrête la lecture */
  await jouer();
  const avecVst = await niveau();
  verifier('le son de la piste en plus passe par ses VST', avecVst > 0.01, avecVst.toFixed(3));
  await solo(null); await taire();
  await page.click('.z-bande[data-piste="t1"] .z-nom');
  await page.setViewportSize({ width: 1500, height: 1000 });
  await jouer(); await pause(1500);
  await page.evaluate(() => document.querySelector('.z-haut').scrollIntoView());
  await page.screenshot({ path: path.join(sortie, 'etape4.png') });
  await taire();

  const quatre = path.join(sortie, 'etape4.zik.json'), wav4 = path.join(sortie, 'etape4.wav');
  await page.keyboard.press('Control+Shift+s');
  await dialogue(quatre);
  verifier('enregistrer pistes et effets', await attendre(() => fs.existsSync(quatre) && JSON.parse(fs.readFileSync(quatre)).tracks?.length === 1));
  await page.evaluate(() => { window.exportPret = false; });
  await exporter('#expwav');
  const calcule4 = await attendre(() => page.evaluate(() => window.exportPret), 150000);
  if (calcule4) await dialogue(wav4);
  verifier('export WAV avec pistes et effets', await attendre(() => taille(wav4) > 100000, 90000), fs.existsSync(wav4) ? `${taille(wav4)} octets` : 'pas de fichier');
  await pause(3000);
  await fermerDialogue();
  if (fs.existsSync(wav4)) {
    const a = analyser(wav4);
    verifier('export avec effets : pas de trou ni de saturation, stéréo', sainWav(a), resume(a));
    /* le même sans les effets doit sonner autrement, sinon l'export les a oubliés */
    await page.evaluate(() => Zik.app.history.commit('essai sec', (d) => { delete d.fxchain; delete d.vst; }, { raw: true }));
    await pause(2000);
    const sec4 = path.join(sortie, 'sec.wav');
    await page.evaluate(() => { window.exportPret = false; });
    await exporter('#expwav');
    /* le calcul dure : taper avant que la fenêtre « Enregistrer sous » soit là, c'est taper dans le vide */
    await attendre(() => page.evaluate(() => window.exportPret), 150000);
    await dialogue(sec4);
    verifier('export sans effets', await attendre(() => taille(sec4) > 100000, 60000));
    await pause(1500);
    await fermerDialogue();
    if (fs.existsSync(sec4)) {
      const b = analyser(sec4);
      let ecart = 0, total = 0;
      for (let i = 0; i < Math.min(a.g.length, b.g.length); i++) { ecart += (a.g[i] - b.g[i]) ** 2; total += b.g[i] ** 2; }
      verifier('les effets s’entendent dans l’export', ecart / total > 0.01, `écart ${(ecart / total).toFixed(3)}, sans effets ${resume(b)}`);
    }
  }

  /* un morceau de l'étape 3, avec ses VST et sans piste en plus */
  const avant3 = fs.readFileSync(trois, 'utf8');
  await page.keyboard.press('Control+o');
  await dialogue(trois);
  verifier('un morceau de l’étape 3 s’ouvre avec ses VST', await attendre(async () => { const p = await projet(); return !p.tracks && !p.fxchain && !!p.vst?.bass; }));
  verifier('et son fichier n’est pas modifié', fs.readFileSync(trois, 'utf8') === avant3);
  /* « Tout sauvegarder » emporte les réglages des VST, et la relecture les accepte */
  const sauvegarde = await page.evaluate(async () => {
    const o = await Zik.backup.collect(Zik.app.history.get());
    const info = await Zik.backup.inspect(new File([o.blob], 's.zip'));
    const vst = [...info.entries.keys()].filter((n) => n.startsWith('vst/')).length;
    return { vst, manque: o.left, rates: await Zik.backup.ext.restaurer(info) };
  });
  verifier('« Tout sauvegarder » prend les réglages des VST', sauvegarde.vst >= 1 && !sauvegarde.rates.length, JSON.stringify(sauvegarde));
  await page.keyboard.press('Control+o');
  await dialogue(quatre);
  verifier('pistes et effets retrouvés à l’ouverture', await attendre(async () => { const p = await projet(); return p.tracks?.length === 1 && p.fxchain?.t1?.filter((e) => e.type !== 'vst').length === 3; }));
  await page.click('#share');
  const perdu = await page.locator('#sharelost').textContent({ timeout: 10000 }).catch(() => '');
  verifier('« Partager » dit ce que le lien ne porte pas', perdu.includes('piste') && perdu.includes('effets') && perdu.includes('VST'), perdu);
  await fermerDialogue();

  /* charge : des pistes en plus qui jouent toutes, trois effets chacune, sans VST. 8 pistes en plus
     doivent passer ; 20 ne sont que mesurées, pour connaître la limite. */
  const charger = (n) => page.evaluate((n) => Zik.app.history.commit('essai charge ' + n, (d) => {
    delete d.vst;
    delete d.fxchain.t1;
    while (d.tracks.length < n) Zik.pistes.ajouter(d, d.tracks.length % 2 ? 'accords' : 'melodie');
    for (const t of d.tracks) {
      for (const p of d.patterns) p[t.id] = structuredClone(t.kind === 'accords' ? p.chords : p.lead);
      d.fxchain[t.id] = ['egaliseur', 'chorus', 'delai'].map((k) => Zik.pistes.nouvelEffet(k));
      d.mix[t.id].vol = 0.15;
    }
  }, { raw: true }), n);
  const charge = async (n) => {
    await charger(n);
    await jouer(); await pause(6000);
    const lire = () => page.evaluate(() => ({ t: Zik.app.engine.ctx.currentTime, m: performance.now(), retards: Zik.app.engine.late || 0 }));
    const a = await lire(), [lu4, d4] = cpuMoteur(), v4 = lu4();
    await pause(10000);
    const part = (lu4() - v4) / (Date.now() - d4) * 100, b = await lire();
    /* un moteur débordé n'avance plus aussi vite que l'horloge */
    const r = { pistes: n + 5, coeur: +part.toFixed(1), vitesse: +((b.t - a.t) / ((b.m - a.m) / 1000)).toFixed(3), retards: b.retards - a.retards };
    console.log(`charge : ${JSON.stringify(r)}`);
    return r;
  };
  const c8 = await charge(8);
  verifier('8 pistes en plus avec effets : le son suit', c8.vitesse > 0.97 && c8.retards <= 2, JSON.stringify(c8));
  await charge(20);
  await page.screenshot({ path: path.join(sortie, 'charge.png') });
  await taire();
  await page.keyboard.press('Control+o');
  await dialogue(quatre);
  await attendre(async () => (await projet()).tracks?.length === 1);
  await page.setViewportSize({ width: 1280, height: 800 });

  verifier('aucune erreur dans la page', !erreurs.length, erreurs.join(' | '));
  verifier('aucune requête vers l’extérieur', !ailleurs.length, ailleurs.join(' '));

  await tempo(124);
  verifier('la fenêtre se ferme', await fermerZik(nav));
  ({ nav, page } = await ouvrirZik());
  verifier('le morceau en cours est retrouvé', await page.inputValue('#bpm') === '124', await page.inputValue('#bpm'));
  verifier('les pistes en plus sont retrouvées', (await page.evaluate(() => Zik.app.history.get().tracks?.length)) === 1);

  /* arrêt brutal : le programme est tué en plein travail */
  await tempo(117);
  await pause(4000);
  const copie = path.join(process.env.LOCALAPPDATA, 'Zik byMdS', 'reprise.json');
  verifier('copie de reprise tenue à jour', fs.existsSync(copie) && JSON.parse(JSON.parse(fs.readFileSync(copie, 'utf8')).texte).bpm === 117);
  await nav.close();
  ps(`Stop-Process -Id ${programme.pid} -Force`);
  await pause(5000);
  ({ nav, page } = await ouvrirZik());
  verifier('après un arrêt brutal, le travail est là', await attendre(async () => await page.inputValue('#bpm') === '117'), await page.inputValue('#bpm'));
  await fermerZik(nav);
  await pause(3000);
  /* le navigateur intégré a perdu ses dernières écritures : la copie de la fenêtre est plus récente */
  const lue = JSON.parse(fs.readFileSync(copie, 'utf8')), morceau = JSON.parse(lue.texte);
  morceau.bpm = 99;
  fs.writeFileSync(copie, JSON.stringify({ date: Date.now() + 60000, texte: JSON.stringify(morceau) }));
  ({ nav, page } = await ouvrirZik());
  verifier('travail perdu par le navigateur : repris depuis la copie', await attendre(async () => await page.inputValue('#bpm') === '99'), await page.inputValue('#bpm'));

  /* ---------- les nouveautés du site (étape 6) ---------- */
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  const morceauActuel = () => page.evaluate(() => Zik.app.history.get());
  const niveauSon = async (ms = 2000) => {
    let max = 0;
    for (let t = 0; t < ms; t += 150) { max = Math.max(max, await page.evaluate(() => Math.max(...Zik.app.engine.scope(new Float32Array(2048)).map(Math.abs)))); await pause(150); }
    return max;
  };
  const lecture = async (oui) => { if (await page.evaluate(() => Zik.app.engine.playing) !== oui) await page.click('#play'); };

  /* « Nouveau » puis Ctrl+S ne doit pas réécrire le fichier du morceau précédent */
  await page.keyboard.press('Control+o');
  await dialogue(un);
  await attendre(async () => await page.inputValue('#bpm') === '112');
  const avantNouveau = fs.readFileSync(un, 'utf8');
  await page.click('#pmore');
  await page.click('#nm-new');
  await page.check('#newstyled');
  await page.click('#newok');
  await pause(1500);
  const neuf = path.join(sortie, 'neuf.zik.json');
  await page.keyboard.press('Control+s');
  await pause(2000);
  await dialogue(neuf);
  verifier('« Nouveau » puis Ctrl+S demande un autre fichier', await attendre(() => fs.existsSync(neuf)) && fs.readFileSync(un, 'utf8') === avantNouveau);

  /* les gestes d'un morceau fait sur le site sont gardés */
  const duSite = JSON.parse(fs.readFileSync(neuf, 'utf8'));
  duSite.chain = [0, 0];
  duSite.gestes = [{ n: 'low', at: 0.25, len: 0.5 }, { n: 'stop', at: 1, len: 0.25 }];
  const gestes = path.join(sortie, 'gestes.zik.json'), gestes2 = path.join(sortie, 'gestes2.zik.json');
  fs.writeFileSync(gestes, JSON.stringify(duSite));
  await page.keyboard.press('Control+o');
  await dialogue(gestes);
  await attendre(async () => (await morceauActuel()).gestes?.length === 2);
  await page.keyboard.press('Control+Shift+s');
  await dialogue(gestes2);
  verifier('gestes ouverts puis réenregistrés', await attendre(() => fs.existsSync(gestes2) && JSON.parse(fs.readFileSync(gestes2)).gestes?.length === 2));

  await lecture(true);
  await pause(3000);
  const avantEffet = await niveauSon();
  const arret = page.locator('button', { hasText: 'Arrêt de bande' }).first();
  await arret.scrollIntoViewIfNeeded();
  const b = await arret.boundingBox();
  await page.mouse.move(b.x + 5, b.y + 5);
  await page.mouse.down();
  await pause(2500);
  const pendant = await niveauSon(1000);
  await page.mouse.up();
  await pause(1000);
  const apresEffet = await niveauSon();
  verifier('arrêt de bande : le son s’éteint puis revient', avantEffet > 0.05 && pendant < avantEffet * 0.3 && apresEffet > 0.05, [avantEffet, pendant, apresEffet].map((x) => x.toFixed(3)).join(' '));

  await page.click('#visubtn');
  await pause(1500);
  const onde = () => page.evaluate(() => { const o = new Uint8Array(1024); Zik.app.engine.graph.analyser.getByteTimeDomainData(o); return Math.max(...o.map((x) => Math.abs(x - 128))); });
  verifier('la visualisation reçoit le son du moteur', await attendre(async () => await onde() > 3, 10000));
  await page.click('[data-visu="formes"]');
  await pause(6000);
  await page.screenshot({ path: path.join(sortie, 'visu.png') });
  console.log('visualisation : ' + await page.evaluate(() => Zik.visu.mode + ' ' + document.querySelector('.visu-titre').textContent + ' ' + document.querySelector('.visu-note').textContent));
  await page.click('[data-visu="barres"]');
  await page.keyboard.press('Escape');

  await lecture(false);
  await page.evaluate(() => Zik.app.history.commit('essai', (d) => { d.mix.lead.mute = true; }, { raw: true }));
  await pause(1000);
  await page.evaluate(() => Zik.app.engine.noteOn('lead', 72, 0.9));
  const aLaMain = await niveauSon(1500);
  await page.evaluate(() => Zik.app.engine.noteOff('lead', 72));
  verifier('piste muette : le jeu à la main s’entend', aLaMain > 0.02, aLaMain.toFixed(3));
  await page.evaluate(() => Zik.app.history.commit('essai', (d) => { d.mix.lead.mute = false; }, { raw: true }));

  /* le rond rouge : deux touches au clavier de l'ordinateur pendant la prise */
  await page.evaluate(() => Zik.ecran.choisir('lead'));
  const notesAvant = JSON.stringify((await morceauActuel()).patterns[0].lead);
  await page.click('#rec');
  await attendre(() => page.evaluate(() => Zik.app.engine.heardStep() >= 1), 30000);
  for (const t of ['KeyA', 'KeyD']) { await page.keyboard.down(t); await pause(250); await page.keyboard.up(t); await pause(400); }
  await page.locator('#takekeep').waitFor({ state: 'visible', timeout: 60000 });
  verifier('le rond rouge écrit la prise', JSON.stringify((await morceauActuel()).patterns[0].lead) !== notesAvant);
  await page.click('#takekeep');
  await lecture(false);

  for (const vue of ['melodie', 'mixage', 'tout']) {
    if (!await page.locator('#gviews').isVisible()) await page.click('#tabbtn-groovebox');
    await page.click(`[data-gview="${vue}"]`);
    await pause(800);
    await page.screenshot({ path: path.join(sortie, `vue-${vue}.png`) });
  }


  /* ---------- les choix de l'audit (étape 7) ---------- */
  await page.click('#tabbtn-groovebox');
  await page.click('[data-gview="tout"]');
  await page.click('#pmore');
  await page.click('#nm-saveas');
  const autreNom = path.join(sortie, 'sous.zik.json');
  await dialogue(autreNom);
  verifier('menu du nom, « Enregistrer sous… » : un nouveau fichier', await attendre(() => taille(autreNom) > 100));

  await page.setInputFiles('#midifile', midi);
  verifier('import MIDI', await attendre(async () => (await morceauActuel()).patterns.some((p) => p.lead.some(Boolean) || p.bass.some(Boolean) || Object.values(p.drums).some((v) => v.some(Boolean)))));
  await pause(1500);
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  const apresMidi = path.join(sortie, 'apres-midi.zik.json'), avantMidi = fs.readFileSync(autreNom, 'utf8');
  await page.keyboard.press('Control+s');
  await dialogue(apresMidi);
  verifier('après l’import MIDI, Ctrl+S demande un autre fichier', await attendre(() => taille(apresMidi) > 100) && fs.readFileSync(autreNom, 'utf8') === avantMidi);

  /* passage en boucle : le moteur Rust suit le séquenceur de la page */
  await page.evaluate(() => Zik.app.history.commit('essai', (d) => { d.bpm = 180; d.chain = [0, 0, 0, 0, 0, 0]; for (const p of d.patterns) p.bars = 1; }, { raw: true }));
  await page.click('[data-mode="song"]');
  const ruler = page.locator('.arr-ruler button');
  const b1 = await ruler.nth(1).boundingBox(), b2 = await ruler.nth(2).boundingBox();
  await page.mouse.move(b1.x + b1.width / 2, b1.y + b1.height / 2);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width / 2, b2.y + b2.height / 2, { steps: 5 });
  await page.mouse.up();
  await lecture(true);
  const mesures = [];
  for (let i = 0; i < 40; i++) { await pause(200); mesures.push(await page.evaluate(() => Zik.app.engine.position().chainIndex)); }
  await lecture(false);
  const vues = [...new Set(mesures.slice(12))].sort();
  verifier('passage en boucle : la lecture reste entre les deux mesures', vues.length === 2 && vues[1] - vues[0] === 1, mesures.join(''));

  await page.evaluate(() => { localStorage.setItem('zik.avance', '1'); localStorage.setItem('zik.strudel', '{"lang":"strudel"}'); });
  await page.reload();
  await page.waitForSelector('#enregistrer');
  await pause(3000);
  await page.click('#tabbtn-code');
  await pause(1500);
  await page.evaluate(() => Zik.strudelUI.editor.replaceAll('note("c3 e3 g3").s("sawtooth").lpf(slider(700, 100, 4000))._pianoroll()'));
  await page.click('.co-lang:not([hidden]) .co-apply');
  verifier('Strudel joue, avec le son de la fenêtre', await attendre(() => page.evaluate(() => !!Zik.strudel.active && !Zik.natif)));
  await pause(4000);
  verifier('glissière et dessin de Strudel', await page.locator('.cm-slider').count() === 1 && await page.locator('.cm-viz canvas').count() === 1);
  await page.screenshot({ path: path.join(sortie, 'strudel.png') });
  await fermerZik(nav);
} catch (e) {
  verifier('essai interrompu', false, String(e.stack || e));
  try { ecran('panne.png'); } catch {}
} finally {
  programme?.kill();
}
process.exit(echecs ? 1 : 0);
