// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { loadProfile } from '../src/sim/profile';
import { loadGame, takeSave } from '../src/sim/save';
import { damageRig, wreck, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, layFoundations } from '../src/sim/world';
import { plainGame } from './helpers';
import { begin, button, currentGame, down, menuTitle, play, playUntil, reload, tap, up } from './page';

/** A column in town without a building or the pad, so that the rig can dig there. */
const OPEN = 2;
const IN_TOWN = { seed: 1, cash: 500, echoes: 2, stats: { tilesDug: 0 }, rig: { x: WORLD.spawnX, y: -RIG.halfHeight }, status: { kind: 'active' } };
const text = (): string => document.querySelector('#screen')?.textContent ?? '';
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;

function saved(): Game {
  const result = loadGame(localStorage);
  if (result.kind !== 'loaded') throw new Error(`save is ${result.kind}`);
  return result.game;
}

/** Digs some tiles down from the town, and finds a lot there. */
function digDown(): Game {
  const game = currentGame();
  Object.assign(game.rig, { x: OPEN + 0.5 });
  down('ArrowDown');
  playUntil(() => game.stats.tilesDug === 3);
  up('ArrowDown');
  Object.assign(game, { cash: 9_000, echoes: 30 });
  play(1.1); // The drill can still finish a tile.
  expect(saved()).toMatchObject({ cash: 9_000, echoes: 30, stats: { tilesDug: game.stats.tilesDug } });
  return game;
}

beforeEach(() => {
  localStorage.clear();
  const game = plainGame();
  layFoundations(game.world);
  Object.assign(game, { cash: 500, echoes: 2 });
  begin(game);
  play(1.1);
});
afterEach(() => { vi.restoreAllMocks(); up('ArrowDown'); });

describe('a lost rig', () => {
  it.each<[string, () => void]>([
    ['the button', () => button('continue').click()],
    ['Esc', () => tap('Escape')],
  ])('is back in town after %s, and the run goes on without that trip', (_, goOn) => {
    const lost = digDown();
    damageRig(lost, 1_000, 'gas');
    play(3);
    expect(menuTitle()).toBe('Rig lost');
    expect(text()).toContain('You are back in town, and the run is as it was when you last left.');
    expect(text()).toContain('Your run waits for you');
    expect(text()).not.toContain('Not saved');
    expect(has('new')).toBe(false);
    goOn();
    expect(menuTitle()).toBeNull();
    const back = currentGame();
    expect(back).not.toBe(lost);
    expect(back).toMatchObject(IN_TOWN);
    for (let row = 0; row < 5; row++) expect(getCell(back.world, OPEN, row)).toBe(CELL.soil);
    expect(back.playTime).toBeGreaterThanOrEqual(lost.playTime);
    digDown();
    expect(currentGame()).toBe(back);
  });

  it('ends no run: no echoes are paid, and the profile counts nothing', () => {
    wreck(digDown(), 'fall');
    play(3);
    button('continue').click();
    play(2);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 0, runsEnded: 0, endedSeeds: [] });
  });

  it('has the town behind its menu, and the wreck until then', () => {
    const lost = digDown();
    wreck(lost, 'fall');
    play(0.5);
    expect([menuTitle(), currentGame()]).toEqual([null, lost]);
    play(3);
    expect(menuTitle()).toBe('Rig lost');
    expect(currentGame()).toMatchObject(IN_TOWN);
  });

  it.each(['close', 'kill'] as const)('is stored in town at once, so to %s the page during the explosion saves nobody', (how) => {
    wreck(digDown(), 'fuel');
    play(1 / 60);
    expect(saved()).toMatchObject(IN_TOWN);
    reload(how);
    button('continue').click();
    expect(menuTitle()).toBeNull();
    expect(currentGame()).toMatchObject(IN_TOWN);
  });

  it('can wait on the title and go on from there', () => {
    wreck(digDown(), 'fall');
    play(3);
    button('title').click();
    expect(menuTitle()).toBe('Gravelheart');
    button('continue').click();
    expect(currentGame()).toMatchObject(IN_TOWN);
  });

  it('after a visit to a building goes back to what the driver had then', () => {
    const { tilesDug } = digDown().stats;
    Object.assign(currentGame().rig, { x: WORLD.spawnX, y: -RIG.halfHeight, vx: 0, vy: 0, grounded: true, action: { kind: 'free' } });
    play(0.2);
    Object.assign(currentGame(), { cash: 7_777 });
    down('ArrowUp');
    play(0.3);
    up('ArrowUp');
    wreck(currentGame(), 'fall');
    play(3);
    button('continue').click();
    expect(currentGame()).toMatchObject({ cash: 7_777, echoes: 30, stats: { tilesDug } });
  });

  it('still goes on if the browser refuses to store it, and is stored as soon as that works', () => {
    const lost = digDown();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    wreck(lost, 'fall');
    play(3);
    expect(text()).toContain('Not saved. The browser refused to store your run.');
    expect(text()).not.toContain('Your run waits for you'); // The one in the browser is from before the loss.
    button('continue').click();
    play(0.5);
    expect(currentGame()).toMatchObject({ cash: 500, status: { kind: 'active' } });
    vi.restoreAllMocks();
    play(1.1);
    expect(saved()).toMatchObject({ cash: 500, echoes: 2, stats: { tilesDug: 0 } });
  });

  it.each<[string, number]>([['before the loss', 0], ['while its menu is open', 1]])('changes nothing of a run that another tab took %s', (_, when) => {
    const lost = digDown();
    if (when === 0) takeSave(localStorage, 'another tab');
    wreck(lost, 'fall');
    play(3);
    if (when === 1) {
      expect(menuTitle()).toBe('Rig lost');
      takeSave(localStorage, 'another tab');
      const before = { ...localStorage };
      button('continue').click();
      expect({ ...localStorage }).toEqual(before);
    } else expect(saved()).toMatchObject({ cash: 9_000, echoes: 30 });
    expect(menuTitle()).toBe('Open in another tab');
  });
});

it('a rig that the driver blows up still ends the run', () => {
  const game = digDown();
  wreck(game, 'scuttle');
  play(3);
  expect(menuTitle()).toBe('Run over');
  expect(has('continue')).toBe(false);
  expect(loadGame(localStorage).kind).toBe('none');
  expect(loadProfile(localStorage)).toMatchObject({ echoes: 30, runsEnded: 1, endedSeeds: [1] });
});
