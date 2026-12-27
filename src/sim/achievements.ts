import { WORLD } from '../config';
import { ACHIEVEMENT_IDS, ACHIEVEMENTS, type AchievementId, type Goal } from '../data/achievements';
import { JOB_KINDS } from '../data/jobs';
import { ORES, RELICS } from '../data/ores';
import { PART_IDS, PARTS } from '../data/parts';
import { isJobReady } from './jobs';
import { kitPrice } from './outposts';
import { loadProfile, saveProfile, withUnlocks } from './profile';
import type { SaveStore } from './save';
import { maxHull, rigRow, type Game } from './state';

/**
 * What the game has to remember about a rig to unlock achievements. It is not in the save, because the
 * game saves only in town, and there every trip starts over.
 */
export interface Watch {
  /** Copies from the profile, so a frame without news never reads the browser's storage. */
  readonly unlocked: Set<AchievementId>;
  readonly oresSold: Set<number>;
  readonly relicsFound: Set<number>;
  readonly runsEnded: number;
  /** Deepest rows since the rig last stood in town: anywhere, and at the left and right edge of the map. */
  trip: { deepest: number; left: number; right: number };
  /** On the way down after a slingshot, and not hurt so far. */
  flung: boolean;
  /** A charge went off since the Keeper woke up. */
  blasted: boolean;
  /** Nothing more unlocks in this run, because it ended in another tab. */
  over: boolean;
}

/** What happened since the last look. */
interface News {
  /** Deepest row of the trip that just ended in town, or 0. */
  readonly backFrom: number;
  readonly softLanding: boolean;
  readonly keeperFell: boolean;
  /** Most echoes from one crystal. */
  readonly bestEcho: number;
}
const NO_NEWS: News = { backFrom: 0, softLanding: false, keeperFell: false, bestEcho: 0 };

const newTrip = (): Watch['trip'] => ({ deepest: 0, left: 0, right: 0 });

function isEarned(goal: Goal, g: Game, w: Watch, news: News): boolean {
  switch (goal.kind) {
    case 'depth': return g.deepestRow >= goal.row;
    case 'keeperAwake': return g.keeper.mode !== 'asleep' || g.radioLog.includes('wake');
    case 'keeperBeaten': return goal.quiet ? news.keeperFell && !w.blasted : g.keeper.mode === 'fallen';
    case 'edges': return Math.min(w.trip.left, w.trip.right) >= goal.row;
    case 'sale': return g.stats.oreSold > 0;
    case 'tiles': return g.stats.tilesDug >= goal.count;
    case 'everyOre': return w.oresSold.size === ORES.length;
    case 'everyRelic': return w.relicsFound.size === RELICS.length;
    case 'jobs': return g.stats.jobsDone >= goal.count;
    case 'everyJobReady': return JOB_KINDS.every((kind) => g.jobs.some((job) => job.kind === kind && isJobReady(g, job)));
    case 'outposts': return g.outposts.length > 0 && (!goal.all || (g.items.outpost === 0 && kitPrice(g) === null));
    // Only a lost rig with echoes can end a run, so one ended run proves all three.
    case 'echo': return g.echoes > 0 || w.runsEnded > 0;
    case 'rigLost': return g.status.kind === 'wrecked' || w.runsEnded > 0;
    case 'runEnded': return w.runsEnded > 0;
    case 'bigEcho': return news.bestEcho >= goal.amount;
    case 'topPart': return PART_IDS.some((id) => g.upgrades[id] === PARTS[id].tiers.length - 1);
    case 'everyPart': return PART_IDS.every((id) => g.upgrades[id] >= goal.tier);
    case 'lowFuel': return news.backFrom >= goal.row && g.rig.fuel < goal.liters;
    case 'lowHull': return news.backFrom >= goal.row && g.rig.hull < maxHull(g) * goal.share;
    case 'softLanding': return news.softLanding;
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

/** Unlocks what is new and keeps it in the profile at once. Returns only what no other tab had unlocked before. */
function unlock(store: SaveStore, g: Game, w: Watch, news: News, live: boolean): readonly AchievementId[] {
  const oresSold = g.events.flatMap((event) => (event.kind === 'sold' ? event.ores : [])).filter((i) => !w.oresSold.has(i));
  const relicsFound = [...g.relics.keys()].filter((i) => (g.relics[i] ?? 0) > 0 && !w.relicsFound.has(i));
  const isNews = oresSold.length + relicsFound.length > 0;
  const earned = (): AchievementId[] => ACHIEVEMENT_IDS.filter((id) => !w.unlocked.has(id) && isEarned(ACHIEVEMENTS[id].goal, g, w, news));
  if (!isNews && earned().length === 0) return [];

  const profile = loadProfile(store);
  if (profile.endedSeeds.includes(g.seed)) { w.over = true; return []; }
  for (const i of [...profile.oresSold, ...oresSold]) w.oresSold.add(i);
  for (const i of [...profile.relicsFound, ...relicsFound]) w.relicsFound.add(i);
  const ids = earned();
  // If the browser refuses to store them, they count as done until the next game starts. Trying again every frame would be slow.
  for (const id of ids) w.unlocked.add(id);
  const kept = saveProfile(store, {
    ...profile,
    achievements: withUnlocks(profile, ids, live ? g : null),
    oresSold: [...w.oresSold],
    relicsFound: [...w.relicsFound],
  });
  return kept ? ids.filter((id) => !profile.achievements[id]) : [];
}

/** Starts to watch a game. What its save and the profile already prove unlocks right away and comes back as `earlier`. */
export function watchGame(store: SaveStore, g: Game): { readonly watch: Watch; readonly earlier: readonly AchievementId[] } {
  const profile = loadProfile(store);
  const watch: Watch = {
    unlocked: new Set(ACHIEVEMENT_IDS.filter((id) => profile.achievements[id])),
    oresSold: new Set(profile.oresSold),
    relicsFound: new Set(profile.relicsFound),
    runsEnded: profile.runsEnded,
    trip: newTrip(), flung: false, blasted: false, over: false,
  };
  return { watch, earlier: unlock(store, g, watch, NO_NEWS, false) };
}

/** Call this once a frame, before the events are cleared. Returns what has just unlocked. */
export function checkAchievements(store: SaveStore, g: Game, w: Watch): readonly AchievementId[] {
  if (w.over) return [];
  const { rig } = g;
  let bestEcho = 0;
  let keeperFell = false;
  for (const event of g.events) {
    if (event.kind === 'itemUsed' && event.id === 'slingshot') w.flung = true;
    if (event.kind === 'hurt') w.flung = false;
    if (event.kind === 'explosion') w.blasted = true;
    if (event.kind === 'echo') bestEcho = Math.max(bestEcho, event.amount);
    if (event.kind === 'keeperFell') keeperFell = true;
  }
  if (g.keeper.mode === 'asleep') w.blasted = false;

  const row = rigRow(g);
  const column = Math.floor(rig.x);
  w.trip.deepest = Math.max(w.trip.deepest, row);
  if (column === 0) w.trip.left = Math.max(w.trip.left, row);
  if (column === WORLD.width - 1) w.trip.right = Math.max(w.trip.right, row);

  const isWhole = g.status.kind === 'active';
  const inTown = rig.grounded && rig.y < 0;
  const news = { bestEcho, keeperFell, softLanding: w.flung && rig.grounded && isWhole, backFrom: inTown && isWhole ? w.trip.deepest : 0 };
  const unlocked = unlock(store, g, w, news, true);
  if (rig.grounded) w.flung = false;
  if (inTown) w.trip = newTrip();
  return unlocked;
}
