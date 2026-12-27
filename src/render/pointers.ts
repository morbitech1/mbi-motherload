import { WORLD } from '../config';
import { GALLERY } from '../data/jobs';
import { columnsOf, isJobReady } from '../sim/jobs';
import { lightOf, sightAt } from '../sim/sight';
import type { Game } from '../sim/state';
import { clamp } from '../util';
import { poly, type Ctx } from './canvas';

const JOB_COLOR = '#4fd1b5';
const OUTPOST_COLOR = '#f2b14a';
const INK = '#1d1626';
/** Anything closer than this needs no arrow, if the rig's light shows it. */
const NEAR = 5;
/** A large survey would fill the screen with arrows, so only its nearest markers get one. */
const SURVEY_ARROWS = 3;

interface Target {
  readonly dx: number;
  readonly dy: number;
  /** The cell that shows it. */
  readonly cell: readonly [x: number, y: number];
  readonly color: string;
  readonly name?: string;
}

const distance = (t: Target): number => Math.hypot(t.dx, t.dy);

function pointer(ctx: Ctx, g: Game, target: Target, radius: number, scale: number): void {
  const { x, y } = g.rig;
  const ux = target.dx / distance(target);
  const uy = target.dy / distance(target);
  ctx.save();
  ctx.translate(x + ux * radius * scale, y + uy * radius * scale);
  ctx.scale(scale, scale);
  ctx.save();
  ctx.rotate(Math.atan2(uy, ux));
  poly(ctx, [[0.3, 0], [-0.16, -0.2], [-0.05, 0], [-0.16, 0.2]]);
  ctx.fillStyle = target.color;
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
  const text = `${target.name ?? ''}${Math.round(distance(target) * WORLD.metersPerRow)} m`;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = '#f4ecdc';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function jobTargets(g: Game): Target[] {
  const { rig } = g;
  const targets: Target[] = [];
  for (const job of g.jobs) {
    if (!job.accepted) continue;
    if (job.kind === 'survey') {
      const markers = job.markers.filter((m) => !m.reached).map((m) => ({ dx: m.x + 0.5 - rig.x, dy: m.row + 0.5 - rig.y, cell: [m.x, m.row] as const, color: JOB_COLOR }));
      targets.push(...markers.sort((a, b) => distance(a) - distance(b)).slice(0, SURVEY_ARROWS));
    } else if (job.kind === 'gallery' && !isJobReady(g, job)) {
      const last = job.fromRow + GALLERY.rows - 1;
      if (job.fromRow > rig.y) targets.push({ dx: 0, dy: job.fromRow - rig.y, cell: [Math.floor(rig.x), job.fromRow], color: JOB_COLOR, name: 'Gallery ' });
      else if (job.fromRow + GALLERY.rows < rig.y) targets.push({ dx: 0, dy: job.fromRow + GALLERY.rows - rig.y, cell: [Math.floor(rig.x), last], color: JOB_COLOR, name: 'Gallery ' });
    } else if (job.kind === 'delivery' && job.place && !isJobReady(g, job)) {
      const [first, last] = columnsOf(job.place.side);
      targets.push({
        dx: clamp(rig.x, first, last + 1) - rig.x, dy: Math.max(rig.y, job.place.fromRow) - rig.y,
        cell: [clamp(Math.floor(rig.x), first, last), Math.max(Math.floor(rig.y), job.place.fromRow)], color: JOB_COLOR, name: 'Ore ',
      });
    }
  }
  return targets;
}

/** The nearest outpost, while the surface is further away than it is. */
function outpostTarget(g: Game): Target[] {
  const { rig } = g;
  if (rig.y < NEAR) return [];
  const nearest = g.outposts
    .map((o) => ({ dx: o.x + 0.5 - rig.x, dy: o.row + 0.5 - rig.y, cell: [o.x, o.row] as const, color: OUTPOST_COLOR, name: 'Outpost ' }))
    .sort((a, b) => distance(a) - distance(b))[0];
  return nearest && distance(nearest) < rig.y ? [nearest] : [];
}

/** What the arrows point at, nearest first. */
export function pointerTargets(g: Game): Target[] {
  const light = lightOf(g);
  const isShown = (t: Target): boolean => distance(t) <= NEAR && sightAt(g, ...t.cell, light) === 'lit';
  return [...jobTargets(g), ...outpostTarget(g)].filter((t) => !isShown(t)).sort((a, b) => distance(a) - distance(b));
}

/** Arrows around the rig that point at job sites and the way home. `scale` is 1 at the usual size. */
export function drawPointers(ctx: Ctx, g: Game, scale: number): void {
  const far = pointerTargets(g);
  far.forEach((target, i) => {
    // An arrow in nearly the same direction as a closer one moves outward, so their labels stay readable.
    const angle = Math.atan2(target.dy, target.dx);
    const crowded = far.slice(0, i).filter((o) => Math.cos(Math.atan2(o.dy, o.dx) - angle) > 0.88).length;
    // In the dark a target can be so close that the arrow would point away from it.
    pointer(ctx, g, target, Math.min(2.5 + crowded * 1.3, Math.max(0.8, distance(target) - 0.8) / scale), scale);
  });
}
