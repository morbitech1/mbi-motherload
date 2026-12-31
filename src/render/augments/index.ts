import { AUGMENT_IDS, type ActiveLevel, type AugmentId } from '../../data/augments';
import type { AugmentEvent, CueOf } from '../../sim/augments';
import { levelOf } from '../../sim/augments/level';
import type { Game } from '../../sim/state';
import type { Ctx } from '../canvas';
import type { Effects } from '../fx';
import { BOTTOMLESS_LOOK } from './bottomless';
import { BURST_LOOK } from './burst';
import { CUT_LOOK } from './cut';
import { FLIP_LOOK } from './flip';
import { FREEZER_LOOK } from './freezer';
import { GHOST_LOOK } from './ghost';
import { LENS_LOOK } from './lens';
import { LIVING_LOOK } from './living';
import { MAGNET_LOOK } from './magnet';
import { PIPELINE_LOOK } from './pipeline';
import { PITCH_LOOK } from './pitch';
import { ROCKET_LOOK } from './rocket';
import { SAW_LOOK } from './saw';
import { SLAM_LOOK } from './slam';
import type { AugmentLook } from './look';

const LOOKS: { readonly [Id in AugmentId]: AugmentLook<CueOf<Id>> } = {
  saw: SAW_LOOK,
  cut: CUT_LOOK,
  living: LIVING_LOOK,
  slam: SLAM_LOOK,
  rocket: ROCKET_LOOK,
  flip: FLIP_LOOK,
  pipeline: PIPELINE_LOOK,
  freezer: FREEZER_LOOK,
  burst: BURST_LOOK,
  ghost: GHOST_LOOK,
  magnet: MAGNET_LOOK,
  bottomless: BOTTOMLESS_LOOK,
  lens: LENS_LOOK,
  pitch: PITCH_LOOK,
};

/** Goes through the augments that the rig has now. */
function each(g: Game, act: (id: AugmentId, level: ActiveLevel) => void): void {
  if (!g.augments) return;
  for (const id of AUGMENT_IDS) {
    const level = levelOf(g, id);
    if (level !== 0) act(id, level);
  }
}

export const poseRig = (ctx: Ctx, g: Game, time: number): void => each(g, (id, level) => LOOKS[id].pose?.(ctx, g, level, time));
export const drawOnRig = (ctx: Ctx, g: Game, time: number): void => each(g, (id, level) => LOOKS[id].rig?.(ctx, g, level, time));
export const drawInWorld = (ctx: Ctx, g: Game, time: number): void => each(g, (id, level) => LOOKS[id].world?.(ctx, g, level, time));
export const drawOverDark = (ctx: Ctx, g: Game, time: number): void => each(g, (id, level) => LOOKS[id].overDark?.(ctx, g, level, time));
export const emitAugments = (fx: Effects, g: Game, dt: number): void => each(g, (id, level) => LOOKS[id].frame?.(fx, g, level, dt));
export const showCue = <K extends AugmentId>(fx: Effects, g: Game, { id, cue }: AugmentEvent<K>): void => LOOKS[id].cue?.(fx, g, cue);
