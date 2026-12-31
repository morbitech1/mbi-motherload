// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BOSS_KINDS, BOSS_NAMES, bossStrength, KINDS_BEFORE_MAPS, strengthOf, type BossKind } from '../src/data/bosses';
import { MAPS } from '../src/data/maps';
import { bossStory } from '../src/data/stories';
import { STRATA } from '../src/data/strata';
import { cashIn, loadProfile, newRun } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame } from '../src/sim/state';
import { putInCell } from './helpers';
import { begin, bringOne, button, css, currentGame, fitWindow, menuTitle, play, reload, tap } from './page';

const PROFILE = 'gravelheart.profile';
const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#screen .map-card')];
/** The lines on a card, without the invisible ones that only keep the room. */
const words = (card: HTMLElement | undefined): string[] => [...card?.querySelectorAll('.map-text > *') ?? []].map((line) => (line.classList.contains('roomy') ? line.firstElementChild : line)?.textContent ?? '');
const stored = (): object => ({ ...localStorage });

/** Opens the title for a driver with this profile, and with a run in the save if there is one. */
function openTitle(profile: object | null, seed?: number): void {
  localStorage.clear();
  if (profile) localStorage.setItem(PROFILE, JSON.stringify(profile));
  if (seed !== undefined) saveGame(localStorage, createGame(seed));
  reload('kill');
}

const selected = (): string | undefined => {
  const marked = [...document.querySelectorAll<HTMLElement>('#screen .primary')];
  expect(marked).toEqual([document.activeElement]);
  return marked[0]?.dataset['key'];
};

/** Presses the card of this map, and Enter on the augment that comes along, if the page asks for one. */
const choose = (map: BossKind): void => { button(`map-${map}`).click(); bringOne(); };

beforeEach(() => { openTitle(null); });

