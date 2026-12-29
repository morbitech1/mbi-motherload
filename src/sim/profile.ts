import { ACHIEVEMENT_IDS, type AchievementId } from '../data/achievements';
import { BOSS_KINDS, OLD_BOSS_KINDS, winsToday } from '../data/bosses';
import { ORES, RELICS } from '../data/ores';
import { NO_PERKS, PERK_IDS, PERKS, type PerkId } from '../data/perks';
import { count, eraseSave, isRecord, loadGame, type SaveStore } from './save';
import { hasWon, keptEchoes, type Game } from './state';
import { keepWin } from './win';

const KEY = 'gravelheart.profile';
/** Where a profile goes that nobody can read, so the next write does not destroy it. */
const UNREADABLE_KEY = `${KEY}.unreadable`;

export interface Unlock {
  /** Milliseconds since 1970. */
  readonly at: number;
  /** Which run it was, counted from 1, and how far into it. Null for what the driver did before the game kept track. */
  readonly run: { readonly number: number; readonly seconds: number } | null;
}
export type Unlocks = Readonly<Partial<Record<AchievementId, Unlock>>>;

/** What a driver keeps between runs. */
export interface Profile {
  readonly echoes: number;
  readonly perks: Readonly<Record<PerkId, number>>;
  readonly runsEnded: number;
  /** The next run gets the boss with this number, by today's count. A run that is lost does not change it. */
  readonly bossesBeaten: number;
  /** Seeds of the runs that were cashed in. A save with one of these no longer opens. */
  readonly endedSeeds: readonly number[];
  readonly achievements: Unlocks;
  /** Kinds of ore sold and of relics found in any run, by position in ORES and RELICS. */
  readonly oresSold: readonly number[];
  readonly relicsFound: readonly number[];
}

const EMPTY: Profile = { echoes: 0, perks: NO_PERKS, runsEnded: 0, bossesBeaten: 0, endedSeeds: [], achievements: {}, oresSold: [], relicsFound: [] };

const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n) => typeof n === 'number') : []);

const kinds = (v: unknown, length: number): number[] =>
  Array.from({ length }, (_, i) => i).filter((i) => Array.isArray(v) && v.includes(i));

function parseUnlock(v: unknown): Unlock | null {
  if (!isRecord(v)) return null;
  const { at, run } = v;
  if (typeof at !== 'number' || Number.isNaN(new Date(at).getTime())) return null;
  const number = isRecord(run) ? count(run['number']) : 0;
  return { at, run: isRecord(run) && number > 0 ? { number, seconds: count(run['seconds']) } : null };
}

function parseUnlocks(v: unknown): Unlocks {
  const unlocks: Partial<Record<AchievementId, Unlock>> = {};
  if (!isRecord(v)) return unlocks;
  for (const id of ACHIEVEMENT_IDS) {
    const unlock = parseUnlock(v[id]);
    if (unlock) unlocks[id] = unlock;
  }
  return unlocks;
}

/** Everything in the profile, also what only another version of the game knows. Null if there is nothing to read. */
export function readStored(store: SaveStore): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse(store.getItem(KEY) ?? 'null');
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Wins by how many bosses there were then, because the same number means another boss once a new one comes. Each
 * version of the game writes only its own count, so an older one in another tab cannot skip the boss that is next.
 */
const WINS_KEY = 'bossWins';

/** The wins of each version, as pairs of the number of bosses and a count. Before the third boss, the count stood on its own. */
const winsIn = (data: Record<string, unknown>): readonly (readonly [kinds: number, wins: number])[] => [
  [OLD_BOSS_KINDS, count(data['bossesBeaten'])],
  ...Object.entries(isRecord(data[WINS_KEY]) ? data[WINS_KEY] : {}).map(([kinds, wins]) => [count(Number(kinds)), count(wins)] as const),
];

/** A damaged value counts as 0, so the rest of the profile survives. */
export function loadProfile(store: SaveStore): Profile {
  const data = readStored(store);
  if (!data) return EMPTY;
  const levels = isRecord(data['perks']) ? data['perks'] : {};
  const perks = { ...NO_PERKS };
  for (const id of PERK_IDS) perks[id] = count(levels[id], PERKS[id].levels.length);
  const achievements = parseUnlocks(data['achievements']);
  return {
    echoes: count(data['echoes']),
    perks,
    runsEnded: count(data['runsEnded']),
    // A profile from before bosses were counted says it with the achievement.
    bossesBeaten: Math.max(achievements.beat ? 1 : 0, ...winsIn(data).map(([kinds, wins]) => winsToday(wins, kinds))),
    endedSeeds: numbers(data['endedSeeds']),
    achievements,
    oresSold: kinds(data['oresSold'], ORES.length),
    relicsFound: kinds(data['relicsFound'], RELICS.length),
  };
}

