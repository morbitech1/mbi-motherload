import { describe, expect, it } from 'vitest';
import { OUTPOST } from '../src/data/outposts';
import { CEILING, FLOOR } from '../src/sim/arena';
import { stateOf } from '../src/sim/augments/level';
import { closestEnd, lowestEnd, PIPELINE, PIPELINE_RULES, reachOf, type PipelineCue } from '../src/sim/augments/pipeline';
import { loadGame, saveGame } from '../src/sim/save';
import { maxFuel, type Game, type GameEvent } from '../src/sim/state';
import { bossAt, DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';

/** Where the outpost stands in these tests. */
const [X, ROW] = [20, 200];

/** A run with a pipeline, and with an outpost in each of these places. */
function plumber(tier: number, outposts: readonly (readonly [x: number, row: number])[] = [[X, ROW]], bossNumber = 0): Game {
  const g = withAugment(plainGame(1, bossNumber), 'pipeline', tier);
  for (const [x, row] of outposts) g.outposts.push({ x, row });
  g.tremorIn = 1e9;
  return g;
}

/** Whether the tank gets fuller in a cell of its own, anywhere in the ground. */
function fills(g: Game, x: number, y: number): boolean {
  putInCell(g, x, y);
  g.rig.fuel = 1;
  run(g, 0.1);
  return g.rig.fuel > 1;
}

const cues = (events: readonly GameEvent[]): PipelineCue['kind'][] =>
  events.flatMap((e) => (e.kind === 'augment' && e.id === 'pipeline' ? [e.cue.kind] : []));

describe('where the Pipeline reaches', () => {
  it('has all of its levels', () => {
    expect(PIPELINE_RULES.built).toBe(3);
  });

  it('includes the last tile, and always fills while it says that it has the rig', () => {
    for (const [tier, tiles] of [[3, 10], [5, 25]] as const) {
      const g = plumber(tier, [[5, ROW]]);
      for (const [x, y] of [[0, tiles], [tiles, 0], [0, -tiles]] as const) expect(fills(g, 5 + x, ROW + y), `tier ${tier}: ${x}, ${y}`).toBe(true);
      for (const [x, y] of [[0, tiles + 1], [tiles + 1, 0], [0, -tiles - 1]] as const) expect(fills(g, 5 + x, ROW + y), `tier ${tier}: ${x}, ${y}`).toBe(false);
      // Out of the last tile bit by bit, from inside.
      putInCell(g, 5, ROW);
      run(g, 0.1);
      for (let out = tiles - 0.5; out < tiles + 1.5; out += 0.05) {
        Object.assign(g.rig, { x: 5.5 + out, y: ROW + 0.5, vx: 0, vy: 0, fuel: 5 });
        run(g, DT / 2);
        expect(g.rig.fuel > 5, `${out.toFixed(2)} tiles away`).toBe(stateOf(g, 'pipeline').isLinked);
      }
      expect(stateOf(g, 'pipeline').isLinked).toBe(false);
    }
  });

  it('is within 10 tiles of an outpost at tier 3, in every direction', () => {
    for (const tier of [3, 4]) {
      const g = plumber(tier);
      for (const [x, y] of [[0, 0], [0, 9], [0, -9], [9, 0], [-9, 0], [6, 7]] as const) expect(fills(g, X + x, ROW + y), `${x}, ${y}`).toBe(true);
      for (const [x, y] of [[0, 11], [0, -11], [11, 0], [-11, 0], [8, 8]] as const) expect(fills(g, X + x, ROW + y), `${x}, ${y}`).toBe(false);
    }
  });

  it('is within 25 tiles of an outpost at tier 5', () => {
    const g = plumber(5);
    for (const [x, y] of [[0, 24], [0, -24], [15, 15]] as const) expect(fills(g, X + x, ROW + y), `${x}, ${y}`).toBe(true);
    for (const [x, y] of [[0, 26], [0, -26], [18, 19]] as const) expect(fills(g, X + x, ROW + y), `${x}, ${y}`).toBe(false);
  });

  it('is everywhere above the deepest outpost at tier 6, and around it', () => {
    const g = plumber(6, [[1, 80], [2, ROW]]);
    for (const [x, y] of [[39, 1], [39, 100], [39, ROW], [0, 150], [2, ROW + 24]] as const) expect(fills(g, x, y), `${x}, ${y}`).toBe(true);
    for (const [x, y] of [[39, ROW + 2], [2, ROW + 26]] as const) expect(fills(g, x, y), `${x}, ${y}`).toBe(false);
  });

  it('begins in town too, over the whole width of the map', () => {
    for (const [tier, tiles] of [[3, 10], [5, 25], [6, 25]] as const) {
      const g = plumber(tier, []);
      for (const x of [0, X, 39]) {
        expect(fills(g, x, tiles - 1), `tier ${tier}, column ${x}`).toBe(true);
        expect(fills(g, x, tiles + 1), `tier ${tier}, column ${x}`).toBe(false);
      }
    }
  });

  it('does nothing below tier 3', () => {
    expect(fills(plumber(2), X, ROW)).toBe(false);
  });

  it('is as far in the chamber of a boss as anywhere else', () => {
    for (const [tier, tiles] of [[3, 10], [5, 25], [6, 25]] as const) {
      const g = plumber(tier, [[X, CEILING - tiles + 5]], bossAt('listener'));
      expect(fills(g, X, CEILING + 4), `tier ${tier}`).toBe(true);
      expect(fills(g, X, CEILING + 7), `tier ${tier}`).toBe(false);
    }
  });

  it('gets into a chamber only from tier 5 on, from the lowest row where an outpost can stand', () => {
    for (const [tier, isIn] of [[3, false], [5, true], [6, true]] as const) {
      for (const row of [CEILING, FLOOR - 1]) expect(fills(plumber(tier, [[X, OUTPOST.maxRow]], bossAt('listener')), X, row), `tier ${tier}, row ${row}`).toBe(isIn);
    }
  });

  it('comes from the end that is closest', () => {
    const g = plumber(3, [[X, 40], [X, ROW]]);
    const from = (y: number): number => { putInCell(g, X, y); return closestEnd(g).y; };
    expect([from(5), from(35), from(150)]).toEqual([0, 40.5, ROW + 0.5]);
    expect(lowestEnd(g).y).toBe(ROW + 0.5);
    expect(lowestEnd(plumber(3, []))).toMatchObject({ y: 0, isTown: true });
  });
});

describe('what the Pipeline does', () => {
  it('fills a quarter of the tank in a second, for no money', () => {
    for (const tier of [3, 5, 6]) {
      const g = plumber(tier);
      putInCell(g, X, ROW);
      run(g, 1); // The radio pays for the first time at this depth.
      g.rig.fuel = 1;
      const { cash } = g;
      run(g, 1);
      expect((g.rig.fuel - 1) / maxFuel(g)).toBeCloseTo(PIPELINE.fill, 1);
      expect(g.cash).toBe(cash);
    }
  });

  it('never fills more than the tank holds', () => {
    const g = plumber(5);
    putInCell(g, X, ROW);
    g.rig.fuel = maxFuel(g);
    for (let i = 0; i < 100; i++) {
      run(g, DT);
      expect(g.rig.fuel).toBeLessThanOrEqual(maxFuel(g));
    }
    expect(g.rig.fuel).toBeCloseTo(maxFuel(g), 1);
  });

  it('is no help of the kind that spoils the job for a new tank', () => {
    const g = plumber(3);
    putInCell(g, X, ROW);
    g.rig.fuel = 1;
    run(g, 1);
    expect([g.trip.jerrycan, g.trip.ride]).toEqual([false, false]);
  });
});

describe('what the Pipeline says', () => {
  it('is one word when it takes hold, and one when it lets go', () => {
    const g = plumber(3);
    putInCell(g, X, ROW + 20);
    expect(cues(run(g, 0.2))).toEqual([]);
    putInCell(g, X, ROW + 8);
    expect(cues(run(g, 0.2))).toEqual(['linked']);
    expect(cues(run(g, 0.2))).toEqual([]);
    putInCell(g, X, ROW + 20);
    expect(cues(run(g, 0.2))).toEqual(['left']);
    expect(cues(run(g, 0.2))).toEqual([]);
  });

  it('is nothing more while the rig moves about at the edge', () => {
    const g = plumber(3);
    const at = (past: number): PipelineCue['kind'][] => {
      Object.assign(g.rig, { x: X + 0.5, y: ROW + 0.5 + reachOf(1) + past, vx: 0, vy: 0 });
      return cues(run(g, DT));
    };
    expect(at(-0.1)).toEqual(['linked']);
    for (let i = 0; i < 5; i++) expect([...at(0.3), ...at(-0.1)]).toEqual([]);
    expect(at(PIPELINE.slack + 0.2)).toEqual(['left']);
  });

  it('is once that the tank is full, and only after it was low', () => {
    const g = plumber(3);
    putInCell(g, X, ROW);
    g.rig.fuel = maxFuel(g) * 0.95;
    expect(cues(run(g, 3))).toEqual(['linked']);
    g.rig.fuel = maxFuel(g) * 0.3;
    expect(cues(run(g, 6))).toEqual(['full']);
  });
});

describe('a save of the Pipeline', () => {
  it('remembers that the line has the rig', () => {
    const g = plumber(3);
    putInCell(g, X, ROW);
    g.rig.fuel = 1;
    until(g, () => stateOf(g, 'pipeline').isLinked);
    g.events.length = 0;
    const store = makeStore();
    expect(saveGame(store, g)).toBe(true);
    const loaded = loadGame(store);
    if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
    expect(stateOf(loaded.game, 'pipeline')).toEqual({ isLinked: true, wasLow: true });
    expect(cues(run(loaded.game, 0.2))).toEqual([]);
  });

  it('refuses a state that is wrong', () => {
    expect(PIPELINE_RULES.read({ isLinked: true, wasLow: false })).toEqual({ isLinked: true, wasLow: false });
    for (const wrong of [null, 'on', {}, { isLinked: true }]) expect(() => PIPELINE_RULES.read(wrong), JSON.stringify(wrong)).toThrow();
  });
});
