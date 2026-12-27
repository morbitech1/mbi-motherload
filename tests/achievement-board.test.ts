// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { WORLD } from '../src/config';
import { ACHIEVEMENT_IDS, ACHIEVEMENTS, type AchievementId } from '../src/data/achievements';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { cashIn, loadProfile, type Unlock } from '../src/sim/profile';
import { saveGame } from '../src/sim/save';
import { createGame, wreck, type Game } from '../src/sim/state';
import { begin, button, currentGame, menuTitle, place, play, tap } from './page';

let game: Game;
const ring = vi.spyOn(Sound.prototype, 'unlock');
const NOON = new Date(2026, 4, 3, 12).getTime();
const find = (selector: string): HTMLElement => {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
};
const detail = (): string => find('.badge-detail').textContent ?? '';
const badge = (id: AchievementId): HTMLButtonElement => button(`badge-${ACHIEVEMENT_IDS.indexOf(id)}`);
const hover = (id: AchievementId): void => { badge(id).dispatchEvent(new Event('pointerenter')); };
/** What the banner says, or null while the player cannot see it. */
function banner(): string | null {
  const { display, visibility } = getComputedStyle(find('#banner'));
  return display === 'none' || visibility === 'hidden' ? null : find('#banner').textContent;
}

function setProfile(achievements: Partial<Record<AchievementId, Unlock>>): void {
  localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 0, perks: {}, runsEnded: 0, endedSeeds: [], achievements }));
}

function openBoard(): void {
  tap('Escape');
  button('achievements').click();
  expect(menuTitle()).toBe('Achievements');
}

function enter(id: BuildingId): void {
  const building = BUILDINGS.find((b) => b.id === id);
  if (!building) throw new Error(`no building ${id}`);
  game.rig.x = building.x + building.width / 2;
  play(0.2);
  tap('KeyE');
}

beforeEach(() => {
  localStorage.clear();
  begin(createGame(99)); // Another run, so that the banners of the last test are gone.
  game = begin(createGame(1));
  play(0.1);
  ring.mockClear();
});
afterEach(() => { document.querySelectorAll('#radio, #banner, #toast, #hud *').forEach((el) => { Reflect.deleteProperty(el, 'getBoundingClientRect'); }); });

describe('a locked achievement', () => {
  /** Every word that would give one away. */
  const spoilers = (id: AchievementId): string[] => [ACHIEVEMENTS[id].name, ACHIEVEMENTS[id].how, `"${id}"`];

  it('gives nothing away in the page, whatever you do with its icon', () => {
    openBoard();
    expect(document.querySelectorAll('.badge.locked')).toHaveLength(ACHIEVEMENT_IDS.length);
    for (const id of ACHIEVEMENT_IDS) {
      for (const look of [() => hover(id), () => badge(id).focus(), () => badge(id).click()]) {
        look();
        expect(detail()).toBe('Not unlocked yet');
      }
      expect(badge(id).getAttribute('aria-label')).toBe('Not unlocked yet');
      expect(badge(id).title).toBe('');
      expect(badge(id).textContent).toBe('');
      const page = document.documentElement.outerHTML.toLowerCase();
      for (const word of spoilers(id)) expect(page).not.toContain(word.toLowerCase());
    }
  });

  it('stays a secret while its neighbors are unlocked', () => {
    setProfile({ beat: { at: NOON, run: null } });
    openBoard();
    hover('beat');
    expect(document.querySelectorAll('.badge.locked')).toHaveLength(ACHIEVEMENT_IDS.length - 1);
    const page = document.documentElement.outerHTML;
    for (const id of ACHIEVEMENT_IDS.filter((other) => other !== 'beat')) {
      for (const word of spoilers(id)) expect(page).not.toContain(word);
    }
  });

  it('has an icon of its own without any text in it', () => {
    openBoard();
    const icons = ACHIEVEMENT_IDS.map((id) => badge(id).innerHTML);
    expect(new Set(icons).size).toBe(ACHIEVEMENT_IDS.length);
    for (const icon of icons) expect(icon).not.toMatch(/<text|<title|<desc|NaN|undefined/);
  });
});

