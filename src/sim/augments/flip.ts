import { FLIP } from '../../config';
import type { AugmentLevel } from '../../data/augments';
import { isOwnTurn } from '../flip';
import type { Game } from '../state';
import { levelOf, stateOf } from './level';
import type { AugmentRules } from './rules';

/** What happens that the player can see or hear. */
export type FlipCue = never;
export interface FlipState {
  /** For how many seconds a turn without an end has gone on. */
  on: number;
  /** In how many turns of this run the words about the way back have shown. */
  told: number;
}

/** What each level gives. A run without augments has level 0 and the numbers of level 1. */
const SECONDS = [FLIP.seconds, FLIP.seconds, 10, null] as const;
/** At the last level, only the fuel sets a limit. The short wait keeps a second press right after the first one from beginning anew. */
const REST = [FLIP.wait, FLIP.wait, 10, 2] as const;
/** The words about the way back show for so many seconds, and in so many turns. A driver knows then. */
const SHOWS = 2.6;
const TELLS = 2;

/**
 * How strong it is here. The shaft over a chamber is as good as the chamber while the boss is awake. Or a rig could go up
 * there for a longer turn and a shorter wait. After a win no key works, so a turn needs its end then too.
 */
export const flipLevel = (g: Game): AugmentLevel => {
  const level = levelOf(g, 'flip');
  return level > 1 && g.boss.mode !== 'asleep' ? 1 : level;
};

// Everything that has to know these numbers asks here: the rules, the saves, and the screen.

/** How many seconds the driver falls up. Null is for as long as there is fuel. */
export const flipSeconds = (g: Game): number | null => SECONDS[flipLevel(g)];
/** Seconds from the end of that to the next time. */
export const flipRest = (g: Game): number => REST[flipLevel(g)];

/** Whether the screen says how to end a turn without an end. That is once it has gone on for longer than a turn of the first level. */
export function isTelling(g: Game): boolean {
  if (!g.augments) return false;
  const { on, told } = stateOf(g, 'flip');
  return told < TELLS && on >= FLIP.seconds && on < FLIP.seconds + SHOWS;
}

function countTurn(g: Game, dt: number): void {
  const state = stateOf(g, 'flip');
  const wasTelling = isTelling(g);
  state.on = isOwnTurn(g) && flipSeconds(g) === null ? state.on + dt : 0;
  if (wasTelling && !isTelling(g)) state.told += 1;
}

function read(value: unknown): FlipState {
  const { on, told } = Object(value);
  if (!Number.isFinite(on) || !Number.isInteger(told) || on < 0 || told < 0) throw new Error('this is no state of Wrong way up');
  return { on, told };
}

/** The rest of its rules is in `src/sim/flip.ts`. */
export const FLIP_RULES: AugmentRules<FlipState> = {
  name: 'Wrong way up',
  blurb: 'Turn gravity over with Q, or the second round button. Press again to turn it back.',
  levels: ['For 5 seconds, then a wait of 20', 'For 10 seconds, then a wait of 10', 'For as long as you have fuel, then a wait of 2'],
  built: 3,
  start: () => ({ on: 0, told: 0 }),
  read,
  step: (g, _, __, dt) => countTurn(g, dt),
};
