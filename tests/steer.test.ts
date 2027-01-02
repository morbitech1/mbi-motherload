// @vitest-environment jsdom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUT, RIG, WORLD } from '../src/config';
import { ACHIEVEMENT_IDS, ACHIEVEMENTS } from '../src/data/achievements';
import { BUILDINGS } from '../src/data/buildings';
import { Input } from '../src/input';
import { CHOIR, hurtBell } from '../src/sim/choir';
import { KEEPER } from '../src/sim/keeper';
import { sightAt } from '../src/sim/sight';
import { NO_INPUT, wreck, type Controls, type Game } from '../src/sim/state';
import { CELL, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { nextDig, steerControls, type Dig } from '../src/ui/steer';
import { coveredByControls, joypadIsAway, joypadSide, loadJoypad, loadSide } from '../src/ui/touch';
import { choirOf, keeperOf, listenerOf, plainGame, putInCell } from './helpers';
import { begin, button, currentGame, down, menuTitle, mouseClick, play, playHalfStep, playSlowFrame, reload, rigOnScreen, tap, up } from './page';

let game: Game;
/** The page's clock. It decides what counts as a double-click. */
let clock = 50_000;
vi.spyOn(performance, 'now').mockImplementation(() => clock);
function pass(seconds: number): void {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {
    clock += 1000 / 60;
    play(1 / 60 - 1e-9);
  }
}

function find(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
}
const isShown = (selector: string): boolean => {
  const { display, visibility } = getComputedStyle(find(selector));
  return display !== 'none' && visibility !== 'hidden' && !find(selector).hidden;
};

type Kind = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';
const FINGER = { pointerId: 11, pointerType: 'touch', isPrimary: true };
const SECOND = { pointerId: 12, pointerType: 'touch', isPrimary: false };
const MOUSE = { pointerId: 1, pointerType: 'mouse', isPrimary: true, buttons: 1 };

/** Sends what a browser sends for a finger or a mouse that is this many tiles from the rig on the screen. */
function point(kind: Kind, x: number, y: number, who: PointerEventInit = FINGER, target = find('#game')): void {
  const rig = rigOnScreen();
  const at = { clientX: rig.x + x * rig.tile, clientY: rig.y + y * rig.tile };
  target.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, ...at, ...who, ...(kind === 'pointerup' ? { buttons: 0 } : {}) }));
}
/** A finger that stays where it is on the glass, also when the rig moves on the screen. */
function resting(x: number, y: number, who: PointerEventInit = FINGER): PointerEventInit {
  const rig = rigOnScreen();
  return { ...who, clientX: rig.x + x * rig.tile, clientY: rig.y + y * rig.tile };
}
const press = (x: number, y: number, who?: PointerEventInit): void => point('pointerdown', x, y, who);
const slide = (x: number, y: number, who?: PointerEventInit): void => point('pointermove', x, y, who);
const lift = (x = 0, y = 0, who?: PointerEventInit): void => point('pointerup', x, y, who);
/** A press that lifts where it landed. */
function shortTap(x: number, y: number, seconds = 0.08, who?: PointerEventInit): void {
  press(x, y, who);
  pass(seconds);
  point('pointerup', x, y, who);
}
/** A finger on a button over the game, with the touch events that the page listens for. */
function tapOn(target: HTMLElement): void {
  target.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40);
  const finger = { changedTouches: [{ identifier: 7, clientX: 50, clientY: 20 }], touches: [] };
  for (const kind of ['touchstart', 'touchend']) target.dispatchEvent(Object.assign(new Event(kind, { bubbles: true, cancelable: true }), finger));
}
const touchScreen = (): void => tapOn(document.body);
const isDug = (x: number, y: number): boolean => getCell(game.world, x, y) === CELL.empty;

/** On top of plain soil, with nothing in the way. */
function onTop(x = 20.5): void {
  Object.assign(game.rig, { x, y: -0.36, vx: 0, vy: 0, action: { kind: 'free' } });
  pass(1.5);
}
/** In a cell of its own, with soil on all sides. */
function inCell(x = 20, y = 30): void {
  putInCell(game, x, y);
  pass(1.5);
}

function start(): void {
  localStorage.clear();
  loadJoypad(localStorage);
  loadSide(localStorage);
  for (const who of [FINGER, SECOND, MOUSE]) point('pointercancel', 0, 0, who);
  find('.stick').getBoundingClientRect = () => new DOMRect(); // Out of the way, wherever a test puts it.
  // Using the joypad starts the count of presses on the game again.
  for (const kind of ['pointerdown', 'pointercancel'] as const) point(kind, 0, 0, FINGER, find('.stick'));
  clock += 2000;
  game = begin(plainGame());
  game.rig.fuel = 10;
  touchScreen();
  pass(0.5);
}

describe('the direction of a press', () => {
  const at = (degrees: number, distance = 3): [number, number] => [Math.sin(degrees * Math.PI / 180) * distance, -Math.cos(degrees * Math.PI / 180) * distance];
  const OFF: Dig = { kind: 'off' };
  const WAITING: Dig = { kind: 'waiting', left: 0.1, inAir: 0 };
  /** A rig that stands, and a finger that moves. */
  const MOVES = { isStanding: true, isOnBoss: false, canSlam: false, moved: 100 };
  const read = (degrees: number, before?: Controls): Controls => steerControls(...at(degrees), OFF, before);

  it.each([
    ['up', 0, { up: true }],
    ['up, a little to the right', 20, { up: true }],
    ['up and to the right', 45, { up: true, right: true }],
    ['up and to the left', -45, { up: true, left: true }],
    ['right', 90, { right: true }],
    ['left', -90, { left: true }],
    ['right, a little too high', 70, { right: true }],
    ['below and to the right', 135, { right: true }],
    ['below and to the left', -140, { left: true }],
    ['almost straight down', 155, {}],
    ['straight down', 180, {}],
  ])('reads %s', (_, degrees, on) => {
    expect(read(degrees)).toEqual({ ...NO_INPUT, ...on });
  });

  it('never asks to go down and sideways at once, and never down without a dig that is on', () => {
    for (let degrees = -180; degrees < 180; degrees += 3) {
      expect(read(degrees).down).toBe(false);
      expect(steerControls(...at(degrees), WAITING)).toEqual(NO_INPUT);
      expect(steerControls(...at(degrees), { kind: 'down' })).toEqual({ ...NO_INPUT, down: true });
    }
  });

  it('does nothing right at the rig', () => {
    for (let degrees = -180; degrees < 180; degrees += 15) {
      expect(steerControls(...at(degrees, 0.45), OFF)).toEqual(NO_INPUT);
      expect(nextDig({ kind: 'new' }, ...at(degrees, 0.45), 0.02, MOVES)).toEqual(OFF);
    }
    expect(steerControls(...at(90, 0.55), OFF).right).toBe(true);
  });

  it('holds on to a direction a little longer, so a finger on a border does not switch it on and off', () => {
    const [right, upRight] = [{ ...NO_INPUT, right: true }, { ...NO_INPUT, right: true, up: true }];
    expect(read(65)).toEqual(right);
    expect(read(65, upRight)).toEqual(upRight);
    expect(read(70, upRight)).toEqual(right);
    expect(read(22).right).toBe(false);
    expect(read(22, upRight).right).toBe(true);
    expect(read(152, right)).toEqual(right);
    expect(read(162, right)).toEqual(NO_INPUT);
    expect(steerControls(...at(90, 0.4), OFF, right)).toEqual(right);
    expect(steerControls(...at(90, 0.25), OFF, right)).toEqual(NO_INPUT);
  });

  /** Holds a finger at an angle and says after how many seconds it digs down. */
  const secondsTo = (dig: Dig, degrees: number): number => {
    let state = dig;
    for (let t = 0; t < 3; t += 0.01) {
      state = nextDig(state, ...at(degrees), 0.01, MOVES);
      if (state.kind === 'down') return t;
    }
    return Infinity;
  };

  it('is down only within 20 degrees, and never for a finger that slid there', () => {
    for (const degrees of [180, 165, -165]) {
      expect(secondsTo({ kind: 'new' }, degrees)).toBeCloseTo(0.25, 1);
      expect(secondsTo(OFF, degrees)).toBe(Infinity);
    }
    for (const degrees of [155, -155, 135, 90, 0]) expect(secondsTo({ kind: 'new' }, degrees)).toBe(Infinity);
  });

  it('stays down while the finger wobbles, and ends when it clearly leaves', () => {
    expect(nextDig(WAITING, ...at(154), 0.02, MOVES).kind).toBe('waiting');
    expect(nextDig(WAITING, ...at(148), 0.02, MOVES)).toEqual(OFF);
    expect(nextDig({ kind: 'down' }, ...at(142), 0.02, MOVES).kind).toBe('down');
    expect(nextDig({ kind: 'down' }, ...at(135), 0.02, MOVES)).toEqual(OFF);
  });

  it('stays down for a finger so close to the rig that a small wobble changes the angle a lot', () => {
    expect(nextDig(WAITING, ...at(120, 0.6), 0.02, { isStanding: true, isOnBoss: false, canSlam: false, moved: 11 }).kind).toBe('waiting');
    expect(nextDig(WAITING, ...at(120, 0.6), 0.02, { isStanding: true, isOnBoss: false, canSlam: false, moved: 13 })).toEqual(OFF);
    expect(nextDig({ kind: 'down' }, ...at(120, 0.6), 0.02, { isStanding: true, isOnBoss: false, canSlam: false, moved: 22 }).kind).toBe('down');
    expect(nextDig({ kind: 'down' }, ...at(120, 0.6), 0.02, { isStanding: true, isOnBoss: false, canSlam: false, moved: 26 })).toEqual(OFF);
    expect(nextDig({ kind: 'new' }, ...at(150), 0.02, { isStanding: true, isOnBoss: false, canSlam: false, moved: 0 })).toEqual(OFF);
  });

  it('is a slam at once for a press within 36 degrees under a rig in the air of the fight with the Understudy, and ends when the rig stands', () => {
    const inAir = { ...MOVES, isStanding: false, canSlam: true, isOverGlass: true };
    for (const degrees of [180, 150, -146]) {
      const slams = nextDig({ kind: 'new' }, ...at(degrees), 0.02, inAir);
      expect(slams.kind, `${degrees}`).toBe('slam');
      // The rig flies past the finger, and it still counts.
      expect(nextDig(slams, ...at(0), 0.02, inAir).kind).toBe('slam');
      expect(nextDig(slams, ...at(degrees), 0.02, { ...inAir, isStanding: true })).toEqual(OFF);
    }
    for (const degrees of [140, -140, 90, 0]) expect(nextDig({ kind: 'new' }, ...at(degrees), 0.02, inAir), `${degrees}`).toEqual(OFF);
    expect(nextDig({ kind: 'new' }, ...at(180), 0.02, { ...inAir, isStanding: true }).kind).toBe('waiting');
    expect(nextDig({ kind: 'new' }, ...at(180), 0.02, { ...inAir, isOverGlass: false }).kind).toBe('waiting');
  });

  describe('of a rig on a boss', () => {
    const DRILLS: Dig = { kind: 'boss' };
    const STATES: readonly Dig[] = [{ kind: 'new' }, OFF, WAITING, { kind: 'down' }, DRILLS];
    const ON_BOSS = { ...MOVES, isOnBoss: true };

    it('is down at once for any finger below the rig, also for one that slid there or came with the rig', () => {
      for (const dig of STATES) {
        for (const degrees of [180, 150, -146]) expect(nextDig(dig, ...at(degrees), 0.02, ON_BOSS), `${dig.kind} ${degrees}`).toEqual(DRILLS);
      }
      expect(steerControls(...at(170), DRILLS)).toEqual({ ...NO_INPUT, down: true });
    });

    it('leaves the sides and the way up free, and is down for a finger on the rig, which cannot steer', () => {
      for (const dig of STATES) {
        for (const degrees of [135, -135, 90, 45, 0]) {
          const next = nextDig(dig, ...at(degrees), 0.02, ON_BOSS);
          expect(next, `${dig.kind} ${degrees}`).toEqual(OFF);
          expect(steerControls(...at(degrees), next)).toEqual(read(degrees));
          expect(read(degrees)).not.toEqual(NO_INPUT);
        }
        for (const degrees of [180, 90, 0]) expect(nextDig(dig, ...at(degrees, 0.45), 0.02, ON_BOSS), `${dig.kind} ${degrees}`).toEqual(DRILLS);
      }
      // A finger on the border does not switch it on and off.
      expect(nextDig(DRILLS, ...at(140), 0.02, ON_BOSS)).toEqual(DRILLS);
      expect(nextDig(OFF, ...at(140), 0.02, ON_BOSS)).toEqual(OFF);
    });

    it('goes on for a finger that rests, wherever the throat of the Listener takes the rig', () => {
      const rests = { ...ON_BOSS, moved: 20 };
      for (const degrees of [135, -120, 90, -90]) {
        for (const dig of [DRILLS, { kind: 'down' }] as const) expect(nextDig(dig, ...at(degrees), 0.02, rests), `${dig.kind} ${degrees}`).toEqual(DRILLS);
        for (const dig of [OFF, WAITING, { kind: 'new' }] as const) expect(nextDig(dig, ...at(degrees), 0.02, rests), `${dig.kind} ${degrees}`).toEqual(OFF);
        expect(nextDig(DRILLS, ...at(degrees), 0.02, { ...ON_BOSS, moved: 30 })).toEqual(OFF);
      }
    });

    it('is over for good when the boss is gone from below the rig', () => {
      for (const isStanding of [true, false]) expect(nextDig(DRILLS, ...at(180), 0.02, { ...MOVES, isStanding })).toEqual(OFF);
      expect(secondsTo(DRILLS, 180)).toBe(Infinity);
    });
  });
});