describe('the board', () => {
  it('shows the name, how you got it, and when, for the mouse', () => {
    setProfile({ payday: { at: NOON, run: { number: 3, seconds: 4_000 } }, sale: { at: NOON, run: null } });
    openBoard();
    expect(find('.menu-body').textContent).toContain('2 of 27');
    hover('payday');
    expect(detail()).toBe(`${ACHIEVEMENTS.payday.name}${ACHIEVEMENTS.payday.how}Run 3, 1 h 6 min in, on May 3, 2026`);
    hover('sale');
    expect(detail()).toBe(`${ACHIEVEMENTS.sale.name}${ACHIEVEMENTS.sale.how}From your earlier digging, added on May 3, 2026`);
    expect(badge('sale').getAttribute('aria-label')).toBe(ACHIEVEMENTS.sale.name);
  });

  it('follows the arrow keys', () => {
    setProfile({ depth500: { at: NOON, run: null } });
    openBoard();
    place('close', 540, 0, 60);
    ACHIEVEMENT_IDS.forEach((_, i) => place(`badge-${i}`, (i % 9) * 60, 200 + Math.floor(i / 9) * 50, 54));
    badge('depth100').focus();
    tap('ArrowRight');
    expect(document.activeElement).toBe(badge('depth500'));
    expect(detail()).toContain('You reached 500 m.');
    tap('ArrowDown');
    expect(document.activeElement).toBe(button('badge-10'));
    expect(detail()).toBe('Not unlocked yet');
  });

  it('does not draw the menu again or move the focus when the mouse moves over it', () => {
    openBoard();
    const [menu, side] = [find('.menu'), find('.badge-detail')];
    const focused = document.activeElement;
    for (const id of ACHIEVEMENT_IDS) hover(id);
    expect(find('.menu')).toBe(menu);
    expect(find('.badge-detail')).toBe(side);
    expect(document.activeElement).toBe(focused);
    expect(document.querySelectorAll('.shown')).toHaveLength(1);
  });

  it.each([
    ['the pause menu', 'Paused', () => tap('Escape')],
    ['the title', 'Gravelheart', () => { tap('Escape'); button('title').click(); }],
    ['the bunkhouse', 'Bunkhouse', () => enter('bunk')],
  ])('opens from %s and goes back there', (_, title, open) => {
    setProfile({ sale: { at: NOON, run: null } });
    open();
    expect(menuTitle()).toBe(title);
    expect(button('achievements').textContent).toBe('Achievements1 of 27');
    for (const close of [() => tap('Escape'), () => button('close').click()]) {
      button('achievements').click();
      expect(menuTitle()).toBe('Achievements');
      close();
      expect(menuTitle()).toBe(title);
    }
  });
});

