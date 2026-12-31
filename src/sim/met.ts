import { ACHIEVEMENT_IDS, ACHIEVEMENTS } from '../data/achievements';
import { BOSS_KINDS, ROUNDS, strengthOf, type BossKind } from '../data/bosses';
import { PART_IDS, PARTS } from '../data/parts';
import { loadProfile, readStored, saveProfile } from './profile';
import { count, isRecord, parseFitted, type SaveStore } from './save';
import type { Augments } from './augments/level';
import type { Game } from './state';

/** Lies in the profile, so it goes along with an export. Older versions keep it there, because they keep all that they do not know. */
const KEY = 'met';

/** The tier of each part of a rig, counted from 0. */
export type Parts = Readonly<Game['upgrades']>;

/** What a rig goes into a fight with. */
export interface Loadout extends Pick<Augments, 'fitted' | 'brought'> {
  readonly parts: Parts;
}

/** A boss that has fought the driver in a run, whatever came of it. */
export interface Met {
  readonly kind: BossKind;
  /** How many of its strengths the driver has met, from the first one on. */
  readonly strengths: number;
  /** The rig in the last fight, or null if that was before the game remembered it. */
  readonly rig: Loadout | null;
}

function storedIn(store: SaveStore): Record<string, unknown> {
  const met = readStored(store)?.[KEY];
  return isRecord(met) ? met : {};
}

/** A run from before the augments had none, and an older version stores none. */
function parseRig(v: unknown): Loadout | null {
  if (!isRecord(v) || !isRecord(v['upgrades'])) return null;
  const parts = { drill: 0, hull: 0, engine: 0, tank: 0, cooling: 0, bay: 0, lamp: 0 };
  for (const id of PART_IDS) parts[id] = count(v['upgrades'][id], PARTS[id].tiers.length - 1);
  return { parts, ...parseFitted(isRecord(v['augments']) ? v['augments'] : {}) };
}

/** In the order of the bosses. Wins and achievements prove a fight too, because they can be older than this list. */
export function metBosses(store: SaveStore): readonly Met[] {
  const { achievements, bosses } = loadProfile(store);
  const stored = storedIn(store);
  const proves = (kind: BossKind): boolean => ACHIEVEMENT_IDS.some((id) => {
    const { goal } = ACHIEVEMENTS[id];
    return 'boss' in goal && goal.boss === kind && achievements[id] !== undefined;
  });
  return BOSS_KINDS.flatMap((kind) => {
    const own = stored[kind];
    const strengths = Math.max(
      isRecord(own) ? count(own['strength']) + 1 : 0,
      bosses[kind].strengths,
      proves(kind) ? 1 : 0,
    );
    return strengths > 0 ? [{ kind, strengths: Math.min(strengths, ROUNDS), rig: parseRig(own) }] : [];
  });
}

/** Call this when a fight begins in a run that counts. Returns false if the browser refused to store it. */
export function noteMeeting(store: SaveStore, { boss: { kind }, bossNumber, bossKinds, upgrades, augments }: Game): boolean {
  const stored = storedIn(store);
  const before = isRecord(stored[kind]) ? stored[kind] : {};
  const strength = Math.max(count(before['strength']), strengthOf(bossNumber, bossKinds));
  const onRig = augments && { fitted: augments.fitted, brought: augments.brought };
  // This writes everything that is in the object, also what is not a part of `Profile`.
  const profile = { ...loadProfile(store), [KEY]: { ...stored, [kind]: { ...before, strength, upgrades, augments: onRig } } };
  return saveProfile(store, profile);
}
