// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { FREEZER_SOUND } from '../src/audio/augments/freezer';
import { WORLD } from '../src/config';
import { ORES } from '../src/data/ores';
import { FREEZER_LOOK } from '../src/render/augments/freezer';
import { Effects } from '../src/render/fx';
import { CEILING } from '../src/sim/arena';
import { crystalAt, FREEZER_RULES, iceIn } from '../src/sim/augments/freezer';
import { baySize, maxFuel, maxHull, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { getCell, oreValueAt, setCell } from '../src/sim/world';
import { bossAt, counterFor, DT, plainGame, putInCell, run, until, withAugment } from './helpers';
import { makeContext, recordDrawing } from './recorder';

recordDrawing();
const [X, Y] = [20, 300];
const ICE = oreCell(crystalAt(Y));

/** Something hot, as seen from the first tile of the rig. It is magma if nothing else is said. */
type Hot = readonly [dx: number, dy: number, code?: number];

function cold(tier: number, hot: readonly Hot[], lamp = 0): Game {
  const g = withAugment(plainGame(), 'freezer', tier);
  Object.assign(g.upgrades, { lamp, hull: 5 });
  putInCell(g, X, Y);
  g.rig.fallFrom = g.rig.y;
  g.rig.fuel = maxFuel(g);
  g.rig.hull = maxHull(g);
  for (const [dx, dy, code = CELL.magma] of hot) setCell(g.world, X + dx, Y + dy, code);
  return g;
}
const at = (g: Game, dx: number, dy: number): number => getCell(g.world, X + dx, Y + dy);
const cuesIn = (events: readonly GameEvent[]): unknown[] => events.flatMap((event) => (event.kind === 'augment' ? [event] : []));

describe('the Freezer', () => {
  it('turns magma next to the rig into crystal at once, and gas from the next level on', () => {
    const near: readonly Hot[] = [[1, 0], [-1, 1], [0, -1], [1, 1, CELL.gas], [2, 0], [0, -2, CELL.gas]];
    const after = (tier: number): number[] => {
      const g = cold(tier, near);
      run(g, 1);
      return near.map(([dx, dy]) => at(g, dx, dy));
    };
    const { magma, gas } = CELL;
    expect(after(2)).toEqual([magma, magma, magma, gas, magma, gas]);
    for (const tier of [3, 4]) expect(after(tier)).toEqual([ICE, ICE, ICE, gas, magma, gas]);
    expect(after(5)).toEqual([ICE, ICE, ICE, ICE, magma, gas]);
  });

  it('is faster than the drill, so a rig that digs into heat takes no harm and brings home the crystal', () => {
    const g = cold(5, [[0, 1], [0, 2, CELL.gas], [0, 3]]);
    until(g, () => g.stats.tilesDug === 3, { down: true });
    expect(g.rig.hull).toBe(maxHull(g));
    expect(g.cargo[crystalAt(Y)]).toBe(3);
  });

  it('still leaves gas to burn a rig at the first level', () => {
    const g = cold(3, [[0, 1, CELL.gas]]);
    until(g, () => g.stats.tilesDug > 0, { down: true });
    expect(g.rig.hull).toBeLessThan(maxHull(g));
  });

  it('makes an ore of that depth, worth no more than the usual one there and no less than a third of it', () => {
    const seen = new Set<number>();
    for (let row = 200; row < WORLD.soilRows; row++) {
      const index = crystalAt(row);
      const ore = ORES[index];
      if (!ore) throw new Error(`no ore at row ${row}`);
      expect(ore.value).toBeLessThanOrEqual(oreValueAt(row));
      expect(ore.value).toBeGreaterThan(oreValueAt(row) / 3);
      expect(row).toBeGreaterThanOrEqual(ore.rows[0]);
      expect(row).toBeLessThanOrEqual(ore.rows[2]);
      seen.add(index);
    }
    // It gets better on the way down, and it is never the best ore.
    expect([...seen]).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.size).toBeGreaterThan(3);
    expect(seen).not.toContain(ORES.length - 1);
    // No heat is up there, but a row without a cheaper ore must not break it.
    expect(crystalAt(1)).toBe(0);
  });

  it('freezes everything hot in the light of the lamp at the last level, and nothing in the dark', () => {
    const hot: readonly Hot[] = [[4, 0], [-4, 1, CELL.gas], [3, -2], [15, 0], [-15, 0, CELL.gas]];
    const after = (tier: number, lamp: number): number[] => {
      const g = cold(tier, hot, lamp);
      run(g, 1);
      return hot.map(([dx, dy]) => at(g, dx, dy));
    };
    const same = hot.map(([, , code = CELL.magma]) => code);
    expect(after(6, 5)).toEqual([ICE, ICE, ICE, ICE, ICE]);
    // This lamp shows almost nothing so far down.
    expect(after(6, 2)).toEqual(same);
    expect(after(5, 5)).toEqual(same);
  });

  it('goes out from the rig in a wave, the closest tiles first', () => {
    const row = Array.from({ length: 9 }, (_, i) => [i + 3, 0] as const);
    const g = cold(6, row, 5);
    const cues = cuesIn(run(g, 1)) as { cue: { tiles: readonly (readonly [number, number])[] } }[];
    expect(cues.map(({ cue }) => cue.tiles.map(([x]) => x - X))).toEqual([[3, 4, 5, 6, 7, 8], [9, 10, 11]]);
  });

  it('freezes what the driver sees at the end of an open shaft, however weak the lamp is', () => {
    const g = cold(6, [[0, 6], [1, 4], [4, 4]]);
    for (let y = 1; y < 6; y++) setCell(g.world, X, Y + y, CELL.empty);
    run(g, 0.2);
    expect([at(g, 0, 6), at(g, 1, 4), at(g, 4, 4)]).toEqual([ICE, ICE, CELL.magma]);
  });

  it('counts magma for the jobs that ask for it once the driver digs out its crystal, and gas for none', () => {
    const g = cold(5, [[1, 0], [2, 0, CELL.gas], [3, 0], [-1, 0]]);
    setCell(g.world, X + 4, Y, ICE);
    g.upgrades.cooling = 5;
    const shield = counterFor(g, 'cooling', 6);
    run(g, DT / 2);
    expect([at(g, 1, 0), at(g, -1, 0), shield.count]).toEqual([ICE, ICE, 0]);
    const counts: number[] = [];
    for (let i = 1; i <= 4; i++) {
      until(g, () => g.stats.tilesDug === i, { right: true });
      counts.push(shield.count);
    }
    expect(counts).toEqual([1, 1, 2, 2]);
    expect(g.cargo[crystalAt(Y)]).toBe(4);
    // With a full bay the crystal is lost, but the driver has dug it out.
    g.cargo[0] = baySize(g);
    setCell(g.world, X + 5, Y, CELL.magma);
    until(g, () => g.stats.tilesDug === 5, { right: true });
    expect([g.cargo[crystalAt(Y)], shield.count]).toEqual([4, 3]);
  });

  it('says once which tiles have frozen, and nothing where nothing is hot', () => {
    const g = cold(3, [[1, 0]]);
    expect(cuesIn(run(g, 1))).toEqual([{ kind: 'augment', id: 'freezer', cue: { tiles: [[X + 1, Y]] } }]);
    expect(cuesIn(run(cold(6, [], 5), 1))).toEqual([]);
  });

  it('knows its crystals until the drill takes them', () => {
    const g = cold(3, [[1, 0], [-1, 0]]);
    setCell(g.world, X, Y + 1, ICE);
    run(g, DT / 2);
    const cells = [Y * WORLD.width + X - 1, Y * WORLD.width + X + 1];
    expect([...iceIn(g)].sort()).toEqual(cells);
    until(g, () => g.stats.tilesDug > 0, { right: true });
    expect(iceIn(g)).toEqual([cells[0]]);
  });

  it('forgets a crystal once a Magnet has put another ore in its place', () => {
    const g = withAugment(cold(5, [], 5), 'magnet', 5);
    g.cargo[0] = baySize(g);
    setCell(g.world, X + 1, Y, CELL.gas);
    run(g, DT / 2);
    expect(iceIn(g)).toHaveLength(1);
    until(g, () => g.cargo[crystalAt(Y)] === 1);
    expect(at(g, 1, 0)).toBe(oreCell(0));
    expect(iceIn(g)).toEqual([]);
  });

  it('freezes in the chamber of a boss what it freezes anywhere else', () => {
    const row = CEILING + 4;
    const ice = oreCell(crystalAt(row));
    for (const [tier, after] of [[3, [ice, CELL.gas, CELL.magma]], [5, [ice, ice, CELL.magma]], [6, [ice, ice, ice]]] as const) {
      const g = withAugment(plainGame(1, bossAt('listener')), 'freezer', tier);
      g.upgrades.lamp = 5;
      putInCell(g, X, row);
      g.rig.fuel = maxFuel(g);
      const hot = [[1, CELL.magma], [-1, CELL.gas], [3, CELL.magma]] as const;
      for (const [dx, code] of hot) setCell(g.world, X + dx, row, code);
      run(g, 0.5);
      expect(hot.map(([dx]) => getCell(g.world, X + dx, row)), `tier ${tier}`).toEqual(after);
    }
  });

  it('comes back from a save with its crystals, and refuses anything else', () => {
    expect(FREEZER_RULES.read({ magma: [5, 900], gas: [7] })).toEqual({ magma: [5, 900], gas: [7] });
    for (const wrong of [null, 7, {}, { magma: [] }, { magma: 1, gas: [] }, { magma: [], gas: ['5'] }, { magma: [1.5], gas: [] }, { magma: [-1], gas: [] }]) expect(() => FREEZER_RULES.read(wrong)).toThrow('crystal');
  });

  it('has all of its levels', () => {
    expect(FREEZER_RULES.built).toBe(3);
  });
});

