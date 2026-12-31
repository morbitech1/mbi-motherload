// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ActiveLevel } from '../src/data/augments';
import { BURST_LOOK } from '../src/render/augments/burst';
import { Effects } from '../src/render/fx';
import type { BurstCue } from '../src/sim/augments/burst';
import type { Game } from '../src/sim/state';
import { plainGame, putInCell, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];

function burster(): Game {
  const g = withAugment(plainGame(), 'burst', 6);
  putInCell(g, X, Y);
  return g;
}

const cue = (reach: number): BurstCue => ({ x: X, y: Y, reach, tiles: [[X + 1, Y], [X, Y + 1]], fires: [[X + 2, Y]] });

describe('Burst on the rig', () => {
  const charges = (level: ActiveLevel): readonly Call[] => {
    const ctx = makeContext(100, 100);
    BURST_LOOK.rig?.(ctx, burster(), level, 1);
    return ctx.calls;
  };

  it('is more charges with each level, and they glow in another color', () => {
    const fills = ([1, 2, 3] as const).map((level) => charges(level).filter(({ name }) => name === 'fill'));
    // Each charge is a dark ring and a light.
    expect(fills.map(({ length }) => length / 2)).toEqual([3, 5, 7]);
    expect(new Set(fills.map((calls) => calls.at(-1)?.style)).size).toBe(3);
  });

  it('shows how far a blast goes, for a moment', () => {
    const g = burster();
    const edges = (): readonly Call[] => {
      const ctx = makeContext(100, 100);
      BURST_LOOK.world?.(ctx, g, 2, 1);
      return ctx.calls.filter(({ name }) => name === 'roundRect');
    };
    expect(edges()).toEqual([]);
    BURST_LOOK.cue?.(new Effects(), g, cue(2));
    expect(Number(edges()[0]?.args[2])).toBeLessThan(5);
    g.playTime += 0.2;
    expect(edges()[0]?.args.slice(0, 4)).toEqual([X - 2, Y - 2, 5, 5]);
    g.playTime += 0.3;
    expect(edges()).toEqual([]);
  });

  it('throws dust from each tile and fire from each one that burns out, and shakes more the larger it is', () => {
    const fx = new Effects();
    const [burst, shake] = [vi.spyOn(fx, 'burst'), vi.spyOn(fx, 'addShake')];
    BURST_LOOK.cue?.(fx, burster(), cue(1));
    const places = burst.mock.calls.map(([x, y]) => `${Math.floor(x)},${Math.floor(y)}`);
    expect(places).toEqual([`${X + 1},${Y}`, `${X},${Y + 1}`, `${X + 2},${Y}`, `${X},${Y}`]);
    BURST_LOOK.cue?.(fx, burster(), cue(3));
    const [small, large] = shake.mock.calls.map(([amount]) => amount);
    expect(large).toBeGreaterThan(small ?? NaN);
  });
});
