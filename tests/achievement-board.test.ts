// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { WORLD } from '../src/config';
import { ACHIEVEMENT_IDS, ACHIEVEMENTS, type AchievementId } from '../src/data/achievements';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { ITEM_IDS } from '../src/data/items';
import { cashIn, loadProfile, type Unlock } from '../src/sim/profile';
import { saveGame, takeSave } from '../src/sim/save';
import { idOf } from '../src/sim/jobs';
import { createGame, wreck, type Game } from '../src/sim/state';
import { finishJob, gearJob, hurtKeeper, putInCell, setJobs, surveyJob } from './helpers';
import { begin, button, currentGame, down, fitWindow, menuTitle, newGame, place, play, reload, tap, up } from './page';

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

/** The three ways to look at an achievement. A tap ends in a click. */
const LOOKS = [
  ['the mouse', hover],
  ['the keyboard', (id: AchievementId) => { badge(id).focus(); }],
  ['a tap', (id: AchievementId) => { badge(id).click(); }],
] as const;

describe('an achievement', () => {
  it.each(LOOKS)('shows its name and how to get it before and after, for %s', (_, look) => {
    const unlocked: readonly AchievementId[] = ['beat', 'thinChoir', 'lost'];
    setProfile(Object.fromEntries(unlocked.map((id) => [id, { at: NOON, run: null }])));
    openBoard();
    expect(detail()).not.toContain('Not unlocked yet');
    for (const id of ACHIEVEMENT_IDS) {
      look(id);
      const last = unlocked.includes(id) ? 'From your earlier digging, added on May 3, 2026' : 'Not unlocked yet';
      expect([...find('.badge-detail').children].map((part) => part.textContent), id).toEqual([ACHIEVEMENTS[id].name, ACHIEVEMENTS[id].how, last]);
      expect(badge(id).classList.contains('shown')).toBe(true);
    }
  });

  it('is dark while it is locked, and a screen reader says its name and whether it is unlocked', () => {
    setProfile({ quiet: { at: NOON, run: null } });
    openBoard();
    for (const id of ACHIEVEMENT_IDS) {
      expect(badge(id).classList.contains('locked'), id).toBe(id !== 'quiet');
      expect(badge(id).getAttribute('aria-label')).toBe(`${ACHIEVEMENTS[id].name}, ${id === 'quiet' ? 'unlocked' : 'not unlocked yet'}`);
    }
    expect(find('.badge-detail').getAttribute('role')).toBe('status');
  });

  /** For each window, how much room the browser leaves for a line of the text, without the padding. */
  it.each([[1280, 720, 593], [481, 800, 394], [844, 390, 176], [390, 844, 303], [320, 568, 233]])('fits into the box for its text without scrolling, at %i x %i', (width, height, room) => {
    setProfile(Object.fromEntries(ACHIEVEMENT_IDS.map((id) => [id, { at: new Date(2026, 8, 23, 12).getTime(), run: null }])));
    openBoard();
    fitWindow(width, height);
    const px = (element: Element, property: string): number => Number.parseFloat(getComputedStyle(element).getPropertyValue(property));
    /** In a browser, an average letter in a long text is at most 0.48 of the font size wide. */
    const linesOf = (text: string, size: number): number => {
      let [count, line] = [1, ''];
      for (const word of text.split(' ')) {
        const longer = `${line} ${word}`.trim();
        if (longer.length * size * 0.48 > room) { count++; line = word; } else line = longer;
      }
      return count;
    };
    const box = find('.badge-detail');
    for (const id of ACHIEVEMENT_IDS) {
      hover(id);
      const tall = [...box.children].map((part) =>
        linesOf(part.textContent ?? '', px(part, 'font-size')) * px(part, 'line-height') + px(part, 'margin-bottom'));
      // A box scrolls by whole pixels.
      expect(Math.round(tall.reduce((a, b) => a + b, px(box, 'padding-top') + px(box, 'padding-bottom'))), id).toBeLessThanOrEqual(px(box, 'height'));
    }
    // Where the text stands above the icons, an icon that comes into view must stop below it.
    const isBeside = getComputedStyle(find('.board')).display === 'grid';
    const line = px(find('.menu-body'), 'padding-top') + 23 + px(find('.board-side .balance'), 'margin-bottom') + px(find('.board-side'), 'padding-bottom');
    if (!isBeside) expect(px(badge('lost'), 'scroll-margin-top')).toBeGreaterThanOrEqual(line + px(box, 'height'));
  });

  it('has an icon of its own without any text in it', () => {
    openBoard();
    const icons = ACHIEVEMENT_IDS.map((id) => badge(id).innerHTML);
    expect(new Set(icons).size).toBe(ACHIEVEMENT_IDS.length);
    for (const icon of icons) expect(icon).not.toMatch(/<text|<title|<desc|NaN|undefined/);
  });
});

