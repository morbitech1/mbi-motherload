import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type MagnetCue = never;
export type MagnetState = null;

export const MAGNET_RULES: AugmentRules<MagnetState> = {
  ...NO_STATE,
  name: 'Magnet',
  blurb: 'Pulls ore out of the ground around you.',
  levels: ['From 2 tiles away', 'From 4 tiles away', 'From 8 tiles away'],
  built: 0,
};
