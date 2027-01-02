import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { rideHome } from '../src/sim/rig';
import { respawn } from '../src/sim/departure';
import { step, useItem } from '../src/sim/game';
import { buildOutpost, travel } from '../src/sim/outposts';
import { loadGame, saveGame, serialize } from '../src/sim/save';
import { damageRig, maxHull, NO_INPUT, wreck, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, layFoundations, setCell } from '../src/sim/world';
import { bossAt, comeHome, DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';

/** A run in town with a past. Every load lays the foundations, so without them a loaded world would differ. */
function inTown(seed = 1, bossNumber = 0): Game {
  const g = plainGame(seed, bossNumber);
  layFoundations(g.world);
  g.radioLog.push('start');
  Object.assign(g, { cash: 900, echoes: 3, deepestRow: 12 });
  run(g, 0.5);
  expect(g.departure).toBeNull();
  return g;
}

/** A column in town without a building or the pad, so that the rig can dig there. */
const OPEN = 2;

/** Everything a save holds, but for what a loss does not undo. */
function contents(g: Game): Record<string, unknown> {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  for (const key of ['departure', 'playTime', 'radioLog']) delete data[key];
  return data;
}

const reload = (g: Game): Game => {
  const store = makeStore();
  saveGame(store, g);
  const result = loadGame(store);
  if (result.kind !== 'loaded') throw new Error(`save is ${result.kind}`);
  return result.game;
};

describe('the point that a lost rig goes back to', () => {
  it('is the moment in which the rig leaves the ground of the town', () => {
    const g = inTown();
    run(g, 1, { right: true });
    expect(g.departure).toBeNull();
    run(g, 0.3, { up: true });
    const { departure } = g;
    expect(departure).not.toBeNull();
    run(g, 0.3, { up: true });
    expect(g.departure).toBe(departure);
    until(g, () => g.rig.grounded);
    expect(g.departure).toBeNull();
  });

  it('is also there from the first step of a dig in town', () => {
    const g = inTown();
    g.rig.x = OPEN + 0.5;
    until(g, () => g.rig.action.kind !== 'free', { down: true });
    expect(g.departure).not.toBeNull();
    until(g, () => g.stats.tilesDug === 1, { down: true });
    wreck(g, 'scuttle');
    const back = respawn(g);
    expect(getCell(back.world, OPEN, 0)).toBe(CELL.soil);
    expect(back.stats.tilesDug).toBe(0);
  });

  it('stays the same for a whole trip, and the next trip has its own', () => {
    const g = inTown();
    g.rig.x = OPEN + 0.5;
    until(g, () => g.stats.tilesDug === 2, { down: true });
    const first = g.departure;
    g.cash = 5;
    until(g, () => g.stats.tilesDug === 3, { down: true });
    expect(g.departure).toBe(first);
    comeHome(g);
    expect(g.departure).toBeNull();
    run(g, 0.3, { up: true });
    expect(respawn(g)).toMatchObject({ cash: 5, stats: { tilesDug: 3 } });
  });
});

describe('a rig that lands in town and starts to dig in the same step', () => {
  /** Digs on one trip, and comes down on other open ground with the key held. */
  function landDigging(): Game {
    const g = inTown();
    g.rig.x = OPEN + 0.5;
    until(g, () => g.stats.tilesDug === 2, { down: true });
    g.trip.tiles = 30; // Enough for the first job of the drill.
    Object.assign(g, { cash: 1_500, echoes: 7 });
    Object.assign(g.rig, { x: OPEN + 1.5, y: -2, vx: 0, vy: 0, grounded: false, action: { kind: 'free' } });
    until(g, () => g.rig.grounded, { down: true });
    expect([g.rig.action.kind, g.trip.away, g.gear.drill.ready]).toEqual(['digging', false, true]);
    return g;
  }

  it('has come home, so a loss on the next trip undoes only that one', () => {
    const g = landDigging();
    until(g, () => g.stats.tilesDug === 4, { down: true });
    Object.assign(g, { cash: 9_999, echoes: 20 });
    wreck(g, 'gas');
    const back = respawn(g);
    expect(back).toMatchObject({ cash: 1_500, echoes: 7, stats: { tilesDug: 2 }, gear: { drill: { ready: true } } });
    expect([getCell(back.world, OPEN, 1), getCell(back.world, OPEN + 1, 0)]).toEqual([CELL.empty, CELL.soil]);
  });

  it('has come home also if the page closes right then', () => {
    const g = reload(landDigging());
    until(g, () => g.stats.tilesDug === 3, { down: true });
    wreck(g, 'gas');
    expect(respawn(g)).toMatchObject({ cash: 1_500, echoes: 7, stats: { tilesDug: 2 }, gear: { drill: { ready: true } } });
  });
});

describe.each<[string, () => Game]>([
  ['in a run from before augments', () => inTown(1, bossAt('choir'))], // The win over the Keeper brought the slam.
  ...[3, 5, 6].map((tier): [string, () => Game] => [`with Dead weight at tier ${tier}`, () => withAugment(inTown(), 'slam', tier)]),
])('a rig that slams into the ground of the town %s', (_, start) => {
  /** Digs on one trip, and presses Down in a fall over the town. */
  function slamAt(x: number, from: number): Game {
    const g = start();
    g.rig.hull = maxHull(g);
    g.rig.x = OPEN + 0.5;
    until(g, () => g.stats.tilesDug === 2, { down: true });
    g.trip.tiles = 30; // Enough for the first job of the drill.
    Object.assign(g, { cash: 1_500, echoes: 7 });
    Object.assign(g.rig, { x, y: -from, vx: 0, vy: 0, fallFrom: -from, grounded: false, action: { kind: 'free' } });
    run(g, 0.1);
    return g;
  }

  it('has come home, although it never stands there', () => {
    const g = slamAt(OPEN + 1.5, 6);
    let hasStood = false;
    until(g, () => { hasStood ||= g.rig.grounded && g.rig.y < 0; return g.rig.y > 0.5; }, { down: true });
    expect([hasStood, getCell(g.world, OPEN + 1, 0), g.gear.drill.ready]).toEqual([false, CELL.empty, true]);
    Object.assign(g, { cash: 9_999, echoes: 20 });
    wreck(g, 'gas');
    const back = respawn(g);
    expect(back).toMatchObject({ cash: 1_500, echoes: 7, stats: { tilesDug: 2 }, trip: { away: false, tiles: 30 }, gear: { drill: { ready: true } } });
    expect([getCell(back.world, OPEN, 1), getCell(back.world, OPEN + 1, 0)]).toEqual([CELL.empty, CELL.soil]);
  });

  it('has not if it breaks there, as in any other bad landing', () => {
    const g = slamAt(WORLD.spawnX, 15); // The landing pad holds.
    g.rig.hull = 1;
    until(g, () => g.status.kind === 'wrecked', { down: true });
    expect(g.rig.y).toBeLessThan(0);
    // So the board does not call the job done either, just before the loss undoes it.
    expect([g.trip.away, g.gear.drill.ready]).toEqual([true, false]);
    expect(respawn(g)).toMatchObject({ cash: 900, echoes: 3, stats: { tilesDug: 0 }, gear: { drill: { ready: false } } });
  });
});

describe('a lost rig', () => {
  it('is back on the landing pad, whole enough to drive, and nothing of the trip is left', () => {
    const g = inTown();
    g.items.jerrycan = 2;
    g.rig.fuel = 7;
    g.rig.hull = 15;
    run(g, DT);
    g.rig.fuel = 7;
    const before = contents(g);
    g.rig.x = OPEN + 0.5;
    until(g, () => g.stats.tilesDug === 4, { down: true });
    setCell(g.world, 3, 3, CELL.empty);
    Object.assign(g, { echoes: 9, cash: 4_000, deepestRow: 77 });
    g.cargo[0] = 5;
    g.relics[0] = 1;
    expect(useItem(g, 'jerrycan')).toBe(true);
    damageRig(g, 1_000, 'gas');
    expect(g.status).toEqual({ kind: 'wrecked', cause: 'gas' });
    const back = respawn(g);
    expect(back.status).toEqual({ kind: 'active' });
    expect(back.rig.fuel).toBeCloseTo(7, 1); // The step in which the rig left has used some.
    back.rig.fuel = 7;
    expect(contents(back)).toEqual(before);
    expect(back.rig).toMatchObject({ x: WORLD.spawnX, y: -RIG.halfHeight, grounded: true, hull: 15 });
    run(back, 2);
    expect([back.status.kind, back.departure]).toEqual(['active', null]);
  });

  it('keeps all that the driver brought home, sold, and bought before that trip', () => {
    const g = inTown();
    g.rig.x = OPEN + 0.5;
    until(g, () => g.stats.tilesDug === 3, { down: true });
    g.cargo[0] = 4;
    comeHome(g);
    Object.assign(g, { cash: 1_234, echoes: 5 });
    g.upgrades.drill = 2;
    run(g, 0.3, { up: true });
    wreck(g, 'fall');
    const back = respawn(g);
    expect(back).toMatchObject({ cash: 1_234, echoes: 5, upgrades: { drill: 2 }, stats: { tilesDug: 3 } });
    expect(back.cargo[0]).toBe(4);
    expect(getCell(back.world, OPEN, 1)).toBe(CELL.empty);
  });

  it('goes back also if it breaks on the ground of the town', () => {
    const g = inTown();
    Object.assign(g.rig, { y: -20, grounded: false });
    run(g, DT);
    Object.assign(g, { echoes: 8 });
    g.rig.hull = 1;
    g.rig.vy = 30;
    until(g, () => g.status.kind === 'wrecked');
    expect(g.rig.y).toBeLessThan(0);
    expect(respawn(g)).toMatchObject({ echoes: 3, rig: { hull: 20 }, status: { kind: 'active' } });
  });

  it('undoes what the trip did for the jobs, and the jobs stay taken', () => {
    const g = inTown();
    g.jobs.splice(0, 3, { kind: 'survey', markers: [{ x: 10, row: 20, reached: false }, { x: 1, row: 9, reached: true }], pay: 70, accepted: true });
    g.gear.drill.count = 4;
    run(g, 0.3, { up: true });
    putInCell(g, 10, 20);
    until(g, () => g.jobs.some((job) => job.kind === 'survey' && job.markers.every(({ reached }) => reached)));
    Object.assign(g.gear.drill, { count: 25, ready: true });
    wreck(g, 'magma');
    const back = respawn(g);
    expect(back.jobs).toEqual([{ kind: 'survey', markers: [{ x: 10, row: 20, reached: false }, { x: 1, row: 9, reached: true }], pay: 70, accepted: true }]);
    expect(back.gear.drill).toMatchObject({ count: 4, ready: false });
  });

  it('forgets what it saw on the trip, or a job for the lamp would be done already', () => {
    const g = inTown();
    run(g, 0.3, { up: true });
    const before = g.departure?.seen.slice();
    putInCell(g, 10, 60);
    run(g, 0.5);
    expect(g.seen[60 * WORLD.width + 10]).toBe(1);
    wreck(g, 'fuel');
    expect(respawn(g).seen).toEqual(before);
  });

  it('takes the outpost of that trip down and gives the kit back, and leaves an older one', () => {
    const g = inTown();
    g.items.outpost = 1;
    putInCell(g, 30, 50);
    buildOutpost(g);
    comeHome(g);
    run(g, 0.3, { up: true });
    putInCell(g, 10, 40);
    run(g, 0.1);
    expect(useItem(g, 'outpost')).toBe(true);
    expect(g.outposts).toHaveLength(2);
    wreck(g, 'gas');
    const back = respawn(g);
    expect(back.outposts).toEqual([{ x: 30, row: 50 }]);
    expect(back.items.outpost).toBe(1);
    expect(getCell(back.world, 10, 41)).toBe(CELL.soil);
  });

  it('that rode down to an outpost is back in town, with the numbers of the trip before', () => {
    const g = inTown();
    putInCell(g, 30, 50);
    buildOutpost(g);
    run(g, DT);
    g.trip.tiles = 9; // The job board says how many tiles the last trip had.
    rideHome(g);
    until(g, () => g.departure === null);
    const before = contents(g);
    expect(g.trip).toMatchObject({ away: false, tiles: 9 });
    const [outpost] = g.outposts;
    expect(outpost && travel(g, outpost)).toBe(true);
    run(g, 0.5);
    g.echoes = 50;
    wreck(g, 'gas');
    const back = respawn(g);
    expect(back).toMatchObject({ echoes: 3, outposts: [{ x: 30, row: 50 }], rig: { x: WORLD.spawnX, grounded: true }, trip: { tiles: 9 } });
    expect(contents(back)).toEqual(before);
  });

  it('leaves the boss asleep and whole again', () => {
    const g = inTown(1, bossAt('keeper'));
    run(g, 0.3, { up: true });
    Object.assign(g.boss, { mode: 'fighting', hp: 3 });
    wreck(g, 'keeper');
    const back = respawn(g);
    expect(back.boss.mode).toBe('asleep');
    expect(back.boss).toEqual(inTown(1, bossAt('keeper')).boss);
  });

  it('keeps the clock and what the radio said, but a message with a bonus comes and pays again', () => {
    const g = inTown();
    run(g, 0.3, { up: true });
    putInCell(g, 10, 25);
    run(g, 0.2);
    g.radioLog.push('d45');
    expect(g.radioLog).toContain('d20');
    expect(g.cash).toBe(900 + 250);
    wreck(g, 'fall');
    const back = respawn(g);
    expect(back.playTime).toBe(g.playTime);
    expect(back.cash).toBe(900);
    expect(back.radioLog).toContain('d45');
    expect(back.radioLog).not.toContain('d20');
    putInCell(back, 10, 25);
    run(back, 0.2);
    expect(back.cash).toBe(900 + 250);
  });

  it('can be lost again on the next trip', () => {
    let g = inTown();
    for (let i = 0; i < 3; i++) {
      g.rig.x = OPEN + 0.5;
      until(g, () => g.stats.tilesDug === 2, { down: true });
      g.echoes += 4;
      wreck(g, 'fall');
      g = respawn(g);
      expect(g).toMatchObject({ echoes: 3, stats: { tilesDug: 0 } });
      run(g, 0.1);
    }
  });
});

describe('a save from the middle of a trip', () => {
  function onTrip(): Game {
    const g = inTown();
    g.rig.x = OPEN + 0.5;
    until(g, () => g.stats.tilesDug === 3, { down: true });
    Object.assign(g, { echoes: 9, cash: 2 });
    return g;
  }
  /** The save, as its data. */
  const dataOf = (g: Game): Record<string, unknown> => JSON.parse(serialize(g));
  function load(data: object): Game {
    const store = makeStore();
    const plain = makeStore();
    saveGame(plain, plainGame());
    const [key] = [...plain.data.keys()];
    if (key === undefined) throw new Error('nothing was saved');
    store.setItem(key, JSON.stringify(data));
    const result = loadGame(store);
    if (result.kind !== 'loaded') throw new Error(`save is ${result.kind}`);
    return result.game;
  }

  it('knows how it was when the rig left, also after many loads', () => {
    const g = onTrip();
    const back = contents(respawn(g));
    let loaded = g;
    for (let i = 0; i < 3; i++) loaded = reload(loaded);
    expect(loaded.departure).toEqual(g.departure);
    wreck(loaded, 'gas');
    expect(contents(respawn(loaded))).toEqual(back);
  });

  it('needs little more room for it than for the run alone', () => {
    const g = onTrip();
    const { departure, ...alone } = dataOf(g);
    expect(departure).toBeDefined();
    expect(JSON.stringify(dataOf(g)).length - JSON.stringify(alone).length).toBeLessThan(20_000);
  });

  it('from before the game kept that goes back to where it was loaded, but in town', () => {
    const { departure: _, ...old } = dataOf(onTrip());
    const g = load(old);
    expect(g.departure).toBeNull();
    step(g, NO_INPUT, DT);
    g.echoes = 40;
    setCell(g.world, 3, 3, CELL.empty);
    wreck(g, 'fuel');
    const back = respawn(g);
    expect(back).toMatchObject({ echoes: 9, cash: 2, stats: { tilesDug: 3 }, rig: { x: WORLD.spawnX, grounded: true } });
    expect(getCell(back.world, 3, 3)).toBe(CELL.soil);
  });

  const run_ = (data: Record<string, unknown>): Record<string, unknown> => data['departure'] as Record<string, unknown>;
  it.each<[string, (data: Record<string, unknown>) => void]>([
    ['is no object', (data) => { data['departure'] = 7; }],
    ['names a cell outside the world', (data) => { run_(data)['changed'] = [-1, 0]; }],
    ['names a cell without what was there', (data) => { run_(data)['changed'] = [5]; }],
    ['names a kind of cell that is not there', (data) => { run_(data)['changed'] = [5, 251]; }],
    ['lost its map', (data) => { run_(data)['seen'] = 'no map'; }],
    ['lost its run', (data) => { delete run_(data)['run']; }],
    ['has a run that nobody can read', (data) => { run_(data)['run'] = { version: 999 }; }],
  ])('still opens if that part of it %s, and a lost rig goes on with what there is', (_, damage) => {
    const data = dataOf(onTrip());
    damage(data);
    const g = load(data);
    expect(g).toMatchObject({ echoes: 9, stats: { tilesDug: 3 }, status: { kind: 'active' } });
    step(g, NO_INPUT, DT);
    wreck(g, 'fall');
    expect(respawn(g)).toMatchObject({ echoes: 9, status: { kind: 'active' }, rig: { x: WORLD.spawnX, grounded: true } });
  });
});
