import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { bossHealth, bossPlatforms, dangerAt, drillsBoss, isHalfBeaten } from '../src/sim/boss';
import { askCut } from '../src/sim/cut';
import { step, useItem } from '../src/sim/game';
import { loadGame, serialize } from '../src/sim/save';
import { bossDamage, bossEchoes, maxFuel, maxHull, NO_INPUT, wreck, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import {
  across, biteOf, hurtJaw, isCrackLit, isHeld, isHot, isNewLight, isSliding, jawHealth, SIDES, slotTop, tipsOf, VISE, wholeSides, type Bite, type Side, type Turn, type Vise,
} from '../src/sim/vise';
import { setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { bossAt, DT, plainGame, run, until, viseOf } from './helpers';
import { enterVise, flyTo, simulate, STYLES } from './visePilot';

const kinds = (events: readonly GameEvent[]): readonly GameEvent['kind'][] => events.map(({ kind }) => kind);
const count = (events: readonly GameEvent[], kind: GameEvent['kind']): number => events.filter((e) => e.kind === kind).length;

/** The chamber is the same in every world, and it takes long to make one. So all of these games share it. */
const { world, rng: _, ...rest } = plainGame(1, bossAt('vise'));

/** A rig that hangs in the chamber while the jaws rest. It has all the hull and fuel that a test needs, and the shield that leaves every hit as the rules say. */
function meet(seed = 1, x = 20.5, y = CEILING + 7): { readonly g: Game; readonly v: Vise } {
  const g: Game = { ...structuredClone(rest), seed, world, rng: makeRng(seed) };
  Object.assign(g.rig, { x, y, hull: 1e6, fuel: 1e6, vx: 0, vy: 0, grounded: false });
  g.upgrades.cooling = 4;
  const v = viseOf(g);
  v.mode = 'fighting';
  v.turn = { kind: 'rest', left: 99 };
  return { g, v };
}

const biteFor = (over: Partial<Bite> = {}): Bite => ({
  // The jaw that comes first has the cracked tooth, unless a test says otherwise.
  first: 1, meet: 20, gap: 1, cracked: over.opened ?? over.first ?? 1, crack: 4, shows: 0, guard: null, lag: 4, way: 0, crank: 5, stop: 0, grind: null, caught: false, opened: null, ...over,
});
/** The jaws are on their way, as far as the bite says. */
function close(v: Vise, bite: Bite): void {
  v.turn = { kind: 'close', bite };
  for (const side of SIDES) v.jaws[side].out = VISE.rest + Math.max(0, bite.way - (side === bite.first ? 0 : bite.lag));
}
const middleOf = (bite: Bite, slot: number): number => slotTop(bite, slot) + VISE.slotRows / 2;

/** Runs the game while the rig holds a height, and maybe drives. Returns every event. */
function hold(g: Game, y: number, seconds: number, input: Partial<Controls> = {}, until = (): boolean => false): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < seconds && !until(); t += DT) {
    step(g, { ...NO_INPUT, ...input, up: g.rig.y + g.rig.vy * (g.rig.vy > 0 ? 0.3 : 0.1) > y }, DT);
    events.push(...g.events.splice(0));
  }
  return events;
}

/** The rig has just broken into this jaw, and stands at its hinge. */
function atHinge(side: Side = 0, over: Partial<Extract<Turn, { kind: 'hinge' }>> = {}, bite = biteFor({ way: 12, opened: side })): { readonly g: Game; readonly v: Vise } {
  const { g, v } = meet();
  v.jaws[0].out = 13;
  v.jaws[1].out = 13;
  v.turn = { kind: 'hinge', left: VISE.hingeSeconds, side, bite, next: 99, last: null, heat: 0, ...over };
  const x = across(side, 13 - VISE.roomDepth + RIG.halfWidth + 0.02);
  Object.assign(g.rig, { x, y: slotTop(bite, bite.crack) + VISE.slotRows - RIG.halfHeight, facing: side === 0 ? -1 : 1 });
  step(g, NO_INPUT, DT);
  return { g, v };
}
const toward = (side: Side): Partial<Controls> => (side === 0 ? { left: true } : { right: true });

function load(text: string): Game {
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`the save is ${loaded.kind}`);
  return loaded.game;
}

describe('the Vise wakes up', () => {
  it('when the rig comes in, and lies still for as long as the driver reads', () => {
    const g = plainGame(1, bossAt('vise'));
    const v = viseOf(g);
    expect([v.mode, v.turn]).toEqual(['asleep', { kind: 'wake', left: VISE.wakeSeconds }]);
    Object.assign(g.rig, { x: 20.5, y: CEILING + 5, hull: 1e6, fuel: 1e6 });
    const events = run(g, VISE.wakeSeconds - 0.1);
    expect(kinds(events)).toContain('radio');
    expect(kinds(events)).not.toContain('bossWindup');
    expect(v.mode).toBe('fighting');
    expect(dangerAt(g)).toBeNull();
    // The first round is the same for everybody: teeth, and then a bite.
    const first = run(g, 1).find((e) => e.kind === 'bossWindup');
    expect(first).toEqual({ kind: 'bossWindup', attack: 'spit' });
    until(g, () => v.turn.kind === 'sign');
  });

  it('takes a moment only when the driver has met it before in this run, also after a reload', () => {
    const met = plainGame(1, bossAt('vise'));
    Object.assign(met.rig, { x: 20.5, y: CEILING + 5, hull: 1e6, fuel: 1e6 });
    run(met, 1);
    Object.assign(met.rig, { y: CEILING - 30 });
    run(met, DT);
    expect(viseOf(met).mode).toBe('asleep');
    for (const g of [load(serialize(met)), met]) {
      Object.assign(g.rig, { x: 20.5, y: CEILING + 5, vx: 0, vy: 0 });
      run(g, DT);
      expect(viseOf(g).mode).toBe('fighting');
      expect(until(g, () => viseOf(g).turn.kind !== 'wake')).toBeCloseTo(VISE.againSeconds, 1);
    }
  });
});

describe('a bite', () => {
  it('shows its light long enough before a jaw moves', () => {
    const { g, v } = meet();
    v.turn = { kind: 'rest', left: 0 };
    v.plan = ['bite'];
    step(g, NO_INPUT, DT);
    expect(v.turn.kind).toBe('sign');
    const seconds = until(g, () => v.turn.kind !== 'sign');
    expect(seconds).toBeGreaterThanOrEqual(0.99);
    expect(v.jaws.map(({ out }) => out)).toEqual([VISE.rest, VISE.rest]);
  });

  it('meets where the rig was when the light came on, but never close to a wall', () => {
    for (const [x, meets] of [[20.5, 20.5], [16, 16], [3, VISE.leastWay], [38, WORLD.width - VISE.leastWay]] as const) {
      const { g, v } = meet(3, x);
      Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'] });
      step(g, NO_INPUT, DT);
      expect(biteOf(v)?.meet).toBeCloseTo(meets, 1);
      g.rig.x = 12;
      until(g, () => v.turn.kind === 'shut');
      expect(tipsOf(v, 0)).toBeCloseTo(meets, 1);
      expect(tipsOf(v, 1)).toBeCloseTo(meets, 1);
    }
  });

  it('brings the first jaw there before the other one', () => {
    for (const first of SIDES) {
      const { g, v } = meet();
      const bite = biteFor({ first });
      close(v, bite);
      g.rig.y = middleOf(bite, bite.gap);
      hold(g, middleOf(bite, bite.gap), 20, {}, () => v.jaws[first].out >= 20);
      const [ahead, behind] = [v.jaws[first].out, v.jaws[first === 0 ? 1 : 0].out];
      expect(Math.abs(ahead - behind - VISE.apart)).toBeLessThan(0.2);
    }
  });

  it('closes crank by crank, and stops after each', () => {
    const { g, v } = meet();
    const bite = biteFor({ crank: VISE.crankTiles[0] });
    close(v, bite);
    const y = middleOf(bite, bite.gap);
    g.rig.y = y;
    const lengths: number[] = [];
    const stops: number[] = [];
    let [from, still] = [bite.way, 0];
    while (v.turn.kind === 'close') {
      const before = bite.way;
      hold(g, y, DT / 2);
      if (bite.way > before) { if (still > 0) { stops.push(still); lengths.push(before - from); from = before; } still = 0; } else still += DT;
    }
    expect(lengths.length).toBeGreaterThan(2);
    for (const length of lengths) { expect(length).toBeGreaterThan(VISE.crankTiles[0] - 0.2); expect(length).toBeLessThan(VISE.crankTiles[1] + 0.2); }
    for (const seconds of stops) { expect(seconds).toBeGreaterThan(VISE.crankStop[0] - 0.05); expect(seconds).toBeLessThan(VISE.crankStop[1] + 0.05); }
  });

  it('does nothing to a rig in the gap, and opens again', () => {
    for (const x of [14, 20, 26]) {
      const { g, v } = meet(1, x);
      const bite = biteFor();
      close(v, bite);
      g.rig.y = middleOf(bite, bite.gap);
      const events = hold(g, g.rig.y, 12, {}, () => v.turn.kind === 'part');
      expect(kinds(events)).toContain('jawsShut');
      expect(count(events, 'hurt')).toBe(0);
      expect(g.rig.y).toBeGreaterThan(slotTop(bite, bite.gap));
      expect(g.rig.y).toBeLessThan(slotTop(bite, bite.gap) + VISE.slotRows);
      hold(g, g.rig.y, 5, {}, () => v.turn.kind === 'rest');
      expect(v.jaws.map(({ out }) => out)).toEqual([VISE.rest, VISE.rest]);
    }
  });

  it('hits any other rig once, and throws it into the gap', () => {
    for (const row of [0.5, 4.5, 6, 9, 13.6]) {
      const { g, v } = meet(1, 17, CEILING + row);
      const bite = biteFor({ gap: 3, crack: 0 });
      close(v, bite);
      const events = row > 13 ? run(g, 6) : hold(g, g.rig.y, 6);
      expect(count(events, 'bitten'), `row ${row}`).toBe(1);
      // Without the engine, the rig falls out of the gap once the jaws open.
      expect(events.filter((e) => e.kind === 'hurt' && e.cause !== 'fall')).toEqual([{ kind: 'hurt', amount: VISE.biteDamage, cause: 'vise' }]);
    }
    const { g, v } = meet(1, 17, CEILING + 12);
    const bite = biteFor({ gap: 2 });
    close(v, bite);
    until(g, () => bite.caught, { up: true });
    run(g, 0.45);
    expect(g.rig.y).toBeGreaterThan(slotTop(bite, 2));
    expect(g.rig.y).toBeLessThan(slotTop(bite, 2) + VISE.slotRows);
  });

  it('does not count while the last hit still protects the rig', () => {
    for (const mercy of [0, 0.9]) {
      const { g, v } = meet(1, 20.5, FLOOR - RIG.halfHeight);
      const bite = biteFor({ way: 17, lag: 0 });
      close(v, bite);
      Object.assign(g.rig, { mercy });
      const events = hold(g, FLOOR, 0.5, {}, () => bite.caught);
      expect(bite.caught).toBe(true);
      expect([count(events, 'bitten'), g.rig.hull < 1e6], `${mercy} s`).toEqual(mercy > 0 ? [0, false] : [1, true]);
    }
  });

  it('reaches a rig at every place of the chamber', () => {
    for (const x of [0.4, 5, 12, 19.9, 20.1, 28, 35, 39.6]) {
      const { g, v } = meet(1, x, FLOOR - RIG.halfHeight);
      close(v, biteFor());
      expect(count(run(g, 6), 'bitten'), `column ${x}`).toBe(1);
    }
  });

  it('bites a rig that stands between the teeth at the wall only once that jaw sets off', () => {
    for (const first of SIDES) {
      const second = first === 0 ? 1 : 0;
      for (const side of SIDES) {
        const { g, v } = meet(1, across(side, RIG.halfWidth));
        const bite = biteFor({ first, crank: 30, lag: 6 });
        close(v, bite);
        const events = hold(g, g.rig.y, 5, side === 0 ? { left: true } : { right: true }, () => g.rig.hull < 1e6);
        expect(count(events, 'bitten')).toBe(1);
        // The second jaw waits until the first one is so many tiles ahead.
        expect(bite.way > 5.9, `jaw ${side}, ${first} is first`).toBe(side === second);
      }
    }
  });

  it('goes by under a rig that hangs in its shaft', () => {
    for (const y of [CEILING - 0.4, CEILING + 0.1]) {
      const { g, v } = meet(1, 17.5, y);
      // This one digs, so it needs a world of its own.
      Object.assign(g, { world: plainGame(1, bossAt('vise')).world });
      for (let row = CEILING - 6; row < CEILING; row++) setCell(g.world, 17, row, CELL.empty);
      const bite = biteFor();
      close(v, bite);
      const events = hold(g, y, 20, {}, () => v.turn.kind === 'shut');
      expect(count(events, 'hurt')).toBe(0);
      // It stands on the jaw, and does not fall into it.
      run(g, 0.3);
      expect(g.rig.y).toBeCloseTo(CEILING - RIG.halfHeight, 3);
      expect(drillsBoss(g)).toBeNull();
    }
  });
});

