import { WORLD } from '../config';
import { ACHIEVEMENT_IDS, ACHIEVEMENTS, type AchievementId, type Goal } from '../data/achievements';
import { JOB_KINDS } from '../data/jobs';
import { ORES, RELICS } from '../data/ores';
import { PART_IDS, PARTS } from '../data/parts';
import { PERK_IDS } from '../data/perks';
import { isJobReady } from './jobs';
import { kitPrice } from './outposts';
import { loadProfile, saveProfile, withUnlocks } from './profile';
import { holdsSave, type SaveStore } from './save';
import { keptEchoes, maxHull, rigRow, type Feats, type Game } from './state';

/** Copies from the profile, so a frame without news never reads the browser's storage. What a run has to remember is in `Game.feats`. */
export interface Watch {
  readonly unlocked: Set<AchievementId>;
  readonly oresSold: Set<number>;
  readonly relicsFound: Set<number>;
  readonly runsEnded: number;
  /** An earlier run ended with a win. */
  readonly hasWon: boolean;
  /** An earlier run ended with echoes. */
  readonly keptEchoes: boolean;
  /** Tells this page from the same game in another tab. */
  readonly page: string;
  /** Nothing more unlocks in this tab, because the run ended or goes on in another one. */
  over: boolean;
}

/** What happened since the last look. */
interface News {
  /** Deepest row of the trip that just ended in town, or 0. */
  readonly backFrom: number;
  readonly softLanding: boolean;
  readonly bossFell: boolean;
  /** Most echoes from one crystal. */
  readonly bestEcho: number;
}
const NO_NEWS: News = { backFrom: 0, softLanding: false, bossFell: false, bestEcho: 0 };

/** What the run remembers about something that must not happen in a fight. */
const SPOILED_BY = { charge: 'blasted', shock: 'shocked', hit: 'caught', bite: 'bitten', harm: 'struck' } as const satisfies Record<string, keyof Feats>;

function isEarned(goal: Goal, g: Game, w: Watch, news: News): boolean {
  switch (goal.kind) {
    case 'depth': return g.deepestRow >= goal.row;
    case 'bossAwake': return g.boss.kind === goal.boss && (g.boss.mode !== 'asleep' || g.radioLog.includes('wake'));
    case 'bossBeaten': return g.boss.kind === goal.boss && (goal.without ? news.bossFell && !g.feats[SPOILED_BY[goal.without]] : goal.tricks ? news.bossFell && g.feats.tricked >= goal.tricks : g.boss.mode === 'fallen');
    // The Works never takes a part back, so the rig had no better one at any time in the fight.
    case 'thinShield': return news.bossFell && (goal.boss === undefined || g.boss.kind === goal.boss) && g.upgrades.cooling <= goal.tier;
    case 'edges': return Math.min(g.feats.leftEdge, g.feats.rightEdge) >= goal.row;
    case 'sale': return g.stats.oreSold > 0;
    case 'tiles': return g.stats.tilesDug >= goal.count;
    case 'everyOre': return w.oresSold.size === ORES.length;
    case 'everyRelic': return w.relicsFound.size === RELICS.length;
    case 'jobs': return g.stats.jobsDone >= goal.count;
    case 'everyJobReady': return JOB_KINDS.every((kind) => g.jobs.some((job) => job.kind === kind && isJobReady(g, job)));
    case 'outposts': return g.outposts.length > 0 && (!goal.all || (g.items.outpost === 0 && kitPrice(g) === null));
    // Echoes get into the profile only when a run ends. Before the first win, each run ended with a wrecked rig, and each echo came from the ground.
    case 'echo': return g.echoes > 0 || (w.keptEchoes && !w.hasWon);
    case 'rigLost': return g.status.kind === 'wrecked' || (w.runsEnded > 0 && !w.hasWon);
    case 'runEnded': return (g.status.kind !== 'active' && keptEchoes(g) > 0) || w.keptEchoes;
    case 'bigEcho': return news.bestEcho >= goal.amount;
    case 'topPart': return PART_IDS.some((id) => g.upgrades[id] === PARTS[id].tiers.length - 1);
    case 'everyPart': return PART_IDS.every((id) => g.upgrades[id] >= goal.tier);
    case 'lowFuel': return news.backFrom >= goal.row && g.rig.fuel <= goal.liters;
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
  if (profile.endedSeeds.includes(g.seed) || !holdsSave(store, w.page)) { w.over = true; return []; }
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
export function watchGame(store: SaveStore, g: Game, page: string): { readonly watch: Watch; readonly earlier: readonly AchievementId[] } {
  const profile = loadProfile(store);
  const watch: Watch = {
    unlocked: new Set(ACHIEVEMENT_IDS.filter((id) => profile.achievements[id])),
    oresSold: new Set(profile.oresSold),
    relicsFound: new Set(profile.relicsFound),
    runsEnded: profile.runsEnded,
    hasWon: profile.bossesBeaten > 0,
    // Every echo in the profile is still there, or spent on an upgrade or an augment.
    keptEchoes: profile.echoes > 0 || PERK_IDS.some((id) => profile.perks[id] > 0) || profile.boughtAugments.length > 0,
    page, over: false,
  };
  return { watch, earlier: unlock(store, g, watch, NO_NEWS, false) };
}

/** Call this once a frame, before the events are cleared. Returns what has just unlocked. */
export function checkAchievements(store: SaveStore, g: Game, w: Watch): readonly AchievementId[] {
  if (w.over) return [];
  const { rig, feats } = g;
  let bestEcho = 0;
  let bossFell = false;
  for (const event of g.events) {
    if (event.kind === 'itemUsed' && event.id === 'slingshot') feats.flung = true;
    if (event.kind === 'hurt') feats.flung = false;
    if (event.kind === 'explosion') feats.blasted = true;
    if (event.kind === 'shocked') feats.shocked = true;
    if (event.kind === 'caught') feats.caught = true;
    if (event.kind === 'bitten') feats.bitten = true;
    if (event.kind === 'hurt' && (event.cause === 'understudy' || event.cause === 'rocks' || event.cause === 'dash' || event.cause === 'bomb')) feats.struck = true;
    if (event.kind === 'knockedOver' && event.how === 'own') feats.tricked += 1;
    if (event.kind === 'echo') bestEcho = Math.max(bestEcho, event.amount);
    if (event.kind === 'bossFell') bossFell = true;
  }
  if (g.boss.mode === 'asleep') Object.assign(feats, { blasted: false, shocked: false, caught: false, bitten: false, struck: false, tricked: 0 });

  const row = rigRow(g);
  const column = Math.floor(rig.x);
  feats.deepest = Math.max(feats.deepest, row);
  if (column === 0) feats.leftEdge = Math.max(feats.leftEdge, row);
  if (column === WORLD.width - 1) feats.rightEdge = Math.max(feats.rightEdge, row);

  const inTown = rig.grounded && rig.y < 0;
  const backFrom = inTown && g.status.kind === 'active' ? feats.deepest : 0;
  const unlocked = unlock(store, g, w, { backFrom, softLanding: feats.flung && rig.grounded, bossFell, bestEcho }, true);
  if (inTown) Object.assign(feats, { deepest: 0, leftEdge: 0, rightEdge: 0 });
  return unlocked;
}
