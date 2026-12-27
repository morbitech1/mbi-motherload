// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS } from '../src/data/buildings';
import { NO_INPUT, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { nextDig, steerControls, type Dig } from '../src/ui/steer';
import { coveredByControls, joypadIsAway, loadJoypad } from '../src/ui/touch';
import { plainGame, putInCell } from './helpers';
import { begin, button, down, menuTitle, mouseClick, play, rigOnScreen, tap, up } from './page';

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
  for (const who of [FINGER, SECOND, MOUSE]) point('pointercancel', 0, 0, who);
  clock += 2000;
  game = begin(plainGame());
  game.rig.fuel = 10;
  touchScreen();
  pass(0.5);
}

describe('the direction of a press', () => {
  const at = (degrees: number, distance = 3): [number, number] => [Math.sin(degrees * Math.PI / 180) * distance, -Math.cos(degrees * Math.PI / 180) * distance];
  const OFF: Dig = { kind: 'off' };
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
      expect(steerControls(...at(degrees), { kind: 'waiting', wait: 1, left: 0.5 })).toEqual(NO_INPUT);
      expect(steerControls(...at(degrees), { kind: 'down' })).toEqual({ ...NO_INPUT, down: true });
    }
  });

  it('does nothing right at the rig', () => {
    for (let degrees = -180; degrees < 180; degrees += 15) {
      expect(steerControls(...at(degrees, 0.45), OFF)).toEqual(NO_INPUT);
      expect(nextDig({ kind: 'new' }, ...at(degrees, 0.45), 0.02)).toEqual(OFF);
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
      state = nextDig(state, ...at(degrees), 0.01);
      if (state.kind === 'down') return t;
    }
    return Infinity;
  };

  it('is down only within 20 degrees, and later for a finger that slid there', () => {
    for (const degrees of [180, 165, -165]) {
      expect(secondsTo({ kind: 'new' }, degrees)).toBeCloseTo(0.25, 1);
      expect(secondsTo(OFF, degrees)).toBeCloseTo(1, 1);
    }
    for (const degrees of [155, -155, 135, 90, 0]) expect(secondsTo({ kind: 'new' }, degrees)).toBe(Infinity);
  });

  it('stays down while the finger wobbles, and ends when it clearly leaves', () => {
    const waiting: Dig = { kind: 'waiting', wait: 0.25, left: 0.1 };
    expect(nextDig(waiting, ...at(154), 0.02).kind).toBe('waiting');
    expect(nextDig(waiting, ...at(148), 0.02)).toEqual(OFF);
    expect(nextDig({ kind: 'down' }, ...at(142), 0.02).kind).toBe('down');
    expect(nextDig({ kind: 'down' }, ...at(135), 0.02)).toEqual(OFF);
    expect(nextDig({ kind: 'down' }, ...at(180, 0.2), 0.02)).toEqual(OFF);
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
      pass(0.02);
    }
    expect(hasPassed).toBe(true);
    // With the fall over, the finger below it no longer asks for the thrusters.
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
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
    ['the window loses the focus', () => window.dispatchEvent(new Event('blur'))],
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

  it('lets go when the page goes to the background', () => {
    onTop();
    press(0, -4);
    pass(0.3);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    hidden.mockRestore();
    expect(menuTitle()).toBe('Paused');
    tap('Escape');
    pass(0.1);
    expect(game.rig.thrusting).toBe(false);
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

  it('starts later for a finger that slid there while it steered', () => {
    press(3, 0.5);
    pass(0.2);
    slide(0, 3);
    for (let t = 0; t < 0.8; t += 0.05) { pass(0.05); slide(0, 3); }
    expect(game.rig.action.kind).toBe('free');
    expect(game.rig.vx).toBeCloseTo(0);
    expect(fill()).toBeGreaterThan(0.7);
    for (let t = 0; t < 0.3; t += 0.05) { pass(0.05); slide(0, 3); }
    expect(game.rig.action).toMatchObject({ kind: 'digging', dir: 'down' });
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

  it('stop a finger that already steers, until both are up', () => {
    press(0, -4);
    pass(0.4);
    expect(game.rig.thrusting).toBe(true);
    press(3, 0, SECOND);
    pass(0.05);
    expect(game.rig.thrusting).toBe(false);
    lift(3, 0, SECOND);
    slide(0, -4);
    pass(0.2);
    expect(game.rig.thrusting).toBe(false);
    lift(0, -4);
    press(0, -4);
    pass(0.3);
    expect(game.rig.thrusting).toBe(true);
  });

  it('take turns when they are two thumbs, and the first one lifts right after the second one lands', () => {
    const first = resting(-3, 0);
    press(0, 0, first);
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

  it('do not dig down at once when they take turns', () => {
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

  it('steers with a finger that stays down after that', () => {
    tap('Escape');
    clock += 1000;
    mouseClick('resume');
    pass(0.2);
    press(3, 0);
    pass(0.2);
    expect(game.rig.vx).toBe(0);
    pass(0.4);
    expect(game.rig.vx).toBeGreaterThan(1);
    lift(3, 0);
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
    pass(3);
    expect(isShown('#toast')).toBe(true);
    pass(1.5);
    expect(isShown('#toast')).toBe(false);
    tapOn(back());
    steer(3);
    expect(joypadIsAway()).toBe(true);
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
    expect(find('.enter').textContent).toBe('Outpost, 305 m');
    tapOn(find('.enter'));
    expect(game.rig.y).toBeLessThan(0);
    pass(0.6);
    tapOn(find('.enter'));
    expect(game.rig.y).toBeGreaterThan(50);
    pass(1);
    for (let i = 0; i < 2; i++) { shortTap(0, 0); pass(0.05); }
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
