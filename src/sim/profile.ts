import { ACHIEVEMENT_IDS, type AchievementId } from '../data/achievements';
import { AUGMENT_IDS, OPENED_BY, type AugmentId } from '../data/augments';
import { BOSS_KINDS, bossPay, KINDS_BEFORE_MAPS, numberOf, OLD_BOSS_KINDS, ROUNDS, strengthOf, winsInTurn, type BossKind } from '../data/bosses';
import { STONE_FINISH } from '../data/finish';
import { ORES, RELICS } from '../data/ores';
import { NO_PERKS, PERK_IDS, PERKS, type PerkId } from '../data/perks';
import { newAugments, rulesOf } from './augments';
import { count, eraseSave, isRecord, loadGame, type SaveStore } from './save';
import { createGame, hasWon, keptEchoes, type Game } from './state';
import { pick } from '../util';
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

/** What a driver did to one boss. */
export interface BossRecord {
  readonly wins: number;
  /** How many of its strengths are beaten. They open one after the other. */
  readonly strengths: number;
}
function eachBoss<T>(of: (kind: BossKind) => T): Readonly<Record<BossKind, T>> {
  return { keeper: of('keeper'), choir: of('choir'), listener: of('listener'), vise: of('vise'), understudy: of('understudy') };
}

/** What a driver keeps between runs. */
export interface Profile {
  readonly echoes: number;
  readonly perks: Readonly<Record<PerkId, number>>;
  readonly runsEnded: number;
  readonly bosses: Readonly<Record<BossKind, BossRecord>>;
  /** How many of the bosses have fallen. They come one after the other, so this also says which. It follows from `bosses`. */
  readonly bossesBeaten: number;
  /** The map of the last run, or null for a driver from before there were maps. */
  readonly lastMap: BossKind | null;
  /** How strong the driver last wanted each boss. It never goes up by itself. */
  readonly lastStrengths: Readonly<Record<BossKind, number>>;
  /** Seeds of the runs that were cashed in. A save with one of these no longer opens. */
  readonly endedSeeds: readonly number[];
  readonly achievements: Unlocks;
  /** Kinds of ore sold and of relics found in any run, by position in ORES and RELICS. */
  readonly oresSold: readonly number[];
  readonly relicsFound: readonly number[];
  /** The driver wants the paint back in place of the stone finish. */
  readonly wantsPaint: boolean;
  /** Augments that the driver has opened with echoes. The ones that bosses open follow from `bosses`. */
  readonly boughtAugments: readonly AugmentId[];
  /** The augment that last came along to a run, or null if none ever did. */
  readonly lastBrought: AugmentId | null;
}

const EMPTY: Profile = { echoes: 0, perks: NO_PERKS, runsEnded: 0, bosses: eachBoss(() => ({ wins: 0, strengths: 0 })), bossesBeaten: 0, lastMap: null, lastStrengths: eachBoss(() => 0), endedSeeds: [], achievements: {}, oresSold: [], relicsFound: [], wantsPaint: false, boughtAugments: [], lastBrought: null };

const numbers = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n) => typeof n === 'number') : []);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s) => typeof s === 'string') : []);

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

/** Where the record of each boss is. */
const BOSSES_KEY = 'bosses';
/**
 * Wins from when the bosses came in turn, by how many of them there were then. Older versions still count this
 * way, and one of them can be open in another tab. Each of those writes only its own count.
 */
const WINS_KEY = 'bossWins';

/** The wins of each older version, as pairs of the number of bosses and a count. Before the third boss, the count stood on its own. */
const winsIn = (data: Record<string, unknown>): readonly (readonly [kinds: number, wins: number])[] => [
  [OLD_BOSS_KINDS, count(data['bossesBeaten'])],
  ...Object.entries(isRecord(data[WINS_KEY]) ? data[WINS_KEY] : {}).map(([kinds, wins]) => [count(Number(kinds)), count(wins)] as const),
];

