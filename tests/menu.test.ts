// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { createGame, wreck, type Game } from '../src/sim/state';
import { begin, button, down, hold, menuTitle, place, play, tap, up } from './page';

let game: Game;
const owned = (): string => JSON.stringify([game.cash, game.items, game.cargo]);

function parkAt(id: BuildingId): void {
  const building = BUILDINGS.find((b) => b.id === id);
  if (!building) throw new Error(`no building ${id}`);
  begin(game);
  Object.assign(game.rig, { x: building.x + building.width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
}

beforeEach(() => {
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

describe('moving through the Works by keyboard', () => {
  it('starts on the open tab and gets to Repair from there and from Esc', () => {
    game.rig.hull = 5;
    parkAt('works');
    tap('KeyE');
    expect(document.activeElement).toBe(button('tab-drill'));
    place('close', 740, 0, 60);
    place('repair', 0, 100, 800);
    ['drill', 'hull', 'engine', 'tank', 'cooling', 'bay'].forEach((id, i) => place(`tab-${id}`, i * 134, 160, 128));
    tap('ArrowUp');
    expect(document.activeElement).toBe(button('repair'));
    button('close').focus();
    tap('ArrowDown');
    expect(document.activeElement).toBe(button('repair'));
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

describe('keys and menus', () => {
  it.each(['Space', 'Enter', 'ArrowDown'])('%s held while the rig is lost leaves the menu alone', (code) => {
    down(code);
    wreck(game, 'fall');
    play(2);
    expect(menuTitle()).toBe('Rig lost');
    place('load', 0, 0, 400);
    place('title', 0, 50, 400);
    for (let i = 0; i < 20; i++) down(code, true);
    up(code);
    expect(menuTitle()).toBe('Rig lost');
    expect(document.activeElement).toBe(button('load'));
  });

  it('let go of everything when the window loses the focus', () => {
    down('Space');
    play(0.8);
    window.dispatchEvent(new Event('blur'));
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
