// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { drawOverDark } from '../src/render/augments';
import { drawPointers } from '../src/render/pointers';
import { CEILING } from '../src/sim/arena';
import { sightAt } from '../src/sim/sight';
import type { Game } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { DT, plainGame, putInCell, run, withAugment } from './helpers';
import { contextOf, makeContext, recordDrawing, type Recorded } from './recorder';

recordDrawing();

const [X, ROW] = [20, 300];
/** The lamp of tier 6 reaches 10 rows down. */
const DARK = ROW + 13;
/** Common at this depth, and worth much less than that. */
const [GOOD, CHEAP] = [6, 0];
/** A screen that shows all 40 columns, and 30 rows from this many above the rig on. */
const [TILE, ABOVE] = [10, 15];

function listener(tier: number, row = ROW): Game {
  const g = withAugment(plainGame(), 'pitch', tier);
  putInCell(g, X, row);
  g.tremorIn = 1e9;
  run(g, DT);
  return g;
}

interface Glow { readonly x: number; readonly y: number; readonly size: number; readonly alpha: number; readonly hasStar: boolean }
/** Everything that is drawn over the darkness: the glows, and the rectangles of the caves. */
function drawn(g: Game): { readonly glows: readonly Glow[]; readonly caves: readonly string[]; readonly lines: readonly (readonly number[])[] } {
  const ctx = makeContext(WORLD.width * TILE, 30 * TILE);
  const glows: Glow[] = [];
  Object.assign(ctx, {
    getTransform: () => ({ a: TILE, d: TILE, e: 0, f: -(Math.floor(g.rig.y) - ABOVE) * TILE }),
    drawImage: (picture: HTMLCanvasElement, left: number, top: number, size: number) => glows.push({
      x: Math.floor(left + size / 2), y: Math.floor(top + size / 2), size, alpha: Number(ctx.globalAlpha), hasStar: contextOf(picture).calls.some(({ name }) => name === 'fill'),
    }),
  });
  drawOverDark(ctx, g, 0);
  const boxes = ctx.calls.filter(({ name }) => name === 'fillRect').map(({ args }) => args.map(Number));
  const isWhole = ([, , width, height]: readonly number[]): boolean => width === 1 && height === 1;
  return { glows, caves: boxes.filter(isWhole).map(([x, y]) => `${x},${y}`), lines: boxes.filter((box) => !isWhole(box)) };
}
/** The glow of this in one cell, where nothing else glows. */
function glowOf(code: number, x: number, y: number): Glow | undefined {
  const g = listener(6);
  setCell(g.world, x, y, code);
  const { glows } = drawn(g);
  expect(glows.length).toBeLessThanOrEqual(1);
  return glows[0];
}

