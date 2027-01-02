import { RIG } from '../config';
import { NO_INPUT, type Controls, type Pull } from '../sim/state';
import { h } from './dom';
import { MAX_SLIP } from './touch';

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Where the middle of the rig is on the screen, and the size of a tile, in CSS pixels. */
export interface RigOnScreen extends Point {
  readonly tile: number;
}

/** What the rig does on its own. */
export interface RigMotion {
  readonly isDigging: boolean;
  readonly isStanding: boolean;
  /** Whether it stands on a boss that the drill hurts now. */
  readonly isOnBoss: boolean;
  /** Whether a press in the air would turn its fall into a slam. */
  readonly canSlam: boolean;
  /** Tiles per second toward its feet, or 0. */
  readonly fallSpeed: number;
  /** -1 while the rig falls up. Everything here then is upside down, so a press right above the rig digs. */
  readonly pull: Pull;
  /**
   * In the fight with the Understudy, nothing under the rig can break by accident. So a press toward its feet in the air
   * slams at once, and the same finger steers that slam. The rig soon flies past the finger, and that must not brake it.
   */
  readonly isOverGlass: boolean;
  /** Whether the rig falls with its weight, or will once it has fallen far enough. */
  readonly isSlamming: boolean;
}

/** What the press does in a frame. */
interface Steered {
  readonly controls: Controls;
  /** Whether it asks for something, or still rests. */
  readonly isOn: boolean;
  /**
   * Whether it began while the one before was still on. A tap goes on after the finger has lifted, and the next one can
   * come before that ends. The rig must see that the driver let go between them.
   */
  readonly isNext: boolean;
}

/** Closer to the rig than this many tiles, a press does nothing. A rig on its way stops when it is a bit closer. */
const NEAR = 0.5;
const ARRIVED = 0.3;
/** Degrees from straight up. */
const UP_ONLY = 25;
const UP = 62;
/** A direction that is on reaches this many degrees further, so a finger on the border does not switch it on and off. */
const STEADY = 6;

/** Degrees from straight down. A finger has to be closer to it to start a dig than to keep one going. */
const DIG_IN = 20;
/** Between that and this, a new press does nothing. One that just misses the way down must not dig sideways. */
const BESIDE = 36;
const DIG_WOBBLE = 8;
const DIG_OUT = 42;
/** A finger that digs still rests this many pixels from where it landed. */
const DIG_REST = 24;
/** Seconds until a finger that landed straight below the rig digs, or slams from the air. Those for a dig only count while the rig stands. */
const DIG_WAIT = 0.25;
/** A press this many seconds before the rig lands still digs. An earlier one only says where to land. */
const MAX_AIR = 0.15;

/** How far a press is on its way to dig down. Once it is off, only a new press digs. */
export type Dig =
  | { readonly kind: 'new' }
  | { readonly kind: 'off' }
  | { readonly kind: 'waiting'; readonly left: number; readonly inAir: number }
  | { readonly kind: 'down' }
  /**
   * Slams the ground below. It presses until the rig has it, and a boss that it landed on gets the drill. Then it waits
   * for the ground, and rests there. The camera is behind after a long fall, so a finger that never moved can be above
   * the rig by then, and must not make it fly up.
   */
  | { readonly kind: 'slam'; readonly phase: 'press' | 'fall' | 'rest' }
  /** Drills the boss below the rig. A boss moves on, so this never turns into a dig. */
  | { readonly kind: 'boss' };

const OFF: Dig = { kind: 'off' };
const degreesFromUp = (x: number, y: number): number => Math.abs(Math.atan2(x, -y)) * (180 / Math.PI);

/**
 * What `dt` seconds more do to a dig. x and y are the tiles from where the rig was on the screen when the finger landed
 * to where the finger is now, and y grows toward the feet of the rig. `moved` is how many pixels the finger is from where it landed.
 * So only the finger itself starts or ends a dig, and not a rig that comes to it or falls past it.
 * On a boss there is no ground to dig by accident, so any finger on the rig or below it drills at once. There, x and y
 * are the tiles from where the rig is now. A finger that digs or drills and rests goes on with that there, because the
 * throat of the Listener takes in a rig from beside it.
 * While the rig falls up, a finger right above it pushes it on at once, so a short tap does too. Once the rig is on the
 * ceiling, a finger that is still down drills. Over glass, there is nothing to drill.
 */
