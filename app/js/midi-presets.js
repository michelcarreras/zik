/* Zik.midiPresets : réglages d'usine des claviers MIDI courants, choisis d'après le nom annoncé par l'appareil.
 * N'ajouter que des valeurs lues dans la documentation du fabricant, avec son adresse dans « source ».
 * Une valeur non documentée ne s'ajoute pas : le clavier reste alors en réglage générique.
 *
 * name   : nom affiché sur la ligne de l'appareil
 * match  : expression que le nom annoncé doit contenir ; skip : expression qui l'écarte
 * pads   : ch = canal MIDI des pads, compté à partir de 0 (9 = canal 10) ;
 *          notes = note -> voix de la batterie (absent : notes non documentées, correspondance habituelle)
 * knobs  : numéro de commande (CC) -> réglage : cut, drive, pan, duck, dly, rev (piste jouée par le clavier),
 *          vol:drums, vol:bass, vol:chords, vol:lead, master.vol, master.drive, master.glue */
(function () {
  'use strict';
  const Zik = (window.Zik = window.Zik || {});
  const VOICES = ['kick', 'snare', 'clap', 'chh', 'ohh', 'tom', 'perc', 'ride'];
  /* une rangée de huit pads à partir de la note first : les huit voix dans l'ordre de la grille */
  const row = first => Object.fromEntries(VOICES.map((v, i) => [first + i, v]));

  Zik.midiPresets = [
    {
      name: 'Arturia MiniLab 3',
      match: /minilab ?3\b/i,
      skip: /din|mcu|alv/i,                       // ports annexes (la prise DIN relaie un autre appareil)
      source: 'https://dl.arturia.net/products/minilab-3/manual/minilab-3_Manual_1_0_5_EN.pdf',
      pads: { ch: 9, notes: Object.assign(row(36), row(44)) },   // banques A et B
      /* commandes du mode Arturia (Analog Lab) : potards 1 à 8, puis curseurs 1 à 4 */
      knobs: {
        74: 'cut', 71: 'drive', 76: 'pan', 77: 'duck', 93: 'master.drive', 18: 'master.glue', 19: 'dly', 16: 'rev',
        82: 'vol:drums', 83: 'vol:bass', 85: 'vol:chords', 17: 'vol:lead'
      }
    },
    {
      name: 'Arturia KeyLab Essential',
      match: /keylab essential/i,
      skip: /mk ?[23]|din|mcu|alv|daw/i,
      source: 'https://dl.arturia.net/products/keylab-essential-49/manual/keylab-essential_Manual_1_0_3_EN.pdf',
      pads: { ch: 9, notes: row(36) }             // les numéros des potards ne sont pas documentés
    },
    {
      name: 'Novation Launchkey MK3',
      match: /launchkey.*mk ?3/i,
      skip: /mini/i,                              // le guide ne couvre pas la Mini MK3
      source: 'https://fael-downloads-prod.focusrite.com/customer/prod/downloads/launchkey_mk3_programmer_s_reference_guide_v1_en.pdf',
      pads: { ch: 9 }
    },
    {
      name: 'Novation Launchkey MK4',
      match: /launchkey.*mk ?4/i,
      source: 'https://fael-downloads-prod.focusrite.com/customer/prod/downloads/launchkey_mk4_programmer_s_reference_guide_v2_en.pdf',
      pads: { ch: 9 }
    }
  ];
})();
