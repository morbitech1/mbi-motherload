import type { PitchCue } from '../../sim/augments/pitch';
import type { AugmentSound } from './voice';

/** Two falling notes over a hiss. Nothing that it finds sounds like that, so the driver can tell them apart with closed eyes. */
export const PITCH_SOUND: AugmentSound<PitchCue> = (sound) => {
  sound.hiss(3_400, 0.4, 0.2);
  for (const delay of [0, 0.15]) sound.tone(740, 520, 0.12, 0.11, 'square', delay);
};
