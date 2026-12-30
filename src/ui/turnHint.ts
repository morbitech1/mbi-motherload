import { FLIP } from '../config';
import type { SaveStore } from '../sim/save';
import { joypadIsAway, usesTouch } from './touch';

export const TURN_KEY = 'gravelheart.turned';
/** It is gone before the last second of a turn, because Up only brakes then. */
export const HINT_SECONDS = FLIP.seconds - FLIP.warn - 0.2;
/** Nobody has to see it more often than this, even if something else always gets in its way. */
const MOST_TIMES = 3;

/** At how many turns the hint was on the screen. Anything else that is in there says that it was read, and is no number. */
function timesSeen(store: SaveStore): number {
  try { return Number(store.getItem(TURN_KEY) ?? 0); } catch { return 0; } // The browser blocks the storage. Then it comes every time.
}
const note = (store: SaveStore, value: string): void => { try { store.setItem(TURN_KEY, value); } catch { /* Then it comes again. */ } };

/** Says which way the drill goes now, at the first turns on this device. Gives null once the player had the time to read it. */
export function turnHint(store: SaveStore): string | null {
  if (!(timesSeen(store) < MOST_TIMES)) return null;
  if (!usesTouch()) return 'You are upside down. Down drills into the ceiling. To fly away from it, press Up.';
  return `You are upside down. ${joypadIsAway() ? 'Press right above the rig and hold' : 'Push up'} to drill into the ceiling.`;
}

/** It was there for its whole time, with nothing over it. */
export const turnHintWasRead = (store: SaveStore): void => note(store, 'yes');

/** It was there, but the turn was over too soon. */
export const turnHintWasSeen = (store: SaveStore): void => note(store, String(timesSeen(store) + 1));
