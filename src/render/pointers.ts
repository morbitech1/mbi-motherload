import { WORLD } from '../config';
import { GALLERY } from '../data/jobs';
import { columnsOf, isJobReady } from '../sim/jobs';
import { lightOf, sightAt } from '../sim/sight';
import { hasWon, type Game } from '../sim/state';
import { clamp } from '../util';
import { poly, type Ctx } from './canvas';
import { aimOf, distance, labelOf, layPointers, type Area, type Places, type Pointer, type Target } from './pointerPlaces';

const JOB_COLOR = '#4fd1b5';
const OUTPOST_COLOR = '#f2b14a';
const INK = '#1d1626';
/** Anything closer than this needs no arrow, if the rig's light shows it. */
const NEAR = 5;
/** How many tiles closer another marker has to be to get the arrow of a survey. Without this, it would switch back and forth between two. */
const CLOSER = 2;

function drawPointer(ctx: Ctx, g: Game, { target, arrow, label }: Pointer, scale: number): void {
  ctx.save();
  ctx.translate(g.rig.x + arrow.x * scale, g.rig.y + arrow.y * scale);
  ctx.scale(scale, scale);
  ctx.save();
  const aim = aimOf(target, arrow, scale);
  ctx.rotate(Math.atan2(aim.y, aim.x));
  poly(ctx, [[0.3, 0], [-0.16, -0.2], [-0.05, 0], [-0.16, 0.2]]);
  ctx.fillStyle = target.color;
  ctx.fill();
  ctx.lineWidth = 0.05;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.restore();
  ctx.translate(label.x, label.y);
  ctx.scale(0.01, 0.01);
  ctx.font = '600 24px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(20,14,28,0.85)';
  const text = labelOf(target);
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = '#f4ecdc';
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function jobTargets(g: Game, last: Target | undefined): Target[] {
  const { rig } = g;
  const targets: Target[] = [];
  for (const job of g.jobs) {
    if (!job.accepted) continue;
    if (job.kind === 'survey') {
      const markers = job.markers.filter((m) => !m.reached).map((m): Target => ({ key: 'survey', dx: m.x + 0.5 - rig.x, dy: m.row + 0.5 - rig.y, cell: [m.x, m.row], color: JOB_COLOR }));
      const far = (t: Target): number => distance(t) - (t.cell.join() === last?.cell.join() ? CLOSER : 0);
      targets.push(...markers.sort((a, b) => far(a) - far(b)).slice(0, 1));
    } else if (job.kind === 'gallery' && !isJobReady(g, job)) {
      const end = job.fromRow + GALLERY.rows;
      const gallery = { key: 'gallery', dx: 0, columns: [-rig.x, WORLD.width - rig.x], color: JOB_COLOR, name: 'Gallery ' } as const;
      if (job.fromRow > rig.y) targets.push({ ...gallery, dy: job.fromRow - rig.y, cell: [Math.floor(rig.x), job.fromRow] });
      else if (end < rig.y) targets.push({ ...gallery, dy: end - rig.y, cell: [Math.floor(rig.x), end - 1] });
    } else if (job.kind === 'delivery' && job.place && !isJobReady(g, job)) {
      const [first, last] = columnsOf(job.place.side);
      targets.push({
        key: 'ore', columns: [first - rig.x, last + 1 - rig.x],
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
  const nearest = g.outposts
    .map((o): Target => ({ key: 'outpost', dx: o.x + 0.5 - rig.x, dy: o.row + 0.5 - rig.y, cell: [o.x, o.row], color: OUTPOST_COLOR, name: 'Outpost ' }))
    .sort((a, b) => distance(a) - distance(b))[0];
  return nearest && distance(nearest) < rig.y ? [nearest] : [];
}

/** What the arrows point at, nearest first. `places` holds where they were in the last frame. */
export function pointerTargets(g: Game, places: Places = new Map()): Target[] {
  // Nothing else counts in a fight, and nothing at all after a win.
  if (g.boss.mode === 'fighting' || hasWon(g)) return [];
  const light = lightOf(g);
  const isShown = (t: Target): boolean => distance(t) <= NEAR && sightAt(g, ...t.cell, light) === 'lit';
  return [...jobTargets(g, places.get('survey')?.target), ...outpostTarget(g)].filter((t) => !isShown(t)).sort((a, b) => distance(a) - distance(b));
}

/**
 * Arrows around the rig that point at job sites and the way home. `scale` is 1 at the usual size, `readCovers` finds
 * what lies over the ground, and `places` holds where the arrows were in the last frame, `dt` seconds ago.
 */
export function drawPointers(ctx: Ctx, g: Game, scale: number, readCovers: () => readonly Area[] = () => [], places: Places = new Map(), dt = Infinity): void {
  const targets = pointerTargets(g, places);
  const covers = targets.length > 0 ? readCovers() : [];
  for (const pointer of layPointers(targets, scale, covers, places, dt)) drawPointer(ctx, g, pointer, scale);
}
