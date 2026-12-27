/* Effets classiques des démos et des lecteurs des années 90, écrits pour Zik : un seul calcul par point, donc bien
   plus légers que les visuels MilkDrop. Chargé à la demande par js/visu.js, et copié dans Zik Visu (widget-android).
   window.zikEffets(canvas) rend { liste, choisir, taille, dessiner }. */
(function () {
'use strict';
const COMMUN = `precision mediump float;
uniform vec2 res; uniform float t, basse, medium, aigu, coup, voyage;
uniform sampler2D onde, spectre, avant;
#define PI 3.14159265
float o(float x){ return texture2D(onde, vec2(x, .5)).r * 2. - 1.; }
float s(float x){ return texture2D(spectre, vec2(x, .5)).r; }
vec3 teinte(float h){ return .5 + .5 * cos(6.2832 * (h + vec3(0., .33, .67))); }
float hasard(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
vec2 centre(){ return (gl_FragCoord.xy - .5 * res) / min(res.x, res.y); }
`;

/* garde : l'effet relit l'image précédente (traînées) */
const EFFETS = [
  { nom: 'Plasma', src: `void main(){ vec2 p = centre() * 3.;
    float v = sin(p.x * 1.7 + voyage) + sin(p.y * 1.3 - voyage * .8) + sin((p.x + p.y) + voyage * .6)
            + sin(length(p + vec2(sin(voyage * .3), cos(voyage * .4)) * 1.5) * (2.5 + basse * 2.));
    gl_FragColor = vec4(teinte(v * .16 + t * .02) * (.35 + .65 * medium + .3 * coup), 1.); }` },
  { nom: 'Tunnel', src: `void main(){ vec2 p = centre() + .12 * vec2(sin(t * .4), cos(t * .31));
    float r = length(p) + .001, a = atan(p.y, p.x) / PI;
    vec2 u = vec2(a * 6. + sin(t * .2) * 2., .5 / r + voyage * 1.5);
    float damier = smoothstep(-.2, .2, sin(u.x * PI) * sin(u.y * PI * 2.));
    vec3 c = teinte(u.y * .05 + a * .5) * (.15 + .85 * damier) * (.4 + basse + coup * .4);
    gl_FragColor = vec4(c * smoothstep(0., .45, r), 1.); }` },
  { nom: 'Champ d’étoiles', src: `void main(){ vec2 p = centre(); vec3 c = vec3(0.);
    for (int i = 0; i < 4; i++) { float z = fract(float(i) * .25 + voyage * .12);
      vec2 q = p * (1. - z) * 14. + float(i) * 17.3, g = floor(q), f = fract(q) - .5;
      vec2 d = f - (vec2(hasard(g), hasard(g + 7.)) - .5) * .7;
      if (hasard(g + 3.) > .6) c += teinte(hasard(g + 5.) * .3 + .5) * smoothstep(.12 + .08 * coup, 0., length(d)) * z * 1.6; }
    gl_FragColor = vec4(c * (.7 + basse), 1.); }` },
  { nom: 'Oscilloscope', garde: true, src: `void main(){ vec2 uv = gl_FragCoord.xy / res;
    vec2 q = (uv - .5) * (.985 - basse * .02) + .5;
    vec3 c = texture2D(avant, q).rgb * .91 - .006;
    float y = .5 + o(uv.x) * .22;
    c += teinte(t * .04 + uv.x * .3) * smoothstep(.012 + coup * .008, 0., abs(uv.y - y));
    gl_FragColor = vec4(c, 1.); }` },
  { nom: 'Soleil d’ondes', garde: true, src: `void main(){ vec2 uv = gl_FragCoord.xy / res, p = centre();
    vec2 q = uv - .5; float a = .012 + medium * .03; q = mat2(cos(a), -sin(a), sin(a), cos(a)) * q * .965 + .5;
    vec3 c = texture2D(avant, q).rgb * .93 - .006;
    float an = atan(p.y, p.x), x = abs(an) / PI;
    float r = .2 + basse * .08 + o(x) * .12;
    c += teinte(t * .05 + x * .4) * smoothstep(.014, 0., abs(length(p) - r));
    gl_FragColor = vec4(c, 1.); }` },
  { nom: 'Feu', garde: true, src: `float bruit(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hasard(i), hasard(i + vec2(1., 0.)), f.x), mix(hasard(i + vec2(0., 1.)), hasard(i + vec2(1., 1.)), f.x), f.y); }
    void main(){ vec2 uv = gl_FragCoord.xy / res; float px = 1. / res.x, py = 1. / res.y;
    vec2 q = uv - vec2((bruit(vec2(uv.x * 28., uv.y * 40. - t * 7.)) - .5) * px * 6., 0.);
    /* quatre hauteurs différentes : une seule laisserait des rayures */
    float v = texture2D(avant, q - vec2(0., py * 2.)).a * .25 + texture2D(avant, q + vec2(px * 2., -py * 3.)).a * .25
            + texture2D(avant, q - vec2(px * 2., py * 4.)).a * .25 + texture2D(avant, q - vec2(0., py * 7.)).a * .25;
    v -= .004 + bruit(uv * vec2(46., 40.) - vec2(0., t * 9.)) * .012;
    if (uv.y < .03) v = smoothstep(.25, .75, bruit(vec2(uv.x * 24., t * 4.))) * (.6 + s(uv.x * .6) * .7 + coup * .3);
    v = clamp(v, 0., 1.);
    gl_FragColor = vec4(smoothstep(0., .4, v), smoothstep(.25, .8, v), smoothstep(.65, 1., v), v); }` },
  { nom: 'Métaballes', src: `void main(){ vec2 p = centre(); float v = 0.;
    for (int i = 0; i < 6; i++) { float k = float(i);
      vec2 c = vec2(sin(voyage * (.31 + k * .07) + k * 2.), cos(voyage * (.23 + k * .05) + k)) * vec2(.33, .6);
      v += (.008 + .012 * s(k / 6.)) / (dot(p - c, p - c) + .001); }
    vec3 c = teinte(v * .12 + t * .03) * smoothstep(.6, 1.1, v) + teinte(t * .03 + .5) * smoothstep(.25, 0., abs(v - .6)) * .5;
    gl_FragColor = vec4(c * (.7 + .5 * medium), 1.); }` },
  { nom: 'Kaléidoscope', src: `void main(){ vec2 p = centre(); float r = length(p), a = atan(p.y, p.x) + voyage * .08;
    a = abs(mod(a, PI / 3.) - PI / 6.);
    vec2 q = vec2(cos(a), sin(a)) * r * (5. - basse * 1.5);
    for (int i = 0; i < 3; i++) q = abs(q - vec2(.9, .45 + .2 * sin(voyage * .2))) * 1.25;
    float v = sin(q.x * 1.5 + voyage) * sin(q.y * 1.5 - voyage * .7);
    gl_FragColor = vec4(teinte(v * .3 + r + t * .02) * smoothstep(.05, .7, abs(v)) * (.45 + medium + coup * .3), 1.); }` },
  { nom: 'Anneaux', src: `void main(){ vec2 p = centre(); float r = length(p), a = abs(atan(p.x, p.y)) / PI;
    float k = floor(r * 14. - voyage * 1.2), f = fract(r * 14. - voyage * 1.2) - .5;
    float e = s(fract(hasard(vec2(k, 1.)) * .8));
    float trait = smoothstep(.08 + e * .35, 0., abs(f));
    float arc = smoothstep(e + .15, e, abs(a - hasard(vec2(k, 2.))));
    gl_FragColor = vec4(teinte(k * .07) * trait * (.25 + arc) * (.5 + e) * smoothstep(1.1, .2, r), 1.); }` },
  { nom: 'Spectre en étoile', src: `void main(){ vec2 p = centre(); float r = length(p), a = abs(atan(p.x, p.y)) / PI;
    float n = 40., i = floor(a * n), x = (i + .5) / n, v = s(x);
    float dedans = .13 + basse * .06, bout = dedans + v * .38;
    float barre = smoothstep(.12, .2, fract(a * n)) * smoothstep(.88, .8, fract(a * n));
    vec3 c = teinte(x * .7 + t * .03) * barre * step(dedans, r) * step(r, bout);
    c += teinte(t * .03 + .5) * smoothstep(dedans, 0., r) * (.2 + coup);
    gl_FragColor = vec4(c, 1.); }` },
  { nom: 'Horizon', src: `void main(){ vec2 p = centre(); vec3 c;
    float h = -.05, crete = h + abs(o(abs(p.x) * .9)) * .12;
    if (p.y < h) { float z = .25 / (h - p.y + .002); float x = p.x * z * .5;
      float g = max(smoothstep(.06 * z, 0., abs(fract(x * 2.) - .5) * .5), smoothstep(.05 * z, 0., abs(fract(z * .7 + voyage) - .5) * .5));
      c = vec3(.9, .15, .35) * g * (.5 + basse) / (1. + z * .15); }
    else { float d = length(p - vec2(0., .22)); float disque = smoothstep(.25 + basse * .04, .24 + basse * .04, d);
      disque *= step(.35, fract(p.y * 28. - t)) + step(.2, p.y);
      c = mix(vec3(.03, .02, .09), vec3(1., .55, .15), min(1., disque)) + vec3(.5, .2, .6) * s(abs(p.x)) * smoothstep(.08, 0., p.y - h) + vec3(.2, .8, .9) * smoothstep(.006, 0., abs(p.y - crete)); }
    gl_FragColor = vec4(c, 1.); }` },
  { nom: 'Interférences', src: `void main(){ vec2 p = centre();
    vec2 a = vec2(sin(voyage * .23), cos(voyage * .31)) * .35, b = vec2(cos(voyage * .19), sin(voyage * .27)) * .35;
    float v = sin(length(p - a) * (38. + basse * 14.)) * sin(length(p - b) * (38. + medium * 14.));
    gl_FragColor = vec4(teinte(length(p - a) - length(p - b) + t * .03) * smoothstep(-.1, .6, v) * (.4 + .5 * medium + .4 * coup), 1.); }` }
];

window.zikEffets = function (canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const compiler = (type, src) => {
    const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  };
  const sommet = compiler(gl.VERTEX_SHADER, 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }');
  const programme = (src) => {
    const p = gl.createProgram();
    gl.attachShader(p, sommet); gl.attachShader(p, compiler(gl.FRAGMENT_SHADER, src)); gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    return p;
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const texture = (unite) => {
    const x = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unite); gl.bindTexture(gl.TEXTURE_2D, x);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    return x;
  };
  const tOnde = texture(0), tSpectre = texture(1);
  const images = [0, 1].map(() => ({ t: texture(2), f: gl.createFramebuffer() }));
  const copie = programme('precision mediump float; uniform sampler2D avant; uniform vec2 res; void main(){ gl_FragColor = vec4(texture2D(avant, gl_FragCoord.xy / res).rgb, 1.); }');
  const faits = [];
  let w = 2, h = 2, effet = 0, tour = 0, t = 0, voyage = 0, basse = 0, medium = 0, aigu = 0, moyenne = 0, coup = 0;

  function vider() {
    for (const i of images) { gl.bindFramebuffer(gl.FRAMEBUFFER, i.f); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function taille(largeur, hauteur) {
    w = canvas.width = largeur; h = canvas.height = hauteur;
    gl.activeTexture(gl.TEXTURE2);
    for (const i of images) {
      gl.bindTexture(gl.TEXTURE_2D, i.t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, i.f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, i.t, 0);
    }
    vider();
  }
  function choisir(n) {
    if (!faits[n]) {
      const p = programme(COMMUN + EFFETS[n].src), u = {};
      for (const k of ['res', 't', 'basse', 'medium', 'aigu', 'coup', 'voyage', 'onde', 'spectre', 'avant']) u[k] = gl.getUniformLocation(p, k);
      faits[n] = { p, u };
    }
    effet = n;
    vider();
  }
  /* onde : octets (128 = silence) ; bandes : octets de 0 à 255, du grave à l'aigu ; dt en secondes */
  function dessiner(onde, bandes, dt) {
    const part = (a, b) => { let x = 0; for (let i = a; i < b; i++) x += bandes[i]; return x / (b - a) / 255; };
    const b = part(0, 7), m = part(7, 20), a = part(20, bandes.length);
    const lisser = (avant, vers) => avant + (vers - avant) * (vers > avant ? 0.45 : 0.12);
    basse = lisser(basse, b); medium = lisser(medium, m); aigu = lisser(aigu, a);
    coup = Math.max(coup * 0.86, Math.min(1, Math.max(0, b - moyenne - 0.06) * 4));
    moyenne += (b - moyenne) * 0.06;
    t = (t + dt) % 600; voyage = (voyage + dt * (0.5 + basse * 1.6)) % 1200;

    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tOnde);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, onde.length, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, onde);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tSpectre);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, bandes.length, 1, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bandes);

    const { p, u } = faits[effet], garde = EFFETS[effet].garde;
    gl.useProgram(p);
    gl.viewport(0, 0, w, h);
    gl.uniform2f(u.res, w, h);
    for (const [k, v] of Object.entries({ t, basse, medium, aigu, coup, voyage })) gl.uniform1f(u[k], v);
    gl.uniform1i(u.onde, 0); gl.uniform1i(u.spectre, 1); gl.uniform1i(u.avant, 2);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, garde ? images[tour].t : null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, garde ? images[1 - tour].f : null);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (garde) {
      tour = 1 - tour;
      gl.useProgram(copie);
      gl.uniform2f(gl.getUniformLocation(copie, 'res'), w, h);
      gl.uniform1i(gl.getUniformLocation(copie, 'avant'), 2);
      gl.bindTexture(gl.TEXTURE_2D, images[tour].t);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }
  return { liste: EFFETS.map(e => e.nom), choisir, taille, dessiner };
};
})();
