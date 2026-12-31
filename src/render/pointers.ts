import { WORLD } from '../config';
import { GALLERY } from '../data/jobs';
import { ORES } from '../data/ores';
import { isTelling } from '../sim/augments/flip';
import { canMove } from '../sim/augments/level';
import { dangerAt } from '../sim/boss';
import { columnsOf, isJobReady } from '../sim/jobs';
import { gasAround, PITCH, type Find, type Gas } from '../sim/pitch';
import { lightOf, sightAt } from '../sim/sight';
import { hasWon, type Game } from '../sim/state';
import { tileOf } from '../sim/tiles';
import { getCell } from '../sim/world';
import { clamp, pick } from '../util';
import { disc, poly, type Ctx } from './canvas';
import { aimOf, distance, labelOf, layPointers, type Area, type Places, type Pointer, type Target } from './pointerPlaces';

const JOB_COLOR = '#4fd1b5';
const OUTPOST_COLOR = '#f2b14a';
const INK = '#1d1626';
const DANGER_COLOR = '#ef4a4a';
export const RELIC = { color: '#ffd45e', label: 'Relic' } as const;
export const ECHO = { color: '#c9b2ff', label: 'Echo' } as const;
/** Of the bubbles in the ground, but bright. */
const GAS_COLOR = '#d8ff8a';
/** What Perfect pitch points at has this key. */
const PITCH_KEY = 'pitch';
/** Half the size of its arrow, which is bigger than the others. */
const SPLINTER_SIZE = 0.48;
/** And if the next hit comes from right below the rig or right above it. That is so within this many columns. */
const UPRIGHT_SIZE = 0.62;
const UPRIGHT_WITHIN = 1.9;
/** Seconds in which it comes and goes. */
const FADE = 0.25;
/** Anything closer than this needs no arrow, if the rig's light shows it. */
const NEAR = 5;
/** What ends a turn without an end. */
const WAY_BACK = 'Press again to fall back';
/** Half the width of a letter in a word. */
const HALF_LETTER = 0.07;
/** How many tiles closer another marker has to be to get the arrow of a survey. Without this, it would switch back and forth between two. */
const CLOSER = 2;

/** A drop with its point ahead and a hole in the round end, like a pin on a map. The other arrows have a notch and no hole. */
function drawSplinter(ctx: Ctx, color: string, size: number): void {
  ctx.scale(size / SPLINTER_SIZE, size / SPLINTER_SIZE);
  ctx.beginPath();
  ctx.arc(-0.12, 0, 0.26, 1.05, Math.PI * 2 - 1.05);
  ctx.lineTo(0.44, 0);
  ctx.closePath();
  ctx.lineWidth = 0.1;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fill();
  disc(ctx, -0.12, 0, 0.12);
  ctx.fillStyle = color === DANGER_COLOR ? '#fff' : INK;
  ctx.fill();
}

/** A word with its middle at the origin, where one unit is the size of an arrow's own tile. */
function drawWord(ctx: Ctx, text: string, color = '#f4ecdc'): void {
  ctx.scale(0.01, 0.01);
  ctx.font = '600 24px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(20,14,28,0.85)';
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
}

/** Under the clock around the rig, on the side where no ceiling is. A rig that falls up is fast, so the words have to go with it. */
function drawWayBack(ctx: Ctx, { rig }: Game, scale: number): void {
  const half = WAY_BACK.length * HALF_LETTER * scale;
  ctx.save();
  ctx.translate(clamp(rig.x, half, WORLD.width - half), rig.y + 0.95 + 0.14 * scale);
  ctx.scale(scale, scale);
  drawWord(ctx, WAY_BACK, '#ffd27a');
  ctx.restore();
}

/**
 * A ring with bubbles on a pocket of gas. An arrow would be in the way here, because gas is close to the rig and there is
 * often more than one. The one that the drill gets to next is bright, beats, and has its name on the side away from the rig.
 */
