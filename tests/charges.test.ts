import { describe, expect, it } from 'vitest';
import { MAX_ITEM_STACK, RIG, WORLD } from '../src/config';
import { BREACH_DAMAGE, CAP_DAMAGE, ITEMS } from '../src/data/items';
import { BOSS_KINDS } from '../src/data/bosses';
import { BRACE_SECONDS, CEILING, FLOOR } from '../src/sim/arena';
import { BLAST_FADE } from '../src/sim/blasts';
import { blastBoss, bossHealth, makeNoise, slamBoss } from '../src/sim/boss';
import { CHOIR, type Bell } from '../src/sim/choir';
import { step, useItem } from '../src/sim/game';
import { KEEPER } from '../src/sim/keeper';
import { loadGame, serialize } from '../src/sim/save';
import { createGame, maxFuel, NO_INPUT, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { across, backOf, HINGE, slotTop, VISE, type Bite, type Side } from '../src/sim/vise';
import { setCell } from '../src/sim/world';
import { bossAt, choirOf, DT, keeperOf, listenerOf, plainGame, run, until, viseOf } from './helpers';
import { enterKeeper, simulateKeeper, STYLES, type Style } from './keeperPilot';

const EMPTY = { foam: 0, cap: 0, breach: 0 };
/** As many as fit into the bay of a rig. */
const FULL = { foam: MAX_ITEM_STACK, cap: MAX_ITEM_STACK, breach: MAX_ITEM_STACK } as const;
const health = (g: Game): number => bossHealth(g).reduce((sum, share) => sum + share, 0) / bossHealth(g).length;

type Place = readonly [x: number, y: number];

/** A fight in an empty chamber, with a rig that nothing hurts. */
function inFight(bossNumber = 0): Game {
  const g = plainGame(1, bossNumber);
  for (let y = CEILING; y < FLOOR; y++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, y, CELL.empty);
  Object.assign(g.rig, { x: 8.5, y: FLOOR - RIG.halfHeight, mercy: 1e9 });
  run(g, 0.1);
  expect(g.boss.mode).toBe('fighting');
  return g;
}

/** What a charge that goes off in the middle of the Keeper takes off it. */
function blast(g: Game, damage: number, seenBelow?: number): number {
  const k = keeperOf(g);
  k.braced = 0;
  const { hp } = k;
  blastBoss(g, k.x, k.y, 1, damage, seenBelow);
  return hp - k.hp;
}

/** Opens the hinge of one jaw of the Vise, and returns where the rig stands in front of it. */
function openHinge(g: Game, side: Side): Place {
  const v = viseOf(g);
  const bite: Bite = { first: side, meet: 20, gap: 1, cracked: side, crack: 4, shows: 0, guard: null, lag: 4, way: 12, crank: 4, stop: 0, grind: null, caught: false, opened: side };
  for (const jaw of v.jaws) jaw.out = 13;
  v.turn = { kind: 'hinge', left: VISE.hingeSeconds, side, bite, next: 99, last: null, heat: 0 };
  return [across(side, backOf(v.jaws[side]) + HINGE.sticksOut + RIG.halfWidth), slotTop(bite, bite.crack) + VISE.slotRows - RIG.halfHeight];
}

describe('each charge that hurts a boss makes the next ones weaker', () => {
  it('by 35% after a breaching charge, and less after a blast cap, which is weaker itself', () => {
    const g = inFight();
    expect(BLAST_FADE).toBe(0.65);
    expect([CAP_DAMAGE, BREACH_DAMAGE]).toEqual([50, 140]);
    expect(ITEMS).toMatchObject({ cap: { effect: { bossDamage: CAP_DAMAGE } }, breach: { effect: { bossDamage: BREACH_DAMAGE } } });
    expect(blast(g, BREACH_DAMAGE)).toBeCloseTo(140);
    expect(blast(g, BREACH_DAMAGE)).toBeCloseTo(140 * 0.65);
    expect(blast(g, CAP_DAMAGE)).toBeCloseTo(50 * 0.65 ** 2);
    expect(blast(g, BREACH_DAMAGE)).toBeCloseTo(140 * 0.65 ** 2 * 0.857, 0);
  });

  it('so a driver who sets the blast caps first gets nearly as much out of a stock', () => {
    const all = (order: readonly number[]): number => {
      const g = inFight();
      return order.reduce((sum, damage) => sum + blast(g, damage), 0);
    };
    const stock = (caps: number, breaching: number): readonly [readonly number[], readonly number[]] => [Array(caps).fill(CAP_DAMAGE), Array(breaching).fill(BREACH_DAMAGE)];
    for (const [caps, breaching] of [[5, 2], [10, 10]] as const) {
      const [cap, breach] = stock(caps, breaching);
      const [capsFirst, capsLast] = [all([...cap, ...breach]), all([...breach, ...cap])];
      expect(capsFirst / capsLast).toBeGreaterThan(0.9);
      expect(capsFirst / capsLast).toBeLessThan(1);
    }
  });

  it('but not if it missed, if the boss saw it coming, or if it was braced', () => {
    const g = inFight();
    const k = keeperOf(g);
    blastBoss(g, k.x, k.y - KEEPER.halfHeight - 2.1, 1, 50);
    expect(blast(g, 140, CEILING)).toBe(0);
    expect(g.events).toContainEqual({ kind: 'blastSeen' });
    k.braced = BRACE_SECONDS;
    blastBoss(g, k.x, k.y, 1, 140);
    expect(k.hp).toBe(KEEPER.maxHp);
    expect(blast(g, 140)).toBeCloseTo(140);
  });

  it('and not if it only shook a bell of the Choir loose', () => {
    const g = inFight(bossAt('choir'));
    const c = choirOf(g);
    const [first] = c.bells;
    if (!first) throw new Error('no bells');
    blastBoss(g, first.x, first.y, 1, 140);
    expect(first.place.kind).toBe('shake');
    const hit = (bell: Bell): number => {
      Object.assign(bell, { y: FLOOR - 1, place: { kind: 'stuck', left: 9, forked: false, slammed: false } });
      const { hp } = bell;
      c.braced = 0;
      blastBoss(g, bell.x, FLOOR - 1, 1, 140);
      return hp - bell.hp;
    };
    expect(hit(first)).toBeCloseTo(140 * CHOIR.blastShare);
    // All the bells brace, so it does not help to go to another one.
    first.place = { kind: 'hang' };
    const last = c.bells.at(-1);
    if (last) expect(hit(last)).toBeCloseTo(140 * 0.65 * CHOIR.blastShare);
  });

  it('also at the hinge of the other jaw of the Vise, but not if it hits the teeth', () => {
    const g = inFight(bossAt('vise'));
    const v = viseOf(g);
    const hit = (x: number, y: number): readonly number[] => {
      const before = v.jaws.map(({ hp }) => hp);
      v.braced = 0;
      blastBoss(g, x, y, 1, BREACH_DAMAGE);
      return v.jaws.map(({ hp }, side) => (before[side] ?? 0) - hp);
    };
    v.turn = { kind: 'rest', left: 9 };
    expect(hit(v.jaws[0].out, FLOOR - 1)).toEqual([0, 0]);
    expect(g.events).toContainEqual({ kind: 'hitWasted', why: expect.stringMatching(/hinge/) });
    expect(hit(...openHinge(g, 0))).toEqual([expect.closeTo(140 * VISE.blastShare), 0]);
    expect(hit(...openHinge(g, 1))).toEqual([0, expect.closeTo(140 * 0.65 * VISE.blastShare)]);
  });

  it('but a slam does not, and never gets weaker', () => {
    const g = inFight();
    const k = keeperOf(g);
    const slam = (): number => {
      k.braced = 0;
      const { hp } = k;
      g.rig.x = k.x;
      slamBoss(g, k.y - KEEPER.halfHeight);
      return hp - k.hp;
    };
    expect([slam(), slam()]).toEqual([50, 50]);
    expect(blast(g, 140)).toBeCloseTo(140);
    expect(blast(g, 140)).toBeCloseTo(140 * 0.65);
    expect(slam()).toBeCloseTo(50);
  });

  it('also if the Listener swallows it', () => {
    const g = inFight(bossAt('listener'));
    const l = listenerOf(g);
    g.items.cap = 3;
    const swallowed = [0, 1, 2].map(() => {
      until(g, () => l.braced === 0 && l.act.kind === 'roam');
      Object.assign(g.rig, { x: 20.5, y: FLOOR - RIG.halfHeight, vx: 0, vy: 0, fuel: maxFuel(g) });
      expect(useItem(g, 'cap')).toBe(true);
      // The rig is quiet and out of the way, so the charge is all that the Listener hears.
      g.rig.x = 2.5;
      const { hp } = l;
      g.events.length = 0;
      until(g, () => g.charges.length === 0);
      expect(g.events.map(({ kind }) => kind)).toContain('swallowed');
      return hp - l.hp;
    });
    const [first = 0, ...others] = swallowed;
    expect(first).toBeGreaterThanOrEqual(50);
    expect(others).toEqual([1, 2].map((before) => expect.closeTo(first * 0.65 ** (before * 50 / 140))));
  });

  it.each(BOSS_KINDS)('until a new fight begins: %s', (kind) => {
    const g = inFight(bossAt(kind));
    g.boss.blasted = 190;
    g.rig.y = CEILING - 40;
    run(g, 0.1);
    expect(g.boss).toMatchObject({ mode: 'asleep', blasted: 0 });
    expect(createGame(2, undefined, bossAt(kind)).boss.blasted).toBe(0);
  });

  it('and the game says so once in a fight, before the second one', () => {
    const g = inFight();
    const said = (hit: () => unknown): number => {
      g.events.length = 0;
      hit();
      return g.events.filter(({ kind }) => kind === 'firstBlast').length;
    };
    expect(said(() => blast(g, 50, CEILING))).toBe(0);
    expect([1, 2, 3].map(() => said(() => blast(g, 50)))).toEqual([1, 0, 0]);
  });

  it('but does not say so when the first one beats it', () => {
    const g = inFight();
    keeperOf(g).hp = 1;
    blast(g, 50);
    expect(g.boss.mode).not.toBe('fighting');
    expect(g.events.map(({ kind }) => kind)).not.toContain('firstBlast');
  });
});

describe('a save in the middle of a fight', () => {
  function reload(g: Game, edit: (fight: Record<string, unknown>) => void = () => {}): Game {
    const data = JSON.parse(serialize(g));
    edit(data.fight);
    const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
    if (loaded.kind !== 'loaded') throw new Error('the save did not load');
    return loaded.game;
  }

  it.each(BOSS_KINDS)('knows how much the charges have hurt the boss: %s', (kind) => {
    const g = inFight(bossAt(kind));
    g.boss.blasted = 190;
    expect(reload(g).boss).toMatchObject({ mode: 'fighting', kind, blasted: 190 });
  });

  it('from before the game counted this starts at zero', () => {
    const g = inFight();
    Object.assign(keeperOf(g), { hp: 700, blasted: 190 });
    expect(reload(g, (fight) => { delete fight['blasted']; }).boss).toMatchObject({ mode: 'fighting', hp: 700, blasted: 0 });
  });

  it('goes on if the number is broken, and no charge is stronger than the first one', () => {
    const g = inFight();
    for (const broken of [-500, 'much', null, []]) expect(reload(g, (fight) => { fight['blasted'] = broken; }).boss).toMatchObject({ mode: 'fighting', blasted: 0 });
  });
});

/**
 * Sets every charge of a full bay on the boss, one after the other, and never drills. `placeOf` says where the next one
 * hits, or null while none would. Nothing hurts this rig, so no driver gets more out of the charges.
 */
function bombard(g: Game, placeOf: () => Place | null): { readonly hits: number; readonly left: number } {
  Object.assign(g.items, FULL);
  Object.assign(g.rig, { x: WORLD.width / 2, y: FLOOR - RIG.halfHeight });
  let [hits, left] = [0, health(g)];
  for (let t = 0; t < 600 && g.status.kind === 'active' && g.items.breach + g.items.cap + g.charges.length > 0; t += DT) {
    const place = g.charges.length === 0 && g.boss.braced === 0 ? placeOf() : null;
    const [x, y] = place ?? [WORLD.width / 2, FLOOR - RIG.halfHeight];
    Object.assign(g.rig, { x, y, vx: 0, vy: 0, mercy: 1, fuel: maxFuel(g) });
    if (place) useItem(g, g.items.breach > 0 ? 'breach' : 'cap');
    step(g, NO_INPUT, DT);
    g.events.length = 0;
    if (health(g) < left) hits += 1;
    left = health(g);
  }
  expect(g.items).toMatchObject({ ...EMPTY, foam: FULL.foam });
  return { hits, left };
}

describe('ten breaching charges and ten blast caps that all hit', () => {
  const ALL = 2 * MAX_ITEM_STACK;

  it('leave more than three quarters of the Keeper', () => {
    const g = createGame(1);
    const k = keeperOf(g);
    const { hits, left } = bombard(g, () => (k.mode === 'fighting' ? [k.x, k.y - KEEPER.halfHeight - RIG.halfHeight] : null));
    expect(hits).toBe(ALL);
    expect(left).toBeGreaterThan(3 / 4);
    expect((1 - left) * KEEPER.maxHp).toBeCloseTo(398.3, 0);
  });

  it('leave more than half of the Choir', () => {
    const g = createGame(1, undefined, bossAt('choir'));
    const { hits, left } = bombard(g, () => {
      // One that has only just come down, so it is still there when the charge goes off.
      const bell = choirOf(g).bells.find(({ hp, place }) => hp > 0 && place.kind === 'stuck' && place.left > 1);
      return bell ? [bell.x, bell.y - CHOIR.height - RIG.halfHeight] : null;
    });
    expect(hits).toBe(ALL);
    expect(left).toBeGreaterThan(1 / 2);
  });

  it('leave more than three fifths of the Listener, also if each one goes off in its throat', () => {
    const g = createGame(1, undefined, bossAt('listener'));
    const l = listenerOf(g);
    const { hits, left } = bombard(g, () => {
      if (l.act.kind === 'gape') return l.act.left > 1 ? [l.act.spot.column + 0.5, l.act.spot.floor - RIG.halfHeight] : null;
      // A hollow that never falls in, and a noise in it.
      for (let x = 5; x < WORLD.width - 5; x++) for (let y = CEILING + 4; y < CEILING + 10; y++) setCell(g.world, x, y, CELL.empty);
      if (l.act.kind === 'roam') makeNoise(g, 'slam', WORLD.width / 2, CEILING + 10);
      return null;
    });
    expect(hits).toBe(ALL);
    expect(left).toBeGreaterThan(3 / 5);
  });

  it('leave more than two thirds of the Vise, and break neither jaw', () => {
    const g = createGame(1, undefined, bossAt('vise'));
    const v = viseOf(g);
    const { hits, left } = bombard(g, () => (v.mode === 'fighting' ? openHinge(g, 0) : null));
    expect(hits).toBe(ALL);
    expect(left).toBeGreaterThan(2 / 3);
    expect(v.jaws[0].hp).toBeGreaterThan(0);
  });
});

describe('ten cans of weld foam and all of these charges against the Keeper', () => {
  it.each([
    ['stays on its back whatever happens', STYLES.careless], ['only hops when spines glow', STYLES.lowHop],
  ] as const satisfies readonly (readonly [string, Style])[])('win at most one fight in four for a driver who %s', (_, style) => {
    const fights = Array.from({ length: 48 }, (__, i) => simulateKeeper(enterKeeper(i + 1, 4), { ...style, items: FULL }));
    expect(fights.filter(({ won }) => won).length).toBeLessThanOrEqual(48 / 4);
  }, 60_000);
});
