import { afterEach, describe, expect, it } from 'vitest';
import { FLIP, RIG, WORLD } from '../src/config';
import { AUGMENT_IDS, LENT_ON, levelAtTier, PART_OF, type AugmentId } from '../src/data/augments';
import { BOSS_KINDS, type BossKind } from '../src/data/bosses';
import { MOVE_IDS, MOVES } from '../src/data/moves';
import { PART_IDS, PARTS } from '../src/data/parts';
import { radioOf } from '../src/data/radio';
import { pitchTarget } from '../src/render/pointers';
import { CEILING } from '../src/sim/arena';
import { newAugments, rulesOf } from '../src/sim/augments';
import { fitAugment, offerOf } from '../src/sim/augments/fit';
import { canMove, levelOf, stateOf } from '../src/sim/augments/level';
import type { AugmentHooks } from '../src/sim/augments/rules';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { resumeRadio, startRadio, useItem } from '../src/sim/game';
import { loadProfile, newRun, openAugments } from '../src/sim/profile';
import { climbSpeed } from '../src/sim/rig';
import { loadGame, saveGame, SAVE_KEY, serialize } from '../src/sim/save';
import { baySize, cargoWeight, damageRig, hasRoom, loadRatio, maxFuel, NO_INPUT, partValue, win, wreck, type Charge, type Controls, type Game } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, DT, makeStore, plainGame, putInCell, run, until, withAugment } from './helpers';

/** As many bosses as it takes for every move in a run without augments. */
const MOVES_AT_MOST = 5;
const HOOKS = ['step', 'dug', 'mined', 'landed', 'hurt', 'wrecked', 'passes', 'load'] as const satisfies readonly (keyof AugmentHooks)[];
let undo: (() => void)[] = [];
afterEach(() => { for (const back of undo.splice(0)) back(); });

/** Lets an augment do something at some moments, in place of its own rules, until the test ends. */
function hook(id: AugmentId, hooks: AugmentHooks): void {
  const rules = rulesOf(id);
  const own = Object.fromEntries(HOOKS.map((name) => [name, rules[name]]));
  undo.push(() => Object.assign(rules, own));
  Object.assign(rules, Object.fromEntries(HOOKS.map((name) => [name, undefined])), hooks);
}

/** As if nobody had built this one yet, until the test ends. */
function unbuild(id: AugmentId): void {
  const rules = rulesOf(id);
  const { built } = rules;
  undo.push(() => Object.assign(rules, { built }));
  Object.assign(rules, { built: 0 });
}

/** A run with an augment on a rig that stands in the ground, far from the surface. */
function digger(id: AugmentId, tier = 3): Game {
  const g = withAugment(plainGame(), id, tier);
  putInCell(g, 10, 60);
  g.rig.fuel = maxFuel(g);
  return g;
}

function reloaded(g: Game, change: (data: Record<string, unknown>) => void = () => {}): Game {
  const store = makeStore();
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  change(data);
  store.setItem(SAVE_KEY, JSON.stringify(data));
  const result = loadGame(store);
  if (result.kind !== 'loaded') throw new Error(JSON.stringify(result));
  return result.game;
}

describe('the list of augments', () => {
  it('has two for each part of the rig', () => {
    for (const part of PART_IDS) expect(AUGMENT_IDS.filter((id) => PART_OF[id] === part), part).toHaveLength(2);
  });

  it('says of each one what it does at each of its three levels', () => {
    const all = AUGMENT_IDS.map((id) => rulesOf(id));
    expect(new Set(all.map(({ name }) => name)).size).toBe(AUGMENT_IDS.length);
    for (const { name, blurb, levels } of all) {
      expect(blurb, name).toMatch(/^[A-Z].*\.$/);
      for (const does of levels) expect(does, name).toMatch(/^[A-Z0-9].*[^.]$/);
    }
  });

  it('has every move that a boss brings, under the same name', () => {
    for (const id of MOVE_IDS) expect(rulesOf(id).name).toBe(MOVES[id].name);
  });
});

