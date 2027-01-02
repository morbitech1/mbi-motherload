import { describe, expect, it } from 'vitest';
import { RIG, TOWN_RESERVE } from '../src/config';
import { NO_PERKS, PERKS, perkValue } from '../src/data/perks';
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
    // From here, it is as far to town as it was to the outpost.
    putInCell(g, 10, 8);
    expect(toOutpost).toBeCloseTo(fuelHome(g), 2);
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

  /** Shafts of 6 rows with 4 tiles to the side between them. The rig stands at the bottom, 120 rows below town. */
  function inStairs(): Game {
    const g = plainGame();
    for (let i = 0; i < 20; i++) {
      const [x, y] = [i % 2 === 0 ? 10 : 14, i * 6];
      open(g, x, y, x, y + 5);
      open(g, 10, y + 5, 14, y + 5);
    }
    putInCell(g, 14, 119);
    g.tremorIn = 1e9;
    return g;
  }

  it('fits a way with many bends with the best engine as well as with the first one, though that takes longer to get up to speed', () => {
    const share = (engine: number, units: number): number => {
      const g = inStairs();
      Object.assign(g.upgrades, { engine, tank: 5 });
      g.cargo[3] = units;
      g.rig.fuel = maxFuel(g);
      const [need, { fuel }] = [fuelHome(g), g.rig];
      flyHome(g);
      expect(g.rig.y).toBeLessThanOrEqual(0);
      return (fuel - g.rig.fuel) / need;
    };
    const first = share(0, 0);
    expect(first).toBeGreaterThan(0.85);
    expect(first).toBeLessThan(1.1);
    for (const [engine, units] of [[2, 4], [5, 0], [5, 30]] as const) {
      expect(Math.abs(share(engine, units) - first), `engine ${engine} with ${units} units`).toBeLessThan(0.04);
    }
  });

  it('counts what a Magnet pulls in on the way up by hand', () => {
    const g = createGame(5);
    for (const id of ['engine', 'tank', 'bay', 'drill'] as const) g.upgrades[id] = 4;
    g.tremorIn = 1e9;
    open(g, 20, 0, 20, 350);
    setCell(g.world, 20, 351, CELL.soil);
    putInCell(g, 20, 350);
    const without = fuelHome(g);
    withAugment(g, 'magnet', 5);
    g.rig.fuel = maxFuel(g);
    const [need, { fuel }] = [fuelHome(g), g.rig];
    expect(need).toBeGreaterThan(without * 1.3);
    until(g, () => g.rig.y <= 0, { up: true }, 200);
    expect(fuel - g.rig.fuel).toBeGreaterThan(need * 0.9);
    expect(fuel - g.rig.fuel).toBeLessThan(need * 1.1);
  });

  it('counts that a Magnet swaps the cheap ore in a full bay for heavier ore', () => {
    const g = createGame(5);
    for (const id of ['engine', 'tank', 'bay', 'drill'] as const) g.upgrades[id] = 4;
    g.tremorIn = 1e9;
    open(g, 20, 0, 20, 350);
    setCell(g.world, 20, 351, CELL.soil);
    putInCell(g, 20, 350);
    g.cargo[0] = baySize(g);
    withAugment(g, 'magnet', 5);
    g.rig.fuel = maxFuel(g);
    const [need, { fuel }] = [fuelHome(g), g.rig];
    until(g, () => g.rig.y <= 0, { up: true }, 200);
    expect(fuel - g.rig.fuel).toBeLessThan(need * 1.1);
    expect(fuel - g.rig.fuel).toBeGreaterThan(need * 0.8);
  });

  it('leaves a driver who falls on for 2 seconds enough fuel for what a Magnet still pulls in meanwhile', () => {
    const g = plainGame();
    Object.assign(g.upgrades, { engine: 4, tank: 5 });
    withAugment(g, 'magnet', 6);
    open(g, 20, 0, 20, 400);
    // There is little ore left. For the way from where the word comes, half of the fuel would do, but the rig gets heavier until it turns.
    for (let y = 2; y < 400; y += 4) setCell(g.world, 22, y, oreCell(9));
    putInCell(g, 20, 20);
    Object.assign(g.rig, { grounded: false, fuel: 8 });
    g.tremorIn = 1e9;
    const watch = new FuelWatch();
    while (watch.look(g) !== 'turnBack') run(g, 0.25);
    run(g, 2);
    until(g, () => g.rig.y <= 0 || g.status.kind !== 'active', { up: true }, 120);
    expectHomeWithoutReserve(g);
  });

  it.each([5, 6])('is nothing in an outpost, also with a Rocket of tier %i that flies past it', (tier) => {
    const g = withAugment(inShaft(), 'rocket', tier);
    g.outposts.push({ x: 10, row: 59 });
    expect(fuelHome(g)).toBe(0);
    g.rig.fuel = maxFuel(g) * 0.3;
    expect(new FuelWatch().look(g)).toBeNull();
  });

  it('counts straight up when nothing open leads anywhere', () => {
    const g = inShaft();
    const toSurface = fuelHome(g);
    setCell(g.world, 10, 5, CELL.soil);
    expect(fuelHome(g)).toBeGreaterThan(toSurface * 0.95);
  });
});

