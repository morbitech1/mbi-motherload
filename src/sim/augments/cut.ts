import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type CutCue = never;
export type CutState = null;

/** The rules of today are in `src/sim/cut.ts`. */
export const CUT_RULES: AugmentRules<CutState> = {
  ...NO_STATE,
  name: 'Short cut',
  blurb: 'Shoot sideways through the ground with E, or the round button.',
  levels: ['4 tiles, every 8 seconds', '6 tiles, also straight down', 'Goes on until it hits a cave, and ore makes it ready at once'],
  built: 1,
};
