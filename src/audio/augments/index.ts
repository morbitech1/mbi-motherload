import type { AugmentId } from '../../data/augments';
import type { AugmentEvent, CueOf } from '../../sim/augments';
import type { Game } from '../../sim/state';
import type { Sound } from '../audio';
import { BOTTOMLESS_SOUND } from './bottomless';
import { BURST_SOUND } from './burst';
import { CUT_SOUND } from './cut';
import { FLIP_SOUND } from './flip';
import { FREEZER_SOUND } from './freezer';
import { GHOST_SOUND } from './ghost';
import { LENS_SOUND } from './lens';
import { LIVING_SOUND } from './living';
import { MAGNET_SOUND } from './magnet';
import { PIPELINE_SOUND } from './pipeline';
import { PITCH_SOUND } from './pitch';
import { ROCKET_SOUND } from './rocket';
import { SAW_SOUND } from './saw';
import { SLAM_SOUND } from './slam';
import type { AugmentSound } from './voice';

const SOUNDS: { readonly [Id in AugmentId]: AugmentSound<CueOf<Id>> } = {
  saw: SAW_SOUND,
  cut: CUT_SOUND,
  living: LIVING_SOUND,
  slam: SLAM_SOUND,
  rocket: ROCKET_SOUND,
  flip: FLIP_SOUND,
  pipeline: PIPELINE_SOUND,
  freezer: FREEZER_SOUND,
  burst: BURST_SOUND,
  ghost: GHOST_SOUND,
  magnet: MAGNET_SOUND,
  bottomless: BOTTOMLESS_SOUND,
  lens: LENS_SOUND,
  pitch: PITCH_SOUND,
};

export const playCue = <K extends AugmentId>(sound: Sound, { id, cue }: AugmentEvent<K>, g: Game): void => SOUNDS[id](sound, cue, g);