/** Presses Up twice on the ground. */
function launch(g: Game, wait = 0.4): void {
  run(g, wait);
  for (const up of [true, false, true, false]) run(g, 0.07, { up });
  expect(stateOf(g, 'rocket').flight).not.toBeNull();
}

describe('the fuel for the way to where the Pipeline fills the tank', () => {
  /** What the same rig without the line burns for so many rows up to town. */
  const rows = (count: number): number => { const g = inShaft(); putInCell(g, 10, count - 1); return fuelHome(g); };

  // At tier 6, the line begins after 2 rows, and then as many count as it reaches.
  it.each([[3, 10, 13], [5, 25, 28], [6, 25, 2 + 25]])('is nothing within reach of town at tier %i, which is %i tiles, and %i rows from 3 rows further down', (tier, tiles, count) => {
    const g = withAugment(inShaft(), 'pipeline', tier);
    putInCell(g, 10, tiles + 2);
    expect(fuelHome(g)).toBeCloseTo(rows(count), 2);
    putInCell(g, 10, tiles - 1);
    expect(fuelHome(g)).toBe(0);
  });

  it('ends where the line of tier 6 begins, in the row of the deepest outpost, and has 25 rows to spare', () => {
    const g = withAugment(inShaft(), 'pipeline', 6);
    g.outposts.push({ x: 39, row: 30 });
    expect(fuelHome(g)).toBeCloseTo(rows(59 - 30 + 25), 2);
    setCell(g.world, 10, 50, CELL.soil);
    expect(fuelHome(g), 'with no open way to anywhere').toBeCloseTo(rows(59 - 30 + 25), 2);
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
      // It stands. A rig in the air can only launch from the ground below.
      setCell(g.world, 30, row + 1, CELL.soil);
      putInCell(g, 30, row);
      return fuelHome(g);
    };
    expect(need(true, CEILING + 2)).toBe(need(false, CEILING + 2));
    expect(need(true, CEILING - 2)).toBeLessThan(need(false, CEILING - 2));
  });
});

