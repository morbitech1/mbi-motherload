import { describe, expect, it } from 'vitest';
import { RIG, TOWN_RESERVE } from '../src/config';
import { NO_PERKS, perkValue } from '../src/data/perks';
import { CEILING } from '../src/sim/arena';
import { stateOf } from '../src/sim/augments/level';
import { askFlip } from '../src/sim/flip';
import { step } from '../src/sim/game';
import { fuelHome, fuelToTurnBack, FuelWatch } from '../src/sim/home';
import { baySize, createGame, maxFuel, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { DT, plainGame, putInCell, run, until, withAugment } from './helpers';
import { digAbout, flyHome, steer } from './pilot';

function open(g: Game, fromX: number, fromY: number, toX: number, toY: number): void {
  for (let y = fromY; y <= toY; y++) for (let x = fromX; x <= toX; x++) setCell(g.world, x, y, CELL.empty);
}

/** A rig at the bottom of a straight shaft, 60 rows deep. */
function inShaft(): Game {
  const g = plainGame();
  open(g, 10, 0, 10, 59);
  putInCell(g, 10, 59);
  return g;
}

describe('a turn that the driver has made', () => {
  it('counts as burnt already, so the driver hears in time to turn back', () => {
    const g = inShaft();
    g.bossesBeaten = 4;
    Object.assign(g.upgrades, { tank: 5 });
    g.rig.fuel = 20;
    const before = fuelToTurnBack(g);
    askFlip(g);
    step(g, NO_INPUT, DT);
    const [at, fuel] = [fuelToTurnBack(g), g.rig.fuel];
    expect(at).toBeGreaterThan(before + 2);
    // Somebody holds the rig in its place, because the way home gets shorter otherwise.
    const { y } = g.rig;
    while (g.flip.pull < 0) { step(g, NO_INPUT, DT); g.rig.y = y; }
    expect(fuel - g.rig.fuel).toBeGreaterThan(at - before - 0.1);
    expect(fuelToTurnBack(g)).toBeCloseTo(before, 1);
  });
});

describe('the fuel for the way home', () => {
  it('is what the climb through a straight shaft burns', () => {
    const g = inShaft();
    g.rig.fuel = 12;
    const need = fuelHome(g);
    while (g.rig.y > 0) step(g, { ...NO_INPUT, up: true }, DT);
    expect(12 - g.rig.fuel).toBeGreaterThan(need * 0.97);
    expect(12 - g.rig.fuel).toBeLessThan(need * 1.1);
  });

  it('is nothing in town, and more with a load', () => {
    const g = plainGame();
    expect(fuelHome(g)).toBe(0);
    const deep = inShaft();
    const empty = fuelHome(deep);
    deep.cargo[3] = 8;
    expect(fuelHome(deep)).toBeGreaterThan(empty * 1.5);
  });

  it('counts the cells sideways too', () => {
    const g = inShaft();
    const straight = fuelHome(g);
    open(g, 10, 59, 30, 59);
    putInCell(g, 30, 59);
    expect(fuelHome(g)).toBeGreaterThan(straight + 0.5);
  });

  it.each([['above', 50], ['below', 68]])('leads to an outpost %s the rig when the way there is open', (_, row) => {
    const g = inShaft();
    open(g, 10, 0, 10, 68);
    g.outposts.push({ x: 10, row });
    const toOutpost = fuelHome(g);
    expect(toOutpost).toBeGreaterThan(0);
    g.outposts.length = 0;
    expect(toOutpost).toBeCloseTo(fuelHome(g) * (9 / 60), 2);
  });

  it('ignores an outpost behind solid ground', () => {
    const g = inShaft();
    const toSurface = fuelHome(g);
    setCell(g.world, 12, 59, CELL.empty);
    g.outposts.push({ x: 12, row: 59 });
    expect(fuelHome(g)).toBe(toSurface);
    setCell(g.world, 11, 59, CELL.empty);
    expect(fuelHome(g)).toBeLessThan(toSurface / 10);
  });

  it('counts straight up when nothing open leads anywhere', () => {
    const g = inShaft();
    const toSurface = fuelHome(g);
    setCell(g.world, 10, 5, CELL.soil);
    expect(fuelHome(g)).toBeGreaterThan(toSurface * 0.95);
  });
});

/** Presses Up twice on the ground. */
function launch(g: Game): void {
  run(g, 0.4);
  for (const up of [true, false, true, false]) run(g, 0.07, { up });
  expect(stateOf(g, 'rocket').flight).not.toBeNull();
}

describe('the fuel for the way to where the Pipeline fills the tank', () => {
  /** The same rig in the same place without the line is 60 rows below the surface. */
  const rows = (count: number): number => (fuelHome(inShaft()) / 60) * count;

  it.each([[3, 10], [5, 25], [6, 25]])('is nothing within reach of town at tier %i, which is %i tiles, and the whole way outside', (tier, tiles) => {
    const g = withAugment(inShaft(), 'pipeline', tier);
    putInCell(g, 10, tiles + 2);
    expect(Math.abs(fuelHome(g) - rows(tiles + 2.5))).toBeLessThan(rows(0.6));
    putInCell(g, 10, tiles - 1);
    expect(fuelHome(g)).toBe(0);
  });

  it('ends where the line of tier 6 begins, in the row of the deepest outpost, and has 25 rows to spare', () => {
    const g = withAugment(inShaft(), 'pipeline', 6);
    g.outposts.push({ x: 39, row: 30 });
    expect(fuelHome(g)).toBeCloseTo(rows(59 - 30 + 25), 2);
    setCell(g.world, 10, 50, CELL.soil);
    expect(fuelHome(g) / rows(1), 'with no open way to anywhere').toBeCloseTo(59.64 - 30 + 25, 1);
  });

  it.each([3, 5])('goes on up to town past the line of an outpost at tier %i, which may not fill enough on the way', (tier) => {
    const g = withAugment(inShaft(), 'pipeline', tier);
    g.outposts.push({ x: 14, row: tier === 3 ? 30 : 9 });
    expect(fuelHome(g)).toBeCloseTo(rows(60), 2);
  });

  it('is nothing next to an outpost behind solid ground, but only within reach of it', () => {
    const g = withAugment(inShaft(), 'pipeline', 3);
    const toTown = fuelHome(g);
    g.outposts.push({ x: 24, row: 59 });
    expect(fuelHome(g)).toBe(toTown);
    g.outposts.push({ x: 20, row: 59 });
    expect(fuelHome(g)).toBe(0);
  });

});

describe('the fuel for the way home with the Rocket', () => {
  /** A rig at the end of a gallery that is 20 tiles long, with solid ground above. */
  function inGallery(tier: number): Game {
    const g = withAugment(inShaft(), 'rocket', tier);
    open(g, 10, 59, 30, 59);
    putInCell(g, 30, 59);
    g.tremorIn = 1e9;
    return g;
  }
  /** What the same rig needs at the bottom of a straight shaft. */
  const straight = (tier: number): number => { const g = withAugment(inShaft(), 'rocket', tier); return fuelHome(g); };

  it('is for the open way below tier 6, and straight up through the ground at tier 6', () => {
    expect(fuelHome(inGallery(5))).toBeGreaterThan(straight(5) * 1.2);
    expect(fuelHome(inGallery(6))).toBeCloseTo(straight(6), 2);
  });

  it('counts the ore on the way, and is what a launch burns', () => {
    const g = inGallery(6);
    Object.assign(g.upgrades, { tank: 3, bay: 3 });
    g.rig.fuel = maxFuel(g);
    const empty = fuelHome(g);
    for (let y = 20; y < 58; y += 1) setCell(g.world, 30, y, oreCell(3));
    const need = fuelHome(g);
    expect(need).toBeGreaterThan(empty * 1.1);
    const { fuel } = g.rig;
    launch(g);
    until(g, () => stateOf(g, 'rocket').flight === null);
    expect(g.rig.y).toBeLessThan(0);
    expect(fuel - g.rig.fuel).toBeGreaterThan(need * 0.95);
    expect(fuel - g.rig.fuel).toBeLessThan(need * 1.15);
  });

  it('counts only as much ore on the way as fits in the bay', () => {
    const g = inGallery(6);
    const ore = (rows: number): number => {
      for (let y = 57; y > 57 - rows; y--) setCell(g.world, 30, y, oreCell(3));
      return fuelHome(g);
    };
    const full = ore(baySize(g));
    expect(full).toBeGreaterThan(straight(6) * 1.02);
    expect(ore(40)).toBe(full);
  });

  it('ends at an outpost that is closer by the open way', () => {
    const g = inGallery(6);
    g.outposts.push({ x: 27, row: 59 });
    expect(fuelHome(g)).toBeLessThan(straight(6) / 10);
  });

  it('is for a launch to town when the open way to an outpost is longer than that', () => {
    const g = inGallery(6);
    open(g, 10, 59, 10, 112);
    g.outposts.push({ x: 10, row: 112 });
    expect(fuelHome(g)).toBeCloseTo(straight(6), 2);
    g.rig.fuel = fuelToTurnBack(g) * 0.95;
    expect(new FuelWatch().look(g)).toBe('launch');
  });

  // At tier 6, the line begins 25 rows below the outpost, goes on up to town, and has 25 rows to spare.
  it.each([[3, 60], [5, 60], [6, 4 + 25]])('with a Pipeline of tier %i is for %i rows, because the Rocket only flies past the line of an outpost', (tier, rows) => {
    const g = withAugment(inGallery(6), 'pipeline', tier);
    g.outposts.push({ x: 32, row: 30 });
    expect(fuelHome(g)).toBeCloseTo((straight(6) / 60) * rows, 2);
  });

  it.each([5, 6])('counts what a Magnet of tier %i pulls in on the way', (tier) => {
    const g = createGame(tier);
    Object.assign(g.upgrades, { tank: 5, bay: tier - 1, drill: 5 });
    withAugment(g, 'rocket', 6);
    g.tremorIn = 1e9;
    setCell(g.world, 20, 351, CELL.soil);
    putInCell(g, 20, 350);
    const without = fuelHome(g);
    withAugment(g, 'magnet', tier);
    g.rig.fuel = maxFuel(g);
    run(g, 0.4);
    const [need, { fuel }] = [fuelHome(g), g.rig];
    expect(need).toBeGreaterThan(without * 1.15);
    launch(g);
    until(g, () => stateOf(g, 'rocket').flight === null);
    expect(g.rig.y).toBeLessThan(0);
    expect(fuel - g.rig.fuel).toBeGreaterThan(need * 0.9);
    expect(fuel - g.rig.fuel).toBeLessThan(need * 1.1);
  });

  it('is for the open way in the chamber of a boss, where the Rocket stops at the ceiling', () => {
    const need = (isRocket: boolean, row: number): number => {
      const g = plainGame();
      g.upgrades.engine = 5;
      if (isRocket) withAugment(g, 'rocket', 6);
      open(g, 10, 0, 10, 99);
      open(g, 10, 99, 30, 99);
      open(g, 30, 99, 30, CEILING - 1);
      putInCell(g, 30, row);
      return fuelHome(g);
    };
    expect(need(true, CEILING + 2)).toBe(need(false, CEILING + 2));
    expect(need(true, CEILING - 2)).toBeLessThan(need(false, CEILING - 2));
  });
});

describe('what the player hears with augments', () => {
  it('names the Rocket when the fuel counts on a launch through the ground', () => {
    const at = (tier: number): ReturnType<FuelWatch['look']> => {
      const g = withAugment(inShaft(), 'rocket', tier);
      g.rig.fuel = fuelToTurnBack(g) * 0.95;
      return new FuelWatch().look(g);
    };
    expect([at(5), at(6)]).toEqual(['turnBack', 'launch']);
  });

  it('names the outpost when the fuel is for the way to there, and the Rocket would fly past it', () => {
    const at = (tier: number): ReturnType<FuelWatch['look']> => {
      const g = withAugment(inShaft(), 'rocket', tier);
      g.outposts.push({ x: 10, row: 45 });
      g.rig.fuel = fuelToTurnBack(g) * 0.95;
      return new FuelWatch().look(g);
    };
    expect([at(2), at(3), at(5), at(6)]).toEqual(['turnBack', 'turnBack', 'outpost', 'outpost']);
  });

  it.each([[5, 1.3, []], [6, 1.3, []], [5, 0.8, ['outpost', 'turnBack']], [6, 0.8, ['outpost']]])(
    'comes during a launch at tier %i past an outpost only if the fuel does not last to town, with %f times as much as that takes', (tier, share, heard) => {
      const g = withAugment(inShaft(), 'rocket', tier);
      const toTown = fuelHome(g);
      g.outposts.push({ x: 10, row: 40 });
      run(g, 0.4);
      g.rig.fuel = toTown * share;
      const watch = new FuelWatch();
      expect(watch.look(g)).toBe('outpost');
      launch(g);
      const news = new Set<ReturnType<FuelWatch['look']>>();
      let steps = 0;
      until(g, () => { if (steps++ % 10 === 0) news.add(watch.look(g)); return g.status.kind !== 'active' || g.rig.y < 2; });
      expect([...news].filter((one) => one !== null && one !== 'low')).toEqual(heard);
      expect(g.status.kind).toBe(share > 1 ? 'active' : 'wrecked');
    },
  );

  it('comes to a Rocket of tier 6 that flew up and then goes aside, which is no way home', () => {
    const g = withAugment(inShaft(), 'rocket', 6);
    open(g, 10, 50, 30, 50);
    const watch = new FuelWatch();
    g.rig.fuel = fuelToTurnBack(g) + 1;
    expect(watch.look(g)).toBeNull();
    putInCell(g, 10, 50);
    g.rig.fuel = fuelToTurnBack(g) * 0.9;
    expect(watch.look(g), 'on the way up').toBeNull();
    expect(watch.look(g), 'during a rest on the way').toBeNull();
    putInCell(g, 12, 50);
    expect(watch.look(g)).toBe('launch');
    expect(watch.look(g), 'once is enough').toBeNull();
    putInCell(g, 13, 50);
    expect(watch.look(g), 'until the rig goes on').toBe('launch');
  });

  it('is nothing about the fuel where the Pipeline fills the tank', () => {
    const at = (x: number, tier: number): ReturnType<FuelWatch['look']> => {
      const g = withAugment(inShaft(), 'pipeline', tier);
      g.outposts.push({ x, row: 59 });
      g.rig.fuel = 1;
      return new FuelWatch().look(g);
    };
    expect([at(18, 2), at(18, 3), at(25, 3), at(25, 5)]).toEqual(['turnBack', null, 'turnBack', null]);
  });

  /** Digs about in a real world until the game says to turn back, and for 3 seconds more. */
  function digUntilTold(g: Game, seed: number): ReturnType<FuelWatch['look']> {
    Object.assign(g.rig, { hull: 1e9 });
    const pilot = digAbout(makeRng(seed));
    const watch = new FuelWatch();
    let steps = 0;
    let news: ReturnType<FuelWatch['look']> = null;
    steer(g, pilot, () => {
      if (steps++ % 30 === 0) news = watch.look(g);
      return news === 'turnBack' || news === 'launch' || g.rig.y > CEILING - 10;
    });
    steer(g, pilot, (seconds) => seconds >= 3);
    return news;
  }

  it.each([1, 2, 3, 4])('comes early enough for a launch home at tier 6 (%i)', (seed) => {
    const g = withAugment(createGame(seed), 'rocket', 6);
    Object.assign(g.upgrades, { tank: 5, drill: 5, bay: 5 });
    g.tremorIn = 1e9;
    open(g, 18, 0, 18, 120);
    putInCell(g, 18, 120);
    g.rig.fuel = 25;
    expect(digUntilTold(g, seed)).toBe('launch');
    until(g, () => g.rig.grounded && g.rig.action.kind === 'free');
    launch(g);
    until(g, () => stateOf(g, 'rocket').flight === null);
    expectHomeWithoutReserve(g);
  });

  it.each([1, 2, 3, 4])('comes early enough to get back to the line of an outpost (%i)', (seed) => {
    const g = withAugment(createGame(seed), 'pipeline', 3);
    Object.assign(g.upgrades, { engine: 2, drill: 2, bay: 2 });
    g.tremorIn = 1e9;
    open(g, 18, 0, 18, 80);
    putInCell(g, 18, 80);
    g.outposts.push({ x: 18, row: 80 });
    g.rig.fuel = maxFuel(g);
    expect(digUntilTold(g, seed)).toBe('turnBack');
    expect(stateOf(g, 'pipeline').isLinked).toBe(false);
    flyHome(g);
    expectHomeWithoutReserve(g);
  });
});

/** Near town, the last bit of fuel lasts forever. A warning in time does not need that. */
function expectHomeWithoutReserve(g: Game): void {
  expect(g.status).toEqual({ kind: 'active' });
  expect(g.rig.y).toBeLessThanOrEqual(0);
  expect(g.rig.fuel).toBeGreaterThan(TOWN_RESERVE.liters);
}

describe('the fuel to turn back with', () => {
  /** Digs three rows down, two cells aside, three rows down, two cells back, and so on. */
  function windingDig(g: Game): Partial<Controls> {
    const { x, y } = g.rig;
    const row = Math.floor(y);
    if (row % 4 !== 3) return { down: true };
    const target = row % 8 === 3 ? 12.5 : 10.5;
    if (Math.abs(x - target) < 0.1) return { down: true };
    return x < target ? { right: true } : { left: true };
  }

  it.each([[0, 0], [0, 2], [1, 1], [3, 3]])('gets a rig home from a winding shaft after 3 seconds of digging on, tier %i with ore %i', (tier, ore) => {
    const g = plainGame();
    Object.assign(g.upgrades, { engine: tier, tank: tier, drill: tier });
    g.cargo[ore] = 6;
    g.tremorIn = 1e9;
    Object.assign(g.rig, { x: 10.5, fuel: maxFuel(g) });
    while (g.rig.fuel >= fuelToTurnBack(g)) step(g, { ...NO_INPUT, ...windingDig(g) }, DT);
    for (let t = 0; t < 3; t += DT) step(g, { ...NO_INPUT, ...windingDig(g) }, DT);
    expect(g.rig.y).toBeGreaterThan(15);
    flyHome(g);
    expectHomeWithoutReserve(g);
  });

  it.each([1, 3, 4, 9])('gets a rig with good parts home from deep in a real world, with a pilot who wastes some fuel (%i)', (seed) => {
    const g = createGame(seed);
    Object.assign(g.upgrades, { engine: 3, tank: 3, drill: 3, bay: 3 });
    g.tremorIn = 1e9;
    Object.assign(g.rig, { x: 17.5, fuel: maxFuel(g), hull: 1e9 });
    const pilot = digAbout(makeRng(seed));
    const watch = new FuelWatch();
    let steps = 0;
    steer(g, pilot, () => steps++ % 30 === 0 && watch.look(g) === 'turnBack');
    expect(g.rig.y).toBeGreaterThan(80);
    steer(g, pilot, (seconds) => seconds >= 3);
    flyHome(g);
    expectHomeWithoutReserve(g);
  });

  it('covers 5 seconds of digging on, also with a drill that is far better than the engine', () => {
    const g = plainGame();
    Object.assign(g.upgrades, { tank: 5, drill: 5 });
    g.rig.x = 10.5;
    while (g.rig.y < 20) step(g, { ...NO_INPUT, down: true }, DT);
    g.rig.fuel = fuelToTurnBack(g);
    for (let t = 0; t < 5; t += DT) step(g, { ...NO_INPUT, down: true }, DT);
    expect(g.rig.y).toBeGreaterThan(50);
    expect(g.rig.fuel).toBeGreaterThan(fuelHome(g));
  });

  it('shrinks with the permanent upgrade that saves fuel', () => {
    const g = inShaft();
    const thrifty = inShaft();
    Object.assign(thrifty, { perks: { ...NO_PERKS, fuel: 1 } });
    const share = 1 - perkValue(thrifty.perks, 'fuel');
    expect(share).toBeLessThan(1);
    expect(fuelHome(thrifty)).toBeCloseTo(fuelHome(g) * share, 4);
    expect(fuelToTurnBack(thrifty)).toBeCloseTo(fuelToTurnBack(g) * share, 4);
  });

  it('leaves alone a player who turns back at half a tank', () => {
    for (const tier of [0, 1, 2, 3]) {
      const g = plainGame();
      Object.assign(g.upgrades, { engine: tier, tank: tier, drill: tier });
      g.cargo[0] = 6;
      g.tremorIn = 1e9;
      Object.assign(g.rig, { x: 10.5, fuel: maxFuel(g) });
      while (g.rig.fuel > maxFuel(g) / 2) step(g, { ...NO_INPUT, down: true }, DT);
      expect(g.rig.fuel, `tier ${tier}`).toBeGreaterThan(fuelToTurnBack(g));
    }
  });
});

it('stands in town when the way home ends', () => {
  const g = plainGame();
  putInCell(g, 10, 0);
  expect(fuelHome(g)).toBeGreaterThan(0);
  g.rig.y = -RIG.halfHeight;
  expect(fuelHome(g)).toBe(0);
});
