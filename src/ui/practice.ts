import { BOSS_KINDS, ROUNDS, type BossKind } from '../data/bosses';
import { PART_IDS, PARTS } from '../data/parts';
import type { Met, Parts } from '../sim/met';
import type { SaveStore } from '../sim/save';
import { h } from './dom';
import { choiceCard, lockedCard, strengthRow } from './maps';
import type { MenuView } from './menu';
import { SIDE_KEY, STEERING_KEY } from './touch';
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

/** What the player practices, and where that came from. */
export interface Practice extends PracticeChoice {
  /** Whether the parts are those from the last fight with this boss, if the game remembers them. */
  readonly isOwnRig: boolean;
  /** How many bosses the driver has beaten. They brought the moves. */
  readonly wins: number;
  /** Goes back to where the player came from. */
  readonly leave: () => void;
}

/** For the address, which offers every boss at every strength. */
export const everyBoss = (met: readonly Met[]): readonly Met[] =>
  BOSS_KINDS.map((kind) => ({ kind, strengths: ROUNDS, parts: met.find((it) => it.kind === kind)?.parts ?? null }));

export const metAs = (met: readonly Met[], map: BossKind | null): Met | undefined => met.find(({ kind }) => kind === map);

/** How many strengths the player can choose, on this map or before there is one. */
const openOn = (met: readonly Met[], map: BossKind | null): number => metAs(met, map)?.strengths ?? Math.max(0, ...met.map(({ strengths }) => strengths));

/** Where only one thing is open, it is chosen already. A strength that the driver has not met on this map is open again. */
export function settled(met: readonly Met[], { map, strength }: PracticeChoice): PracticeChoice {
  const on = metAs(met, map)?.kind ?? (met.length === 1 ? met[0]?.kind : null) ?? null;
  const open = openOn(met, on);
  return { map: on, strength: strength !== null && strength < open ? strength : open === 1 ? 0 : null };
}

const tiersOf = (parts: Parts): string => PART_IDS.map((id) => `${PARTS[id].label.toLowerCase()} ${parts[id] + 1}`).join(', ');

export interface PracticeHooks {
  readonly practice: Practice;
  /** The bosses to choose from. */
  readonly met: readonly Met[];
  /** What came of the last try. */
  readonly note: string | undefined;
  readonly choose: (next: Practice) => void;
  /** Runs on Escape. */
  readonly onClose: (() => void) | undefined;
  readonly start: () => void;
  readonly controls: () => void;
  /** The button to write to the people who make the game. */
  readonly feedback: HTMLElement;
  readonly leaveText: string;
}

/** The maps, then the strengths, then the start. It only comes when the player has chosen both, and its place is free until then. */
export function practiceView({ practice, met, note, choose, start, controls, feedback, onClose, leaveText }: PracticeHooks): MenuView {
  const { map, strength, isOwnRig, leave } = practice;
  const open = openOn(met, map);
  const parts = metAs(met, map)?.parts ?? null;
  const items = map === 'choir' ? 'jerrycans, weld foam, charges, and tuning forks' : 'jerrycans, weld foam, and charges';
  const missing = [map === null ? 'a map' : '', strength === null ? 'a strength' : ''].filter(Boolean).join(' and ');
  return {
    title: 'Practice', className: 'maps practice', onClose,
    body: [
      note ? h('p', {}, note) : null,
      h('div', { class: 'map-list' }, ...BOSS_KINDS.map((kind) => (metAs(met, kind)
        ? choiceCard(kind, kind === map, () => choose({ ...practice, map: kind }))
        : lockedCard(kind, h('span', { class: 'dim' }, 'Boss not met yet'))))),
      h('p', { class: 'row-name' }, 'Strength'),
      strengthRow('strength', strength, open, map === null ? '' : `To practice against strength ${open + 1}, meet it in a run.`, (next) => choose({ ...practice, strength: next })),
      h('div', { class: 'start-place' }, missing === ''
        ? h('button', { class: 'wide primary', key: 'start', onClick: start }, note ? 'Try again' : 'Start')
        : h('p', {}, `Choose ${missing} to start.`)),
      parts
        ? h('button', { class: 'wide choice', key: 'rig', onClick: () => choose({ ...practice, isOwnRig: !isOwnRig }) }, h('span', {}, 'Parts'), h('span', { class: 'price' }, isOwnRig ? 'As in your last fight' : 'All of tier 5'))
        : null,
      h('p', { class: 'dim' }, [
        'Nothing counts here, and your save stays as it is.',
        map === null ? '' : `You get ${items}. ${parts && isOwnRig ? `The tiers of your parts: ${tiersOf(parts)}.` : 'Every part of your rig has tier 5.'} Your permanent upgrades count too.`,
        met.length < BOSS_KINDS.length ? 'Once you have met the boss of a map in a run, you can choose that map here.' : '',
      ].filter(Boolean).join(' ')),
      h('div', { class: 'side-by-side' },
        h('button', { class: 'wide', key: 'controls', onClick: controls }, 'Controls'), feedback, h('button', { class: 'wide', key: 'leave', onClick: leave }, leaveText)),
    ],
  };
}
