// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { BUILDINGS } from '../src/data/buildings';
import { loadGame } from '../src/sim/save';
import { button, currentGame, menuTitle, newGame, tap } from './page';

describe('the game of the player', () => {
  it('has no augments, and the Works says nothing about them', () => {
    localStorage.clear();
    newGame();
    const game = currentGame();
    expect(game.augments).toBeNull();
    game.upgrades.drill = 5;
    const { x, width } = BUILDINGS.find(({ id }) => id === 'works')!;
    Object.assign(game.rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
    tap('KeyE');
    expect(menuTitle()).toBe('The Works');
    button('tab-drill').click();
    expect(document.querySelector('#screen')?.textContent).not.toMatch(/augment|Saw/i);
    expect(document.querySelectorAll('#screen .augment')).toHaveLength(0);
    const stored = loadGame(localStorage);
    expect(stored.kind === 'loaded' && stored.game.augments).toBeNull();
  });
});
