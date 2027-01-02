// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CELL } from '../src/sim/tiles';
import { layFoundations, setCell } from '../src/sim/world';
import type { Game } from '../src/sim/state';
import { plainGame, putInCell, withAugment } from './helpers';
import { begin, button, currentGame, down, play, reload, tap, up } from './page';

/** The rig gets a moment to move off before the first look at the fuel. */
const FIRST_LOOK = 1.1;

let game: Game;
const toast = (): string => document.querySelector('#toast:not([hidden])')?.textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  begin(plainGame());
  play(2.1); // A message from the last test can still be on the screen.
  game = plainGame();
  game.radioLog.push('start', 'd20', 'd45', 'd60');
});

/** A rig at the bottom of a shaft that is 60 rows deep, with less fuel than the way home needs. */
function stranded(): void {
  for (let y = 0; y < 60; y++) setCell(game.world, 10, y, CELL.empty);
  putInCell(game, 10, 60);
  game.rig.fuel = 5;
}

describe('the warning to turn back', () => {
  /** Digs straight down until the warning comes, thinks for some seconds, and flies home with a full bay. */
  function firstTrip(ore: number): void {
    game.rig.x = 17.5;
    game.cargo[ore] = 8;
    begin(game);
    down('ArrowDown');
    for (let i = 0; i < 60 * 60 && !toast().includes('Turn back'); i++) play(1 / 60);
    play(3);
    up('ArrowDown');
    down('ArrowUp');
    for (let i = 0; i < 60 * 60 && game.rig.y > -0.4 && game.status.kind === 'active'; i++) play(1 / 60);
    up('ArrowUp');
  }

  it.each([0, 1, 2])('comes early enough to get a new rig home with a full bay of ore %i', (ore) => {
    firstTrip(ore);
    expect(game.status.kind).toBe('active');
    expect(game.deepestRow).toBeGreaterThan(20);
    expect(game.rig.y).toBeLessThan(0);
  });

  it('shows once while the rig stands still', () => {
    stranded();
    begin(game);
    play(FIRST_LOOK);
    expect(toast()).toContain('Turn back now');
    play(2.1);
    expect(toast()).toBe('');
    play(5);
    expect(toast()).toBe('');
  });

  it.each(['ArrowDown', 'ArrowRight'])('stays on the screen while the player digs on (%s)', (key) => {
    stranded();
    begin(game);
    down(key);
    play(FIRST_LOOK);
    for (let i = 0; i < 40; i++) {
      play(0.2);
      expect(toast(), `after ${i / 5} s`).toContain('Turn back now');
    }
    up(key);
  });

  it('leaves a player alone who is on the way home', () => {
    stranded();
    game.rig.fuel = 8;
    begin(game);
    down('ArrowUp');
    play(1);
    game.rig.fuel = 4;
    for (let i = 0; i < 20; i++) {
      play(0.2);
      expect(toast()).toBe('');
    }
    expect(game.rig.y).toBeGreaterThan(20);
    up('ArrowUp');
    const ledge = Math.floor(game.rig.y) - 1;
    setCell(game.world, 10, ledge + 1, CELL.soil);
    putInCell(game, 10, ledge);
    play(1);
    expect(toast(), 'during a rest on the way').toBe('');
    down('ArrowDown');
    play(1);
    up('ArrowDown');
    expect(toast(), 'until the rig goes down again').toContain('Turn back now');
  });

  it.each([
    ['names the Rocket when it counts on a launch through the ground', 0, 'Turn back now with the Rocket'],
    ['says so when the fuel is only enough for an outpost', 45, 'Turn back to your outpost now'],
  ])('%s', (_, outpostRow, text) => {
    stranded();
    withAugment(game, 'rocket', 6);
    if (outpostRow > 0) game.outposts.push({ x: 10, row: outpostRow });
    game.rig.fuel = 1.5;
    begin(game);
    play(FIRST_LOOK);
    expect(toast()).toContain(text);
  });

  it('says to fly up when the ground to launch from is too far below', () => {
    withAugment(game, 'rocket', 6);
    for (let y = 0; y < 300; y++) setCell(game.world, 10, y, CELL.empty);
    putInCell(game, 10, 60);
    game.rig.fuel = 3;
    begin(game);
    play(FIRST_LOOK);
    expect(toast()).toContain('Fly up now');
  });

  it('says not to stop the Rocket when the fuel is only enough if it flies on', () => {
    withAugment(game, 'rocket', 6);
    Object.assign(game, { tremorIn: 1e9 });
    putInCell(game, 10, 200);
    game.upgrades.tank = 5;
    game.rig.fuel = 7.5;
    begin(game);
    play(FIRST_LOOK);
    expect(toast()).toContain('Turn back now with the Rocket');
    tap('ArrowUp', 2);
    for (let i = 0; i < 20 && !toast().includes('Do not stop'); i++) play(0.1);
    expect(toast()).toContain('Do not stop the Rocket now');
    expect(game.rig.y).toBeGreaterThan(0);
  });

  it('comes again in the next run', () => {
    stranded();
    begin(game);
    play(4);
    expect(toast()).toBe('');
    begin(game);
    play(FIRST_LOOK);
    expect(toast()).toContain('Turn back now');
  });

  it('does not come again when the player goes on with the way home after a break', () => {
    stranded();
    begin(game);
    down('ArrowUp');
    play(2);
    up('ArrowUp');
    reload();
    button('continue').click();
    game = currentGame();
    expect(game.rig.y).toBeGreaterThan(40);
    play(2.1); // A message from before the break can still be on the screen.
    tap('Escape');
    play(0.4); // Nobody has a key down at once.
    down('ArrowUp');
    for (let i = 0; i < 20; i++) {
      play(0.2);
      expect(toast()).toBe('');
    }
    up('ArrowUp');
    expect(game.rig.y).toBeGreaterThan(15);
  });

  it('does not come at an outpost that the rig can reach, but does when the ground is in between', () => {
    stranded();
    setCell(game.world, 12, 60, CELL.empty);
    game.outposts.push({ x: 12, row: 60 });
    begin(game);
    play(FIRST_LOOK);
    expect(toast()).toContain('Turn back now');
    setCell(game.world, 11, 60, CELL.empty);
    play(2.5);
    begin(game);
    play(1);
    expect(toast()).toBe('');
  });
});

