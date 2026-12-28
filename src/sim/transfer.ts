import { base64ToBytes, bytesToBase64 } from '../util';
import { dropEndedSave, loadProfile, PROFILE_KEY, readStored, UNREADABLE_KEY } from './profile';
import { isRecord, loadGame, SAVE_KEY, serialize, takeSave, type SaveStore } from './save';
import { seal, unseal, type SealFault } from './seal';
import type { Game } from './state';
import { loadWin, WIN_KEY } from './win';
import { generateWorld } from './world';

/** What a tester should know about a test save. */
const NOTE_KEY = 'gravelheart.note';
/** How far each run was, in seconds, when it made room for another one on this device. */
const LEFT_KEY = 'gravelheart.left';

/** Everything a driver owns, as the texts that the browser stores. Null is for a part that is not there. */
export interface Save {
  /** Made for a test. It never gets near the driver's own game. */
  readonly isTest: boolean;
  readonly note: string;
  readonly run: string | null;
  readonly profile: string | null;
  readonly win: string | null;
}

export type Refusal =
  | SealFault
  /** The seed of a test save gives another world in this version of the game. */
  | 'otherWorld'
  | 'unreadable'
  | 'ended'
  | 'older'
  | 'notStored';

export type ReadResult =
  | { readonly kind: 'read'; readonly save: Save }
  | { readonly kind: 'refused'; readonly reason: Refusal };

/** The parts of a store that this version can find, but not read. A newer one may have written them. */
export type Unreadable = 'run' | 'profile';
const COPIES: Readonly<Record<Unreadable, readonly [from: string, to: string]>> = {
  run: [SAVE_KEY, `${SAVE_KEY}.unreadable`],
  profile: [PROFILE_KEY, UNREADABLE_KEY],
};

export function unreadableIn(store: SaveStore): readonly Unreadable[] {
  const parts: Unreadable[] = [];
  if (loadGame(store).kind === 'broken') parts.push('run');
  if (store.getItem(PROFILE_KEY) !== null && !readStored(store)) parts.push('profile');
  return parts;
}

/** Everything that a save would replace, as one text, or null if there is nothing. It changes when another tab writes. */
export function storedIn(store: SaveStore): string | null {
  const texts = [SAVE_KEY, PROFILE_KEY, WIN_KEY].map((key) => store.getItem(key));
  return texts.every((text) => text === null) ? null : JSON.stringify(texts);
}

/** Whether a save has nothing in it. A store can still hold something then, which nobody can read. */
export const isEmpty = ({ run, profile, win }: Save): boolean => run === null && profile === null && win === null;

/** Lets everything that reads the browser's storage read a save instead. */
export function storeOf({ run, profile, win }: Save): SaveStore {
  const texts = new Map([[SAVE_KEY, run], [PROFILE_KEY, profile], [WIN_KEY, win]]);
  return { getItem: (key) => texts.get(key) ?? null, setItem: () => {}, removeItem: () => {} };
}

/** Takes what is stored. A part that nobody can read stays behind, or it would keep the rest from opening elsewhere. */
export function collectSave(store: SaveStore, isTest: boolean, playing?: Game): Save {
  dropEndedSave(store);
  return {
    isTest,
    note: (isTest && store.getItem(NOTE_KEY)) || '',
    // The browser may have refused to store the run that is on the screen.
    run: playing ? serialize(playing) : loadGame(store).kind === 'loaded' ? store.getItem(SAVE_KEY) : null,
    profile: readStored(store) && store.getItem(PROFILE_KEY),
    win: loadWin(store) && store.getItem(WIN_KEY),
  };
}

/**
 * Puts what differs from the world of the seed in the place of the world, or the world back in the place of
 * that. It makes a code for a link about ten times shorter. But it needs the same world from the same seed, and
 * a later version may give another one, so it is only for test saves. `check` tells the worlds apart.
 */
function swapWorld(run: string): { readonly run: string; readonly check: number } | null {
  const data: unknown = JSON.parse(run);
  if (!isRecord(data) || typeof data['seed'] !== 'number' || typeof data['world'] !== 'string') return null;
  const { cells } = generateWorld(data['seed']);
  const swapped = base64ToBytes(data['world']).map((cell, i) => cell ^ (cells[i] ?? 0));
  return {
    run: JSON.stringify({ ...data, world: bytesToBase64(swapped) }),
    check: cells.reduce((sum, cell) => (Math.imul(sum, 31) + cell) | 0, 0),
  };
}

export function sealSave(save: Save): Promise<string> {
  const swapped = save.isTest && save.run !== null ? swapWorld(save.run) : null;
  return seal({ ...save, ...swapped });
}

