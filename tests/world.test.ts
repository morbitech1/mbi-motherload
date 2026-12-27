import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../src/data/buildings';
import { ORES, RELICS } from '../src/data/ores';
import { CELL, oreCell, relicCell, tileOf } from '../src/sim/tiles';
import { generateWorld, getCell } from '../src/sim/world';

const SEEDS = [1, 42, 777, 123456];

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

  it.each(SEEDS)('can be dug from the surface to the chamber without charges (seed %i)', (seed) => {
    const world = generateWorld(seed);
    const passable = (x: number, y: number): boolean =>
      !['boulder', 'foundation', 'bedrock'].includes(tileOf(getCell(world, x, y)).kind);
    let open = new Set<number>();
    for (let x = 0; x < world.width; x++) if (passable(x, 0)) open.add(x);
    for (let y = 1; y < world.soilRows; y++) {
      const next = new Set<number>();
      for (const start of open) {
        if (!passable(start, y)) continue;
        for (let x = start; passable(x, y); x++) next.add(x);
        for (let x = start; passable(x, y); x--) next.add(x);
      }
      open = next;
      expect(open.size, `row ${y}`).toBeGreaterThan(0);
    }
  });

  it('puts ground that cannot be dug under every building', () => {
    const world = generateWorld(9);
    for (const b of BUILDINGS) {
      for (let x = b.x; x < b.x + b.width; x++) expect(getCell(world, x, 0)).toBe(CELL.foundation);
    }
  });
});
