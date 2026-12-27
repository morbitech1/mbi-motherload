// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { loadGame } from '../src/sim/save';
import type { Game } from '../src/sim/state';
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
    expect(rig.y).toBeLessThan(0);
    expect(rig.hull).toBeGreaterThan(3);
  });

  it('asks which outpost to visit when there are more', () => {
    build(20, 100);
    play(0.2);
    tap('KeyE');
    play(0.2);
    expect(prompt()).toBe('Press E to choose an outpost');
    tap('KeyE');
    expect(menuTitle()).toBe('Outposts');
    button('outpost-20-100').click();
    play(0.2);
    expect(menuTitle()).toBeNull();
    expect(cell(game)).toEqual([20, 100]);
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
