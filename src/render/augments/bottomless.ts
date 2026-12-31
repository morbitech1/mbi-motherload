import { RIG } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { layerAt } from '../../data/maps';
import { ORES } from '../../data/ores';
import { climbShare, crashRows, overload, type BottomlessCue } from '../../sim/augments/bottomless';
import { stateOf } from '../../sim/augments/level';
import { baySize, cargoUnits, type Game } from '../../sim/state';
import { pick } from '../../util';
import { disc, poly, type Ctx } from '../canvas';
import type { Effects } from '../fx';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const FRAME = ['#6b6178', '#8f7d98', '#e0b45c'] as const;
const GLOW = '#9cc4ff';
/** Pieces in each layer of the heap, from the bottom. The first two layers are a bay at its size. */
const LAYERS = [7, 6, 5, 4] as const;
const FULL = 13;
const MOST_PIECES = 22;
const GAP = 0.08;
/** More arrows than this would leave the light of the lamp. */
const MOST_ARROWS = 12;
/** Seconds until the rig says again how slowly it climbs. */
const SAY_AGAIN = 6;

/** When the rig last said it, by the time that its run has gone on. */
const saidAt = new WeakMap<Game, number>();

const percent = (share: number): string => `${Math.round(share * 100)}%`;
const say = (fx: Effects, { rig: { x, y } }: Game, text: string): void => fx.label(x, y - 1.1, text, GLOW, 1.8);

/** The ore of each piece in the heap, so its colors are those of the load. */
function heapOf(g: Game): readonly number[] {
  const units = cargoUnits(g);
  const pieces = Math.min(MOST_PIECES, Math.ceil((units / baySize(g)) * FULL));
  return Array.from({ length: pieces }, (_, i) => {
    let left = ((i + 0.5) / pieces) * units;
    return Math.max(0, g.cargo.findIndex((own) => (left -= own) < 0));
  });
}

/** An open rack on the roof with the load on it. The heap gets higher than two layers once the bay is over its size. */
function drawLoad(ctx: Ctx, g: Game, level: ActiveLevel): void {
  const heap = heapOf(g);
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.025;
  ctx.strokeStyle = INK;
  let next = 0;
  for (const [layer, wide] of LAYERS.entries()) {
    for (let i = 0; i < wide && next < heap.length; i++, next++) {
      const { color, light } = pick(ORES, heap[next] ?? 0);
      const [x, y] = [(i - (wide - 1) / 2) * GAP, -0.42 - layer * 0.066];
      disc(ctx, x, y, 0.052);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.stroke();
      disc(ctx, x - 0.015, y - 0.015, 0.016);
      ctx.fillStyle = light;
      ctx.fill();
    }
  }
  poly(ctx, [[-0.36, -0.47], [-0.31, -0.39], [0.31, -0.39], [0.36, -0.47], [0.31, -0.3], [-0.31, -0.3]]);
  ctx.fillStyle = pick(FRAME, level - 1);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** An arrow under the rig for each row that this fall would break, or still breaks. */
function drawArrows(ctx: Ctx, rows: number, time: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < Math.min(rows, MOST_ARROWS); i++) {
    const y = 0.62 + i * 0.24 + Math.sin(time * 14) * 0.03;
    for (const [width, color] of [[0.15, INK], [0.08, GLOW]] as const) {
      ctx.beginPath();
      ctx.moveTo(-0.26, y - 0.06);
      ctx.lineTo(0, y + 0.06);
      ctx.lineTo(0.26, y - 0.06);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  ctx.restore();
}

export const BOTTOMLESS_LOOK: AugmentLook<BottomlessCue> = {
  /** The springs give way under what is over the size. The wheels stay on the ground. */
  pose(ctx, g) {
    const flat = 1 - 0.14 * overload(g);
    ctx.translate(0, RIG.halfHeight * (1 - flat));
    ctx.scale(1 + 0.08 * overload(g), flat);
  },
  rig(ctx, g, level, time) {
    drawLoad(ctx, g, level);
    const { rig: { grounded, vy, y, slamming }, flip: { pull } } = g;
    const isHard = !grounded && !slamming && y > 0 && vy * pull > RIG.safeLanding;
    drawArrows(ctx, stateOf(g, 'bottomless').left ?? (isHard ? crashRows(g, level) : 0), time);
  },
  frame(fx, g, _, dt) {
    const { rig: { x, y, thrusting }, flip: { pull } } = g;
    const heavy = overload(g);
    if (!thrusting || heavy === 0) return;
    // The engine works hard.
    if (Math.random() < dt * 40 * heavy) fx.burst(x + (Math.random() - 0.5) * 0.4, y + RIG.halfHeight * pull, 1, ['rgba(80,70,95,0.7)'], 0.7, { gravity: -0.5, drag: 1, size: 0.08, grow: 0.3, life: 0.8, vy: 2 * pull });
    if (g.playTime - (saidAt.get(g) ?? -Infinity) < SAY_AGAIN) return;
    saidAt.set(g, g.playTime);
    say(fx, g, `Heavy, climbs at ${percent(climbShare(g))} speed`);
  },
  cue(fx, g, cue) {
    if (cue.kind === 'load') {
      const { units, isMore, climb, rows } = cue;
      say(fx, g, isMore ? `${units} units can break ${rows} ${rows === 1 ? 'row' : 'rows'}` : `${units} units, climbs at ${percent(climb)} speed`);
      return;
    }
    const { light, pebble, dark } = layerAt(g.boss.kind, cue.y + 0.5);
    fx.burst(cue.x + 0.5, cue.y + 0.5, 16, [light, pebble, dark], 5.5);
    fx.burst(cue.x + 0.5, cue.y + 0.3, 5, [GLOW, '#ffffff'], 4, { life: 0.3 });
    fx.addShake(0.1);
  },
};