describe('steering on the game', () => {
  beforeEach(start);

  it('drives toward the finger, follows it, and stops when it lifts', () => {
    onTop();
    const { x } = game.rig;
    press(3, 0);
    pass(0.5);
    expect(game.rig.x).toBeGreaterThan(x + 0.8);
    slide(-3, 0);
    pass(0.6);
    expect(game.rig.vx).toBeLessThan(-3);
    lift(-3, 0);
    pass(0.5);
    expect(game.rig.vx).toBe(0);
  });

  it('flies up, and up and sideways', () => {
    onTop();
    const { x } = game.rig;
    press(0, -4);
    pass(0.4);
    expect(game.rig).toMatchObject({ thrusting: true, vx: 0 });
    slide(4, -4);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    expect(game.rig.x).toBeGreaterThan(x + 0.3);
    expect(game.rig.y).toBeLessThan(-1);
  });

  it('only drives when the finger is below and to the side', () => {
    onTop();
    press(3, 3);
    pass(1.5);
    expect(game.rig.x).toBeGreaterThan(24);
    expect(game.stats.tilesDug).toBe(0);
  });

  it('digs sideways when it pushes against a wall', () => {
    inCell();
    press(-3, 0.3);
    pass(1.2);
    expect(isDug(19, 30)).toBe(true);
    expect(isDug(20, 31)).toBe(false);
  });

  it('works the direction out again while the camera stands still and the rig moves', () => {
    onTop(1);
    press(0, 0);
    lift();
    // The camera stops at the edge of the world, so the rig comes to the finger and stops there.
    press(3, 0);
    const { x } = rigOnScreen();
    const goal = x + 3 * rigOnScreen().tile;
    pass(3);
    expect(Math.abs(rigOnScreen().x - goal)).toBeLessThan(rigOnScreen().tile);
    expect(game.rig.vx).toBe(0);
  });

  it('keeps braking when the camera carries a falling rig past the finger', () => {
    onTop();
    for (let y = 0; y < 14; y++) setCell(game.world, 20, y, CELL.empty);
    Object.assign(game.rig, { y: 1, vy: 8, grounded: false });
    pass(0.02);
    const finger = rigOnScreen().y - 1.4 * rigOnScreen().tile;
    press(0.1, -1.4);
    pass(0.1);
    let hasPassed = false;
    while (game.rig.vy > 0) {
      expect(game.rig).toMatchObject({ thrusting: true, driving: false, grounded: false });
      hasPassed ||= rigOnScreen().y < finger - 5;
      pass(1 / 60);
    }
    expect(hasPassed).toBe(true);
    // With the fall over, the finger below it no longer asks for the thrusters.
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
  });

  /** Lets the rig fall in a wide pit until it is this fast. */
  function fallAt(speed: number): void {
    onTop();
    for (let x = 14; x < 28; x++) for (let y = 0; y < 20; y++) setCell(game.world, x, y, CELL.empty);
    Object.assign(game.rig, { x: 20.5, y: 1, vy: speed, grounded: false });
    pass(0.02);
  }

  it('brakes at once when the rig falls so fast that the landing would hurt, but turns to the side only after the wait', () => {
    fallAt(11);
    press(2, -2);
    pass(0.02);
    expect(game.rig).toMatchObject({ thrusting: true, vx: 0 });
    pass(0.03);
    expect(game.rig).toMatchObject({ thrusting: true, vx: 0 });
    pass(0.1);
    expect(game.rig.thrusting).toBe(true);
    expect(game.rig.vx).toBeGreaterThan(0);
  });

  it('does not let go of the thrusters once the fall is slower', () => {
    fallAt(8.2);
    press(0, -2);
    for (let i = 0; i < 12; i++) {
      pass(1 / 60);
      expect(game.rig.thrusting, String(i)).toBe(true);
    }
    expect(game.rig.vy).toBeLessThan(7);
  });

  it.each([['above the rig and slow', 4, 0, -2], ['beside the rig', 11, 2, 0], ['below the rig', 11, 0, 2]] as const)(
    'waits as always during a fall when the press is %s', (_, speed, x, y) => {
      fallAt(speed);
      press(x, y);
      pass(0.06);
      expect(game.rig).toMatchObject({ thrusting: false, vx: 0 });
    });

  it('stops braking when the finger itself goes elsewhere', () => {
    onTop();
    for (let y = 0; y < 14; y++) setCell(game.world, 20, y, CELL.empty);
    Object.assign(game.rig, { y: 1, vy: 8, grounded: false });
    press(0, -2);
    pass(0.15);
    expect(game.rig.thrusting).toBe(true);
    slide(3, 1);
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
  });

  it.each([
    ['the phone takes the touch away', () => point('pointercancel', 0, -4)],
    ['the browser takes the finger to something else', () => find('#game').dispatchEvent(new PointerEvent('lostpointercapture', FINGER))],
  ])('lets go when %s, until the next press', (_, interrupt) => {
    onTop();
    press(0, -4);
    pass(0.3);
    expect(game.rig.thrusting).toBe(true);
    interrupt();
    slide(0, -4);
    pass(0.1);
    expect(game.rig.thrusting).toBe(false);
    press(0, -4);
    pass(0.3);
    expect(game.rig.thrusting).toBe(true);
  });

  it.each([
    ['the page goes to the background', () => {
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      hidden.mockRestore();
    }],
    ['the window loses the focus', () => window.dispatchEvent(new Event('blur'))],
    ['the page closes', () => window.dispatchEvent(new Event('pagehide'))],
  ])('lets go when %s, which also pauses', (_, leave) => {
    onTop();
    press(0, -4);
    pass(0.3);
    leave();
    expect(menuTitle()).toBe('Paused');
    expect(isShown('.steer-mark')).toBe(false);
    slide(0, -5);
    tap('Escape');
    slide(0, -4);
    pass(0.1);
    expect(game.rig.thrusting).toBe(false);
    lift(0, -4);
    press(0, -4);
    pass(0.3);
    expect(game.rig.thrusting).toBe(true);
  });

  it('shows where the finger is and where the rig goes, and takes no touches with that', () => {
    onTop();
    expect(isShown('.steer-mark')).toBe(false);
    press(4, 0);
    pass(0.3);
    const rig = rigOnScreen();
    for (const mark of ['.steer-mark', '.steer-arrow']) expect(isShown(mark)).toBe(true);
    expect(find('.steer-mark').classList.contains('by-finger')).toBe(true);
    expect(find('.steer-mark').style.getPropertyValue('--fill')).toBe('0');
    const [, x, y, angle] = /translate\(([\d.]+)px, ([\d.]+)px\) rotate\(([-\d.]+)rad\)/.exec(find('.steer-arrow').style.transform)?.map(Number) ?? [];
    // Next to the rig, but not on it.
    expect(x).toBeGreaterThan(rig.x + 0.5 * rig.tile);
    expect(x).toBeLessThan(rig.x + 1.2 * rig.tile);
    expect(y).toBeCloseTo(rig.y, 0);
    expect(angle).toBe(0);
    for (const mark of ['.steer-mark', '.steer-arrow']) expect(getComputedStyle(find(mark)).pointerEvents).toBe('none');
    lift(4, 0);
    pass(0.1);
    for (const mark of ['.steer-mark', '.steer-arrow']) expect(isShown(mark)).toBe(false);
  });

  it('shows another ring while a press does nothing', () => {
    const isIdle = (): boolean => find('.steer-mark').classList.contains('idle');
    const look = (): string => { const { opacity, borderTopStyle } = getComputedStyle(find('.steer-mark'), '::before'); return `${opacity} ${borderTopStyle}`; };
    onTop();
    press(3, 0);
    pass(0.2);
    expect(isIdle()).toBe(false);
    const usual = look();
    lift(3, 0);
    pass(0.5);
    // Just beside the way down.
    press(1.5, 3);
    pass(0.2);
    expect(isIdle()).toBe(true);
    expect(look()).not.toBe(usual);
    slide(3, 0);
    pass(0.05);
    expect(isIdle()).toBe(false);
    lift(3, 0);
    Object.assign(game.rig, { y: -3, vx: 0, vy: 0, grounded: false });
    pass(0.02);
    press(0, 3);
    pass(0.1);
    expect(isIdle()).toBe(false);
    for (let i = 0; i < 8; i++) { pass(0.2); expect(isIdle(), String(i)).toBe(true); }
    expect(game.rig.grounded).toBe(true);
    lift(0, 3);
    press(0, 2);
    pass(0.1);
    expect(isIdle()).toBe(false);
    pass(0.3);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
    expect(isIdle()).toBe(false);
  });

  it('opens no menu of the browser after a long press, and stops the click that would follow', () => {
    press(3, 0);
    for (const kind of ['contextmenu', 'touchend']) {
      const event = Object.assign(new Event(kind, { bubbles: true, cancelable: true }), { changedTouches: [], touches: [] });
      find('#game').dispatchEvent(event);
      expect(event.defaultPrevented, kind).toBe(true);
    }
    pass(0.3);
    expect(game.rig.vx).toBeGreaterThan(1);
  });
});

describe('a press at a point that the lamp does not reach', () => {
  beforeAll(() => { start(); playHalfStep(); });

  /** Where the rig goes and what the ring shows, frame by frame, 1,500 m down. */
  function ride(lamp: number, x: number, y: number): readonly unknown[] {
    start();
    game.upgrades.lamp = lamp;
    inCell(20, 300);
    expect(sightAt(game, Math.floor(game.rig.x + x), Math.floor(game.rig.y + y))).toBe(lamp === 0 ? 'unseen' : 'lit');
    press(x, y);
    const mark = find('.steer-mark');
    return Array.from({ length: 60 }, () => {
      pass(1 / 60);
      const { rig } = game;
      const ring = mark.hidden ? 'hidden' : `${mark.className} ${mark.style.getPropertyValue('--fill')}`;
      return [rig.x, rig.y, rig.action.kind, ring, find('.steer-arrow').hidden];
    });
  }

  it.each([[4, 0], [-4, 0.2], [0.3, -4], [3, -3], [2, 2.6], [0, 3.2]])('steers like one in the light: %d, %d', (x, y) => {
    const dark = ride(0, x, y);
    expect(dark.at(-1)).not.toEqual(dark[0]);
    expect(dark).toEqual(ride(5, x, y));
  });

  it('shows nothing of the ground there', () => {
    const frames = ride(0, 1.5, 2.9);
    expect(frames.at(-1)).toEqual([20.5, 300.64, 'free', 'steer-mark by-finger idle 0', true]);
    const [x, y] = [Math.floor(20.5 + 1.5), Math.floor(300.64 + 2.9)];
    expect(sightAt(game, x, y)).toBe('unseen');
    const pressed = game.seen.slice();
    lift(1.5, 2.9);
    start();
    inCell(20, 300);
    pass(1);
    expect(pressed).toEqual(game.seen);
  });
});