describe('the banner', () => {
  it('names what has just unlocked, with one sound, and goes away', () => {
    game.deepestRow = 20;
    play(0.1);
    expect(banner()).toBe('AchievementStill in one piece');
    expect(document.querySelector('#banner svg')).not.toBeNull();
    play(3);
    expect(banner()).not.toBeNull();
    expect(ring).toHaveBeenCalledOnce();
    play(3);
    expect(banner()).toBeNull();
    expect(loadProfile(localStorage).achievements.depth100?.run?.number).toBe(1);
  });

  it('takes several one after the other', () => {
    Object.assign(game.stats, { tilesDug: 1_000, jobsDone: 1 });
    play(0.1);
    expect(banner()).toContain('Moving the moon');
    play(4.7);
    expect(banner()).toContain('Odd job');
    expect(ring).toHaveBeenCalledTimes(2);
    play(5);
    expect(banner()).toBeNull();
  });

  it('waits while the radio needs the same place, and until it is really done', () => {
    find('#banner').getBoundingClientRect = () => new DOMRect(10, 100, 300, 50);
    let radio = new DOMRect(10, 100, 300, 150);
    find('#radio').getBoundingClientRect = () => radio;
    game.stats.tilesDug = 1_000;
    play(8);
    expect(banner()).toBeNull();
    expect(ring).not.toHaveBeenCalled();
    radio = new DOMRect();
    play(0.1);
    radio = new DOMRect(10, 100, 300, 150);
    play(0.1);
    expect(ring, 'the gap between two messages is too short').not.toHaveBeenCalled();
    radio = new DOMRect(10, 160, 300, 150);
    play(1);
    expect(banner()).toContain('Moving the moon');
    play(3);
    expect(banner()).not.toBeNull();
    radio = new DOMRect(10, 100, 300, 150);
    play(1);
    expect(banner(), 'a new message comes first').toBeNull();
  });

  it.each(['#toast', '#hud .stick', '#hud .stick-label', '#hud .hotbar', '#hud .prompt'])('waits while %s needs the same place', (selector) => {
    const other = find(selector);
    find('#banner').getBoundingClientRect = () => new DOMRect(10, 100, 300, 50);
    other.getBoundingClientRect = () => new DOMRect(10, 100, 50, 50);
    game.stats.tilesDug = 1_000;
    play(1);
    expect(banner()).toBeNull();
    Reflect.deleteProperty(other, 'getBoundingClientRect');
    play(1);
    expect(banner()).toContain('Moving the moon');
  });

  it('gives way in the same frame in which the Keeper wakes up', () => {
    // On an upright phone, the health bar pushes the banner down to where the radio is.
    find('#banner').getBoundingClientRect = () => new DOMRect(10, find('.boss').hidden ? 106 : 150, 300, 33);
    find('#radio').getBoundingClientRect = () => (find('#radio').hidden ? new DOMRect() : new DOMRect(10, 150, 300, 90));
    game.stats.tilesDug = 1_000;
    Object.assign(game.rig, { mercy: 1e6 });
    play(2);
    expect(banner()).toContain('Moving the moon');
    Object.assign(game.rig, { x: 5.5, y: WORLD.soilRows + 3, vy: 0, grounded: false });
    while (find('.boss').hidden) play(1 / 60);
    expect(find('#radio').hidden).toBe(false);
    expect(banner()).toBeNull();
  });

  it('never takes a click', () => {
    expect(getComputedStyle(find('#banner')).pointerEvents).toBe('none');
  });

  it('waits until a menu closes, but the unlock is kept at once', () => {
    game.cargo[0] = 3;
    enter('assay');
    button('sell').click();
    expect(loadProfile(localStorage).achievements.sale).toBeDefined();
    play(6);
    expect(banner()).toBeNull();
    button('close').click();
    play(0.1);
    expect(banner()).toContain('Open for business');
  });

  it('makes room for a menu that opens, and comes back for the rest of its time', () => {
    game.stats.tilesDug = 1_000;
    play(2);
    expect(banner()).toContain('Moving the moon');
    tap('Escape');
    play(10);
    expect(banner()).toBeNull();
    button('close').click();
    play(1);
    expect(banner()).toContain('Moving the moon');
    play(3);
    expect(banner()).toBeNull();
    expect(ring).toHaveBeenCalledOnce();
  });

  it('says once and quietly how many an old save has proved', () => {
    const old = createGame(7);
    old.deepestRow = 400;
    old.stats.oreSold = 9;
    game = begin(old);
    play(0.1);
    expect(banner()).toBe('6 achievements from your earlier digging');
    play(6);
    expect(banner()).toBeNull();
    expect(ring).not.toHaveBeenCalled();
    begin(old);
    play(0.1);
    expect(banner()).toBeNull();
  });

  it('counts a single one correctly', () => {
    const old = createGame(7);
    old.stats.oreSold = 9;
    begin(old);
    play(0.1);
    expect(banner()).toBe('1 achievement from your earlier digging');
  });

  /** Ends the run with some echoes and starts the next one. */
  function endRun(): void {
    game.echoes = 4;
    saveGame(localStorage, game);
    wreck(game, 'fall');
    play(3);
    button('end').click();
    button('end').click();
    button('start').click();
    game = currentGame();
  }

  /** Everything that the banner says while time passes. */
  function watchBanner(seconds: number): Set<string> {
    const seen = new Set<string>();
    for (let t = 0; t < seconds; t += 0.5) { play(0.5); seen.add(banner() ?? ''); }
    seen.delete('');
    return seen;
  }

  it('comes with the next run for the first one you end, and never again', () => {
    endRun();
    expect(loadProfile(localStorage).achievements.runEnded?.run?.number).toBe(1);
    expect(watchBanner(20)).toEqual(new Set(['AchievementSame moon, new rig']));
    endRun();
    expect(loadProfile(localStorage).runsEnded).toBe(2);
    expect(watchBanner(20)).toEqual(new Set());
  });

  it('leaves the line of the run before behind, but keeps what unlocked', () => {
    Object.assign(game.stats, { tilesDug: 1_000, jobsDone: 10, oreSold: 5 });
    play(1);
    expect(banner()).toContain('Open for business');
    game = begin(createGame(2));
    expect(watchBanner(20)).toEqual(new Set());
    const { sale, tiles, job, tenJobs } = loadProfile(localStorage).achievements;
    expect([sale, tiles, job, tenJobs]).not.toContain(undefined);
    game.deepestRow = 20;
    play(0.1);
    expect(banner(), 'a new one does not wait for the old one').toContain('Still in one piece');
  });

  it('goes on where it was when the player quits and continues the same run', () => {
    Object.assign(game.stats, { tilesDug: 1_000, oreSold: 5 });
    saveGame(localStorage, game);
    play(1);
    expect(banner()).toContain('Open for business');
    tap('Escape');
    button('title').click();
    button('continue').click();
    expect(watchBanner(20)).toEqual(new Set(['AchievementOpen for business', 'AchievementMoving the moon']));
    expect(ring).toHaveBeenCalledTimes(2);
  });

  it('still tells what unlocked just before the rig was lost when the player loads the last save', () => {
    saveGame(localStorage, game);
    game.deepestRow = 100;
    play(1);
    wreck(game, 'fuel');
    play(3);
    button('load').click();
    const names = ['Still in one piece', 'Old signals', 'Company property'];
    expect(watchBanner(20)).toEqual(new Set(names.map((name) => `Achievement${name}`)));
    expect(ring).toHaveBeenCalledTimes(3);
  });

  it('does not come for a run that ended in another tab', () => {
    game.echoes = 4;
    play(0.1);
    cashIn(localStorage, game);
    play(10);
    const before = localStorage.getItem('gravelheart.profile');
    ring.mockClear();
    game.deepestRow = 100;
    play(1);
    expect(banner()).toBeNull();
    expect(ring).not.toHaveBeenCalled();
    expect(localStorage.getItem('gravelheart.profile')).toBe(before);
  });
});