describe('the light', () => {
  /** Lets the Vise show the light many times, for a rig at different heights. */
  function lights(prepare: (g: Game, v: Vise, i: number) => void = () => {}): readonly { readonly g: Game; readonly v: Vise; readonly bite: Bite; readonly y: number }[] {
    return Array.from({ length: 150 }, (_, i) => {
      const y = CEILING + 0.5 + ((i * 37) % 130) / 10;
      const { g, v } = meet(i + 1, 4 + ((i * 7) % 32), y);
      Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'] });
      prepare(g, v, i);
      step(g, { ...NO_INPUT, up: true }, DT);
      const bite = biteOf(v);
      if (!bite) throw new Error('no bite');
      return { g, v, bite, y };
    });
  }

  it('shows a gap and a crack in two different rows that change', () => {
    const all = lights();
    for (const { bite } of all) expect(bite.gap).not.toBe(bite.crack);
    expect(new Set(all.map(({ bite }) => bite.gap)).size).toBe(VISE.slots);
    expect(new Set(all.map(({ bite }) => bite.crack)).size).toBe(VISE.slots);
  });

  it('is never further away than the smallest screen shows, and the driver has to move', () => {
    let moves = 0;
    for (const { bite, y } of lights()) {
      for (const slot of [bite.gap, bite.crack]) expect(Math.abs(middleOf(bite, slot) - y)).toBeLessThanOrEqual(VISE.farthest + 0.1);
      if (y < slotTop(bite, bite.gap) || y > slotTop(bite, bite.gap) + VISE.slotRows) moves++;
    }
    // At the edges of the chamber a slow rig may have no other place in reach.
    expect(moves).toBeGreaterThan(140);
  });

  it('leaves the time to get to the gap, also for a loaded rig beside a jaw', () => {
    const all = lights((g) => {
      g.cargo[0] = 1_000;
      g.upgrades.engine = 3;
      if (g.seed % 3 > 0) g.rig.x = g.seed % 3 === 1 ? 2.5 : WORLD.width - 2.5;
    });
    for (const { g, v, bite, y } of all) {
      // The driver needs a moment to see it.
      hold(g, y, 0.35);
      const events = hold(g, middleOf(bite, bite.gap), 20, {}, () => v.turn.kind === 'shut' || v.turn.kind === 'part');
      expect(count(events, 'bitten'), `seed ${g.seed}`).toBe(0);
    }
  });

  it('is close by when Short cut is not ready, but in another row, also for a rig on the floor or under the ceiling', () => {
    for (const { bite, y } of lights((g) => { g.cut.wait = 6; })) expect(Math.abs(middleOf(bite, bite.gap) - y)).toBeLessThanOrEqual(VISE.near + 0.1);
    for (const y of [CEILING + RIG.halfHeight, FLOOR - RIG.halfHeight]) {
      for (const { bite } of lights((g) => { g.cut.wait = 6; Object.assign(g.rig, { y, vy: 0 }); })) {
        const top = slotTop(bite, bite.gap);
        expect(y < top || y > top + VISE.slotRows, `gap ${bite.gap}, row ${y - CEILING}`).toBe(true);
      }
    }
  });
});

