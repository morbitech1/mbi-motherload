import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { GEAR, type GearGoal } from '../src/data/gear';
import { JOB_LEVEL } from '../src/data/jobs';
import { ORES } from '../src/data/ores';
import { LAMP_ROWS, PART_IDS, PARTS, type PartId } from '../src/data/parts';
import { NO_PERKS, PERKS, perkValue } from '../src/data/perks';
import { radioFor } from '../src/data/radio';
import { ROCKS } from '../src/data/rocks';
import { buyPart, orePrice, sellAll, useItem } from '../src/sim/game';
import { bayFor, collectGear, describeGear, describeGearProgress, gearPay, gearStep, gearToBringHome, goalAmount, openGearJobs, tierNeeded } from '../src/sim/gear';
import { travel } from '../src/sim/outposts';
import { loadGame, serialize } from '../src/sim/save';
import { look } from '../src/sim/sight';
import { baySize, createGame, damageRig, depthMeters, maxFuel, maxHull, partValue, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, oreIndexAt, setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { comeHome, DT, finishGear, plainGame, putInCell, run } from './helpers';

const STEPS = PART_IDS.flatMap((id) => GEAR[id].map((step, at) => ({ id, at, ...step })));
/** Whether a goal starts over with every trip. */
const isPerTrip = (goal: GearGoal): boolean => goal.kind !== 'rock' && goal.kind !== 'light';

/** What the driver has seen from some row down. */
const seenFrom = (g: Game, row: number): Uint8Array => g.seen.subarray(row * WORLD.width, WORLD.soilRows * WORLD.width);

function stored(g: Game, change: (data: Record<string, unknown>) => void = () => undefined): ReturnType<typeof loadGame> {
  const data = JSON.parse(serialize(g)) as Record<string, unknown>;
  change(data);
  return loadGame({ getItem: () => JSON.stringify(data), setItem: () => undefined, removeItem: () => undefined });
}

function reload(g: Game, change?: (data: Record<string, unknown>) => void): Game {
  const result = stored(g, change);
  if (result.kind !== 'loaded') throw new Error(result.kind);
  return result.game;
}

/** A game on plain ground whose driver is at one step of a line, with the part for it. */
function atStep(id: PartId, step: number): Game {
  const g = plainGame();
  g.upgrades[id] = step;
  // An engine job also needs a bay for its load, and a shield job a hull for the magma.
  if (id === 'engine') g.upgrades.bay = step;
  if (id === 'cooling') g.upgrades.hull = step;
  g.gear[id].step = step;
  g.rig.fuel = maxFuel(g);
  g.rig.hull = maxHull(g);
  return g;
}

/** Stands the rig in a row for a moment. */
function visit(g: Game, row: number, x = 20): void {
  putInCell(g, x, row - 1);
  run(g, DT / 2);
}

/** Digs one tile of something to the right of the rig. */
function digRight(g: Game, code: number): void {
  const x = Math.floor(g.rig.x) + 1;
  const y = Math.floor(g.rig.y);
  setCell(g.world, x, y, code);
  setCell(g.world, x, y + 1, CELL.soil);
  for (let i = 0; getCell(g.world, x, y) !== CELL.empty; i++) {
    if (i > 500) throw new Error('the rig does not dig');
    run(g, 0.05, { right: true });
    g.rig.fuel = maxFuel(g);
  }
  visit(g, y + 1, x);
}

/** Does what a goal asks for, below ground, by the rules of the game. */
function work(g: Game, goal: GearGoal): void {
  switch (goal.kind) {
    case 'depth': visit(g, goal.row); return;
    case 'damage':
      visit(g, goal.fromRow);
      damageRig(g, goal.amount, 'fall');
      run(g, DT);
      return;
    case 'lift':
      visit(g, goal.fromRow);
      g.cargo[0] = goal.units;
      run(g, DT);
      return;
    case 'tiles':
      visit(g, 5, 0);
      for (let i = 0; i < goal.count; i++) {
        if (Math.floor(g.rig.x) === WORLD.width - 1) visit(g, Math.floor(g.rig.y) + 3, 0);
        digRight(g, CELL.soil);
      }
      return;
    case 'rock':
    case 'heat':
      visit(g, 5, 0);
      for (let i = 0; i < goal.count; i++) {
        g.rig.hull = 1e6;
        if (Math.floor(g.rig.x) === WORLD.width - 1) visit(g, Math.floor(g.rig.y) + 3, 0);
        digRight(g, goal.kind === 'rock' ? rockCell(goal.rock) : CELL.magma);
      }
      return;
    case 'light':
      visit(g, 5);
      seenFrom(g, goal.fromRow).fill(1, 0, goal.count);
      return;
    case 'units':
    case 'kinds':
    case 'worth': {
      visit(g, 5);
      const load = goal.kind === 'units' ? [[0, goal.count]] : goal.kind === 'worth' ? [[0, Math.ceil(goal.cash / orePrice(g, 0))]]
        : Array.from({ length: goal.count }, (_, ore) => [ore, goal.units]);
      for (const [ore = 0, units = 0] of load) { g.cargo[ore] = units; g.trip.mined[ore] = units; }
      run(g, DT);
      return;
    }
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

describe('a trip', () => {
  it('starts below the ground and ends in town, where its numbers stay', () => {
    const g = plainGame();
    Object.assign(g.rig, { y: -6, grounded: false });
    run(g, 3);
    expect(g.trip.away).toBe(false);
    visit(g, 12);
    expect(g.trip).toMatchObject({ away: true, deepest: 12 });
    digRight(g, CELL.soil);
    digRight(g, oreCell(2));
    Object.assign(g.rig, { y: -6, grounded: false });
    run(g, 0.1);
    expect(g.trip.away).toBe(true);
    comeHome(g);
    expect(g.trip).toMatchObject({ away: false, deepest: 12, tiles: 2 });
    expect(g.trip.mined[2]).toBe(1);
    run(g, 1);
    expect(g.trip.tiles).toBe(2);
    visit(g, 8);
    expect(g.trip).toMatchObject({ away: true, deepest: 8, tiles: 0 });
    expect(g.trip.mined[2]).toBe(0);
  });

  it('starts with the first tile, and not when the rig slips into a shaft in town', () => {
    const g = plainGame();
    visit(g, 12);
    g.trip.tiles = 9;
    comeHome(g);
    expect(g.gear.drill.count).toBe(9);
    visit(g, 2, 25);
    visit(g, 3, 25);
    // On its way down the rig passes 19 m, and that is not deep enough yet.
    setCell(g.world, 25, 3, CELL.empty);
    Object.assign(g.rig, { y: 3.8 - RIG.halfHeight, grounded: false });
    run(g, DT);
    expect(depthMeters(g)).toBe(19);
    expect(g.trip.away).toBe(false);
    comeHome(g);
    expect(g.trip).toMatchObject({ away: false, deepest: 12, tiles: 9 });
    expect(g.gear.drill.count).toBe(9);
    g.rig.x = 25.5;
    for (let i = 0; !g.trip.away && i < 100; i++) run(g, 0.05, { down: true });
    expect(g.trip).toMatchObject({ away: true, tiles: 1 });
    const deeper = plainGame();
    visit(deeper, 4, 25);
    expect(depthMeters(deeper)).toBe(20);
    expect(deeper.trip).toMatchObject({ away: true, tiles: 0 });
  });

  it('starts over with a ride from an outpost to town and with the ride back', () => {
    const g = plainGame();
    const outpost = { x: 20, row: 30 };
    g.outposts.push(outpost);
    visit(g, 31);
    g.trip.tiles = 9;
    expect(travel(g, outpost)).toBe(true);
    run(g, 0.2);
    expect(g.trip).toMatchObject({ away: false, tiles: 9, ride: true });
    const pad = WORLD.spawnX;
    Object.assign(g.rig, { x: pad, y: -RIG.halfHeight, grounded: true });
    for (let x = 0; x < WORLD.width && !travel(g, outpost); x++) g.rig.x = x + 0.5;
    run(g, 0.2);
    expect(g.trip).toMatchObject({ away: true, tiles: 0, ride: true });
    expect(g.trip.deepest).toBeGreaterThan(25);
  });

  it('notes a jerrycan, a slingshot, and a recall line', () => {
    for (const [item, field] of [['jerrycan', 'jerrycan'], ['slingshot', 'ride'], ['recall', 'ride']] as const) {
      const g = plainGame();
      visit(g, 20);
      g.rig.fuel = 3;
      g.items[item] = 1;
      expect(useItem(g, item)).toBe(true);
      expect(g.trip[field], item).toBe(true);
    }
  });

  it('remembers the help of an item or an outpost after a reload', () => {
    for (const { id, at, goal } of STEPS.filter((s) => s.goal.kind === 'lift' || ('oneTank' in s.goal && s.goal.oneTank))) {
      for (const item of ['slingshot', 'jerrycan'] as const) {
        const g = atStep(id, at);
        work(g, goal);
        if (item === 'jerrycan') g.rig.fuel = 1;
        g.items[item] = 1;
        expect(useItem(g, item)).toBe(true);
        const later = reload(g);
        expect(later.trip).toEqual(g.trip);
        comeHome(later);
        expect(later.gear[id].ready, `${id} ${at} ${item}`).toBe(goal.kind === 'lift' && item === 'jerrycan');
      }
    }
  });

  it('goes on after a reload, and is lost only where the rig is in town without having come home', () => {
    const g = plainGame();
    visit(g, 16);
    g.cargo[0] = 3;
    damageRig(g, 2.5, 'fall');
    digRight(g, CELL.soil);
    expect(g.gear.tank.count).toBeGreaterThanOrEqual(15);
    const later = reload(g);
    expect(later.rig.y).toBeGreaterThan(0);
    expect(later.trip).toEqual(g.trip);
    expect(later.gear).toEqual(g.gear);
    comeHome(later);
    expect(later.gear.tank.ready).toBe(true);

    const damaged = (data: Record<string, unknown>): void => { Object.assign(data['rig'] as object, { y: 180.5 }); };
    // From when the game saved in town only.
    const old = (data: Record<string, unknown>): void => { data['rig'] = { x: g.rig.x, fuel: 5, hull: 5 }; };
    for (const change of [damaged, old]) {
      const lost = reload(g, change);
      expect(lost.rig.y).toBeLessThan(0);
      expect(lost.trip).toMatchObject({ away: false, deepest: 0, tiles: 0 });
      expect(run(lost, 1).filter((e) => e.kind === 'job')).toEqual([]);
      expect(PART_IDS.map((id) => lost.gear[id])).toEqual(PART_IDS.map(() => ({ step: 0, count: 0, ready: false })));
    }
    comeHome(g);
    const kept = reload(g);
    expect(kept.trip.damage[1]).toBe(2.5);
    expect(kept.trip.carried[1]).toBe(3);
    expect(kept.trip).toEqual(g.trip);
    expect(kept.gear).toEqual(g.gear);
    expect(kept.gear.tank.ready).toBe(true);
  });
});

describe('equipment jobs', () => {
  it('open with the part and after the job before', () => {
    for (const { id, at } of STEPS) {
      const g = plainGame();
      g.gear[id].step = at;
      expect(tierNeeded(g, id)).toBe(at === 0 ? null : PARTS[id].tiers[at]?.name);
      if (at > 0) {
        g.upgrades[id] = at - 1;
        const { goal } = GEAR[id][at] ?? {};
        if (goal && goal.kind !== 'rock') work(g, goal);
        comeHome(g);
        expect(g.gear[id], `${id} ${at}`).toEqual({ step: at, count: 0, ready: false });
      }
      g.upgrades[id] = at;
      if (id === 'engine') g.upgrades.bay = at;
      if (id === 'cooling') g.upgrades.hull = at;
      expect(tierNeeded(g, id)).toBeNull();
    }
  });

  it('wait for a bay that holds the load of the engine', () => {
    for (const { at, goal } of STEPS.filter((s) => s.id === 'engine')) {
      const g = atStep('engine', at);
      const bay = PARTS.bay.tiers.findIndex(({ value }) => value >= goalAmount(goal));
      expect(tierNeeded(g, 'engine')).toBeNull();
      if (bay === 0) continue;
      g.upgrades.bay = bay - 1;
      expect(tierNeeded(g, 'engine'), `${at}`).toBe(PARTS.bay.tiers[bay]?.name);
      g.upgrades.engine = at - 1;
      expect(tierNeeded(g, 'engine')).toBe(PARTS.engine.tiers[at]?.name);
    }
    expect([14, 15, 1000].map((units) => bayFor(units)?.name)).toEqual(['Crate', 'Hopper', undefined]);
  });

  /** The part of a full hull that is left after some tiles of magma, or 0 if the rig is lost. */
  function leftAfterMagma(g: Game, tiles: number): number {
    g.rig.hull = maxHull(g);
    visit(g, 210, 5);
    for (let i = 0; i < tiles; i++) {
      if (g.status.kind !== 'active') return 0;
      digRight(g, CELL.magma);
    }
    return g.rig.hull / maxHull(g);
  }

  it('wait for a hull that the magma leaves enough of', () => {
    for (const { at, goal } of STEPS) {
      if (goal.kind !== 'heat') continue;
      for (let cooling = at; cooling < PARTS.cooling.tiers.length; cooling++) for (const armor of [0, PERKS.armor.levels.length]) {
        const what = `job ${at + 1} with shield ${cooling + 1} and ${armor} levels of armor`;
        const make = (hull: number): Game => {
          const g = Object.assign(plainGame(), { perks: { ...NO_PERKS, armor } });
          Object.assign(g.upgrades, { cooling, hull });
          g.gear.cooling.step = at;
          return g;
        };
        const enough = PARTS.hull.tiers.findIndex((_, hull) => leftAfterMagma(make(hull), goal.count) >= 0.3);
        expect(enough, what).toBeGreaterThanOrEqual(0);
        // The driver never has to buy a hull that is further than the shield.
        expect(enough, what).toBeLessThanOrEqual(at);
        for (const hull of PARTS.hull.tiers.keys()) {
          expect(tierNeeded(make(hull), 'cooling'), `${what}, hull ${hull + 1}`).toBe(hull >= enough ? null : PARTS.hull.tiers[enough]?.name);
        }
      }
    }
  });

  it('do not count magma while they wait for the hull', () => {
    const g = atStep('cooling', 3);
    g.upgrades.hull = 2;
    expect(tierNeeded(g, 'cooling')).toBe('Ceramic laminate');
    expect(openGearJobs(g).map(({ title }) => title)).not.toContain('Drill 3 tiles of magma');
    work(g, { kind: 'heat', count: 3 });
    expect(gearToBringHome(g)).not.toContain('cooling');
    comeHome(g);
    expect(g.gear.cooling).toEqual({ step: 3, count: 0, ready: false });
    // The board names the shield first, because no hull helps without it.
    g.upgrades.cooling = 2;
    expect(tierNeeded(g, 'cooling')).toBe('Kiln wall');
  });

  it('are done only when the rig is home again, and the rock at once', () => {
    for (const { id, at, goal } of STEPS) {
      const g = atStep(id, at);
      work(g, goal);
      const line = g.gear[id];
      if (goal.kind !== 'light') expect(line.count, `${id} ${at}`).toBeGreaterThanOrEqual(goalAmount(goal));
      expect(line.ready, `${id} ${at}`).toBe(goal.kind === 'rock');
      expect(collectGear(g, id)).toBe(goal.kind === 'rock' ? gearPay(atStep(id, at), id) : 0);
      if (goal.kind === 'rock') continue;
      const events = comeHome(g);
      expect(line.ready, `${id} ${at}`).toBe(true);
      expect(events.some((e) => e.kind === 'job' && e.ready)).toBe(true);
    }
  });

  it('need the whole amount', () => {
    for (const { id, at, goal } of STEPS) {
      const g = atStep(id, at);
      if (goal.kind === 'rock') {
        g.rocksCut[goal.rock] = goal.count - 2;
        visit(g, 5);
        digRight(g, rockCell(goal.rock));
      } else {
        work(g, goal);
        if (goal.kind === 'depth') g.trip.deepest -= 1;
        if (goal.kind === 'tiles') g.trip.tiles -= 1;
        if (goal.kind === 'heat') g.trip.heat -= 1;
        if (goal.kind === 'light') seenFrom(g, goal.fromRow).fill(0, goal.count - 1);
        if (goal.kind === 'damage') g.trip.damage[Math.floor(goal.fromRow / 10)] = goal.amount - 0.5;
        if (goal.kind === 'lift') g.cargo[0] = goal.units - 1;
        if (goal.kind === 'units' || goal.kind === 'kinds') g.cargo[0] = (g.cargo[0] ?? 0) - 1;
        if (goal.kind === 'worth') g.cargo[0] = Math.floor((goal.cash - 1) / orePrice(g, 0));
      }
      comeHome(g);
      expect(g.gear[id].ready, `${id} ${at}`).toBe(false);
      expect(g.gear[id].count, `${id} ${at}`).toBeGreaterThan(goalAmount(goal) * 0.6 - 1);
    }
  });

  it('count nothing for a driver who stays in town', () => {
    const g = plainGame();
    g.items.jerrycan = 3;
    g.cargo.fill(20);
    for (let i = 0; i < 5; i++) {
      Object.assign(g.rig, { y: -9, grounded: false });
      run(g, 3);
      damageRig(g, 3, 'fall');
      run(g, 1, { right: true });
    }
    expect(PART_IDS.map((id) => g.gear[id].count)).toEqual(PART_IDS.map(() => 0));
    comeHome(g);
    expect(PART_IDS.some((id) => g.gear[id].ready)).toBe(false);
  });

  it('count only what happened on this trip', () => {
    for (const { id, at, goal } of STEPS.filter((s) => isPerTrip(s.goal))) {
      const g = atStep(id, at);
      work(g, goal);
      g.gear[id].step = GEAR[id].length;
      comeHome(g);
      g.gear[id].step = at;
      visit(g, 6);
      comeHome(g);
      expect(g.gear[id].ready, `${id} ${at}`).toBe(false);
    }
  });

  it('do not count ore that was in the bay before the trip, or that is not there at the end', () => {
    for (const { id, at, goal } of STEPS.filter((s) => s.id === 'bay')) {
      const g = atStep(id, at);
      work(g, goal);
      g.trip.mined.fill(0);
      comeHome(g);
      expect(g.gear.bay.count, `${goal.kind}`).toBe(0);
      const sold = atStep(id, at);
      work(sold, goal);
      sold.cargo.fill(0);
      comeHome(sold);
      expect(sold.gear.bay.count, `${goal.kind}`).toBe(0);
    }
  });

  it('count magma, and not gas, which hurts more the deeper it is', () => {
    for (const { id, at, goal } of STEPS.filter((s) => s.goal.kind === 'heat')) {
      const g = atStep(id, at);
      visit(g, 5, 0);
      g.rig.hull = 1e6;
      for (let i = 0; i < goalAmount(goal); i++) digRight(g, CELL.gas);
      comeHome(g);
      expect(g.gear.cooling, `${at}`).toEqual({ step: at, count: 0, ready: false });
      expect(Object.values(describeGear({ goal, cash: 0 })).join(' ')).not.toMatch(/gas/);
    }
  });

  it('take the damage that is left after "Steady nerves"', () => {
    const g = createGame(1, { ...NO_PERKS, armor: 3 });
    visit(g, 12);
    damageRig(g, 5, 'fall');
    run(g, DT);
    const taken = 5 * (1 - perkValue(g.perks, 'armor'));
    expect(taken).toBeLessThan(5);
    expect(g.gear.hull.count).toBeCloseTo(taken);
    expect(maxHull(g) - g.rig.hull).toBeCloseTo(taken);
  });

  it('count damage and cargo only from their depth', () => {
    for (const { id, at, goal } of STEPS) {
      if (goal.kind !== 'damage' && goal.kind !== 'lift') continue;
      const g = atStep(id, at);
      visit(g, goal.fromRow - 1);
      if (goal.kind === 'damage') damageRig(g, goal.amount, 'fall');
      else g.cargo[0] = goal.units;
      run(g, DT);
      comeHome(g);
      expect(g.gear[id], `${id} ${at}`).toEqual({ step: at, count: 0, ready: false });
    }
  });

  it('count cargo that the rig flew up, not cargo it filled up on the way', () => {
    const g = atStep('engine', 0);
    visit(g, 12);
    g.cargo[0] = 3;
    run(g, DT);
    visit(g, 6);
    g.cargo[0] = 8;
    comeHome(g);
    expect(g.gear.engine).toEqual({ step: 0, count: 3, ready: false });
    // Ore thrown out down there does not count either.
    visit(g, 12);
    g.cargo[0] = 8;
    run(g, DT);
    g.cargo[0] = 2;
    run(g, DT);
    visit(g, 6);
    g.cargo[0] = 8;
    comeHome(g);
    expect(g.gear.engine).toEqual({ step: 0, count: 2, ready: false });
  });

  it('stay done until the driver collects, and leave the next job for the next trip', () => {
    const g = atStep('drill', 0);
    g.upgrades.drill = 1;
    visit(g, 5);
    g.trip.tiles = 90;
    comeHome(g);
    expect(g.gear.drill).toEqual({ step: 0, count: 90, ready: true });
    visit(g, 5);
    g.trip.tiles = 70;
    expect(run(g, 1).filter((e) => e.kind === 'job')).toEqual([]);
    expect(g.gear.drill).toEqual({ step: 0, count: 90, ready: true });
    comeHome(g);
    collectGear(g, 'drill');
    expect(run(g, 1).filter((e) => e.kind === 'job')).toEqual([]);
    expect(g.gear.drill).toEqual({ step: 1, count: 0, ready: false });
  });

  it('rule out help where they say so', () => {
    const help: Record<string, (g: Game) => void> = {
      jerrycan: (g) => { g.rig.fuel = 1; g.items.jerrycan = 1; useItem(g, 'jerrycan'); },
      slingshot: (g) => { g.items.slingshot = 1; useItem(g, 'slingshot'); },
      recall: (g) => { g.items.recall = 1; useItem(g, 'recall'); },
      outpost: (g) => { visit(g, 31); const outpost = { x: 20, row: 30 }; g.outposts.push(outpost); if (!travel(g, outpost)) throw new Error('no way home'); },
    };
    for (const { id, at, goal } of STEPS.filter((s) => s.goal.kind !== 'rock')) {
      for (const [name, use] of Object.entries(help)) {
        const g = atStep(id, at);
        work(g, goal);
        use(g);
        comeHome(g);
        const isRuledOut = goal.kind === 'lift' ? name !== 'jerrycan' : (goal.kind === 'tiles' || goal.kind === 'depth') && goal.oneTank;
        expect(g.gear[id].ready, `${id} ${at} ${name}`).toBe(!isRuledOut);
        const { detail } = describeGear(GEAR[id][at] ?? { goal, cash: 0 });
        const rules = goal.kind === 'lift' ? 'No slingshot, recall line, or outpost.' : 'No jerrycan, slingshot, recall line, or outpost.';
        expect(detail.includes(rules), detail).toBe(goal.kind === 'lift' || ('oneTank' in goal && goal.oneTank));
      }
    }
  });

  it('count rock of the right kind that the drill cut, on any trip and before the job opened', () => {
    const g = atStep('drill', 2);
    g.gear.drill.step = 1;
    visit(g, 5);
    for (let i = 0; i < 6; i++) digRight(g, rockCell(0));
    expect(g.rocksCut).toEqual([6, 0, 0, 0]);
    comeHome(g);
    finishGear(g, 'drill');
    collectGear(g, 'drill');
    expect(g.gear.drill).toEqual({ step: 2, count: 6, ready: false });
    const later = reload(g);
    later.upgrades.drill = 3;
    visit(later, 5);
    digRight(later, rockCell(1));
    later.items.cap = 1;
    for (let x = 19; x < 24; x++) setCell(later.world, x, 6, rockCell(0));
    visit(later, 5);
    expect(useItem(later, 'cap')).toBe(true);
    run(later, 1.5);
    expect(getCell(later.world, 20, 6)).toBe(CELL.empty);
    expect(later.gear.drill.count).toBe(6);
    expect(later.rocksCut).toEqual([6, 1, 0, 0]);
  });

  it('are ready at once when enough rock was cut before', () => {
    const g = atStep('drill', 2);
    g.rocksCut.splice(0, 2, 40, 40);
    g.upgrades.drill = 3;
    run(g, DT);
    expect(g.gear.drill.ready).toBe(true);
    collectGear(g, 'drill');
    expect(g.gear.drill).toEqual({ step: 3, count: 40, ready: true });
    collectGear(g, 'drill');
    expect(g.gear.drill).toEqual({ step: 4, count: 0, ready: false });
  });

  it('count light over the whole run, from its row down, and before the job opened', () => {
    const g = atStep('lamp', 1);
    const { goal } = GEAR.lamp[1] ?? {};
    if (goal?.kind !== 'light') throw new Error('no light');
    g.seen.fill(1, 0, goal.fromRow * WORLD.width);
    g.seen.fill(1, WORLD.soilRows * WORLD.width);
    comeHome(g);
    expect(g.gear.lamp).toEqual({ step: 1, count: 0, ready: false });
    visit(g, 60);
    const once = seenFrom(g, goal.fromRow).reduce((a, b) => a + b, 0);
    expect(once).toBeGreaterThan(100);
    expect(g.gear.lamp.count).toBe(0);
    comeHome(g);
    expect(g.gear.lamp.count).toBe(once);
    visit(g, 60);
    comeHome(g);
    expect(g.gear.lamp.count).toBe(once);
    visit(g, 90);
    comeHome(g);
    expect(g.gear.lamp.count).toBeGreaterThan(once + 100);
    const later = reload(g);
    run(later, DT);
    expect(later.gear.lamp).toEqual(g.gear.lamp);
    visit(later, 60);
    seenFrom(later, 0).fill(1);
    comeHome(later);
    expect(later.gear.lamp.ready).toBe(true);
    collectGear(later, 'lamp');
    expect(later.gear.lamp).toEqual({ step: 2, count: 0, ready: false });
    // The light from before the new lamp counts as soon as the driver has it.
    later.cash = 1e6;
    expect(buyPart(later, 'lamp')).toBe(true);
    expect(later.events).toEqual([{ kind: 'job', ready: true, text: 'Lamp job done. Collect at the board.' }]);
    expect(later.gear.lamp).toMatchObject({ step: 2, ready: true });
    expect(buyPart(later, 'lamp')).toBe(true);
    expect(later.events).toHaveLength(1);
    expect(later.gear.lamp).toMatchObject({ step: 2, ready: true });
    collectGear(later, 'lamp');
    expect(later.gear.lamp).toMatchObject({ step: 3, ready: true });
  });

  it('do not count for a rig that never came home', () => {
    const g = atStep('hull', 0);
    visit(g, 20);
    damageRig(g, maxHull(g), 'fall');
    expect(g.status.kind).toBe('wrecked');
    comeHome(g);
    expect(PART_IDS.some((id) => g.gear[id].ready)).toBe(false);
  });

  it('do not count for a rig that breaks on the ground of the town', () => {
    const g = atStep('hull', 0);
    work(g, { kind: 'damage', amount: 8, fromRow: 10 });
    g.rig.hull = 0.1;
    Object.assign(g.rig, { x: WORLD.spawnX, y: -4, vy: 40, grounded: false, action: { kind: 'free' } });
    run(g, 1);
    expect(g.status.kind).toBe('wrecked');
    expect(g.rig.y).toBeLessThan(0);
    expect(g.gear.hull.ready).toBe(false);
  });

  it('pay once, also through saving and loading', () => {
    for (const { id, at, cash, item } of STEPS) {
      const g = atStep(id, at);
      const items = item ? g.items[item] : 0;
      finishGear(g, id);
      const before = reload(g);
      const paid = collectGear(g, id);
      expect(paid).toBe(cash);
      expect(collectGear(g, id)).toBe(0);
      const after = reload(g);
      expect(after.gear[id].ready).toBe(false);
      expect(collectGear(after, id)).toBe(0);
      expect(collectGear(before, id)).toBe(cash);
      expect(collectGear(before, id)).toBe(0);
      for (const game of [g, after, before]) {
        expect(game.cash, `${id} ${at}`).toBe(20 + cash);
        expect(game.gear[id].step).toBe(at + 1);
        expect(game.stats).toMatchObject({ jobsDone: 1, jobPay: cash });
        if (item) expect(game.items[item]).toBe(items + 1);
      }
    }
  });

  it('pay more with the permanent upgrade for jobs, and never echoes', () => {
    const perks = { jobs: 2, dig: 0, fuel: 0, armor: 0, price: 0, kit: 0 };
    const g = createGame(1, perks);
    finishGear(g, 'bay');
    expect(collectGear(g, 'bay')).toBe(170);
    expect(g.echoes).toBe(0);
  });

  it('end after the last one, and one message says so', () => {
    for (const id of PART_IDS) {
      const g = atStep(id, 5);
      const last = radioFor(0).find((m) => m.trigger.kind === 'gearDone' && m.trigger.part === id);
      expect(last?.text.length).toBeLessThan(120);
      const sent = (): string[] => run(g, 0.1).flatMap((e) => (e.kind === 'radio' ? [e.message.id] : []));
      run(g, 0.1);
      finishGear(g, id);
      expect(sent()).toEqual([]);
      collectGear(g, id);
      expect(gearStep(g, id)).toBeNull();
      expect(sent()).toEqual([last?.id]);
      expect(sent()).toEqual([]);
      expect(collectGear(g, id)).toBe(0);
    }
  });

  it('are not the only ones with a message at the end', () => {
    const g = plainGame();
    const sent = (): string[] => run(g, 0.1).flatMap((e) => (e.kind === 'radio' ? [e.message.id] : []));
    run(g, 0.1);
    for (const [kind, id] of [['delivery', 'doneDelivery'], ['survey', 'doneSurvey'], ['gallery', 'doneGallery']] as const) {
      g.jobLevels[kind] = JOB_LEVEL.max;
      expect(sent()).toEqual([]);
      g.jobLevels[kind] = JOB_LEVEL.max + 1;
      expect(sent()).toEqual([id]);
      expect(sent()).toEqual([]);
    }
  });

  const texts = (events: readonly GameEvent[]): string[] => events.flatMap((e) => (e.kind === 'job' ? [e.text] : []));

  it('say once a trip that it is time to go home, also when the count goes up and down', () => {
    const g = atStep('bay', 0);
    const events: GameEvent[] = [];
    const load = (units: number): void => { g.cargo[0] = units; g.trip.mined[0] = units; events.push(...run(g, DT)); };
    visit(g, 6);
    for (const units of [7, 6, 7, 6, 7]) load(units);
    expect(texts(events)).toEqual(['Cargo bay job: now get home']);
    expect(gearToBringHome(g)).toEqual(['bay']);
    const later = reload(g);
    later.cargo[0] = 6;
    run(later, DT);
    later.cargo[0] = 7;
    expect(texts(run(later, DT))).toEqual([]);
    load(6);
    comeHome(g);
    expect(gearToBringHome(g)).toEqual([]);
    visit(g, 6);
    events.length = 0;
    for (const units of [7, 6, 7]) load(units);
    expect(texts(events)).toEqual(['Cargo bay job: now get home']);
  });

  it('share one message when several only need the way home at the same moment', () => {
    const g = atStep('bay', 0);
    visit(g, 6);
    Object.assign(g.gear, { hull: { step: 0, count: 0, ready: false } });
    g.upgrades.hull = 0;
    const goal = GEAR.hull[0]?.goal;
    if (goal?.kind !== 'damage') throw new Error('the first hull job asks for damage');
    g.trip.damage.fill(goal.amount);
    Object.assign(g.cargo, { 0: 7 });
    g.trip.mined[0] = 7;
    expect(texts(run(g, DT))).toEqual(['2 equipment jobs: now get home']);
    expect(texts(run(g, DT))).toEqual([]);
  });

  it('say once why a goal that was met does not count any more', () => {
    const outpost = { x: 20, row: 30 };
    const toDepth = (): Game => {
      const g = atStep('tank', 0);
      g.outposts.push(outpost);
      g.cargo[0] = 6;
      visit(g, 12);
      visit(g, 31);
      g.rig.fuel = 1;
      Object.assign(g.items, { jerrycan: 2, slingshot: 1, recall: 1 });
      expect(gearToBringHome(g)).toEqual(expect.arrayContaining(['engine', 'tank']));
      return g;
    };
    const rides: Record<string, (g: Game) => boolean> = {
      slingshot: (g) => useItem(g, 'slingshot'), recall: (g) => useItem(g, 'recall'), outpost: (g) => travel(g, outpost),
    };
    for (const [name, ride] of Object.entries(rides)) {
      const g = toDepth();
      expect(ride(g), name).toBe(true);
      g.events.length = 0;
      const said = texts(run(g, 0.05)).filter((text) => text.includes('next trip'));
      expect(said, name).toEqual(['2 equipment jobs: you got a ride. Try again next trip.']);
      expect(texts(run(g, 3)).filter((text) => text.includes('next trip')), name).toEqual([]);
    }
    const g = toDepth();
    expect(useItem(g, 'jerrycan')).toBe(true);
    expect(texts(run(g, 0.05))).toEqual(['Fuel tank job: jerrycan used. Try again next trip.']);
    expect(gearToBringHome(g)).not.toContain('tank');
    expect(gearToBringHome(g)).toContain('engine');
    // One that is done waits at the board, wherever the rig is.
    finishGear(g, 'engine');
    expect(gearToBringHome(g)).not.toContain('engine');
    g.rig.fuel = 1;
    expect(useItem(g, 'jerrycan')).toBe(true);
    expect(texts(run(g, 0.05))).toEqual([]);
    // Nothing is lost with a goal that was not met yet.
    const early = atStep('tank', 0);
    visit(early, 10);
    early.rig.fuel = 1;
    early.items.jerrycan = 1;
    expect(useItem(early, 'jerrycan')).toBe(true);
    expect(texts(run(early, 0.05))).toEqual([]);
  });

  it('list what is open and how far it is, for the pause menu', () => {
    const g = atStep('tank', 1);
    g.gear.hull.step = 1;
    g.gear.drill.step = 6;
    visit(g, 6);
    g.trip.tiles = 12;
    run(g, DT);
    const list = (game: Game): Record<string, string> => Object.fromEntries(openGearJobs(game).map(({ title, progress }) => [title, progress]));
    expect(list(g)).toMatchObject({ 'Dig 50 tiles on one tank': '12 of 50 tiles', 'Test the shield at 100\u00a0m': '30 of 100\u00a0m' });
    // The finished line and the one that waits for its part are not open.
    expect(openGearJobs(g)).toHaveLength(5);
    seenFrom(g, 10).fill(1, 0, 77);
    expect(list(g)['Light up 300 tiles from 50\u00a0m down']).toBe('77 of 300 tiles');
    g.rig.fuel = 1;
    g.items.jerrycan = 1;
    useItem(g, 'jerrycan');
    expect(list(g)['Dig 50 tiles on one tank']).toBe('Not on this trip. You had help.');
    comeHome(g);
    expect(list(g)['Test the shield at 100\u00a0m']).toBe('Last trip: 30 of 100\u00a0m');
    finishGear(g, 'bay');
    expect(list(g)['Bring home 7 units of ore']).toBe('Done. Collect your pay at the job board.');
  });

  it('say on the way that it is time to go home, and count several in one message', () => {
    const g = atStep('drill', 0);
    const events: string[] = [];
    visit(g, 14);
    g.trip.tiles = 25;
    for (const e of run(g, 1)) if (e.kind === 'job') events.push(e.text);
    expect(events).toEqual(['Drill job: now get home']);
    visit(g, 22);
    for (const e of comeHome(g)) if (e.kind === 'job') events.push(e.text);
    expect(events.slice(1)).toEqual(['3 equipment jobs done. Collect at the board.']);
  });
});

describe('the rewards and amounts', () => {
  it('ask for no more light than one shaft gives where the lamp of the job is bright', () => {
    GEAR.lamp.forEach(({ goal }, at) => {
      if (goal.kind !== 'light') throw new Error('no light');
      const g = atStep('lamp', at);
      const bright = LAMP_ROWS[at]?.bright ?? 0;
      for (let row = goal.fromRow; row < bright; row++) {
        putInCell(g, 20, row);
        look(g);
      }
      expect(seenFrom(g, goal.fromRow).reduce((sum, seen) => sum + seen, 0), `lamp ${at + 1}`).toBeGreaterThan(goal.count);
    });
  });

  it('grow with every step and stay below the price of the next part', () => {
    for (const { id, at, cash } of STEPS) {
      expect(cash, `${id} ${at}`).toBeGreaterThan(GEAR[id][at - 1]?.cash ?? 0);
      const next = PARTS[id].tiers[at + 1]?.price ?? Infinity;
      expect(cash, `${id} ${at}`).toBeLessThan(next);
    }
  });

  it('pay the dangerous lines most', () => {
    for (let at = 0; at < 6; at++) {
      const pay = (id: PartId): number => GEAR[id][at]?.cash ?? 0;
      const safe = Math.max(pay('drill'), pay('engine'), pay('tank'), at > 0 ? pay('bay') : 0);
      expect(pay('hull')).toBeGreaterThan(safe);
      if (at > 0) expect(pay('cooling')).toBeGreaterThan(safe);
    }
  });

  it('leave a careful driver alive', () => {
    for (const { id, at, goal } of STEPS) {
      const hull = PARTS.hull.tiers[at]?.value ?? 0;
      const cooling = PARTS.cooling.tiers[at]?.value ?? 0;
      if (goal.kind === 'damage') {
        expect(goal.amount / hull, `${id} ${at}`).toBeLessThanOrEqual(0.5);
        // Nobody can stop right at the goal. This is what it takes with the hardest falls.
        const fall = (RIG.terminalFall - RIG.safeLanding) * RIG.landingDamagePerSpeed;
        expect(Math.ceil(goal.amount / fall) * fall / hull, `${id} ${at} with falls`).toBeLessThan(0.55);
      }
      // Whatever counts for the job must not break the rig, also at the bottom.
      if (goal.kind === 'heat') for (const code of [CELL.magma, CELL.gas]) {
        const g = atStep('cooling', at);
        visit(g, 500, 5);
        for (let i = 0; i < goal.count; i++) { g.rig.hull = 1e6; digRight(g, code); }
        if (g.gear.cooling.count === 0) continue;
        const damage = g.trip.damage.reduce((sum, d) => sum + d, 0);
        expect(damage / hull, `${id} ${at} ${code === CELL.gas ? 'gas' : 'magma'}`).toBeLessThanOrEqual(0.7);
        expect(cooling).toBeGreaterThan(0);
      }
    }
  });

  it('fit the bay, the drill, and the ground', () => {
    const worlds = [1, 2, 3].map((seed) => createGame(seed).world);
    const inGround = (has: (tile: ReturnType<typeof tileOf>) => boolean): number =>
      Math.min(...worlds.map((world) => world.cells.reduce((sum, code) => sum + (has(tileOf(code)) ? 1 : 0), 0)));
    for (const { id, at, goal } of STEPS) {
      const g = atStep(id, at);
      const name = `${id} ${at}`;
      const bay = PARTS.bay.tiers[at]?.value ?? 0;
      if (goal.kind === 'units') expect(goal.count, name).toBeLessThan(baySize(g));
      if (goal.kind === 'kinds') expect(goal.count * goal.units, name).toBeLessThanOrEqual(0.65 * baySize(g));
      if (goal.kind === 'lift') expect(goal.units, name).toBeLessThanOrEqual(0.8 * bay);
      if (goal.kind === 'worth') expect(Math.max(...ORES.slice(0, at === 3 ? 6 : undefined).map((o) => o.value)) * baySize(g), name).toBeGreaterThan(1.5 * goal.cash);
      if (goal.kind === 'rock') {
        expect(ROCKS[goal.rock]?.minDrill, name).toBe(at);
        expect(inGround((tile) => tile.kind === 'rock' && tile.index === goal.rock), name).toBeGreaterThan(5 * goal.count);
      }
      // Less than the lamp shows in a few shafts, and less than two thirds of what is there.
      if (goal.kind === 'light') expect(goal.count, name).toBeLessThan(((WORLD.soilRows - goal.fromRow) * WORLD.width * 2) / 3);
      if (goal.kind === 'heat') expect(inGround((tile) => tile.kind === 'magma'), name).toBeGreaterThan(5 * goal.count);
    }
  });

  it('leave fuel for a detour in the jobs on one tank and for the cargo that has to fly', () => {
    for (const { id, at, goal } of STEPS) {
      const row = goal.kind === 'depth' && goal.oneTank ? goal.row : goal.kind === 'lift' ? goal.fromRow : null;
      if (row === null) continue;
      const g = plainGame();
      for (const part of PART_IDS) g.upgrades[part] = at;
      g.rig.fuel = maxFuel(g);
      g.rig.hull = maxHull(g);
      g.rig.x = 20.5;
      for (let i = 0; g.trip.deepest < row; i++) {
        if (i > 10_000) throw new Error(`${id} ${at} did not get down`);
        run(g, 0.05, { down: true });
      }
      // The ore of that depth is heavy. A driver on the way to a depth brings some home too.
      const rng = makeRng(at);
      const units = goal.kind === 'lift' ? goal.units : baySize(g) / 2;
      for (let i = 0; i < units; i++) {
        const ore = oreIndexAt(row, rng);
        g.cargo[ore] = (g.cargo[ore] ?? 0) + 1;
      }
      for (let i = 0; g.rig.y > -1; i++) {
        if (i > 10_000 || g.status.kind !== 'active') throw new Error(`${id} ${at} did not get home`);
        run(g, 0.05, { up: true });
      }
      expect(g.rig.fuel / maxFuel(g), `${id} ${at}`).toBeGreaterThan(0.25);
    }
  });
});

describe('a save with equipment jobs', () => {
  it('starts every line at the first job when the save is older, with parts and progress as they were', () => {
    const g = createGame(1);
    for (const id of PART_IDS) g.upgrades[id] = 3;
    g.cash = 5_000;
    const old = stored(g, (data) => { delete data['gear']; delete data['trip']; delete data['rocksCut']; });
    if (old.kind !== 'loaded') throw new Error(old.kind);
    expect(old.game.cash).toBe(5_000);
    expect(PART_IDS.map((id) => old.game.gear[id])).toEqual(PART_IDS.map(() => ({ step: 0, count: 0, ready: false })));
    expect(tierNeeded(old.game, 'drill')).toBeNull();
  });

  it('opens a new line at its first job when the save does not know the part', () => {
    const g = createGame(1);
    g.gear.drill.step = 2;
    const result = stored(g, (data) => { delete (data['gear'] as Record<string, unknown>)['bay']; });
    if (result.kind !== 'loaded') throw new Error(result.kind);
    expect(result.game.gear.bay).toEqual({ step: 0, count: 0, ready: false });
    expect(result.game.gear.drill.step).toBe(2);
  });

  it('keeps counters within what is possible, and loses only the line that is damaged', () => {
    const g = createGame(1);
    g.cash = 777;
    g.gear.hull = { step: 2, count: 3, ready: false };
    g.upgrades.hull = 2;
    const load = (line: unknown): Game => reload(g, (data) => { (data['gear'] as Record<string, unknown>)['drill'] = line; });
    // A finished line stays finished, so it cannot pay again.
    expect(load({ step: 99, count: 5, ready: true }).gear.drill).toEqual({ step: 6, count: 5, ready: false });
    for (const line of [{ step: 1, count: 60, ready: true }, { step: 1, count: 'many', ready: false }, { count: 3 }, 7, null]) {
      const later = load(line);
      expect(later.gear.drill, JSON.stringify(line)).toEqual({ step: 0, count: 0, ready: false });
      expect(later.gear.hull).toEqual(g.gear.hull);
      expect(later.cash).toBe(777);
    }
  });

  it('from before the shield jobs asked for a hull keeps the pay, and counts nothing for a job that is closed now', () => {
    const g = atStep('cooling', 3);
    g.upgrades.hull = 2;
    g.gear.cooling = { step: 3, count: 3, ready: true };
    const done = reload(g);
    expect(done.gear.cooling).toEqual(g.gear.cooling);
    expect(tierNeeded(done, 'cooling')).toBeNull();
    expect(collectGear(done, 'cooling')).toBeGreaterThan(0);
    visit(g, 210);
    g.trip.heat = 3;
    g.gear.cooling.ready = false;
    const below = reload(g);
    expect(below.gear.cooling).toEqual({ step: 3, count: 0, ready: false });
    expect(gearToBringHome(below)).not.toContain('cooling');
  });

  it('loses only the part of the save that is damaged, and counts nothing for it', () => {
    const g = atStep('tank', 0);
    g.cash = 777;
    g.rocksCut[1] = 9;
    visit(g, 16);
    g.cargo[0] = 3;
    run(g, DT);
    expect(g.gear.tank.count).toBeGreaterThanOrEqual(15);
    const fresh = PART_IDS.map(() => ({ step: 0, count: 0, ready: false }));
    for (const bad of [undefined, null, 'x', 7, []]) {
      const noGear = reload(g, (data) => { data['gear'] = bad; });
      expect(noGear).toMatchObject({ cash: 777, rocksCut: [0, 9, 0, 0] });
      expect(PART_IDS.map((id) => noGear.gear[id])).toEqual(fresh);
      if (Array.isArray(bad)) continue;
      expect(reload(g, (data) => { data['rocksCut'] = bad; })).toMatchObject({ cash: 777, rocksCut: [0, 0, 0, 0], trip: g.trip });
    }
    for (const change of [{ deepest: null }, { mined: 'x' }, { away: true, damage: undefined }]) {
      const later = reload(g, (data) => { Object.assign(data['trip'] as object, change); });
      expect(later).toMatchObject({ cash: 777, rocksCut: [0, 9, 0, 0] });
      expect(later.rig.y).toBeCloseTo(g.rig.y);
      expect(run(later, DT).filter((e) => e.kind === 'job')).toEqual([]);
      // Nobody knows what help the trip had, so the rest of it does not count as a flight on one tank.
      comeHome(later);
      expect(later.gear.tank, JSON.stringify(change)).toEqual({ step: 0, count: 0, ready: false });
      expect(later.gear.engine.ready).toBe(false);
    }
    // A save from before the trip kept what it had said.
    const older = reload(g, (data) => { Object.assign(data['trip'] as object, { told: undefined }); });
    expect(older.trip).toEqual({ ...g.trip, told: [] });
  });

  it('keeps what a line has when the driver buys the next part', () => {
    const g = createGame(1);
    g.cash = 1e6;
    g.gear.drill.step = 1;
    for (let tier = 1; tier <= 2; tier++) expect(buyPart(g, 'drill')).toBe(true);
    sellAll(g);
    expect(reload(g).gear.drill).toEqual({ step: 1, count: 0, ready: false });
    expect(partValue(g, 'drill')).toBe(PARTS.drill.tiers[2]?.value);
  });
});

describe('the words of an equipment job', () => {
  it('fit a narrow phone', () => {
    for (const { id, at, goal, cash, item } of STEPS) {
      const { title, detail } = describeGear({ goal, cash, ...(item && { item }) });
      expect(title.length, `${id} ${at} ${title}`).toBeLessThanOrEqual(46);
      expect(detail.length, `${id} ${at} ${detail}`).toBeLessThanOrEqual(80);
      expect(describeGearProgress({ goal, cash }, 1e9).length).toBeLessThanOrEqual(44);
    }
  });
});
