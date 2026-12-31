import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type FlipCue = never;
export type FlipState = null;

/** The rules of today are in `src/sim/flip.ts`. */
export const FLIP_RULES: AugmentRules<FlipState> = {
  ...NO_STATE,
  name: 'Wrong way up',
  blurb: 'Turn gravity over with Q, or the second round button.',
  levels: ['For 5 seconds, then a wait of 20', 'For 10 seconds, then a wait of 10', 'For as long as you have fuel'],
  built: 1,
};
