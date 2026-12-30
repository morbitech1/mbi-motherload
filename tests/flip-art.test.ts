// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { FLIP, RIG } from '../src/config';
import { BOSS_KINDS } from '../src/data/bosses';
import { Effects } from '../src/render/fx';
import { drawRig } from '../src/render/rigArt';
import { Scene } from '../src/render/scene';
import { askFlip } from '../src/sim/flip';
import { CEILING, FLOOR } from '../src/sim/arena';
import { look } from '../src/sim/sight';
import type { Charge, Game, GameEvent } from '../src/sim/state';
import { bossAt, plainGame, putInCell, run } from './helpers';
import { contextOf, recordDrawing, type Call } from './recorder';
import { enterUnderstudy } from './understudyPilot';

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
  /** The rig in the chamber of the Understudy, which fills the screen. It is so many rows below the ceiling. */
  function inChamber(rows: number, pull: 1 | -1): Game {
    const g = enterUnderstudy(1, 4);
    g.boss.mode = 'fighting';
    Object.assign(g.flip, { pull });
    g.rig.y = CEILING + RIG.halfHeight + rows;
    return g;
  }

  /** Where each of these words stands in each frame, as rows below the middle of the rig. They come so many frames after each other. */
  function rows(g: Game, events: readonly GameEvent[], apart = 12): readonly (readonly number[])[] {
    const fx = new Effects();
    const ctx = contextOf(document.createElement('canvas'));
    const seen = new Map<string, number[]>();
    for (let i = 0; i < 400; i++) {
      for (const [k, event] of events.entries()) if (k * apart === i) fx.onRigEvent(g, event);
      ctx.calls.length = 0;
      fx.drawLabels(ctx, 1);
      let row = NaN;
      for (const { name, args } of ctx.calls) {
        if (name === 'translate') row = Number(args[1]) - g.rig.y;
        if (name === 'fillText') seen.set(String(args[0]), [...(seen.get(String(args[0])) ?? []), row]);
      }
      if (ctx.calls.length === 0 && i > apart * events.length) return [...seen.values()];
      fx.step(1 / 60, g.flip.pull);
    }
    throw new Error('the words never went away');
  }

  const EVENTS: readonly GameEvent[] = [
    { kind: 'hitWasted', why: 'It saw the charge. Slam into its claws first' }, { kind: 'hurt', cause: 'understudy', amount: 12 }, { kind: 'flipStopped', why: 'Not enough fuel' },
    { kind: 'job', text: 'Copper 3 of 5', ready: false }, { kind: 'firstBlast' },
  ];

  it.each(EVENTS)('are above it, and below it only in the upper half of a chamber that fills the screen: $kind', (event) => {
    const above = [plainGame(1, 4), hanging(), inChamber(FLOOR - CEILING - 1, 1), inChamber(8, -1)];
    const below = [inChamber(0, -1), inChamber(0.2, 1), inChamber(5, -1)];
    for (const g of [...above, ...below]) {
      const [seen = []] = rows(g, [event]);
      expect(seen.length).toBeGreaterThan(60);
      // Words always rise, 0.7 tiles a second.
      expect(seen[0]! - seen[60]!).toBeCloseTo(0.7, 6);
      if (above.includes(g)) expect(Math.max(...seen)).toBeLessThan(-RIG.halfHeight);
      else expect(Math.min(...seen)).toBeGreaterThan(RIG.halfHeight);
      expect(Math.max(...seen.map(Math.abs))).toBeLessThan(3);
      // In the chamber they stay below the ceiling, because the health bar of the boss is right above it.
      if (g.boss.mode === 'fighting') expect(Math.min(...seen) + g.rig.y).toBeGreaterThan(CEILING);
    }
  });

  it('are above it in the chamber of every other boss, because the view goes higher there', () => {
    for (const kind of BOSS_KINDS.filter((k) => k !== 'understudy')) {
      const g = plainGame(1, bossAt(kind));
      g.boss.mode = 'fighting';
      Object.assign(g.rig, { x: 20, y: CEILING + RIG.halfHeight });
      Object.assign(g.flip, { pull: -1 });
      expect(Math.max(...rows(g, [{ kind: 'flipStopped', why: 'Not enough fuel' }]).flat()), kind).toBeLessThan(-RIG.halfHeight);
    }
  });

  it('go farther away from the rig if others are in their place, and never onto it', () => {
    const words = (why: string): GameEvent => ({ kind: 'hitWasted', why });
    for (const [g, away] of [[inChamber(0, -1), 1], [inChamber(12, 1), -1], [hanging(), -1]] as const) {
      for (const apart of [0, 1, 12, 24]) {
        const all = rows(g, [words('the first words'), words('the second words'), words('the third words')], apart);
        expect(all).toHaveLength(3);
        for (const [i, seen] of all.entries()) {
          expect(Math.min(...seen.map((row) => row * away)), `${away}, ${apart} frames apart`).toBeGreaterThan(RIG.halfHeight);
          expect(seen[0]! - seen[60]!).toBeCloseTo(0.7, 6);
          // The ones from before are on their way already.
          for (const [k, other] of all.slice(0, i).entries()) expect(Math.abs(seen[0]! - other[(i - k) * apart]!)).toBeGreaterThan(0.33);
        }
      }
    }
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
