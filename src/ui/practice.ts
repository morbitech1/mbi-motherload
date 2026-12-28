import { BOSS_KINDS } from '../data/bosses';
import type { SaveStore } from '../sim/save';
import { SIDE_KEY, STEERING_KEY } from './touch';
import { ZOOM_KEY } from './zoom';

/** The number of the boss that the address asks to practice against, as in `?practice=choir`. Null is the real game. */
export function practiceBoss(search: string): number | null {
  const name = new URLSearchParams(search).get('practice');
  const number = BOSS_KINDS.findIndex((kind) => kind === name);
  return number < 0 ? null : number;
}

/** What a device remembers about how the player likes to steer and see the game. */
export const SETTINGS: readonly string[] = [ZOOM_KEY, SIDE_KEY, STEERING_KEY];

/** Keeps everything in memory, and only knows how the player likes to steer and see the game. So practice changes nothing that is stored. */
export function practiceStore(real: SaveStore): SaveStore {
  const data = new Map<string, string>();
  for (const key of SETTINGS) {
    const value = readSetting(real, key);
    if (value !== null) data.set(key, value);
  }
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

function readSetting(real: SaveStore, key: string): string | null {
  try {
    return real.getItem(key);
  } catch {
    return null; // The browser does not let this page read what is stored.
  }
}