describe('the fuel for the way home of a Rocket in the air, which launches only from the ground', () => {
  /** A rig with an engine of this tier in this row of an open shaft that is 300 rows deep. */
  function inTheAir(tier: number, row: number, hasRocket = true): Game {
    const g = plainGame();
    Object.assign(g.upgrades, { engine: tier - 1, tank: 5 });
    if (hasRocket) withAugment(g, 'rocket', tier);
    open(g, 10, 0, 10, 299);
    putInCell(g, 10, row);
    g.rig.grounded = false;
    return g;
  }
  const news = (g: Game): ReturnType<FuelWatch['look']> => { g.rig.fuel = fuelToTurnBack(g) * 0.95; return new FuelWatch().look(g); };
  /** The same rig in a shaft that goes 4 cells aside after every so many rows, first to the right, then back to the left, and so on. */
  function inBends(tier: number, rows: number, column: number, row: number): Game {
    const g = inTheAir(tier, row);
    g.tremorIn = 1e9;
    g.world.cells.fill(CELL.soil, 0, g.world.width * g.world.soilRows);
    const legs = 300 / rows;
    for (let i = 0; i < legs; i++) {
      const [x, y] = [i % 2 === 0 ? 10 : 14, i * rows];
      open(g, x, y, x, y + rows - 1);
      if (i < legs - 1) open(g, 10, y + rows - 1, 14, y + rows - 1);
    }
    putInCell(g, column, row);
    g.rig.grounded = false;
    return g;
  }

  it.each([[3, 'turnBack'], [5, 'flyUp'], [6, 'flyUp']])('is for the way up by hand at tier %i when the ground is far below, and the player hears "%s"', (tier, heard) => {
    const g = inTheAir(tier, 100);
    expect(fuelHome(g)).toBe(fuelHome(inTheAir(tier, 100, false)));
    expect(news(g)).toBe(heard);
  });

  it.each([
    [5, 0, 'turnBack'],
    [5, PERKS.fuel.levels.length, 'turnBack'],
    [6, 0, 'launch'],
    [6, PERKS.fuel.levels.length, 'launch'],
  ])('is a word to fly up at tier %i until the fuel is enough for a launch from the ground below, with the fuel upgrade at level %i', (tier, level, then) => {
    const at = (row: number): Game => Object.assign(inTheAir(tier, row), { perks: { ...NO_PERKS, fuel: level } });
    const g = at(299);
    g.tremorIn = 1e9;
    const full = (g.rig.fuel = maxFuel(g));
    launch(g);
    until(g, () => stateOf(g, 'rocket').flight === null);
    const burned = full - g.rig.fuel;
    let row = 100;
    while (news(at(row)) === 'flyUp') row += 2;
    const last = at(row);
    expect(news(last)).toBe(then);
    expect(last.rig.fuel).toBeGreaterThan(burned * 1.02);
    expect(last.rig.fuel).toBeLessThan(burned * 1.15);
  });

  it('is no word to fly up at tier 5 in a shaft with many bends, where a launch from below takes less than that', () => {
    const g = inBends(5, 15, 14, 226);
    // First what is just enough by hand from here, and then only just enough for the launch.
    let fuel = Infinity;
    for (let i = 0; i < 2; i++) {
      putInCell(g, 14, 226);
      g.rig.grounded = false;
      fuel = Math.min(fuel, fuelHome(g) * 1.02);
      g.rig.fuel = fuel;
      expect(new FuelWatch().look(g)).toBe('turnBack');
      until(g, () => g.rig.grounded);
      launch(g);
      until(g, () => stateOf(g, 'rocket').flight === null);
      expect([g.status.kind, g.rig.y < 0]).toEqual(['active', true]);
      fuel = (fuel - g.rig.fuel) * 1.05;
    }
  });

  it('is only a word for the Rocket at tier 6 in a shaft with bends, when the fuel is enough for a launch from the ledge below', () => {
    const g = inBends(6, 50, 10, 105);
    g.rig.fuel = fuelToTurnBack(g) * 0.95;
    const watch = new FuelWatch();
    const heard = new Set<string | null>();
    until(g, () => { heard.add(watch.look(g)); return g.rig.grounded; });
    heard.delete(null);
    expect([...heard]).toEqual(['launch']);
    launch(g);
    until(g, () => stateOf(g, 'rocket').flight === null);
    expectHomeWithoutReserve(g);
  });

  /** A rig with the best parts and Magnet in this row of an open shaft with so many rows, in a world with ore. */
  function withMagnet(tier: number, row: number, rows: number): Game {
    const g = createGame(5);
    Object.assign(g.upgrades, { engine: 5, tank: 5, bay: 5, drill: 5 });
    withAugment(g, 'rocket', tier);
    withAugment(g, 'magnet', 6);
    g.tremorIn = 1e9;
    open(g, 20, 0, 20, rows - 1);
    setCell(g.world, 20, rows, CELL.soil);
    putInCell(g, 20, row);
    g.rig.grounded = false;
    return g;
  }
  function fallAndLaunch(g: Game, wait?: number): void {
    until(g, () => g.rig.grounded);
    launch(g, wait);
    until(g, () => stateOf(g, 'rocket').flight === null);
  }

  it.each([[5, 'turnBack'], [6, 'launch']])('is a word to fly up at tier %i until the fuel is enough for a launch with what a Magnet pulls in during the fall', (tier, then) => {
    let row = 150;
    while (news(withMagnet(tier, row, 300)) === 'flyUp') row += 2;
    const g = withMagnet(tier, row, 300);
    expect(news(g)).toBe(then);
    fallAndLaunch(g);
    expectHomeWithoutReserve(g);
  });

  it.each([
    ['there is only a bit of ore left for a Magnet', 5, 'turnBack', 230, 9, 6, 0],
    ['there is only a bit of ore left for a Magnet', 6, 'launch', 230, 9, 6, 0],
    ['a Magnet still finds some better ore for the cheap one in a full bay', 5, 'turnBack', 262, 9, 30, 1],
  ])('is no longer a word to fly up once the fuel is enough for a launch from the ground below, when %s, at tier %i', (_, tier, then, row, kind, units, load) => {
    const at = (fuel: number): Game => {
      const g = withAugment(inBends(tier, 75, 14, row), 'magnet', 6);
      // Two columns beside the shaft, from the row above its end.
      for (let i = 0; i < units; i++) setCell(g.world, 16 + (i % 2), 298 - Math.floor(i / 2), oreCell(kind));
      g.cargo[0] = load * baySize(g);
      g.rig.fuel = fuel;
      return g;
    };
    const heard = (fuel: number): ReturnType<FuelWatch['look']> => new FuelWatch().look(at(fuel));
    let fuel = 5;
    while (heard(fuel) === 'flyUp') fuel += 0.1;
    expect(heard(fuel)).toBe(then);
    const g = at(fuel);
    fallAndLaunch(g);
    expectHomeWithoutReserve(g);
    const full = at(maxFuel(g));
    fallAndLaunch(full);
    expect(fuel).toBeLessThan((maxFuel(full) - full.rig.fuel) * 1.15);
  });

  it.each([[5, 'turnBack', 262], [6, 'launch', 230]])('leaves enough for a launch at tier %i after 2 seconds on the ground, where a Magnet goes on pulling', (tier, then, row) => {
    const at = (fuel: number): Game => {
      const g = withAugment(inBends(tier, 75, 14, row), 'magnet', 6);
      // All of the ore that is left is next to where the rig lands.
      for (let y = 292; y < 300; y++) for (let x = 16; x < 20; x++) setCell(g.world, x, y, oreCell(9));
      g.rig.fuel = fuel;
      return g;
    };
    const heard = (fuel: number): ReturnType<FuelWatch['look']> => new FuelWatch().look(at(fuel));
    let fuel = 6;
    while (heard(fuel) === 'flyUp') fuel += 0.1;
    expect(heard(fuel)).toBe(then);
    const g = at(fuel);
    fallAndLaunch(g, 2);
    expectHomeWithoutReserve(g);
  });

  it('does not take turns between the word to fly up and the opposite when a Magnet finds a unit more or less', () => {
    const g = withAugment(inTheAir(5, 100), 'magnet', 5);
    g.tremorIn = 1e9;
    for (let y = 270; y < 300; y += 2) for (const x of [8, 12]) setCell(g.world, x, y, oreCell(9));
    g.rig.fuel = 15.8;
    const watch = new FuelWatch();
    const heard: (ReturnType<FuelWatch['look']>)[] = [];
    while (!g.rig.grounded) {
      const news = watch.look(g);
      if (news && news !== heard.at(-1)) heard.push(news);
      run(g, 0.25);
    }
    expect(heard).toEqual(['low', 'flyUp', 'turnBack']);
  });

  it('counts what a Magnet pulls in during the fall when the way up is closed', () => {
    const g = withMagnet(6, 40, 200);
    setCell(g.world, 20, 30, CELL.soil);
    g.rig.fuel = maxFuel(g);
    const [need, { fuel }] = [fuelHome(g), g.rig];
    fallAndLaunch(g);
    expect(g.rig.y).toBeLessThan(0);
    expect(fuel - g.rig.fuel).toBeGreaterThan(need * 0.9);
    expect(fuel - g.rig.fuel).toBeLessThan(need * 1.1);
  });

  it('is no word for the Rocket after the one to fly up, until the rig stands', () => {
    const g = inTheAir(6, 100);
    g.tremorIn = 1e9;
    g.rig.fuel = fuelHome(g) * 1.1;
    const watch = new FuelWatch();
    const heard: (string | null)[] = [];
    until(g, () => { heard.push(watch.look(g)); return g.rig.grounded; });
    expect(heard[0]).toBe('flyUp');
    expect(heard.slice(0, -1)).not.toContain('launch');
    expect(heard.at(-1)).toBe('launch');
  });

  it('is for a launch from the ground below when the way up is closed', () => {
    const g = inTheAir(6, 100);
    const onGround = fuelHome(inTheAir(6, 299));
    setCell(g.world, 10, 50, CELL.soil);
    expect(fuelHome(g)).toBeGreaterThan(onGround);
    expect(fuelHome(g)).toBeLessThan(onGround * 1.15);
    expect(news(g)).toBe('launch');
  });

  it('is for a launch from where it stands when it stands at the edge of a hole', () => {
    const g = inTheAir(6, 100);
    setCell(g.world, 11, 100, CELL.empty);
    setCell(g.world, 11, 101, CELL.soil);
    g.rig.x = 10.8;
    run(g, 0.3);
    expect(g.rig.grounded).toBe(true);
    expect(fuelHome(g)).toBeLessThan(fuelHome(inTheAir(6, 299)) / 2);
    expect(news(g)).toBe('launch');
  });

  it('is for a launch from where it is while it falls up', () => {
    const g = inTheAir(6, 200);
    g.flip.pull = -1;
    const standing = inTheAir(6, 200);
    standing.rig.grounded = true;
    expect(fuelHome(g)).toBeCloseTo(fuelHome(standing), 5);
    expect(fuelHome(g)).toBeLessThan(fuelHome(inTheAir(6, 200)));
  });

  it('is for the open way in the chamber of a boss, where the ground is never far', () => {
    const g = inTheAir(6, 100);
    open(g, 10, 300, 10, CEILING + 8);
    putInCell(g, 10, CEILING + 1);
    g.rig.grounded = false;
    expect(news(g)).toBe('turnBack');
    // Also when it is not enough from the floor.
    g.rig.fuel = fuelHome(g) * 1.001;
    expect(new FuelWatch().look(g)).toBe('turnBack');
  });

  it('is for a launch when the rig is about to stand again', () => {
    const g = inTheAir(6, 297);
    expect(fuelHome(g)).toBeLessThan(fuelHome(inTheAir(6, 299)));
    expect(news(g)).toBe('launch');
  });

  it.each([5, 6])('comes early enough at tier %i to fly up by hand a second later', (tier) => {
    const g = inTheAir(tier, 299);
    g.tremorIn = 1e9;
    const fuel = fuelHome(g) * 0.8;
    putInCell(g, 10, 1);
    g.rig.fuel = fuel;
    const watch = new FuelWatch();
    let steps = 0;
    let heard: ReturnType<FuelWatch['look']> = null;
    until(g, () => { if (steps++ % 30 === 0) heard = watch.look(g); return heard === 'flyUp'; });
    expect(g.rig.grounded).toBe(false);
    run(g, 1);
    until(g, () => g.rig.y <= 0 || g.status.kind !== 'active', { up: true }, 200);
    expectHomeWithoutReserve(g);
  });
});

