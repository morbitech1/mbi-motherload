// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { Effects } from '../src/render/fx';
import { Scene } from '../src/render/scene';
import { CEILING, FLOOR } from '../src/sim/arena';
import type { Act } from '../src/sim/listener';
import type { Game } from '../src/sim/state';
import { choirOf, listenerOf, plainGame } from './helpers';
import { contextOf, recordDrawing, type Call } from './recorder';

recordDrawing();

/** A fight with the rig in the middle of an empty chamber. */
function inFight(bossNumber: number): Game {
  const g = plainGame(1, bossNumber);
  g.world.cells.fill(0, CEILING * WORLD.width);
  Object.assign(g.rig, { x: 20.5, y: FLOOR - 4 - RIG.halfHeight });
  g.boss.mode = 'fighting';
  return g;
}

/** What the game draws in one frame. */
function drawn(g: Game, time = 1): readonly Call[] {
  const canvas = document.createElement('canvas');
  const scene = new Scene(canvas);
  scene.snapTo(g);
  scene.draw(g, new Effects(), time, 0.016, null, false);
  return contextOf(canvas).calls;
}

/** The three lines in the ground over the Listener. Each has 17 points. */
function groundLines(g: Game, time: number): readonly string[] {
  const calls = drawn(g, time);
  const { x } = listenerOf(g);
  return calls.flatMap(({ name }, i) => {
    const line = calls.slice(i, i + 17);
    const isLine = name === 'moveTo' && line.length === 17 && line.every((call, k) => k === 0 || call.name === 'lineTo') && Math.abs(Number(line[8]?.args[0]) - x) < 0.01;
    return isLine ? [line.map(({ args }) => Number(args[1]).toFixed(3)).join()] : [];
  });
}

it.each([
  ['wave while the Listener moves', { kind: 'roam', left: 3 }, false],
  ['stand still while it listens', { kind: 'listen', left: 1 }, true],
] as const satisfies readonly (readonly [string, Act, boolean])[])('the lines in the ground %s', (_, act, isStill) => {
  const g = inFight(2);
  Object.assign(listenerOf(g), { act: { ...act }, x: 24 });
  const lines = groundLines(g, 1);
  expect(lines).toHaveLength(3);
  expect(JSON.stringify(groundLines(g, 1.06)) === JSON.stringify(lines)).toBe(isStill);
});

it('the place where the Listener comes up turns red before it does', () => {
  const g = inFight(2);
  const red = expect.objectContaining({ name: 'fillRect', args: [23, FLOOR - 5, 3, 5] });
  listenerOf(g).act = { kind: 'roam', left: 3 };
  expect(drawn(g)).not.toContainEqual(red);
  listenerOf(g).act = { kind: 'rise', left: 0.5, spot: { column: 24, floor: FLOOR - 1, top: FLOOR - 5 }, blind: false };
  expect(drawn(g)).toContainEqual(red);
});

it('the notes of the Choir and the hot floor are there to see', () => {
  const g = inFight(1);
  const c = choirOf(g);
  const has = (name: string, x: number, y: number): boolean => drawn(g).some((call) => call.name === name && call.args[0] === x && call.args[1] === y);
  c.turn = { kind: 'rest', left: 9 };
  expect([has('arc', 23.25, FLOOR - 3), has('fillRect', 0, FLOOR - 1.6)]).toEqual([false, false]);
  c.notes.push({ x: 23.25, y: FLOOR - 3, vx: -5, vy: 0 });
  expect(has('arc', 23.25, FLOOR - 3)).toBe(true);
  c.turn = { kind: 'shock', left: 0.3 };
  expect(has('fillRect', 0, FLOOR - 1.6)).toBe(true);
});
