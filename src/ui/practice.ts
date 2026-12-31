import { BOSS_KINDS, ROUNDS, type BossKind } from '../data/bosses';
import type { Loadout, Met } from '../sim/met';
import { isSameRig, TIER_FIVE } from '../sim/practice';
import type { SaveStore } from '../sim/save';
import { h, roomyText, withTip, type Waiting } from './dom';
import { aboutStrength, choiceCard, lockedCard, strengthRow } from './maps';
import type { MenuView } from './menu';
import { aboutRig, rigName } from './practiceRig';
import { SIDE_KEY, STEERING_KEY, usesTouch } from './touch';
import { TURN_KEYS } from './turnHint';
import { ZOOM_KEY } from './zoom';

/** The boss that the address asks to practice against, as in `?practice=choir`. Null is the real game. */
export function practiceBoss(search: string): BossKind | null {
  const name = new URLSearchParams(search).get('practice');
  return BOSS_KINDS.find((kind) => kind === name) ?? null;
}

/** What a device remembers about how the player likes to steer and see the game, and which hints about gravity it has seen. */
export const SETTINGS: readonly string[] = [ZOOM_KEY, SIDE_KEY, STEERING_KEY, ...TURN_KEYS];

/** Keeps the run and the driver of a practice in memory, and starts without any. Only how the player likes to steer and see the game goes to the real store. */
export function practiceStore(real: SaveStore): SaveStore {
  const data = new Map<string, string>();
  const isSetting = (key: string): boolean => SETTINGS.includes(key);
  return {
    getItem: (key) => (isSetting(key) ? real.getItem(key) : data.get(key) ?? null),
    setItem: (key, value) => { if (isSetting(key)) real.setItem(key, value); else data.set(key, value); },
    removeItem: (key) => { if (isSetting(key)) real.removeItem(key); else data.delete(key); },
  };
}

/** What the player has chosen so far. Null is still open. Practice starts with both. */
export interface PracticeChoice {
  readonly map: BossKind | null;
  readonly strength: number | null;
}

/** The last try since the player came to this menu, and what came of it. */
export interface LastTry extends PracticeChoice {
  readonly rig: Loadout;
  readonly result: string;
}

/** What the player practices, and where that came from. */
export interface Practice extends PracticeChoice {
  /** The rig that the player has put together. Null is the one from the last fight with the boss of the map, or tier 5 if there is none. */
  readonly rig: Loadout | null;
  /** The strength that the player pressed last. A look at a map without it does not change this. */
  readonly wanted: number | null;
  /** Goes back to where the player came from. */
  readonly leave: () => void;
}


/** For the address, which offers every boss at every strength. */
export const everyBoss = (met: readonly Met[]): readonly Met[] =>
  BOSS_KINDS.map((kind) => ({ kind, strengths: ROUNDS, rig: lastRig(met, kind) }));

const metAs = (met: readonly Met[], map: BossKind | null): Met | undefined => met.find(({ kind }) => kind === map);

/** The rig in the last fight with the boss of this map, or null if the game does not remember one. */
export const lastRig = (met: readonly Met[], map: BossKind | null): Loadout | null => metAs(met, map)?.rig ?? null;

/** The rig that a start now puts into the fight. */
export const rigOf = (met: readonly Met[], { map, rig }: Pick<Practice, 'map' | 'rig'>): Loadout => rig ?? lastRig(met, map) ?? TIER_FIVE;

/** Whether a start now is another try at the same fight. */
export const isAgain = (met: readonly Met[], now: Practice, last: LastTry | undefined): last is LastTry =>
  last !== undefined && last.map === now.map && last.strength === now.strength && isSameRig(last.rig, rigOf(met, now));

/** How many strengths the player can choose, on this map or before there is one. */
const openOn = (met: readonly Met[], map: BossKind | null): number => metAs(met, map)?.strengths ?? Math.max(0, ...met.map(({ strengths }) => strengths));

/** Where only one thing is open, it is chosen already. The wanted strength is open again on a map where the driver has not met it. */
export function settled(met: readonly Met[], practice: Practice): Practice {
  const { map, wanted } = practice;
  const on = metAs(met, map)?.kind ?? (met.length === 1 ? met[0]?.kind : null) ?? null;
  const open = openOn(met, on);
  return { ...practice, map: on, strength: wanted !== null && wanted < open ? wanted : open === 1 ? 0 : null };
}