describe('a driver who waits in the orange row', () => {
  /** The bites of a fresh Vise, after the first one or with it. */
  function bites(isFirst: boolean, isHalfBroken = false, x: number | null = null): readonly { readonly g: Game; readonly v: Vise; readonly bite: Bite; readonly sign: number }[] {
    return Array.from({ length: 200 }, (_, i) => {
      const { g, v } = meet(i + 1, x ?? 14 + (i % 13));
      Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'], led: { side: 0, times: isFirst ? 0 : 1 } });
      if (isHalfBroken) v.jaws[1].hp = 390;
      step(g, NO_INPUT, DT);
      const bite = biteOf(v);
      if (!bite || v.turn.kind !== 'sign') throw new Error('no bite');
      return { g, v, bite, sign: v.turn.left };
    });
  }
  const isDark = ({ shows }: Bite): boolean => shows > WORLD.width * 1.5;
  const isLate = (bite: Bite): boolean => bite.shows > 0 && !isDark(bite);
  const share = (all: readonly { readonly bite: Bite }[], isSo: (bite: Bite) => boolean): number => all.filter(({ bite }) => isSo(bite)).length / all.length;

  it('gets no trick in the first bite, and the jaw with the crack comes first', () => {
    for (const { bite } of bites(true)) expect(bite).toMatchObject({ cracked: bite.first, shows: 0, guard: null, grind: null });
  });

  it('cannot count on the jaw, the light, the row, or the clock after that', () => {
    const all = bites(false);
    // The rig is in the middle here, so the jaw that sets off second is also there second.
    const isSecond = share(all, ({ first, cracked }) => first !== cracked);
    expect(isSecond).toBeGreaterThan(0.7);
    expect(isSecond).toBeLessThan(0.92);
    // Away from the middle, the closer jaw is there first, whichever one sets off first.
    for (const [x, closer] of [[7, 0], [WORLD.width - 7, 1]] as const) {
      const far = share(bites(false, false, x), ({ cracked }) => cracked !== closer);
      expect(far, `column ${x}`).toBeGreaterThan(0.7);
      expect(far, `column ${x}`).toBeLessThan(0.92);
    }
    // The orange light is late in most bites, there from the start in some, and never comes in others.
    expect(share(all, isLate)).toBeGreaterThan(0.5);
    expect(share(all, ({ shows }) => shows === 0)).toBeGreaterThan(0.03);
    expect(share(all, isDark)).toBeGreaterThan(0.1);
    const guarded = share(all, ({ guard }) => guard !== null);
    expect(guarded).toBeGreaterThan(0.8);
    expect(guarded).toBeLessThan(0.98);
    const signs = all.map(({ sign }) => sign);
    expect(Math.min(...signs)).toBeGreaterThanOrEqual(VISE.minSign - DT);
    expect(Math.max(...signs) - Math.min(...signs)).toBeGreaterThan(0.4);
    // Once a jaw is hurt, the teeth slide in most bites, also when the light is late.
    const worn = bites(false, true);
    expect(share(worn, ({ grind }) => grind !== null)).toBeGreaterThan(0.6);
    expect(share(worn, (bite) => bite.grind !== null && isLate(bite))).toBeGreaterThan(0.3);
  });

  it('sees a late light when the tooth is still a few tiles away, in a row beside the gap', () => {
    let seen = 0;
    for (const { g, v, bite } of bites(false)) {
      if (!isLate(bite)) continue;
      expect(Math.abs(bite.crack - bite.gap)).toBeLessThanOrEqual(VISE.lateSlots);
      hold(g, middleOf(bite, bite.gap), 20, {}, () => v.turn.kind === 'close' && bite.way >= bite.shows);
      const left = Math.abs(tipsOf(v, bite.cracked) - bite.meet);
      expect(left).toBeGreaterThan(VISE.lateTiles[0] - 0.6);
      expect(left).toBeLessThan(VISE.lateTiles[1] + 0.6);
      if (++seen >= 12) break;
    }
    expect(seen).toBe(12);
  });

  /** Bites with a late light, from the moment when it comes on. Until then, the driver hangs in the gap. */
  function lateLights({ round = 0, isWorn = false, isLast = false, isFull = false, fromWall = 0 }, wanted = 40): readonly { readonly g: Game; readonly v: Vise; readonly bite: Bite; readonly events: readonly GameEvent[] }[] {
    const found = [];
    for (let seed = 1; found.length < wanted && seed < 400; seed++) {
      const { g, v } = meet(seed, 14 + (seed % 13));
      Object.assign(g, { bossNumber: bossAt('vise', round) });
      if (isFull) g.cargo[0] = 1_000;
      for (const jaw of v.jaws) jaw.hp = jawHealth(g.bossNumber) * (isWorn ? 0.6 : 1);
      if (isLast) v.jaws[seed % 2 === 0 ? 0 : 1].hp = 0;
      // From the wall of the last jaw, or of each of the two.
      if (fromWall > 0) g.rig.x = across(isLast ? (seed % 2 === 0 ? 1 : 0) : ((seed % 2) as Side), fromWall);
      Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'], led: { side: 0, times: 1 } });
      step(g, NO_INPUT, DT);
      const bite = biteOf(v);
      if (!bite || !isLate(bite) || (isWorn && !bite.grind)) continue;
      bite.guard = null;
      let last: readonly GameEvent[] = [];
      while (!isCrackLit(bite) && v.turn.kind !== 'part') last = follow(g, bite, 'gap', DT);
      if (isCrackLit(bite)) found.push({ g, v, bite, events: last });
    }
    expect(found).toHaveLength(wanted);
    return found;
  }
  /** Flies to one of the two lights and stays there, also if it slides. On the way to the orange one of two jaws, they drive to where its arrows run, as the other jaw may be close, until that tooth is close itself. */
  function follow(g: Game, bite: Bite, light: 'gap' | 'crack', seconds: number, until = (): boolean => false): readonly GameEvent[] {
    const events: GameEvent[] = [];
    const v = viseOf(g);
    const isAside = (): boolean => light === 'crack' && wholeSides(v).length === 2 && across(bite.cracked, g.rig.x) - v.jaws[bite.cracked].out > 6;
    for (let t = 0; t < seconds - DT / 2 && !until(); t += DT) {
      step(g, { ...NO_INPUT, ...flyTo(g, middleOf(bite, bite[light]), true), ...(isAside() ? toward(bite.cracked) : {}) }, DT);
      events.push(...g.events.splice(0));
    }
    return events;
  }
  /** How many of them get to the orange row before its tooth is there, if they need so long to see the light and to pick a way. */
  const inTime = (all: ReturnType<typeof lateLights>, seconds: number): number => all.filter(({ g, v, bite }) => {
    const isThere = (): boolean => across(bite.cracked, g.rig.x) - RIG.halfWidth <= v.jaws[bite.cracked].out || v.turn.kind !== 'close';
    const isIn = (): boolean => Math.abs(g.rig.y - middleOf(bite, bite.crack)) <= VISE.slotRows / 2 - RIG.halfHeight;
    follow(g, bite, 'gap', seconds, isThere);
    follow(g, bite, 'crack', 9, () => isThere() || isIn());
    return isIn() && !isThere();
  }).length / all.length;

  it.each([
    ['of both jaws', {}], ['with teeth that slide', { isWorn: true }], ['of the last jaw', { isLast: true }],
    ['at strength 4', { round: 3 }], ['of the last jaw at strength 4', { round: 3, isLast: true }], ['with a full bay', { isFull: true }],
    ['close to a wall', { fromWall: 5 }], ['of the last jaw, 10 tiles from its wall', { isLast: true, fromWall: 10 }], ['of the last jaw, 5 tiles from its wall', { isLast: true, fromWall: 5 }],
  ] as const)('gets to a late light in a bite %s, also if it takes them a second to see it and to pick a way', (_, kind) => {
    // The jaws stop for another time in each bite, so a few come sooner. The lowest share is 90% now, with a full bay.
    expect(inTime(lateLights(kind), 1)).toBeGreaterThanOrEqual(0.85);
  });

  it('sees it with the same way left to the teeth of the last jaw, also close to its wall', () => {
    const [least, most] = VISE.lateTiles;
    for (const fromWall of [10, 13, 20]) {
      for (const { g, v, bite } of lateLights({ isLast: true, fromWall }, 12)) {
        const left = across(bite.first, g.rig.x) - v.jaws[bite.first].out;
        expect(left, `${fromWall} tiles from its wall`).toBeGreaterThan(least - 0.3);
        expect(left, `${fromWall} tiles from its wall`).toBeLessThan(most + 0.3);
      }
    }
  });

  it('comes too late for that light after two and a half seconds', () => {
    expect(inTime(lateLights({}), 2.5)).toBeLessThan(0.2);
  });

  it('sees and hears a late light come on, and the jaws wait then, and no row of a new tooth shows', () => {
    for (const { g, v, bite, events } of lateLights({}, 12)) {
      const at = { x: tipsOf(v, bite.cracked), y: middleOf(bite, bite.crack) };
      expect(events).toContainEqual({ kind: 'toothCracked', ...at });
      expect(isNewLight(bite)).toBe(true);
      const outs = v.jaws.map(({ out }) => out);
      bite.guard = 0;
      let waited = 0;
      while (isNewLight(bite)) {
        expect([v.jaws.map(({ out }) => out), v.shots]).toEqual([outs, []]);
        follow(g, bite, 'gap', DT);
        waited += DT;
      }
      expect(waited).toBeGreaterThan(VISE.lateStop - 2 * DT);
      // After that, both go on.
      follow(g, bite, 'gap', 2 * DT);
      expect(v.shots).toHaveLength(1);
      follow(g, bite, 'gap', 0.2);
      expect(v.jaws.map(({ out }) => out)).not.toEqual(outs);
    }
  });

  it('sees a late light come on only once, also if the jaws would stop again right after it', () => {
    // They still go as far as they would have if that is further.
    for (const [crank, least] of [[0.35, 0.5], [5, 4.7]] as const) {
      const { g, v } = meet();
      const bite = biteFor({ first: 0, gap: 3, way: 9.9, shows: 10, crank });
      close(v, bite);
      let times = 0;
      for (let wasNew = false, t = 0; t < 3 && v.turn.kind === 'close'; t += DT) {
        follow(g, bite, 'gap', DT);
        if (isNewLight(bite) && !wasNew) { times++; expect(bite.crank).toBeGreaterThan(least); }
        wasNew = isNewLight(bite);
      }
      expect(times).toBe(1);
    }
  });

  it('has the time for a light that comes on right where the teeth will slide, before they do that', () => {
    const { g, v } = meet();
    const bite = biteFor({ first: 0, gap: 3, way: 9.9, shows: 10, crank: 5, grind: { at: 10, by: 1, left: VISE.grindSeconds } });
    close(v, bite);
    follow(g, bite, 'gap', 0.1);
    expect([isNewLight(bite), isSliding(bite)]).toEqual([true, false]);
    const wait = bite.stop;
    follow(g, bite, 'gap', wait - 0.05);
    expect(isSliding(bite)).toBe(false);
    follow(g, bite, 'gap', 0.1);
    expect(isSliding(bite)).toBe(true);
  });

  it('sees the light of the last jaw once they are in the white one, but not with its teeth right at the rig', () => {
    for (const [far, isLit] of [[3, true], [0.6, false]] as const) {
      const { g, v } = meet();
      v.jaws[1].hp = 0;
      const bite = biteFor({ first: 0, gap: 3, meet: g.rig.x, way: g.rig.x - RIG.halfWidth - far - VISE.rest, shows: 0.1, crank: 5 });
      bite.shows = bite.way + 0.01;
      close(v, bite);
      g.rig.y = middleOf(bite, bite.gap);
      const events = follow(g, bite, 'gap', 1);
      expect([isCrackLit(bite), count(events, 'toothCracked')], `${far} tiles`).toEqual([isLit, isLit ? 1 : 0]);
    }
  });

  it('sees no light of the last jaw in a bite if they are not in the white one before its teeth are close', () => {
    for (const [far, isLit] of [[9, true], [7.5, true], [6.5, false], [3, false]] as const) {
      const { g, v } = meet();
      v.jaws[1].hp = 0;
      const bite = biteFor({ first: 0, gap: 3, meet: g.rig.x, way: 1, crank: 99 });
      bite.shows = g.rig.x - RIG.halfWidth - VISE.rest - 10;
      close(v, bite);
      const isClose = (): boolean => g.rig.x - RIG.halfWidth - v.jaws[0].out <= far;
      const outside = middleOf(bite, bite.gap) + VISE.slotRows;
      g.rig.y = outside;
      hold(g, outside, 5, {}, isClose);
      expect([isClose(), isCrackLit(bite)]).toEqual([true, false]);
      g.rig.y = middleOf(bite, bite.gap);
      const events = follow(g, bite, 'gap', 5, () => v.turn.kind === 'part');
      expect(count(events, 'toothCracked'), `${far} tiles`).toBe(isLit ? 1 : 0);
      // The white light keeps them safe all the same.
      expect(events.filter((e) => e.kind === 'hurt')).toEqual([]);
    }
  });

  it('still gets that light close to the wall of the last jaw, where its teeth are close from the start', () => {
    const { g, v } = meet(1, 7.5);
    v.jaws[1].hp = 0;
    const bite = biteFor({ first: 0, gap: 3, meet: VISE.leastWay, way: 0.1, crank: 0.5 });
    bite.shows = VISE.leastWay - VISE.rest - 10;
    close(v, bite);
    // It is just outside of the white light when the jaw comes.
    g.rig.y = middleOf(bite, bite.gap) + VISE.slotRows / 2 + 0.1;
    hold(g, g.rig.y, 0.05);
    expect(isCrackLit(bite)).toBe(false);
    expect(count(follow(g, bite, 'gap', 5, () => v.turn.kind === 'part'), 'toothCracked')).toBe(1);
  });

  it('hears nothing like that if the light is there from the start, or if it never comes', () => {
    for (const isWanted of [({ shows }: Bite) => shows === 0, isDark]) {
      const { g, v, bite } = bites(false).find((one) => isWanted(one.bite)) ?? expect.fail('no such bite');
      expect(count(follow(g, bite, 'gap', 20, () => v.turn.kind === 'part'), 'toothCracked')).toBe(0);
      expect(v.turn.kind).toBe('part');
    }
  });

  it('gets a tooth through their half of it, as in the gap, and is safe in the other half', () => {
    for (const light of ['gap', 'crack'] as const) {
      for (const half of [0, 1]) {
        for (const stays of [true, false]) {
          const { g, v } = meet();
          const bite = biteFor({ first: 0, way: 8, guard: 8.1, crank: 9 });
          close(v, bite);
          const top = slotTop(bite, bite[light]);
          const inHalf = (which: number): number => top + 0.38 + which * 1.24;
          g.rig.y = inHalf(half);
          const events = hold(g, inHalf(half), 0.1);
          expect(events).toContainEqual({ kind: 'bossWindup', attack: 'spit' });
          expect(v.shots).toMatchObject([{ side: 0, row: top + half }]);
          // The jaw waits here, so this is only about the tooth.
          bite.stop = 9;
          const hurts = hold(g, inHalf(stays ? half : 1 - half), 2.5).filter((e) => e.kind === 'hurt');
          expect(hurts.map((e) => e.kind === 'hurt' && e.cause), `${light}, half ${half}, stays ${stays}`).toEqual(stays ? ['tooth'] : []);
        }
      }
    }
  });

  it('finds the near half of it open while they are still on their way', () => {
    for (const [from, half] of [[-1.5, 1], [3.5, 0]] as const) {
      for (let seed = 1; seed <= 8; seed++) {
        const { g, v } = meet(seed);
        const bite = biteFor({ first: 0, gap: 3, crack: 0, way: 1, guard: 1.1, crank: 9 });
        close(v, bite);
        const top = slotTop(bite, bite.gap);
        g.rig.y = top + from;
        hold(g, top + from, 0.1);
        expect(v.shots.map(({ row }) => row - top), `from ${from}`).toEqual([half]);
      }
    }
  });

  it('sees no orange light at all in about one of six bites, also after a hinge, but never in two in a row', () => {
    const dark = bites(false).find(({ bite }) => isDark(bite) && bite.grind === null);
    if (!dark) throw new Error('every bite had a light');
    const { g, v, bite } = dark;
    hold(g, middleOf(bite, bite.gap), 20, {}, () => { expect(isCrackLit(bite)).toBe(false); return v.turn.kind === 'part'; });
    expect(v.turn.kind).toBe('part');
    for (const move of ['bite', 'again'] as const) {
      const one = meet(7);
      const row = Array.from({ length: 400 }, () => {
        Object.assign(one.v, { turn: { kind: 'rest', left: 0 }, plan: [move], led: { side: 0, times: 1 } });
        step(one.g, NO_INPUT, DT);
        const next = biteOf(one.v);
        if (!next) throw new Error('no bite');
        return isDark(next);
      });
      expect(row.filter((isSo, i) => isSo && row[i + 1])).toEqual([]);
      const often = row.filter(Boolean).length / row.length;
      expect(often, move).toBeGreaterThan(0.11);
      expect(often, move).toBeLessThan(0.23);
    }
  });

  it('often gets a second tooth, through the half where they are by then', () => {
    const rows: number[][] = [];
    for (let seed = 1; seed <= 20; seed++) {
      const { g, v } = meet(seed);
      const bite = biteFor({ first: 0, way: 1, guard: 1.1 });
      close(v, bite);
      const top = slotTop(bite, bite.gap);
      g.rig.y = top + 0.4;
      const seen: number[] = [];
      let last: object | undefined;
      // They get out of the way of the first one, into the other half.
      hold(g, top + 1.6, 6, {}, () => {
        const shot = v.shots.at(-1);
        // One at a time, so there is always a safe half.
        expect(v.shots.length).toBeLessThan(2);
        if (shot && shot !== last) { last = shot; seen.push(shot.row - top); }
        return v.turn.kind !== 'close';
      });
      rows.push(seen);
    }
    expect(rows.every(([first]) => first === 0)).toBe(true);
    const twice = rows.filter(({ length }) => length > 1);
    expect(twice.length).toBeGreaterThan(14);
    for (const [, second] of twice) expect(second).toBe(1);
  });

  it('has the jaws come on without a stop once the teeth have slid', () => {
    const { g, v } = meet();
    const bite = biteFor({ first: 0, way: 5, crank: 1.5, grind: { at: 6, by: 1, left: VISE.grindSeconds } });
    close(v, bite);
    hold(g, middleOf(bite, bite.gap), 3, {}, () => bite.grind === null);
    const from = bite.way;
    hold(g, g.rig.y, 1, {}, () => bite.stop > 0 || v.turn.kind !== 'close');
    expect(bite.way - from).toBeGreaterThan(4.5);
  });

  it('gets no such tooth right before the teeth slide, and the teeth wait for one that flies', () => {
    for (const at of [9, 8.1 + VISE.guardFree + 1]) {
      const { g, v } = meet();
      const bite = biteFor({ first: 0, way: 8, guard: 8.1, crank: 20, grind: { at, by: 1, left: VISE.grindSeconds } });
      close(v, bite);
      const top = slotTop(bite, bite.gap);
      g.rig.y = top + 0.5;
      let teeth = 0;
      hold(g, top + 1.6, 6, {}, () => {
        teeth = Math.max(teeth, v.shots.length);
        if (isSliding(bite)) expect(v.shots).toEqual([]);
        return bite.grind === null;
      });
      expect([bite.grind, teeth]).toEqual([null, at === 9 ? 0 : 1]);
    }
  });
});

