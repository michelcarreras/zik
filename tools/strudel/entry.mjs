/* Point d'entrée du paquet Strudel de Zik (voir tools/build-strudel.md).
   Rien ici n'évalue de code : ni repl, ni evaluate, ni transpileur. */
import * as pattern from '@strudel/pattern';
import * as controls from '@strudel/core/controls.mjs';
import * as mini from '@strudel/mini';
import * as tonal from '@strudel/tonal';
import { superdough, registerSound, soundMap, setSuperdoughAudioController, getAnalyserById } from 'superdough/superdough.mjs';
import { setAudioContext } from 'superdough/audioContext.mjs';
import { SuperdoughAudioController } from 'superdough/superdoughoutput.mjs';
import { registerSynthSounds } from 'superdough/synth.mjs';
import { registerZZFXSounds } from 'superdough/zzfx.mjs';
import { setLogger } from 'superdough/logger.mjs';
import { getADSRValues, getParamADSR, getPitchEnvelope, getVibratoOscillator, onceEnded, releaseAudioNode } from 'superdough/helpers.mjs';
import { parse } from 'acorn';

const sd = { superdough, registerSound, soundMap, setSuperdoughAudioController, setAudioContext, SuperdoughAudioController,
  registerSynthSounds, registerZZFXSounds, setLogger, getADSRValues, getParamADSR, getPitchEnvelope, getVibratoOscillator,
  onceEnded, releaseAudioNode, getAnalyserById };
export { pattern, controls, mini, tonal, sd, parse };