/** Who has beaten so many bosses in turn. Each time around, they were one strength more than before. */
export const beatenInTurn = (wins: number, kinds: number = BOSS_KINDS.length): Profile['bosses'] => eachBoss((kind) => {
  const times = winsInTurn(wins, kinds, BOSS_KINDS.indexOf(kind));
  return { wins: times, strengths: Math.min(times, ROUNDS) };
});

const mostOf = (all: readonly Profile['bosses'][]): Profile['bosses'] => eachBoss((kind) => ({
  wins: Math.max(...all.map((bosses) => bosses[kind].wins)), strengths: Math.max(...all.map((bosses) => bosses[kind].strengths)),
}));

function parseBosses(data: Record<string, unknown>): Profile['bosses'] {
  const stored = isRecord(data[BOSSES_KEY]) ? data[BOSSES_KEY] : {};
  const own = eachBoss((kind) => {
    const record = isRecord(stored[kind]) ? stored[kind] : {};
    const wins = count(record['wins']);
    return { wins, strengths: count(record['strengths'], ROUNDS) || Math.min(wins, 1) };
  });
  // A profile from before bosses were counted says it with the achievement. In any other one, that win is in a count or still to come.
  const hasCount = typeof data['bossesBeaten'] === 'number' || isRecord(data[BOSSES_KEY]);
  const hasWon = !hasCount && parseUnlocks(data['achievements']).beat !== undefined;
  return mostOf([own, beatenInTurn(hasWon ? 1 : 0), ...winsIn(data).map(([kinds, wins]) => beatenInTurn(wins, kinds))]);
}

/** How many bosses have fallen, up to the first one that has not. */
export function countBeaten(bosses: Profile['bosses']): number {
  const next = BOSS_KINDS.findIndex((kind) => bosses[kind].wins === 0);
  return next < 0 ? BOSS_KINDS.length : next;
}

/**
 * The most wins in turn that a driver with these records could have. It is what an older version can know of them.
 * There, each win over the same boss was at the next strength, so another one at the same strength does not count.
 */
const winsAsInTurn = (bosses: Profile['bosses'], kinds: number): number =>
  Math.min(...BOSS_KINDS.slice(0, kinds).map((kind, place) => {
    const { wins, strengths } = bosses[kind];
    return (strengths < ROUNDS ? strengths : wins) * kinds + place;
  }));

/** The first map is open, and each next one when the boss of the one before has fallen. */
export const isMapOpen = (profile: Profile, map: BossKind): boolean => BOSS_KINDS.indexOf(map) <= profile.bossesBeaten;

/** The first strength is open, and each next one when the boss has fallen at the one before. */
export const openStrengths = ({ strengths }: BossRecord): number => Math.min(strengths + 1, ROUNDS);

/** The map to play next: the first one whose boss has not fallen, or else the last one played. */
export const nextMap = ({ bossesBeaten, lastMap }: Profile): BossKind =>
  (bossesBeaten < BOSS_KINDS.length ? pick(BOSS_KINDS, bossesBeaten) : lastMap ?? pick(BOSS_KINDS, BOSS_KINDS.length - 1));

/** A damaged value counts as 0, so the rest of the profile survives. */
export function loadProfile(store: SaveStore): Profile {
  const data = readStored(store);
  if (!data) return EMPTY;
  const levels = isRecord(data['perks']) ? data['perks'] : {};
  const perks = { ...NO_PERKS };
  for (const id of PERK_IDS) perks[id] = count(levels[id], PERKS[id].levels.length);
  const bosses = parseBosses(data);
  const strengths = isRecord(data['lastStrengths']) ? data['lastStrengths'] : {};
  return {
    echoes: count(data['echoes']),
    perks,
    runsEnded: count(data['runsEnded']),
    bosses,
    bossesBeaten: countBeaten(bosses),
    lastMap: BOSS_KINDS.find((kind) => kind === data['lastMap']) ?? null,
    lastStrengths: eachBoss((kind) => count(strengths[kind], openStrengths(bosses[kind]) - 1)),
    endedSeeds: numbers(data['endedSeeds']),
    achievements: parseUnlocks(data['achievements']),
    oresSold: kinds(data['oresSold'], ORES.length),
    relicsFound: kinds(data['relicsFound'], RELICS.length),
    wantsPaint: data['wantsPaint'] === true,
    boughtAugments: AUGMENT_IDS.filter((id) => OPENED_BY[id].by === 'echoes' && strings(data['boughtAugments']).includes(id)),
    lastBrought: AUGMENT_IDS.find((id) => id === data['lastBrought']) ?? null,
  };
}