describe('the maps', () => {
  it('lend what their boss needs: Short cut for the hinge of the Vise, and turning over and slamming for the Understudy', () => {
    expect(LENT_ON).toEqual({ keeper: [], choir: ['slam'], listener: ['pitch'], vise: ['cut'], understudy: ['flip', 'slam'] });
  });
});

describe('how strong an augment is', () => {
  it('goes by the tier of its part: from tier 3, from tier 5, and from tier 6', () => {
    expect(PARTS.cooling.tiers.map((_, tier) => levelAtTier(tier))).toEqual([0, 0, 1, 1, 2, 3, 3]);
    expect([1, 2, 3, 4, 5, 6].map((tier) => levelOf(withAugment(plainGame(), 'magnet', tier), 'magnet'))).toEqual([0, 0, 1, 1, 2, 3]);
  });

  it('is nothing for one that is not on the rig, and for all of them in a run without augments', () => {
    const g = withAugment(plainGame(), 'saw', 6);
    expect(AUGMENT_IDS.filter((id) => levelOf(g, id) > 0)).toEqual(['saw']);
    g.augments = null;
    expect(AUGMENT_IDS.filter((id) => levelOf(g, id) > 0)).toEqual([]);
  });

  it('is that of tier 3 in the chamber of a boss, and the full one right above it', () => {
    const g = withAugment(plainGame(), 'saw', 6);
    g.rig.y = CEILING - 1;
    expect(levelOf(g, 'saw')).toBe(3);
    g.rig.y = CEILING + 1;
    expect(levelOf(g, 'saw')).toBe(1);
    // For every tier, up to the seventh that only the shield has.
    const levels = (y: number): readonly number[] => [0, 1, 2, 3, 4, 5, 6].map((tier) => { g.rig.y = y; g.upgrades.drill = tier; return levelOf(g, 'saw'); });
    expect(levels(CEILING - 1)).toEqual([0, 0, 1, 1, 2, 3, 3]);
    expect(levels(CEILING + 1)).toEqual([0, 0, 1, 1, 1, 1, 1]);
  });

  it('is that of tier 3 from the first minute for the one that came along, for as long as it is on its part', () => {
    const g = plainGame();
    g.augments = newAugments(AUGMENT_IDS, 'saw');
    expect(g.augments.fitted).toEqual({ drill: 'saw' });
    expect([0, 1, 2, 4, 5].map((tier) => { g.upgrades.drill = tier; return levelOf(g, 'saw'); })).toEqual([1, 1, 1, 2, 3]);
    g.augments.fitted.drill = 'cut';
    expect(levelOf(g, 'saw')).toBe(0);
  });

  it('is that of tier 3 for the ones that the map lends, next to the one on the same part', () => {
    for (const kind of BOSS_KINDS) {
      const g = plainGame(1, bossAt(kind));
      g.augments = newAugments();
      expect(AUGMENT_IDS.filter((id) => levelOf(g, id) === 1), kind).toEqual(AUGMENT_IDS.filter((id) => LENT_ON[kind].includes(id)));
    }
    const g = withAugment(plainGame(1, bossAt('vise')), 'saw', 5);
    expect([levelOf(g, 'saw'), levelOf(g, 'cut')]).toEqual([2, 1]);
    // Whoever chooses it gets all of it.
    expect(levelOf(withAugment(g, 'cut', 5), 'cut')).toBe(2);
  });
});

