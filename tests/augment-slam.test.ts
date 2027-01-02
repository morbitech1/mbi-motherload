import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { drillNeed, ROCKS } from '../src/data/rocks';
import { CEILING, FLOOR } from '../src/sim/arena';
import { stateOf } from '../src/sim/augments/level';
import { canSmash, SLAM_RULES, slamRows } from '../src/sim/augments/slam';
import { step } from '../src/sim/game';
import { fuelToTurnBack } from '../src/sim/home';
import { KEEPER } from '../src/sim/keeper';
import { fallDamage, isInGround, placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { baySize, damageTaken, maxFuel, maxHull, NO_INPUT, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, deliveryJob, DT, gearJob, keeperOf, plainGame, run, setJobs, until, withAugment } from './helpers';

/** The shaft that the rig falls down, and the row of its floor. */
const [COLUMN, GROUND] = [10, 200];
const WHY = { hard: 'This ground does not break', higher: 'Fall 12 tiles to smash it', fuel: 'Not enough fuel to break it', home: 'The rest of the fuel is for the way home' } as const;

/** A rig high up in a shaft in plain soil, `tiles` above the ground. The hull has this tier, counted from 1 as on the screen. */
function above(tiles: number, tier: number, { drill = 1, ground = GROUND } = {}): Game {
  const g = withAugment(plainGame(), 'slam', tier);
  Object.assign(g.upgrades, { drill, tank: 5 });
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  g.tremorIn = 1e9;
  for (let y = Math.max(0, ground - 60); y < ground; y++) setCell(g.world, COLUMN, y, CELL.empty);
  placeRig(g, COLUMN + 0.5, ground - tiles - RIG.halfHeight);
  g.events.length = 0;
  return g;
}

/** Steps until the rig stands, with one press at the beginning, and checks that it never gets into the ground. */
function fall(g: Game, limit = 20): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < limit; t += DT) {
    step(g, { ...NO_INPUT, down: t < 0.1 }, DT);
    events.push(...g.events.splice(0));
    expect(isInGround(g, g.rig.x, g.rig.y)).toBe(false);
    if (g.rig.grounded) return events;
  }
  throw new Error('the rig never landed');
}

/** Fills rows below the shaft, counted from its floor. */
const layer = (g: Game, cell: number, ...rows: readonly number[]): void => { for (const row of rows) setCell(g.world, COLUMN, GROUND + row, cell); };
/** How many rows below the shaft are open now. */
function depth(g: Game, ground = GROUND): number {
  let rows = 0;
  while (getCell(g.world, COLUMN, ground + rows) === CELL.empty) rows += 1;
  return rows;
}
const lostHull = (g: Game): number => maxHull(g) - g.rig.hull;
/** What the game says about a slam that did less than it could. */
const reasons = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'hitWasted' ? [e.why] : []));
/** What the augment told the screen. */
const cues = (events: readonly GameEvent[]): readonly { readonly broken: number; readonly isHard: boolean; readonly x: number; readonly y: number; readonly pull: number }[] =>
  events.flatMap((e) => (e.kind === 'augment' && e.id === 'slam' ? [e.cue] : []));

function reload(g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  edit(data);
  const text = JSON.stringify(data);
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error('save did not load');
  return loaded.game;
}

const AT_REST = { left: 0, broken: 0, smashes: false, smashed: 0 };

it('Dead weight has all three levels', () => {
  expect(SLAM_RULES.built).toBe(3);
  expect(SLAM_RULES.levels).toHaveLength(3);
});