describe('the choice of a map', () => {
  it('comes with every new game, and Enter starts the first map for a new driver', () => {
    button('new').click();
    expect(menuTitle()).toBe('Choose a map');
    expect(selected()).toBe('map-keeper');
    tap('Enter');
    expect(menuTitle()).toBeNull();
    expect(currentGame()).toMatchObject({ bossNumber: 0, boss: { kind: 'keeper' }, status: { kind: 'active' } });
  });

  it('shows the locked maps too, says how to open each one, and keeps the names of their bosses to itself', () => {
    button('new').click();
    expect(cards().map(words)).toEqual([
      ['Old Claim', MAPS.keeper.line, 'The Keeper waits here. Not beaten yet.', 'A win opens Dead weight.', 'A win pays 500 echoes.'],
      ['Bell Frost', 'Locked', 'Beat the Keeper in the Old Claim.'],
      ['Hush Moor', 'Locked', 'Beat the boss of Bell Frost.'],
      ['The Narrows', 'Locked', 'Beat the boss of Hush Moor.'],
      ['Mirror Flats', 'Locked', 'Beat the boss of the Narrows.'],
    ]);
    expect(cards().map((card) => card.matches('button'))).toEqual([true, false, false, false, false]);
    for (const kind of ['choir', 'listener', 'vise', 'understudy'] as const) expect(document.querySelector('#screen')?.textContent).not.toContain(BOSS_NAMES[kind]);
    for (const card of cards()) card.click();
    expect(currentGame().boss.kind).toBe('keeper');
  });

  it('opens a map once the boss of the one before has fallen, and selects the first boss that has not', () => {
    openTitle({ bossesBeaten: 1 });
    button('new').click();
    expect(selected()).toBe('map-choir');
    expect(cards().map(words)).toEqual([
      ['Old Claim', MAPS.keeper.line, 'The Keeper waits here. Beaten once.', 'A win pays 500 echoes.'],
      ['Bell Frost', MAPS.choir.line, 'The Choir waits here. Not beaten yet.', 'Lends you Dead weight.', 'A win opens Perfect pitch.', 'A win pays 750 echoes.'],
      ['Hush Moor', 'Locked', 'Beat the Choir in Bell Frost.'],
      ['The Narrows', 'Locked', 'Beat the boss of Hush Moor.'],
      ['Mirror Flats', 'Locked', 'Beat the boss of the Narrows.'],
    ]);
  });

  it.each([0, 1, 2, 3, 4, 5])('shows all five maps in the order of their bosses, and with the first %i bosses beaten, the map after those is open too', (wins) => {
    openTitle({ bosses: Object.fromEntries(BOSS_KINDS.slice(0, wins).map((kind) => [kind, { wins: 1, strengths: 1 }])) });
    button('new').click();
    expect(cards().map((card) => words(card)[0])).toEqual(BOSS_KINDS.map((kind) => MAPS[kind].name));
    expect(cards()).toHaveLength(5);
    const open = Math.min(wins + 1, 5);
    expect(cards().map((card) => card.matches('button'))).toEqual(BOSS_KINDS.map((_, i) => i < open));
    expect(cards().map((card) => words(card)[1] === 'Locked')).toEqual(BOSS_KINDS.map((_, i) => i >= open));
  });

  it('has a column for every map on a wide screen, so that none lies in a row of its own', () => {
    // The page of the tests has no size, so this reads the styles.
    const wide = /@media \(min-width: 1240px\) \{[\s\S]*?\.map-list \{ grid-template-columns: repeat\((\d+),/.exec(css);
    expect(Number(wide?.[1])).toBe(BOSS_KINDS.length);
  });

  it('counts the wins for each boss', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 7, 4: 4 } });
    button('new').click();
    expect(cards().map((card) => words(card)[2])).toEqual(['The Keeper waits here. Beaten 3 times.', 'The Choir waits here. Beaten twice.', 'The Listener waits here. Beaten twice.', 'The Vise waits here. Beaten once.', 'The Understudy waits here. Not beaten yet.']);
    expect(cards().slice(2).map((card) => words(card).at(-1))).toEqual(['A win pays 1,000 echoes.', 'A win pays 1,250 echoes.', 'A win pays 1,500 echoes.']);
  });

  it.each(BOSS_KINDS)('starts the run on the map that you press, and selects it the next time, with the %s', (kind) => {
    openTitle({ bossesBeaten: 2, bossWins: { 5: 5 } });
    button('new').click();
    choose(kind);
    expect(currentGame().boss.kind).toBe(kind);
    play(0.1);
    expect(document.querySelector('#hud')?.textContent).toContain(MAPS[kind].name);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { boss: { kind } } });
    localStorage.removeItem('gravelheart.save');
    reload('kill');
    button('new').click();
    expect(selected()).toBe(`map-${kind}`);
  });

  it('costs nothing to look at', () => {
    openTitle({ bossesBeaten: 1 }, 31);
    const before = stored();
    button('new').click();
    expect(stored()).toEqual(before);
    tap('Escape');
    expect(menuTitle()).toBe('Gravelheart');
    button('new').click();
    choose('keeper');
    expect(menuTitle()).toBe('Replace your save?');
    expect(stored()).toEqual(before);
  });

  it('asks about a run that waits after the choice, with a way back to it', () => {
    openTitle({ bossesBeaten: 1 }, 31);
    // Escape goes back to the augment first.
    for (const back of [() => { tap('Escape', 2); }, () => { button('maps').click(); }]) {
      button('new').click();
      choose('keeper');
      expect(menuTitle()).toBe('Replace your save?');
      expect(document.activeElement).toBe(button('keep'));
      back();
      expect(menuTitle()).toBe('Choose a map');
      expect(selected()).toBe('map-keeper');
      tap('Escape');
    }
    button('new').click();
    choose('keeper');
    expect(button('replace').textContent).toBe('Start over in the Old Claim with Saw');
    button('replace').click();
    expect(currentGame().boss.kind).toBe('keeper');
    expect(currentGame().seed).not.toBe(31);
    expect(loadProfile(localStorage).lastMap).toBe('keeper');
  });

  it('asks only once after a save that nobody can read', () => {
    openTitle({ bossesBeaten: 1 });
    localStorage.setItem('gravelheart.save', '{"version":2}');
    reload('kill');
    button('continue').click();
    expect(menuTitle()).toBe('Save not readable');
    button('new').click();
    choose('choir');
    expect(menuTitle()).toBeNull();
    expect(currentGame().boss.kind).toBe('choir');
  });

  it('selects the first map if the profile names one that this version does not have', () => {
    openTitle({ lastMap: 'later', bossesBeaten: 0 });
    button('new').click();
    expect(selected()).toBe('map-keeper');
    openTitle({ lastMap: 'later', bossWins: { 5: 5 } });
    button('new').click();
    expect(selected()).toBe('map-understudy');
  });
});

