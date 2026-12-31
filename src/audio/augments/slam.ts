import type { SlamCue } from '../../sim/augments/slam';
import type { AugmentSound } from './voice';

/** A short thud for each row, a bit lower each time. Rock also cracks. */
export const SLAM_SOUND: AugmentSound<SlamCue> = (sound, { broken, isHard }) => {
  const from = Math.max(62, 118 - broken * 4);
  sound.tone(from, from * 0.45, 0.14, 0.4, 'sine');
  sound.hiss(isHard ? 1_300 : 520, 0.09, isHard ? 0.4 : 0.25);
};