function parseSave(content: unknown): ReadResult {
  if (!isRecord(content) || typeof content['isTest'] !== 'boolean') return { kind: 'refused', reason: 'damaged' };
  const text = (key: string): string | null => (typeof content[key] === 'string' ? content[key] : null);
  const save: Save = { isTest: content['isTest'], note: text('note') ?? '', run: text('run'), profile: text('profile'), win: text('win') };
  if (!save.isTest || save.run === null) return { kind: 'read', save };
  const swapped = swapWorld(save.run);
  if (!swapped || swapped.check !== content['check']) return { kind: 'refused', reason: 'otherWorld' };
  return { kind: 'read', save: { ...save, run: swapped.run } };
}

export async function readSave(text: string): Promise<ReadResult> {
  const unsealed = await unseal(text);
  return unsealed.kind === 'open' ? parseSave(unsealed.content) : { kind: 'refused', reason: unsealed.fault };
}

function readLeft(store: SaveStore): Record<string, unknown> {
  try {
    const left: unknown = JSON.parse(store.getItem(LEFT_KEY) ?? 'null');
    return isRecord(left) ? left : {};
  } catch {
    return {};
  }
}

/** How far this device has been in each run that did not end on it, with the one that is on it now. */
function farthest(store: SaveStore): Record<string, unknown> {
  const here = loadGame(store);
  return { ...readLeft(store), ...(here.kind === 'loaded' && { [here.game.seed]: here.game.playTime }) };
}

/** Call this before a new game takes the place of a run. An older copy of that run would take it back in time. */
export function leaveRun(store: SaveStore): void {
  try {
    store.setItem(LEFT_KEY, JSON.stringify(farthest(store)));
  } catch {
    // The new game matters more.
  }
}

/** Why a save cannot come into a store, or null if it can. A run goes on later on any device, but it never starts again. */
export function refusalFor(store: SaveStore, save: Save): Refusal | null {
  const result = loadGame(storeOf(save));
  switch (result.kind) {
    case 'none': return null;
    case 'broken': return 'unreadable';
    case 'loaded': {
      if (save.isTest) return null;
      const { seed, playTime } = result.game;
      if (loadProfile(store).endedSeeds.includes(seed)) return 'ended';
      return Number(farthest(store)[seed] ?? 0) > playTime ? 'older' : null;
    }
    default: {
      const _exhaustive: never = result;
      return _exhaustive;
    }
  }
}

/** The profile of a save, with the runs that ended on this device too. So no save brings one of them back later. */
function withEndedSeeds(store: SaveStore, save: Save): string | null {
  const seeds = new Set([storeOf(save), store].flatMap((from) => loadProfile(from).endedSeeds));
  return seeds.size === 0 ? save.profile : JSON.stringify({ ...readStored(storeOf(save)), endedSeeds: [...seeds] });
}

/** Writes all of these or none. */
function writeAll(store: SaveStore, texts: readonly (readonly [key: string, text: string | null])[]): boolean {
  const before: [key: string, text: string | null][] = [];
  try {
    for (const [key, text] of texts) {
      const old = store.getItem(key);
      if (text === null) store.removeItem(key);
      else store.setItem(key, text);
      before.push([key, old]);
    }
    return true;
  } catch {
    // The new texts go first, so the old ones have the room that they had.
    for (const [key] of before) store.removeItem(key);
    for (const [key, text] of before) if (text !== null) store.setItem(key, text);
    return false;
  }
}

/**
 * Puts a save in the place of everything in a store, and keeps a copy of what nobody can read. A test save starts
 * over each time. Other tabs that have the same store open can no longer save after that. Returns why it did not, and nothing has changed then.
 */
export function placeSave(store: SaveStore, save: Save, page: string): Refusal | null {
  const reason = refusalFor(store, save);
  if (reason) return reason;
  const isStored = writeAll(store, [
    ...unreadableIn(store).map((part) => [COPIES[part][1], store.getItem(COPIES[part][0])] as const),
    [SAVE_KEY, save.run],
    [PROFILE_KEY, save.isTest ? save.profile : withEndedSeeds(store, save)],
    [WIN_KEY, save.win],
    [NOTE_KEY, save.note || null],
    [LEFT_KEY, save.isTest ? null : JSON.stringify(farthest(store))],
  ]);
  if (!isStored) return 'notStored';
  takeSave(store, page);
  return null;
}

export const noteOf = (store: SaveStore): string => store.getItem(NOTE_KEY) ?? '';
