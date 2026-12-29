// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { Effects } from '../src/render/fx';
import { Scene } from '../src/render/scene';
import { CEILING, FLOOR } from '../src/sim/arena';
import { dangerAt, drillsBoss } from '../src/sim/boss';
import { step } from '../src/sim/game';
import { maxFuel, NO_INPUT, type Game } from '../src/sim/state';
import { across, CHARGE_REACH, SIDES, slotTop, tipsOf, VISE, type Bite, type Side, type Turn, type Vise } from '../src/sim/vise';
import { bossAt, DT, plainGame, run, viseOf } from './helpers';
import { contextOf, recordDrawing, type Call } from './recorder';
import { enterVise, simulate, STYLES } from './visePilot';

recordDrawing();

/** What the game draws in one frame. */
function drawn(g: Game, time = 1): readonly Call[] {
  const canvas = document.createElement('canvas');
  const scene = new Scene(canvas);
  scene.snapTo(g);
  scene.draw(g, new Effects(), time, 0.016, null, false);
  return contextOf(canvas).calls;
}
interface Box { readonly left: number; readonly top: number; readonly width: number; readonly height: number; readonly at: number }
/** The rectangles, with their place in the order of the calls. */
const boxes = (calls: readonly Call[]): readonly Box[] => calls.flatMap(({ name, args }, at) => {
  const [left = NaN, top = NaN, width = NaN, height = NaN] = args.map(Number);
  return name === 'fillRect' ? [{ left, top, width, height, at }] : [];
});
/** The call that lays the darkness over the ground. What comes later is seen with any lamp. */
const fogOf = (calls: readonly Call[]): number => {
  const at = calls.findLastIndex(({ name, args }) => name === 'drawImage' && args.length === 5);
  expect(at).toBeGreaterThan(-1);
  return at;
};
const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.001;

function show(turn: Turn, prepare: (g: Game, v: Vise) => void = () => {}): { readonly g: Game; readonly v: Vise } {
  const g = plainGame(1, bossAt('vise'));
  const v = viseOf(g);
  Object.assign(v, { mode: 'fighting', turn });
  v.jaws[0].out = 9;
  v.jaws[1].out = 6;
  Object.assign(g.rig, { x: 20.5, y: CEILING + 7, fuel: maxFuel(g), hull: 1e6 });
  prepare(g, v);
  return { g, v };
}
const biteFor = (over: Partial<Bite> = {}): Bite => ({
  first: 0, meet: 20, gap: 1, cracked: 0, crack: 4, shows: 0, decoy: null, guard: null, lag: 3, way: 9 - VISE.rest, crank: 4, stop: 0, grind: null, caught: false, opened: null, ...over,
});

/** The light through the gap and the light through the crack, if they are there. They go from one jaw to the other. */
function lights(g: Game, v: Vise): { readonly white: Box | undefined; readonly orange: readonly Box[] } {
  const [left, width] = [tipsOf(v, 0), tipsOf(v, 1) - tipsOf(v, 0)];
  const wide = boxes(drawn(g)).filter((box) => near(box.left, left) && near(box.width, width));
  const bite = biteFor(); // The slots are always these in here.
  return {
    white: wide.find((box) => near(box.top, slotTop(bite, 1)) && box.height === VISE.slotRows),
    orange: wide.filter((box) => box.top > slotTop(bite, 4) && box.top + box.height < slotTop(bite, 5)),
  };
}