export function nextDig(
  dig: Dig, x: number, y: number, dt: number,
  { isStanding, isOnBoss, canSlam, moved, pull = 1, isOverGlass = false }: Pick<RigMotion, 'isStanding' | 'isOnBoss' | 'canSlam'> & { readonly moved: number } & Partial<Pick<RigMotion, 'pull' | 'isOverGlass'>>,
): Dig {
  const fromDown = 180 - degreesFromUp(x, y);
  const isAway = Math.hypot(x, y) >= NEAR;
  const isLeaving = moved > DIG_REST && fromDown > DIG_OUT;
  const isInDuel = isOverGlass && !isStanding;
  if (isOnBoss && dig.kind === 'slam' && moved <= DIG_REST) return { kind: 'slam', phase: 'press' };
  if (isOnBoss && (dig.kind === 'down' || dig.kind === 'boss') && moved <= DIG_REST) return { kind: 'boss' };
  if (isOnBoss) return !isAway || fromDown <= (dig.kind === 'boss' ? DIG_OUT : BESIDE) ? { kind: 'boss' } : OFF;
  switch (dig.kind) {
    case 'new':
      if (!isAway || fromDown > (isInDuel ? BESIDE : DIG_IN)) return OFF;
      return isInDuel || (pull < 0 && !isStanding) ? { kind: 'slam', phase: canSlam ? 'press' : 'fall' } : { kind: 'waiting', left: DIG_WAIT, inAir: 0 };
    case 'off': return dig;
    case 'waiting':
      if (moved > MAX_SLIP && fromDown > DIG_IN + DIG_WOBBLE) return OFF;
      if (!isStanding) {
        const inAir = dig.inAir + dt;
        if (canSlam) return inAir > DIG_WAIT ? { kind: 'slam', phase: 'press' } : { ...dig, inAir };
        return inAir > MAX_AIR ? OFF : { ...dig, inAir };
      }
      if (dig.inAir > MAX_AIR) return OFF;
      return dig.left > dt ? { ...dig, left: dig.left - dt } : { kind: 'down' };
    case 'down': return isLeaving ? OFF : dig;
    case 'slam':
      if (isOverGlass ? isStanding : isLeaving) return OFF;
      if (isStanding) return pull < 0 ? { kind: 'down' } : { kind: 'slam', phase: 'rest' };
      return canSlam ? dig : { kind: 'slam', phase: 'fall' };
    case 'boss': return OFF;
    default: {
      const _exhaustive: never = dig;
      return _exhaustive;
    }
  }
}

/** How much of its wait a dig or a slam has behind it, from 0 to 1. The ring at the finger shows this. */
const waited = (dig: Dig): number =>
  dig.kind === 'waiting' ? Math.max(DIG_WAIT - dig.left, dig.inAir) / DIG_WAIT : Number(dig.kind === 'down' || dig.kind === 'boss' || (dig.kind === 'slam' && dig.phase !== 'rest'));

/** What a finger does to a slam over glass: the rig goes to its column. It brakes only if it landed right behind the rig. */
function steerSlam(x: number, { dig, isBehind, controls }: Pick<Press, 'dig' | 'isBehind' | 'controls'>): Controls {
  const isThere = Math.abs(x) < (isMoving(controls) ? ARRIVED : NEAR);
  return { left: !isThere && !isBehind && x < 0, right: !isThere && !isBehind && x > 0, up: isBehind, down: dig.kind === 'slam' && dig.phase === 'press' };
}

/** Turns the finger's place into the same controls as the arrow keys. `before` is what it asked for in the last frame. */
export function steerControls(x: number, y: number, dig: Dig, before: Controls = NO_INPUT): Controls {
  if (dig.kind === 'down' || dig.kind === 'boss') return { ...NO_INPUT, down: true };
  if (dig.kind === 'slam') return { ...NO_INPUT, down: dig.phase === 'press' };
  if (dig.kind === 'waiting' || Math.hypot(x, y) < (isMoving(before) ? ARRIVED : NEAR)) return NO_INPUT;
  const fromUp = degreesFromUp(x, y);
  const wasSideways = before.left || before.right;
  const sideways = fromUp > UP_ONLY - (wasSideways ? STEADY : 0) && fromUp < 180 - (wasSideways ? DIG_IN : BESIDE);
  return { left: sideways && x < 0, right: sideways && x > 0, up: fromUp < UP + (before.up ? STEADY : 0), down: false };
}

