import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, type AchievementId } from '../src/data/achievements';
import { BOSS_KINDS, ROUNDS } from '../src/data/bosses';
import { PART_IDS, PARTS } from '../src/data/parts';
import { NO_PERKS } from '../src/data/perks';
import { metBosses, noteMeeting } from '../src/sim/met';
import { practiceGame, TIER_FIVE } from '../src/sim/practice';
import { loadProfile, saveProfile } from '../src/sim/profile';
import type { SaveStore } from '../src/sim/save';
import { createGame, maxFuel, maxHull } from '../src/sim/state';
import { collectSave, placeSave, readSave, sealSave } from '../src/sim/transfer';
import { testStore } from '../src/ui/slot';
import { bossAt, makeStore, until } from './helpers';

const KEY = 'gravelheart.profile';
const driver = (change: Partial<ReturnType<typeof loadProfile>> = {}): SaveStore => {
  const store = makeStore();
  saveProfile(store, { ...loadProfile(store), ...change });
  return store;
};
const withMet = (met: unknown): SaveStore => {
  const store = driver();
  store.setItem(KEY, JSON.stringify({ ...JSON.parse(store.getItem(KEY) ?? '{}'), met }));
  return store;
};
/** What a version from before the maps stored after so many wins. */
const withWins = (wins: number): SaveStore => {
  const store = makeStore();
  store.setItem(KEY, JSON.stringify({ bossesBeaten: Math.min(wins, 2), bossWins: { 3: wins } }));
  return store;
};
const strengths = (store: SaveStore): Record<string, number> => Object.fromEntries(metBosses(store).map(({ kind, strengths }) => [kind, strengths]));

/** A run against the boss with this number, with a rig of these tiers. */
function rigFor(bossNumber: number, tier: number): ReturnType<typeof createGame> {
  const g = createGame(3, { ...NO_PERKS, armor: 2 }, bossNumber);
  for (const id of PART_IDS) g.upgrades[id] = tier;
  return g;
}