describe('a dig that the tank cannot finish near town', () => {
  const REFUSED = 'Not enough fuel to dig. Fill up first.';

  /** Plays on, and counts how often the message appears. */
  function timesShown(seconds: number): number {
    let shown = 0;
    let before = toast();
    for (let t = 0; t < seconds; t += 1 / 60) {
      play(1 / 60);
      const now = toast();
      if (now === REFUSED && before !== REFUSED) shown += 1;
      before = now;
    }
    return shown;
  }

  beforeEach(() => {
    layFoundations(game.world);
    for (let y = 0; y < 2; y++) setCell(game.world, 15, y, CELL.empty);
    game.rig.fuel = 0.2;
    begin(game);
  });

  it('says why once while the key is down, and again after a new try', () => {
    down('ArrowLeft');
    expect(timesShown(10)).toBe(1);
    up('ArrowLeft');
    expect(timesShown(1)).toBe(0);
    down('ArrowLeft');
    expect(timesShown(3)).toBe(1);
    up('ArrowLeft');
    expect(game.status).toEqual({ kind: 'active' });
    expect(game.stats.tilesDug).toBe(0);
  });

  it('keeps the message on the screen when the player lets go at once', () => {
    down('ArrowLeft');
    for (let i = 0; i < 180 && toast() !== REFUSED; i++) play(1 / 60);
    up('ArrowLeft');
    for (let i = 0; i < 36; i++) {
      play(0.05);
      expect(toast()).toBe(REFUSED);
    }
  });

  it('does not hold back the first warning of the next run', () => {
    down('ArrowLeft');
    for (let i = 0; i < 180 && toast() !== REFUSED; i++) play(1 / 60);
    up('ArrowLeft');
    expect(toast()).toBe(REFUSED);
    game = plainGame();
    stranded();
    begin(game);
    play(FIRST_LOOK);
    expect(toast()).toContain('Turn back now');
  });

  it('does not save the run at every step while the key is down', () => {
    down('ArrowLeft');
    for (let i = 0; i < 180 && toast() !== REFUSED; i++) play(1 / 60);
    const write = vi.spyOn(Storage.prototype, 'setItem');
    play(5);
    expect(write.mock.calls.length).toBeLessThanOrEqual(6);
    write.mockRestore();
    up('ArrowLeft');
  });
});

it('says what an empty tank means when the fuel gets low in town', () => {
  game.rig.fuel = 2.9;
  begin(game);
  play(FIRST_LOOK);
  expect(toast()).toBe('Fuel is low. With an empty tank below ground, you lose the rig.');
  play(3);
  expect(toast()).toBe('');
});

it('tells how to land after the first fall that hurts', () => {
  for (let y = 0; y < 20; y++) setCell(game.world, 17, y, CELL.empty);
  Object.assign(game.rig, { x: 17.5, y: 1, grounded: false });
  begin(game);
  play(3);
  expect(game.rig.hull).toBeLessThan(20);
  expect(game.rig.hull, 'the first one never ends the run').toBeGreaterThan(20 / 2);
  expect(toast()).toContain('Fly up to brake');
});
