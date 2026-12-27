import { WORLD } from '../config';
import { BUILDINGS } from '../data/buildings';
import { ORES, RELICS } from '../data/ores';
import { clamp, makeRng, type Rng } from '../util';
import { CELL, oreCell, relicCell } from './tiles';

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

function rollOre(row: number, rng: Rng): number {
  const weights = ORES.map((ore) => oreWeightAt(ore.rows, row));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return CELL.soil;
  let roll = rng() * total;
  for (const [index, weight] of weights.entries()) {
    roll -= weight;
    if (roll < 0) return oreCell(index);
  }
  return CELL.soil;
}

function rollCell(row: number, rng: Rng): number {
  if (row === 0) return CELL.soil;
  const roll = rng();
  let edge = ramp(row, 2, 30, 0.04, 0.09);
  if (roll < edge) return CELL.empty;
  edge += ramp(row, 1, 60, 0.17, 0.13);
  if (roll < edge) return rollOre(row, rng);
  edge += ramp(row, 45, 420, 0.03, 0.09);
  if (roll < edge) return CELL.boulder;
  edge += ramp(row, 205, 500, 0.02, 0.09);
  if (roll < edge) return CELL.magma;
  edge += ramp(row, 262, 500, 0.02, 0.07);
  if (roll < edge) return CELL.gas;
  return CELL.soil;
}

/**
 * The cells of the shortest open way from a cell to the surface, as indexes into `cells`. It is empty
 * if there is none. The rig cannot dig upward, so closing one of these cells could trap it for good.
 */
export function openWayUp(world: World, fromX: number, fromY: number): ReadonlySet<number> {
  const { width } = world;
  const start = fromY * width + fromX;
  const cameFrom = new Map([[start, start]]);
  const queue = [start];
  for (const cell of queue) {
    const x = cell % width;
    const y = Math.floor(cell / width);
    if (y <= 0) {
      const way = new Set([cell]);
      for (let at = cell; at !== start;) {
        at = cameFrom.get(at) ?? start;
        way.add(at);
      }
      return way;
    }
    for (const [nx, ny] of [[x, y - 1], [x - 1, y], [x + 1, y], [x, y + 1]] as const) {
      const next = ny * width + nx;
      if (cameFrom.has(next) || getCell(world, nx, ny) !== CELL.empty) continue;
      cameFrom.set(next, cell);
      queue.push(next);
    }
  }
  return new Set();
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

export function generateWorld(seed: number): World {
  const rng = makeRng(seed);
  const world = createEmptyWorld();
  for (let y = 0; y < world.soilRows; y++) {
    for (let x = 0; x < world.width; x++) setCell(world, x, y, rollCell(y, rng));
  }
  carveCaves(world, rng);
  placeRelics(world, rng);
  // The last two rows are plain ground, so the chamber always has a ceiling you can drill.
  for (let y = world.soilRows - 2; y < world.soilRows; y++) {
    for (let x = 0; x < world.width; x++) setCell(world, x, y, CELL.soil);
  }
  for (const b of BUILDINGS) {
    for (let x = b.x; x < b.x + b.width; x++) setCell(world, x, 0, CELL.foundation);
  }
  // Without the pad, a return to town could drop the rig down a shaft dug at the start point.
  const padLeft = WORLD.spawnX - WORLD.padWidth / 2;
  for (let x = padLeft; x < padLeft + WORLD.padWidth; x++) setCell(world, x, 0, CELL.foundation);
  return world;
}
