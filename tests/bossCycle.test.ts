import { describe, expect, it } from 'vitest';
import { BOSS_KINDS, bossKind, bossName, bossStrength, isKnownBoss, isReturn, winsToday } from '../src/data/bosses';
import { hasMove, MOVE_IDS, movesFrom } from '../src/data/moves';
import { radioFor } from '../src/data/radio';
import { bossStory } from '../src/data/stories';
import { cashIn, loadProfile, saveProfile } from '../src/sim/profile';
import { loadGame, saveGame, serialize } from '../src/sim/save';
import { createGame, type Game } from '../src/sim/state';
import { keepWin, loadWin } from '../src/sim/win';
import { choirOf, keeperOf, listenerOf, makeStore, run, type TestStore } from './helpers';

const PROFILE = 'gravelheart.profile';
const SAVE = 'gravelheart.save';
const profileOf = (store: TestStore): Record<string, unknown> => JSON.parse(store.data.get(PROFILE) ?? '{}');
const storeWith = (profile: Record<string, unknown>): TestStore => {
  const store = makeStore();
  store.setItem(PROFILE, JSON.stringify(profile));
  return store;
};
const winsOf = (profile: Record<string, unknown>): number => loadProfile(storeWith(profile)).bossesBeaten;

/** Stores a run without saying how many bosses there were, as every version with two of them did, and opens it. */
function openOldRun(bossNumber: number, edit: (g: Game) => void = () => {}): Game {
  const g = createGame(7, undefined, bossNumber, 2);
  edit(g);
  const { bossKinds, pitch, ...old } = JSON.parse(serialize(g));
  expect([bossKinds, typeof pitch]).toEqual([2, 'object']);
  const store = makeStore();
  store.setItem(SAVE, JSON.stringify(old));
  const result = loadGame(store);
  if (result.kind !== 'loaded') throw new Error(`the save is ${result.kind}`);
  return result.game;
}

describe('a run from the time of two bosses', () => {
  it('keeps its boss, however often the driver has won', () => {
    for (const bossNumber of [0, 1, 2, 3, 4, 5, 8, 9]) {
      const g = openOldRun(bossNumber);
      expect(g.boss.kind, `boss ${bossNumber}`).toBe(['keeper', 'choir'][bossNumber % 2]);
      expect([g.bossNumber, g.bossKinds]).toEqual([bossNumber, 2]);
      // It is as strong as it was, too.
      expect(bossStrength(bossNumber, 2).health).toBeCloseTo(1 + 0.25 * Math.min(3, Math.floor(bossNumber / 2)), 9);
      const texts = radioFor(bossNumber, 2).map(({ text }) => text).join('\n');
      expect(texts).toContain(`the ${bossName(bossNumber, 2)}`);
      expect(texts).not.toMatch(/listener/i);
      expect(bossStory(bossNumber, 2)).toEqual(bossStory(bossNumber % 2 + (bossNumber > 1 ? BOSS_KINDS.length : 0)));
    }
  });

  it('goes on in the middle of the fight, and saves the same boss again', () => {
    let g = openOldRun(2, (old) => {
      Object.assign(old.rig, { x: 5.5, y: 530, hull: 1e6, fuel: 1e6 });
      old.upgrades.hull = 5;
      run(old, 5);
      Object.assign(keeperOf(old), { hp: 321, x: 17 });
    });
    expect([g.boss.mode, keeperOf(g).hp, keeperOf(g).x]).toEqual(['fighting', 321, 17]);
    for (let i = 0; i < 2; i++) {
      const store = makeStore();
      saveGame(store, g);
      const again = loadGame(store);
      if (again.kind !== 'loaded') throw new Error('it did not load');
      g = again.game;
      expect([g.boss.kind, g.bossKinds, keeperOf(g).hp]).toEqual(['keeper', 2, 321]);
    }
    const old = openOldRun(3);
    expect(choirOf(old).bells.map(({ hp }) => hp)).toEqual([190 * 1.25, 190 * 1.25, 190 * 1.25]);
  });

  it('counts a win by today\'s count, so the Listener is next', () => {
    for (const [bossNumber, wins] of [[0, 1], [1, 2], [2, 2], [5, 2]] as const) {
      const store = makeStore();
      const g = openOldRun(bossNumber);
      g.boss.mode = 'fallen';
      expect(cashIn(store, g)).toBe(true);
      expect(loadProfile(store).bossesBeaten, `boss ${bossNumber}`).toBe(wins);
    }
  });

  it('has the moves of the driver, but no pitch that the save does not know', () => {
    expect(openOldRun(5).pitch).toEqual(createGame(1).pitch);
    expect(openOldRun(5).bossesBeaten).toBe(2);
    expect(openOldRun(1).bossesBeaten).toBe(1);
  });
});

