// Rendus hors ligne : préréglages, niveaux, clics, repliement, justesse, boucles, mises à jour
const { serve, launch } = require('./G-common');
(async () => {
  const { server, url } = await serve();
  const browser = await launch(), page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url + '/blank');
  await page.addScriptTag({ url: url + '/app/js/modular.js' });
  await page.addScriptTag({ content: `
  const SR = 44100, M = () => Zik.modular;
  async function render(patch, seconds, play) {
    const ctx = new OfflineAudioContext(2, Math.round(seconds * SR), SR);
    await M().prepare(ctx);
    const inst = M().create(ctx, patch, ctx.destination);
    play(inst, ctx);
    const b = await ctx.startRendering();
    return [b.getChannelData(0).slice(), b.getChannelData(1).slice()];
  }
  function biquad(x, b0, b1, b2, a1, a2) { const y = new Float64Array(x.length); let x1=0,x2=0,y1=0,y2=0;
    for (let i=0;i<x.length;i++){const v=b0*x[i]+b1*x1+b2*x2-a1*y1-a2*y2;x2=x1;x1=x[i];y2=y1;y1=v;y[i]=v;} return y; }
  function lufs(ch) {   // ITU-R BS.1770, coefficients pour 44,1 kHz
    const k = ch.map(c => biquad(biquad(c, 1.53084123, -2.65097999, 1.16907939, -1.66365511, 0.71259542), 1, -2, 1, -1.98916967, 0.98919036));
    const n = SR*0.4|0, hop = SR*0.1|0, z = [];
    for (let s=0;s+n<=k[0].length;s+=hop){let e=0;for(const c of k)for(let i=s;i<s+n;i++)e+=c[i]*c[i];z.push(e/n);}
    const L = v => -0.691+10*Math.log10(v+1e-20), mean = a => a.reduce((p,q)=>p+q,0)/a.length;
    let g = z.filter(v=>L(v)>-70); if(!g.length) return -99; const t = L(mean(g))-10; g = g.filter(v=>L(v)>t); return L(mean(g));
  }
  function stats(ch) { let peak=0, bad=0, jump=0; for (const c of ch) for (let i=0;i<c.length;i++){ const v=c[i]; if(!isFinite(v)) bad++; peak=Math.max(peak,Math.abs(v)); if(i) jump=Math.max(jump,Math.abs(v-c[i-1])); }
    return { peak, bad, jump }; }
  function fft(re, im) { const n=re.length; for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
    for(let l=2;l<=n;l<<=1){const a=-2*Math.PI/l;for(let i=0;i<n;i+=l)for(let k=0;k<l/2;k++){const wr=Math.cos(a*k),wi=Math.sin(a*k),p=i+k,q=p+l/2,tr=re[q]*wr-im[q]*wi,ti=re[q]*wi+im[q]*wr;re[q]=re[p]-tr;im[q]=im[p]-ti;re[p]+=tr;im[p]+=ti;}}}
  function spectrum(x, from, n) { const re=new Float64Array(n), im=new Float64Array(n);
    for(let i=0;i<n;i++){const w=0.35875-0.48829*Math.cos(2*Math.PI*i/n)+0.14128*Math.cos(4*Math.PI*i/n)-0.01168*Math.cos(6*Math.PI*i/n);re[i]=x[from+i]*w;}
    fft(re,im); return Array.from({length:n/2},(_, i)=>Math.hypot(re[i],im[i])); }
  function simple(mods, cables) {
    return { modules: mods.map(([id,type,params])=>({id,type,x:0,y:0,params:params||{}})), cables: cables.map(s=>{const [a,b]=s.split('>');return {from:a.split('.'),to:b.split('.')};}) };
  }
  ` });
  let fail = 0;
  const check = (ok, msg) => { console.log((ok ? 'ok   ' : 'FAIL ') + msg); if (!ok) fail++; };

  // 1. Préréglages : phrase de quatre notes puis fin de relâche
  const res = await page.evaluate(async () => {
    const out = [];
    for (const p of M().PRESETS) {
      const t0 = performance.now();
      const ch = await render(p.patch, 6, (i) => {
        const n = p.note;
        [[0.05, 0, 0.9], [1.0, 12, 0.5], [1.6, 7, 0.4], [2.1, 3, 1.6]].forEach(([t, d, len]) => { i.noteOn(n + d, 0.8, t); i.noteOff(t + len); });
      });
      const ms = performance.now() - t0, s = stats(ch);
      const head = ch[0].slice(0, 2000).reduce((a, v) => Math.max(a, Math.abs(v)), 0);
      out.push({ id: p.id, lufs: lufs(ch), ...s, head, cpu: ms / 6000, st: ch[0].some((v, i) => Math.abs(v - ch[1][i]) > 1e-3) });
    }
    return out;
  });
  for (const r of res) check(!r.bad && r.lufs > -24 && r.lufs < -10 && r.peak <= 0.892 && r.head < 1e-3,
    `${r.id.padEnd(9)} ${r.lufs.toFixed(1)} LUFS  crête ${r.peak.toFixed(2)}  saut max ${r.jump.toFixed(2)}  charge ${(r.cpu * 100).toFixed(1)} %  ${r.st ? 'stéréo' : 'mono'}`);

  // 2. Clics : sinus tenu, changements de câblage et de paramètres en cours de rendu
  const clk = await page.evaluate(async () => {
    const base = simple([['k','clavier'],['o','osc',{forme:3}],['e','env',{a:0.005,d:0.1,s:1,r:0.05}],['a','vca'],['s','sortie']],
      ['k.hauteur>o.hauteur','k.gate>e.gate','e.sortie>a.cv','o.sortie>a.entree','a.sortie>s.entree']);
    const ch = await render(base, 2, (i) => {
      i.noteOn(69, 1, 0.1); i.noteOn(69, 1, 0.5); i.noteOff(0.9); i.noteOn(69, 1, 0.9);
      i.setParam('s', 'volume', 0.4, 1.2); i.setParam('a', 'base', 0.5, 1.4); i.setParam('a', 'base', 0, 1.6); i.noteOff(1.6);
    });
    return { jump: stats(ch).jump, ideal: 2 * Math.PI * 440 / SR * Math.max(...ch[0].map(Math.abs)), tail: Math.max(...ch[0].slice(-4000).map(Math.abs)), a: Math.max(...ch[0].slice(48000, 52000).map(Math.abs)), b: Math.max(...ch[0].slice(68000, 69000).map(Math.abs)) };
  });
  check(clk.jump < clk.ideal * 1.3, `pas de clic (saut ${clk.jump.toFixed(4)} pour un sinus idéal ${clk.ideal.toFixed(4)})`);
  check(clk.a > clk.b * 1.5, `setParam daté appliqué hors ligne (${clk.a.toFixed(2)} -> ${clk.b.toFixed(2)})`);
  check(clk.tail < 1e-3, 'silence après la relâche');

  // 3. Justesse
  const tune = await page.evaluate(async () => {
    const out = [];
    for (const forme of [0, 1, 2, 3]) for (const midi of [24, 45, 69, 93, 105]) {
      const ch = await render(simple([['k','clavier'],['o','osc',{forme}],['s','sortie']], ['k.hauteur>o.hauteur','o.sortie>s.entree']), 3, (i) => i.noteOn(midi, 1, 0));
      const n = 65536, sp = spectrum(ch[0], 40000, n), f0 = 440 * Math.pow(2, (midi - 69) / 12), want = f0 * n / SR;
      let p = Math.round(want * 0.9); for (let i = p; i < want * 1.1 + 2; i++) if (sp[i] > sp[p]) p = i;
      const a = Math.log(sp[p - 1]), b = Math.log(sp[p]), c = Math.log(sp[p + 1]), f = (p + 0.5 * (a - c) / (a - 2 * b + c)) * SR / n;
      out.push({ forme, midi, cents: 1200 * Math.log2(f / f0) });
    }
    return out;
  });
  const worst = tune.reduce((a, r) => Math.max(a, Math.abs(r.cents)), 0);
  check(worst < 2, `justesse : écart max ${worst.toFixed(2)} cents sur ${tune.length} mesures`);

  // 4. Repliement : énergie hors harmoniques, comparée à une scie naïve
  const al = await page.evaluate(async () => {
    const out = [];
    for (const [forme, name] of [[0, 'scie'], [1, 'impulsion'], [2, 'triangle']]) {
      const midi = 96, f0 = 440 * Math.pow(2, (midi - 69) / 12), n = 65536;
      const ch = await render(simple([['o','osc',{forme, oct:3}],['s','sortie',{volume:0.6}]], ['o.sortie>s.entree']), 2.5, () => {});
      const fo = 261.6255653 * 8, naive = Float32Array.from(ch[0], (_, i) => { const t = (i * fo / SR) % 1; return forme === 2 ? 1 - 4 * Math.abs(t - 0.5) : forme === 1 ? (t < 0.5 ? 1 : -1) : 2 * t - 1; });
      const bruit = (x) => { const s = spectrum(x, 20000, n); let h = 0, a = 0;
        for (let i = 8; i < 16000 * n / SR; i++) { const f = i * SR / n, k = Math.round(f / fo), e = s[i] * s[i]; if (k > 0 && Math.abs(f - k * fo) < 6 * SR / n) h += e; else a += e; }
        return 10 * Math.log10(a / h); };
      out.push({ name, db: bruit(ch[0]), naive: bruit(naive) });
    }
    return out;
  });
  for (const r of al) check(r.db < r.naive - 8 && r.db < -25, `repliement ${r.name} à 2093 Hz : ${r.db.toFixed(1)} dB (naïf ${r.naive.toFixed(1)} dB)`);

  // 5. Boucles de rétroaction extrêmes
  const fb = await page.evaluate(async () => {
    const p = simple([['o','osc'],['m','mix',{n1:1,n2:1,n3:1,n4:1}],['f','filtre',{res:1,drive:1,coupure:2000,qmod:6}],['d','disto',{drive:1,niveau:1}],['dl','delai',{retour:0.95,dosage:1,temps:0.02}],['r','reverbe',{taille:1,dosage:1}],['s','sortie',{volume:1}]],
      ['o.sortie>m.e1','d.sortie>m.e2','dl.sortie>m.e3','r.sortie>m.e4','m.sortie>f.entree','f.sortie>d.entree','d.sortie>dl.entree','dl.sortie>r.entree','m.sortie>f.coupure','r.sortie>s.entree']);
    const ch = await render(p, 6, () => {});
    return stats(ch);
  });
  check(!fb.bad && fb.peak <= 0.892, `rétroaction bornée (crête ${fb.peak.toFixed(2)})`);

  // 6. update() et dispose() en temps réel
  const up = await page.evaluate(async () => {
    const ctx = new AudioContext(); await ctx.resume(); await M().prepare(ctx);
    const an = ctx.createAnalyser(); an.connect(ctx.destination);
    const inst = M().create(ctx, M().PRESETS[0].patch, an), buf = new Float32Array(2048), wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const level = () => { an.getFloatTimeDomainData(buf); return Math.max(...buf.map(Math.abs)); };
    inst.noteOn(40, 0.8); await wait(200); const a = level();
    for (const p of M().PRESETS) { inst.update(p.patch); inst.noteOn(p.note, 0.8); await wait(60); }
    inst.update(M().PRESETS[2].patch); inst.setParam('s', 'volume', 0); await wait(400); const z = level();
    inst.setParam('s', 'volume', 0.8); inst.noteOn(60, 1); await wait(2000); const b = level(); inst.dispose(); await wait(200);
    return { a, z, b, after: level() };
  });
  check(up.a > 0.02 && up.b > 0.02 && up.z < up.b && up.after < 1e-3, `temps réel : ${JSON.stringify(up)}`);

  check(!errors.length, 'aucune erreur console ' + errors.join(' | '));
  await browser.close(); server.close();
  console.log(fail ? fail + ' échec(s)' : 'TOUT PASSE'); process.exit(fail ? 1 : 0);
})();
