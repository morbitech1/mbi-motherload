import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type GhostCue = never;
export type GhostState = null;

export const GHOST_RULES: AugmentRules<GhostState> = {
  ...NO_STATE,
  name: 'Ghost',
  blurb: 'After a hit, you pass through the ground.',
  levels: ['Through soil, for 2 seconds', 'Through rock too, for 3 seconds', 'For 5 seconds, and you collect ore on the way'],
  built: 0,
};
