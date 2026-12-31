// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { FLIP, TOWN_RESERVE } from '../src/config';
import { FLIP_LOOK } from '../src/render/augments/flip';
import { Effects } from '../src/render/fx';
import { CEILING } from '../src/sim/arena';
import { FLIP_RULES, flipRest, flipSeconds } from '../src/sim/augments/flip';
import { askFlip, turnLeft } from '../src/sim/flip';
import { loadGame, saveGame } from '../src/sim/save';
import { maxFuel, maxHull, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';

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
const toldOf = (events: readonly GameEvent[]): number => events.filter((event) => event.kind === 'augment' && event.id === 'flip').length;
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

  it.each([5, 6])('is at tier %i as strong as at tier 3 in the chamber, and in the shaft over it for as long as the fight lasts', (tier) => {
    const g = pilot(tier);
    const full = numbers(g);
    expect(full).not.toEqual([5, 20]);
    g.rig.y = CEILING + 3;
    expect(numbers(g)).toEqual([5, 20]);
    g.rig.y = CEILING - 3;
    expect(numbers(g)).toEqual(full);
    g.boss.mode = 'fighting';
    expect(numbers(g)).toEqual([5, 20]);
    g.boss.mode = 'fallen';
    expect(numbers(g)).toEqual(full);
  });

  /** A turn that has begun above the chamber and comes into it. */
  const inside = (tier: number): Game => {
    const g = press(pilot(tier));
    run(g, 1);
    Object.assign(g.rig, { y: CEILING + 5, vy: 0, grounded: false });
    return g;
  };

  it.each([5, 6])('lasts at tier %i at most 5 seconds more once the rig comes into the chamber', (tier) => {
    const g = inside(tier);
    run(g, DT);
    expect(g.flip.left).toBeLessThanOrEqual(5);
    expect(g.flip.left).toBeGreaterThan(4);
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

  it.each<[string, Partial<Controls>]>([['rests', {}], ['drills', { down: true }], ['flies', { up: true, right: true }]])('comes by itself before the tank is empty while the rig %s, with the signs of any other turn for at least a second', (_, input) => {
    const g = press(pilot(6));
    g.rig.fuel = TOWN_RESERVE.liters + 2;
    until(g, () => g.events.splice(0).some(isWarning), input);
    expect(turnLeft(g)).toMatchObject({ seconds: expect.closeTo(FLIP.warn, 1), share: expect.closeTo(1, 1), isEnding: true });
    expect(until(g, () => !isUp(g), input)).toBeGreaterThan(FLIP.warn - 0.05);
    expect(g.events.filter(isWarning)).toEqual([]);
    expect(g.status.kind).toBe('active');
    expect(g.rig.fuel).toBeGreaterThan(0);
  });

  it('is off again if more fuel comes in that last second', () => {
    const g = press(pilot(6));
    g.rig.fuel = TOWN_RESERVE.liters + 2;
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
  /** A turn of 6 seconds, and the time until the next one. */
  const turn = (g: Game): number => {
    press(g);
    const told = toldOf(run(g, 6));
    press(g);
    g.flip.wait = 0;
    return told;
  };

  it('come after 5 seconds of a turn without an end, and in only two turns of a run', () => {
    const g = press(pilot(6));
    expect(toldOf(run(g, 4.9))).toBe(0);
    expect(toldOf(run(g, 0.2))).toBe(1);
    expect(toldOf(run(g, 20))).toBe(0);
    press(g);
    g.flip.wait = 0;
    expect([turn(g), turn(g)]).toEqual([1, 0]);
  });

  it('never come in a turn that ends by itself', () => {
    expect(turn(pilot(3))).toBe(0);
    expect(turn(pilot(5))).toBe(0);
  });

  it('stand over the rig', () => {
    const fx = new Effects();
    const label = vi.spyOn(fx, 'label');
    const g = pilot(6);
    FLIP_LOOK.cue?.(fx, g, 'goesOn');
    expect(label.mock.calls).toEqual([[g.rig.x, expect.any(Number), 'Press again to fall back', expect.any(String), expect.any(Number)]]);
    expect(label.mock.calls[0]?.[1]).toBeLessThan(g.rig.y);
  });
});

it('Wrong way up remembers nothing that could not be so', () => {
  const state = { on: 3.5, told: 1 };
  expect(FLIP_RULES.read(state)).toEqual(state);
  for (const damaged of [null, {}, { on: -1, told: 0 }, { on: 'long', told: 0 }, { on: 1, told: 0.5 }, { on: 1, told: -1 }]) expect(() => FLIP_RULES.read(damaged), JSON.stringify(damaged)).toThrow();
});
