import { describe, expect, it } from 'vitest';
import { RIG, TOWN_RESERVE } from '../src/config';
import { NO_PERKS, perkValue } from '../src/data/perks';
import { askFlip } from '../src/sim/flip';
import { step } from '../src/sim/game';
import { fuelHome, fuelToTurnBack, FuelWatch } from '../src/sim/home';
import { createGame, maxFuel, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { DT, plainGame, putInCell } from './helpers';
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
