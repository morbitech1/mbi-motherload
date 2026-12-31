import type { LivingCue } from '../../sim/augments/living';
import type { AugmentSound } from './voice';

export const LIVING_SOUND: AugmentSound<LivingCue> = (sound, cue) => {
  switch (cue.kind) {
    // Soft, because it comes with every ore, and brighter for more hull. A large blast can repair 40 at once.
    case 'healed': sound.tone(300, 420 + Math.min(10, cue.hull) * 60, 0.16, 0.07, 'sine', 0.05); return;
    case 'escaped':
      sound.hiss(1_800, 0.9, 0.55);
      sound.tone(150, 32, 0.8, 0.4, 'sawtooth');
      [330, 440, 660].forEach((pitch, i) => sound.tone(pitch, pitch * 1.02, 0.22, 0.16, 'triangle', 0.45 + i * 0.13));
      return;
    case 'grown': [330, 495, 660].forEach((pitch, i) => sound.tone(pitch * 0.8, pitch, 0.3, 0.1, 'sine', i * 0.09)); return;
    default: {
      const _exhaustive: never = cue;
      return _exhaustive;
    }
  }
};
