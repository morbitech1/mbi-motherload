import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CUT } from '../src/config';
import { chargeBoss } from '../src/sim/boss';
import { askCut } from '../src/sim/cut';
import { placeRig } from '../src/sim/rig';
import { maxFuel, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { DT, plainGame, putInCell, run } from './helpers';

vi.mock('../src/sim/boss', { spy: true });

const [COLUMN, ROW] = [15, 200];
let game: Game;

/** What a charge does with each answer of a boss, without the rules of a real one. */
describe('a boss can', () => {
  beforeEach(() => {
    vi.mocked(chargeBoss).mockReset();
    game = plainGame(1, 3);
    putInCell(game, COLUMN, ROW);
    game.rig.fuel = maxFuel(game);
    game.tremorIn = 1e9;
    run(game, 2 * DT);
  });

  it('let the rig through its body, whatever the ground there is', () => {
    setCell(game.world, COLUMN + 2, ROW, CELL.foundation);
    vi.mocked(chargeBoss).mockImplementation((_, x) => (Math.floor(x + 0.4) === COLUMN + 2 ? 'through' : null));
    askCut(game);
    run(game, 0.5);
    expect(Math.floor(game.rig.x)).toBe(COLUMN + CUT.tiles);
    expect([1, 2, 3].map((i) => getCell(game.world, COLUMN + i, ROW))).toEqual([CELL.empty, CELL.foundation, CELL.empty]);
  });

  it('put the rig somewhere else, and that ends the charge there', () => {
    vi.mocked(chargeBoss).mockImplementation((g, x) => {
      if (x < COLUMN + 1.5) return null;
      placeRig(g, 30.5, 10);
      return null;
    });
    askCut(game);
    run(game, 0.2);
    expect(game.rig.action.kind).toBe('free');
    expect(game.rig.x).toBe(30.5);
    expect(getCell(game.world, 31, 10)).toBe(CELL.soil);
  });
});
