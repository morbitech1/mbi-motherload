import { describe, expect, it } from 'vitest';
import { FLIP, RIG, WORLD } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { blastBoss, dangerAt, isBossBait } from '../src/sim/boss';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { step, useItem } from '../src/sim/game';
import { loadGame, serialize } from '../src/sim/save';
import { steadied } from '../src/sim/slam';
import { HARDEST_HITS, maxFuel, maxHull, NO_INPUT, type Charge, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { dashStart, guardOf, isLying, standsAt, UNDERSTUDY, understudyBody, understudyHealth, type Act, type Bomb, type Guard, type Understudy } from '../src/sim/understudy';
import { CELL, isDiggable, tileOf } from '../src/sim/tiles';
import { getCell, isSolid, setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { bossAt, DT, plainGame, run, understudyOf, until } from './helpers';
import { enterUnderstudy, simulate, STYLES } from './understudyPilot';

const U = UNDERSTUDY;
/** Where the middle of the rig is while it stands on the floor, or on the ceiling after a turn. */
const DOWN = FLOOR - RIG.halfHeight;
const UP = CEILING + RIG.halfHeight;

/** The rig on the floor with the move ready, and the Understudy right above it, where it does nothing until a test says so. */
function meet(over: Partial<Understudy> = {}, x = 20, seed = 1): { readonly g: Game; readonly u: Understudy } {
  const g = enterUnderstudy(seed, 4);
  const u = understudyOf(g);
  Object.assign(g.rig, { x, y: DOWN, vx: 0, vy: 0, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
  Object.assign(u, { mode: 'fighting', x, act: { kind: 'mirror', left: 1e9 }, ...over });
  return { g, u };
}

/** It never shows the same feet three times in a row, so after two times it shows the others. */
const nextGuard = (guard: Guard): Partial<Understudy> => ({ guard: { what: guard === 'claws' ? 'plate' : 'claws', times: 2 } });

/** The driver turns over, and the Understudy lets go to meet them. A plate comes straight at the rig, or slides like claws. */
function cross(guard: Guard, over: Partial<Understudy> = {}, x = 20, slides = guard === 'claws'): { readonly g: Game; readonly u: Understudy; readonly act: Extract<Act, { kind: 'cross' }> } {
  const { g, u } = meet({ ...nextGuard(guard), ...over }, x);
  askFlip(g);
  // Down has to be pressed anew after a turn.
  run(g, 2 * DT);
  if (u.act.kind !== 'cross') throw new Error('it did not turn over');
  Object.assign(u.act, { slideTo: slides ? u.x + (x < 20 ? 1 : -1) * U.slideTiles[1] : null });
  return { g, u, act: u.act };
}

/** Plays until something is so, with keys that change, and returns all events. */
function play(g: Game, keys: () => Partial<Controls>, isDone: () => boolean, limit = 30): GameEvent[] {
  const seen: GameEvent[] = [];
  for (let t = 0; !isDone(); t += DT) {
    if (t > limit) throw new Error('it never came to that');
    step(g, { ...NO_INPUT, ...keys() }, DT);
    seen.push(...g.events.splice(0));
  }
  return seen;
}
const toward = (g: Game, x: number): Partial<Controls> => ({ left: g.rig.x > x + 0.2, right: g.rig.x < x - 0.2 });
const hurts = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'hurt' ? [`${e.cause} ${Math.round(e.amount)}`] : []));
const knocks = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'knockedOver' ? [e.how] : []));
const wasted = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'hitWasted' ? [e.why] : []));
function load(text: string): Game {
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`the save is ${loaded.kind}`);
  return loaded.game;
}
const SAW_IT = 'It saw the charge. Slam into its claws first';
const mineAt = (x: number, over: Partial<Charge> = {}): Charge => ({ x, y: DOWN, vy: 0, item: 'cap', fuse: 1.5, on: 1, ...over }) as Charge;

describe('the Understudy wakes up', () => {
  it('when the rig comes in, and hangs still from the ceiling for as long as the driver reads', () => {
    const g = enterUnderstudy(1, 4);
    const u = understudyOf(g);
    Object.assign(u, { act: { kind: 'wake', left: U.wakeSeconds } });
    expect(u.mode).toBe('asleep');
    until(g, () => u.mode === 'fighting', { down: true });
    expect([u.way, u.y]).toEqual([-1, standsAt(-1)]);
    const events = play(g, () => ({}), () => u.act.kind === 'sign');
    expect(g.playTime).toBeGreaterThan(U.wakeSeconds);
    expect(hurts(events)).toEqual([]);
  });

  it('starts again with a short wait and its whole health if the rig leaves, also after a reload', () => {
    for (const isReloaded of [false, true]) {
      const met = meet({ hp: 300, fooled: 3, rocks: [{ x: 5, y: CEILING + 3, vy: 1, dust: 0, isTorn: false }] });
      met.g.radioLog.push('wake');
      Object.assign(met.g.rig, { y: CEILING - 30 });
      run(met.g, DT);
      expect(met.u).toMatchObject({ mode: 'asleep', hp: understudyHealth(met.g.bossNumber), fooled: 0, rocks: [], act: { kind: 'wake' } });
      const g = isReloaded ? load(serialize(met.g)) : met.g;
      const u = understudyOf(g);
      Object.assign(g.rig, { x: 20, y: DOWN, vx: 0, vy: 0 });
      const from = g.playTime;
      play(g, () => ({}), () => u.mode === 'fighting' && u.act.kind !== 'wake');
      expect(g.playTime - from, `reloaded: ${isReloaded}`).toBeCloseTo(U.againSeconds, 1);
    }
  });
});

describe('on its side of the chamber', () => {
  it('it stands where the rig was a moment ago, on both sides', () => {
    const { g, u } = meet({}, 10);
    run(g, 2, { right: true });
    const behind = g.rig.x - u.x;
    expect(behind).toBeGreaterThan(1);
    expect(behind).toBeLessThan(3.5);
    run(g, 2);
    expect(Math.abs(g.rig.x - u.x)).toBeLessThan(0.3);
    expect(u.y).toBe(standsAt(-1));
  });

  it('it turns over whenever the rig does, and is on the other side again after that', () => {
    const { g, u } = meet();
    for (const pull of [-1, 1] as const) {
      Object.assign(g.flip, { wait: 0 });
      askFlip(g);
      run(g, DT);
      play(g, () => (u.act.kind === 'cross' ? toward(g, u.x < 20 ? 30 : 10) : {}), () => u.act.kind === 'mirror' && g.rig.grounded);
      expect([g.flip.pull, u.way, u.y]).toEqual([pull, -pull, standsAt(pull > 0 ? -1 : 1)]);
      Object.assign(u.act, { left: 1e9 });
    }
  });

  it('nothing hurts it on its feet, and it says so', () => {
    const { g, u } = meet();
    blastBoss(g, u.x, u.y, 2, 140);
    expect(wasted(g.events)).toEqual(['Nothing hurts it while it is on its feet']);
    expect(u.hp).toBe(understudyHealth(g.bossNumber));
    expect(u.blasted).toBe(0);
  });

  it('it is in the way of a rig that flies up to it, which costs less than its weight', () => {
    const { g } = meet();
    const events = play(g, () => ({ up: true }), () => g.rig.mercy > 0);
    expect(hurts(events)).toEqual([`understudy ${U.bumpDamage}`]);
  });

  it('it hurts nobody for a moment after a turn right beside it, so the rig can get away', () => {
    for (const [returns, cost] of [[false, []], [true, [`understudy ${U.bumpDamage}`]]] as const) {
      // It is about to go home from the floor, and there it hurts nobody. The turn makes the floor its own side again.
      const { g, u } = meet({ way: 1, y: standsAt(1), act: { kind: 'whirl', left: 1, isFalse: false } });
      Object.assign(g.rig, { y: FLOOR - 2.2, grounded: false });
      askFlip(g);
      run(g, DT);
      expect([g.flip.pull, u.act.kind]).toEqual([-1, 'mirror']);
      let t = 0;
      const events = play(g, () => ({ up: t < 0.3 || (returns && t > 0.6) }), () => (t += DT) > 2 || g.rig.mercy > 0);
      expect(hurts(events)).toEqual(cost);
      expect(t).toBeGreaterThan(U.harmless);
    }
  });

  it('it keeps away from the shaft while the rig is up there', () => {
    const { g, u } = meet({}, 20);
    Object.assign(g.rig, { y: CEILING - 1 });
    for (let t = 0; t < 1.5; t += DT) { Object.assign(g.rig, { y: CEILING - 1, vy: 0 }); step(g, NO_INPUT, DT); }
    expect(Math.abs(u.x - 20)).toBeGreaterThan(4);
  });
});

it('a push to the side that also points away brakes no slam in this fight by touch, and does everywhere else and with keys', () => {
  const { g } = meet();
  Object.assign(g.rig, { y: CEILING + 7, grounded: false, slamming: true });
  const elsewhere = plainGame(1, bossAt('understudy'));
  Object.assign(elsewhere.rig, { y: 100, grounded: false, slamming: true });
  const push: Controls = { ...NO_INPUT, left: true, up: true, byScreen: true };
  expect(steadied(g, push)).toEqual({ ...push, up: false });
  for (const [game, keys] of [[elsewhere, push], [g, { ...push, byScreen: false }], [g, { ...push, left: false }]] as const) expect(steadied(game, keys)).toEqual(keys);
  g.rig.slamming = false;
  expect(steadied(g, push)).toEqual(push);
});