export interface PracticeHooks {
  readonly practice: Practice;
  /** The bosses to choose from. */
  readonly met: readonly Met[];
  readonly last: LastTry | undefined;
  readonly choose: (change: Partial<Practice>) => void;
  /** Opens the page where the player puts a rig together. */
  readonly chooseRig: () => void;
  /** Runs on Escape. */
  readonly onClose: (() => void) | undefined;
  readonly start: () => void;
  readonly controls: () => void;
  /** The button to write to the people who make the game. */
  readonly feedback: HTMLElement;
  readonly leaveText: string;
}

/** What is still to choose, or null. */
function waitsFor(met: readonly Met[], { map, strength }: PracticeChoice): Waiting | null {
  const missing = [
    ...(map === null ? [{ what: 'a map', key: `map-${met[0]?.kind}` }] : []),
    ...(strength === null ? [{ what: 'a strength', key: 'strength-1' }] : []),
  ];
  if (missing.length === 0) return null;
  return { text: `Choose ${missing.map(({ what }) => what).join(' and ')} to start.`, keys: missing.map(({ key }) => key) };
}

function strengthLine(met: readonly Met[], choice: PracticeChoice): string {
  // A phone shows no tip, so it says the same here.
  const waits = usesTouch() ? waitsFor(met, choice)?.text : null;
  const open = openOn(met, choice.map);
  return aboutStrength(choice.strength, waits ?? (choice.map !== null && open < ROUNDS ? `To practice against strength ${open + 1}, meet it in a run.` : ''));
}

/** What the player gets for a fight on this map. */
const rigLine = (map: BossKind | null, rig: Loadout): string => (map === null ? ''
  : `${aboutRig(map, rig)} You also get ${map === 'choir' ? 'jerrycans, weld foam, charges, and tuning forks' : 'jerrycans, weld foam, and charges'}, and your permanent upgrades count.`);

/**
 * The maps, then the strengths, and the buttons at the bottom. The start is gray until the player has chosen both.
 * Everything that a choice can bring has its place from the beginning, so nothing moves.
 */
export function practiceView({ practice, met, last, choose, chooseRig, start, controls, feedback, onClose, leaveText }: PracticeHooks): MenuView {
  const { map, strength, rig, leave } = practice;
  const maps = met.map(({ kind }) => kind);
  const open = openOn(met, map);
  const waits = waitsFor(met, practice);
  const choices = [null, ...maps].flatMap((on) => [null, ...Array(ROUNDS).keys()].filter((i) => i === null || i < openOn(met, on)).map((i) => ({ map: on, strength: i })));
  return {
    title: 'Practice', className: 'maps practice', onClose, startsAtTop: true,
    // On what is still to choose. The start is always in view, so the text about the last try can be too.
    startsOn: waits?.keys[0] ?? 'start',
    body: [
      last ? h('p', {}, last.result) : null,
      h('div', { class: 'map-list choices' }, ...BOSS_KINDS.map((kind) => (maps.includes(kind)
        ? choiceCard(kind, kind === map, () => choose({ map: kind }))
        : lockedCard(kind, h('span', { class: 'dim' }, 'Boss not met yet'))))),
      h('p', { class: 'row-name' }, 'Strength'),
      strengthRow('strength', strength, open, roomyText(strengthLine(met, practice), choices.map((it) => strengthLine(met, it))), (next) => choose({ wanted: next })),
      h('button', { class: 'wide choice', key: 'rig', onClick: chooseRig },
        h('span', {}, 'Your rig'), h('span', { class: 'price' }, rig === null && lastRig(met, map) ? 'As in your last fight' : rigName(rigOf(met, practice)))),
      h('p', { class: 'dim' }, `Nothing counts here, and your save stays as it is.${met.length < BOSS_KINDS.length ? ' A map opens here once you have met its boss in a run.' : ''}`),
      roomyText(rigLine(map, rigOf(met, practice)), maps.map((kind) => rigLine(kind, rigOf(met, { map: kind, rig })))),
      h('div', { class: 'actions' },
        withTip({ class: waits === null ? 'wide primary' : 'wide', key: 'start', waits, onClick: start }, isAgain(met, practice, last) ? 'Try again' : 'Start'),
        h('button', { class: 'wide', key: 'controls', onClick: controls }, 'Controls'), feedback, h('button', { class: 'wide', key: 'leave', onClick: leave }, leaveText)),
    ],
  };
}