describe('Short cut', () => {
  it('breaks the cracked tooth of a jaw that is close, from both sides', () => {
    for (const side of SIDES) {
      const { g, v } = meet();
      const bite = biteFor({ first: side, way: 13 - VISE.rest, stop: 1 });
      close(v, bite);
      Object.assign(g.rig, { x: across(side, 16.5), y: middleOf(bite, bite.crack), facing: side === 0 ? -1 : 1 });
      askCut(g);
      const events = run(g, 0.5, toward(side));
      expect(kinds(events)).toContain('toothBroke');
      expect(count(events, 'hurt')).toBe(0);
      expect(v.turn).toMatchObject({ kind: 'hinge', side });
      // It stands at the hinge.
      expect(across(side, g.rig.x) - RIG.halfWidth).toBeCloseTo(13 - VISE.roomDepth, 1);
      const outs = v.jaws.map(({ out }) => out);
      Object.assign(v.turn, { next: 99 }); // This is not about its answer.
      run(g, 1);
      expect(v.jaws.map(({ out }) => out)).toEqual(outs);
    }
  });

  it('also breaks it when the jaw comes at the rig in the middle of the charge', () => {
    let broke = 0;
    for (let i = 0; i < 40; i++) {
      const { g, v } = meet();
      const bite = biteFor({ first: 0, way: 11 - VISE.rest, crank: 6 });
      close(v, bite);
      Object.assign(g.rig, { x: 12.2 + i * 0.1, y: middleOf(bite, bite.crack) - 0.6 + (i % 5) * 0.3, facing: -1 });
      askCut(g);
      const events = run(g, 0.4, { left: true });
      expect(count(events, 'bitten')).toBe(0);
      broke += count(events, 'toothBroke');
    }
    expect(broke).toBe(40);
  });

  it('gets the rig bitten at every other tooth, also while the jaws stand still', () => {
    const { g, v } = meet();
    const bite = biteFor({ first: 0, way: 13 - VISE.rest, stop: 1 });
    close(v, bite);
    Object.assign(g.rig, { x: 16.5, y: middleOf(bite, 6), facing: -1 });
    askCut(g);
    const events = run(g, 0.4, { left: true });
    expect(events.find((e) => e.kind === 'cutStopped')).toMatchObject({ why: expect.stringMatching(/teeth hold.*orange/) });
    expect(g.rig.x).toBeGreaterThan(13 + RIG.halfWidth - 0.02);
    expect([count(events, 'toothBroke'), count(events, 'bitten')]).toEqual([0, 1]);
    // The teeth throw it into the gap, and this bite is over for it.
    expect(count(run(g, 3), 'hurt')).toBe(0);

    // Without a charge, teeth that stand still are only a wall.
    const slow = meet();
    const same = biteFor({ first: 0, way: 13 - VISE.rest, stop: 9 });
    close(slow.v, same);
    Object.assign(slow.g.rig, { x: 13.6, y: middleOf(same, 6) });
    expect(count(hold(slow.g, slow.g.rig.y, 1, { left: true }), 'hurt')).toBe(0);
  });


  it('goes past the teeth while they stand back in the wall', () => {
    for (const kind of ['rest', 'sign'] as const) {
      const { g, v } = meet(1, 4.5);
      const bite = biteFor();
      v.turn = kind === 'rest' ? { kind, left: 9 } : { kind, left: 9, bite };
      Object.assign(g.rig, { y: middleOf(bite, bite.crack), facing: -1 });
      askCut(g);
      const events = run(g, 0.5, { left: true });
      expect(kinds(events)).toContain('cut');
      expect(kinds(events)).not.toContain('toothBroke');
      expect(g.rig.x).toBeLessThan(1);
    }
  });

  /** A charge at the jaw that stands at 13 tiles, in the row of the crack. */
  function charge(side: Side, over: Partial<Bite>): readonly GameEvent[] {
    const { g, v } = meet();
    const bite = biteFor({ first: side, way: 13 - VISE.rest, stop: 1, ...over });
    close(v, bite);
    Object.assign(g.rig, { x: across(side, 16.5), y: middleOf(bite, bite.crack), facing: side === 0 ? -1 : 1 });
    askCut(g);
    return run(g, 0.5, toward(side));
  }

  it('breaks no tooth of the other jaw, which has no crack', () => {
    for (const side of SIDES) {
      expect(kinds(charge(side, { cracked: side }))).toContain('toothBroke');
      const events = charge(side, { cracked: side === 0 ? 1 : 0 });
      expect(kinds(events)).not.toContain('toothBroke');
      expect(events.find((e) => e.kind === 'cutStopped')).toMatchObject({ why: expect.stringMatching(/teeth hold/) });
    }
  });

  it('breaks the cracked tooth only once its light is on', () => {
    expect(kinds(charge(0, { shows: 13 - VISE.rest + 0.1 }))).not.toContain('toothBroke');
    expect(kinds(charge(0, { shows: 13 - VISE.rest - 0.1 }))).toContain('toothBroke');
  });

  it('gets to the hinge or ends, also while the teeth slide', () => {
    for (const row of ['crack', 'gap'] as const) {
      for (const by of [-1, 1] as const) {
        for (let left = 0.05; left < VISE.grindSeconds; left += 0.1) {
          for (const y of [0.4, 1, 1.6]) {
            const { g, v } = meet();
            const bite = biteFor({ first: 0, gap: 2, crack: 4, way: 13 - VISE.rest, grind: { at: 5, by, left } });
            close(v, bite);
            Object.assign(g.rig, { x: 15, y: slotTop(bite, bite[row]) + y, facing: -1 });
            askCut(g);
            const at = `${row}, by ${by}, ${left.toFixed(2)} s left, ${y}`;
            run(g, 0.6, { left: true });
            expect(g.rig.action.kind, at).toBe('free');
            // The row can slide away from a rig at its edge. In the middle of it, there is time.
            if (row === 'gap' && y === 1) expect(g.rig.hull, at).toBe(1e6);
            if (row === 'crack' && y === 1) expect(v.turn.kind, at).toBe('hinge');
            if (v.turn.kind === 'hinge') expect(drillsBoss(g), at).toBe('left');
          }
        }
      }
    }
  });

  it('does not save a rig from the teeth beside the crack', () => {
    const { g, v } = meet();
    const bite = biteFor({ first: 0, way: 11 - VISE.rest, crank: 6 });
    close(v, bite);
    Object.assign(g.rig, { x: 12.5, y: middleOf(bite, 5), facing: 1 });
    askCut(g);
    expect(count(run(g, 0.4, { right: true }), 'bitten')).toBe(1);
  });
});

