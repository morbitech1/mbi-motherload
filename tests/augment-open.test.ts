import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUGMENT_IDS, FOR_ECHOES, LENT_ON, levelAtTier, OPENED_BY, openedByWin, PART_OF, type AugmentId } from '../src/data/augments';
import { BOSS_KINDS, bossPay, type BossKind } from '../src/data/bosses';
import { PART_IDS, PARTS } from '../src/data/parts';
import { PERK_IDS, PERKS } from '../src/data/perks';
import { newAugments, rulesOf } from '../src/sim/augments';
import { fitAugment, hasFreeChoice, isWorthChoosing, offerOf } from '../src/sim/augments/fit';
import { levelOf } from '../src/sim/augments/level';
import { augmentPrice, bringable, buyAugment, buyPerk, cashIn, isAugmentOpen, loadProfile, newRun, openAugments, PROFILE_KEY, saveProfile } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame, type Game } from '../src/sim/state';
import { bossAt, makeStore, plainGame, type TestStore } from './helpers';

const START: readonly AugmentId[] = ['saw', 'rocket', 'magnet'];
const FROM_BOSS = [['keeper', 'slam'], ['choir', 'pitch'], ['listener', 'cut'], ['vise', 'flip'], ['understudy', 'ghost']] as const satisfies readonly (readonly [BossKind, AugmentId])[];
const BOUGHT: readonly AugmentId[] = ['living', 'burst', 'pipeline', 'lens', 'freezer', 'bottomless'];

let undo: (() => void)[] = [];
/** As if this one had so many levels, until the test ends. */
function build(id: AugmentId, built: 0 | 1 | 2 | 3): void {
  const rules = rulesOf(id);
  const before = rules.built;
  undo.push(() => Object.assign(rules, { built: before }));
  Object.assign(rules, { built });
}
// Nothing here is about which ones the game has so far.
beforeEach(() => { for (const id of AUGMENT_IDS) build(id, 3); });
afterEach(() => { for (const back of undo.splice(0).reverse()) back(); });

function storeWith(profile: object): TestStore {
  const store = makeStore();
  store.setItem(PROFILE_KEY, JSON.stringify(profile));
  return store;
}
const written = (store: TestStore): Record<string, unknown> => JSON.parse(store.getItem(PROFILE_KEY) ?? '{}');
const beaten = (...kinds: readonly BossKind[]): object => Object.fromEntries(kinds.map((kind) => [kind, { wins: 1, strengths: 1 }]));
/** Who has ended a run, and can bring an augment to the next one. */
const veteran = (more: object = {}): TestStore => storeWith({ runsEnded: 1, ...more });

function reloaded(g: Game): Game {
  const store = makeStore();
  saveGame(store, g);
  const result = loadGame(store);
  if (result.kind !== 'loaded') throw new Error(JSON.stringify(result));
  return result.game;
}

describe('an augment is open', () => {
  it('from the start, for three of them', () => {
    expect(openAugments(loadProfile(makeStore()))).toEqual(START);
  });

  it('in exactly one of three ways: from the start, with a boss, or for echoes', () => {
    expect([...START, ...FROM_BOSS.map(([, id]) => id), ...BOUGHT].sort()).toEqual([...AUGMENT_IDS].sort());
  });

  it.each(FROM_BOSS)('after a win over the %s for %s, and that win opens no other', (kind, id) => {
    expect(openedByWin(kind)).toEqual([id]);
    const open = openAugments(loadProfile(storeWith({ bosses: beaten(kind) })));
    expect(open).toEqual(AUGMENT_IDS.filter((other) => START.includes(other) || other === id));
  });

  it('as soon as a run ends with the win', () => {
    const store = makeStore();
    const g = newRun(5, loadProfile(store), 'keeper', 0);
    expect(isAugmentOpen(loadProfile(store), 'slam')).toBe(false);
    g.boss.mode = 'fallen';
    g.status = { kind: 'won' };
    expect(cashIn(store, g)).toBe(true);
    expect(isAugmentOpen(loadProfile(store), 'slam')).toBe(true);
    expect(newRun(6, loadProfile(store), 'keeper', 0).augments?.open).toContain('slam');
  });

  it('for the wins of a driver from before there were augments, however an older version has counted them', () => {
    const won = (profile: object): readonly AugmentId[] => openAugments(loadProfile(storeWith(profile))).filter((id) => !START.includes(id));
    expect(won({ achievements: { beat: { at: 1, run: null } } })).toEqual(['slam']);
    expect(won({ bossesBeaten: 2 })).toEqual(['slam', 'pitch']);
    expect(won({ bossWins: { 4: 4 } })).toEqual(['cut', 'slam', 'flip', 'pitch']);
    expect(won({ bossWins: { 5: 5 } })).toEqual(['cut', 'slam', 'flip', 'ghost', 'pitch']);
    expect(won({ runsEnded: 9, echoes: 4000 })).toEqual([]);
  });

  it('no longer because seven of them once were open from the start, except in a run from then', () => {
    const old: readonly AugmentId[] = ['saw', 'living', 'rocket', 'pipeline', 'burst', 'magnet', 'lens'];
    const store = veteran({ echoes: 4000, lastBrought: 'living', boughtAugments: ['freezer'] });
    expect(openAugments(loadProfile(store))).toEqual(AUGMENT_IDS.filter((id) => START.includes(id) || id === 'freezer'));
    expect(bringable(loadProfile(store))).not.toContain('living');
    const g = Object.assign(createGame(5), { augments: newAugments(old, 'living') });
    saveGame(store, g);
    const result = loadGame(store);
    expect(result.kind === 'loaded' && result.game.augments).toMatchObject({ open: old, brought: 'living', fitted: { hull: 'living' } });
  });
});

