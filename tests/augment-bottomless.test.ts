// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { BOTTOMLESS_SOUND } from '../src/audio/augments/bottomless';
import { RIG, WORLD } from '../src/config';
import type { ActiveLevel } from '../src/data/augments';
import { BOTTOMLESS_LOOK } from '../src/render/augments/bottomless';
import { Effects } from '../src/render/fx';
import { CEILING, FLOOR } from '../src/sim/arena';
import { BOTTOMLESS_RULES, climbShare, type BottomlessCue } from '../src/sim/augments/bottomless';
import { askFlip } from '../src/sim/flip';
import { climbSpeed } from '../src/sim/rig';
import { loadGame, saveGame } from '../src/sim/save';
import { baySize, cargoUnits, loadRatio, maxFuel, maxHull, NO_INPUT, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, counterFor, DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];
/** An ore of little weight, so the load does not make the engine slow in these tests. */
const COBALT = 2;

function hauler(tier: number, units: number, g = plainGame()): Game {
  withAugment(g, 'bottomless', tier);
  Object.assign(g.upgrades, { engine: 5, hull: 5 });
  putInCell(g, X, Y);
  g.cargo[COBALT] = units;
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  return g;
}

/** A rig that falls from 10 rows above the ground in row Y + 1, which is a hard landing. */
function faller(tier: number, units: number, floor = Y, height = 10): Game {
  const g = hauler(tier, units);
  for (let y = floor - height; y <= floor; y++) setCell(g.world, X, y, CELL.empty);
  Object.assign(g.rig, { y: floor - height + 0.5, fallFrom: floor - height + 0.5, grounded: false });
  return g;
}

const cues = (events: readonly GameEvent[]): readonly BottomlessCue[] => events.flatMap((e) => (e.kind === 'augment' && e.id === 'bottomless' ? [e.cue] : []));
const isOpen = (g: Game, y: number): boolean => getCell(g.world, X, y) === CELL.empty;

/** Lets it fall until it stands. Returns how many rows below the ground at `floor` are open now, and the hull it lost. */
function drop(g: Game, floor = Y): { readonly rows: number; readonly lost: number } {
  const { hull } = g.rig;
  until(g, () => g.rig.grounded);
  let rows = 0;
  while (isOpen(g, floor + 1 + rows)) rows++;
  return { rows, lost: hull - g.rig.hull };
}
/** What the same fall costs without the augment. */
const HARD = (() => {
  const g = faller(3, 0);
  g.augments = null;
  return drop(g).lost;
})();

describe('the load of Bottomless', () => {
  it('is never full', () => {
    const g = hauler(3, 0);
    g.cargo[COBALT] = baySize(g);
    for (let y = Y + 1; y <= Y + 3; y++) setCell(g.world, X, y, oreCell(0));
    until(g, () => g.stats.tilesDug === 3, { down: true });
    expect([g.cargo[0], cargoUnits(g)]).toEqual([3, baySize(g) + 3]);
  });

  it('feels like any other load up to the size of the bay', () => {
    const g = hauler(6, 0);
    const { augments } = g;
    for (const share of [0, 0.2, 0.5, 1]) {
      g.cargo[COBALT] = Math.round(baySize(g) * share);
      const felt = loadRatio(g);
      g.augments = null;
      expect(felt).toBe(loadRatio(g));
      g.augments = augments;
    }
  });

  it('slows the climb with every unit over it, and the rig still climbs with any load', () => {
    const g = hauler(3, 0);
    const speeds = [0, 1, 10, 50, 1_000_000].map((over) => {
      g.cargo[COBALT] = baySize(g) + over;
      return climbSpeed(g);
    });
    expect(speeds).toEqual([...speeds].sort((a, b) => b - a));
    expect(new Set(speeds).size).toBe(speeds.length);
    expect(loadRatio(g)).toBeLessThanOrEqual(RIG.mostLoad);
    const { y } = g.rig;
    for (let row = Y - 5; row < Y; row++) setCell(g.world, X, row, CELL.empty);
    run(g, 2, { up: true });
    expect(g.rig.y).toBeLessThan(y - 1);
  });

  it('says so when it passes the size of the bay, at every ten units from there on, and when it can break more', () => {
    const said = (tier: number, from: number, count: number): readonly (readonly [number, boolean])[] => {
      const g = hauler(tier, from);
      for (let y = Y + 1; y <= Y + count; y++) setCell(g.world, X, y, oreCell(0));
      const events: GameEvent[] = [];
      for (let t = 0; t < 60 && cargoUnits(g) < from + count; t++) events.push(...run(g, 0.5, { down: true }));
      expect(cargoUnits(g)).toBe(from + count);
      return cues(events).flatMap((cue) => (cue.kind === 'load' ? [[cue.units, cue.isMore] as const] : []));
    };
    // The bay holds 24 at tier 3, 60 at tier 5, and 90 at tier 6.
    expect(said(3, 18, 14)).toEqual([[25, false], [30, false]]);
    expect(said(5, 8, 16)).toEqual([[20, true]]);
    expect(said(5, 58, 4)).toEqual([[61, false]]);
    expect(said(6, 8, 14)).toEqual([[10, true], [20, true]]);
    expect(said(6, 88, 4)).toEqual([[90, true], [91, false]]);
  });
});

