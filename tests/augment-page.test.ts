// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { AUGMENT_IDS, PART_OF } from '../src/data/augments';
import { BUILDINGS } from '../src/data/buildings';
import { PART_IDS } from '../src/data/parts';
import { newAugments, rulesOf } from '../src/sim/augments';
import { loadGame } from '../src/sim/save';
import { createGame, maxFuel, type Game } from '../src/sim/state';
import { slotFor } from '../src/ui/slot';
import { bossAt, plainGame, putInCell, withAugment } from './helpers';

window.history.replaceState(null, '', '/?test');
// The page reads the address while it loads.
const { begin, button, currentGame, down, menuTitle, newGame, play, reload, tap, up } = await import('./page');

const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';
const rows = (): readonly string[] => [...document.querySelectorAll('#screen .augment')].map((row) => row.textContent ?? '');
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;

function openWorks(game: Game, part = 'drill'): void {
  const { x, width } = BUILDINGS.find(({ id }) => id === 'works')!;
  Object.assign(game.rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
  expect(menuTitle()).toBe('The Works');
  button(`tab-${part}`).click();
}

/** A run with augments that has just begun, on the map of the Keeper. */
const fresh = (bossNumber = 0): Game => begin(Object.assign(createGame(1, undefined, bossNumber), { augments: newAugments() }));

beforeEach(() => { localStorage.clear(); });

describe('on the page for test saves', () => {
  it('a new game has augments, and the Works offers the ones that are there', () => {
    reload();
    newGame();
    expect(currentGame().augments).toEqual(newAugments());
    const stored = loadGame(slotFor(true));
    expect(stored.kind === 'loaded' && stored.game.augments).toEqual(newAugments());
    openWorks(currentGame());
    expect(text()).toContain('Choose one augment');
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toMatch(/^SawA blade.*Tier 3: Cuts 2 tiles wideTier 5: Cuts 3 tiles wideTier 6: Cuts 5 tiles wideFrom tier 3$/);
    expect(has('fit-saw')).toBe(false);
  });

  it('a driver chooses one for free at tier 3, and pays to switch', () => {
    const game = fresh();
    Object.assign(game, { cash: 1_000_000 });
    openWorks(game);
    button('buy-drill-2').click();
    expect(button('fit-saw').textContent).toBe('Choose');
    const { cash } = game;
    button('fit-saw').click();
    expect([game.cash, game.augments?.fitted]).toEqual([cash, { drill: 'saw' }]);
    expect(rows()[0]).toMatch(/Fitted$/);
    // The rows of the tiers say what it does now and what the next ones bring, so its own row does not.
    expect(rows()[0]).not.toContain('Tier 3');
    const tiers = [...document.querySelectorAll('#screen .tier:not(.augment) small')].map((small) => small.textContent ?? '');
    expect(tiers.map((tier) => /Saw: (.*)$/.exec(tier)?.[1] ?? null)).toEqual([null, null, 'Cuts 2 tiles wide', null, 'Cuts 3 tiles wide', 'Cuts 5 tiles wide']);

    expect(button('fit-cut').textContent).toMatch(/^\$\d/);
    button('fit-cut').click();
    expect(game.cash).toBeLessThan(cash);
    expect(game.augments?.fitted).toEqual({ drill: 'cut' });
    // It only has the levels that somebody has built.
    expect(text()).toContain('Short cut: 4 tiles, every 8 seconds');
    expect(text()).toContain('Short cut: 6 tiles, also straight down (not built yet)');
    // It is still there after the page was closed.
    reload();
    button('continue').click();
    expect(currentGame().augments?.fitted).toEqual({ drill: 'cut' });
  });

  it('cannot switch without the money', () => {
    const game = begin(withAugment(createGame(1), 'saw', 3));
    game.cash = 0;
    openWorks(game);
    expect(button('fit-cut').disabled).toBe(true);
  });

  it('every part has two, and the ones to come have no button', () => {
    const game = fresh();
    for (const id of PART_IDS) game.upgrades[id] = 5;
    openWorks(game);
    for (const part of PART_IDS) {
      button(`tab-${part}`).click();
      const own = AUGMENT_IDS.filter((id) => PART_OF[id] === part);
      expect(rows().map((row) => own.find((id) => row.startsWith(rulesOf(id).name)))).toEqual(own);
      for (const id of own) expect(has(`fit-${id}`), id).toBe(rulesOf(id).built > 0);
      for (const [i, id] of own.entries()) if (rulesOf(id).built === 0) expect(rows()[i]).toMatch(/Not built yet$/);
    }
  });

  it('the Works names the one that the map lends, and the Controls page explains it', () => {
    const game = fresh(bossAt('vise'));
    openWorks(game);
    expect(rows()[1]).toContain('You have it on loan in the Narrows.');
    expect(rows()[0]).not.toContain('loan');
    game.upgrades.drill = 2;
    button('tab-drill').click();
    button('fit-cut').click();
    expect(rows()[1]).toMatch(/Fitted$/);
    expect(rows()[1]).not.toContain('loan');
    tap('Escape');
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    button('controls').click();
    expect(text()).toContain('Short cut.');
    expect(text()).not.toContain('Perfect pitch');
    expect(text()).not.toContain('Dead weight');
  });

  it('the Saw cuts, draws, and sounds while the page runs', () => {
    const game = plainGame();
    putInCell(game, 10, 60);
    begin(withAugment(game, 'saw', 6));
    game.rig.fuel = maxFuel(game);
    down('ArrowDown');
    play(3);
    up('ArrowDown');
    expect(game.stats.tilesDug).toBeGreaterThanOrEqual(10);
    expect(game.stats.tilesDug % 5).toBe(0);
  });
});
