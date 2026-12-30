// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { FLIP, RIG } from '../src/config';
import { Effects } from '../src/render/fx';
import { drawRig } from '../src/render/rigArt';
import { Scene } from '../src/render/scene';
import { askFlip } from '../src/sim/flip';
import { look } from '../src/sim/sight';
import type { Charge, Game, GameEvent } from '../src/sim/state';
import { plainGame, putInCell, run } from './helpers';
import { contextOf, recordDrawing, type Call } from './recorder';

vi.mock('../src/render/rigArt', { spy: true });
recordDrawing();

const ROW = 60;
/** The rig hangs on the ceiling of a small cave. */
function hanging(): Game {
  const g = plainGame(1, 4);
  putInCell(g, 20, ROW);
  g.tremorIn = 1e9;
  askFlip(g);
  run(g, 1);
  expect(g.rig).toMatchObject({ grounded: true, y: ROW + RIG.halfHeight });
  look(g);
  return g;
}

/** What the game draws in the last of these frames. */
function drawn(g: Game, scene: Scene, canvas: HTMLCanvasElement, frames = 1): readonly Call[] {
  for (let i = 0; i < frames; i++) {
    contextOf(canvas).calls.length = 0;
    scene.draw(g, new Effects(), 1, 1 / 60, null, false);
  }
  return contextOf(canvas).calls;
}
/** How tall the rig is drawn. It is upside down if this is less than 0. */
function tallness(calls: readonly Call[], g: Game): number {
  const at = calls.findIndex(({ name, args }) => name === 'translate' && args[0] === g.rig.x && args[1] === g.rig.y);
  const scale = calls.slice(at).find(({ name }) => name === 'scale');
  return Number(scale?.args[1]);
}

describe('words at the rig', () => {
  /** Where the words stand in each frame, from their first to their last, as rows below the middle of the rig. */
  function rows(g: Game, event: GameEvent): readonly number[] {
    const fx = new Effects();
    fx.onRigEvent(g, event);
    const ctx = contextOf(document.createElement('canvas'));
    const seen: number[] = [];
    for (let i = 0; i < 400; i++) {
      ctx.calls.length = 0;
      fx.drawLabels(ctx, 1);
      const at = ctx.calls.find(({ name }) => name === 'translate');
      if (!at) return seen;
      seen.push(Number(at.args[1]) - g.rig.y);
      fx.step(1 / 60, g.flip.pull);
    }
    throw new Error('the words never went away');
  }

  it.each<GameEvent>([
    { kind: 'hitWasted', why: 'It saw the charge. Slam into its claws first' }, { kind: 'hurt', cause: 'understudy', amount: 12 }, { kind: 'flipStopped', why: 'Not enough fuel' },
    { kind: 'job', text: 'Copper 3 of 5', ready: false }, { kind: 'firstBlast' },
  ])('are above it on the ground and below it on the ceiling, where the bars of the screen would cover them: $kind', (event) => {
    const onCeiling = rows(hanging(), event);
    const onGround = rows(plainGame(1, 4), event);
    for (const seen of [onCeiling, onGround]) {
      expect(seen.length).toBeGreaterThan(60);
      // Words always rise.
      expect(seen.at(-1)!).toBeLessThan(seen[0]! - 0.5);
    }
    expect(Math.max(...onGround)).toBeLessThan(-RIG.halfHeight);
    expect(Math.min(...onCeiling)).toBeGreaterThan(RIG.halfHeight);
    expect(Math.max(...onCeiling)).toBeLessThan(3);
  });
});

