import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type BottomlessCue = never;
export type BottomlessState = null;

export const BOTTOMLESS_RULES: AugmentRules<BottomlessState> = {
  ...NO_STATE,
  name: 'Bottomless',
  blurb: 'The bay is never full. A load over its size slows you down.',
  levels: ['No limit', 'A hard landing with a big load breaks 2 rows', 'A hard landing breaks a row for every 10 units'],
  built: 0,
};
