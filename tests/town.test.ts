import { describe, expect, it } from 'vitest';
import { BURN, RIG, TOWN_RESERVE, WORLD } from '../src/config';
import { BUILDINGS } from '../src/data/buildings';
import { PARTS } from '../src/data/parts';
import { step } from '../src/sim/game';
import { placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { baySize, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, layFoundations, setCell } from '../src/sim/world';
import { DT, plainGame, run } from './helpers';
import { steer, type Pilot } from './pilot';

const DEPOT = 6.5;
const COLUMNS = Array.from({ length: WORLD.width }, (_, x) => x);

/** A town with its foundations. The driver may have dug a shaft wherever the ground allows it. */
function town(shafts: boolean): Game {
  const g = plainGame();
  layFoundations(g.world);
  if (!shafts) return g;
  for (const x of COLUMNS) {
    if (getCell(g.world, x, 0) === CELL.foundation) continue;
    for (let y = 0; y < 30; y++) setCell(g.world, x, y, CELL.empty);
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

  it('gets no fuel for free, however often it digs, climbs out, and loads the game', () => {
    let g = plainGame();
    Object.assign(g.rig, { x: 17.5, fuel: 1.5 });
    let { fuel } = g.rig;
    const pilots: [Pilot, (seconds: number) => boolean][] = [
      [() => ({ down: true }), () => g.rig.action.kind === 'digging'],
      [() => ({}), () => g.rig.action.kind === 'free'],
      [() => ({ up: true, left: g.rig.y < -0.5 }), () => g.rig.y < -1 && g.rig.x < 16],
      [() => ({}), () => g.rig.grounded],
      [() => ({ right: true }), () => g.rig.x > 17.2],
    ];
    for (let round = 0; round < 20 && g.status.kind === 'active'; round++) for (const [pilot, until] of pilots) {
      steer(g, pilot, until);
      expect(g.rig.fuel).toBeLessThanOrEqual(fuel);
      ({ fuel } = g.rig);
      if (g.status.kind !== 'active') break;
      const text = serialize(g);
      const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
      if (loaded.kind !== 'loaded') throw new Error('the save did not load');
      g = loaded.game;
    }
    expect(g.status).toEqual({ kind: 'wrecked', cause: 'fuel' });
    expect(g.stats.tilesDug).toBeLessThan(1.5 / (BURN.dig * 0.75) + 1);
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

  it('still runs out when the rig digs near town, or flies further down', () => {
    const lost = (y: number, input: Partial<Controls>): Game => {
      const g = town(true);
      setCell(g.world, 17, 6, CELL.soil);
      Object.assign(g.rig, { x: 17.5, y, fuel: 0.2, hull: 1e9 });
      run(g, 3, input);
      return g;
    };
    expect(lost(5, { down: true }).status).toEqual({ kind: 'wrecked', cause: 'fuel' });
    expect(lost(5, { up: true }).status).toEqual({ kind: 'active' });
    expect(lost(TOWN_RESERVE.rows + 4, { up: true }).status).toEqual({ kind: 'wrecked', cause: 'fuel' });
  });
});