describe('the glow of Perfect pitch', () => {
  it('is on ore, relics, and echoes, in the dark and in the light', () => {
    for (const code of [oreCell(GOOD), oreCell(CHEAP), relicCell(0), CELL.echo]) {
      for (const [x, y] of [[X + 3, ROW], [X, DARK]] as const) expect(glowOf(code, x, y), `${code} at ${x},${y}`).toMatchObject({ x, y });
    }
    for (const code of [CELL.soil, CELL.gas, CELL.magma, rockCell(0)]) expect(glowOf(code, X, DARK), `${code}`).toBeUndefined();
  });

  it('is brighter in the dark, where nothing else shows what is there', () => {
    // Each cell beats at its own time, from 0.7 to 1 of its light.
    const [lit, dark] = [glowOf(relicCell(0), X + 3, ROW)?.alpha ?? NaN, glowOf(relicCell(0), X, DARK)?.alpha ?? NaN];
    expect(lit).toBeGreaterThan(0.4);
    expect(lit).toBeLessThanOrEqual(0.7);
    expect(dark).toBeGreaterThanOrEqual(0.7);
    expect(dark).toBeLessThanOrEqual(1);
  });

  it('is much weaker on ore that is cheap for its depth', () => {
    const [good, cheap] = [glowOf(oreCell(GOOD), X, DARK), glowOf(oreCell(CHEAP), X, DARK)];
    expect(cheap?.alpha).toBeLessThan((good?.alpha ?? NaN) / 2);
  });

  it('is a large star on relics and echoes', () => {
    const ore = glowOf(oreCell(GOOD), X, DARK);
    expect(ore?.hasStar).toBe(false);
    for (const code of [relicCell(0), CELL.echo]) {
      const rare = glowOf(code, X, DARK);
      expect(rare?.hasStar).toBe(true);
      expect(rare?.size).toBeGreaterThan(ore?.size ?? NaN);
    }
  });

  it.each([['has not looked', 0], ['has been before', 1]])('shows caves in the dark where the driver %s, with one line around both halves', (_, seen) => {
    const g = listener(6);
    g.seen.fill(seen);
    for (const [x, y] of [[X, DARK], [X + 1, DARK], [X + 3, ROW]] as const) setCell(g.world, x, y, CELL.empty);
    const { caves, lines } = drawn(g);
    expect(caves).toEqual([`${X},${DARK}`, `${X + 1},${DARK}`]);
    expect(lines).toHaveLength(6);
  });

  it('leaves out what is not on the screen, and the chamber', () => {
    const g = listener(6);
    setCell(g.world, X, ROW + 31, relicCell(0));
    expect(drawn(g).glows).toEqual([]);
    const low = listener(6, WORLD.soilRows - 4);
    // The room below is open, and the driver has not seen it.
    expect(sightAt(low, 1, WORLD.soilRows + 9)).toBe('unseen');
    setCell(low.world, X, WORLD.soilRows - 15, CELL.empty);
    expect(drawn(low).caves).toEqual([`${X},${WORLD.soilRows - 15}`]);
  });

  it('is only there at tier 6, and not in a fight, in the chamber or over it, or without augments', () => {
    const at = (tier: number, change: (g: Game) => void = () => {}): number => {
      const g = listener(tier, WORLD.soilRows - 4);
      setCell(g.world, X, WORLD.soilRows - 15, relicCell(0));
      change(g);
      return drawn(g).glows.length;
    };
    expect([3, 4, 5, 6].map((tier) => at(tier))).toEqual([0, 0, 0, 1]);
    expect(at(6, (g) => { g.boss.mode = 'fighting'; })).toBe(0);
    expect(at(6, (g) => { g.boss.mode = 'fallen'; })).toBe(0);
    expect(at(6, (g) => { g.boss.mode = 'fighting'; g.rig.y = CEILING + 0.5; })).toBe(0);
    expect(at(6, (g) => { g.augments = null; g.bossesBeaten = 9; })).toBe(0);
  });
});

describe('the marks on gas', () => {
  const pointed = (g: Game): Recorded => {
    const ctx = makeContext(400, 300);
    drawPointers(ctx, g, 1);
    return ctx;
  };
  const places = ({ calls }: Recorded): readonly string[] => calls.flatMap(({ name, args: [x, y] }) => (name === 'translate' ? [`${x},${y}`] : []));
  const words = ({ calls }: Recorded): readonly unknown[] => calls.flatMap(({ name, args: [text] }) => (name === 'fillText' ? [text] : []));
  const withGas = (tier: number): Game => {
    const g = listener(tier);
    for (const [x, y] of [[X, ROW + 1], [X - 3, ROW]] as const) setCell(g.world, x, y, CELL.gas);
    return g;
  };

  it('are on each pocket, and only the next one has its name', () => {
    const ctx = pointed(withGas(5));
    expect(places(ctx)).toEqual(expect.arrayContaining([`${X + 0.5},${ROW + 1.5}`, `${X - 2.5},${ROW + 0.5}`]));
    expect(words(ctx)).toEqual(['Gas']);
    expect(pointed(withGas(4)).calls).toEqual([]);
  });

  it('are under the word of the arrow, but the next one is over the arrow, which would hide it', () => {
    const g = withGas(5);
    setCell(g.world, X, ROW + 12, relicCell(0));
    Object.assign(g.pitch, { find: { what: 'relic', x: X, y: ROW + 12 }, left: 1.5 });
    const { calls } = pointed(g);
    const at = (name: string, ...args: readonly unknown[]): number => calls.findIndex((call) => call.name === name && args.every((arg, i) => call.args[i] === arg));
    const order = [at('translate', X - 2.5, ROW + 0.5), at('fillText', 'Relic'), at('translate', X + 0.5, ROW + 1.5), at('fillText', 'Gas')];
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
