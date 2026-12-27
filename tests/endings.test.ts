// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERKS } from '../src/data/perks';
import { ORES } from '../src/data/ores';
import { Effects } from '../src/render/fx';
import { cashIn, loadProfile } from '../src/sim/profile';
import { hasSave, loadGame, saveGame } from '../src/sim/save';
import { createGame, wreck, type Game } from '../src/sim/state';
import { formatCash } from '../src/util';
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
    tap('Escape');
    expect(button('title').textContent).toContain('Loses 5 echoes');
    tap('Escape');
    lose();
    expect(button('load').textContent).toContain('Loses 5 echoes');
    expect(button('title').textContent).toContain('Loses 5 echoes');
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

  it('does not say that loading costs echoes when it costs none', () => {
    game.echoes = 4;
    saveGame(localStorage, game);
    lose();
    expect(button('load').textContent).toBe('Load last save');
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

describe('a run that has ended', () => {
  /** Another tab ends this run, and a third one that is still open saves it again. */
  function endElsewhere(): void {
    game.echoes = 7;
    cashIn(localStorage, game);
    saveGame(localStorage, game);
  }

  it('is not on the title, even if its save is back', () => {
    tap('Escape');
    endElsewhere();
    click('title');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(false);
    expect(hasSave(localStorage)).toBe(false);
  });

  it('says so in a tab where it still runs, and adds nothing there', () => {
    endElsewhere();
    lose();
    expect(button('end').textContent).toContain('already ended');
    click('end');
    expect(text('.menu-body')).toContain('already ended');
    expect(text('.menu-body')).not.toContain('You keep');
    click('end');
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 7, runsEnded: 1 });
  });

  it('does not open from a title that was already on the screen', () => {
    quitWith(7);
    endElsewhere();
    click('continue');
    expect(currentGame().seed).not.toBe(game.seed);
    expect(currentGame().echoes).toBe(0);
  });

  it('does not show its ending in the next game', () => {
    game.events.push({ kind: 'keeperFell', x: 20, y: 515 });
    play(1);
    begin(createGame(2));
    play(8);
    expect(menuTitle()).toBeNull();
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
    expect(button('scuttle').textContent).toContain('You have no echoes yet');
    click('scuttle');
    expect(text('.menu-body')).toContain('no echoes');
  });
});

describe('permanent upgrades', () => {
  it('count in the next run, and not before', () => {
    const [first] = PERKS.price.levels;
    game.echoes = 15;
    lose();
    click('end', 'end', 'perk-price');
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 15 - (first?.price ?? 0), perks: { price: 1 } });
    expect(game.perks.price).toBe(0);
    expect(button('perk-price').disabled).toBe(true);
    click('start');
    expect(menuTitle()).toBeNull();
    expect(currentGame().perks.price).toBe(1);
    expect(currentGame().echoes).toBe(0);
  });

  it('show in the prices of the cargo bay', () => {
    game = begin(createGame(1, { ...game.perks, price: 5 }));
    game.cargo[3] = 2;
    tap('KeyC');
    const price = Math.round((ORES[3]?.value ?? 0) * 1.4);
    expect(text('.cargo-row')).toContain(`2 x ${formatCash(price)}`);
    expect(text('.cargo-row .price')).toBe(formatCash(price * 2));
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
  it.each([
    [1, 1, '1 echo'],
    [18, 18, '18 echoes'],
    [1, 3, '1 echo, 3 with a better drill'],
    [3, 18, '3 echoes, 18 with a better drill'],
  ])('say when a better drill would get more (%i of %i)', (amount, most, label) => {
    const drawn: string[] = [];
    const canvas = document.createElement('canvas').getContext('2d');
    if (!canvas) throw new Error('no canvas');
    const ctx = new Proxy(canvas, { get: (real, key) => (key === 'fillText' ? (shown: string) => drawn.push(shown) : Reflect.get(real, key)) });
    const fx = new Effects();
    fx.onEvent({ kind: 'echo', amount, most, x: 20, y: 120 });
    fx.drawLabels(ctx);
    expect(drawn).toEqual([label]);
  });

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