/** A finger that is down, but asks for nothing right now. It has not let go. */
const RESTS: Controls = { ...NO_INPUT, byScreen: true };

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const isMoving = (c: Controls): boolean => c.left || c.right || c.up || c.down;

/** Seconds before a finger steers, because it can be the first one of a pinch. */
const PINCH_WAIT = 0.08;
/** A rig that falls faster than this can land hard within that time, so a finger above it brakes at once. */
const HARD_FALL = RIG.safeLanding - RIG.gravity * PINCH_WAIT;
/** The second tap of a double-tap that closed a menu is shorter than this many seconds, and does nothing. */
const SECOND_TAP = 0.2;
/** A tap steers for at least this many seconds. That is enough to dig the tile next to the rig, or for a small hop. */
const TAP_SIDEWAYS = 0.15;
const TAP_UP = 0.25;
/** A tap during a dig counts after it, unless that takes more seconds than this. */
const REMEMBER = 0.8;
/** Most seconds of a tap. A longer press ends when the finger lifts, and so does every dig down. */
const MAX_TAP = 0.3;
/** Most seconds that two thumbs are down together, when one takes over from the other or only brushes the screen. */
const MAX_PAIR = 0.4;
/** After this many presses or seconds, the player steers this way on purpose. */
const HABIT_PRESSES = 3;
const HABIT_SECONDS = 3;
/**
 * Once the joypad has stepped back, a thumb can still reach for it. For so many seconds after the press that sent it
 * away, a press at its old place does not dig down. The note on how to get it back shows as long.
 */
export const STILL_REACHES = 4;

interface Press {
  readonly pointer: number;
  readonly byFinger: boolean;
  readonly from: Point;
  /** Whether it was meant for the joypad, but landed next to it. Then it only shows that it does nothing. */
  readonly isMissed: boolean;
  /** Whether it can be the second tap of a double-tap that closed a menu. */
  readonly isSecondTap: boolean;
  /** What the player saw when the finger landed. */
  rig: RigOnScreen;
  at: Point;
  hasSlipped: boolean;
  age: number;
  /** Seconds since the finger lifted, or null while it is down. */
  lifted: number | null;
  /** Seconds of steering, without those in which the rig was busy digging. */
  moved: number;
  /** Whether the press has done what a tap does. */
  isDone: boolean;
  /** Whether another finger was down with it. Both can lift at almost the same time, and that is no tap. */
  readonly wasInPair: boolean;
  dig: Dig;
  /** Whether it landed on the side that the rig falls away from, and not to the left or the right. */
  isBehind: boolean;
  controls: Controls;
  /** Where the finger was when the rig began to fall. */
  brakeAt: Point;
}

const newPress = (e: PointerEvent, byFinger: boolean, dig: Dig, isMissed: boolean, isSecondTap: boolean): Press => {
  const at = { x: e.clientX, y: e.clientY };
  return { pointer: e.pointerId, byFinger, from: at, isMissed, isSecondTap, rig: { x: 0, y: 0, tile: 1 }, at, hasSlipped: false, age: 0, lifted: null, moved: 0, isDone: false, wasInPair: false, dig, isBehind: false, controls: NO_INPUT, brakeAt: at };
};

/** Seconds until a finger that is down steers. Only the thrusters that brake a hard fall start sooner. */
const secondsToWait = ({ isSecondTap, byFinger }: Press): number => isSecondTap ? SECOND_TAP : byFinger ? PINCH_WAIT : 0;

/** Two fingers that both rest on the game. When one soon lifts, and neither has moved, the other one steers. */
interface Pair {
  readonly first: Press;
  readonly firstFrom: Point;
  readonly second: Press;
  age: number;
}

