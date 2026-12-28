import { WORLD } from '../config';
import { BUILDINGS } from '../data/buildings';
import { ECHO } from '../data/echoes';
import { ORES, RELICS } from '../data/ores';
import { ROCKS, SHELF_ROWS } from '../data/rocks';
import { clamp, makeRng, type Rng } from '../util';
import { CELL, isDiggable, oreCell, relicCell, rockCell, tileOf } from './tiles';

export interface World {
  readonly width: number;
  readonly height: number;
  readonly soilRows: number;
  readonly cells: Uint8Array;
}

export function createEmptyWorld(): World {
  const height = WORLD.soilRows + WORLD.chamberRows;
  return { width: WORLD.width, height, soilRows: WORLD.soilRows, cells: new Uint8Array(WORLD.width * height) };
}

/** Outside the map: open sky above, bedrock at the sides and below. */
export function getCell(world: World, x: number, y: number): number {
  if (x < 0 || x >= world.width || y >= world.height) return CELL.bedrock;
  if (y < 0) return CELL.empty;
  return world.cells[y * world.width + x] ?? CELL.bedrock;
}

export function setCell(world: World, x: number, y: number, code: number): void {
  if (x < 0 || x >= world.width || y < 0 || y >= world.height) return;
  world.cells[y * world.width + x] = code;
}

export const isSolid = (world: World, x: number, y: number): boolean => getCell(world, x, y) !== CELL.empty;

/** Rises from `from` at the first row to `to` at the last row, and is 0 above the first. */
function ramp(row: number, first: number, last: number, from: number, to: number): number {
  if (row < first) return 0;
  return from + (to - from) * clamp((row - first) / (last - first), 0, 1);
}

function oreWeightAt(rows: readonly [number, number, number], row: number): number {
  const [first, peak, last] = rows;
  if (row < first || row > last) return 0;
  const t = row <= peak ? (row - first + 1) / (peak - first + 1) : 1 - (row - peak) / (last - peak + 1);
  return t * t;
}

/** Picks an ore by how common each one is at this row. */
export function oreIndexAt(row: number, rng: Rng): number {
  const weights = ORES.map((ore) => oreWeightAt(ore.rows, row));
  let roll = rng() * weights.reduce((a, b) => a + b, 0);
  for (const [index, weight] of weights.entries()) {
    roll -= weight;
    if (roll < 0) return index;
  }
  return 0;
}

/** The best ore that is at least this share of the ore in a row. A better one is so rare there that it counts anyway. */
const GOOD_SHARE = 0.05;

/** The best ore of a row, by its position in ORES. Whatever comes after it is at least as good. The cheapest ore of a row is never the best one. */
export function bestOreAt(row: number): number {
  const weights = ORES.map((ore) => oreWeightAt(ore.rows, row));
  const total = weights.reduce((a, b) => a + b, 0);
  const cheapest = weights.findIndex((weight) => weight > 0);
  return Math.max(cheapest + 1, weights.findLastIndex((weight) => weight > 0 && weight >= total * GOOD_SHARE));
}

/** Average value of one unit of ore dug at this row. */
export function oreValueAt(row: number): number {
  let total = 0;
  let value = 0;
  for (const ore of ORES) {
    const weight = oreWeightAt(ore.rows, row);
    total += weight;
    value += weight * ore.value;
  }
  return total > 0 ? value / total : 0;
}

/** The hardest rock found at a row, or -1 above the first boulders. */
function hardestRockAt(row: number): number {
  let index = -1;
  ROCKS.forEach((rock, i) => { if (row >= rock.firstRow) index = i; });
  return index;
}

/** Each kind of rock starts rare at its first row and crowds out the softer ones further down. */
function rollRock(row: number, rng: Rng): number {
  for (let i = hardestRockAt(row); i > 0; i--) {
    const first = ROCKS[i]?.firstRow ?? 0;
    if (rng() < ramp(row, first, first + 80, 0.2, 0.65)) return rockCell(i);
  }
  return rockCell(0);
}

function rollCell(row: number, rng: Rng): number {
  if (row === 0) return CELL.soil;
  const roll = rng();
  let edge = ramp(row, 2, 30, 0.04, 0.09);
  if (roll < edge) return CELL.empty;
  edge += ramp(row, 1, 60, 0.17, 0.13);
  if (roll < edge) return oreCell(oreIndexAt(row, rng));
  edge += ramp(row, 45, 420, 0.04, 0.12);
  if (roll < edge) return rollRock(row, rng);
  edge += ramp(row, 205, 500, 0.02, 0.09);
  if (roll < edge) return CELL.magma;
  edge += ramp(row, 262, 500, 0.02, 0.07);
  if (roll < edge) return CELL.gas;
  return CELL.soil;
}

/**
 * Lays shelves of rock across the whole map, each with a few gaps. A straight shaft meets one about
 * every 150 m, so the driver has to find a gap, cut through, or blast.
 */