describe('the move in this fight', () => {
  it('does not keep the long wait of a turn from right before the fight', () => {
    for (const [wait, then] of [[FLIP.wait, U.flipWait], [3, 3]] as const) {
      const { g, u } = meet({ mode: 'asleep', act: { kind: 'wake', left: U.wakeSeconds } });
      for (let row = CEILING - 4; row < CEILING; row++) setCell(g.world, 20, row, CELL.empty);
      Object.assign(g.rig, { x: 20.5, y: CEILING - 2, grounded: false });
      g.flip.wait = wait;
      step(g, NO_INPUT, DT);
      expect([u.mode, g.flip.wait > wait - 0.1]).toEqual(['asleep', true]);
      play(g, () => ({}), () => u.mode === 'fighting');
      expect(g.flip.wait).toBeGreaterThan(then - 0.7);
      expect(g.flip.wait).toBeLessThanOrEqual(then);
    }
  });

  it('is ready again after a short wait, and nowhere else', () => {
    expect(U.flipWait).toBeLessThan(FLIP.wait / 2);
    const { g, u } = meet();
    askFlip(g);
    run(g, DT);
    expect(g.flip.wait).toBeCloseTo(U.flipWait, 1);
    const other = plainGame(1, bossAt('understudy'));
    Object.assign(other, { bossesBeaten: 4 });
    Object.assign(other.rig, { y: 100 });
    askFlip(other);
    run(other, DT);
    expect(other.flip.wait).toBeCloseTo(FLIP.wait, 1);
    expect(u.mode).toBe('fighting');
  });
});

describe('when they meet in the air', () => {
  it('its feet show what comes, early enough for a driver who needs 0.3 seconds, and it says so', () => {
    for (const guard of ['claws', 'plate'] as const) {
      const { g, u, act } = cross(guard);
      expect(guardOf(u)).toBeNull();
      const events = play(g, () => ({}), () => guardOf(u) !== null);
      expect(guardOf(u)).toBe(guard);
      expect(act.age).toBeLessThanOrEqual(U.showSeconds[1] + DT);
      expect(events).toContainEqual({ kind: 'bossWindup', attack: guard });
      expect(act.meets - act.age).toBeGreaterThan(0.75);
    }
  });

  it('claws slide aside, so a driver who only falls does not touch it, and gets nothing', () => {
    const { g, u } = cross('claws');
    const events = play(g, () => ({ down: true }), () => u.act.kind !== 'cross');
    expect([hurts(events), knocks(events)]).toEqual([[], []]);
  });

  it('claws slide farther from a rig that waits close to a wall, because there is only one side to go to', () => {
    const slides = (x: number): readonly number[] => Array.from({ length: 12 }, (_, i) => {
      const { g, u } = meet(nextGuard('claws'), x, i + 1);
      askFlip(g);
      run(g, 2 * DT);
      return u.act.kind === 'cross' ? Math.abs((u.act.slideTo ?? NaN) - u.x) : NaN;
    });
    for (const x of [1.5, U.cornerTiles - 0.1, WORLD.width - 1.5]) expect(Math.min(...slides(x)), `at column ${x}`).toBeGreaterThan(U.slideTiles[1]);
    for (const x of [U.cornerTiles + 0.1, 20]) expect(Math.max(...slides(x)), `at column ${x}`).toBeLessThan(U.slideTiles[1] + 0.05);
  });

  it('a plate slides like claws, as far and to both sides, and only sometimes comes straight at the rig', () => {
    const slides = (guard: Guard): readonly (number | null)[] => Array.from({ length: 90 }, (_, i) => {
      const { g, u } = meet(nextGuard(guard), 20, i + 1);
      askFlip(g);
      run(g, 2 * DT);
      return u.act.kind === 'cross' && u.act.slideTo !== null ? u.act.slideTo - u.x : null;
    });
    const [claws, plates] = [slides('claws'), slides('plate')];
    expect(claws).not.toContain(null);
    const straight = plates.filter((far) => far === null).length;
    expect([straight > 15, straight < 45]).toEqual([true, true]);
    for (const all of [claws, plates]) {
      const far = all.filter((x) => x !== null);
      for (const side of [-1, 1]) expect(far.filter((x) => x * side > 0).length / far.length).toBeGreaterThan(0.3);
      for (const x of far) expect(Math.abs(x)).toBeGreaterThan(U.slideTiles[0] - 0.05);
      for (const x of far) expect(Math.abs(x)).toBeLessThan(U.slideTiles[1] + 0.05);
    }
  });

  it('a plate that slides hits a driver who goes there without a look, and not one who stays', () => {
    const blind = cross('plate', {}, 20, true);
    const goal = blind.act.slideTo ?? NaN;
    expect(hurts(play(blind.g, () => ({ ...toward(blind.g, goal), down: true }), () => blind.u.act.kind !== 'cross'))).toEqual([`understudy ${U.weightDamage}`]);
    const calm = cross('plate', {}, 20, true);
    expect(hurts(play(calm.g, () => ({}), () => calm.u.act.kind !== 'cross'))).toEqual([]);
  });

  it('claws give way to the weight of a rig that comes down on them', () => {
    const { g, u } = cross('claws');
    const events = play(g, () => ({ ...toward(g, u.x + u.vx * 0.2), down: true }), () => isLying(u));
    expect([hurts(events), knocks(events)]).toEqual([[], ['duel']]);
    // It lies where the rig falls to.
    expect([u.way, g.flip.pull]).toEqual([-1, -1]);
    expect(u.act).toMatchObject({ kind: 'down' });
    if (u.act.kind === 'down') expect(u.act.left).toBeCloseTo(U.downSeconds.duel, 1);
  });

  it('a driver who is late meets its plate instead', () => {
    const { g, u, act } = cross('claws');
    const events = play(g, () => ({ ...toward(g, u.x + u.vx * 0.2), down: act.age > U.lateSeconds[1] }), () => u.act.kind !== 'cross' || g.rig.mercy > 0);
    expect(knocks(events)).toEqual([]);
    expect(hurts(events)).toEqual([`understudy ${U.duelDamage}`]);
  });

  it('but one who came first does not lose to a plate that comes after', () => {
    const { g, u, act } = cross('claws');
    play(g, () => ({ ...toward(g, u.x + u.vx * 0.2), down: true }), () => act.outdone);
    act.age = act.late + 0.01;
    expect(guardOf(u)).toBe('claws');
  });

  it('a slam onto its plate costs as much as its leap, and more than all its other hits', () => {
    const { g, u } = cross('plate');
    const events = play(g, () => ({ down: true }), () => g.rig.mercy > 0);
    expect(hurts(events)).toEqual([`understudy ${U.weightDamage}`]);
    expect(knocks(events)).toEqual([]);
    expect(HARDEST_HITS.understudy).toBe(U.weightDamage);
    for (const other of [U.duelDamage, U.bumpDamage, U.throwDamage, U.rockDamage, U.bombDamage, U.chargeDamage]) expect(other).toBeLessThan(U.weightDamage);
    expect(u.hp).toBe(understudyHealth(g.bossNumber));
  });

  it('its plate hits a rig that only falls, and misses one that gets out of its way', () => {
    const still = cross('plate');
    expect(hurts(play(still.g, () => ({}), () => still.u.act.kind !== 'cross'))).toEqual([`understudy ${U.duelDamage}`]);
    for (const x of [4, 20, 36]) {
      const { g, u } = cross('plate', {}, x);
      const events = play(g, () => toward(g, x < 20 ? 39 : 1), () => u.act.kind !== 'cross');
      expect(hurts(events), `from column ${x}`).toEqual([]);
    }
  });

  it('stays where it is if the driver turns back before it has let go', () => {
    // From high up they are close, so it waits for longer until it lets go. A press right after the first one does not count.
    const { g, u } = meet(nextGuard('plate'));
    Object.assign(g.rig, { y: UP + 5.2, grounded: false });
    askFlip(g);
    run(g, FLIP.sure + 2 * DT);
    expect(u.act).toMatchObject({ kind: 'cross', falls: false });
    askFlip(g);
    run(g, DT);
    expect([g.flip.pull, u.way, u.act.kind]).toEqual([1, -1, 'mirror']);
  });

  it('goes home without a charge if the driver turns back while it falls, so its roof stays closed', () => {
    for (const guard of ['claws', 'plate'] as const) {
      const { g, u } = cross(guard, {}, 8);
      const keys = (): Partial<Controls> => toward(g, 30);
      const acts = new Set<string>();
      play(g, keys, () => u.act.kind === 'cross' && u.act.age > 1);
      askFlip(g);
      const events = play(g, keys, () => { acts.add(u.act.kind); return u.act.kind === 'mirror'; });
      expect([hurts(events), [...acts], u.way, g.flip.pull]).toEqual([[], ['cross', 'whirl', 'leap', 'mirror'], -1, 1]);
    }
  });

  it('goes home and hurts nobody if the driver turns away from its side and back soon', () => {
    for (const wait of [0.02, 0.1, 0.2]) {
      const { g, u } = meet({ way: 1, y: standsAt(1), act: { kind: 'whirl', left: 1, isFalse: false } }, 20);
      u.x = 24;
      askFlip(g);
      run(g, FLIP.sure + wait);
      // It is on its own side now, and may begin its next attack.
      expect([g.flip.pull, ['mirror', 'sign'].includes(u.act.kind)]).toEqual([-1, true]);
      askFlip(g);
      run(g, DT);
      expect([g.flip.pull, u.act.kind], `after ${FLIP.sure + wait} s`).toEqual([1, 'whirl']);
      expect(hurts(play(g, () => ({ left: g.rig.x > u.x, right: g.rig.x < u.x }), () => u.act.kind === 'mirror'))).toEqual([]);
      expect(u.way).toBe(-1);
    }
  });

  it('goes home and hurts nobody if the rig turns over so close to its side that they cannot meet in the air', () => {
    for (const [up, isClose] of [[1.2, true], [3, true], [4.4, true], [6, false]] as const) {
      const { g, u } = meet({ act: { kind: 'mirror', left: 1e9 } });
      Object.assign(g.rig, { y: UP + up, vy: 0, grounded: false });
      askFlip(g);
      run(g, DT);
      expect([g.flip.pull, u.act.kind], `${up} tiles from its side`).toEqual([-1, isClose ? 'whirl' : 'cross']);
      if (isClose) expect(hurts(play(g, () => ({}), () => u.act.kind === 'mirror')), `${up} tiles from its side`).toEqual([]);
    }
  });

  it('never shows the same feet three times in a row', () => {
    const { g, u } = meet();
    const shown: string[] = [];
    for (let i = 0; i < 40; i++) {
      Object.assign(u, { act: { kind: 'mirror', left: 1e9 }, way: g.flip.pull > 0 ? -1 : 1, rocks: [], bombs: [] });
      // As if the last turn began a while ago.
      Object.assign(g.flip, { wait: 0, left: g.flip.pull < 0 ? FLIP.seconds - 1 : 0 });
      Object.assign(g.rig, { y: FLOOR - 7, vy: 0 });
      askFlip(g);
      run(g, DT);
      if (u.act.kind === 'cross') shown.push(u.act.guard === 'claws' ? 'c' : 'p');
    }
    expect(shown.length).toBe(40);
    expect(shown.join('')).not.toMatch(/ccc|ppp/);
    expect(shown.join('')).toMatch(/cc/);
    expect(shown.join('')).toMatch(/pp/);
  });
});

