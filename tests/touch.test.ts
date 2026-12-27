// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS } from '../src/data/buildings';
import { lowestMiddle, tileSize, townLift } from '../src/render/view';
import { createGame, NO_INPUT, type Game } from '../src/sim/state';
import { stickControls } from '../src/ui/stick';
import { begin, button, down, menuTitle, play, tap, up } from './page';

let game: Game;

/** A new game that was last touched, so the joypad shows. */
function start(): void {
  localStorage.clear();
  game = begin(createGame(1));
  find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
  for (const id of [1, 2]) thumb('pointerup', 0, 0, id);
  thumb('pointerdown');
  thumb('pointerup');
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
function thumb(kind: Kind, x = 0, y = 0, pointerId = 1): void {
  find('.stick').dispatchEvent(new PointerEvent(kind, { pointerId, pointerType: 'touch', bubbles: true, clientX: 80 + x * 80, clientY: 80 + y * 80 }));
}

/** A finger that lifts from a button. A browser then sends a click, unless another finger is down or the page stops it. */
function lift(button: HTMLElement, { x = 20, y = 20, alone = true } = {}): void {
  button.getBoundingClientRect = () => new DOMRect(0, 0, 40, 40);
  const event = Object.assign(new Event('touchend', { bubbles: true, cancelable: true }), { changedTouches: [{ clientX: x, clientY: y }] });
  button.dispatchEvent(event);
  if (alone && !event.defaultPrevented) button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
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

  it('flies, and lets go when the phone interrupts the touch', () => {
    thumb('pointerdown', 0, -1);
    play(0.5);
    expect(game.rig.thrusting).toBe(true);
    thumb('pointercancel');
    play(0.1);
    expect(game.rig.thrusting).toBe(false);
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
    lift(item('Jerrycan'), { x: 90 });
    expect(game.items.jerrycan).toBe(5);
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
    const clock = vi.spyOn(performance, 'now').mockReturnValue(50_000);
    lift(tool('Pause'));
    expect(menuTitle()).toBe('Paused');
    clock.mockReturnValue(50_300);
    lift(button('scuttle'));
    expect(menuTitle()).toBe('Paused');
    clock.mockReturnValue(51_000);
    lift(button('scuttle'));
    expect(menuTitle()).toBe('Scuttle the rig?');
    clock.mockRestore();
    tap('Escape', 2);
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
    document.body.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'mouse', bubbles: true }));
    expect(document.body.classList.contains('touch')).toBe(false);
    thumb('pointerdown');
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
