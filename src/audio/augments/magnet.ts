import type { MagnetCue } from '../../sim/augments/magnet';
import type { AugmentSound } from './voice';

/** The ore rushes in, over the note that every ore has. A swap also has the click of the unit that goes out. */
export const MAGNET_SOUND: AugmentSound<MagnetCue> = (sound, { ore, out }) => {
  sound.tone(150 + ore * 12, 700 + ore * 60, 0.14, 0.09, 'sine');
  if (out !== null) sound.tone(320, 190, 0.08, 0.08, 'square', 0.12);
};