describe('what it makes of a driver who slams without a look at its feet', () => {
  it('that is every slam in the air that does not hit its claws', () => {
    for (const guard of ['plate', 'claws'] as const) {
      // It slides to the left, and the rig goes to the right.
      const { g, u } = cross(guard, {}, 20, true);
      const events = play(g, () => ({ ...toward(g, 23.5), down: true }), () => u.act.kind !== 'cross');
      expect([hurts(events), knocks(events), u.careless], guard).toEqual([[], [], true]);
    }
    const hit = cross('claws', { careless: true });
    play(hit.g, () => ({ ...toward(hit.g, hit.u.x + hit.u.vx * 0.2), down: true }), () => isLying(hit.u));
    expect(hit.u.careless).toBe(false);
  });

  it('it is over once they let a plate pass without a slam, and claws that pass change nothing', () => {
    for (const [guard, before, after] of [['plate', true, false], ['claws', true, true], ['claws', false, false]] as const) {
      const { g, u } = cross(guard, { careless: before }, 20, true);
      play(g, () => toward(g, 39), () => u.act.kind !== 'cross');
      expect(u.careless, `${guard}, ${before} before`).toBe(after);
    }
  });

  it('it brings the plate more often then, and slides as before', () => {
    const plates = (careless: boolean): readonly Extract<Act, { kind: 'cross' }>[] => Array.from({ length: 300 }, (_, seed) => {
      const { g, u } = meet({ careless }, 20, seed + 1);
      askFlip(g);
      run(g, DT);
      return u.act.kind === 'cross' && u.act.guard === 'plate' ? [u.act] : [];
    }).flat();
    expect(plates(false).length / 300).toBeLessThan(0.55);
    const all = plates(true);
    expect(all.length / 300).toBeGreaterThan(0.6);
    // The claws still come often enough for a driver who looks again. They are the way to win.
    expect(all.length / 300).toBeLessThan(0.8);
    // Nobody can count on a side.
    for (const is of [(x: number) => x < 17.1, (x: number) => x > 22.9, Number.isNaN]) expect(all.filter(({ slideTo }) => is(slideTo ?? NaN)).length / all.length).toBeGreaterThan(0.25);
  });

  it('neither a slam onto its roof nor one that hits its plate there changes anything', () => {
    for (const careless of [true, false]) {
      for (const act of [{ kind: 'spent', left: 2 }, { kind: 'rev', left: 2, dir: 1 }] as const) {
        const { g, u } = meet({ careless, wary: careless, way: 1, y: standsAt(1), act: { ...act } });
        Object.assign(g.rig, { y: FLOOR - 7, grounded: false });
        const events = play(g, () => ({ down: true }), () => isLying(u) || g.rig.mercy > 0);
        expect([hurts(events), knocks(events)], act.kind).toEqual(act.kind === 'spent' ? [[], ['roof']] : [[`understudy ${U.chargeDamage}`], []]);
        expect([u.careless, u.wary], act.kind).toEqual([careless, careless]);
      }
    }
  });

  it('it lands beside where the rig stood then, on the side where it is already, and only says so if a charge lies there', () => {
    for (const side of [-1, 1] as const) {
      for (const isMined of [true, false]) {
        const { g, u, act } = cross('plate', {}, 20);
        Object.assign(act, { slideTo: 20 + side * 4 });
        if (isMined) g.charges.push(mineAt(20));
        const events = play(g, () => ({ down: true }), () => u.act.kind !== 'cross');
        expect((u.x - 20) * side).toBeCloseTo(U.besideTiles, 0);
        expect(wasted(events)).toEqual(isMined ? [SAW_IT] : []);
      }
    }
  });

  it('it does not look where it lands beside that, unless a charge has taught it to', () => {
    for (const wary of [false, true]) {
      const { g, u, act } = cross('plate', { wary }, 20);
      Object.assign(act, { slideTo: 24 });
      g.charges.push(mineAt(20 + U.besideTiles));
      const events = play(g, () => ({ down: true }), () => u.act.kind !== 'cross');
      expect([knocks(events), u.careless], `wary: ${wary}`).toEqual([wary ? [] : ['mine'], true]);
    }
  });

  it('it lands beside their charge then, from every place, and on it otherwise', () => {
    for (const x of [0.9, 3, 5, 20, WORLD.width - 5, WORLD.width - 0.9]) {
      for (const slideTo of [null, x < 20 ? x + 4 : x - 4, x < 20 ? Math.max(1.5, x - 4) : Math.min(WORLD.width - 1.5, x + 4)]) {
        for (const down of [true, false]) {
          const { g, u, act } = cross('plate', {}, x);
          Object.assign(act, { slideTo });
          g.charges.push(mineAt(x));
          const events = play(g, () => ({ down }), () => u.act.kind !== 'cross');
          expect(knocks(events), `from column ${x} to ${slideTo}, slams: ${down}`).toEqual(down ? [] : ['mine']);
          expect(wasted(events), `from column ${x} to ${slideTo}, slams: ${down}`).toEqual(down ? [SAW_IT] : []);
        }
      }
    }
  });
});

it('a rig that flies toward it and turns over in the air has as much time to get out of its way as any other', () => {
  let early = 0;
  for (const up of [0.7, 0.8, 0.9, 1, 1.1, 1.2]) {
    for (let seed = 1; seed <= 6; seed++) {
      /** The driver sees its feet after 0.3 seconds, and then goes to this side. */
      const go = (side: 'left' | 'right'): readonly string[] => {
        const { g, u } = meet({}, 20, seed);
        run(g, up, { up: true });
        askFlip(g);
        run(g, DT);
        const { act } = u;
        if (act.kind !== 'cross') throw new Error('it did not turn over');
        return hurts(play(g, () => ({ [side]: act.age > act.shows + 0.3 }), () => {
          if (act.age < U.harmless && Math.abs(g.rig.y - u.y) < U.halfHeight) early += 1;
          return u.act !== act;
        }));
      };
      expect([go('left'), go('right')], `${up} s up, seed ${seed}`).toContainEqual([]);
    }
  }
  // Some of them are there before its feet can hurt.
  expect(early).toBeGreaterThan(100);
});

it('a rig that flies toward it and turns over in the air can still slam into its claws', () => {
  for (const up of [0.4, 0.5, 0.6, 0.7]) {
    const { g, u } = meet(nextGuard('claws'));
    run(g, up, { up: true });
    askFlip(g);
    run(g, 2 * DT);
    if (u.act.kind === 'cross') Object.assign(u.act, { slideTo: null });
    expect(knocks(play(g, () => ({ down: true }), () => u.act.kind !== 'cross')), `${up} s up`).toEqual(['duel']);
  }
});