describe('a run of today', () => {
  it('keeps its boss when more of them come', () => {
    // As if a later version with five bosses had this one, and as if this run came from there.
    for (const [number, kinds, kind] of [[3, 3, 'keeper'], [5, 3, 'listener'], [5, 5, 'keeper'], [7, 5, 'listener'], [4, 4, 'keeper']] as const) {
      expect(bossKind(number, kinds)).toBe(kind);
      const store = makeStore();
      saveGame(store, createGame(1, undefined, number, kinds));
      expect(loadGame(store)).toMatchObject({ kind: 'loaded', game: { bossNumber: number, bossKinds: kinds, boss: { kind } } });
    }
  });

  it('is not opened, and not lost, when it has a boss that only a newer version knows', () => {
    const store = makeStore();
    const text = JSON.stringify({ ...JSON.parse(serialize(createGame(1))), bossNumber: 3, bossKinds: 5 });
    store.setItem(SAVE, text);
    expect(loadGame(store)).toEqual({ kind: 'broken', reason: 'it is from a newer version of the game' });
    expect(store.data.get(SAVE)).toBe(text);
    expect([isKnownBoss(2, 3), isKnownBoss(3, 4), isKnownBoss(4, 4), isKnownBoss(3, 2)]).toEqual([true, false, true, true]);
  });

  it('takes a damaged number of bosses for the oldest one, as any run without it', () => {
    for (const bad of ['x', null, -3, 1.5, 0, 1, [], {}]) {
      const store = makeStore();
      store.setItem(SAVE, JSON.stringify({ ...JSON.parse(serialize(createGame(1))), bossKinds: bad }));
      expect(loadGame(store), JSON.stringify(bad)).toMatchObject({ kind: 'loaded', game: { bossKinds: 2, boss: { kind: 'keeper' } } });
    }
  });
});