interface Hooks {
  readonly isPlaying: () => boolean;
  readonly isJoypadHeld: () => boolean;
  /** Whether that is on the joypad or just misses it. While the joypad is away, its old place counts. */
  readonly isNearJoypad: (at: Point) => boolean;
  readonly isJoypadAway: () => boolean;
  /** Whether a press now is the second click of a double-click that closed a menu. */
  readonly isSecondClick: () => boolean;
  /** Whether a tap on the rig enters something here. */
  readonly canEnter: () => boolean;
  readonly onTapRig: (at: Point) => void;
  /** Runs in every frame while a finger steers, once the player has done so for a while. */
  readonly onHabit: () => void;
}

/** Steers the rig toward the finger or the mouse button that is held on the game. */
export class Steer {
  private readonly mark = h('div', { class: 'steer-mark' });
  private readonly arrow = h('div', { class: 'steer-arrow' });
  /** They only show where the player presses and where the rig goes. */
  readonly marks: readonly HTMLElement[] = [this.mark, this.arrow];
  private press: Press | null = null;
  private pair: Pair | null = null;
  /** The fingers on the game. Those on the buttons do not count. */
  private readonly fingers = new Set<number>();
  private rig: RigOnScreen = { x: 0, y: 0, tile: 1 };
  /** Whether the last press came from a finger or a pen. */
  private byFinger = false;
  private pull: Pull = 1;
  /** Whether a finger asked for something in the last frame, or still rested. */
  private wasOn = false;
  private presses = 0;
  private seconds = 0;
  /** The press that sent the joypad away, and for how many seconds after it a thumb can still reach for the joypad. */
  private reach: { readonly after: Press | null; left: number } = { after: null, left: 0 };