describe('a short tap on the game', () => {
  beforeEach(start);

  it('digs the tile next to the rig, and only that one', () => {
    inCell();
    shortTap(1, 0);
    pass(3);
    expect(isDug(21, 30)).toBe(true);
    expect(game.stats.tilesDug).toBe(1);
    // At a wall, a fast drill is done before the tap is.
    game.upgrades.drill = 3;
    game.rig.x = 21.64;
    shortTap(1, 0, 0.03);
    pass(3);
    expect(game.stats.tilesDug).toBe(2);
  });

  it('moves the rig by about a tile', () => {
    onTop();
    for (const side of [1, -1]) {
      const { x } = game.rig;
      shortTap(2 * side, 0, 0.03);
      pass(1);
      expect((game.rig.x - x) * side).toBeGreaterThan(0.6);
      expect((game.rig.x - x) * side).toBeLessThan(1.1);
    }
  });

  it('makes the rig hop', () => {
    onTop();
    shortTap(0, -2, 0.03);
    let top = 0;
    for (let i = 0; i < 40; i++) { pass(1 / 60); top = Math.min(top, game.rig.y); }
    expect(top).toBeLessThan(-0.8);
    pass(1);
    expect(game.rig.grounded).toBe(true);
  });

  it('does nothing right below the rig', () => {
    onTop();
    shortTap(0, 2);
    pass(1.5);
    expect(game.stats.tilesDug).toBe(0);
    expect(game.rig.x).toBeCloseTo(20.5);
  });

  it('counts after the dig when the drill is busy, but not after a long one', () => {
    inCell();
    shortTap(1, 0);
    pass(0.5);
    expect(game.rig.action.kind).toBe('digging');
    shortTap(1, 0);
    pass(3);
    expect(game.stats.tilesDug).toBe(2);
    shortTap(1, 0);
    pass(0.15);
    const { action } = game.rig;
    if (action.kind !== 'digging') throw new Error('not digging');
    game.rig.action = { ...action, duration: 2 };
    shortTap(1, 0);
    pass(4);
    expect(game.stats.tilesDug).toBe(3);
  });

  it('counts after Short cut too', () => {
    inCell();
    game.bossesBeaten = 3;
    game.rig.facing = 1;
    tap('KeyE');
    pass(0.05);
    expect(game.rig.action.kind).toBe('charging');
    shortTap(1, 0);
    pass(2);
    expect(game.stats.tilesDug).toBe(CUT.tiles + 1);
  });

  it.each([
    ['down', 0, 1.6, 0.28],
    ['down', 0, 1.6, 0.35],
    ['down', 0, 1.6, 0.7],
    ['sideways', 1.6, 0, 0.35],
    ['sideways', 1.6, 0, 0.7],
  ] as const)('is not what a longer press during a dig leaves behind (%s, %d x %d, %d s)', (_, x, y, held) => {
    inCell();
    shortTap(1, 0);
    pass(0.3);
    const { action } = game.rig;
    if (action.kind !== 'digging') throw new Error('not digging');
    game.rig.action = { ...action, duration: action.elapsed + held + 0.1 };
    const finger = resting(x, y);
    press(0, 0, finger);
    pass(held);
    // Down, the ring is full by now, so the rig would dig if the finger stayed.
    if (y > 0) expect(find('.steer-mark').style.getPropertyValue('--fill')).toBe('1');
    lift(0, 0, finger);
    expect(game.stats.tilesDug).toBe(0);
    pass(4);
    expect(game.stats.tilesDug).toBe(1);
  });
});

describe('digging down with a press', () => {
  beforeEach(() => { start(); onTop(); });
  const fill = (): number => Number(find('.steer-mark').style.getPropertyValue('--fill'));

  it('needs a finger that lands right below the rig and stays there', () => {
    press(0.3, 3);
    pass(0.1);
    expect(fill()).toBeGreaterThan(0.2);
    expect(fill()).toBeLessThan(0.7);
    pass(0.1);
    expect(game.rig.action.kind).toBe('free');
    expect(isShown('.steer-arrow')).toBe(false);
    pass(0.15);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
    expect(fill()).toBe(1);
    pass(2);
    expect(game.stats.tilesDug).toBeGreaterThan(1);
    lift(0.3, 3);
    pass(1.5);
    const { tilesDug } = game.stats;
    pass(1);
    expect(game.stats.tilesDug).toBe(tilesDug);
  });

  it('goes on while the finger wobbles, and never turns into digging sideways because of that', () => {
    press(0, 3);
    pass(0.02);
    for (let i = 0; i < 60; i++) {
      slide(i % 2 ? 1.2 : -1.2, 3);
      pass(0.05);
    }
    expect(game.stats.tilesDug).toBeGreaterThan(2);
    for (let y = 0; y < 4; y++) for (const x of [19, 21]) expect(isDug(x, y)).toBe(false);
  });

  it('does not start from a finger that slid there while it steered, until that presses again', () => {
    press(3, 0.5);
    pass(0.2);
    slide(0, 3);
    for (let t = 0; t < 3; t += 0.05) { pass(0.05); slide(0, 3); }
    expect(game.rig.vx).toBeCloseTo(0);
    expect(game.stats.tilesDug).toBe(0);
    expect(game.rig.action.kind).toBe('free');
    expect(fill()).toBe(0);
    lift(0, 3);
    press(0, 3);
    pass(0.3);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
  });

  it.each([2, 4])('does not start from a press that only says where to land, %d tiles up', (height) => {
    press(0, -6);
    while (game.rig.y > -0.36 - height) pass(0.02);
    lift(0, -6);
    pass(0.05);
    press(0, 2);
    pass(1.5);
    expect(game.rig.grounded).toBe(true);
    pass(2);
    expect(game.stats.tilesDug).toBe(0);
    expect(game.rig.action.kind).toBe('free');
    lift(0, 2);
    press(0, 2);
    pass(0.3);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
  });

  it('does not start from a press 0.2 s before the rig lands either', () => {
    Object.assign(game.rig, { y: -0.68, vy: 0, grounded: false });
    press(0, 2);
    let landed = 0;
    for (let t = 0; t < 0.5 && !landed; t += 1 / 60) { pass(1 / 60); if (game.rig.grounded) landed = t; }
    expect(landed).toBeGreaterThan(0.17);
    expect(landed).toBeLessThan(0.23);
    pass(1);
    expect(game.rig.action.kind).toBe('free');
    expect(game.stats.tilesDug).toBe(0);
  });

  it('counts only the time on the ground when the press comes just before the rig lands', () => {
    game.rig.y = -0.45;
    game.rig.grounded = false;
    press(0, 2);
    let landed = 0;
    for (let t = 0; t < 0.1 && !landed; t += 1 / 60) { pass(1 / 60); if (game.rig.grounded) landed = t; }
    expect(landed).toBeGreaterThan(0.05);
    pass(0.2);
    expect(game.rig.action.kind).toBe('free');
    pass(0.1);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
  });

  it.each([[0, 0.6, 0], [5, 0.6, 0], [5, 2, 0.7]])('also starts right after the rig drove at full speed, with engine %d, %d tiles below, with a wobble of %d', (engine, y, wobble) => {
    game.upgrades.engine = engine;
    onTop(12.5);
    press(5, 0);
    for (let t = 0; t < 0.8; t += 0.05) { pass(0.05); slide(5, 0); }
    lift(5, 0);
    expect(game.rig.vx).toBeGreaterThan(4);
    pass(0.05);
    const finger = resting(0, y);
    press(0, y);
    pass(0.15);
    slide(0, 0, { ...finger, clientX: (finger.clientX ?? 0) + wobble * rigOnScreen().tile });
    pass(0.2);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
  });

  /** Digs on with a fast drill, and says how many tiles that takes. */
  const digsIn = (seconds: number): number => {
    const before = game.stats.tilesDug;
    pass(seconds);
    return game.stats.tilesDug - before;
  };

  it.each([3, 4, 5])('goes on when the rig catches up with a finger that is close to it, with drill %d', (drill) => {
    game.upgrades.drill = drill;
    press(0, 0.6);
    const near = digsIn(1.5);
    lift();
    onTop(24.5);
    press(0, 3);
    expect(near).toBe(digsIn(1.5));
    expect(near).toBeGreaterThan(3);
  });

  it('goes on when the rig passes a finger that has wobbled more than that', () => {
    game.upgrades.drill = 5;
    const { tile } = rigOnScreen();
    const finger = resting(0, 1);
    press(0, 1);
    pass(0.4);
    slide(0, 0, { ...finger, clientX: (finger.clientX ?? 0) + 0.75 * tile });
    expect(0.75 * tile).toBeGreaterThan(24);
    expect(digsIn(1.5)).toBeGreaterThan(6);
  });

  it('goes on like the down key when it breaks into a cave', () => {
    const digThrough = (dig: () => void): { readonly dug: number; readonly hull: number } => {
      start();
      onTop();
      game.upgrades.drill = 3;
      for (let y = 4; y < 9; y++) for (let x = 19; x < 22; x++) setCell(game.world, x, y, CELL.empty);
      dig();
      return { dug: digsIn(3), hull: game.rig.hull };
    };
    const byKey = digThrough(() => down('ArrowDown'));
    up('ArrowDown');
    const byPress = digThrough(() => press(0, 0.8));
    expect(byKey.dug).toBeGreaterThan(5);
    expect(byPress.hull).toBe(byKey.hull);
    // The press starts a quarter of a second later.
    expect(byKey.dug - byPress.dug).toBeLessThanOrEqual(2);
  });

  it('ends when the finger goes up or aside on purpose, also after the rig has passed it', () => {
    for (const [x, y] of [[3, 0.6], [0, -2]] as const) {
      start();
      onTop();
      game.upgrades.drill = 4;
      const finger = resting(0, 0.6);
      press(0, 0.6);
      pass(1);
      expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
      const { tile } = rigOnScreen();
      const goal = { ...finger, clientX: (finger.clientX ?? 0) + x * tile, clientY: (finger.clientY ?? 0) + (y - 0.6) * tile };
      slide(0, 0, goal);
      pass(0.3);
      const { tilesDug } = game.stats;
      pass(0.5);
      expect(game.rig.action, `${x}, ${y}`).not.toMatchObject({ dir: 'down' });
      expect(game.stats.tilesDug - tilesDug).toBeLessThanOrEqual(x ? 4 : 0);
      lift(0, 0, goal);
    }
  });

  it('stays at rock that the drill cannot cut, and does nothing else there', () => {
    setCell(game.world, 20, 1, rockCell(0));
    press(0, 0.6);
    pass(3);
    expect(game.stats.tilesDug).toBe(1);
    expect(game.rig).toMatchObject({ x: 20.5, vx: 0, thrusting: false, action: { kind: 'free' } });
  });

  it('does not start from a finger that only passes below the rig', () => {
    press(3, 2);
    for (let x = 3; x > -3; x -= 0.2) { slide(x, 2); pass(0.02); }
    lift(-3, 2);
    pass(1);
    expect(game.stats.tilesDug).toBe(0);
  });

  it('does nothing when the press just misses the way down', () => {
    press(1.4, 2.8);
    for (let t = 0; t < 1; t += 0.05) { pass(0.05); slide(1.4, 2.8); }
    expect(game.rig.x).toBeCloseTo(20.5);
    expect(game.stats.tilesDug).toBe(0);
  });
});

