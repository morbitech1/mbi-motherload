import { FLIP } from '../../config';
import type { AugmentLevel } from '../../data/augments';
import { isOwnTurn } from '../flip';
import type { Game } from '../state';
import { levelOf, stateOf } from './level';
import type { AugmentRules } from './rules';

/** What happens that the player can see or hear: a turn without an end goes on, and the driver may wait for its end. */
export type FlipCue = 'goesOn';
export interface FlipState {
  /** For how many seconds a turn without an end has gone on. */
  on: number;
  /** How often this run has told the driver how to end one. */
  told: number;
}

/** What each level gives. A run without augments has level 0 and the numbers of level 1. */
const SECONDS = [FLIP.seconds, FLIP.seconds, 10, null] as const;
/** At the last level, only the fuel sets a limit. The short wait keeps a second press right after the first one from beginning anew. */
const REST = [FLIP.wait, FLIP.wait, 10, 2] as const;
/** A driver knows after this many times. */
const TELLS = 2;

/** The shaft over a chamber is as good as the chamber while the boss is awake. Or a rig could go up there for a longer turn and a shorter wait. */
const levelHere = (g: Game): AugmentLevel => {
  const level = levelOf(g, 'flip');
  return level > 1 && g.boss.mode === 'fighting' ? 1 : level;
};

// Everything that has to know these numbers asks here: the rules, the saves, and the screen.

/** How many seconds the driver falls up. Null is for as long as there is fuel. */
export const flipSeconds = (g: Game): number | null => SECONDS[levelHere(g)];
/** Seconds from the end of that to the next time. */
export const flipRest = (g: Game): number => REST[levelHere(g)];

/** Says how to end a turn without an end, once it has gone on for longer than a turn of the first level. */
function remind(g: Game, dt: number): void {
  const state = stateOf(g, 'flip');
  if (!isOwnTurn(g) || flipSeconds(g) !== null) { state.on = 0; return; }
  const before = state.on;
  state.on += dt;
  if (before >= FLIP.seconds || state.on < FLIP.seconds || state.told >= TELLS) return;
  state.told += 1;
  g.events.push({ kind: 'augment', id: 'flip', cue: 'goesOn' });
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
  step: (g, _, __, dt) => remind(g, dt),
};
