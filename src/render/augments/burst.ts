import { layerAt } from '../../data/maps';
import type { BurstCue } from '../../sim/augments/burst';
import type { Game } from '../../sim/state';
import { clamp } from '../../util';
import { disc, type Ctx } from '../canvas';
import type { AugmentLook } from './look';

const INK = '#1d1626';
/** The charges on the shell, from the front to the back. Each level uses two more. */
const CHARGES = [[0.33, -0.02], [-0.37, 0.02], [0.26, -0.24], [-0.33, -0.19], [0.06, -0.34], [-0.21, -0.32], [-0.08, -0.36]] as const;
const GLOW = ['#ffd27a', '#ffa04a', '#ff6fb0'] as const;
/** Seconds in which the edge of a blast gets to its last tile, and until it is gone. */
const GROWS = 0.1;
const FADES = 0.4;

/** The last blast of each run, and when that was in the time of the run. Only the drawing needs it, so it is in no save. */
const last = new WeakMap<Game, { readonly cue: BurstCue; readonly at: number }>();

/** The edge of the blast, so the driver sees how far it goes. */
function drawEdge(ctx: Ctx, g: Game): void {
  const blast = last.get(g);
  const age = blast ? g.playTime - blast.at : Infinity;
  if (!blast || age < 0 || age > FADES) return;
  const { x, y, reach } = blast.cue;
  const half = (reach + 0.5) * clamp(age / GROWS, 0.2, 1);
  ctx.save();
  ctx.globalAlpha = 1 - age / FADES;
  for (const [width, color] of [[0.22, '#ff8a3a'], [0.08, '#fff0c0']] as const) {
    ctx.beginPath();
    ctx.roundRect(x + 0.5 - half, y + 0.5 - half, half * 2, half * 2, 0.4);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
}

export const BURST_LOOK: AugmentLook<BurstCue> = {
  rig(ctx, { rig: { facing } }, level, time) {
    for (const [i, [x, y]] of CHARGES.slice(0, 1 + level * 2).entries()) {
      disc(ctx, x * facing, y, 0.055);
      ctx.fillStyle = INK;
      ctx.fill();
      disc(ctx, x * facing, y, 0.03 + 0.006 * Math.sin(time * 5 + i * 1.7));
      ctx.fillStyle = GLOW[level - 1] ?? GLOW[0];
      ctx.fill();
    }
  },
  world: drawEdge,
  cue(fx, g, cue) {
    last.set(g, { cue, at: g.playTime });
    // A large blast has many tiles, and there is only room for so many specks.
    const specks = cue.tiles.length > 20 ? 4 : 8;
    for (const [x, y] of cue.tiles) {
      const { light, pebble, dark } = layerAt(g.boss.kind, y + 0.5);
      fx.burst(x + 0.5, y + 0.5, specks, [light, pebble, dark], 4);
    }
    for (const [x, y] of cue.fires) fx.burst(x + 0.5, y + 0.5, 10, ['#ffd27a', '#ff7a2e', '#d8ff8a'], 2.5, { gravity: -1, life: 0.5 });
    fx.burst(cue.x + 0.5, cue.y + 0.5, 12 + cue.reach * 6, ['#fff0c0', '#ffb04a'], 6 + cue.reach * 2, { gravity: 0, drag: 3, life: 0.35 });
    fx.addShake(0.08 + cue.reach * 0.06);
  },
};
