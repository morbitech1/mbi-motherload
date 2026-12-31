// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import type { ActiveLevel } from '../src/data/augments';
import { SAW_LOOK } from '../src/render/augments/saw';
import { Effects } from '../src/render/fx';
import { askFlip } from '../src/sim/flip';
import type { Controls, Game } from '../src/sim/state';
import { plainGame, putInCell, until, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, Y] = [20, 60];

function sawyer(facing: -1 | 1 = 1): Game {
  const g = withAugment(plainGame(), 'saw', 6);
  putInCell(g, X, Y);
  g.rig.facing = facing;
  return g;
}

function digging(g: Game, input: Partial<Controls>): Game {
  until(g, () => g.rig.action.kind === 'digging', input);
  return g;
}

const drawn = (g: Game, level: ActiveLevel): readonly Call[] => {
  const ctx = makeContext(100, 100);
  SAW_LOOK.rig?.(ctx, g, level, 1);
  return ctx.calls;
};
/** Where the blades are, from the middle of the rig. */
const blades = (g: Game, level: ActiveLevel): readonly (readonly [number, number])[] =>
  drawn(g, level).flatMap(({ name, args: [x, y] }) => (name === 'translate' ? [[Number(x), Number(y)] as const] : []));

describe('the Saw on the rig', () => {
  it('is one blade in front of the rig while the drill rests', () => {
    for (const facing of [-1, 1] as const) {
      const [blade, ...others] = blades(sawyer(facing), 3);
      expect(others).toEqual([]);
      expect(Math.sign(blade?.[0] ?? 0)).toBe(facing);
    }
  });

  it('comes out on each side that it cuts while the drill works', () => {
    const down = digging(sawyer(), { down: true });
    const [left, right, ...others] = blades(down, 2);
    expect(others).toEqual([]);
    expect(left?.[0]).toBeLessThan(-0.3);
    expect(right?.[0]).toBeGreaterThan(0.3);
    expect(blades(down, 1)).toHaveLength(1);
    // Wider with a better drill.
    expect(blades(down, 3)[1]?.[0]).toBeGreaterThan(right?.[0] ?? NaN);
    // In a tunnel, it cuts over the tile in front of the rig.
    const [over, ...more] = blades(digging(sawyer(), { right: true }), 1);
    expect(more).toEqual([]);
    expect(over?.[0]).toBeGreaterThan(0.3);
    expect(over?.[1]).toBeLessThan(-0.3);
  });

  it('turns over with the rig, which is drawn upside down then', () => {
    const turned = (): Game => {
      const g = withAugment(sawyer(), 'flip', 3);
      askFlip(g);
      until(g, () => g.flip.pull < 0 && g.rig.grounded);
      return g;
    };
    expect(blades(digging(turned(), { right: true }), 1)[0]?.[1]).toBeLessThan(-0.3);
    const shaft = blades(digging(turned(), { down: true }), 2);
    expect(shaft).toHaveLength(2);
    for (const [, y] of shaft) expect(y).toBeGreaterThan(0.3);
  });

  it('is made of a better steel at each level', () => {
    const steel = ([1, 2, 3] as const).map((level) => drawn(sawyer(), level).find(({ name }) => name === 'fill')?.style);
    expect(steel).not.toContain(undefined);
    expect(new Set(steel).size).toBe(3);
  });

  it('throws sparks at each blade while the drill works, now and then', () => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    const sparks = (g: Game, random: number): number => {
      burst.mockClear();
      vi.spyOn(Math, 'random').mockReturnValue(random);
      SAW_LOOK.frame?.(fx, g, 2, 1 / 60);
      return burst.mock.calls.length;
    };
    const [resting, working] = [sawyer(), digging(sawyer(), { down: true })];
    expect(sparks(working, 0)).toBe(2);
    expect(sparks(working, 0.99)).toBe(0);
    expect(sparks(resting, 0)).toBe(0);
  });

  it('leaves dust where it has cut', () => {
    const fx = new Effects();
    const burst = vi.spyOn(fx, 'burst');
    SAW_LOOK.cue?.(fx, sawyer(), { tiles: [[X + 1, Y], [X + 2, Y]] });
    expect(burst.mock.calls.map(([x]) => Math.floor(x))).toEqual([X + 1, X + 2]);
  });
});
