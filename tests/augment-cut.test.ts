import { describe, expect, it } from 'vitest';
import { CUT, RIG, WORLD } from '../src/config';
import type { BossKind } from '../src/data/bosses';
import { drillNeed, ROCKS } from '../src/data/rocks';
import { CEILING, FLOOR, isInArena } from '../src/sim/arena';
import { CUT_RULES } from '../src/sim/augments/cut';
import { stateOf } from '../src/sim/augments/level';
import { bossHealth } from '../src/sim/boss';
import { CHOIR } from '../src/sim/choir';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { step } from '../src/sim/game';
import { fuelToTurnBack } from '../src/sim/home';
import { KEEPER } from '../src/sim/keeper';
import { LISTENER } from '../src/sim/listener';
import { buildOutpost } from '../src/sim/outposts';
import { digFuel, isInGround, placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { baySize, forgetPresses, maxFuel, maxHull, NO_INPUT, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell, tileOf } from '../src/sim/tiles';
import { standsAt, UNDERSTUDY } from '../src/sim/understudy';
import { slotTop, VISE, type Bite } from '../src/sim/vise';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, choirOf, DT, keeperOf, listenerOf, plainGame, putInCell, run, understudyOf, until, viseOf, withAugment } from './helpers';

const [X, Y] = [10, 200];
const HH = RIG.halfHeight;

/** A rig that stands in a hole in plain soil and faces right. The drill has this tier, counted from 1 as on the screen. */
function ready(tier: number, row = Y): Game {
  const g = withAugment(plainGame(), 'cut', tier);
  Object.assign(g.upgrades, { hull: 5, tank: 5 });
  putInCell(g, X, row);
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g), facing: 1 });
  g.tremorIn = 1e9;
  run(g, 2 * DT);
  return g;
}

const isCharging = (g: Game): boolean => g.rig.action.kind === 'charging';

/** Steps until the charge is over, and checks that the rig never gets into the ground. */
function finish(g: Game, input: Partial<Controls> = {}): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < 20; t += DT) {
    step(g, { ...NO_INPUT, ...input }, DT);
    events.push(...g.events.splice(0));
    expect(isInGround(g, g.rig.x, g.rig.y)).toBe(false);
    if (!isCharging(g)) return events;
  }
  throw new Error('the charge never ended');
}
/** One press, and all that comes of it. */
function charge(g: Game, input: Partial<Controls> = {}): GameEvent[] {
  askCut(g);
  const events = g.events.splice(0);
  return [...events, ...finish(g, input)];
}

/** The tiles below or beside the first hole that are open now, one after the other. */
function opened(g: Game, dx: number, dy: number): number {
  let tiles = 0;
  while (getCell(g.world, X + dx * (tiles + 1), Y + dy * (tiles + 1)) === CELL.empty) tiles += 1;
  return tiles;
}
/** Opens a piece of the world, from one corner to the other. */
function openUp(g: Game, left: number, top: number, right = left, bottom = top): void {
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) setCell(g.world, x, y, CELL.empty);
}
const inRow = (row: number): number => row + 1 - HH;
const reasons = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'cutStopped' ? [e.why] : []));
/** What the augment told the screen. */
const cues = (events: readonly GameEvent[]): readonly unknown[] => events.flatMap((e) => (e.kind === 'augment' && e.id === 'cut' ? [e.cue] : []));

function reload(g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  edit(data);
  const text = JSON.stringify(data);
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error('save did not load');
  return loaded.game;
}

it('Short cut has all three levels', () => {
  expect(CUT_RULES.built).toBe(3);
  expect(CUT_RULES.levels).toHaveLength(3);
});