describe('the strength of a boss', () => {
  /** The bosses from when they came in turn. */
  const BEFORE = BOSS_KINDS.slice(0, KINDS_BEFORE_MAPS);
  const row = (map: BossKind): HTMLButtonElement[] => [1, 2, 3, 4].map((strength) => button(`${map}-${strength}`));
  const card = (map: BossKind): string => button(`map-${map}`).parentElement?.textContent ?? '';
  const chosen = (map: BossKind): string | undefined => row(map).find((it) => it.classList.contains('chosen'))?.textContent;
  const record = (wins: number, strengths: number): object => ({ wins, strengths });

  it('is no choice before the first win over that boss', () => {
    openTitle({ bossesBeaten: 1 });
    button('new').click();
    expect([...document.querySelectorAll('.strengths')].map((it) => it.parentElement)).toEqual([button('map-keeper').parentElement]);
    choose('choir');
    expect(currentGame()).toMatchObject({ bossPay: 750, boss: { kind: 'choir' } });
  });

  it.each([[1, 2], [2, 3], [3, 4], [4, 4]])('opens one after the other: with %i beaten, %i can be chosen', (strengths, open) => {
    openTitle({ bosses: { keeper: record(9, strengths) } });
    button('new').click();
    expect(row('keeper').map((it) => !it.disabled)).toEqual([1, 2, 3, 4].map((strength) => strength <= open));
    if (open < 4) expect(card('keeper')).toContain(`Beat strength ${open} to open ${open + 1}.`);
    else expect(card('keeper')).not.toContain('to open');
  });

  it('has buttons that a finger hits, away from the card that starts a run', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 5 } });
    button('new').click();
    const heightOf = (): string => getComputedStyle(button('keeper-2')).minHeight;
    expect(heightOf()).toBe('36px');
    document.body.classList.add('touch');
    expect(heightOf()).toBe('44px');
    document.body.classList.remove('touch');
    for (const [width, height] of [[1280, 720], [844, 390], [390, 844], [320, 568], [1024, 768]] as const) {
      fitWindow(width, height);
      const row = document.querySelector('.map .strengths');
      expect(row && Number.parseFloat(getComputedStyle(row).paddingTop), `${width}x${height}`).toBeGreaterThanOrEqual(16);
    }
  });

  it('comes from old wins one boss after the other', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 4 } });
    button('new').click();
    expect(BEFORE.map((map) => row(map).filter((it) => !it.disabled).length)).toEqual([3, 2, 2]);
    expect(BEFORE.map(chosen)).toEqual(['1', '1', '1']);
    // There is no choice for the Vise, which has not fallen yet.
    expect(document.querySelector('[data-key="vise-1"]')).toBeNull();
  });

  it('is chosen on the card, which says what changes and what a win pays, and starts nothing', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 9 } });
    button('new').click();
    const before = stored();
    for (const [strength, says, pays] of [[2, '25% more health, attacks 7% faster', '625'], [4, '75% more health, attacks 21% faster', '875'], [3, '50% more health, attacks 14% faster', '750'], [1, 'the usual health and speed', '500']] as const) {
      button(`keeper-${strength}`).focus();
      button(`keeper-${strength}`).click();
      expect(menuTitle()).toBe('Choose a map');
      const [shown, ...others] = document.querySelectorAll('.map.selected .strengths p');
      expect(shown?.textContent).toBe(`Strength ${strength}: ${says}.`);
      // They keep the place that a longer text needs, so nothing moves on a phone.
      expect(others.map((it) => [it.textContent?.slice(0, 11), getComputedStyle(it).visibility])).toEqual([1, 2, 3, 4].map((i) => [`Strength ${i}:`, 'hidden']));
      const [pay, ...otherPays] = document.querySelectorAll('.map.selected .price > *');
      expect(pay?.textContent).toBe(`A win pays ${pays} echoes.`);
      expect(otherPays.map((it) => [it.textContent, getComputedStyle(it).visibility])).toEqual(['500', '625', '750', '875'].map((other) => [`A win pays ${other} echoes.`, 'hidden']));
      expect(chosen('keeper')).toBe(String(strength));
      expect(document.activeElement).toBe(button(`keeper-${strength}`));
      expect(button('map-keeper').classList).toContain('primary');
    }
    expect(BEFORE.map(chosen)).toEqual(['1', '1', '1']);
    expect(stored()).toEqual(before);
  });

  it('goes with the run, and is chosen again on this map the next time, but not on another', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 9, 5: 5 } });
    button('new').click();
    button('choir-3').click();
    choose('choir');
    expect(currentGame()).toMatchObject({ beatenBefore: 5, bossPay: 1_125, boss: { kind: 'choir' } });
    expect(bossStrength(currentGame().bossNumber, currentGame().bossKinds).health).toBe(1.5);
    reload('kill');
    button('continue').click();
    expect(currentGame()).toMatchObject({ beatenBefore: 5, bossPay: 1_125, boss: { kind: 'choir' } });
    expect(strengthOf(currentGame().bossNumber, currentGame().bossKinds)).toBe(2);
    reload('kill');
    button('new').click();
    expect(selected()).toBe('map-choir');
    expect(BOSS_KINDS.map(chosen)).toEqual(['1', '3', '1', '1', '1']);
  });

  it('never goes up by itself', () => {
    openTitle({ bosses: { keeper: record(1, 1) }, lastMap: 'keeper' });
    for (let win = 0; win < 3; win++) {
      button('new').click();
      expect(chosen('keeper')).toBe('1');
      choose('keeper');
      const g = currentGame();
      expect(strengthOf(g.bossNumber, g.bossKinds)).toBe(0);
      g.boss.mode = 'fallen';
      cashIn(localStorage, g);
      reload('kill');
    }
    expect(loadProfile(localStorage).bosses.keeper).toEqual({ wins: 4, strengths: 1 });
  });

  it('stays as it was on the way back from the question about a run that waits', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 9 } }, 31);
    button('new').click();
    button('listener-2').click();
    choose('listener');
    expect(menuTitle()).toBe('Replace your save?');
    button('maps').click();
    expect([selected(), chosen('listener')]).toEqual(['map-listener', '2']);
    choose('listener');
    button('replace').click();
    expect(currentGame()).toMatchObject({ bossPay: 1_250, boss: { kind: 'listener' } });
  });

  it('is one that is open, also if the profile remembers another', () => {
    for (const [last, expected] of [[3, '2'], ['x', '1'], [-1, '1'], [null, '1'], [1, '2']] as const) {
      openTitle({ bosses: { keeper: record(2, 1) }, lastStrengths: { keeper: last } });
      button('new').click();
      expect(chosen('keeper'), String(last)).toBe(expected);
    }
  });

  it('of a boss that only a newer version has is not forgotten', () => {
    openTitle({ bossesBeaten: 1, lastStrengths: { later: 2 } });
    button('new').click();
    button('keeper-2').click();
    choose('keeper');
    expect(JSON.parse(localStorage.getItem(PROFILE) ?? '')).toMatchObject({ lastStrengths: { keeper: 1, choir: 0, later: 2 } });
  });
});

