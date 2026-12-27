import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../src/data/buildings';
import { ORES, RELICS } from '../src/data/ores';
import { ROCKS } from '../src/data/rocks';
import { CELL, oreCell, relicCell, rockCell, tileOf } from '../src/sim/tiles';
import { createEmptyWorld, generateWorld, getCell, openRoute, setCell } from '../src/sim/world';

const SEEDS = [1, 42, 777, 123456];
const MANY_SEEDS = Array.from({ length: 60 }, (_, i) => i * 7919 + 3);

describe('world generation', () => {
  it('gives the same world for the same seed and a different one for another', () => {
    expect(generateWorld(5).cells).toEqual(generateWorld(5).cells);
    expect(generateWorld(5).cells).not.toEqual(generateWorld(6).cells);
  });

  it.each(SEEDS)('places every ore and relic, each in its own rows (seed %i)', (seed) => {
    const world = generateWorld(seed);
    const counts = new Map<number, number>();
    for (let y = 0; y < world.soilRows; y++) {
      for (let x = 0; x < world.width; x++) {
        const code = getCell(world, x, y);
        counts.set(code, (counts.get(code) ?? 0) + 1);
        const tile = tileOf(code);
        if (tile.kind !== 'ore') continue;
        expect(y).toBeGreaterThanOrEqual(tile.ore.rows[0]);
        expect(y).toBeLessThanOrEqual(tile.ore.rows[2]);
      }
    }
    ORES.forEach((_, i) => expect(counts.get(oreCell(i)) ?? 0).toBeGreaterThan(20));
    RELICS.forEach((_, i) => expect(counts.get(relicCell(i)) ?? 0).toBeGreaterThan(0));
  });

  it.each(MANY_SEEDS)('can be dug to the chamber with the first drill and no charges (seed %i)', (seed) => {
    const world = generateWorld(seed);
    const kind = (x: number, y: number): string => tileOf(getCell(world, x, y)).kind;
    const passable = (x: number, y: number): boolean => !['rock', 'foundation', 'bedrock'].includes(kind(x, y));
    // To dig sideways the rig needs ground under it. Through open cells it can fly.
    const canMove = (x: number, y: number, side: number): boolean =>
      passable(x + side, y) && (kind(x + side, y) === 'empty' || kind(x, y + 1) !== 'empty');
    let open = new Set<number>();
    for (let x = 0; x < world.width; x++) if (passable(x, 0)) open.add(x);
    for (let y = 1; y < world.soilRows; y++) {
      const next = new Set<number>();
      for (const start of open) {
        if (!passable(start, y)) continue;
        next.add(start);
        for (let x = start; canMove(x, y, 1); x++) next.add(x + 1);
        for (let x = start; canMove(x, y, -1); x--) next.add(x - 1);
      }
      open = next;
      expect(open.size, `row ${y}`).toBeGreaterThan(0);
    }
  });

  it('adds each kind of rock at its own depth, and the hardest kind is common at the bottom', () => {
    const world = generateWorld(8);
    const deep = ROCKS.map(() => 0);
    const seen = new Set<number>();
    for (let y = 0; y < world.soilRows; y++) {
      for (let x = 0; x < world.width; x++) {
        const tile = tileOf(getCell(world, x, y));
        if (tile.kind !== 'rock') continue;
        seen.add(tile.index);
        // Shelves ripple by up to two rows.
        expect(y).toBeGreaterThanOrEqual(tile.rock.firstRow - 2);
        if (y > 480) deep[tile.index] = (deep[tile.index] ?? 0) + 1;
      }
    }
    expect(seen.size).toBe(ROCKS.length);
    expect(Math.max(...deep)).toBe(deep.at(-1));
  });

  it.each(SEEDS)('lays a shelf of rock, two rows thick, across most of the map at least every 40 rows (seed %i)', (seed) => {
    const world = generateWorld(seed);
    const isRock = (x: number, y: number): boolean => tileOf(getCell(world, x, y)).kind === 'rock';
    // A shelf ripples by up to two rows, so count the columns with two rocks in a stack in a band of six.
    const columnsBlocked = (y: number): number => {
      let count = 0;
      for (let x = 0; x < world.width; x++) if ([0, 1, 2, 3, 4].some((dy) => isRock(x, y + dy) && isRock(x, y + dy + 1))) count += 1;
      return count;
    };
    for (let top = 70; top + 45 < world.soilRows - 12; top += 40) {
      const widest = Math.max(...Array.from({ length: 41 }, (_, i) => columnsBlocked(top + i)));
      expect(widest, `rows ${top} to ${top + 45}`).toBeGreaterThanOrEqual(28);
      expect(widest, `rows ${top} to ${top + 45}`).toBeLessThan(world.width);
    }
  });

  it('opens a way through when rock closes the whole width', () => {
    const world = createEmptyWorld();
    world.cells.fill(CELL.soil, 0, world.width * world.soilRows);
    for (let x = 0; x < world.width; x++) for (const y of [50, 51, 120]) setCell(world, x, y, rockCell(3));
    openRoute(world);
    for (const y of [50, 51, 120]) {
      const open = Array.from({ length: world.width }, (_, x) => getCell(world, x, y)).filter((code) => code === CELL.soil);
      expect(open).toHaveLength(1);
    }
  });

  it('opens a way out of a pit whose only exit is above its floor', () => {
    const world = createEmptyWorld();
    world.cells.fill(CELL.soil, 0, world.width * world.soilRows);
    for (let y = 50; y <= 53; y++) for (let x = 0; x < world.width; x++) setCell(world, x, y, rockCell(3));
    setCell(world, 10, 50, CELL.soil);
    // The rig falls through both open cells, past the soil at the side.
    for (const y of [51, 52]) setCell(world, 10, y, CELL.empty);
    for (const x of [11, 12]) setCell(world, x, 51, CELL.soil);
    for (const y of [52, 53]) setCell(world, 12, y, CELL.soil);
    openRoute(world);
    expect(getCell(world, 10, 53)).toBe(CELL.soil);
  });

  it('keeps the cell code of every rock, because saves store it', () => {
    expect(ROCKS.map((_, i) => rockCell(i))).toEqual([2, 7, 8, 9]);
  });

  it('puts ground that cannot be dug under every building', () => {
    const world = generateWorld(9);
    for (const b of BUILDINGS) {
      for (let x = b.x; x < b.x + b.width; x++) expect(getCell(world, x, 0)).toBe(CELL.foundation);
    }
  });
});