describe('Short cut to the side', () => {
  it.each([[3, 4], [4, 4], [5, 6]])('at tier %i goes %i tiles, and is ready again after 8 seconds', (tier, tiles) => {
    const g = ready(tier);
    charge(g, { right: true });
    expect(g.rig.x).toBe(X + tiles + 0.5);
    expect(opened(g, 1, 0)).toBe(tiles);
    expect(g.cut.wait).toBeCloseTo(8, 1);
    until(g, () => g.cut.wait === 0, {}, 8.1);
  });
});

describe('Short cut straight down', () => {
  it('goes 6 tiles from tier 5 on, while the driver holds Down', () => {
    const g = ready(5);
    const events = charge(g, { down: true });
    expect([g.rig.x, opened(g, 0, 1)]).toEqual([X + 0.5, 6]);
    expect(g.rig.y).toBeCloseTo(inRow(Y + 6), 5);
    expect([opened(g, 1, 0), opened(g, -1, 0)]).toEqual([0, 0]);
    expect(cues(events)).toEqual([{ kind: 'down', x: X + 0.5, y: expect.closeTo(inRow(Y), 1), pull: 1 }]);
    // It stands at once, and none of this hurts.
    run(g, 0.05);
    expect([g.rig.grounded, g.rig.hull]).toEqual([true, maxHull(g)]);
    expect(g.cut.wait).toBeGreaterThan(7.8);
  });

  it('is not there at tiers 3 and 4, so the rig goes to where it faces', () => {
    for (const tier of [3, 4]) {
      const g = ready(tier);
      charge(g, { down: true });
      expect([g.rig.x, opened(g, 0, 1)]).toEqual([X + 4.5, 0]);
    }
  });

  /** A press while the rig digs. The driver lets go of all keys then, and presses these once the dig is over. */
  function pressInDig(tier: number, dig: Partial<Controls>, after: Partial<Controls> = {}): Game {
    const g = ready(tier);
    until(g, () => g.rig.action.kind === 'digging', dig);
    askCut(g);
    until(g, () => isCharging(g), after);
    finish(g, after);
    return g;
  }

  it('comes from a press while the rig digs down, also if the driver has let go of Down by the end of the dig', () => {
    for (const tier of [5, 6]) {
      const g = ready(tier);
      openUp(g, X, Y + 8, X + 1, Y + 9);
      until(g, () => g.rig.action.kind === 'digging', { down: true });
      askCut(g);
      until(g, () => isCharging(g));
      expect(g.rig.action).toMatchObject({ dir: 0 });
      finish(g);
      expect([g.rig.x, opened(g, 1, 0)]).toEqual([X + 0.5, 0]);
      expect(Math.floor(g.rig.y)).toBeGreaterThanOrEqual(Y + 7);
    }
    // A side that the driver holds then still comes first, and a dig to a side goes on to that side.
    expect(pressInDig(5, { down: true }, { right: true }).rig.x).toBe(X + 6.5);
    expect(pressInDig(5, { right: true }).rig.x).toBe(X + 7.5);
    // At tier 3, there is no way down.
    expect(pressInDig(3, { down: true }).rig.x).toBe(X + 4.5);
  });

  it('comes from a quick press of both keys in the last half second of the wait, too', () => {
    for (const tier of [5, 6]) for (const wait of [0.1, 0.3, 0.49]) {
      const g = ready(tier);
      openUp(g, X, Y + 9, X + 1, Y + 10);
      g.cut.wait = wait;
      askCut(g);
      run(g, 2 * DT, { down: true });
      until(g, () => isCharging(g));
      expect(g.rig.action, `${wait} s`).toMatchObject({ dir: 0 });
      finish(g);
      expect([g.rig.x, opened(g, 1, 0)]).toEqual([X + 0.5, 0]);
    }
  });

  it('gives way to a side that the driver holds later, while the press still waits', () => {
    const g = ready(5);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    askCut(g);
    until(g, () => g.rig.action.kind === 'free');
    g.cut.wait = 0.3;
    run(g, 2 * DT, { right: true });
    until(g, () => isCharging(g));
    expect(g.rig.action).toMatchObject({ dir: 1 });
  });

  it('comes from a press while the rig digs to its feet, also while gravity is turned', () => {
    const g = withAugment(ready(5), 'flip', 3);
    askFlip(g);
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    askCut(g);
    until(g, () => isCharging(g));
    finish(g);
    expect([g.rig.x, opened(g, 0, -1), opened(g, 1, 0), opened(g, 0, 1)]).toEqual([X + 0.5, 7, 0, 0]);
  });

  it('does not come from a press before a turn of gravity, because down is the other way then', () => {
    const g = withAugment(ready(5), 'flip', 3);
    askFlip(g);
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    askCut(g);
    g.flip.left = DT;
    until(g, () => isCharging(g));
    expect([g.flip.pull, g.rig.action]).toMatchObject([1, { dir: 1 }]);
  });

  it('does not come from a press that something has called off', () => {
    const g = ready(5);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    askCut(g);
    forgetPresses(g);
    until(g, () => g.rig.grounded && g.rig.action.kind === 'free');
    run(g, 2 * DT);
    charge(g);
    expect(g.rig.x).toBe(X + 6.5);
  });

  it('gives way to a side that the driver also holds', () => {
    const g = ready(5);
    charge(g, { down: true, right: true });
    expect([g.rig.x, opened(g, 0, 1)]).toEqual([X + 6.5, 0]);
  });

  it('goes to where the feet are while gravity is turned', () => {
    const g = withAugment(ready(5), 'flip', 3);
    askFlip(g);
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    charge(g, { down: true });
    expect([opened(g, 0, -1), opened(g, 0, 1)]).toEqual([6, 0]);
    expect(g.rig.y).toBeCloseTo(Y - 6 + HH, 5);
  });

  it('ends over the surface, where there is nothing to cut', () => {
    for (const tier of [5, 6]) {
      const g = withAugment(ready(tier, 2), 'flip', 3);
      askFlip(g);
      until(g, () => g.flip.pull < 0 && g.rig.grounded);
      charge(g, { down: true });
      expect(g.rig.y).toBeLessThanOrEqual(0);
      expect(g.rig.y).toBeGreaterThan(-0.2);
    }
  });

  it('goes to the middle of its column first', () => {
    for (const x of [X + 0.4, X + 0.6]) {
      const g = ready(5);
      g.rig.x = x;
      charge(g, { down: true });
      expect([g.rig.x, opened(g, 0, 1)]).toEqual([X + 0.5, 6]);
    }
  });

  it('stops in an outpost, and at tier 6 also in one that is further away', () => {
    for (const [tier, away] of [[5, 4], [6, 4], [6, 11]] as const) {
      const g = ready(tier);
      putInCell(g, X, Y + away);
      buildOutpost(g);
      putInCell(g, X, Y);
      expect(reasons(charge(g, { down: true }))).toEqual([]);
      expect(g.rig.y).toBeCloseTo(inRow(Y + away), 5);
    }
  });

  it('stops over ground that it does not cut, and says why', () => {
    for (const [cell, why] of [[rockCell(3), drillNeed(ROCKS[3]!)], [CELL.foundation, 'This ground does not break']] as const) {
      const g = ready(5);
      setCell(g.world, X, Y + 4, cell);
      expect(reasons(charge(g, { down: true }))).toEqual([why]);
      expect(getCell(g.world, X, Y + 4)).toBe(cell);
      expect(g.rig.y).toBeCloseTo(inRow(Y + 3), 5);
      // Right under the rig, it does not even begin, and costs no wait.
      const over = ready(5);
      setCell(over.world, X, Y + 1, cell);
      expect(reasons(charge(over, { down: true }))).toEqual([why]);
      expect([over.cut.wait, opened(over, 0, 1)]).toEqual([0, 0]);
    }
  });

  it('opens magma, which hurts and stops it', () => {
    const g = ready(6);
    setCell(g.world, X, Y + 3, CELL.magma);
    expect(charge(g, { down: true }).map(({ kind }) => kind)).toContain('magma');
    expect(opened(g, 0, 1)).toBe(3);
    expect(g.rig.y).toBeCloseTo(inRow(Y + 2), 5);
    expect(g.rig.hull).toBeLessThan(maxHull(g));
  });
});

