import type { ActiveLevel } from '../../data/augments';
import { stateOf } from '../../sim/augments/level';
import type { HotTile, LensCue } from '../../sim/augments/lens';
import type { Game } from '../../sim/state';
import { disc, type Ctx } from '../canvas';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const BRASS = '#e0b45c';
/** Where the lens is, from the middle of a rig that faces right. The lantern hangs right behind it. */
const LENS = { x: 0.07, y: -0.45 } as const;
/** How large the lens is at each level. */
const SIZE = { 1: 0.085, 2: 0.105, 3: 0.13 } as const satisfies Readonly<Record<ActiveLevel, number>>;
const EMBERS = ['#fff0c0', '#ffb04a', '#ff6a2e'] as const;

/** The lens in front of the lantern. It is white hot while it burns something. */
function drawLens(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void {
  const { facing } = g.rig;
  const isHot = stateOf(g, 'lens').hot.length > 0;
  const [x, y, size] = [LENS.x * facing, LENS.y, SIZE[level]];
  if (isHot) {
    disc(ctx, x, y, size * (2 + 0.3 * Math.sin(time * 31)));
    ctx.fillStyle = 'rgba(255,190,90,0.4)';
    ctx.fill();
  }
  // The arm that holds it.
  ctx.beginPath();
  ctx.moveTo(x, y + size);
  ctx.lineTo(x * 0.4, -0.31);
  ctx.lineWidth = 0.035;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(x, y, size * 0.55, size, 0, 0, Math.PI * 2);
  ctx.fillStyle = isHot ? '#fffaf0' : '#bfe9f0';
  ctx.fill();
  for (const [width, style] of [[0.06, INK], [0.028, BRASS]] as const) {
    ctx.lineWidth = width;
    ctx.strokeStyle = style;
    ctx.stroke();
  }
}

/** Soil that is about to melt: red first, and almost white at the end. */
function drawHeat(ctx: Ctx, { x, y, heat }: HotTile, time: number, strength: number): void {
  const flicker = strength * (0.9 + 0.1 * Math.sin(time * 43 + x * 3 + y * 5));
  const glow = ctx.createRadialGradient(x + 0.5, y + 0.5, 0, x + 0.5, y + 0.5, 0.72);
  glow.addColorStop(0, `rgba(255,${Math.round(150 + 100 * heat)},${Math.round(70 + 130 * heat)},${(0.35 + 0.6 * heat) * flicker})`);
  glow.addColorStop(0.55, `rgba(255,122,46,${(0.25 + 0.6 * heat) * flicker})`);
  glow.addColorStop(1, `rgba(194,42,16,${(0.15 + 0.5 * heat) * flicker})`);
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, 1, 1);
}

/** A ray from the lens to a tile that it burns. It gets wider on its way. */
function drawRay(ctx: Ctx, { rig: { x, y, facing }, flip: { pull } }: Game, tile: HotTile): void {
  const [fromX, fromY] = [x + LENS.x * facing, y + LENS.y * pull];
  const [toX, toY] = [tile.x + 0.5, tile.y + 0.5];
  const [dx, dy] = [toX - fromX, toY - fromY];
  const length = Math.hypot(dx, dy) || 1;
  const [sideX, sideY] = [(-dy / length) * 0.3, (dx / length) * 0.3];
  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX + sideX, toY + sideY);
  ctx.lineTo(toX - sideX, toY - sideY);
  ctx.closePath();
  ctx.fillStyle = `rgba(255,214,130,${0.12 + 0.22 * tile.heat})`;
  ctx.fill();
}

export const LENS_LOOK: AugmentLook<LensCue> = {
  rig: drawLens,
  // The rig can be half in the tile that it digs, so that one glows behind it.
  world(ctx, g, _, time) {
    for (const tile of stateOf(g, 'lens').hot) drawHeat(ctx, tile, time, 1);
  },
  // The lens lights the soil itself, so the driver sees the rest also where the lamp is too weak.
  overDark(ctx, g, _, time) {
    const { action } = g.rig;
    const ahead = stateOf(g, 'lens').hot.filter(({ x, y }) => action.kind !== 'digging' || action.tx !== x || action.ty !== y);
    if (ahead.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const tile of ahead) {
      drawHeat(ctx, tile, time, 0.5);
      drawRay(ctx, g, tile);
    }
    ctx.restore();
  },
  cue(fx, _, { tiles }) {
    for (const [x, y] of tiles) {
      fx.burst(x + 0.5, y + 0.5, 1, ['rgba(255,150,60,0.6)'], 0, { gravity: 0, size: 0.6, grow: -1.1, life: 0.45 });
      fx.burst(x + 0.5, y + 0.6, 7, EMBERS, 2.6, { size: 0.07, life: 0.55 });
      fx.burst(x + 0.5, y + 0.3, 1, ['rgba(70,55,70,0.45)'], 0.6, { gravity: -1.4, drag: 2, size: 0.14, grow: 0.3, life: 0.8 });
    }
  },
};