function layShelves(world: World, rng: Rng): void {
  let row = 72;
  while (row < world.soilRows - 12) {
    const hardest = hardestRockAt(row);
    // Usually the hardest rock for this depth. Otherwise one step softer, so an older drill still helps.
    const kind = rng() < 0.6 ? hardest : Math.max(0, hardest - 1);
    const gapCount = 2 + Math.floor(rng() * 2);
    const slice = world.width / gapCount;
    const gaps = Array.from({ length: gapCount }, (_, i) => Math.floor(slice * i + 1 + rng() * (slice - 5)));
    const wave = rng() * 6;
    for (let x = 0; x < world.width; x++) {
      const y = row + Math.round(Math.sin(wave + x * 0.33) * 1.6);
      const inGap = gaps.some((gap) => x >= gap && x < gap + 3);
      // A gap also loses the loose rock right above and below it.
      for (let dy = inGap ? -1 : 0; dy < SHELF_ROWS + (inGap ? 1 : 0); dy++) {
        if (!inGap) setCell(world, x, y + dy, rockCell(kind));
        else if (tileOf(getCell(world, x, y + dy)).kind === 'rock') setCell(world, x, y + dy, CELL.soil);
      }
    }
    row += 24 + Math.floor(rng() * 14);
  }
}

const isBlocked = (world: World, x: number, y: number, drill: number): boolean => {
  const tile = tileOf(getCell(world, x, y));
  return tile.kind !== 'empty' && !isDiggable(tile, drill);
};

/** The columns of the top row that a rig can start in. */
function topRow(world: World, drill: number): Set<number> {
  const columns = Array.from({ length: world.width }, (_, x) => x);
  return new Set(columns.filter((x) => !isBlocked(world, x, 0, drill)));
}

/** The columns of a row that a rig can get to from the row above, down and then sideways. */
function nextRow(world: World, above: ReadonlySet<number>, y: number, drill: number): Set<number> {
  const next = new Set<number>();
  const sides = [{ side: -1, walked: new Set<number>() }, { side: 1, walked: new Set<number>() }];
  for (const start of above) {
    for (const { side, walked } of sides) {
      for (let x = start; !walked.has(x) && !isBlocked(world, x, y, drill); x += side) {
        walked.add(x);
        next.add(x);
        // Over a hole the rig can fly on through open cells, but it has nothing to stand on to dig.
        if (!isSolid(world, x, y + 1) && isSolid(world, x + side, y)) break;
      }
    }
  }
  return next;
}

/**
 * Follows every path a stock drill could take from the surface down. Where rock closes the last one,
 * it turns one cell back into soil, so no world needs a better drill or a charge to finish.
 */
export function openRoute(world: World): void {
  let reached = topRow(world, 0);
  for (let y = 1; y < world.soilRows; y++) {
    const [fallback] = reached;
    if (fallback !== undefined && [...reached].every((x) => isBlocked(world, x, y, 0))) setCell(world, fallback, y, CELL.soil);
    reached = nextRow(world, reached, y, 0);
  }
}

/** Every cell down to a row that a rig with this drill can dig or fly to from the surface, as indexes into `cells`. */
export function reachableCells(world: World, drill: number, lastRow: number): ReadonlySet<number> {
  const cells = new Set<number>();
  let reached = topRow(world, drill);
  for (let y = 0; y <= lastRow; y++) {
    if (y > 0) reached = nextRow(world, reached, y, drill);
    for (const x of reached) cells.add(y * world.width + x);
  }
  return cells;
}

/**
 * Whether a rig that comes to a cell can dig on until it is some rows deeper. It looks at a copy of the
 * world in which the floor of the cell can no longer be dug.
 */
export function canDigOnFrom(world: World, x: number, y: number, drill: number, rows: number): boolean {
  const sealed = { ...world, cells: world.cells.slice() };
  setCell(sealed, x, y + 1, CELL.foundation);
  let reached: ReadonlySet<number> = new Set([x]);
  for (let row = y; row <= y + rows; row++) reached = nextRow(sealed, reached, row, drill);
  return reached.size > 0;
}

/**
 * The cells of the shortest open ways from a cell to the surface and to every other exit it can fly to, as
 * indexes into `cells`. The rig cannot dig upward, so closing one of these cells could trap it for good.
 * With `isKnown`, the ways lead only through cells that it accepts.
 */
export function openWaysHome(
  world: World, fromX: number, fromY: number, isExit: (x: number, y: number) => boolean, isKnown: (x: number, y: number) => boolean = () => true,
): ReadonlySet<number> {
  const { width } = world;
  const start = fromY * width + fromX;
  const cameFrom = new Map([[start, start]]);
  const queue = [start];
  const ways = new Set<number>();
  let surfaced = false;
  for (const cell of queue) {
    const x = cell % width;
    const y = Math.floor(cell / width);
    const onTop = y <= 0;
    if ((onTop && !surfaced) || isExit(x, y)) {
      for (let at = cell; !ways.has(at); at = cameFrom.get(at) ?? start) ways.add(at);
    }
    if (onTop) { surfaced = true; continue; }
    for (const [nx, ny] of [[x, y - 1], [x - 1, y], [x + 1, y], [x, y + 1]] as const) {
      const next = ny * width + nx;
      if (cameFrom.has(next) || getCell(world, nx, ny) !== CELL.empty || !isKnown(nx, ny)) continue;
      cameFrom.set(next, cell);
      queue.push(next);
    }
  }
  return ways;
}