describe('Short cut at tier 6', () => {
  it('goes on through the ground until it comes into a cave', () => {
    for (const [dx, dy, input] of [[1, 0, { right: true }], [0, 1, { down: true }]] as const) {
      const g = ready(6);
      openUp(g, X + 17 * dx, Y + 17 * dy, X + 17 * dx + 1, Y + 17 * dy + 1);
      const events = charge(g, input);
      expect([Math.floor(g.rig.x), Math.floor(g.rig.y)]).toEqual([X + 17 * dx, Y + 17 * dy]);
      expect(events.filter(({ kind }) => kind === 'dug')).toHaveLength(16);
      expect(g.cut.wait).toBeCloseTo(8, 1);
    }
  });

  it('ends in a shaft or a tunnel that crosses its way, such as one of the driver, and in a hole with a way out to only one side', () => {
    for (const sides of [[-1, 0, 1], [-1, 0], [0, 1]]) {
      const right = ready(6);
      for (const side of sides) openUp(right, X + 9, Y + side);
      charge(right, { right: true });
      expect(right.rig.x, `${sides}`).toBe(X + 9.5);
      const down = ready(6);
      for (const side of sides) openUp(down, X + side, Y + 9);
      charge(down, { down: true });
      expect(Math.floor(down.rig.y), `${sides}`).toBe(Y + 9);
    }
  });

  it('is never shorter than at tier 5, so it flies through a cave in its first 6 tiles', () => {
    for (const [last, end] of [[8, 6], [4, 12]] as const) {
      const right = ready(6);
      openUp(right, X + 2, Y - 1, X + last, Y);
      openUp(right, X + 12, Y - 1, X + 13, Y);
      charge(right, { right: true });
      expect(right.rig.x).toBe(X + end + 0.5);
      const down = ready(6);
      openUp(down, X - 1, Y + 2, X, Y + last);
      openUp(down, X - 1, Y + 12, X, Y + 13);
      charge(down, { down: true });
      expect(Math.floor(down.rig.y)).toBe(Y + end);
    }
  });

  it('goes past a hole of a single tile, because that is no cave', () => {
    for (const [dx, dy, input] of [[1, 0, { right: true }], [0, 1, { down: true }]] as const) {
      const g = ready(6);
      for (const hole of [3, 9]) openUp(g, X + hole * dx, Y + hole * dy);
      openUp(g, X + 14 * dx, Y + 14 * dy, X + 15 * dx, Y + 15 * dy);
      charge(g, input);
      expect([Math.floor(g.rig.x), Math.floor(g.rig.y)]).toEqual([X + 14 * dx, Y + 14 * dy]);
    }
  });

  it('goes 6 tiles through open air, and further only once it is in the ground', () => {
    const open = ready(6);
    openUp(open, X, Y - 1, X + 12, Y);
    charge(open, { right: true });
    expect(open.rig.x).toBe(X + 6.5);
    const wall = ready(6);
    openUp(wall, X, Y - 1, X + 3, Y);
    openUp(wall, X + 12, Y - 1, X + 13, Y);
    charge(wall, { right: true });
    expect(wall.rig.x).toBe(X + 12.5);
  });

  it('ends at the edge of the claim', () => {
    const g = ready(6);
    expect(reasons(charge(g, { right: true }))).toEqual(['The claim ends here']);
    expect(Math.floor(g.rig.x)).toBe(WORLD.width - 1);
  });

  it('ends before it takes the last fuel, as at tier 5, and says why', () => {
    for (const tier of [5, 6]) {
      const g = ready(tier);
      g.rig.fuel = 4 * CUT.fuel * digFuel(g, Y, tileOf(CELL.soil));
      expect(reasons(charge(g, { right: true }))).toEqual(['Not enough fuel to cut it']);
      expect(opened(g, 1, 0)).toBeGreaterThan(1);
      expect(opened(g, 1, 0)).toBeLessThan(4);
      expect(g.rig.fuel).toBeGreaterThan(0);
    }
  });

  it('keeps the fuel for the way home after its first 6 tiles', () => {
    const why = 'The rest of the fuel is for the way home';
    for (const [dx, dy, input] of [[1, 0, { right: true }], [0, 1, { down: true }]] as const) {
      const low = ready(6);
      low.rig.fuel = fuelToTurnBack(low) - 1;
      expect(reasons(charge(low, input))).toEqual([why]);
      expect(opened(low, dx, dy)).toBe(6);
      const some = ready(6);
      some.rig.fuel = fuelToTurnBack(some) + 1;
      expect(reasons(charge(some, input))).toEqual([why]);
      expect(opened(some, dx, dy)).toBeGreaterThan(6);
      expect(opened(some, dx, dy)).toBeLessThan(29);
      expect(some.rig.fuel).toBeGreaterThan(fuelToTurnBack(some) - 0.3);
    }
  });

  it('keeps less of it with the Pipeline, and with a Rocket that goes straight up', () => {
    /** The open way home first leads 60 rows down. */
    const winding = (): Game => {
      const g = ready(6);
      g.upgrades.engine = 5;
      for (const [left, top, right, bottom] of [[X - 3, Y, X, Y], [X - 3, Y, X - 3, Y + 60], [X - 6, Y + 60, X - 3, Y + 60], [X - 6, 0, X - 6, Y + 60]] as const) openUp(g, left, top, right, bottom);
      return g;
    };
    const fuel = fuelToTurnBack(winding()) - 1;
    const tiles = (change: (g: Game) => void): number => {
      const g = winding();
      change(g);
      g.rig.fuel = fuel;
      charge(g, { right: true });
      return opened(g, 1, 0);
    };
    expect(tiles(() => {})).toBe(6);
    expect(tiles((g) => { withAugment(g, 'rocket', 6); })).toBeGreaterThan(8);
    // The line of this outpost does not reach the rig, but the way home.
    expect(tiles((g) => { withAugment(g, 'pipeline', 3).outposts.push({ x: X - 9, row: Y + 30 }); })).toBeGreaterThan(8);
  });

  it('goes on when it goes up, because that makes the way home shorter', () => {
    const g = withAugment(ready(6), 'flip', 3);
    openUp(g, X, Y - 15, X + 1, Y - 14);
    askFlip(g);
    until(g, () => g.flip.pull < 0 && g.rig.grounded);
    g.rig.fuel = fuelToTurnBack(g) - 5;
    expect(reasons(charge(g, { down: true }))).toEqual([]);
    expect(Math.floor(g.rig.y)).toBe(Y - 14);
  });

  it('ends in the next tile when the driver presses again', () => {
    for (const [dx, dy, input] of [[1, 0, { right: true }], [-1, 0, { left: true }], [0, 1, { down: true }]] as const) {
      const g = ready(6);
      const middle = { x: X + 0.5, y: g.rig.y };
      const way = (): number => (g.rig.x - middle.x) * dx + (g.rig.y - middle.y) * dy;
      askCut(g);
      until(g, () => way() > 7.2, input);
      askCut(g);
      finish(g, input);
      expect(way()).toBeCloseTo(8, 5);
      expect([Math.floor(g.rig.x), Math.floor(g.rig.y)]).toEqual([X + 8 * dx, Y + 8 * dy]);
      // This press was only for that. The rig does not begin another charge, and it waits as always.
      g.events.length = 0;
      expect(reasons(run(g, 0.6))).toEqual([]);
      expect(isCharging(g)).toBe(false);
      expect(g.cut.wait).toBeGreaterThan(7);
    }
  });

  it('takes a second press in its first 6 tiles for a double press', () => {
    for (const [tier, tiles] of [[5, 6], [6, 12]] as const) {
      const g = ready(tier);
      openUp(g, X + 12, Y - 1, X + 13, Y);
      askCut(g);
      until(g, () => g.rig.x > X + 3.5, { right: true });
      askCut(g);
      expect(reasons(finish(g, { right: true }))).toEqual([]);
      expect(g.rig.x).toBe(X + tiles + 0.5);
    }
  });
});

