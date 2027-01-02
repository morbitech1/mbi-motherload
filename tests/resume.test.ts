import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ITEM_IDS } from '../src/data/items';
import { BOARD, FIELD_KINDS, type JobId } from '../src/data/jobs';
import { ORES } from '../src/data/ores';
import { PART_IDS, type PartId } from '../src/data/parts';
import { step, tremor, useItem } from '../src/sim/game';
import { acceptJob, collectJob, dropJob, refreshBoard } from '../src/sim/board';
import { jobProgress } from '../src/sim/jobs';
import { buildOutpost } from '../src/sim/outposts';
import { isInGround } from '../src/sim/rig';
import { loadGame, saveGame, serialize } from '../src/sim/save';
import { createGame, maxFuel, maxHull, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL, oreCell, tileOf } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bytesToBase64, makeRng } from '../src/util';
import { deliveryJob, DT, galleryJob, gearJob, keeperOf, oldWin, plainGame, putInCell, run, setJobs, surveyJob } from './helpers';

/** Loads a game from the text of a save, after an edit that a test may want. */
function reload(g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  edit(data);
  const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`save did not load: ${JSON.stringify(loaded)}`);
  return loaded.game;
}

/** Everything a save holds. The rig finds out anew at every step whether it flies or drives. */
function contents(g: Game): unknown {
  const data = JSON.parse(serialize(g));
  Object.assign(data.rig, { thrusting: null, driving: null });
  return data;
}

function equipped(seed: number, bossNumber = 0): Game {
  const g = createGame(seed, undefined, bossNumber);
  Object.assign(g.upgrades, { drill: 4, hull: 5, engine: 3, tank: 5, cooling: 2, bay: 3 });
  g.rig.fuel = maxFuel(g);
  g.rig.hull = maxHull(g);
  for (const id of ITEM_IDS) g.items[id] = 10;
  g.items.outpost = 1;
  return g;
}

/** Takes three long jobs that lie around the rig, so that almost every dig counts for one of them. */
function takeJobsNear(g: Game): void {
  const x = Math.floor(g.rig.x);
  const row = Math.max(0, Math.floor(g.rig.y));
  const near = ORES.map(() => 0);
  for (let y = row; y < row + 8; y++) for (let dx = -6; dx <= 6; dx++) {
    const tile = tileOf(getCell(g.world, x + dx, y));
    if (tile.kind === 'ore') near[tile.index] = (near[tile.index] ?? 0) + 1;
  }
  const [ore = 0, other = 1] = [...near.keys()].sort((a, b) => (near[b] ?? 0) - (near[a] ?? 0));
  const offers = ['drill', 'bay', 'lamp'] as const;
  setJobs(g,
    deliveryJob({ ore, units: 20, second: { ore: other, units: 20 }, place: { fromRow: row + 1, side: x < 20 ? 'left' : null } }),
    surveyJob([0, 2, 4, 6].map((d) => [x + d - 3, row + d])), galleryJob(row, { tiles: 30, width: 25 }),
    ...offers.map((part) => gearJob(part, { accepted: false })));
}

/** Takes three jobs for the equipment of this tier. */
function takeGearJobs(g: Game, tier: number, parts: readonly PartId[]): Game {
  g.jobTier = tier;
  setJobs(g, ...parts.map((part) => gearJob(part)), deliveryJob({ accepted: false }), surveyJob([[5, 9]], { accepted: false }), galleryJob(9, { accepted: false }));
  return g;
}

/** What is on the board next to the three jobs that `takeJobsNear` takes. */
const OFFERS = Array.from({ length: BOARD.offers - BOARD.most }, () => ({ kind: 'gear', count: 0, accepted: false }));

const JOBS: readonly JobId[] = [...FIELD_KINDS, ...PART_IDS];

