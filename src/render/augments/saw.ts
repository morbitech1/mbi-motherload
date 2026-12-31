import type { ActiveLevel } from '../../data/augments';
import { layerAt } from '../../data/maps';
import { reachOf, type SawCue } from '../../sim/augments/saw';
import type { Game } from '../../sim/state';
import { disc, type Ctx } from '../canvas';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const STEEL = ['#c4c9d4', '#e0b45c', '#6fe0d2'] as const;
const TEETH = 10;
/** How far the blades come out while the drill works, as a share of the tiles that they cut. */
const OUT = 0.62;

function drawBlade(ctx: Ctx, x: number, y: number, radius: number, color: string, turn: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(turn);
  ctx.beginPath();
  for (let i = 0; i < TEETH; i++) {
    const [from, to] = [(i / TEETH) * Math.PI * 2, ((i + 0.75) / TEETH) * Math.PI * 2];
    ctx.lineTo(Math.cos(from) * radius, Math.sin(from) * radius);
    ctx.lineTo(Math.cos(to) * radius * 0.78, Math.sin(to) * radius * 0.78);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 0.03;
  ctx.strokeStyle = INK;
  ctx.stroke();
  disc(ctx, 0, 0, radius * 0.28);
  ctx.fillStyle = INK;
  ctx.fill();
  ctx.restore();
}

/** One blade in front of the rig. While the drill works, there is one for each way that it cuts, and an arm holds it. */
function drawSaw(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void {
  const { rig: { action, facing, x, y }, flip: { pull } } = g;
  const color = STEEL[level - 1] ?? STEEL[0];
  if (action.kind !== 'digging') {
    drawBlade(ctx, facing * 0.36, 0.14, 0.13 + level * 0.015, color, time * facing);
    return;
  }
  const spin = time * 26;
  /** From the rig to the tile that it digs. The feet are down here, so up and down follow the fall. */
  const [toX, toY] = [action.tx + 0.5 - x, (action.ty + 0.5 - y) * pull];
  for (const { dx, dy, far } of reachOf(g, level, action.dir)) {
    const [bladeX, bladeY] = [toX + dx * far * OUT, toY + dy * pull * far * OUT];
    ctx.beginPath();
    ctx.moveTo(toX * 0.5, toY * 0.5);
    ctx.lineTo(bladeX, bladeY);
    for (const [width, style] of [[0.13, INK], [0.07, color]] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = style;
      ctx.stroke();
    }
    drawBlade(ctx, bladeX, bladeY, 0.24 + level * 0.05, color, spin);
  }
}

export const SAW_LOOK: AugmentLook<SawCue> = {
  rig: drawSaw,
  frame(fx, g, level, dt) {
    const { action } = g.rig;
    if (action.kind !== 'digging' || Math.random() > dt * 30) return;
    for (const { dx, dy, far } of reachOf(g, level, action.dir)) {
      fx.burst(action.tx + 0.5 + dx * far * OUT, action.ty + 0.5 + dy * far * OUT, 1, ['#fff0c0', '#ffb04a'], 3.2, { life: 0.25, size: 0.035 });
    }
  },
  cue(fx, g, { tiles }) {
    for (const [x, y] of tiles) {
      const { light, pebble, dark } = layerAt(g.boss.kind, y + 0.5);
      fx.burst(x + 0.5, y + 0.7, 7, [light, pebble, dark], 3);
    }
  },
};