function drawGas(ctx: Ctx, { x, y, isNext }: Gas, { playTime, flip: { pull } }: Game, scale: number): void {
  const beat = isNext ? 0.5 + 0.5 * Math.sin(playTime * 14) : 0;
  ctx.save();
  ctx.translate(x + 0.5, y + 0.5);
  ctx.globalAlpha = isNext ? 1 : 0.6;
  for (const [width, color] of [[0.15, INK], [0.07, GAS_COLOR]] as const) {
    disc(ctx, 0, 0, 0.36 + beat * 0.07);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.fillStyle = GAS_COLOR;
  for (const [dx, dy, size] of [[-0.11, 0.08, 0.08], [0.12, 0.02, 0.06], [-0.01, -0.14, 0.05]] as const) {
    disc(ctx, dx, dy, size);
    ctx.fill();
  }
  if (isNext) {
    ctx.translate(0, pull * (0.5 + 0.14 * scale));
    ctx.scale(scale, scale);
    drawWord(ctx, 'Gas');
  }
  ctx.restore();
}

function drawPointer(ctx: Ctx, g: Game, { target, arrow, label }: Pointer, scale: number): void {
  ctx.save();
  ctx.translate(g.rig.x + arrow.x * scale, g.rig.y + arrow.y * scale);
  ctx.scale(scale, scale);
  ctx.save();
  const aim = aimOf(target, arrow, scale);
  ctx.rotate(Math.atan2(aim.y, aim.x));
  if (target.key === PITCH_KEY) drawSplinter(ctx, target.color, target.size ?? SPLINTER_SIZE);
  else {
    poly(ctx, [[0.3, 0], [-0.16, -0.2], [-0.05, 0], [-0.16, 0.2]]);
    ctx.fillStyle = target.color;
    ctx.fill();
    ctx.lineWidth = 0.05;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
  ctx.restore();
  const text = labelOf(target);
  if (!text) { ctx.restore(); return; }
  ctx.translate(label.x, label.y);
  drawWord(ctx, text);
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

function looksOf(g: Game, { what, x, y }: Find): { readonly color: string; readonly label: string } {
  switch (what) {
    case 'relic': return RELIC;
    case 'echo': return ECHO;
    case 'ore': {
      const tile = tileOf(getCell(g.world, x, y));
      const ore = pick(ORES, tile.kind === 'ore' ? tile.index : 0);
      return { color: ore.light, label: ore.name };
    }
    default: {
      const _exhaustive: never = what;
      return _exhaustive;
    }
  }
}

/** What the splinter turns to: the next hit in a fight, and otherwise what it has found. `last` is what it was in the last frame. */
export function pitchTarget(g: Game, last?: Target): Target[] {
  const { rig, pitch } = g;
  if (!canMove(g, 'pitch') || g.status.kind !== 'active' || g.boss.mode === 'fallen') return [];
  if (g.boss.mode === 'fighting') {
    const danger = dangerAt(g, last?.danger);
    if (!danger) return [];
    const [dx, dy] = [danger.x - rig.x, danger.y - rig.y];
    const isUpright = Math.abs(dx) < UPRIGHT_WITHIN && Math.abs(dy) > Math.abs(dx);
    return [{ key: PITCH_KEY, dx, dy, cell: [Math.floor(danger.x), Math.floor(danger.y)], color: DANGER_COLOR, label: '', size: isUpright ? UPRIGHT_SIZE : SPLINTER_SIZE, isUpright, danger }];
  }
  const { find, left } = pitch;
  if (!find || left <= 0) return [];
  return [{ key: PITCH_KEY, dx: find.x + 0.5 - rig.x, dy: find.y + 0.5 - rig.y, cell: [find.x, find.y], size: SPLINTER_SIZE, isOnLine: true, ...looksOf(g, find) }];
}

/** It fades in and out while it points to a find. A warning is there at once. */
const strengthOf = ({ boss, pitch: { left } }: Game): number =>
  (boss.mode === 'fighting' ? 1 : clamp(Math.min(left, PITCH.shows - left) / FADE, 0.05, 1));

/**
 * Arrows around the rig that point at job sites and the way home, marks on gas, and words at the rig. `scale` is 1 at the usual size, `readCovers` finds
 * what lies over the ground, and `places` holds where the arrows were in the last frame, `dt` seconds ago.
 */
export function drawPointers(ctx: Ctx, g: Game, scale: number, readCovers: () => readonly Area[] = () => [], places: Places = new Map(), dt = Infinity): void {
  // The splinter comes last, so the others keep their places.
  const targets = [...pointerTargets(g, places), ...pitchTarget(g, places.get(PITCH_KEY)?.target)];
  const covers = targets.length > 0 ? readCovers() : [];
  const gas = gasAround(g);
  // The next gas goes over the arrows, because one to something below the rig would hide it. The others would hide the word of an arrow.
  for (const each of gas) if (!each.isNext) drawGas(ctx, each, g, scale);
  for (const pointer of layPointers(targets, scale, covers, places, dt)) {
    ctx.save();
    if (pointer.target.key === PITCH_KEY) ctx.globalAlpha = strengthOf(g);
    drawPointer(ctx, g, pointer, scale);
    ctx.restore();
  }
  for (const each of gas) if (each.isNext) drawGas(ctx, each, g, scale);
  if (isTelling(g)) drawWayBack(ctx, g, scale);
}