describe('what the player hears with augments', () => {
  /** What the player hears during a launch from a closed gallery in row 100, with this many times the fuel that it takes. In this row, it stops. */
  function duringLaunch(share: number, stopAt = -1): { readonly before: readonly string[]; readonly after: readonly string[] } {
    const g = withAugment(plainGame(), 'rocket', 6);
    g.tremorIn = 1e9;
    putInCell(g, 10, 100);
    g.upgrades.tank = 5;
    run(g, 0.4);
    g.rig.fuel = fuelHome(g) * share;
    const watch = new FuelWatch();
    watch.look(g);
    launch(g);
    const [before, after]: [string[], string[]] = [[], []];
    let steps = 0;
    const hear = (to: string[]): void => { if (steps++ % 10 === 0) to.push(watch.look(g) ?? ''); };
    until(g, () => { hear(before); return g.status.kind !== 'active' || stateOf(g, 'rocket').flight === null || g.rig.y < stopAt; });
    if (stopAt > 0) {
      run(g, 0.05, { down: true });
      until(g, () => { hear(after); return g.rig.grounded; });
    }
    return { before, after };
  }

  it.each([1.03, 1.08])('is a word against a stop from the first moment on, with %f times the fuel of the launch', (share) => {
    expect(duringLaunch(share).before[0]).toBe('flyOn');
  });

  it('is no word against a stop while the launch may not make it', () => {
    expect(duringLaunch(0.92).before[0]).toBe('');
    expect(duringLaunch(0.6).before).not.toContain('flyOn');
  });

  it('is nothing about a stop or an outpost during a launch that ends below ground', () => {
    const g = withAugment(inShaft(), 'rocket', 5);
    setCell(g.world, 10, 5, CELL.soil);
    g.tremorIn = 1e9;
    run(g, 0.4);
    g.rig.fuel = fuelHome(g) * 1.1;
    const watch = new FuelWatch();
    expect(watch.look(g)).toBe('turnBack');
    launch(g);
    const news: (string | null)[] = [];
    until(g, () => { news.push(watch.look(g)); return stateOf(g, 'rocket').flight === null; });
    expect(g.rig.y).toBeGreaterThan(5);
    expect(news).not.toContain('flyOn');
    expect(news).not.toContain('outpost');
  });

  it('is a word against a stop of the launch, once, if the fuel is not enough for another one', () => {
    expect(duringLaunch(1.3).before.filter((one) => one === 'flyOn')).toHaveLength(1);
    expect(duringLaunch(4).before).not.toContain('flyOn');
  });

  it.each([[1.3, true], [1.6, false]])('is no longer that after a stop, but to launch again, with %f times the fuel of the launch', (share, isTold) => {
    const { before, after } = duringLaunch(share, 80);
    expect(before.includes('flyOn')).toBe(isTold);
    expect(after).not.toContain('flyOn');
    expect(after).toContain('launch');
  });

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

  /** What the player hears during a launch from row 59 past an outpost in row 40, with this many times the fuel that it takes to town. */
  function pastOutpost(tier: number, share: number, perk = 0): { readonly news: readonly string[]; readonly firstAt: number; readonly status: string } {
    const g = withAugment(inShaft(), 'rocket', tier);
    Object.assign(g, { perks: { ...NO_PERKS, fuel: perk } });
    const toTown = fuelHome(g);
    g.outposts.push({ x: 10, row: 40 });
    run(g, 0.4);
    g.rig.fuel = toTown * share;
    const watch = new FuelWatch();
    expect(watch.look(g)).toBe('outpost');
    launch(g);
    const news = new Set<string>();
    let firstAt = 0;
    let steps = 0;
    until(g, () => {
      const heard = steps++ % 10 === 0 ? watch.look(g) : null;
      if (heard !== null && heard !== 'low') { news.add(heard); firstAt ||= g.rig.y; }
      return g.status.kind !== 'active' || g.rig.y < 2;
    });
    return { news: [...news], firstAt, status: g.status.kind };
  }

  it.each([[5, 1.3, []], [6, 1.3, []], [5, 1.05, ['flyOn']], [6, 1.05, ['outpost', 'flyOn']]])(
    'comes during a launch at tier %i past an outpost only if the fuel hardly lasts to town, with %f times as much as that takes', (tier, share, heard) => {
      expect(pastOutpost(tier, share)).toMatchObject({ news: heard, status: 'active' });
    },
  );

  it.each([5, 6])('comes during a launch at tier %i right after the outpost if the fuel does not last to town', (tier) => {
    const { news, firstAt, status } = pastOutpost(tier, 0.7);
    expect(news).toEqual(['outpost', 'turnBack']);
    expect(firstAt).toBeGreaterThan(36);
    expect(status).toBe('wrecked');
  });

  it.each([1.02, 1.05])('is no longer about an outpost once the driver heard not to stop, with %f times the fuel of the launch', (share) => {
    const g = withAugment(plainGame(), 'rocket', 6);
    // The Rocket comes out of the ground below the outpost, and flies past it.
    open(g, 10, 0, 10, 94);
    g.outposts.push({ x: 10, row: 80 });
    g.upgrades.tank = 5;
    g.tremorIn = 1e9;
    putInCell(g, 10, 100);
    run(g, 0.4);
    g.rig.fuel = fuelHome(g) * share;
    const watch = new FuelWatch();
    expect(watch.look(g)).toBe('launch');
    launch(g);
    const news: (string | null)[] = [];
    until(g, () => { news.push(watch.look(g)); return stateOf(g, 'rocket').flight === null; });
    expect(news.filter((one) => one !== null && one !== 'low')).toEqual(['flyOn']);
    expect(g.rig.y).toBeLessThan(0);
  });

  it('counts nearly nothing for the part of a launch that leads down', () => {
    /** Up past an outpost, down again next to that, and then up to town. */
    const start = (): Game => {
      const g = withAugment(plainGame(), 'rocket', 5);
      for (const [left, top, right, bottom] of [[10, 30, 10, 59], [10, 30, 14, 30], [14, 30, 14, 200], [14, 200, 18, 200], [18, 0, 18, 200]] as const) open(g, left, top, right, bottom);
      g.tremorIn = 1e9;
      putInCell(g, 10, 59);
      run(g, 0.4);
      g.rig.fuel = maxFuel(g);
      return g;
    };
    const first = start();
    launch(first);
    until(first, () => stateOf(first, 'rocket').flight === null);
    expect(first.rig.y).toBeLessThan(0);
    const g = start();
    g.outposts.push({ x: 10, row: 50 });
    g.rig.fuel = (maxFuel(first) - first.rig.fuel) * 1.15;
    const watch = new FuelWatch();
    watch.look(g);
    launch(g);
    let steps = 0;
    until(g, () => { if (steps++ % 10 === 0) expect(watch.look(g)).not.toBe('outpost'); return stateOf(g, 'rocket').flight === null; });
    expect(g.rig.y).toBeLessThan(0);
  });

  it('counts the permanent upgrade that saves fuel also for the rest of a launch', () => {
    expect(pastOutpost(5, 1.15, PERKS.fuel.levels.length).news).toEqual([]);
  });

  it('does not say that a Rocket needs more fuel than the way to an outpost where the line of tier 6 fills its tank', () => {
    const news = (line: number): ReturnType<FuelWatch['look']> => {
      const g = withAugment(withAugment(inShaft(), 'rocket', 5), 'pipeline', line);
      open(g, 10, 60, 10, 119);
      putInCell(g, 10, 119);
      g.outposts.push({ x: 10, row: 40 });
      g.rig.fuel = fuelToTurnBack(g) * 0.95;
      return new FuelWatch().look(g);
    };
    expect(news(5)).toBe('outpost');
    expect(news(6)).toBe('turnBack');
  });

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
      return (news !== null && news !== 'low') || g.rig.y > CEILING - 10;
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

describe('the fuel for a long way', () => {
  it.each([18, 27])('is enough at tier 6 to get back to an outpost by hand, 200 rows and many bends further up (%i)', (seed) => {
    const g = createGame(seed);
    for (const id of ['drill', 'hull', 'engine', 'tank', 'bay', 'cooling'] as const) g.upgrades[id] = 5;
    Object.assign(g, { tremorIn: 1e9 });
    open(g, 18, 0, 18, 200);
    putInCell(g, 18, 200);
    g.outposts.push({ x: 18, row: 200 });
    Object.assign(g.rig, { fuel: maxFuel(g), hull: 1e9 });
    const pilot = digAbout(makeRng(seed));
    const watch = new FuelWatch();
    let steps = 0;
    steer(g, pilot, () => steps++ % 30 === 0 && watch.look(g) === 'turnBack');
    expect(g.rig.y).toBeGreaterThan(380);
    steer(g, pilot, (seconds) => seconds >= 3);
    flyHome(g, (x, y) => x === 18 && y === 200);
    expect(g.status.kind).toBe('active');
    expect([Math.floor(g.rig.x), Math.floor(g.rig.y)]).toEqual([18, 200]);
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
    const [launching, thriftyLaunch] = [withAugment(g, 'rocket', 6), withAugment(thrifty, 'rocket', 6)];
    expect(fuelHome(thriftyLaunch)).toBeCloseTo(fuelHome(launching) * share, 4);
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