describe('the moves of the bosses', () => {
  it('come from the bosses that have fallen in a run without augments, and only from the rig in a run with them', () => {
    const g = plainGame();
    g.bossesBeaten = 4;
    expect(MOVE_IDS.filter((id) => canMove(g, id))).toEqual([...MOVE_IDS]);
    g.bossesBeaten = 1;
    expect(MOVE_IDS.filter((id) => canMove(g, id))).toEqual(['slam']);
    g.bossesBeaten = 4;
    withAugment(g, 'flip', 3);
    expect(MOVE_IDS.filter((id) => canMove(g, id))).toEqual(['flip']);
  });

  it('work as an augment for a driver who has beaten nobody', () => {
    const cutter = digger('cut');
    askCut(cutter);
    run(cutter, 1.5);
    expect(cutter.rig.x).toBeGreaterThan(13);

    const flipper = digger('flip');
    askFlip(flipper);
    run(flipper, 0.5);
    expect(flipper.flip).toMatchObject({ pull: -1, by: 'driver' });
    expect(flipper.flip.left).toBeLessThan(FLIP.seconds);

    const slammer = digger('slam');
    for (let y = 50; y <= 60; y++) setCell(slammer.world, 10, y, CELL.empty);
    Object.assign(slammer.rig, { y: 50.5, fallFrom: 50.5, grounded: false });
    run(slammer, 0.3);
    expect(run(slammer, 2, { down: true }).some(({ kind }) => kind === 'slam')).toBe(true);

    // Without the augment, the keys do nothing and say nothing, not even why.
    for (const g of [digger('saw'), digger('living'), digger('rocket')]) {
      g.bossesBeaten = MOVES_AT_MOST;
      for (const wait of [0, 9]) {
        Object.assign(g.cut, { wait });
        Object.assign(g.flip, { wait });
        askCut(g);
        askFlip(g);
        expect([g.cut.asked, g.flip.asked]).toEqual([0, 0]);
        expect(run(g, 0.5).map(({ kind }) => kind).filter((kind) => /^(cut|flip|turn)/.test(kind))).toEqual([]);
      }
    }
  });

  it('point to what is hidden only for a rig with Perfect pitch, whatever its driver has beaten', () => {
    const finds = (id: AugmentId): readonly [found: boolean, isShown: boolean] => {
      const g = digger(id);
      g.bossesBeaten = 4;
      setCell(g.world, 22, 60, CELL.echo);
      const found = run(g, 6).some(({ kind }) => kind === 'pitch');
      // What it found before the driver took it off.
      Object.assign(g.pitch, { find: { what: 'echo', x: 22, y: 60 }, left: 2 });
      return [found, pitchTarget(g).length > 0];
    };
    expect(finds('pitch')).toEqual([true, true]);
    expect(finds('lens')).toEqual([false, false]);
  });

  it('are not what the first message of a run with augments talks about, on a map that the driver has won before', () => {
    const start = (hasAugments: boolean, map: BossKind = 'keeper'): string => {
      const g = newRun(1, { ...loadProfile(makeStore()), bossesBeaten: 1 }, map, 0, hasAugments);
      startRadio(g);
      return g.events.flatMap((event) => (event.kind === 'radio' ? [event.message.text] : [])).join();
    };
    expect(start(false)).toContain('ballast');
    expect(start(true)).not.toContain('ballast');
    expect(start(true)).toContain('The Works');
    // A new map tells its own story.
    expect(start(true, 'choir')).toBe(start(false, 'choir'));
    // All the other messages stay as they are.
    const [plain, own] = [false, true].map((hasAugments) => radioOf(newRun(1, { ...loadProfile(makeStore()), bossesBeaten: 1 }, 'keeper', 0, hasAugments))) as [ReturnType<typeof radioOf>, ReturnType<typeof radioOf>];
    expect(own.map(({ id }) => id)).toEqual(plain.map(({ id }) => id));
    expect(own.filter((message, i) => message.text !== plain[i]?.text).map(({ id }) => id)).toEqual(['start']);
  });

  it('have no message on the radio in a run with augments', () => {
    const talk = (hasAugments: boolean): readonly string[] => {
      const g = newRun(1, { ...loadProfile(makeStore()), bossesBeaten: 4 }, 'keeper', 0, hasAugments);
      startRadio(g);
      g.radioLog.splice(0);
      g.events.splice(0);
      resumeRadio(g);
      return g.events.flatMap((event) => (event.kind === 'radio' && event.message.trigger.kind === 'move' ? [event.message.id] : []));
    };
    expect(talk(false)).toHaveLength(MOVE_IDS.length);
    expect(talk(true)).toEqual([]);
  });
});

