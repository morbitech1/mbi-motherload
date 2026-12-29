import { BOSS_KINDS, bossKind, bossName, numberOf, ROUNDS, strengthOf, type BossKind } from '../data/bosses';
import { PART_IDS, PARTS } from '../data/parts';
import type { Met, Parts } from '../sim/met';
import type { SaveStore } from '../sim/save';
import { h } from './dom';
import { strengthRow } from './maps';
import type { MenuView } from './menu';
import { SIDE_KEY, STEERING_KEY } from './touch';
import { TURN_KEY } from './turnHint';
import { ZOOM_KEY } from './zoom';

/** The number of the boss that the address asks to practice against, as in `?practice=choir`. Null is the real game. */
export function practiceBoss(search: string): number | null {
  const name = new URLSearchParams(search).get('practice');
  const number = BOSS_KINDS.findIndex((kind) => kind === name);
  return number < 0 ? null : number;
}

/** What a device remembers about how the player likes to steer and see the game, and whether it has seen the hint about the ceiling. */
export const SETTINGS: readonly string[] = [ZOOM_KEY, SIDE_KEY, STEERING_KEY, TURN_KEY];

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

/** What the player practices, and where that came from. */
export interface Practice {
  readonly number: number;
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

export const metAs = (met: readonly Met[], number: number): Met | undefined => met.find(({ kind }) => kind === bossKind(number));

/** The number of this boss at a strength, but at none that the driver has not met. */
export const metNumber = ({ kind, strengths }: Met, strength: number): number => numberOf(kind, Math.min(strength, strengths - 1));

/** The boss to offer first: the one of the map to play next if the driver has met it, or else the last one. At its highest strength so far. */
export function firstToPractice(met: readonly Met[], map: BossKind): number | null {
  const next = met.find(({ kind }) => kind === map) ?? met.at(-1);
  return next ? metNumber(next, next.strengths - 1) : null;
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

export function practiceView({ practice, met, note, choose, start, controls, feedback, onClose, leaveText }: PracticeHooks): MenuView {
  const { number, isOwnRig, leave } = practice;
  const strength = strengthOf(number);
  const boss = metAs(met, number);
  const other = met[(met.findIndex((it) => it === boss) + 1) % met.length];
  const parts = boss?.parts ?? null;
  const items = bossKind(number) === 'choir' ? 'jerrycans, weld foam, charges, and tuning forks' : 'jerrycans, weld foam, and charges';
  const row = (key: string, label: string, value: string, next: Partial<Practice>): HTMLElement =>
    h('button', { class: 'wide choice', key, onClick: () => choose({ ...practice, ...next }) }, h('span', {}, label), h('span', { class: 'price' }, value));
  return {
    title: `Practice: the ${bossName(number)}`, onClose,
    body: [
      note ? h('p', {}, note) : null,
      h('p', { class: 'dim' }, `Nothing counts here, and your save stays as it is. You get ${items}.`),
      h('button', { class: 'wide primary', key: 'start', onClick: start }, note ? 'Try again' : 'Start'),
      boss && other && other !== boss ? row('boss', 'Boss', `The ${bossName(number)}`, { number: metNumber(other, strength) }) : null,
      boss && boss.strengths > 1
        ? strengthRow('strength', strength, boss.strengths, `To practice against strength ${boss.strengths + 1}, meet it in a run.`, (next) => choose({ ...practice, number: metNumber(boss, next) }))
        : null,
      parts ? row('rig', 'Parts', isOwnRig ? 'As in your last fight' : 'All of tier 5', { isOwnRig: !isOwnRig }) : null,
      h('p', { class: 'dim' }, `${parts && isOwnRig ? `Their tiers: ${tiersOf(parts)}.` : 'Every part of your rig has tier 5.'} Your permanent upgrades count too.`),
      h('button', { class: 'wide', key: 'controls', onClick: controls }, 'Controls'),
      feedback,
      h('button', { class: 'wide', key: 'leave', onClick: leave }, leaveText),
    ],
  };
}
