import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type LensCue = never;
export type LensState = null;

export const LENS_RULES: AugmentRules<LensState> = {
  ...NO_STATE,
  name: 'Burning lens',
  blurb: 'Your lamp melts soil.',
  levels: ['The soil in front of you', '3 tiles ahead', 'All soil within 2 tiles'],
  built: 0,
};