describe('where it lands', () => {
  /** The rig turns over in this column, on the floor or at the end of a turn on the ceiling. The driver pushes no key. Charges lie in these columns. */
  function lands(x: number, charges: readonly number[], { way = 1, off = 0, guard = 'claws', own = false, on = way, seed = 1, wary = true }: { way?: 1 | -1; off?: number; guard?: Guard; own?: boolean; on?: 1 | -1; seed?: number; wary?: boolean } = {}) {
    const at = Math.min(LAST, Math.max(FIRST, x + off));
    const { g, u } = meet({ ...nextGuard(guard), wary, x: at, way: way > 0 ? -1 : 1, y: standsAt(way > 0 ? -1 : 1), rigWay: way }, x, seed);
    const y = on > 0 ? DOWN : UP;
    Object.assign(g.rig, { y: way > 0 ? DOWN : UP });
    Object.assign(g.flip, { pull: way, left: way > 0 ? 0 : DT });
    if (own) u.bombs.push(...charges.map((c): Bomb => ({ x: c, y, vy: 0, on, fuse: 9 })));
    else g.charges.push(...charges.map((c) => mineAt(c, { y, on, fuse: 9 })));
    if (way > 0) askFlip(g);
    run(g, 2 * DT);
    expect([u.act.kind, u.way]).toEqual(['cross', way > 0 ? -1 : 1]);
    let fastest = 0;
    const events = play(g, () => ({}), () => { if (u.act.kind === 'cross') fastest = Math.max(fastest, Math.abs(u.vx)); return u.act.kind !== 'cross'; });
    expect(u.way).toBe(way);
    const { x: column } = events.find((e) => e.kind === 'understudyLanded')!;
    return { g, u, column, fastest, knocks: knocks(events), wasted: wasted(events) };
  }
  /** Its middle does not get closer to the walls than this. */
  const [FIRST, LAST] = [1.5, WORLD.width - 1.5];
  /** From the left wall to the right one. */
  const COLUMNS = [0.4, 1.1, 2.3, 4.6, 8, 14, 20, 26, 32, 35.4, 37.7, 38.9, 39.6];

  it('it is always where the rig stood, or as close to that as the wall lets it, also from far away', () => {
    for (const x of COLUMNS) {
      for (const way of [1, -1] as const) {
        for (const off of [-3, 0, 3]) {
          for (const guard of ['claws', 'plate'] as const) expect(lands(x, [], { way, off, guard, wary: false }).column, `from ${x}, ${way}, ${off} tiles beside, ${guard}`).toBeCloseTo(Math.min(LAST, Math.max(FIRST, x)), 6);
        }
      }
    }
  });

  it('it stops there, also at a wall and after a long way back, and then it follows the rig as always', () => {
    for (const x of COLUMNS) {
      for (const off of [0, 3, -10, 10, -20, 20]) {
        const where = `from ${x}, ${off} tiles beside`;
        const { g, u, column, fastest } = lands(x, [], { off, wary: false });
        expect(u.vx, where).toBeCloseTo(0, 6);
        // It does not push against the wall either.
        if (Math.abs(off) <= 3) expect(fastest, where).toBeLessThan(U.slideSpeed + U.backSpeed);
        // On its way back it can hit the rig, and that throws the rig aside.
        Object.assign(g.rig, { x: column, vx: 0 });
        run(g, 0.3);
        expect(Math.abs(u.x - column), where).toBeLessThan(0.05);
        const dir = x < 20 ? 1 : -1;
        g.rig.x = column + dir * 6;
        run(g, 0.5);
        expect((u.x - column) * dir, where).toBeGreaterThan(1.5);
      }
    }
  });

  it('a wary one sees every charge that it would land on, and no other: at both walls, on the floor and on the ceiling, its own too', () => {
    let seen = 0;
    let i = 0;
    for (const x of COLUMNS) {
      for (let charge = Math.max(0.4, x - 5); charge < Math.min(WORLD.width - 0.4, x + 5); charge += 0.35) {
        i += 1;
        const how = { way: i % 2 > 0 ? 1 : -1, off: [0, 2.5, -2.5][i % 3] ?? 0, guard: i % 5 < 3 ? 'claws' : 'plate', own: i % 4 < 2, seed: 1 + (i % 7) } as const;
        const where = `from ${x}, a charge at ${charge.toFixed(2)}, ${JSON.stringify(how)}`;
        const before = lands(x, [charge], { ...how, wary: false });
        const isHit = Math.abs(charge - Math.min(LAST, Math.max(FIRST, x))) < U.mineReach;
        expect(before.knocks, where).toEqual(isHit ? [how.own ? 'own' : 'mine'] : []);
        const now = lands(x, [charge], how);
        expect([now.knocks, now.wasted], where).toEqual([[], isHit ? [SAW_IT] : []]);
        // It goes no farther away than it has to.
        expect(Math.abs(now.column - charge), where).toBeGreaterThanOrEqual(U.mineReach);
        expect(Math.abs(now.column - before.column), where).toBeLessThan(isHit ? U.mineReach * 2 + 0.2 : 0.001);
        if (isHit) seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(80);
  });

  it('a wary one does not step from one charge onto another', () => {
    for (const x of [0.6, 20, WORLD.width - 0.6]) {
      for (const beside of [1.8, 3, U.besideTiles]) {
        const charges = [x, x - beside, x + beside].filter((c) => c > 0.3 && c < WORLD.width - 0.3);
        for (const own of [false, true]) {
          const { column, knocks: how, wasted: why } = lands(x, charges, { own });
          expect([how, why], `from ${x}, with others ${beside} tiles beside`).toEqual([[], [SAW_IT]]);
          expect(Math.min(...charges.map((c) => Math.abs(c - column)))).toBeGreaterThanOrEqual(U.mineReach);
        }
      }
    }
  });

  it('a charge on the other side of the chamber is not in its way, so it does not look at that', () => {
    for (const x of [0.6, 20]) {
      for (const own of [false, true]) {
        for (const way of [1, -1] as const) {
          const { column, knocks: how, wasted: why } = lands(x, [x], { way, own, on: way > 0 ? -1 : 1 });
          expect([how, why], `from ${x}, ${way}, own: ${own}`).toEqual([[], []]);
          expect(column).toBeCloseTo(Math.max(FIRST, x), 6);
        }
      }
    }
  });
});

describe('a charge that the driver leaves behind', () => {
  it('waits for it, goes off when it lands there, and knocks it over', () => {
    const { g, u } = cross('plate');
    const charge = mineAt(20.5);
    g.charges.push(charge);
    run(g, 0.2, { right: true });
    // Its fuse does not burn meanwhile.
    expect(isBossBait(g, charge)).toBe(true);
    expect(charge.fuse).toBe(1.5);
    const events = play(g, () => ({ right: true }), () => isLying(u));
    expect(knocks(events)).toEqual(['mine']);
    expect([u.way, u.y]).toEqual([1, standsAt(1)]);
    // The rig is on the other side, so it lies for longer.
    if (u.act.kind === 'down') expect(u.act.left).toBeCloseTo(U.mineSeconds, 1);
    run(g, 0.1);
    expect(g.charges).toEqual([]);
  });

  it('does nothing if it lies too far from where it lands', () => {
    const { g, u } = cross('plate');
    g.charges.push(mineAt(20 + U.mineReach + U.slideTiles[1] + 2));
    expect(knocks(play(g, () => ({ right: true }), () => u.act.kind !== 'cross'))).toEqual([]);
  });

  it('works from every place, whatever the Understudy shows and however far it slides', () => {
    for (const x of [0.9, 3, 20, WORLD.width - 0.9]) {
      for (const guard of ['claws', 'plate'] as const) {
        for (let seed = 1; seed <= 6; seed++) {
          const { g, u } = meet(nextGuard(guard), x, seed);
          g.charges.push(mineAt(x));
          askFlip(g);
          expect(knocks(play(g, () => ({}), () => isLying(u) || u.act.kind === 'mirror' && g.flip.pull < 0 && g.flip.left < 2)), `${guard} from column ${x}, seed ${seed}`).toEqual(['mine']);
        }
      }
    }
  });

  it('works from a corner too, where it slides the farthest', () => {
    for (const [x, dir] of [[2, 1], [WORLD.width - 2, -1]] as const) {
      for (const meets of U.meetSeconds) {
        // It comes all the way back, so a charge on the other side of the rig works too.
        for (const far of [0, 1.2]) {
          const { g, u, act } = cross('claws', {}, x);
          Object.assign(act, { slideTo: x + dir * U.cornerSlide[1], meets });
          g.charges.push(mineAt(x - dir * far));
          expect(knocks(play(g, () => ({}), () => u.act.kind !== 'cross')), `from column ${x}, a charge ${far} tiles away, they meet after ${meets} s`).toEqual(['mine']);
        }
      }
    }
  });

  it('works only once if its feet showed claws first, and then it lands beside the next one and says so, whatever they show, until a slam hits its claws', () => {
    for (const own of [false, true]) {
      const { g, u } = cross('claws', { wary: false }, 20);
      if (own) u.bombs.push({ x: 20, y: DOWN, vy: 0, on: 1, fuse: 9 }); else g.charges.push(mineAt(20));
      // The driver keeps away, with no slam.
      expect(knocks(play(g, () => toward(g, 39), () => isLying(u))), `own: ${own}`).toEqual([own ? 'own' : 'mine']);
      expect(u.wary).toBe(true);
    }
    for (const guard of ['claws', 'plate'] as const) {
      const { g, u } = cross(guard, { wary: true });
      g.charges.push(mineAt(20));
      const events = play(g, () => toward(g, 39), () => u.act.kind !== 'cross');
      expect([knocks(events), wasted(events), u.wary], guard).toEqual([[], [SAW_IT], true]);
    }
    const hit = cross('claws', { wary: true });
    hit.g.charges.push(mineAt(20));
    expect(knocks(play(hit.g, () => ({ ...toward(hit.g, hit.u.x + hit.u.vx * 0.2), down: true }), () => isLying(hit.u)))).toEqual(['duel']);
    expect(hit.u.wary).toBe(false);
  });

  it('teaches it nothing if its feet showed the plate first, because to keep away is right then', () => {
    const { g, u } = cross('plate');
    g.charges.push(mineAt(20));
    expect(knocks(play(g, () => ({ right: true }), () => isLying(u)))).toEqual(['mine']);
    expect(u.wary).toBe(false);
  });

  it('works no more than three times for a driver who hides in a corner and never slams', () => {
    for (const [home, spot] of [[WORLD.width - 0.6, WORLD.width - 0.6], [0.6, 2.6]] as const) {
      for (let seed = 1; seed <= 4; seed++) {
        const { g, u } = meet({}, home, seed);
        let worked = 0;
        for (let turn = 0; turn < 10; turn++) {
          Object.assign(u, { act: { kind: 'mirror', left: 1e9 }, x: home, way: -1, y: standsAt(-1), rigWay: 1 });
          Object.assign(g.flip, { pull: 1, wait: 0, left: 0 });
          Object.assign(g.rig, { x: home, y: DOWN, vx: 0, vy: 0, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
          g.charges.splice(0, g.charges.length, mineAt(spot));
          askFlip(g);
          run(g, DT);
          if (knocks(play(g, () => toward(g, home), () => u.act.kind !== 'cross')).includes('mine')) worked += 1;
        }
        // The same feet come twice in a row at most, so claws come at the third turn or sooner.
        expect(worked, `in the corner at ${home}, seed ${seed}`).toBeGreaterThan(0);
        expect(worked, `in the corner at ${home}, seed ${seed}`).toBeLessThan(4);
      }
    }
  });

  it('costs a driver nothing who sees the claws and is too far away or too late', () => {
    const { g, u } = cross('claws');
    play(g, () => toward(g, 1), () => u.act.kind !== 'cross');
    expect([u.wary, u.careless]).toEqual([false, false]);
  });

  it('fools it nowhere else once it looks: it lands where the rig stood if nothing lies there', () => {
    for (const far of [-U.besideTiles, U.besideTiles]) {
      const { g, u } = cross('claws', { wary: true }, 20);
      g.charges.push(mineAt(20 + far));
      const events = play(g, () => ({}), () => u.act.kind !== 'cross');
      expect([knocks(events), wasted(events)], `${far} tiles beside`).toEqual([[], []]);
      expect(u.x).toBeCloseTo(20, 0);
    }
  });

  it('works if it lies within 1.6 tiles of where the Understudy lands, and not farther away', () => {
    for (const [far, how] of [[1.45, ['mine']], [1.75, []], [-1.45, ['mine']], [-1.75, []]] as const) {
      const { g } = cross('plate');
      g.charges.push(mineAt(20 + far));
      expect(knocks(play(g, () => ({ right: true }), () => understudyOf(g).act.kind !== 'cross')), `${far} tiles away`).toEqual(how);
    }
  });

  it('works for a shorter time each time, until nobody can come over in time', () => {
    const times: number[] = [];
    for (let fooled = 0; fooled < 9; fooled++) {
      const { g, u } = cross('plate', { fooled });
      g.charges.push(mineAt(20));
      play(g, () => ({ right: true }), () => isLying(u));
      expect(u.fooled).toBe(fooled + 1);
      if (u.act.kind === 'down') times.push(u.act.left);
    }
    expect(times[0]).toBeCloseTo(U.mineSeconds, 1);
    // The second one is hardly more than half as good, and from the fourth one on, there is no time to come over.
    expect(times[1]).toBeCloseTo(3.74, 1);
    expect(times[2]).toBeCloseTo(2.06, 1);
    expect(times[3]).toBeCloseTo(1.8, 1);
    expect(times.at(-1)).toBeCloseTo(U.leastDown, 1);
  });

  it('never shortens how long it lies after a slam, because an item must not make a fight harder', () => {
    const lies = (fooled: number, endsInTheAir = false): number => {
      const { g, u } = cross('claws', { fooled });
      play(g, () => ({ ...toward(g, u.x + u.vx * 0.2), down: true }), () => u.act.kind === 'flung');
      if (endsInTheAir) g.flip.left = DT;
      play(g, () => ({}), () => isLying(u));
      expect(u.way === g.flip.pull).toBe(!endsInTheAir);
      return u.act.kind === 'down' ? u.act.left : NaN;
    };
    // If the turn ends while it flies, it lies on the other side, but no longer than usual.
    expect(lies(0, true)).toBeCloseTo(U.downSeconds.duel, 1);
    for (const fooled of [0, 2, 20]) expect(lies(fooled), `after ${fooled} charges`).toBeCloseTo(U.downSeconds.duel, 1);
    expect(U.leastDown).toBeGreaterThan(U.rattleSeconds + 0.5);
  });

  it('can be one of its own too, if the driver turns over while that lies there', () => {
    const own: Bomb = { x: 20.3, y: DOWN, vy: 0, on: 1, fuse: 0.3 };
    const { g, u } = cross('plate', { bombs: [own] });
    // It takes longer than that to come down.
    run(g, 0.5, { right: true });
    expect(u.bombs).toHaveLength(1);
    expect(knocks(play(g, () => ({ right: true }), () => isLying(u)))).toEqual(['own']);
    expect(u.bombs).toEqual([]);
  });

  it('burns as usual on the side where it stands already, and does nothing to it there', () => {
    const { g, u } = meet({ way: -1 });
    const charge = mineAt(20, { on: -1, y: UP });
    expect(isBossBait(g, charge)).toBe(false);
    expect(isBossBait(g, mineAt(20))).toBe(true);
    expect(u.hp).toBe(understudyHealth(g.bossNumber));
  });
});

/** It lies on its back under the rig, for so many seconds. */
function lying(left: number = U.downSeconds.duel, over: Partial<Understudy> = {}): { readonly g: Game; readonly u: Understudy } {
  const { g, u } = meet({ way: 1, y: standsAt(1), act: { kind: 'down', left }, ...over });
  Object.assign(g.rig, { y: FLOOR - U.lyingHeight - RIG.halfHeight, grounded: true });
  run(g, DT);
  return { g, u };
}

describe('on its back', () => {
  it('the drill hurts it, on the floor and on the ceiling', () => {
    const { g, u } = lying();
    expect(g.rig.onBoss).toBe(true);
    run(g, 1, { down: true });
    const lost = understudyHealth(g.bossNumber) - u.hp;
    expect(lost).toBeGreaterThan(50);

    const other = lying(U.downSeconds.duel, { way: -1, y: standsAt(-1), rigWay: -1 });
    Object.assign(other.g.flip, { pull: -1, left: 4, by: 'driver' });
    Object.assign(other.g.rig, { y: CEILING + U.lyingHeight + RIG.halfHeight, vy: 0 });
    run(other.g, DT);
    expect(other.g.rig.onBoss).toBe(true);
    run(other.g, 1, { down: true });
    expect(understudyHealth(g.bossNumber) - other.u.hp).toBeCloseTo(lost, -1);
  });

  it('a charge hurts it, once every three seconds', () => {
    const { g, u } = lying();
    blastBoss(g, u.x, u.y, 2, 140);
    blastBoss(g, u.x, u.y, 2, 140);
    expect(understudyHealth(g.bossNumber) - u.hp).toBeCloseTo(140, 6);
  });

  it('it throws off a rig that is still there at the end, and rattles long enough before', () => {
    const { g, u } = lying(1.5);
    const events = play(g, () => ({ down: true }), () => u.act.kind !== 'down');
    expect(hurts(events)).toEqual([`understudy ${U.throwDamage}`]);
    expect(U.rattleSeconds).toBeGreaterThanOrEqual(0.75);
    // The arrow points at it for as long as it rattles, and not before.
    const early = lying(U.rattleSeconds + 0.1);
    expect(dangerAt(early.g)).toBeNull();
    const late = lying(U.rattleSeconds - 0.1);
    expect(dangerAt(late.g)).toMatchObject({ x: late.u.x });
  });

  it('a rig that goes when it rattles gets away, and then it goes home', () => {
    const { g, u } = lying(U.rattleSeconds);
    const events = [...run(g, 0.3), ...play(g, () => ({ right: true, up: g.rig.onBoss }), () => u.act.kind === 'mirror', 5)];
    expect(hurts(events)).toEqual([]);
    expect(events).toContainEqual({ kind: 'bossWindup', attack: 'whirl' });
    expect([u.way, u.y]).toEqual([-1, standsAt(-1)]);
  });

  it('takes its rocks and charges out of the way', () => {
    const { g, u } = cross('plate', { rocks: [{ x: 33, y: CEILING + 1, vy: 0, dust: 0.4, isTorn: false }], bombs: [{ x: 35, y: CEILING + 1, vy: 0, on: null, fuse: 1 }] });
    Object.assign(u, { rocks: [{ x: 33, y: FLOOR - 1, vy: 0, dust: 3, isTorn: false }], bombs: [{ x: 35, y: DOWN, vy: 0, on: 1, fuse: 9 }] });
    g.charges.push(mineAt(20));
    play(g, () => ({ right: true }), () => isLying(u));
    expect([u.rocks, u.bombs]).toEqual([[], []]);
  });

  it('its end is the win, but not for a rig that was lost in the same moment', () => {
    const { g, u } = lying(4, { hp: 5 });
    run(g, 0.3, { down: true });
    expect([u.mode, g.status.kind]).toEqual(['fallen', 'won']);
    const lost = lying(4, { hp: 5 });
    lost.g.status = { kind: 'wrecked', cause: 'rocks' };
    blastBoss(lost.g, lost.u.x, lost.u.y, 2, 140);
    expect([lost.u.mode, lost.g.status.kind]).toEqual(['fighting', 'wrecked']);
  });
});

/** Everything that it starts in so many seconds, while the rig drives around without being hurt. */
function story(seed: number, seconds: number, hp?: number): { readonly kinds: readonly string[]; readonly g: Game } {
  const { g, u } = meet({ act: { kind: 'mirror', left: 0.5 }, ...(hp !== undefined && { hp }) }, 20, seed);
  const kinds: string[] = [];
  let last: Act | null = null;
  for (let t = 0; t < seconds; t += DT) {
    Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g), mercy: 1 });
    step(g, { ...NO_INPUT, right: t % 12 < 3, left: t % 12 > 6 && t % 12 < 9 }, DT);
    g.events.length = 0;
    if (u.act === last) continue;
    last = u.act;
    if (u.act.kind === 'sign') kinds.push(u.act.trick);
    if (u.act.kind === 'whirl' && u.way !== g.flip.pull) kinds.push(u.act.isFalse ? 'false' : 'real');
  }
  return { kinds, g };
}

describe('what it does from its own side', () => {
  it('changes, and it never does the same more than twice in a row', () => {
    const { kinds } = story(3, 150);
    expect(new Set(kinds)).toEqual(new Set(['rocks', 'bombs', 'dash']));
    expect(kinds.join(' ')).not.toMatch(/(\w+) \1 \1/);
    expect(kinds.join(' ')).toMatch(/(\w+) \1/);
  });

  it('has a sign of at least 0.75 seconds each', () => {
    for (const seconds of [...Object.values(U.signSeconds), dash(20).left, U.whirlSeconds[0], U.revSeconds, U.rattleSeconds]) expect(seconds).toBeGreaterThanOrEqual(0.75);
  });

  it('shakes rocks loose over the whole width, except for gaps, one of them close to the rig', () => {
    const { g, u } = meet({ act: { kind: 'sign', trick: 'rocks', left: DT / 2, dir: 1 } });
    for (let i = 0; i < 30; i++) {
      Object.assign(u, { rocks: [], act: { kind: 'sign', trick: 'rocks', left: DT / 2, dir: 1 } });
      Object.assign(g.rig, { x: 1 + (i / 29) * (WORLD.width - 2) });
      run(g, DT);
      expect(u.rocks.length).toBeGreaterThan(12);
      const isFree = (x: number): boolean => u.rocks.every((rock) => Math.abs(rock.x - x) > U.rockRadius + RIG.halfWidth);
      const near = Array.from({ length: 101 }, (_, k) => (k - 50) / 10).filter((off) => g.rig.x + off > 0.4 && g.rig.x + off < WORLD.width - 0.4 && isFree(g.rig.x + off));
      expect(near.length, `at column ${g.rig.x.toFixed(1)}`).toBeGreaterThan(0);
      // One falls right onto the rig, so nobody can stand still.
      expect(u.rocks.some((rock) => Math.abs(rock.x - g.rig.x) < 0.01), `at column ${g.rig.x.toFixed(1)}`).toBe(true);
      // Dust comes first, so the driver sees where they fall.
      for (const { dust } of u.rocks) expect(dust).toBeGreaterThanOrEqual(U.rockDust - DT);
    }
  });

  it('a rock hurts a rig under it once, and is gone', () => {
    const { g, u } = meet({ rocks: [{ x: 20, y: CEILING + 1, vy: 0, dust: 0.2, isTorn: false }] });
    const events = run(g, 2);
    expect(hurts(events)).toEqual([`rocks ${U.rockDamage}`]);
    expect(u.rocks).toEqual([]);
  });

  it('its charges fall to the side of the rig, and go off after 0.9 seconds there', () => {
    for (const off of [0, U.bombReach + RIG.halfWidth + 0.1]) {
      const { g, u } = meet({ bombs: [{ x: 20 + off, y: CEILING + 2, vy: 0, on: null, fuse: U.bombLies }] });
      until(g, () => u.bombs[0]?.on === 1);
      const start = g.playTime;
      const events = play(g, () => ({}), () => u.bombs.length === 0);
      expect(g.playTime - start).toBeCloseTo(U.bombLies, 1);
      expect(events.some((e) => e.kind === 'bombBurst')).toBe(true);
      expect(hurts(events)).toEqual(off === 0 ? [`bomb ${U.bombDamage}`] : []);
    }
  });

  it('throws its charges, so they are on the other side after about a second, whichever way it stands', () => {
    for (const pull of [1, -1] as const) {
      const { g, u } = meet({ act: { kind: 'bombs', count: 1, next: 0 }, way: pull > 0 ? -1 : 1, y: standsAt(pull > 0 ? -1 : 1), rigWay: pull });
      Object.assign(g.flip, { pull, left: pull < 0 ? 5 : 0, by: 'driver' });
      run(g, DT);
      const start = g.playTime;
      play(g, () => ({}), () => u.bombs[0]?.on === pull);
      expect(g.playTime - start).toBeLessThan(1.1);
      // Not sooner either, or there is less time to go away.
      expect(g.playTime - start).toBeGreaterThan(0.94);
    }
  });

  it('drops two charges, and three once it is half beaten', () => {
    for (const [hp, count] of [[1_000, 2], [200, 3]] as const) {
      const { g, u } = meet({ hp, act: { kind: 'sign', trick: 'bombs', left: DT / 2, dir: 1 } });
      const seen = new Set<Bomb>();
      Object.assign(g.rig, { mercy: 9 });
      play(g, () => ({}), () => { for (const bomb of u.bombs) seen.add(bomb); return u.act.kind === 'mirror'; });
      expect(seen.size).toBe(count);
    }
  });

  /** It has just begun the sign of a dash over a rig in this column. */
  function dash(x: number, { from = 1, slow = false, over = {} }: { readonly from?: number; readonly slow?: boolean; readonly over?: Partial<Understudy> } = {}) {
    for (let seed = from; ; seed++) {
      const { g, u } = meet({ act: { kind: 'mirror', left: DT / 2 }, ...structuredClone(over) }, x, seed);
      if (slow) { g.cargo[0] = 60; g.upgrades.engine = 0; }
      run(g, DT);
      if (u.act.kind === 'sign' && u.act.trick === 'dash') return { g, u, seed, dir: u.act.dir, left: u.act.left };
    }
  }

  it('rolls back before a dash, shoots over the rig, and tears rocks loose only in front of where it starts', () => {
    const { g, u, dir } = dash(20);
    const first = u.x;
    // The arrows on the ground know from the first moment where it will be.
    const says: number[] = [];
    play(g, () => ({}), () => { if (u.act.kind === 'sign') says.push(dashStart(g, u, u.act)); return u.act.kind === 'dash'; });
    const start = u.x;
    for (const x of says) expect(Math.abs(x - start)).toBeLessThan(0.1);
    expect((first - start) * dir).toBeCloseTo(U.dashRunUp, 0);
    const torn = new Set<Understudy['rocks'][number]>();
    play(g, () => ({}), () => { for (const rock of u.rocks) torn.add(rock); return u.act.kind === 'mirror'; });
    expect((u.x - start) * dir).toBeGreaterThan(U.dashTiles[0] - 0.5);
    expect(torn.size).toBeGreaterThan(8);
    for (const rock of torn) expect([rock.isTorn, rock.dust, (rock.x - start) * dir > 0.3]).toEqual([true, 0, true]);
  });

  it.each([['a quick rig', false], ['a slow rig with a full bay', true]] as const)('a dash hits %s that stays, and not one that goes behind it 0.3 seconds after the sign', (_, slow) => {
    let from = 1;
    for (const x of [1, 3, 5, 12, 20, 28, 35, 37, 39]) {
      const { seed } = dash(x, { from, slow });
      const hits = [false, true].map((goes) => {
        const { g, u, dir } = dash(x, { from: seed, slow });
        const signs = g.playTime;
        const goesOn = (): boolean => goes && g.playTime > signs + 0.3 && (u.act.kind === 'sign' || (g.rig.x - u.x) * dir > -1);
        let hasTorn = false;
        const isOver = (): boolean => {
          const torn = u.rocks.some(({ isTorn }) => isTorn);
          hasTorn ||= torn;
          return hasTorn && !torn && u.act.kind !== 'dash';
        };
        return hurts(play(g, () => (goesOn() ? toward(g, u.x - dir * 1.9) : {}), isOver));
      });
      expect(hits[0], `at column ${x}`).toEqual([`dash ${U.dashDamage}`]);
      expect(hits[1], `at column ${x}`).toEqual([]);
      from = seed + 1;
    }
  });

  it('rolls back for longer if the rig is slow, and only once the last loose rock is down', () => {
    const quick = dash(20).left;
    expect(dash(20, { slow: true }).left).toBeGreaterThan(quick + 0.2);
    const { g, u, left, dir } = dash(20, { over: { rocks: [{ x: 5, y: CEILING + 0.3, vy: 0, dust: 0.5, isTorn: false }] } });
    // Half a second of dust, and then a fall of about 1.4 seconds.
    expect(left - quick).toBeCloseTo(1.9, 0);
    const first = u.x;
    play(g, () => ({}), () => u.rocks.length === 0);
    expect(Math.abs(u.x - first)).toBeLessThan(0.5);
    play(g, () => ({}), () => u.act.kind === 'dash');
    expect((first - u.x) * dir).toBeCloseTo(U.dashRunUp, 0);
  });

  it('dashes into the corner if a wall is near, and the corner comes down', () => {
    for (const [x, dir] of [[0.6, -1], [4, -1], [36, 1], [39.4, 1]] as const) {
      for (let i = 0, from = 1; i < 4; i++) {
        const { g, u, dir: way, seed } = dash(x, { from });
        from = seed + 1;
        expect(way).toBe(dir);
        const far: number[] = [];
        play(g, () => ({}), () => { far.push(...u.rocks.map((rock) => (dir > 0 ? WORLD.width - rock.x : rock.x))); return u.act.kind === 'mirror'; });
        expect(Math.min(...far)).toBeLessThan(RIG.halfWidth + U.rockRadius);
      }
    }
  });

  it('drops charges and dashes only from over the rig. From farther away it shakes rocks loose, after a wait, and not a third time', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { g, u } = meet({ act: { kind: 'mirror', left: DT / 2 }, x: 30 }, 20, seed);
      const signs: string[] = [];
      let at = 0;
      let last: Act | null = null;
      play(g, () => ({}), () => {
        u.x = 30;
        g.rig.mercy = 1;
        if (u.act !== last && u.act.kind === 'sign') { signs.push(u.act.trick); at ||= g.playTime; }
        last = u.act;
        return g.playTime > 15;
      });
      expect(signs).toEqual(['rocks', 'rocks']);
      expect(at).toBeGreaterThan(U.overSeconds - 0.1);
      // Once the rig is under it, it goes on at once, with something else.
      u.x = g.rig.x;
      const start = g.playTime;
      play(g, () => ({}), () => u.act.kind === 'sign');
      expect(g.playTime - start).toBeLessThan(U.restSeconds[1] + 0.1);
      expect(u.act.kind === 'sign' ? u.act.trick : null).not.toBe('rocks');
    }
  });

  it('starts nothing that the end of a turn would cut short', () => {
    const { g, u } = meet({ way: 1, y: standsAt(1), rigWay: -1, act: { kind: 'mirror', left: DT / 2 } });
    Object.assign(g.flip, { pull: -1, left: 2.2, by: 'driver' });
    Object.assign(g.rig, { y: UP });
    run(g, 0.5);
    expect(u.act.kind).toBe('mirror');
  });

  it('keeps what flies between the floor and the ceiling, also if gravity turns over while it is fast', () => {
    const { g, u } = meet({ rocks: [{ x: 5, y: CEILING + 0.6, vy: -9, dust: 0, isTorn: false }], bombs: [{ x: 9, y: CEILING + 0.6, vy: -9, on: null, fuse: 9 }] });
    for (let t = 0; t < 0.5; t += DT) {
      run(g, DT);
      for (const { y } of [...u.rocks, ...u.bombs]) expect(y).toBeGreaterThanOrEqual(CEILING);
    }
    expect([...u.rocks, ...u.bombs].map(({ vy }) => vy > 0)).toEqual([true, true]);
  });

  it('drops what has not come loose yet when the rig turns over', () => {
    const { g, u } = meet({ rocks: [{ x: 5, y: CEILING + 0.3, vy: 0, dust: 0.5, isTorn: false }, { x: 8, y: CEILING + 5, vy: 3, dust: 0, isTorn: false }] });
    askFlip(g);
    run(g, DT);
    expect(u.rocks.map(({ x }) => x)).toEqual([8]);
  });
});

