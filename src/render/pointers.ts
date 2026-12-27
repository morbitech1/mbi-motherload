import { WORLD } from '../config';
import { GALLERY } from '../data/jobs';
import { columnsOf, isJobReady } from '../sim/jobs';
import { lightOf, sightAt } from '../sim/sight';
import type { Game } from '../sim/state';
import { clamp, pick } from '../util';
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

const labelOf = (t: Target): string => `${t.name ?? ''}${Math.round(distance(t) * WORLD.metersPerRow)} m`;

/** The middle of something on the screen and half its size. The rig is at 0, and arrows are always the same size here. */
interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
const touch = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;

interface Pointer {
  readonly target: Target;
  readonly arrow: Box;
  readonly label: Box;
}

/** Whether two targets lie in nearly the same direction. */
const isCrowded = (a: Target, b: Target): boolean => (a.dx * b.dx + a.dy * b.dy) / distance(a) / distance(b) > 0.88;

/**
 * Puts every arrow on the line from the rig to its target. One in nearly the same direction as a closer one lies
 * further out, so their labels stay readable.
 */
function layArrows(targets: readonly Target[], scale: number): { readonly target: Target; readonly arrow: Box }[] {
  const nearest = 0.8 / scale;
  const aims = targets.map((target, i) => {
    const crowded = targets.slice(0, i).filter((closer) => isCrowded(closer, target)).length;
    // In the dark a target can be so close that the arrow would point away from it.
    return { target, reach: Math.min(2.5 + crowded * 1.3, Math.max(nearest, (distance(target) - 0.8) / scale)) };
  });
  // Where that leaves no room to move outward, the closer arrow moves inward.
  for (const [i, aim] of [...aims.entries()].reverse()) {
    for (const outer of aims.slice(i + 1)) {
      if (isCrowded(aim.target, outer.target)) aim.reach = Math.min(aim.reach, Math.max(nearest, outer.reach - 1.3));
    }
  }
  return aims.map(({ target, reach }) => {
    const part = reach / distance(target);
    return { target, arrow: { x: target.dx * part, y: target.dy * part, w: 0.3, h: 0.3 } };
  });
}

/** Puts every label ahead of its arrow, or in the first free place around it. The arrows stay on their lines, so each one still points at its target. */
function layPointers(targets: readonly Target[], scale: number): Pointer[] {
  const arrows = layArrows(targets, scale);
  const taken: Box[] = [{ x: 0, y: 0, w: 0.4 / scale, h: 0.4 / scale }, ...arrows.map(({ arrow }) => arrow)];
  return arrows.map(({ target, arrow }) => {
    const far = distance(target);
    const w = labelOf(target).length * 0.07;
    const aside = w + 0.35;
    const places = [
      [target.dx / far * 0.75, target.dy / far * 0.6], [aside, 0], [-aside, 0], [0, 0.5], [0, -0.5],
      [aside, 0.35], [-aside, 0.35], [aside, -0.35], [-aside, -0.35],
    ] as const;
    const boxes = places.map(([x, y]): Box => ({ x: arrow.x + x, y: arrow.y + y, w, h: 0.16 }));
    const label = boxes.find((box) => !taken.some((other) => other !== arrow && touch(box, other))) ?? pick(boxes, 0);
    taken.push(label);
    return { target, arrow, label };
  });
}

function drawPointer(ctx: Ctx, g: Game, { target, arrow, label }: Pointer, scale: number): void {
  ctx.save();
  ctx.translate(g.rig.x + arrow.x * scale, g.rig.y + arrow.y * scale);
  ctx.scale(scale, scale);
  ctx.save();
  ctx.rotate(Math.atan2(target.dy, target.dx));
  poly(ctx, [[0.3, 0], [-0.16, -0.2], [-0.05, 0], [-0.16, 0.2]]);
  ctx.fillStyle = target.color;
  ctx.fill();
  ctx.lineWidth = 0.05;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.restore();
  ctx.translate(label.x - arrow.x, label.y - arrow.y);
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
  for (const pointer of layPointers(pointerTargets(g), scale)) drawPointer(ctx, g, pointer, scale);
}