describe('ore on the way of Short cut', () => {
  /** A charge to a cave that is 9 tiles away, with these cells on the way. */
  function through(tier: number, cells: readonly number[], prepare: (g: Game) => void = () => {}): { readonly g: Game; readonly events: readonly GameEvent[] } {
    const g = ready(tier);
    openUp(g, X + 9, Y - 1, X + 10, Y);
    cells.forEach((cell, i) => setCell(g.world, X + 3 + i, Y, cell));
    prepare(g);
    return { g, events: charge(g, { right: true }) };
  }

  it('makes it ready again at once at tier 6, and says so once', () => {
    const { g, events } = through(6, [oreCell(1), oreCell(2)]);
    expect(cues(events)).toEqual([{ kind: 'ready', x: X + 3.5, y: Y + 0.5 }]);
    expect([g.cut.wait, g.cargo[1], g.cargo[2]]).toEqual([0, 1, 1]);
    // The next one begins right away. Without ore, it costs the wait again.
    putInCell(g, X, Y + 20);
    openUp(g, X + 9, Y + 19, X + 10, Y + 20);
    expect(cues(charge(g, { right: true }))).toEqual([]);
    expect([g.rig.x, g.cut.wait]).toEqual([X + 9.5, CUT.wait]);
  });

  it('also does that when the bay is full and the ore is lost', () => {
    const { g, events } = through(6, [oreCell(1)], (full) => { full.cargo[0] = baySize(full); });
    expect(events.map(({ kind }) => kind)).toContain('bayFull');
    expect(g.cut.wait).toBe(0);
  });

  it('does nothing before tier 6, and nothing but ore does it', () => {
    for (const [tier, cells] of [[3, [oreCell(1)]], [5, [oreCell(1)]], [6, [relicCell(1), CELL.echo]], [6, []]] as const) {
      const { g, events } = through(tier, cells);
      expect(cues(events)).toEqual([]);
      expect(g.cut.wait).toBeCloseTo(8, 1);
    }
  });
});

