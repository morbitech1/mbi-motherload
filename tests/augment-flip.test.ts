// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { FLIP, TOWN_RESERVE, WORLD } from '../src/config';
import { drawPointers } from '../src/render/pointers';
import { CEILING } from '../src/sim/arena';
import { FLIP_RULES, flipRest, flipSeconds, isTelling } from '../src/sim/augments/flip';
import { askFlip, flipWait, turnLeft } from '../src/sim/flip';
import { loadGame, saveGame } from '../src/sim/save';
import { maxFuel, maxHull, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL, rockCell } from '../src/sim/tiles';
import { UNDERSTUDY } from '../src/sim/understudy';
import { setCell } from '../src/sim/world';
import { bossAt, DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';
import { makeContext, recordDrawing } from './recorder';

recordDrawing();

const [X, Y] = [20, 60];

/** The rig stands in a cell of plain ground, so it lands on the ceiling at once. */
function pilot(tier: number): Game {
  const g = withAugment(plainGame(), 'flip', tier);
  g.upgrades.tank = 5;
  putInCell(g, X, Y);
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  g.tremorIn = 1e9;
  return g;
}

function press(g: Game): Game {
  askFlip(g);
  run(g, 2 * DT);
  return g;
}

const isUp = (g: Game): boolean => g.flip.pull < 0;
const isWarning = ({ kind }: GameEvent): boolean => kind === 'turnEnds';

function stored(g: Game): Game {
  const store = makeStore();
  g.events.length = 0;
  saveGame(store, g);
  const loaded = loadGame(store);
  if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
  return loaded.game;
}

describe('the levels of Wrong way up', () => {
  it('are three, and each says what it gives', () => {
    expect(FLIP_RULES.built).toBe(3);
    for (const [i, tier] of [3, 5, 6].entries()) {
      const [g, words] = [pilot(tier), FLIP_RULES.levels[i] ?? ''];
      expect(words).toMatch(new RegExp(`a wait of ${flipRest(g)}$`));
      expect(words).toContain(flipSeconds(g) === null ? 'as long as you have fuel' : `${flipSeconds(g)} seconds`);
    }
  });

  it.each([[3, 5, 20], [4, 5, 20], [5, 10, 10]])('last at tier %i for %i seconds, with a wait of %i', (tier, seconds, wait) => {
    const g = press(pilot(tier));
    expect(until(g, () => !isUp(g))).toBeCloseTo(seconds, 1);
    expect(until(g, () => g.flip.wait === 0)).toBeCloseTo(wait, 1);
  });

  it('have no end at tier 6 but the driver and the fuel, with a wait of 2', () => {
    const g = press(pilot(6));
    expect(run(g, 90).filter(isWarning)).toEqual([]);
    expect(isUp(g)).toBe(true);
    expect(turnLeft(g)).toEqual({ seconds: null, share: 1, isEnding: false });
    press(g);
    expect(isUp(g)).toBe(false);
    expect(until(g, () => g.flip.wait === 0)).toBeCloseTo(2, 1);
  });

  it('do nothing in a run without augments', () => {
    const g = pilot(6);
    g.augments = null;
    g.bossesBeaten = 9;
    press(g);
    expect(until(g, () => !isUp(g))).toBeCloseTo(FLIP.seconds, 1);
    expect(until(g, () => g.flip.wait === 0)).toBeCloseTo(FLIP.wait, 1);
  });
});

describe('Wrong way up with a boss', () => {
  const numbers = (g: Game): readonly (number | null)[] => [flipSeconds(g), flipRest(g)];

  it.each([5, 6])('is at tier %i as strong in a fight as anywhere else, until the boss has fallen', (tier) => {
    const g = pilot(tier);
    const full = numbers(g);
    expect(full).not.toEqual([5, 20]);
    g.rig.y = CEILING + 3;
    g.boss.mode = 'fighting';
    expect(numbers(g)).toEqual(full);
    // After a win no key works, so a turn needs its end then.
    g.boss.mode = 'fallen';
    expect(numbers(g)).toEqual([5, 20]);
  });

  it.each([5, 6])('ends at tier %i by itself after a win', (tier) => {
    const g = press(pilot(tier));
    run(g, 1);
    g.boss.mode = 'fallen';
    g.status = { kind: 'won' };
    const seconds = until(g, () => !isUp(g));
    expect(seconds).toBeGreaterThan(4);
    expect(seconds).toBeLessThanOrEqual(5);
  });

  it('waits in the fight with the Understudy no longer than anywhere else', () => {
    for (const [tier, wait] of [[3, UNDERSTUDY.flipWait], [5, UNDERSTUDY.flipWait], [6, 2]] as const) {
      const g = withAugment(plainGame(1, bossAt('understudy')), 'flip', tier);
      g.boss.mode = 'fighting';
      expect(flipWait(g), `tier ${tier}`).toBe(wait);
    }
  });

  /** A turn that has begun above the chamber and comes into it. */
  const inside = (tier: number): Game => {
    const g = press(pilot(tier));
    run(g, 1);
    Object.assign(g.rig, { y: CEILING + 5, vy: 0, grounded: false });
    return g;
  };

  it('goes on when the rig comes into the chamber', () => {
    for (const [tier, seconds] of [[5, 8.9], [6, null]] as const) {
      const g = inside(tier);
      run(g, 0.1);
      expect(isUp(g)).toBe(true);
      expect(turnLeft(g).seconds, `tier ${tier}`).toEqual(seconds && expect.closeTo(seconds, 1));
    }
  });

  it.each([5, 6])('ends there at tier %i with the first press, at once and a moment later', (tier) => {
    expect(isUp(press(inside(tier)))).toBe(false);
    const later = inside(tier);
    run(later, 2 * DT);
    expect(isUp(press(later))).toBe(false);
  });
});

describe('the way back from a turn without an end', () => {
  it('is a press, but not a double press at its beginning', () => {
    const g = press(press(pilot(6)));
    expect(isUp(g)).toBe(true);
    run(g, FLIP.sure);
    expect(isUp(press(g))).toBe(false);
  });

  it('is also there after a reload, in which the turn goes on', () => {
    const g = press(pilot(6));
    run(g, 6);
    const loaded = stored(g);
    expect(loaded.augments).toEqual(g.augments);
    run(loaded, 20);
    expect(isUp(loaded)).toBe(true);
    expect(isUp(press(loaded))).toBe(false);
  });

  const WORK: readonly (readonly [string, Partial<Controls>])[] = [['rests', {}], ['drills', { down: true }], ['flies', { up: true, right: true }]];
  it.each(WORK.flatMap(([name, input]) => [5, 6].map((tier) => [tier, name, input] as const)))('comes at tier %i by itself before the tank is empty while the rig %s, with the signs of any other turn for at least a second', (tier, _, input) => {
    const g = press(pilot(tier));
    g.rig.fuel = 5;
    // That is before the 10 seconds of tier 5 are over.
    expect(until(g, () => g.events.splice(0).some(isWarning), input)).toBeLessThan(8);
    expect(turnLeft(g)).toMatchObject({ seconds: expect.closeTo(FLIP.warn, 1), share: expect.closeTo(tier === 5 ? 0.1 : 1, 1), isEnding: true });
    expect(until(g, () => !isUp(g), input)).toBeGreaterThan(FLIP.warn - 0.05);
    expect(g.events.filter(isWarning)).toEqual([]);
    expect(g.status.kind).toBe('active');
    expect(g.rig.fuel).toBeGreaterThan(0);
  });

  it.each([5, 6])('comes at tier %i before a rig that drills has no fuel left, whatever is in the tank and however hard the ground is', (tier) => {
    for (const ground of [CELL.soil, rockCell(1)]) {
      for (let fuel = 5.5; fuel < 10.5; fuel += 0.3) {
        const g = pilot(tier);
        g.upgrades.drill = 3;
        putInCell(g, X, 300);
        for (let y = 290; y < 300; y++) setCell(g.world, X, y, ground);
        g.rig.fuel = fuel;
        press(g);
        expect(isUp(g), `${fuel} L`).toBe(true);
        until(g, () => !isUp(g) || g.status.kind !== 'active', { down: true });
        expect(g.status.kind, `${fuel} L in ground ${ground}`).toBe('active');
      }
    }
  });

  it.each([5, 6])('does not begin at tier %i with too little fuel for that and for a second of the turn', (tier) => {
    const lengths: number[] = [];
    for (let fuel = 0.6; fuel < 4; fuel += 0.05) {
      const g = pilot(tier);
      g.rig.fuel = fuel;
      askFlip(g);
      const refused = run(g, 2 * DT).some((event) => event.kind === 'flipStopped' && event.why === 'Not enough fuel to turn over');
      expect(refused, `${fuel} L`).toBe(!isUp(g));
      if (isUp(g)) lengths.push(until(g, () => !isUp(g)));
    }
    // The first amounts are too little, and the others are enough.
    expect(lengths.length).toBeGreaterThan(5);
    expect(lengths.length).toBeLessThan(60);
    expect(Math.min(...lengths)).toBeGreaterThan(FLIP.warn - 0.05);
  });

  it.each([
    ['at tier 3', 3, 300], ['at tier 4', 4, 300], ['at tier 3 in the chamber', 3, CEILING + 5],
  ])('is %s as in a run without augments, down to the reserve, also where a dig takes more than that', (_, tier, row) => {
    /** What the clock says in each step. */
    const turn = (hasAugments: boolean): readonly number[] => {
      const g = pilot(tier);
      g.upgrades.drill = 2;
      putInCell(g, X, row);
      g.rig.fuel = 1;
      if (!hasAugments) Object.assign(g, { augments: null, bossesBeaten: 9 });
      press(g);
      expect(isUp(g)).toBe(true);
      const clock: number[] = [];
      until(g, () => {
        clock.push(g.flip.left);
        return !isUp(g);
      });
      expect(g.rig.fuel).toBeCloseTo(TOWN_RESERVE.liters, 1);
      return clock;
    };
    expect(turn(true)).toEqual(turn(false));
  });

  it('is announced only once while the rig falls up a shaft, where each row needs less fuel for a dig', () => {
    for (let fuel = 11; fuel < 14; fuel += 0.25) {
      const g = pilot(6);
      g.upgrades.drill = 2;
      putInCell(g, X, 460);
      for (let y = 200; y < 460; y++) setCell(g.world, X, y, CELL.empty);
      g.rig.fuel = fuel;
      press(g);
      until(g, () => !isUp(g));
      expect(g.events.filter(isWarning), `${fuel} L`).toHaveLength(1);
    }
  });

  it('is off again if more fuel comes in that last second', () => {
    const g = press(pilot(6));
    g.rig.fuel = 8;
    until(g, () => g.events.splice(0).some(isWarning));
    g.rig.fuel += 20;
    run(g, 5);
    expect(isUp(g)).toBe(true);
    expect(turnLeft(g).seconds).toBeNull();
  });

  it('comes above the ground, where the rig would fall into the sky', () => {
    const g = pilot(6);
    for (let y = 0; y < Y; y++) setCell(g.world, X, y, CELL.empty);
    press(g);
    until(g, () => !isUp(g));
    expect(g.rig.y).toBeLessThanOrEqual(0);
    expect(g.status.kind).toBe('active');
  });
});

describe('the words about the way back', () => {
  /** A turn of 6 seconds that the driver ends. Says whether the words were there. */
  const turn = (g: Game): boolean => {
    press(g);
    run(g, 6);
    const told = isTelling(g);
    press(g);
    g.flip.wait = 0;
    return told;
  };

  it('come after 5 seconds of a turn without an end, for a while, and in only two turns of a run', () => {
    const g = press(pilot(6));
    run(g, 4.9);
    expect(isTelling(g)).toBe(false);
    run(g, 0.2);
    expect(isTelling(g)).toBe(true);
    run(g, 2);
    expect(isTelling(g)).toBe(true);
    run(g, 1);
    expect(isTelling(g)).toBe(false);
    press(g);
    g.flip.wait = 0;
    expect([turn(g), turn(g)]).toEqual([true, false]);
  });

  it('never come in a turn that ends by itself', () => {
    expect([turn(pilot(3)), turn(pilot(5))]).toEqual([false, false]);
  });

  it('stay with the rig while it falls up, and on the map', () => {
    /** Where the words are, from the middle of the rig. */
    const words = (g: Game): readonly number[] | null => {
      const ctx = makeContext(400, 300);
      drawPointers(ctx, g, 1);
      if (!ctx.calls.some(({ name, args: [text] }) => name === 'fillText' && text === 'Press again to fall back')) return null;
      const [x, y] = ctx.calls.findLast(({ name }) => name === 'translate')?.args ?? [];
      return [Number(x) - g.rig.x, Number(y) - g.rig.y];
    };
    const g = pilot(6);
    putInCell(g, X, 200);
    for (let y = 1; y < 200; y++) setCell(g.world, X, y, CELL.empty);
    press(g);
    run(g, 5.1);
    const from = g.rig.y;
    expect(words(g)).toEqual([0, expect.any(Number)]);
    const [, down] = words(g) ?? [];
    expect(down).toBeGreaterThan(0.5);
    run(g, 1);
    expect(g.rig.y).toBeLessThan(from - 5);
    expect(words(g)).toEqual([0, expect.closeTo(down ?? NaN, 5)]);
    g.rig.x = 0.5;
    expect(words(g)?.[0]).toBeGreaterThan(1);
    g.rig.x = WORLD.width - 0.5;
    expect(words(g)?.[0]).toBeLessThan(-1);
    g.rig.x = X + 0.5;
    run(g, 2);
    expect(words(g)).toBeNull();
  });
});

it('Wrong way up remembers nothing that could not be so', () => {
  const state = { on: 3.5, told: 1 };
  expect(FLIP_RULES.read(state)).toEqual(state);
  for (const damaged of [null, {}, { on: -1, told: 0 }, { on: 'long', told: 0 }, { on: 1, told: 0.5 }, { on: 1, told: -1 }]) expect(() => FLIP_RULES.read(damaged), JSON.stringify(damaged)).toThrow();
});