describe('the wins of a driver', () => {
  it('from the time of two bosses lead to the Listener, and stay as they are up to there', () => {
    expect([0, 1, 2, 3, 6, 99].map((bossesBeaten) => winsOf({ bossesBeaten }))).toEqual([0, 1, 2, 2, 2, 2]);
    expect(bossKind(winsOf({ bossesBeaten: 7 }))).toBe('listener');
    expect(isReturn(winsOf({ bossesBeaten: 7 }))).toBe(false);
    expect(listenerOf(createGame(1, undefined, winsOf({ bossesBeaten: 7 }))).hp).toBeGreaterThan(0);
  });

  it('keep the moves, the echoes, and the achievements', () => {
    const store = storeWith({ echoes: 4321, runsEnded: 9, bossesBeaten: 6, perks: { fuel: 2 }, achievements: { offbeat: { at: 5, run: null } }, endedSeeds: [4] });
    const profile = loadProfile(store);
    expect(profile).toMatchObject({ echoes: 4321, runsEnded: 9, bossesBeaten: 2, perks: { fuel: 2 }, achievements: { offbeat: { at: 5, run: null } }, endedSeeds: [4] });
    expect([hasMove(profile.bossesBeaten, 'slam'), hasMove(profile.bossesBeaten, 'pitch')]).toEqual([true, true]);
    saveProfile(store, profile);
    expect(loadProfile(store)).toEqual(profile);
  });

  it('go on with the third boss', () => {
    const store = storeWith({ bossesBeaten: 6 });
    for (const [bossNumber, after] of [[2, 3], [3, 4], [4, 5]] as const) {
      expect(loadProfile(store).bossesBeaten).toBe(bossNumber);
      const g = createGame(100 + bossNumber, undefined, bossNumber);
      g.boss.mode = 'fallen';
      cashIn(store, g);
      expect(loadProfile(store).bossesBeaten).toBe(after);
    }
  });

  it('are stored so that an older version in another tab does not skip a boss, and takes nothing away', () => {
    const store = storeWith({ bossesBeaten: 1 });
    saveProfile(store, { ...loadProfile(store), bossesBeaten: 4 });
    // The older one reads its own count, wins once more, and keeps what it does not know.
    expect(profileOf(store)).toMatchObject({ bossesBeaten: 2, bossWins: { 3: 4 } });
    store.setItem(PROFILE, JSON.stringify({ ...profileOf(store), bossesBeaten: 3 }));
    expect(loadProfile(store).bossesBeaten).toBe(4);
    saveProfile(store, loadProfile(store));
    expect(profileOf(store)).toMatchObject({ bossesBeaten: 3, bossWins: { 3: 4 } });
  });

  it('never go down, also when a tab with an old profile saves later', () => {
    const store = storeWith({ bossesBeaten: 2, bossWins: { 3: 3 } });
    const early = loadProfile(store);
    saveProfile(store, { ...early, bossesBeaten: 5 });
    saveProfile(store, early);
    expect(profileOf(store)).toMatchObject({ bossWins: { 3: 5 } });
    expect(loadProfile(store).bossesBeaten).toBe(5);
  });

  it('work the same way when a fourth boss comes', () => {
    // What a version with four of them would make of wins from now, and what this one makes of its wins.
    expect([winsToday(2, 3), winsToday(3, 3), winsToday(9, 3)]).toEqual([2, 3, 9]);
    expect([1, 2, 3, 4, 9].map((wins) => winsOf({ bossesBeaten: 2, bossWins: { 4: wins } }))).toEqual([2, 2, 3, 3, 3]);
    const store = storeWith({ bossesBeaten: 2, bossWins: { 3: 3, 4: 9 } });
    saveProfile(store, { ...loadProfile(store), bossesBeaten: 5 });
    expect(profileOf(store)).toMatchObject({ bossWins: { 3: 5, 4: 9 } });
  });

  it('survive damage in one of the counts', () => {
    for (const bossWins of ['x', null, 7, [], [1, 2, 3, 4], { 3: 'x' }, { x: 9 }, { 3: -5 }, { 3: 1e99 }, { '-1': 8 }]) {
      const wins = winsOf({ bossesBeaten: 2, bossWins });
      expect(Number.isSafeInteger(wins) && wins >= 2, JSON.stringify(bossWins)).toBe(true);
    }
    expect(winsOf({ bossesBeaten: 'x', bossWins: { 3: 5 } })).toBe(5);
    expect(winsOf({ bossWins: { x: 9, 0: 9, 1: 9 } })).toBeLessThan(2);
  });

  it('bring each move once, from the boss that it comes from', () => {
    expect([0, 1, 2, 3, 4, 5].map((number) => movesFrom(number).map(({ name }) => name))).toEqual([['Dead weight'], ['Perfect pitch'], ['Short cut'], [], [], []]);
    expect([0, 1, 2, 3].map((number) => movesFrom(number, 2).map(({ name }) => name))).toEqual([['Dead weight'], ['Perfect pitch'], [], []]);
    expect([0, 1, 2, 3, 4].map((wins) => MOVE_IDS.map((id) => hasMove(wins, id)))).toEqual([[false, false, false], [true, false, false], [true, true, false], [true, true, true], [true, true, true]]);
  });
});

describe('a win that nobody has seen yet', () => {
  it('names the boss that it was, also from the time of two bosses', () => {
    const store = makeStore();
    keepWin(store, createGame(1, undefined, 2));
    expect(loadWin(store)).toMatchObject({ bossNumber: 2, bossKinds: 3 });
    const { bossKinds, ...old } = JSON.parse(store.data.get('gravelheart.win') ?? '');
    expect(bossKinds).toBe(3);
    store.setItem('gravelheart.win', JSON.stringify(old));
    expect(loadWin(store)).toMatchObject({ bossNumber: 2, bossKinds: 2 });
    store.setItem('gravelheart.win', JSON.stringify({ ...old, bossNumber: 3, bossKinds: 4 }));
    expect(loadWin(store)).toBeNull();
  });
});
