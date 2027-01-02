// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { MAGNET_SOUND } from '../src/audio/augments/magnet';
import { RIG } from '../src/config';
import type { ActiveLevel } from '../src/data/augments';
import { ORES } from '../src/data/ores';
import { MAGNET_LOOK } from '../src/render/augments/magnet';
import { Effects } from '../src/render/fx';
import { CEILING } from '../src/sim/arena';
import { bestOreFrom, MAGNET_RULES, REACH, type MagnetCue } from '../src/sim/augments/magnet';
import { columnsOf, type OrePlace } from '../src/sim/jobs';
import { baySize, cargoUnits, createGame, maxFuel, maxHull, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, tileOf } from '../src/sim/tiles';
import { startTrip } from '../src/sim/trip';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, plainGame, putInCell, run, until, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];
/** Cheap and good ore, and two between them. */
const [RUST, SALT, COBALT, MILK] = [0, 1, 2, 3];
const TIERS = [[3, 1], [5, 2], [6, 3]] as const;

function driver(tier: number, g = plainGame()): Game {
  withAugment(g, 'magnet', tier);
  putInCell(g, X, Y);
  g.rig.fuel = maxFuel(g);
  return g;
}

const ore = (g: Game, x: number, y: number, kind: number): void => setCell(g.world, x, y, oreCell(kind));
const at = (g: Game, x: number, y: number): number => getCell(g.world, x, y);
/** Ore on all sides of the rig, and below it. */
function ring(g: Game, kind: number): void {
  for (let x = X - 1; x <= X + 1; x++) for (let y = Y - 1; y <= Y + 1; y++) if (x !== X || y !== Y) ore(g, x, y, kind);
}
const pulls = (events: readonly GameEvent[]): readonly MagnetCue[] => events.flatMap((e) => (e.kind === 'augment' && e.id === 'magnet' ? [e.cue] : []));
const inGround = (g: Game): number => g.world.cells.reduce((sum, code) => sum + (tileOf(code).kind === 'ore' ? 1 : 0), 0);

