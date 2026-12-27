import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ORES } from '../src/data/ores';
import { ROCKS } from '../src/data/rocks';
import { cargoUnits, createGame } from '../src/sim/state';
import { CELL, oreCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { plainGame, putInCell, run } from './helpers';

describe('digging', () => {
  it('digs down and rests on the floor of the new hole', () => {
    const g = plainGame();
    g.rig.x = 10.5;
    run(g, 1.0, { down: true });
    run(g, 1.0);
    expect(getCell(g.world, 10, 0)).toBe(CELL.empty);
    expect(g.rig.grounded).toBe(true);
    expect((g.rig.y + RIG.halfHeight) % 1).toBeCloseTo(0, 5);
  });

  it('digs sideways from the ground but not in the air', () => {
    const g = plainGame();
    putInCell(g, 10, 20);
    run(g, 1.2, { right: true });
    expect(getCell(g.world, 11, 20)).toBe(CELL.empty);

    const flying = plainGame();
    for (let y = 15; y <= 20; y++) setCell(flying.world, 10, y, CELL.empty);
    putInCell(flying, 10, 20);
    run(flying, 0.4, { up: true });
    run(flying, 1.5, { up: true, right: true });
    for (let y = 15; y <= 20; y++) expect(getCell(flying.world, 11, y)).toBe(CELL.soil);
  });

  it('never digs up', () => {
    const g = plainGame();
    putInCell(g, 10, 20);
    run(g, 3, { up: true });
    expect(getCell(g.world, 10, 19)).toBe(CELL.soil);
  });

  it('never cuts foundations, even with the best drill', () => {
    const g = plainGame();
    g.upgrades.drill = 5;
    putInCell(g, 10, 60);
    setCell(g.world, 10, 61, CELL.foundation);
    const events = run(g, 2, { down: true });
    expect(getCell(g.world, 10, 61)).toBe(CELL.foundation);
    expect(events.some((e) => e.kind === 'blocked')).toBe(true);
  });

  it.each(ROCKS.map((rock, i) => [rock.name, i, rock.minDrill] as const))('cuts %s only from its minimum drill up', (_, index, minDrill) => {
    const attempt = (drill: number, dir: 'down' | 'right') => {
      const g = plainGame();
      g.upgrades.drill = drill;
      putInCell(g, 10, 60);
      const [x, y] = dir === 'down' ? [10, 61] : [11, 60];
      setCell(g.world, x, y, rockCell(index));
      const events = run(g, 3, { [dir]: true });
      return { cut: getCell(g.world, x, y) === CELL.empty, events };
    };
    for (const dir of ['down', 'right'] as const) {
      expect(attempt(minDrill, dir).cut).toBe(true);
      const tooWeak = attempt(minDrill - 1, dir);
      expect(tooWeak.cut).toBe(false);
      expect(tooWeak.events).toContainEqual(expect.objectContaining({ kind: 'blocked', rock: ROCKS[index] }));
    }
  });

  it('takes longer to cut rock than soil, and less so with a drill above the minimum', () => {
    const seconds = (cell: number, drill: number): number => {
      const g = plainGame();
      g.upgrades.drill = drill;
      putInCell(g, 10, 60);
      setCell(g.world, 10, 61, cell);
      let t = 0;
      while (getCell(g.world, 10, 61) !== CELL.empty && t < 10) { run(g, 0.02, { down: true }); t += 0.02; }
      return t;
    };
    const extra = (drill: number): number => seconds(rockCell(0), drill) / seconds(CELL.soil, drill);
    // Five times as long with the minimum drill, then three, then about one and a half.
    for (const [drill, times] of [[2, 5], [3, 3], [4, 1.6], [5, 1.6]] as const) {
      expect(extra(drill) / times, `drill ${drill}`).toBeGreaterThan(0.85);
      expect(extra(drill) / times, `drill ${drill}`).toBeLessThan(1.15);
    }
  });

  it('loads ore until the bay is full, then loses it', () => {
    const g = plainGame();
    for (let y = 30; y < 45; y++) setCell(g.world, 10, y, oreCell(0));
    putInCell(g, 10, 29);
    g.rig.fuel = 12;
    const events = run(g, 13, { down: true });
    expect(cargoUnits(g)).toBe(8);
    expect(events.some((e) => e.kind === 'bayFull')).toBe(true);
  });
});

describe('damage and loss', () => {
  it('forgives short falls and punishes long ones', () => {
    const short = plainGame();
    short.rig.y = -2;
    run(short, 2);
    expect(short.rig.hull).toBe(20);

    const long = plainGame();
    long.rig.y = -10;
    run(long, 3);
    expect(long.rig.hull).toBeLessThan(20);
    expect(long.status.kind).toBe('active');
  });

  it('burns no fuel while the rig stands still in town', () => {
    const g = plainGame();
    run(g, 600);
    expect(g.rig.fuel).toBe(12);
    run(g, 1, { right: true });
    expect(g.rig.fuel).toBeLessThan(12);
  });

  it('burns fuel while the rig stands still below the ground', () => {
    const g = plainGame();
    putInCell(g, 10, 0);
    run(g, 1);
    expect(g.rig.fuel).toBeLessThan(12);
  });

  it('wrecks the rig when the fuel runs out', () => {
    const g = plainGame();
    putInCell(g, 10, 50);
    g.rig.fuel = 0.1;
    run(g, 5);
    expect(g.status).toEqual({ kind: 'wrecked', cause: 'fuel' });
  });

  it('hurts less in magma and gas with better cooling', () => {
    const hurt = (code: number, cooling: number): number => {
      const g = plainGame();
      g.upgrades.hull = 5;
      g.rig.hull = 260;
      g.upgrades.cooling = cooling;
      putInCell(g, 10, 300);
      setCell(g.world, 10, 301, code);
      run(g, 6, { down: true });
      return 260 - g.rig.hull;
    };
    expect(hurt(CELL.magma, 0)).toBeGreaterThan(hurt(CELL.magma, 3));
    expect(hurt(CELL.gas, 0)).toBeGreaterThan(hurt(CELL.gas, 3));
    expect(hurt(CELL.magma, 5)).toBeGreaterThan(0);
  });
});

describe('flight', () => {
  it('still climbs with a full bay of the heaviest ore on the first engine', () => {
    const g = createGame(3);
    g.cargo[ORES.length - 1] = 8;
    const start = g.rig.y;
    run(g, 2, { up: true });
    expect(g.rig.y).toBeLessThan(start - 1);
  });

  it('keeps the rig inside the map', () => {
    const g = plainGame();
    g.upgrades.tank = 5;
    g.rig.fuel = 150;
    run(g, 12, { up: true, left: true });
    expect(g.rig.x).toBeGreaterThanOrEqual(RIG.halfWidth - 1e-6);
    expect(g.rig.y).toBeGreaterThanOrEqual(-WORLD.skyCeiling);
  });
});