/** Starts for random play, each with something else going on. */
const SCENES: readonly [name: string, make: (seed: number) => Game][] = [
  ['from town', createGame],
  ['in rock, with charges', (seed) => { const g = equipped(seed); putInCell(g, 12, 90); return g; }],
  ['among magma and gas', (seed) => { const g = equipped(seed); putInCell(g, 25, 420); g.deepestRow = 420; return g; }],
  ['with three jobs near town', (seed) => { const g = equipped(seed); g.rig.x = 16.5; takeJobsNear(g); return g; }],
  ['with three jobs further down', (seed) => { const g = equipped(seed); putInCell(g, 12, 90); g.deepestRow = 110; takeJobsNear(g); return g; }],
  ['with equipment jobs near town', (seed) => { const g = equipped(seed); g.rig.x = 16.5; return takeGearJobs(g, 1, ['drill', 'engine', 'lamp']); }],
  ['with equipment jobs further down', (seed) => { const g = equipped(seed); putInCell(g, 25, 420); g.deepestRow = 420; return takeGearJobs(g, 5, ['drill', 'tank', 'bay']); }],
  ['with a tremor about to come', (seed) => { const g = equipped(seed); putInCell(g, 20, 150); g.deepestRow = 300; g.tremorIn = 5; return g; }],
  ['with the Keeper', (seed) => { const g = equipped(seed); Object.assign(g.rig, { x: 14, y: WORLD.soilRows + 5 }); g.deepestRow = WORLD.soilRows; return g; }],
  ['with the Choir', (seed) => { const g = equipped(seed, 1); Object.assign(g.rig, { x: 14, y: WORLD.soilRows + 5 }); g.deepestRow = WORLD.soilRows; return g; }],
];

