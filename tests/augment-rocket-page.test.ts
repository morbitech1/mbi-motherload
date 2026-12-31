// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stateOf } from '../src/sim/augments/level';
import { maxFuel, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { loadJoypad, loadSide } from '../src/ui/touch';
import { plainGame, putInCell, withAugment } from './helpers';
import { begin, down, play, rigOnScreen, up } from './page';

const [X, Y] = [20, 90];
let game: Game;
/** The page's clock. It decides what counts as a double tap. */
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

type Kind = 'pointerdown' | 'pointerup';
/** A finger on the game, 3 tiles above the rig or somewhere else. */
function finger(kind: Kind, x = 0, y = -3, pointerId = 11): void {
  const rig = rigOnScreen();
  const who = { pointerId, pointerType: 'touch', isPrimary: pointerId === 11, bubbles: true, cancelable: true };
  find('#game').dispatchEvent(new PointerEvent(kind, { ...who, clientX: rig.x + x * rig.tile, clientY: rig.y + y * rig.tile }));
}
/** A thumb at the upper edge of the joypad, a bit to the right as thumbs are. */
function thumb(kind: Kind): void {
  const who = { pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true, cancelable: true };
  find('.stick').dispatchEvent(new PointerEvent(kind, { ...who, clientX: 90, clientY: 5 }));
}

const isFlying = (): boolean => stateOf(game, 'rocket').flight !== null;

function twice(press: () => void, lift: () => void): void {
  for (let i = 0; i < 2; i++) {
    expect(isFlying()).toBe(false);
    press();
    pass(0.1);
    lift();
    if (i === 0) pass(0.1);
  }
  pass(0.2);
}

beforeEach(() => {
  localStorage.clear();
  loadJoypad(localStorage);
  loadSide(localStorage);
  clock += 2000;
  const g = withAugment(plainGame(), 'rocket', 3);
  for (let y = 10; y < Y; y++) setCell(g.world, X, y, CELL.empty);
  putInCell(g, X, Y);
  g.tremorIn = 1e9;
  g.rig.fuel = maxFuel(g);
  game = begin(g);
  find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
  find('.knob').getBoundingClientRect = () => new DOMRect(53, 53, 54, 54);
  pass(0.5);
});

describe('the Rocket launches with Up twice', () => {
  it('on the keyboard', () => {
    twice(() => { down('ArrowUp'); }, () => { up('ArrowUp'); });
    expect(isFlying()).toBe(true);
  });

  it('with a finger on the game', () => {
    twice(() => { finger('pointerdown'); }, () => { finger('pointerup'); });
    expect(isFlying()).toBe(true);
  });

  it('not with a finger that points to the upper right', () => {
    twice(() => { finger('pointerdown', 2.5, -2.5); }, () => { finger('pointerup', 2.5, -2.5); });
    expect(isFlying()).toBe(false);
  });

  it('on the joypad', () => {
    twice(() => { thumb('pointerdown'); }, () => { thumb('pointerup'); });
    expect(isFlying()).toBe(true);
  });
});

describe('on the way', () => {
  const launch = (): void => {
    // A longer flight, all the way to town.
    withAugment(game, 'rocket', 5);
    for (let y = 0; y < 10; y++) setCell(game.world, X, y, CELL.empty);
    twice(() => { finger('pointerdown'); }, () => { finger('pointerup'); });
    expect(isFlying()).toBe(true);
  };

  it('a finger that holds below the rig stops it', () => {
    launch();
    finger('pointerdown', 0, 4);
    pass(1.2);
    expect(isFlying()).toBe(false);
    expect(game.rig.y).toBeGreaterThan(Y / 2);
    finger('pointerup', 0, 4);
  });

  it('two fingers that pinch do not stop it', () => {
    launch();
    finger('pointerdown', -2, 2);
    finger('pointerdown', 2, 2, 12);
    pass(0.5);
    expect(isFlying()).toBe(true);
    finger('pointerup', -2, 2);
    finger('pointerup', 2, 2, 12);
  });
});
