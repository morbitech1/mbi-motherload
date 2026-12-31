import { BURN, FLIP, TOWN_RESERVE } from '../config';
import { perkValue } from '../data/perks';
import { ROCKS } from '../data/rocks';
import { flipLevel, flipRest, flipSeconds } from './augments/flip';
import { canMove } from './augments/level';
import { CEILING } from './arena';
import { digFuel } from './rig';
import { endFall, waitForDig, type Charge, type Game, type Pull, type TurnedBy } from './state';
import { rockCell, tileOf } from './tiles';
import { UNDERSTUDY } from './understudy';

/** Whether the driver has the move and is where it works. That is not yet whether it is ready. */
export const canFlip = (g: Game): boolean => canMove(g, 'flip') && g.status.kind === 'active' && g.rig.y > 0;

/** Whether the rig falls up because the driver wanted that. */
export const isOwnTurn = ({ flip }: Pick<Game, 'flip'>): boolean => flip.pull < 0 && flip.by === 'driver';

/** Which way this charge falls. One that lies on something holds on to that. */
export const pullOn = ({ flip }: Pick<Game, 'flip'>, { on }: Charge): Pull => on ?? flip.pull;

/** Seconds from the end of a turn to the next time. Everything that needs this asks here, so a boss can make it shorter. */
export const flipWait = (g: Game): number => (g.boss.kind === 'understudy' && g.boss.mode === 'fighting' ? Math.min(UNDERSTUDY.flipWait, flipRest(g)) : flipRest(g));

/** What a turn of the driver begins with. One without an end stays near the top of this, so that `left` is always a number that a save can hold. */
export const wholeTurn = (g: Game): number => flipSeconds(g) ?? FLIP.longest;

const isEndless = (g: Game): boolean => isOwnTurn(g) && flipSeconds(g) === null;

/** What a turn burns on top of the rest. */
const TURNED = BURN.thrust * FLIP.fuel;

/**
 * A turn ends when no more than this is in the tank. A dig cannot stop halfway, and a turn waits for its end. So at the
 * higher levels, the longest dig of this drill at this depth has to fit in, or a rig that drills would run dry first.
 * The depth is no whole row. With one, the time left would jump up a little with each row on the way up.
 */
function leastFuel(g: Game): number {
  if (flipLevel(g) <= 1) return TOWN_RESERVE.liters;
  const longest = Math.max(...ROCKS.map((_, index) => digFuel(g, Math.max(0, g.rig.y), tileOf(rockCell(index)))));
  return TOWN_RESERVE.liters + longest * (1 + TURNED / (BURN.idle + BURN.dig));
}

/**
 * Seconds until the fuel ends a turn, if the rig also flies and drives. Nothing burns more. There is only less time than this
 * if the rig comes deeper, where a dig needs more fuel.
 */
const fuelSeconds = (g: Game): number =>
  Math.max(0, g.rig.fuel - leastFuel(g)) / ((BURN.idle + TURNED + BURN.thrust + BURN.drive) * (1 - perkValue(g.perks, 'fuel')));

/** What is left of the turn, for everything that shows it or reckons with it. */
export interface TurnLeft {
  /** Null while only the driver would end it. */
  readonly seconds: number | null;
  /** The same as a share of the whole turn. */
  readonly share: number;
  /** Whether the rig is about to fall back. */
  readonly isEnding: boolean;
}

export function turnLeft(g: Game): TurnLeft {
  const { left } = g.flip;
  if (isEndless(g)) return left > FLIP.warn ? { seconds: null, share: 1, isEnding: false } : { seconds: left, share: left / FLIP.warn, isEnding: true };
  return { seconds: left, share: Math.min(1, left / (isOwnTurn(g) ? wholeTurn(g) : FLIP.seconds)), isEnding: left <= FLIP.warn };
}

/** Why it would not turn over now, or null. The driver can always end what they began. */
function problem(g: Game): string | null {
  const { flip, rig } = g;
  if (isOwnTurn(g)) return null;
  if (rig.y <= 0) return 'Not up here. You would fall into the sky';
  if (flip.wait > FLIP.remember) return `Ready in ${Math.ceil(flip.wait)} s`;
  // At the higher levels, a turn lasts at least as long as its last second, or it would be over before anybody could see it.
  const isTooLittle = flipLevel(g) > 1 ? fuelSeconds(g) <= FLIP.warn : rig.fuel <= leastFuel(g);
  return isTooLittle ? 'Not enough fuel to turn over' : null;
}

/** Whether a turn is shorter now or the wait is another one than at the last step, because a fight has begun or is won. */
const isElsewhere = (g: Game): boolean => g.augments !== null && (g.flip.wait !== flipWait(g) || g.flip.left > wholeTurn(g));

/**
 * The driver presses the key. Gravity turns over with the next step, after a dig or a charge, or after a wait that is about
 * to end. A driver who sees nothing happen presses again, and that must not end the turn that has just begun.
 */
export function askFlip(g: Game): void {
  if (!canMove(g, 'flip') || g.status.kind !== 'active') return;
  if (isOwnTurn(g) && !isElsewhere(g) && wholeTurn(g) - g.flip.left < FLIP.sure) return;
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
  return status.kind === 'active' && rig.fuel <= leastFuel(g);
}

/**
 * What is left of a turn after this step, if `left` is what its clock says. At the higher levels, the last second before the
 * fuel ends it is like that of any other turn, with all of its signs. A turn without an end still counts far enough that the
 * next press is no double press, and more fuel in its last second brings the time back.
 */
function timeLeft(g: Game, left: number): number {
  if (!isOwnTurn(g) || flipLevel(g) <= 1) return Math.max(0, left);
  const byFuel = fuelSeconds(g);
  if (byFuel <= FLIP.warn) return Math.max(0, Math.min(byFuel, left));
  return isEndless(g) ? Math.max(FLIP.longest - 2 * FLIP.sure, left) : Math.max(0, left);
}

/** Lets the time run, and turns gravity over when the driver, a boss, or the time wants that. */
export function stepFlip(g: Game, dt: number): void {
  const { flip, rig } = g;
  // A turn that goes on after a win gets the time that it has then. It has not begun just now, so the next press is no double press.
  const before = isOwnTurn(g) && isElsewhere(g) ? Math.min(flip.left, wholeTurn(g) - FLIP.sure) : flip.left;
  if (isOwnTurn(g)) flip.wait = flipWait(g);
  else if (flip.wait > 0) {
    flip.wait = Math.max(0, flip.wait - dt);
    if (flip.wait === 0 && canFlip(g)) g.events.push({ kind: 'flipReady' });
  }
  const isAsked = flip.asked > 0;
  flip.asked = Math.max(0, flip.asked - dt);
  if (flip.pull < 0) {
    flip.left = endsNow(g) ? 0 : timeLeft(g, before - dt);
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