describe('the rows that Dead weight breaks', () => {
  it.each([
    [3, 7.9, 1], [3, 8, 2], [3, 30, 3], [4, 30, 3],
    [5, 3, 1], [5, 4, 2], [5, 9.9, 4], [5, 16, 8], [5, 40, 8],
    [6, 3, 3], [6, 7.9, 7], [6, 40, 40],
  ])('at tier %i after a fall of %d tiles are %i', (tier, tiles, rows) => {
    const g = above(tiles, tier);
    const events = fall(g);
    expect(depth(g)).toBe(rows);
    expect(g.rig.y).toBeCloseTo(GROUND + rows - RIG.halfHeight, 5);
    // The rig comes to rest in the hole, and none of this hurts.
    expect([lostHull(g), g.rig.slamming, reasons(events)]).toEqual([0, false, []]);
    expect(stateOf(g, 'slam')).toEqual(AT_REST);
  });

  it('come one after the other from tier 5 on: the first is the slam itself, and each one after it is a sign of its own', () => {
    const events = fall(above(8, 5));
    expect(events.filter(({ kind }) => kind === 'slam')).toEqual([{ kind: 'slam', x: COLUMN + 0.5, y: GROUND, pull: 1, rows: 1, smashed: false }]);
    expect(cues(events)).toEqual([1, 2, 3].map((i) => ({ x: COLUMN + 0.5, y: GROUND + i + 0.5, pull: 1, isHard: false, broken: i + 1 })));
    const first = fall(above(8, 3));
    expect(cues(first)).toEqual([]);
    expect(first.filter(({ kind }) => kind === 'slam')).toMatchObject([{ rows: 2 }]);
  });

  it('go down under a rig whose side stands on the edge of another shaft', () => {
    for (const [tier, rows] of [[5, 6], [6, 12]] as const) {
      const g = above(12, tier);
      for (let y = GROUND - 60; y < GROUND + 30; y++) setCell(g.world, COLUMN + 1, y, CELL.empty);
      placeRig(g, COLUMN + 1.1, GROUND - 12 - RIG.halfHeight);
      fall(g);
      expect([g.rig.x, depth(g), lostHull(g)]).toEqual([COLUMN + 0.5, rows, 0]);
    }
  });

  it('are what the arrows show, before the ground and on the way through it', () => {
    const g = above(16, 5);
    expect([slamRows(g, 16), slamRows(g, 10), canSmash(g, 11.9), canSmash(g, 12)]).toEqual([8, 5, false, true]);
    run(g, 0.1, { down: true });
    until(g, () => depth(g) === 3);
    expect(slamRows(g, 0)).toBe(5);
    expect(canSmash(g, 0)).toBe(true);
    const best = above(16, 6);
    expect([slamRows(best, 90), canSmash(best, 3)]).toEqual([90, true]);
  });

  it('go on below a hole or a cave, and the fall through it brings no new ones', () => {
    for (const [tier, rows] of [[5, 8], [6, 16]] as const) {
      const g = above(16, tier);
      layer(g, CELL.empty, 1, 4, 5, 6, 7, 8, 9);
      expect(reasons(fall(g))).toEqual([]);
      expect(depth(g)).toBe(rows + 7);
      expect(lostHull(g)).toBe(0);
    }
  });

  it('go up while gravity is turned, and end at the surface', () => {
    /** A shaft over which `rows` rows are left. The rig falls up in it. */
    const under = (rows: number, fuel = Infinity): Game => {
      const g = withAugment(above(0, 6), 'flip', 3);
      g.rig.fuel = Math.min(g.rig.fuel, fuel);
      for (let y = 0; y < 40; y++) setCell(g.world, COLUMN, y, y < rows ? CELL.soil : CELL.empty);
      placeRig(g, COLUMN + 0.5, rows + 12 + RIG.halfHeight);
      Object.assign(g.flip, { pull: -1, left: 5, by: 'driver' });
      run(g, 0.1, { down: true });
      until(g, () => !g.rig.slamming && getCell(g.world, COLUMN, rows - 1) === CELL.empty);
      return g;
    };
    // With little fuel it does the same, because each row makes the way home shorter.
    for (const deep of [under(20), under(20, 5)]) {
      expect(Array.from({ length: 20 }, (_, y) => y).filter((y) => getCell(deep.world, COLUMN, y) === CELL.empty)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    }
    const high = under(5);
    expect([0, 1, 2, 3, 4].map((y) => getCell(high.world, COLUMN, y))).toEqual([0, 0, 0, 0, 0]);
    expect([stateOf(high, 'slam'), lostHull(high)]).toEqual([AT_REST, 0]);
  });
});

describe('what Dead weight does with the ground', () => {
  it('is to keep the ore, the relics, and the echoes from tier 5 on', () => {
    for (const tier of [3, 5, 6]) {
      const g = above(12, tier);
      layer(g, oreCell(1), 0);
      layer(g, relicCell(1), 1);
      layer(g, CELL.echo, 2);
      const lost = fall(g).filter(({ kind }) => kind === 'lost');
      expect(depth(g)).toBeGreaterThanOrEqual(3);
      if (tier === 3) expect([lost.length, g.cargo[1], g.relics[1], g.echoes]).toEqual([3, 0, 0, 0]);
      else expect([lost.length, g.cargo[1], g.relics[1], g.echoes > 0]).toEqual([0, 1, 1, true]);
    }
  });

  it('is to lose ore when the bay is full, as the drill does', () => {
    const g = above(12, 5);
    g.cargo[0] = baySize(g);
    layer(g, oreCell(1), 1);
    expect(fall(g).map(({ kind }) => kind)).toContain('bayFull');
    expect([g.cargo[1], depth(g)]).toEqual([0, 6]);
  });

  it('is no work of the drill, except for what goes into the bay', () => {
    for (const tier of [5, 6]) {
      const g = above(12, tier, { drill: 2 });
      layer(g, oreCell(1), 0);
      layer(g, rockCell(0), 2);
      layer(g, CELL.magma, 4);
      const delivery = deliveryJob({ ore: 1 });
      const [rock, shield] = [gearJob('drill'), gearJob('cooling')];
      Object.assign(g, { jobTier: 3 });
      g.upgrades.cooling = 5;
      setJobs(g, delivery, rock, shield);
      fall(g);
      expect(depth(g)).toBe(5);
      expect([g.stats.tilesDug, delivery.found[0], rock.count, shield.count]).toEqual([1, 1, 0, 0]);
    }
  });

  it('is to stop at magma and gas, which hurt', () => {
    for (const cell of [CELL.magma, CELL.gas]) {
      const g = above(20, 6);
      layer(g, cell, 2);
      fall(g);
      expect([depth(g), g.rig.slamming]).toEqual([3, false]);
      expect(lostHull(g)).toBeGreaterThan(1);
    }
  });

  it('is to leave the foundations whole, and to land on them like any other fall', () => {
    for (const tier of [5, 6]) {
      const g = above(20, tier);
      layer(g, CELL.foundation, 2);
      expect(reasons(fall(g))).toEqual([WHY.hard]);
      expect([depth(g), getCell(g.world, COLUMN, GROUND + 2)]).toEqual([2, CELL.foundation]);
      expect(lostHull(g)).toBeCloseTo(damageTaken(g, fallDamage(RIG.terminalFall)), 5);
    }
  });
});

describe('rock that is too hard for the drill', () => {
  /** With this drill, a boulder is one kind too hard, and ironstone two. */
  const drill = 1;

  it('breaks at tier 5 after a fall of 12 tiles: one shelf of the next kind, which hurts once', () => {
    const g = above(20, 5, { drill });
    layer(g, rockCell(0), 1, 2);
    const events = fall(g);
    expect([depth(g), reasons(events)]).toEqual([8, []]);
    expect(events.filter(({ kind }) => kind === 'slam')).toMatchObject([{ y: GROUND, smashed: false }, { y: GROUND + 1, smashed: true }]);
    expect(cues(events).filter(({ isHard }) => isHard).map(({ broken }) => broken)).toEqual([3]);
    expect(lostHull(g)).toBeCloseTo(damageTaken(g, fallDamage(RIG.terminalFall)), 5);
    // The second shelf stops it, and says what it needs.
    const two = above(20, 5, { drill });
    layer(two, rockCell(0), 1, 2, 4, 5);
    expect(reasons(fall(two))).toEqual([drillNeed(ROCKS[0]!)]);
    expect(depth(two)).toBe(4);
  });

  it('hurts as part of a slam, so the game gives no advice on bad landings', () => {
    const g = above(20, 5, { drill });
    layer(g, rockCell(0), 1, 2);
    let hurts = 0;
    for (let t = 0; !g.rig.grounded; t += DT) {
      step(g, { ...NO_INPUT, down: t < 0.1 }, DT);
      const events = g.events.splice(0).map(({ kind }) => kind);
      if (!events.includes('hurt')) continue;
      hurts += 1;
      expect(events).toContain('slam');
    }
    expect(hurts).toBe(1);
  });

  it('breaks as a whole shelf, also if the last row is the first one of it', () => {
    const g = above(12, 5, { drill });
    layer(g, rockCell(0), 5, 6);
    fall(g);
    expect(depth(g)).toBe(7);
  });

  it('stops a slam at tier 5 from less than 12 tiles, or if it is two kinds too hard', () => {
    for (const [tiles, rock, why] of [[11, 0, WHY.higher], [20, 1, drillNeed(ROCKS[1]!)]] as const) {
      const g = above(tiles, 5, { drill });
      layer(g, rockCell(rock), 1, 2);
      expect(reasons(fall(g))).toEqual([why]);
      expect(depth(g)).toBe(1);
    }
  });

  it('is like soil at tier 6, from any height, and does not hurt', () => {
    const g = above(9, 6, { drill: 0 });
    layer(g, rockCell(3), 0, 1);
    layer(g, rockCell(2), 3, 4);
    layer(g, rockCell(0), 5, 6);
    expect(reasons(fall(g))).toEqual([]);
    expect([depth(g), lostHull(g)]).toEqual([9, 0]);
  });
});

describe('a driver who has seen enough of Dead weight', () => {
  it('stops it with the thrusters, and lands softly', () => {
    for (const [tier, tiles] of [[5, 16], [6, 40]] as const) {
      const g = above(tiles, tier);
      run(g, 0.1, { down: true });
      until(g, () => depth(g) === 4);
      run(g, 2 * DT, { up: true });
      expect(g.rig.slamming).toBe(false);
      expect(g.rig.vy).toBeLessThanOrEqual(2);
      expect(stateOf(g, 'slam')).toEqual(AT_REST);
      until(g, () => g.rig.grounded);
      expect(depth(g)).toBeLessThanOrEqual(5);
      expect(lostHull(g)).toBe(0);
    }
  });
});

describe('the fuel of Dead weight', () => {
  it('never runs out in a slam, and the driver reads why it ends', () => {
    for (const tier of [5, 6]) {
      const g = above(16, tier);
      run(g, 0.1, { down: true });
      until(g, () => depth(g) === 2);
      g.rig.fuel = 0.05;
      expect(reasons(fall(g))).toEqual([WHY.fuel]);
      expect(depth(g)).toBeLessThan(8);
      expect(g.status.kind).toBe('active');
      expect(g.rig.fuel).toBeGreaterThan(0);
    }
  });

  it('is kept for the way home after the 3 rows that tier 3 also breaks', () => {
    /** Hits the ground with this much more than the way home takes from there. The weight would also break the rock in the next two rows, so it hurts nobody. */
    const start = (tier: number, spare: number, rocks: readonly number[] = [3, 4]): { readonly g: Game; readonly events: readonly GameEvent[] } => {
      const g = above(40, tier, { drill: 4 });
      layer(g, rockCell(3), ...rocks);
      const { y } = g.rig;
      g.rig.y = GROUND - RIG.halfHeight;
      const liters = fuelToTurnBack(g) + spare;
      Object.assign(g.rig, { y, fuel: liters });
      return { g, events: fall(g) };
    };
    for (const tier of [5, 6]) {
      const low = start(tier, -3);
      expect([depth(low.g), reasons(low.events), lostHull(low.g)]).toEqual([3, [WHY.home], 0]);
    }
    // At tier 5, it never stops in the middle of a shelf that it has begun. At tier 6, rock is no exception.
    const shelf = start(5, -3, [2, 3]);
    expect([depth(shelf.g), reasons(shelf.events)]).toEqual([4, [WHY.home]]);
    const solid = start(6, -3, Array.from({ length: 40 }, (_, row) => row));
    expect([depth(solid.g), reasons(solid.events), lostHull(solid.g)]).toEqual([3, [WHY.home], 0]);
    const some = start(6, 5);
    expect(depth(some.g)).toBeGreaterThan(3);
    expect(depth(some.g)).toBeLessThan(40);
    expect(reasons(some.events)).toEqual([WHY.home]);
    expect(some.g.rig.fuel).toBeGreaterThan(fuelToTurnBack(some.g) * 0.98);
  });

  it('is less for the way home with the Pipeline, and with a Rocket that goes straight up', () => {
    /** The shaft over the ground ends 60 rows higher up, and leads to town by a way that first goes down again. */
    const winding = (): Game => {
      const g = above(40, 6);
      g.upgrades.engine = 5;
      const top = GROUND - 60;
      for (let x = COLUMN - 6; x < COLUMN; x++) setCell(g.world, x, x < COLUMN - 3 ? GROUND + 40 : top, CELL.empty);
      for (let y = top; y <= GROUND + 40; y++) setCell(g.world, COLUMN - 3, y, CELL.empty);
      for (let y = 0; y <= GROUND + 40; y++) setCell(g.world, COLUMN - 6, y, CELL.empty);
      return g;
    };
    const onGround = winding();
    onGround.rig.y = GROUND - RIG.halfHeight;
    const fuel = fuelToTurnBack(onGround) - 1;
    const rows = (change: (g: Game) => void): number => {
      const g = winding();
      change(g);
      g.rig.fuel = fuel;
      fall(g);
      return depth(g);
    };
    expect(rows(() => {})).toBe(3);
    expect(rows((g) => { withAugment(g, 'rocket', 6); })).toBeGreaterThan(5);
    // The line begins far above the rig, on its way home.
    expect(rows((g) => { withAugment(g, 'pipeline', 6).outposts.push({ x: COLUMN - 9, row: GROUND - 70 }); })).toBeGreaterThan(5);
  });
});

describe('Dead weight and the chamber of a boss', () => {
  it('ends in the last row over the chamber', () => {
    for (const tier of [5, 6]) {
      const g = above(30, tier, { ground: CEILING - 3 });
      run(g, 0.1, { down: true });
      until(g, () => getCell(g.world, COLUMN, CEILING - 1) === CELL.empty);
      expect([g.rig.slamming, stateOf(g, 'slam')]).toEqual([false, AT_REST]);
      expect(Math.abs(g.rig.vy)).toBeLessThanOrEqual(2);
    }
  });

  it('breaks the ground in there as anywhere else, and stops softly on the floor', () => {
    for (const [tier, rows, ore] of [[3, 2, 0], [5, 4, 1], [6, 5, 1]] as const) {
      const g = above(0, tier);
      // A block in the chamber, with ore in it.
      for (let y = FLOOR - 5; y < FLOOR; y++) setCell(g.world, 3, y, y === FLOOR - 4 ? oreCell(1) : CELL.soil);
      placeRig(g, 3.5, CEILING + 0.5);
      g.rig.mercy = 1e9;
      const events = fall(g);
      const open = [5, 4, 3, 2, 1].filter((up) => getCell(g.world, 3, FLOOR - up) === CELL.empty);
      expect([open.length, g.cargo[1], lostHull(g)], `tier ${tier}`).toEqual([rows, ore, 0]);
      expect(events.some(({ kind }) => kind === 'lost')).toBe(ore === 0);
    }
  });

  it('takes nobody up more than 50 m above it in a fight, because the boss would heal', () => {
    /** Four slams up the same shaft, and how many rows above the chamber they open. */
    const slamUp = (tier: number, mode: 'fighting' | 'fallen'): { readonly rows: number; readonly whys: readonly string[]; readonly boss: readonly unknown[] } => {
      const g = withAugment(withAugment(plainGame(1, bossAt('keeper')), 'slam', tier), 'flip', 6);
      Object.assign(g.rig, { fuel: 1e9, hull: 1e3, mercy: 1e9 });
      g.tremorIn = 1e9;
      const k = keeperOf(g);
      Object.assign(k, { mode, attack: { kind: 'idle', left: 1e6 }, shards: [], waves: [], rocks: [], hp: 100 });
      const whys: string[] = [];
      for (let i = 0; i < 4; i++) {
        placeRig(g, 3.5, CEILING + 13.5);
        Object.assign(g.flip, { pull: -1, left: 1e3, by: 'driver' });
        run(g, DT); // The driver lets go of Down between two slams.
        whys.push(...reasons(fall(g)));
      }
      let rows = 0;
      while (getCell(g.world, 3, CEILING - 1 - rows) === CELL.empty) rows += 1;
      return { rows, whys, boss: [k.mode, k.hp] };
    };
    for (const tier of [3, 5, 6]) {
      const { rows, whys, boss } = slamUp(tier, 'fighting');
      expect([rows, boss], `tier ${tier}`).toEqual([10, ['fighting', 100]]);
      expect([...new Set(whys)], `tier ${tier}`).toEqual(['The boss heals if you go higher']);
      expect(slamUp(tier, 'fallen').rows, `tier ${tier}`).toBeGreaterThan(10);
    }
  });

  it('does the same to the boss at each tier', () => {
    const damage = (tier: number): number => {
      const g = withAugment(plainGame(1, bossAt('keeper', 1)), 'slam', tier);
      Object.assign(g.rig, { hull: 1e3, fuel: 1e9 });
      placeRig(g, 20, FLOOR - 4);
      run(g, 0.1);
      const k = keeperOf(g);
      expect(k.mode).toBe('fighting');
      Object.assign(k, { attack: { kind: 'idle', left: 1e6 }, shards: [], waves: [], rocks: [] });
      g.rig.mercy = 1e9;
      placeRig(g, k.x, k.y - KEEPER.halfHeight - RIG.halfHeight - 5);
      const { hp } = k;
      fall(g);
      return hp - k.hp;
    };
    expect(damage(3)).toBeGreaterThan(10);
    expect([damage(5), damage(6)]).toEqual([damage(3), damage(3)]);
  });
});

describe('Dead weight and a save', () => {
  it('go on the same after a reload in the middle of a slam', () => {
    for (const [tier, rows] of [[5, 8], [6, 24]] as const) {
      for (const at of [0, 1, 3, 6]) {
        const g = above(24, tier);
        layer(g, rockCell(0), 2, 3);
        run(g, 0.1, { down: true });
        until(g, () => depth(g) >= at && g.rig.slamming);
        const loaded = reload(g);
        expect([loaded.rig.slamming, loaded.rig.y, loaded.augments]).toEqual([true, g.rig.y, g.augments]);
        until(loaded, () => loaded.rig.grounded);
        expect(depth(loaded), `after ${at} rows`).toBe(rows);
      }
    }
  });

  it('start anew if what it remembers is damaged', () => {
    const g = above(10, 5);
    const withState = (state: unknown): Game => reload(g, (data) => { Object.assign(Object(Object(data['augments'])['states']), { slam: state }); });
    const good = { left: 3, broken: 2, smashes: true, smashed: 1 };
    expect(stateOf(withState(good), 'slam')).toEqual(good);
    for (const bad of [null, 'x', {}, { ...good, left: -1 }, { ...good, broken: 1.5 }, { ...good, smashed: '1' }, { ...good, left: WORLD.soilRows + 1 }]) {
      expect(stateOf(withState(bad), 'slam')).toEqual(AT_REST);
    }
  });
});

it('a run without augments keeps Dead weight as it was, also with the best hull', () => {
  const g = above(30, 6);
  g.augments = null;
  g.bossesBeaten = 1;
  layer(g, oreCell(1), 1);
  const events = fall(g);
  expect(events.filter(({ kind }) => kind === 'slam')).toMatchObject([{ rows: 3 }]);
  expect([depth(g), g.cargo[1], cues(events)]).toEqual([3, 0, []]);
});
