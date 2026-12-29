import { describe, expect, it } from 'vitest';
import { BOSS_KINDS, bossKind, bossName, bossPay, bossStrength, isKnownBoss, isReturn, KINDS_BEFORE_MAPS, strengthOf, winsToday, type BossKind } from '../src/data/bosses';
import { hasMove, movesFrom } from '../src/data/moves';
import { radioFor } from '../src/data/radio';
import { bossStory } from '../src/data/stories';
import { beatenInTurn, cashIn, loadProfile, newRun, nextMap, openStrengths, saveProfile } from '../src/sim/profile';
import { loadGame, saveGame, serialize } from '../src/sim/save';
import { bossEchoes, createGame, type Game } from '../src/sim/state';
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

function open(text: string): Game {
  const store = makeStore();
  store.setItem(SAVE, text);
  const result = loadGame(store);
  if (result.kind !== 'loaded') throw new Error(`the save is ${result.kind}`);
  return result.game;
}

/** The text of a run from when the bosses came in turn. Every version with two of them did not say how many there were. */
function oldText(bossNumber: number, bossKinds: number, edit: (g: Game) => void = () => {}): string {
  const g = createGame(7, undefined, bossNumber, bossKinds);
  edit(g);
  const { boss, beatenBefore, bossPay: pay, pitch, ...old } = JSON.parse(serialize(g));
  expect([typeof boss, typeof beatenBefore, typeof pay, typeof pitch]).toEqual(['object', 'number', 'number', 'object']);
  return JSON.stringify({ ...old, bossNumber, ...(bossKinds === 2 ? { bossKinds: undefined } : { bossKinds, pitch }) });
}
const openOldRun = (bossNumber: number, edit?: (g: Game) => void): Game => open(oldText(bossNumber, 2, edit));
const bossOf = (g: Game): [BossKind, number] => [g.boss.kind, strengthOf(g.bossNumber, g.bossKinds)];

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
      expect([...bossOf(g), g.beatenBefore, g.bossPay, keeperOf(g).hp]).toEqual(['keeper', 1, 2, 1_000, 321]);
    }
    const old = openOldRun(3);
    expect(choirOf(old).bells.map(({ hp }) => hp)).toEqual([190 * 1.25, 190 * 1.25, 190 * 1.25]);
  });

  it('counts a win for its boss at its strength, with the ones that it proves', () => {
    for (const [bossNumber, kind, strengths] of [[0, 'keeper', 1], [1, 'choir', 1], [2, 'keeper', 2], [5, 'choir', 3], [12, 'keeper', 4]] as const) {
      const store = makeStore();
      const g = openOldRun(bossNumber);
      g.boss.mode = 'fallen';
      expect(cashIn(store, g)).toBe(true);
      const { bosses } = loadProfile(store);
      expect(bosses[kind], `boss ${bossNumber}`).toEqual({ wins: strengths, strengths });
      expect(bosses.keeper.wins).toBeGreaterThan(0);
      expect(bosses.listener.wins).toBe(0);
    }
  });

  it('has the moves of the driver, but no pitch that the save does not know', () => {
    expect(openOldRun(5).pitch).toEqual(createGame(1).pitch);
    expect(openOldRun(5).bossesBeaten).toBe(2);
    expect(openOldRun(1).bossesBeaten).toBe(1);
  });
});

