// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { Sound } from '../src/audio/audio';
import { CUT_SOUND } from '../src/audio/augments/cut';
import type { ActiveLevel } from '../src/data/augments';
import { CUT_LOOK } from '../src/render/augments/cut';
import { Effects } from '../src/render/fx';
import { drawRig, type RigPose } from '../src/render/rigArt';
import type { CutCue } from '../src/sim/augments/cut';
import type { Game, Pull } from '../src/sim/state';
import { plainGame, putInCell, withAugment } from './helpers';
import { makeContext, recordDrawing } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];

function driver(dir: -1 | 0 | 1 | null): Game {
  const g = withAugment(plainGame(), 'cut', 6);
  putInCell(g, X, Y);
  if (dir !== null) g.rig.action = { kind: 'charging', dir, left: 3, elapsed: 0.2, counts: true };
  return g;
}

describe('Short cut on the screen', () => {
  /** Where the sparks of one frame fly, from the middle of the rig. */
  const sparks = (g: Game, level: ActiveLevel, random = 0): readonly (readonly [vx: number, vy: number])[] => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    vi.spyOn(Math, 'random').mockReturnValue(random);
    CUT_LOOK.frame?.(fx, g, level, 1 / 60);
    return burst.mock.calls.map(([, , , , , look]) => [Math.sign(look?.vx ?? 0), Math.sign(look?.vy ?? 0)] as const);
  };

  it('throws sparks to both sides of a charge at tier 6, and at no other time', () => {
    expect(sparks(driver(1), 3)).toEqual([[-1, -1], [-1, 1]]);
    expect(sparks(driver(-1), 3)).toEqual([[1, -1], [1, 1]]);
    expect(sparks(driver(0), 3)).toEqual([[-1, -1], [1, -1]]);
    expect(sparks(driver(null), 3)).toEqual([]);
    expect(sparks(driver(1), 2)).toEqual([]);
  });

  const shown = (cue: CutCue): { readonly rows: readonly number[]; readonly labels: readonly string[] } => {
    const fx = new Effects();
    const [burst, label] = [vi.spyOn(fx, 'burst'), vi.spyOn(fx, 'label')];
    CUT_LOOK.cue?.(fx, driver(null), cue);
    return { rows: burst.mock.calls.map(([, y]) => Math.sign(y - cue.y)), labels: label.mock.calls.map(([, , text]) => text) };
  };

  it('turns the tooth and the air with the drill on a charge straight down, and only then', () => {
    const quarters = (change: Pick<RigPose, 'dig' | 'charging'>): number => {
      const ctx = makeContext(100, 100);
      drawRig(ctx, { facing: 1, thrusting: false, driving: false, time: 1, drillTier: 5, hullTier: 5, engineTier: 5, tilt: 0, tooth: 1, finish: 'paint', ...change });
      return ctx.calls.filter(({ name, args: [turn] }) => name === 'rotate' && turn === Math.PI / 2).length;
    };
    expect(quarters({ dig: 'down', charging: true })).toBe(3);
    // The drill alone turns for a dig.
    expect(quarters({ dig: 'down', charging: false })).toBe(1);
    expect(quarters({ dig: 'right', charging: true })).toBe(0);
  });

  it('blows exhaust to the side that a charge straight down comes from', () => {
    for (const pull of [1, -1] satisfies readonly Pull[]) {
      const { rows, labels } = shown({ kind: 'down', x: X, y: Y, pull });
      expect(new Set(rows)).toEqual(new Set([-pull]));
      expect(labels).toEqual([]);
    }
  });

  it('says that it is ready once it has cut ore', () => {
    const { rows, labels } = shown({ kind: 'ready', x: X, y: Y });
    expect(rows).not.toHaveLength(0);
    expect(labels).toEqual(['Short cut is ready']);
  });
});

it('Short cut goes down with a falling tone, and ore makes it chime', () => {
  const tones = (cue: CutCue): readonly boolean[] => {
    const sound = { tone: vi.fn<Sound['tone']>(), hiss: vi.fn<Sound['hiss']>(), ring: vi.fn<Sound['ring']>() };
    CUT_SOUND(sound, cue, driver(null));
    return sound.tone.mock.calls.map(([from, to]) => to > from);
  };
  expect(tones({ kind: 'down', x: X, y: Y, pull: 1 })).toEqual([false]);
  expect(tones({ kind: 'ready', x: X, y: Y })).toEqual([true, true]);
});
