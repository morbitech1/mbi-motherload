import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type FreezerCue = never;
export type FreezerState = null;

export const FREEZER_RULES: AugmentRules<FreezerState> = {
  ...NO_STATE,
  name: 'Freezer',
  blurb: 'Heat next to you turns into crystal that you can sell.',
  levels: ['Magma next to you', 'Gas too', 'Everything hot in the light of your lamp'],
  built: 0,
};
