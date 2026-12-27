// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERKS } from '../src/data/perks';
import { loadProfile } from '../src/sim/profile';
import { hasSave, loadGame, saveGame } from '../src/sim/save';
import { createGame, wreck, type Game } from '../src/sim/state';
import { begin, button, currentGame, menuTitle, play, tap } from './page';

let game: Game;
const text = (selector: string): string => document.querySelector(selector)?.textContent ?? '';
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const click = (...keys: string[]): void => { for (const key of keys) button(key).click(); };

/** Loses the rig and waits for the menu. */
function lose(): void {
  wreck(game, 'fall');
  play(3);
  expect(menuTitle()).toBe('Rig lost');
}

/** Plays a run with some echoes, saves it, and opens the title. */
function quitWith(echoes: number): void {
  game.echoes = echoes;
  saveGame(localStorage, game);
  tap('Escape');
  click('title');
}

beforeEach(() => {
  localStorage.clear();
  game = begin(createGame(1));
  saveGame(localStorage, game);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('losing the rig', () => {
  it('lets you load the last save, which keeps only the echoes it had', () => {
    game.echoes = 4;
    saveGame(localStorage, game);
    game.echoes = 9;
    lose();
    tap('Enter');
    expect(menuTitle()).toBeNull();
    expect(currentGame().echoes).toBe(4);
    expect(loadProfile(localStorage).echoes).toBe(0);
  });

  it('lets you end the run, which keeps all echoes and erases the save', () => {
    game.echoes = 9;
    lose();
    click('end');
    expect(menuTitle()).toBe('End this run for good?');
    expect(hasSave(localStorage)).toBe(true);
    click('end');
    expect(menuTitle()).toBe('Permanent upgrades');
    expect(text('.menu-body')).toContain('9 echoes');
    expect(loadProfile(localStorage).echoes).toBe(9);
    expect(hasSave(localStorage)).toBe(false);
  });

  it('never ends the run from tapping Enter', () => {
    game.echoes = 9;
    lose();
    click('end');
    tap('Enter');
    expect(menuTitle()).toBe('Rig lost');
    tap('Enter', 3);
    expect(hasSave(localStorage)).toBe(true);
    expect(loadProfile(localStorage).echoes).toBe(0);
  });

  it('offers no end without echoes', () => {
    lose();
    expect(has('end')).toBe(false);
    expect(text('.menu-body')).toContain('no echoes');
  });

  it('erases nothing when the browser cannot store the echoes', () => {
    game.echoes = 9;
    lose();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    click('end', 'end');
    expect(menuTitle()).toBe('Echoes not stored');
    click('back');
    expect(menuTitle()).toBe('Rig lost');
    expect(hasSave(localStorage)).toBe(true);
  });
});

describe('scuttling the rig', () => {
  it('asks first, then leads to the same choice', () => {
    game.echoes = 3;
    tap('Escape');
    click('scuttle');
    expect(menuTitle()).toBe('Scuttle the rig?');
    tap('Enter');
    expect(menuTitle()).toBeNull();
    expect(game.rig.hull).toBeGreaterThan(0);
    tap('Escape');
    click('scuttle', 'scuttle');
    play(3);
    expect(menuTitle()).toBe('Rig lost');
    expect(has('end')).toBe(true);
  });

  it('says so when there is nothing to keep', () => {
    tap('Escape');
    click('scuttle');
    expect(text('.menu-body')).toContain('no echoes');
  });
});

describe('permanent upgrades', () => {
  it('count in the next run, and not before', () => {
    const [first] = PERKS.savings.levels;
    game.echoes = 10;
    lose();
    click('end', 'end', 'perk-savings');
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 10 - (first?.price ?? 0), perks: { savings: 1 } });
    expect(button('perk-price').disabled).toBe(true);
    click('start');
    expect(menuTitle()).toBeNull();
    expect(currentGame().cash).toBe(createGame(1).cash + (first?.value ?? 0));
    expect(currentGame().echoes).toBe(0);
  });

  it('are on the title only after a run has ended', () => {
    quitWith(5);
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('perks')).toBe(false);
    click('continue');
    game = currentGame();
    lose();
    click('end', 'end', 'close');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(false);
    expect(has('perks')).toBe(true);
  });
});

describe('echoes on the screen', () => {
  it('show next to the cash once you have some', () => {
    play(0.1);
    expect(document.querySelector<HTMLElement>('.echoes')?.hidden).toBe(true);
    game.echoes = 1;
    play(0.1);
    expect(document.querySelector<HTMLElement>('.echoes')?.hidden).toBe(false);
    expect(text('.echoes')).toBe('1 echo');
  });

  it('come with a warning before a new game overwrites them', () => {
    quitWith(5);
    click('new');
    expect(text('.menu-body')).toContain('You also lose its 5 echoes');
    click('keep');
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { echoes: 5 } });
  });
});
