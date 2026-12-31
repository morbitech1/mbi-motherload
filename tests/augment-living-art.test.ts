// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { RIG } from '../src/config';
import type { ActiveLevel } from '../src/data/augments';
import { LIVING_LOOK } from '../src/render/augments/living';
import { Effects } from '../src/render/fx';
import type { LivingCue } from '../src/sim/augments/living';
import { stateOf } from '../src/sim/augments/level';
import type { Game } from '../src/sim/state';
import { plainGame, putInCell, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];

function grower(escaped = false): Game {
  const g = withAugment(plainGame(), 'living', 6);
  putInCell(g, X, Y);
  stateOf(g, 'living').escaped = escaped;
  return g;
}

describe('Living hull on the rig', () => {
  it('makes the rig smaller after its escape, with the wheels still on the ground', () => {
    const pose = (g: Game): readonly Call[] => {
      const ctx = makeContext(100, 100);
      LIVING_LOOK.pose?.(ctx, g, 3, 1);
      return ctx.calls;
    };
    expect(pose(grower())).toEqual([]);
    const calls = pose(grower(true));
    const down = Number(calls.find(({ name }) => name === 'translate')?.args[1]);
    const [across, up] = calls.find(({ name }) => name === 'scale')?.args ?? [];
    expect(up).toBe(across);
    expect(Number(up)).toBeLessThan(0.75);
    expect(down + Number(up) * RIG.halfHeight).toBeCloseTo(RIG.halfHeight, 5);
  });

  it('grows one more vine with each level, in another green', () => {
    const vines = ([1, 2, 3] as const).map((level: ActiveLevel) => {
      const ctx = makeContext(100, 100);
      ctx.globalAlpha = 1;
      LIVING_LOOK.rig?.(ctx, grower(), level, 1);
      return ctx.calls.filter(({ name }) => name === 'stroke');
    });
    // Each vine is a dark line and a bright one.
    expect(vines.map(({ length }) => length / 2)).toEqual([1, 2, 3]);
    expect(new Set(vines.map((calls) => calls.at(-1)?.style)).size).toBe(3);
  });

  it('is brighter the more hull there is', () => {
    const glow = (hull: number): number => {
      const g = grower();
      g.rig.hull = hull;
      const ctx = makeContext(100, 100);
      ctx.globalAlpha = 1;
      LIVING_LOOK.rig?.(ctx, g, 1, 0);
      return Number(ctx.calls.filter(({ name }) => name === 'stroke').at(-1)?.alpha);
    };
    expect(glow(260)).toBeGreaterThan(glow(20));
  });

  it('says how much hull an ore repairs, when the rig escapes, and when it has its size again', () => {
    const fx = new Effects();
    const label = vi.spyOn(fx, 'label');
    const cues: readonly LivingCue[] = [
      { kind: 'healed', hull: 3, x: X + 3, y: Y }, { kind: 'healed', hull: 0.2, x: X, y: Y }, { kind: 'escaped', x: X, y: Y }, { kind: 'grown' },
    ];
    for (const cue of cues) LIVING_LOOK.cue?.(fx, grower(), cue);
    expect(label.mock.calls.map(([, , text]) => text)).toEqual(['+3 hull', 'A smaller rig escapes the wreck', 'The hull has grown back']);
    // At the ore, or the labels of a blast would lie over the rig.
    expect(label.mock.calls[0]?.slice(0, 2)).toEqual([X + 3.5, Y + 0.5]);
  });
});
