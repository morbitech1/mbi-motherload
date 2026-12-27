import { WORLD } from '../config';
import { GALLERY } from '../data/jobs';
import { isJobReady } from '../sim/jobs';
import type { Game } from '../sim/state';
import { disc, poly, type Ctx } from './canvas';

const TEAL = '#4fd1b5';
const INK = '#1d1626';

/** Survey markers and the edges of a gallery band. Units are tiles. */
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
      ctx.save();
      ctx.lineWidth = 0.06;
      ctx.strokeStyle = TEAL;
      ctx.setLineDash([0.35, 0.3]);
      for (const y of [job.fromRow, job.fromRow + GALLERY.rows]) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(WORLD.width, y);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
}