describe('the title', () => {
  it('has the map of the run that waits behind it, and leaves that run alone', () => {
    for (const map of BOSS_KINDS) {
      localStorage.clear();
      const run = newRun(7, loadProfile(localStorage), map, 0);
      Object.assign(run, { cash: 321, playTime: 60 });
      saveGame(localStorage, run);
      const before = localStorage.getItem('gravelheart.save');
      reload('kill');
      expect(menuTitle()).toBe('Gravelheart');
      expect(currentGame(), map).toMatchObject({ boss: { kind: map }, playTime: 0 });
      expect(currentGame().rig.y).toBeLessThan(0);
      play(0.1);
      expect(localStorage.getItem('gravelheart.save')).toBe(before);
      button('continue').click();
      expect(currentGame(), map).toMatchObject({ seed: 7, cash: 321, boss: { kind: map } });
    }
  });

  it('still has a run behind it that the player has just left', () => {
    const run = begin(newRun(7, loadProfile(localStorage), 'vise', 0));
    tap('Escape');
    button('title').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(currentGame()).toBe(run);
  });

  it('opens with a save that nobody can read too', () => {
    openTitle(null);
    localStorage.setItem('gravelheart.save', '{');
    reload('kill');
    expect(menuTitle()).toBe('Gravelheart');
    button('continue').click();
    expect(menuTitle()).toBe('Save not readable');
  });
});

