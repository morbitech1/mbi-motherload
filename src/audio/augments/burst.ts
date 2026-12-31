import type { BurstCue } from '../../sim/augments/burst';
import type { AugmentSound } from './voice';

/** A dull blow, which is deeper and longer for a larger blast. */
export const BURST_SOUND: AugmentSound<BurstCue> = (sound, { reach }) => {
  sound.hiss(1_300 - reach * 150, 0.25 + reach * 0.12, 0.5);
  sound.tone(190 - reach * 25, 38, 0.2 + reach * 0.1, 0.42, 'square');
};
