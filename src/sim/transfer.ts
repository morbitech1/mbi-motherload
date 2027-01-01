import { BOSS_KINDS } from '../data/bosses';
import { PERK_IDS, PERKS } from '../data/perks';
import { base64ToBytes, bytesToBase64 } from '../util';
import { augmentPrice, cashIn, dropEndedSave, loadProfile, PROFILE_KEY, readStored, UNREADABLE_KEY } from './profile';
import { isRecord, loadGame, SAVE_KEY, saveGame, takeSave, type SaveStore } from './save';
import { seal, unseal, type SealFault } from './seal';
import { keptEchoes, type Game } from './state';
import { WIN_KEY } from './win';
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
  | 'notStored'
  /** The browser took a part of the save, then refused the rest and also what was there before. */
  | 'halfStored';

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

/** Whether a save has nothing worth taking along. A store can still hold something then, which nobody can read. */
export const isEmpty = ({ run, profile }: Save): boolean => run === null && profile === null;

/** Lets everything that reads the browser's storage read a save instead. */
export function storeOf({ run, profile, win }: Save): SaveStore {
  const texts = new Map([[SAVE_KEY, run], [PROFILE_KEY, profile], [WIN_KEY, win]]);
  return { getItem: (key) => texts.get(key) ?? null, setItem: () => {}, removeItem: () => {} };
}

/** Knows everything that is stored. What anybody writes to it stays in memory. */
export function copyOf(store: SaveStore): SaveStore {
  const texts = new Map<string, string | null>();
  return {
    getItem: (key) => texts.get(key) ?? (texts.has(key) ? null : store.getItem(key)),
    setItem: (key, text) => { texts.set(key, text); },
    removeItem: (key) => { texts.set(key, null); },
  };
}

/**
 * A copy of a store as it would be if the browser had stored this run, or its end. It has the run on top of everything
 * that is stored, and also knows how far another run was that this one replaces.
 */
export function withRun(store: SaveStore, g: Game): SaveStore {
  const copy = copyOf(store);
  leaveRun(copy);
  if (!saveGame(copy, g)) cashIn(copy, g);
  return copy;
}

/** Takes what is stored. A part that nobody can read stays behind, or it would keep the rest from opening elsewhere. */
export function collectSave(store: SaveStore, isTest: boolean): Save {
  dropEndedSave(store);
  return {
    isTest,
    note: (isTest && store.getItem(NOTE_KEY)) || '',
    run: runIn(store) && store.getItem(SAVE_KEY),
    profile: readStored(store) && store.getItem(PROFILE_KEY),
    win: store.getItem(WIN_KEY),
  };
}

/**
 * A run as the browser has stored it last, with what the driver had then, as a test save. Null if it is not in the store.
 * Call this before the end of a run erases it.
 */
export function lastStored(store: SaveStore, { seed }: Pick<Game, 'seed'>): Save | null {
  const save = collectSave(copyOf(store), true);
  return runIn(storeOf(save))?.seed === seed ? save : null;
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
  if (unsealed.kind !== 'open') return { kind: 'refused', reason: unsealed.fault };
  try {
    return parseSave(unsealed.content);
  } catch {
    // A signed test save can still hold a run that is no JSON.
    return { kind: 'refused', reason: 'damaged' };
  }
}

function readLeft(store: SaveStore): Record<string, unknown> {
  try {
    const left: unknown = JSON.parse(store.getItem(LEFT_KEY) ?? 'null');
    return isRecord(left) ? left : {};
  } catch {
    return {};
  }
}

function runIn(store: SaveStore): Game | null {
  const result = loadGame(store);
  return result.kind === 'loaded' ? result.game : null;
}

/** How far this device has been in each run that did not end on it, with the one that is on it now. */
function farthest(store: SaveStore): Record<string, unknown> {
  const here = runIn(store);
  return { ...readLeft(store), ...(here && { [here.seed]: here.playTime }) };
}

/**
 * Call this before a new game takes the place of a run. An older copy of that run would take it back in time.
 * Returns false if the browser refused it. The new game matters more.
 */
