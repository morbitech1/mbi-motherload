import { WORLD } from '../config';
import { GALLERY } from '../data/jobs';
import { columnsOf, isJobReady } from '../sim/jobs';
import type { Game } from '../sim/state';
import { disc, poly, type Ctx } from './canvas';

const TEAL = '#4fd1b5';
const INK = '#1d1626';

/** A dashed line around the place where a job counts. */
function border(ctx: Ctx, from: readonly [x: number, y: number], to: readonly [x: number, y: number]): void {
  ctx.save();
  ctx.lineWidth = 0.06;
  ctx.strokeStyle = TEAL;
  ctx.setLineDash([0.35, 0.3]);
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...to);
  ctx.stroke();
  ctx.restore();
}

/** Survey markers, and the edges of a gallery and of the place a delivery comes from. Units are tiles. */
export function drawJobSites(ctx: Ctx, g: Game, time: number): void {
  for (const job of g.jobs) {
    if (!job.accepted) continue;
    if (job.kind === 'survey') {
      for (const m of job.markers) {
        const x = m.x + 0.5;
        const y = m.row + 0.5;
        ctx.globalAlpha = m.reached ? 0.45 : 1;
        if (!m.reached) {
          disc(ctx, x, y, 0.42 + Math.sin(time * 4) * 0.08);
          ctx.lineWidth = 0.07;
          ctx.strokeStyle = TEAL;
          ctx.stroke();
        }
        ctx.lineWidth = 0.06;
        ctx.strokeStyle = INK;
        ctx.beginPath();
        ctx.moveTo(x - 0.14, y + 0.3);
        ctx.lineTo(x - 0.14, y - 0.34);
        ctx.stroke();
        poly(ctx, [[x - 0.14, y - 0.34], [x + 0.26, y - 0.2], [x - 0.14, y - 0.04]]);
        ctx.fillStyle = m.reached ? '#9d92a8' : '#f2b14a';
        ctx.fill();
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
    } else if (job.kind === 'gallery' && !isJobReady(g, job)) {
      for (const y of [job.fromRow, job.fromRow + GALLERY.rows]) border(ctx, [0, y], [WORLD.width, y]);
    } else if (job.kind === 'delivery' && job.place && !isJobReady(g, job)) {
      const { fromRow, side } = job.place;
      const [first, last] = columnsOf(side);
      if (fromRow > 0) border(ctx, [first, fromRow], [last + 1, fromRow]);
      if (side) {
        const x = side === 'left' ? last + 1 : first;
        border(ctx, [x, fromRow], [x, WORLD.soilRows]);
      }
    }
  }
}
