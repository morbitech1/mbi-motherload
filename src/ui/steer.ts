import { NO_INPUT, type Controls } from '../sim/state';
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
  readonly isFalling: boolean;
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
/** Seconds until a finger straight below the rig digs. It takes longer for one that slid there while it steered. */
const DIG_WAIT = 0.25;
const SLID_WAIT = 1;

/** How far a press is on its way to dig down. */
export type Dig =
  | { readonly kind: 'new' }
  | { readonly kind: 'off' }
  | { readonly kind: 'waiting'; readonly wait: number; readonly left: number }
  | { readonly kind: 'down' };

const OFF: Dig = { kind: 'off' };
const waitFor = (wait: number): Dig => ({ kind: 'waiting', wait, left: wait });
const degreesFromUp = (x: number, y: number): number => Math.abs(Math.atan2(x, -y)) * (180 / Math.PI);

/** What `dt` seconds more do to a dig. x and y are the finger's distance from the rig in tiles, and y grows downward. */
export function nextDig(dig: Dig, x: number, y: number, dt: number): Dig {
  if (Math.hypot(x, y) < (dig.kind === 'down' ? ARRIVED : NEAR)) return OFF;
  const fromDown = 180 - degreesFromUp(x, y);
  switch (dig.kind) {
    case 'new': return fromDown <= DIG_IN ? waitFor(DIG_WAIT) : OFF;
    case 'off': return fromDown <= DIG_IN ? waitFor(SLID_WAIT) : dig;
    case 'waiting':
      if (fromDown > DIG_IN + DIG_WOBBLE) return OFF;
      return dig.left > dt ? { ...dig, left: dig.left - dt } : { kind: 'down' };
    case 'down': return fromDown > DIG_OUT ? OFF : dig;
    default: {
      const _exhaustive: never = dig;
      return _exhaustive;
    }
  }
}

/** Turns the finger's place into the same controls as the arrow keys. `before` is what it asked for in the last frame. */
export function steerControls(x: number, y: number, dig: Dig, before: Controls = NO_INPUT): Controls {
  if (dig.kind === 'down') return { ...NO_INPUT, down: true };
  if (dig.kind === 'waiting' || Math.hypot(x, y) < (isMoving(before) ? ARRIVED : NEAR)) return NO_INPUT;
  const fromUp = degreesFromUp(x, y);
  const wasSideways = before.left || before.right;
  const sideways = fromUp > UP_ONLY - (wasSideways ? STEADY : 0) && fromUp < 180 - (wasSideways ? DIG_IN : BESIDE);
  return { left: sideways && x < 0, right: sideways && x > 0, up: fromUp < UP + (before.up ? STEADY : 0), down: false };
}

const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const isMoving = (c: Controls): boolean => c.left || c.right || c.up || c.down;

/** Seconds before a finger steers, because it can be the first one of a pinch. */
const PINCH_WAIT = 0.08;
/** A tap steers for at least this many seconds. That is enough to dig the tile next to the rig, or for a small hop. */
const TAP_SIDEWAYS = 0.15;
const TAP_UP = 0.25;
/** A tap during a dig counts after it, unless that takes more seconds than this. */
const REMEMBER = 0.8;
/** Most seconds of a tap on the rig. */
const MAX_TAP = 0.3;
/** Most seconds that two thumbs are down together when one takes over from the other. */
const TAKE_OVER = 0.4;
/** After this many presses or seconds, the player steers this way on purpose. */
const HABIT_PRESSES = 3;
const HABIT_SECONDS = 3;

interface Press {
  readonly pointer: number;
  readonly byFinger: boolean;
  readonly from: Point;
  at: Point;
  hasSlipped: boolean;
  age: number;
  /** Seconds since the finger lifted, or null while it is down. */
  lifted: number | null;
  /** Seconds of steering, without those in which the rig was busy digging. */
  moved: number;
  /** Whether the press has done what a tap does. */
  isDone: boolean;
  dig: Dig;
  controls: Controls;
  /** Where the finger was when the rig began to fall. */
  brakeAt: Point;
}

const newPress = (e: PointerEvent, byFinger: boolean, dig: Dig): Press => {
  const at = { x: e.clientX, y: e.clientY };
  return { pointer: e.pointerId, byFinger, from: at, at, hasSlipped: false, age: 0, lifted: null, moved: 0, isDone: false, dig, controls: NO_INPUT, brakeAt: at };
};

interface Hooks {
  readonly isPlaying: () => boolean;
  /** Whether a press now is the second click of a double-click that closed a menu. */
  readonly isSecondClick: () => boolean;
  readonly onTapRig: () => void;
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
  /** Two fingers that both rest on the game. The second one steers if the first one soon lifts, and neither has moved. */
  private pair: { readonly first: Press; readonly second: Press } | null = null;
  private rig: RigOnScreen = { x: 0, y: 0, tile: 1 };
  /** Whether the last press came from a finger or a pen. */
  private byFinger = false;
  private presses = 0;
  private seconds = 0;