describe('the end of a run that was won', () => {
  const body = (): string => document.querySelector('.menu-body')?.textContent ?? '';

  /** Wins a run on this map and reads up to the summary. Returns the pages of the story. */
  function win(profile: object, map: BossKind, strength = 1): string[] {
    openTitle(profile);
    button('new').click();
    if (strength > 1) button(`${map}-${strength}`).click();
    choose(map);
    const g = currentGame();
    g.boss.mode = 'fallen';
    g.status = { kind: 'won' };
    cashIn(localStorage, g);
    reload('kill');
    button('story').click();
    const pages: string[] = [];
    for (let page = 0; document.querySelector(`[data-key="next${page}"]`); page++) {
      pages.push(document.querySelector('.menu-body p')?.textContent ?? '');
      button(`next${page}`).click();
    }
    return pages;
  }

  it.each([['keeper', 'choir', 'Bell Frost', 0], ['choir', 'listener', 'Hush Moor', 1], ['listener', 'vise', 'the Narrows', 2], ['vise', 'understudy', 'Mirror Flats', 3]] as const)('shows the map that the first win over the %s opened, and one press leads to it', (map, next, name, before) => {
    expect(win({ bossWins: { 4: before } }, map)).toEqual(bossStory(before));
    expect(menuTitle()).toBe(`You beat the ${BOSS_NAMES[map]}`);
    expect(body()).toContain(`You opened ${name}`);
    expect(cards().map((card) => words(card)[0])).toEqual([MAPS[next].name]);
    button(`map-${next}`).click();
    expect(menuTitle()).toBe('Choose a map');
    expect(selected()).toBe(`map-${next}`);
    choose(next);
    expect(currentGame().boss.kind).toBe(next);
  });

  it('starts at the top, and the first key only shows the main button if that is out of view', () => {
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    win({}, 'keeper');
    const main = button('perks');
    expect(focus.mock.instances.at(-1)).toBe(main);
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    focus.mockRestore();
    const view = document.querySelector<HTMLElement>('.menu-body');
    if (!view) throw new Error('no menu is open');
    view.getBoundingClientRect = () => new DOMRect(0, 50, 300, 300);
    const at = (element: HTMLElement, top: number): void => { element.getBoundingClientRect = () => new DOMRect(0, top - view.scrollTop, 300, 40); };
    at(button('map-choir'), 400);
    at(main, 600);
    at(button('new'), 650);
    for (const [key, from, to] of [['Enter', 0, 296], ['Space', 0, 296], ['ArrowDown', 0, 296], ['ArrowUp', 700, 544]] as const) {
      view.scrollTop = from;
      tap(key);
      expect([menuTitle(), document.activeElement === main, view.scrollTop], key).toEqual(['You beat the Keeper', true, to]);
    }
    // A key that leads away from the main button goes to the next one there, as in any menu.
    view.scrollTop = 0;
    tap('ArrowUp');
    expect(document.activeElement).toBe(button('map-choir'));
    main.focus();
    view.scrollTop = 296;
    tap('ArrowDown');
    expect(document.activeElement).toBe(button('new'));
    tap('ArrowUp');
    tap('Enter');
    expect(menuTitle()).toBe('Permanent upgrades');
  });

  it('shows no map after the last one, and after a win over a boss that had fallen before', () => {
    for (const [profile, map] of [[{ bossWins: { 5: 4 } }, 'understudy'], [{ bossesBeaten: 1 }, 'keeper'], [{ bossesBeaten: 2, bossWins: { 3: 3 } }, 'choir']] as const) {
      win(profile, map);
      expect(menuTitle()).toBe(`You beat the ${BOSS_NAMES[map]}`);
      // The first win over the Understudy opens an augment, and there is no map behind it.
      expect([...body().matchAll(/You opened (.+?)\. /g)].map(([, what]) => what)).toEqual(map === 'understudy' ? ['Ghost'] : []);
      expect(cards()).toEqual([]);
    }
  });

  it('tells the later story after another win over the same boss, and opens no augment again, or one of another boss', () => {
    const wins = { bosses: { keeper: { wins: 1, strengths: 1 } } };
    for (const strength of [1, 2]) {
      const pages = win(wins, 'keeper', strength);
      expect(pages).toEqual(bossStory(BOSS_KINDS.length));
      expect(pages).not.toEqual(bossStory(0));
      expect(body()).not.toContain('You opened');
    }
    expect(win(wins, 'choir')).toEqual(bossStory(1));
    expect(body()).toContain('You opened Perfect pitch.');
  });

  it('says which strength was beaten and paid, and which one it opened, but never that a boss gets stronger by itself', () => {
    const keeper = (strengths: number): object => ({ bosses: { keeper: { wins: 9, strengths } } });
    for (const [strengths, strength, title, paid, opened] of [
      [0, 1, 'the Keeper', '500', /You can now choose the Keeper at strength 2\. A win over it pays 625 echoes\./],
      [1, 2, 'the Keeper at strength 2', '625', /You can now choose the Keeper at strength 3\. A win over it pays 750 echoes\./],
      [1, 1, 'the Keeper', '500', null],
      [2, 1, 'the Keeper', '500', null],
      [3, 4, 'the Keeper at strength 4', '875', null],
    ] as const) {
      win(strengths === 0 ? {} : keeper(strengths), 'keeper', strength);
      expect(menuTitle()).toBe(`You beat ${title}`);
      expect(document.querySelector('.stats')?.textContent).toContain(`Echoes for ${title}${paid}`);
      if (opened) expect(body()).toMatch(opened);
      else expect(body()).not.toContain('You can now choose');
      expect(body()).not.toMatch(/stronger|comes back|returns/);
    }
  });
});