describe('an augment can do something', () => {
  it('in every step, with what the driver holds, also in the middle of a dig', () => {
    const seen: [number, boolean, string][] = [];
    hook('ghost', { step: (g, level, input) => { seen.push([level, input.down, g.rig.action.kind]); } });
    const g = digger('ghost');
    run(g, DT * 10.5, { down: true });
    expect(seen).toHaveLength(11);
    expect(seen[0]).toEqual([1, true, 'free']);
    expect(seen.at(-1)).toEqual([1, true, 'digging']);
  });

  it('once for each tile that the drill takes out, after all that comes of it', () => {
    const seen: unknown[] = [];
    hook('ghost', { dug: (g, level, { dir, tx, ty }) => { seen.push([level, dir, tx, ty, getCell(g.world, tx, ty), g.cargo[0]]); } });
    const g = digger('ghost', 5);
    setCell(g.world, 10, 61, oreCell(0));
    until(g, () => g.stats.tilesDug === 1, { down: true });
    expect(seen).toEqual([[2, 'down', 10, 61, CELL.empty, 1]]);
  });

  it('for each unit of ore that goes into the bay, and not for one that does not fit', () => {
    const seen: unknown[] = [];
    hook('living', { mined: (_, level, x, y) => { seen.push([level, x, y]); } });
    const g = digger('living', 6);
    setCell(g.world, 10, 61, oreCell(0));
    setCell(g.world, 10, 62, oreCell(0));
    g.cargo[0] = baySize(g) - 1;
    until(g, () => g.stats.tilesDug === 2, { down: true });
    expect(seen).toEqual([[3, 10, 61]]);
  });

  it('after a hit that the rig survives, and not after the last one', () => {
    const seen: unknown[] = [];
    hook('burst', { hurt: (_, level, { amount, cause }) => { seen.push([level, amount, cause]); } });
    const g = digger('burst');
    damageRig(g, 5, 'gas');
    expect(seen).toEqual([[1, 5, 'gas']]);
    damageRig(g, 1_000, 'gas');
    expect(seen).toHaveLength(1);
    expect(g.status.kind).toBe('wrecked');

    // It hears what the hit has cost, which the armor from earlier runs makes less. A rig with almost no hull left still runs.
    const armored = Object.assign(digger('burst'), { perks: { ...g.perks, armor: 3 } });
    armored.rig.hull = 5.1;
    seen.splice(0);
    damageRig(armored, 5, 'gas');
    const cost = 5.1 - armored.rig.hull;
    expect(cost).toBeLessThan(5);
    armored.rig.hull = cost + 0.5;
    damageRig(armored, 5, 'gas');
    expect(armored.rig.hull).toBeCloseTo(0.5, 5);
    expect(seen).toEqual([[1, expect.closeTo(cost, 5), 'gas'], [1, expect.closeTo(cost, 5), 'gas']]);
  });

  it('in place of the damage of a hard landing', () => {
    const drop = (takesOver: boolean): number => {
      hook('ghost', { landed: (_, level, speed) => { expect([level, speed > RIG.safeLanding]).toEqual([1, true]); return takesOver; } });
      const g = digger('ghost');
      for (let y = 45; y < 60; y++) setCell(g.world, 10, y, CELL.empty);
      g.rig.hull = 100;
      Object.assign(g.rig, { y: 45.5, grounded: false });
      until(g, () => g.rig.grounded);
      return g.rig.hull;
    };
    expect(drop(true)).toBe(100);
    expect(drop(false)).toBeLessThan(100);
  });

  it('about a fall, and not while the rig stands or hits its head', () => {
    const speeds: number[] = [];
    hook('ghost', { landed: (_, __, speed) => { speeds.push(speed); return true; } });
    const g = digger('ghost');
    run(g, 1);
    expect(speeds).toEqual([]);
    for (let y = 45; y < 60; y++) setCell(g.world, 10, y, CELL.empty);
    // Gravity has just turned back, and the rig still flies up at full speed.
    Object.assign(g.rig, { y: 47, vy: -12, grounded: false, hull: 60 });
    until(g, () => g.rig.vy >= 0);
    expect(speeds).toEqual([]);
    expect(g.rig.hull).toBeLessThan(60);
    until(g, () => g.rig.grounded);
    expect(speeds).toHaveLength(1);
  });

  it('about no landing on the glass of the Understudy, which hurts nobody', () => {
    const asked = (map: BossKind): number => {
      let times = 0;
      hook('ghost', { landed: () => { times += 1; return true; } });
      const g = withAugment(plainGame(1, bossAt(map)), 'ghost', 3);
      Object.assign(g.rig, { x: 20, y: CEILING + 3, vx: 0, vy: 0, grounded: false, fuel: maxFuel(g), hull: 100 });
      until(g, () => g.rig.grounded);
      expect(g.boss.mode).toBe('fighting');
      return times;
    };
    expect(asked('understudy')).toBe(0);
    expect(asked('choir')).toBe(1);
  });

  it('when the rig is about to be lost, from a hit or without fuel, but never when the driver blows it up', () => {
    const seen: unknown[] = [];
    hook('living', { wrecked: (g, level, cause) => { seen.push([level, cause]); Object.assign(g.rig, { hull: 7, fuel: 3 }); return true; } });
    const g = digger('living');
    damageRig(g, 1_000, 'magma');
    expect([g.status.kind, g.rig.hull]).toEqual(['active', 7]);
    g.rig.fuel = 0.0001;
    run(g, DT / 2);
    expect([g.status.kind, g.rig.fuel]).toEqual(['active', 3]);
    expect(seen).toEqual([[1, 'magma'], [1, 'fuel']]);
    expect(g.events.some(({ kind }) => kind === 'wrecked')).toBe(false);
    wreck(g, 'scuttle');
    expect(g.status).toEqual({ kind: 'wrecked', cause: 'scuttle' });
  });

  it('about the ground that stops the rig, and charges fall on it all the same', () => {
    hook('ghost', { passes: (g, _, x, y) => x === 10 && y > 60 && y < 64 && getCell(g.world, x, y) === CELL.soil });
    const g = digger('ghost');
    g.items.cap = 1;
    useItem(g, 'cap');
    until(g, () => g.rig.grounded && g.rig.y > 61, {}, 1);
    expect(g.rig.y).toBeCloseTo(64 - RIG.halfHeight, 5);
    expect([61, 62, 63].map((y) => getCell(g.world, 10, y))).toEqual([CELL.soil, CELL.soil, CELL.soil]);
    expect(g.charges[0]?.y).toBeCloseTo(61 - RIG.halfHeight, 5);
    // A reload finds it there, and not on its way back to town.
    expect(reloaded(g).rig.y).toBeCloseTo(g.rig.y, 5);
    g.augments = null;
    expect(reloaded(g).rig.y).toBeLessThan(0);
  });

  it('about the ground for the rig alone: a charge stays where the rig sets it, and stops below ground that it flies up to', () => {
    hook('ghost', { passes: (_, __, x, y) => x === 10 && y >= 50 && y < 66 });
    const set = (y: number): Charge => {
      const g = digger('ghost');
      Object.assign(g.rig, { y, vy: 0, grounded: false });
      g.items.cap = 1;
      useItem(g, 'cap');
      const charge = g.charges[0]!;
      if (y < 61) charge.vy = -12;
      const from = charge.y;
      run(g, 0.05);
      if (y > 61) expect(charge.y).toBe(from);
      return charge;
    };
    set(63.3);
    // The top of its cave is at 60, and 0.05 seconds at this speed would take it higher.
    const flies = set(60.5);
    expect(flies.y).toBeCloseTo(60 + RIG.halfHeight, 1);
    expect(flies.vy).toBeGreaterThanOrEqual(0);
  });

  it('about the ground beside the rig and over it', () => {
    hook('ghost', { passes: (_, __, x, y) => (y === 60 && x >= 8 && x <= 12) || (x === 10 && y >= 57 && y <= 60) });
    const at = (input: Partial<Controls>): readonly [number, number] => {
      const g = digger('ghost');
      for (let x = 7; x <= 13; x++) setCell(g.world, x, 61, CELL.foundation);
      // Rock that no drill cuts, so only this gets the rig further.
      for (const [x, y] of [[7, 60], [13, 60], [10, 56]] as const) setCell(g.world, x, y, CELL.foundation);
      run(g, 3, input);
      expect(g.stats.tilesDug).toBe(0);
      return [g.rig.x, g.rig.y];
    };
    const { halfWidth, halfHeight } = RIG;
    expect(at({ right: true })[0]).toBeCloseTo(13 - halfWidth, 5);
    expect(at({ left: true })[0]).toBeCloseTo(8 + halfWidth, 5);
    expect(at({ up: true })[1]).toBeCloseTo(57 + halfHeight, 1);
  });

  it('about the ground under an edge, where Down lets the rig slide in as into a hole', () => {
    const slides = (passes: boolean): boolean => {
      hook('ghost', { passes: (_, __, x, y) => passes && x === 10 && y === 61 });
      const g = digger('ghost');
      setCell(g.world, 11, 60, CELL.empty);
      for (const [x, y] of [[11, 61], [10, 62]] as const) setCell(g.world, x, y, CELL.foundation);
      Object.assign(g.rig, { x: 10.8, y: 61 - RIG.halfHeight, grounded: true });
      return !run(g, 1, { down: true }).some(({ kind }) => kind === 'digStart') && g.rig.y > 61;
    };
    expect([slides(true), slides(false)]).toEqual([true, false]);
  });

  it('about the ground, with the rig at its place while a save loads', () => {
    hook('ghost', { passes: (g, _, x, y) => x === 10 && y === 61 && Math.abs(g.rig.y - y) < 2 });
    const g = digger('ghost');
    until(g, () => g.rig.y > 61, {}, 1);
    run(g, 1);
    expect(reloaded(g).rig).toMatchObject({ x: g.rig.x, y: g.rig.y });
    // Where nothing lets it in, only the trip is lost, and the rig stands in town.
    g.rig.y = 70.5;
    expect(reloaded(g).rig).toMatchObject({ x: WORLD.spawnX, action: { kind: 'free' } });
    expect(reloaded(g).rig.y).toBeLessThan(0);
  });

  it('about how heavy the load feels, which otherwise stops at what the engine carries', () => {
    const g = digger('living');
    g.cargo[0] = 10_000;
    expect(loadRatio(g)).toBe(1);
    const usual = climbSpeed(g);
    hook('living', { load: (_, level, ratio) => (ratio > 1 ? 1 + level * 0.2 : ratio) });
    expect(loadRatio(g)).toBeCloseTo(1.2);
    expect(climbSpeed(g)).toBeLessThan(usual);
  });

  it('about the weight of the ore as a share of what the engine carries', () => {
    const g = digger('living');
    g.cargo[0] = 3;
    const seen: number[] = [];
    hook('living', { load: (_, __, ratio) => { seen.push(ratio); return ratio; } });
    const share = cargoWeight(g) / partValue(g, 'engine');
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(1);
    expect([loadRatio(g), seen]).toEqual([share, [share]]);
  });

  it('never so heavy that the rig cannot fly', () => {
    hook('bottomless', { load: () => 50 });
    for (const engine of [0, 5]) {
      const g = digger('bottomless');
      g.upgrades.engine = engine;
      for (let y = 45; y < 60; y++) setCell(g.world, 10, y, CELL.empty);
      expect(loadRatio(g)).toBe(RIG.mostLoad);
      const from = g.rig.y;
      run(g, 4, { up: true });
      expect(from - g.rig.y).toBeGreaterThan(3);
    }
  });

  it('with what it remembers, which only a run with augments has', () => {
    const g = digger('living');
    expect(g.augments).not.toBeNull();
    const own = { hull: 3 };
    Object.assign(g.augments?.states ?? {}, { living: own });
    expect(stateOf(g, 'living')).toBe(own);
    expect(() => stateOf(plainGame(), 'living')).toThrow('no living');
  });

  it('about the room in the bay, which never ends with Bottomless', () => {
    const g = digger('bottomless');
    g.cargo[0] = baySize(g);
    setCell(g.world, 10, 61, oreCell(0));
    expect(hasRoom(g)).toBe(true);
    until(g, () => g.stats.tilesDug === 1, { down: true });
    expect(g.cargo[0]).toBe(baySize(g) + 1);
    g.augments = null;
    expect(hasRoom(g)).toBe(false);
  });

  it('next to all the others, whatever they give back', () => {
    const seen: string[] = [];
    const tell = (id: AugmentId, name: string) => (): true => { seen.push(`${id} ${name}`); return true; };
    // TypeScript takes a function that gives something back for one that gives nothing.
    for (const id of ['living', 'ghost'] as const) hook(id, { step: tell(id, 'step'), dug: tell(id, 'dug'), mined: tell(id, 'mined'), hurt: tell(id, 'hurt') });
    const g = withAugment(digger('living'), 'ghost', 3);
    setCell(g.world, 10, 61, oreCell(0));
    until(g, () => g.stats.tilesDug === 1, { down: true });
    damageRig(g, 1, 'gas');
    for (const name of ['step', 'dug', 'mined', 'hurt']) expect(seen).toEqual(expect.arrayContaining([`living ${name}`, `ghost ${name}`]));
  });

  it('only until the run ends', () => {
    const seen: string[] = [];
    hook('ghost', { step: () => { seen.push('step'); }, dug: () => { seen.push('dug'); } });
    const g = digger('ghost');
    setCell(g.world, 10, 61, CELL.magma);
    g.rig.hull = 1;
    until(g, () => g.status.kind === 'wrecked', { down: true });
    expect(getCell(g.world, 10, 61)).toBe(CELL.empty);
    expect(seen).not.toContain('dug');
    // After a win, the driver can still drive around for a moment.
    const won = digger('ghost');
    win(won, 20, 60);
    seen.splice(0);
    run(won, 0.5, { right: true });
    expect(won.rig.driving).toBe(true);
    expect(seen).toEqual([]);
  });

  it('only while the rig has it', () => {
    const seen: string[] = [];
    hook('ghost', { step: () => { seen.push('step'); } });
    for (const g of [digger('ghost', 2), digger('burst'), Object.assign(digger('ghost'), { augments: null })]) run(g, 0.1, NO_INPUT);
    expect(seen).toEqual([]);
  });
});