describe('echoes', () => {
  it('open six, each of them once and for good, and the page has them from the cheapest to the dearest', () => {
    expect(FOR_ECHOES).toEqual([
      { id: 'living', price: 100 }, { id: 'burst', price: 250 }, { id: 'pipeline', price: 550 },
      { id: 'lens', price: 850 }, { id: 'freezer', price: 1_300 }, { id: 'bottomless', price: 1_950 },
    ]);
    for (const { id, price } of FOR_ECHOES) {
      const store = storeWith({ echoes: price - 1 });
      expect(augmentPrice(loadProfile(store), id)).toBe(price);
      expect(buyAugment(store, id)).toBe(false);
      expect(isAugmentOpen(loadProfile(store), id)).toBe(false);
      saveProfile(store, { ...loadProfile(store), echoes: 2 * price + 5 });
      expect(buyAugment(store, id)).toBe(true);
      expect(loadProfile(store)).toMatchObject({ echoes: price + 5, boughtAugments: [id] });
      expect(openAugments(loadProfile(store))).toEqual(AUGMENT_IDS.filter((other) => START.includes(other) || other === id));
      // A second press costs nothing.
      expect([augmentPrice(loadProfile(store), id), buyAugment(store, id), loadProfile(store).echoes]).toEqual([null, false, price + 5]);
    }
  });

  it('from one win over each boss at the first strength open them all, without a single crystal', () => {
    const store = makeStore();
    const open = (): number => openAugments(loadProfile(store)).length;
    const counts = BOSS_KINDS.map((kind, seed) => {
      const g = newRun(seed, loadProfile(store), kind, 0);
      g.boss.mode = 'fallen';
      g.status = { kind: 'won' };
      expect(cashIn(store, g)).toBe(true);
      for (const { id } of FOR_ECHOES) buyAugment(store, id);
      return open();
    });
    // Each win brings its own augment, and about one more for its echoes.
    expect(counts).toEqual([6, 8, 10, 12, 14]);
    expect(loadProfile(store).echoes).toBe(0);
    expect(FOR_ECHOES.reduce((sum, { price }) => sum + price, 0)).toBe(BOSS_KINDS.reduce((sum, kind) => sum + bossPay(kind, 0), 0));
  });

  it('open the first one for more than any first level of a permanent upgrade costs', () => {
    expect(FOR_ECHOES[0]?.price).toBeGreaterThan(Math.max(...PERK_IDS.map((id) => PERKS[id].levels[0]?.price ?? NaN)));
  });

  it('open none of the others', () => {
    const store = storeWith({ echoes: 1e6 });
    for (const id of AUGMENT_IDS.filter((other) => OPENED_BY[other].by !== 'echoes')) {
      expect([augmentPrice(loadProfile(store), id), buyAugment(store, id)], id).toEqual([null, false]);
    }
    expect(loadProfile(store)).toMatchObject({ echoes: 1e6, boughtAugments: [] });
  });

  it('never make one stronger', () => {
    const rich = veteran({ echoes: 1e6, bosses: beaten(...BOSS_KINDS) });
    for (const id of BOUGHT) expect(buyAugment(rich, id)).toBe(true);
    for (const id of PERK_IDS) while (buyPerk(rich, id));
    const poor = veteran({ bosses: beaten(...BOSS_KINDS), boughtAugments: BOUGHT });
    for (const id of AUGMENT_IDS) {
      const levels = [rich, poor].map((store) => {
        const g = newRun(1, loadProfile(store), 'keeper', 0, id);
        return PARTS[PART_OF[id]].tiers.map((_, tier) => { g.upgrades[PART_OF[id]] = tier; return levelOf(g, id); });
      });
      expect(levels[0], id).toEqual(levels[1]);
      expect(levels[0], id).toEqual(PARTS[PART_OF[id]].tiers.map((_, tier) => Math.max(1, levelAtTier(tier))));
    }
  });
});