describe('pressing on a boss', () => {
  const FLOOR = WORLD.soilRows + WORLD.chamberRows;
  const onLowestRow = (x: number): boolean => !isDug(x, FLOOR - 1);
  const idle = (): boolean => find('.steer-mark').classList.contains('idle');
  const fill = (): string => find('.steer-mark').style.getPropertyValue('--fill');

  /**
   * Both bosses, with the rig a bit above the place where it can stand on them. They do nothing on their own. The
   * lowest row of the chamber is full of soil here, so a press that digs there shows.
   */
  const BOSSES = [
    ['the Keeper', () => {
      const k = keeperOf(game);
      Object.assign(k, { mode: 'fighting', x: 20.5, attack: { kind: 'windup', next: 'shards', left: 1e6 } });
      return { top: k.y - KEEPER.halfHeight, health: () => k.hp, leave: () => { k.x = 32; } };
    }],
    ['a bell', () => {
      const c = choirOf(game);
      const [bell] = c.bells;
      if (!bell) throw new Error('no bell');
      Object.assign(c, { mode: 'fighting', turn: { kind: 'rest', left: 1e6 } });
      Object.assign(bell, { x: 20.5, y: CHOIR.stuckY, place: { kind: 'stuck', left: 1e6, forked: false, slammed: false } });
      return { top: bell.y - CHOIR.height, health: () => bell.hp, leave: () => { bell.place = { kind: 'rise' }; } };
    }],
    ['a bell that breaks', () => {
      const c = choirOf(game);
      const [bell] = c.bells;
      if (!bell) throw new Error('no bell');
      Object.assign(c, { mode: 'fighting', turn: { kind: 'rest', left: 1e6 } });
      Object.assign(bell, { x: 20.5, y: CHOIR.stuckY, place: { kind: 'stuck', left: 1e6, forked: false, slammed: false } });
      return { top: bell.y - CHOIR.height, health: () => bell.hp, leave: () => hurtBell(game, c, bell, 1e6) };
    }],
  ] as const;

  /** Starts the fight, with the rig this many tiles above the boss. */
  function meet(name: string, setUp: (typeof BOSSES)[number][1], height: number): ReturnType<typeof setUp> {
    start();
    // Another seed than the other tests, so none of them shows the achievements of this one.
    game = plainGame(2, name === 'the Keeper' ? 0 : 1);
    game.upgrades.engine = 4;
    Object.assign(game.rig, { fuel: 1e6, hull: 1e6, mercy: 1e9 });
    game.radioLog.push('d470');
    for (let x = 0; x < WORLD.width; x++) setCell(game.world, x, FLOOR - 1, CELL.soil);
    const boss = setUp();
    Object.assign(game.rig, { x: 20.5, y: boss.top - 0.36 - height, vx: 0, vy: 0, grounded: false });
    begin(game);
    pass(1 / 60);
    return boss;
  }

  it.each(BOSSES)('drills %s as soon as the rig lands, with a finger that was there before', (name, setUp) => {
    const boss = meet(name, setUp, 1.5);
    press(0.3, 3);
    pass(0.3);
    expect(game.rig.onBoss).toBe(false);
    const full = boss.health();
    for (let t = 0; t < 1 && !game.rig.onBoss; t += 1 / 60) pass(1 / 60);
    expect(game.rig.onBoss).toBe(true);
    pass(2 / 60);
    expect(boss.health()).toBeLessThan(full);
    expect([fill(), idle(), isShown('.steer-arrow')]).toEqual(['1', false, true]);
  });

  it.each(BOSSES)('drills %s with a finger that slides below the rig, and with a new one', (name, setUp) => {
    const boss = meet(name, setUp, 0.02);
    pass(0.2);
    // The rig does not move yet, because this can still be the first finger of a pinch.
    press(0, -0.7);
    pass(0.05);
    const full = boss.health();
    slide(-0.4, 1);
    pass(0.07);
    const before = boss.health();
    expect(before).toBeLessThan(full);
    lift(-0.4, 1);
    pass(0.5);
    const rest = boss.health();
    pass(0.5);
    expect(boss.health()).toBe(rest);
    press(0.4, 1);
    pass(0.12);
    expect(boss.health()).toBeLessThan(rest);
  });

  it('drills a bell that the rig flew to, with the finger that showed the way', () => {
    const boss = meet('a bell', BOSSES[1][1], 1.2);
    // Next to the wall the camera stands still, so the rig comes to the finger.
    const [bell] = choirOf(game).bells;
    Object.assign(bell!, { x: 3.4 });
    Object.assign(game.rig, { x: 1.4, y: boss.top - 1.56, vx: 0, vy: 0, grounded: false });
    begin(game);
    const finger = resting(2, 2);
    press(2, 2);
    for (let t = 0; t < 1.5; t += 0.1) { pass(0.1); slide(0, 0, finger); }
    expect(game.rig.onBoss).toBe(true);
    expect(boss.health()).toBeLessThan(CHOIR.bellHp);
  });

  it.each(BOSSES)('never digs the ground with the same finger once %s is gone, only with a new one', (name, setUp) => {
    const boss = meet(name, setUp, 0.02);
    press(0, 3);
    pass(0.5);
    expect(game.rig.onBoss).toBe(true);
    const finger = resting(0, 3);
    boss.leave();
    for (let t = 0; t < 3; t += 0.1) {
      pass(0.1);
      slide(0, 0, finger);
      expect(onLowestRow(20), t.toFixed(1)).toBe(true);
    }
    expect(game.rig).toMatchObject({ grounded: true, onBoss: false, action: { kind: 'free' } });
    expect([fill(), idle(), isShown('.steer-arrow')]).toEqual(['0', true, false]);
    lift(0, 0, finger);
    press(0, 2);
    pass(0.2);
    expect(game.rig.action.kind).toBe('free');
    pass(0.1);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
  });

  const TURNS = [
    ['the Keeper', { kind: 'stalk', left: 1e6 }], ['the Keeper', { kind: 'windup', next: 'spines', left: 1e6 }], ['the Keeper', { kind: 'spines', left: 1e6 }],
    ['a bell', { kind: 'rest', left: 1e6 }], ['a bell', { kind: 'sing', bell: 1, left: 1e6 }], ['a bell', { kind: 'hush', left: 1e6 }], ['a bell', { kind: 'shock', left: 1e6 }],
  ] as const;
  it.each(TURNS)('lets the rig off %s at once, to the side and up, during %o', (name, turn) => {
    for (const [x, y] of [[2, 0], [-2, 0], [2.5, 2.3], [-2.5, 2.3], [0, -2], [2, -2]] as const) {
      const [, setUp] = BOSSES.find(([boss]) => boss === name)!;
      meet(name, setUp, 0.02);
      Object.assign(game.boss, name === 'the Keeper' ? { attack: { ...turn } } : { turn: { ...turn } });
      press(0, 1.5);
      pass(0.3);
      expect(game.rig.onBoss).toBe(true);
      slide(x, y);
      pass(2 / 60);
      const { vx, thrusting } = game.rig;
      expect([Math.sign(vx), thrusting], `${x}, ${y}`).toEqual([Math.sign(x), y < 0]);
      for (let t = 0; t < 1; t += 0.05) { pass(0.05); slide(x, y); }
      expect(game.rig.onBoss, `${x}, ${y}`).toBe(false);
      lift(x, y);
    }
  });

  it.each([['below', -2], ['left', 2], ['right', -2], ['above', 2.3]] as const)('goes into the throat of the Listener from beside it, also far from the wall of the map, when that came from %s', (side, dx) => {
    // In the middle of the map the camera goes along with the rig, and next to a wall the finger stays behind.
    for (const column of [19, 3]) {
      start();
      game = plainGame(2, 2);
      Object.assign(game.rig, { fuel: 1e6, hull: 1e6, mercy: 1e9 });
      game.radioLog.push('d470', 'wake', 'half');
      const floor = FLOOR - 4;
      for (let y = floor - 5; y < FLOOR; y++) for (let x = 0; x < WORLD.width; x++) setCell(game.world, x, y, y < floor ? CELL.empty : CELL.loose);
      const l = listenerOf(game);
      Object.assign(l, { mode: 'fighting', act: { kind: 'gape', left: 4, spot: { side, column, floor, top: floor - 3 }, shakeAt: 0 } });
      Object.assign(game.rig, { x: column + 0.5 + dx, y: floor - RIG.halfHeight, vx: 0, vy: 0, grounded: true });
      begin(game);
      pass(1 / 60);
      const { hp } = l;
      press(0, 1.5);
      // Down stays held all the way, also while the throat takes the rig away from the finger.
      for (let frame = 0; frame < 60; frame++) {
        pass(1 / 60);
        if (frame > 20) expect(game.rig.press, `column ${column}, frame ${frame}`).toBe('old');
      }
      expect(game.rig).toMatchObject({ onBoss: true, action: { kind: 'free' } });
      expect(game.stats.tilesDug).toBe(0);
      const before = l.hp;
      expect(before).toBeLessThan(hp);
      pass(0.5);
      expect(l.hp).toBeLessThan(before);
      expect(game.rig.onBoss).toBe(true);
      lift(0, 1.5);
      pass(0.2);
      const after = l.hp;
      pass(0.2);
      expect(l.hp).toBe(after);
    }
  });

  it('changes nothing on the floor next to a boss', () => {
    meet('a bell', BOSSES[1][1], 0.02);
    Object.assign(game.rig, { x: 26.5, y: FLOOR - 1.36, vx: 0, vy: 0 });
    pass(0.5);
    press(3, 0);
    pass(0.1);
    slide(0, 2);
    pass(2);
    expect(onLowestRow(26)).toBe(true);
    expect([fill(), idle()]).toEqual(['0', true]);
  });

  it('leaves a press that just misses the joypad without any effect', () => {
    const boss = meet('a bell', BOSSES[1][1], 0.02);
    pass(0.2);
    const { x, y } = rigOnScreen();
    find('.stick').getBoundingClientRect = () => new DOMRect(x + 39, y + 90, 156, 156);
    const full = boss.health();
    press(0, 0, { ...FINGER, clientX: x + 20, clientY: y + 130 });
    pass(0.5);
    expect(boss.health()).toBe(full);
    expect(idle()).toBe(true);
  });
});

describe('a finger that rests on the game while the rig comes to it', () => {
  const { innerWidth, innerHeight } = window;
  const turn = (width: number, height: number): void => {
    Object.assign(window, { innerWidth: width, innerHeight: height });
    window.dispatchEvent(new Event('resize'));
  };
  beforeEach(start);
  afterEach(() => turn(innerWidth, innerHeight));

  /** Clears cells from one corner to the other. */
  const clear = (x0: number, y0: number, x1: number, y1: number): void => {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) setCell(game.world, x, y, CELL.empty);
  };
  const besideTown = (): void => { clear(21, 0, 21, 13); onTop(18.5); };
  const places: [string, () => void, number, [number, number][]][] = [
    ['at the left edge', () => onTop(3.5), 2.8, [[-2.5, 0.5], [-3, 1], [-2, 2.5], [2.5, 3]]],
    ['at the right edge', () => onTop(36.5), 2.8, [[2.5, 0.5], [2, 1.5], [1.5, 2.5], [-2.5, 3]]],
    ['in a tunnel', () => { clear(0, 40, 39, 40); Object.assign(game.rig, { x: 4.5, y: 40.64, vx: 0, vy: 0 }); pass(1.5); }, 2.8, [[-3, 0.5], [-2, 1.5], [1.5, 2.5]]],
    ['next to a shaft in town', besideTown, 4.6, [[1, 0.5], [1, 1], [2, 1], [1.5, 2]]],
  ];
  const cases = [[844, 390], [390, 844]].flatMap(([width = 0, height = 0]) => places.map((place) => [width, height, ...place] as const));

  it.each(cases)('never makes it dig down, at %d x %d, %s', (width, height, _, goTo, seconds, spots) => {
    turn(width, height);
    for (const [x, y] of spots) {
      start();
      goTo();
      press(x, y);
      for (let t = 0; t < seconds; t += 0.1) {
        pass(0.1);
        const { action } = game.rig;
        expect(action.kind === 'digging' ? action.dir : 'none', `${x}, ${y}`).not.toBe('down');
      }
    }
  });

  it('lets go when the phone turns, but not when only the size changes', () => {
    turn(844, 390);
    onTop();
    press(0, -4);
    pass(0.3);
    turn(844, 350);
    pass(0.1);
    expect(game.rig.thrusting).toBe(true);
    turn(350, 844);
    pass(0.1);
    expect(game.rig.thrusting).toBe(false);
  });
});

