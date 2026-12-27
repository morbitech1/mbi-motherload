import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { PARTS } from '../src/data/parts';
import { travel } from '../src/sim/outposts';
import { loadGame, serialize } from '../src/sim/save';
import { inChamber, lampReach, sightAt, type Sight } from '../src/sim/sight';
import { createGame, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { plainGame, putInCell, run } from './helpers';

/** The columns of a row that are in this state. */
const columns = (g: Game, y: number, state: Sight): number[] =>
  Array.from({ length: WORLD.width }, (_, x) => x).filter((x) => sightAt(g, x, y) === state);

/** Puts the rig in a cell and lets it look around. */
function lookFrom(g: Game, x: number, y: number): void {
  putInCell(g, x, y);
  run(g, 0.02);
}

/** Saves a game, changes the text the way an older or a damaged save has it, and loads it. */
function reload(g: Game, change: (data: Record<string, unknown>) => void = () => {}): ReturnType<typeof loadGame> {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  change(data);
  return loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
}
function reloaded(...args: Parameters<typeof reload>): Game {
  const result = reload(...args);
  if (result.kind !== 'loaded') throw new Error(`expected a loaded game, got ${result.kind}`);
  return result.game;
}

describe('the lamp', () => {
  it.each(PARTS.lamp.tiers.map((tier, i) => [tier.name, i, tier.value] as const))('lights as many tiles to each side as the Works says: %s', (_, tier, tiles) => {
    const g = plainGame();
    g.upgrades.lamp = tier;
    lookFrom(g, 20, 60);
    const lit = columns(g, 60, 'lit');
    expect([lit[0], lit.at(-1), lit.length]).toEqual([Math.max(0, 20 - tiles), Math.min(39, 20 + tiles), Math.min(40, 2 * tiles + 1)]);
  });

  it('starts at 6.5 tiles up and down, and grows to 10', () => {
    const g = plainGame();
    const heights = PARTS.lamp.tiers.map((_, tier) => { g.upgrades.lamp = tier; return lampReach(g).upDown; });
    expect(heights[0]).toBe(6.5);
    expect(heights.at(-1)).toBe(10);
    expect(heights.every((h, i) => i === 0 || h > (heights[i - 1] ?? 0))).toBe(true);
    g.upgrades.lamp = 0;
    lookFrom(g, 20, 60);
    const lit = Array.from({ length: 40 }, (_, i) => 40 + i).filter((y) => sightAt(g, 20, y) === 'lit');
    expect([lit[0], lit.at(-1)]).toEqual([54, 66]);
  });

  it('lights an ellipse, so the corners stay dark', () => {
    const g = plainGame();
    lookFrom(g, 20, 60);
    expect(sightAt(g, 14, 60)).toBe('lit');
    expect(sightAt(g, 14, 55)).toBe('unseen');
    expect(sightAt(g, 26, 65)).toBe('unseen');
  });

  it('goes with the rig, on both sides of the map', () => {
    const g = plainGame();
    for (const x of [0, 39]) {
      lookFrom(g, x, 60);
      expect(sightAt(g, x, 60)).toBe('lit');
      expect(columns(g, 60, 'lit')).toHaveLength(7);
    }
  });
});

describe('the ground in the dark', () => {
  it('has the ground under the town lit before the first step, for the title screen', () => {
    const g = createGame(1);
    expect(sightAt(g, 20, 3)).toBe('lit');
    expect(g.seen[3 * WORLD.width + 20]).toBe(1);
  });

  it('is unseen at first, except for what the lamp shows from town and the first two rows', () => {
    const g = createGame(3);
    expect(columns(g, 0, 'lit')).toHaveLength(WORLD.width);
    expect(columns(g, 1, 'lit')).toHaveLength(WORLD.width);
    expect(columns(g, 2, 'unseen').length).toBeGreaterThan(20);
    expect(sightAt(g, 19, 2)).toBe('lit');
    expect(columns(g, 10, 'unseen')).toHaveLength(WORLD.width);
    expect(columns(g, -5, 'lit')).toHaveLength(WORLD.width);
  });

  it('is remembered once the lamp has been there, and lit again when it comes back', () => {
    const g = plainGame();
    lookFrom(g, 10, 60);
    lookFrom(g, 30, 60);
    expect(columns(g, 60, 'remembered')).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(columns(g, 60, 'unseen')).toEqual([0, 1, 2, 3, 17, 18, 19, 20, 21, 22, 23, 37, 38, 39]);
    lookFrom(g, 10, 60);
    expect(sightAt(g, 10, 60)).toBe('lit');
  });

  it('remembers exactly what was lit', () => {
    const g = plainGame();
    for (const [x, y, tier] of [[20, 60, 0], [3, 100, 3], [37, 200, 5], [20, 300, 4]] as const) {
      g.seen.fill(0);
      g.upgrades.lamp = tier;
      lookFrom(g, x, y);
      for (let row = 2; row < 520; row++) for (let col = 0; col < WORLD.width; col++) {
        expect(g.seen[row * WORLD.width + col] === 1, `${col}, ${row}`).toBe(sightAt(g, col, row) === 'lit');
      }
    }
  });

  it('is seen on the way while the rig falls, digs, and flies', () => {
    const g = plainGame();
    for (let y = 20; y < 60; y++) setCell(g.world, 20, y, CELL.empty);
    g.rig.hull = 1_000;
    Object.assign(g.rig, { x: 20.5, y: 20.5, grounded: false });
    run(g, 6);
    expect(g.rig.y).toBeGreaterThan(59);
    for (let y = 20; y < 60; y++) expect(sightAt(g, 16, y), `row ${y}`).not.toBe('unseen');
  });

  it('is always lit around an outpost', () => {
    const g = plainGame();
    g.outposts.push({ x: 10, row: 60 });
    expect(columns(g, 60, 'lit')).toEqual([7, 8, 9, 10, 11, 12, 13]);
    expect([56, 57, 63, 64].map((y) => sightAt(g, 10, y))).toEqual(['unseen', 'lit', 'lit', 'unseen']);
  });

  it('is lit where the rig arrives when it travels', () => {
    const g = plainGame();
    putInCell(g, 10, 60);
    g.outposts.push({ x: 10, row: 60 });
    setCell(g.world, 10, 61, CELL.foundation);
    Object.assign(g.rig, { x: WORLD.spawnX, y: -RIG.halfHeight, grounded: true });
    expect(travel(g, { x: 10, row: 60 })).toBe(false);
    const [outpost] = g.outposts;
    if (!outpost) throw new Error('no outpost');
    expect(travel(g, outpost)).toBe(true);
    run(g, 0.02);
    expect(sightAt(g, 4, 60)).toBe('lit');
  });
});

describe('the chamber', () => {
  const corners = [[0, 520], [39, 520], [0, 533], [39, 533]] as const;
  const corner = (g: Game): Sight[] => corners.map(([x, y]) => sightAt(g, x, y));

  it('is lit as a whole while the rig is in it, and remembered after that', () => {
    const g = plainGame();
    g.rig.hull = 1_000;
    lookFrom(g, 20, 519);
    expect(inChamber(g)).toBe(false);
    expect(corner(g)).toEqual(['unseen', 'unseen', 'unseen', 'unseen']);
    Object.assign(g.rig, { x: 20.5, y: 520.1 });
    run(g, 0.02);
    expect(inChamber(g)).toBe(true);
    expect(corner(g)).toEqual(['lit', 'lit', 'lit', 'lit']);
    expect(sightAt(g, 0, 519)).toBe('unseen');
    lookFrom(g, 20, 480);
    expect(corner(g)).toEqual(['remembered', 'remembered', 'remembered', 'remembered']);
  });
});

describe('the memory in a save', () => {
  it('comes back as it was, together with the lamp', () => {
    const g = plainGame();
    g.upgrades.lamp = 1;
    lookFrom(g, 10, 60);
    lookFrom(g, 33, 97);
    const copy = reloaded(g);
    expect(copy.upgrades.lamp).toBe(1);
    expect(copy.seen).toEqual(g.seen);
  });

  it('takes one bit for each cell', () => {
    const size = (g: Game): number => JSON.parse(serialize(g)).seen.length;
    expect(size(createGame(1))).toBe(Math.ceil(WORLD.width * 534 / 8 / 3) * 4);
  });

  it('starts an older save with the third lamp and everything down to 6 rows below its deepest row', () => {
    const g = createGame(1);
    g.deepestRow = 100;
    const copy = reloaded(g, (data) => {
      delete data['seen'];
      data['upgrades'] = { drill: 1, hull: 1, engine: 1, tank: 1, cooling: 0, bay: 2 };
    });
    expect(copy.upgrades).toEqual({ drill: 1, hull: 1, engine: 1, tank: 1, cooling: 0, bay: 2, lamp: 2 });
    expect(columns(copy, 106, 'remembered')).toHaveLength(WORLD.width);
    expect(columns(copy, 107, 'unseen')).toHaveLength(WORLD.width);
  });

  it('opens an older save that has been in the chamber', () => {
    const g = createGame(1);
    g.deepestRow = 534;
    expect(columns(reloaded(g, (data) => { delete data['seen']; }), 533, 'remembered')).toHaveLength(WORLD.width);
  });

  it.each([['a number', 5], ['nothing', null], ['too short', 'AAAA'], ['no base64', '%']])('opens a save whose memory is %s like an older one, and keeps the run', (_, seen) => {
    const g = createGame(1);
    Object.assign(g, { cash: 700, deepestRow: 100 });
    putInCell(g, 10, 60);
    const copy = reloaded(g, (data) => { data['seen'] = seen; });
    expect(copy.seen).toEqual(reloaded(g, (data) => { delete data['seen']; }).seen);
    expect(columns(copy, 106, 'remembered')).toHaveLength(WORLD.width);
    expect(columns(copy, 107, 'unseen')).toHaveLength(WORLD.width);
    expect(copy).toMatchObject({ cash: 700, rig: { x: g.rig.x, y: g.rig.y } });
  });

  it('keeps the lamp of a save within the tiers there are', () => {
    const g = createGame(1);
    g.upgrades.lamp = 99;
    expect(reloaded(g).upgrades.lamp).toBe(5);
  });
});
