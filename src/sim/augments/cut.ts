import { CUT } from '../../config';
import type { Game } from '../state';
import { levelOf } from './level';
import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type CutCue = never;
export type CutState = null;

// Everything that has to know these numbers asks here: the rules, the saves, and the screen. A run without augments has level 0 and those of level 1.

/** How many tiles a charge goes at most, here and now. */
export const cutTiles = (_: Game): number => CUT.tiles;
/** Seconds from the end of a charge to the next one. */
export const cutWait = (_: Game): number => CUT.wait;

/** Whether it can go straight to where the feet are. A save with such a charge is damaged otherwise. */
export const canCutDown = (g: Game): boolean => levelOf(g, 'cut') > 1;

/** The rest of its rules is in `src/sim/cut.ts`. */
export const CUT_RULES: AugmentRules<CutState> = {
  ...NO_STATE,
  name: 'Short cut',
  blurb: 'Shoot sideways through the ground with E, or the round button.',
  levels: ['4 tiles, every 8 seconds', '6 tiles, also straight down', 'Goes on until it hits a cave, and ore makes it ready at once'],
  built: 1,
};