/**
 * Keeps what a newer version has added, because an older one can still be open in another tab. That can
 * also be a level above the highest one here, or a kind of ore or relic that comes after the last one here.
 */
export function saveProfile(store: SaveStore, profile: Omit<Profile, 'bossesBeaten'>): boolean {
  const data = readStored(store);
  // A tab that has read the profile before a win in another one takes nothing away.
  const bosses = mostOf([profile.bosses, parseBosses(data ?? {})]);
  const winsOf = (kinds: number): number => Math.max(0, ...winsIn(data ?? {}).filter(([of]) => of === kinds).map(([, wins]) => wins));
  const others = (key: string): Record<string, unknown> => (isRecord(data?.[key]) ? data[key] : {});
  const levels = others('perks');
  const perks = { ...levels, ...profile.perks };
  for (const id of PERK_IDS) perks[id] = Math.max(perks[id], count(levels[id]));
  const bought = new Set<string>([...profile.boughtAugments, ...strings(data?.['boughtAugments'])]);
  try {
    const old = store.getItem(KEY);
    if (!data && old !== null) store.setItem(UNREADABLE_KEY, old);
    store.setItem(KEY, JSON.stringify({
      ...data, ...profile,
      perks,
      [BOSSES_KEY]: { ...others(BOSSES_KEY), ...bosses },
      lastStrengths: { ...others('lastStrengths'), ...profile.lastStrengths },
      // These two are for older versions.
      bossesBeaten: Math.max(Math.min(countBeaten(bosses), OLD_BOSS_KINDS), winsOf(OLD_BOSS_KINDS)),
      [WINS_KEY]: { ...others(WINS_KEY), [KINDS_BEFORE_MAPS]: Math.max(winsAsInTurn(bosses, KINDS_BEFORE_MAPS), winsOf(KINDS_BEFORE_MAPS)) },
      achievements: { ...others('achievements'), ...profile.achievements },
      oresSold: [...profile.oresSold, ...numbers(data?.['oresSold']).filter((i) => i >= ORES.length)],
      relicsFound: [...profile.relicsFound, ...numbers(data?.['relicsFound']).filter((i) => i >= RELICS.length)],
      // Nothing about augments is in the profile of a driver who has none.
      boughtAugments: bought.size > 0 ? [...bought] : undefined,
      lastBrought: profile.lastBrought ?? data?.['lastBrought'] ?? undefined,
    }));
    return true;
  } catch {
    return false;
  }
}

/** Whether the driver has the finish that the Understudy leaves behind. */
export const hasStoneFinish = ({ bosses }: Profile): boolean => bosses[STONE_FINISH.from].wins > 0;

/** What the rig of this driver looks like. */
export const finishOf = (profile: Profile): 'paint' | 'stone' => (hasStoneFinish(profile) && !profile.wantsPaint ? 'stone' : 'paint');

