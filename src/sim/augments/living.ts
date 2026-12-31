import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type LivingCue = never;
export type LivingState = null;

export const LIVING_RULES: AugmentRules<LivingState> = {
  ...NO_STATE,
  name: 'Living hull',
  blurb: 'Ore that you dig up repairs the hull.',
  levels: ['Each ore repairs 1 hull', 'Each ore repairs 3 hull', 'Once in each trip, a smaller rig escapes the wreck'],
  built: 0,
};