describe('half beaten', () => {
  const HALF = U.hp * U.halfShare;

  it('it turns over by itself or pretends to, and does not before', () => {
    expect(story(2, 80, U.hp).kinds.filter((kind) => kind === 'real' || kind === 'false')).toEqual([]);
    const { kinds } = story(2, 150, HALF - 1);
    expect(new Set(kinds)).toEqual(new Set(['rocks', 'bombs', 'dash', 'real', 'false']));
  });

  it('does that after every other attack, sometimes twice in a row, and never three times', () => {
    const signs = [2, 3, 4].map((seed) => story(seed, 120, HALF - 1).kinds.map((kind) => (kind === 'real' || kind === 'false' ? 'w' : 'a')).join(''));
    for (const text of signs) expect(text).not.toMatch(/aa|www/);
    expect(signs.join(' ')).toMatch(/ww/);
  });

  it('rests for less time', () => {
    const rest = (hp: number): number => {
      const { g, u } = meet({ hp, act: { kind: 'dash', left: 0, dir: 1, toRock: 1 } });
      run(g, DT);
      return u.act.kind === 'mirror' ? u.act.left : NaN;
    };
    expect(rest(HALF - 1)).toBeCloseTo(rest(HALF + 1) * U.hastyShare, 1);
  });

  it('a real one brings it down on the rig, for as much as a slam onto its plate', () => {
    const { g, u } = meet({ hp: HALF - 1, act: { kind: 'whirl', left: 0.3, isFalse: false } });
    const events = play(g, () => ({}), () => u.way === 1 && u.act.kind !== 'leap');
    expect(hurts(events)).toEqual([`understudy ${U.weightDamage}`]);
    // It got what it came for, so it goes home, and its roof is not open.
    expect(u.act).toMatchObject({ kind: 'whirl', isFalse: false });
    play(g, () => ({}), () => u.act.kind === 'mirror');
    expect(u.way).toBe(-1);
  });

  it('it does not look where it lands then, also if a charge has taught it to', () => {
    for (const wary of [false, true]) {
      const { g, u } = meet({ hp: HALF - 1, wary, act: { kind: 'whirl', left: 0.3, isFalse: false } });
      g.charges.push(mineAt(20, { fuse: 9 }));
      expect(knocks(play(g, () => ({}), () => u.way === 1 && u.act.kind !== 'leap')), `wary: ${wary}`).toEqual(['mine']);
      // It did not learn that from claws.
      expect(u.wary).toBe(wary);
    }
  });

  it('a turn against its leap does not stop it: it hits a rig in its way, and its roof does not open', () => {
    for (const [aside, cost] of [[0, [`understudy ${U.weightDamage}`]], [3.5, []]] as const) {
      const { g, u } = meet({ hp: HALF - 1, act: { kind: 'whirl', left: DT / 2, isFalse: false } });
      g.rig.x = 20 + aside;
      run(g, 2 * DT);
      expect(u.act.kind).toBe('leap');
      askFlip(g);
      const seen: string[] = [];
      const events = play(g, () => ({}), () => { seen.push(u.act.kind); return u.act.kind === 'mirror'; });
      expect([hurts(events), g.flip.pull, u.way]).toEqual([cost, -1, 1]);
      expect(new Set(seen)).toEqual(new Set(['leap', 'mirror']));
    }
  });

  it('and the red arrow points to it until it has landed, but not on its way home', () => {
    for (const turns of [false, true]) {
      const { g, u } = meet({ hp: HALF - 1, act: { kind: 'whirl', left: DT / 2, isFalse: false } });
      run(g, 2 * DT);
      if (turns) askFlip(g);
      run(g, 0.2);
      expect([u.act.kind, g.flip.pull]).toEqual(['leap', turns ? -1 : 1]);
      expect(dangerAt(g), `turned: ${turns}`).toMatchObject({ x: u.x });
      if (u.act.kind === 'leap') u.act.isDone = true;
      expect(dangerAt(g), `turned: ${turns}`).toBeNull();
    }
  });

  it('a turn and a turn back soon do not send it home either', () => {
    const { g, u } = meet({ hp: HALF - 1, act: { kind: 'whirl', left: DT / 2, isFalse: false } });
    run(g, 2 * DT);
    askFlip(g);
    run(g, FLIP.sure + 2 * DT);
    askFlip(g);
    const events = play(g, () => ({}), () => u.act.kind !== 'leap');
    expect(g.flip.pull).toBe(1);
    expect([hurts(events), u.way]).toEqual([[`understudy ${U.weightDamage}`], 1]);
  });

  it('on its way home it does not hurt a rig, also if gravity turns over then', () => {
    for (const turns of [false, true]) {
      const { g, u } = meet({ hp: HALF - 1, way: 1, y: standsAt(1), act: { kind: 'whirl', left: DT / 2, isFalse: false } }, 20);
      Object.assign(g.rig, { y: FLOOR - 6, grounded: false });
      run(g, 2 * DT);
      if (turns) askFlip(g);
      expect(hurts(play(g, () => ({}), () => u.act.kind !== 'leap'))).toEqual([]);
    }
  });

  it('a false one only shakes rocks loose, and the red arrow does not fall for it', () => {
    const aims = [false, true].map((isFalse) => {
      const { g } = meet({ hp: HALF - 1, act: { kind: 'whirl', left: 0.6, isFalse } });
      return dangerAt(g);
    });
    expect(aims[0]).not.toBeNull();
    expect(aims[1]).toBeNull();
    const { g, u } = meet({ hp: HALF - 1, act: { kind: 'whirl', left: DT / 2, isFalse: true } });
    run(g, DT);
    expect([u.way, u.rocks.length > 12]).toEqual([-1, true]);
  });

  /** It came down beside the rig, which got out of its way. */
  function visit(over: Partial<Understudy> = {}): { readonly g: Game; readonly u: Understudy; readonly events: readonly GameEvent[] } {
    const { g, u } = meet({ hp: HALF - 1, act: { kind: 'whirl', left: 0.6, isFalse: false }, ...over });
    const events = play(g, () => ({ right: true }), () => u.act.kind === 'rev');
    return { g, u, events };
  }

  it('revs up on the side of the rig, and shoots through where the rig is', () => {
    const { g, u, events } = visit();
    expect(hurts(events)).toEqual([]);
    expect(u.act.kind === 'rev' && u.act.left).toBeGreaterThanOrEqual(U.revSeconds);
    expect(hurts(play(g, () => ({}), () => u.act.kind === 'spent'))).toEqual([`understudy ${U.chargeDamage}`]);
  });

  it('revs up for longer if this rig needs more time to fly over it', () => {
    const slow = meet({ hp: HALF - 1, x: 12, way: 1, y: standsAt(1) - 0.02, act: { kind: 'leap', isDone: false } });
    Object.assign(slow.g.upgrades, { engine: 0 });
    slow.g.cargo[0] = 60;
    until(slow.g, () => slow.u.act.kind === 'rev');
    expect(slow.u.act.kind === 'rev' && slow.u.act.left).toBeGreaterThan(U.revSeconds + 0.2);
    const events = play(slow.g, () => ({ up: slow.g.rig.y > FLOOR - 4 }), () => slow.u.act.kind === 'spent');
    expect(hurts(events)).toEqual([]);
  });

  it('revs up for longer if the rig falls too fast to stop in the air', () => {
    for (const [y, vy, isLonger] of [[FLOOR - 6, 6, true], [FLOOR - 9, 12, true], [DOWN, 0, false], [FLOOR - 6, -6, false]] as const) {
      const { g, u } = meet({ hp: HALF - 1, x: 36.9, way: 1, y: standsAt(1) - 0.02, act: { kind: 'leap', isDone: false } }, 39.6);
      Object.assign(g.rig, { y, vy, grounded: y === DOWN });
      until(g, () => u.act.kind === 'rev');
      const sign = u.act.kind === 'rev' ? u.act.left : 0;
      if (isLonger) expect(sign, `from ${FLOOR - y} tiles up`).toBeGreaterThan(U.revSeconds + 0.4);
      else expect(sign, `from ${FLOOR - y} tiles up`).toBeLessThan(U.revSeconds + 0.2);
      // Nothing for the first 0.3 s, and then only up.
      let t = 0;
      const events = play(g, () => ({ up: (t += DT) > 0.3 && g.rig.y > FLOOR - 5 }), () => u.act.kind === 'spent');
      expect(hurts(events), `from ${FLOOR - y} tiles up`).toEqual([]);
    }
  });

  it.each([0, 9])('is out of breath after that, and a slam onto its roof knocks it over, for less time than one in the air. Without one, it goes home. After %i charges', (fooled) => {
    const { g, u } = visit({ fooled });
    play(g, () => ({ up: g.rig.y > FLOOR - 6 }), () => u.act.kind === 'spent');
    Object.assign(g.rig, { x: u.x, y: FLOOR - 7, vx: 0, vy: 0 });
    const events = play(g, () => ({ down: true }), () => u.act.kind !== 'spent');
    expect([hurts(events), knocks(events)]).toEqual([[], ['roof']]);
    expect([u.way, isLying(u)]).toEqual([1, true]);
    if (u.act.kind === 'down') expect(u.act.left).toBeCloseTo(U.downSeconds.roof, 1);
    expect(U.downSeconds.roof).toBeLessThan(U.downSeconds.duel);

    const other = visit();
    play(other.g, () => ({ up: other.g.rig.y > FLOOR - 6 }), () => other.u.act.kind === 'mirror');
    expect(other.u.way).toBe(-1);
  });

  it('shows its plate on its roof before it is out of breath, and a slam there hurts the rig', () => {
    const { g, u } = visit();
    expect(guardOf(u)).toBe('plate');
    Object.assign(g.rig, { x: u.x, y: FLOOR - 7, vx: 0, vy: 0 });
    expect(hurts(play(g, () => ({ down: true }), () => g.rig.mercy > 0))).toEqual([`understudy ${U.chargeDamage}`]);
  });
});

