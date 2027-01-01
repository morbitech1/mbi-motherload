// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { BUILDINGS } from '../src/data/buildings';
import { PARTS } from '../src/data/parts';
import { newAugments, rulesOf } from '../src/sim/augments';
import { cashIn, loadProfile, openAugments, PROFILE_KEY } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame } from '../src/sim/state';
import { begin, bringOne, button, currentGame, menuTitle, newGame, oldControls, openPart, play, reload, tap } from './page';

const text = (): string => document.querySelector('#screen')?.textContent ?? '';
/** What the save holds about augments. */
const saved = (): unknown => {
  const stored = loadGame(localStorage);
  if (stored.kind !== 'loaded') throw new Error(`the save is ${stored.kind}`);
  return stored.game.augments;
};
/** What the first four bosses brought, in their order. */
const NAMES = ['Dead weight', 'Perfect pitch', 'Short cut', 'Wrong way up'] as const;

function openWorks(): void {
  const { x, width } = BUILDINGS.find(({ id }) => id === 'works')!;
  Object.assign(currentGame().rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
  expect(menuTitle()).toBe('The Works');
  openPart('drill');
}

beforeEach(() => { localStorage.clear(); });

describe('the game of the player', () => {
  it('has augments in the first new run already, and the Works offers them', () => {
    reload('kill');
    newGame();
    expect(currentGame().augments).toEqual(newAugments(openAugments(loadProfile(localStorage))));
    expect(saved()).toEqual(currentGame().augments);
    openWorks();
    expect(document.querySelectorAll('#screen .augment')).toHaveLength(2);
    expect(text()).toContain(rulesOf('saw').name);
  });
});

describe('a run from before the augments', () => {
  it('keeps the moves of its driver until it ends, and the Works says nothing about augments', () => {
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ runsEnded: 2, bossesBeaten: 2 }));
    saveGame(localStorage, Object.assign(createGame(7), { playTime: 60 }));
    reload('kill');
    button('continue').click();
    document.querySelector<HTMLElement>('#screen:not([hidden]) button[data-key="resume"]')?.click();
    const game = currentGame();
    expect([game.seed, game.augments, game.bossesBeaten]).toEqual([7, null, 2]);
    game.upgrades.drill = 5;
    play(0.1);
    openWorks();
    expect(text()).not.toMatch(/augment|Saw/i);
    expect(document.querySelectorAll('#screen .augment')).toHaveLength(0);
    // What the part is for still opens below its row.
    expect(button('augment-drill').textContent).toBe('About');
    expect(text()).toContain(PARTS.drill.blurb);
    tap('Escape');
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    button('controls').click();
    expect(NAMES.filter((name) => text().includes(name))).toEqual(['Dead weight', 'Perfect pitch']);
    expect(saved()).toBeNull();
  });

  it('has every move on the Controls page once its driver has beaten the four bosses that they come from', () => {
    for (const bossesBeaten of [0, 1, 2, 3, 4, 5]) {
      localStorage.setItem(PROFILE_KEY, JSON.stringify({ runsEnded: 5, bossWins: { 5: bossesBeaten } }));
      const words = [...oldControls().values()].join();
      expect(NAMES.filter((name) => words.includes(name)), `${bossesBeaten} beaten`).toEqual(NAMES.slice(0, bossesBeaten));
    }
  });

  it('opens an augment for the runs after it when its boss falls', () => {
    const game = begin(createGame(7));
    game.boss.mode = 'fallen';
    game.status = { kind: 'won' };
    expect(cashIn(localStorage, game)).toBe(true);
    reload('kill');
    button('story').click();
    for (let page = 0; document.querySelector(`[data-key="next${page}"]`); page++) button(`next${page}`).click();
    expect(menuTitle()).toBe('You beat the Keeper');
    expect(text()).toContain(`You opened ${rulesOf('slam').name}.`);
    button('new').click();
    button('map-keeper').click();
    expect(menuTitle()).toBe('Bring one augment');
    expect(document.querySelector('#screen [data-key="bring-slam"]')).not.toBeNull();
    bringOne();
    expect(currentGame().augments).not.toBeNull();
  });
});
