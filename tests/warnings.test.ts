// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import type { Game } from '../src/sim/state';
import { plainGame, putInCell } from './helpers';
import { begin, down, play, up } from './page';

let game: Game;
const toast = (): string => document.querySelector('#toast:not([hidden])')?.textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  game = plainGame();
  game.radioLog.push('start', 'd20', 'd45', 'd60');
});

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

  it('shows once, and not next to an outpost', () => {
    putInCell(game, 10, 60);
    game.rig.fuel = 5;
    begin(game);
    play(0.1);
    expect(toast()).toContain('Turn back now');
    play(3);
    expect(toast()).toBe('');
    game.outposts.push({ x: 12, row: 60 });
    begin(game);
    play(0.1);
    expect(toast()).toBe('');
  });
});

it('says what an empty tank means when the fuel gets low in town', () => {
  game.rig.fuel = 2.9;
  begin(game);
  play(0.1);
  expect(toast()).toBe('Fuel is low. An empty tank ends the run.');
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