describe('the choice in the Works', () => {
  it('is free the first time, and from tier 3 on', () => {
    const g = plainGame();
    g.augments = newAugments();
    expect(offerOf(g, 'saw')).toEqual({ kind: 'early' });
    expect(fitAugment(g, 'saw')).toBe(false);
    g.upgrades.drill = 2;
    g.cash = 0;
    expect(offerOf(g, 'saw')).toEqual({ kind: 'sale', price: 0 });
    expect(fitAugment(g, 'saw')).toBe(true);
    expect(g.augments.fitted).toEqual({ drill: 'saw' });
    expect(offerOf(g, 'saw')).toEqual({ kind: 'fitted' });
  });

  it('costs a share of the tier after that, for a driver who has it', () => {
    const g = withAugment(plainGame(), 'saw', 5);
    const price = Math.round(PARTS.drill.tiers[4]!.price * 0.05);
    expect(offerOf(g, 'cut')).toEqual({ kind: 'sale', price });
    g.cash = price - 1;
    expect(fitAugment(g, 'cut')).toBe(false);
    expect(g.augments?.fitted.drill).toBe('saw');
    g.cash = price + 5;
    expect(fitAugment(g, 'cut')).toBe(true);
    expect([g.cash, g.augments?.fitted.drill]).toEqual([5, 'cut']);
  });

  it('has only what the game has and the driver has opened', () => {
    const g = withAugment(plainGame(), 'saw', 6);
    g.cash = 1e9;
    g.upgrades.bay = 5;
    unbuild('magnet');
    expect(offerOf(g, 'magnet')).toEqual({ kind: 'unbuilt' });
    expect(fitAugment(g, 'magnet')).toBe(false);
    g.augments = newAugments(['saw']);
    expect(offerOf(g, 'cut')).toEqual({ kind: 'closed' });
    expect(fitAugment(g, 'cut')).toBe(false);
  });

  it('is not there in a run without augments', () => {
    const g = plainGame();
    g.upgrades.drill = 5;
    expect(offerOf(g, 'saw')).toBeNull();
    expect(fitAugment(g, 'saw')).toBe(false);
  });
});

