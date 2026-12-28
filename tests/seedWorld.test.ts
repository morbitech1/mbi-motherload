import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { createGame } from '../src/sim/state';
import { generateWorld } from '../src/sim/world';

/** The same sum as the one that a test save carries. */
const sumOf = (cells: Uint8Array): number => cells.reduce((sum, cell) => (Math.imul(sum, 31) + cell) | 0, 0);

/** Taken from the game as it was before the Listener. */
const WORLDS = [[1, -658939966], [7, -1815378043], [2026, -404874911], [20260, -1587129579], [987_654_321, 1325067352]] as const;

/**
 * A test save holds only what differs from the world of its seed, so it no longer opens once that changes. If a
 * change to the world is meant, all test saves that people have are lost. Think twice before you change a number here.
 */
describe('the world of a seed', () => {
  it.each(WORLDS)('is the same as ever, for seed %i', (seed, sum) => {
    expect(sumOf(generateWorld(seed).cells)).toBe(sum);
  });

  it.each(WORLDS)('is the world of a run with the Keeper or the Choir, for seed %i', (seed, sum) => {
    for (const [bossNumber, bossKinds] of [[0, 3], [1, 3], [3, 3], [4, 3], [0, 2], [1, 2], [2, 2], [5, 2]] as const) {
      expect(sumOf(createGame(seed, undefined, bossNumber, bossKinds).world.cells), `boss ${bossNumber} of ${bossKinds}`).toBe(sum);
    }
  });

  it.each(WORLDS)('differs only in the chamber in a run with the Listener, for seed %i', (seed) => {
    const above = WORLD.soilRows * WORLD.width;
    const { cells } = createGame(seed, undefined, 2, 3).world;
    const plain = generateWorld(seed).cells;
    expect(cells.slice(0, above)).toEqual(plain.slice(0, above));
    expect(cells.slice(above)).not.toEqual(plain.slice(above));
  });
});