describe('the Magnet', () => {
  it.each([[3, 2], [4, 2], [5, 4], [6, 8]])('at tier %i pulls ore from %i tiles away, in a circle', (tier, reach) => {
    const g = driver(tier);
    const inside = [[X + reach, Y], [X - reach, Y], [X, Y + reach], [X, Y - reach]] as const;
    const outside = [[X + reach + 1, Y], [X, Y - reach - 1], [X + reach, Y + reach]] as const;
    for (const [x, y] of [...inside, ...outside]) ore(g, x, y, RUST);
    run(g, 3);
    expect(inside.map(([x, y]) => at(g, x, y))).toEqual(inside.map(() => CELL.soil));
    expect(outside.map(([x, y]) => at(g, x, y))).toEqual(outside.map(() => oreCell(RUST)));
    expect(g.cargo[RUST]).toBe(inside.length);
  });

  it.each(TIERS)('at tier %i pulls in the ore that the fuel for the way home counts with', (tier, level) => {
    const g = withAugment(createGame(2), 'magnet', tier);
    for (const [x, y] of [[1, 12], [38, 40], [20, 90], [12, 200], [30, 330], [20, 470]] as const) {
      setCell(g.world, x, y + 1, CELL.soil);
      putInCell(g, x, y);
      g.rig.fuel = maxFuel(g);
      const best = bestOreFrom(g.world, level, x, y);
      expect(pulls(run(g, 0.35))[0], `column ${x}, row ${y}`).toEqual({ ...best, out: null });
    }
  });

  it.each(TIERS)('at tier %i counts with no ore out of its reach, and with nothing that is not ore', (tier, level) => {
    const g = driver(tier);
    const reach = REACH[level];
    for (const [x, y] of [[X + reach + 1, Y], [X, Y - reach - 1], [X + reach, Y + reach], [X - reach, Y - reach]] as const) ore(g, x, y, MILK);
    [CELL.magma, CELL.gas, CELL.foundation, relicCell(0)].forEach((code, i) => setCell(g.world, X - 1 + i, Y + 1, code));
    expect(bestOreFrom(g.world, level, X, Y)).toBeNull();
  });

  it('leaves soil and no hole, so the rig stays where it is and no tile counts as dug', () => {
    const g = driver(3);
    ring(g, COBALT);
    const { y, hull } = g.rig;
    run(g, 4);
    expect(g.cargo[COBALT]).toBe(8);
    expect(at(g, X, Y + 1)).toBe(CELL.soil);
    expect([g.rig.y, g.rig.hull, g.rig.grounded, g.stats.tilesDug, g.trip.tiles]).toEqual([y, hull, true, 0, 0]);
  });

  it('counts what it pulls as ore from this trip, also for a delivery from one part of the map', () => {
    const g = driver(3);
    g.jobs.splice(0, g.jobs.length, { kind: 'delivery', ore: COBALT, units: 9, place: { fromRow: 50, side: null, found: [0, 0] }, pay: 1, accepted: true });
    ring(g, COBALT);
    run(g, 4);
    expect(g.trip.mined[COBALT]).toBe(8);
    expect(g.jobs[0]).toMatchObject({ place: { found: [8, 0] } });
  });

  it('takes the best ore first, and the closer one if two are worth the same', () => {
    const g = driver(5);
    ore(g, X + 1, Y, RUST);
    ore(g, X - 1, Y, COBALT);
    ore(g, X - 3, Y, MILK);
    ore(g, X + 2, Y, MILK);
    expect(pulls(run(g, 2)).map(({ x, ore: kind }) => [x - X, kind])).toEqual([[2, MILK], [-3, MILK], [-1, COBALT], [1, RUST]]);
  });

  it('pulls one unit at a time, and faster at each level', () => {
    const counts = TIERS.map(([tier]) => {
      const g = driver(tier);
      for (let x = X - 2; x <= X + 2; x++) for (let y = Y - 2; y <= Y + 2; y++) if (x !== X || y !== Y) ore(g, x, y, RUST);
      const seen = run(g, 1.8);
      expect(seen.filter(({ kind }) => kind === 'ore')).toHaveLength(pulls(seen).length);
      return pulls(seen).length;
    });
    expect(counts).toEqual([6, 10, 18]);
  });

  it('leaves everything that is not ore alone', () => {
    const g = driver(3);
    const others = [CELL.magma, CELL.gas, relicCell(0)];
    others.forEach((code, i) => setCell(g.world, X - 1 + i, Y + 1, code));
    expect(pulls(run(g, 2))).toEqual([]);
    expect(others.map((_, i) => at(g, X - 1 + i, Y + 1))).toEqual(others);
  });

  it('swaps the cheapest ore of a full bay for better ore, which then lies where the better one was', () => {
    const g = driver(3);
    g.cargo[RUST] = 2;
    g.cargo[SALT] = baySize(g) - 2;
    ore(g, X + 2, Y, MILK);
    const seen = pulls(run(g, 1));
    expect(seen).toEqual([{ x: X + 2, y: Y, ore: MILK, out: RUST }]);
    expect([g.cargo[RUST], g.cargo[SALT], g.cargo[MILK]]).toEqual([1, baySize(g) - 2, 1]);
    expect(at(g, X + 2, Y)).toBe(oreCell(RUST));
  });

  it('does not swap for ore that is worth the same or less, so it comes to an end', () => {
    const g = driver(3);
    g.cargo[SALT] = baySize(g);
    ore(g, X + 1, Y, SALT);
    ore(g, X - 1, Y, RUST);
    expect(pulls(run(g, 2))).toEqual([]);
    expect(g.cargo[SALT]).toBe(baySize(g));
  });

  it('keeps the ore of a delivery in a full bay', () => {
    const g = driver(3);
    g.jobs.splice(0, g.jobs.length, { kind: 'delivery', ore: RUST, units: 6, pay: 1, accepted: true });
    g.cargo[RUST] = 8;
    g.cargo[SALT] = baySize(g) - 8;
    ring(g, MILK);
    run(g, 5);
    // Two more than the job asks for, and then the next cheapest.
    expect([g.cargo[RUST], g.cargo[SALT], g.cargo[MILK]]).toEqual([6, baySize(g) - 14, 8]);
  });

  it('takes what a delivery still needs before better ore, also into a full bay, and then goes on with the best', () => {
    for (const isFull of [false, true]) {
      const g = driver(3);
      g.jobs.splice(0, g.jobs.length, { kind: 'delivery', ore: SALT, units: 2, second: { ore: RUST, units: 1 }, pay: 1, accepted: true });
      if (isFull) g.cargo[COBALT] = baySize(g);
      for (const x of [X - 2, X - 1, X + 1]) ore(g, x, Y, SALT);
      ore(g, X + 1, Y + 1, RUST);
      ore(g, X + 2, Y, MILK);
      const seen = pulls(run(g, 3));
      expect(seen.slice(0, 3).map(({ ore: kind }) => kind).sort()).toEqual([RUST, SALT, SALT]);
      expect(seen[3]?.ore).toBe(MILK);
      expect(g.cargo.slice(0, 4)).toEqual(isFull ? [1, 2, baySize(g) - 4, 1] : [1, 3, 0, 1]);
    }
  });

  it('gives no such place to ore that the delivery does not count, or before the driver takes the job', () => {
    const first = (place: OrePlace, accepted = true): number | undefined => {
      const g = driver(3);
      g.jobs.splice(0, g.jobs.length, { kind: 'delivery', ore: SALT, units: 4, place, pay: 1, accepted });
      ore(g, X + 1, Y, SALT);
      ore(g, X + 2, Y, MILK);
      return pulls(run(g, 1))[0]?.ore;
    };
    const [, lastLeft] = columnsOf('left');
    expect(X + 1).toBeGreaterThan(lastLeft);
    expect(first({ fromRow: Y, side: null, found: [0, 0] })).toBe(SALT);
    expect(first({ fromRow: Y, side: null, found: [0, 0] }, false)).toBe(MILK);
    expect(first({ fromRow: Y + 1, side: null, found: [0, 0] })).toBe(MILK);
    expect(first({ fromRow: 0, side: 'left', found: [0, 0] })).toBe(MILK);
  });

  it('never turns ore from elsewhere into ore that a delivery counts', () => {
    const full = baySize(driver(3));
    /** A full bay of Saltglass from elsewhere and Cobalt thread, one ore in the ground, and a delivery of Saltglass from this row on. */
    const play = (salt: number, beside: number, fromRow = Y, second?: { readonly ore: number; readonly units: number }): { readonly found: unknown; readonly beside: number } => {
      const g = driver(3);
      g.jobs.splice(0, g.jobs.length, { kind: 'delivery', ore: SALT, units: 9, ...(second && { second }), place: { fromRow, side: null, found: [0, 0] }, pay: 1, accepted: true });
      Object.assign(g.cargo, { [SALT]: salt, [COBALT]: full - salt });
      ore(g, X + 1, Y, beside);
      run(g, 4);
      const [job] = g.jobs;
      return { found: job?.kind === 'delivery' ? job.place?.found : null, beside: at(g, X + 1, Y) };
    };
    // There is nothing else to give for it.
    expect(play(full, SALT)).toEqual({ found: [0, 0], beside: oreCell(SALT) });
    // The unit in the ground counts once, and something else goes out.
    expect(play(12, SALT)).toEqual({ found: [1, 0], beside: oreCell(COBALT) });
    // For better ore, the cheapest ore would go. Here it stays, and the next one goes.
    expect(play(12, MILK)).toEqual({ found: [0, 0], beside: oreCell(COBALT) });
    // Of two ores that the job wants, neither takes the place of the other.
    expect(play(full, RUST, Y, { ore: RUST, units: 9 })).toEqual({ found: [0, 0], beside: oreCell(RUST) });
    // Where the job does not count it, the cheapest ore goes as always.
    expect(play(full, MILK, Y + 5)).toEqual({ found: [0, 0], beside: oreCell(SALT) });
  });

  it('saves better ore from the drill, which would destroy it with a full bay', () => {
    const g = driver(3);
    g.cargo[RUST] = baySize(g);
    ore(g, X, Y + 1, MILK);
    until(g, () => g.stats.tilesDug === 1, { down: true });
    expect([g.cargo[RUST], g.cargo[MILK]]).toEqual([baySize(g) - 1, 1]);
  });

  it.each([['keeps the kinds of ore that finish the job for the bay', [7, 5, 12], [5, 5, 5, 9]], ['keeps none of them while the job needs more', [7, 4, 13], [0, 0, 12, 12]]])('%s', (_, bay, after) => {
    const g = driver(3);
    // This job asks for 5 units of 3 kinds.
    g.gear.bay.step = 2;
    startTrip(g);
    bay.forEach((units, kind) => { g.cargo[kind] = units; g.trip.mined[kind] = units; });
    for (const x of [X - 2, X - 1, X + 1, X + 2]) for (let y = Y - 1; y <= Y + 1; y++) ore(g, x, y, MILK);
    run(g, 6);
    expect(g.cargo.slice(0, 4)).toEqual(after);
  });

  it('loses no ore on its way through a real map, also with a full bay', () => {
    const g = createGame(2);
    for (let y = 5; y < 420; y++) setCell(g.world, X, y, CELL.empty);
    Object.assign(g.upgrades, { engine: 5, hull: 5 });
    withAugment(g, 'magnet', 6);
    Object.assign(g.rig, { x: X + 0.5, y: 300, fallFrom: 300, grounded: false, fuel: maxFuel(g), hull: maxHull(g) });
    const all = inGround(g);
    const seen = Array.from({ length: 12 }, (_, i) => pulls(run(g, 1, { up: i % 3 === 0 }))).flat();
    expect(cargoUnits(g)).toBe(baySize(g));
    expect(seen.some(({ out }) => out !== null)).toBe(true);
    expect(inGround(g) + cargoUnits(g)).toBe(all);
  });

  it('rests above the ground, so a bay that was sold stays empty', () => {
    const g = driver(6);
    for (let x = X - 5; x <= X + 5; x++) ore(g, x, 2, MILK);
    Object.assign(g.rig, { x: X + 0.5, y: -RIG.halfHeight });
    run(g, 1);
    expect(cargoUnits(g)).toBe(0);
  });

  it('reaches as far in the chamber of a boss as anywhere else', () => {
    for (const [tier, level] of TIERS) {
      const g = driver(tier, plainGame(1, bossAt('listener')));
      const row = CEILING + 4;
      for (let x = X - 10; x <= X + 10; x++) setCell(g.world, x, row, oreCell(MILK));
      putInCell(g, X, row);
      const seen = pulls(run(g, 4)).map(({ x }) => Math.abs(x - X));
      expect(Math.max(...seen), `tier ${tier}`).toBe(REACH[level]);
    }
  });

  it('has all of its levels, and the Works names the reach of each', () => {
    expect(MAGNET_RULES.built).toBe(3);
    for (const [, level] of TIERS) expect(MAGNET_RULES.levels[level - 1]).toContain(`${REACH[level]} tiles`);
  });
});

