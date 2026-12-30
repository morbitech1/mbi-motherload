// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { BOSS_KINDS } from '../src/data/bosses';
import { CEILING } from '../src/sim/arena';
import { hurtKeeper } from '../src/sim/keeper';
import { metBosses, noteMeeting } from '../src/sim/met';
import { beatenInTurn, loadProfile, saveProfile } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame, maxFuel, maxHull, wreck, type Game, type WreckCause } from '../src/sim/state';
import { collectSave, sealSave } from '../src/sim/transfer';
import { openPage } from '../src/ui/slot';
import { bossAt, makeStore, putInCell } from './helpers';

vi.mock('../src/ui/slot', async (original) => ({ ...await original<typeof import('../src/ui/slot')>(), openPage: vi.fn() }));
const { begin, button, currentGame, menuTitle, play, playUntil, reload, tap } = await import('./page');

const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const stored = (): Record<string, string> => ({ ...localStorage });
const TIERS = { drill: 3, hull: 2, engine: 3, tank: 4, cooling: 1, bay: 0, lamp: 2 } as const;

/** Puts the rig of a run into the chamber and lets the fight begin. */
function meet(bossNumber = 0, kinds?: number): Game {
  const g = begin(createGame(7, { ...loadProfile(localStorage).perks, armor: 2 }, bossNumber, kinds));
  Object.assign(g.upgrades, TIERS);
  Object.assign(g.rig, { x: 20.5, y: CEILING + 3, fuel: maxFuel(g), hull: maxHull(g), mercy: 1e9 });
  playUntil(() => g.boss.mode === 'fighting', 15);
  play(0.1);
  return g;
}
function lose(cause: WreckCause = 'keeper'): void {
  wreck(currentGame(), cause);
  play(3.2);
}
/** Beats the Keeper that the rig fights. */
function win(): void {
  const { boss } = currentGame();
  if (boss.kind !== 'keeper') throw new Error(`the boss is the ${boss.kind}`);
  hurtKeeper(currentGame(), boss, 1e6);
}
/** Clicks through all values of a choice in the menu, and lists them. */
function valuesOf(key: string): string[] {
  const values: string[] = [];
  for (let value = button(key).textContent ?? ''; !values.includes(value); value = button(key).textContent ?? '') {
    values.push(value);
    button(key).click();
  }
  return values;
}
const chosenStrength = (): string => text('.strength-row .chosen');
const openStrengths = (): string[] => [...document.querySelectorAll('.strength-row button:enabled')].map((el) => el.textContent ?? '');
/** From wherever a test has ended. */
function leavePractice(): void {
  if (menuTitle() === null) tap('Escape');
  if (text().includes('This is practice.')) button('title').click();
  if (menuTitle()?.startsWith('Practice')) button('leave').click();
}
const hasBanner = (): boolean => !document.querySelector<HTMLElement>('#banner')!.hidden;

beforeEach(() => {
  leavePractice();
  localStorage.clear();
  reload('kill');
});

describe('a run that waits', () => {
  it('goes on at the same spot after practice from the title that was lost, left, and even closed', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), echoes: 34, bosses: beatenInTurn(1) });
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
    expect(metBosses(localStorage)).toMatchObject([{ kind: 'keeper', strengths: 1, parts: TIERS }]);
    lose();
    expect(menuTitle()).toBe('Rig lost');
    const lost = text();
    const before = stored();
    expect(button('practice').textContent).toBe('Practice against the KeeperIt costs nothing, and nothing in it counts.');
    expect(getComputedStyle(button('practice')).color).not.toBe(getComputedStyle(button('title')).color);
    button('practice').click();
    expect(text()).toContain('Their tiers: drill 4, hull 3, engine 4, fuel tank 5, shield 2, cargo bay 1, lamp 3. Your permanent upgrades count too.');
    button('start').click();
    play(0.2);
    const g = currentGame();
    expect(g.upgrades).toEqual(TIERS);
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