describe('the table of maps', () => {
  it('has layers for the same rows on each map, with names of their own', () => {
    const kinds: readonly BossKind[] = BOSS_KINDS;
    for (const kind of kinds) expect(MAPS[kind].layers.map(({ fromRow }) => fromRow), kind).toEqual(STRATA.map(({ fromRow }) => fromRow));
    const names = kinds.flatMap((kind) => [MAPS[kind].name, ...MAPS[kind].layers.map(({ name }) => name)]);
    expect(new Set(names).size).toBe(names.length);
  });

  it('names the layer that the rig is in', () => {
    for (const kind of BOSS_KINDS) {
      const g = begin(newRun(3, loadProfile(localStorage), kind, 0));
      putInCell(g, 9, 100);
      play(0.1);
      expect(document.querySelector('.stratum')?.textContent).toBe(MAPS[kind].layers[1]?.name);
    }
  });

  it('names the layers in the list of outposts', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 3 } });
    for (const kind of BOSS_KINDS) {
      const g = begin(newRun(3, loadProfile(localStorage), kind, 0));
      const [, second, third] = MAPS[kind].layers.map(({ name }) => name);
      g.outposts.push({ x: 9, row: 100 }, { x: 4, row: 200 });
      play(0.5);
      tap('KeyE');
      expect(menuTitle()).toBe('Outposts');
      expect([...document.querySelectorAll('#screen button[data-key^="outpost-"] .dim')].map((line) => line.textContent?.split(',')[0])).toEqual([third, second]);
      tap('Escape');
    }
  });

  it('gives a run the map of its boss, also when that boss came back in an older version', () => {
    for (const [number, name] of [[0, 'Old Claim'], [1, 'Bell Frost'], [2, 'Hush Moor'], [3, 'The Narrows'], [4, 'Mirror Flats']] as const) {
      begin(createGame(3, undefined, number));
      play(0.1);
      expect(document.querySelector('#hud')?.textContent, `boss ${number}`).toContain(name);
    }
    begin(createGame(3, undefined, 5, 4));
    play(0.1);
    expect(document.querySelector('#hud')?.textContent).toContain('Bell Frost');
  });
});
