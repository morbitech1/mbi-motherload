import { RIG } from '../../config';
import { AUGMENT_IDS, PART_OF, type ActiveLevel, type AugmentId } from '../../data/augments';
import type { Controls, Game, WreckCause } from '../state';
import { BOTTOMLESS_RULES, type BottomlessCue, type BottomlessState } from './bottomless';
import { BURST_RULES, type BurstCue, type BurstState } from './burst';
import { CUT_RULES, type CutCue, type CutState } from './cut';
import { FLIP_RULES, type FlipCue, type FlipState } from './flip';
import { FREEZER_RULES, type FreezerCue, type FreezerState } from './freezer';
import { GHOST_RULES, type GhostCue, type GhostState } from './ghost';
import { LENS_RULES, type LensCue, type LensState } from './lens';
import { LIVING_RULES, type LivingCue, type LivingState } from './living';
import { MAGNET_RULES, type MagnetCue, type MagnetState } from './magnet';
import { PIPELINE_RULES, type PipelineCue, type PipelineState } from './pipeline';
import { PITCH_RULES, type PitchCue, type PitchState } from './pitch';
import { ROCKET_RULES, type RocketCue, type RocketState } from './rocket';
import { SAW_RULES, type SawCue, type SawState } from './saw';
import { SLAM_RULES, type SlamCue, type SlamState } from './slam';
import { levelOf, type Augments } from './level';
import type { AugmentHooks, AugmentRules, Dig, Hurt } from './rules';

/** What each augment remembers in a run. */
export interface AugmentStates {
  saw: SawState;
  cut: CutState;
  living: LivingState;
  slam: SlamState;
  rocket: RocketState;
  flip: FlipState;
  pipeline: PipelineState;
  freezer: FreezerState;
  burst: BurstState;
  ghost: GhostState;
  magnet: MagnetState;
  bottomless: BottomlessState;
  lens: LensState;
  pitch: PitchState;
}

/** What each augment has to show and to play. */
interface AugmentCues {
  readonly saw: SawCue;
  readonly cut: CutCue;
  readonly living: LivingCue;
  readonly slam: SlamCue;
  readonly rocket: RocketCue;
  readonly flip: FlipCue;
  readonly pipeline: PipelineCue;
  readonly freezer: FreezerCue;
  readonly burst: BurstCue;
  readonly ghost: GhostCue;
  readonly magnet: MagnetCue;
  readonly bottomless: BottomlessCue;
  readonly lens: LensCue;
  readonly pitch: PitchCue;
}

/** Goes to the drawing and the sound of the augment with this name, and nobody else has to know what it says. */
export type AugmentEvent<K extends AugmentId = AugmentId> = { [Id in K]: { readonly kind: 'augment'; readonly id: Id; readonly cue: AugmentCues[Id] } }[K];
export type CueOf<K extends AugmentId> = AugmentCues[K];

type Rules = { readonly [Id in AugmentId]: AugmentRules<AugmentStates[Id]> };
let all: Rules | null = null;
/** The files of the augments use the rig and the world, and those ask the augments. So this list waits until all of them have loaded. */
const rules = (): Rules => (all ??= {
  saw: SAW_RULES,
  cut: CUT_RULES,
  living: LIVING_RULES,
  slam: SLAM_RULES,
  rocket: ROCKET_RULES,
  flip: FLIP_RULES,
  pipeline: PIPELINE_RULES,
  freezer: FREEZER_RULES,
  burst: BURST_RULES,
  ghost: GHOST_RULES,
  magnet: MAGNET_RULES,
  bottomless: BOTTOMLESS_RULES,
  lens: LENS_RULES,
  pitch: PITCH_RULES,
});

export const rulesOf = <K extends AugmentId>(id: K): Rules[K] => rules()[id];

const statesFrom = (make: <K extends AugmentId>(id: K) => AugmentStates[K]): AugmentStates => ({
  saw: make('saw'),
  cut: make('cut'),
  living: make('living'),
  slam: make('slam'),
  rocket: make('rocket'),
  flip: make('flip'),
  pipeline: make('pipeline'),
  freezer: make('freezer'),
  burst: make('burst'),
  ghost: make('ghost'),
  magnet: make('magnet'),
  bottomless: make('bottomless'),
  lens: make('lens'),
  pitch: make('pitch'),
});

/** What the augments remember, read from a save. One that is missing or damaged starts anew, and the others stay. */
export const readStates = (stored: Readonly<Record<string, unknown>>): AugmentStates => statesFrom((id) => {
  const own = rulesOf(id);
  if (stored[id] === undefined) return own.start();
  try {
    return own.read(stored[id]);
  } catch {
    return own.start();
  }
});

/** The augments of a new run. The one that the driver has brought is on its part from the first minute. */
export const newAugments = (open: readonly AugmentId[] = AUGMENT_IDS, brought: AugmentId | null = null): Augments => ({
  fitted: brought ? { [PART_OF[brought]]: brought } : {}, brought, open, states: statesFrom((id) => rulesOf(id).start()),
});

/** Asks the augments that the rig has now one after the other, until one of them says yes. */
function some(g: Game, ask: (hooks: AugmentHooks, level: ActiveLevel) => boolean | undefined): boolean {
  if (!g.augments) return false;
  for (const id of AUGMENT_IDS) {
    const level = levelOf(g, id);
    if (level !== 0 && ask(rulesOf(id), level)) return true;
  }
  return false;
}

/** Tells all of them, whatever they give back. */
const each = (g: Game, tell: (hooks: AugmentHooks, level: ActiveLevel) => void): void => { some(g, (hooks, level) => { tell(hooks, level); return false; }); };

// The game calls these at the moments that `AugmentHooks` describes. In a run without augments, none of them does anything.

export const onStep = (g: Game, input: Controls, dt: number): void => each(g, (hooks, level) => hooks.step?.(g, level, input, dt));
export const onDug = (g: Game, dig: Dig): void => each(g, (hooks, level) => hooks.dug?.(g, level, dig));
export const onMined = (g: Game, tx: number, ty: number): void => each(g, (hooks, level) => hooks.mined?.(g, level, tx, ty));
export const onHurt = (g: Game, hurt: Hurt): void => each(g, (hooks, level) => hooks.hurt?.(g, level, hurt));
/** Whether an augment takes the place of the damage. */
export const onLanding = (g: Game, speed: number): boolean => some(g, (hooks, level) => hooks.landed?.(g, level, speed));
/** Whether an augment saves the rig. */
export const onWreck = (g: Game, cause: WreckCause): boolean => some(g, (hooks, level) => hooks.wrecked?.(g, level, cause));
export const canPass = (g: Game, x: number, y: number): boolean => some(g, (hooks, level) => hooks.passes?.(g, level, x, y));

/** How heavy a load feels, from its weight as a share of what the engine carries. The rig can always climb with it. */
export function feltLoad(g: Game, ratio: number): number {
  let felt = Math.min(1, ratio);
  each(g, (hooks, level) => { if (hooks.load) felt = Math.min(RIG.mostLoad, hooks.load(g, level, ratio)); });
  return felt;
}
