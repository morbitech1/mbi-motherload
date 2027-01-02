// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { BOSS_KINDS, BOSS_NAMES } from '../src/data/bosses';
import { MAPS } from '../src/data/maps';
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
const { begin, button, chosenMap, css, currentGame, menuTitle, place, play, playUntil, reload, starts, tap, tip } = await import('./page');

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
/** The maps that the player can choose. */
const openMaps = (): string[] => [...document.querySelectorAll<HTMLElement>('#screen button.map-card')].map((el) => el.dataset['key']?.slice('map-'.length) ?? '');
const chosenStrength = (): string => text('.strength-row .chosen');
const openStrengths = (): string[] => [...document.querySelectorAll('.strength-row button:enabled')].map((el) => el.textContent ?? '');
/** From wherever a test has ended. */
function leavePractice(): void {
  if (menuTitle() === null) tap('Escape');
  if (text().includes('This is practice.')) button('title').click();
  if (menuTitle() === 'Practice') button('leave').click();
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
    expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'keeper']);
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
    expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'keeper']);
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
    expect(metBosses(localStorage)).toMatchObject([{ kind: 'keeper', strengths: 1, rig: { parts: TIERS, fitted: {} } }]);
    lose();
    expect(menuTitle()).toBe('Rig lost');
    const lost = text();
    const before = stored();
    expect(button('practice').textContent).toBe('Practice against the KeeperIt costs nothing, and nothing in it counts.');
    expect(getComputedStyle(button('practice')).color).not.toBe(getComputedStyle(button('title')).color);
    button('practice').click();
    expect(text()).toContain('The tiers of your parts: drill 4, hull 3, engine 4, fuel tank 5, shield 2, cargo bay 1, lamp 3. You also get jerrycans, weld foam, and charges, and your permanent upgrades count.');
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
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 7, boss: { mode: 'asleep' } } });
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
    expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'keeper']);
    // There is only one thing to choose, so it is chosen already.
    expect([openMaps(), openStrengths(), chosenStrength(), starts(), has('rig')]).toEqual([['keeper'], ['1'], '1', true, true]);
    expect(text()).toContain('Every part of your rig has tier 5.');
    // The other maps are there, but not who waits in them.
    expect(document.querySelectorAll('.map.locked')).toHaveLength(BOSS_KINDS.length - 1);
    expect(text()).toContain('A map opens here once you have met its boss in a run.');
    expect(text()).not.toMatch(/the Choir|the Listener|the Vise|the Understudy/i);
    tap('Escape');
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('has a gray start with a tip, until the driver has chosen a map and a strength in any order', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(5), keeper: { wins: 2, strengths: 3 } }, lastMap: 'choir' });
    noteMeeting(localStorage, createGame(3, undefined, bossAt('choir', 1)));
    const state = () => [chosenMap(), chosenStrength(), starts(), tip()];
    const looks = (): object => ({ isMain: button('start').classList.contains('primary'), color: getComputedStyle(button('start')).color });
    const GRAY = { isMain: false, color: 'rgba(242, 230, 207, 0.45)' };
    for (const isMapFirst of [true, false]) {
      leavePractice();
      reload('kill');
      button('practice').click();
      expect(state()).toEqual([null, '', false, 'Choose a map and a strength to start.']);
      // It can have the focus, so that it can tell why, but a press starts nothing.
      button('start').focus();
      expect(document.activeElement).toBe(button('start'));
      button('start').click();
      expect(menuTitle()).toBe('Practice');
      expect(looks()).toEqual(GRAY);
      expect(openMaps()).toEqual(BOSS_KINDS);
      expect(document.querySelector('.map.locked')).toBeNull();
      expect(openStrengths()).toEqual(['1', '2', '3']);
      expect(text('.strengths p')).toBe('With more strength, a boss has more health and attacks faster.');
      button(isMapFirst ? 'map-choir' : 'strength-2').click();
      expect(state()).toEqual(isMapFirst ? ['choir', '', false, 'Choose a strength to start.'] : [null, '2', false, 'Choose a map to start.']);
      expect(looks()).toEqual(GRAY);
      button(isMapFirst ? 'strength-2' : 'map-choir').click();
      expect(state()).toEqual(['choir', '2', true, null]);
      expect(looks()).toMatchObject({ isMain: true, color: expect.not.stringContaining('0.45') });
    }
    button('start').click();
    expect(currentGame().bossNumber).toBe(bossAt('choir', 1));
  });

  it('leads from the gray start to what is missing, which can be out of view on a phone, and marks it for a moment', () => {
    // Nobody has met the Keeper here, so the first open map is another one.
    noteMeeting(localStorage, createGame(3, undefined, bossAt('choir', 1)));
    noteMeeting(localStorage, createGame(3, undefined, bossAt('listener', 1)));
    reload('kill');
    button('practice').click();
    expect(openMaps()).toEqual(['choir', 'listener']);
    const shown: [string | undefined, unknown][] = [];
    const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement, how) { shown.push([this.dataset['key'], how]); });
    const mark = vi.spyOn(HTMLElement.prototype, 'animate');
    const rows = (): string[] => {
      // The line is there at once, and long enough to see it.
      for (const [frames, time] of mark.mock.calls) expect([frames, time]).toEqual([expect.arrayContaining([expect.objectContaining({ outline: expect.stringMatching(/^[2-9]px solid/) })]), expect.toSatisfy((ms) => Number(ms) >= 1000)]);
      const marked = mark.mock.contexts.map((el) => (el instanceof Element ? el.className : ''));
      mark.mockClear();
      return marked;
    };
    const press = (): string | undefined => {
      button('start').focus();
      button('start').click();
      return document.activeElement instanceof HTMLElement ? document.activeElement.dataset['key'] : undefined;
    };
    expect(press()).toBe('map-choir');
    expect(rows()).toEqual(['map-list choices', 'strength-row choices']);
    button('map-choir').click();
    expect(press()).toBe('strength-1');
    expect(rows()).toEqual(['strength-row choices']);
    // It does not scroll farther than it has to.
    expect(shown).toEqual([['map-choir', { block: 'nearest' }], ['strength-1', { block: 'nearest' }]]);
    leavePractice();
    button('practice').click();
    button('strength-1').click();
    expect([press(), rows()]).toEqual(['map-choir', ['map-list choices']]);
    button('map-choir').click();
    button('start').click();
    expect([shown.length, rows(), menuTitle()]).toEqual([3, [], null]);
    scroll.mockRestore();
    mark.mockRestore();
  });

  it('keeps what it leads to clear of the buttons at the bottom, which lie over the rest', () => {
    meet();
    lose();
    button('practice').click();
    expect(Number.parseFloat(getComputedStyle(document.querySelector('#screen .menu-body')!).getPropertyValue('scroll-padding-bottom'))).toBeGreaterThanOrEqual(80);
    // The frame goes 6 pixels past the row.
    expect(Number.parseFloat(getComputedStyle(document.querySelector('#screen .menu-body')!).getPropertyValue('scroll-padding-top'))).toBeGreaterThanOrEqual(6);
  });

  it('keeps the buttons in view while the rest scrolls', () => {
    meet();
    lose();
    button('practice').click();
    const { position, bottom } = getComputedStyle(document.querySelector('#screen .actions')!);
    expect([position, Number.parseFloat(bottom)]).toEqual(['sticky', 0]);
  });

  it('has the maps right below Esc for the arrow keys, also if those on the right are locked', () => {
    meet();
    lose();
    button('practice').click();
    document.querySelector('#screen .menu-body')!.getBoundingClientRect = () => new DOMRect(0, 50, 800, 500);
    place('close', 740, 0, 60);
    place('map-keeper', 0, 60, 150);
    place('strength-1', 0, 260, 190);
    place('rig', 0, 360, 800);
    ['start', 'controls', 'feedback', 'leave'].forEach((key, i) => place(key, i * 200, 500, 190));
    button('close').focus();
    const seen = [1, 2, 3, 4].map(() => { tap('ArrowDown'); return document.activeElement; });
    expect(seen).toEqual(['map-keeper', 'strength-1', 'rig', 'start'].map(button));
  });

  it('has the nearest of several open maps below Esc', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: beatenInTurn(5) });
    reload('kill');
    button('practice').click();
    document.querySelector('#screen .menu-body')!.getBoundingClientRect = () => new DOMRect(0, 50, 800, 500);
    place('close', 740, 0, 60);
    BOSS_KINDS.forEach((kind, i) => place(`map-${kind}`, i * 160, 60, 150));
    place('strength-1', 0, 260, 190);
    ['start', 'controls', 'feedback', 'leave'].forEach((key, i) => place(key, i * 200, 500, 190));
    button('close').focus();
    tap('ArrowDown');
    expect(document.activeElement).toBe(button(`map-${BOSS_KINDS.at(-1)}`));
  });

  it('still says how the last fight ended after a look at the controls or a report', async () => {
    meet();
    lose();
    button('practice').click();
    button('start').click();
    play(0.2);
    lose();
    const result = text('#screen .menu-body > p');
    expect(result).toContain('The Keeper');
    for (const other of ['controls', 'feedback']) {
      button(other).click();
      await vi.waitFor(() => expect(menuTitle()).not.toBe('Practice'));
      tap('Escape');
      expect([menuTitle(), text('#screen .menu-body > p')], other).toEqual(['Practice', result]);
    }
  });

  it('offers only the strengths that the driver has met on this map, and asks again for one that is not among them', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(5), keeper: { wins: 2, strengths: 3 } } });
    noteMeeting(localStorage, createGame(3, undefined, bossAt('choir', 1)));
    reload('kill');
    button('practice').click();
    button('map-keeper').click();
    button('strength-3').click();
    expect([openStrengths(), chosenStrength(), starts()]).toEqual([['1', '2', '3'], '3', true]);
    expect(text('.strengths p')).toBe('Strength 3: 50% more health, attacks 14% faster. To practice against strength 4, meet it in a run.');
    button('map-choir').click();
    expect([openStrengths(), chosenStrength(), starts()]).toEqual([['1', '2'], '', false]);
    button('strength-2').click();
    // It stays if the next map has it too.
    button('map-keeper').click();
    expect([chosenStrength(), starts()]).toEqual(['2', true]);
    // The driver has met the Listener only once, so nothing else is open there, and no rig is known from it.
    button('map-listener').click();
    expect([openStrengths(), chosenStrength(), starts()]).toEqual([['1'], '1', true]);
    expect(button('rig').textContent).toBe('Your rigAll of tier 5');
    button('start').click();
    expect(currentGame().bossNumber).toBe(2);
  });

  it('comes back to the strength that the driver pressed last, after a look at a map without it', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(5), keeper: { wins: 2, strengths: 3 } } });
    reload('kill');
    button('practice').click();
    // Nobody has pressed a strength yet, so the only one of the Vise is not a choice for the Keeper.
    button('map-vise').click();
    expect([chosenStrength(), starts()]).toEqual(['1', true]);
    button('map-keeper').click();
    expect([chosenStrength(), starts()]).toEqual(['', false]);
    button('strength-3').click();
    button('map-vise').click();
    expect([chosenStrength(), starts()]).toEqual(['1', true]);
    button('map-keeper').click();
    expect([chosenStrength(), starts()]).toEqual(['3', true]);
    // A press on the only strength is a choice like any other.
    button('map-vise').click();
    button('strength-1').click();
    button('map-keeper').click();
    expect([chosenStrength(), starts()]).toEqual(['1', true]);
  });

  it('has the focus on what is still to choose, so Enter never leads back out', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(5), keeper: { wins: 2, strengths: 3 } } });
    reload('kill');
    const focus = (): string | undefined => document.activeElement instanceof HTMLElement ? document.activeElement.dataset['key'] : undefined;
    button('practice').click();
    expect(focus()).toBe('map-keeper');
    button('map-keeper').click();
    // A menu that comes back starts anew.
    const back = (): void => { button('controls').click(); button('ok').click(); };
    back();
    expect([chosenMap(), focus()]).toEqual(['keeper', 'strength-1']);
    button('strength-2').click();
    back();
    expect([chosenStrength(), focus()]).toEqual(['2', 'start']);
  });

  it('does not scroll to the start after a try, because that would hide how it ended on a small phone', () => {
    meet();
    lose();
    button('practice').click();
    button('start').click();
    play(0.2);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    lose();
    expect(document.activeElement).toBe(button('start'));
    expect(focus.mock.calls.at(-1)).toEqual([{ preventScroll: true }]);
    focus.mockRestore();
  });

  it('starts at the strength of the fight that was just lost, also if the driver has met a higher one', () => {
    noteMeeting(localStorage, createGame(3, undefined, bossAt('keeper', 2)));
    meet();
    lose();
    button('practice').click();
    expect([chosenMap(), openStrengths(), chosenStrength()]).toEqual(['keeper', ['1', '2', '3'], '1']);
  });

  it('names the boss of every open map, the row of the strengths, and why a map is locked, but no longer once all are open', () => {
    for (const count of [2, 5]) {
      saveProfile(localStorage, { ...loadProfile(localStorage), bosses: beatenInTurn(count) });
      reload('kill');
      button('practice').click();
      expect([...document.querySelectorAll('#screen button.map-card')].map((el) => el.textContent)).toEqual(
        BOSS_KINDS.slice(0, count).map((kind) => `${MAPS[kind].name}The ${BOSS_NAMES[kind]}`));
      expect([...document.querySelectorAll('#screen .map.locked')].map((el) => el.textContent)).toEqual(
        BOSS_KINDS.slice(count).map((kind) => `${MAPS[kind].name}Boss not met yet`));
      expect(text('.row-name')).toBe('Strength');
      expect(text().includes('A map opens here once you have met its boss in a run.')).toBe(count < 5);
      leavePractice();
    }
  });

  it('tells a screen reader what is chosen', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(2), keeper: { wins: 2, strengths: 2 } } });
    reload('kill');
    button('practice').click();
    const pressed = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('#screen [aria-pressed="true"]')].map((el) => el.dataset['key']);
    expect(pressed()).toEqual([]);
    button('map-keeper').click();
    button('strength-2').click();
    expect(pressed()).toEqual(['map-keeper', 'strength-2']);
    // The others are there to choose, and not just buttons.
    expect(document.querySelectorAll('#screen [aria-pressed="false"]')).toHaveLength(1 + 3);
  });

  it('has the start to the left of the controls from the beginning, and shows its tip only while it has the pointer or the focus', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(2), keeper: { wins: 2, strengths: 2 } } });
    reload('kill');
    button('practice').click();
    const row = (): (string | null)[] => [...document.querySelectorAll('#screen .actions button')].map((el) => el.textContent);
    expect(row()).toEqual(['Start', 'Controls', 'Send feedback', 'Back']);
    const shows = (): string => getComputedStyle(document.querySelector('#screen .tip')!).visibility;
    expect(shows()).toBe('hidden');
    button('start').focus();
    expect(shows()).toBe('visible');
    // jsdom has no pointer. On a phone, a tap leaves a hover behind, and the tip would lie over the strengths.
    expect(css).toContain('@media (hover: hover) { .with-tip:hover .tip { visibility: visible; } }');
    expect(css.match(/:hover .tip/g)).toHaveLength(1);
    button('map-keeper').click();
    button('strength-1').click();
    expect([row(), tip()]).toEqual([['Start', 'Controls', 'Send feedback', 'Back'], null]);
  });

  it('has room for every text from the beginning, so nothing moves with a choice', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(5), keeper: { wins: 2, strengths: 3 }, listener: { wins: 1, strengths: 4 } } });
    noteMeeting(localStorage, createGame(3, undefined, bossAt('choir', 1)));
    for (const isTouch of [false, true]) {
      document.body.classList.toggle('touch', isTouch);
      reload('kill');
      button('practice').click();
      const places = (): Element[] => [...document.querySelectorAll('#screen .roomy')];
      const room = places().map((place) => new Set([...place.children].map((el) => el.textContent)));
      const rows = (): (string | undefined)[] => [...document.querySelectorAll('#screen .menu-body > *')].map((el) => el.className || el.tagName);
      const before = rows();
      const check = (): void => {
        expect(rows()).toEqual(before);
        expect(places()).toHaveLength(2);
        for (const [i, place] of places().entries()) {
          const [shown, ...others] = place.children;
          expect(getComputedStyle(shown!).visibility).toBe('visible');
          expect(others.every((el) => getComputedStyle(el).visibility === 'hidden')).toBe(true);
          expect([...room[i]!]).toContain(shown!.textContent);
        }
      };
      check();
      for (const map of BOSS_KINDS) {
        button(`map-${map}`).click();
        check();
        for (const strength of openStrengths()) {
          button(`strength-${strength}`).click();
          check();
        }
      }
      leavePractice();
    }
    document.body.classList.remove('touch');
  });

  it('says on a phone what is missing, because nothing hovers there', () => {
    saveProfile(localStorage, { ...loadProfile(localStorage), bosses: { ...beatenInTurn(2), keeper: { wins: 2, strengths: 2 } } });
    reload('kill');
    for (const isTouch of [false, true]) {
      document.body.classList.toggle('touch', isTouch);
      button('practice').click();
      expect(text('.strengths p').includes('Choose a map and a strength to start.')).toBe(isTouch);
      leavePractice();
    }
    document.body.classList.remove('touch');
  });

  it('is there when the rig has left the fight and runs out of fuel', () => {
    meet().rig.y = CEILING - 5;
    lose('fuel');
    expect(menuTitle()).toBe('Rig lost');
    button('practice').click();
    expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'keeper']);
  });

  it('is about the boss of the run, also in a run from when there were two bosses', () => {
    // By today's count, number 5 would be the Choir at its second strength.
    expect(meet(5, 2).boss.kind).toBe('choir');
    lose('choir');
    expect(button('practice').textContent).toContain('Practice against the Choir');
    button('practice').click();
    expect([chosenMap(), chosenStrength(), starts()]).toEqual(['choir', '3', true]);
  });

  it('says which items come along, with forks only for the Choir', () => {
    noteMeeting(localStorage, createGame(3));
    noteMeeting(localStorage, createGame(3, undefined, 1));
    reload('kill');
    button('practice').click();
    const items = (): string => text('.menu-body > .roomy p');
    expect(items()).toBe('');
    for (const isChoir of [false, true]) {
      button(isChoir ? 'map-choir' : 'map-keeper').click();
      expect(items()).toContain(isChoir ? 'You also get jerrycans, weld foam, charges, and tuning forks, and' : 'You also get jerrycans, weld foam, and charges, and');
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

  it('is there after a win, and leads back to the summary', () => {
    meet();
    win();
    play(6.5);
    while (!menuTitle()?.startsWith('You beat')) document.querySelector<HTMLButtonElement>('#screen button.primary')!.click();
    const [won, before] = [text(), stored()];
    expect(getComputedStyle(button('practice')).color).toBe(getComputedStyle(button('title')).color);
    button('practice').click();
    expect([menuTitle(), chosenMap()]).toEqual(['Practice', 'keeper']);
    button('start').click();
    play(0.1);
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
    expect(button('rig').textContent).toBe('Your rigAs in your last fight');
    button('start').click();
    expect(currentGame().upgrades).toEqual(TIERS);
    expect(currentGame().perks).toMatchObject({ fuel: 1, armor: 0 });
    lose();
    button('rig').click();
    button('all-5').click();
    button('done').click();
    expect(button('rig').textContent).toBe('Your rigAll of tier 5');
    expect(text()).toContain('Every part of your rig has tier 5. You also get jerrycans, weld foam, and charges, and your permanent upgrades count.');
    button('start').click();
    expect(new Set(Object.values(currentGame().upgrades))).toEqual(new Set([4]));
    expect(currentGame().perks).toMatchObject({ fuel: 1, armor: 0 });
    expect(currentGame().items.outpost).toBe(0);
    // Another try is with the same rig.
    lose();
    expect(button('rig').textContent).toBe('Your rigAll of tier 5');
    expect(button('start').textContent).toBe('Try again');
    button('rig').click();
    button('as-last').click();
    button('done').click();
    // It is another fight now.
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
    expect(metBosses(localStorage)[0]?.rig?.parts.drill).toBe(TIERS.drill);
    g.rig.y = CEILING - 3;
    play(0.1);
    g.rig.y = CEILING + 3;
    play(0.1);
    expect(metBosses(localStorage)[0]?.rig?.parts.drill).toBe(5);
  });

  it('comes from a fight that was only left, and practice itself is no meeting', () => {
    meet();
    tap('Escape');
    button('title').click();
    const before = stored();
    button('practice').click();
    button('rig').click();
    button('all-5').click();
    button('augment-saw').click();
    button('done').click();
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

  it('shows the achievements of a run that is over again when the driver comes back', () => {
    meet();
    lose('scuttle');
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