describe('the light', () => {
  it('goes across the whole chamber while the jaws are about to bite and until they meet, and at no other time', () => {
    for (const turn of [{ kind: 'sign', left: 1, bite: biteFor() }, { kind: 'close', bite: biteFor() }, { kind: 'shut', left: 1, bite: biteFor() }] as const) {
      const { g, v } = show(turn);
      const { white, orange } = lights(g, v);
      expect(white, turn.kind).toBeDefined();
      expect(orange.length, turn.kind).toBeGreaterThanOrEqual(3);
    }
    for (const turn of [{ kind: 'rest', left: 1 }, { kind: 'spit' }, { kind: 'part', bite: biteFor() }, { kind: 'hinge', left: 3, side: 0, bite: biteFor({ opened: 0 }), next: 9, last: null, heat: 0 }] as const) {
      const { g, v } = show(turn);
      expect(lights(g, v), turn.kind).toEqual({ white: undefined, orange: [] });
    }
  });

  it('comes over the darkness, so a weak lamp hides no row', () => {
    const { g, v } = show({ kind: 'close', bite: biteFor() }, (it) => { it.upgrades.lamp = 0; });
    const { white, orange } = lights(g, v);
    for (const light of [white, ...orange]) expect(light?.at).toBeGreaterThan(fogOf(drawn(g)));
  });

  it('of the crack comes on late in some bites, and the tooth looks like any other until then', () => {
    const { g, v } = show({ kind: 'close', bite: biteFor({ shows: 9 }) });
    const [before, dark] = [drawn(g).length, lights(g, v)];
    expect(dark.white).toBeDefined();
    expect(dark.orange).toEqual([]);
    Object.assign(v.turn, { bite: biteFor({ shows: 5 }) });
    expect(lights(g, v).orange.length).toBeGreaterThanOrEqual(3);
    expect(drawn(g).length).toBeGreaterThan(before + 30);
  });

  /** The columns of the arrowheads in the orange light. Their point is in the middle row, and their back is beside it. */
  const heads = (g: Game, time: number, slot = 4): readonly { readonly x: number; readonly dir: number }[] => {
    const calls = drawn(g, time);
    const middle = slotTop(biteFor(), slot) + 1;
    return calls.flatMap(({ name, args }, i) => {
      const [back, tip, end] = [args, calls[i + 1]?.args ?? [], calls[i + 2]?.args ?? []].map(([x, y]) => ({ x: Number(x), y: Number(y) }));
      const isHead = name === 'moveTo' && back && tip && end && near(back.y, middle - 0.5) && near(tip.y, middle) && near(end.y, middle + 0.5) && near(back.x, end.x);
      return isHead ? [{ x: tip.x, dir: Math.sign(tip.x - back.x) }] : [];
    });
  };

  it('of the crack has arrowheads that run to the jaw with the cracked tooth, enough of them for a narrow screen', () => {
    for (const cracked of SIDES) {
      for (const kind of ['sign', 'close'] as const) {
        const { g } = show(kind === 'sign' ? { kind, left: 1, bite: biteFor({ cracked }) } : { kind, bite: biteFor({ cracked }) });
        const [now, soon] = [heads(g, 1), heads(g, 1.02)];
        const dir = cracked === 0 ? -1 : 1;
        expect(now.every((head) => head.dir === dir), kind).toBe(true);
        for (let i = 0; i < Math.min(now.length, soon.length); i++) expect(Math.sign(soon[i]!.x - now[i]!.x)).toBe(dir);
        // An upright phone shows this many tiles to each side of the rig.
        expect(now.filter(({ x }) => Math.abs(x - g.rig.x) < 4.75).length).toBeGreaterThanOrEqual(4);
      }
    }
  });

  it('that leads nowhere is orange too, but its arrowheads run to the broken jaw, and no part of it is bright', () => {
    for (const whole of SIDES) {
      const bite = biteFor({ first: whole, cracked: whole, decoy: { slot: 5, shows: 5 } });
      const { g, v } = show({ kind: 'close', bite }, (_, vise) => { vise.jaws[whole === 0 ? 1 : 0].hp = 0; });
      const toWhole = whole === 0 ? -1 : 1;
      const [right, wrong] = [heads(g, 1, 4), heads(g, 1, 5)];
      expect(right.length).toBeGreaterThan(8);
      expect(wrong.length).toBeGreaterThan(8);
      expect(right.every(({ dir }) => dir === toWhole)).toBe(true);
      expect(wrong.every(({ dir }) => dir === -toWhole)).toBe(true);
      expect(wrong.filter(({ x }) => Math.abs(x - g.rig.x) < 4.75).length).toBeGreaterThanOrEqual(4);
      expect(boxes(drawn(g)).filter(({ width, height }) => near(width, CHARGE_REACH) && height > 1)).toHaveLength(1);
      // Without the light, there is nothing to see of it.
      Object.assign(v.turn, { bite: { ...bite, decoy: { slot: 5, shows: 99 } } });
      expect(heads(g, 1, 5)).toEqual([]);
    }
  });

  it('has its cracks in the tooth of one jaw only', () => {
    // Each jaw is drawn from its own wall, so how far it is out tells which one this is.
    const cracksAt = (g: Game, out: number): number => drawn(g).filter(({ name, args }) => name === 'moveTo' && near(Number(args[0]), out - 1.18) && near(Number(args[1]), slotTop(biteFor(), 4) + 0.5)).length;
    for (const cracked of SIDES) {
      const { g, v } = show({ kind: 'close', bite: biteFor({ cracked }) });
      expect(cracksAt(g, v.jaws[cracked].out)).toBeGreaterThan(0);
      expect(cracksAt(g, v.jaws[cracked === 0 ? 1 : 0].out)).toBe(0);
    }
  });

  it('of the crack is bright exactly as far as a charge gets to the tooth, and only there', () => {
    for (const cracked of SIDES) {
      const { g, v } = show({ kind: 'close', bite: biteFor({ cracked }) });
      const tip = tipsOf(v, cracked);
      const bright = boxes(drawn(g)).filter(({ width, height }) => near(width, CHARGE_REACH) && height > 1);
      expect(bright).toHaveLength(1);
      expect(cracked === 0 ? bright[0]!.left : bright[0]!.left + bright[0]!.width).toBeCloseTo(tip, 5);
    }
  });

  it('shows with arrowheads which way the teeth slide', () => {
    for (const by of [-1, 1] as const) {
      const { g } = show({ kind: 'close', bite: biteFor({ grind: { at: 3, by, left: VISE.grindSeconds - 0.1 } }) });
      const top = slotTop(biteFor(), 1);
      const calls = drawn(g);
      const slides = calls.filter(({ name, args }, i) => {
        const [tip, end] = [calls[i + 1]?.args ?? [], calls[i + 2]?.args ?? []];
        const [y, tipY] = [Number(args[1]), Number(tip[1])];
        return name === 'moveTo' && y > top && y < top + 2 && near(y, Number(end[1])) && near(Number(tip[0]) - Number(args[0]), 0.32) && Math.sign(tipY - y) === by;
      });
      expect(slides.length).toBeGreaterThan(8);
    }
  });
});