describe('Short cut and the chamber of a boss', () => {
  it('ends when it gets there from above', () => {
    const g = ready(6, CEILING - 4);
    charge(g, { down: true });
    expect(isInArena(g)).toBe(true);
    expect(g.rig.y).toBeLessThan(CEILING + 0.5);
  });

  it('goes as far in there as through any open air, to a side and straight down', () => {
    for (const tier of [5, 6]) {
      for (const [input, dx, dy] of [[{ right: true }, 6, 0], [{ down: true }, 0, 6]] as const) {
        const g = ready(tier);
        placeRig(g, 5.5, CEILING + 6.5);
        charge(g, input);
        expect([g.rig.x, Math.floor(g.rig.y)], `tier ${tier}`).toEqual([5.5 + dx, CEILING + 6 + dy]);
        expect(g.cut.wait).toBeCloseTo(CUT.wait, 1);
      }
    }
  });

  it('ends straight down on the back of the boss, and does it no harm', () => {
    for (const tier of [5, 6]) {
      const g = ready(tier);
      g.boss.mode = 'fighting';
      const k = keeperOf(g);
      Object.assign(k, { attack: { kind: 'idle', left: 1e6 }, shards: [], waves: [], rocks: [] });
      const { hp } = k;
      placeRig(g, Math.floor(k.x) + 0.5, k.y - KEEPER.halfHeight - HH - 4);
      charge(g, { down: true });
      run(g, 0.1);
      expect([g.rig.onBoss, k.hp], `tier ${tier}`).toEqual([true, hp]);
      expect(g.rig.y).toBeCloseTo(k.y - KEEPER.halfHeight - HH, 1);
    }
  });

  const JAWS: Bite = { first: 0, meet: 20, gap: 4, cracked: 0, crack: 1, shows: 0, guard: null, lag: 0, way: 13 - VISE.rest, crank: 1e6, stop: 1e6, grind: null, caught: false, opened: null };
  /** Both jaws of the Vise are 13 tiles out. */
  const jaws = (g: Game): void => {
    const v = viseOf(g);
    v.jaws[0].out = v.jaws[1].out = 13;
    v.turn = { kind: 'close', bite: { ...JAWS } };
  };
  /** Puts each boss where a rig can stand on it, and says in which column and at which row that is, and how far above it the charge begins. */
  const STANDS: readonly (readonly [name: string, kind: BossKind, put: (g: Game) => readonly [x: number, top: number, above: number]])[] = [
    ['a bell of the Choir', 'choir', (g) => {
      const c = choirOf(g);
      c.turn = { kind: 'rest', left: 1e6 };
      Object.assign(c.bells[0]!, { x: 10.5, y: CHOIR.stuckY, place: { kind: 'stuck', left: 1e6, forked: false, slammed: false } });
      return [10.5, CHOIR.stuckY - CHOIR.height, 4];
    }],
    ['the open throat of the Listener', 'listener', (g) => {
      const floor = CEILING + 9;
      openUp(g, 6, CEILING, 30, floor - 1);
      listenerOf(g).act = { kind: 'gape', left: 1e6, spot: { side: 'below', column: 17, floor, top: floor - LISTENER.rows }, shakeAt: 0 };
      return [17.5, floor, 4];
    }],
    ['the top of a jaw of the Vise', 'vise', (g) => {
      jaws(g);
      openUp(g, 4, CEILING - 6, 4, CEILING - 1);
      return [4.5, CEILING, 4];
    }],
    ['the gap in the teeth of the Vise', 'vise', (g) => {
      jaws(g);
      return [12.5, slotTop(JAWS, JAWS.gap) + VISE.slotRows, 1];
    }],
    ['the Understudy on its back', 'understudy', (g) => {
      Object.assign(understudyOf(g), { x: 10.5, way: 1, y: standsAt(1), vx: 0, vy: 0, act: { kind: 'down', left: 1e6 } });
      return [10.5, FLOOR - UNDERSTUDY.lyingHeight, 4];
    }],
  ];
  it.each(STANDS)('ends straight down on %s too, and does it no harm', (_, kind, put) => {
    for (const tier of [5, 6]) {
      const g = withAugment(plainGame(1, bossAt(kind)), 'cut', tier);
      Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g), mercy: 1e9 });
      g.tremorIn = 1e9;
      g.boss.mode = 'fighting';
      const [x, top, above] = put(g);
      placeRig(g, x, top - above - HH);
      const health = bossHealth(g);
      charge(g, { down: true });
      expect(g.rig.y + HH, `tier ${tier}`).toBeCloseTo(top, 5);
      run(g, 0.1);
      expect([g.rig.onBoss, g.boss.mode, bossHealth(g)], `tier ${tier}`).toEqual([true, 'fighting', health]);
    }
  });

  it('ends 50 m above it on the way up, before the boss would heal, but only in a fight', () => {
    for (const [mode, isHigher] of [['fighting', false], ['fallen', true]] as const) {
      const g = withAugment(withAugment(plainGame(1, bossAt('keeper')), 'cut', 6), 'flip', 6);
      Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g), mercy: 1e9 });
      g.boss.mode = mode;
      const k = keeperOf(g);
      Object.assign(k, { attack: { kind: 'idle', left: 1e6 }, shards: [], waves: [], rocks: [], hp: 100 });
      placeRig(g, 5.5, CEILING + HH);
      Object.assign(g.flip, { pull: -1, left: 1e3, by: 'driver' });
      const events = charge(g, { down: true });
      expect(g.rig.y < CEILING - 10, mode).toBe(isHigher);
      expect([k.mode, k.hp]).toEqual([mode, 100]);
      if (isHigher) continue;
      expect(g.rig.y).toBeCloseTo(CEILING - 10 + HH, 5);
      expect(reasons(events)).toEqual(['The boss heals if you go higher']);
      // From there, a charge up does not begin, and costs no wait.
      g.cut.wait = 0;
      askCut(g);
      run(g, 2 * DT, { down: true });
      expect([isCharging(g), g.cut.wait]).toEqual([false, 0]);
    }
  });

  it('ends upside down at the glass of the Understudy', () => {
    const g = withAugment(withAugment(plainGame(1, bossAt('understudy')), 'cut', 6), 'flip', 6);
    Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g), mercy: 1e9 });
    placeRig(g, 5.5, CEILING + 3.5);
    g.boss.mode = 'fighting';
    askFlip(g);
    until(g, () => g.flip.pull < 0);
    charge(g, { down: true });
    expect(g.rig.y).toBeCloseTo(CEILING + HH, 1);
    expect(getCell(g.world, 5, CEILING - 1)).toBe(CELL.soil);
  });
});

