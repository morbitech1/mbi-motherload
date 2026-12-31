import { SLAM } from '../../config';
import { clamp } from '../../util';
import type { Game } from '../state';
import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type SlamCue = never;
export type SlamState = null;

// The rules and the arrows under the rig ask here. A run without augments has level 0 and the numbers of level 1.

/** How many rows a slam breaks after a fall of so many tiles. */
export const slamRows = (_: Game, tiles: number): number => clamp(Math.floor(tiles / SLAM.tilesPerRow), 1, SLAM.maxRows);
/** Whether it also smashes a shelf that is one kind too hard for the drill. */
export const canSmash = (_: Game, tiles: number): boolean => tiles >= SLAM.smashFall;

/** The rest of its rules is in `src/sim/slam.ts`. */
export const SLAM_RULES: AugmentRules<SlamState> = {
  ...NO_STATE,
  name: 'Dead weight',
  blurb: 'Press Down in a fall to break the ground you land on.',
  levels: ['Breaks up to 3 rows', 'Breaks up to 8 rows, and you keep the ore', 'Breaks a row for each tile you fall, through any rock'],
  built: 1,
};
