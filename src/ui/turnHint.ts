import { FLIP } from '../config';
import type { SaveStore } from '../sim/save';
import { joypadIsAway, usesTouch } from './touch';

export const TURN_KEY = 'gravelheart.turned';
/** It is gone before the last second of a turn, because Up only brakes then. */
export const HINT_SECONDS = FLIP.seconds - FLIP.warn - 0.2;
/** Nobody has to see it more often than this, even if something else always gets in its way. */
const MOST_TIMES = 3;

/** Says which way the drill goes now, at the first turns on this device. Gives null once the player had the time to read it. */
export function turnHint(store: SaveStore): string | null {
  try {
    const before = store.getItem(TURN_KEY);
    const times = Number(before ?? 0);
    // Anything else that is in there says that it was read.
    if (!(times < MOST_TIMES)) return null;
    store.setItem(TURN_KEY, String(times + 1));
  } catch { /* The browser blocks the storage. Then it comes every time. */ }
  if (!usesTouch()) return 'You are upside down. Down drills into the ceiling. To fly away from it, press Up.';
  return `You are upside down. ${joypadIsAway() ? 'Press right above the rig and hold' : 'Push up'} to drill into the ceiling.`;
}

/** It was there for its whole time, with nothing over it. */
export function turnHintWasRead(store: SaveStore): void {
  try { store.setItem(TURN_KEY, 'yes'); } catch { /* Then it comes again. */ }
}
