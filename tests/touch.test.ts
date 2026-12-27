// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { ACHIEVEMENT_IDS } from '../src/data/achievements';
import { BUILDINGS } from '../src/data/buildings';
import { Scene } from '../src/render/scene';
import { lowestMiddle, tileSize, townLift } from '../src/render/view';
import { createGame, NO_INPUT, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { stickControls } from '../src/ui/stick';
import { plainGame, putInCell } from './helpers';
import { begin, button, down, menuTitle, play, tap, up } from './page';

let game: Game;
/** The page's clock. It decides what counts as a double tap. */
let clock = 50_000;
vi.spyOn(performance, 'now').mockImplementation(() => clock);

/** A new game that was last touched, so the joypad shows. */
function start(): void {
  localStorage.clear();
  clock += 1000;
  game = begin(createGame(1));
  find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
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
  const found = [...document.querySelectorAll('.tool')].find((b) => b.textContent === label);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${label} button`);
  return found;
};
const item = (name: string): HTMLElement => find(`.slot[aria-label="Use ${name}"]`);

type Kind = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel';

/** A thumb on the joypad, from -1 to 1 in both directions. The joypad is 160 pixels wide in these tests. */
function thumb(kind: Kind, x = 0, y = 0, pointerId = 1, isPrimary = false): void {
  find('.stick').dispatchEvent(new PointerEvent(kind, { pointerId, isPrimary, pointerType: 'touch', bubbles: true, clientX: 80 + x * 80, clientY: 80 + y * 80 }));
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
  if (alone && goesOn && x === 50 && y === 20) target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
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
  beforeEach(start);

  it.each([
    ['the middle', 0.1, -0.2, {}],
    ['left', -1, 0, { left: true }],
    ['right', 0.5, 0, { right: true }],
    ['up', 0.1, -1, { up: true }],
    ['down', 0.2, 1, { down: true }],
    ['up and left', -0.7, -0.7, { up: true, left: true }],
    ['up and right', 0.7, -0.7, { up: true, right: true }],
    ['right, a little too high', 1, -0.4, { right: true }],
    ['right, a little too low', 1, 0.7, { right: true }],
  ])('reads %s', (_, x, y, on) => {
    expect(stickControls(x, y)).toEqual({ ...NO_INPUT, ...on });
  });

  it('never asks to dig down and drive at once', () => {
    for (let degrees = 0; degrees < 360; degrees += 3) {
      const c = stickControls(Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180));
      expect(c.left || c.right || c.up || c.down).toBe(true);
      if (c.down) expect(c).toEqual({ ...NO_INPUT, down: true });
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
    ['the window loses the focus', () => window.dispatchEvent(new Event('blur'))],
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

describe('buttons on a touchscreen', () => {
  beforeEach(start);

  /** Room in the tank for several cans, so a second press would count. */
  function needFuel(): void {
    game.items.jerrycan = 5;
    game.upgrades.tank = 4;
    game.rig.fuel = 1;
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
    game.rig.x = (BUILDINGS.find((b) => b.id === 'depot')?.x ?? 0) + 1.5;
    play(0.1);
    click(find('.prompt'));
    expect(menuTitle()).toBe('Fuel depot');
  });

  it('answer the first tap after a key, although the joypad then moves them', () => {
    needFuel();
    tap('ArrowLeft');
    lift(item('Jerrycan'), { box: () => new DOMRect(document.body.classList.contains('touch') ? 500 : 0, 0, 100, 40) });
    expect(game.items.jerrycan).toBe(4);
  });

  it('enter the building in front of the rig', () => {
    expect(find('.prompt').hidden).toBe(true);
    game.rig.x = (BUILDINGS.find((b) => b.id === 'depot')?.x ?? 0) + 1.5;
    play(0.1);
    expect(find('.prompt').textContent).toBe('Enter the fuel depot');
    lift(find('.prompt'));
    expect(menuTitle()).toBe('Fuel depot');
    expect(find('#screen .close').textContent).toBe('Close');
  });

  it('do not let a double tap press something in the menu that opens', () => {
    lift(tool('Pause'));
    expect(menuTitle()).toBe('Paused');
    lift(button('scuttle'), { after: 300 });
    expect(menuTitle()).toBe('Paused');
    lift(button('scuttle'), { after: 700 });
    expect(menuTitle()).toBe('Scuttle the rig?');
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

  it('do not let a double tap travel back', () => {
    game = begin(plainGame());
    putInCell(game, 10, 60);
    game.items.outpost = 1;
    lift(item('Outpost kit'));
    play(0.2);
    expect(find('.prompt').textContent).toBe('Go up to town');
    lift(find('.prompt'));
    play(0.2);
    expect(game.rig.y).toBeLessThan(0);
    lift(find('.prompt'), { after: 300 });
    expect(game.rig.y).toBeLessThan(0);
    lift(find('.prompt'), { after: 300 });
    expect(game.rig.y).toBeGreaterThan(50);
  });

  it('answer in a menu while the thumb still rests on the joypad', () => {
    thumb('pointerdown', 0, -1);
    lift(tool('Pause'), { alone: false });
    lift(button('sound'), { alone: false, y: 38 });
    expect(button('sound').textContent).toBe('SoundOn');
    lift(button('sound'), { alone: false, y: 25 });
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
    expect(find('.badge-detail').textContent).toContain('You dug 1,000 tiles in one run.');
    lift(locked, { alone: false });
    expect(find('.badge-detail').textContent).toBe('Not unlocked yet');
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
    game.rig.x = (BUILDINGS.find((b) => b.id === 'works')?.x ?? 0) + 1.5;
    game.cash = 0;
    play(0.1);
    lift(find('.prompt'));
    const dear = [...document.querySelectorAll('#screen button')].find((b) => b instanceof HTMLButtonElement && b.disabled);
    if (!(dear instanceof HTMLButtonElement)) throw new Error('every button works');
    const clicked = vi.fn();
    dear.addEventListener('click', clicked);
    lift(dear, { alone: false });
    expect(clicked).not.toHaveBeenCalled();
  });

  it('open the cargo bay and pause the game, but not over another menu', () => {
    lift(tool('Cargo'));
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
  function rigOnScreen(width: number, height: number, x: number, y: number): { left: number; bottom: number } {
    Object.assign(window, { innerWidth: width, innerHeight: height });
    const canvas = document.querySelector('canvas');
    if (!canvas) throw new Error('no canvas');
    const scene = new Scene(canvas);
    Object.assign(game.rig, { x, y });
    scene.snapTo(game);
    const { left, top, tile } = scene.corner();
    return { left: (x - 0.36) * tile - left, bottom: (y + 0.36) * tile - top };
  }
  const floor = WORLD.soilRows + WORLD.chamberRows - 0.36;

  it.each([[375, 553], [360, 640], [390, 844]])('keeps the rig above the joypad and the items at %i x %i', (width, height) => {
    for (const x of [0.5, 20, 39.5]) {
      for (const y of [-0.36, 30, floor]) expect(rigOnScreen(width, height, x, y).bottom).toBeLessThanOrEqual(height - 216 + 1);
    }
  });

  it.each([[667, 331], [844, 390], [1024, 768]])('keeps the rig beside the joypad and above the items at %i x %i', (width, height) => {
    for (const x of [0.5, 3, 20]) {
      for (const y of [-0.36, 30, floor]) {
        const rig = rigOnScreen(width, height, x, y);
        expect(rig.left).toBeGreaterThanOrEqual(164);
        expect(rig.bottom).toBeLessThanOrEqual(height - 58 + 1);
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
      expect(townLift(13, 0)).toBeCloseTo(2.73);
    }
  });

  it('keeps the floor of the chamber above the items on an upright phone', () => {
    const [rows, covered] = [19, 5.5];
    const bottom = lowestMiddle(534, rows, covered) + rows / 2;
    expect(bottom - covered).toBeCloseTo(534);
    expect(lowestMiddle(534, 13, 0)).toBe(529);
  });

  it('keeps the rig in town above the items on an upright phone', () => {
    for (const [w, height] of PHONES.filter(([a, b]) => b > a)) {
      const rows = height / (tileSize(w * 2, height * 2) / 2);
      const covered = 216 / height * rows;
      expect(rows / 2 + townLift(rows, covered)).toBeLessThanOrEqual(rows - covered - 1 + 1e-9);
    }
  });
});
