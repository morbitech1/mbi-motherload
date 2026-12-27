// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { PART_IDS, PARTS } from '../src/data/parts';
import { createGame, wreck, type Game } from '../src/sim/state';
import { begin, button, down, hold, menuTitle, mouseClick, place, play, tap, up } from './page';

let game: Game;
const owned = (): string => JSON.stringify([game.cash, game.items, game.cargo]);

function parkAt(id: BuildingId): void {
  const building = BUILDINGS.find((b) => b.id === id);
  if (!building) throw new Error(`no building ${id}`);
  begin(game);
  Object.assign(game.rig, { x: building.x + building.width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
}

beforeEach(() => {
  localStorage.clear(); // A run that an earlier test ended would stay ended.
  game = begin(createGame(1));
  game.cash = 1e6;
  game.cargo[0] = 5;
});

describe('Enter in a menu', () => {
  it('never buys anything at Odds & Ends, however often you tap it', () => {
    for (let taps = 1; taps <= 6; taps++) {
      parkAt('supply');
      const before = owned();
      tap('Enter');
      expect(menuTitle()).toBe('Odds & Ends');
      tap('Enter', taps - 1);
      expect(owned(), `${taps} taps`).toBe(before);
    }
  });

  it('does not drop ore right after you open the cargo bay', () => {
    const before = owned();
    tap('KeyC');
    expect(menuTitle()).toBe('Cargo bay');
    tap('Enter');
    expect(owned()).toBe(before);
  });

  it.each([['supply', 'Odds & Ends'], ['assay', 'Assay office']] as const)('presses nothing at %s while it stays down', (id, title) => {
    parkAt(id);
    const before = owned();
    hold('Enter');
    up('Enter');
    expect(menuTitle()).toBe(title);
    expect(owned()).toBe(before);
  });

  it.each(['Enter', 'NumpadEnter'])('%s held on a buy button buys once', (code) => {
    parkAt('supply');
    tap('KeyE');
    button('item-foam').focus();
    hold(code);
    up(code);
    expect(game.items.foam).toBe(1);
  });

  it('presses the main button of a menu that has one', () => {
    parkAt('assay');
    tap('Enter', 2);
    expect(game.cargo[0]).toBe(0);
  });

  it('buys again after a purchase, because the same button keeps the focus', () => {
    parkAt('supply');
    tap('Enter');
    button('item-foam').focus();
    tap('Enter', 3);
    expect(game.items.foam).toBe(3);
  });
});

describe('quick clicks', () => {
  let now = 10_000;
  /** Sets how long after the last event the next one comes. */
  const wait = (ms: number): void => { now += ms; };
  beforeEach(() => { vi.spyOn(performance, 'now').mockImplementation(() => now); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('buy each time, because the menu stays the same', () => {
    parkAt('supply');
    tap('KeyE');
    for (let i = 0; i < 4; i++) { mouseClick('item-foam'); wait(120); }
    expect(game.items.foam).toBe(4);
  });

  it('count right after a key opened the menu', () => {
    parkAt('supply');
    wait(5_000);
    tap('KeyE');
    wait(100);
    mouseClick('item-foam');
    expect(game.items.foam).toBe(1);
  });

  it('do not skip a page of the ending', () => {
    game.events.push({ kind: 'keeperFell', x: 20, y: 515 });
    play(8);
    const page = (): string => document.querySelector('.menu-body p')?.textContent ?? '';
    const pages = [page()];
    for (let i = 0; i < 2; i++) {
      wait(5_000);
      mouseClick(`next${i}`);
      pages.push(page());
      wait(300);
      mouseClick(`next${i + 1}`);
      expect(page()).toBe(pages.at(-1));
    }
    expect(new Set(pages).size).toBe(3);
  });
});

describe('moving through the Works by keyboard', () => {
  /** Opens the Works with a damaged hull and puts its top rows where a wide window has them. */
  function openWorks(): void {
    game.rig.hull = 5;
    parkAt('works');
    tap('KeyE');
    place('close', 740, 0, 60);
    place('repair', 0, 100, 800);
    PART_IDS.forEach((id, i) => place(`tab-${id}`, i * 134, 160, 128));
    PARTS.drill.tiers.slice(1).forEach((_, i) => place(`buy-drill-${i + 1}`, 690, 290 + i * 56, 104));
  }

  it('starts on the open tab and gets to Repair from there and from Esc', () => {
    openWorks();
    expect(document.activeElement).toBe(button('tab-drill'));
    tap('ArrowUp');
    expect(document.activeElement).toBe(button('repair'));
    button('close').focus();
    tap('ArrowDown');
    expect(document.activeElement).toBe(button('repair'));
  });

  it('goes through the tabs in order with Right and Left, and stops at both ends', () => {
    openWorks();
    const tabs = PART_IDS.map((id) => button(`tab-${id}`));
    const walk = (code: string): (Element | null)[] => tabs.map(() => { tap(code); return document.activeElement; });
    expect(walk('ArrowRight')).toEqual([...tabs.slice(1), tabs.at(-1)]);
    expect(walk('ArrowLeft')).toEqual([...tabs.slice(0, -1).reverse(), tabs[0]]);
  });

  it('stays at the parts after you buy one', () => {
    parkAt('works');
    tap('KeyE');
    button('buy-drill-1').focus();
    tap('Enter');
    expect(game.upgrades.drill).toBe(1);
    expect(document.activeElement).toBe(button('tab-drill'));
  });
});

describe('reading a long menu by keyboard', () => {
  it('visits every row of a scrolled cargo bay, and goes to Esc only from the first one', () => {
    game.cargo.fill(1);
    tap('KeyC');
    place('close', 740, 10, 60);
    const drops = game.cargo.map((_, i) => button(`drop${i}`));
    // The list is scrolled down by four rows, so the first ones lie above Esc.
    drops.forEach((_, i) => place(`drop${i}`, 690, 60 + (i - 4) * 50, 80));
    drops.at(-1)?.focus();
    const seen = drops.map(() => { tap('ArrowUp'); return document.activeElement; });
    expect(seen).toEqual([...drops.slice(0, -1).reverse(), button('close')]);
    tap('ArrowUp');
    expect(document.activeElement).toBe(button('close'));
  });

  it('scrolls when there is no further button in that direction', () => {
    parkAt('bunk');
    tap('KeyE');
    const body = document.querySelector('.menu-body');
    expect(body?.scrollTop).toBe(0);
    tap('ArrowDown', 3);
    expect(body?.scrollTop).toBeGreaterThan(100);
    tap('ArrowUp', 3);
    expect(body?.scrollTop).toBe(0);
    expect(document.activeElement).toBe(button('close'));
  });
});

describe('keys and menus', () => {
  it.each(['Space', 'Enter', 'ArrowDown'])('%s held while the rig is lost leaves the menu alone', (code) => {
    down(code);
    wreck(game, 'fall');
    play(2);
    expect(menuTitle()).toBe('Rig lost');
    place('new', 0, 0, 400);
    place('title', 0, 50, 400);
    for (let i = 0; i < 20; i++) down(code, true);
    up(code);
    expect(menuTitle()).toBe('Rig lost');
    expect(document.activeElement).toBe(button('new'));
  });

  it('let go of everything when the window loses the focus', () => {
    down('Space');
    play(0.8);
    window.dispatchEvent(new Event('blur'));
    tap('Escape');
    play(0.6);
    expect(game.rig.vy).toBeGreaterThan(0);
  });

  it.each(['Escape', 'KeyE', 'KeyP'])('%s closes a shop and opens nothing else', (code) => {
    parkAt('supply');
    tap('KeyE');
    expect(menuTitle()).toBe('Odds & Ends');
    tap(code);
    expect(menuTitle()).toBeNull();
  });

  it.each(['Escape', 'KeyP'])('%s pauses the game, and the same key resumes it', (code) => {
    tap(code);
    expect(menuTitle()).toBe('Paused');
    tap(code);
    expect(menuTitle()).toBeNull();
  });

  it('keep a rig in the air through a pause, until you let go', () => {
    down('Space');
    play(0.8);
    tap('Escape');
    const { y } = game.rig;
    play(0.5);
    expect(game.rig.y).toBe(y);
    tap('Escape');
    play(0.8);
    expect(game.rig.y).toBeLessThan(y - 1);
    expect(game.rig.vy).toBeLessThan(0);
    up('Space');
    play(0.6);
    expect(game.rig.vy).toBeGreaterThan(0);
  });
});