describe('a press right below the rig in town, next to the joypad', () => {
  const { innerWidth, innerHeight } = window;
  const turn = (width: number, height: number): void => {
    Object.assign(window, { innerWidth: width, innerHeight: height });
    window.dispatchEvent(new Event('resize'));
  };
  afterEach(() => turn(innerWidth, innerHeight));

  it.each([[320, 568], [360, 640], [390, 664], [390, 844], [844, 390]])('digs up to 3 tiles away, at %d x %d', (width, height) => {
    turn(width, height);
    for (const [degrees, distance] of [[0, 1], [-19, 3], [19, 3], [0, 3]] as const) {
      start();
      const joypad = new DOMRect(width - 156, height - 156, 156, 156);
      find('.stick').getBoundingClientRect = () => joypad;
      onTop();
      const { clientX = 0, clientY = 0 } = resting(Math.sin(degrees * Math.PI / 180) * distance, Math.cos(degrees * Math.PI / 180) * distance);
      expect(clientX > joypad.left && clientY > joypad.top, 'on the joypad').toBe(false);
      press(0, 0, { ...FINGER, clientX, clientY });
      pass(0.3);
      expect(game.rig.action, `${degrees} degrees, ${distance} tiles`).toMatchObject({ kind: 'digging', dir: 'down' });
      lift(0, 0, { ...FINGER, clientX, clientY });
    }
  });
});

describe('two fingers on the game', () => {
  beforeEach(() => { start(); onTop(); });

  it('never steer, however the pinch begins', () => {
    for (const [x, y] of [[-3, 0], [0, 3], [2, -3]] as const) {
      press(x, y);
      pass(0.06);
      press(-x, -y, SECOND);
      for (let i = 0; i < 20; i++) {
        slide(x * (1 + i / 20), y * (1 + i / 20));
        pass(0.05);
      }
      lift(x * 2, y * 2);
      slide(-x, -y, SECOND);
      pass(0.5);
      lift(-x, -y, SECOND);
      pass(0.5);
      expect(game.rig).toMatchObject({ x: 20.5, vx: 0, thrusting: false });
    }
    expect(game.stats.tilesDug).toBe(0);
    expect(localStorage.getItem('gravelheart.zoom')).not.toBeNull();
    expect(joypadIsAway()).toBe(false);
  });

  it('never steer a rig that falls fast. The first one can only brake it until the second one lands', () => {
    for (let x = 14; x < 28; x++) for (let y = 0; y < 24; y++) setCell(game.world, x, y, CELL.empty);
    Object.assign(game.rig, { x: 20.5, y: 0, vy: 12, grounded: false });
    pass(0.02);
    const [first, second] = [resting(2, -2), resting(-2, 2, SECOND)];
    press(0, 0, first);
    pass(0.05);
    expect(game.rig.thrusting).toBe(true);
    press(0, 0, second);
    pass(0.1);
    expect(game.rig).toMatchObject({ x: 20.5, vx: 0, thrusting: false });
    // A pinch that fails: neither has moved, and the second one lifts first.
    lift(0, 0, second);
    pass(0.2);
    expect(game.rig).toMatchObject({ x: 20.5, vx: 0, thrusting: false });
    expect(joypadIsAway()).toBe(false);
    lift(0, 0, first);
  });

  it('stop a finger that already steers, until both are up', () => {
    press(0, -4);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    press(3, 0, SECOND);
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
    slide(4, 0, SECOND);
    lift(4, 0, SECOND);
    slide(0, -4);
    pass(0.2);
    expect(game.rig.thrusting).toBe(false);
    lift(0, -4);
    press(0, -4);
    pass(0.3);
    expect(game.rig.thrusting).toBe(true);
  });

  it('take turns when they are two thumbs, and the first one lifts right after the second one lands', () => {
    press(-3, -2);
    const first = resting(-3, 0);
    slide(0, 0, first);
    pass(0.4);
    expect(game.rig.vx).toBeLessThan(-1);
    press(3, 0, SECOND);
    pass(0.1);
    expect(game.rig.vx).toBeGreaterThan(-4);
    slide(0, 0, { ...first, clientX: (first.clientX ?? 0) + 5 });
    lift(0, 0, first);
    pass(0.4);
    expect(game.rig.vx).toBeGreaterThan(1);
    lift(3, 0, SECOND);
    pass(0.5);
    expect(game.rig.vx).toBe(0);
  });

  it.each([
    ['the first thumb stays', 0.5, () => {}],
    ['a third finger lands', 0.1, () => press(0, -3, { ...SECOND, pointerId: 13 })],
    ['the phone takes one away', 0.1, () => point('pointercancel', 3, 0, SECOND)],
    ['the first one moves away', 0.1, () => slide(-4, 0)],
    ['the second one moves away', 0.1, () => slide(4, 0, SECOND)],
  ])('do not take turns when %s', (_, seconds, change) => {
    const first = resting(-3, 0);
    press(0, 0, first);
    pass(0.3);
    press(3, 0, SECOND);
    pass(seconds);
    change();
    lift(0, 0, first);
    pass(0.5);
    expect(game.rig.vx).toBe(0);
  });

  it('do not stop the first one when the other thumb only brushes the screen', () => {
    press(0, -4);
    pass(0.4);
    press(3, 0, SECOND);
    pass(0.04);
    lift(3, 0, MOUSE);
    pass(0.1);
    expect(game.rig.thrusting).toBe(false);
    lift(3, 0, SECOND);
    pass(0.12);
    expect(game.rig.thrusting).toBe(true);
    lift(0, -4);
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
  });

  it('do nothing more when both lift, and the first one had just begun to steer', () => {
    press(0, -4);
    pass(0.14);
    press(3, 0, SECOND);
    pass(0.1);
    lift(3, 0, SECOND);
    pass(0.05);
    lift(0, -4);
    const { y } = game.rig;
    pass(0.1);
    expect(game.rig.thrusting).toBe(false);
    pass(1);
    expect(game.rig.y).toBeGreaterThanOrEqual(y);
  });

  it.each([
    ['the first', 0.05, FINGER, SECOND],
    ['the second', 0.05, SECOND, FINGER],
    ['the second', 0.5, SECOND, FINGER],
  ])('do nothing when both only tap and %s one lifts %d s before the other', (_, seconds, one, other) => {
    const places = new Map([[FINGER, resting(-2, -2)], [SECOND, resting(2, -2, SECOND)]]);
    const [from, to] = [places.get(one), places.get(other)];
    press(0, 0, places.get(FINGER));
    pass(0.03);
    press(0, 0, places.get(SECOND));
    pass(0.15);
    lift(0, 0, from);
    pass(seconds);
    lift(0, 0, to);
    pass(0.4);
    expect(game.rig).toMatchObject({ x: 20.5, vx: 0, thrusting: false });
    expect(game.rig.y).toBeCloseTo(-0.36);
  });

  it('do not dig down when they take turns', () => {
    const first = resting(-3, 0);
    press(0, 0, first);
    pass(0.1);
    press(0, 3, SECOND);
    lift(0, 0, first);
    for (let t = 0; t < 0.8; t += 0.05) { pass(0.05); slide(0, 3, SECOND); }
    expect(game.stats.tilesDug).toBe(0);
    expect(game.rig.action.kind).toBe('free');
  });

  it('do nothing with one of them on the joypad, which steers', () => {
    find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
    point('pointerdown', 0, 0, FINGER, find('.stick'));
    press(0, -4, SECOND);
    pass(0.4);
    expect(game.rig.thrusting).toBe(false);
    point('pointercancel', 0, 0, FINGER, find('.stick'));
    lift(0, -4, SECOND);
    // The other way around, the joypad takes over.
    press(0, -4);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    point('pointerdown', 0, 0, SECOND, find('.stick'));
    point('pointercancel', 0, 0, SECOND, find('.stick'));
    pass(0.1);
    expect(game.rig.thrusting).toBe(false);
    // A first finger on the game is alone, also when the browser never said that the thumb left the joypad.
    const middle = { ...SECOND, clientX: 80, clientY: 80 };
    point('pointerdown', 0, 0, middle, find('.stick'));
    press(0, -4);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    point('pointercancel', 0, 0, middle, find('.stick'));
  });

  it('steer with the one on the game while the other one rests on a button, and after that lifts', () => {
    point('pointerdown', 0, 0, FINGER, find('.hotbar .tool'));
    press(0, -4, SECOND);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    point('pointerup', 0, 0, FINGER, find('.hotbar .tool'));
    pass(0.2);
    expect(game.rig.thrusting).toBe(true);
    // A third one on the game makes a pinch.
    press(3, 0, { ...SECOND, pointerId: 13 });
    pass(0.5);
    expect(game.rig.thrusting).toBe(false);
    // Once those two are gone, the next one is alone on the game again.
    lift(0, -4, SECOND);
    point('pointercancel', 3, 0, { ...SECOND, pointerId: 13 });
    press(0, -4, { ...SECOND, pointerId: 14 });
    pass(0.3);
    expect(game.rig.thrusting).toBe(true);
    lift(0, -4, { ...SECOND, pointerId: 14 });
  });

  it('leave a finger that steers alone when the other one presses a button', () => {
    game.items.jerrycan = 2;
    game.upgrades.tank = 4;
    pass(1); // An item that just showed up does not answer yet.
    press(0, -4);
    pass(0.4);
    point('pointerdown', 0, 0, SECOND, find('.slot'));
    tapOn(find('.slot'));
    pass(0.1);
    expect(game.items.jerrycan).toBe(1);
    expect(game.rig.thrusting).toBe(true);
  });
});

it('does not steer with a finger that lands between two buttons', () => {
  start();
  expect(getComputedStyle(find('.hotbar')).pointerEvents).toBe('auto');
  tap('ArrowLeft');
  expect(getComputedStyle(find('.hotbar')).pointerEvents).not.toBe('auto');
});

describe('menus and presses on the game', () => {
  beforeEach(() => { start(); onTop(); });

  it('do not mix: a finger that rests when a menu opens has to press again', () => {
    press(3, 0);
    pass(0.3);
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    expect(isShown('.steer-mark')).toBe(false);
    slide(3, 0);
    press(-3, 0);
    tap('Escape');
    expect(menuTitle()).toBeNull();
    slide(3, 0);
    pass(1);
    expect(game.rig.vx).toBe(0);
  });

  it('do not mix: the second click on a button that closed a menu does not steer', () => {
    for (const [x, y] of [[3, 0], [0, 3], [0, -0.1]] as const) {
      tap('Escape');
      clock += 1000;
      mouseClick('resume');
      pass(0.2);
      shortTap(x, y, 0.08, MOUSE);
      pass(1);
      expect(game.rig).toMatchObject({ x: 20.5, vx: 0 });
    }
    expect(game.stats.tilesDug).toBe(0);
    expect(menuTitle()).toBeNull();
  });

  /** Opens the pause menu, and closes it with a tap. */
  const pause = (): void => {
    tap('Escape');
    touchScreen();
    clock += 1000;
    mouseClick('resume');
    expect(menuTitle()).toBeNull();
    pass(0.02);
  };

  it('steers with a finger that stays down longer than a tap after that', () => {
    pause();
    press(3, 0);
    pass(0.17);
    expect(game.rig.vx).toBe(0);
    pass(0.1);
    expect(game.rig.vx).toBeGreaterThan(1);
    lift(3, 0);
    pause();
    press(0, 3);
    pass(0.2);
    expect(game.rig.action.kind).toBe('free');
    pass(0.1);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
  });

  it('brakes a fall at once after that, because the ground does not wait', () => {
    for (let y = 0; y < 13; y++) setCell(game.world, 20, y, CELL.empty);
    Object.assign(game.rig, { y: 0, hull: 8, grounded: false });
    while (game.rig.vy < 12) pass(0.01);
    pause();
    press(0, -3);
    pass(0.1);
    expect(game.rig.thrusting).toBe(true);
    pass(1);
    expect(game.rig.hull).toBe(8);
    expect(game.status.kind).toBe('active');
  });

  it.each([0, 5])('never dig down when the rig slides over a finger that landed beside it right after that, with engine %d', (engine) => {
    for (const degrees of [24, 34, 45, 51]) {
      start();
      game.upgrades.engine = engine;
      onTop(14.5);
      press(5, 0);
      for (let t = 0; t < 0.8; t += 0.05) { pass(0.05); slide(5, 0); }
      lift(5, 0);
      expect(game.rig.vx).toBeGreaterThan(4);
      pause();
      const [x, y] = [Math.sin(degrees * Math.PI / 180) * 2.5, Math.cos(degrees * Math.PI / 180) * 2.5];
      press(x, y);
      for (let t = 0; t < 1.2; t += 0.1) {
        pass(0.1);
        const { action } = game.rig;
        expect(action.kind === 'digging' ? action.dir : 'none', `${degrees} degrees`).not.toBe('down');
      }
    }
  });

  it('do not dig after the landing when a press below a falling rig comes right after that', () => {
    Object.assign(game.rig, { y: -2, vy: 0, grounded: false });
    pass(0.02);
    pause();
    press(0, 2);
    pass(1.5);
    expect(game.rig.grounded).toBe(true);
    expect(game.stats.tilesDug).toBe(0);
    expect(game.rig.action.kind).toBe('free');
  });
});