/** Puts the stone finish on or takes it off. Returns whether the browser has stored that. */
export function switchFinish(store: SaveStore): boolean {
  const profile = loadProfile(store);
  return saveProfile(store, { ...profile, wantsPaint: !profile.wantsPaint });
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

export function isAugmentOpen({ bosses, boughtAugments }: Profile, id: AugmentId): boolean {
  const opening = OPENED_BY[id];
  switch (opening.by) {
    case 'start': return true;
    case 'echoes': return boughtAugments.includes(id);
    case 'boss': return bosses[opening.boss].wins > 0;
    default: {
      const _exhaustive: never = opening;
      return _exhaustive;
    }
  }
}

export const openAugments = (profile: Profile): readonly AugmentId[] => AUGMENT_IDS.filter((id) => isAugmentOpen(profile, id));

/** What it costs to open this augment, or null if it is open or if no echoes open it. */
export function augmentPrice(profile: Profile, id: AugmentId): number | null {
  const opening = OPENED_BY[id];
  return opening.by === 'echoes' && !isAugmentOpen(profile, id) ? opening.price : null;
}

/** Opens an augment for every run that starts from now on. */
export function buyAugment(store: SaveStore, id: AugmentId): boolean {
  const profile = loadProfile(store);
  const price = augmentPrice(profile, id);
  if (price === null || profile.echoes < price) return false;
  return saveProfile(store, { ...profile, echoes: profile.echoes - price, boughtAugments: [...profile.boughtAugments, id] });
}

/**
 * The augments that can come along to the next run. There are none for the first run of a driver. As for the achievements,
 * a run counts once it has ended. A win proves one too, because the count can be younger than that.
 */
export const bringable = (profile: Profile): readonly AugmentId[] =>
  (profile.runsEnded > 0 || BOSS_KINDS.some((kind) => profile.bosses[kind].wins > 0) ? openAugments(profile).filter((id) => rulesOf(id).built > 0) : []);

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

/** The wins that a run proves on its own, before its boss falls. They count when the profile is gone. */
function winsBefore(g: Game): Profile['bosses'] {
  const strength = strengthOf(g.bossNumber, g.bossKinds);
  return mostOf([beatenInTurn(g.beatenBefore), eachBoss((kind) => (kind === g.boss.kind ? { wins: strength, strengths: strength } : { wins: 0, strengths: 0 }))]);
}

/** The profile once the boss of this run counts, if it fell. */
export function withWin(profile: Profile, g: Game): Profile {
  if (g.boss.mode !== 'fallen') return profile;
  const before = mostOf([profile.bosses, winsBefore(g)]);
  const { wins, strengths } = before[g.boss.kind];
  const record: BossRecord = { wins: wins + 1, strengths: Math.max(strengths, strengthOf(g.bossNumber, g.bossKinds) + 1) };
  const bosses = { ...before, [g.boss.kind]: record };
  return { ...profile, bosses, bossesBeaten: countBeaten(bosses) };
}

/**
 * A new run on this map, with the boss as strong as the driver wants it. With augments, it has the ones that are open now, and
 * `brought` is on its part, if it can come along.
 */
export function newRun(seed: number, profile: Profile, map: BossKind, strength: number, hasAugments = false, brought: AugmentId | null = null): Game {
  const { perks, bossesBeaten } = profile;
  const g = createGame(seed, perks, numberOf(map, strength), BOSS_KINDS.length, { beatenBefore: bossesBeaten, bossPay: bossPay(map, strength) });
  if (hasAugments) g.augments = newAugments(openAugments(profile), brought && bringable(profile).includes(brought) ? brought : null);
  return g;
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
  const after = withWin(profile, g);
  const kept = isPaid || saveProfile(store, {
    ...after,
    echoes: profile.echoes + keptEchoes(g),
    runsEnded: profile.runsEnded + 1,
    endedSeeds: [...profile.endedSeeds, g.seed],
  });
  if (kept && savedSeed(store) === g.seed) eraseSave(store);
  if (kept && !isPaid && hasWon(g)) {
    const open = openStrengths(after.bosses[g.boss.kind]);
    keepWin(store, g, open > openStrengths(profile.bosses[g.boss.kind]) ? open : undefined);
  }
  return kept;
}

export { KEY as PROFILE_KEY, UNREADABLE_KEY };