describe('at the hinge', () => {
  it('the drill hurts the jaw with the key toward it, and with no other', () => {
    for (const side of SIDES) {
      const { g, v } = atHinge(side);
      const full = jawHealth(g.bossNumber);
      run(g, 0.3, { down: true });
      run(g, 0.3, {});
      expect(v.jaws.map(({ hp }) => hp)).toEqual([full, full]);
      run(g, 1, toward(side));
      expect(drillsBoss(g)).toBe(side === 0 ? 'left' : 'right');
      expect(full - v.jaws[side].hp).toBeCloseTo(VISE.drillDamagePerSecond, -1);
      expect(v.jaws[side === 0 ? 1 : 0].hp).toBe(full);
      const { hp } = v.jaws[side];
      run(g, 0.4, toward(side === 0 ? 1 : 0));
      expect(v.jaws[side].hp).toBe(hp);
    }
  });

  it('is open for a while, trembles, and lets the rig out unhurt', () => {
    const { g, v } = atHinge(0);
    const events = run(g, VISE.hingeSeconds - 0.05);
    expect(v.turn.kind).toBe('hinge');
    const { x } = g.rig;
    events.push(...hold(g, g.rig.y, 1.2));
    expect(['rest', 'sign']).toContain(v.turn.kind);
    expect(count(events, 'hurt')).toBe(0);
    expect(g.rig.x).toBeCloseTo(x, 1);
    expect(v.jaws[0].out).toBe(VISE.rest);
  });

  it('lets the rig go out and in again', () => {
    const { g, v } = atHinge(0);
    const { crack } = biteFor();
    const bite = biteOf(v)!;
    hold(g, middleOf(bite, crack), 0.8, { right: true });
    expect(g.rig.x).toBeGreaterThan(13);
    hold(g, middleOf(bite, crack), 2, { left: true });
    expect(drillsBoss(g)).toBe('left');
  });

  it('answers the drill in two ways, each with its own sign, and rarely twice in a row in the same way', () => {
    const firsts = new Set<string>();
    let [same, other] = [0, 0];
    for (let seed = 1; seed <= 30; seed++) {
      const { g, v } = atHinge(0, { next: 0.2 });
      Object.assign(g, { rng: makeRng(seed * 7_919) });
      g.rig.mercy = 99; // A hit would shut the hole.
      const signs = run(g, VISE.hingeSeconds - 0.5).flatMap((e) => (e.kind === 'bossWindup' ? [e.attack] : []));
      expect(v.turn.kind).toBe('hinge');
      expect(signs.length).toBeGreaterThan(1);
      for (const [i, sign] of signs.entries()) if (i === 0) firsts.add(sign); else if (sign === signs[i - 1]) same++; else other++;
    }
    expect([...firsts].sort()).toEqual(['heat', 'spit']);
    expect(same).toBeGreaterThan(0);
    expect(other).toBeGreaterThan(same * 2);
  });

  it('is over as soon as the heat or a tooth hits the rig', () => {
    for (const cause of ['hinge', 'tooth']) {
      const { g, v } = atHinge(0, cause === 'hinge' ? { heat: VISE.hotSeconds + 0.1 } : {});
      if (cause === 'tooth') v.shots.push({ side: 1, row: Math.floor(g.rig.y), x: g.rig.x + 3, warn: 0.1 });
      const events = hold(g, g.rig.y, 1, { left: true }, () => v.turn.kind !== 'hinge');
      expect(events.flatMap((e) => (e.kind === 'hurt' ? [e.cause] : []))).toEqual([cause]);
      expect(v.turn.kind).toBe('part');
    }
  });

  it('is often followed by a bite without a rest', () => {
    const next = Array.from({ length: 40 }, (_, i) => {
      const { g, v } = atHinge(0, { left: 0.05 });
      Object.assign(g, { rng: makeRng(i * 7_919 + 1) });
      until(g, () => v.turn.kind === 'rest' || v.turn.kind === 'sign');
      return v.turn.kind;
    });
    const share = next.filter((kind) => kind === 'sign').length / next.length;
    expect(share).toBeGreaterThan(0.5);
    expect(share).toBeLessThan(0.95);
  });

  it('gets hot after a glow, and burns a rig that stays, but not one that backs away', () => {
    for (const stays of [true, false]) {
      const { g, v } = atHinge(0, { heat: VISE.heatSign + VISE.hotSeconds });
      expect(count(run(g, VISE.heatSign - 0.05, { left: true }), 'hurt')).toBe(0);
      if (!stays) { v.turn = { ...v.turn, heat: VISE.hotSeconds + 0.3 } as Turn; run(g, 0.22, { right: true }); }
      const events = run(g, VISE.hotSeconds + 0.2);
      expect(events.filter((e) => e.kind === 'hurt' && e.cause !== 'fall')).toEqual(stays ? [{ kind: 'hurt', amount: VISE.heatDamage, cause: 'hinge' }] : []);
      // It throws a rig that held on out of the jaw.
      if (stays) expect(g.rig.x).toBeGreaterThan(13);
      expect(v.turn.kind === 'hinge' && isHot(v.turn)).toBe(false);
    }
  });

  it('leaves the time to back away for a driver who sees the glow only after 0.7 seconds', () => {
    const { g } = atHinge(0, { heat: VISE.heatSign + VISE.hotSeconds });
    const events = [...run(g, 0.7, { left: true }), ...run(g, 0.2, { right: true }), ...run(g, 0.6)];
    expect(count(events, 'hurt')).toBe(0);
  });

  it('is almost done with the heat before the row of a tooth shows, so nobody has to look at both for long', () => {
    let both = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const { g, v } = atHinge(0, { next: 0.01 });
      g.rng.state = seed * 7_919;
      g.rig.mercy = 99;
      for (let t = 0; t < 6 && v.turn.kind === 'hinge'; t += DT) {
        const { length } = v.shots;
        const { heat } = v.turn;
        run(g, DT);
        if (v.shots.length > length && heat > 0) { both++; expect(heat).toBeLessThan(0.32); }
      }
    }
    expect(both).toBeGreaterThan(5);
  });

  it('gives nothing to a drill that holds on while it burns', () => {
    const { g, v } = atHinge(0);
    g.rig.mercy = 9;
    Object.assign(v.turn, { heat: VISE.hotSeconds });
    const { hp } = v.jaws[0];
    run(g, VISE.hotSeconds - 0.05, { left: true });
    expect([v.jaws[0].hp, drillsBoss(g)]).toEqual([hp, null]);
    run(g, 0.3, { left: true });
    expect(v.jaws[0].hp).toBeLessThan(hp);
  });

  it('spits through one half of the hole, and the other half is safe', () => {
    for (const half of [0, 1]) {
      for (const goesUp of [true, false]) {
        const { g, v } = atHinge(0);
        const bite = biteOf(v)!;
        v.shots.push({ side: 1, row: slotTop(bite, bite.crack) + half, x: tipsOf(v, 1), warn: 0.6 });
        const hurts = run(g, 2, { left: true, up: goesUp }).filter((e) => e.kind === 'hurt');
        expect(hurts.length, `half ${half}, up ${goesUp}`).toBe((half === 0) === goesUp ? 1 : 0);
        if (hurts[0]) expect(hurts[0]).toMatchObject({ cause: 'tooth' });
      }
    }
  });

  it('has a tooth for the rig at the last jaw too, from behind the hinge', () => {
    for (const lone of [false, true]) {
      let teeth = 0;
      for (let i = 0; i < 12; i++) {
        const { g, v } = atHinge(0, { next: 0.01 });
        if (lone) v.jaws[1].hp = 0;
        g.rng.state = i * 7_919 + 1;
        run(g, 0.05);
        for (const shot of v.shots) { teeth++; expect(shot.side).toBe(lone ? 0 : 1); }
      }
      expect(teeth).toBeGreaterThan(0);
    }
  });

  it('waits with the next answer until the last tooth is gone', () => {
    const { g, v } = atHinge(0, { next: 0.3 });
    v.shots.push({ side: 1, row: CEILING + 13, x: tipsOf(v, 1), warn: 1 });
    const events = run(g, 1.2, { left: true });
    expect(kinds(events)).not.toContain('bossWindup');
    expect(kinds(run(g, 2.2, { left: true }))).toContain('bossWindup');
  });
});

/** Breaks one jaw while the rig is at its hinge. */
function breakJaw(side: Side = 0): { readonly g: Game; readonly v: Vise; readonly events: readonly GameEvent[] } {
  const { g, v } = atHinge(side);
  v.jaws[side].hp = 1;
  const events = run(g, 0.3, toward(side));
  return { g, v, events };
}

describe('the shield against the Vise', () => {
  const hits = {
    vise: () => { const it = meet(1, 17, CEILING + 6); close(it.v, biteFor({ gap: 3, crack: 0 })); return it; },
    tooth: () => { const it = meet(); it.v.shots.push({ side: 1, row: Math.floor(it.g.rig.y), x: it.g.rig.x + 3, warn: 0.1 }); return it; },
    hinge: () => atHinge(0, { heat: VISE.hotSeconds + 0.1 }),
  };
  const USUAL = { vise: VISE.biteDamage, tooth: VISE.spitDamage, hinge: VISE.heatDamage };

  it.each(['vise', 'tooth', 'hinge'] as const)('blocks its share of every hit: %s', (cause) => {
    for (let tier = 0; tier <= 6; tier++) {
      const { g } = hits[cause]();
      g.upgrades.cooling = tier;
      const hurt = hold(g, g.rig.y, 6, { left: cause === 'hinge' }, () => g.rig.hull < 1e6).flatMap((e) => (e.kind === 'hurt' ? [e] : []));
      expect(hurt, `tier ${tier + 1}`).toEqual([{ kind: 'hurt', cause, amount: bossDamage(g, USUAL[cause]) }]);
    }
  });

  it('is not needed to live through one bite with the fourth hull', () => {
    const { g } = hits.vise();
    Object.assign(g.upgrades, { cooling: 0, hull: 3 });
    g.rig.hull = maxHull(g);
    hold(g, g.rig.y, 6, {}, () => g.rig.hull < maxHull(g));
    expect([g.status.kind, maxHull(g), maxHull(g) - g.rig.hull]).toEqual(['active', 105, 100]);
  });
});