describe('where practice is', () => {
  it('is nowhere before the first fight, also not after a loss close to the chamber', () => {
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('practice')).toBe(false);
    const g = begin(createGame(7));
    Object.assign(g.rig, { x: 20.5, y: CEILING - 6, fuel: 5 });
    play(0.5);
    lose('fuel');
    expect(menuTitle()).toBe('Rig lost');
    expect(has('practice')).toBe(false);
    button('title').click();
    expect(has('practice')).toBe(false);
  });

  it('is on the title, and names no other boss than the one that the driver has met', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: beatenInTurn(1) });
    reload('kill');
    expect(text()).not.toMatch(/Keeper|Choir|Listener/);
    button('practice').click();
    expect(menuTitle()).toBe('Practice: the Keeper');
    expect(['boss', 'strength-1', 'rig'].filter(has)).toEqual([]);
    expect(text()).toContain('Every part of your rig has tier 5.');
    expect(text()).not.toMatch(/Choir|Listener/);
    tap('Escape');
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('lets the driver choose among the bosses and strengths met, and begins with the boss of the map to play next', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(5), keeper: { wins: 2, strengths: 2 } }, lastMap: 'choir' });
    noteMeeting(localStorage, createGame(3, undefined, bossAt('choir', 1)));
    reload('kill');
    button('practice').click();
    expect(menuTitle()).toBe('Practice: the Choir');
    expect(chosenStrength()).toBe('2');
    expect(openStrengths()).toEqual(['1', '2']);
    expect(text()).toContain('Strength 2: 25% more health, attacks 7% faster. To practice against strength 3, meet it in a run.');
    button('strength-1').click();
    expect(chosenStrength()).toBe('1');
    button('strength-2').click();
    expect(valuesOf('boss')).toEqual(['BossThe Choir', 'BossThe Listener', 'BossThe Vise', 'BossThe Understudy', 'BossThe Keeper']);
    button('boss').click();
    // The driver has met the Listener only once.
    expect([menuTitle(), has('strength-1'), has('rig')]).toEqual(['Practice: the Listener', false, false]);
    button('start').click();
    expect(currentGame().bossNumber).toBe(2);
  });

  it('begins with the boss met last if the next one is still unknown', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: beatenInTurn(2) });
    reload('kill');
    button('practice').click();
    expect(menuTitle()).toBe('Practice: the Choir');
    expect(valuesOf('boss')).toEqual(['BossThe Choir', 'BossThe Keeper']);
  });

  it('is there when the rig has left the fight and runs out of fuel', () => {
    meet().rig.y = CEILING - 5;
    lose('fuel');
    expect(menuTitle()).toBe('Rig lost');
    button('practice').click();
    expect(menuTitle()).toBe('Practice: the Keeper');
  });

  it('is about the boss of the run, also in a run from when there were two bosses', () => {
    // By today's count, number 5 would be the Choir at its second strength.
    expect(meet(5, 2).boss.kind).toBe('choir');
    lose('choir');
    expect(button('practice').textContent).toContain('Practice against the Choir');
    button('practice').click();
    expect([menuTitle(), chosenStrength()]).toEqual(['Practice: the Choir', '3']);
  });

  it('says which items come along, with forks only for the Choir', () => {
    noteMeeting(localStorage, createGame(3));
    noteMeeting(localStorage, createGame(3, undefined, 1));
    reload('kill');
    button('practice').click();
    for (const isChoir of [false, true]) {
      expect(menuTitle()).toBe(`Practice: the ${isChoir ? 'Choir' : 'Keeper'}`);
      expect(text()).toContain(isChoir ? 'You get jerrycans, weld foam, charges, and tuning forks.' : 'You get jerrycans, weld foam, and charges.');
      button('boss').click();
    }
  });

  it('is not there after a loss that has nothing to do with the boss, only on the title', () => {
    noteMeeting(localStorage, createGame(3));
    begin(createGame(7));
    lose('fuel');
    expect([menuTitle(), has('practice')]).toEqual(['Rig lost', false]);
    button('title').click();
    expect(has('practice')).toBe(true);
  });

  it('begins with the strength that the boss had in the fight', () => {
    meet(BOSS_KINDS.length);
    lose();
    button('practice').click();
    expect(chosenStrength()).toBe('2');
    button('start').click();
    expect(currentGame().bossNumber).toBe(BOSS_KINDS.length);
  });

  it('is there after a win, with the new move, and leads back to the summary', () => {
    meet();
    win();
    play(6.5);
    while (!menuTitle()?.startsWith('You beat')) document.querySelector<HTMLButtonElement>('#screen button.primary')!.click();
    const [won, before] = [text(), stored()];
    expect(getComputedStyle(button('practice')).color).toBe(getComputedStyle(button('title')).color);
    button('practice').click();
    expect(menuTitle()).toBe('Practice: the Keeper');
    button('start').click();
    play(0.1);
    expect(currentGame().bossesBeaten).toBe(1);
    lose();
    button('leave').click();
    expect(text()).toBe(won);
    expect(stored()).toEqual(before);
  });
});

