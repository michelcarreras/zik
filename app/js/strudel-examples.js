/* Exemples Strudel écrits pour Zik, avec les sons de Zik. 1 tour = 1 mesure : setcpm(tempo / 4). */
(function () {
'use strict';
const root = typeof window !== 'undefined' ? window : globalThis;
const Zik = root.Zik = root.Zik || {};

Zik.strudelExamples = [
  { id: 'premiers-pas', name: 'Premiers pas', code: `// bd grosse caisse, sd caisse claire, hh charleston
// Changez une lettre puis « Appliquer »
setcpm(110/4)

$: s("bd sd bd sd")
$: s("hh*8").gain(.4)
$: note("c2 ~ c2 eb2").s("bass")
` },
  { id: 'glissieres', name: 'Glissières et dessins', code: `// Appliquer, puis bouger les glissières pendant que ça joue
setcpm(124/4)

$: s("bd*4").bank("acier")
  ._scope()

$: s("hh*8").gain(slider(0.3, 0, 0.8))

$: note("<[a1 a2]*4 [f1 f2]*4>").s("sawtooth")
  .lpf(slider(700, 100, 4000)).lpq(6).decay(.15).sustain(0).gain(.6)
  ._pianoroll()
` },
  { id: 'techno', name: 'Techno', code: `setcpm(132/4)

$: s("bd*4").bank("acier")
$: s("[~ oh]*4").bank("acier").gain(.35)
$: s("~ cp ~ cp").bank("acier").gain(.6).room(.25)
$: s("hh*16").bank("acier").gain("[.35 .15 .25 .15]*4")

// basse en doubles croches, filtre qui s'ouvre sur huit mesures
$: note("a1*16").s("sawtooth")
  .lpf(sine.range(180, 1600).slow(8)).lpq(8)
  .decay(.11).sustain(0).gain(.6)

$: s("perc(3,8)").bank("acier").gain(.35).pan(sine.range(.2, .8).slow(3))
` },
  { id: 'house', name: 'House', code: `setcpm(122/4)

$: s("bd*4, ~ cp, [~ oh]*4").bank("neuf").gain("0.9 0.8")
$: s("hh*16").bank("neuf").gain("[.15 .3]*8")

$: chord("<Am7 F^7 C^7 G7>").voicing().s("rhodes")
  .struct("~ x ~ [~ x]").room(.35).gain(.7)

$: note("<a1 f1 c2 g1>").struct("x ~ [~ x] ~ ~ x ~ x").s("bass")
` },
  { id: 'dnb', name: 'Drum and bass', code: `setcpm(174/4)

$: s("bd ~ ~ ~ ~ ~ ~ ~ ~ ~ bd ~ ~ ~ ~ ~").bank("neuf")
$: s("~ ~ ~ ~ sd ~ ~ ~ ~ ~ ~ ~ sd ~ ~ ~").bank("neuf")
$: s("hh*16").gain("[.4 .15]*8").sometimesBy(.2, x => x.ply(2))

// grosse basse : deux dents de scie désaccordées et un sous-grave
$: note("<e1 e1 g1 d1>").s("supersaw").lpf(420).release(.1).gain(.55)
$: note("<e1 e1 g1 d1>").s("sine").release(.1).gain(.55)

$: n("0 ~ 4 ~ 6 ~ <4 7> ~").scale("E4:minor").s("vibes")
  .every(4, rev).delay(.4).delaytime(.259).gain(.6)
` },
  { id: 'ambient', name: 'Ambient', code: `setcpm(72/4)

$: chord("<Am9 F^9 C^7 Em7>/2").voicing().s("strings")
  .attack(.6).release(1.5).room(.7).rsize(6).gain(.8)

$: n("0 [2 4] <6 7> ~").scale("A4:minor").s("vibes")
  .degradeBy(.25).delay(.55).delayfeedback(.55).room(.5).gain(.6)

$: note("<a2 f2 c2 e2>/2").s("sine").attack(.8).release(2).gain(.3)

$: n("<7 4 9 2>").scale("A4:minor").s("kalimba").late(.375).room(.8).gain(.45)
` },
  { id: 'lofi', name: 'Lo-fi', code: `setcpm(78/4)

$: s("bd ~ ~ bd ~ ~ bd ~").bank("poussiere")
$: s("~ sd ~ sd").bank("poussiere").gain(.7)
$: s("hh*8").bank("poussiere").gain("[.45 .2]*4").swingBy(1/6, 4)

$: chord("<Dm9 G7 C^9 A7>").voicing().s("piano")
  .lpf(2200).room(.35).gain(.75)

$: note("<d2 g1 c2 a1>").struct("x ~ ~ x ~ ~ x ~").s("bass")

$: n("<0 ~ 2 ~> 4 ~ <7 6>").scale("D4:dorian").s("kalimba")
  .sometimes(x => x.late(1/16)).delay(.3).gain(.5)
` },
  { id: 'acid', name: 'Acid', code: `setcpm(128/4)

$: s("bd*4").bank("huit")
$: s("[~ oh]*4").bank("huit").gain(.3)
$: s("~ cp").bank("huit").gain(.6)

// la ligne acide : résonance forte et enveloppe de filtre
$: note("a1 a2 a1 [a1 c2] a1 g2 a1 <e2 [e2 g2]>").fast(2)
  .s("sawtooth").lpf(sine.range(250, 900).slow(8)).lpq(14)
  .lpenv(4).lpd(.14).lps(.1).decay(.16).sustain(.2)
  .every(4, x => x.add(note(12))).delay(.2).gain(.45)
` },
  { id: 'funk', name: 'Funk', code: `setcpm(104/4)

$: s("bd ~ [~ bd] ~ ~ bd ~ ~").bank("club")
$: s("~ sd ~ [sd ~]").bank("club")
$: s("hh*16").bank("club").gain("[.55 .2 .35 .2]*4")

$: note("e2 ~ [e2 e3] ~ g2 ~ [~ a2] b2").s("bass")

$: chord("<Em7 A7>").voicing().s("rhodes")
  .struct("~ [~ x] ~ [x ~ x ~]").clip(.6).gain(.7)

$: s("perc(5,16,2)").bank("club").gain(.35).pan(.75)
` },
  { id: 'generatif', name: 'Génératif', code: `setcpm(96/4)

// le hasard de Strudel rejoue la même chose à chaque écoute
const gamme = "D4:minor:pentatonic"

$: n(irand(8).segment(8)).scale(gamme).s("kalimba")
  .degradeBy(.35).delay(.45).delaytime(.3125).pan(rand)

$: n(perlin.range(0, 7).segment(4)).scale(gamme).s("vibes")
  .gain(.5).room(.6)

$: note("<d2 a1 c2 f1>").struct("x(3,8)").s("bass")
$: s("bd(3,8), hh(7,16), ~ perc").bank("velours").gain(.7)
` }
];
if (typeof module !== 'undefined' && module.exports) module.exports = Zik.strudelExamples;
})();
