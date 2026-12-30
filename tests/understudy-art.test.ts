// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { BOSS_KINDS } from '../src/data/bosses';
import { Effects } from '../src/render/fx';
import { drawRig, type RigPose } from '../src/render/rigArt';
import { Scene } from '../src/render/scene';
import { feetOf } from '../src/render/understudyArt';
import { roomMiddle, roomTile } from '../src/render/view';
import { CEILING, FLOOR } from '../src/sim/arena';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { standsAt, UNDERSTUDY, type Act, type Guard, type Understudy } from '../src/sim/understudy';
import { bossAt, plainGame, understudyOf } from './helpers';
import { contextOf, recordDrawing, type Call } from './recorder';

vi.mock('../src/render/rigArt', { spy: true });
recordDrawing();
beforeEach(() => { vi.mocked(drawRig).mockClear(); });

/** The rig on the floor, and the Understudy above it, a few tiles to the side. */
function show(over: Partial<Understudy> = {}): { readonly g: Game; readonly u: Understudy } {
  const g = plainGame(1, bossAt('understudy'));
  Object.assign(g.rig, { x: 18, y: FLOOR - RIG.halfHeight, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
  const u = understudyOf(g);
  Object.assign(u, { mode: 'fighting', x: 22, act: { kind: 'mirror', left: 1 }, ...over });
  return { g, u };
}

function drawn(g: Game, time = 1): readonly Call[] {
  const canvas = document.createElement('canvas');
  const scene = new Scene(canvas);
  scene.snapTo(g);
  scene.draw(g, new Effects(), time, 0.016, null, false);
  return contextOf(canvas).calls;
}
const crossing = (guard: Guard, age: number, falls = false): Act => ({ kind: 'cross', age, guard, shows: 0.1, meets: 1.1, late: 0.95, slideTo: 25, goal: 18, falls, outdone: false });

/** The poses of the rigs in a frame: the one of the driver, and the copy of it. */
const poses = (): readonly RigPose[] => vi.mocked(drawRig).mock.calls.map(([, pose]) => pose);

describe('the feet of the Understudy', () => {
  /** How often each color fills or strokes a shape. */
  const colors = (act: Act): ReadonlyMap<unknown, number> => {
    const { g } = show({ act });
    const count = new Map<unknown, number>();
    for (const { style } of drawn(g)) if (style !== undefined) count.set(style, (count.get(style) ?? 0) + 1);
    return count;
  };
  const curves = (act: Act): number => drawn(show({ act }).g).filter(({ name }) => name === 'quadraticCurveTo').length;

  it('are different in shape, and not only in color: six claws, or one flat bar', () => {
    const [none, claws, plate] = [crossing('claws', 0), crossing('claws', 0.3), crossing('plate', 0.3)];
    // Two strokes for each claw.
    expect(curves(claws) - curves(none)).toBe(12);
    expect(curves(plate) - curves(none)).toBe(0);
    // The red of a danger is only on the plate.
    const red = '#ef4a4a';
    expect(colors(plate).get(red) ?? 0).toBeGreaterThan(colors(claws).get(red) ?? 0);
    expect(colors(claws).get(red) ?? 0).toBe(colors(none).get(red) ?? 0);
  });

  it('point at the rig as soon as they show something, also while it still holds on to its side', () => {
    // It hangs from the ceiling, with its feet up there.
    expect(feetOf(show().u)).toBe(-1);
    expect(feetOf(show({ act: crossing('claws', 0.05) }).u)).toBe(-1);
    for (const guard of ['claws', 'plate'] as const) expect(feetOf(show({ act: crossing(guard, 0.3) }).u), guard).toBe(1);
    // Once it falls, its feet are where it falls to.
    expect(feetOf(show({ act: crossing('plate', 0.6, true), way: 1 }).u)).toBe(1);
    // On its back, they are in the air.
    expect(feetOf(show({ act: { kind: 'down', left: 3 }, way: 1, y: standsAt(1) }).u)).toBe(-1);
  });
});

describe('the signs of the Understudy', () => {
  it('look the same for a real turn and a false one', () => {
    const frames = [false, true].map((isFalse) => drawn(show({ act: { kind: 'whirl', left: 0.5, isFalse } }).g).map(({ name, args, style }) => [name, ...args, style].join(' ')));
    // The red arrow is the only difference, and only for a driver who has it.
    const [real = [], fake = []] = frames;
    const extra = real.filter((call) => !fake.includes(call));
    expect(fake.filter((call) => !real.includes(call))).toEqual([]);
    expect(extra.length).toBeLessThan(40);
  });

  it('come over the darkness, and the rig over them', () => {
    const { g } = show({ act: crossing('plate', 0.3) });
    const calls = drawn(g);
    const fog = calls.findLastIndex(({ name, args }) => name === 'drawImage' && args.length === 5);
    expect(fog).toBeGreaterThan(-1);
    const plate = calls.findIndex(({ name, style }, i) => i > fog && name === 'fill' && style === '#fff3d6');
    expect(plate).toBeGreaterThan(fog);
    expect(poses().map(({ finish }) => finish)).toEqual(['copy', 'paint']);
  });

  it('show where each rock lands and how far each charge reaches, while there is time to go', () => {
    const { g } = show({ rocks: [{ x: 7, y: CEILING + 0.3, vy: 0, dust: 0.5, isTorn: false }], bombs: [{ x: 30, y: FLOOR - RIG.halfHeight, vy: 0, on: 1, fuse: 0.8 }] });
    const calls = drawn(g);
    expect(calls).toContainEqual(expect.objectContaining({ name: 'moveTo', args: [7 - 0.42, FLOOR] }));
    const frame = calls.find(({ name, args }) => name === 'strokeRect' && args[0] === 30 - UNDERSTUDY.bombReach);
    expect(frame?.args[2]).toBe(UNDERSTUDY.bombReach * 2);
  });

  it('show on the ground of the rig where a dash will start, and that what it tears loose falls faster', () => {
    const [torn, loose] = [true, false].map((isTorn) => drawn(show({ act: { kind: 'sign', trick: 'dash', left: 9, dir: 1 }, rocks: [{ x: 7, y: CEILING + 3, vy: 13, dust: 0, isTorn }] }).g));
    // It has yet to roll back from column 22.
    expect(torn).toContainEqual(expect.objectContaining({ name: 'translate', args: [22 - UNDERSTUDY.dashRunUp, FLOOR - 0.6] }));
    // Three streaks above the rock.
    const lines = (calls: readonly Call[] | undefined): number => calls?.filter(({ name, args }) => name === 'lineTo' && Number(args[1]) < CEILING + 2).length ?? NaN;
    expect(lines(torn) - lines(loose)).toBe(3);
  });
});

describe('the charges that it throws', () => {
  it('are in its hands from the sign on, and only as long as there is one left', () => {
    /** The strokes of its two arms, over its roof. */
    const arms = (act: Act): number => drawn(show({ act }).g).filter(({ name, args }) => name === 'lineTo' && Math.abs(Number(args[0])) === 0.35 && args[1] === -1.35).length;
    expect(arms({ kind: 'sign', trick: 'bombs', left: 0.5, dir: 1 })).toBe(2);
    expect([2, 1, 0].map((count) => arms({ kind: 'bombs', count, next: 0.3 }))).toEqual([2, 2, 0]);
  });
});

describe('the copy', () => {
  it('has the parts and the dents of this rig', () => {
    const { g } = show();
    Object.assign(g.upgrades, { drill: 3, hull: 2, engine: 1 });
    Object.assign(g.rig, { hull: maxHull(g) });
    drawn(g);
    const [whole] = poses();
    expect(whole).toMatchObject({ finish: 'copy', drillTier: 3, hullTier: 2, engineTier: 1 });
    vi.mocked(drawRig).mockClear();
    g.rig.hull = 20;
    drawn(g);
    expect(poses()[0]!.dents).toBeGreaterThan(0.8);
  });
});

describe('the camera in this fight', () => {
  /** The window and the canvas have this size, with one pixel for each. */
  function viewOf(g: Game, width: number, height: number): { readonly top: number; readonly bottom: number; readonly tile: number } {
    Object.assign(window, { innerWidth: width, innerHeight: height, devicePixelRatio: 1 });
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height });
    const scene = new Scene(canvas);
    scene.resize?.();
    scene.snapTo(g);
    const { top, tile } = scene.corner();
    return { top: top / tile, bottom: (top + canvas.height) / tile, tile };
  }

  it.each([[1280, 720], [844, 390], [390, 844], [1920, 1080]])('shows the floor and the ceiling at %i x %i, wherever the rig is, and with any lamp', (width, height) => {
    for (const lamp of [0, 4]) {
      for (const y of [FLOOR - RIG.halfHeight, CEILING + RIG.halfHeight]) {
        const { g } = show();
        g.upgrades.lamp = lamp;
        g.rig.y = y;
        const { top, bottom } = viewOf(g, width, height);
        expect(top).toBeLessThan(CEILING);
        expect(bottom).toBeGreaterThan(FLOOR);
      }
    }
  });

  it('is as usual before the fight, and after it', () => {
    const { g, u } = show();
    const inFight = viewOf(g, 844, 390).tile;
    for (const mode of ['asleep', 'fallen'] as const) {
      u.mode = mode;
      expect(viewOf(g, 844, 390).tile).toBeGreaterThan(inFight);
    }
  });

  it('keeps the room clear of what covers the edges of the window', () => {
    for (const [height, edges, ratio] of [[390, { top: 62, bottom: 5, sides: 160 }, 2], [844, { top: 226, bottom: 190, sides: 0 }, 3], [720, { top: 62, bottom: 76, sides: 300 }, 1]] as const) {
      const tile = roomTile(height * ratio, edges, ratio, WORLD.chamberRows);
      const middle = roomMiddle((CEILING + FLOOR) / 2, edges, ratio, tile);
      const rowAt = (y: number): number => middle + (y * ratio - (height * ratio) / 2) / tile;
      expect(rowAt(edges.top)).toBeLessThan(CEILING);
      expect(rowAt(height - edges.bottom)).toBeGreaterThan(FLOOR);
    }
  });
});

it('every boss but the Understudy leaves the camera alone', () => {
  for (const kind of BOSS_KINDS) {
    const g = plainGame(1, bossAt(kind));
    Object.assign(g.rig, { x: 18, y: FLOOR - RIG.halfHeight });
    Object.assign(window, { innerWidth: 844, innerHeight: 390, devicePixelRatio: 1 });
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width: 844, height: 390 });
    const scene = new Scene(canvas);
    scene.snapTo(g);
    const before = scene.corner().tile;
    g.boss.mode = 'fighting';
    scene.snapTo(g);
    if (kind === 'understudy') expect(scene.corner().tile).toBeLessThan(before);
    else expect(scene.corner().tile, kind).toBe(before);
  }
});