describe('a hard landing with Bottomless', () => {
  it.each([
    [3, 200, 0],
    [5, 19, 0], [5, 20, 2], [5, 200, 2],
    [6, 9, 0], [6, 10, 1], [6, 47, 4], [6, 200, 20],
  ])('at tier %i with %i units breaks %i rows, and then costs no hull', (tier, units, rows) => {
    expect(drop(faller(tier, units))).toEqual({ rows, lost: rows === 0 ? HARD : 0 });
    expect(HARD).toBeGreaterThan(5);
  });

  it.each([
    ['tier 5, and a tile is open below the last row', 5, 20, [3], 2],
    ['tier 5, and more tiles are open', 5, 20, [3, 6, 9], 2],
    ['tier 6, and a tile is open between the rows', 6, 50, [3], 5],
    ['tier 6, and many tiles are open', 6, 50, [2, 5, 6, 10, 15], 5],
    ['a deep cave below the last row', 6, 20, [3, 4, 5, 6, 7, 8, 9], 2],
  ])('breaks no more rows at %s, and costs no hull', (_, tier, units, open, rows) => {
    const g = faller(tier, units);
    for (const row of open) setCell(g.world, X, Y + row, CELL.empty);
    expect(drop(g).lost).toBe(0);
    expect(g.stats.tilesDug).toBe(rows);
  });

  it('costs no hull if it ends on hard rock below a gap', () => {
    const g = faller(6, 90);
    for (const row of [2, 3, 4]) setCell(g.world, X, Y + row, CELL.empty);
    setCell(g.world, X, Y + 5, rockCell(3));
    expect(drop(g)).toEqual({ rows: 4, lost: 0 });
    expect(g.stats.tilesDug).toBe(1);
  });

  it('counts anew for the next fall', () => {
    const g = faller(6, 30);
    expect(drop(g).rows).toBe(3);
    run(g, 0.1);
    Object.assign(g.rig, { y: Y - 9.5, fallFrom: Y - 9.5, grounded: false });
    expect(drop(g)).toEqual({ rows: 6, lost: 0 });
  });

  it('ends when a slam begins, which has rows of its own', () => {
    const g = faller(6, 90);
    until(g, () => isOpen(g, Y + 1));
    expect(g.augments?.states.bottomless.left).toBe(8);
    g.rig.slamming = true;
    BOTTOMLESS_RULES.step?.(g, 3, NO_INPUT, DT);
    expect(g.augments?.states.bottomless.left).toBeNull();
  });

  it('breaks nothing if it was soft', () => {
    expect(drop(faller(6, 100, Y, 2))).toEqual({ rows: 0, lost: 0 });
  });

  it('puts what was in the rows in the bay, counts them as dug, and burns no fuel for them', () => {
    const g = faller(6, 40);
    const drill = counterFor(g, 'drill', 1);
    for (let y = Y + 1; y <= Y + 4; y++) setCell(g.world, X, y, oreCell(4));
    // Fuel only goes for the time that this takes.
    const idle = faller(3, 40);
    const seconds = until(g, () => g.rig.grounded);
    run(idle, seconds);
    expect([g.cargo[4], g.stats.tilesDug, drill.count]).toEqual([4, 4, 4]);
    expect(maxFuel(g) - g.rig.fuel).toBeCloseTo(maxFuel(idle) - idle.rig.fuel, 2);
  });

  it.each([['magma', CELL.magma], ['gas', CELL.gas], ['rock that is too hard', rockCell(3)], ['a foundation', CELL.foundation]])('stops at %s, which costs no more than without it', (_, code) => {
    const deep = faller(6, 90);
    setCell(deep.world, X, Y + 3, code);
    expect(drop(deep)).toEqual({ rows: 2, lost: 0 });
    expect(getCell(deep.world, X, Y + 3)).toBe(code);
    const first = faller(6, 90);
    setCell(first.world, X, Y + 1, code);
    expect(drop(first)).toEqual({ rows: 0, lost: HARD });
  });

  it('breaks rock that the drill can take', () => {
    const g = faller(6, 30);
    g.upgrades.drill = 2;
    setCell(g.world, X, Y + 2, rockCell(0));
    expect(drop(g).rows).toBe(3);
  });

  it('leaves the last two rows above the chamber, so it starts no fight', () => {
    const floor = WORLD.soilRows - 6;
    const g = faller(6, 200, floor);
    expect(drop(g, floor)).toEqual({ rows: 3, lost: 0 });
    expect(isOpen(g, WORLD.soilRows - 2)).toBe(false);
    expect(g.boss.mode).toBe('asleep');
  });

  it('leaves the ground of the town', () => {
    const g = hauler(6, 200);
    setCell(g.world, X, 0, CELL.soil);
    Object.assign(g.rig, { x: X + 0.5, y: -12, fallFrom: -12, grounded: false });
    expect(drop(g, -1)).toEqual({ rows: 0, lost: HARD });
  });

  it('ends when the driver flies up', () => {
    const g = faller(6, 200);
    until(g, () => isOpen(g, Y + 3));
    run(g, 0.5, { up: true });
    const { rows, lost } = drop(g);
    expect(rows).toBeLessThan(6);
    expect(lost).toBe(0);
  });

  it('goes on after a reload', () => {
    const g = faller(6, 90);
    until(g, () => isOpen(g, Y + 3));
    g.events.length = 0;
    const store = makeStore();
    expect(saveGame(store, g)).toBe(true);
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
    expect(drop(loaded.game).rows).toBe(9);
  });

  it('takes no save with a number of rows that cannot be', () => {
    for (const left of [null, 0, 3]) expect(BOTTOMLESS_RULES.read({ left })).toEqual({ left });
    for (const damaged of [null, 3, {}, { left: '3' }, { left: -1 }, { left: 1.5 }, { left: NaN }]) expect(() => BOTTOMLESS_RULES.read(damaged), JSON.stringify(damaged)).toThrow();
  });

  it('breaks the ceiling while the rig falls up', () => {
    const g = withAugment(faller(6, 40), 'flip', 6);
    putInCell(g, X, Y);
    askFlip(g);
    const { hull } = g.rig;
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    // The shaft ended at Y - 10.
    expect([isOpen(g, Y - 14), isOpen(g, Y - 15), hull - g.rig.hull]).toEqual([true, false, 0]);
  });

  it('breaks the column that holds up the side of the rig, and moves the rig into it', () => {
    const g = faller(6, 30);
    // The shaft goes on below the middle of the rig, and its side stands on the next column.
    for (let y = Y; y < Y + 9; y++) setCell(g.world, X, y, CELL.empty);
    for (let y = Y - 10; y <= Y; y++) setCell(g.world, X + 1, y, CELL.empty);
    g.rig.x = X + 0.9;
    until(g, () => g.rig.grounded);
    expect(g.rig.x).toBe(X + 1.5);
    expect([1, 2, 3, 4].map((i) => getCell(g.world, X + 1, Y + i))).toEqual([CELL.empty, CELL.empty, CELL.empty, CELL.soil]);
  });

  it('breaks nothing in the chamber of a boss', () => {
    const land = (hasIt: boolean): { readonly seen: readonly BottomlessCue[]; readonly lost: number } => {
      const g = hauler(6, 200, plainGame(1, bossAt('listener')));
      if (!hasIt) g.augments = null;
      const row = CEILING + 11;
      expect(row).toBeLessThan(FLOOR);
      // The Listener's chamber is full of loose ground.
      for (let y = CEILING; y < row; y++) setCell(g.world, X, y, CELL.empty);
      setCell(g.world, X, row, CELL.loose);
      Object.assign(g.rig, { y: CEILING + 1, fallFrom: CEILING + 1, grounded: false });
      const { hull } = g.rig;
      const events: GameEvent[] = [];
      while (!g.rig.grounded) events.push(...run(g, 0.001));
      expect(g.rig.y).toBeCloseTo(row - RIG.halfHeight, 5);
      expect(getCell(g.world, X, row)).toBe(CELL.loose);
      return { seen: cues(events), lost: hull - g.rig.hull };
    };
    expect(land(true)).toEqual(land(false));
    expect(land(true).lost).toBeGreaterThan(0);
  });

  it('says which tile broke, and how many rows still can', () => {
    const g = faller(6, 30);
    const events: GameEvent[] = [];
    while (!g.rig.grounded) events.push(...run(g, 0.001));
    expect(cues(events)).toEqual([1, 2, 3].map((i) => ({ kind: 'crash', x: X, y: Y + i, left: 3 - i })));
  });

  it('has all of its levels, and the Works names the rows of each', () => {
    expect(BOTTOMLESS_RULES.built).toBe(3);
    expect(BOTTOMLESS_RULES.levels[1]).toMatch(/20 units.*2 rows/);
    expect(BOTTOMLESS_RULES.levels[2]).toMatch(/a row for every 10 units/);
  });
});