  constructor(canvas: HTMLElement, private readonly hooks: Hooks) {
    this.release();
    canvas.addEventListener('pointerdown', (e) => {
      this.byFinger = e.pointerType !== 'mouse';
      const isSecond = this.byFinger && this.fingers.size > 0;
      if (this.byFinger) this.fingers.add(e.pointerId);
      const isNearJoypad = hooks.isNearJoypad({ x: e.clientX, y: e.clientY });
      const isMissed = isNearJoypad && !hooks.isJoypadAway();
      const canDig = !isMissed && !(isNearJoypad && this.reach.left > 0);
      // Two fingers zoom, so nothing steers until all are up.
      if (isSecond) { this.joinedBy(newPress(e, true, OFF, isMissed, false)); return; }
      if (e.button !== 0 || !hooks.isPlaying()) return;
      if (!e.isPrimary && hooks.isJoypadHeld()) return;
      this.pair = null;
      this.press = newPress(e, this.byFinger, canDig ? { kind: 'new' } : OFF, isMissed, hooks.isSecondClick());
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      this.watchPair(e);
      const press = this.held(e);
      if (!press) return;
      // The button can come up where the page does not see it.
      if (!press.byFinger && (e.buttons & 1) === 0) this.release();
      else follow(press, e);
    });
    canvas.addEventListener('pointerup', (e) => {
      this.fingers.delete(e.pointerId);
      this.watchPair(e);
      this.splitPair(e);
      const press = this.held(e);
      if (!press) return;
      follow(press, e);
      if (press.isMissed || (press.wasInPair && press.age < PINCH_WAIT) || (press.isSecondTap && press.age < SECOND_TAP)) this.release();
      else if (this.isTapOnRig(press)) { this.release(); hooks.onTapRig(press.at); }
      else if (press.isDone || press.age > MAX_TAP || press.dig.kind === 'down') this.release();
      else press.lifted = 0; // A tap goes on until it has done its part.
    });
    for (const kind of ['pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener(kind, (e) => {
        this.fingers.delete(e.pointerId);
        if (this.held(e) || this.isInPair(e)) this.release();
      });
    }
    // The browser's own click would come late, and land in a menu that just opened.
    canvas.addEventListener('touchend', (e) => e.preventDefault());
    canvas.addEventListener('contextmenu', (e) => {
      // A long press must not open the browser's menu. That menu takes the mouse away.
      if (this.byFinger) e.preventDefault();
      else this.release();
    });
    window.addEventListener('pointerdown', (e) => {
      // A first finger is alone, wherever it lands. If others are left, the browser never said that they lifted.
      if (e.isPrimary && e.pointerType !== 'mouse') {
        this.fingers.clear();
        if (this.press?.byFinger && this.press.lifted === null) this.release();
      }
      if (!(e.target instanceof Element) || !e.target.closest('.stick')) return;
      this.release();
      this.forgetHabit();
    }, { capture: true });
    window.addEventListener('blur', () => this.release());
  }

  /** Lets go. A finger that still rests on the game then does nothing until it presses again. */
  release(): void {
    this.press = null;
    this.pair = null;
    for (const mark of this.marks) mark.hidden = true;
  }

  forgetHabit(): void { this.presses = 0; this.seconds = 0; }

  joypadLeft(): void { this.reach = { after: this.press, left: STILL_REACHES }; }

  /** What the press asks for in the next `dt` seconds. */
  update(rig: RigOnScreen, motion: RigMotion, dt: number): Steered {
    const isNext = this.wasOn && this.press?.dig.kind === 'new';
    const controls = this.steer(rig, motion, dt);
    // A finger that brakes a hard fall can still turn into a pinch. Until then, it asks for Up and nothing else.
    this.wasOn = controls.byScreen === true || controls.up;
    return { controls, isOn: this.wasOn, isNext };
  }

  private steer(rig: RigOnScreen, { isDigging, isStanding, isOnBoss, canSlam, fallSpeed, pull, isOverGlass, isSlamming }: RigMotion, dt: number): Controls {
    this.rig = rig;
    this.turn(pull);
    if (this.pair && (this.pair.age += dt) > MAX_PAIR) this.pair = null;
    const { press } = this;
    if (!press || press !== this.reach.after) this.reach.left -= dt;
    if (!press) return this.pair ? RESTS : NO_INPUT;
    if (press.lifted !== null) {
      press.lifted += dt;
      if (press.isDone || press.lifted > REMEMBER) { this.release(); return NO_INPUT; }
    }
    press.age += dt;
    const x = (press.at.x - rig.x) / rig.tile;
    const y = ((press.at.y - rig.y) / rig.tile) * pull;
    // The rig is still where the last frame showed it, so this judges a new press by what the player saw.
    if (press.dig.kind === 'new') press.rig = rig;
    const { at } = press;
    const seen = isOnBoss ? rig : press.rig;
    press.isBehind = degreesFromUp((press.from.x - press.rig.x) / rig.tile, ((press.from.y - press.rig.y) / rig.tile) * pull) < UP_ONLY;
    // A press that was meant for the joypad does nothing on a boss either.
    press.dig = nextDig(press.dig, (at.x - seen.x) / seen.tile, ((at.y - seen.y) / seen.tile) * pull, dt, { isStanding, isOnBoss: isOnBoss && !press.isMissed, canSlam, moved: distance(press.from, at), pull, isOverGlass });
    // Near town the camera slides, and a falling rig can pass a finger that rests above it. The thrusters stay on until it no longer falls.
    const keepsBraking = fallSpeed > 0 && press.controls.up && distance(press.brakeAt, press.at) < NEAR * rig.tile;
    const isWaiting = press.lifted === null && press.age < secondsToWait(press);
    const rests = press.wasInPair ? RESTS : NO_INPUT;
    if (isWaiting && !keepsBraking && fallSpeed <= HARD_FALL) return rests;
    if (!keepsBraking && !press.isMissed) {
      const isAiming = isOverGlass && !isStanding && (isSlamming || press.dig.kind === 'slam');
      press.controls = isAiming ? steerSlam(x, press) : steerControls(x, y, press.dig, press.controls);
      press.brakeAt = press.at;
    }
    // This can still be a pinch or a double-tap. Then it slows the fall for a moment, which does no harm, but it must not turn the rig.
    if (isWaiting) return { ...rests, up: press.controls.up };
    if (isMoving(press.controls)) this.count(press, isDigging, dt);
    else if (press.lifted !== null) { this.release(); return NO_INPUT; }
    this.show(press, rig);
    return { ...press.controls, byScreen: true };
  }

  /**
   * The ground that a finger digs in, or was about to, is over the head of the rig after a turn. If the rig falls up
   * then, that press is over, or the thrusters would hold the rig down where the finger still is. If it falls back, a
   * finger above it brakes the fall. Whatever the finger asked for before is the other way around now.
   */
  private turn(pull: Pull): void {
    if (pull === this.pull) return;
    this.pull = pull;
    const { press } = this;
    if (press) press.controls = NO_INPUT;
    if (!press || press.dig.kind === 'new' || press.dig.kind === 'off') return;
    if (pull < 0) this.release();
    else press.dig = OFF;
  }

  private count(press: Press, isDigging: boolean, dt: number): void {
    if (!isDigging) press.moved += dt;
    if (!press.isDone && (isDigging ? press.moved > 0 : press.moved >= (press.controls.up ? TAP_UP : TAP_SIDEWAYS))) {
      press.isDone = true;
      if (press.byFinger) this.presses += 1;
    }
    if (press.byFinger) this.seconds += dt;
    if (this.presses >= HABIT_PRESSES || this.seconds >= HABIT_SECONDS) this.hooks.onHabit();
  }

  /** Players with a thumb on each side press with one before they lift the other, or brush the screen with it. */
  private joinedBy(second: Press): void {
    const first = this.press;
    this.release();
    if (first && first.lifted === null) this.pair = { first, firstFrom: first.at, second, age: 0 };
  }

  private splitPair(e: PointerEvent): void {
    if (!this.pair || !this.isInPair(e)) return;
    const { first, second } = this.pair;
    this.pair = null;
    // The first one only goes on with what it did. If it did not steer yet, this can be a pinch that failed.
    const goesOn = first.pointer === e.pointerId ? second : first.age >= PINCH_WAIT && isMoving(first.controls) && first;
    if (goesOn) this.press = { ...goesOn, age: 0, wasInPair: true };
  }

  private isInPair({ pointerId }: PointerEvent): boolean {
    return this.pair?.first.pointer === pointerId || this.pair?.second.pointer === pointerId;
  }

  private watchPair(e: PointerEvent): void {
    if (!this.pair || !this.isInPair(e)) return;
    const { first, firstFrom, second } = this.pair;
    const [finger, from] = first.pointer === e.pointerId ? [first, firstFrom] : [second, second.from];
    follow(finger, e);
    if (distance(from, finger.at) > MAX_SLIP) this.pair = null;
  }

  private held(e: PointerEvent): Press | null {
    return this.press && this.press.lifted === null && this.press.pointer === e.pointerId ? this.press : null;
  }

  private isTapOnRig({ from, age, hasSlipped, moved }: Press): boolean {
    const { x, y, tile } = this.rig;
    return age <= MAX_TAP && !hasSlipped && moved === 0 && distance(from, { x, y }) < NEAR * tile;
  }

  private show(press: Press, rig: RigOnScreen): void {
    const { at, byFinger, lifted, dig, controls } = press;
    const { left, right, up, down } = controls;
    const willEnter = !press.isMissed && this.isTapOnRig(press) && this.hooks.canEnter();
    this.mark.hidden = lifted !== null;
    this.mark.classList.toggle('by-finger', byFinger);
    this.mark.classList.toggle('idle', (dig.kind === 'off' || (dig.kind === 'slam' && dig.phase === 'rest')) && !isMoving(controls) && !willEnter);
    this.mark.style.transform = `translate(${at.x}px, ${at.y}px)`;
    this.mark.style.setProperty('--fill', String(Math.round(waited(dig) * 100) / 100));
    const [dx, dy] = [Number(right) - Number(left), (Number(down) - Number(up)) * this.pull];
    this.arrow.hidden = dx === 0 && dy === 0;
    const angle = Math.atan2(dy, dx);
    const away = rig.tile * 0.8;
    this.arrow.style.transform =
      `translate(${rig.x + Math.cos(angle) * away}px, ${rig.y + Math.sin(angle) * away}px) rotate(${angle}rad) scale(${rig.tile / 40})`;
  }
}

function follow(press: Press, e: PointerEvent): void {
  press.at = { x: e.clientX, y: e.clientY };
  if (distance(press.from, press.at) > MAX_SLIP) press.hasSlipped = true;
}