describe('the look and the sound of the Freezer', () => {
  it('is a flask on the back of the rig, with one more rib at each level', () => {
    const ribs = ([1, 2, 3] as const).map((level) => {
      const ctx = makeContext(100, 100);
      FREEZER_LOOK.rig?.(ctx, cold(6, []), level, 1);
      return ctx.calls.filter(({ name }) => name === 'stroke').length;
    });
    expect(ribs[1]).toBe((ribs[0] ?? 0) + 1);
    expect(ribs[2]).toBe((ribs[1] ?? 0) + 1);
    for (const facing of [-1, 1] as const) {
      const ctx = makeContext(100, 100);
      const g = cold(6, []);
      g.rig.facing = facing;
      FREEZER_LOOK.rig?.(ctx, g, 1, 1);
      expect(Math.sign(Number(ctx.calls.find(({ name }) => name === 'ellipse')?.args[0]))).toBe(-facing);
    }
  });

  it('puts ice around each crystal, so no ore that glows looks hot', () => {
    const g = cold(3, [[1, 0], [-1, 0]]);
    run(g, DT / 2);
    const blocks = (): number[] => {
      const ctx = makeContext(100, 100);
      FREEZER_LOOK.world?.(ctx, g, 1, 1);
      return ctx.calls.filter(({ name }) => name === 'roundRect').map(({ args: [x] }) => Math.floor(Number(x))).sort();
    };
    expect(blocks()).toEqual([X - 1, X + 1]);
    // Far from the rig, nobody sees it.
    g.rig.y -= 100;
    expect(blocks()).toEqual([]);
  });

  it('breathes a little mist, and throws ice where something freezes', () => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    const mist = (random: number): number => {
      burst.mockClear();
      vi.spyOn(Math, 'random').mockReturnValue(random);
      FREEZER_LOOK.frame?.(fx, cold(3, []), 1, 1 / 60);
      return burst.mock.calls.length;
    };
    expect([mist(0), mist(0.99)]).toEqual([1, 0]);
    burst.mockClear();
    FREEZER_LOOK.cue?.(fx, cold(3, []), { tiles: [[X + 1, Y], [X + 4, Y]] });
    expect(new Set(burst.mock.calls.map(([x]) => Math.floor(x)))).toEqual(new Set([X + 1, X + 4]));
  });

  it('cracks once and rings for up to three tiles', () => {
    const notes = (count: number): number => {
      const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
      FREEZER_SOUND(sound, { tiles: Array.from({ length: count }, (_, i) => [i, Y] as const) }, cold(3, []));
      expect(sound.hiss).toHaveBeenCalledTimes(1);
      return sound.tone.mock.calls.length;
    };
    expect(notes(2)).toBe(notes(1) * 2);
    expect(notes(6)).toBe(notes(3));
  });
});
