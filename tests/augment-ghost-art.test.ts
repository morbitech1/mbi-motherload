// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ActiveLevel } from '../src/data/augments';
import { GHOST_LOOK } from '../src/render/augments/ghost';
import { Effects } from '../src/render/fx';
import { stateOf } from '../src/sim/augments/level';
import { damageRig, type Game } from '../src/sim/state';
import { plainGame, putInCell, withAugment } from './helpers';
import { makeContext, recordDrawing, type Recorded } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];

/** A rig that passes through the ground for so many more seconds, or not at all. */
function ghost(left: number | null): Game {
  const g = withAugment(plainGame(), 'ghost', 3);
  putInCell(g, X, Y);
  if (left === null) return g;
  damageRig(g, 1, 'gas');
  const { now } = stateOf(g, 'ghost');
  if (!now) throw new Error('it did not begin');
  now.left = left;
  return g;
}

/** How much of the rig shows, at some moment. */
function alphaOf(g: Game, time: number): number {
  const ctx = makeContext(100, 100);
  ctx.globalAlpha = 1;
  GHOST_LOOK.pose?.(ctx, g, 1, time);
  return ctx.globalAlpha;
}
const TIMES = Array.from({ length: 50 }, (_, i) => i / 50);

describe('Ghost on the rig', () => {
  it('lets the ground show through, and the rig blinks shortly before the end', () => {
    expect(alphaOf(ghost(null), 0)).toBe(1);
    const alphas = (left: number): readonly number[] => {
      const g = ghost(left);
      return TIMES.map((time) => alphaOf(g, time));
    };
    expect(Math.max(...alphas(1.5))).toBeLessThan(0.6);
    expect(Math.min(...alphas(1.5))).toBeGreaterThan(0.3);
    expect(Math.max(...alphas(0.5))).toBe(0.85);
    expect(Math.min(...alphas(0.5))).toBeLessThan(0.6);
  });

  it('has one more lamp with each level', () => {
    const lamps = ([1, 2, 3] as const).map((level: ActiveLevel) => {
      const ctx = makeContext(100, 100);
      GHOST_LOOK.rig?.(ctx, ghost(null), level, 1);
      return ctx.calls.filter(({ name }) => name === 'fill').length / 2;
    });
    expect(lamps).toEqual([1, 2, 3]);
  });

  it('has a clock that shows what is left of the time, over the darkness', () => {
    const clock = (g: Game): Recorded => {
      const ctx = makeContext(100, 100);
      GHOST_LOOK.overDark?.(ctx, g, 1, 0);
      return ctx;
    };
    expect(clock(ghost(null)).calls).toEqual([]);
    const { calls } = clock(ghost(1));
    expect(calls.find(({ name }) => name === 'translate')?.args[0]).toBe(X + 0.5);
    const [, , , from, to] = calls.find(({ name }) => name === 'arc')?.args ?? [];
    // One of two seconds is half of a circle.
    expect(Number(to) - Number(from)).toBeCloseTo(Math.PI, 5);
  });

  it('leaves wisps behind, now and then, but only while it lasts', () => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    const wisps = (g: Game, random: number): number => {
      burst.mockClear();
      vi.spyOn(Math, 'random').mockReturnValue(random);
      GHOST_LOOK.frame?.(fx, g, 1, 1 / 60);
      return burst.mock.calls.length;
    };
    expect([wisps(ghost(1), 0), wisps(ghost(1), 0.99), wisps(ghost(null), 0)]).toEqual([1, 0, 0]);
  });

  it('shows where the ground gives way at the end, and says when that opens a way back', () => {
    const fx = new Effects();
    const [burst, label] = [vi.spyOn(fx, 'burst'), vi.spyOn(fx, 'label')];
    const g = ghost(null);
    GHOST_LOOK.cue?.(fx, g, { kind: 'begins' });
    expect(burst).toHaveBeenCalledTimes(1);
    burst.mockClear();
    GHOST_LOOK.cue?.(fx, g, { kind: 'ends', tiles: [[X, Y]], hasOpenedWay: false });
    expect(burst).toHaveBeenCalledTimes(2);
    expect(label).not.toHaveBeenCalled();
    GHOST_LOOK.cue?.(fx, g, { kind: 'ends', tiles: [[X, Y], [X + 1, Y]], hasOpenedWay: true });
    expect(label.mock.calls.map(([, , text]) => text)).toEqual(['A way back opens']);
  });
});
