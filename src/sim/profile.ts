import { NO_PERKS, PERK_IDS, PERKS, type PerkId } from '../data/perks';
import { eraseSave, isRecord, loadGame, type SaveStore } from './save';
import type { Game } from './state';

const KEY = 'gravelheart.profile';

/** What a driver keeps between runs. */
export interface Profile {
  readonly echoes: number;
  readonly perks: Readonly<Record<PerkId, number>>;
  readonly runsEnded: number;
  /** Seeds of the runs that were cashed in. A save with one of these no longer opens. */
  readonly endedSeeds: readonly number[];
}

const EMPTY: Profile = { echoes: 0, perks: NO_PERKS, runsEnded: 0, endedSeeds: [] };

const count = (v: unknown, most = Number.MAX_SAFE_INTEGER): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(most, Math.max(0, Math.floor(v))) : 0;

/** A damaged value counts as 0, so the rest of the profile survives. */
export function loadProfile(store: SaveStore): Profile {
  let data: unknown;
  try {
    data = JSON.parse(store.getItem(KEY) ?? 'null');
  } catch {
    return EMPTY;
  }
  if (!isRecord(data)) return EMPTY;
  const levels = isRecord(data['perks']) ? data['perks'] : {};
  const perks = { ...NO_PERKS };
  for (const id of PERK_IDS) perks[id] = count(levels[id], PERKS[id].levels.length);
  return {
    echoes: count(data['echoes']),
    perks,
    runsEnded: count(data['runsEnded']),
    endedSeeds: Array.isArray(data['endedSeeds']) ? data['endedSeeds'].filter((seed) => typeof seed === 'number') : [],
  };
}

function saveProfile(store: SaveStore, profile: Profile): boolean {
  try {
    store.setItem(KEY, JSON.stringify(profile));
    return true;
  } catch {
    return false;
  }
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
 * Ends a run for good and keeps its echoes. The profile is written first and names the run, so the
 * echoes count once and the save stays closed even if the page goes away before the save is erased.
 * Another tab may have put a different run in the save. That one stays.
 * Returns false if the browser refused to store the echoes. The save is still there then.
 */
export function cashIn(store: SaveStore, g: Game): boolean {
  const profile = loadProfile(store);
  const kept = hasEnded(store, g) || saveProfile(store, {
    ...profile,
    echoes: profile.echoes + g.echoes,
    runsEnded: profile.runsEnded + 1,
    endedSeeds: [...profile.endedSeeds, g.seed],
  });
  if (kept && savedSeed(store) === g.seed) eraseSave(store);
  return kept;
}