describe('what Bottomless shows and plays', () => {
  const drawn = (g: Game, level: ActiveLevel = 3): readonly Call[] => {
    const ctx = makeContext(100, 100);
    BOTTOMLESS_LOOK.rig?.(ctx, g, level, 1);
    return ctx.calls;
  };
  const count = (calls: readonly Call[], what: string): number => calls.filter(({ name }) => name === what).length;

  it('piles the load up on the rig, higher once the bay is over its size', () => {
    const g = hauler(6, 0);
    const [none, half, full, double] = [0, 0.5, 1, 2].map((share) => {
      g.cargo[COBALT] = baySize(g) * share;
      return count(drawn(g), 'arc');
    });
    expect(none).toBe(0);
    expect(half).toBeGreaterThan(0);
    expect(full).toBeGreaterThan(half ?? NaN);
    expect(double).toBeGreaterThan(full ?? NaN);
  });

  it('bends the rig under what is over the size, and only then', () => {
    const height = (units: number): unknown => {
      const ctx = makeContext(100, 100);
      BOTTOMLESS_LOOK.pose?.(ctx, hauler(6, units), 3, 1);
      return ctx.calls.find(({ name }) => name === 'scale')?.args[1];
    };
    expect(height(90)).toBe(1);
    expect(height(180)).toBeLessThan(1);
    expect(height(100_000)).toBeGreaterThan(0.8);
  });

  it('draws an arrow for each row that the fall would break, once it is fast enough, and counts them down', () => {
    const g = faller(6, 40);
    const resting = count(drawn(g), 'lineTo');
    const arrows = (level: ActiveLevel): number => (count(drawn(g, level), 'lineTo') - resting) / 4;
    expect(arrows(3)).toBe(0);
    until(g, () => g.rig.vy > RIG.safeLanding);
    expect([arrows(1), arrows(2), arrows(3)]).toEqual([0, 2, 4]);
    // An open tile makes the rig fast again. The rows that are left stay the same.
    setCell(g.world, X, Y + 2, CELL.empty);
    until(g, () => isOpen(g, Y + 1));
    expect(arrows(3)).toBe(3);
    until(g, () => g.rig.vy > RIG.safeLanding);
    expect(arrows(3)).toBe(3);
    until(g, () => g.rig.grounded);
    run(g, DT);
    expect(arrows(3)).toBe(0);
  });

  it('says how fast it climbs when it is over its size, and again only after a while', () => {
    const said = (units: number, seconds: number): readonly unknown[] => {
      const g = hauler(6, units);
      const fx = new Effects();
      const label = vi.spyOn(fx, 'label');
      for (let y = Y - 50; y < Y; y++) setCell(g.world, X, y, CELL.empty);
      for (let t = 0; t < seconds; t += 0.1) {
        run(g, 0.1, { up: true });
        BOTTOMLESS_LOOK.frame?.(fx, g, 3, 0.1);
      }
      return label.mock.calls.map(([, , text]) => text);
    };
    const share = Math.round(climbShare(hauler(6, 180)) * 100);
    expect(share).toBeLessThan(40);
    expect(said(90, 3)).toEqual([]);
    expect(said(180, 3)).toEqual([`Heavy, climbs at ${share}% speed`]);
    expect(said(180, 8)).toHaveLength(2);
  });

  it('names the units, and what they mean', () => {
    const fx = new Effects();
    const label = vi.spyOn(fx, 'label');
    const load = { kind: 'load', units: 61, isMore: false, climb: 0.4, rows: 2 } as const;
    for (const cue of [load, { ...load, units: 20, isMore: true }, { ...load, units: 10, isMore: true, rows: 1 }]) BOTTOMLESS_LOOK.cue?.(fx, hauler(6, 0), cue);
    expect(label.mock.calls.map(([, , text]) => text)).toEqual(['61 units, climbs at 40% speed', '20 units can break 2 rows', '10 units can break 1 row']);
  });

  it('shakes the screen and throws dust for a row that breaks', () => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    BOTTOMLESS_LOOK.cue?.(fx, hauler(6, 40), { kind: 'crash', x: X, y: Y + 1, left: 2 });
    expect(burst.mock.calls.map(([x, y]) => [Math.floor(x), Math.floor(y)])).toEqual([[X, Y + 1], [X, Y + 1]]);
    expect(fx.shake).toBeGreaterThan(0);
  });

  it('creaks lower under more weight, and a row that breaks has a sound of its own', () => {
    const played = (cue: BottomlessCue): { readonly tone: readonly (readonly unknown[])[]; readonly hiss: readonly unknown[] } => {
      const [tone, hiss] = [vi.fn(), vi.fn()];
      BOTTOMLESS_SOUND({ tone, hiss, ring: vi.fn() }, cue, hauler(6, 40));
      return { tone: tone.mock.calls, hiss: hiss.mock.calls };
    };
    const creak = (climb: number): number => Number(played({ kind: 'load', units: 100, isMore: false, climb, rows: 10 }).tone[0]?.[0]);
    expect(creak(0.3)).toBeLessThan(creak(0.4));
    expect(played({ kind: 'load', units: 100, isMore: false, climb: 0.4, rows: 10 }).hiss).toHaveLength(0);
    const blow = played({ kind: 'crash', x: X, y: Y, left: 2 });
    expect([blow.tone.length, blow.hiss.length]).toEqual([1, 1]);
  });
});
