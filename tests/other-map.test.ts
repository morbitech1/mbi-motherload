// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { BOSS_KINDS, type BossKind } from '../src/data/bosses';
import { layerAt } from '../src/data/maps';
import { Effects } from '../src/render/fx';
import { Scene } from '../src/render/scene';
import type { Game } from '../src/sim/state';
import { plainGame, putInCell } from './helpers';
import { contextOf, makeContext, recordDrawing } from './recorder';

recordDrawing();
afterEach(() => { vi.restoreAllMocks(); });

/** In the second layer of ground, far from the others. */
const ROW = 100;
const gameOn = (map: BossKind): Game => {
  const g = plainGame(1, BOSS_KINDS.indexOf(map));
  putInCell(g, 20, ROW);
  return g;
};

/**
 * The color under each picture of ground that a canvas shows, in the order in which they were drawn. A kept picture is made
 * of others. If nothing was painted on it since the count in `before`, it still shows what was there then.
 */
function groundOn(canvas: HTMLCanvasElement, before: ReadonlyMap<HTMLCanvasElement, number>): string[] {
  const { calls } = contextOf(canvas);
  const [first] = calls;
  if (first?.name === 'fillRect' && typeof first.style === 'string') return [first.style];
  const since = before.get(canvas) ?? 0;
  if (since > 0 && since === calls.length) return ['old'];
  return calls.slice(since).flatMap(({ name, args: [picture] }) => (name === 'drawImage' && picture instanceof HTMLCanvasElement ? groundOn(picture, before) : []));
}

/** How much was drawn so far on a canvas and on each one that it shows. */
function countCalls(canvas: HTMLCanvasElement, counts = new Map<HTMLCanvasElement, number>()): Map<HTMLCanvasElement, number> {
  if (counts.has(canvas)) return counts;
  const { calls } = contextOf(canvas);
  counts.set(canvas, calls.length);
  for (const { name, args: [picture] } of calls) if (name === 'drawImage' && picture instanceof HTMLCanvasElement) countCalls(picture, counts);
  return counts;
}

it('the first frame of a run on another map shows no ground of the map before it', () => {
  const canvas = document.createElement('canvas');
  // The game keeps pictures of the ground only while its tiles are small.
  const scene = new Scene(canvas, 0.5);
  const frame = (g: Game): string[] => {
    const before = countCalls(canvas);
    scene.snapTo(g);
    scene.draw(g, new Effects(), 1, 0.016, null, false);
    return [...new Set(groundOn(canvas, before))].sort();
  };
  const colorsOf = (map: BossKind): string[] => [layerAt(map, ROW).base, layerAt(map, ROW).wall].sort();
  // After a few frames, all the ground on the screen is on pictures that are kept.
  for (let i = 0; i < 9; i++) frame(gameOn('keeper'));
  expect(frame(gameOn('keeper'))).toContain('old');
  for (const map of ['choir', 'listener'] as const) expect(frame(gameOn(map)), map).toEqual(colorsOf(map));
});

it.each(BOSS_KINDS)('the dust has the colors of the ground on the map of the %s', (map) => {
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const g = gameOn(map);
  const dustOf = (stir: (fx: Effects) => void): Set<unknown> => {
    const ctx = makeContext(100, 100);
    const fx = new Effects();
    stir(fx);
    fx.draw(ctx);
    return new Set(ctx.calls.filter(({ name }) => name === 'fill').map(({ style }) => style));
  };
  const { light, pebble, dark } = layerAt(map, ROW);
  expect(dustOf((fx) => fx.onRigEvent(g, { kind: 'dug', x: 20, y: ROW }))).toEqual(new Set([light]));
  expect(dustOf((fx) => fx.onRigEvent(g, { kind: 'slam', x: 20, y: ROW, pull: 1, rows: 2, smashed: false }))).toEqual(new Set([light]));
  g.rig.action = { kind: 'digging', dir: 'down', tx: 20, ty: ROW, fromX: 20.5, fromY: ROW, elapsed: 0, duration: 1 };
  expect(dustOf((fx) => fx.emitRigTrail(g, 1))).toEqual(new Set([light]));
  vi.mocked(Math.random).mockRestore();
  expect([pebble, dark].every((color) => dustOf((fx) => { for (let i = 0; i < 20; i++) fx.onRigEvent(g, { kind: 'dug', x: 20, y: ROW }); }).has(color))).toBe(true);
});
