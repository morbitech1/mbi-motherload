// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { Sound } from '../src/audio/audio';
import { SLAM_SOUND } from '../src/audio/augments/slam';
import type { ActiveLevel } from '../src/data/augments';
import { SLAM_LOOK } from '../src/render/augments/slam';
import { Effects } from '../src/render/fx';
import { stateOf } from '../src/sim/augments/level';
import type { SlamCue } from '../src/sim/augments/slam';
import type { Game } from '../src/sim/state';
import { plainGame, putInCell, withAugment } from './helpers';
import { makeContext, recordDrawing } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];
const ROW: SlamCue = { x: X + 0.5, y: Y + 0.5, pull: 1, isHard: false, broken: 2 };

/** A rig in the middle of a slam that breaks so many more rows. */
function heavy(left: number, slamming = true): Game {
  const g = withAugment(plainGame(), 'slam', 6);
  putInCell(g, X, Y);
  g.rig.slamming = slamming;
  stateOf(g, 'slam').left = left;
  return g;
}

describe('Dead weight on the screen', () => {
  it('glows under the rig while it goes through the ground, in another color at each of the higher tiers', () => {
    const colors = (g: Game, level: ActiveLevel): readonly unknown[] => {
      const ctx = makeContext(100, 100);
      SLAM_LOOK.rig?.(ctx, g, level, 1);
      return [...new Set(ctx.calls.flatMap(({ name, style }) => (name === 'stroke' ? [style] : [])))];
    };
    const [five, six] = [colors(heavy(3), 2), colors(heavy(3), 3)];
    expect([five.length, six.length]).toEqual([1, 1]);
    expect(five).not.toEqual(six);
    // Not at tier 3, not before the ground, and not after the slam.
    expect([colors(heavy(3), 1), colors(heavy(0), 3), colors(heavy(3, false), 3)]).toEqual([[], [], []]);
  });

  it('throws up the ground of each row and shakes a bit, and more so for rock', () => {
    const shown = (cue: SlamCue): { readonly bursts: number; readonly shake: number } => {
      const fx = new Effects();
      const [burst, shake] = [vi.spyOn(fx, 'burst'), vi.spyOn(fx, 'addShake')];
      SLAM_LOOK.cue?.(fx, heavy(3), cue);
      return { bursts: burst.mock.calls.length, shake: shake.mock.calls[0]?.[0] ?? 0 };
    };
    const [soil, rock] = [shown(ROW), shown({ ...ROW, isHard: true })];
    expect(soil.bursts).toBeGreaterThan(0);
    expect(soil.shake).toBeGreaterThan(0);
    expect(rock.bursts).toBeGreaterThan(soil.bursts);
    expect(rock.shake).toBeGreaterThan(soil.shake);
  });
});

it('each row of Dead weight sounds a bit lower, but never too low to hear', () => {
  const pitch = (broken: number): number => {
    const sound = { tone: vi.fn<Sound['tone']>(), hiss: vi.fn<Sound['hiss']>(), ring: vi.fn<Sound['ring']>() };
    SLAM_SOUND(sound, { ...ROW, broken }, heavy(3));
    return sound.tone.mock.calls[0]?.[0] ?? NaN;
  };
  expect(pitch(3)).toBeLessThan(pitch(2));
  expect(pitch(8)).toBeLessThan(pitch(3));
  expect(pitch(400)).toBeGreaterThan(50);
});
