// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { KEEPER } from '../src/sim/keeper';
import { createGame, type Game } from '../src/sim/state';
import { begin, play, tap } from './page';

let game: Game;
const gray = (): boolean => document.querySelector('.boss')?.classList.contains('braced') ?? false;
const visible = (): string => document.body.textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  game = createGame(1);
  game.upgrades.hull = 5;
  game.rig.hull = 1e6;
  game.items.breach = 3;
  Object.assign(game.rig, { x: game.keeper.x, y: WORLD.soilRows + WORLD.chamberRows - KEEPER.halfHeight * 2 - 0.5 });
  begin(game);
  play(0.1);
  expect(game.keeper.mode).toBe('fighting');
});

describe('the health bar of the Keeper', () => {
  it('is gray from setting a charge until the next one counts', () => {
    expect(gray()).toBe(false);
    tap('Digit4');
    play(0.1);
    expect(gray()).toBe(true);
    play(1);
    expect(game.keeper.hp).toBe(KEEPER.maxHp - 140);
    expect(gray()).toBe(true);
    play(2.4);
    expect(gray()).toBe(true);
    play(0.5);
    expect(gray()).toBe(false);
  });

  it('comes with a message when you try again too early', () => {
    tap('Digit4', 2);
    play(0.1);
    expect(game.items.breach).toBe(2);
    expect(visible()).toContain('The Keeper is braced. One blast at a time');
  });
});