describe('a broken jaw', () => {
  it('hangs still, and the other one goes on faster and all the way across', () => {
    for (const side of SIDES) {
      const { g, v, events } = breakJaw(side);
      const other = side === 0 ? 1 : 0;
      expect(kinds(events)).toContain('jawBroke');
      expect([v.mode, isHalfBeaten(g), wholeSides(v)]).toEqual(['fighting', true, [other]]);
      expect(bossHealth(g)[side]).toBe(0);
      const bite = biteFor({ first: other, lag: 0, crank: 5, stop: 0 });
      close(v, bite);
      Object.assign(g.rig, { x: across(other, 36), y: middleOf(bite, bite.gap) });
      const from = v.jaws[other].out;
      hold(g, middleOf(bite, bite.gap), 0.2);
      expect(v.jaws[other].out - from).toBeCloseTo(VISE.speed * VISE.lastPace * 0.2, 0);
      // Nothing of the broken one is in the way.
      expect(bossPlatforms(v, false, 1).every(({ left, right }) => (side === 0 ? right > 3 : left < WORLD.width - 3))).toBe(true);
      hold(g, middleOf(bite, bite.gap), 30, {}, () => v.turn.kind === 'shut');
      expect(v.jaws[other].out).toBeCloseTo(WORLD.width, 5);
      expect(v.jaws[side].out).toBeLessThanOrEqual(VISE.rest);
    }
  });

  it('is the last one at the second time, and that is the win', () => {
    const { g, v } = breakJaw(0);
    const bite = biteFor({ opened: 1, first: 1 });
    v.jaws[1].out = 13;
    v.turn = { kind: 'hinge', left: 3, side: 1, bite, next: 99, last: null, heat: 0 };
    v.jaws[1].hp = 1;
    v.shots.push({ side: 1, row: FLOOR - 1, x: 20, warn: 1 });
    Object.assign(g.rig, { x: WORLD.width - 13 + VISE.roomDepth - RIG.halfWidth - 0.02, y: middleOf(bite, bite.crack) + 0.6, facing: 1 });
    const events = run(g, 0.3, { right: true });
    expect(kinds(events)).toContain('bossFell');
    expect([v.mode, g.status.kind, v.shots.length]).toEqual(['fallen', 'won', 0]);
    expect(bossHealth(g)).toEqual([0, 0]);
  });

  it('is no win for a rig that was lost in the same moment', () => {
    const { g, v } = breakJaw(0);
    wreck(g, 'vise');
    hurtJaw(g, v, 1, 1e6);
    expect([g.status.kind, v.mode, bossEchoes(g)]).toEqual(['wrecked', 'fighting', 0]);
  });

  it('grinds before that, once it has lost a fifth of its health: the teeth slide by one slot, and the gap takes the rig along', () => {
    for (const by of [-1, 1] as const) {
      const { g, v } = meet();
      const bite = biteFor({ first: 0, gap: 2, crack: 4, grind: { at: 6, by, left: VISE.grindSeconds } });
      close(v, bite);
      const y = middleOf(bite, 2);
      Object.assign(g.rig, { x: 5, y });
      // The driver only holds the height of the old gap, which the jaw has around the rig by then.
      const events = hold(g, y, 20, {}, () => v.turn.kind === 'shut');
      expect(count(events, 'hurt')).toBe(0);
      expect(events.filter((e) => e.kind === 'bossWindup')).toEqual([{ kind: 'bossWindup', attack: 'grind' }]);
      expect([bite.gap, bite.crack, bite.grind]).toEqual([2 + by, 4 + by, null]);
      expect(g.rig.y).toBeGreaterThan(CEILING + (2 + by) * 2);
      expect(g.rig.y).toBeLessThan(CEILING + (3 + by) * 2);
    }
    const grinds = (hp: number): number => {
      let found = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const { g, v } = meet(seed);
        v.jaws[0].hp = hp;
        Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'] });
        step(g, NO_INPUT, DT);
        const bite = biteOf(v)!;
        if (!bite.grind) continue;
        found++;
        for (const slot of [bite.gap, bite.crack]) { expect(slot + bite.grind.by).toBeGreaterThanOrEqual(0); expect(slot + bite.grind.by).toBeLessThan(VISE.slots); }
      }
      return found;
    };
    const worn = jawHealth(3) * 0.8;
    expect(grinds(worn)).toBe(0);
    expect(grinds(worn - 1)).toBeGreaterThan(20);
  });
});

describe('the last jaw', () => {
  /** Only this jaw is whole, and it bites. */
  function lone(side: Side, seed = 1, over: Partial<Bite> = {}): { readonly g: Game; readonly v: Vise; readonly bite: Bite } {
    const { g, v } = meet(seed);
    v.jaws[side === 0 ? 1 : 0].hp = 0;
    const bite = biteFor({ first: side, lag: 0, ...over });
    close(v, bite);
    return { g, v, bite };
  }

  it('bites a rig at either wall, whichever jaw it is, and leaves it in the gap', () => {
    for (const side of SIDES) {
      for (const x of [RIG.halfWidth, WORLD.width - RIG.halfWidth]) {
        for (const y of [CEILING + RIG.halfHeight, CEILING + 7, FLOOR - RIG.halfHeight]) {
          const { g, v, bite } = lone(side);
          const events: GameEvent[] = [];
          until(g, () => {
            events.push(...g.events.splice(0));
            // It holds on to its place until the teeth have it.
            if (!bite.caught) Object.assign(g.rig, { x, y, vx: 0, vy: 0 });
            expect(g.rig.x).toBeGreaterThanOrEqual(RIG.halfWidth);
            expect(g.rig.x).toBeLessThanOrEqual(WORLD.width - RIG.halfWidth);
            return v.turn.kind === 'part';
          });
          const place = `jaw ${side}, column ${x}, row ${y - CEILING}`;
          expect(count(events, 'bitten'), place).toBe(1);
          expect(Math.abs(g.rig.y - middleOf(bite, bite.gap)), place).toBeLessThan(VISE.slotRows / 2);
        }
      }
    }
  });

  it('shows its orange light only to a rig that has been in the white one, and always late', () => {
    for (const side of SIDES) {
      const { g, bite } = lone(side, 1, { shows: 3, crank: 99 });
      // The gap is the second slot from the top, and the rig hangs below it.
      hold(g, middleOf(bite, 3), 0.4);
      expect(bite.way).toBeGreaterThan(6);
      expect(isCrackLit(bite)).toBe(false);
      g.rig.y = middleOf(bite, bite.gap);
      hold(g, middleOf(bite, bite.gap), 2 * DT);
      expect(isCrackLit(bite)).toBe(true);
      // After that, it stays on.
      g.rig.y = middleOf(bite, 3);
      hold(g, middleOf(bite, 3), 0.1);
      expect(isCrackLit(bite)).toBe(true);
    }
    for (let seed = 1; seed <= 60; seed++) {
      const { g, v } = lone(1, seed);
      Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'], led: { side: 1, times: 1 } });
      step(g, NO_INPUT, DT);
      expect(biteOf(v)?.shows).toBeGreaterThan(0);
    }
    // With two jaws, nobody has to be in the white light.
    const { g, v } = meet();
    const bite = biteFor({ shows: 3, crank: 99 });
    close(v, bite);
    hold(g, middleOf(bite, 3), 0.4);
    expect(isCrackLit(bite)).toBe(true);
  });

  /** Tiles from the tips of this jaw to the rig. */
  const gapTo = (g: Game, v: Vise, side: Side): number => across(side, g.rig.x) - across(side, tipsOf(v, side));

  it('keeps its tricks for the place where the rig is by then, also if it fled to the far wall after the sign', () => {
    for (const side of SIDES) {
      const { g, v, bite } = lone(side, 1, { meet: 20, shows: 9, guard: 3, crank: 99, grind: { at: 13, by: 1, left: VISE.grindSeconds } });
      const seen = new Map<string, number>();
      const note = (what: string): void => { if (!seen.has(what)) seen.set(what, gapTo(g, v, side)); };
      Object.assign(g.rig, { x: across(side, 39), y: middleOf(bite, bite.gap) });
      for (let t = 0; t < 20 && v.turn.kind === 'close'; t += DT) {
        step(g, { ...NO_INPUT, ...toward(side === 0 ? 1 : 0), ...flyTo(g, middleOf(bite, bite.gap)) }, DT);
        if (v.shots.length > 0) note('tooth');
        if (isSliding(bite)) note('slide');
        if (isCrackLit(bite)) note('light');
      }
      // For a rig that stays at 20, the jaw has as much left at each of them.
      const left = (at: number): number => 20 - VISE.rest - at;
      expect([...seen.keys()], `jaw ${side}`).toEqual(['tooth', 'light', 'slide']);
      expect(Math.abs((seen.get('tooth') ?? 99) - left(3))).toBeLessThan(1.5);
      expect(Math.abs((seen.get('slide') ?? 99) - left(13))).toBeLessThan(1.5);
      expect(Math.abs((seen.get('light') ?? 99) - left(9))).toBeLessThan(1.5);
    }
    // Two jaws meet where the rig was, so nothing waits for it.
    const { g, v } = meet();
    const bite = biteFor({ first: 0, shows: 12, guard: 6, crank: 99, grind: { at: 10, by: 1, left: VISE.grindSeconds } });
    close(v, bite);
    g.rig.x = 38;
    step(g, NO_INPUT, DT);
    expect(bite).toMatchObject({ meet: 20, shows: 12, guard: 6, grind: { at: 10 } });
  });

  it('comes closer to a rig that drives toward it, but shows nothing twice and keeps no light back that is on', () => {
    const { g, bite } = lone(0, 1, { way: 6, shows: 12, guard: null, crank: 99, meet: 30 });
    Object.assign(g.rig, { x: 24, y: middleOf(bite, 3) });
    step(g, NO_INPUT, DT);
    // The light would be long on for a rig that was there all the time. It has not been in the white one, though.
    expect(bite.meet).toBeCloseTo(24, 1);
    expect(isCrackLit(bite)).toBe(false);
    expect(bite.shows - bite.way).toBeLessThan(0.1);
    g.rig.y = middleOf(bite, bite.gap);
    hold(g, middleOf(bite, bite.gap), 3 * DT);
    expect(isCrackLit(bite)).toBe(true);
    const { shows } = bite;
    g.rig.x = 36;
    step(g, NO_INPUT, DT);
    expect([bite.shows, isCrackLit(bite)]).toEqual([shows, true]);
    // A bite without an orange light stays without one.
    const dark = lone(0, 1, { shows: 999, meet: 30 });
    dark.g.rig.x = 5;
    step(dark.g, NO_INPUT, DT);
    expect(dark.bite.shows).toBe(999);
  });

  it('has no tooth for a rig that falls too fast to get out of its way, until it can', () => {
    const teeth = (isLast: boolean): readonly number[] => {
      const { g, v } = meet();
      if (isLast) v.jaws[1].hp = 0;
      const bite = biteFor({ first: 0, lag: 0, way: 8, guard: 7, stop: 9 });
      close(v, bite);
      g.cargo[0] = 1_000;
      g.upgrades.engine = 2;
      const top = slotTop(bite, bite.gap);
      Object.assign(g.rig, { y: top - 1.8, vy: 8 });
      const shows: number[] = [];
      // The driver stops in the light, and goes into the half without the tooth.
      const y = (): number => (v.shots[0]?.row === top ? top + 1.4 : top + 0.6);
      for (let t = 0; t < 4 && shows.length === 0; t += DT) {
        step(g, { ...NO_INPUT, ...flyTo(g, y(), true) }, DT);
        if (v.shots.length > 0) shows.push(t);
      }
      return shows;
    };
    const [[first = NaN], [last = NaN]] = [teeth(false), teeth(true)];
    expect(first).toBe(0);
    expect(last).toBeGreaterThan(0.1);
    expect(last).toBeLessThan(2.5);
    // A full rig low in the light is too slow to climb over a tooth there. So the tooth comes through the upper half at once.
    const { g, v, bite } = lone(0, 1, { way: 8, guard: 7, stop: 9 });
    g.cargo[0] = 1_000;
    g.rig.y = middleOf(bite, bite.gap) + 0.6;
    step(g, NO_INPUT, DT);
    expect(v.shots).toMatchObject([{ row: slotTop(bite, bite.gap) }]);
  });

  it('slides its teeth again for a rig that is far away after the first time, and only then', () => {
    const slides = (isLast: boolean, x: number): number => {
      const { g, v } = meet();
      if (isLast) v.jaws[1].hp = 0;
      const bite = biteFor({ first: 0, lag: isLast ? 0 : 4, gap: 2, crack: 4, way: 9, crank: 99, meet: 20, grind: { at: 10, by: 1, left: VISE.grindSeconds } });
      close(v, bite);
      Object.assign(g.rig, { x: 20, y: middleOf(bite, 2) });
      let found = 0;
      for (let t = 0; t < 9 && v.turn.kind === 'close'; t += DT) {
        // It is away before the first time is over.
        if (isSliding(bite)) g.rig.x = x;
        step(g, { ...NO_INPUT, ...flyTo(g, middleOf(bite, bite.gap)) }, DT);
        for (const e of g.events.splice(0)) {
          if (e.kind !== 'bossWindup' || e.attack !== 'grind') continue;
          found++;
          if (found === 2) expect(gapTo(g, v, 0)).toBeLessThan(VISE.grindTiles[1] + 1);
        }
      }
      return found;
    };
    expect([slides(true, 39), slides(true, 20), slides(false, 39)]).toEqual([2, 1, 1]);
  });

  it('does not stop on the way while the rig is far away, but does once it is close', () => {
    for (const side of SIDES) {
      const { g, v, bite } = lone(side, 1, { crank: 1 });
      const y = middleOf(bite, bite.gap);
      Object.assign(g.rig, { x: across(side, 39), y });
      const stops: number[] = [];
      hold(g, y, 20, toward(side === 0 ? 1 : 0), () => { if (bite.stop > 0) stops.push(gapTo(g, v, side)); return v.turn.kind !== 'close'; });
      expect(stops.length).toBeGreaterThan(0);
      expect(Math.max(...stops)).toBeLessThanOrEqual(VISE.nonStop);
    }
  });

  it('does not bite while it waits for a tooth to fly by before its teeth slide', () => {
    const { g, v, bite } = lone(0, 1, { way: 12, grind: { at: 12, by: 1, left: VISE.grindSeconds }, crank: 99 });
    v.shots.push({ side: 0, row: CEILING + 1, x: 20, warn: 1 });
    // Its teeth touch a rig in a row beside the gap.
    Object.assign(g.rig, { x: tipsOf(v, 0) + 0.1, y: middleOf(bite, 5) });
    const events = hold(g, middleOf(bite, 5), 0.8, { left: true });
    expect([isHeld(v, bite), count(events, 'hurt'), bite.way]).toEqual([true, 0, 12]);
    expect(g.rig.x).toBeGreaterThan(tipsOf(v, 0));
  });

  it('opens its hinge for less than half as long as the first one, and shows its sign for less time', () => {
    const open = [false, true].map((isLast) => {
      const { g, v } = meet();
      if (isLast) v.jaws[0].hp = 0;
      const bite = biteFor({ first: 1, lag: 0, way: 13 - VISE.rest, crank: 2, stop: 0.5 });
      close(v, bite);
      Object.assign(g.rig, { x: WORLD.width - 16.5, y: middleOf(bite, bite.crack), facing: 1 });
      askCut(g);
      until(g, () => v.turn.kind === 'hinge');
      return v.turn.kind === 'hinge' ? v.turn.left : 0;
    });
    expect((open[1] ?? 0) / (open[0] ?? 0)).toBeCloseTo(VISE.lastOpen, 1);
    const signs = [false, true].map((isLast) => {
      const all = Array.from({ length: 60 }, (_, i) => {
        const { g, v } = meet(i + 1);
        if (isLast) v.jaws[0].hp = 0;
        Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'], led: { side: 1, times: 1 } });
        step(g, NO_INPUT, DT);
        return v.turn.kind === 'sign' ? v.turn.left : 0;
      });
      expect(Math.min(...all)).toBeGreaterThanOrEqual(VISE.minSign);
      return all.reduce((sum, left) => sum + left, 0) / all.length;
    });
    expect((signs[1] ?? 0) / (signs[0] ?? 0)).toBeLessThan(0.8);
  });
});