describe('a run of today', () => {
  it('keeps its boss, its strength, and what it promised', () => {
    for (const kind of BOSS_KINDS) for (const strength of [0, 1, 2, 3]) {
      const g = newRun(1, loadProfile(storeWith({ bossWins: { 3: 40 } })), kind, strength);
      expect([...bossOf(g), g.beatenBefore, bossEchoes({ ...g, boss: { ...g.boss, mode: 'fallen' } })]).toEqual([kind, strength, 3, bossPay(kind, strength)]);
      const again = open(serialize(g));
      expect([...bossOf(again), again.beatenBefore, again.bossPay]).toEqual([kind, strength, 3, bossPay(kind, strength)]);
      // A version with more bosses counts them in another way, but it reads the name and the strength.
      const later = open(JSON.stringify({ ...JSON.parse(serialize(g)), bossNumber: 90, bossKinds: 5 }));
      expect(bossOf(later)).toEqual([kind, strength]);
    }
  });

  it('knows a driver who beat the first boss many times and no other', () => {
    const g = newRun(1, loadProfile(storeWith({ bosses: { keeper: { wins: 9, strengths: 4 } } })), 'keeper', 3);
    expect([g.beatenBefore, g.bossesBeaten]).toEqual([1, 1]);
    const again = open(serialize(g));
    expect([...bossOf(again), again.beatenBefore, again.bossesBeaten]).toEqual(['keeper', 3, 1, 1]);
  });

  it('is only opened by an older version if that one knows a boss with the same strength', () => {
    const olderReads = (g: Game): [BossKind, number] | null => {
      const { bossNumber, bossKinds } = JSON.parse(serialize(g));
      // This is how the last version before the maps did it, with three kinds.
      return bossNumber % bossKinds < KINDS_BEFORE_MAPS ? [bossKind(bossNumber, bossKinds), Math.floor(bossNumber / bossKinds)] : null;
    };
    const profile = loadProfile(makeStore());
    for (const kind of BOSS_KINDS) {
      expect(olderReads(newRun(1, profile, kind, 0))).toEqual([kind, 0]);
      // It would count a win over each boss up to this one, so it says that the run is from a newer version.
      for (const strength of [1, 2, 3]) expect(olderReads(newRun(1, profile, kind, strength))).toBeNull();
    }
  });

  it('fills in what is damaged with what the boss proves', () => {
    const text = JSON.parse(serialize(newRun(1, loadProfile(storeWith({ bossesBeaten: 2 })), 'choir', 1)));
    for (const bad of ['x', null, -3, 1.5, undefined, [], {}]) {
      const g = open(JSON.stringify({ ...text, beatenBefore: bad, bossPay: bad }));
      expect([...bossOf(g), g.beatenBefore, g.bossPay], JSON.stringify(bad)).toEqual(['choir', 1, 2, 940]);
    }
    for (const bad of ['x', null, -3, undefined, [], {}]) {
      const g = open(JSON.stringify({ ...text, boss: { kind: 'choir', strength: bad }, beatenBefore: bad, bossPay: bad }));
      expect([...bossOf(g), g.beatenBefore, g.bossPay], JSON.stringify(bad)).toEqual(['choir', 0, 1, 750]);
    }
    expect(open(JSON.stringify({ ...text, beatenBefore: 99 })).beatenBefore).toBe(3);
  });

  it('from when the bosses came in turn keeps its boss, its strength, and never pays less than it promised', () => {
    for (const kinds of [2, 3]) for (let number = 0; number < 14; number++) {
      const g = open(oldText(number, kinds));
      const [kind, strength] = [bossKind(number, kinds), Math.min(3, Math.floor(number / kinds))];
      const promised = [500, 750][number] ?? 1_000;
      const expected = [kind, strength, Math.min(number, kinds), Math.max(promised, bossPay(kind, strength))];
      expect([...bossOf(g), g.beatenBefore, g.bossPay], `${number} of ${kinds}`).toEqual(expected);
      const again = open(serialize(g));
      expect([...bossOf(again), again.beatenBefore, again.bossPay], `${number} of ${kinds}, again`).toEqual(expected);
    }
  });

  it('is not opened, and not lost, when it has a boss or a strength that only a newer version knows', () => {
    const now = JSON.parse(serialize(createGame(1)));
    for (const newer of [{ ...now, boss: undefined, bossNumber: 3, bossKinds: 5 }, { ...now, boss: { kind: 'vise', strength: 0 } }, { ...now, boss: { kind: 'keeper', strength: 4 } }]) {
      const store = makeStore();
      const text = JSON.stringify(newer);
      store.setItem(SAVE, text);
      expect(loadGame(store)).toEqual({ kind: 'broken', reason: 'it is from a newer version of the game' });
      expect(store.data.get(SAVE)).toBe(text);
    }
    expect([isKnownBoss(2, 3), isKnownBoss(3, 4), isKnownBoss(4, 4), isKnownBoss(3, 2)]).toEqual([true, false, true, true]);
  });

  it('takes a damaged number of bosses for the oldest one, as any run without it', () => {
    for (const bad of ['x', null, -3, 1.5, 0, 1, [], {}]) {
      const g = open(JSON.stringify({ ...JSON.parse(oldText(2, 3)), bossKinds: bad }));
      expect(bossOf(g), JSON.stringify(bad)).toEqual(['keeper', 1]);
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
    expect(loadProfile(store).bossesBeaten).toBe(2);
    expect(nextMap(loadProfile(store))).toBe('listener');
    const g = createGame(102, undefined, 2);
    g.boss.mode = 'fallen';
    cashIn(store, g);
    expect(loadProfile(store)).toMatchObject({ bossesBeaten: 3, bosses: { keeper: { wins: 3 }, choir: { wins: 3 }, listener: { wins: 1 } } });
  });

  it('go to the bosses in the order in which they came', () => {
    const record = (wins: number): object => ({ wins, strengths: Math.min(wins, 4) });
    const bossesOf = (profile: Record<string, unknown>): object => loadProfile(storeWith(profile)).bosses;
    expect(bossesOf({ bossesBeaten: 2, bossWins: { 3: 4 } })).toEqual({ keeper: record(2), choir: record(1), listener: record(1) });
    expect(bossesOf({ bossesBeaten: 2, bossWins: { 3: 17 } })).toEqual({ keeper: record(6), choir: record(6), listener: record(5) });
    expect(bossesOf({ bossesBeaten: 5 })).toEqual({ keeper: record(3), choir: record(2), listener: record(0) });
    expect(bossesOf({ achievements: { beat: { at: 1, run: null } } })).toEqual({ keeper: record(1), choir: record(0), listener: record(0) });
    expect(bossesOf({ bosses: { keeper: { wins: 5, strengths: 1 } } })).toEqual({ keeper: { wins: 5, strengths: 1 }, choir: record(0), listener: record(0) });
  });

  it('are stored so that an older version in another tab does not skip a boss, and takes nothing away', () => {
    const store = storeWith({ bossesBeaten: 1 });
    saveProfile(store, { ...loadProfile(store), bosses: beatenInTurn(4) });
    // The older one reads its own count, wins once more, and keeps what it does not know.
    expect(profileOf(store)).toMatchObject({ bossesBeaten: 2, bossWins: { 3: 4 } });
    store.setItem(PROFILE, JSON.stringify({ ...profileOf(store), bossesBeaten: 3 }));
    expect(loadProfile(store).bosses).toEqual(beatenInTurn(4));
    saveProfile(store, loadProfile(store));
    expect(profileOf(store)).toMatchObject({ bossesBeaten: 3, bossWins: { 3: 4 } });
  });

  it('tell an older version of no boss that has not fallen', () => {
    const store = makeStore();
    const nobody = { wins: 0, strengths: 0 };
    saveProfile(store, { ...loadProfile(store), bosses: { keeper: { wins: 9, strengths: 4 }, choir: nobody, listener: nobody } });
    expect(profileOf(store)).toMatchObject({ bossesBeaten: 1, bossWins: { 3: 1 } });
    saveProfile(store, { ...loadProfile(store), bosses: { keeper: { wins: 9, strengths: 4 }, choir: { wins: 1, strengths: 1 }, listener: { wins: 2, strengths: 1 } } });
    expect(profileOf(store)).toMatchObject({ bossesBeaten: 2, bossWins: { 3: 4 } });
  });

  it.each(BOSS_KINDS)('open no strength of the %s that was not beaten, however often it falls and whatever an older version does beside it', (kind) => {
    const store = makeStore();
    let seed = 1;
    const win = (of: BossKind, strength: number): number => {
      const before = loadProfile(store);
      const g = newRun(seed++, before, of, strength);
      g.boss.mode = 'fallen';
      cashIn(store, g);
      return loadProfile(store).echoes - before.echoes;
    };
    /** The version from before the maps only counts one more. */
    const winBefore = (wins: number): void => {
      const { bossWins, ...rest } = profileOf(store);
      expect(bossWins).toEqual({ 3: wins });
      store.setItem(PROFILE, JSON.stringify({ ...rest, bossWins: { 3: wins + 1 } }));
    };
    const strengths = (): number[] => BOSS_KINDS.map((of) => loadProfile(store).bosses[of].strengths);

    for (const of of BOSS_KINDS) win(of, 0);
    for (let i = 0; i < 5; i++) expect(win(kind, 0)).toBe(bossPay(kind, 0));
    expect(strengths()).toEqual([1, 1, 1]);
    expect(loadProfile(store).bosses[kind].wins).toBe(6);
    // There, the Keeper is next, at its second strength.
    winBefore(3);
    expect(strengths()).toEqual([2, 1, 1]);
    win(kind, 0);
    winBefore(4);
    win(kind, 0);
    expect(strengths()).toEqual([2, 2, 1]);
    const last = openStrengths(loadProfile(store).bosses[kind]) - 1;
    expect(win(kind, last)).toBe(bossPay(kind, last));
    expect(strengths()).toEqual({ keeper: [3, 2, 1], choir: [2, 3, 1], listener: [2, 2, 2] }[kind]);
  });

  it('count for an older version one by one again once every strength is beaten', () => {
    const store = makeStore();
    const record = (wins: number): { wins: number; strengths: number } => ({ wins, strengths: 4 });
    saveProfile(store, { ...loadProfile(store), bosses: { keeper: record(9), choir: record(5), listener: record(7) } });
    expect(profileOf(store)).toMatchObject({ bossWins: { 3: 16 } });
    expect(loadProfile(store).bosses).toEqual({ keeper: record(9), choir: record(5), listener: record(7) });
  });

  it('never go down, also when a tab with an old profile saves later', () => {
    const store = storeWith({ bossesBeaten: 2, bossWins: { 3: 3 } });
    const early = loadProfile(store);
    const later = { ...early.bosses, choir: { wins: 6, strengths: 3 } };
    saveProfile(store, { ...early, bosses: later });
    saveProfile(store, early);
    expect(loadProfile(store).bosses).toEqual(later);
  });

  it('work the same way when a fourth boss comes', () => {
    // Nine wins over three kinds say nothing about a fourth, and this version makes nothing of a fourth either.
    expect([winsToday(2, 3), winsToday(3, 3), winsToday(9, 3), winsToday(9, 4)]).toEqual([2, 3, 3, 3]);
    expect([1, 2, 3, 4, 9].map((wins) => winsOf({ bossesBeaten: 2, bossWins: { 4: wins } }))).toEqual([2, 2, 3, 3, 3]);
    const store = storeWith({ bossesBeaten: 2, bossWins: { 3: 3, 4: 9 } });
    store.setItem(PROFILE, JSON.stringify({ ...profileOf(store), bosses: { vise: { wins: 2, strengths: 1 } } }));
    saveProfile(store, { ...loadProfile(store), bosses: beatenInTurn(8) });
    expect(profileOf(store)).toMatchObject({ bossWins: { 3: 8, 4: 9 }, bosses: { vise: { wins: 2, strengths: 1 } } });
  });

  it('survive damage in one of the counts', () => {
    for (const bossWins of ['x', null, 7, [], [1, 2, 3, 4], { 3: 'x' }, { x: 9 }, { 3: -5 }, { 3: 1e99 }, { '-1': 8 }]) {
      const wins = winsOf({ bossesBeaten: 2, bossWins });
      expect(Number.isSafeInteger(wins) && wins >= 2, JSON.stringify(bossWins)).toBe(true);
    }
    expect(winsOf({ bossesBeaten: 'x', bossWins: { 3: 5 } })).toBe(3);
    expect(winsOf({ bossWins: { x: 9, 0: 9, 1: 9 } })).toBeLessThan(2);
    for (const bosses of ['x', null, 7, [], { keeper: 'x' }, { keeper: { wins: 'x', strengths: -1 } }, { keeper: { wins: null } }]) {
      expect(loadProfile(storeWith({ bosses, bossWins: { 3: 2 } })).bosses, JSON.stringify(bosses)).toEqual(beatenInTurn(2));
    }
    expect(loadProfile(storeWith({ bosses: { keeper: { wins: 2, strengths: 40 }, choir: { wins: 3 } } })).bosses).toMatchObject({ keeper: { wins: 2, strengths: 4 }, choir: { wins: 3, strengths: 1 } });
  });

  it('bring each move once, from the boss that it comes from', () => {
    expect([0, 1, 2, 3, 4, 5].map((number) => movesFrom(number).map(({ name }) => name))).toEqual([['Dead weight'], ['Perfect pitch'], [], [], [], []]);
    expect([0, 1, 2, 3].map((number) => movesFrom(number, 2).map(({ name }) => name))).toEqual([['Dead weight'], ['Perfect pitch'], [], []]);
    expect([0, 1, 2, 3].map((wins) => [hasMove(wins, 'slam'), hasMove(wins, 'pitch')])).toEqual([[false, false], [true, false], [true, true], [true, true]]);
  });
});

describe('a win that nobody has seen yet', () => {
  it('names the boss that it was, also from the time of two bosses', () => {
    const store = makeStore();
    const g = newRun(1, loadProfile(storeWith({ bossWins: { 3: 5 } })), 'choir', 1);
    keepWin(store, g);
    expect(loadWin(store)).toMatchObject({ bossNumber: 4, bossKinds: 3, beatenBefore: 3, bossPay: 940 });
    const { boss, ...rest } = JSON.parse(store.data.get('gravelheart.win') ?? '');
    expect(boss).toEqual({ kind: 'choir', strength: 1 });
    const stored = (win: object): ReturnType<typeof loadWin> => { store.setItem('gravelheart.win', JSON.stringify(win)); return loadWin(store); };
    // An older version skips it, and an older win keeps its number.
    expect(stored(rest)).toBeNull();
    expect(stored({ ...rest, bossNumber: 2, bossKinds: undefined, bossPay: undefined })).toMatchObject({ bossNumber: 2, bossKinds: 2, bossPay: 1_000 });
    expect(stored({ ...rest, bossNumber: 2, bossKinds: 3, beatenBefore: undefined })).toMatchObject({ bossNumber: 2, bossKinds: 3, beatenBefore: 2, bossPay: 1_000 });
    expect(stored({ ...rest, boss: { kind: 'vise', strength: 0 } })).toBeNull();
  });

  it('shows what an older version has paid for it, also where that boss pays more today', () => {
    const store = makeStore();
    const paid = (bossNumber: number, bossKinds?: number): number | undefined => {
      store.setItem('gravelheart.win', JSON.stringify({ seed: 1, bossNumber, bossKinds, deepestRow: 520, playTime: 9, echoes: 33 }));
      return loadWin(store)?.bossPay;
    };
    expect([0, 1, 2, 3, 4, 5, 11].map((number) => paid(number, 3))).toEqual([500, 750, 1_000, 1_000, 1_000, 1_000, 1_000]);
    expect([0, 1, 2, 3].map((number) => paid(number))).toEqual([500, 750, 1_000, 1_000]);
  });
});
