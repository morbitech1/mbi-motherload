import { CUT, WORLD } from '../../config';
import type { Game, Pull } from '../state';
import { levelOf } from './level';
import type { AugmentRules } from './rules';

/** What happens that the player can see or hear: a charge begins to go straight down, or ore has made the next one ready. */
export type CutCue =
  | { readonly kind: 'down'; readonly x: number; readonly y: number; readonly pull: Pull }
  | { readonly kind: 'ready'; readonly x: number; readonly y: number };
export interface CutState {
  /** Whether this charge, or the last one, came through ore. */
  ore: boolean;
  /** The way that was down when the driver asked for a charge down that still has to begin. 0 if there is none. */
  down: Pull | 0;
}

/** Tiles of a charge from the second level on. The highest level also goes only this far through open air. */
export const FAR = 6;

// Everything that has to know these numbers asks here: the rules, the saves, and the screen. A run without augments has level 0 and those of level 1.

/** How many tiles a charge goes, here and now. At the highest level no number ends it, but the first cave behind the ground does. */
export function cutTiles(g: Game): number {
  switch (levelOf(g, 'cut')) {
    case 0:
    case 1: return CUT.tiles;
    case 2: return FAR;
    case 3: return WORLD.soilRows;
  }
}
/** Seconds from the end of a charge to the next one. */
export const cutWait = (_: Game): number => CUT.wait;

/** Whether it can go straight to where the feet are. A save with such a charge is damaged otherwise. */
export const canCutDown = (g: Game): boolean => levelOf(g, 'cut') > 1;

/** The rest of its rules is in `src/sim/cut.ts`. */
export const CUT_RULES: AugmentRules<CutState> = {
  name: 'Short cut',
  blurb: 'Shoot sideways through the ground with E, or its round button.',
  levels: ['4 tiles, every 8 seconds', '6 tiles, also straight down while you hold Down', 'Goes on until it hits a cave or you press again, and ore makes it ready at once'],
  built: 3,
  start: () => ({ ore: false, down: 0 }),
  read(value) {
    if (typeof value !== 'object' || value === null || !('ore' in value) || typeof value.ore !== 'boolean') throw new Error('no state of Short cut');
    return { ore: value.ore, down: 'down' in value && (value.down === 1 || value.down === -1) ? value.down : 0 };
  },
};
