import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { BOSS_KINDS, type BossKind } from '../src/data/bosses';
import { PART_IDS, PARTS } from '../src/data/parts';
import { NO_PERKS, PERKS } from '../src/data/perks';
import { SHIELD_NEWS } from '../src/data/radio';
import { CEILING, FLOOR } from '../src/sim/arena';
import { makeNoise } from '../src/sim/boss';
import { buyPart, newsInFight, resumeRadio, step } from '../src/sim/game';
import { metBosses, noteMeeting } from '../src/sim/met';
import { practiceGame } from '../src/sim/practice';
import { loadProfile } from '../src/sim/profile';
import { land } from '../src/sim/rig';
import { loadGame, saveGame, serialize } from '../src/sim/save';
import { createGame, HARDEST_HITS, hardestHit, hitRig, maxFuel, maxHull, NO_INPUT, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { bossAt, DT, makeStore, plainGame, putInCell, until } from './helpers';

const SHIELDS = PARTS.cooling.tiers;
const TIERS = [...SHIELDS.keys()];

/** What a hit takes that costs a rig with the fifth tier this much. */
function taken(usual: number, cooling: number, by: BossKind | 'hum' = 'keeper', armor = 0): number {
  const g = createGame(1, { ...NO_PERKS, armor });
  Object.assign(g.upgrades, { cooling, hull: 5 });
  g.rig.hull = 260;
  expect(hitRig(g, by, usual, 0, 0)).toBe(true);
  return 260 - g.rig.hull;
}

describe('the shield', () => {
  it('blocks what the cooling blocked before, and 90% with a last tier that no other part has', () => {
    expect(SHIELDS.map(({ value }) => value)).toEqual([0, 0.14, 0.3, 0.48, 0.66, 0.82, 0.9]);
    for (const id of PART_IDS) expect(PARTS[id].tiers, id).toHaveLength(id === 'cooling' ? 7 : 6);
    // Nobody buys the last one by accident, or on the way to the rest.
    const others = PART_IDS.filter((id) => id !== 'cooling').reduce((sum, id) => sum + PARTS[id].tiers[5]!.price, 0);
    expect(SHIELDS[6]?.price).toBeGreaterThan(others);
  });

  it('decides what the hit of a boss costs, and tier 5 leaves the numbers of the bosses as they are', () => {
    expect(TIERS.map((tier) => Math.round(taken(30, tier)))).toEqual([88, 76, 62, 46, 30, 16, 9]);
    for (const usual of [12, 14, 16, 18, 20, 25, 26, 28, 30, 32, 40]) expect(260 - taken(usual, 4), `${usual}`).toBe(260 - usual);
    for (const by of [...BOSS_KINDS, 'hum'] as const) expect(taken(30, 0, by), by).toBeCloseTo(30 / 0.34, 6);
  });

  it('works together with the permanent upgrade against damage', () => {
    const armor = PERKS.armor.levels.length;
    expect(taken(30, 0, 'keeper', armor)).toBeCloseTo((30 / 0.34) * 0.45, 6);
    expect(taken(30, 6, 'keeper', armor)).toBeCloseTo((30 / 3.4) * 0.45, 6);
  });

  it('lets no hit end a run with a whole hull of tier 4, however hard the boss hits', () => {
    for (const hull of [3, 4, 5]) for (const cooling of TIERS) {
      const g = createGame(1);
      Object.assign(g.upgrades, { hull, cooling });
      g.rig.hull = maxHull(g);
      hitRig(g, 'keeper', 60, 0, 0);
      expect(g.status, `hull ${hull + 1}, shield ${cooling + 1}`).toEqual({ kind: 'active' });
    }
    expect(taken(60, 0)).toBe(100);
  });

  it.each([['magma', CELL.magma, 46], ['gas', CELL.gas, 30 + 301 * 0.16]] as const)('blocks the same share of %s', (_, cell, whole) => {
    for (const { value } of SHIELDS) {
      const g = plainGame();
      Object.assign(g.upgrades, { hull: 5, drill: 5, cooling: SHIELDS.findIndex((tier) => tier.value === value) });
      g.rig.hull = 260;
      putInCell(g, 10, 300);
      setCell(g.world, 10, 301, cell);
      until(g, () => g.rig.hull < 260, { down: true }, 4);
      expect(260 - g.rig.hull, `${value}`).toBeCloseTo(whole * (1 - value), 6);
    }
  });

  it('does nothing against a hard landing', () => {
    const hurt = TIERS.map((cooling) => {
      const g = plainGame();
      Object.assign(g.upgrades, { hull: 5, cooling });
      g.rig.hull = 260;
      land(g, RIG.terminalFall);
      return 260 - g.rig.hull;
    });
    expect(hurt[0]).toBeGreaterThan(5);
    expect(new Set(hurt).size).toBe(1);
  });
});

/** Everything that hurts a rig in a minute with a boss. The boss does the same whatever the hits cost, because the hull is always whole. */
function minuteWith(bossNumber: number, cooling: number, round: number): readonly { readonly cause: string; readonly amount: number }[] {
  const g = plainGame(3, bossAt(BOSS_KINDS[bossNumber]!, round));
  Object.assign(g.upgrades, { drill: 4, hull: 5, tank: 4, engine: 4, cooling });
  Object.assign(g.rig, { x: 14, y: FLOOR - RIG.halfHeight, vx: 0, vy: 0, grounded: true, hull: maxHull(g), fuel: maxFuel(g) });
  for (let row = FLOOR - 6; row < FLOOR; row++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, row, CELL.empty);
  // The wake of the Vise is long, and hurts nobody.
  if (g.boss.kind === 'vise' && g.boss.turn.kind === 'wake') g.boss.turn.left = 1;
  const hurt: { cause: string; amount: number }[] = [];
  for (let t = 0; t < 60; t += DT) {
    Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
    // Only the Listener cares about that, and without it, it waits. It can let the noise of a drill pass, but not this one.
    if (t % 5 < DT) makeNoise(g, 'slam', g.rig.x, FLOOR);
    // Below half of their health, bosses have more ways to hurt.
    const { boss } = g;
    if (t > 30 && boss.kind === 'vise') boss.jaws[0].hp = Math.min(boss.jaws[0].hp, 300);
    else if (t > 30 && boss.kind !== 'vise' && boss.kind !== 'choir') boss.hp = Math.min(boss.hp, 400);
    step(g, { ...NO_INPUT, left: t % 8 > 4 && t % 8 < 5, right: t % 8 > 1 && t % 8 < 2, up: t % 8 > 6 }, DT);
    for (const event of g.events.splice(0)) if (event.kind === 'hurt') hurt.push({ cause: event.cause, amount: event.amount });
  }
  return hurt;
}

describe('every way a boss hurts the rig', () => {
  it.each(BOSS_KINDS.map((kind, number) => [kind, number] as const))('goes through the shield: %s', (kind, number) => {
    for (const round of [0, 2]) {
      const usual = minuteWith(number, 4, round);
      expect(usual.filter(({ cause }) => cause !== 'fall').length, `${kind}, round ${round}`).toBeGreaterThan(4);
      for (const tier of [0, 2, 6]) {
        const share = (1 - SHIELDS[tier]!.value) / (1 - SHIELDS[4]!.value);
        const other = minuteWith(number, tier, round);
        expect(other.map(({ cause }) => cause)).toEqual(usual.map(({ cause }) => cause));
        for (const [i, { cause, amount }] of other.entries()) {
          expect(amount, `${kind}, round ${round}, tier ${tier + 1}, ${cause}`).toBeCloseTo(cause === 'fall' ? usual[i]!.amount : Math.min(100, usual[i]!.amount * share), 6);
        }
      }
    }
  });
});

describe('what the Works says about a hard hit', () => {
  it.each(BOSS_KINDS)('is the hardest one of the boss in this run: %s', (kind) => {
    const g = plainGame(1, bossAt(kind));
    Object.assign(g.upgrades, { drill: 4, hull: 5, tank: 4, engine: 4, cooling: 4 });
    Object.assign(g.rig, { x: 14, y: FLOOR - RIG.halfHeight, grounded: true });
    for (let row = FLOOR - 9; row < FLOOR; row++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, row, CELL.empty);
    let hardest = 0;
    for (let i = 0; i < 40 / DT; i++) {
      Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
      // The driver goes where it hurts most: on the back of the Keeper, under a bell that shakes, and at every noise. The Vise bites whoever stays where they are, and the Understudy lands on them.
      if (i % Math.round(1.5 / DT) === 0) {
        const { boss } = g;
        if (boss.kind === 'keeper') Object.assign(g.rig, { x: boss.x, y: boss.y - 3, vx: 0, vy: 0 });
        else if (boss.kind === 'choir') Object.assign(g.rig, { x: (boss.bells.find(({ place }) => place.kind === 'shake') ?? boss.bells[0]!).x, y: FLOOR - RIG.halfHeight, vx: 0, vy: 0 });
        else if (boss.kind === 'listener') makeNoise(g, 'drill', g.rig.x, FLOOR);
        else if (boss.kind === 'understudy' && boss.act.kind === 'mirror') {
          // Right under its leap, and with nothing else on the way that hits first.
          Object.assign(boss, { act: { kind: 'whirl', left: DT, isFalse: false }, rocks: [], bombs: [] });
          Object.assign(g.rig, { x: boss.x, y: FLOOR - RIG.halfHeight, vx: 0, vy: 0 });
        }
      }
      step(g, NO_INPUT, DT);
      for (const event of g.events.splice(0)) if (event.kind === 'hurt' && event.cause !== 'fall') hardest = Math.max(hardest, event.amount);
    }
    expect(hardest).toBeCloseTo(HARDEST_HITS[kind], 6);
  });

  it('is what that hit would take from this rig, with every tier, also with better armor', () => {
    for (const kind of BOSS_KINDS) for (const armor of [0, 2]) for (const cooling of TIERS) {
      const g = createGame(1, { ...NO_PERKS, armor }, bossAt(kind));
      Object.assign(g.upgrades, { cooling: 3, hull: 5 });
      expect(hardestHit(g, cooling), `${kind}, armor ${armor}, tier ${cooling + 1}`).toBeCloseTo(taken(HARDEST_HITS[kind], cooling, kind, armor), 6);
      expect(g.upgrades.cooling).toBe(3);
    }
  });
});

describe('the message in a run from before the shield', () => {
  it('goes to the radio or to the pause menu, and never to both', () => {
    for (const kind of BOSS_KINDS) for (const [mode, y, isInFight] of [['asleep', 300, false], ['fighting', CEILING - 3, false], ['fighting', CEILING + 3, true]] as const) {
      const g = plainGame(1, bossAt(kind));
      g.boss.mode = mode;
      g.rig.y = y;
      resumeRadio(g);
      const sent = g.events.flatMap((event) => (event.kind === 'radio' ? [event.message] : []));
      expect([sent.includes(SHIELD_NEWS), newsInFight(g)], `${kind}, ${mode} at ${y}`).toEqual(isInFight ? [false, SHIELD_NEWS] : [true, null]);
    }
  });
});

describe('a save with the shield', () => {
  const load = (text: string): Game => {
    const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
    if (loaded.kind !== 'loaded') throw new Error(`the save is ${loaded.kind}`);
    return loaded.game;
  };

  it('keeps the name from before the change, and every tier', () => {
    for (const tier of TIERS) {
      const g = createGame(1);
      g.upgrades.cooling = tier;
      const text = serialize(g);
      expect(JSON.parse(text).upgrades).toEqual({ drill: 0, hull: 0, engine: 0, tank: 0, cooling: tier, bay: 0, lamp: 0 });
      expect(load(text).upgrades.cooling).toBe(tier);
    }
  });

  it('takes a tier that this version does not have as the best one, and loses nothing else', () => {
    const g = createGame(1);
    Object.assign(g, { cash: 1_234 });
    const data = JSON.parse(serialize(g));
    Object.assign(data.upgrades, { cooling: 9, hull: 6 });
    expect(load(JSON.stringify(data))).toMatchObject({ cash: 1_234, upgrades: { cooling: 6, hull: 5 } });
  });

  it('has the last tier once the driver has paid for it and for all the tiers before it', () => {
    const g = createGame(1);
    g.cash = SHIELDS.reduce((sum, { price }) => sum + price, 0) - 1;
    for (let tier = 1; tier <= 5; tier++) expect(buyPart(g, 'cooling'), `${tier}`).toBe(true);
    expect(buyPart(g, 'cooling')).toBe(false);
    expect(g.upgrades.cooling).toBe(5);
    g.cash += 1;
    expect(buyPart(g, 'cooling')).toBe(true);
    expect([g.cash, g.upgrades.cooling]).toEqual([0, 6]);
    const store = makeStore();
    saveGame(store, g);
    expect(loadGame(store)).toMatchObject({ kind: 'loaded', game: { cash: 0, upgrades: { cooling: 6 } } });
  });

  it('brings the last tier to practice', () => {
    const store = makeStore();
    const g = plainGame(1);
    g.upgrades.cooling = 6;
    expect(noteMeeting(store, g)).toBe(true);
    const [met] = metBosses(store);
    expect(met?.rig?.parts.cooling).toBe(6);
    expect(practiceGame(1, 0, met!.rig!, loadProfile(store).perks).upgrades.cooling).toBe(6);
  });
});