describe('achievements and presses on the game', () => {
  beforeEach(() => { start(); onTop(); });
  const badge = (): HTMLButtonElement => button(`badge-${ACHIEVEMENT_IDS.indexOf('tiles')}`);
  const detail = (): string => find('.badge-detail').textContent ?? '';

  it('do not mix: the banner takes neither a held press nor a new one', () => {
    press(3, -3);
    pass(0.3);
    game.stats.tilesDug = 1_000;
    pass(0.3);
    expect(isShown('#banner') && find('#banner').textContent).toContain(ACHIEVEMENTS.tiles.name);
    expect(isShown('.steer-mark')).toBe(true);
    expect(game.rig.thrusting).toBe(true);
    lift(3, -3);
    pass(0.3);
    press(-3, 0);
    pass(0.4);
    expect(isShown('#banner')).toBe(true);
    expect(game.rig.vx).toBeLessThan(0);
    // Whatever is in the banner, the browser gives the press to the game below it.
    for (const part of [find('#banner'), ...find('#banner').querySelectorAll('*')]) expect(getComputedStyle(part).pointerEvents).toBe('none');
  });

  it.each([['finger', FINGER], ['mouse', MOUSE]] as const)('do not mix: the board lets go of a %s that steers, and nothing on the board steers', (kind, who) => {
    game.stats.tilesDug = 1_000;
    press(3, 0, who);
    pass(0.3);
    expect(game.rig.vx).toBeGreaterThan(1);
    tap('Escape');
    if (kind === 'finger') touchScreen();
    clock += 1000;
    mouseClick('achievements');
    expect(menuTitle()).toBe('Achievements');
    expect(isShown('.steer-mark') || isShown('.steer-arrow')).toBe(false);
    const { x } = game.rig;
    // The first finger or button is still down on the game.
    slide(-3, 0, who);
    const other = kind === 'finger' ? SECOND : { ...MOUSE, buttons: 0 };
    for (const event of ['pointerenter', 'pointermove'] as const) badge().dispatchEvent(new PointerEvent(event, { ...other, bubbles: event === 'pointermove' }));
    expect(detail()).toContain(ACHIEVEMENTS.tiles.how);
    button('badge-0').dispatchEvent(new PointerEvent('pointerenter', other));
    expect(detail()).toContain(ACHIEVEMENTS.depth100.how);
    clock += 1000;
    for (const event of ['pointerdown', 'pointerup'] as const) badge().dispatchEvent(new PointerEvent(event, { ...other, bubbles: true }));
    badge().dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    expect(detail()).toContain(ACHIEVEMENTS.tiles.how);
    pass(1);
    for (const key of ['close', 'resume']) { clock += 1000; mouseClick(key); }
    expect(menuTitle()).toBeNull();
    game.rig.vx = 0;
    slide(-3, 0, who);
    pass(1);
    expect(game.rig).toMatchObject({ x, vx: 0, action: { kind: 'free' } });
    lift(-3, 0, who);
    press(-3, 0, who);
    pass(0.4);
    expect(game.rig.vx).toBeLessThan(-1);
  });

  it('do not mix: a scuttled rig lets go at once, and its menu lists what is new', () => {
    game.echoes = 4;
    press(3, -3);
    pass(0.3);
    wreck(game, 'scuttle');
    pass(0.02);
    expect(isShown('.steer-mark') || isShown('.steer-arrow')).toBe(false);
    slide(-3, -3);
    pass(2);
    expect(menuTitle()).toBe('Run over');
    expect(find('.notices').textContent).toContain(ACHIEVEMENTS.lost.name);
    clock += 1000;
    mouseClick('new');
    clock += 1000;
    mouseClick('map-keeper');
    clock += 1000;
    mouseClick('bring-saw');
    game = currentGame();
    expect(menuTitle()).toBeNull();
    const { x } = game.rig;
    slide(-3, 0);
    pass(1);
    expect(isShown('.steer-mark')).toBe(false);
    expect(game.rig).toMatchObject({ x, vx: 0 });
  });
});

describe('the mouse', () => {
  beforeEach(() => { start(); onTop(); });

  it('steers with its left button, at once', () => {
    press(3, 0, MOUSE);
    pass(0.05);
    expect(game.rig.vx).toBeGreaterThan(0.5);
    expect(find('.steer-mark').classList.contains('by-finger')).toBe(false);
    slide(0, -4, MOUSE);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    lift(0, -4, MOUSE);
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
  });

  it.each([
    ['clicks of the mouse', 30, MOUSE, 0],
    ['clicks of the mouse', 60, MOUSE, 0],
    ['clicks of the mouse', 240, MOUSE, 0],
    ['taps that brake a hard fall', 60, FINGER, 12.9],
    ['taps that brake a hard fall', 240, FINGER, 12.9],
  ])('lets go for one step of the rules between two quick %s at %d frames per second, so the rig can count them', (_, fps, who, fallSpeed) => {
    const controls = vi.spyOn(Input.prototype, 'controls');
    /** Lets so many frames pass, and says for each step in them whether Up was on. */
    const upIn = (frames: number): boolean[] => {
      controls.mockClear();
      for (let i = 0; i < frames; i++) { clock += 1000 / fps; playSlowFrame(1 / fps); }
      return controls.mock.results.map(({ type, value }) => type === 'return' && value.up);
    };
    for (let x = 14; x < 28; x++) for (let y = 0; y < 30; y++) setCell(game.world, x, y, CELL.empty);
    for (const gap of [0.1, 0.15]) {
      // At 240 frames per second, only every second frame has a step. So the next press comes right before one and right after one.
      for (const more of [0, 1]) {
        Object.assign(game.rig, { x: 20.5, y: 1, vx: 0, vy: fallSpeed, grounded: false });
        upIn(1);
        press(0, -4, who);
        upIn(Math.round(0.05 * fps));
        lift(0, -4, who);
        // The first one goes on after it has lifted, and has not ended yet.
        expect(upIn(Math.round((gap - 0.05) * fps) + more)).not.toContain(false);
        press(0, -4, who);
        const next = upIn(Math.round(0.07 * fps));
        expect(next.filter((up) => !up)).toHaveLength(1);
        expect(next.at(-1)).toBe(true);
        lift(0, -4, who);
        pass(0.3); // Until the second one has ended too, but not until the rig lands.
      }
    }
    controls.mockRestore();
  });

  it('digs down like a finger does', () => {
    press(0, 3, MOUSE);
    pass(0.2);
    expect(game.rig.action.kind).toBe('free');
    pass(0.15);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
    lift(0, 3, MOUSE);
  });

  it('does nothing with its other buttons, or when it only moves', () => {
    for (const button of [1, 2]) {
      press(3, 0, { ...MOUSE, button, buttons: 4 });
      pass(0.3);
      lift(3, 0, { ...MOUSE, button });
    }
    slide(3, 0, { ...MOUSE, buttons: 0 });
    pass(0.3);
    expect(game.rig.vx).toBe(0);
  });

  it('does nothing with its other buttons', () => {
    for (const [button, buttons] of [[1, 4], [2, 2]] as const) {
      press(0, -4, { ...MOUSE, button, buttons });
      pass(0.5);
      expect(game.rig.thrusting, `button ${button}`).toBe(false);
      lift(0, -4, { ...MOUSE, button });
      pass(0.5);
      expect(game.rig.y).toBeCloseTo(-0.36);
    }
  });

  it.each([
    ['its menu opens', () => {
      const event = new Event('contextmenu', { bubbles: true, cancelable: true });
      find('#game').dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }],
    ['its button came up where the page did not see it', () => slide(0, -4, { ...MOUSE, buttons: 0 })],
  ])('lets go when %s', (_, interrupt) => {
    press(0, -4, MOUSE);
    pass(0.3);
    expect(game.rig.thrusting).toBe(true);
    interrupt();
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
  });

  it('takes turns with the keys, and the wheel still zooms', () => {
    down('ArrowUp');
    press(3, 0, MOUSE);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    expect(game.rig.vx).toBeGreaterThan(1);
    up('ArrowUp');
    find('#game').dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    expect(localStorage.getItem('gravelheart.zoom')).not.toBeNull();
    pass(0.1);
    expect(game.rig).toMatchObject({ thrusting: false, driving: true });
    lift(3, 0, MOUSE);
    down('ArrowLeft');
    pass(0.6);
    expect(game.rig.vx).toBeLessThan(-1);
    up('ArrowLeft');
  });
});