describe('the rig of practice', () => {
  it('has the parts from the last fight or of tier 5, and the permanent upgrades of today', () => {
    meet();
    lose();
    const profile = loadProfile(localStorage);
    saveProfile(localStorage, { ...profile, perks: { ...profile.perks, fuel: 1, kit: 1 } });
    button('practice').click();
    expect(button('rig').textContent).toBe('PartsAs in your last fight');
    button('start').click();
    expect(currentGame().upgrades).toEqual(TIERS);
    expect(currentGame().perks).toMatchObject({ fuel: 1, armor: 0 });
    lose();
    button('rig').click();
    expect(button('rig').textContent).toBe('PartsAll of tier 5');
    expect(text()).toContain('Every part of your rig has tier 5. Your permanent upgrades count too.');
    button('start').click();
    expect(new Set(Object.values(currentGame().upgrades))).toEqual(new Set([4]));
    expect(currentGame().perks).toMatchObject({ fuel: 1, armor: 0 });
    expect(currentGame().items.outpost).toBe(0);
    // Another try is with the same rig.
    lose();
    expect(button('rig').textContent).toBe('PartsAll of tier 5');
    expect(button('start').textContent).toBe('Try again');
    button('rig').click();
    // It is another fight now, so the menu no longer says how the last one ended.
    expect(button('start').textContent).toBe('Start');
    button('start').click();
    expect(currentGame().upgrades).toEqual(TIERS);
    tap('Escape');
    button('again').click();
    expect(currentGame().upgrades).toEqual(TIERS);
  });

  it('is the better one after a trip to the shops and back into the fight', () => {
    const g = meet();
    g.upgrades.drill = 5;
    play(0.5);
    expect(metBosses(localStorage)[0]?.parts?.drill).toBe(TIERS.drill);
    g.rig.y = CEILING - 3;
    play(0.1);
    g.rig.y = CEILING + 3;
    play(0.1);
    expect(metBosses(localStorage)[0]?.parts?.drill).toBe(5);
  });

  it('comes from a fight that was only left, and practice itself is no meeting', () => {
    meet();
    tap('Escape');
    button('title').click();
    const before = stored();
    button('practice').click();
    button('rig').click();
    button('start').click();
    Object.assign(currentGame().rig, { y: CEILING + 3, mercy: 1e9 });
    playUntil(() => currentGame().boss.mode === 'fighting', 15);
    play(0.5);
    expect(stored()).toEqual(before);
    expect(hasBanner()).toBe(false);
  });
});

describe('practice on the page of the real game', () => {
  it('shows an achievement of the run afterward, if it had no time before', () => {
    const g = begin(createGame(7));
    noteMeeting(localStorage, g);
    putInCell(g, 12, 70);
    play(0.2);
    expect(Object.keys(loadProfile(localStorage).achievements).length).toBeGreaterThan(0);
    tap('Escape');
    button('title').click();
    button('practice').click();
    button('start').click();
    play(1);
    expect(hasBanner()).toBe(false);
    lose();
    button('leave').click();
    button('continue').click();
    button('resume').click();
    play(0.2);
    expect(hasBanner()).toBe(true);
  });

  it('shows the achievements of a lost run again when the driver comes back', () => {
    meet();
    lose();
    expect(document.querySelector('#screen .notices')?.textContent).toContain('Sorry to wake you');
    button('practice').click();
    expect(document.querySelector('#screen .notices')).toBeNull();
    button('leave').click();
    expect(document.querySelector('#screen .notices')?.textContent).toContain('Sorry to wake you');
  });

  it('keeps how you like to see the game', () => {
    noteMeeting(localStorage, createGame(3));
    reload('kill');
    button('practice').click();
    button('start').click();
    tap('Escape');
    button('zoom-in').click();
    const zoom = localStorage.getItem('gravelheart.zoom');
    expect(zoom).not.toBeNull();
    button('title').click();
    button('leave').click();
    expect(localStorage.getItem('gravelheart.zoom')).toBe(zoom);
  });

  it.each([
    ['in a fight', () => { button('start').click(); play(0.5); }],
    ['right after a loss', () => { button('start').click(); wreck(currentGame(), 'keeper'); play(0.1); }],
    ['on its menu', () => {}],
  ])('opens a link with a save that comes %s, and takes it into the real game', async (_, go) => {
    noteMeeting(localStorage, createGame(3));
    saveGame(localStorage, Object.assign(createGame(5), { echoes: 12 }));
    reload('kill');
    button('practice').click();
    go();
    const there = makeStore();
    saveGame(there, createGame(8));
    window.history.replaceState(null, '', `/#save=${await sealSave(collectSave(there, false))}`);
    window.dispatchEvent(new Event('hashchange'));
    await vi.waitFor(() => { expect(menuTitle()).toBe('Open this save?'); });
    play(4);
    expect(menuTitle()).toBe('Open this save?');
    expect(text()).toContain('12 echoes in it');
    button('place').click();
    // The page opens anew, so nothing of practice is left.
    expect(openPage).toHaveBeenCalledExactlyOnceWith(false);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 8 } });
    vi.mocked(openPage).mockClear();
    reload('kill');
  });
});
