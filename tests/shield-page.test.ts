// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { BUILDINGS } from '../src/data/buildings';
import { PART_IDS, PARTS } from '../src/data/parts';
import { createGame, wreck, type Game, type WreckCause } from '../src/sim/state';
import { begin, button, menuTitle, play, tap } from './page';

let game: Game;
const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';

function openWorks(): void {
  const { x, width } = BUILDINGS.find(({ id }) => id === 'works')!;
  Object.assign(game.rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
  expect(menuTitle()).toBe('The Works');
}

beforeEach(() => {
  localStorage.clear();
  game = begin(createGame(1));
});

describe('the shield in the Works', () => {
  it('says what each tier blocks, and that it decides how hard the boss is', () => {
    openWorks();
    button('tab-cooling').click();
    expect(text('.tab.on')).toBe('ShieldTier 1');
    expect(text()).toMatch(/Blocks damage from magma, gas, and the boss at the bottom, but not from falls\. It decides how hard the boss is\./);
    const effects = [...document.querySelectorAll('.tier small')].map((small) => small.textContent);
    expect(effects).toEqual([0, 14, 30, 48, 66, 82, 90].map((share) => `${share}% of magma, gas, and boss damage blocked`));
  });

  it('sells a seventh tier, which no other part has', () => {
    game.cash = 6_000_000;
    openWorks();
    for (const id of PART_IDS) {
      button(`tab-${id}`).click();
      expect(document.querySelectorAll('.tier'), id).toHaveLength(id === 'cooling' ? 7 : 6);
    }
    button('tab-cooling').click();
    expect(button('buy-cooling-6').textContent).toBe('$6,000,000');
    button('buy-cooling-6').click();
    expect([game.upgrades.cooling, game.cash]).toEqual([6, 0]);
    expect(text('.tab.on')).toBe('ShieldTier 7');
    expect(text('.tier.fitted')).toContain(PARTS.cooling.tiers[6]!.name);
  });
});

describe('the menu after a lost rig', () => {
  const lose = (cause: WreckCause, cooling = 0): string => {
    localStorage.clear();
    game = begin(createGame(1));
    game.upgrades.cooling = cooling;
    play(0.1);
    wreck(game, cause);
    play(2.5);
    expect(menuTitle()).toBe('Rig lost');
    return text();
  };

  it('says how much the shield blocked when a boss broke the rig, and that there is a better one', () => {
    for (const cause of ['keeper', 'choir', 'listener', 'hum'] as const) expect(lose(cause), cause).toContain(' Your shield blocked 0% of each hit, and the best one blocks 90%. This run is over.');
    expect(lose('keeper', 3)).toContain('Your shield blocked 48% of each hit, and the best one blocks 90%.');
    expect(lose('keeper', 6)).toContain('Your shield blocked 90% of each hit. This run is over.');
  });

  it('names the shield after magma, and says nothing about it where it does not help', () => {
    expect(lose('magma')).toContain('A better shield cuts the damage. This run is over.');
    for (const cause of ['fuel', 'fall', 'scuttle'] as const) expect(lose(cause), cause).not.toMatch(/shield/i);
  });
});