describe('a reload at any moment', () => {
  it.each(SCENES)('changes nothing about the rest of the run, %s', (name, make) => {
    const worked = new Set<string>();
    const counted = new Set<string>();
    for (let seed = 1; seed <= 3; seed++) {
      const dice = makeRng(seed * 7_919);
      const straight = make(seed);
      let reloaded = make(seed);
      let controls: Controls = NO_INPUT;
      let changeIn = 0;
      let reloadIn = 1;
      let reloads = 0;
      for (let i = 0; i < 12 / DT && straight.status.kind === 'active'; i++) {
        if (changeIn-- <= 0) {
          controls = { left: dice() < 0.3, right: dice() < 0.3, up: dice() < 0.35, down: dice() < 0.5 };
          changeIn = dice() * 90;
          const item = ITEM_IDS[Math.floor(dice() * 12)];
          // The two that go home would end the trip early.
          if (item && item !== 'recall' && item !== 'slingshot') for (const g of [straight, reloaded]) useItem(g, item);
        }
        // The page only lets a driver do that in town, but here it rolls the dice for the next one.
        const roll = Math.floor(dice() * 2_000);
        const id = JOBS[roll];
        if (id) for (const g of [straight, reloaded]) { refreshBoard(g); if (roll % 2) dropJob(g, id); acceptJob(g, id); }
        const done = JOBS[roll - 20];
        if (done) for (const g of [straight, reloaded]) collectJob(g, done);
        for (const g of [straight, reloaded]) step(g, controls, DT);
        for (const job of straight.jobs) if (job.accepted && jobProgress(straight, job).done > 0) (job.kind === 'gear' ? counted.add(job.part) : worked.add(job.kind));
        if (reloadIn-- > 0 || reloaded.status.kind !== 'active') continue;
        reloadIn = dice() * 120;
        reloads += 1;
        const before = contents(reloaded);
        reloaded = reload(reloaded);
        expect(contents(reloaded)).toEqual(before);
        // The world is encoded in parts, and only where it changed. That must give the same text.
        expect(JSON.parse(serialize(straight)).world).toBe(bytesToBase64(straight.world.cells));
      }
      expect(reloads).toBeGreaterThan(3);
      expect(reloaded.status, `seed ${seed}`).toEqual(straight.status);
      expect(contents(reloaded), `seed ${seed}`).toEqual(contents(straight));
      for (const key of ['jobs', 'jobTier', 'trip'] as const) expect(reloaded[key], `seed ${seed}`).toEqual(straight[key]);
    }
    if (name.includes('three jobs')) expect(worked).toEqual(new Set(FIELD_KINDS));
    if (name.includes('equipment jobs')) expect(counted.size).toBeGreaterThan(1);
  });

  /** Plays on from the same moment twice, once after a reload. */
  const bothWays = (g: Game, seconds: number, input: Partial<Controls> = {}): readonly [Game, Game] => {
    const copy = reload(g);
    run(g, seconds, input);
    run(copy, seconds, input);
    return [g, copy];
  };

  it('does not stop a fall', () => {
    const g = plainGame();
    Object.assign(g.rig, { x: 3, y: -1, vy: 13, grounded: false, hull: 5 });
    for (const after of bothWays(g, 1)) expect(after.status).toEqual({ kind: 'wrecked', cause: 'fall' });
  });

  it('does not stop a dig into gas', () => {
    const g = plainGame();
    putInCell(g, 10, 300);
    setCell(g.world, 10, 301, CELL.gas);
    run(g, 0.2, { down: true });
    expect(g.rig.action.kind).toBe('digging');
    for (const after of bothWays(g, 6)) expect(after.status).toEqual({ kind: 'wrecked', cause: 'gas' });
  });

  it('counts a dig for the jobs once, also when the reload comes in the middle of it', () => {
    const g = plainGame();
    putInCell(g, 10, 50);
    takeJobsNear(g);
    const [delivery] = g.jobs;
    if (delivery?.kind !== 'delivery') throw new Error('no delivery');
    setCell(g.world, 10, 51, oreCell(delivery.ore));
    run(g, 0.2, { down: true });
    expect(g.rig.action.kind).toBe('digging');
    for (const after of bothWays(g, 3)) {
      expect(after.jobs).toMatchObject([{ found: [1, 0] }, { kind: 'survey' }, { dug: 1, columns: [10] }, ...OFFERS]);
      expect(after.cargo[delivery.ore]).toBe(1);
    }
  });

  it('counts nothing for the jobs when the tank is too empty to start a dig near town', () => {
    const g = plainGame();
    putInCell(g, 10, 3);
    takeJobsNear(g);
    const [delivery] = g.jobs;
    if (delivery?.kind !== 'delivery') throw new Error('no delivery');
    setCell(g.world, 10, 4, oreCell(delivery.ore));
    g.rig.fuel = 0.05;
    for (const after of bothWays(g, 3, { down: true })) {
      expect(getCell(after.world, 10, 4)).toBe(oreCell(delivery.ore));
      expect(after.jobs).toMatchObject([{ found: [0, 0] }, { kind: 'survey' }, { dug: 0, columns: [] }, ...OFFERS]);
    }
    g.rig.fuel = 5;
    for (const after of bothWays(g, 1, { down: true })) expect(after.jobs).toMatchObject([{ found: [1, 0] }, { kind: 'survey' }, { columns: [10] }, ...OFFERS]);
  });

  it('adds no fuel to a tank that is almost empty', () => {
    const g = plainGame();
    putInCell(g, 10, 50);
    g.rig.fuel = 0.01;
    for (const after of bothWays(g, 0.5)) expect(after.status).toEqual({ kind: 'wrecked', cause: 'fuel' });
  });

  it('adds nothing to the last bit of hull', () => {
    const g = plainGame();
    g.rig.hull = 0.05;
    expect(reload(g).rig.hull).toBe(0.05);
  });

  it('keeps a charge burning', () => {
    const g = plainGame();
    putInCell(g, 10, 50);
    g.items.breach = 1;
    useItem(g, 'breach');
    run(g, 0.3);
    for (const after of bothWays(g, 1)) {
      expect(after.items.breach).toBe(0);
      expect(getCell(after.world, 12, 52)).toBe(CELL.empty);
    }
  });

  it('keeps a charge falling, and it goes off in the air at the same moment', () => {
    const g = plainGame();
    for (let y = 50; y < 90; y++) for (const x of [10, 11]) setCell(g.world, x, y, CELL.empty);
    Object.assign(g.rig, { x: 10.5, y: 50.5, grounded: false, hull: 1e6 });
    g.items.breach = 1;
    useItem(g, 'breach');
    run(g, 0.3);
    expect(g.charges[0]?.vy).toBeGreaterThan(3);
    const [, copy] = bothWays(g, 0.3);
    expect(copy.charges).toEqual(g.charges);
    expect(copy.charges[0]?.y).toBeGreaterThan(52);
    for (const after of bothWays(g, 0.15)) {
      expect(after.charges).toEqual([]);
      expect([getCell(after.world, 12, 55), getCell(after.world, 12, 56)]).toEqual([CELL.empty, CELL.soil]);
    }
  });

  it('knows from how high a charge was set, and an older save does not', () => {
    const g = plainGame();
    g.charges.push({ x: 9.5, y: 40, vy: 5, radius: 2, bossDamage: 140, maxRock: 3, fuse: 0.2, on: null, seenBelow: 38.5 });
    expect(reload(g).charges).toEqual(g.charges);
    const older = reload(g, (data) => { data['charges'] = [{ x: 9.5, y: 40, radius: 2, bossDamage: 140, maxRock: 3, fuse: 0.2 }]; });
    // The whole chamber is above this row.
    expect(older.charges[0]?.seenBelow).toBe(WORLD.soilRows + WORLD.chamberRows);
  });

  it('lets a charge fall that an older save left in the air', () => {
    const g = plainGame();
    for (let y = 50; y < 60; y++) setCell(g.world, 10, y, CELL.empty);
    Object.assign(g.rig, { x: 10.5, y: 50.5, grounded: false, hull: 1e6 });
    g.items.cap = 1;
    useItem(g, 'cap');
    const copy = reload(g, (data) => {
      for (const charge of data['charges'] as Record<string, unknown>[]) delete charge['vy'];
    });
    expect(copy.rig.y).toBe(50.5);
    expect(copy.charges[0]).toMatchObject({ y: 50.5, vy: 0 });
    run(copy, 3);
    expect([getCell(copy.world, 11, 54), getCell(copy.world, 10, 60)]).toEqual([CELL.empty, CELL.soil]);
  });

  it('lets a charge go off at once that had only the ground to wait for in an older save', () => {
    const copy = reload(plainGame(), (data) => { data['charges'] = [{ x: 10.5, y: 40.5, vy: 9, radius: 1, bossDamage: 50, maxRock: 1, fuse: 0, on: null, seenBelow: 30 }]; });
    for (let y = 35; y < 60; y++) setCell(copy.world, 10, y, CELL.empty);
    const [blast] = run(copy, 2 * DT).flatMap((e) => (e.kind === 'explosion' ? [e.y] : []));
    expect(blast).toBeCloseTo(40.5, 0);
    expect(copy.charges).toEqual([]);
  });

  it.each([['far above it', { x: 9, y: -1e9 }], ['beside it', { x: 90, y: 1 }], ['below it', { x: 9, y: 1e9 }], ['with an odd speed', { x: 9, y: -3, vy: -1e9 }], ['with an endless fuse', { x: 9, y: -3, fuse: 1e9 }]])('gets rid of a charge that a save puts outside the world, %s', (_, odd) => {
    const copy = reload(plainGame(), (data) => { data['charges'] = [{ vy: 0, radius: 1, bossDamage: 1, maxRock: 1, fuse: 1, ...odd }]; });
    expect(copy.charges).toHaveLength(1);
    expect(run(copy, 5).filter((e) => e.kind === 'explosion')).toHaveLength(1);
    expect(copy.charges).toEqual([]);
  });

  it('lets the rig dig on where a blast has emptied the cell under its drill', () => {
    const g = plainGame();
    putInCell(g, 10, 300);
    run(g, 0.2, { down: true });
    setCell(g.world, 10, 301, CELL.empty);
    expect(reload(g).rig.action).toEqual(g.rig.action);
  });

  it('keeps the damage dealt to the Keeper, and what it is about to do', () => {
    const g = equipped(1);
    Object.assign(g.rig, { x: 14, y: WORLD.soilRows + 5 });
    run(g, 0.1);
    keeperOf(g).hp = 400;
    keeperOf(g).attack = { kind: 'windup', next: 'shards', left: 0.1 };
    const [, copy] = bothWays(g, 0.5);
    expect(keeperOf(copy).hp).toBe(400);
    expect(keeperOf(copy).shards.length).toBeGreaterThan(4);
    expect(copy.boss).toEqual(g.boss);
  });

  it('goes on in a fight that was saved when the Keeper was the only boss', () => {
    const g = equipped(1);
    const k = keeperOf(g);
    Object.assign(g.rig, { x: k.x, y: WORLD.soilRows + 2 });
    run(g, 0.1);
    Object.assign(g.rig, { x: k.x, y: k.y - 4, vx: 0, vy: 0 });
    run(g, 1);
    g.items.cap = 1;
    expect(useItem(g, 'cap')).toBe(true);
    expect(g.rig.onBoss).toBe(true);
    const copy = reload(g, (data) => {
      const { rig, fight, charges } = data as { rig: Record<string, unknown>; fight: Record<string, unknown>; charges: Record<string, unknown>[] };
      rig['onKeeper'] = rig['onBoss'];
      for (const charge of charges) { charge['keeperDamage'] = charge['bossDamage']; delete charge['bossDamage']; }
      delete rig['onBoss'];
      delete fight['kind'];
      delete data['bossNumber'];
    });
    expect(copy).toMatchObject({ bossNumber: 0, rig: { onBoss: true }, charges: g.charges, boss: g.boss });
  });

  it('never rolls the dice again', () => {
    const g = createGame(3);
    g.deepestRow = 200;
    g.rng();
    const copy = reload(g);
    tremor(g);
    tremor(copy);
    expect(copy.world.cells).toEqual(g.world.cells);
  });

  it('remembers that the ending of an old run is still to come', () => {
    const g = equipped(1);
    Object.assign(g.rig, { x: 14, y: WORLD.soilRows + 5 });
    run(g, 0.1);
    oldWin(g);
    expect(reload(g)).toMatchObject({ boss: { mode: 'fallen' }, endingDue: true });
    g.endingDue = false;
    expect(reload(g).endingDue).toBe(false);
  });
});

