// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { Effects } from '../src/render/fx';
import { drawListener } from '../src/render/listenerArt';
import { Scene } from '../src/render/scene';
import { CEILING, FLOOR } from '../src/sim/arena';
import { LISTENER, listenerPlatforms, mouthAt, type Act, type Side, type Spot } from '../src/sim/listener';
import type { Game } from '../src/sim/state';
import { choirOf, listenerOf, plainGame } from './helpers';
import { contextOf, makeContext, recordDrawing, type Call } from './recorder';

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
  ['stand still while it listens', { kind: 'listen', left: 1, of: 2 }, true],
] as const satisfies readonly (readonly [string, Act, boolean])[])('the lines in the ground %s', (_, act, isStill) => {
  const g = inFight(2);
  Object.assign(listenerOf(g), { act: { ...act }, x: 24 });
  const lines = groundLines(g, 1);
  expect(lines).toHaveLength(3);
  expect(JSON.stringify(groundLines(g, 1.06)) === JSON.stringify(lines)).toBe(isStill);
});

it('the place where the Listener comes up turns red before it does', () => {
  const g = inFight(2);
  const red = { name: 'fillRect', args: [23, FLOOR - 5, 3, 5] };
  listenerOf(g).act = { kind: 'roam', left: 3 };
  expect(drawn(g)).not.toContainEqual(red);
  listenerOf(g).act = { kind: 'rise', left: 0.5, spot: { side: 'below', column: 24, floor: FLOOR - 1, top: FLOOR - 5 }, blind: false };
  expect(drawn(g)).toContainEqual(red);
});

/** Where the lines and ellipses are in the game, after all that moves and turns them. */
function placed(calls: readonly Call[]): { readonly points: readonly (readonly [number, number])[]; readonly ellipses: readonly { readonly x: number; readonly y: number; readonly half: number }[] } {
  let now = new Matrix(1, 0, 0, 1, 0, 0);
  const before: Matrix[] = [];
  const points: (readonly [number, number])[] = [];
  const ellipses: { x: number; y: number; half: number }[] = [];
  for (const { name, args } of calls) {
    const [a = 0, b = 0, c = 0, d = 0] = args.map(Number);
    if (name === 'save') before.push(now);
    else if (name === 'restore') now = before.pop() ?? now;
    else if (name === 'translate') now = now.then(1, 0, 0, 1, a, b);
    else if (name === 'scale') now = now.then(a, 0, 0, b, 0, 0);
    else if (name === 'rotate') now = now.then(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0);
    else if (name === 'moveTo' || name === 'lineTo') points.push(now.at(a, b));
    else if (name === 'fillRect' || name === 'strokeRect') points.push(now.at(a, b), now.at(a + c, b), now.at(a, b + d), now.at(a + c, b + d));
    else if (name === 'ellipse') { const [x, y] = now.at(a, b); ellipses.push({ x, y, half: c }); }
  }
  return { points, ellipses };
}

class Matrix {
  constructor(readonly a: number, readonly b: number, readonly c: number, readonly d: number, readonly e: number, readonly f: number) {}
  at(x: number, y: number): readonly [number, number] { return [this.a * x + this.c * y + this.e, this.b * x + this.d * y + this.f]; }
  then(a: number, b: number, c: number, d: number, e: number, f: number): Matrix {
    const [x, y] = this.at(e, f);
    return new Matrix(this.a * a + this.c * b, this.b * a + this.d * b, this.a * c + this.c * d, this.b * c + this.d * d, x, y);
  }
}

describe.each(['below', 'left', 'right', 'above'] as const satisfies readonly Side[])('the open throat of the Listener from %s', (side) => {
  const floor = FLOOR - 4;
  const spot: Spot = { side, column: 20, floor, top: floor - (side === 'left' || side === 'right' ? LISTENER.tall : LISTENER.rows) };
  const hang = (left = 3): Game => {
    const g = inFight(2);
    listenerOf(g).act = { kind: 'gape', left, spot, shakeAt: 0 };
    return g;
  };

  it('is as wide on the screen as the place where the drill hurts it', () => {
    const l = listenerOf(hang());
    const ctx = makeContext(100, 100);
    drawListener(ctx, l, 1);
    const [place] = listenerPlatforms(l, false);
    const onFloor = placed(ctx.calls).ellipses.filter(({ y }) => Math.abs(y - floor) < 0.2);
    const wide = Math.max(...onFloor.map(({ half }) => half));
    expect(onFloor.every(({ x }) => Math.abs(x - 20.5) < 0.01)).toBe(true);
    expect([20.5 - wide, 20.5 + wide]).toEqual([place?.left, place?.right]);
  });

  it('takes in a rig from all along the head that stands on the floor or in front of it, and from one rig beside it, but no more', () => {
    const g = hang();
    const ctx = makeContext(100, 100);
    drawListener(ctx, listenerOf(g), 1);
    const isMouth = (x: number): boolean => mouthAt(g.world, listenerOf(g), x, floor) !== null;
    // At the height of a rig on the floor.
    const drawnAt = placed(ctx.calls).points.filter(([x, y]) => y > floor - 1 && y < floor + 1 && x >= 0 && x < WORLD.width).map(([x]) => x);
    expect(drawnAt.length).toBeGreaterThan(1);
    expect(drawnAt.filter((x) => !isMouth(x))).toEqual([]);
    expect([isMouth(20.5 - LISTENER.beside - 0.1), isMouth(20.5 + LISTENER.beside + 0.1)]).toEqual([side === 'left', side === 'right']);
    // On the side without its neck, that ends less than one rig beside its jaws.
    const ends = [side === 'left' ? [] : [20.5 - Math.min(...drawnAt)], side === 'right' ? [] : [Math.max(...drawnAt) - 20.5]].flat();
    if (side === 'below') for (const end of ends) expect(LISTENER.beside - end).toBeLessThan(2 * RIG.halfWidth + 0.1);
  });

  it('has arrowheads that show the way in, until the rig is in it or it closes', () => {
    const has = (g: Game): boolean => drawn(g).some(({ name, args }, i, all) => name === 'moveTo' && Math.abs(Number(args[0]) - 20.08) < 0.001 && Math.abs(Number(all[i + 1]?.args[0]) - 20.5) < 0.001 && Math.abs(Number(all[i + 2]?.args[0]) - 20.92) < 0.001);
    expect(has(hang())).toBe(true);
    expect(has(hang(LISTENER.closeSeconds - 0.1))).toBe(false);
    const g = hang();
    g.rig.onBoss = true;
    expect(has(g)).toBe(false);
  });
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
