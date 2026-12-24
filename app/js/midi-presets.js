/* Zik.midiPresets : réglages d'usine des claviers MIDI courants, choisis d'après le nom annoncé par l'appareil.
 * On ne reprend que des numéros (des faits), jamais le code d'autrui. Sources acceptées : la documentation du
 * fabricant ; sinon deux sources indépendantes qui concordent, et le préréglage porte alors « check: true »
 * (affiché « à confirmer »). Une valeur sans source ne s'ajoute pas : la détection guidée (midi.js) sert à ça.
 *
 * name     : nom affiché sur la ligne de l'appareil
 * match    : expression que le nom annoncé doit contenir ; skip : expression qui l'écarte
 * source   : adresses des sources
 * pads     : ch = canal MIDI des pads, compté à partir de 0 (9 = canal 10) ;
 *            notes = note -> voix de la batterie (absent : notes non sûres, correspondance habituelle)
 * knobs    : numéro de commande (CC) -> réglage : cut, drive, pan, duck, dly, rev (piste jouée par le clavier),
 *            vol:drums, vol:bass, vol:chords, vol:lead, master.vol, master.drive, master.glue
 * variants : le nom ne dit pas quel programme est chargé et les valeurs diffèrent : la personne choisit,
 *            rien n'est appliqué avant */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});
  const VOICES = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
  /* une rangée de huit pads à partir de la note first : les huit voix dans l'ordre de la grille */
  const row = first => Object.fromEntries(VOICES.map((v, i) => [first + i, v]));
  const GM = { ch: 9 };
  const BANKS = { ch: 9, notes: Object.assign(row(36), row(44)) };       // banques A et B
  /* les commandes cc, dans l'ordre du clavier, reçoivent les réglages ; null : commande laissée libre */
  const EIGHT = ['cut', 'drive', 'pan', 'duck', 'dly', 'rev', 'master.drive', 'master.glue'];
  const FADERS = ['vol:drums', 'vol:bass', 'vol:chords', 'vol:lead', 'master.vol'];
  const map = (ccs, targets) => Object.fromEntries(ccs.map((c, i) => [c, targets[i]]).filter(x => x[0] !== null));
  const eight = first => map(Array.from({ length: 8 }, (_, i) => first + i), EIGHT);

  const GH = 'https://github.com/';
  const ABLETON = GH + 'gluon/AbletonLive12_MIDIRemoteScripts/tree/main/';
  const ARDOUR = GH + 'Ardour/ardour/blob/master/share/midi_maps/';
  const MIXXX = GH + 'mixxxdj/mixxx/tree/main/res/controllers';
  const RACK = GH + 'kalexis1994/rackforge/blob/main/hardware/controllers/catalog/';
  const SPECTRA = 'https://support.spectrasonics.net/manual/Omnisphere3HW/3/en/topic/setting-up-the-';

  Zik.midiPresets = [
    {
      name: 'Arturia MiniLab 3',
      match: /minilab ?3\b/i,
      skip: /din|mcu|alv/i,                       // ports annexes (la prise DIN relaie un autre appareil)
      source: ['https://dl.arturia.net/products/minilab-3/manual/minilab-3_Manual_1_0_5_EN.pdf'],
      pads: BANKS,
      /* commandes du mode Arturia (Analog Lab) : potards 1 à 8, puis curseurs 1 à 4 */
      knobs: map([74, 71, 76, 77, 93, 18, 19, 16, 82, 83, 85, 17],
        ['cut', 'drive', 'pan', 'duck', 'master.drive', 'master.glue', 'dly', 'rev', 'vol:drums', 'vol:bass', 'vol:chords', 'vol:lead'])
    },
    {
      name: 'Arturia MiniLab mkII',
      match: /minilab ?mk ?(ii|2)\b/i,
      skip: /din|mcu|alv/i,
      check: true,
      source: ['https://dl.arturia.net/products/minilab-mkII/manual/minilab-mkii_Manual_1_1_EN.pdf',
        ARDOUR + 'Arturia_MiniLab_mkII.map', GH + 'aolsenjazz/super-controller/blob/main/src/shared/drivers/arturia-minilab-mkii.ts'],
      pads: { ch: 9, notes: row(36) },
      /* mémoire « Analog Lab » ; les deux boutons cliquables (1 et 9) envoient des pas relatifs : laissés libres */
      knobs: map([74, 71, 76, 77, 93, 73, 75, 18, 19, 16, 17, 91, 79, 72],
        ['cut', 'drive', 'pan', 'duck', 'dly', 'rev', 'master.drive', 'vol:drums', 'vol:bass', 'vol:chords', 'vol:lead', 'master.vol', 'master.glue'])
    },
    {
      name: 'Arturia KeyLab Essential',
      match: /keylab essential/i,
      skip: /mk ?[23]|din|mcu|alv|daw/i,
      source: ['https://dl.arturia.net/products/keylab-essential-49/manual/keylab-essential_Manual_1_0_3_EN.pdf'],
      pads: { ch: 9, notes: row(36) }             // les numéros des potards ne sont pas documentés
    },
    {
      name: 'Arturia KeyLab (première version)',
      match: /keylab ?(25|49|61|88)\b/i,
      skip: /essential|mk|din|daw/i,
      check: true,
      source: [ARDOUR + 'Arturia_KeyLab49.map', ABLETON + 'KeyLab', MIXXX],
      /* curseurs 1 à 4 et curseur 9 ; les potards sont sans fin (pas relatifs) : laissés libres */
      knobs: map([73, 75, 79, 72, 85], FADERS)
    },
    {
      name: 'Novation Launchkey Mini MK3',
      match: /launchkey mini.*mk ?3/i,
      skip: /daw|incontrol|midiin2/i,
      check: true,
      source: [SPECTRA + 'launchkey-mini-mk3', RACK + 'novation-launchkey-mini-mk3/SOURCES.md'],
      pads: GM,
      knobs: eight(21)                             // mode « Custom » des potards
    },
    {
      name: 'Novation Launchkey MK3',
      match: /launchkey.*mk ?3/i,
      skip: /mini|daw|incontrol|midiin2/i,
      check: true,
      source: ['https://fael-downloads-prod.focusrite.com/customer/prod/downloads/launchkey_mk3_programmer_s_reference_guide_v1_en.pdf',
        SPECTRA + 'launchkey-49-mk3', RACK + 'novation-launchkey-mk3/SOURCES.md'],
      pads: GM,
      /* modes « Custom » d'usine ; les curseurs n'existent que sur les 49 et 61 touches */
      knobs: Object.assign(eight(21), map([71, 72, 73, 74, 79], FADERS))
    },
    {
      name: 'Novation Launchkey MK4',
      match: /launchkey.*mk ?4/i,
      skip: /daw|midiin2/i,
      check: true,
      source: ['https://fael-downloads-prod.focusrite.com/customer/prod/downloads/launchkey_mk4_programmer_s_reference_guide_v2_en.pdf',
        SPECTRA + 'launchkey-49-mk4', RACK + 'novation-launchkey-mk4/SOURCES.md'],
      pads: GM,
      knobs: Object.assign(eight(21), map([71, 72, 73, 74, 79], FADERS))
    },
    {
      name: 'Novation Launchkey MK2',
      match: /launchkey mk ?2/i,
      skip: /incontrol|midiin2/i,
      check: true,
      source: [ARDOUR + 'Novation_LaunchKey49.map', ABLETON + 'Launchkey_MK2'],
      knobs: Object.assign(eight(21), map([41, 42, 43, 44, 7], FADERS))
    },
    {
      name: 'Novation Launchkey Mini',
      match: /launchkey mini(?!.*mk ?[34])/i,
      skip: /incontrol|midiin2|daw/i,
      check: true,
      source: [SPECTRA + 'launchkey-mini-mk2', RACK + 'novation-launchkey-mini-mk2/SOURCES.md'],
      pads: GM,
      knobs: eight(21)
    },
    {
      name: 'Akai MPK mini mk3',
      match: /mpk ?mini ?(3|mk ?3|mkiii)\b/i,
      skip: /play|din/i,
      check: true,
      source: [ARDOUR + 'AKAI_MPKmini_mk3.map', ABLETON + 'MPK_mini_mkIII', 'https://yduf.github.io/akai-mpk',
        GH + 'joakimeriksson/fm1-emu/blob/HEAD/crates/fm1-map/profiles/akai-mpk-mini-3.json'],
      pads: BANKS,
      knobs: eight(70)
    },
    {
      name: 'Akai MPK mini mk2',
      match: /mpk ?mini ?(2|mk ?2|mkii)\b/i,
      check: true,
      source: [GH + 'applesnort/mpk-mini-mk2-editor/blob/main/src/device/factory.ts', ABLETON + 'MPK_mini_mkII', RACK + 'akai-mpk-mini-mkii/SOURCES.md'],
      variants: [
        /* dans le programme 1, les pads envoient les notes des touches : ils jouent comme elles.
           Le potard 1 envoie la même commande que la molette : laissé libre. */
        { id: '1', name: 'Programme 1', knobs: map([2, 3, 4, 5, 6, 7, 8], EIGHT.slice(1)) },
        { id: '2', name: 'Programme 2', pads: GM, knobs: map([20, 21, 22, 23, 16, 17, 18, 19], EIGHT) }
      ]
    },
    {
      name: 'Akai MPK mini (première version)',
      match: /^mpk ?mini( midi \d)?$/i,
      check: true,
      source: [GH + 'gljubojevic/akai-mpk-mini-editor/blob/master/README.md', ABLETON + 'MPK_mini_mkI'],
      pads: GM,
      knobs: map([17, 18, 19, 20, 13, 14, 15, 16], EIGHT)
    },
    {
      name: 'Akai MPK mini Plus',
      match: /mpk ?mini ?plus/i,
      skip: /plus ?(ii|2)\b|port 2|midiin2/i,
      check: true,
      source: [ARDOUR + 'AKAI_MPKminiplus.map', RACK + 'akai-mpk-mini-plus/SOURCES.md'],
      pads: GM,                                    // notes connues d'une seule source
      knobs: eight(70)
    },
    {
      name: 'Akai MPK mini Play mk3',
      match: /mpk ?mini ?play.*mk ?3/i,
      check: true,
      source: [SPECTRA + 'mpk-mini-play-mk3', GH + 'ahlstromcj/rtl66/blob/HEAD/extras/notes/MPK_mini_Play_mk3.text'],
      pads: GM,
      knobs: eight(70)                             // banque A (1 à 4), puis banque B (5 à 8)
    },
    {
      name: 'Korg nanoKONTROL2',
      match: /nanokontrol2/i,
      check: true,
      source: [ARDOUR + 'Korg_nanoKONTROL2.map', MIXXX],
      knobs: Object.assign(eight(16), map([0, 1, 2, 3, 7], FADERS))
    },
    {
      name: 'Korg nanoKONTROL',
      match: /nanokontrol(?! ?(2|studio))/i,
      check: true,
      source: [SPECTRA + 'nanokontrol', ARDOUR + 'Korg_nanoKONTROL.map'],
      knobs: Object.assign(eight(14), map([2, 3, 4, 5, 13], FADERS))
    },
    {
      name: 'Alesis VI',
      match: /\bvi ?(25|49|61)\b/i,
      skip: /midiin2|midi 2|editor/i,
      check: true,
      source: [SPECTRA + 'vi49', ABLETON + 'Alesis_VI'],
      knobs: eight(20)
    },
    {
      name: 'Alesis V',
      match: /^v(25|49|61)\b/i,
      skip: /mk|midiin2|midi 2|editor/i,
      check: true,
      source: [ABLETON + 'Alesis_V', SPECTRA + 'v49-mk1', RACK + 'alesis-v/SOURCES.md'],
      pads: GM,
      knobs: map([20, 21, 22, 23], ['cut', 'drive', 'rev', 'dly'])
    },
    {
      name: 'M-Audio Keystation MK3',
      match: /keystation.*mk ?(3|iii)/i,
      skip: /mini|daw|midiin2|midi 2/i,
      check: true,
      source: [GH + 'aolsenjazz/super-controller/blob/main/src/shared/drivers/keystation-61-mk3-usb-midi.ts', RACK + 'm-audio-keystation-mk3/SOURCES.md'],
      knobs: { 7: 'master.vol' }                   // le seul curseur
    }
  ];
})();
