// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { Effects } from '../src/render/fx';
import { drawListener, drawListenerSigns } from '../src/render/listenerArt';
import { Scene } from '../src/render/scene';
import { CEILING, FLOOR } from '../src/sim/arena';
import { LISTENER, listenerPlatforms, mouthAt, neckOf, pathOf, type Act, type Side, type Spot } from '../src/sim/listener';
import type { Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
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

it('the lines in the ground move closer together with each noise that the Listener lets pass, and once it comes', () => {
  const g = inFight(2);
  const gapOf = (act: Act, passed: number): number => {
    Object.assign(listenerOf(g), { act, passed, x: 24 });
    // Where the lines cross the middle of their waves.
    const [low, , high] = groundLines(g, 1).map((line) => line.split(',').map(Number).reduce((sum, y) => sum + y, 0) / 17);
    return (low ?? 0) - (high ?? 0);
  };
  const gaps = [...[0, 1, 2].map((passed) => gapOf({ kind: 'roam', left: 3 }, passed)), gapOf({ kind: 'come', left: 1 }, 0)];
  expect(gaps).toEqual(gaps.toSorted((a, b) => b - a));
  expect(new Set(gaps.map((gap) => gap.toFixed(2))).size).toBe(4);
});

describe.each([
  ['below', 0, -1], ['above', 0, 1], ['left', 1, 0], ['right', -1, 0],
] as const)('the sign of the Listener from %s', (side, dx, dy) => {
  const floor = FLOOR - 4;
  const spotOn = (from: Side): Spot => ({ side: from, column: 20, floor, top: floor - (from === 'left' || from === 'right' ? LISTENER.tall : LISTENER.rows) });
  /** What the sign draws. The rig is far away, because no arrowhead covers it. */
  function signs(act: Act, cell: number = CELL.loose): readonly Call[] {
    const g = inFight(2);
    g.world.cells.fill(cell, CEILING * WORLD.width);
    Object.assign(g.rig, { x: 2, y: CEILING + 1 });
    listenerOf(g).act = act;
    const ctx = makeContext(100, 100);
    drawListenerSigns(ctx, g, listenerOf(g), 1);
    return ctx.calls;
  }
  const redOver = (calls: readonly Call[], { left, right, top, bottom }: ReturnType<typeof pathOf>): boolean =>
    calls.some(({ name, args }) => name === 'fillRect' && JSON.stringify(args) === JSON.stringify([left, top, right - left, bottom - top]));
  /** Which way each arrowhead points: from the middle of its two ends to its tip. */
  const heads = (calls: readonly Call[]): readonly (readonly [number, number])[] => calls.flatMap(({ name, args }, i) => {
    const [tip, end] = [calls[i + 1], calls[i + 2]];
    if (name !== 'moveTo' || tip?.name !== 'lineTo' || end?.name !== 'lineTo' || calls[i + 3]?.name === 'lineTo') return [];
    const [ax, ay, bx, by, cx, cy] = [...args, ...tip.args, ...end.args].map(Number);
    const [x, y] = [bx! - (ax! + cx!) / 2, by! - (ay! + cy!) / 2];
    // The corners of an area have three points too, but no straight middle line.
    return Math.min(Math.abs(x), Math.abs(y)) < 0.01 ? [[Math.sign(Math.round(x * 10)) + 0, Math.sign(Math.round(y * 10)) + 0] as const] : [];
  });
  /** Where the long lines are that go through the whole chamber: the columns of those that go down, or the rows of those that go across. */
  const edges = (calls: readonly Call[]): readonly number[] => calls.flatMap(({ name, args }, i) => {
    const next = calls[i + 1];
    if (name !== 'moveTo' || next?.name !== 'lineTo') return [];
    const [ax = 0, ay = 0, bx = 0, by = 0] = [...args, ...next.args].map(Number);
    if (ax === bx && Math.min(ay, by) === CEILING && Math.max(ay, by) === FLOOR) return [ax];
    return ay === by && Math.min(ax, bx) === 0 && Math.max(ax, bx) === WORLD.width ? [ay] : [];
  });

  it('turns all of its way red, through the whole chamber, with arrowheads that come from there and a line along both edges', () => {
    const calls = signs({ kind: 'rise', left: 0.5, spot: spotOn(side), blind: false });
    expect(redOver(calls, pathOf(spotOn(side)))).toBe(true);
    expect(heads(calls).length).toBeGreaterThan(0);
    expect(heads(calls).filter(([x, y]) => x !== dx || y !== dy)).toEqual([]);
    const { left, right, top, bottom } = pathOf(spotOn(side));
    expect(edges(calls).toSorted((a, b) => a - b)).toEqual(dx === 0 ? [left, right] : [top, bottom]);
  });

  it.each([['for a noise', false], ['for the rig', true]] as const)('shows from its start where its body ends, with a frame, brighter red, and dashed edges past that, as it comes %s', (_, blind) => {
    const calls = signs({ kind: 'rise', left: 3, spot: spotOn(side), blind });
    const { left, right, top, bottom } = neckOf(spotOn(side));
    const body = [left, top, right - left, bottom - top];
    /** Whether the line at this place is dashed. */
    const isDashed = (at: number): boolean => String(calls.slice(0, at).findLast(({ name }) => name === 'setLineDash')?.args[0] ?? '') !== '';
    const frames = calls.flatMap(({ name, args }, i) => (name === 'strokeRect' ? [{ args, isDashed: isDashed(i) }] : []));
    expect(frames).toEqual([{ args: body, isDashed: false }]);
    expect(redOver(calls, neckOf(spotOn(side)))).toBe(true);
    const lines = calls.flatMap((_call, i) => (edges(calls.slice(i, i + 2)).length > 0 ? [isDashed(i)] : []));
    expect(lines).toEqual([true, true]);
  });

  it('has cracks in the ground, but none in open air', () => {
    /** How many lines have more points than an arrowhead. */
    const cracks = (cell: number): number => {
      const calls = signs({ kind: 'rise', left: 0.5, spot: spotOn(side), blind: false }, cell);
      return calls.filter(({ name }, i) => name === 'moveTo' && [1, 2, 3].every((next) => calls[i + next]?.name === 'lineTo')).length;
    };
    expect(cracks(CELL.loose)).toBeGreaterThan(3);
    expect(cracks(CELL.empty)).toBe(0);
  });

  it('stays red ahead of its head while it bursts out, because it hits all of that too', () => {
    const calls = signs({ kind: 'burst', left: 0.2, spot: spotOn(side), stuck: false, blind: false });
    const [path, neck] = [pathOf(spotOn(side)), neckOf(spotOn(side))];
    expect(redOver(calls, {
      left: dx > 0 ? neck.right : path.left, right: dx < 0 ? neck.left : path.right,
      top: dy > 0 ? neck.bottom : path.top, bottom: dy < 0 ? neck.top : path.bottom,
    })).toBe(true);
  });

  it('has none of these on a false sign, which does not show the real place either', () => {
    const other = dx === 0 ? 'left' : 'below';
    const calls = signs({ kind: 'feint', left: 0.4, lie: spotOn(side), spot: spotOn(other), blind: false });
    expect(redOver(calls, pathOf(spotOn(side)))).toBe(true);
    expect(redOver(calls, pathOf(spotOn(other)))).toBe(false);
    expect([heads(calls), edges(calls)]).toEqual([[], []]);
    // Its red is the same as that of a real one. Only the lines are missing.
    expect(redOver(calls, neckOf(spotOn(side)))).toBe(true);
    expect(calls.filter(({ name }) => name === 'strokeRect')).toEqual([]);
  });
});

it('the throat turns red before it snaps shut, and both sides of it before the head shakes', () => {
  const g = inFight(2);
  const spot: Spot = { side: 'left', column: 20, floor: FLOOR - 4, top: FLOOR - 7 };
  const reds = (left: number, shakeAt: number): readonly number[] => {
    listenerOf(g).act = { kind: 'gape', left, spot, shakeAt };
    const ctx = makeContext(100, 100);
    drawListenerSigns(ctx, g, listenerOf(g), 1);
    return ctx.calls.filter(({ name }) => name === 'fillRect').map(({ args }) => Number(args[0]) + Number(args[2]) / 2 - 20.5);
  };
  expect(reds(3, 0)).toEqual([]);
  expect(reds(LISTENER.closeSeconds - 0.1, 0)).toEqual([0]);
  const [left, right] = reds(2.5, 2.4);
  expect(left).toBeLessThan(-LISTENER.throat);
  expect(right).toBeCloseTo(-(left ?? 0));
});

it('the place where the Listener comes up turns red before it does', () => {
  const g = inFight(2);
  const red = expect.objectContaining({ name: 'fillRect', args: [23, CEILING, 3, WORLD.chamberRows] });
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