describe('a save from before the game saved below ground', () => {
  const old = (g: Game): Game => reload(g, (data) => {
    data['rig'] = { x: g.rig.x, fuel: g.rig.fuel, hull: g.rig.hull };
    for (const key of ['charges', 'rng', 'fight', 'endingDue']) delete data[key];
  });

  it('puts the rig in town, with everything it had', () => {
    const g = plainGame();
    putInCell(g, 30, 200);
    Object.assign(g, { cash: 777, echoes: 5 });
    g.cargo[1] = 3;
    const loaded = old(g);
    expect(loaded.rig).toMatchObject({ x: 30.5, y: -RIG.halfHeight, vx: 0, vy: 0, grounded: true, action: { kind: 'free' } });
    expect(loaded).toMatchObject({ cash: 777, echoes: 5, charges: [], boss: { mode: 'asleep' }, endingDue: false });
    expect(loaded.cargo[1]).toBe(3);
    expect(loaded.rig.hull).toBe(g.rig.hull);
  });

  it('keeps the fuel it had, because a rig in town always gets to the depot', () => {
    const g = plainGame();
    g.rig.fuel = 0.1;
    expect(old(g).rig.fuel).toBe(0.1);
  });
});

describe('a damaged trip', () => {
  type Data = Record<string, unknown>;
  const edits: readonly [name: string, edit: (rig: Data, data: Data) => void][] = [
    ['a rig inside solid ground', (rig) => { rig['y'] = 180.5; }],
    ['a rig inside a building\'s foundation', (rig) => { Object.assign(rig, { x: 6.5, y: 0.5 }); }],
    ['a height that is not a number', (rig) => { rig['y'] = 'deep'; }],
    ['an action that does not exist', (rig) => { rig['action'] = { kind: 'dancing' }; }],
    ['a dig that starts in the ground', (rig) => { rig['action'] = { kind: 'digging', dir: 'down', fromX: 5.5, fromY: 99.6, duration: 1, elapsed: 0 }; }],
    ['a dig into something too hard', (rig, data) => {
      Object.assign(rig, { x: 6.5, y: -0.36 });
      rig['action'] = { kind: 'digging', dir: 'down', fromX: 6.5, fromY: -0.36, duration: 1, elapsed: 0 };
      data['charges'] = [];
    }],
    ['a charge without a fuse', (_, data) => { data['charges'] = [{ x: 1, y: 1, radius: 1, bossDamage: 1, maxRock: 1 }]; }],
    ['a fight that makes no sense', (_, data) => { data['fight'] = { mode: 'fighting', attack: { kind: 'hug' } }; }],
  ];

  it.each(edits)('with %s puts the rig in town and keeps the rest', (_, edit) => {
    const g = plainGame();
    putInCell(g, 10, 200);
    g.echoes = 7;
    g.rig.fuel = 5;
    const loaded = reload(g, (data) => {
      const rig: Data = { ...g.rig };
      data['rig'] = rig;
      edit(rig, data);
    });
    expect(loaded.rig).toMatchObject({ x: WORLD.spawnX, y: -RIG.halfHeight, grounded: true, action: { kind: 'free' }, fuel: 5 });
    expect(loaded).toMatchObject({ echoes: 7, charges: [], boss: { mode: 'asleep' } });
    expect(isInGround(loaded, loaded.rig.x, loaded.rig.y)).toBe(false);
    run(loaded, 1);
    expect(loaded.rig.y).toBeCloseTo(-RIG.halfHeight, 2);
  });
});

