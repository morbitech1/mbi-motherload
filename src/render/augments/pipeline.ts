import { RIG, WORLD } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { CEILING } from '../../sim/arena';
import { closestEnd, lineEnds, lowestEnd, PIPELINE, reachOf, type LineEnd, type PipelineCue } from '../../sim/augments/pipeline';
import { stateOf } from '../../sim/augments/level';
import { maxFuel, type Game } from '../../sim/state';
import { box, disc, type Ctx } from '../canvas';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const PIPE = '#8a5a3c';
const FUEL = '#ffc861';
const EDGE = '255,200,97';
const LAMP = { on: '#7fe08a', off: '#7a4a3a' } as const;
/** The edge shows once the rig is closer to it than this many tiles. */
const SEEN_FROM = 9;
/** Tiles between two drops in the pipe. */
const DROPS = 1.4;
/** No screen shows more of the pipe than this many tiles. */
const LONGEST = 40;
const COLUMNS = Array.from({ length: WORLD.width + 1 }, (_, column) => column);

const isFilling = (g: Game): boolean => g.rig.fuel < maxFuel(g) * PIPELINE.low;

/** The pipe from the closest end to the rig. Fuel runs in it, and it runs fast while the tank fills up. */
function drawPipe(ctx: Ctx, g: Game, _level: ActiveLevel, time: number): void {
  if (!stateOf(g, 'pipeline').isLinked || g.rig.y < 0) return;
  const { rig } = g;
  const end = closestEnd(g);
  const [dx, dy] = [end.x - rig.x, end.y - rig.y];
  const length = Math.hypot(dx, dy);
  if (length < 0.6) return;
  const shown = Math.min(length, LONGEST);
  const [stepX, stepY] = [dx / length, dy / length];
  ctx.save();
  ctx.globalAlpha = isFilling(g) ? 0.9 : 0.5;
  ctx.lineCap = 'round';
  for (const [width, color] of [[0.17, INK], [0.1, PIPE]] as const) {
    ctx.beginPath();
    ctx.moveTo(rig.x, rig.y);
    ctx.lineTo(rig.x + stepX * shown, rig.y + stepY * shown);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.fillStyle = FUEL;
  for (let at = DROPS - ((time * (isFilling(g) ? 9 : 1.2)) % DROPS); at < shown; at += DROPS) {
    disc(ctx, rig.x + stepX * at, rig.y + stepY * at, isFilling(g) ? 0.075 : 0.05);
    ctx.fill();
  }
  ctx.restore();
}

type Point = readonly [x: number, y: number];

const covers = ({ x, y, isTown }: LineEnd, tiles: number, [atX, atY]: Point): boolean =>
  (isTown ? atY : Math.hypot(atX - x, atY - y)) < tiles - 0.01;

/** The lowest place in this column that the line reaches from one end, or the surface if it does not get there. */
function lowestIn({ x, y, isTown }: LineEnd, tiles: number, column: number): number {
  const aside = isTown ? 0 : column - x;
  return Math.abs(aside) > tiles ? 0 : y + Math.sqrt(tiles ** 2 - aside ** 2);
}

/** Everything that is this far from one end of the line: a row under the town, or a circle. */
function around({ x, y, isTown }: LineEnd, tiles: number): readonly Point[] {
  if (isTown) return COLUMNS.map((column) => [column, tiles]);
  const count = Math.ceil(tiles * 8);
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = (i / count) * Math.PI * 2;
    return [x + Math.cos(angle) * tiles, y + Math.sin(angle) * tiles];
  });
}

/** Where the line ends, in pieces. A place that it still reaches from another end is no edge. It never gets into the chamber. */
function edgesOf(g: Game, level: ActiveLevel): readonly (readonly Point[])[] {
  const tiles = reachOf(level);
  const ends = lineEnds(g);
  if (level === 3) {
    const { y, isTown } = lowestEnd(g);
    return [COLUMNS.map((column) => [column, Math.min(CEILING, Math.max(isTown ? 0 : y + 0.5, ...ends.map((end) => lowestIn(end, tiles, column))))])];
  }
  const pieces: Point[][] = [];
  for (const end of ends) {
    let piece: Point[] = [];
    pieces.push(piece);
    for (const at of around(end, tiles)) {
      if (at[1] < CEILING && !ends.some((other) => other !== end && covers(other, tiles, at))) piece.push(at);
      else if (piece.length > 0) {
        piece = [];
        pieces.push(piece);
      }
    }
  }
  return pieces;
}

/** Where the line ends, as a dashed line. It gets brighter as the rig comes closer to it. */
function drawEdge(ctx: Ctx, g: Game, level: ActiveLevel): void {
  const { rig } = g;
  if (rig.y < 0) return;
  ctx.save();
  ctx.lineWidth = 0.08;
  ctx.lineCap = 'round';
  ctx.setLineDash([0.45, 0.35]);
  for (const piece of edgesOf(g, level)) {
    const near = 1 - Math.min(1, ...piece.map(([x, y]) => Math.hypot(x - rig.x, y - rig.y) / SEEN_FROM));
    if (near === 0) continue;
    ctx.beginPath();
    for (const [x, y] of piece) ctx.lineTo(x, y);
    ctx.strokeStyle = `rgba(${EDGE},${(0.25 + near * 0.55).toFixed(2)})`;
    ctx.stroke();
  }
  ctx.restore();
}

/** A valve at the back of the rig. Its lamp is green while the line has the rig. */
function drawValve(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void {
  const x = -g.rig.facing * 0.4;
  const { isLinked } = stateOf(g, 'pipeline');
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.03;
  box(ctx, x - 0.06, -0.12, 0.12, 0.22, PIPE, 0.03);
  for (let i = 0; i < level; i++) box(ctx, x - 0.08, -0.08 + i * 0.07, 0.16, 0.035, FUEL, 0.01);
  disc(ctx, x, -0.17, 0.05);
  ctx.fillStyle = isLinked && (!isFilling(g) || Math.sin(time * 14) > 0) ? LAMP.on : LAMP.off;
  ctx.fill();
  ctx.stroke();
}

const LABELS = { linked: 'Pipeline: free fuel', left: 'The pipeline ends here', full: 'Tank full' } as const satisfies Record<PipelineCue['kind'], string>;

export const PIPELINE_LOOK: AugmentLook<PipelineCue> = {
  rig: drawValve,
  world: drawPipe,
  overDark: drawEdge,
  cue(fx, g, { kind }) {
    const { x, y } = g.rig;
    fx.label(x, y - 0.6, LABELS[kind], kind === 'left' ? '#ffd27a' : LAMP.on, 1.6);
    if (kind === 'full') fx.burst(x, y - RIG.halfHeight, 12, [FUEL, '#fff0c0'], 2, { gravity: 2, life: 0.5 });
  },
};
