import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, type AchievementId } from '../src/data/achievements';
import { BOSS_KINDS, ROUNDS } from '../src/data/bosses';
import { PART_IDS, PARTS } from '../src/data/parts';
import { NO_PERKS, PERK_IDS, PERKS } from '../src/data/perks';
import { metBosses, noteMeeting } from '../src/sim/met';
import { practiceGame, tierFive } from '../src/sim/practice';
import { loadProfile, saveProfile } from '../src/sim/profile';
import type { SaveStore } from '../src/sim/save';
import { createGame, maxFuel, maxHull } from '../src/sim/state';
import { collectSave, placeSave, readSave, sealSave } from '../src/sim/transfer';
import { testStore } from '../src/ui/slot';
import { makeStore } from './helpers';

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
const strengths = (store: SaveStore): Record<string, number> => Object.fromEntries(metBosses(store).map(({ kind, strengths }) => [kind, strengths]));

/** A run against the boss with this number, with a rig of these tiers. */
function rigFor(bossNumber: number, tier: number, perks = NO_PERKS): ReturnType<typeof createGame> {
  const g = createGame(3, perks, bossNumber);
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
    [4, { keeper: 2, choir: 1, listener: 1 }], [8, { keeper: 3, choir: 3, listener: 2 }],
    [100, { keeper: ROUNDS, choir: ROUNDS, listener: ROUNDS }],
  ])('are those that fell, in a profile with %i wins from an older version', (bossesBeaten, met) => {
    const store = driver({ bossesBeaten });
    expect(strengths(store)).toEqual(met);
    for (const { build } of metBosses(store)) expect(build).toBeNull();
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
    expect(noteMeeting(store, rigFor(again, 5, { ...NO_PERKS, armor: 2 }))).toBe(true);
    noteMeeting(store, rigFor(1, 3));
    noteMeeting(store, rigFor(0, 2, { ...NO_PERKS, dig: 1 }));
    const [keeper, choir, ...others] = metBosses(store);
    expect(others).toEqual([]);
    expect(keeper).toEqual({ kind: 'keeper', strengths: 2, build: { upgrades: rigFor(0, 2).upgrades, perks: { ...NO_PERKS, dig: 1 } } });
    expect(choir).toEqual({ kind: 'choir', strengths: 1, build: { upgrades: rigFor(0, 3).upgrades, perks: NO_PERKS } });
    expect(loadProfile(store)).toEqual(before);
  });

  it('count by the boss of the run, also in one from when there were fewer kinds', () => {
    const store = driver();
    const old = createGame(3, NO_PERKS, 3, 2);
    expect(old.boss.kind).toBe('choir');
    noteMeeting(store, old);
    expect(strengths(store)).toEqual({ choir: 2 });
  });

  it('stay when the profile is stored again, also by a version that does not know them', () => {
    const store = driver();
    noteMeeting(store, rigFor(0, 3));
    const met = metBosses(store);
    const { echoes, perks, runsEnded, bossesBeaten, endedSeeds, achievements, oresSold, relicsFound } = loadProfile(store);
    saveProfile(store, { echoes: echoes + 1, perks, runsEnded, bossesBeaten, endedSeeds, achievements, oresSold, relicsFound });
    expect(metBosses(store)).toEqual(met);
  });

  it('keep what a newer version has added', () => {
    const vise = { strength: 2, upgrades: { drill: 9 } };
    const store = withMet({ vise, keeper: { strength: 3, crew: 'Quill' } });
    noteMeeting(store, rigFor(0, 1));
    expect(JSON.parse(store.getItem(KEY) ?? '')).toMatchObject({ met: { vise, keeper: { strength: 3, crew: 'Quill', upgrades: { drill: 1 } } } });
  });

  it('survive damage one by one, and it never makes a rig or a boss stronger than there is', () => {
    for (const met of [null, 7, 'keeper', [], { keeper: 5, choir: null, listener: 'x' }]) expect(metBosses(withMet(met)), JSON.stringify(met)).toEqual([]);
    const top = Object.fromEntries(PART_IDS.map((id) => [id, PARTS[id].tiers.length - 1]));
    const store = withMet({
      keeper: { strength: 1e9, upgrades: Object.fromEntries(PART_IDS.map((id) => [id, 99])), perks: Object.fromEntries(PERK_IDS.map((id) => [id, 99])) },
      choir: { strength: 'much', upgrades: { drill: 'big', hull: -4, engine: 2.5, tank: null }, perks: 'all' },
      listener: { strength: -5, upgrades: 'gone' },
    });
    const none = Object.fromEntries(PART_IDS.map((id) => [id, 0]));
    expect(metBosses(store)).toEqual([
      { kind: 'keeper', strengths: ROUNDS, build: { upgrades: top, perks: Object.fromEntries(PERK_IDS.map((id) => [id, PERKS[id].levels.length])) } },
      { kind: 'choir', strengths: 1, build: { upgrades: { ...none, engine: 2 }, perks: NO_PERKS } },
      { kind: 'listener', strengths: 1, build: null },
    ]);
    noteMeeting(store, rigFor(1, 4));
    expect(metBosses(store)[1]).toMatchObject({ strengths: 1, build: { upgrades: { drill: 4 } } });
  });

  it('go along to another device', async () => {
    const [here, there] = [driver({ echoes: 9 }), driver()];
    noteMeeting(here, rigFor(4, 3, { ...NO_PERKS, fuel: 1 }));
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
  it('has the parts and permanent upgrades of the build, full gauges, and the same items for everybody', () => {
    const plain = practiceGame(1, 0);
    const kept = { upgrades: rigFor(0, 2).upgrades, perks: { jobs: 1, dig: 1, fuel: 2, armor: 1, price: 1, kit: 1 } };
    const own = practiceGame(1, 0, kept);
    expect(own.upgrades).toEqual(kept.upgrades);
    expect(own.perks).toEqual(kept.perks);
    expect([own.rig.fuel, own.rig.hull]).toEqual([maxFuel(own), maxHull(own)]);
    expect(own.items).toEqual(plain.items);
    expect(own.rig).toMatchObject({ x: plain.rig.x, y: plain.rig.y });
    expect(practiceGame(1, 0, tierFive(kept.perks))).toMatchObject({ upgrades: plain.upgrades, perks: kept.perks });
  });

  it('is a copy, so the fight changes nothing in what the profile remembers', () => {
    const kept = tierFive();
    practiceGame(1, 0, kept).upgrades.drill = 6;
    expect(kept.upgrades.drill).toBe(4);
  });
});
