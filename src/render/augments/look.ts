import type { ActiveLevel } from '../../data/augments';
import type { Game } from '../../sim/state';
import type { Ctx } from '../canvas';
import type { Effects } from '../fx';

/** What an augment shows. All of it is only there while the rig has the augment. In all of these, one unit is one tile. */
export interface AugmentLook<Cue> {
  /**
   * Before the rig is drawn, to change how it looks: `ctx.scale` makes it smaller, and `ctx.globalAlpha *= 0.5` lets the
   * ground show through. All that belongs to the rig follows, with what the augments draw on it. The middle of the rig is at
   * the origin, so a smaller one also has to move down to stay on the ground.
   */
  pose?(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void;
  /** On the rig, whose middle is at the origin. Its feet are down, also when it falls up. */
  rig?(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void;
  /** In the world, behind the rig and under the darkness. */
  world?(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void;
  /** In the world, over the darkness. A clock around the rig goes here, as `drawTurnClock` draws one. */
  overDark?(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void;
  /** Dust and sparks, in every frame. */
  frame?(fx: Effects, g: Game, level: ActiveLevel, dt: number): void;
  /** Something has happened. */
  cue?(fx: Effects, g: Game, cue: Cue): void;
}