describe('a blast', () => {
  const blast = (g: Game, id: 'cap' | 'breach'): GameEvent[] => { g.items[id] = 1; useItem(g, id); return run(g, 1); };

  it('at an open hinge hurts that jaw, once every three seconds', () => {
    const { g, v } = atHinge(0);
    const full = v.jaws[0].hp;
    blast(g, 'breach');
    expect([full - v.jaws[0].hp, v.jaws[1].hp]).toEqual([140 * VISE.blastShare, full]);
    expect(useItem(g, 'cap')).toBe(false);
  });

  it('on shut teeth does nothing, and says why', () => {
    const { g, v } = meet();
    const bite = biteFor({ first: 0, way: 13 - VISE.rest, stop: 9 });
    close(v, bite);
    Object.assign(g.rig, { x: 14, y: FLOOR - RIG.halfHeight });
    const events = blast(g, 'breach');
    expect(events.find((e) => e.kind === 'hitWasted')).toMatchObject({ why: expect.stringMatching(/hinge/) });
    expect(v.jaws.map(({ hp }) => hp)).toEqual([jawHealth(3), jawHealth(3)]);
    expect(v.braced).toBe(0);
    // Far from any jaw there is nothing to say.
    const far = meet();
    expect(kinds(blast(far.g, 'cap'))).not.toContain('hitWasted');
  });
});

describe('the teeth that it spits', () => {
  it('show their row first, then fly through it, and hit once', () => {
    const { g, v } = meet(1, 20.5, CEILING + 7.5);
    v.shots.push({ side: 0, row: CEILING + 7, x: VISE.rest, warn: 0.8 });
    expect(count(hold(g, CEILING + 7.5, 0.8), 'hurt')).toBe(0);
    const events = hold(g, CEILING + 7.5, 3);
    expect(events.filter((e) => e.kind === 'hurt')).toEqual([{ kind: 'hurt', amount: VISE.spitDamage, cause: 'tooth' }]);
    expect(v.shots).toEqual([]);
    v.shots.push({ side: 1, row: CEILING + 7, x: WORLD.width - VISE.rest, warn: 0.8 });
    expect(count(hold(g, CEILING + 6.2, 4), 'hurt')).toBe(0);
  });

  it('jam Short cut when they hit, and never make its wait shorter', () => {
    for (const [wait, after] of [[0, VISE.jamSeconds], [7, 7]] as const) {
      const { g, v } = meet(1, 20.5, CEILING + 7.5);
      g.cut.wait = wait;
      v.shots.push({ side: 0, row: CEILING + 7, x: 19.5, warn: 0 });
      const events = hold(g, CEILING + 7.5, 1, {}, () => v.shots.length === 0);
      expect(kinds(events)).toContain('hurt');
      expect(g.cut.wait).toBeGreaterThan(after - 0.2);
      expect(g.cut.wait).toBeLessThanOrEqual(after);
      // The driver hears why it does not answer the key.
      expect(events.some((e) => e.kind === 'cutStopped' && /jammed/.test(e.why))).toBe(wait === 0);
    }
  });

  it('leave from where the tips of their jaw are by then, and break at the other jaw', () => {
    for (const side of SIDES) {
      const { g, v } = meet();
      const bite = biteFor({ first: side, way: 4, crank: 5 });
      close(v, bite);
      g.rig.y = middleOf(bite, bite.gap);
      const from = across(side, tipsOf(v, side));
      v.shots.push({ side, row: CEILING + 11, x: tipsOf(v, side), warn: 0.2 });
      const [shot] = v.shots;
      hold(g, g.rig.y, 1, {}, () => (shot?.warn ?? 0) <= 0);
      const start = across(side, shot?.x ?? NaN);
      expect(start).toBeCloseTo(v.jaws[side].out, 0);
      expect(start).toBeGreaterThan(from + 2);
      // It never gets behind the teeth on the other side.
      bite.stop = 9;
      hold(g, g.rig.y, 4, {}, () => v.shots.length === 0);
      expect(v.shots).toEqual([]);
      expect(Math.abs((shot?.x ?? NaN) - tipsOf(v, side === 0 ? 1 : 0))).toBeLessThan(0.3);
    }
  });

  it('come one after the other, at the rig and around it, with room for it between two rows', () => {
    let aimed = 0;
    const counts = new Set<number>();
    for (let seed = 1; seed <= 30; seed++) {
      const { g, v } = meet(seed);
      Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['spit'] });
      const seen = new Set<object>();
      hold(g, CEILING + 7, 12, {}, () => {
        for (const shot of v.shots) {
          if (seen.has(shot)) continue;
          seen.add(shot);
          expect(shot.warn).toBeGreaterThan(VISE.minSpit - 0.02);
          if (shot.row === Math.floor(g.rig.y)) aimed++;
          for (const other of v.shots) if (other !== shot) expect(Math.abs(other.row - shot.row)).toBeGreaterThanOrEqual(2);
        }
        return seen.size > 0 && v.turn.kind === 'rest';
      });
      counts.add(seen.size);
    }
    expect(aimed).toBeGreaterThan(20);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(2);
    expect(Math.max(...counts)).toBeLessThanOrEqual(VISE.spitCount[1]);
    expect(counts.size).toBeGreaterThan(1);
  });

  it('come where the rig is or where it will be, so a rig that sinks all the time is no harder to hit', () => {
    const rows = Array.from({ length: 60 }, (_, i) => {
      const { g, v } = meet(i + 1);
      Object.assign(v, { turn: { kind: 'spit' }, volley: { left: 1, next: 0 } });
      Object.assign(g.rig, { y: CEILING + 4.5, vy: 2 });
      step(g, NO_INPUT, DT);
      const [shot] = v.shots;
      if (!shot) throw new Error('no tooth');
      return shot.row - Math.floor(CEILING + 4.5 + 2 * shot.warn);
    });
    const share = (at: (row: number) => boolean): number => rows.filter(at).length / rows.length;
    expect(share((row) => row === 0)).toBeGreaterThan(0.35);
    expect(share((row) => row < 0)).toBeGreaterThan(0.2);
  });
});

describe('a rig with a full bay and a slow engine', () => {
  const heavy = (g: Game): void => { g.cargo[0] = 1_000; g.upgrades.engine = 0; };

  it('gets no tooth on the floor or in the hole that it is too slow to climb over', () => {
    for (let seed = 1; seed <= 40; seed++) {
      for (const isLoaded of [true, false]) {
        const { g, v } = meet(seed, 20.5, FLOOR - RIG.halfHeight);
        if (isLoaded) heavy(g);
        Object.assign(v, { turn: { kind: 'spit' }, volley: { left: 9, next: 0 } });
        const rows = new Set<number>();
        run(g, 0); // The rig stays on the floor.
        for (let t = 0; t < 4; t += DT) { step(g, NO_INPUT, DT); for (const { row } of v.shots) rows.add(row); }
        if (isLoaded) expect(rows).not.toContain(FLOOR - 1);
        else if (seed === 1) expect([...rows].some((row) => row >= FLOOR - 4)).toBe(true);
      }
    }
  });

  it('never has to go up with sliding teeth', () => {
    const ways = (isLoaded: boolean): readonly number[] => Array.from({ length: 80 }, (_, i) => {
      const { g, v } = meet(i + 1);
      if (isLoaded) heavy(g);
      v.jaws[0].hp = 390;
      Object.assign(v, { turn: { kind: 'rest', left: 0 }, plan: ['bite'], led: { side: 0, times: 1 } });
      step(g, NO_INPUT, DT);
      return biteOf(v)?.grind?.by ?? 0;
    });
    expect(ways(false)).toContain(-1);
    expect(ways(true)).not.toContain(-1);
    expect(ways(true)).toContain(1);
  });
});

