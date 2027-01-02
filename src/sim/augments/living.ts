import type { ActiveLevel } from '../../data/augments';
import { noteGiven } from '../gear';
import { maxFuel, maxHull, type Game } from '../state';
import { stateOf } from './level';
import type { AugmentRules } from './rules';

/** How much hull each level gets out of one unit of ore. */
const REPAIRS = { 1: 1, 2: 3, 3: 3 } as const satisfies Readonly<Record<ActiveLevel, number>>;
/** The smaller rig has at least this share of a full hull and of a full tank. With a tank as good as the hull, that is enough fuel to get home from the bottom, unless the engine is still the first one. */
export const LEFT_OVER = 0.4;

export type LivingCue =
  /** So much hull is repaired, by all of the ore that came at the same time. */
  | { readonly kind: 'healed'; hull: number }
  /** The smaller rig gets away from here. */
  | { readonly kind: 'escaped'; readonly x: number; readonly y: number }
  /** It has its old size again. */
  | { readonly kind: 'grown' };

export interface LivingState {
  /** The rig was lost in this trip, and a smaller one drives on. */
  escaped: boolean;
}

/** Whether the rig is the smaller one now. The drawing asks this. */
export const isSmall = (g: Game): boolean => stateOf(g, 'living').escaped;

function heal(g: Game, level: ActiveLevel): void {
  const { rig } = g;
  const hull = Math.min(REPAIRS[level], maxHull(g) - rig.hull);
  if (hull <= 0) return;
  rig.hull += hull;
  noteGiven(g, 'hull', hull);
  // A blast can bring many ores at once, and saying it once is enough.
  for (const event of g.events) {
    if (event.kind !== 'augment' || event.id !== 'living' || event.cue.kind !== 'healed') continue;
    event.cue.hull += hull;
    return;
  }
  g.events.push({ kind: 'augment', id: 'living', cue: { kind: 'healed', hull } });
}

/** Once in each trip, up to its last landing. A rig that is home already does not escape, or a driver could wreck it there for a cheap repair. All of the ore comes along. */
function escape(g: Game, level: ActiveLevel): boolean {
  const { rig, trip } = g;
  const state = stateOf(g, 'living');
  if (level < 3 || state.escaped || !trip.away) return false;
  state.escaped = true;
  const [hull, fuel] = [Math.max(rig.hull, maxHull(g) * LEFT_OVER), Math.max(rig.fuel, maxFuel(g) * LEFT_OVER)];
  noteGiven(g, 'hull', hull - rig.hull);
  noteGiven(g, 'tank', fuel - rig.fuel);
  Object.assign(rig, { hull, fuel });
  g.events.push({ kind: 'augment', id: 'living', cue: { kind: 'escaped', x: rig.x, y: rig.y } });
  return true;
}

export const LIVING_RULES: AugmentRules<LivingState> = {
  name: 'Living hull',
  blurb: 'Ore that you dig up repairs the hull.',
  levels: ['Each ore repairs 1 hull', 'Each ore repairs 3 hull', 'Once in each trip, a smaller rig escapes the wreck'],
  built: 3,
  start: () => ({ escaped: false }),
  read(value) {
    const { escaped } = Object(value);
    if (typeof escaped !== 'boolean') throw new Error('it must say whether the rig has escaped');
    return { escaped };
  },
  mined: heal,
  wrecked: escape,
  step(g) {
    const state = stateOf(g, 'living');
    if (!state.escaped || g.trip.away) return;
    state.escaped = false;
    g.events.push({ kind: 'augment', id: 'living', cue: { kind: 'grown' } });
  },
};
