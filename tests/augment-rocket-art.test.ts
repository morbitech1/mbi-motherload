// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { ROCKET_SOUND } from '../src/audio/augments/rocket';
import type { ActiveLevel } from '../src/data/augments';
import { ROCKET_LOOK } from '../src/render/augments/rocket';
import { Effects } from '../src/render/fx';
import { stateOf } from '../src/sim/augments/level';
import { ROCKET } from '../src/sim/augments/rocket';
import { maxFuel, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { DT, plainGame, putInCell, run, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, Y] = [10, 90];

function pilot(tier = 6): Game {
  const g = withAugment(plainGame(), 'rocket', tier);
  for (let y = 0; y < Y; y++) setCell(g.world, X, y, CELL.empty);
  putInCell(g, X, Y);
  g.tremorIn = 1e9;
  g.rig.fuel = maxFuel(g);
  return g;
}

function flying(tier?: number): Game {
  const g = pilot(tier);
  run(g, ROCKET.rest + 0.1);
  for (const up of [true, false, true]) run(g, 0.08, { up });
  run(g, 0.2);
  expect(stateOf(g, 'rocket').flight).not.toBeNull();
  return g;
}

function drawn(g: Game, what: 'rig' | 'world', level: ActiveLevel = 3): readonly Call[] {
  const ctx = makeContext(100, 100);
  ROCKET_LOOK[what]?.(ctx, g, level, 1);
  return ctx.calls;
}
/** How long the flames are, in all. */
const fire = (g: Game): number =>
  drawn(g, 'rig').reduce((sum, { name, args }) => (name === 'quadraticCurveTo' ? sum + Number(args[1]) : sum), 0);

describe('the Rocket on the rig', () => {
  it('has a flame that grows when it is ready, after the first press, and in flight', () => {
    const g = pilot();
    const cold = fire(g);
    run(g, ROCKET.rest + 0.1);
    const ready = fire(g);
    run(g, DT, { up: true });
    const waiting = fire(g);
    expect(cold).toBe(0);
    expect(ready).toBeGreaterThan(cold);
    expect(waiting).toBeGreaterThan(ready);
    expect(fire(flying())).toBeGreaterThan(waiting);
  });

  it('goes out with a win in the middle of a flight', () => {
    const g = flying();
    g.status = { kind: 'won' };
    expect([fire(g), drawn(g, 'world')]).toEqual([0, []]);
  });

  it('has a flame that says nothing in town', () => {
    const g = pilot();
    Object.assign(g.rig, { x: X + 1.5, y: -0.36, grounded: true });
    run(g, 0.5);
    expect(fire(g)).toBe(0);
  });

  it('is made of something else at each level', () => {
    const styles = ([1, 2, 3] as const).map((level) => JSON.stringify(drawn(pilot(), 'rig', level).map(({ style }) => style)));
    expect(new Set(styles).size).toBe(3);
  });

  it('leaves a trail below it in flight, and none on the ground', () => {
    expect(drawn(pilot(), 'world')).toEqual([]);
    const g = flying();
    const end = drawn(g, 'world').find(({ name }) => name === 'lineTo');
    expect(end?.args[0]).toBeCloseTo(g.rig.x, 5);
    expect(Number(end?.args[1])).toBeGreaterThan(g.rig.y + 1);
  });

  it('throws smoke in flight, and nothing on the ground', () => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    vi.spyOn(Math, 'random').mockReturnValue(0);
    ROCKET_LOOK.frame?.(fx, pilot(), 3, 1 / 60);
    expect(burst).not.toHaveBeenCalled();
    ROCKET_LOOK.frame?.(fx, flying(), 3, 1 / 60);
    expect(burst).toHaveBeenCalled();
  });

  it('says why it stays on the ground', () => {
    const fx = new Effects();
    const label = vi.spyOn(fx, 'label');
    ROCKET_LOOK.cue?.(fx, pilot(), { kind: 'blocked', why: 'No open way up' });
    expect(label.mock.calls.map(([, , text]) => text)).toEqual(['No open way up']);
  });
});

describe('the sound of the Rocket', () => {
  it('is something else for each thing that it says', () => {
    const heard = ([
      { kind: 'launch' }, { kind: 'roar', breaks: false }, { kind: 'roar', breaks: true }, { kind: 'over', isHome: false },
      { kind: 'over', isHome: true }, { kind: 'blocked', why: 'No open way up' },
    ] as const).map((cue) => {
      const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
      ROCKET_SOUND(sound, cue, pilot());
      return JSON.stringify([sound.tone.mock.calls, sound.hiss.mock.calls]);
    });
    expect(new Set(heard).size).toBe(heard.length);
    expect(heard).not.toContain(JSON.stringify([[], []]));
  });
});