describe('Short cut and a save', () => {
  it('go on the same after a reload in the middle of a long charge', () => {
    for (const input of [{ right: true }, { down: true }]) {
      const start = (): Game => {
        const g = ready(6);
        for (const [x, y] of [[X + 3, Y], [X, Y + 3]] as const) setCell(g.world, x, y, oreCell(1));
        openUp(g, X + 15, Y - 1, X + 16, Y);
        openUp(g, X, Y + 15, X + 1, Y + 16);
        askCut(g);
        return g;
      };
      const plain = start();
      finish(plain, input);
      for (const seconds of [0.1, 0.4, 0.9]) {
        const g = start();
        run(g, seconds, input);
        expect(isCharging(g)).toBe(true);
        const loaded = reload(g);
        expect([loaded.rig.action, loaded.augments]).toEqual([g.rig.action, g.augments]);
        finish(loaded, input);
        expect([loaded.rig.x, loaded.rig.y, loaded.cut.wait]).toEqual([expect.closeTo(plain.rig.x, 5), expect.closeTo(plain.rig.y, 5), plain.cut.wait]);
      }
    }
  });

  it('start anew if what it remembers is damaged', () => {
    const g = ready(6);
    const good = { ore: true, down: -1 };
    const withState = (state: unknown): Game => reload(g, (data) => { Object.assign(Object(Object(data['augments'])['states']), { cut: state }); });
    expect(stateOf(withState(good), 'cut')).toEqual(good);
    for (const bad of [null, 7, {}, { ...good, ore: 'yes' }]) expect(stateOf(withState(bad), 'cut')).toEqual({ ore: false, down: 0 });
    for (const bad of [undefined, true, 2]) expect(stateOf(withState({ ...good, down: bad }), 'cut')).toEqual({ ore: true, down: 0 });
  });
});

it('a run without augments keeps Short cut as it was, also with the best drill', () => {
  const g = ready(6);
  g.augments = null;
  g.bossesBeaten = 3;
  setCell(g.world, X + 2, Y, oreCell(1));
  expect(cues(charge(g, { down: true }))).toEqual([]);
  expect([g.rig.x, opened(g, 1, 0), opened(g, 0, 1)]).toEqual([X + 4.5, 4, 0]);
  expect(g.cut.wait).toBeCloseTo(8, 1);
});
