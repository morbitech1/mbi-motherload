import type { FreezerCue } from '../../sim/augments/freezer';
import { pick } from '../../util';
import type { AugmentSound } from './voice';

/** Semitones that sound well together in any order, because a whole wall can freeze one tile after the other. */
const STEPS = [0, 3, 5, 7, 10, 12] as const;

/** Ice cracks, and then up to three clear notes ring. The tile decides which. */
export const FREEZER_SOUND: AugmentSound<FreezerCue> = (sound, { tiles }) => {
  sound.hiss(7_000, 0.09, 0.16);
  for (const [i, [x, y]] of tiles.slice(0, 3).entries()) {
    const pitch = 1_047 * 2 ** (pick(STEPS, (x + y * 2) % STEPS.length) / 12);
    sound.tone(pitch, pitch, 0.5, 0.07, 'sine', i * 0.05);
    sound.tone(pitch * 2.76, pitch * 2.76, 0.18, 0.025, 'sine', i * 0.05);
  }
};