  constructor(canvas: HTMLElement, private readonly hooks: Hooks) {
    this.release();
    canvas.addEventListener('pointerdown', (e) => {
      this.byFinger = e.pointerType !== 'mouse';
      // A second finger zooms, so nothing steers until all are up.
      if (!e.isPrimary) { this.joinedBy(newPress(e, true, OFF)); return; }
      if (e.button !== 0 || !hooks.isPlaying()) return;
      this.pair = null;
      this.press = newPress(e, this.byFinger, { kind: 'new' });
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
      this.watchPair(e);
      if (this.pair?.first.pointer === e.pointerId) this.press = { ...this.pair.second, age: 0 };
      this.pair = null;
      const press = this.held(e);
      if (!press) return;
      follow(press, e);
      if (this.isTapOnRig(press)) { this.release(); hooks.onTapRig(); }
      else if (press.isDone) this.release();
      else press.lifted = 0;
    });
    for (const kind of ['pointercancel', 'lostpointercapture'] as const) {
      canvas.addEventListener(kind, (e) => { if (this.held(e) || this.isInPair(e)) this.release(); });
    }
    // The browser's own click would come late, and land in a menu that just opened.
    canvas.addEventListener('touchend', (e) => e.preventDefault());
    canvas.addEventListener('contextmenu', (e) => {
      // A long press must not open the browser's menu. That menu takes the mouse away.
      if (this.byFinger) e.preventDefault();
      else this.release();
    });
    window.addEventListener('pointerdown', (e) => {
      if (!(e.target instanceof Element) || !e.target.closest('.stick')) return;
      this.release();
      this.forgetHabit();
    }, { capture: true });
    window.addEventListener('blur', () => this.release());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.release(); });
  }

  /** Lets go. A finger that still rests on the game then does nothing until it presses again. */
  release(): void {
    this.press = null;
    this.pair = null;
    for (const mark of this.marks) mark.hidden = true;
  }

  forgetHabit(): void { this.presses = 0; this.seconds = 0; }

  /** What the press asks for in the next `dt` seconds. */
  update(rig: RigOnScreen, { isDigging, isFalling }: RigMotion, dt: number): Controls {
    this.rig = rig;
    if (this.pair && (this.pair.second.age += dt) > TAKE_OVER) this.pair = null;
    const { press } = this;
    if (!press) return NO_INPUT;
    if (this.hooks.isSecondClick()) {
      if (press.lifted !== null) this.release();
      return NO_INPUT;
    }
    if (press.lifted !== null) {
      press.lifted += dt;
      if (press.isDone || press.lifted > REMEMBER) { this.release(); return NO_INPUT; }
    }
    press.age += dt;
    const x = (press.at.x - rig.x) / rig.tile;
    const y = (press.at.y - rig.y) / rig.tile;
    press.dig = nextDig(press.dig, x, y, dt);
    if (press.byFinger && press.lifted === null && press.age < PINCH_WAIT) return NO_INPUT;
    // Near town the camera slides, and a falling rig can pass a finger that rests above it. The thrusters stay on until it no longer falls.
    const brakes = isFalling && press.controls.up && distance(press.brakeAt, press.at) < NEAR * rig.tile;
    if (!brakes) {
      press.controls = steerControls(x, y, press.dig, press.controls);
      press.brakeAt = press.at;
    }
    if (isMoving(press.controls)) this.count(press, isDigging, dt);
    else if (press.lifted !== null) this.release();
    if (this.press) this.show(press, rig);
    return press.controls;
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

  /** Players with a thumb on each side press with one before they lift the other. Without a pinch, that is a new press. */
  private joinedBy(second: Press): void {
    const first = this.press;
    this.release();
    if (first && first.lifted === null) this.pair = { first: { ...first, from: first.at, hasSlipped: false }, second };
  }

  private isInPair({ pointerId }: PointerEvent): boolean {
    return this.pair?.first.pointer === pointerId || this.pair?.second.pointer === pointerId;
  }

  private watchPair(e: PointerEvent): void {
    if (!this.pair || !this.isInPair(e)) return;
    const finger = this.pair.first.pointer === e.pointerId ? this.pair.first : this.pair.second;
    follow(finger, e);
    if (finger.hasSlipped) this.pair = null;
  }

  private held(e: PointerEvent): Press | null {
    return this.press && this.press.lifted === null && this.press.pointer === e.pointerId ? this.press : null;
  }

  private isTapOnRig({ from, age, hasSlipped, moved }: Press): boolean {
    const { x, y, tile } = this.rig;
    return age <= MAX_TAP && !hasSlipped && moved === 0 && !this.hooks.isSecondClick() && distance(from, { x, y }) < NEAR * tile;
  }

  private show({ at, byFinger, lifted, dig, controls: { left, right, up, down } }: Press, rig: RigOnScreen): void {
    this.mark.hidden = lifted !== null;
    this.mark.classList.toggle('by-finger', byFinger);
    this.mark.style.transform = `translate(${at.x}px, ${at.y}px)`;
    this.mark.style.setProperty('--fill', dig.kind === 'waiting' ? (1 - dig.left / dig.wait).toFixed(2) : dig.kind === 'down' ? '1' : '0');
    const [dx, dy] = [Number(right) - Number(left), Number(down) - Number(up)];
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