describe('the chamber of the Understudy', () => {
  it('has a floor and a ceiling of glass while it fights: no drill gets in, and no fall hurts', () => {
    const { g } = meet({}, 8);
    run(g, 1.5, { down: true });
    expect(g.rig.y).toBeCloseTo(DOWN, 1);
    Object.assign(g.rig, { y: CEILING + 2, vy: 12 });
    expect(hurts(run(g, 1.5))).toEqual([]);
  });

  /** The solid cells of the two rows above the ceiling and below the floor. */
  const glass = (g: Game): readonly number[] => [CEILING - 2, CEILING - 1, FLOOR, FLOOR + 1].flatMap((row) => Array.from({ length: WORLD.width }, (_, x) => getCell(g.world, x, row)));
  /** The rig falls up, and what it does there lasts. The Understudy waits on the floor. */
  const onCeiling = (y: number): { readonly g: Game; readonly u: Understudy } => {
    const { g, u } = meet({ way: 1, y: standsAt(1), rigWay: -1 }, 10.5);
    u.x = 30;
    Object.assign(g.flip, { pull: -1, by: 'driver', left: 60 });
    Object.assign(g.rig, { y, fallFrom: y, grounded: false });
    return { g, u };
  };

  it('neither the drill, nor a slam, nor a blast goes through its ceiling', () => {
    const drill = onCeiling(UP);
    const before = glass(drill.g);
    // There is soft ground behind it that a drill, a slam, and a blast would get through.
    expect(before.slice(0, WORLD.width * 2).filter((cell) => isDiggable(tileOf(cell), drill.g.upgrades.drill)).length).toBeGreaterThan(20);
    const blocked = play(drill.g, () => ({ down: true }), () => drill.g.flip.left < 57);
    expect([glass(drill.g), blocked.some(({ kind }) => kind === 'blocked'), drill.g.rig.y]).toEqual([before, true, expect.closeTo(UP, 1)]);

    const weight = onCeiling(FLOOR - 3);
    let wasSlamming = false;
    play(weight.g, () => ({ down: true }), () => { wasSlamming ||= weight.g.rig.slamming; return weight.g.rig.grounded; });
    run(weight.g, 0.2);
    expect([wasSlamming, glass(weight.g), weight.g.rig.y]).toEqual([true, before, expect.closeTo(UP, 1)]);

    const blast = onCeiling(UP);
    // It hangs there too, or the charge would wait for it.
    Object.assign(blast.u, { way: -1, y: standsAt(-1) });
    blast.g.items.breach = 1;
    useItem(blast.g, 'breach');
    const events = play(blast.g, () => ({ right: true }), () => blast.g.flip.left < 56);
    expect([events.some(({ kind }) => kind === 'explosion'), glass(blast.g)]).toEqual([true, before]);
  });

  it('the Understudy begins no attack while the rig is in the shaft, and does once it is back', () => {
    const { g, u } = meet({ act: { kind: 'mirror', left: 0.1 } }, 20.5);
    const acts = new Set<string>();
    for (let row = CEILING - 4; row < CEILING; row++) setCell(g.world, 20, row, CELL.empty);
    for (let t = 0; t < 8; t += DT) {
      Object.assign(g.rig, { x: 20.5, y: CEILING - 1, vy: 0, grounded: false });
      step(g, NO_INPUT, DT);
      acts.add(u.act.kind);
    }
    expect([u.mode, [...acts], u.rocks]).toEqual(['fighting', ['mirror'], []]);
    Object.assign(g.rig, { y: DOWN, vy: 0 });
    play(g, () => ({}), () => u.act.kind === 'sign', U.overSeconds + 3);
  });

  it('turns a cap that the driver sets into something it can land on, also with the real item', () => {
    const { g, u } = meet(nextGuard('plate'));
    g.items.cap = 1;
    useItem(g, 'cap');
    run(g, 0.2);
    askFlip(g);
    expect(knocks(play(g, () => ({ right: true }), () => isLying(u)))).toEqual(['mine']);
  });
});

