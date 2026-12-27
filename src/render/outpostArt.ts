import { WORLD } from '../config';
import type { Game } from '../sim/state';
import { box, disc, type Ctx } from './canvas';

const INK = '#1d1626';
const GLOW = '79,209,181';

/** A gate frame with a glow inside. It stands on y = 0 and is centered on x = 0. Units are tiles. */
function gate(ctx: Ctx, width: number, height: number, time: number): void {
  const pulse = 0.34 + Math.sin(time * 2.4) * 0.08;
  const glow = ctx.createLinearGradient(0, -height, 0, 0);
  glow.addColorStop(0, `rgba(${GLOW},${pulse})`);
  glow.addColorStop(1, `rgba(${GLOW},${pulse * 0.35})`);
  ctx.fillStyle = glow;
  ctx.fillRect(-width / 2, -height, width, height);
  ctx.lineWidth = 0.05;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  for (const side of [-1, 1]) box(ctx, (side * width) / 2 - 0.05, -height, 0.1, height, '#8a5a3c', 0.02);
  box(ctx, -width / 2 - 0.1, -height - 0.08, width + 0.2, 0.16, '#4fa392', 0.04);
  disc(ctx, 0, -height, 0.07);
  ctx.fillStyle = Math.sin(time * 3) > 0 ? '#ffd98a' : '#a8784a';
  ctx.fill();
  ctx.stroke();
}

/** Every outpost, and the matching gate on the landing pad. */
export function drawOutposts(ctx: Ctx, g: Game, time: number): void {
  if (g.outposts.length === 0) return;
  for (const { x, y, width, height } of [
    { x: WORLD.spawnX, y: 0, width: 1.7, height: 1.5 },
    ...g.outposts.map((o) => ({ x: o.x + 0.5, y: o.row + 1, width: 0.84, height: 0.84 })),
  ]) {
    ctx.save();
    ctx.translate(x, y);
    gate(ctx, width, height, time);
    ctx.restore();
  }
}
