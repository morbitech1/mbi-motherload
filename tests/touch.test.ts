// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ACHIEVEMENT_IDS } from '../src/data/achievements';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { ITEM_IDS } from '../src/data/items';
import { Scene } from '../src/render/scene';
import { lowestMiddle, tileSize, townLift } from '../src/render/view';
import { createGame, NO_INPUT, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { stickControls } from '../src/ui/stick';
import { coveredByControls, loadSide, usesTouch } from '../src/ui/touch';
import { plainGame, putInCell } from './helpers';
import { begin, button, css, down, holdUpright, menuTitle, play, tap, up } from './page';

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
function tapMiddle({ after = 1000 } = {}): void {
  clock += after;
  thumb('pointerdown');
  clock += 80;
  letGo();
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
  under.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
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
    ['down, a little too far left', -0.8, 1, { down: true }],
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
    ['flicks to the side', () => { thumb('pointerdown'); letGo(0.6, 0); }],
    ['rests in the middle', () => { thumb('pointerdown'); clock += 350; letGo(); }],
    ['is interrupted by the phone', () => { thumb('pointerdown'); thumb('pointercancel'); }],
  ])('does not enter when the thumb %s', (_, move) => {
    parkAt('depot');
    clock += 1000;
    move();
    play(0.1);
    expect(menuTitle()).toBeNull();
    expect(label()).toBe('Fuel depot');
  });

  it('does not let a second tap press something in the menu that opened', () => {
    parkAt('depot');
    game.rig.fuel = 1;
    game.cash = 1000;
    tapMiddle();
    lift(button('fill'), { after: 200 });
    expect(game.cash).toBe(1000);
    lift(button('fill'), { after: 600 });
    expect(game.cash).toBeLessThan(1000);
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
    expect(label()).toBe('Outpost, 305 m');
    tapMiddle({ after: 200 });
    expect(game.rig.y).toBeLessThan(0);
    tapMiddle({ after: 400 });
    expect(game.rig.y).toBeGreaterThan(50);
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
      expect(townLift(13, 0)).toBeCloseTo(2.73);
    }
  });

  it('keeps the floor of the chamber above the items on an upright phone', () => {
    const [rows, covered] = [19, 4.1];
    const bottom = lowestMiddle(534, rows, covered) + rows / 2;
    expect(bottom - covered).toBeCloseTo(534);
    expect(lowestMiddle(534, 13, 0)).toBe(529);
  });

  it('keeps the rig in town above the items on an upright phone', () => {
    for (const [w, height] of PHONES.filter(([a, b]) => b > a)) {
      const rows = height / (tileSize(w * 2, height * 2) / 2);
      const covered = 162 / height * rows;
      expect(rows / 2 + townLift(rows, covered)).toBeLessThanOrEqual(rows - covered - 1 + 1e-9);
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
  afterEach(() => Object.assign(window, { innerWidth: size.width, innerHeight: size.height }));

  const px = (selector: string, property: string): number => {
    const value = Number.parseFloat(getComputedStyle(find(selector)).getPropertyValue(property));
    if (Number.isNaN(value)) throw new Error(`${selector} has no ${property}`);
    return value;
  };
  /** How far something reaches in from its side of the screen. */
  const reach = (selector: string, side: 'start' | 'end', width = px(selector, 'width')): number => px(selector, `inset-inline-${side}`) + width;
  const COLUMNS = 3;
  /** The height of the block with every item, Cargo, and Pause. */
  const blockHeight = (): number =>
    px('.hotbar', 'bottom') + Math.ceil((ITEM_IDS.length + 2) / COLUMNS) * (px('.slot', 'height') + px('.hotbar', 'gap')) - px('.hotbar', 'gap');
  const stickHeight = (): number => px('.stick-label', 'bottom') + px('.stick-label', 'line-height') + 4;
  /** Free pixels from an edge of the screen to three tiles from a rig in the middle. */
  const room = (length: number, tile: number): number => length / 2 - (3 + RIG.halfWidth) * tile;

  it('take touches, and hide while the player uses the keyboard', () => {
    for (const selector of ['.stick', '.slot', '.tool']) expect(getComputedStyle(find(selector)).pointerEvents, selector).toBe('auto');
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
  });

  it('match what the camera keeps clear, held upright', () => {
    Object.assign(window, { innerWidth: 390, innerHeight: 664 });
    expect(blockHeight()).toBe(coveredByControls().bottom);
    expect(px('.stick', 'height')).toBeLessThanOrEqual(coveredByControls().bottom);
    expect(stickHeight()).toBeLessThanOrEqual(coveredByControls().bottom);
  });

  it('stay three tiles away from a rig in the middle', () => {
    for (const [width, height] of [[844, 390], [812, 375], [667, 331], [640, 360]] as const) {
      const free = room(width, tileSize(width, height));
      expect(reach('.hotbar', 'start')).toBeLessThanOrEqual(free);
      expect(reach('.stick', 'end')).toBeLessThanOrEqual(free);
    }
    for (const [width, height] of [[390, 664], [375, 812], [360, 640], [320, 568]] as const) {
      const free = room(height, tileSize(width, height));
      expect(blockHeight()).toBeLessThanOrEqual(free);
      expect(stickHeight()).toBeLessThanOrEqual(free);
    }
  });

  it('leave the money panel its room at 320 pixels', () => {
    // jsdom does not change its width, so this reads the text of the rule. The panel is 134 pixels wide with $999,999,999 in it.
    const [, taken] = /\.touch \.gauges \{[^}]*100vw - (\d+)px/.exec(css) ?? [];
    expect(Number(taken)).toBeGreaterThan(px('.gauges', 'left') + 134 + px('.purse', 'right'));
  });

  it('leave messages and the red note a place each, held sideways', () => {
    expect(getComputedStyle(find('#toast')).top).toBe('auto');
    expect(px('#toast', 'bottom')).toBeLessThan(20);
    find('#radio').hidden = false;
    expect(getComputedStyle(find('#radio')).top).toBe('auto');
    expect(px('#radio', 'bottom')).toBeLessThan(8);
    expect(getComputedStyle(find('#toast')).bottom).toBe('auto');
    find('#radio').hidden = true;
  });

  it('leave the banner a place below the gauges, held sideways', () => {
    // The tallest banner has its heading and two lines, or three lines about an older save.
    const tallest = 60;
    expect(px('#banner', 'top')).toBeGreaterThanOrEqual(88);
    expect(px('#banner', 'top') + tallest).toBeLessThanOrEqual(331 - Math.max(blockHeight(), stickHeight()));
    expect(px('#banner', 'left') + px('#banner', 'max-width')).toBeLessThanOrEqual(coveredByControls().sides);
    expect(getComputedStyle(find('#banner')).right).toBe('auto');
  });

  // These run last, because the styles stay on.
  it('leave the banner the first line below the gauges, held upright, and messages move down', () => {
    holdUpright();
    find('.boss').hidden = true;
    for (const selector of ['#radio', '#toast', '#banner']) expect(px(selector, 'top'), selector).toBe(106);
    find('.jobs').hidden = false;
    find('#banner').hidden = false;
    expect([px('#banner', 'top'), px('#radio', 'top'), px('#toast', 'top')]).toEqual([106, 150, 150]);
    expect(getComputedStyle(find('.jobs')).display).toBe('none');
    find('.boss').hidden = false;
    expect([px('.boss', 'top'), px('#banner', 'top'), px('#radio', 'top')]).toEqual([106, 150, 150]);
    find('.boss').hidden = true;
    find('#banner').hidden = true;
  });

  it('leave the place above the items free, held upright', () => {
    holdUpright();
    for (const selector of ['#radio', '#toast', '.boss']) {
      expect(getComputedStyle(find(selector)).bottom, selector).toBe('auto');
      expect(px(selector, 'top'), selector).toBeLessThanOrEqual(150);
    }
  });
});