describe('what the Magnet shows and plays', () => {
  const world = (g: Game, level: ActiveLevel): readonly Call[] => {
    const ctx = makeContext(100, 100);
    MAGNET_LOOK.world?.(ctx, g, level, 1);
    return ctx.calls;
  };
  /** The middle of each piece of ore on its way. */
  const pieces = (g: Game): readonly number[] => world(g, 1).flatMap(({ name, args: [, x, , width] }) => (name === 'drawImage' ? [Number(x) + Number(width) / 2] : []));

  it('draws how far it reaches, and nothing in town', () => {
    const g = driver(6);
    const widest = (level: ActiveLevel): number => Math.max(...world(g, level).map(({ name, args }) => (name === 'arc' ? Number(args[2]) : 0)));
    expect(([1, 2, 3] as const).map(widest)).toEqual([2.5, 4.5, 8.5]);
    g.rig.y = -RIG.halfHeight;
    expect(world(g, 3)).toEqual([]);
  });

  it('lets the ore fly to the rig, and the swapped one from there into the ground', () => {
    const g = driver(3);
    const fx = new Effects();
    const label = vi.spyOn(fx, 'label');
    MAGNET_LOOK.cue?.(fx, g, { x: X + 2, y: Y, ore: MILK, out: RUST });
    expect(label.mock.calls.map(([, , text]) => text)).toEqual([`-1 ${ORES[RUST]?.name}`]);
    const [first, back] = pieces(g);
    expect(first).toBeCloseTo(X + 2.5);
    expect(back).toBeCloseTo(X + 0.5);
    MAGNET_LOOK.frame?.(fx, g, 1, 0.2);
    const [later, laterBack] = pieces(g);
    expect(later).toBeLessThan(X + 2.5);
    expect(laterBack).toBeGreaterThan(X + 0.5);
    MAGNET_LOOK.frame?.(fx, g, 1, 0.2);
    expect(pieces(g)).toEqual([]);
  });

  it('plays a higher note for better ore, and one more for a swap', () => {
    const notes = (cue: Partial<MagnetCue>): readonly (readonly unknown[])[] => {
      const tone = vi.fn();
      MAGNET_SOUND({ tone, hiss: vi.fn(), ring: vi.fn() }, { x: X, y: Y, ore: RUST, out: null, ...cue }, driver(3));
      return tone.mock.calls;
    };
    expect(notes({})).toHaveLength(1);
    expect(Number(notes({ ore: MILK })[0]?.[1])).toBeGreaterThan(Number(notes({})[0]?.[1]));
    expect(notes({ ore: MILK, out: RUST })).toHaveLength(2);
  });
});
