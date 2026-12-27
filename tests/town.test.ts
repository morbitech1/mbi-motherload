import { describe, expect, it } from 'vitest';
import { BURN, RIG, TOWN_RESERVE, WORLD } from '../src/config';
import { BUILDINGS } from '../src/data/buildings';
import { PARTS } from '../src/data/parts';
import { NO_PERKS, PERKS, type PerkLevels } from '../src/data/perks';
import { ROCKS } from '../src/data/rocks';
import { step } from '../src/sim/game';
import { placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { baySize, maxHull, NO_INPUT, type Game } from '../src/sim/state';
import { CELL, oreCell, rockCell } from '../src/sim/tiles';
import { getCell, layFoundations, setCell } from '../src/sim/world';
import { DT, plainGame, putInCell, run } from './helpers';
import { steer, type Pilot } from './pilot';

const DEPOT = 6.5;
const COLUMNS = Array.from({ length: WORLD.width }, (_, x) => x);

/** A town with its foundations. The driver may have dug a shaft wherever the ground allows it. */
function town(shafts: boolean, depth = 30): Game {
  const g = plainGame();
  layFoundations(g.world);
  if (!shafts) return g;
  for (const x of COLUMNS) {
    if (getCell(g.world, x, 0) === CELL.foundation) continue;
    for (let y = 0; y < depth; y++) setCell(g.world, x, y, CELL.empty);
  }
  return g;
}

/** Drives to the depot, and flies over every shaft on the way. */
function driveToDepot(g: Game): void {
  const isShaft = (x: number): boolean => getCell(g.world, Math.floor(x), 0) === CELL.empty;
  for (let t = 0; t < 60 && g.status.kind === 'active'; t += DT) {
    const gap = DEPOT - g.rig.x;
    if (Math.abs(gap) < 1 && g.rig.grounded) return;
    const overShaft = isShaft(g.rig.x + Math.sign(gap) * 1.2) || isShaft(g.rig.x - RIG.halfWidth) || isShaft(g.rig.x + RIG.halfWidth);
    step(g, { ...NO_INPUT, left: gap < 0, right: gap > 0, up: overShaft && g.rig.y > -1.5 }, DT);
  }
}

function expectAtDepot(g: Game, from: string): void {
  expect(g.status, from).toEqual({ kind: 'active' });
  expect(Math.abs(g.rig.x - DEPOT), from).toBeLessThan(1);
  expect(g.rig.grounded, from).toBe(true);
}

it('has the depot where these tests drive', () => {
  const depot = BUILDINGS.find((b) => b.id === 'depot');
  expect(depot && depot.x + depot.width / 2).toBe(DEPOT);
});

describe.each([['flat ground', false], ['a shaft in every gap', true]])('a rig in town with an almost empty tank, and %s', (_, shafts) => {
  it.each(PARTS.engine.tiers.map((_, engine) => engine))('gets to the depot from everywhere with engine %i, light or full', (engine) => {
    const g = town(shafts);
    g.upgrades.engine = engine;
    for (const x of COLUMNS) for (const fuel of [0, 0.01, 0.2]) for (const full of [false, true]) {
      if (getCell(g.world, x, 0) === CELL.empty) continue;
      g.cargo[8] = full ? baySize(g) : 0;
      placeRig(g, x + 0.5, -RIG.halfHeight);
      Object.assign(g.rig, { grounded: true, fuel });
      driveToDepot(g);
      expectAtDepot(g, `from ${x} with ${fuel} L`);
      expect(g.rig.fuel).toBe(fuel);
    }
  });

  it.each([0, 0.2])('gets there from an old save with %d L', (fuel) => {
    const data = JSON.parse(serialize(town(shafts)));
    data.rig = { x: 36.5, fuel, hull: 20 };
    const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
    if (loaded.kind !== 'loaded') throw new Error('the save did not load');
    driveToDepot(loaded.game);
    expectAtDepot(loaded.game, 'from the bunkhouse');
  });
});

describe('a rig that slips into a shaft in town', () => {
  it.each(PARTS.engine.tiers.map((_, engine) => engine))('gets out and to the depot with almost no fuel, engine %i', (engine) => {
    const g = town(true);
    g.upgrades.engine = engine;
    for (const fuel of [0, 0.02, 0.2]) for (const full of [false, true]) {
      g.cargo[8] = full ? baySize(g) : 0;
      placeRig(g, WORLD.spawnX, -RIG.halfHeight);
      Object.assign(g.rig, { grounded: true, fuel });
      g.rig.hull = 1e9;
      steer(g, () => ({ left: true }), () => g.rig.y > 0.1);
      steer(g, () => ({}), (seconds) => seconds >= 0.6);
      expect(g.rig.y).toBeGreaterThan(2);
      driveToDepot(g);
      expectAtDepot(g, `with ${fuel} L, ${full ? 'full' : 'empty'}`);
      expect(g.rig.fuel).toBe(fuel);
    }
  });

  it.each([1, 2, 3, 6, 11])('does not start a dig that would end the run while the key is still down, %i tiles deep', (depth) => {
    for (const engine of [0, 5]) for (const fuel of [0, 0.05, 0.2, 0.25]) for (const held of [0.4, 1, 8]) {
      const from = `engine ${engine}, ${fuel} L, held for ${held} s`;
      const g = town(true, depth);
      g.upgrades.engine = engine;
      placeRig(g, WORLD.spawnX, -RIG.halfHeight);
      Object.assign(g.rig, { grounded: true, fuel });
      steer(g, () => ({ left: true }), () => g.rig.y > 0);
      steer(g, () => ({ left: true }), (seconds) => seconds >= held);
      expect(g.rig.y, from).toBeGreaterThan(0);
      driveToDepot(g);
      expectAtDepot(g, from);
      expect(g.rig.fuel).toBe(fuel);
      expect(g.stats.tilesDug).toBe(0);
    }
  });

  it('gets no fuel for free, however often it digs, climbs out, and loads the game', () => {
    let g = plainGame();
    Object.assign(g.rig, { x: 17.5, fuel: 1.5 });
    let { fuel } = g.rig;
    const pilots: [Pilot, (seconds: number) => boolean][] = [
      [() => ({ down: true }), (seconds) => g.rig.action.kind === 'digging' || seconds > 1],
      [() => ({}), () => g.rig.action.kind === 'free'],
      [() => ({ up: true, left: g.rig.y < -0.5 }), () => g.rig.y < -1 && g.rig.x < 16],
      [() => ({}), () => g.rig.grounded],
      [() => ({ right: true }), () => g.rig.x > 17.2],
    ];
    for (let round = 0; round < 20; round++) for (const [pilot, until] of pilots) {
      steer(g, pilot, until);
      expect(g.rig.fuel).toBeLessThanOrEqual(fuel);
      ({ fuel } = g.rig);
      const text = serialize(g);
      const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
      if (loaded.kind !== 'loaded') throw new Error('the save did not load');
      g = loaded.game;
      g.rig.hull = maxHull(g); // It falls into its own shaft each time.
    }
    expect(g.status).toEqual({ kind: 'active' });
    expect(fuel).toBeLessThan(BURN.dig);
    expect(g.stats.tilesDug).toBeGreaterThan(1);
    expect(g.stats.tilesDug).toBeLessThan(1.5 / (BURN.dig * 0.75) + 1);
  });
});

describe('a dig near town', () => {
  type Dig = readonly [name: string, cell: number, drill: number, perks: Partial<PerkLevels>];
  const DIGS: readonly Dig[] = [
    ...PARTS.drill.tiers.map((tier, drill): Dig => [`soil with ${tier.name}`, CELL.soil, drill, {}]),
    ...ROCKS.flatMap((rock, i) => [...new Set([rock.minDrill, PARTS.drill.tiers.length - 1])].map((drill): Dig => [`${rock.name} with drill ${drill}`, rockCell(i), drill, {}])),
    ['ore', oreCell(0), 0, {}],
    ['soil with the perk for digging', CELL.soil, 1, { dig: 1 }],
    ['soil with the perk for fuel', CELL.soil, 1, { fuel: 1 }],
    ['rock with the best of both perks', rockCell(0), 5, { dig: PERKS.dig.levels.length, fuel: PERKS.fuel.levels.length }],
  ];

  /** The rig stands at the wall, so that it digs at the first step. */
  function ready([, cell, drill, perks]: Dig, row: number, fuel: number): Game {
    const g = plainGame();
    Object.assign(g, { perks: { ...NO_PERKS, ...perks } });
    g.upgrades.drill = drill;
    putInCell(g, 10, row);
    setCell(g.world, 9, row, cell);
    setCell(g.world, 10, row + 1, cell);
    Object.assign(g.rig, { x: 10 + RIG.halfWidth, fuel });
    return g;
  }

  it.each(DIGS.map((dig) => [dig[0], dig] as const))('starts when the tank can finish it, and only then: %s', (_, dig) => {
    for (const row of [0, TOWN_RESERVE.rows - 1]) for (const input of [{ left: true }, { down: true }]) {
      const rich = ready(dig, row, 12);
      let after = 12;
      steer(rich, () => {
        if (rich.rig.action.kind === 'digging') after = rich.rig.fuel;
        return input;
      }, () => rich.stats.tilesDug > 0);
      const burned = 12 - after;
      expect(burned).toBeGreaterThan(0.01);

      const enough = ready(dig, row, burned + 0.004);
      steer(enough, () => input, (seconds) => enough.stats.tilesDug > 0 || seconds > 10);
      expect(enough.status, 'with just enough').toEqual({ kind: 'active' });
      expect(enough.stats.tilesDug).toBe(1);

      const short = ready(dig, row, burned - 0.001);
      const events = run(short, 5, input);
      expect(short.status, 'with a drop too little').toEqual({ kind: 'active' });
      expect(short.stats.tilesDug).toBe(0);
      expect(short.rig.fuel).toBeGreaterThanOrEqual(Math.min(burned - 0.001, TOWN_RESERVE.liters));
      expect(events.map((event) => event.kind)).toContain('digRefused');
    }
  });

  it('is the only one that is refused: further down, a dig still takes the last drop', () => {
    const g = ready(['soil', CELL.soil, 0, {}], TOWN_RESERVE.rows, 0.1);
    const events = run(g, 1, { left: true }).map((event) => event.kind);
    expect(events).toContain('digStart');
    expect(events).not.toContain('digRefused');
    expect(g.status).toEqual({ kind: 'wrecked', cause: 'fuel' });
  });
});

describe('fuel in town', () => {
  it('lasts while the rig stands or drives', () => {
    const g = plainGame();
    run(g, 600);
    run(g, 5, { left: true });
    run(g, 5, { right: true });
    expect(g.rig.fuel).toBe(12);
  });

  it('burns in the air, down to a small rest', () => {
    const g = plainGame();
    run(g, 1, { up: true });
    expect(g.rig.fuel).toBeLessThan(11.8);
    run(g, 60, { up: true });
    expect(g.rig.fuel).toBe(TOWN_RESERVE.liters);
  });

  it('burns during a dig, also the last bit', () => {
    const g = plainGame();
    g.rig.x = 10.5;
    run(g, 0.5, { down: true });
    expect(g.rig.fuel).toBeLessThan(11.9);
    g.rig.fuel = 0.05;
    run(g, 1, { down: true });
    expect(g.status).toEqual({ kind: 'wrecked', cause: 'fuel' });
  });

  it('still runs out when the rig flies further down', () => {
    const climb = (y: number): Game => {
      const g = town(true);
      Object.assign(g.rig, { x: 17.5, y, fuel: 0.2, hull: 1e9 });
      run(g, 3, { up: true });
      return g;
    };
    expect(climb(5).status).toEqual({ kind: 'active' });
    expect(climb(16).status).toEqual({ kind: 'wrecked', cause: 'fuel' });
  });
});
