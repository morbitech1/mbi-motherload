import type { CutCue } from '../../sim/augments/cut';
import type { AugmentSound } from './voice';

/** The sound of the charge itself comes with it. This is the lower tone of one that goes down, and the chime of ore. */
export const CUT_SOUND: AugmentSound<CutCue> = (sound, { kind }) => {
  if (kind === 'down') { sound.tone(420, 70, 0.35, 0.3, 'sawtooth'); return; }
  sound.tone(784, 1_175, 0.1, 0.12);
  sound.tone(1_175, 1_568, 0.12, 0.12, 'triangle', 0.08);
};