describe('a rig that falls, climbs, or hangs in the air when a sign comes', () => {
  /** The rig goes on like this until its driver reacts. */
  const ways = [{ vy: 16, keys: 'none' }, { vy: 9, keys: 'none' }, { vy: -5, keys: 'up' }, { vy: 1.4, keys: 'hover' }] as const;
  const bays = [{ stone: 0, engine: 4 }, { stone: 1_000, engine: 2 }] as const;
  /** Every way with every bay, from many heights, right after the sign began. */
  function failed(turn: Turn, prepare: (v: Vise) => void, isFine: (start: () => { readonly g: Game; readonly v: Vise }) => boolean): readonly string[] {
    const bad: string[] = [];
    for (const { vy, keys } of ways) {
      for (const { stone, engine } of bays) {
        for (let seed = 1; seed <= 60; seed++) {
          const y = CEILING + 0.5 + ((seed * 37) % 130) / 10;
          const isOut = isFine(() => {
            const { g, v } = meet(seed, seed % 2 === 0 ? 1.8 : WORLD.width - 1.8, y);
            g.cargo[0] = stone;
            g.upgrades.engine = engine;
            Object.assign(g.rig, { vy });
            v.turn = structuredClone(turn);
            prepare(v);
            // The driver sees the sign, and it takes them a moment.
            for (let t = 0; t < VISE.reaction; t += DT) step(g, { ...NO_INPUT, ...(keys === 'hover' ? flyTo(g, y) : { up: keys === 'up' }) }, DT);
            return { g, v };
          });
          if (!isOut) bad.push(`speed ${vy}, stone ${stone}, seed ${seed}`);
        }
      }
    }
    return bad;
  }

  it('gets to the gap, even if the jaws come without a stop', () => {
    expect(failed({ kind: 'rest', left: 0 }, (v) => { v.plan = ['bite']; }, (start) => {
      const { g, v } = start();
      const bite = biteOf(v);
      if (!bite) throw new Error('no bite');
      Object.assign(bite, { crank: 99, grind: null, guard: null });
      const top = slotTop(bite, bite.gap);
      const y = Math.min(top + 1.5, Math.max(top + 0.5, g.rig.y));
      let bites = 0;
      for (let t = 0; t < 5 && v.turn.kind !== 'part'; t += DT) {
        step(g, { ...NO_INPUT, ...flyTo(g, y, true) }, DT);
        bites += count(g.events.splice(0), 'bitten');
      }
      return bites === 0;
    })).toEqual([]);
  });

  it('gets out of the way of a tooth, over it or under it', () => {
    expect(failed({ kind: 'spit' }, (v) => { v.volley = { left: 1, next: 0 }; }, (start) => {
      const isHit = (by: number): boolean => {
        const { g, v } = start();
        const [shot] = v.shots;
        if (!shot) return false;
        const events: GameEvent[] = [];
        for (let t = 0; t < 4 && v.shots.length > 0; t += DT) {
          step(g, { ...NO_INPUT, ...flyTo(g, shot.row + 0.5 + by, true) }, DT);
          events.push(...g.events.splice(0));
        }
        return events.some((e) => e.kind === 'hurt' && e.cause === 'tooth');
      };
      const room = RIG.halfHeight + VISE.toothRadius + 0.12;
      return !isHit(-room) || !isHit(room);
    })).toEqual([]);
  });
});

describe('what it does next', () => {
  /** What happens in a long fight, in short: a jaw that starts a bite, or a volley. */
  function story(seed: number, seconds: number): { readonly turns: readonly string[]; readonly firsts: readonly Side[] } {
    const { g, v } = meet(seed);
    Object.assign(v, { turn: { kind: 'rest', left: 0 } });
    const turns: string[] = [];
    const firsts: Side[] = [];
    let last: Turn | null = null;
    for (let t = 0; t < seconds; t += DT) {
      step(g, { ...NO_INPUT, up: g.rig.y > CEILING + 7 }, DT);
      g.events.length = 0;
      g.rig.x = 20.5;
      if (v.turn === last) continue;
      last = v.turn;
      if (v.turn.kind === 'sign') { turns.push('bite'); firsts.push(v.turn.bite.first); }
      if (v.turn.kind === 'spit') turns.push('spit');
      if (v.turn.kind === 'part' && v.volley.left > 0) turns.push('burst');
    }
    return { turns, firsts };
  }

  it('changes from round to round, with two bites in a row and volleys while the jaws open', () => {
    const all = [1, 2, 3].map((seed) => story(seed, 100));
    const texts = all.map(({ turns }) => turns.join(' '));
    expect(new Set(texts).size).toBe(3);
    const whole = texts.join(' | ');
    expect(whole).toMatch(/bite bite/);
    expect(whole).toMatch(/bite burst/);
  });

  it('starts with either jaw, but never with the same one three times in a row', () => {
    const firsts = [4, 5].flatMap((seed) => story(seed, 100).firsts.join(''));
    for (const text of firsts) expect(text).not.toMatch(/000|111/);
    expect(firsts.join('')).toMatch(/00|11/);
  });
});

describe('a save in the fight with the Vise', () => {
  it('goes on exactly as it was, from every moment', () => {
    const seen = new Set<string>();
    for (const [seed, style] of [[1, STYLES.quick], [2, STYLES.holds], [3, STYLES.quick], [4, { ...STYLES.quick, misses: ['white'] }]] as const) {
      const g = enterVise(seed, 4);
      // Half broken, so the teeth also slide.
      viseOf(g).jaws[0].hp = 390;
      viseOf(g).plan.push('burst');
      simulate(g, style, 60, () => {
        Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
        const v = viseOf(g);
        const { turn } = v;
        const bite = biteOf(v);
        const names = [
          turn.kind, g.rig.action.kind,
          ...(turn.kind === 'hinge' && turn.heat > 0 ? [isHot(turn) ? 'hot' : 'glows'] : []),
          ...(turn.kind === 'close' && bite && bite.stop > 0 ? ['stops'] : []),
          ...(bite?.grind && bite.grind.left < VISE.grindSeconds ? ['slides'] : []),
          ...(turn.kind === 'hinge' && turn.last ? [`after ${turn.last}`] : []),
          ...(bite?.caught ? ['caught'] : []), ...(v.wasDark ? ['dark'] : []), ...(v.jaws.some(({ hp }) => hp <= 0) ? ['one jaw'] : []),
          ...v.shots.map(({ warn }) => (warn > 0 ? 'row' : 'tooth')), ...v.plan.map((move) => `then ${move}`),
        ];
        const fresh = names.filter((name) => !seen.has(name));
        if (fresh.length === 0) return;
        for (const name of fresh) seen.add(name);
        const [one, two] = [load(serialize(g)), load(serialize(g))];
        expect(two.boss, fresh.join()).toEqual(g.boss);
        expect(two.cut, fresh.join()).toEqual(g.cut);
        run(one, 0.7, { right: true });
        run(two, 0.7, { right: true });
        const three = load(serialize(two));
        run(one, 0.7, { left: true });
        run(three, 0.7, { left: true });
        expect(three.boss, fresh.join()).toEqual(one.boss);
        expect(three.rig, fresh.join()).toEqual(one.rig);
      });
    }
    for (const name of ['wake', 'rest', 'spit', 'sign', 'close', 'shut', 'hinge', 'part', 'charging', 'hot', 'glows', 'stops', 'slides', 'caught', 'dark', 'one jaw', 'after heat', 'after tooth', 'row', 'tooth', 'then bite', 'then again', 'then burst']) {
      expect(seen, name).toContain(name);
    }
  });

  it('goes on in the same way from a bite of the last jaw for which the rig is at a wall', () => {
    const run = plainGame(1, bossAt('vise'));
    const v = viseOf(run);
    v.mode = 'fighting';
    v.jaws[0].hp = 0;
    for (const x of [RIG.halfWidth, WORLD.width - RIG.halfWidth]) {
      Object.assign(run.rig, { x, y: CEILING + 7, hull: 100, fuel: 50 });
      const bite = biteFor({ first: 1, lag: 0, meet: x, way: 5, shows: 30, guard: -9.5, grind: { at: -12.5, by: 1, left: VISE.grindSeconds } });
      v.turn = { kind: 'close', bite };
      expect(viseOf(load(serialize(run))).turn).toEqual({ kind: 'close', bite });
    }
  });

  it('loses the trip, but not the run, if the teeth would slide out of the chamber', () => {
    const run = plainGame(1, bossAt('vise'));
    Object.assign(run.rig, { x: 20.5, y: CEILING + 7, hull: 100, fuel: 50 });
    const modeOf = (over: Partial<Bite>): string => {
      const v = viseOf(run);
      Object.assign(v, { mode: 'fighting', turn: { kind: 'close', bite: biteFor({ way: 5, ...over }) } });
      const loaded = load(serialize(run));
      expect(loaded.rig.y > CEILING).toBe(loaded.boss.mode === 'fighting');
      return loaded.boss.mode;
    };
    const slides = (by: -1 | 1): Partial<Bite> => ({ grind: { at: 9, by, left: VISE.grindSeconds } });
    const most = VISE.slots - 1;
    for (const over of [{ gap: 1, crack: 4, ...slides(-1) }, { gap: 0, crack: most }, { gap: 2, crack: most - 1, ...slides(1) }]) expect(modeOf(over), JSON.stringify(over)).toBe('fighting');
    const refused = [{ gap: 0, crack: 4, ...slides(-1) }, { gap: 4, crack: 0, ...slides(-1) }, { gap: most, crack: 4, ...slides(1) }, { gap: 4, crack: most, ...slides(1) }, { gap: 3, crack: 3 }];
    for (const over of refused) expect(modeOf(over), JSON.stringify(over)).toBe('asleep');
  });

  it('from before the last jaw came up to the wall goes on too, with the light that it had then', () => {
    const { g, v } = meet();
    // Every version of the fight has this place, but a save needs a run of its own.
    const run = plainGame(1, bossAt('vise'));
    const bite = biteFor({ first: 1, lag: 0, way: 37.6 });
    Object.assign(v, { turn: { kind: 'shut', left: 0.2, bite } });
    Object.assign(run.rig, { x: 20.5, y: CEILING + 3, hull: 100, fuel: 50 });
    Object.assign(viseOf(run), v);
    viseOf(run).jaws[0].hp = 0;
    viseOf(run).jaws[1].out = WORLD.width - VISE.rest;
    const text = JSON.parse(serialize(run));
    expect(text.fight.turn.bite).toBeDefined();
    text.fight.turn.bite.decoy = { slot: 3, shows: 0 };
    delete text.fight.wasDark;
    const loaded = load(JSON.stringify(text));
    expect(viseOf(loaded).turn).toEqual({ kind: 'shut', left: 0.2, bite });
    expect(viseOf(loaded)).toMatchObject({ wasDark: false, jaws: [{ hp: 0 }, { out: WORLD.width - VISE.rest }] });
    expect(g.status.kind).toBe('active');
    step(loaded, NO_INPUT, DT);
    expect(viseOf(loaded).mode).toBe('fighting');
  });
});