describe('a save', () => {
  it('keeps the augments of a run', () => {
    const g = withAugment(withAugment(plainGame(), 'saw', 5), 'flip', 3);
    g.augments = { ...g.augments!, brought: 'saw', open: ['saw', 'flip', 'ghost'] };
    expect(reloaded(g).augments).toEqual(g.augments);
    expect(levelOf(reloaded(g), 'saw')).toBe(2);
  });

  it('says nothing about them in a run without any, and such a run stays as it is', () => {
    const g = plainGame();
    expect(serialize(g)).not.toContain('augment');
    expect(reloaded(g).augments).toBeNull();
    expect(newRun(1, loadProfile(makeStore()), 'keeper', 0).augments).toBeNull();
    const profile = loadProfile(makeStore());
    expect(newRun(1, profile, 'keeper', 0, true).augments).toEqual(newAugments(openAugments(profile)));
  });

  it('that is damaged there loses no more than what is damaged', () => {
    const g = withAugment(withAugment(plainGame(), 'saw', 5), 'flip', 3);
    g.cash = 321;
    const holding = (augments: unknown): Game => reloaded(g, (data) => { data['augments'] = augments; });
    for (const nonsense of [7, 'saw', [], null]) expect([holding(nonsense).cash, holding(nonsense).augments]).toEqual([321, null]);
    expect(holding({}).augments).toEqual(newAugments([]));
    // One that this version does not know, and one on the wrong part.
    expect(holding({ fitted: { drill: 'laser', hull: 'saw', engine: 'flip' }, brought: 'laser', open: ['laser', 'flip'], states: 3 }).augments)
      .toEqual({ ...newAugments(['flip']), fitted: { engine: 'flip' } });
  });

  it('starts one augment anew if what it remembers is damaged, and leaves the others alone', () => {
    const rules = rulesOf('living');
    const own = { start: rules.start, read: rules.read };
    undo.push(() => Object.assign(rules, own));
    Object.assign(rules, { start: () => 'new', read: (value: unknown) => { if (value !== 'used') throw new Error('damaged'); return value; } });
    const g = withAugment(plainGame(), 'saw', 3);
    const living = (stored: unknown): unknown => reloaded(g, (data) => { data['augments'] = { open: [], fitted: { drill: 'saw' }, states: { living: stored } }; }).augments;
    expect(living('used')).toMatchObject({ fitted: { drill: 'saw' }, states: { living: 'used' } });
    expect(living('broken')).toMatchObject({ fitted: { drill: 'saw' }, states: { living: 'new' } });
    expect(living(undefined)).toMatchObject({ states: { living: 'new' } });
  });

  it('is written for a run with augments as for any other', () => {
    const store = makeStore();
    expect(saveGame(store, withAugment(plainGame(), 'saw', 3))).toBe(true);
    expect(loadGame(store).kind).toBe('loaded');
  });
});
