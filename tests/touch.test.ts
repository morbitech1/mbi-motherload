// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ACHIEVEMENT_IDS, ACHIEVEMENTS } from '../src/data/achievements';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { ITEM_IDS } from '../src/data/items';
import { ORES } from '../src/data/ores';
import { OUTPOST } from '../src/data/outposts';
import { PART_IDS } from '../src/data/parts';
import { BOSS_KINDS } from '../src/data/bosses';
import { radioFor } from '../src/data/radio';
import { Scene } from '../src/render/scene';
import { lowestMiddle, tileSize, townLift } from '../src/render/view';
import { CHOIR } from '../src/sim/choir';
import { createGame, NO_INPUT, type Game } from '../src/sim/state';
import { CELL, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { stickControls } from '../src/ui/stick';
import { coveredByControls, loadSide, panelsOnScreen, usesTouch } from '../src/ui/touch';
import { finishGear, finishJob, listenerOf, plainGame, putInCell } from './helpers';
import { begin, button, css, down, fitWindow, holdPhone, menuTitle, mouseClick, play, tap, up } from './page';

let game: Game;
/** The page's clock. It decides what counts as a double tap. */
let clock = 50_000;
vi.spyOn(performance, 'now').mockImplementation(() => clock);

/** The longest tap on the joypad that still enters, in milliseconds. */
const MAX_TAP = 300;

/** A new game that was last touched, so the joypad shows. */
function start(): void {
  localStorage.clear();
  clock += 1000;
  game = begin(createGame(1));
  find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
  find('.knob').getBoundingClientRect = () => new DOMRect(53, 53, 54, 54);
  for (const id of [1, 2]) thumb('pointerup', 0, 0, id);
  lift(document.body);
  play(0.5);
}

function find(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
}
const tool = (label: string): HTMLElement => {
  const found = document.querySelector(`.tool[title="${label}"]`);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${label} button`);
  return found;
};
const item = (name: string): HTMLElement => find(`.slot[aria-label="Use ${name}"]`);

type Kind = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

/** A thumb on the joypad, from -1 to 1 in both directions. The joypad is 160 pixels wide in these tests. */
function thumb(kind: Kind, x = 0, y = 0, pointerId = 1, isPrimary = false): void {
  find('.stick').dispatchEvent(new PointerEvent(kind, { pointerId, isPrimary, pointerType: 'touch', bubbles: true, clientX: 80 + x * 80, clientY: 80 + y * 80 }));
}

/** A thumb that went down on the knob lifts, with all that a browser sends. The page has to stop the click that would follow. */
function letGo(x = 0, y = 0): void {
  thumb('pointerup', x, y);
  const goesOn = find('.knob').dispatchEvent(Object.assign(
    new Event('touchend', { bubbles: true, cancelable: true }),
    { changedTouches: [{ identifier: 1, clientX: 80 + x * 80, clientY: 80 + y * 80 }], touches: [] }));
  expect(goesOn).toBe(false);
}

/** A tap in the middle of the joypad, some time after the last one. */
function tapMiddle({ after = 1000, lasts = 80, slip = 0 } = {}): void {
  clock += after;
  thumb('pointerdown');
  clock += lasts;
  letGo(slip / 80);
}

/** A second finger on the game. */
function moveOther(clientX: number, kind: Kind = 'pointermove', { clientY = 80, pointerType = 'touch' } = {}): void {
  find('#game').dispatchEvent(new PointerEvent(kind, { pointerId: 2, pointerType, bubbles: true, clientX, clientY }));
}

/** A second finger that goes down on the game and moves over it. */
function pinchWith(first: number, ...places: readonly number[]): void {
  moveOther(first, 'pointerdown');
  for (const x of places) moveOther(x);
}

const label = (): string | null => (find('.stick-label').hidden ? null : find('.stick-label').textContent);

function parkAt(id: BuildingId): void {
  game.rig.x = (BUILDINGS.find((b) => b.id === id)?.x ?? 0) + 1.5;
  play(0.1);
}

/**
 * A finger that touches a button in its middle and lifts at x, y, some time after the last one. A browser
 * then sends a click, unless the finger moved, another finger is down, or the page stops it.
 */
function lift(target: HTMLElement, { x = 50, y = 20, alone = true, after = 1000, box = () => new DOMRect(0, 0, 100, 40) } = {}): void {
  clock += after;
  target.getBoundingClientRect = box;
  const touch = (kind: string, clientX: number, clientY: number): boolean => target.dispatchEvent(Object.assign(
    new Event(kind, { bubbles: true, cancelable: true }),
    { changedTouches: [{ identifier: 7, clientX, clientY }], touches: alone ? [] : [{ identifier: 1 }] },
  ));
  touch('touchstart', 50, 20);
  const goesOn = touch('touchend', x, y);
  if (!alone || !goesOn || x !== 50 || y !== 20) return;
  // The browser clicks what is under the finger by now, and the button can have moved away.
  const { left, right } = target.getBoundingClientRect();
  const under = x >= left && x <= right ? target : document.body;
  under.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
}

// This one runs first, because the page starts its sound only once.
it('starts the sound when a finger lifts, and wakes it up again after that', () => {
  const started = vi.fn();
  const resume = vi.fn();
  window.AudioContext = new Proxy(window.AudioContext, {
    construct(target, args) {
      started();
      return new Proxy(Reflect.construct(target, args), { get: (sound, key) => (key === 'resume' ? resume : Reflect.get(sound, key)) });
    },
  });
  window.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch' }));
  expect(started).not.toHaveBeenCalled();
  window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch' }));
  expect(started).toHaveBeenCalledOnce();
  window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch' }));
  expect(started).toHaveBeenCalledOnce();
  expect(resume).toHaveBeenCalledOnce();
});

describe('the joypad', () => {
  /** A thumb outside of the middle has not let go, wherever it pushes. */
  const THUMB = { ...NO_INPUT, byScreen: true };
  beforeEach(start);

  it.each([
    ['left', -1, 0, { left: true }],
    ['right', 0.5, 0, { right: true }],
    ['up', 0.1, -1, { up: true }],
    ['down', 0.2, 1, { down: true }],
    ['down, a little too far left', -0.8, 1, { down: true }],
    ['up and left', -0.7, -0.7, { up: true, left: true }],
    ['up and right', 0.7, -0.7, { up: true, right: true }],
    ['right, a little too high', 1, -0.4, { right: true }],
    ['right, a little too low', 1, 0.7, { right: true }],
  ])('reads %s', (_, x, y, on) => {
    expect(stickControls(x, y)).toEqual({ ...THUMB, ...on });
  });

  it('never asks to dig down and drive at once', () => {
    for (let degrees = 0; degrees < 360; degrees += 3) {
      const c = stickControls(Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180));
      expect(c.left || c.right || c.up || c.down).toBe(true);
      if (c.down) expect(c).toEqual({ ...THUMB, down: true });
    }
  });

  it('steers from just outside the knob, and digs down 42 degrees to each side', () => {
    expect(stickControls(0.34, 0)).toEqual(NO_INPUT);
    expect(stickControls(0.1, -0.2)).toEqual(NO_INPUT);
    expect(stickControls(0.36, 0)).toEqual({ ...THUMB, right: true });
    const at = (fromDown: number) => stickControls(Math.sin(fromDown * Math.PI / 180), Math.cos(fromDown * Math.PI / 180));
    for (const side of [-1, 1]) {
      expect(at(41 * side)).toEqual({ ...THUMB, down: true });
      expect(at(43 * side)).toEqual({ ...THUMB, [side < 0 ? 'left' : 'right']: true });
    }
  });

  it('flies up to 62 degrees from straight up, and only straight up within 25', () => {
    const at = (fromUp: number) => stickControls(Math.sin(fromUp * Math.PI / 180), -Math.cos(fromUp * Math.PI / 180));
    for (const side of [-1, 1]) {
      const sideways = { [side < 0 ? 'left' : 'right']: true };
      expect(at(24 * side)).toEqual({ ...THUMB, up: true });
      expect(at(26 * side)).toEqual({ ...THUMB, up: true, ...sideways });
      expect(at(61 * side)).toEqual({ ...THUMB, up: true, ...sideways });
      expect(at(63 * side)).toEqual({ ...THUMB, ...sideways });
    }
  });

  it('drives the rig until the thumb lifts', () => {
    const { x } = game.rig;
    thumb('pointerdown', 0.9, 0);
    play(0.5);
    expect(game.rig.x).toBeGreaterThan(x + 0.5);
    thumb('pointermove', -0.9, 0);
    play(1);
    expect(game.rig.vx).toBeLessThan(0);
    thumb('pointerup');
    play(1);
    expect(game.rig.vx).toBeCloseTo(0);
  });

  it('digs down', () => {
    game.rig.x = 17.5;
    setCell(game.world, 17, 0, CELL.soil);
    play(0.2);
    thumb('pointerdown', 0, 0.9);
    play(1.5);
    expect(getCell(game.world, 17, 0)).toBe(CELL.empty);
    expect(game.rig.y).toBeGreaterThan(0);
  });

  it.each([
    ['the phone interrupts the touch', () => thumb('pointercancel')],
    ['the window loses the focus', () => { window.dispatchEvent(new Event('blur')); lift(button('resume')); }],
    ['a key hides it', () => {
      down('ArrowLeft');
      find('.stick').getBoundingClientRect = () => new DOMRect();
      thumb('pointermove', 0, -0.9);
      up('ArrowLeft');
    }],
  ])('flies, and lets go when %s', (_, interrupt) => {
    thumb('pointerdown', 0, -1);
    play(0.5);
    expect(game.rig.thrusting).toBe(true);
    interrupt();
    play(0.2);
    expect(game.rig.thrusting).toBe(false);
    expect(game.rig.vx).toBeCloseTo(0);
  });

  it('lets go when the page goes to the background', () => {
    thumb('pointerdown', 0, -1);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    hidden.mockRestore();
    expect(menuTitle()).toBe('Paused');
    lift(button('resume'));
    play(0.1);
    expect(game.rig.thrusting).toBe(false);
  });

  it('follows a new thumb when the browser never said that the last one lifted', () => {
    const { x } = game.rig;
    thumb('pointerdown', 0, -1, 1, true);
    thumb('pointerdown', 0.9, 0, 5, true);
    play(0.5);
    expect(game.rig.thrusting).toBe(false);
    expect(game.rig.x).toBeGreaterThan(x + 0.5);
    thumb('pointerup', 0.9, 0, 5);
  });

  it('opens no menu of the browser after a long press', () => {
    const event = new Event('contextmenu', { bubbles: true, cancelable: true });
    find('.stick').dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('follows the first finger only', () => {
    thumb('pointerdown', 0, -1, 1);
    thumb('pointerdown', 0, 1, 2);
    thumb('pointerup', 0, 1, 2);
    play(0.3);
    expect(game.rig.thrusting).toBe(true);
  });

  it('works together with a keyboard', () => {
    const { x } = game.rig;
    down('ArrowUp');
    thumb('pointerdown', 0.9, 0);
    play(0.5);
    expect(game.rig.thrusting).toBe(true);
    expect(game.rig.x).toBeGreaterThan(x);
    up('ArrowUp');
  });
});

describe('the joypad on the Listener', () => {
  it.each([['below', -2], ['left', 2], ['right', -2], ['above', 2.3]] as const)('takes the rig into its throat with one push down from beside it, when that came from %s', (side, dx) => {
    start();
    game = plainGame(2, 2);
    Object.assign(game.rig, { fuel: 1e6, hull: 1e6, mercy: 1e9 });
    game.radioLog.push('d470', 'wake', 'half');
    const floor = WORLD.soilRows + WORLD.chamberRows - 4;
    for (let y = floor - 5; y < floor + 4; y++) for (let x = 0; x < WORLD.width; x++) setCell(game.world, x, y, y < floor ? CELL.empty : CELL.loose);
    const l = listenerOf(game);
    Object.assign(l, { mode: 'fighting', act: { kind: 'gape', left: 4, spot: { side, column: 19, floor, top: floor - 3 }, shakeAt: 0 } });
    Object.assign(game.rig, { x: 19.5 + dx, y: floor - RIG.halfHeight, vx: 0, vy: 0, grounded: true });
    begin(game);
    const { hp } = l;
    thumb('pointerdown', 0, 0.8);
    play(1);
    thumb('pointerup', 0, 0.8);
    expect(l.hp).toBeLessThan(hp);
    expect(game.rig).toMatchObject({ onBoss: true, action: { kind: 'free' } });
    expect(game.stats.tilesDug).toBe(0);
  });
});

describe('the middle of the joypad', () => {
  beforeEach(start);

  it('enters the building in front of the rig with a short tap', () => {
    expect(label()).toBeNull();
    parkAt('depot');
    expect(label()).toBe('Fuel depot');
    expect(find('.knob').title).toBe('Enter the fuel depot');
    expect(find('.stick').classList.contains('ready')).toBe(true);
    tapMiddle();
    expect(menuTitle()).toBe('Fuel depot');
    expect(find('#screen .close').textContent).toBe('Close');
  });

  it('is plain and does nothing where there is nothing to enter', () => {
    parkAt('depot');
    game.rig.x = 20;
    play(0.1);
    expect(label()).toBeNull();
    expect(find('.stick').classList.contains('ready')).toBe(false);
    expect(find('.knob').childElementCount).toBe(0);
    tapMiddle();
    play(0.3);
    expect(menuTitle()).toBeNull();
    expect(game.rig).toMatchObject({ x: 20, vx: 0, thrusting: false });
  });

  it.each([
    ['leaves the middle and comes back', () => { thumb('pointerdown'); thumb('pointermove', 0.9, 0); thumb('pointermove'); letGo(); }],
    ['starts at the edge and ends in the middle', () => { thumb('pointerdown', 0.9, 0); thumb('pointerup'); }],
    ['nudges the edge for a moment', () => { thumb('pointerdown', 0.9, 0); clock += 100; letGo(0.9, 0); }],
    ['flicks to the side', () => { thumb('pointerdown'); letGo(0.6, 0); }],
    ['rests in the middle', () => tapMiddle({ lasts: MAX_TAP + 10 })],
    ['pushes a little inside the middle and stops', () => tapMiddle({ slip: 14 })],
    ['pushes a little inside the middle and comes back', () => { thumb('pointerdown', -0.1); thumb('pointermove', 0.1); thumb('pointermove', -0.1); letGo(-0.1); }],
    ['is interrupted by the phone', () => { thumb('pointerdown'); thumb('pointercancel'); }],
    ['is one half of a pinch of a single move', () => { thumb('pointerdown', 0, 0, 1, true); pinchWith(300, 300 + 13); letGo(); }],
    ['joins a finger that then makes a single move', () => { pinchWith(300); thumb('pointerdown', 0.1, 0); moveOther(313); letGo(0.1, 0); }],
    ['is one half of a pinch up or down', () => { pinchWith(300); thumb('pointerdown'); moveOther(300, 'pointermove', { clientY: 93 }); letGo(); }],
    ['is one half of a pinch that the browser reports only at its end', () => { thumb('pointerdown', 0, 0, 1, true); pinchWith(300); moveOther(400, 'pointerup'); letGo(); }],
    ['is one half of a quick pinch', () => { thumb('pointerdown', 0, 0, 1, true); pinchWith(300, 340, 380); letGo(); }],
    ['joins a finger that already moves over the game', () => {
      pinchWith(200, 260);
      thumb('pointerdown', 0.1, 0);
      pinchWith(280, 300, 340);
      letGo(0.1, 0);
    }],
  ])('does not enter when the thumb %s', (_, move) => {
    parkAt('depot');
    clock += 1000;
    move();
    play(0.1);
    expect(menuTitle()).toBeNull();
    expect(label()).toBe('Fuel depot');
  });

  it('still enters while another finger only rests on the screen', () => {
    parkAt('depot');
    clock += 1000;
    thumb('pointerdown');
    pinchWith(300, 303, 298);
    letGo();
    expect(menuTitle()).toBe('Fuel depot');
  });

  it.each([
    ['slips by 12 pixels', () => { thumb('pointerdown'); pinchWith(300, 300 + 12); }],
    ['slid a little while the thumb rested before', () => {
      pinchWith(100);
      thumb('pointerdown');
      clock += 1000;
      for (let x = 101; x <= 112; x++) moveOther(x);
      letGo();
      clock += 1000;
      thumb('pointerdown');
      moveOther(113);
    }],
    ['slid a long way while the thumb rested before', () => { pinchWith(100); thumb('pointerdown'); clock += 1000; moveOther(300); letGo(); thumb('pointerdown'); moveOther(301); }],
    ['lands far from where the browser lost it', () => { pinchWith(100); clock += 5000; thumb('pointerdown', 0, 0, 1, true); pinchWith(300, 301); }],
    ['is a mouse', () => {
      moveOther(500, 'pointermove', { pointerType: 'mouse' });
      thumb('pointerdown');
      moveOther(100, 'pointermove', { pointerType: 'mouse' });
    }],
    ['rests after it moved a long way', () => { pinchWith(100, 200, 300); thumb('pointerdown'); moveOther(304); moveOther(296); }],
  ])('still enters while another finger %s', (_, touch) => {
    parkAt('depot');
    clock += 1000;
    touch();
    letGo();
    expect(menuTitle()).toBe('Fuel depot');
  });

  it('enters with each tap while another finger slides a little during every one', () => {
    parkAt('depot');
    pinchWith(100);
    for (const x of [105, 110, 115]) {
      clock += 1000;
      thumb('pointerdown');
      moveOther(x);
      letGo();
      expect(menuTitle(), `at ${x}`).toBe('Fuel depot');
      clock += 1000;
      lift(button('close'));
      play(0.1);
    }
  });

  it('never zooms while one finger is on the joypad', () => {
    localStorage.removeItem('gravelheart.zoom');
    for (const [x, y] of [[0, 0], [0.9, 0], [0, -1]] as const) {
      thumb('pointerdown', x, y, 1, true);
      pinchWith(300, 400, 500);
      thumb('pointermove', x + 0.2, y);
      pinchWith(600);
      thumb('pointerup', x + 0.2, y);
      find('#game').dispatchEvent(new PointerEvent('pointerup', { pointerId: 2, pointerType: 'touch', bubbles: true }));
    }
    expect(localStorage.getItem('gravelheart.zoom')).toBeNull();
  });

  it.each([['takes its time', { lasts: MAX_TAP - 10 }], ['is not quite still', { slip: 10 }]])('enters with a tap that %s', (_, how) => {
    parkAt('depot');
    tapMiddle(how);
    expect(menuTitle()).toBe('Fuel depot');
  });

  it('enters with a tap on the name above it, which never steers', () => {
    parkAt('depot');
    const name = find('.stick-label');
    name.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, isPrimary: true, pointerType: 'touch', bubbles: true, clientX: 80, clientY: 5 }));
    play(0.3);
    expect(game.rig.thrusting).toBe(false);
    expect(game.rig.y).toBeCloseTo(-RIG.halfHeight);
    lift(name);
    expect(menuTitle()).toBe('Fuel depot');
  });

  it('does not let a second tap press something in the menu that opened', () => {
    parkAt('depot');
    game.rig.fuel = 1;
    game.cash = 1000;
    tapMiddle();
    clock += 200;
    mouseClick('five', 80 + 10, 80 + 10); // The joypad is there.
    expect(game.cash).toBe(1000);
    clock += 600;
    mouseClick('five', 80 + 10, 80 + 10);
    expect(game.cash).toBeLessThan(1000);
  });

  it('counts the first tap on a button away from the joypad, however soon that comes after the one that entered', () => {
    for (const after of [0, 50, 200, 450]) {
      parkAt('depot');
      game.rig.fuel = 1;
      game.cash = 1000;
      tapMiddle();
      clock += after;
      mouseClick('five', 80, 80 - 200);
      expect(game.cash, `after ${after} ms`).toBeLessThan(1000);
      clock += 1000;
      lift(button('close'));
      play(0.1);
    }
  });

  it('does not enter again with the finger that closed the menu', () => {
    parkAt('depot');
    tapMiddle();
    lift(button('close'));
    play(0.1);
    tapMiddle({ after: 200 });
    expect(menuTitle()).toBeNull();
    tapMiddle({ after: 600 });
    expect(menuTitle()).toBe('Fuel depot');
  });

  it('travels, and does not let a double tap travel back', () => {
    game = begin(plainGame());
    putInCell(game, 10, 60);
    game.items.outpost = 1;
    play(0.5);
    lift(item('Outpost kit'));
    play(0.2);
    expect(label()).toBe('Town');
    tapMiddle();
    play(0.2);
    expect(game.rig.y).toBeLessThan(0);
    expect(label()).toBe('Outpost');
    const [built] = game.outposts.splice(0, 1, { x: 10, row: 70 });
    play(0.1);
    expect(find('.knob').title).toBe('Go to your outpost at 355 m');
    if (built) game.outposts.splice(0, 1, built);
    play(0.1);
    expect(find('.knob').title).toBe('Go to your outpost at 305 m');
    tapMiddle({ after: 200 });
    expect(game.rig.y).toBeLessThan(0);
    tapMiddle({ after: 400 });
    expect(game.rig.y).toBeGreaterThan(50);
  });

  it('opens the list of outposts, and a tap on one goes there', () => {
    game = begin(plainGame());
    game.outposts.push({ x: 30, row: 60 }, { x: 4, row: 60 });
    play(0.5);
    expect(label()).toBe('Outposts');
    tapMiddle();
    expect(menuTitle()).toBe('Outposts');
    expect(button('outpost-4-60').textContent).toContain('75\u00a0m left');
    lift(button('outpost-4-60'));
    expect(menuTitle()).toBeNull();
    expect([Math.floor(game.rig.x), Math.floor(game.rig.y)]).toEqual([4, 60]);
  });

  it('goes to an outpost with a quick tap in the same spot, because on a phone one opens right there, and not back with a third', () => {
    game = begin(plainGame());
    game.outposts.push({ x: 30, row: 60 }, { x: 4, row: 60 });
    setCell(game.world, 4, 60, CELL.empty);
    play(0.5);
    tapMiddle();
    clock += 100;
    mouseClick('outpost-4-60', 80 + 10, 80 + 10);
    expect(menuTitle()).toBeNull();
    expect([Math.floor(game.rig.x), Math.floor(game.rig.y)]).toEqual([4, 60]);
    play(0.1);
    tapMiddle({ after: 100 });
    expect(game.rig.y).toBeGreaterThan(50);
    tapMiddle({ after: 600 });
    expect(game.rig.y).toBeLessThan(0);
  });

  it('closes the list of outposts with a quick tap on Close, but not with a double tap on the joypad', () => {
    game = begin(plainGame());
    game.outposts.push({ x: 30, row: 60 }, { x: 4, row: 60 });
    play(0.5);
    tapMiddle();
    clock += 100;
    mouseClick('close', 80 + 10, 80 + 10);
    expect(menuTitle()).toBe('Outposts');
    clock += 100;
    mouseClick('close', 80, 80 - 200);
    expect(menuTitle()).toBeNull();
  });
});

describe('buttons on a touchscreen', () => {
  beforeEach(start);

  /** Room in the tank for several cans, so a second press would count. */
  function needFuel(): void {
    game.items.jerrycan = 5;
    game.upgrades.tank = 4;
    game.rig.fuel = 1;
    play(0.5);
  }

  it('use an item once for each tap', () => {
    needFuel();
    lift(item('Jerrycan'));
    expect(game.items.jerrycan).toBe(4);
  });

  it('work for a second finger while the thumb steers', () => {
    needFuel();
    thumb('pointerdown', 0, -1);
    lift(item('Jerrycan'), { alone: false });
    expect(game.items.jerrycan).toBe(4);
  });

  it('do nothing when the finger slides off first', () => {
    needFuel();
    lift(item('Jerrycan'), { x: 110 });
    expect(game.items.jerrycan).toBe(5);
  });

  it('use an item each time in a row of quick taps', () => {
    needFuel();
    lift(item('Jerrycan'));
    lift(item('Jerrycan'), { after: 150 });
    expect(game.items.jerrycan).toBe(3);
  });

  it('answer a mouse too', () => {
    needFuel();
    const click = (el: HTMLElement): boolean => el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    click(item('Jerrycan'));
    expect(game.items.jerrycan).toBe(4);
    parkAt('depot');
    click(find('.prompt'));
    expect(menuTitle()).toBe('Fuel depot');
  });

  it('answer the first tap after a key, although the joypad then moves them', () => {
    needFuel();
    tap('ArrowLeft');
    lift(item('Jerrycan'), { box: () => new DOMRect(document.body.classList.contains('touch') ? 500 : 0, 0, 100, 40) });
    expect(game.items.jerrycan).toBe(4);
  });

  it('give up the focus, so a key does not press them again', () => {
    needFuel();
    item('Jerrycan').focus();
    expect(document.activeElement).toBe(item('Jerrycan'));
    lift(item('Jerrycan'));
    expect(document.activeElement).toBe(document.body);
  });

  it('do not let a double tap press something in the menu that opens', () => {
    lift(tool('Pause'));
    expect(menuTitle()).toBe('Paused');
    lift(button('scuttle'), { after: 300 });
    expect(menuTitle()).toBe('Paused');
    lift(button('scuttle'), { after: 700 });
    expect(menuTitle()).toBe('Scuttle the rig?');
  });

  it.each([
    ['button of a shop', () => lift(find('.enter')), { x: 50, y: 20 }],
    ['middle of the joypad', () => tapMiddle(), { x: 80, y: 80 }],
  ] as const)('do not let a double tap on the %s buy something in the shop', (_, enter, { x, y }) => {
    game.cash = 1e6;
    parkAt('works');
    enter();
    expect(menuTitle()).toBe('The Works');
    clock += 150;
    mouseClick('buy-drill', x + 10, y + 10); // A finger never lands on exactly the same spot.
    expect(game.upgrades.drill).toBe(0);
    lift(button('buy-drill'));
    expect(game.upgrades.drill).toBe(1);
  });

  it('let a double tap buy only one tier, also if another finger lifts between the two taps', () => {
    game.cash = 1e6;
    parkAt('works');
    lift(find('.enter'));
    lift(button('buy-drill'), { alone: false });
    lift(button('buy-drill'), { after: 150 });
    expect(game.upgrades.drill).toBe(1);
  });

  it('do not let a double tap press something behind the menu that closes', () => {
    needFuel();
    lift(tool('Pause'));
    lift(button('close'));
    expect(menuTitle()).toBeNull();
    lift(tool('Pause'), { after: 250 });
    expect(menuTitle()).toBeNull();
    lift(item('Jerrycan'), { after: 200 });
    expect(game.items.jerrycan).toBe(5);
    lift(item('Jerrycan'), { after: 100 });
    expect(game.items.jerrycan).toBe(4);
  });

  it('answer in a menu while the thumb still rests on the joypad', () => {
    thumb('pointerdown', 0, -1);
    lift(tool('Pause'), { alone: false });
    lift(button('sound'), { alone: false, y: 33 });
    expect(button('sound').textContent).toBe('SoundOn');
    lift(button('sound'), { alone: false, y: 31 });
    expect(button('sound').textContent).toBe('SoundOff');
    lift(button('sound'), { alone: false });
    lift(button('resume'), { alone: false });
    expect(menuTitle()).toBeNull();
    play(0.1);
    expect(game.rig.thrusting).toBe(true);
  });

  it('show what an achievement is about, without drawing the menu again', () => {
    game.stats.tilesDug = 1_000;
    play(0.1);
    lift(tool('Pause'));
    lift(button('achievements'));
    const [tiles, locked] = [ACHIEVEMENT_IDS.indexOf('tiles'), ACHIEVEMENT_IDS.indexOf('beat')].map((i) => button(`badge-${i}`));
    if (!tiles || !locked) throw new Error('no badges');
    expect(find('.badge-detail').textContent).toContain('Tap an icon');
    lift(tiles);
    expect(find('.badge-detail').textContent).toContain(ACHIEVEMENTS.tiles.how);
    lift(locked, { alone: false });
    expect(find('.badge-detail').textContent).toBe(`${ACHIEVEMENTS.beat.name}${ACHIEVEMENTS.beat.how}Not unlocked yet`);
    expect(tiles.isConnected).toBe(true);
    lift(find('#screen .close'));
    expect(menuTitle()).toBe('Paused');
  });

  it('leave a finger on its own in a menu to the browser, which knows when it scrolls', () => {
    lift(tool('Pause'));
    lift(button('sound'), { y: 25 });
    expect(button('sound').textContent).toBe('SoundOn');
    lift(button('sound'));
    expect(button('sound').textContent).toBe('SoundOff');
    lift(button('sound'));
  });

  it('press nothing in a menu when they cannot be used', () => {
    lift(tool('Pause'));
    lift(button('resume'));
    game.cash = 0;
    parkAt('works');
    tapMiddle();
    const dear = [...document.querySelectorAll('#screen button')].find((b) => b instanceof HTMLButtonElement && b.disabled);
    if (!(dear instanceof HTMLButtonElement)) throw new Error('every button works');
    const clicked = vi.fn();
    dear.addEventListener('click', clicked);
    lift(dear, { alone: false });
    expect(clicked).not.toHaveBeenCalled();
  });

  it('open the cargo bay and pause the game, but not over another menu', () => {
    lift(tool('Cargo bay'));
    expect(menuTitle()).toBe('Cargo bay');
    lift(tool('Pause'));
    expect(menuTitle()).toBe('Cargo bay');
    find('#screen .close').click();
    lift(tool('Pause'));
    expect(menuTitle()).toBe('Paused');
  });
});

describe('the controls on the screen', () => {
  beforeEach(start);

  it('follow what the player used last', () => {
    expect(document.body.classList.contains('touch')).toBe(true);
    tap('ArrowLeft');
    expect(document.body.classList.contains('touch')).toBe(false);
    document.body.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(document.body.classList.contains('touch')).toBe(false);
    lift(document.body);
    expect(document.body.classList.contains('touch')).toBe(true);
  });

  it('name the key of an item in the store only for a player with a keyboard', () => {
    parkAt('supply');
    tapMiddle();
    expect(menuTitle()).toBe('Odds & Ends');
    expect(find('#screen .tiers').textContent).not.toContain('key');
    tap('Escape');
    play(0.1);
    tap('KeyE');
    expect(find('#screen .tiers').textContent).toContain('key 1');
  });

  it('explain the joypad or the keys, whichever is in use', () => {
    lift(tool('Pause'));
    find('#screen button[data-key="controls"]').click();
    expect(find('.keys').textContent).toContain('Joypad up');
    find('#screen .close').click();
    tap('Escape');
    tap('Escape');
    find('#screen button[data-key="controls"]').click();
    expect(find('.keys').textContent).toContain('Up or Space');
  });
});

describe('the camera', () => {
  const size = { width: window.innerWidth, height: window.innerHeight };
  beforeEach(start);
  afterEach(() => Object.assign(window, { innerWidth: size.width, innerHeight: size.height }));

  /** Where the rig is on the screen, in CSS pixels, with its feet as the lowest point. */
  function rigOnScreen(width: number, height: number, x: number, y: number): { left: number; right: number; bottom: number } {
    Object.assign(window, { innerWidth: width, innerHeight: height });
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('no canvas');
    const scene = new Scene(canvas);
    Object.assign(game.rig, { x, y });
    scene.snapTo(game);
    const { left, top, tile } = scene.corner();
    return { left: (x - RIG.halfWidth) * tile - left, right: (x + RIG.halfWidth) * tile - left, bottom: (y + RIG.halfHeight) * tile - top };
  }
  const floor = WORLD.soilRows + WORLD.chamberRows - 0.36;

  it.each([
    [320, 568, 0, 162], [375, 553, 0, 162], [360, 640, 0, 162], [390, 844, 0, 162],
    [568, 320, 162, 88], [667, 331, 162, 88], [844, 390, 162, 88], [1024, 768, 162, 88],
  ])('keeps the rig clear of the controls on both sides and at the bottom at %i x %i', (width, height, sides, bottom) => {
    for (const x of [0.36, 3, 20, 37, 39.64]) {
      for (const y of [-0.36, 30, floor]) {
        const rig = rigOnScreen(width, height, x, y);
        expect(rig.left).toBeGreaterThanOrEqual(sides - 1);
        expect(rig.right).toBeLessThanOrEqual(width - sides + 1);
        expect(rig.bottom).toBeLessThanOrEqual(height - bottom + 1);
      }
    }
  });

  it('stops at the edge of the world when nothing covers it', () => {
    tap('ArrowLeft');
    expect(rigOnScreen(1280, 760, 0.5, 30).left).toBeLessThan(20);
    expect(rigOnScreen(1280, 760, 20, floor).bottom).toBeGreaterThan(760 - 100);
  });
});

describe('the view', () => {
  const PHONES = [[375, 553], [360, 640], [390, 844], [667, 331], [844, 390]] as const;

  it('shows enough of the ground on every phone', () => {
    for (const [w, height] of PHONES) {
      const tile = tileSize(w * 2, height * 2);
      expect(w * 2 / tile).toBeGreaterThan(9);
      expect(height * 2 / tile).toBeGreaterThan(9);
    }
  });

  it('is the same as before on computer screens', () => {
    for (const [w, height] of [[1280, 760], [1920, 1080], [1024, 768], [2560, 1080]] as const) {
      expect(tileSize(w, height)).toBe(Math.round(Math.max(w / 23, height / 13)));
      expect(townLift(13, 0, 1)).toBeCloseTo(2.73);
    }
  });

  it('keeps the floor of the chamber above the items on an upright phone', () => {
    const [rows, covered] = [19, 4.1];
    const bottom = lowestMiddle(534, rows, covered) + rows / 2;
    expect(bottom - covered).toBeCloseTo(534);
    expect(lowestMiddle(534, 13, 0)).toBe(529);
  });

  it('keeps the rig in town above the items on an upright phone, with room to press below it', () => {
    for (const [w, height] of PHONES.filter(([a, b]) => b > a)) {
      const rows = height / (tileSize(w * 2, height * 2) / 2);
      const covered = 162 / height * rows;
      expect(rows / 2 + townLift(rows, covered, 3.5)).toBeLessThanOrEqual(rows - covered - 3.5 + 1e-9);
    }
  });
});

describe('the icons for items', () => {
  beforeEach(start);

  /** The numbers of the icons on the screen. An empty place shows as a dash. */
  const shown = (): string => [...document.querySelectorAll('.slot')]
    .filter((slot) => slot instanceof HTMLElement && !slot.hidden)
    .map((slot) => (getComputedStyle(slot).opacity === '0' ? '-' : slot.querySelector('.slot-key')?.textContent)).join('');
  const own = (items: Partial<Game['items']>): void => {
    for (const id of ITEM_IDS) game.items[id] = items[id] ?? 0;
    begin(game);
    play(0.5);
  };

  it('show only what the player has, and keep their numbers', () => {
    own({});
    expect(shown()).toBe('');
    own({ jerrycan: 1, slingshot: 2 });
    expect(shown()).toBe('15');
    expect(item('Slingshot').querySelector('.slot-key')?.textContent).toBe('5');
  });

  it('keep the place of the last one for a moment, so a double tap uses nothing else', () => {
    own({ jerrycan: 1, foam: 1, cap: 1 });
    game.upgrades.tank = 4;
    game.rig.fuel = 1;
    lift(item('Jerrycan'));
    play(0.1);
    expect(shown()).toBe('-23');
    lift(item('Jerrycan'), { after: 100 });
    play(0.1);
    expect(find('#toast').textContent).toBe('No jerrycan left');
    expect(game.items).toMatchObject({ jerrycan: 0, foam: 1, cap: 1 });
    play(1);
    lift(item('Jerrycan'));
    play(1);
    expect(shown()).toBe('-23');
    play(1);
    expect(shown()).toBe('23');
  });

  it('do not answer right after they moved', () => {
    own({ jerrycan: 1, slingshot: 2 });
    game.items.jerrycan = 0;
    play(1.6);
    expect(shown()).toBe('5');
    lift(item('Slingshot'));
    play(0.1);
    expect(find('#toast').textContent).not.toBe('You are already up top');
    play(0.5);
    lift(item('Slingshot'));
    play(0.1);
    expect(find('#toast').textContent).toBe('You are already up top');
  });

  it('show an item as soon as it is bought', () => {
    own({});
    game.cash = 1e6;
    parkAt('supply');
    tapMiddle();
    lift(button('item-foam'));
    play(0.1);
    expect(shown()).toBe('2');
  });
});

describe('the side of the joypad', () => {
  beforeEach(start);
  afterEach(() => { localStorage.clear(); loadSide(localStorage); });
  const isLeft = (): boolean => document.body.classList.contains('lefty');

  it('is the right one at first, and the pause menu switches it', () => {
    expect(isLeft()).toBe(false);
    lift(tool('Pause'));
    expect(button('side').textContent).toBe('JoypadRight');
    lift(button('side'));
    expect(button('side').textContent).toBe('JoypadLeft');
    expect(isLeft()).toBe(true);
    lift(button('side'));
    expect(isLeft()).toBe(false);
  });

  it('stays after a reload, and in a new game', () => {
    lift(tool('Pause'));
    lift(button('side'));
    document.body.classList.remove('lefty');
    loadSide(localStorage);
    expect(isLeft()).toBe(true);
    begin(createGame(2));
    expect(isLeft()).toBe(true);
  });

  it('is the right one when the stored value is damaged or the storage is blocked', () => {
    localStorage.setItem('gravelheart.joypad', '{"left"');
    loadSide(localStorage);
    expect(isLeft()).toBe(false);
    const blocked = (): never => { throw new Error('blocked'); };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(blocked);
    loadSide(localStorage);
    expect(isLeft()).toBe(false);
    lift(tool('Pause'));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(blocked);
    lift(button('side'));
    expect(button('side').textContent).toBe('JoypadLeft');
  });

  it('lets go of the rig when it switches', () => {
    thumb('pointerdown', 0, -1);
    lift(tool('Pause'), { alone: false });
    lift(button('side'), { alone: false });
    lift(button('resume'), { alone: false });
    play(0.1);
    expect(menuTitle()).toBeNull();
    expect(game.rig.thrusting).toBe(false);
  });

  it('is no choice for a player with a keyboard', () => {
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    expect(document.querySelector('#screen button[data-key="side"]')).toBeNull();
  });
});

describe('the places of the controls', () => {
  const size = { width: window.innerWidth, height: window.innerHeight };
  beforeEach(start);
  afterEach(() => {
    Object.assign(window, { innerWidth: size.width, innerHeight: size.height });
    document.body.classList.remove('lefty', 'moves-out');
    holdPhone('sideways');
  });

  const px = (selector: string, property: string): number => {
    const value = Number.parseFloat(getComputedStyle(find(selector)).getPropertyValue(property));
    if (Number.isNaN(value)) throw new Error(`${selector} has no ${property}`);
    return value;
  };
  /** How far something reaches in from its side of the screen. */
  const reach = (selector: string, side: 'start' | 'end', width = px(selector, 'width')): number => px(selector, `inset-inline-${side}`) + width;
  const COLUMNS = 3;
  /** The height of the block with Cargo, Pause, and every item. The outpost kit and the tuning fork share a place. */
  const blockHeight = (): number =>
    px('.hotbar', 'bottom') + Math.ceil((ITEM_IDS.length + 1) / COLUMNS) * (px('.slot', 'height') + px('.hotbar', 'gap')) - px('.hotbar', 'gap');

  it('take touches, and hide while the player uses the keyboard', () => {
    for (const selector of ['.stick', '.stick-label', '.slot', '.tool']) expect(getComputedStyle(find(selector)).pointerEvents, selector).toBe('auto');
    // Without this, a browser can take a drag for a scroll.
    for (const selector of ['.stick', '.knob']) expect(getComputedStyle(find(selector)).touchAction, selector).toBe('none');
    expect(getComputedStyle(find('.stick')).display).toBe('grid');
    expect(getComputedStyle(find('.tool')).display).toBe('block');
    expect(getComputedStyle(find('.prompt')).display).toBe('none');
    tap('ArrowLeft');
    expect(usesTouch()).toBe(false);
    parkAt('depot');
    expect(getComputedStyle(find('.stick')).display).toBe('none');
    expect(getComputedStyle(find('.tool')).display).toBe('none');
    expect(getComputedStyle(find('.prompt')).display).not.toBe('none');
  });

  it('swap sides together', () => {
    const directions = (): string[] => ['.stick', '.hotbar'].map((selector) => getComputedStyle(find(selector)).direction);
    expect(directions()).toEqual(['ltr', 'ltr']);
    document.body.classList.add('lefty');
    expect(directions()).toEqual(['rtl', 'rtl']);
    document.body.classList.remove('lefty');
  });

  it('start with Cargo and Pause, so items that come and go never move them', () => {
    expect([...find('.hotbar').children].slice(0, 2)).toEqual([tool('Cargo bay'), tool('Pause')]);
    expect(getComputedStyle(find('.hotbar')).flexWrap).toBe('wrap-reverse');
  });

  it('leave room for buttons of 46 pixels in three columns, also at 320 pixels', () => {
    for (const selector of ['.slot', '.tool']) expect([px(selector, 'width'), px(selector, 'height')], selector).toEqual([46, 46]);
    expect(px('.hotbar', 'width')).toBe(COLUMNS * 46 + (COLUMNS - 1) * px('.hotbar', 'gap'));
    expect(reach('.hotbar', 'start') + reach('.stick', 'end')).toBeLessThanOrEqual(320);
  });

  it('match what the camera keeps clear, held sideways', () => {
    Object.assign(window, { innerWidth: 667, innerHeight: 331 });
    const { sides } = coveredByControls();
    expect(reach('.hotbar', 'start')).toBe(sides);
    expect(reach('.stick', 'end')).toBeLessThanOrEqual(sides);
    for (const side of ['left', 'right']) expect(px('#radio', side)).toBeGreaterThanOrEqual(sides);
    expect(px('#banner', 'left') + px('#banner', 'max-width')).toBeLessThanOrEqual(sides);
  });

  it('match what the camera keeps clear on a computer', () => {
    tap('ArrowLeft');
    expect(px('.hotbar', 'bottom') + px('.slot', 'height')).toBe(coveredByControls().bottom);
    expect(coveredByControls().sides).toBe(0);
  });

  it('match what the camera keeps clear, held upright', () => {
    Object.assign(window, { innerWidth: 390, innerHeight: 664 });
    expect(blockHeight()).toBe(coveredByControls().bottom);
    expect(px('.stick', 'height')).toBeLessThanOrEqual(coveredByControls().bottom);
  });

  type Size = readonly [width: number, height: number];
  interface Box { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number }
  const overlap = (a: Box, b: Box): boolean =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

  /** Where the stylesheet puts something. jsdom does no layout, so this needs the size of what is inside. */
  function box(selector: string, [width, height]: Size, tall: number, wide?: number): Box {
    const style = getComputedStyle(find(selector));
    const at = (property: string, whole: number): number | undefined => {
      const value = Number.parseFloat(style.getPropertyValue(property)); // Not a number for "auto" and "none".
      return Number.isNaN(value) ? undefined : style.getPropertyValue(property).endsWith('%') ? value / 100 * whole : value;
    };
    const [left, right, top, bottom] = [at('left', width), at('right', width), at('top', height), at('bottom', height)];
    const w = wide ?? Math.min(width - (left ?? 0) - (right ?? 0), at('max-width', width) ?? Infinity);
    const x = (left ?? width - (right ?? NaN) - w) - (style.transform === 'translateX(-50%)' ? w / 2 : 0);
    const y = top ?? height - (bottom ?? NaN) - tall;
    if (Number.isNaN(x + y)) throw new Error(`${selector} has no place`);
    // Something that hangs on both edges is as tall as the space between them.
    return { left: x, right: x + w, top: y, bottom: top !== undefined && bottom !== undefined ? height - bottom : y + tall };
  }

  /** The height of some lines of text with the space around them. */
  const lines = (count: number, text: string, panel = text): number => {
    const height = Number.parseFloat(getComputedStyle(find(text)).lineHeight) || px(text, 'font-size') * 1.25;
    return count * height + px(panel, 'padding-top') + px(panel, 'padding-bottom');
  };

  /** Takes three jobs with the longest texts. */
  function takeJobs(): void {
    const names = ORES.map((ore, i) => ({ i, length: ore.name.length })).sort((a, b) => b.length - a.length).map(({ i }) => i);
    const base = { pay: 976_000, accepted: true };
    game.jobs.splice(0, game.jobs.length,
      { ...base, kind: 'delivery', ore: names[0] ?? 0, units: 10, second: { ore: names[1] ?? 0, units: 6 }, place: { fromRow: 518, side: 'right', found: [0, 0] } },
      { ...base, kind: 'survey', markers: [{ x: 0, row: 500, reached: false }] },
      { ...base, kind: 'gallery', fromRow: 500, tiles: 39, dug: 20, width: 32, columns: Array.from({ length: 20 }, (_, x) => x) });
  }

  /** The width of an average letter, as a share of the font size. In a browser, the texts here take 0.46 to 0.48. */
  const LETTER = 0.5;
  const textWidth = (text: string, selector: string): number => text.length * LETTER * px(selector, 'font-size');

  /** How many lines the text on the page takes in a box this wide. */
  function linesIn(selector: string, wide: number): number {
    const room = wide - px(selector, 'padding-left') - px(selector, 'padding-right');
    let count = 1;
    let line = '';
    for (const word of (find(selector).textContent ?? '').split(' ')) {
      const longer = `${line} ${word}`.trim();
      const fits = textWidth(longer, selector) <= room;
      if (!fits) count++;
      line = fits ? longer : word;
    }
    return count;
  }

  /** Shows the longest red note, by using a kit where an outpost would close the way down. */
  function refuseOutpost(): void {
    putInCell(game, 20, 60);
    setCell(game.world, 20, 61, CELL.soil);
    for (let x = 0; x < game.world.width; x++) setCell(game.world, x, 62, rockCell(3));
    game.items.outpost = 1;
    play(0.5);
    lift(item('Outpost kit'));
    play(0.1);
    expect(find('#toast').textContent).toContain('would block the way down');
  }

  /** Shows the longest name at the joypad. That can be a building, or one outpost as deep as they go. */
  function offerLongestName(): void {
    game.outposts.push({ x: 20, row: OUTPOST.maxRow });
    const places = [WORLD.spawnX, ...BUILDINGS.map((b) => b.x + b.width / 2)];
    const lengthAt = (x: number): number => {
      Object.assign(game.rig, { x, y: -RIG.halfHeight, vx: 0, vy: 0, grounded: true });
      play(0.1);
      return label()?.length ?? 0;
    };
    const lengths = places.map(lengthAt);
    expect(lengths).not.toContain(0);
    const longest = Math.max(...lengths);
    expect(lengthAt(places[lengths.indexOf(longest)] ?? NaN)).toBe(longest);
  }

  /** The two buttons that take the place of the joypad once it has stepped back. The one to enter is above the other. */
  function corner(screen: Size): [string, Box][] {
    if (getComputedStyle(find('.corner')).display === 'none') return [];
    const tall = px('.corner .tool', 'height');
    const back = box('.corner', screen, tall, px('.corner .tool', 'width'));
    const wide = textWidth(find('.enter').textContent ?? '', '.enter') + px('.enter .icon', 'width')
      + ['gap', 'padding-left', 'padding-right'].reduce((sum, part) => sum + px('.enter', part), 0);
    const enter = box('.corner', screen, tall + px('.corner', 'gap') + px('.enter', 'height'), wide);
    return [['.corner .tool', back], ['.enter', { ...enter, bottom: enter.top + px('.enter', 'height') }]];
  }

  /** What lies on something else or runs off the screen. The label belongs to the joypad. */
  const clashes = (boxes: readonly [string, Box][], [width, height]: Size): string[] => boxes.flatMap(([name, place], i) => [
    place.left < 0 || place.right > width || place.top < 0 || place.bottom > height ? `${name} off the screen` : '',
    ...boxes.slice(i + 1).map(([other, taken]) => (overlap(place, taken) ? `${name} and ${other}` : '')),
  ]).filter((problem) => problem && problem !== '.stick and .stick-label');

  /** Shows the buttons for both moves, which only a driver who has beaten the Vise has, and only below ground. */
  function showMoves(): void {
    const all = document.querySelectorAll<HTMLElement>('.move');
    expect(all).toHaveLength(4);
    for (const button of all) button.hidden = false;
    document.body.classList.add('moves-out');
  }
  /** The width of each one above the joypad. The camera and the stylesheet have to mean the same. */
  const moveWidth = (width: number): number => {
    const [, most, share] = /\.touch \.move \{ width: min\((\d+)px, (\d+)vw\)/.exec(css) ?? [];
    return Math.min(Number(most), Number(share) / 100 * width);
  };

  /** The first one is at the edge above the joypad. The other one is beside it, or above it when there is less room. */
  function movesBox(screen: Size): Box {
    const [tall, wide, isStacked] = [px('.moves .move', 'height'), moveWidth(screen[0]), screen[0] < screen[1]];
    expect(getComputedStyle(find('.moves')).flexDirection).toBe(isStacked ? 'column-reverse' : 'row-reverse');
    return box('.moves', screen, tall * (isStacked ? 2 : 1), wide * (isStacked ? 1 : 2));
  }

  const jobRows = (): number => document.querySelectorAll('.job').length;
  /** Everything on the screen, with the jobs on the page, all items, and $999,999,999. */
  function layout(screen: Size): Map<string, Box> {
    const [width, height] = screen;
    const [, besideGauges] = /\.touch \.gauges \{[^}]*100vw - (\d+)px/.exec(css) ?? [];
    const besideToast = size.width - (Number.parseFloat(getComputedStyle(find('#toast')).maxWidth) || 0);
    const stick = box('.stick', screen, px('.stick', 'height'), px('.stick', 'width'));
    const nameWidth = textWidth(label() ?? '', '.stick-label') + px('.stick-label', 'padding-left') + px('.stick-label', 'padding-right');
    const name = box('.stick-label', [px('.stick', 'width'), px('.stick', 'height')], lines(1, '.stick-label'), nameWidth);
    const noteWidth = getComputedStyle(find('#toast')).width === 'auto' ? undefined : width - besideToast;
    const note = box('#toast', screen, 0, noteWidth);
    const boxes = new Map([
      ...corner(screen),
      ['.gauges', box('.gauges', screen, lines(3, '.gauge', '.gauges') + 2 * px('.gauges', 'gap'), Math.min(px('.gauges', 'width'), width - Number(besideGauges)))],
      ['.purse', box('.purse', screen, lines(1, '.cash', '.purse') + lines(1, '.depth') + lines(1, '.stratum') + lines(1, '.echoes'), 134)],
      ['.stick', stick],
      ['.stick-label', { left: stick.left + name.left, right: stick.left + name.right, top: stick.top + name.top, bottom: stick.top + name.bottom }],
      ['.hotbar', box('.hotbar', screen, blockHeight() - px('.hotbar', 'bottom'), px('.hotbar', 'width'))],
      ['.moves', movesBox(screen)],
      ['.jobs', box('.jobs', screen, lines(jobRows(), '.jobs') + (jobRows() - 1) * px('.jobs', 'gap'))],
      ['.boss', box('.boss', screen, lines(1, '.boss') + px('.boss-track', 'margin-top') + px('.boss-track', 'height'))],
      ['#radio', box('#radio', screen, lines(width > height ? 4 : 6, '#radio') + 4)],
      ['#toast', box('#toast', screen, lines(linesIn('#toast', note.right - note.left), '#toast'), noteWidth)],
      ['#banner', box('#banner', screen, lines(width > height ? 3 : 2, '#banner') + 4)],
    ]);
    for (const selector of boxes.keys()) {
      const element = find(selector);
      const { display, visibility } = getComputedStyle(element);
      if (element.hidden || display === 'none' || visibility === 'hidden') boxes.delete(selector);
    }
    return boxes;
  }

  it('keep the place of the prompt free in town, so arrows do not move at every building', () => {
    tap('ArrowLeft');
    const promptAt = (x: number, y: number): string => {
      Object.assign(game.rig, { x, y, vx: 0, vy: 0, grounded: true });
      play(0.05);
      const { display, visibility } = getComputedStyle(find('.prompt'));
      return display === 'none' ? 'gone' : visibility;
    };
    // At a building, between two, and in the ground.
    expect([promptAt(10, -RIG.halfHeight), promptAt(WORLD.spawnX, -RIG.halfHeight), promptAt(20.5, 40.64)]).toEqual(['visible', 'hidden', 'gone']);
  });

  it('give each job one short line', () => {
    const lines = (): string[] => [...document.querySelectorAll('.job')].map((job) => [...job.children].map((part) => part.textContent).join(' '));
    takeJobs();
    play(0.1);
    // The ore only counts in one place, so the line first says where that is.
    // A phone of 640 pixels has 234 for a line, and a letter takes 6.4 of them.
    const fits = (): void => { for (const line of lines()) expect(line.length).toBeLessThanOrEqual(36); };
    expect(lines()).toEqual(['Delivery right side, 2,590 m+', 'Survey 0/1 markers', 'Gallery 20/39 tiles, 20/32 columns']);
    fits();
    for (const [x, row] of [[5, 518], [30, 100]] as const) {
      putInCell(game, x, row);
      play(0.1);
      expect(lines()[0]).toBe('Delivery right side, 2,590 m+');
    }
    putInCell(game, 30, 518);
    play(0.1);
    expect(lines()[0]).toBe('0/10 Cobalt thread, 0/6 Dusk quartz ');
    fits();
    // Once something counts, the count stays on the way home.
    const [delivery] = game.jobs;
    if (delivery?.kind !== 'delivery' || !delivery.second || !delivery.place) throw new Error('no delivery');
    game.cargo[delivery.ore] = 10;
    game.cargo[delivery.second.ore] = 5;
    delivery.place.found.splice(0, 2, 10, 5);
    play(0.1);
    expect(lines()[0]).toBe('10/10 Cobalt thread, 5/6 Dusk quartz ');
    putInCell(game, 20, 30);
    play(0.1);
    expect(lines()[0]).toBe('5/6 Dusk quartz right side, 2,590 m+');
    fits();
    game.cargo[delivery.ore] = 9;
    play(0.1);
    expect(lines()[0]).toBe('9/10 and 5/6 right side, 2,590 m+');
    fits();
    const { second: _, ...one } = delivery;
    game.jobs[0] = { ...one, units: 12, place: { fromRow: 0, side: 'right', found: [10, 0] } };
    play(0.1);
    expect(lines()[0]).toBe('9/12 Cobalt thread right side');
    game.jobs[0] = delivery;
    finishJob(game, delivery);
    play(0.1);
    expect(lines()[0]).toBe('Delivery Collect $976,000');
  });

  describe('of a phone, with jobs for the equipment', () => {
    const lines = (): string[] => [...document.querySelectorAll('.job')].map((job) => [...job.children].map((part) => part.textContent).join(' '));
    const TAKEN = ['Delivery right side, 2,590 m+', 'Survey 0/1 markers', 'Gallery 20/39 tiles, 20/32 columns'];

    it('say that one is done, below the jobs you took', () => {
      finishGear(game, 'tank');
      play(0.1);
      expect(lines()).toEqual(['Fuel tank job Collect $80']);
      takeJobs();
      for (const id of PART_IDS) {
        game.gear[id].step = 5;
        finishGear(game, id);
      }
      play(0.1);
      expect(lines()).toEqual([...TAKEN, '7 equipment jobs Collect $880,000']);
      for (const line of lines()) expect(line.length).toBeLessThanOrEqual(36);
    });

    it('say which one only needs the way home, and never drop a job you took for it', () => {
      const home = 'Fuel tank job Get home to finish it';
      putInCell(game, 20, 15);
      play(0.1);
      expect(lines()).toEqual([home]);
      takeJobs();
      play(0.1);
      expect(lines()).toEqual([...TAKEN, home]);
      // There is no fifth line. Pay that waits in town can wait for its line too.
      game.gear.hull.step = 5;
      finishGear(game, 'hull');
      play(0.1);
      expect(lines()).toEqual([...TAKEN, home]);
      game.jobs.splice(1, 1);
      play(0.1);
      expect(lines()).toEqual([TAKEN[0], TAKEN[2], home, 'Hull job Collect $150,000']);
      takeJobs();
      for (const job of game.jobs) finishJob(game, job);
      play(0.1);
      expect(lines()).toHaveLength(4);
      expect(lines().filter((line) => line.includes('Collect'))).toHaveLength(3);
      // The ore for the delivery is also a load for the engine.
      expect(lines()[3]).toBe('2 equipment jobs Get home to finish');
      for (const line of lines()) expect(line.length).toBeLessThanOrEqual(36);
    });
  });

  /** Every boss for the first time, and again. */
  const MEETINGS = [...Array(BOSS_KINDS.length * 2).keys()];
  const WINDOWS = [[1280, 720], [1366, 650], [1440, 700], [1920, 950], [1920, 800], [2560, 1080], [1280, 560], [1024, 768], [800, 600], [768, 1024], [844, 390], [667, 331], [390, 844]] as const;
  it.each(WINDOWS)('leave the bells, the beam, the rig, and the floor of a fight clear on a computer, at %i x %i', (width, height) => {
    takeJobs();
    game.echoes = 123;
    tap('ArrowLeft');
    play(0.1);
    fitWindow(width, height);
    const screen: Size = [width, height];
    for (const selector of ['.boss', '#radio', '#toast', '#banner']) find(selector).hidden = false;
    find('#toast').textContent = 'The Choir is braced. One blast at a time';
    find('#banner').textContent = 'Achievement Three part harmony';

    // The row of bells can be at either side. This is where the camera is when the rig is near the floor. When the rig
    // flies high, the bells and the floor move down on the screen, and a message at the bottom covers some of the floor.
    const tile = tileSize(width, height);
    const floor = WORLD.soilRows + WORLD.chamberRows;
    const first = lowestMiddle(floor, height / tile, coveredByControls().bottom / tile) - height / tile / 2;
    const fight = { left: 0, right: width, top: (CHOIR.hangY - CHOIR.height - first) * tile, bottom: (floor - first) * tile };

    const small = getComputedStyle(find('.echoes')).display === 'none';
    showMoves();
    const slots = document.querySelectorAll('.slot, .hotbar .move').length - 1; // The outpost kit and the tuning fork share a place.
    const messages = ['wake', 'half', 'last', 'fall', 'sign.half', 'sign.leap', 'sign.rubble', 'sign.slam', 'roof'];
    for (const text of messages.flatMap((id) => MEETINGS.flatMap((number) => radioFor(number).filter((message) => message.id === id).map((message) => `Quill ${message.text}`)))) {
      find('#radio').textContent = text;
      const wide = (selector: string): number => { const { left, right } = box(selector, screen, 0); return right - left; };
      const boxes = new Map([
        ['.gauges', box('.gauges', screen, lines(3, '.gauge', '.gauges') + 2 * px('.gauges', 'gap'), px('.gauges', 'width'))],
        ['.purse', box('.purse', screen, lines(1, '.cash', '.purse') + lines(1, '.depth') + px('.depth', 'margin-top') + (small ? 0 : lines(1, '.stratum') + lines(1, '.echoes') + px('.echoes', 'margin-top')), width <= 720 ? 120 : 170)],
        ['.boss', box('.boss', screen, lines(1, '.boss') + px('.boss-tracks', 'margin-top') + px('.boss-track', 'height'), width > 1100 ? 420 : undefined)],
        ['.hotbar', box('.hotbar', screen, px('.slot', 'height'), slots * px('.slot', 'width') + (slots - 1) * px('.hotbar', 'gap'))],
        ['#radio', box('#radio', screen, lines(linesIn('#radio', wide('#radio')), '#radio') + 4)],
      ]);
      // They take turns with the message in its place, or are there for two seconds.
      for (const selector of ['#toast', '#banner']) boxes.set(selector, box(selector, screen, lines(linesIn(selector, wide(selector)), selector) + 4));
      const wrong = [...boxes].flatMap(([name, place], i) => [
        place.left < 0 || place.right > width || place.top < 0 || place.bottom > height ? `${name} off the screen` : '',
        name !== '.hotbar' && overlap(place, fight) ? `${name} on the fight` : '',
        ...[...boxes].slice(i + 1).map(([other, taken]) => (overlap(place, taken) ? `${name} and ${other}` : '')),
      ]).filter((problem) => problem && !['#radio and #toast', '#radio and #banner', '#toast and #banner'].includes(problem));
      expect(wrong, text).toEqual([]);
    }
    expect(getComputedStyle(find('.jobs')).display).toBe('none');
  });

  /** The longest name of an achievement, in the banner. */
  const NOTICE = `Achievement ${Object.values(ACHIEVEMENTS).map(({ name }) => name).reduce((a, b) => (b.length > a.length ? b : a))}`;
  /** After a win: the line about it, the last message, and an achievement that the win has unlocked. */
  function winSigns(screen: Size, text: string): [string, Box][] {
    for (const selector of ['.boss', '#radio', '#banner']) find(selector).hidden = false;
    find('.boss').classList.add('won');
    find('#radio').textContent = `Quill ${text}`;
    find('#banner').textContent = NOTICE;
    const icon = px('#banner', 'padding-left') + px('#banner', 'gap') + (usesTouch() ? 28 : 36);
    return ['#radio', '#banner'].map((selector): [string, Box] => {
      const { left, right } = box(selector, screen, 0);
      const count = linesIn(selector, right - left - (selector === '#banner' ? icon : 0));
      return [selector, box(selector, screen, Math.max(lines(count, selector), selector === '#banner' && !usesTouch() ? 36 + 16 : 0) + 4)];
    });
  }
  const LAST_WORDS = MEETINGS.map((number) => radioFor(number).find((message) => message.id === 'fall')?.text ?? '');

  it.each(WINDOWS)('leave a place of its own to an achievement that comes with a win, on a computer, at %i x %i', (width, height) => {
    game.echoes = 123;
    tap('ArrowLeft');
    play(0.1);
    fitWindow(width, height);
    const screen: Size = [width, height];
    showMoves();
    const slots = document.querySelectorAll('.slot, .hotbar .move').length - 1;
    for (const text of LAST_WORDS) {
      expect(text).not.toBe('');
      const signs = winSigns(screen, text);
      const small = getComputedStyle(find('.echoes')).display === 'none';
      const boxes = [...signs,
        ['.gauges', box('.gauges', screen, lines(3, '.gauge', '.gauges') + 2 * px('.gauges', 'gap'), px('.gauges', 'width'))],
        ['.purse', box('.purse', screen, lines(1, '.cash', '.purse') + lines(1, '.depth') + px('.depth', 'margin-top') + (small ? 0 : lines(1, '.stratum') + lines(1, '.echoes') + px('.echoes', 'margin-top')), width <= 720 ? 120 : 170)],
        ['.boss', box('.boss', screen, lines(2, '.boss'), width > 1100 ? 420 : undefined)],
        ['.hotbar', box('.hotbar', screen, px('.slot', 'height'), slots * px('.slot', 'width') + (slots - 1) * px('.hotbar', 'gap'))],
      ] as [string, Box][];
      expect(clashes(boxes, screen), text).toEqual([]);
    }
  });

  it.each(['sideways', 'upright'] as const)('leave a place of its own to an achievement that comes with a win, on a phone held %s', (way) => {
    game.echoes = 123;
    play(0.1);
    holdPhone(way);
    showMoves();
    find('#toast').hidden = true;
    for (const [width, height] of SCREENS[way]) {
      Object.assign(window, { innerWidth: width, innerHeight: height });
      const screen: Size = [width, height];
      for (const text of LAST_WORDS) {
        const signs = winSigns(screen, text);
        const boxes = new Map([...layout(screen), ...signs]).set('.boss', box('.boss', screen, lines(2, '.boss')));
        const tile = tileSize(width, height);
        const { sides, bottom } = coveredByControls();
        const rig = { left: sides, right: width - sides, top: height / 2 - RIG.halfHeight * tile, bottom: height - bottom };
        const seen = `${text} at ${width} x ${height}`;
        expect(clashes([...boxes], screen), seen).toEqual([]);
        expect([...boxes].filter(([, place]) => overlap(place, rig)).map(([name]) => name), seen).toEqual([]);
      }
    }
  });

  const PASSING = new Set(['#radio', '#toast', '#banner']);
  /** The label belongs to the joypad. The red note may cover a panel for its two seconds, but no gauge and no control. */
  const ALLOWED = ['.stick and .stick-label', '.jobs and #toast', '.boss and #toast'];
  const SCREENS = {
    sideways: [[844, 390], [812, 375], [667, 331], [640, 360]],
    upright: [[390, 844], [390, 664], [375, 812], [360, 640], [320, 568]],
  } as const;

  it.each((['sideways', 'upright'] as const).flatMap((way) => ['right', 'left'].flatMap((side) => ['joypad', 'small joypad'].map((control) => [way, control, side] as const))))(
    'keep the middle clear and never cover the rig or each other, held %s with the %s on the %s', (way, control, side) => {
      takeJobs();
      finishGear(game, 'tank');
      play(0.1);
      expect(jobRows()).toBe(4);
      game.echoes = 123;
      refuseOutpost();
      offerLongestName();
      showMoves();
      document.body.classList.toggle('lefty', side === 'left');
      document.body.classList.toggle('joypad-away', control === 'small joypad');
      const steering = control === 'joypad' ? ['.stick', '.stick-label'] : ['.corner .tool', '.enter'];
      holdPhone(way);
      // Held upright, there is no room for a message and the red note side by side.
      const beside = [...ALLOWED, ...(way === 'upright' ? ['#radio and #toast'] : [])];
      find('#toast').hidden = false;
      for (const more of [[], ['#radio'], ['.boss'], ['.boss', '#radio'], ['#banner'], ['#banner', '#radio'], ['#banner', '.boss'], ['#banner', '.boss', '#radio']]) {
        for (const selector of ['#radio', '.boss', '#banner']) find(selector).hidden = !more.includes(selector);
        // In the Keeper fight the banner has the same place as the messages, and waits for them.
        const waits = way === 'upright' && more.includes('.boss');
        const allowed = waits ? [...beside, '#radio and #banner', '#toast and #banner'] : beside;
        for (const [width, height] of SCREENS[way]) {
          Object.assign(window, { innerWidth: width, innerHeight: height });
          const boxes = [...layout([width, height])];
          const names = boxes.map(([name]) => name);
          const seen = `at ${width} x ${height} with ${more.join(' and ') || 'nothing more'}`;
          expect(names, seen).toEqual(expect.arrayContaining(['.gauges', '.purse', ...steering, '.moves', '.hotbar', '#toast', ...more]));
          expect(names, seen).not.toContain(control === 'joypad' ? '.enter' : '.stick');
          if (way === 'upright') expect(coveredByControls().sides, seen).toBeCloseTo(moveWidth(width));

          const tile = tileSize(width, height);
          const ring = (3 + RIG.halfWidth) * tile;
          const middle = { left: width / 2 - ring, right: width / 2 + ring, top: height / 2 - ring, bottom: height / 2 + ring };
          // The camera keeps the rig in here. In town and on the floor of the chamber it is lower than the middle.
          const { sides, bottom } = coveredByControls();
          const rig = { left: sides, right: width - sides, top: height / 2 - RIG.halfHeight * tile, bottom: height - bottom };
          const wrong = boxes.flatMap(([name, place], i) => [
            place.left < 0 || place.right > width ? `${name} off the screen` : '',
            overlap(place, rig) ? `${name} on the rig` : '',
            !PASSING.has(name) && overlap(place, middle) ? `${name} in the middle` : '',
            ...boxes.slice(i + 1).map(([other, taken]) => (overlap(place, taken) ? `${name} and ${other}` : '')),
          ]).filter((problem) => problem && !allowed.includes(problem));
          expect(wrong, seen).toEqual([]);

          // Arrows stay off everything but the red note. The two small buttons count as one panel.
          const parts = [...new Set(boxes.filter(([name]) => name !== '#toast').map(([name]) => find(name).closest('.corner') ?? find(name)))];
          const places = parts.map((part, i) => vi.spyOn(part, 'getBoundingClientRect').mockReturnValue(new DOMRect(i + 1, 0, 1, 1)));
          // One that is hidden is at 0 here.
          expect(panelsOnScreen().map((panel) => panel.x).filter((x) => x > 0).sort((a, b) => a - b), seen).toEqual(parts.map((_, i) => i + 1));
          for (const place of places) place.mockRestore();
        }
      }
      document.body.classList.remove('joypad-away');
    });

  /** How wide the red note is in an upright window while the Understudy fights. */
  const noteWide = (width: number): number => {
    const [, most, edges, gauges, less] = /two-sided[^{]*#toast \{[^}]*width: min\((\d+)px, 100vw - (\d+)px - min\((\d+)px, 100vw - (\d+)px\)\)/.exec(css) ?? [];
    return Math.min(Number(most), width - Number(edges) - Math.min(Number(gauges), width - Number(less)));
  };

  it.each((['sideways', 'upright'] as const).flatMap((way) => ['right', 'left'].map((side) => [way, side] as const)))(
    'put the red note over the cash in the fight with the Understudy, and off every button, bar, and message, held %s with the joypad on the %s', (way, side) => {
      play(0.1);
      refuseOutpost();
      offerLongestName();
      showMoves();
      document.body.classList.toggle('lefty', side === 'left');
      holdPhone(way);
      find('.boss').hidden = false;
      find('.boss').classList.add('two-sided');
      find('#toast').hidden = false;
      for (const text of ['Your charge is waiting for the Understudy. One at a time', 'Press right above the rig and hold to slam toward the ceiling.']) {
        find('#toast').textContent = text;
        for (const isTalking of [true, false]) {
          find('#radio').hidden = !isTalking;
          for (const [width, height] of SCREENS[way]) {
            const screen: Size = [width, height];
            Object.assign(window, { innerWidth: width, innerHeight: height });
            const wide = way === 'upright' ? noteWide(width) : px('#toast', 'width');
            const note = box('#toast', screen, lines(linesIn('#toast', wide), '#toast'), wide);
            const seen = `${text} at ${width} x ${height}${isTalking ? ' with the radio on' : ''}`;
            const others = [...layout(screen)].filter(([name]) => !['#toast', '.purse', '.jobs'].includes(name));
            expect(others.map(([name]) => name), seen).toEqual(expect.arrayContaining(['.gauges', '.hotbar', '.moves', '.stick', '.boss']));
            expect(others.filter(([, place]) => overlap(place, note)).map(([name]) => name), seen).toEqual([]);
            expect([note.left >= 0, note.right <= width, note.top >= 0], seen).toEqual([true, true, true]);
            // The camera shows the chamber below the bar in an upright window, and between the controls in a wide one.
            if (way === 'upright') expect(note.bottom, seen).toBeLessThanOrEqual(box('.boss', screen, 37).bottom);
            else expect(note.left, seen).toBeGreaterThanOrEqual(width - coveredByControls().sides);
          }
        }
      }
    });
});
