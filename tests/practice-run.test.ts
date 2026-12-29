// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { CEILING } from '../src/sim/arena';
import { metBosses } from '../src/sim/met';
import { loadProfile, saveProfile } from '../src/sim/profile';
import { loadGame } from '../src/sim/save';
import { createGame, maxFuel, maxHull, wreck, type Game } from '../src/sim/state';
import { putInCell } from './helpers';
import { begin, button, currentGame, menuTitle, play, playUntil, reload, tap } from './page';

const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const stored = (): Record<string, string> => ({ ...localStorage });
const TIERS = { drill: 3, hull: 2, engine: 3, tank: 4, cooling: 1, bay: 0, lamp: 2 } as const;

/** Puts the rig of a run into the chamber and lets the fight begin. */
function meet(bossNumber = 0): Game {
  const g = begin(createGame(7, { ...loadProfile(localStorage).perks, armor: 2 }, bossNumber));
  Object.assign(g.upgrades, TIERS);
  Object.assign(g.rig, { x: 20.5, y: CEILING + 3, fuel: maxFuel(g), hull: maxHull(g), mercy: 1e9 });
  playUntil(() => g.boss.mode === 'fighting', 15);
  play(0.1);
  return g;
}
function lose(cause: 'keeper' | 'choir' | 'listener' | 'fuel' = 'keeper'): void {
  wreck(currentGame(), cause);
  play(3.2);
}

beforeEach(() => {
  while (has('leave') && menuTitle()?.startsWith('Practice')) button('leave').click();
  localStorage.clear();
  reload('kill');
});

describe('a run that waits', () => {
  it('goes on at the same spot after practice from the title that was lost, left, and even closed', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), echoes: 34, bossesBeaten: 1 });
    const g = begin(createGame(5, undefined, 1));
    putInCell(g, 12, 60);
    Object.assign(g, { cash: 777, echoes: 12 });
    g.rig.fuel = 9;
    play(0.5);
    tap('Escape');
    button('title').click();
    expect(menuTitle()).toBe('Gravelheart');
    const before = stored();
    const { cash, rig: { x, y } } = currentGame();
    expect(cash).toBeLessThan(5000);

    button('practice').click();
    expect(menuTitle()).toBe('Practice: the Keeper');
    expect(stored()).toEqual(before);
    button('start').click();
    play(6);
    expect(currentGame()).not.toBe(g);
    expect(document.querySelector('.purse')?.textContent).toMatch(/^Practice/);
    window.dispatchEvent(new Event('pagehide'));
    expect(menuTitle()).toBe('Paused');
    expect(stored()).toEqual(before);
    button('resume').click();
    Object.assign(currentGame(), { echoes: 500, cash: 1e6 });
    lose();
    expect(menuTitle()).toBe('Practice: the Keeper');
    window.dispatchEvent(new Event('pagehide'));
    expect(stored()).toEqual(before);

    button('leave').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(currentGame()).toBe(g);
    expect(stored()).toEqual(before);
    button('continue').click();
    const again = currentGame();
    expect(again).toMatchObject({ seed: 5, cash, echoes: 12, bossNumber: 1 });
    expect([again.rig.x, again.rig.y]).toEqual([x, y]);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 34, runsEnded: 0, bossesBeaten: 1 });
  });
});

describe('a boss that the driver has met', () => {
  it('is offered right after the loss, with the rig of that fight, and leaves to the same menu', () => {
    expect(has('practice')).toBe(false);
    meet();
    expect(metBosses(localStorage)).toMatchObject([{ kind: 'keeper', strengths: 1, build: { upgrades: TIERS, perks: { armor: 2 } } }]);
    lose();
    expect(menuTitle()).toBe('Rig lost');
    const lost = text();
    const before = stored();
    expect(button('practice').textContent).toBe('Practice against the KeeperIt costs nothing, and nothing in it counts.');
    button('practice').click();
    expect(text()).toContain('The tiers of its parts: drill 4, hull 3, engine 4, fuel tank 5, cooling 2, cargo bay 1, lamp 3.');
    button('start').click();
    play(0.2);
    const g = currentGame();
    expect(g.upgrades).toEqual(TIERS);
    expect(g.perks.armor).toBe(2);
    expect([g.rig.fuel, g.rig.hull]).toEqual([expect.closeTo(maxFuel(g), 1), maxHull(g)]);
    expect(g.rig.y).toBeGreaterThan(WORLD.soilRows - 10);
    expect(g.items).toMatchObject({ jerrycan: 2, foam: 3, cap: 5, breach: 2, outpost: 0 });
    lose();
    expect(button('start').textContent).toBe('Try again');
    button('leave').click();
    expect(text()).toBe(lost);
    expect(stored()).toEqual(before);
    expect(loadGame(localStorage).kind).toBe('none');
  });
});