describe('the quick way to save', () => {
  it('notices every cell that changed since the last time, wherever it is', () => {
    const g = createGame(3);
    const texts = new Map<string, string>();
    const store = { getItem: (key: string) => texts.get(key) ?? null, setItem: (key: string, text: string) => { texts.set(key, text); }, removeItem: () => {} };
    saveGame(store, g);
    const last = g.world.cells.length - 1;
    // The second round puts every cell back, like a tremor that fills in a dug one.
    for (const at of [0, 119, 120, 5_000, last, 0, 119, 120, 5_000, last]) {
      g.world.cells[at] = g.world.cells[at] === CELL.empty ? CELL.soil : CELL.empty;
      saveGame(store, g);
      const loaded = loadGame(store);
      if (loaded.kind !== 'loaded') throw new Error('save did not load');
      // The town's foundations are laid again on every load.
      expect(loaded.game.world.cells.subarray(WORLD.width)).toEqual(g.world.cells.subarray(WORLD.width));
      expect(JSON.parse(serialize(g)).world).toBe(bytesToBase64(g.world.cells));
    }
  });

  it('keeps two worlds apart', () => {
    const [a, b] = [createGame(3), createGame(4)];
    for (const g of [a, b, a]) expect(JSON.parse(serialize(g)).world).toBe(bytesToBase64(g.world.cells));
  });

  it('saves an outpost and the floor under it', () => {
    const g = plainGame();
    serialize(g);
    putInCell(g, 10, 60);
    buildOutpost(g);
    expect(getCell(reload(g).world, 10, 61)).toBe(CELL.foundation);
  });
});
