import type { ActiveLevel } from '../../data/augments';
import { layerAt } from '../../data/maps';
import { stateOf } from '../../sim/augments/level';
import type { SlamCue } from '../../sim/augments/slam';
import type { Game } from '../../sim/state';
import type { Ctx } from '../canvas';
import type { AugmentLook } from './look';

/** What glows under the weight while it goes through the ground. The first level breaks all of its rows at once and has none. */
const GLOW = { 1: null, 2: '#e0b45c', 3: '#6fe0d2' } as const satisfies Readonly<Record<ActiveLevel, string | null>>;

const isThrough = (g: Game): boolean => g.rig.slamming && stateOf(g, 'slam').left > 0;

/** A blade of light under the feet of the rig, as wide as the hole. */
function drawEdge(ctx: Ctx, color: string, time: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = color;
  for (const [width, alpha, deep] of [[0.16, 0.35, 0.62], [0.07, 0.95, 0.58]] as const) {
    ctx.globalAlpha = alpha * (0.8 + 0.2 * Math.sin(time * 40));
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(-0.46, 0.3);
    ctx.quadraticCurveTo(-0.3, deep, 0, deep + 0.06);
    ctx.quadraticCurveTo(0.3, deep, 0.46, 0.3);
    ctx.stroke();
  }
  ctx.restore();
}

export const SLAM_LOOK: AugmentLook<SlamCue> = {
  rig(ctx, g, level, time) {
    const color = GLOW[level];
    if (color && isThrough(g)) drawEdge(ctx, color, time);
  },
  /** Every row throws its ground up past the rig. */
  cue(fx, g, { x, y, pull, isHard }) {
    const { light, pebble, dark } = layerAt(g.boss.kind, y);
    fx.burst(x, y, 9, [light, pebble, dark], 5);
    for (const side of [-1, 1]) fx.burst(x + side * 0.42, y - pull * 0.5, 2, [light, pebble], 1.5, { life: 0.4, vy: -pull * (3 + Math.random() * 4) });
    if (isHard) fx.burst(x, y, 6, ['#ffffff', '#ffe9a8'], 6, { gravity: 4, life: 0.35 });
    fx.addShake(isHard ? 0.07 : 0.04);
  },
};