export function leaveRun(store: SaveStore): boolean {
  try {
    store.setItem(LEFT_KEY, JSON.stringify(farthest(store)));
    return true;
  } catch {
    return false;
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
      return Number(farthest(store)[seed]) > playTime ? 'older' : null;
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

export interface Loss {
  /** The run here, unless it goes on in the save. */
  readonly run: Game | null;
  /** Echoes to spend. */
  readonly echoes: number;
  readonly levels: number;
  readonly achievements: number;
  /** The ones that echoes have opened. */
  readonly augments: number;
  /** They bring augments, maps, and strengths. */
  readonly wins: number;
  /** Of the run here. */
  readonly runEchoes: number;
}

/** What a driver has here and would not have with a save. Echoes that bought an upgrade or opened an augment there are not lost, nor are those that a run paid out. */
export function lossFrom(store: SaveStore, save: Save): Loss {
  const [here, there] = [loadProfile(store), loadProfile(storeOf(save))];
  const [run, other] = [runIn(store), runIn(storeOf(save))];
  const forPerks = PERK_IDS.flatMap((id) => PERKS[id].levels.slice(here.perks[id], there.perks[id])).reduce((sum, { price }) => sum + price, 0);
  const spent = there.boughtAugments.reduce((sum, id) => sum + (augmentPrice(here, id) ?? 0), forPerks);
  const gain = there.echoes + spent - here.echoes;
  const goesOn = run && other?.seed === run.seed;
  const kept = goesOn ? keptEchoes(other) : run && there.endedSeeds.includes(run.seed) ? Math.max(0, gain) : 0;
  return {
    run: goesOn ? null : run,
    echoes: Math.max(0, -gain),
    levels: PERK_IDS.reduce((sum, id) => sum + Math.max(0, here.perks[id] - there.perks[id]), 0),
    achievements: Object.keys(here.achievements).filter((id) => !(id in there.achievements)).length,
    augments: here.boughtAugments.filter((id) => !there.boughtAugments.includes(id)).length,
    wins: BOSS_KINDS.reduce((sum, kind) => {
      const [mine, other] = [here.bosses[kind], there.bosses[kind]];
      return sum + Math.max(0, mine.wins - other.wins, mine.strengths - other.strengths);
    }, 0),
    runEchoes: run ? Math.max(0, keptEchoes(run) - kept) : 0,
  };
}

type Texts = readonly (readonly [key: string, text: string | null])[];

function put(store: SaveStore, key: string, text: string | null): void {
  if (text === null) store.removeItem(key);
  else store.setItem(key, text);
}

/** Writes these in turn. If the browser refuses one, it takes the same steps back, so a full store has room for each. */
function write(store: SaveStore, texts: Texts): 'notStored' | 'halfStored' | null {
  const before: [key: string, text: string | null][] = [];
  try {
    for (const [key, text] of texts) {
      const old = store.getItem(key);
      put(store, key, text);
      before.unshift([key, old]);
    }
    return null;
  } catch {
    let isBack = true;
    for (const [key, text] of before) {
      try {
        put(store, key, text);
      } catch {
        isBack = false;
      }
    }
    return isBack ? 'notStored' : 'halfStored';
  }
}

/** Writes all of these or none. What goes away goes last, because the browser may refuse all the rest. */
function writeAll(store: SaveStore, texts: Texts): 'notStored' | 'halfStored' | null {
  const gone = texts.filter(([, text]) => text === null);
  const kept = texts.filter(([, text]) => text !== null);
  const problem = write(store, [...kept, ...gone]);
  if (problem !== 'notStored') return problem;
  // A store that is only full needs the room of what goes away. An empty text is a write too, so one that refuses everything loses nothing.
  return write(store, [...gone.map(([key]) => [key, ''] as const), ...kept, ...gone]);
}

/**
 * Puts a save in the place of everything in a store, and keeps a copy of what nobody can read. A test save starts
 * over each time. Other tabs that have the same store open can no longer save after that. `here` also knows the run
 * on the screen, which the browser may have refused to store. Returns why it did not. Nothing has changed then,
 * except after 'halfStored'.
 */
export function placeSave(store: SaveStore, save: Save, page: string, here = store): Refusal | null {
  const reason = refusalFor(here, save);
  if (reason) return reason;
  const problem = writeAll(store, [
    ...unreadableIn(store).map((part) => [COPIES[part][1], store.getItem(COPIES[part][0])] as const),
    [SAVE_KEY, save.run],
    [PROFILE_KEY, save.isTest ? save.profile : withEndedSeeds(here, save)],
    [WIN_KEY, save.win],
    [NOTE_KEY, save.note || null],
    [LEFT_KEY, JSON.stringify(farthest(here))],
  ]);
  if (!problem) takeSave(store, page);
  return problem;
}

export const noteOf = (store: SaveStore): string => store.getItem(NOTE_KEY) ?? '';
