import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type SlamCue = never;
export type SlamState = null;

/** The rules of today are in `src/sim/slam.ts`. */
export const SLAM_RULES: AugmentRules<SlamState> = {
  ...NO_STATE,
  name: 'Dead weight',
  blurb: 'Press Down in a fall to break the ground you land on.',
  levels: ['Breaks up to 3 rows', 'Breaks up to 8 rows, and you keep the ore', 'Breaks a row for each tile you fall, through any rock'],
  built: 1,
};
