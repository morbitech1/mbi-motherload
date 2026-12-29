// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { BOSS_KINDS, BOSS_NAMES, type BossKind } from '../src/data/bosses';
import { MAPS } from '../src/data/maps';
import { STRATA } from '../src/data/strata';
import { loadProfile } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame } from '../src/sim/state';
import { begin, button, currentGame, menuTitle, play, reload, tap } from './page';

const PROFILE = 'gravelheart.profile';
const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#screen .map')];
const words = (card: HTMLElement | undefined): string[] => [...card?.querySelectorAll('.map-text > *') ?? []].map((line) => line.textContent ?? '');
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
      ['Old Claim', MAPS.keeper.line, 'The Keeper waits here. Not beaten yet.', 'A win pays 500 echoes.'],
      ['Bell Frost', 'Locked', 'Beat the Keeper in the Old Claim.'],
      ['Hush Moor', 'Locked', 'Beat the boss of Bell Frost.'],
    ]);
    expect(cards().map((card) => card.matches('button'))).toEqual([true, false, false]);
    for (const kind of ['choir', 'listener'] as const) expect(document.querySelector('#screen')?.textContent).not.toContain(BOSS_NAMES[kind]);
    for (const card of cards()) card.click();
    expect(currentGame().boss.kind).toBe('keeper');
  });

  it('opens a map once the boss of the one before has fallen, and selects the first boss that has not', () => {
    openTitle({ bossesBeaten: 1 });
    button('new').click();
    expect(selected()).toBe('map-choir');
    expect(cards().map(words)).toEqual([
      ['Old Claim', MAPS.keeper.line, 'The Keeper waits here. Beaten once.', 'A win pays 500 echoes.'],
      ['Bell Frost', MAPS.choir.line, 'The Choir waits here. Not beaten yet.', 'A win pays 750 echoes.'],
      ['Hush Moor', 'Locked', 'Beat the Choir in Bell Frost.'],
    ]);
  });

  it('counts the wins for each boss', () => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 7 } });
    button('new').click();
    expect(cards().map((card) => words(card)[2])).toEqual(['The Keeper waits here. Beaten 3 times.', 'The Choir waits here. Beaten twice.', 'The Listener waits here. Beaten twice.']);
    expect(words(cards()[2])[3]).toBe('A win pays 1,000 echoes.');
  });

  it.each(BOSS_KINDS)('starts the run on the map that you press, and selects it the next time, with the %s', (kind) => {
    openTitle({ bossesBeaten: 2, bossWins: { 3: 3 } });
    button('new').click();
    button(`map-${kind}`).click();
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
    button('map-keeper').click();
    expect(menuTitle()).toBe('Replace your save?');
    expect(stored()).toEqual(before);
  });

  it('asks about a run that waits after the choice, with a way back to it', () => {
    openTitle({ bossesBeaten: 1 }, 31);
    for (const back of [() => { tap('Escape'); }, () => { button('maps').click(); }]) {
      button('new').click();
      button('map-keeper').click();
      expect(menuTitle()).toBe('Replace your save?');
      expect(document.activeElement).toBe(button('keep'));
      back();
      expect(menuTitle()).toBe('Choose a map');
      expect(selected()).toBe('map-keeper');
      tap('Escape');
    }
    button('new').click();
    button('map-keeper').click();
    expect(button('replace').textContent).toBe('Start over in the Old Claim');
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
    button('map-choir').click();
    expect(menuTitle()).toBeNull();
    expect(currentGame().boss.kind).toBe('choir');
  });

  it('selects the first map if the profile names one that this version does not have', () => {
    openTitle({ lastMap: 'later', bossesBeaten: 0 });
    button('new').click();
    expect(selected()).toBe('map-keeper');
    openTitle({ lastMap: 'later', bossWins: { 3: 3 } });
    button('new').click();
    expect(selected()).toBe('map-listener');
  });
});

describe('the table of maps', () => {
  it('has layers for the same rows on each map, with names of their own', () => {
    const kinds: readonly BossKind[] = BOSS_KINDS;
    for (const kind of kinds) expect(MAPS[kind].layers.map(({ fromRow }) => fromRow), kind).toEqual(STRATA.map(({ fromRow }) => fromRow));
    const names = kinds.flatMap((kind) => [MAPS[kind].name, ...MAPS[kind].layers.map(({ name }) => name)]);
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives a run the map of its boss, also when that boss came back in an older version', () => {
    for (const [number, name] of [[0, 'Old Claim'], [1, 'Bell Frost'], [2, 'Hush Moor'], [4, 'Bell Frost']] as const) {
      begin(createGame(3, undefined, number));
      play(0.1);
      expect(document.querySelector('#hud')?.textContent, `boss ${number}`).toContain(name);
    }
  });
});
