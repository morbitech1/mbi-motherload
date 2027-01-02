import { describe, expect, it } from 'vitest';
import { FUSE_FALL, FUSE_SECONDS, RIG, WORLD } from '../src/config';
import { SHELF_ROWS } from '../src/data/rocks';
import { CEILING, FLOOR } from '../src/sim/arena';
import { step, useItem } from '../src/sim/game';
import { KEEPER } from '../src/sim/keeper';
import { NO_INPUT, type Charge, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { DT, hurtKeeper, keeperOf, plainGame, putInCell, run } from './helpers';

/** The place of a rig or a charge that lies on this row. */
const on = (row: number): number => row - RIG.halfHeight;

/** Opens a shaft, one or more columns wide, from one row down to another. */
function digShaft(g: Game, x: number, from: number, to: number, width = 1): void {
  for (let y = from; y <= to; y++) for (let i = 0; i < width; i++) setCell(g.world, x + i, y, CELL.empty);
}

/** Sets a charge from a place in the air, and leaves the rig hanging there without a use for fuel. */
function drop(g: Game, x: number, y: number, item: 'cap' | 'breach' = 'cap'): Charge {
  Object.assign(g.rig, { x, y, vx: 0, vy: 0, grounded: false, onBoss: false, action: { kind: 'free' }, fuel: 1e6 });
  g.items[item] = 1;
  expect(useItem(g, item)).toBe(true);
  const charge = g.charges.at(-1);
  if (!charge) throw new Error('no charge was set');
  return charge;
}

/** Runs the game with the rig held in its place, and stops early once the last charge is gone. */
function watch(g: Game, seconds: number): { readonly events: GameEvent[]; readonly seconds: number } {
  const { x, y } = g.rig;
  const events: GameEvent[] = [];
  let t = 0;
  while (t < seconds && g.charges.length > 0) {
    step(g, NO_INPUT, DT);
    Object.assign(g.rig, { x, y, vx: 0, vy: 0 });
    events.push(...g.events.splice(0));
    t += DT;
  }
  return { events, seconds: t };
}

const blasts = (events: readonly GameEvent[]) => events.flatMap((e) => (e.kind === 'explosion' ? [{ x: e.x, y: e.y }] : []));

/** The rig is in the chamber with the Keeper awake, which does nothing for a while and cannot hurt it. */
function withKeeper(): Game {
  const g = plainGame();
  g.deepestRow = WORLD.soilRows;
  Object.assign(g.rig, { x: 8, y: on(FLOOR), hull: 1e6, fuel: 1e6, mercy: 1e9 });
  run(g, 0.05);
  expect(g.boss.mode).toBe('fighting');
  keeperOf(g).attack = { kind: 'stalk', left: 1e6 };
  return g;
}

const backOf = (g: Game): number => keeperOf(g).y - KEEPER.halfHeight;

describe('a charge in the air', () => {
  it('falls just like the rig, straight down', () => {
    const g = plainGame();
    digShaft(g, 10, 50, 90);
    const charge = drop(g, 10.5, 50.5);
    g.rig.hull = 1e6;
    let far = 0;
    while (g.charges.length > 0) {
      step(g, NO_INPUT, DT);
      expect(charge.y).toBeCloseTo(g.rig.y, 9);
      expect(charge.x).toBe(10.5);
      far = Math.max(far, charge.y - 50.5);
    }
    expect(far).toBeGreaterThan(3);
  });

  it.each([['flies off', { up: true, right: true }], ['falls', { right: true }]])('starts to fall from rest, also when the rig %s', (_, input) => {
    const g = plainGame();
    digShaft(g, 10, 50, 90, 5);
    Object.assign(g.rig, { x: 10.5, y: 60.5, grounded: false, fuel: 1e6 });
    run(g, 0.4, input);
    g.items.cap = 1;
    useItem(g, 'cap');
    const [charge] = g.charges;
    const { x, y } = g.rig;
    run(g, 0.2);
    expect(charge?.x).toBe(x);
    expect(charge?.y).toBeCloseTo(y + 0.5 * RIG.gravity * 0.2 ** 2, 1);
  });

  it.each([
    ['soil', CELL.soil], ['the hardest rock', rockCell(3)], ['the foundation of an outpost', CELL.foundation], ['ore', oreCell(0)], ['gas', CELL.gas], ['magma', CELL.magma],
  ])('comes to rest on %s', (_, cell) => {
    const g = plainGame();
    digShaft(g, 10, 50, 53);
    setCell(g.world, 10, 54, cell);
    const charge = drop(g, 10.5, 50.5);
    watch(g, 0.69);
    expect(charge.y).toBe(on(54));
    expect(charge.vy).toBe(0);
  });

  it('lies on a ledge that would hold the rig', () => {
    const g = plainGame();
    digShaft(g, 10, 50, 90);
    setCell(g.world, 11, 50, CELL.empty);
    const charge = drop(g, 10.9, 50.4);
    watch(g, 0.6);
    expect(charge.y).toBe(on(51));
  });

  it('falls on when the ground below it goes away', () => {
    const g = plainGame();
    putInCell(g, 10, 50);
    const charge = drop(g, 10.5, on(51));
    watch(g, 0.2);
    expect(charge.y).toBe(on(51));
    digShaft(g, 10, 51, 53);
    watch(g, 0.45);
    expect(charge.y).toBeGreaterThan(on(51) + 1);
  });

  it('stays where the rig digs until the hole is open, and then drops into it', () => {
    const g = plainGame();
    putInCell(g, 10, 50);
    run(g, 0.1, { down: true });
    while (g.rig.action.kind === 'digging' && g.rig.action.elapsed < 0.8 * g.rig.action.duration) step(g, NO_INPUT, DT);
    g.items.cap = 1;
    const { y } = g.rig;
    expect(Math.floor(y)).toBe(51);
    useItem(g, 'cap');
    const [charge] = g.charges;
    run(g, 0.05);
    expect(charge?.y).toBe(y);
    while (g.rig.action.kind === 'digging') step(g, NO_INPUT, DT);
    run(g, 0.3);
    expect(charge?.y).toBe(on(52));
  });
});

describe('the fuse of a charge', () => {
  it.each([['in the middle of a cell', 10.5], ['on a ledge, with the middle over a shaft', 10.9]])('takes 0.7 seconds under a rig that stands %s', (_, x) => {
    const g = plainGame();
    digShaft(g, 10, 50, 50, 2);
    if (x === 10.9) digShaft(g, 10, 51, 90);
    drop(g, x, on(51));
    const { events, seconds } = watch(g, 3);
    expect(seconds).toBeCloseTo(0.7, 1);
    expect(blasts(events)).toEqual([{ x, y: on(51) }]);
  });

  it('takes 0.7 seconds after a short fall too', () => {
    const g = plainGame();
    digShaft(g, 10, 50, 52);
    drop(g, 10.5, 50.5);
    const { events, seconds } = watch(g, 3);
    expect(seconds).toBeCloseTo(0.7, 1);
    expect(blasts(events)).toEqual([{ x: 10.5, y: on(53) }]);
  });

  it('takes 0.7 seconds in the air too, so in a deep shaft it goes off about three and a half tiles down', () => {
    const g = plainGame();
    digShaft(g, 10, 50, 89);
    drop(g, 10.5, 50.5);
    const { events, seconds } = watch(g, 20);
    expect(seconds).toBeCloseTo(FUSE_SECONDS, 1);
    expect(FUSE_FALL).toBeCloseTo(3.43, 2);
    const [blast, ...more] = blasts(events);
    expect(more).toEqual([]);
    expect(blast?.x).toBe(10.5);
    expect(blast?.y).toBeCloseTo(50.5 + FUSE_FALL, 1);
    // It clears the walls around it, and the bottom of the shaft stays as it is.
    for (const [x, y] of [[9, 52], [11, 52], [9, 54], [11, 54]] as const) expect(getCell(g.world, x, y), `${x}, ${y}`).toBe(CELL.empty);
    for (const [x, y] of [[9, 51], [11, 51], [9, 55], [11, 55], [10, 90]] as const) expect(getCell(g.world, x, y), `${x}, ${y}`).toBe(CELL.soil);
  });

  it.each([[3.3, true], [3.6, false]])('reaches ground %d tiles below the charge: %s', (rows, lands) => {
    const g = plainGame();
    digShaft(g, 10, 50, 59);
    drop(g, 10.5, on(60) - rows);
    const [blast] = blasts(watch(g, 3).events);
    expect(blast?.y === on(60)).toBe(lands);
  });

  it('takes 0.7 seconds wherever the charge falls', () => {
    for (let x = 0; x < WORLD.width; x++) {
      const g = plainGame();
      digShaft(g, x, 0, WORLD.soilRows - 1);
      const at = Math.min(WORLD.width - RIG.halfWidth, Math.max(RIG.halfWidth, x + 0.9));
      drop(g, at, 0.3);
      const { events, seconds } = watch(g, 45);
      expect(g.charges, `column ${x}`).toEqual([]);
      expect(seconds, `column ${x}`).toBeCloseTo(FUSE_SECONDS, 1);
      expect(blasts(events)).toHaveLength(1);
    }
  });
});

describe('a charge from above', () => {
  it('opens a shelf that the rig hovers over', () => {
    const g = plainGame();
    digShaft(g, 8, 54, 59, 5);
    for (let x = 0; x < g.world.width; x++) for (let dy = 0; dy < SHELF_ROWS; dy++) setCell(g.world, x, 60 + dy, rockCell(1));
    drop(g, 10.5, 56.5);
    watch(g, 3);
    for (let dy = 0; dy < SHELF_ROWS; dy++) expect(getCell(g.world, 10, 60 + dy)).toBe(CELL.empty);
  });

  /** How many rows are open below a rig that sets so many charges in one place, each one after the blast of the last, or all at once. */
  const depth = (count: number, atOnce: boolean): number => {
    const g = plainGame();
    putInCell(g, 10, 50);
    for (let i = 0; i < count; i++) {
      drop(g, 10.5, on(51));
      if (!atOnce) watch(g, 9);
    }
    watch(g, 9);
    let row = 51;
    while (getCell(g.world, 10, row) === CELL.empty) row += 1;
    return row - 51;
  };

  it('falls into the hole of the one before it, so several go deeper than one, until the hole is too deep for the fuse', () => {
    expect([1, 2, 3, 4, 5].map((count) => depth(count, false))).toEqual([2, 4, 6, 6, 6]);
  });

  it('goes off together with one that was set at the same time, so the two go no deeper than one', () => {
    expect([1, 2, 3].map((count) => depth(count, true))).toEqual([2, 2, 2]);
  });

  it('stops at the floor of an outpost and leaves it whole', () => {
    const g = plainGame();
    digShaft(g, 10, 40, 60);
    setCell(g.world, 10, 61, CELL.foundation);
    g.outposts.push({ x: 10, row: 60 });
    drop(g, 10.5, 58, 'breach');
    expect(blasts(watch(g, 9).events)).toEqual([{ x: 10.5, y: on(61) }]);
    expect(getCell(g.world, 10, 61)).toBe(CELL.foundation);
  });

  it('does not hurt the rig, whatever it blows up', () => {
    const g = plainGame();
    digShaft(g, 10, 50, 52);
    for (const [x, y, cell] of [[9, 52, CELL.gas], [11, 52, CELL.magma], [10, 53, CELL.gas]] as const) setCell(g.world, x, y, cell);
    drop(g, 10.5, 50.5);
    const { events } = watch(g, 3);
    expect(events.map((e) => e.kind)).toContain('explosion');
    expect(events.filter((e) => e.kind === 'hurt')).toEqual([]);
    for (const [x, y] of [[9, 52], [11, 52], [10, 53]] as const) expect(getCell(g.world, x, y)).toBe(CELL.empty);
  });
});

describe('a charge in the fight with the Keeper', () => {
  // How far the drawn shell is below the top of the back, and past its side the floor.
  it.each([[0, 0], [1, 0.16], [-1.76, 0.6], [2, 0.91], [2.14, 1.2], [2.35, 2 * KEEPER.halfHeight]])('lands on its shell from above, %d tiles from the middle, and breaks into it', (side, lower) => {
    const g = withKeeper();
    const charge = drop(g, keeperOf(g).x + side, on(backOf(g)) - 0.2, 'breach');
    keeperOf(g).attack = { kind: 'spines', left: 1e6 };
    const { events } = watch(g, 3);
    const [blast] = blasts(events);
    expect(blast?.x).toBe(charge.x);
    expect(Math.abs((blast?.y ?? 0) - on(backOf(g)) - lower)).toBeLessThan(0.15);
    expect(keeperOf(g).hp).toBe(KEEPER.maxHp - 140);
  });

  it('falls to the floor when the Keeper walks away under it, and goes up with it in a jump', () => {
    const g = withKeeper();
    const k = keeperOf(g);
    k.attack = { kind: 'spines', left: 1e6 };
    const charge = drop(g, k.x, backOf(g) - RIG.halfHeight);
    Object.assign(g.rig, { x: 3 });
    // Long enough for the jump and the fall after it.
    charge.fuse = 1.5;
    watch(g, 0.1);
    expect(charge.y).toBe(on(backOf(g)));
    const before = charge.y;
    k.attack = { kind: 'slam', vy: -11 };
    watch(g, 0.2);
    expect(charge.y).toBeLessThan(before - 1);
    Object.assign(k, { x: 34, y: FLOOR - KEEPER.halfHeight, attack: { kind: 'spines', left: 1e6 } });
    const { events } = watch(g, 3);
    expect(blasts(events).map(({ y }) => y)).toEqual([on(FLOOR)]);
  });

  it.each([
    ['close above it', 3.2, 'hurts'], ['so far above it that it goes off in the air', 3.7, 'seen'], ['just in reach of the blast', 6, 'seen'],
    ['out of reach of the blast', 6.3, 'misses'], ['right under the ceiling', 10, 'misses'], ['the shaft, where the Keeper cannot hit back', 13, 'misses'],
  ])('from %s, %d rows: %s', (_, rows, what) => {
    const g = withKeeper();
    const k = keeperOf(g);
    k.attack = { kind: 'spines', left: 1e6 };
    digShaft(g, 19, CEILING - 8, CEILING - 1, 2);
    drop(g, k.x, on(backOf(g)) - rows, 'breach');
    const { events } = watch(g, 3);
    expect(blasts(events)).toHaveLength(1);
    expect(blasts(events)[0]?.y).toBeCloseTo(on(backOf(g)) - Math.max(0, rows - FUSE_FALL), 1);
    expect(k.hp).toBe(KEEPER.maxHp - (what === 'hurts' ? 140 : 0));
    expect(events.filter((e) => e.kind === 'blastSeen')).toHaveLength(what === 'seen' ? 1 : 0);
    // It braces for as long as after a blast that hurt it.
    if (what === 'misses') expect(k.braced).toBe(0);
    else expect(k.braced).toBeGreaterThan(2.9);
  });

  it.each([[3.2, true], [3.7, false]])('counts from where the Keeper is in its jump when it is set there, %d rows above it: %s', (rows, counts) => {
    const g = withKeeper();
    const k = keeperOf(g);
    Object.assign(k, { y: k.y - 2.3, attack: { kind: 'slam', vy: 0 } });
    drop(g, k.x, on(backOf(g)) - rows, 'breach');
    const { events } = watch(g, 3);
    expect(k.y).toBe(FLOOR - KEEPER.halfHeight);
    expect(k.hp).toBe(KEEPER.maxHp - (counts ? 140 : 0));
    expect(events.filter((e) => e.kind === 'blastSeen')).toHaveLength(counts ? 0 : 1);
  });

  it('gives it no time to brace when it goes off in the shaft above, or before the fight', () => {
    const g = withKeeper();
    digShaft(g, 10, CEILING - 10, CEILING - 4);
    drop(g, 10.5, CEILING - 9.5);
    expect(blasts(watch(g, 3).events)).toHaveLength(1);
    expect(g.boss.braced).toBe(0);
    const early = plainGame();
    digShaft(early, 10, CEILING - 10, CEILING - 1);
    drop(early, 10.5, CEILING - 2);
    const [blast] = blasts(watch(early, 5).events);
    expect(blast?.y).toBeGreaterThan(CEILING + 1);
    expect(early.boss).toMatchObject({ mode: 'asleep', braced: 0 });
  });

  it.each([['before the charge lands', 3, 0.3], ['from under the charge', 0, 0.6]])('still counts when the Keeper steps away %s, and it goes off in the air', (_, rows, seconds) => {
    const g = withKeeper();
    const k = keeperOf(g);
    k.attack = { kind: 'spines', left: 1e6 };
    drop(g, k.x, on(backOf(g)) - rows, 'breach');
    Object.assign(g.rig, { x: 3 });
    watch(g, seconds);
    k.x += KEEPER.halfWidth + 1;
    const { events } = watch(g, 3);
    expect(blasts(events)[0]?.y).toBeLessThan(on(FLOOR) - 1);
    expect(k.hp).toBe(KEEPER.maxHp - 140);
    expect(events.map((e) => e.kind)).not.toContain('blastSeen');
  });

  it('does nothing when it misses, so the next one can follow at once', () => {
    const g = withKeeper();
    const k = keeperOf(g);
    k.attack = { kind: 'spines', left: 1e6 };
    drop(g, k.x + 8, CEILING + 1, 'breach');
    const { events } = watch(g, 3);
    expect(blasts(events)).toHaveLength(1);
    expect(events.map((e) => e.kind)).not.toContain('blastSeen');
    expect(k).toMatchObject({ hp: KEEPER.maxHp, braced: 0 });
  });

  it.each([['its back', 0], ['far too high above it', 9]])('falls and goes off after a win too, and nothing else happens: from %s', (_, rows) => {
    const g = withKeeper();
    const k = keeperOf(g);
    drop(g, k.x, on(backOf(g)) - rows);
    Object.assign(g.rig, { x: 3 });
    watch(g, 0.1);
    hurtKeeper(g, 1e6);
    expect(g.status.kind).toBe('won');
    g.events.length = 0;
    const { hull } = g.rig;
    const { events } = watch(g, 3);
    // No label either, because each one needs an event of its own.
    expect(events.map((e) => e.kind)).toEqual(['explosion']);
    expect(g.rig.hull).toBe(hull);
    expect(g.status.kind).toBe('won');
  });
});