describe('the sign of a tooth', () => {
  it('is a red line along its row, from the jaw to the other side, before it flies and until it has passed', () => {
    for (const warn of [0.8, 0.01, -0.1]) {
      const { g } = show({ kind: 'spit' }, (_, v) => { v.shots.push({ side: 1, row: CEILING + 5, x: 30, warn }); });
      const calls = drawn(g);
      const line = calls.findIndex(({ name, args }, i) => name === 'moveTo' && Number(args[1]) === CEILING + 5.5 && near(Number(args[0]), 30) && near(Number(calls[i + 1]?.args[0]), 0));
      expect(line, `warn ${warn}`).toBeGreaterThan(-1);
      expect(calls.slice(line - 4, line).map(({ name }) => name)).toContain('setLineDash');
      expect(line).toBeGreaterThan(fogOf(calls));
    }
  });
});

describe('the hinge', () => {
  /** The rig in the hole of a jaw, with its front at this distance from the wall of the jaw. */
  function inHole(side: Side, out: number, front: number, y: number): { readonly g: Game; readonly v: Vise } {
    const bite = biteFor({ first: side, cracked: side, opened: side });
    return show({ kind: 'hinge', left: 4, side, bite, next: 99, last: null, heat: 0 }, (g, v) => {
      v.jaws[0].out = out;
      v.jaws[1].out = out;
      Object.assign(g.rig, { x: across(side, front + RIG.halfWidth), y: slotTop(bite, 4) + y, vx: 0, vy: 0, facing: side === 0 ? 1 : -1 });
    });
  }
  /** Where the disc of the hinge is on the screen, and how big. The right jaw is drawn as the mirror image of the left one. */
  function disc(g: Game): { readonly front: number; readonly y: number; readonly radius: number } {
    const top = slotTop(biteFor(), 4);
    const found = drawn(g).filter(({ name, args }) => name === 'arc' && near(Number(args[1]), top + 1) && Number(args[2]) > 0.5 && Number(args[2]) < 1);
    expect(found).toHaveLength(1);
    const [x = NaN, y = NaN, radius = NaN] = (found[0]?.args ?? []).map(Number);
    return { front: x + radius, y, radius };
  }

  it('is drilled wherever the rig touches what is drawn, with the key toward it, and nothing else is', () => {
    for (const side of SIDES) {
      // The last one is right at the wall, where there is less room.
      for (const out of [20, 13, 6, 2]) {
        const { front } = disc(inHole(side, out, 30, 1).g);
        for (const y of [RIG.halfHeight, 0.7, 1, 1.3, 2 - RIG.halfHeight]) {
          const { g, v } = inHole(side, out, front - 0.01, y);
          const ground = g.world.cells.slice();
          const input = side === 0 ? { left: true } : { right: true };
          run(g, 2 * DT, input);
          expect(drillsBoss(g), `side ${side}, out ${out}, row ${y}`).toBe(side === 0 ? 'left' : 'right');
          const { hp } = v.jaws[side];
          run(g, 0.3, input);
          expect(v.jaws[side].hp).toBeLessThan(hp);
          expect(g.rig.action.kind).toBe('free');
          expect(g.world.cells).toEqual(ground);
        }
        // Not touching it, the rig drills nothing.
        const { g } = inHole(side, out, front + 0.3, 1);
        step(g, side === 0 ? { ...NO_INPUT, left: true } : { ...NO_INPUT, right: true }, DT);
        expect(drillsBoss(g)).toBeNull();
      }
    }
  });

  it('can be reached: the rig gets to it from everywhere in front of the hole, also if only a part of it is there', () => {
    for (const side of SIDES) {
      for (const y of [-0.3, 0.1, 1, 1.9, 2.3]) {
        const { g } = inHole(side, 13, 13.3, y);
        for (let t = 0; t < 1.5; t += DT) step(g, { ...NO_INPUT, [side === 0 ? 'left' : 'right']: true, up: t < 0.3 && g.rig.vy > -0.2 }, DT);
        expect(drillsBoss(g), `side ${side}, row ${y}`).toBe(side === 0 ? 'left' : 'right');
      }
    }
  });

  it('turns red before it burns, and the red reaches further than the heat', () => {
    const { g, v } = inHole(0, 13, 12, 1);
    const plain = drawn(g).length;
    Object.assign(v.turn, { heat: VISE.hotSeconds + 0.4 });
    const glow = drawn(g);
    expect(glow.length).toBeGreaterThan(plain);
    const back = 13 - VISE.roomDepth;
    const edge = Math.max(...boxes(glow).filter(({ top, height, left }) => near(top, slotTop(biteFor(), 4)) && height === 2 && left > back && left < back + 1.5).map(({ left, width }) => left + width));
    expect(edge).toBeGreaterThan(back + VISE.heatReach);
    expect(edge).toBeLessThan(back + 1);
  });

  it('is dark while the jaws open again, because nothing drills it then', () => {
    const bite = biteFor({ opened: 0 });
    const { g } = show({ kind: 'part', bite });
    const lit = show({ kind: 'hinge', left: 3, side: 0, bite, next: 9, last: null, heat: 0 });
    const glows = (it: Game): number => boxes(drawn(it)).filter(({ height, top }) => height === 2 && near(top, slotTop(bite, 4))).length;
    expect(glows(g)).toBeLessThan(glows(lit.g));
  });
});

