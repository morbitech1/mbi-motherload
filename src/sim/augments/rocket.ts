import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type RocketCue = never;
export type RocketState = null;

export const ROCKET_RULES: AugmentRules<RocketState> = {
  ...NO_STATE,
  name: 'Rocket',
  blurb: 'Press Up twice to shoot up.',
  levels: ['150 m up an open shaft', 'All the way to town', 'Through solid ground'],
  built: 0,
};