/**
 * Keeps what a newer version has added, because an older one can still be open in another tab. That can
 * also be a level above the highest one here, or a kind of ore or relic that comes after the last one here.
 */
export function saveProfile(store: SaveStore, profile: Profile): boolean {
  const data = readStored(store);
  const { bossesBeaten, ...rest } = profile;
  const winsOf = (kinds: number): number => Math.max(0, ...winsIn(data ?? {}).filter(([of]) => of === kinds).map(([, wins]) => wins));
  const others = (key: string): Record<string, unknown> => (isRecord(data?.[key]) ? data[key] : {});
  const levels = others('perks');
  const perks = { ...levels, ...profile.perks };
  for (const id of PERK_IDS) perks[id] = Math.max(perks[id], count(levels[id]));
  try {
    const old = store.getItem(KEY);
    if (!data && old !== null) store.setItem(UNREADABLE_KEY, old);
    store.setItem(KEY, JSON.stringify({
      ...data, ...rest,
      perks,
      // This one is for a version from before the third boss.
      bossesBeaten: Math.max(Math.min(bossesBeaten, OLD_BOSS_KINDS), winsOf(OLD_BOSS_KINDS)),
      [WINS_KEY]: { ...others(WINS_KEY), [BOSS_KINDS.length]: Math.max(bossesBeaten, winsOf(BOSS_KINDS.length)) },
      achievements: { ...others('achievements'), ...profile.achievements },
      oresSold: [...profile.oresSold, ...numbers(data?.['oresSold']).filter((i) => i >= ORES.length)],
      relicsFound: [...profile.relicsFound, ...numbers(data?.['relicsFound']).filter((i) => i >= RELICS.length)],
    }));
    return true;
  } catch {
    return false;
  }
}

/** Adds achievements to the ones a driver has. The first time counts. Without a game they are from before the game kept track. */
export function withUnlocks(profile: Profile, ids: readonly AchievementId[], g: Game | null): Unlocks {
  const run = g && { number: profile.runsEnded + 1, seconds: g.playTime };
  return { ...Object.fromEntries(ids.map((id) => [id, { at: Date.now(), run }])), ...profile.achievements };
}

/** Price of the next level, or null at the last one. */
export const perkPrice = (profile: Profile, id: PerkId): number | null => PERKS[id].levels[profile.perks[id]]?.price ?? null;

export function buyPerk(store: SaveStore, id: PerkId): boolean {
  const profile = loadProfile(store);
  const price = perkPrice(profile, id);
  if (price === null || profile.echoes < price) return false;
  return saveProfile(store, {
    ...profile,
    echoes: profile.echoes - price,
    perks: { ...profile.perks, [id]: profile.perks[id] + 1 },
  });
}

function savedSeed(store: SaveStore): number | null {
  const result = loadGame(store);
  return result.kind === 'loaded' ? result.game.seed : null;
}

/** Whether the run of this game was cashed in, for example in another tab. */
export const hasEnded = (store: SaveStore, g: Game): boolean => loadProfile(store).endedSeeds.includes(g.seed);

/** Erases a save whose run was cashed in. Another open tab, or a page that closed too early, can leave one behind. */
export function dropEndedSave(store: SaveStore): void {
  const seed = savedSeed(store);
  if (seed !== null && loadProfile(store).endedSeeds.includes(seed)) eraseSave(store);
}

/**
 * Ends a run for good and keeps its echoes, with the ones for its boss if it fell. The profile is written first and names the run, so the
 * echoes count once and the save stays closed even if the page goes away before the save is erased.
 * Another tab may have put a different run in the save. That one stays.
 * The end of a run that was won waits until the driver has seen it.
 * Returns false if the browser refused to store the echoes. The save is still there then.
 */
export function cashIn(store: SaveStore, g: Game): boolean {
  const profile = loadProfile(store);
  const isPaid = hasEnded(store, g);
  const kept = isPaid || saveProfile(store, {
    ...profile,
    echoes: profile.echoes + keptEchoes(g),
    runsEnded: profile.runsEnded + 1,
    // The number of the boss and not one more than before, so a second tab with the same boss cannot skip the next one.
    bossesBeaten: Math.max(profile.bossesBeaten, g.boss.mode === 'fallen' ? winsToday(g.bossNumber + 1, g.bossKinds) : 0),
    endedSeeds: [...profile.endedSeeds, g.seed],
  });
  if (kept && savedSeed(store) === g.seed) eraseSave(store);
  if (kept && !isPaid && hasWon(g)) keepWin(store, g);
  return kept;
}

export { KEY as PROFILE_KEY, UNREADABLE_KEY };
