import type { BottomlessCue } from '../../sim/augments/bottomless';
import type { AugmentSound } from './voice';

/** The frame creaks under each ten units, lower with less speed left. Each row that breaks is a blow, and the first ones are the hardest. */
export const BOTTOMLESS_SOUND: AugmentSound<BottomlessCue> = (sound, cue) => {
  if (cue.kind === 'load') {
    sound.tone(70 + 90 * cue.climb, 46 + 50 * cue.climb, 0.3, 0.16, 'sawtooth');
    return;
  }
  sound.hiss(850, 0.24, 0.55);
  sound.tone(105 + Math.min(cue.left, 8) * 5, 36, 0.24, 0.5, 'sine');
};
