// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { PART_IDS, PARTS, type PartId } from '../src/data/parts';
import { newAugments } from '../src/sim/augments';
import { createGame, win, wreck, type Game } from '../src/sim/state';
import { begin, button, down, hold, menuTitle, mouseClick, place, play, tap, up } from './page';

let game: Game;
const owned = (): string => JSON.stringify([game.cash, game.items, game.cargo, game.upgrades]);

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
  it.each([['supply', 'Odds & Ends'], ['works', 'The Works']] as const)('never buys anything at %s, however often you tap it', (id, title) => {
    for (let taps = 1; taps <= 6; taps++) {
      parkAt(id);
      const before = owned();
      tap('Enter');
      expect(menuTitle()).toBe(title);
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

  it('buy one tier of a part, because the same button then sells a dearer one, and a later click buys that', () => {
    parkAt('works');
    wait(5_000);
    tap('KeyE');
    mouseClick('buy-drill');
    wait(120);
    mouseClick('buy-drill');
    expect(game.upgrades.drill).toBe(1);
    wait(600);
    mouseClick('buy-drill');
    expect(game.upgrades.drill).toBe(2);
  });

  it('count right after each other on two parts, because they are not in the same place', () => {
    parkAt('works');
    wait(5_000);
    tap('KeyE');
    mouseClick('buy-drill', 800, 100);
    wait(120);
    mouseClick('buy-drill', 805, 110);
    mouseClick('buy-hull', 800, 154);
    expect(game.upgrades).toMatchObject({ drill: 1, hull: 1 });
    // The button is wide, and its other end is still the same button.
    wait(120);
    mouseClick('buy-hull', 860, 154);
    expect(game.upgrades.hull).toBe(1);
  });

  it('press nothing on a page that has just opened, wherever they are', () => {
    begin(game);
    wait(5_000);
    tap('Escape');
    mouseClick('scuttle', 400, 300);
    wait(150);
    mouseClick('scuttle', 480, 380);
    expect([menuTitle(), game.status.kind]).toEqual(['Scuttle the rig?', 'active']);
    wait(600);
    mouseClick('scuttle', 480, 380);
    expect(game.status.kind).toBe('wrecked');
  });

  it('open and close the details of a part, and a double-click presses nothing that comes under the pointer', () => {
    game.augments = newAugments();
    for (const id of PART_IDS) game.upgrades[id] = 2;
    game.rig.hull = 20;
    parkAt('works');
    wait(5_000);
    tap('KeyE');
    const before = owned();
    for (const under of ['fit-magnet', 'repair']) {
      mouseClick('augment-bay');
      wait(120);
      mouseClick(under);
      expect([game.augments.fitted, game.rig.hull, owned()], under).toEqual([{}, 20, before]);
      wait(600);
    }
    mouseClick('repair');
    expect(game.rig.hull).toBeGreaterThan(20);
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
    win(game, 20, 530);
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
  const focused = (): string | undefined => (document.activeElement instanceof HTMLElement ? document.activeElement.dataset['key'] : undefined);
  /** Where the focus is after each of so many taps. */
  const walk = (code: string, taps: number = PART_IDS.length): (string | undefined)[] => Array.from({ length: taps }, () => { tap(code); return focused(); });
  const keys = (what: 'augment' | 'buy', ids: readonly PartId[] = PART_IDS): string[] => ids.map((id) => `${what}-${id}`);
  const top = (row: number): number => 160 + row * 54;

  /** Opens the Works with a damaged hull and puts its rows where a wide window has them. */
  function openWorks(): void {
    game.rig.hull = 5;
    parkAt('works');
    tap('KeyE');
    place('close', 840, 0, 60);
    place('repair', 180, 100, 720);
    PART_IDS.forEach((id, i) => {
      place(`augment-${id}`, 714, top(i), 56);
      place(`buy-${id}`, 782, top(i), 108);
    });
  }

  it('starts at the first part and gets to Repair from there and from Esc', () => {
    openWorks();
    expect(focused()).toBe('augment-drill');
    tap('ArrowUp');
    expect(focused()).toBe('repair');
    button('close').focus();
    tap('ArrowDown');
    expect(focused()).toBe('repair');
  });

  it('goes between the two buttons of a row with Left and Right, and stops at both', () => {
    openWorks();
    for (const id of PART_IDS) {
      button(`augment-${id}`).focus();
      expect(walk('ArrowRight', 2), id).toEqual([`buy-${id}`, `buy-${id}`]);
      expect(walk('ArrowLeft', 2), id).toEqual([`augment-${id}`, `augment-${id}`]);
    }
  });

  it.each(['augment', 'buy'] as const)('goes from row to row with Down and Up, at the same button: %s', (what) => {
    openWorks();
    button(`${what}-drill`).focus();
    expect(walk('ArrowDown')).toEqual([...keys(what).slice(1), `${what}-lamp`]);
    expect(walk('ArrowUp')).toEqual([...keys(what).slice(0, -1).reverse(), 'repair']);
  });

  it('skips no row whose part costs too much, and does not leave it to the side', () => {
    game.cash = PARTS.lamp.tiers[1]?.price ?? NaN; // Only a lamp is this cheap.
    openWorks();
    expect(PART_IDS.filter((id) => !button(`buy-${id}`).disabled)).toEqual(['lamp']);
    button('buy-lamp').focus();
    expect(walk('ArrowUp', 2)).toEqual(['augment-bay', 'augment-cooling']);
    expect(walk('ArrowRight', 1)).toEqual(['augment-cooling']);
    expect(walk('ArrowDown', 2)).toEqual(['augment-bay', 'augment-lamp']);
    expect(walk('ArrowRight', 1)).toEqual(['buy-lamp']);
  });

  it('gets to the choice of an augment below its row, back to the row, and on to the next one', () => {
    game.augments = newAugments();
    game.upgrades.drill = 2;
    openWorks();
    tap('Enter');
    PART_IDS.forEach((id, i) => {
      place(`augment-${id}`, 714, top(i) + (i > 0 ? 330 : 0), 56);
      place(`buy-${id}`, 782, top(i) + (i > 0 ? 330 : 0), 108);
    });
    place('fit-saw', 776, 320, 104);
    expect(walk('ArrowDown', 2)).toEqual(['fit-saw', 'buy-hull']);
    button('fit-saw').focus();
    expect(walk('ArrowLeft', 1)).toEqual(['augment-drill']);
  });

  it('stays on the button after a purchase, so the next press buys the next tier', () => {
    openWorks();
    button('buy-drill').focus();
    for (const tier of [1, 2, 3]) {
      tap('Enter');
      expect([game.upgrades.drill, focused()]).toEqual([tier, 'buy-drill']);
    }
  });

  it('stays in the row if the next tier costs too much or there is none, and Enter buys nothing there', () => {
    const last = PARTS.hull.tiers.length - 1;
    for (const [tier, cash] of [[1, 3_200], [last - 1, 1e8]] as const) {
      Object.assign(game, { cash });
      game.upgrades.hull = tier;
      openWorks();
      button('buy-hull').focus();
      tap('Enter');
      expect([game.upgrades.hull, focused()]).toEqual([tier + 1, 'augment-hull']);
      const before = owned();
      tap('Enter', 3);
      expect([owned(), focused()]).toEqual([before, 'augment-hull']);
    }
  });

  it('stays in the row after you choose an augment there, also if the last purchase was in another one', () => {
    game.augments = newAugments();
    game.upgrades.drill = 2;
    openWorks();
    button('augment-drill').click();
    button('buy-lamp').click();
    button('fit-saw').focus();
    tap('Enter');
    expect([game.augments.fitted.drill, focused()]).toEqual(['saw', 'augment-drill']);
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
    place('continue', 0, 0, 400);
    place('title', 0, 50, 400);
    for (let i = 0; i < 20; i++) down(code, true);
    up(code);
    expect(menuTitle()).toBe('Rig lost');
    expect(document.activeElement).toBe(button('continue'));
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
