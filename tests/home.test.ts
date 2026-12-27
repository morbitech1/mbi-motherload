import { describe, expect, it } from 'vitest';
import { RIG } from '../src/config';
import { NO_PERKS, perkValue } from '../src/data/perks';
import { step } from '../src/sim/game';
import { fuelHome, fuelToTurnBack } from '../src/sim/home';
import { maxFuel, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { openWaysHome, setCell } from '../src/sim/world';
import { DT, plainGame, putInCell } from './helpers';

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

  /** Follows the open way back like a careful player: up in the middle of a shaft, and along the floor. */
  function flyHome(g: Game): void {
    while (g.rig.action.kind === 'digging') step(g, NO_INPUT, DT);
    const { width } = g.world;
    const way = [...openWaysHome(g.world, Math.floor(g.rig.x), Math.floor(g.rig.y), () => false)].reverse();
    let next = 1;
    for (let t = 0; t < 120 && g.status.kind === 'active' && g.rig.y > 0; t += DT) {
      const cell = way[next] ?? (way.at(-1) ?? 0) - width;
      const dx = (cell % width) + 0.5 - g.rig.x;
      const dy = Math.floor(cell / width) + 0.6 - g.rig.y;
      if (next < way.length && Math.abs(dx) < 0.3 && Math.abs(dy) < 0.45) { next += 1; continue; }
      const up = dy < -0.4 ? Math.abs(dx) < 0.12 || !g.rig.grounded : !g.rig.grounded && dy < -0.02;
      step(g, { left: dx < -0.08, right: dx > 0.08, up, down: false }, DT);
    }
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
    expect(g.status).toEqual({ kind: 'active' });
    expect(g.rig.y).toBeLessThanOrEqual(0);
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