/** What one cell up or down, one cell sideways, and one bend cost on a way. */
export interface WayPrices {
  readonly row: number;
  readonly across: number;
  readonly bend: number;
}

/** What the shortest open way from a cell to the surface or to another exit costs, or null if there is none. */
export function openWayCost(
  world: World, fromX: number, fromY: number, isExit: (x: number, y: number) => boolean, { row, across, bend }: WayPrices,
): number | null {
  const { width, cells } = world;
  const start = fromY * width + fromX;
  const costs = new Float32Array(cells.length).fill(-1);
  /** 1 where the way comes in from above or below, and 2 where it comes from the side. */
  const cameBy = new Uint8Array(cells.length);
  const queue = [start];
  costs[start] = 0;
  for (const cell of queue) {
    const x = cell % width;
    const y = Math.floor(cell / width);
    const cost = costs[cell] ?? 0;
    if (isExit(x, y)) return cost;
    if (y === 0) return cost + row;
    for (const [nx, ny] of [[x, y - 1], [x - 1, y], [x + 1, y], [x, y + 1]] as const) {
      const next = ny * width + nx;
      if (getCell(world, nx, ny) !== CELL.empty || costs[next] !== -1) continue;
      const by = nx === x ? 1 : 2;
      costs[next] = cost + (by === 1 ? row : across) + (cell !== start && cameBy[cell] !== by ? bend : 0);
      cameBy[next] = by;
      queue.push(next);
    }
  }
  return null;
}

/** Short random walks that leave small natural caves. */
function carveCaves(world: World, rng: Rng): void {
  for (let i = 0; i < 95; i++) {
    let x = Math.floor(rng() * world.width);
    let y = 10 + Math.floor(rng() * (world.soilRows - 24));
    const steps = 4 + Math.floor(rng() * 9);
    for (let s = 0; s < steps; s++) {
      setCell(world, x, y, CELL.empty);
      const turn = rng();
      if (turn < 0.38) x += 1;
      else if (turn < 0.76) x -= 1;
      else if (turn < 0.9) y += 1;
      else y -= 1;
      x = clamp(x, 0, world.width - 1);
      y = clamp(y, 8, world.soilRows - 6);
    }
  }
}

function placeRelics(world: World, rng: Rng): void {
  for (const [index, relic] of RELICS.entries()) {
    const [first, last] = relic.rows;
    const band = (last - first) / relic.count;
    for (let i = 0; i < relic.count; i++) {
      const x = 1 + Math.floor(rng() * (world.width - 2));
      const y = Math.floor(first + band * (i + rng()));
      setCell(world, x, y, relicCell(index));
    }
  }
}

/** Puts ground that cannot be dug under the town. Loading a save calls this too, for buildings added since. */
export function layFoundations(world: World): void {
  for (const b of BUILDINGS) {
    for (let x = b.x; x < b.x + b.width; x++) setCell(world, x, 0, CELL.foundation);
  }
  // Without the pad, a return to town could drop the rig down a shaft dug at the start point.
  const padLeft = WORLD.spawnX - WORLD.padWidth / 2;
  for (let x = padLeft; x < padLeft + WORLD.padWidth; x++) setCell(world, x, 0, CELL.foundation);
}

export function generateWorld(seed: number): World {
  const rng = makeRng(seed);
  const world = createEmptyWorld();
  for (let y = 0; y < world.soilRows; y++) {
    for (let x = 0; x < world.width; x++) setCell(world, x, y, rollCell(y, rng));
  }
  carveCaves(world, rng);
  layShelves(world, rng);
  placeRelics(world, rng);
  // The last two rows are plain ground, so the chamber always has a ceiling you can drill.
  for (let y = world.soilRows - 2; y < world.soilRows; y++) {
    for (let x = 0; x < world.width; x++) setCell(world, x, y, CELL.soil);
  }
  layFoundations(world);
  openRoute(world);
  scatterEchoes(world, seed);
  return world;
}

/** Puts echoes into plain ground only. It has its own dice, so the rest of a world stays as its seed made it. */
export function scatterEchoes(world: World, seed: number): void {
  const rng = makeRng(seed ^ 0x2f6e2b1);
  for (let y = ECHO.firstRow; y <= ECHO.lastRow; y++) {
    for (let x = 0; x < world.width; x++) {
      if (rng() < ECHO.share && getCell(world, x, y) === CELL.soil) setCell(world, x, y, CELL.echo);
    }
  }
}
