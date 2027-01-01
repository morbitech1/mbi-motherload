import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS, type AchievementId } from '../src/data/achievements';
import { AUGMENT_IDS, type AugmentId } from '../src/data/augments';
import { BOSS_KINDS, ROUNDS } from '../src/data/bosses';
import { MOVE_IDS } from '../src/data/moves';
import { PART_IDS, PARTS } from '../src/data/parts';
import { NO_PERKS, PERKS } from '../src/data/perks';
import { canMove, levelOf } from '../src/sim/augments/level';
import { metBosses, noteMeeting, type Loadout, type Parts } from '../src/sim/met';
import { isSameRig, practiceGame, TIER_FIVE } from '../src/sim/practice';
import { loadProfile, saveProfile } from '../src/sim/profile';
import type { SaveStore } from '../src/sim/save';
import { createGame, maxFuel, maxHull } from '../src/sim/state';
import { collectSave, placeSave, readSave, sealSave } from '../src/sim/transfer';
import { testStore } from '../src/ui/slot';
import { bossAt, makeStore, until, withAugment } from './helpers';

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

/** A rig with these parts and no augment. */
const bare = (parts: Parts): Loadout => ({ parts, fitted: {}, brought: null });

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
    for (const { rig } of metBosses(store)) expect(rig).toBeNull();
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
    expect(keeper).toEqual({ kind: 'keeper', strengths: 2, rig: bare(rigFor(0, 2).upgrades) });
    // That run had won once, so it had a move.
    expect(choir).toEqual({ kind: 'choir', strengths: 1, rig: { ...bare(rigFor(0, 3).upgrades), fitted: { hull: 'slam' } } });
    expect(loadProfile(store)).toEqual(before);
    // Practice takes the permanent upgrades of today, so those of the fight are nowhere.
    expect(JSON.parse(store.getItem(KEY) ?? '').met.keeper).toEqual({ strength: 1, upgrades: rigFor(0, 2).upgrades, augments: { fitted: {}, brought: null } });
  });

  it('keep the augments of the last fight, and nothing about them from a run without any', () => {
    const store = driver();
    const g = withAugment(withAugment(rigFor(0, 0), 'saw', 5), 'flip', 3);
    g.augments = { ...g.augments!, brought: 'flip' };
    noteMeeting(store, g);
    expect(metBosses(store)[0]?.rig).toEqual({ parts: g.upgrades, fitted: { drill: 'saw', engine: 'flip' }, brought: 'flip' });
    // It is not what the run has learned or what each augment is up to.
    expect(JSON.parse(store.getItem(KEY) ?? '').met.keeper.augments).toEqual({ fitted: { drill: 'saw', engine: 'flip' }, brought: 'flip' });
    noteMeeting(store, rigFor(0, 2));
    expect(metBosses(store)[0]?.rig).toEqual(bare(rigFor(0, 2).upgrades));
  });

  it('keep the moves of a run from before the augments, as the augments of the same names', () => {
    const store = driver();
    for (const [bossesBeaten, fitted] of [
      [0, {}], [1, { hull: 'slam' }], [2, { hull: 'slam', lamp: 'pitch' }], [3, { hull: 'slam', lamp: 'pitch', drill: 'cut' }],
      [4, { hull: 'slam', lamp: 'pitch', drill: 'cut', engine: 'flip' }], [5, { hull: 'slam', lamp: 'pitch', drill: 'cut', engine: 'flip' }],
    ] as const) {
      const g = Object.assign(rigFor(0, 4), { bossesBeaten });
      noteMeeting(store, g);
      expect(g.augments).toBeNull();
      const rig = metBosses(store)[0]?.rig;
      expect(rig, String(bossesBeaten)).toEqual({ parts: g.upgrades, fitted, brought: null });
      const again = practiceGame(1, 0, rig!);
      expect(MOVE_IDS.map((id) => canMove(again, id))).toEqual(MOVE_IDS.map((id) => canMove(g, id)));
    }
  });

  it('keep the parts if the augments are damaged, or are from a newer version', () => {
    const { upgrades } = rigFor(0, 3);
    for (const [augments, rest] of [
      [7, {}], [[], {}], ['saw', {}], [{ fitted: 'saw' }, {}], [{ fitted: { drill: 'laser', hull: 'saw', bay: 'magnet' } }, { fitted: { bay: 'magnet' } }], [{ fitted: { drill: 'cut' }, brought: 'laser' }, { fitted: { drill: 'cut' } }],
    ] as const) {
      expect(metBosses(withMet({ keeper: { strength: 0, upgrades, augments } }))[0]?.rig, JSON.stringify(augments)).toEqual({ ...bare(upgrades), ...rest });
    }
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
    const allAt = (tier: (id: (typeof PART_IDS)[number]) => number): Parts => ({ drill: tier('drill'), hull: tier('hull'), engine: tier('engine'), tank: tier('tank'), cooling: tier('cooling'), bay: tier('bay'), lamp: tier('lamp') });
    const top = allAt((id) => PARTS[id].tiers.length - 1);
    const store = withMet({
      keeper: { strength: 1e9, upgrades: Object.fromEntries(PART_IDS.map((id) => [id, 99])) },
      choir: { strength: 'much', upgrades: { drill: 'big', hull: -4, engine: 2.5, tank: null } },
      listener: { strength: -5, upgrades: 'gone' },
    });
    const none = allAt(() => 0);
    expect(metBosses(store)).toEqual([
      { kind: 'keeper', strengths: ROUNDS, rig: bare(top) },
      { kind: 'choir', strengths: 1, rig: bare({ ...none, engine: 2 }) },
      { kind: 'listener', strengths: 1, rig: null },
    ]);
    noteMeeting(store, rigFor(1, 4));
    expect(metBosses(store)[1]).toMatchObject({ strengths: 1, rig: { parts: { drill: 4 } } });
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
    const own = practiceGame(1, 0, bare(parts), perks);
    expect(own.upgrades).toEqual(parts);
    expect(own.perks).toEqual(perks);
    expect([own.rig.fuel, own.rig.hull]).toEqual([maxFuel(own), maxHull(own)]);
    expect(own.items).toEqual(plain.items);
    expect(own.rig).toMatchObject({ x: plain.rig.x, y: plain.rig.y });
    // Nothing of the kit that a real run starts with, such as a recall line to leave the fight with.
    expect(practiceGame(1, 0, bare(parts), { ...perks, kit: PERKS.kit.levels.length }).items).toEqual(plain.items);
  });

  it('is a copy, so the fight changes nothing in what the profile remembers', () => {
    practiceGame(1, 0).upgrades.drill = 6;
    expect(TIER_FIVE.parts.drill).toBe(4);
    const rig: Loadout = { ...TIER_FIVE, fitted: { drill: 'saw' } };
    const g = practiceGame(1, 0, rig);
    g.augments!.fitted.drill = 'cut';
    expect(rig.fitted).toEqual({ drill: 'saw' });
  });

  it('has the augments of this rig, and those that the map lends, at the level of their parts', () => {
    const plain = practiceGame(1, bossAt('vise'));
    // Practice is a run like any other new one, so what the bosses once brought is not there.
    plain.bossesBeaten = 5;
    expect(AUGMENT_IDS.map((id) => levelOf(plain, id))).toEqual(AUGMENT_IDS.map((id) => (id === 'cut' ? 1 : 0)));
    expect(MOVE_IDS.filter((id) => canMove(plain, id))).toEqual(['cut']);
    const own = practiceGame(1, bossAt('vise'), { parts: { ...TIER_FIVE.parts, engine: 5, hull: 1 }, fitted: { engine: 'flip', hull: 'living', lamp: 'lens' }, brought: null });
    expect(['cut', 'flip', 'living', 'lens'].map((id) => levelOf(own, id as AugmentId))).toEqual([1, 3, 0, 2]);
    // One that came along works at any tier.
    expect(levelOf(practiceGame(1, 0, { ...bare(rigFor(0, 0).upgrades), fitted: { hull: 'living' }, brought: 'living' }), 'living')).toBe(1);
  });

  it('is the same one only with the same parts and the same augments', () => {
    const rig: Loadout = { ...TIER_FIVE, fitted: { drill: 'saw' } };
    expect([isSameRig(rig, { ...rig, fitted: { drill: 'saw' } }), isSameRig(TIER_FIVE, bare({ ...TIER_FIVE.parts }))]).toEqual([true, true]);
    for (const other of [TIER_FIVE, { ...rig, fitted: { drill: 'cut' } }, { ...rig, fitted: { drill: 'saw', bay: 'magnet' } }, { ...rig, brought: 'saw' }, { ...rig, parts: { ...rig.parts, lamp: 5 } }] satisfies Loadout[]) {
      expect([isSameRig(rig, other), isSameRig(other, rig)], JSON.stringify(other)).toEqual([false, false]);
    }
  });

  it('has to drill through the floor, also with Down held by a driver who can slam', () => {
    // The first map lends nothing, and the next one Dead weight.
    const toTheFight = [0, 1].map((number) => {
      const g = practiceGame(1, number);
      return until(g, () => g.boss.mode === 'fighting', { down: true });
    });
    expect(toTheFight[0]).toBeGreaterThan(1);
    expect(toTheFight[1]).toBeCloseTo(toTheFight[0] ?? 0, 1);
  });
});
