import type { SaveStore } from '../sim/save';
import { SETTINGS } from './practice';

/** Comes before every key of the test slot, so a test save lies next to the driver's own game and never on it. */
const PREFIX = 'test.';
const LINK = '#save=';
/** Some apps write the = of a link as %3D. */
const LINKED = /^#save(?:=|%3[Dd])/;
/**
 * The most characters that a link with a save may have. On Windows, a program hands a link to the browser on a command
 * line, which takes 32,767, and Chrome shows no address over 32,768. No save that the game makes today gets this far.
 */
export const LONGEST_LINK = 32_000;

export const isTestPage = (search: string): boolean => new URLSearchParams(search).has('test');

/** The place for test saves. It reads how the player likes to steer and see the game, and writes nothing outside the slot. */
export function testStore(real: SaveStore): SaveStore {
  return {
    getItem: (key) => real.getItem(PREFIX + key) ?? (SETTINGS.includes(key) ? real.getItem(key) : null),
    setItem: (key, value) => real.setItem(PREFIX + key, value),
    removeItem: (key) => real.removeItem(PREFIX + key),
  };
}

/** Where a page keeps its game: the driver's own, or the one with test saves. */
export const slotFor = (isTest: boolean): SaveStore => (isTest ? testStore(window.localStorage) : window.localStorage);

export const pageAddress = (isTest: boolean): string => window.location.pathname + (isTest ? '?test' : '');
export const openPage = (isTest: boolean): void => window.location.assign(pageAddress(isTest));

/** A link to this page that opens a save. A browser asks a server only for what comes before the #, so none gets the save. */
export const linkTo = (code: string): string => window.location.origin + window.location.pathname + LINK + code;

export const hasLinkedSave = (): boolean => LINKED.test(window.location.hash);

/** The end of the address if it holds a save, or null. It goes out of the address, so a reload does not ask for it again. */
export function takeLinkedSave(): string | null {
  if (!hasLinkedSave()) return null;
  const { hash, pathname, search } = window.location;
  window.history.replaceState(null, '', pathname + search);
  return hash;
}
