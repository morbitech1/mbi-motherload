import { FLIP, TOWN_RESERVE } from '../config';
import { flipRest, flipSeconds } from './augments/flip';
import { canMove } from './augments/level';
import { CEILING } from './arena';
import { endFall, waitForDig, type Charge, type Game, type Pull, type TurnedBy } from './state';
import { UNDERSTUDY } from './understudy';

/** Whether the driver has the move and is where it works. That is not yet whether it is ready. */
export const canFlip = (g: Game): boolean => canMove(g, 'flip') && g.status.kind === 'active' && g.rig.y > 0;

/** Whether the rig falls up because the driver wanted that. */
export const isOwnTurn = ({ flip }: Pick<Game, 'flip'>): boolean => flip.pull < 0 && flip.by === 'driver';

/** Which way this charge falls. One that lies on something holds on to that. */
export const pullOn = ({ flip }: Pick<Game, 'flip'>, { on }: Charge): Pull => on ?? flip.pull;

/** Seconds from the end of a turn to the next time. Everything that needs this asks here, so a boss can change it. */
export const flipWait = (g: Game): number => (g.boss.kind === 'understudy' && g.boss.mode === 'fighting' ? UNDERSTUDY.flipWait : flipRest(g));

/** What a turn of the driver begins with. One without an end stays near the top of this, so that `left` is always a number that a save can hold. */
export const wholeTurn = (g: Game): number => flipSeconds(g) ?? FLIP.longest;

/** What is left of the turn, for everything that shows it or reckons with it. */
export interface TurnLeft {
  /** Null if only the driver or the fuel ends it. */
  readonly seconds: number | null;
  /** The same as a share of the whole turn. */
  readonly share: number;
  /** Whether the rig is about to fall back. */
  readonly isEnding: boolean;
}

export function turnLeft(g: Game): TurnLeft {
  const { left } = g.flip;
  if (isOwnTurn(g) && flipSeconds(g) === null) return { seconds: null, share: 1, isEnding: false };
  return { seconds: left, share: Math.min(1, left / (isOwnTurn(g) ? wholeTurn(g) : FLIP.seconds)), isEnding: left <= FLIP.warn };
}

/** Why it would not turn over now, or null. The driver can always end what they began. */
function problem(g: Game): string | null {
  const { flip, rig } = g;
  if (isOwnTurn(g)) return null;
  if (rig.y <= 0) return 'Not up here. You would fall into the sky';
  if (flip.wait > FLIP.remember) return `Ready in ${Math.ceil(flip.wait)} s`;
  return rig.fuel <= TOWN_RESERVE.liters ? 'Not enough fuel to turn over' : null;
}

/**
 * The driver presses the key. Gravity turns over with the next step, after a dig or a charge, or after a wait that is about
 * to end. A driver who sees nothing happen presses again, and that must not end the turn that has just begun.
 */
export function askFlip(g: Game): void {
  if (!canMove(g, 'flip') || g.status.kind !== 'active') return;
  if (isOwnTurn(g) && wholeTurn(g) - g.flip.left < FLIP.sure) return;
  const why = problem(g);
  if (why) g.events.push({ kind: 'flipStopped', why });
  else if (!waitForDig(g, 'flip')) g.flip.asked = FLIP.remember;
}

function turn(g: Game, pull: Pull, by: TurnedBy, seconds = 0): void {
  const { flip, rig } = g;
  Object.assign(flip, { left: pull < 0 ? seconds : 0, ...(by !== 'clock' && { by }) });
  if (flip.pull === pull) return;
  flip.pull = pull;
  // A press from before this asked for the opposite of what it would do now.
  flip.asked = 0;
  // What it stood on is over its head now, and a new fall begins. A thumb that pushed up the joypad pushes toward the feet
  // of the rig now, and that is no new press for a slam.
  Object.assign(rig, { grounded: false, onBoss: false, press: 'old' });
  endFall(rig);
  g.events.push({ kind: 'turned', pull, by });
}

/** Down is down again at once, wherever the rig is. */
export function turnBack(g: Game): void {
  g.flip.due = null;
  if (g.flip.pull < 0) turn(g, 1, 'clock');
}

function doDue(g: Game): void {
  const { flip } = g;
  if (!flip.due || g.rig.action.kind !== 'free') return;
  const { pull, seconds, costsWait } = flip.due;
  flip.due = null;
  if (costsWait) flip.wait = flipWait(g);
  turn(g, pull, 'boss', seconds);
}

/**
 * A boss turns gravity over for the rig: up for so many seconds with -1, and back with 1. It happens at once, or as
 * soon as a dig or a charge ends. It burns no fuel, and only with `costsWait` the driver has to wait after it as
 * after a turn of their own. It ends early when the fight does, or when the rig leaves the chamber.
 */
export function turnRig(g: Game, pull: Pull, { seconds = FLIP.longest, costsWait = false }: { readonly seconds?: number; readonly costsWait?: boolean } = {}): void {
  g.flip.due = { pull, seconds: Math.min(seconds, FLIP.longest), costsWait };
  doDue(g);
}

/** Whether something ends the turn before its time. */
function endsNow(g: Game): boolean {
  const { boss, flip, rig, status } = g;
  if (rig.y <= 0) return true;
  if (flip.by === 'boss') return boss.mode !== 'fighting' || rig.y < CEILING;
  return status.kind === 'active' && rig.fuel <= TOWN_RESERVE.liters;
}

/** Lets the time run, and turns gravity over when the driver, a boss, or the time wants that. */
export function stepFlip(g: Game, dt: number): void {
  const { flip, rig } = g;
  if (isOwnTurn(g)) flip.wait = flipWait(g);
  else if (flip.wait > 0) {
    flip.wait = Math.max(0, flip.wait - dt);
    if (flip.wait === 0 && canFlip(g)) g.events.push({ kind: 'flipReady' });
  }
  const isAsked = flip.asked > 0;
  flip.asked = Math.max(0, flip.asked - dt);
  if (flip.pull < 0) {
    // With an augment, it can have begun where the driver had more time than here, right above a chamber.
    const before = g.augments && isOwnTurn(g) ? Math.min(flip.left, wholeTurn(g)) : flip.left;
    // Without an end, it still has to count far enough that the next press is no double press.
    const least = isOwnTurn(g) && flipSeconds(g) === null ? FLIP.longest - 2 * FLIP.sure : 0;
    flip.left = endsNow(g) ? 0 : Math.max(least, before - dt);
    if (before > FLIP.warn && flip.left <= FLIP.warn) g.events.push({ kind: 'turnEnds' });
  }
  if (rig.action.kind !== 'free') return;
  if (flip.due) { doDue(g); return; }
  if (flip.pull < 0 && flip.left === 0) {
    if (rig.y <= 0) rig.vy = Math.max(rig.vy, -FLIP.outSpeed);
    turnBack(g);
  } else if (isAsked && canFlip(g) && (isOwnTurn(g) || flip.wait === 0)) {
    // Against a turn of a boss, this counts like any other use.
    flip.wait = flipWait(g);
    turn(g, flip.pull > 0 ? -1 : 1, 'driver', wholeTurn(g));
  }
}
