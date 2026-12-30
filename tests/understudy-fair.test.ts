import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { step } from '../src/sim/game';
import { maxFuel, maxHull, NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { guardOf, UNDERSTUDY, type Understudy } from '../src/sim/understudy';
import { makeRng } from '../src/util';
import { DT, understudyOf } from './helpers';
import { asPerson, enterUnderstudy, simulate, STYLES, type Style } from './understudyPilot';

describe('no cheap way beats the Understudy', () => {
  /** So many fights of a driver with parts of tier 5, who is no machine: each sign takes them another time. */
  const fightsOf = (style: Style, fights = 8, from = 1, shield = 4): readonly ReturnType<typeof simulate>[] =>
    Array.from({ length: fights }, (_, i) => {
      const g = enterUnderstudy(from + i, 4);
      g.upgrades.cooling = shield;
      return simulate(g, asPerson(style), 400);
    });
  const wins = (fights: readonly ReturnType<typeof simulate>[]): number => fights.filter(({ won }) => won).length;
  const winsOf = (...fights: Parameters<typeof fightsOf>): number => wins(fightsOf(...fights));

  it('but a careful driver has a good chance, without items', () => {
    expect(winsOf(STYLES.careful, 24)).toBeGreaterThanOrEqual(10);
  });

  it.each([
    ['slams at every sign', STYLES.slammer], ['gets out of the way of every sign', STYLES.dodger], ['never turns over', { ...STYLES.careful, turns: false }],
    ['does not look at the rocks', { ...STYLES.careful, misses: ['rocks'] }], ['does not see that it revs up', { ...STYLES.careful, misses: ['rev'] }],
    ['stays on it while it rattles', { ...STYLES.careful, misses: ['rattle'] }], ['does not look when it turns over by itself', { ...STYLES.careful, misses: ['whirl'] }],
    ['waits high up in the air', { ...STYLES.careful, height: 8 }], ['waits at the left wall', { ...STYLES.careful, column: 0.6 }],
    ['waits at the right wall', { ...STYLES.careful, column: WORLD.width - 0.6 }], ['does not look when it dashes', { ...STYLES.careful, misses: ['dash'] }],
    ['does not look at its charges', { ...STYLES.careful, misses: ['bombs'] }],
  ] as const satisfies readonly (readonly [string, Style])[])('a driver who %s mostly loses', (_, style) => {
    // Two of eight can be luck. Then twice as many fights have to tell.
    if (winsOf(style) > 2) expect(winsOf(style, 16, 20)).toBeLessThanOrEqual(4);
  });

  it('a driver who never looks at its feet, and always slams a few tiles toward the middle, mostly loses, also with all that practice gives', () => {
    const fights = fightsOf(STYLES.blind, 16);
    expect(wins(fights)).toBeLessThanOrEqual(2);
    // Most of its health is still there. If its plate always came straight at the rig, they would get through more than half of it.
    expect(fights.reduce((sum, { left }) => sum + left, 0) / fights.length).toBeGreaterThan(0.6);
    expect(winsOf({ ...STYLES.blind, hasKit: true }, 16)).toBeLessThanOrEqual(3);
  });

  it('with all that practice gives, a driver who never looks at its feet and slams every time mostly loses, also if they use its roof whenever they can', () => {
    expect(winsOf({ ...STYLES.slammer, misses: ['guard'], roof: 'always', hasKit: true }, 24)).toBeLessThanOrEqual(3);
  });

  it('a driver who does nothing loses, and so does one who only turns over', () => {
    expect(winsOf(STYLES.still, 4)).toBe(0);
    expect(winsOf({ ...STYLES.still, turns: true }, 4)).toBe(0);
  });

  it.each([[10, 5], [20, 6]] as const)('%i breaching charges do not win it for a driver who gets out of the way of every sign and never slams in the air, with shield tier %i', (mines, tier) => {
    expect(winsOf({ ...STYLES.dodger, mines }, 8, 1, tier - 1)).toBeLessThanOrEqual(1);
  });

  it('all the charges of practice do not win it for a driver who stands still', () => {
    expect(winsOf({ ...STYLES.still, turns: true, hasKit: true }, 6)).toBeLessThanOrEqual(1);
  });
});

/** The game as it is now, with its own random numbers, so that it can go on in many ways from here. Only what the fight changes is new. */
const copy = (g: Game): Game => {
  const { rig, boss, flip, cut, charges, items } = structuredClone({ rig: g.rig, boss: g.boss, flip: g.flip, cut: g.cut, charges: g.charges, items: g.items });
  return { ...g, rig, boss, flip, cut, charges, items, rng: Object.assign(makeRng(0), { state: Reflect.get(g.rng, 'state') }), events: [] };
};
const KEYS: readonly Partial<Controls>[] = [{}, { left: true }, { right: true }, { up: true }, { up: true, left: true }, { up: true, right: true }, { left: true, down: true }, { right: true, down: true }];

/** Holds some keys for a time, and says whether the rig stays whole. */
function survives(g: Game, keys: Partial<Controls>, seconds: number): boolean {
  for (let t = 0; t < seconds; t += DT) {
    step(g, { ...NO_INPUT, ...keys }, DT);
    if (g.events.some((e) => e.kind === 'hurt' && e.cause !== 'fall')) return false;
    g.events.length = 0;
  }
  return true;
}

/** Whether a driver can press something from here on that keeps the rig whole for so long. */
function canEscape(from: Game, seconds: number): boolean {
  // Mostly, one direction is enough.
  if (KEYS.some((keys) => survives(copy(from), keys, seconds))) return true;
  let alive: readonly Game[] = [from];
  for (let left = seconds; left > 0; left -= 0.25) {
    const next = new Map<string, Game>();
    for (const state of alive) {
      for (const keys of KEYS) {
        const g = copy(state);
        if (!survives(g, keys, Math.min(left, 0.25))) continue;
        const at = `${Math.round(g.rig.x)} ${Math.round(g.rig.y / 1.5)} ${Math.sign(Math.round(g.rig.vx / 4))} ${g.rig.vy > 6}`;
        if (!next.has(at)) next.set(at, g);
      }
    }
    // Enough of the places that a rig can reach, from all over the chamber.
    alive = [...next.values()].filter((_, i) => i % Math.ceil(next.size / 24) === 0);
    if (alive.length === 0) return false;
  }
  return true;
}

describe('a driver who sees each sign after 0.3 seconds', () => {
  /** When the sign of an act showed. The feet in the air show later than the turn. */
  const signOf = (u: Understudy): string => `${u.act.kind}${guardOf(u) ?? ''}${u.act.kind === 'down' && u.act.left < UNDERSTUDY.rattleSeconds ? ' rattles' : ''}`;

  /** It stands on its own side, or falls home. A driver sees where it is there, whatever it does. */
  const isHome = (g: Game, { act, way }: Understudy): boolean =>
    way !== g.flip.pull && (['mirror', 'sign', 'bombs', 'dash', 'whirl'].includes(act.kind) || (act.kind === 'leap' && act.isDone));

  /** Every hit in so many seconds that no key avoids from 0.3 s after its first sign. A wave that was on its way before counts too. */
  function unfairHits(g: Game, style: Style, seconds: number): { readonly hits: number; readonly unfair: readonly string[] } {
    const u = understudyOf(g);
    const past: { readonly t: number; readonly g: Game }[] = [];
    const unfair: string[] = [];
    const born = new Map<object, number>();
    const gone = new Map<object, number>();
    const starts: { readonly sign: string; readonly t: number }[] = [];
    /** Which signs come before a hit by its body. */
    const before: Readonly<Record<string, string>> = { leap: 'whirl', charge: 'rev', whirl: 'down', cross: 'cross' };
    let [t, hits] = [0, 0];
    let home: number | null = null;
    let flying: readonly object[] = [];
    simulate(g, style, seconds, () => {
      t += DT;
      const now: readonly object[] = [...u.rocks, ...u.bombs];
      for (const thing of now) if (!born.has(thing)) born.set(thing, t);
      const landed = flying.filter((thing) => !now.includes(thing));
      for (const thing of landed) gone.set(thing, t);
      home = isHome(g, u) ? home ?? t : null;
      const sign = signOf(u);
      if (starts.at(-1)?.sign !== sign) starts.push({ sign, t });
      for (const e of g.events) {
        if (e.kind !== 'hurt' || e.cause === 'fall') continue;
        hits += 1;
        let seen = Math.min(t, ...(e.cause === 'understudy' ? [] : landed.map((thing) => born.get(thing) ?? t)));
        if (e.cause === 'understudy') {
          const first = before[u.act.kind] ?? u.act.kind;
          seen = starts.findLast((start, i) => start.sign.startsWith(first) && !(starts[i - 1]?.sign ?? '').startsWith(first))?.t ?? t;
          if (u.act.kind === 'cross') seen += u.act.shows;
          seen = Math.min(seen, starts.findLast((start) => start.sign === 'down rattles' && t - start.t < 1)?.t ?? t);
          // Three seconds are enough to get out of its way.
          if (home !== null) seen = Math.min(seen, Math.max(home, t - 3));
        }
        // What a dash tears loose comes after the sign of the dash.
        if (e.cause === 'dash') seen = starts.findLast(({ sign: first, t: at }, i) => first === 'sign' && starts[i + 1]?.sign === 'dash' && at < seen)?.t ?? seen;
        const signs = [seen];
        for (;;) {
          const earlier = [...born].filter(([thing, at]) => at < seen && (gone.get(thing) ?? t) >= seen).map(([, at]) => at);
          if (earlier.length === 0 || t - Math.min(...earlier) > 7) break;
          seen = Math.min(...earlier);
          signs.push(seen);
        }
        const froms = signs.map((sign) => past.find((state) => state.t >= sign + 0.3));
        // A driver can also begin later, from where the rig was then.
        const first = froms.at(-1)?.t ?? t;
        const later = past.filter((state) => state.t > first && state.t < t - 0.15);
        const isFair = [...froms, ...later].some((from) => from !== undefined && canEscape(from.g, t - from.t + 0.25));
        if (!isFair) unfair.push(`${e.cause} in ${u.act.kind} at ${t.toFixed(2)} s, seed ${g.seed}`);
      }
      flying = now;
      if (t - (past.at(-1)?.t ?? -1) >= 0.1) past.push({ t, g: copy(g) });
      while (t - (past[0]?.t ?? t) > 7.5) past.shift();
      Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
    });
    return { hits, unfair };
  }

  it.each([
    ['stands still', STYLES.still, 1_000, 0], ['stands still, once it is half beaten', STYLES.still, 500, 0], ['turns over and does nothing else', { ...STYLES.still, turns: true }, 500, 0],
    ['slams at every sign', STYLES.slammer, 500, 0], ['stands at a wall', { ...STYLES.still, turns: true, column: 1 }, 500, 0], ['has a slow rig with a full bay', STYLES.ordinary, 500, 60],
  ] as const)('could have avoided every hit: one who %s', (_, style, hp, load) => {
    const g = enterUnderstudy(4, 4);
    understudyOf(g).hp = hp;
    if (load > 0) { g.cargo[0] = load; g.upgrades.engine = 1; }
    const { hits, unfair } = unfairHits(g, style, 35);
    expect(hits).toBeGreaterThan(0);
    expect(unfair).toEqual([]);
  });
});
