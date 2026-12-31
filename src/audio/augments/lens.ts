import type { LensCue } from '../../sim/augments/lens';
import type { AugmentSound } from './voice';

/** Soil sizzles away. It is soft, because the driver hears it at every tile, and longer when more has melted. */
export const LENS_SOUND: AugmentSound<LensCue> = (sound, { tiles }) => {
  const more = Math.min(tiles.length, 8) * 0.02;
  sound.hiss(4_200, 0.14 + more, 0.09);
  sound.tone(240, 80, 0.12 + more, 0.06);
};
