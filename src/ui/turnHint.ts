import { FLIP } from '../config';
import type { SaveStore } from '../sim/save';
import { UNDERSTUDY } from '../sim/understudy';
import { joypadIsAway, usesTouch } from './touch';

export const TURN_KEY = 'gravelheart.turned';
/** Under glass, the same keys do something else, and the move is ready again sooner. */
const GLASS_KEYS = { up: 'gravelheart.turned.glass', down: 'gravelheart.turned.wait' } as const;
export const TURN_KEYS = [TURN_KEY, GLASS_KEYS.up, GLASS_KEYS.down] as const;
/** It is gone before the last second of a turn, because Up only brakes then. */
export const HINT_SECONDS = FLIP.seconds - FLIP.warn - 0.2;
/** Nobody has to see it more often than this, even if something else always gets in its way. */
const MOST_TIMES = 3;

/** `key` is where this device remembers that the player had the time to read it. */
export interface TurnHint { readonly key: (typeof TURN_KEYS)[number]; readonly text: string }

/** At how many turns the hint was on the screen. Anything else that is in there says that it was read, and is no number. */
function timesSeen(store: SaveStore, key: string): number {
  try { return Number(store.getItem(key) ?? 0); } catch { return 0; } // The browser blocks the storage. Then it comes every time.
}
const note = (store: SaveStore, key: string, value: string): void => { try { store.setItem(key, value); } catch { /* Then it comes again. */ } };

/** What is new to a player after this turn: which way the drill or a slam goes now, or how soon the next turn is ready. */
function news(isUpsideDown: boolean, isGlass: boolean): TurnHint | null {
  if (!isUpsideDown) return isGlass ? { key: GLASS_KEYS.down, text: `In this fight, you can turn over again after at most ${UNDERSTUDY.flipWait} seconds.` } : null;
  const how = usesTouch()
    ? `${joypadIsAway() ? 'Press right above the rig and hold' : 'Push up'} to ${isGlass ? 'slam toward' : 'drill into'} the ceiling.`
    : `Down ${isGlass ? 'slams toward' : 'drills into'} the ceiling. To fly away from it, press Up.`;
  return { key: isGlass ? GLASS_KEYS.up : TURN_KEY, text: `You are upside down. ${how}` };
}

/** Tells what a turn changes, at the first turns on this device. Gives null once the player had the time to read it. */
export function turnHint(store: SaveStore, isUpsideDown: boolean, isGlass: boolean): TurnHint | null {
  const hint = news(isUpsideDown, isGlass);
  return hint && timesSeen(store, hint.key) < MOST_TIMES ? hint : null;
}

/** It was there for its whole time, with nothing over it. */
export const turnHintWasRead = (store: SaveStore, { key }: TurnHint): void => note(store, key, 'yes');

/** It was there, but the turn was over too soon. */
export const turnHintWasSeen = (store: SaveStore, { key }: TurnHint): void => note(store, key, String(timesSeen(store, key) + 1));
