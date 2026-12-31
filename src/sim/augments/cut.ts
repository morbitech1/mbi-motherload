import { CUT } from '../../config';
import type { Game, Pull } from '../state';
import { levelOf } from './level';
import type { AugmentRules } from './rules';

/** What happens that the player can see or hear: a charge begins to go straight down, or ore has made the next one ready. */
export type CutCue =
  | { readonly kind: 'down'; readonly x: number; readonly y: number; readonly pull: Pull }
  | { readonly kind: 'ready'; readonly x: number; readonly y: number };
/** Whether this charge, or the last one, came through ore. */
export interface CutState { ore: boolean }

/** Tiles of a charge from the second level on. */
const FAR = 6;

// Everything that has to know these numbers asks here: the rules, the saves, and the screen. A run without augments has level 0 and those of level 1.

/** How many tiles a charge goes, here and now. At the highest level it goes that far through the air, and `isEndless` says how it goes on in the ground. */
export const cutTiles = (g: Game): number => (levelOf(g, 'cut') > 1 ? FAR : CUT.tiles);
/** Seconds from the end of a charge to the next one. */
export const cutWait = (_: Game): number => CUT.wait;

/** Whether it can go straight to where the feet are. A save with such a charge is damaged otherwise. */
export const canCutDown = (g: Game): boolean => levelOf(g, 'cut') > 1;

/** Whether a charge goes on through the ground until it comes into a cave, and ore on the way makes the next one ready at once. */
export const isEndless = (g: Game): boolean => levelOf(g, 'cut') > 2;

/** The rest of its rules is in `src/sim/cut.ts`. */
export const CUT_RULES: AugmentRules<CutState> = {
  name: 'Short cut',
  blurb: 'Shoot sideways through the ground with E, or the round button.',
  levels: ['4 tiles, every 8 seconds', '6 tiles, also straight down while you hold Down', 'Goes on until it hits a cave or you press again, and ore makes it ready at once'],
  built: 3,
  start: () => ({ ore: false }),
  read(value) {
    if (typeof value !== 'object' || value === null || !('ore' in value) || typeof value.ore !== 'boolean') throw new Error('no state of Short cut');
    return { ore: value.ore };
  },
};
