import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type BurstCue = never;
export type BurstState = null;

export const BURST_RULES: AugmentRules<BurstState> = {
  ...NO_STATE,
  name: 'Burst',
  blurb: 'Each hit that you take breaks the ground around you.',
  levels: ['3 by 3 tiles', '5 by 5 tiles', '7 by 7 tiles, and you get the ore'],
  built: 0,
};
