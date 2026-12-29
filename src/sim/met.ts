import { ACHIEVEMENT_IDS, ACHIEVEMENTS } from '../data/achievements';
import { BOSS_KINDS, ROUNDS, strengthOf, type BossKind } from '../data/bosses';
import { PART_IDS, PARTS } from '../data/parts';
import { NO_PERKS, PERK_IDS, PERKS } from '../data/perks';
import { loadProfile, readStored, saveProfile } from './profile';
import { count, isRecord, type SaveStore } from './save';
import type { Game } from './state';

/** Lies in the profile, so it goes along with an export. Older versions keep it there, because they keep all that they do not know. */
const KEY = 'met';

/** The parts of a rig, and the permanent upgrades of its run. */
export type Build = Pick<Game, 'upgrades' | 'perks'>;

/** A boss that has fought the driver in a run, whatever came of it. */
export interface Met {
  readonly kind: BossKind;
  /** How many of its strengths the driver has met, from the first one on. */
  readonly strengths: number;
  /** The rig in the last fight, or null if that was before the game remembered it. */
  readonly build: Build | null;
}

function storedIn(store: SaveStore): Record<string, unknown> {
  const met = readStored(store)?.[KEY];
  return isRecord(met) ? met : {};
}

function parseBuild(v: unknown): Build | null {
  if (!isRecord(v) || !isRecord(v['upgrades'])) return null;
  const { upgrades: tiers, perks: levels } = v;
  const build = { upgrades: { drill: 0, hull: 0, engine: 0, tank: 0, cooling: 0, bay: 0, lamp: 0 }, perks: { ...NO_PERKS } };
  for (const id of PART_IDS) build.upgrades[id] = count(tiers[id], PARTS[id].tiers.length - 1);
  if (isRecord(levels)) for (const id of PERK_IDS) build.perks[id] = count(levels[id], PERKS[id].levels.length);
  return build;
}

/** In the order of the bosses. Wins and achievements prove a fight too, because they can be older than this list. */
export function metBosses(store: SaveStore): readonly Met[] {
  const { achievements, bossesBeaten } = loadProfile(store);
  const stored = storedIn(store);
  const proves = (kind: BossKind): boolean => ACHIEVEMENT_IDS.some((id) => {
    const { goal } = ACHIEVEMENTS[id];
    return 'boss' in goal && goal.boss === kind && achievements[id] !== undefined;
  });
  return BOSS_KINDS.flatMap((kind, place) => {
    const own = stored[kind];
    const strengths = Math.max(
      isRecord(own) ? count(own['strength']) + 1 : 0,
      Math.ceil((bossesBeaten - place) / BOSS_KINDS.length),
      proves(kind) ? 1 : 0,
    );
    return strengths > 0 ? [{ kind, strengths: Math.min(strengths, ROUNDS), build: parseBuild(own) }] : [];
  });
}

/** Call this when a fight begins in a run that counts. Returns false if the browser refused to store it. */
export function noteMeeting(store: SaveStore, { boss: { kind }, bossNumber, bossKinds, upgrades, perks }: Game): boolean {
  const stored = storedIn(store);
  const before = isRecord(stored[kind]) ? stored[kind] : {};
  const strength = Math.max(count(before['strength']), strengthOf(bossNumber, bossKinds));
  // This writes everything that is in the object, also what is not a part of `Profile`.
  const profile = { ...loadProfile(store), [KEY]: { ...stored, [kind]: { ...before, strength, upgrades, perks } } };
  return saveProfile(store, profile);
}