describe('a press when a run ends, starts, or goes on', () => {
  beforeEach(start);

  it('lets go when the rig blows up, and does not steer the rig of the next run', () => {
    onTop();
    press(3, 0);
    pass(0.4);
    expect(isShown('.steer-mark')).toBe(true);
    wreck(game, 'scuttle');
    pass(0.05);
    expect(isShown('.steer-mark')).toBe(false);
    expect(isShown('.steer-arrow')).toBe(false);
    // The finger moves on, and another one presses while the rig falls apart.
    slide(4, 0);
    press(-3, 0, { ...FINGER, pointerId: 21 });
    pass(2);
    expect(menuTitle()).toBe('Run over');
    expect(isShown('.steer-mark')).toBe(false);
    mouseClick('new');
    clock += 1000;
    mouseClick('map-keeper');
    clock += 1000;
    mouseClick('bring-saw');
    expect(menuTitle()).toBeNull();
    const { rig } = currentGame();
    const { x } = rig;
    slide(3, 0);
    slide(-3, 0, { ...FINGER, pointerId: 21 });
    pass(1.5);
    expect(rig).toMatchObject({ x, vx: 0, action: { kind: 'free' } });
    lift(3, 0);
    lift(-3, 0, { ...FINGER, pointerId: 21 });
    pass(0.5);
    expect(rig.x).toBe(x);
    // The lifted fingers do not count as the first ones of a pinch.
    press(3, 0);
    pass(0.4);
    expect(rig.x).toBeGreaterThan(x + 0.3);
    lift(3, 0);
  });

  /** Closes the page in the middle of a trip and chooses Continue, which opens the pause menu first. */
  function comeBack(): Game {
    inCell();
    reload();
    clock += 1000;
    mouseClick('continue');
    expect(menuTitle()).toBe('Paused');
    pass(1);
    return currentGame();
  }

  it.each(['resume', 'close'])('does nothing with the double tap that closes the menu after Continue (%s)', (key) => {
    const { rig, stats } = comeBack();
    const { x } = rig;
    mouseClick(key);
    expect(menuTitle()).toBeNull();
    // Below the rig, beside it, above it, and on it.
    for (const [dx, dy] of [[0, 2], [2, 0], [0, -2], [0, 0]] as const) {
      shortTap(dx, dy, 0.05);
      pass(0.05);
    }
    pass(1);
    expect(rig).toMatchObject({ x, vx: 0, thrusting: false, action: { kind: 'free' } });
    expect(stats.tilesDug).toBe(0);
    expect(menuTitle()).toBeNull();
    // After that, a press digs as always.
    press(0, 2);
    pass(0.4);
    expect(rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
    lift(0, 2);
  });
});

describe('a held press that asks for a dig the tank cannot finish', () => {
  const REFUSED = 'Not enough fuel to dig. Fill up first.';
  beforeEach(start);

  it.each([['down', 0, 2], ['to the side', -2, 0]] as const)('hears why once, and again only with a new press (%s)', (_, x, y) => {
    inCell(20, 3);
    game.rig.fuel = 0.2;
    pass(2.5);
    /** Plays on, and counts how often the message appears. */
    const timesShown = (seconds: number): number => {
      let shown = 0;
      let before = '';
      for (let t = 0; t < seconds; t += 1 / 60) {
        pass(1 / 60);
        const now = isShown('#toast') ? find('#toast').textContent : '';
        if (now === REFUSED && before !== REFUSED) shown += 1;
        before = now;
      }
      return shown;
    };
    press(x, y);
    expect(timesShown(2.9)).toBe(1);
    lift(x, y);
    expect(timesShown(1)).toBe(0);
    press(x, y);
    expect(timesShown(2)).toBe(1);
    lift(x, y);
    expect(game.stats.tilesDug).toBe(0);
    expect(game.status.kind).toBe('active');
  });
});

it('lets go when a first finger lands on a button, because the browser never said that the last one lifted', () => {
  start();
  onTop();
  press(0, -4);
  pass(0.4);
  expect(game.rig.thrusting).toBe(true);
  // A mouse says nothing about the fingers.
  point('pointerdown', 0, 0, MOUSE, find('.hotbar .tool'));
  pass(0.1);
  expect(game.rig.thrusting).toBe(true);
  point('pointerdown', 0, 0, { ...FINGER, pointerId: 14 }, find('.hotbar .tool'));
  pass(0.1);
  expect(game.rig.thrusting).toBe(false);
  // A tap still finishes, and the lost finger does not make a pinch.
  shortTap(0, -4, 0.03, { ...FINGER, pointerId: 15 });
  point('pointerdown', 0, 0, { ...FINGER, pointerId: 16 }, find('.hotbar .tool'));
  pass(0.1);
  expect(game.rig.thrusting).toBe(true);
});

describe('the joypad steps back', () => {
  beforeEach(() => { start(); onTop(); });
  const stored = (): string | null => localStorage.getItem('gravelheart.steering');
  const back = (): HTMLElement => find('.corner .tool');
  const steer = (times: number): void => {
    for (let i = 0; i < times; i++) { shortTap(i % 2 ? 2 : -2, 0); pass(0.5); }
  };

  it('after the third press on the game, and not before', () => {
    steer(2);
    expect(joypadIsAway()).toBe(false);
    expect(isShown('.stick')).toBe(true);
    expect(isShown('.corner')).toBe(false);
    steer(1);
    expect(joypadIsAway()).toBe(true);
    expect(isShown('.stick')).toBe(false);
    expect(getComputedStyle(find('.stick')).pointerEvents).toBe('none');
    expect(isShown('.corner .tool')).toBe(true);
    expect(stored()).toBe('game');
  });

  it('but until then, a press that just misses it does nothing', () => {
    const { x, y } = rigOnScreen();
    // While it is hidden, it has no size and is nowhere.
    press(0, 0, { ...FINGER, clientX: 10, clientY: 10 });
    pass(0.3);
    expect(game.rig.vx).toBeLessThan(-1);
    lift(0, 0, { ...FINGER, clientX: 10, clientY: 10 });
    start();
    onTop();
    // The joypad starts a bit to the right of the rig and below it, as on an upright phone.
    find('.stick').getBoundingClientRect = () => new DOMRect(x + 39, y + 90, 156, 156);
    const beside = [{ clientX: x + 33, clientY: y + 180 }, { clientX: x + 20, clientY: y + 130 }, { clientX: x + 100, clientY: y + 65 }];
    for (const at of beside) {
      press(0, 0, { ...FINGER, ...at });
      pass(0.6);
      expect(game.rig, JSON.stringify(at)).toMatchObject({ x: 20.5, vx: 0, action: { kind: 'free' } });
      // The player sees that.
      expect(isShown('.steer-mark') && find('.steer-mark').classList.contains('idle')).toBe(true);
      lift(0, 0, { ...FINGER, ...at });
      expect(isShown('.steer-mark')).toBe(false);
    }
    // It is round, so there is room next to the corners of its square.
    press(0, 0, { ...FINGER, clientX: x + 12, clientY: y + 90 });
    pass(0.3);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
    lift(0, 0, { ...FINGER, clientX: x + 12, clientY: y + 90 });
    start();
    onTop();
    find('.stick').getBoundingClientRect = () => new DOMRect(x + 39, y + 90, 156, 156);
    // The other thumb misses it too, when it takes over.
    const [first, second] = [{ ...FINGER, clientX: x - 200, clientY: y }, { ...SECOND, clientX: x + 100, clientY: y + 60 }];
    press(0, 0, first);
    press(0, 0, second);
    pass(0.1);
    lift(0, 0, first);
    pass(0.3);
    expect(game.rig).toMatchObject({ x: 20.5, vx: 0 });
    lift(0, 0, second);
    press(0, 0, { ...FINGER, clientX: x, clientY: y + 120 });
    pass(0.3);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
    lift(0, 0, { ...FINGER, clientX: x, clientY: y + 120 });
    start();
    onTop();
    find('.stick').getBoundingClientRect = () => new DOMRect(x + 39, y + 90, 156, 156);
    document.body.classList.add('joypad-away');
    press(0, 0, { ...FINGER, ...beside[0] });
    pass(0.3);
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
  });

  /** Whether a finger that lands there and stays digs down, and whether it sees the ring for a press that does nothing. */
  function holdAt(at: PointerEventInit): { digsDown: boolean; isIdle: boolean } {
    press(0, 0, at);
    pass(0.4);
    const { action } = game.rig;
    const isIdle = isShown('.steer-mark') && find('.steer-mark').classList.contains('idle');
    lift(0, 0, at);
    return { digsDown: action.kind === 'digging' && action.dir === 'down', isIdle };
  }
  /** Puts the joypad to the right of the rig and below it, as on an upright phone, and gives a place on it that is almost straight below. */
  function belowOnJoypad(): PointerEventInit {
    const { x, y } = rigOnScreen();
    find('.stick').getBoundingClientRect = () => new DOMRect(x + 39, y + 240, 156, 156);
    return { ...FINGER, clientX: x + 80, clientY: y + 318 };
  }

  it('and for four seconds a thumb that still reaches for it does not dig down', () => {
    steer(2);
    onTop();
    press(3, 0);
    pass(3);
    expect(joypadIsAway()).toBe(true);
    lift(3, 0);
    onTop();
    const thumb = belowOnJoypad();
    expect(holdAt(thumb)).toEqual({ digsDown: false, isIdle: true });
    // Also when it just misses the old place.
    expect(holdAt({ ...thumb, clientY: (thumb.clientY ?? 0) - 95 })).toEqual({ digsDown: false, isIdle: true });
    pass(1);
    expect(holdAt(thumb)).toEqual({ digsDown: false, isIdle: true });
    pass(2);
    expect(holdAt(thumb)).toEqual({ digsDown: true, isIdle: false });
  });

  it('and presses elsewhere work as always right after that, and those that steer also work there', () => {
    onTop();
    steer(3);
    expect(joypadIsAway()).toBe(true);
    // At the old place, but beside the rig.
    const [{ x }, finger] = [game.rig, resting(3, 0)];
    find('.stick').getBoundingClientRect = () => new DOMRect((finger.clientX ?? 0) - 78, (finger.clientY ?? 0) - 78, 156, 156);
    press(0, 0, finger);
    pass(0.4);
    expect(game.rig.x).toBeGreaterThan(x + 0.5);
    lift(0, 0, finger);
    onTop();
    belowOnJoypad();
    expect(holdAt(resting(0, 2.5))).toEqual({ digsDown: true, isIdle: false });
  });

  it('and the four seconds go on while the player steers with the next press', () => {
    steer(3);
    press(3, 0);
    pass(4);
    lift(3, 0);
    const { x } = game.rig;
    onTop(x);
    expect(holdAt(belowOnJoypad()).digsDown).toBe(true);
  });

  it('and the four seconds do not run in a menu', () => {
    steer(3);
    onTop(); // Takes 1.5 seconds.
    const thumb = belowOnJoypad();
    tap('Escape');
    pass(5);
    clock += 1000;
    button('resume').click();
    clock += 1000;
    expect(holdAt(thumb).digsDown).toBe(false);
  });

  it('after three seconds of steering with one press', () => {
    press(4, 0);
    pass(2.5);
    expect(joypadIsAway()).toBe(false);
    pass(1);
    expect(joypadIsAway()).toBe(true);
    lift(4, 0);
  });

  it('but stays for a player who uses it and touches the game now and then', () => {
    for (let i = 0; i < 5; i++) {
      steer(2);
      point('pointerdown', 0, 0, FINGER, find('.stick'));
      point('pointercancel', 0, 0, FINGER, find('.stick'));
    }
    expect(joypadIsAway()).toBe(false);
  });

  it('but stays when the presses do nothing, or come from a mouse', () => {
    for (let i = 0; i < 5; i++) { shortTap(0, 3); pass(0.3); shortTap(0, 0, 0.5); pass(0.3); }
    for (let i = 0; i < 5; i++) { shortTap(i % 2 ? 2 : -2, 0, 0.2, MOUSE); pass(0.5); }
    shortTap(3, 0, 4, MOUSE);
    expect(joypadIsAway()).toBe(false);
    expect(stored()).toBeNull();
  });

  it('but not while a key hides it, because the player would not see it go', () => {
    tap('ArrowLeft');
    const finger = resting(9, 0);
    press(0, 0, finger);
    pass(4);
    expect(game.rig.x).toBeGreaterThan(21);
    expect(joypadIsAway()).toBe(false);
    lift(0, 0, finger);
  });

  it('and lets go of a thumb that still rests on it', () => {
    find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
    const thumb = { ...FINGER, clientX: 150, clientY: 80 };
    point('pointerdown', 0, 0, thumb, find('.stick'));
    pass(0.3);
    expect(game.rig.vx).toBeGreaterThan(1);
    tapOn(find('.hotbar [title="Pause"]'));
    clock += 1000;
    button('steering').click();
    button('resume').click();
    pass(1);
    expect(game.rig.vx).toBe(0);
  });

  it('and comes back at once with a tap on the small one, which the device remembers', () => {
    steer(3);
    expect(back().title).toBe('Bring back the joypad');
    tapOn(back());
    expect(isShown('.stick')).toBe(true);
    expect(isShown('.corner')).toBe(false);
    expect(stored()).toBe('joypad');
    steer(2);
    expect(joypadIsAway()).toBe(false);
    steer(1);
    expect(joypadIsAway()).toBe(true);
  });

  it('and says the first time how to get it back', () => {
    steer(3);
    expect(isShown('#toast')).toBe(true);
    expect(find('#toast').textContent).toBe('Tap the small joypad to get it back');
    // Refusals are red. This is none.
    const { backgroundColor } = getComputedStyle(find('#toast'));
    find('#toast').classList.remove('hint');
    expect(getComputedStyle(find('#toast')).backgroundColor).not.toBe(backgroundColor);
    pass(3);
    expect(isShown('#toast')).toBe(true);
    pass(1.5);
    expect(isShown('#toast')).toBe(false);
    tapOn(back());
    steer(3);
    expect(joypadIsAway()).toBe(true);
    expect(isShown('#toast')).toBe(false);
    tap('KeyM', 2);
    expect(find('#toast').classList.contains('hint')).toBe(false);
  });

  it('and says it at once while the radio is on, because the old place only counts for as long, and covers no message', () => {
    game.events.push({ kind: 'radio', message: { id: 'start', trigger: { kind: 'start' }, from: 'Bellwether', text: 'A few words. '.repeat(20) } });
    pass(0.1);
    expect(isShown('#radio')).toBe(true);
    steer(3);
    expect([find('#toast').textContent, isShown('#toast'), isShown('#radio')]).toEqual(['Tap the small joypad to get it back', true, true]);
    pass(4.5);
    expect([isShown('#toast'), isShown('#radio')]).toEqual([false, true]);
  });

  it('and stops saying that once the joypad is back, also if another message is there', () => {
    steer(3);
    expect(find('#toast').textContent).toBe('Tap the small joypad to get it back');
    tap('KeyM', 2);
    touchScreen();
    expect(find('#toast').textContent).toBe('Sound on');
    tapOn(back());
    expect(joypadIsAway()).toBe(false);
    pass(2.5);
    expect(isShown('#toast')).toBe(false);
  });

  it('and says that only after a warning that is on the screen, which can save the run', () => {
    steer(2);
    pass(2);
    game.rig.fuel = 0.2;
    pass(0.3);
    const warning = 'Fuel is low. With an empty tank below ground, you lose the rig.';
    expect(find('#toast').textContent).toBe(warning);
    steer(1);
    expect(joypadIsAway()).toBe(true);
    pass(0.7);
    expect(isShown('#toast')).toBe(true);
    expect(find('#toast').textContent).toBe(warning);
    pass(1);
    expect(isShown('#toast')).toBe(true);
    expect(find('#toast').textContent).toBe('Tap the small joypad to get it back');
    pass(4);
    expect(isShown('#toast')).toBe(false);
  });

  it('or goes and comes back in the pause menu', () => {
    tap('Escape');
    touchScreen();
    button('sound').click();
    button('sound').click();
    expect(button('steering').textContent).toBe('Steer withThe joypad');
    button('steering').click();
    expect(button('steering').textContent).toBe('Steer withTouches on the game');
    expect(joypadIsAway()).toBe(true);
    button('steering').click();
    expect(joypadIsAway()).toBe(false);
    button('resume').click();
    tap('ArrowLeft');
    tap('Escape');
    expect(document.querySelector('#screen button[data-key="steering"]')).toBeNull();
    tap('Escape');
  });

  it('and stays away while the game saves, the run ends, and the page opens again', () => {
    steer(3);
    expect(stored()).toBe('game');
    localStorage.setItem('gravelheart.joypad', 'left');
    /** What a page that opens now would show. */
    const reopen = (): string[] => {
      document.body.classList.remove('joypad-away', 'lefty');
      loadJoypad(localStorage);
      loadSide(localStorage);
      return [joypadIsAway() ? 'away' : 'here', joypadSide()];
    };
    press(3, 0);
    pass(3);
    lift(3, 0);
    expect(reopen()).toEqual(['away', 'left']);
    reload();
    expect(reopen()).toEqual(['away', 'left']);
    mouseClick('continue');
    wreck(currentGame(), 'scuttle');
    pass(2);
    expect(menuTitle()).toBe('Run over');
    expect(reopen()).toEqual(['away', 'left']);
    clock += 1000;
    mouseClick('new');
    clock += 1000;
    mouseClick('map-keeper');
    clock += 1000;
    mouseClick('bring-saw');
    pass(3);
    expect(reopen()).toEqual(['away', 'left']);
    // The other way around, going back to the joypad leaves the save alone.
    const saved = localStorage.getItem('gravelheart.save');
    tapOn(back());
    expect(localStorage.getItem('gravelheart.save')).toBe(saved);
    expect(reopen()).toEqual(['here', 'left']);
  });

  it('and only a device that remembers it starts without the joypad', () => {
    for (const [value, away] of [[null, false], ['joypad', false], ['{"game', false], ['game', true]] as const) {
      localStorage.clear();
      if (value !== null) localStorage.setItem('gravelheart.steering', value);
      loadJoypad(localStorage);
      expect(joypadIsAway(), String(value)).toBe(away);
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => { throw new Error('blocked'); });
    loadJoypad(localStorage);
    expect(joypadIsAway()).toBe(false);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    steer(3);
    vi.mocked(Storage.prototype.setItem).mockRestore();
    expect(joypadIsAway()).toBe(true);
  });

  it('without moving the camera', () => {
    const before = rigOnScreen();
    const covered = coveredByControls();
    document.body.classList.add('joypad-away');
    pass(1);
    expect(rigOnScreen()).toEqual(before);
    expect(coveredByControls()).toEqual(covered);
  });

  it('and leaves its place in the corner, within what the camera keeps clear, on either side', () => {
    steer(3);
    const px = (selector: string, property: string): number => Number.parseFloat(getComputedStyle(find(selector)).getPropertyValue(property));
    expect([px('.corner .tool', 'width'), px('.corner .tool', 'height')]).toEqual([46, 46]);
    expect(px('.enter', 'height')).toBeGreaterThanOrEqual(44);
    const height = px('.corner', 'bottom') + px('.corner', 'gap') + px('.corner .tool', 'height') + px('.enter', 'height');
    expect(height).toBeLessThanOrEqual(162);
    expect(getComputedStyle(find('.corner')).pointerEvents).toBe('none');
    for (const button of ['.enter', '.corner .tool']) expect(getComputedStyle(find(button)).pointerEvents, button).toBe('auto');
    expect(getComputedStyle(find('.corner')).direction).toBe('ltr');
    document.body.classList.add('lefty');
    expect(getComputedStyle(find('.corner')).direction).toBe('rtl');
    document.body.classList.remove('lefty');
  });

  it('and does not show anything of this to a player with a keyboard', () => {
    steer(3);
    tap('ArrowLeft');
    expect(isShown('.stick')).toBe(false);
    expect(isShown('.corner')).toBe(false);
  });
});

describe('entering without the joypad', () => {
  const steerByTouch = (): void => { document.body.classList.add('joypad-away'); };
  const parkAtDepot = (): void => {
    onTop((BUILDINGS.find((b) => b.id === 'depot')?.x ?? 0) + 1.5);
  };
  beforeEach(() => { start(); steerByTouch(); });

  it('has a yellow button with the name, only where there is something to enter', () => {
    onTop();
    expect(isShown('.enter')).toBe(false);
    parkAtDepot();
    expect(isShown('.enter')).toBe(true);
    expect(find('.enter').textContent).toBe('Fuel depot');
    expect(find('.enter .icon').childElementCount).toBe(1);
    tapOn(find('.enter'));
    expect(menuTitle()).toBe('Fuel depot');
    tap('Escape');
    touchScreen();
    onTop();
    expect(isShown('.enter')).toBe(false);
    tapOn(find('.enter'));
    expect(menuTitle()).toBeNull();
  });

  it('travels, and does not let a double tap travel back', () => {
    game.outposts.push({ x: 10, row: 60 });
    setCell(game.world, 10, 60, CELL.empty);
    putInCell(game, 10, 60);
    pass(0.3);
    expect(find('.enter').textContent).toBe('Town');
    tapOn(find('.enter'));
    pass(0.2);
    expect(game.rig.y).toBeLessThan(0);
    expect(find('.enter').textContent).toBe('Outpost');
    tapOn(find('.enter'));
    expect(game.rig.y).toBeLessThan(0);
    pass(0.6);
    tapOn(find('.enter'));
    expect(game.rig.y).toBeGreaterThan(50);
    pass(1);
    shortTap(0, 0);
    pass(0.05);
    // Also when the second one is slow.
    shortTap(0, 0, 0.25);
    pass(0.05);
    expect(game.rig.y).toBeLessThan(0);
  });

  it('works with a tap on the rig too, also with the joypad and with a mouse', () => {
    for (const [who, away] of [[FINGER, true], [FINGER, false], [MOUSE, false]] as const) {
      document.body.classList.toggle('joypad-away', away);
      parkAtDepot();
      shortTap(0.2, 0.2, 0.08, who);
      expect(menuTitle()).toBe('Fuel depot');
      clock += 1000;
      tap('Escape');
    }
  });

  it('counts a click on a button away from the rig, also soon after the one on the rig', () => {
    for (const who of [FINGER, MOUSE]) {
      onTop((BUILDINGS.find((b) => b.id === 'supply')?.x ?? 0) + 1.5);
      game.cash = 1000;
      const { clientX = 0, clientY = 0 } = resting(0, 0);
      shortTap(0, 0, 0.08, who);
      clock += 120;
      mouseClick('item-foam', clientX, clientY + 100);
      expect(game.cash).toBeLessThan(1000);
      clock += 1000;
      tap('Escape');
    }
  });

  it('buys fuel and sells with a quick click in the same spot, because on a phone these buttons open right there', () => {
    for (const who of [FINGER, MOUSE]) {
      for (const [id, key, cash] of [['depot', 'fill', 1000], ['depot', 'five', 1000], ['depot', 'charity', 0], ['assay', 'sell', 1000]] as const) {
        onTop((BUILDINGS.find((b) => b.id === id)?.x ?? 0) + 1.5);
        game.rig.fuel = 1;
        game.cash = cash;
        game.cargo.fill(0);
        if (id === 'assay') game.cargo[0] = 5;
        const has = (): readonly number[] => [game.cash, game.rig.fuel];
        const { clientX, clientY } = resting(0, 0);
        shortTap(0, 0, 0.08, who);
        const before = has();
        expect(before[0]).toBe(cash);
        clock += 120;
        mouseClick(key, clientX, clientY);
        expect(has(), key).not.toEqual(before);
        clock += 1000;
        tap('Escape');
      }
    }
  });

  it('buys nothing with the second half of a double-click on the rig', () => {
    onTop((BUILDINGS.find((b) => b.id === 'works')?.x ?? 0) + 1.5);
    game.cash = 1e6;
    const { clientX = 0, clientY = 0 } = resting(0, 0);
    // Far from the corner, where a click without a place would be.
    expect(Math.hypot(clientX, clientY)).toBeGreaterThan(100);
    shortTap(0, 0, 0.08, MOUSE);
    // The browser sends its own click too, for the same press.
    find('#game').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX, clientY }));
    expect(menuTitle()).toBe('The Works');
    clock += 120;
    mouseClick('buy-drill', clientX, clientY);
    expect(game.upgrades.drill).toBe(0);
    clock += 1000;
    mouseClick('buy-drill', clientX, clientY);
    expect(game.upgrades.drill).toBe(1);
  });

  it.each([
    ['rests on the rig', () => shortTap(0, 0, 0.5)],
    ['taps next to the rig', () => shortTap(0, -1)],
    ['starts at the rig and slides away', () => { press(0, 0); pass(0.03); slide(2, 0); slide(0, 0); pass(0.03); lift(); }],
    ['steers and ends at the rig', () => { press(1, 0); pass(0.1); slide(0, 0); lift(); }],
    ['lands at the edge of the rig and steers from there', () => {
      const edge = resting(0.45, 0);
      const beside = { ...edge, clientX: (edge.clientX ?? 0) + 10 };
      press(0, 0, edge);
      slide(0, 0, beside);
      pass(0.2);
      lift(0, 0, beside);
    }],
    ['is one half of a pinch', () => { press(0, 0); press(2, 0, SECOND); lift(); lift(2, 0, SECOND); }],
    ['is taken away by the phone', () => { press(0, 0); point('pointercancel', 0, 0); }],
  ])('does not happen when the finger %s', (_, move) => {
    parkAtDepot();
    move();
    pass(0.1);
    expect(menuTitle()).toBeNull();
  });

  it('does not show the ring of a press that does nothing while lifting the finger enters', () => {
    const isIdle = (): boolean => find('.steer-mark').classList.contains('idle');
    parkAtDepot();
    press(0.2, 0.2);
    for (let t = 0; t < 0.27; t += 1 / 60) {
      pass(1 / 60);
      expect(isIdle(), String(t)).toBe(false);
    }
    expect(isShown('.steer-mark')).toBe(true);
    // From here on, lifting does nothing.
    pass(0.1);
    expect(isIdle()).toBe(true);
    lift(0.2, 0.2);
    expect(menuTitle()).toBeNull();
    onTop();
    press(0.2, 0.2);
    pass(0.15);
    expect(isIdle()).toBe(true);
    lift(0.2, 0.2);
    // A press that was meant for the joypad enters nothing either.
    parkAtDepot();
    document.body.classList.remove('joypad-away');
    const { x, y } = rigOnScreen();
    find('.stick').getBoundingClientRect = () => new DOMRect(x - 156 - 20, y - 78, 156, 156);
    press(0, 0);
    pass(0.15);
    expect(isIdle()).toBe(true);
    lift();
    expect(menuTitle()).toBeNull();
  });

  it('does nothing with a tap on the rig where there is nothing to enter', () => {
    onTop();
    shortTap(0, 0);
    pass(0.5);
    expect(menuTitle()).toBeNull();
    expect(game.rig).toMatchObject({ x: 20.5, vx: 0, thrusting: false });
  });
});

describe('the Controls page', () => {
  beforeEach(start);
  const text = (): string => {
    tap('Escape');
    button('controls').click();
    const keys = find('.keys').textContent;
    tap('Escape');
    tap('Escape');
    return keys;
  };

  it('explains the mouse, the joypad, or the press on the game, whichever is in use', () => {
    expect(text()).toContain('Mouse');
    // A key hides the touch controls, so the page opens with a button here.
    touchScreen();
    tapOn(find('.hotbar [title="Pause"]'));
    clock += 1000;
    button('controls').click();
    expect(find('.keys').textContent).toContain('Joypad up');
    expect(find('.keys').textContent).toContain('Or hold the game');
    button('ok').click();
    button('steering').click();
    button('controls').click();
    for (const words of ['Hold the game', 'until the ring is full', 'Yellow name', 'Small joypad']) {
      expect(find('.keys').textContent).toContain(words);
    }
    expect(find('.keys').textContent).not.toContain('Joypad up');
  });
});