describe('the red arrow', () => {
  it('points at the jaw that is there first, from the first light until it is there', () => {
    for (const first of SIDES) {
      const { g, v } = show({ kind: 'sign', left: 1.3, bite: biteFor({ first, meet: 20.5, way: 0, lag: first === 0 ? 5 : 3 }) });
      for (const jaw of v.jaws) jaw.out = VISE.rest;
      const what = v.jaws[first];
      expect(dangerAt(g)).toMatchObject({ what, y: g.rig.y });
      for (let t = 0; t < 8 && what.out < across(first, 20.5) - 0.5; t += DT) {
        const danger = dangerAt(g);
        expect(danger?.what, `after ${t.toFixed(1)} s`).toBe(what);
        expect(danger?.x).toBe(tipsOf(v, first));
        step(g, { ...NO_INPUT, up: g.rig.y > slotTop(biteFor(), 1) + 1 }, DT);
      }
      // In the gap, nothing can happen any more once they are shut.
      run(g, 1.5);
      expect([v.turn.kind, g.rig.hull, dangerAt(g)]).toEqual(['part', 1e6, null]);
    }
  });

  it('leaves a jaw that has bitten already, because one bite hurts once', () => {
    const { g, v } = show({ kind: 'close', bite: biteFor() });
    expect(dangerAt(g)).toMatchObject({ what: v.jaws[1] });
    Object.assign(v.turn, { bite: biteFor({ caught: true }) });
    expect(dangerAt(g)).toBeNull();
  });

  it('points at a tooth in a row beside the rig, but not at one that the rig cannot get to in time', () => {
    const { g, v } = show({ kind: 'spit' });
    const row = Math.floor(g.rig.y);
    v.shots.push({ side: 0, row: row + 1, x: 10, warn: 0.3 });
    expect(dangerAt(g)).toMatchObject({ what: v.shots[0], y: row + 1.5 });
    v.shots = [{ side: 0, row: row + 6, x: g.rig.x - 2, warn: 0 }];
    expect(dangerAt(g)).toBeNull();
    // One that has passed the rig is gone too.
    v.shots = [{ side: 0, row, x: g.rig.x + 2, warn: 0 }];
    expect(dangerAt(g)).toBeNull();
  });

  it('is there before every hit of a fight, points at what hits, and never turns back and forth', () => {
    const hits = { vise: 0, tooth: 0, hinge: 0 };
    for (const [seed, style] of [[1, STYLES.loop], [2, STYLES.still], [3, STYLES.loop]] as const) {
      const g = enterVise(seed, 4);
      let aim = dangerAt(g);
      let turned = -9;
      let [turns, seconds] = [0, 0];
      const seen = new Map<object, number>();
      simulate(g, style, 50, () => {
        g.rig.hull = 1e6;
        seconds += DT;
        const next = dangerAt(g, aim);
        if (next && aim && next.what !== aim.what) {
          // An arrow that comes back to what it left within a moment cannot be read.
          if (seen.has(next.what) && seconds - (seen.get(next.what) ?? 0) < 0.3) turns += 1;
          turned = seconds;
        }
        if (next) seen.set(next.what, seconds);
        aim = next;
        for (const e of g.events) {
          if (e.kind !== 'hurt' || (e.cause !== 'vise' && e.cause !== 'tooth' && e.cause !== 'hinge')) continue;
          hits[e.cause] += 1;
          expect(Math.max(...seen.values()), `${e.cause} at ${seconds.toFixed(1)}`).toBeGreaterThan(seconds - 0.1);
        }
      });
      expect(turns, `the last at ${turned}`).toBeLessThan(3);
    }
    expect(Math.min(hits.vise, hits.tooth, hits.hinge)).toBeGreaterThan(0);
  });
});

it('the whole height of the chamber belongs to the jaws, so no row beside the slots is safe', () => {
  expect(VISE.slots * VISE.slotRows).toBe(FLOOR - CEILING);
  expect(WORLD.chamberRows).toBe(FLOOR - CEILING);
});
