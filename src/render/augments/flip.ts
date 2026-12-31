import type { FlipCue } from '../../sim/augments/flip';
import type { AugmentLook } from './look';

export const FLIP_LOOK: AugmentLook<FlipCue> = {
  cue(fx, { rig: { x, y } }) { fx.label(x, y - 0.7, 'Press again to fall back', '#ffd27a', 2.6); },
};