describe('the board', () => {
  it('counts what is unlocked, and says when that was', () => {
    setProfile({ payday: { at: NOON, run: { number: 3, seconds: 4_000 } }, sale: { at: NOON, run: null } });
    openBoard();
    expect(find('.balance').textContent).toBe(`2 of ${ACHIEVEMENT_IDS.length}. Practice does not count.`);
    expect(ACHIEVEMENT_IDS).toHaveLength(46);
    hover('payday');
    expect(detail()).toBe(`${ACHIEVEMENTS.payday.name}${ACHIEVEMENTS.payday.how}Run 3, 1 h 6 min in, on May 3, 2026`);
    hover('sale');
    expect(detail()).toBe(`${ACHIEVEMENTS.sale.name}${ACHIEVEMENTS.sale.how}From your earlier digging, added on May 3, 2026`);
  });

  it('follows the arrow keys', () => {
    setProfile({ depth500: { at: NOON, run: null } });
    openBoard();
    place('close', 540, 0, 60);
    ACHIEVEMENT_IDS.forEach((_, i) => place(`badge-${i}`, (i % 9) * 60, 200 + Math.floor(i / 9) * 50, 54));
    badge('depth100').focus();
    tap('ArrowRight');
    expect(document.activeElement).toBe(badge('depth500'));
    expect(detail()).toContain('Reach 500 m.');
    tap('ArrowDown');
    expect(document.activeElement).toBe(badge('choir'));
    expect(detail()).toBe(`${ACHIEVEMENTS.choir.name}${ACHIEVEMENTS.choir.how}Not unlocked yet`);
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
    expect(button('achievements').textContent).toBe(`Achievements1 of ${ACHIEVEMENT_IDS.length}`);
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

  it('waits for the small joypad once the joypad has stepped back, and no longer for the place where that was', () => {
    find('#banner').getBoundingClientRect = () => new DOMRect(10, 100, 300, 50);
    find('.stick').getBoundingClientRect = () => new DOMRect(10, 100, 156, 156);
    document.body.classList.add('joypad-away');
    game.stats.tilesDug = 1_000;
    play(1);
    expect(banner()).toContain('Moving the moon');
    find('.corner').getBoundingClientRect = () => new DOMRect(10, 100, 46, 46);
    play(1);
    expect(banner()).toBeNull();
    document.body.classList.remove('joypad-away');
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

  it('comes for the pay you collect at the job board, once the board closes', () => {
    const [job] = game.jobs;
    if (!job) throw new Error('no job');
    finishJob(game, job);
    enter('jobs');
    expect(loadProfile(localStorage).achievements.job).toBeUndefined();
    button(`job-${idOf(job)}`).click();
    expect(game.stats.jobsDone).toBe(1);
    expect(loadProfile(localStorage).achievements.job).toBeDefined();
    play(0.5);
    expect(banner()).toBeNull();
    tap('Escape');
    play(0.1);
    expect(banner()).toBe('AchievementOdd job');
  });

  it('comes for the pay of an equipment job too, and the pause menu lists the jobs after the button for the board', () => {
    setJobs(game, gearJob('drill', { ready: true }), surveyJob([[4, 30], [30, 30]]), ...game.jobs.filter((job) => job.kind === 'gallery'));
    enter('jobs');
    button('job-drill').click();
    expect(loadProfile(localStorage).achievements.job).toBeDefined();
    tap('Escape');
    play(0.1);
    expect(banner()).toBe('AchievementOdd job');
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    const parts = [...document.querySelectorAll('#screen .menu-body > *')];
    expect(parts.indexOf(button('achievements'))).toBeGreaterThan(0);
    expect(parts.indexOf(button('scuttle'))).toBeGreaterThan(parts.indexOf(button('achievements')));
    expect(parts.indexOf(find('.goals'))).toBe(parts.length - 1);
    button('achievements').click();
    hover('job');
    expect(detail()).toContain(ACHIEVEMENTS.job.how);
    button('close').click();
    expect(menuTitle()).toBe('Paused');
    expect(document.querySelector('.goals')).not.toBeNull();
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

  /** Everything that the banner says while time passes. */
  function watchBanner(seconds: number): Set<string> {
    const seen = new Set<string>();
    for (let t = 0; t < seconds; t += 0.5) { play(0.5); seen.add(banner() ?? ''); }
    seen.delete('');
    return seen;
  }

  it('leaves the line of the run before behind, but keeps what unlocked', () => {
    Object.assign(game.stats, { tilesDug: 1_000, jobsDone: 20, oreSold: 5 });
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

  it('waits for the pause menu that opens in the middle of a trip, and nothing comes twice', () => {
    putInCell(game, 17, 30);
    game.stats.tilesDug = 1_000;
    saveGame(localStorage, game); // From before the game had achievements.
    reload('kill');
    button('continue').click();
    expect(menuTitle()).toBe('Paused');
    play(3);
    expect(banner()).toBeNull();
    tap('Escape');
    expect(watchBanner(10)).toEqual(new Set(['1 achievement from your earlier digging', 'AchievementStill in one piece']));
    reload();
    button('continue').click();
    tap('Escape');
    expect(watchBanner(10)).toEqual(new Set());
    expect(ring).toHaveBeenCalledOnce();
  });

  it('comes for a run that was open in another tab before this one went on with it', () => {
    tap('Escape');
    button('title').click();
    const other = createGame(5);
    other.stats.tilesDug = 1_000; // The other tab has a version from before achievements.
    takeSave(localStorage, 'another tab');
    saveGame(localStorage, other);
    button('continue').click();
    expect(watchBanner(5)).toEqual(new Set(['1 achievement from your earlier digging']));
    currentGame().deepestRow = 20;
    expect(watchBanner(5)).toEqual(new Set(['AchievementStill in one piece']));
  });

  it('does not come for a run that goes on in another tab, not even when the rig is lost here', () => {
    takeSave(localStorage, 'another tab');
    game.echoes = 4;
    game.deepestRow = 100;
    wreck(game, 'fall');
    play(3);
    expect(menuTitle()).toBe('Open in another tab');
    expect(ring).not.toHaveBeenCalled();
    expect(loadProfile(localStorage).achievements).toEqual({});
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

describe('a win with a thin shield', () => {
  it.each([[2, ['thinKeeper']], [0, ['thinKeeper', 'curtain']], [3, []]] as const)('brings what it is worth with tier %i, counted from 0', (cooling, thin) => {
    Object.assign(game.rig, { x: 5.5, y: WORLD.soilRows + 3, vy: 0, grounded: false, mercy: 1e6 });
    game.upgrades.cooling = cooling;
    play(0.1);
    hurtKeeper(game, 1e6);
    play(0.1);
    const { achievements } = loadProfile(localStorage);
    expect(achievements.beat).toBeDefined();
    expect(ACHIEVEMENT_IDS.filter((id) => achievements[id] && ACHIEVEMENTS[id].goal.kind === 'thinShield')).toEqual(thin);
  });
});

describe('the end of a run', () => {
  const giveUp = (): string[] => {
    wreck(game, 'scuttle');
    play(3);
    expect(menuTitle()).toBe('Run over');
    return [...document.querySelectorAll('.notices > div')].map((notice) => notice.textContent?.replace('Achievement', '') ?? '');
  };

  it('unlocks before the run ends, because an ended run unlocks nothing', () => {
    game.echoes = 4;
    wreck(game, 'scuttle');
    play(1 / 60);
    const { runsEnded, achievements } = loadProfile(localStorage);
    expect(runsEnded).toBe(1);
    expect(Object.keys(achievements).sort()).toEqual(['echo', 'lost', 'runEnded']);
    expect(achievements.lost?.run?.number).toBe(1);
  });

  it('opens a menu with everything that the banner had no time for, and only there', () => {
    game.stats.tilesDug = 1_000;
    play(5);
    expect(banner()).toBeNull();
    game.echoes = 4;
    game.deepestRow = 20;
    expect(giveUp()).toEqual(['Still in one piece', 'What was that?', 'Same moon, new rig', 'Company property']);
    expect(document.querySelectorAll('.notices svg')).toHaveLength(4);
    window.dispatchEvent(new Event('resize')); // Draws the menu again.
    expect(document.querySelectorAll('.notices > div')).toHaveLength(4);
    ring.mockClear();
    button('perks').click();
    newGame('start');
    game = currentGame();
    play(1);
    expect(banner()).toBeNull();
    expect(ring).not.toHaveBeenCalled();
    game.echoes = 1;
    expect(giveUp()).toEqual([]);
    expect(document.querySelector('.notices')).toBeNull();
  });

  it('has a menu that opens at the reason on a small phone, because the list comes after the buttons', () => {
    game.echoes = 4;
    expect(giveUp()).toHaveLength(3);
    const parts = [...find('.menu-body').children];
    // The browser scrolls to the button with the focus. Only these two are above it, and they fit on the screen with it.
    expect(document.activeElement).toBe(button('perks'));
    expect(parts.slice(0, parts.indexOf(button('perks'))).map((part) => part.tagName)).toEqual(['P', 'DL']);
    expect(parts.at(-1)?.className).toBe('notices');
  });

  it('unlocks only one when the run had no echoes', () => {
    expect(giveUp()).toEqual(['Company property']);
  });
});

it('a lost rig leaves what it unlocks to the banner, because the run goes on', () => {
  wreck(game, 'fall');
  play(1 / 60);
  expect(loadProfile(localStorage).achievements.lost?.run?.number).toBe(1);
  game.events.length = 0;
  play(3);
  expect(menuTitle()).toBe('Rig lost');
  expect(document.querySelector('.notices')).toBeNull();
  button('continue').click();
  play(0.1);
  expect(banner()).toBe('AchievementCompany property');
});

it('a lost rig with echoes does not count as the end of a run, and scuttling the same run does', () => {
  const hasEnded = (): boolean => loadProfile(localStorage).achievements.runEnded !== undefined;
  game.echoes = 4;
  play(0.1);
  wreck(game, 'fall');
  play(3);
  expect([menuTitle(), hasEnded()]).toEqual(['Rig lost', false]);
  button('continue').click();
  play(1.1);
  expect(hasEnded()).toBe(false);
  currentGame().echoes = 4;
  wreck(currentGame(), 'scuttle');
  play(3);
  expect([menuTitle(), hasEnded()]).toEqual(['Run over', true]);
});

describe('a page that closes', () => {
  it('right after a slingshot, before the next frame, still knows about it', () => {
    game.items.slingshot = 1;
    putInCell(game, 17, 30);
    play(0.1);
    tap(`Digit${ITEM_IDS.indexOf('slingshot') + 1}`);
    expect(game.items.slingshot).toBe(0);
    tap('Escape');
    reload('kill');
    button('continue').click();
    tap('Escape');
    game = currentGame();
    expect(game.rig.grounded).toBe(false);
    for (let i = 0; i < 400 && !game.rig.grounded; i++) {
      if (game.rig.vy > 4) down('ArrowUp'); else up('ArrowUp');
      play(1 / 60);
    }
    up('ArrowUp');
    expect(loadProfile(localStorage).achievements.landing).toBeDefined();
  });
});

it('has its place in the pause menu after the two buttons that a phone held sideways shows first', () => {
  tap('Escape');
  const keys = [...document.querySelectorAll<HTMLElement>('#screen .menu-body button')].map((b) => b.dataset['key']);
  expect(keys.slice(0, 3)).toEqual(['resume', 'title', 'achievements']);
});