it('whatever the driver presses, the rig and the Understudy stay in the chamber, and neither is in the ground', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { g, u } = meet({ hp: seed % 2 === 0 ? 500 : 1_100, act: { kind: 'mirror', left: 1 } }, 5 + seed * 5, seed);
    const pick = makeRng(seed);
    Object.assign(g.items, { cap: 20, breach: 9 });
    let keys: Controls = NO_INPUT;
    let next = 0;
    for (let t = 0; t < 60; t += DT) {
      if (t >= next) {
        next = t + 0.05 + pick() * 0.6;
        keys = { ...NO_INPUT, left: pick() < 0.35, right: pick() < 0.35, up: pick() < 0.35, down: pick() < 0.35 };
        if (pick() < 0.3) askFlip(g);
        if (pick() < 0.15) askCut(g);
        if (pick() < 0.1) useItem(g, pick() < 0.5 ? 'cap' : 'breach');
      }
      Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
      u.hp = Math.max(u.hp, 200);
      step(g, keys, DT);
      g.events.length = 0;
      const { x, y } = g.rig;
      const where = `seed ${seed}, ${t.toFixed(2)} s, column ${x.toFixed(2)}, row ${(y - CEILING).toFixed(2)}`;
      expect(y <= DOWN + 0.01 && x > 0 && x < WORLD.width, where).toBe(true);
      expect(isSolid(g.world, Math.floor(x), Math.floor(y)) && g.rig.action.kind === 'free', where).toBe(false);
      expect(u.y >= standsAt(-1) - 0.01 && u.y <= standsAt(1) + 0.01 && u.x > U.halfWidth && u.x < WORLD.width - U.halfWidth, where).toBe(true);
    }
  }
});