describe('the profile', () => {
  it('keeps what another tab has opened, and what only a newer version knows', () => {
    const store = storeWith({ echoes: 1_500, boughtAugments: ['laser'], lastBrought: 'laser' });
    const early = loadProfile(store);
    expect(early).toMatchObject({ boughtAugments: [], lastBrought: null });
    expect(buyAugment(store, 'freezer')).toBe(true);
    // A tab that has read the profile before that writes its own.
    saveProfile(store, { ...early, runsEnded: 3 });
    expect(loadProfile(store).boughtAugments).toEqual(['freezer']);
    expect(written(store)['boughtAugments']).toEqual(expect.arrayContaining(['laser', 'freezer']));
    expect(written(store)['lastBrought']).toBe('laser');
  });

  it('loses no more than what is damaged, and opens nothing by mistake', () => {
    for (const nonsense of [7, 'freezer', null, { freezer: true }, [3, null, 'cut', 'laser']]) {
      const profile = loadProfile(storeWith({ echoes: 12, boughtAugments: nonsense, lastBrought: nonsense }));
      expect(profile, JSON.stringify(nonsense)).toMatchObject({ echoes: 12, boughtAugments: [] });
      expect(openAugments(profile)).toEqual(START);
    }
    expect(loadProfile(storeWith({ lastBrought: 7 })).lastBrought).toBeNull();
  });

  it('says nothing about augments after a run from before them', () => {
    const store = storeWith({ echoes: 40, runsEnded: 2, bosses: beaten('keeper') });
    const g = createGame(5, undefined, bossAt('choir'));
    expect(g.augments).toBeNull();
    g.boss.mode = 'fallen';
    g.status = { kind: 'won' };
    expect(cashIn(store, g)).toBe(true);
    expect(buyPerk(store, 'dig')).toBe(true);
    expect(store.getItem(PROFILE_KEY)).not.toMatch(/augment|brought/i);
  });
});

describe('an augment that comes along', () => {
  it('is one that is open and built, and there is none for the first run', () => {
    expect(bringable(loadProfile(makeStore()))).toEqual([]);
    expect(bringable(loadProfile(storeWith({ echoes: 500, boughtAugments: ['freezer'] })))).toEqual([]);
    expect(bringable(loadProfile(veteran()))).toEqual(START);
    // A win counts as a run, also in a profile from before runs were counted.
    expect(bringable(loadProfile(storeWith({ bossesBeaten: 1 })))).toEqual(AUGMENT_IDS.filter((id) => START.includes(id) || id === 'slam'));
    expect(bringable(loadProfile(veteran({ boughtAugments: ['freezer'] })))).toContain('freezer');
    build('rocket', 0);
    expect(bringable(loadProfile(veteran()))).toEqual(START.filter((id) => id !== 'rocket'));
  });

  it('is as strong as at tier 3 from the first minute, and gets stronger with its part', () => {
    const profile = loadProfile(veteran({ bosses: beaten(...BOSS_KINDS), boughtAugments: BOUGHT }));
    for (const id of AUGMENT_IDS) {
      const g = reloaded(newRun(1, profile, 'keeper', 0, id));
      expect(g.augments, id).toMatchObject({ brought: id, fitted: { [PART_OF[id]]: id } });
      expect(PART_IDS.map((part) => g.upgrades[part])).toEqual(PART_IDS.map(() => 0));
      expect(AUGMENT_IDS.map((other) => levelOf(g, other))).toEqual(AUGMENT_IDS.map((other) => (other === id ? 1 : 0)));
      g.upgrades[PART_OF[id]] = 5;
      expect(levelOf(g, id)).toBe(3);
    }
  });

  it('works next to what the map lends for the same part', () => {
    const g = newRun(1, loadProfile(veteran({ bosses: beaten('keeper', 'choir', 'listener') })), 'vise', 0, 'saw');
    expect([levelOf(g, 'saw'), levelOf(g, 'cut')]).toEqual([1, 1]);
  });

  it('stays behind if the driver has not opened it, if nobody has built it, and in a first run', () => {
    build('rocket', 0);
    for (const [store, id] of [[veteran(), 'cut'], [veteran(), 'freezer'], [veteran(), 'rocket'], [makeStore(), 'saw']] as const) {
      const profile = loadProfile(store);
      expect(newRun(1, profile, 'keeper', 0, id).augments, id).toEqual(newAugments(openAugments(profile)));
    }
  });
});

