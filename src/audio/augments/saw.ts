import type { SawCue } from '../../sim/augments/saw';
import type { AugmentSound } from './voice';

/** The blade rings a bit longer when it has cut more. */
export const SAW_SOUND: AugmentSound<SawCue> = (sound, { tiles }) => {
  sound.hiss(2_600, 0.08 + tiles.length * 0.03, 0.14);
  sound.tone(1_250, 760, 0.1 + tiles.length * 0.03, 0.05, 'sawtooth');
};
