import type { RocketCue } from '../../sim/augments/rocket';
import type { AugmentSound } from './voice';

export const ROCKET_SOUND: AugmentSound<RocketCue> = (sound, cue) => {
  switch (cue.kind) {
    case 'launch':
      sound.hiss(2_400, 0.9, 0.6);
      sound.tone(60, 260, 0.7, 0.4, 'sawtooth');
      return;
    case 'roar':
      sound.hiss(cue.breaks ? 1_100 : 700, 0.65, cue.breaks ? 0.45 : 0.3);
      if (cue.breaks) sound.tone(70, 44, 0.4, 0.3, 'square');
      return;
    case 'over':
      sound.hiss(500, 0.35, 0.25);
      if (cue.isHome) [0, 7, 12].forEach((s, i) => sound.tone(392 * 2 ** (s / 12), 392 * 2 ** (s / 12), 0.25, 0.14, 'triangle', i * 0.08));
      else sound.tone(240, 90, 0.3, 0.2, 'sawtooth');
      return;
    case 'blocked': sound.tone(200, 170, 0.12, 0.14, 'square'); return;
    default: {
      const _exhaustive: never = cue;
      return _exhaustive;
    }
  }
};
