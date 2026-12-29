import type { SaveStore } from '../sim/save';
import { joypadIsAway, usesTouch } from './touch';

export const TURN_KEY = 'gravelheart.turned';
export const HINT_SECONDS = 4;

/** Says at the first turn on this device which way the drill goes now, and gives null after that. */
export function firstTurnHint(store: SaveStore): string | null {
  try {
    if (store.getItem(TURN_KEY) !== null) return null;
    store.setItem(TURN_KEY, 'yes');
  } catch { /* The browser blocks the storage. Then it comes every time. */ }
  if (!usesTouch()) return 'You are upside down. Down drills into the ceiling, and Up flies away from it.';
  return `You are upside down. ${joypadIsAway() ? 'Press right above the rig and hold' : 'Push up'} to drill into the ceiling.`;
}
