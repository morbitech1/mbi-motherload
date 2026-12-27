import { WORLD } from '../config';
import { GALLERY } from '../data/jobs';
import { isJobReady } from '../sim/jobs';
import type { Game } from '../sim/state';
import { disc, poly, type Ctx } from './canvas';

const TEAL = '#4fd1b5';
const INK = '#1d1626';

/** A job site, measured from the rig. */
interface Target { readonly name: string; readonly dx: number; readonly dy: number }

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

function pointer(ctx: Ctx, g: Game, { dx, dy, name }: Target, radius: number): void {
  const distance = Math.hypot(dx, dy);
  const { x, y } = g.rig;
  const ux = dx / distance;
  const uy = dy / distance;
  ctx.save();
  ctx.translate(x + ux * radius, y + uy * radius);
  ctx.save();
  ctx.rotate(Math.atan2(uy, ux));
  poly(ctx, [[0.3, 0], [-0.16, -0.2], [-0.05, 0], [-0.16, 0.2]]);
  ctx.fillStyle = TEAL;
  ctx.fill();
  ctx.lineWidth = 0.05;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.restore();
  ctx.translate(ux * 0.75, uy * 0.6);
  ctx.scale(0.01, 0.01);
  ctx.font = '600 24px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(20,14,28,0.85)';
  const text = `${name}${Math.round(distance * WORLD.metersPerRow)} m`;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = '#c9f5ea';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

/** Arrows around the rig that point at job sites more than five tiles away. */
export function drawJobPointers(ctx: Ctx, g: Game): void {
  const { rig } = g;
  const targets: Target[] = [];
  for (const job of g.jobs) {
    if (!job.accepted) continue;
    if (job.kind === 'survey') {
      for (const m of job.markers) if (!m.reached) targets.push({ name: '', dx: m.x + 0.5 - rig.x, dy: m.row + 0.5 - rig.y });
    } else if (job.kind === 'gallery' && !isJobReady(g, job)) {
      if (job.fromRow > rig.y) targets.push({ name: 'Gallery ', dx: 0, dy: job.fromRow - rig.y });
      else if (job.fromRow + GALLERY.rows < rig.y) targets.push({ name: 'Gallery ', dx: 0, dy: job.fromRow + GALLERY.rows - rig.y });
    }
  }
  const far = targets.filter((t) => Math.hypot(t.dx, t.dy) > 5).sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));
  far.forEach((t, i) => {
    // An arrow in nearly the same direction as a closer one moves outward, so their labels stay readable.
    const angle = Math.atan2(t.dy, t.dx);
    const crowded = far.slice(0, i).filter((o) => Math.cos(Math.atan2(o.dy, o.dx) - angle) > 0.88).length;
    pointer(ctx, g, t, 2.5 + crowded * 1.3);
  });
}
