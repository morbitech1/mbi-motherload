import { NO_STATE, type AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type PipelineCue = never;
export type PipelineState = null;

export const PIPELINE_RULES: AugmentRules<PipelineState> = {
  ...NO_STATE,
  name: 'Pipeline',
  blurb: 'Your outposts fill the tank from a distance.',
  levels: ['Within 10 tiles of an outpost', 'Within 25 tiles of an outpost', 'Anywhere above your deepest outpost'],
  built: 0,
};