describe('the bosses that a driver has met', () => {
  it('are none at first, and none in a profile that cannot be read', () => {
    expect(metBosses(makeStore())).toEqual([]);
    expect(metBosses(driver({ echoes: 500 }))).toEqual([]);
    const broken = makeStore();
    broken.setItem(KEY, '{"met":{"keeper"');
    expect(metBosses(broken)).toEqual([]);
  });

  it.each([
    [1, { keeper: 1 }], [2, { keeper: 1, choir: 1 }], [3, { keeper: 1, choir: 1, listener: 1 }],
    [4, { keeper: 2, choir: 1, listener: 1 }], [7, { keeper: 3, choir: 2, listener: 2 }], [8, { keeper: 3, choir: 3, listener: 2 }],
    [100, { keeper: ROUNDS, choir: ROUNDS, listener: ROUNDS }],
  ])('are those that fell, in a profile with %i wins from an older version', (wins, met) => {
    const store = withWins(wins);
    expect(strengths(store)).toEqual(met);
    for (const { parts } of metBosses(store)) expect(parts).toBeNull();
  });

  it.each(Object.keys(ACHIEVEMENTS) as AchievementId[])('are the ones that an older achievement is about: %s', (id) => {
    const { goal } = ACHIEVEMENTS[id];
    const store = driver({ achievements: { [id]: { at: 1, run: null } } });
    expect(Object.keys(strengths(store))).toEqual('boss' in goal ? [goal.boss] : []);
  });

  it('keep the rig of the last fight and the most strength, each boss on its own', () => {
    const store = driver({ echoes: 77, runsEnded: 5 });
    const before = loadProfile(store);
    const again = BOSS_KINDS.length;
    expect(noteMeeting(store, rigFor(again, 5))).toBe(true);
    noteMeeting(store, rigFor(1, 3));
    noteMeeting(store, rigFor(0, 2));
    const [keeper, choir, ...others] = metBosses(store);
    expect(others).toEqual([]);
    expect(keeper).toEqual({ kind: 'keeper', strengths: 2, parts: rigFor(0, 2).upgrades });
    expect(choir).toEqual({ kind: 'choir', strengths: 1, parts: rigFor(0, 3).upgrades });
    expect(loadProfile(store)).toEqual(before);
    // Practice takes the permanent upgrades of today, so those of the fight are nowhere.
    expect(JSON.parse(store.getItem(KEY) ?? '').met.keeper).toEqual({ strength: 1, upgrades: rigFor(0, 2).upgrades });
  });

  it('count by the boss of the run, also in one from when there were fewer kinds', () => {
    const store = driver();
    const old = createGame(3, NO_PERKS, 5, 2);
    expect(old.boss.kind).toBe('choir');
    noteMeeting(store, old);
    expect(strengths(store)).toEqual({ choir: 3 });
    noteMeeting(store, createGame(3, NO_PERKS, 3, 4));
    expect(strengths(store)).toEqual({ choir: 3, vise: 1 });
  });

  it('stay when the profile is stored again, also by a version that does not know them', () => {
    const store = driver();
    noteMeeting(store, rigFor(0, 3));
    const met = metBosses(store);
    const { echoes, perks, runsEnded, bosses, lastMap, lastStrengths, endedSeeds, achievements, oresSold, relicsFound, wantsPaint, boughtAugments, lastBrought } = loadProfile(store);
    saveProfile(store, { echoes: echoes + 1, perks, runsEnded, bosses, lastMap, lastStrengths, endedSeeds, achievements, oresSold, relicsFound, wantsPaint, boughtAugments, lastBrought });
    expect(metBosses(store)).toEqual(met);
  });

  it('keep what a newer version has added', () => {
    const later = { strength: 2, upgrades: { drill: 9 } };
    const store = withMet({ later, keeper: { strength: 3, crew: 'Quill' } });
    noteMeeting(store, rigFor(0, 1));
    expect(JSON.parse(store.getItem(KEY) ?? '')).toMatchObject({ met: { later, keeper: { strength: 3, crew: 'Quill', upgrades: { drill: 1 } } } });
  });

  it('survive damage one by one, and it never makes a rig or a boss stronger than there is', () => {
    for (const met of [null, 7, 'keeper', [], { keeper: 5, choir: null, listener: 'x' }]) expect(metBosses(withMet(met)), JSON.stringify(met)).toEqual([]);
    const top = Object.fromEntries(PART_IDS.map((id) => [id, PARTS[id].tiers.length - 1]));
    const store = withMet({
      keeper: { strength: 1e9, upgrades: Object.fromEntries(PART_IDS.map((id) => [id, 99])) },
      choir: { strength: 'much', upgrades: { drill: 'big', hull: -4, engine: 2.5, tank: null } },
      listener: { strength: -5, upgrades: 'gone' },
    });
    const none = Object.fromEntries(PART_IDS.map((id) => [id, 0]));
    expect(metBosses(store)).toEqual([
      { kind: 'keeper', strengths: ROUNDS, parts: top },
      { kind: 'choir', strengths: 1, parts: { ...none, engine: 2 } },
      { kind: 'listener', strengths: 1, parts: null },
    ]);
    noteMeeting(store, rigFor(1, 4));
    expect(metBosses(store)[1]).toMatchObject({ strengths: 1, parts: { drill: 4 } });
  });

  it('go along to another device', async () => {
    const [here, there] = [driver({ echoes: 9 }), driver()];
    noteMeeting(here, rigFor(bossAt('choir', 1), 3));
    const read = await readSave(await sealSave(collectSave(here, false)));
    if (read.kind !== 'read') throw new Error(`the save is ${read.kind}`);
    expect(placeSave(there, read.save, 'page')).toBeNull();
    expect(strengths(there)).toEqual({ choir: 2 });
    expect(metBosses(there)).toEqual(metBosses(here));
  });

  it('are others in the slot for test saves', () => {
    const real = driver();
    const test = testStore(real);
    noteMeeting(test, rigFor(1, 3));
    expect(strengths(real)).toEqual({});
    noteMeeting(real, rigFor(0, 3));
    expect(strengths(test)).toEqual({ choir: 1 });
  });
});

describe('the rig for practice', () => {
  it('has these parts and permanent upgrades, full gauges, and the same items for everybody', () => {
    const plain = practiceGame(1, 0);
    const [parts, perks] = [rigFor(0, 2).upgrades, { jobs: 1, dig: 1, fuel: 2, armor: 1, price: 1, kit: 1 }];
    const own = practiceGame(1, 0, parts, perks);
    expect(own.upgrades).toEqual(parts);
    expect(own.perks).toEqual(perks);
    expect([own.rig.fuel, own.rig.hull]).toEqual([maxFuel(own), maxHull(own)]);
    expect(own.items).toEqual(plain.items);
    expect(own.rig).toMatchObject({ x: plain.rig.x, y: plain.rig.y });
  });

  it('is a copy, so the fight changes nothing in what the profile remembers', () => {
    practiceGame(1, 0).upgrades.drill = 6;
    expect(TIER_FIVE.drill).toBe(4);
  });

  it('has to drill through the floor, also with Down held by a driver who can slam', () => {
    // The first Keeper is before the slam, and the next boss after it.
    const toTheFight = [0, 1].map((number) => {
      const g = practiceGame(1, number);
      return until(g, () => g.boss.mode === 'fighting', { down: true });
    });
    expect(toTheFight[0]).toBeGreaterThan(1);
    expect(toTheFight[1]).toBeCloseTo(toTheFight[0] ?? 0, 1);
  });
});
