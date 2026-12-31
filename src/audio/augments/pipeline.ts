import type { PipelineCue } from '../../sim/augments/pipeline';
import { maxFuel } from '../../sim/state';
import type { AugmentSound } from './voice';

export const PIPELINE_SOUND: AugmentSound<PipelineCue> = (sound, { kind }, g) => {
  switch (kind) {
    case 'linked': {
      sound.hiss(1_400, 0.18, 0.2);
      sound.tone(294, 440, 0.12, 0.14);
      // The emptier the tank, the longer it gurgles.
      const gurgles = Math.round((1 - g.rig.fuel / maxFuel(g)) * 10);
      for (let i = 0; i < gurgles; i++) sound.tone(150 + (i % 2) * 40, 230 + (i % 2) * 50, 0.1, 0.1, 'sine', 0.15 + i * 0.13);
      return;
    }
    case 'left': sound.tone(440, 262, 0.18, 0.14); return;
    case 'full': [0, 5].forEach((s, i) => sound.tone(659 * 2 ** (s / 12), 659 * 2 ** (s / 12), 0.2, 0.1, 'sine', i * 0.09)); return;
    default: {
      const _exhaustive: never = kind;
      return _exhaustive;
    }
  }
};
