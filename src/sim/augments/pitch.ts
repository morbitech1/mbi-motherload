import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type PitchCue = never;
export type PitchState = null;

/** The rules of today are in `src/sim/pitch.ts`. */
export const PITCH_RULES: AugmentRules<PitchState> = {
  ...NO_STATE,
  name: 'Perfect pitch',
  blurb: 'A pointer turns to what is hidden in the ground.',
  levels: ['Every 20 seconds', 'All the time, and it warns of gas', 'Ore, relics, and caves glow through the ground'],
  built: 1,
};
