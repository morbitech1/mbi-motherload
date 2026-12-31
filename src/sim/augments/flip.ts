import { FLIP } from '../../config';
import type { Game } from '../state';
import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type FlipCue = never;
export type FlipState = null;

// Everything that has to know these numbers asks here: the rules, the saves, and the screen. A run without augments has level 0 and those of level 1.

/** How many seconds the driver falls up. Null is for as long as there is fuel. */
export const flipSeconds = (_: Game): number | null => FLIP.seconds;
/** Seconds from the end of that to the next time. */
export const flipRest = (_: Game): number => FLIP.wait;

/** The rest of its rules is in `src/sim/flip.ts`. */
export const FLIP_RULES: AugmentRules<FlipState> = {
  ...NO_STATE,
  name: 'Wrong way up',
  blurb: 'Turn gravity over with Q, or the second round button.',
  levels: ['For 5 seconds, then a wait of 20', 'For 10 seconds, then a wait of 10', 'For as long as you have fuel'],
  built: 1,
};