describe('a save in the fight with the Understudy', () => {
  it('goes on exactly as it was, from every moment', () => {
    const seen = new Set<string>();
    for (const [seed, style, hp] of [[1, STYLES.quick, 600], [2, { ...STYLES.quick, hasKit: true }, 1_000], [3, STYLES.ordinary, 600], [4, { ...STYLES.quick, misses: ['whirl'] }, 600], [5, STYLES.slammer, 1_000], [6, { ...STYLES.dodger, hasKit: true }, 1_000]] as const) {
      const g = enterUnderstudy(seed, 4);
      const u = understudyOf(g);
      u.hp = hp;
      simulate(g, style, 60, () => {
        Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
        u.hp = Math.max(u.hp, 300);
        const { act } = u;
        const names = [
          act.kind, ...(act.kind === 'sign' ? [act.trick] : []), ...(act.kind === 'whirl' ? [act.isFalse ? 'false' : 'real'] : []),
          ...(act.kind === 'cross' ? [act.guard, ...(act.falls ? ['falls'] : []), ...(act.outdone ? ['outdone'] : [])] : []),
          ...(act.kind === 'leap' && act.isDone ? ['done'] : []),
          ...(act.kind === 'mirror' && act.left < 0 ? ['waits'] : []),
          ...u.rocks.map(({ dust, isTorn }) => (isTorn ? 'torn' : dust > 0 ? 'dust' : 'rock')), ...u.bombs.map(({ on }) => (on === null ? 'in the air' : 'on the ground')),
          ...(g.charges.length > 0 ? ['charge'] : []), ...(u.since < 0 ? ['twice'] : []), ...(u.fooled > 0 ? ['fooled'] : []), ...(u.calm > 0 ? ['calm'] : []), ...(u.careless ? ['careless'] : []), ...(u.wary ? ['wary'] : []), ...(g.flip.pull < 0 ? ['turned'] : []),
        ];
        const fresh = names.filter((name) => !seen.has(name));
        if (fresh.length === 0) return;
        for (const name of fresh) seen.add(name);
        const [one, two] = [load(serialize(g)), load(serialize(g))];
        expect(two.boss, fresh.join()).toEqual(u);
        // The wait of a turn that still goes on is set anew in each step.
        expect(two.flip, fresh.join()).toEqual({ ...g.flip, wait: g.flip.pull < 0 ? FLIP.wait : g.flip.wait });
        run(one, 0.7, { right: true });
        run(two, 0.7, { right: true });
        const three = load(serialize(two));
        run(one, 0.7, { left: true });
        run(three, 0.7, { left: true });
        expect(JSON.parse(serialize(three)).fight, fresh.join()).toEqual(JSON.parse(serialize(one)).fight);
        expect(three.rig, fresh.join()).toEqual(one.rig);
        expect(three.flip, fresh.join()).toEqual(one.flip);
      });
    }
    for (const name of [
      'wake', 'mirror', 'sign', 'rocks', 'bombs', 'dash', 'cross', 'claws', 'plate', 'falls', 'outdone', 'whirl', 'real', 'false', 'leap', 'done', 'rev', 'charge', 'spent', 'flung', 'down',
      'waits', 'dust', 'rock', 'torn', 'in the air', 'on the ground', 'twice', 'fooled', 'calm', 'careless', 'wary', 'turned',
    ]) expect(seen, name).toContain(name);
  });

  it('loses the trip, but not the run, if something in it is damaged', () => {
    const { g, u } = meet({ rocks: [{ x: 5, y: CEILING + 3, vy: 1, dust: 0, isTorn: false }], bombs: [{ x: 8, y: DOWN, vy: 0, on: 1, fuse: 0.4 }] });
    u.act = { kind: 'mirror', left: 1 };
    const text = serialize(g);
    expect(load(text).boss.mode).toBe('fighting');
    const broken: readonly ((fight: Record<string, unknown>) => void)[] = [
      (f) => { f['act'] = { kind: 'dance', left: 1 }; }, (f) => { f['act'] = { kind: 'sign', trick: 'none', left: 1, dir: 1 }; }, (f) => { f['x'] = 1e9; }, (f) => { f['hp'] = -4; },
      (f) => { f['rocks'] = 'many'; }, (f) => { f['guard'] = { what: 'socks', times: 1 }; }, (f) => { delete f['act']; },
    ];
    for (const [i, damage] of broken.entries()) {
      const data = JSON.parse(text);
      damage(data.fight);
      const loaded = load(JSON.stringify(data));
      expect(loaded.boss.kind, `case ${i}`).toBe('understudy');
      expect(['asleep', 'fighting'], `case ${i}`).toContain(loaded.boss.mode);
      // Whatever it was, the game goes on.
      run(loaded, 1);
      expect(Number.isFinite(loaded.rig.y) && Number.isFinite(understudyOf(loaded).x), `case ${i}`).toBe(true);
    }
  });
});

it('its box is as wide on its back, and lower, on the side where it lies', () => {
  const { u } = lying();
  const body = understudyBody(u);
  expect(body.right - body.left).toBeCloseTo(U.halfWidth * 2, 6);
  expect(body.bottom).toBe(FLOOR);
  expect(body.bottom - body.top).toBeCloseTo(U.lyingHeight, 6);
});
