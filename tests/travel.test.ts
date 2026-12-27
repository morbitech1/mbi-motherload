// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { BUILDINGS } from '../src/data/buildings';
import { OUTPOST } from '../src/data/outposts';
import { loadGame } from '../src/sim/save';
import type { Game } from '../src/sim/state';
import { formatCash } from '../src/util';
import { plainGame, putInCell } from './helpers';
import { begin, button, menuTitle, play, tap } from './page';

let game: Game;
const cell = (g: Game): [number, number] => [Math.floor(g.rig.x), Math.floor(g.rig.y)];
const prompt = (): string => document.querySelector('.prompt:not([hidden])')?.textContent ?? '';

function saved(): Game {
  const result = loadGame(localStorage);
  if (result.kind !== 'loaded') throw new Error(`save is ${result.kind}`);
  return result.game;
}

/** Stands the rig in a fresh cell and builds an outpost there with key 7. */
function build(x: number, row: number): void {
  putInCell(game, x, row);
  game.items.outpost = 1;
  tap('Digit7');
  expect(game.items.outpost).toBe(0);
}

beforeEach(() => {
  localStorage.clear();
  game = begin(plainGame());
  build(10, 60);
  play(0.2);
});

describe('traveling with E', () => {
  it('goes up to town and saves what the rig carries', () => {
    game.cargo[2] = 6;
    expect(prompt()).toBe('Press E to go up to town');
    tap('KeyE');
    play(0.2);
    expect(game.rig.y).toBeLessThan(0);
    expect(game.rig.x).toBeCloseTo(WORLD.spawnX, 1);
    expect(saved().cargo[2]).toBe(6);
    expect(saved().outposts).toEqual([{ x: 10, row: 60 }]);
  });

  it('goes straight down to the only outpost, and the save stays in town', () => {
    tap('KeyE');
    play(0.2);
    game.cash = 777;
    expect(prompt()).toBe('Press E to go to your outpost at 305 m');
    tap('KeyE');
    play(0.2);
    expect(menuTitle()).toBeNull();
    expect(cell(game)).toEqual([10, 60]);
    game.rig.hull = 3;
    const { cash, rig } = saved();
    expect(cash).toBe(777);
    expect(rig.hull).toBeGreaterThan(3);
    // A save always opens in town. Its column tells where the rig was.
    expect(rig.x).toBeCloseTo(WORLD.spawnX, 1);
  });

  it('asks which outpost to visit when there are more', () => {
    build(20, 100);
    play(0.2);
    tap('KeyE');
    play(0.2);
    expect(prompt()).toBe('Press E to choose an outpost');
    tap('KeyE');
    expect(menuTitle()).toBe('Outposts');
    expect(document.activeElement).toBe(button('outpost-20-100'));
    button('outpost-20-100').click();
    play(0.2);
    expect(menuTitle()).toBeNull();
    expect(cell(game)).toEqual([20, 100]);
  });

  it('tells outposts at the same depth apart by where they are', () => {
    build(30, 60);
    build(19, 90);
    play(0.2);
    tap('KeyE');
    play(0.2);
    tap('KeyE');
    const labels = [...document.querySelectorAll('#screen button[data-key^="outpost-"]')].map((b) => b.textContent);
    expect(labels).toEqual([
      expect.stringMatching(/^Outpost at 455\u00a0m.+, straight down$/),
      expect.stringMatching(/^Outpost at 305\u00a0m.+, 45\u00a0m left$/),
      expect.stringMatching(/^Outpost at 305\u00a0m.+, 55\u00a0m right$/),
    ]);
  });

  it('does nothing next to an outpost', () => {
    putInCell(game, 12, 60);
    play(0.2);
    expect(prompt()).toBe('');
    tap('KeyE');
    play(0.2);
    expect(cell(game)).toEqual([12, 60]);
  });
});

describe('Odds & Ends', () => {
  it('shows what the next outpost kit costs', () => {
    const store = BUILDINGS.find((b) => b.id === 'supply');
    if (!store) throw new Error('no store');
    Object.assign(game.rig, { x: store.x + store.width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
    game.cash = 1e6;
    tap('KeyE');
    expect(menuTitle()).toBe('Odds & Ends');
    expect(button('item-outpost').textContent).toBe(formatCash(OUTPOST.prices[1]));
    button('item-outpost').click();
    expect(button('item-outpost').textContent).toBe('Full');
    expect(game.cash).toBe(1e6 - OUTPOST.prices[1]);
  });
});
