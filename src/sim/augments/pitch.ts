import { PITCH } from '../pitch';
import type { AugmentRules } from './rules';

/** What happens that the player can see or hear: the drill is on its way into gas. The game tells of a find with an event of its own. */
export type PitchCue = 'gas';
export interface PitchState {
  /** Seconds until the next find has a sound again, unless it is a relic that the driver has never seen. */
  quiet: number;
  /** The last gas that it has warned of with a sound. */
  gas: { readonly x: number; readonly y: number } | null;
}

function read(value: unknown): PitchState {
  const { quiet, gas } = Object(value);
  if (!Number.isFinite(quiet) || quiet < 0 || quiet > PITCH.every) throw new Error('this is no state of Perfect pitch');
  if (gas === null) return { quiet, gas };
  const { x, y } = Object(gas);
  if (!Number.isInteger(x) || !Number.isInteger(y)) throw new Error('this is no gas');
  return { quiet, gas: { x, y } };
}

/** The rest of its rules is in `src/sim/pitch.ts`. */
export const PITCH_RULES: AugmentRules<PitchState> = {
  name: 'Perfect pitch',
  blurb: 'A pointer turns to what is hidden in the ground.',
  levels: ['Every 20 seconds', 'Always on, and it marks gas within 5 tiles', 'Ore, relics, echoes, and caves glow through the ground, far beyond your lamp'],
  built: 3,
  start: () => ({ quiet: 0, gas: null }),
  read,
};