describe('the rig on the ceiling', () => {
  it('is drawn upside down, and rolls over in a quarter of a second', () => {
    const g = plainGame(1, 4);
    putInCell(g, 20, ROW);
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    scene.snapTo(g);
    expect(tallness(drawn(g, scene, canvas), g)).toBe(1);
    Object.assign(g.flip, { pull: -1, left: FLIP.seconds });
    const way = Array.from({ length: 16 }, () => tallness(drawn(g, scene, canvas), g));
    expect(way[2]).toBeLessThan(1);
    expect(way[2]).toBeGreaterThan(0);
    expect(way.at(-1)).toBe(-1);
    // It never gets so flat that nobody sees it.
    expect(Math.min(...way.map(Math.abs))).toBeGreaterThanOrEqual(0.2);
    // After a reload in the middle of a turn, it does not roll again.
    const other = new Scene(canvas);
    other.snapTo(g);
    expect(tallness(drawn(g, other, canvas), g)).toBe(-1);
  });

  it('has its drill toward the ceiling while it digs up', () => {
    const g = hanging();
    run(g, 0.05, { down: true });
    expect(g.rig.action).toMatchObject({ kind: 'digging', dir: 'up' });
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    scene.snapTo(g);
    expect(tallness(drawn(g, scene, canvas), g)).toBe(-1);
    // In the frame of the rig, up is toward its feet.
    expect(vi.mocked(drawRig).mock.lastCall?.[1]).toMatchObject({ dig: 'down' });
  });
});

describe('a charge on the ceiling', () => {
  it('lies against the ground above, with its fuse below it', () => {
    const g = hanging();
    const charge = (on: Charge['on']): Charge => ({ x: 20.5, y: ROW + (on === -1 ? RIG.halfHeight : 1 - RIG.halfHeight), vy: 0, radius: 1, bossDamage: 0, maxRock: 1, fuse: 1, on, seenBelow: 1e3 });
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    scene.snapTo(g);
    /** The top and the bottom of the red box. */
    const box = (on: Charge['on']): readonly [number, number] => {
      g.charges.splice(0, g.charges.length, charge(on));
      const red = drawn(g, scene, canvas).find(({ name, style }) => name === 'fillRect' && style === '#ef6a5b');
      const [, top = NaN, , tall = NaN] = (red?.args ?? []).map(Number);
      return [top, top + tall];
    };
    const [above, below] = [box(-1), box(1)];
    expect(above[0]).toBeCloseTo(ROW + 0.04, 1);
    expect(below[1]).toBeCloseTo(ROW + 1 - 0.04, 1);
    // One is the mirror image of the other.
    expect(above[0] - ROW).toBeCloseTo(ROW + 1 - below[1]);
    expect(above[1] - ROW).toBeCloseTo(ROW + 1 - below[0]);
  });
});

describe('dust', () => {
  it('comes out of the ceiling under the drill, and the thrusters blow toward it', () => {
    const g = hanging();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const burst = vi.spyOn(Effects.prototype, 'burst');
    const trail = (): Parameters<Effects['burst']> => {
      burst.mockClear();
      new Effects().emitRigTrail(g, 1 / 60);
      expect(burst).toHaveBeenCalledTimes(1);
      return burst.mock.lastCall!;
    };
    run(g, 0.05, { down: true });
    expect(g.rig.action.kind).toBe('digging');
    expect(trail()[1]).toBeLessThan(g.rig.y - 0.3);
    Object.assign(g.rig, { action: { kind: 'free' }, thrusting: true });
    const [, y, , , , options] = trail();
    expect(y).toBeLessThan(g.rig.y - 0.3);
    expect(options?.vy).toBeLessThan(0);
    vi.restoreAllMocks();
  });

  it('falls the way the rig falls', () => {
    const middle = (pull: 1 | -1): number => {
      const fx = new Effects();
      vi.spyOn(Math, 'random').mockReturnValue(0.5);
      fx.burst(0, 0, 20, ['#fff'], 0, { gravity: 10, drag: 0, life: 9 });
      for (let i = 0; i < 60; i++) fx.step(1 / 60, pull);
      const canvas = document.createElement('canvas');
      fx.draw(contextOf(canvas));
      const all = contextOf(canvas).calls.filter(({ name }) => name === 'arc' || name === 'fillRect').map(({ args }) => Number(args[1]));
      return all.reduce((sum, y) => sum + y, 0) / all.length;
    };
    expect(middle(1)).toBeGreaterThan(1);
    expect(middle(-1)).toBeLessThan(-1);
  });
});