describe('the choice for a part', () => {
  /** A run with a brought Saw and everything open, whose parts all have this tier, counted from 1. */
  function bringer(tier: number): Game {
    const g = Object.assign(plainGame(), { augments: newAugments(AUGMENT_IDS, 'saw'), cash: 0 });
    for (const part of PART_IDS) g.upgrades[part] = tier - 1;
    return g;
  }
  const switchPrice = (tier: number): number => Math.round((PARTS.drill.tiers[tier - 1]?.price ?? NaN) * 0.05);

  it('is free once at tier 3, also with a brought augment on that part, and every switch after that costs something', () => {
    const early = bringer(2);
    expect([offerOf(early, 'saw'), offerOf(early, 'cut')]).toEqual([{ kind: 'fitted' }, { kind: 'early' }]);
    expect(fitAugment(early, 'cut')).toBe(false);

    const g = bringer(3);
    expect(offerOf(g, 'cut')).toEqual({ kind: 'sale', price: 0 });
    expect(fitAugment(g, 'cut')).toBe(true);
    expect([g.augments?.fitted.drill, levelOf(g, 'cut'), levelOf(g, 'saw')]).toEqual(['cut', 1, 0]);
    // The way back is a switch as any other. Without this, a driver could go back and forth for free.
    const price = switchPrice(3);
    expect(price).toBeGreaterThan(0);
    for (const next of ['saw', 'cut', 'saw'] as const) {
      expect(offerOf(reloaded(g), next)).toEqual({ kind: 'sale', price });
      expect(offerOf(g, next)).toEqual({ kind: 'sale', price });
      expect(fitAugment(g, next)).toBe(false);
      g.cash = price;
      expect(fitAugment(g, next)).toBe(true);
      expect([g.cash, g.augments?.fitted.drill, levelOf(g, next)]).toEqual([0, next, 1]);
    }
  });

  it('leaves the brought one alone on another part', () => {
    const g = bringer(1);
    g.upgrades.hull = 2;
    expect(fitAugment(g, 'living')).toBe(true);
    expect(g.augments).toMatchObject({ brought: 'saw', fitted: { drill: 'saw', hull: 'living' } });
    expect([levelOf(g, 'saw'), levelOf(g, 'living')]).toEqual([1, 1]);
  });

  it('is one to tell the driver about only while the part has none and one is there for free', () => {
    const g = bringer(3);
    expect(PART_IDS.filter((part) => hasFreeChoice(g, part))).toEqual(PART_IDS.filter((part) => part !== 'drill'));
    g.upgrades.hull = 1;
    expect(hasFreeChoice(g, 'hull')).toBe(false);
    fitAugment(g, 'lens');
    expect(hasFreeChoice(g, 'lamp')).toBe(false);
    build('rocket', 0);
    g.augments = newAugments(START);
    expect(hasFreeChoice(g, 'engine')).toBe(false);
    expect(hasFreeChoice(g, 'bay')).toBe(true);
    expect(hasFreeChoice(Object.assign(plainGame(1, bossAt('vise')), { augments: null, upgrades: { ...g.upgrades } }), 'bay')).toBe(false);
  });

  it('brings nothing at tiers 3 and 4 for one that the map lends, because the loan is as strong', () => {
    for (const kind of BOSS_KINDS) {
      const g = plainGame(1, bossAt(kind));
      for (const id of AUGMENT_IDS) {
        for (let tier = 0; tier < 6; tier++) {
          g.augments = newAugments();
          g.upgrades[PART_OF[id]] = tier;
          const [without, isWorthIt] = [levelOf(g, id), isWorthChoosing(g, id)];
          fitAugment(g, id);
          expect(isWorthIt, `${id} at tier ${tier + 1} against the ${kind}`).toBe(levelOf(g, id) > without);
        }
      }
      // Where a loan is all that a part could get, no mark calls the driver to it.
      g.augments = newAugments();
      for (const id of LENT_ON[kind]) {
        for (const other of AUGMENT_IDS) if (PART_OF[other] === PART_OF[id] && other !== id) build(other, 0);
        expect([2, 3, 4, 5].map((tier) => { g.upgrades[PART_OF[id]] = tier; return hasFreeChoice(g, PART_OF[id]); }), id).toEqual([false, false, true, true]);
      }
      for (const id of AUGMENT_IDS) build(id, 3);
    }
  });
});
