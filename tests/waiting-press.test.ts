import { describe, expect, it } from 'vitest';
import { CUT, FLIP, TOWN_RESERVE } from '../src/config';
import { CEILING, FLOOR } from '../src/sim/arena';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { LISTENER } from '../src/sim/listener';
import { placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { forgetPresses, hitRig, isWaiting, KEY_MOVES, maxFuel, maxHull, type Controls, type Game, type GameEvent, type KeyMove } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, DT, listenerOf, plainGame, putInCell, run, until } from './helpers';

const [COLUMN, ROW] = [15, 200];
const ask = (g: Game, move: KeyMove): void => { (move === 'cut' ? askCut : askFlip)(g); };
/** Whether this move has begun in these events. */
const began = (events: readonly GameEvent[], move: KeyMove): boolean => events.some((e) => (move === 'cut' ? e.kind === 'cut' : e.kind === 'turned' && e.by === 'driver'));

/** A rig that has just begun to dig down with the first drill. That takes well over a second here. */
function digging(input: Partial<Controls> = { down: true }): Game {
  const g = plainGame(1, 4);
  Object.assign(g.upgrades, { hull: 5, tank: 5 });
  putInCell(g, COLUMN, ROW);
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  g.tremorIn = 1e9;
  g.deepestRow = ROW;
  until(g, () => g.rig.action.kind === 'digging', input);
  return g;
}
const left = ({ rig: { action } }: Game): number => (action.kind === 'digging' ? action.duration - action.elapsed : 0);

describe.each(KEY_MOVES)('a press for a move during a dig: %s', (move) => {
  it.each([0.05, 0.5, 0.95])('counts when the dig ends, and shows until then: after %f of the dig', (share) => {
    const g = digging();
    const seconds = left(g);
    expect(seconds).toBeGreaterThan(CUT.remember + FLIP.remember);
    until(g, () => left(g) <= seconds * (1 - share));
    expect(isWaiting(g, move)).toBe(false);
    ask(g, move);
    const events: GameEvent[] = [];
    // The keys that the driver holds then are those that count.
    until(g, () => { events.push(...g.events.splice(0)); if (g.rig.action.kind === 'digging') expect([isWaiting(g, move), began(events, move)]).toEqual([true, false]); return g.rig.action.kind !== 'digging'; }, { down: true });
    expect(getCell(g.world, COLUMN, ROW + 1)).toBe(CELL.empty);
    expect(began(run(g, 1.5 * DT, { down: true, left: true }), move)).toBe(true);
    expect(isWaiting(g, move)).toBe(false);
    // One press is one move.
    expect(began(run(g, 1), move)).toBe(false);
  });

  it('is taken back by a second press during the same dig, and given again by a third one', () => {
    for (const presses of [2, 3]) {
      const g = digging();
      const other = move === 'cut' ? 'flip' : 'cut';
      for (let i = 0; i < presses; i++) { ask(g, move); run(g, 0.05); }
      expect([isWaiting(g, move), isWaiting(g, other)]).toEqual([presses === 3, false]);
      until(g, () => g.rig.action.kind !== 'digging', { left: true });
      expect(began(run(g, 1, { left: true }), move)).toBe(presses === 3);
    }
    // The other move still waits.
    const g = digging();
    for (const asked of [...KEY_MOVES, move]) ask(g, asked);
    expect(KEY_MOVES.filter((asked) => isWaiting(g, asked))).toEqual(KEY_MOVES.filter((asked) => asked !== move));
  });

  it('counts for a dig to the side too', () => {
    const g = digging({ left: true });
    ask(g, move);
    until(g, () => g.rig.action.kind !== 'digging', { left: true });
    expect(began(run(g, 1.5 * DT, { left: true }), move)).toBe(true);
  });

  it('is forgotten if the rig is somewhere else', () => {
    const g = digging();
    ask(g, move);
    placeRig(g, COLUMN + 5.5, ROW - 0.5);
    expect(began(run(g, 1), move)).toBe(false);
    // The same goes for one that waits for the last bit of the wait.
    g[move].wait = 0.3;
    ask(g, move);
    placeRig(g, COLUMN + 5.5, ROW - 0.5);
    expect(began(run(g, 1), move)).toBe(false);
  });

  it('is forgotten if the driver opens a menu or closes the page', () => {
    const g = digging();
    ask(g, move);
    const text = serialize(g);
    const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
    if (loaded.kind !== 'loaded') throw new Error('save did not load');
    loaded.game.bossesBeaten = g.bossesBeaten;
    forgetPresses(g);
    for (const game of [g, loaded.game]) {
      expect(isWaiting(game, move)).toBe(false);
      expect(began(run(game, 3), move)).toBe(false);
      expect(getCell(game.world, COLUMN, ROW + 1)).toBe(CELL.empty);
    }
  });

  it('is forgotten if a boss calls off the dig, but not with a hit during it', () => {
    const g = digging();
    ask(g, move);
    expect(hitRig(g, 'keeper', 5, 3, -3)).toBe(true);
    expect(isWaiting(g, move)).toBe(true);
    until(g, () => g.rig.action.kind !== 'digging');
    expect(began(run(g, 1.5 * DT), move)).toBe(true);
    // The throat opens beside the rig, and there is no ground left to drill.
    const h = plainGame(1, bossAt('listener'));
    h.bossesBeaten = 4;
    h.world.cells.fill(CELL.loose, CEILING * h.world.width);
    const l = listenerOf(h);
    for (let x = COLUMN - 1; x <= COLUMN + 4; x++) for (let y = FLOOR - 6; y < FLOOR - 3; y++) setCell(h.world, x, y, CELL.empty);
    putInCell(h, COLUMN + 2, FLOOR - 4);
    Object.assign(h.rig, { hull: 1e3, fuel: 1e3, mercy: 5 });
    l.mode = 'fighting';
    l.act = { kind: 'burst', left: 0.1, spot: { side: 'below', column: COLUMN, floor: FLOOR - 3, top: FLOOR - 3 - LISTENER.rows }, stuck: true, blind: false };
    until(h, () => h.rig.action.kind === 'digging', { down: true }, 0.1);
    ask(h, move);
    until(h, () => l.act.kind === 'gape', {}, 0.2);
    expect([h.rig.action.kind, isWaiting(h, move)]).toEqual(['free', false]);
    expect(began(run(h, 0.5), move)).toBe(false);
  });

  it('says at once that the move is not ready, and does not wait then', () => {
    const g = digging();
    g[move].wait = 3;
    ask(g, move);
    expect(g.events.some((e) => (e.kind === 'cutStopped' || e.kind === 'flipStopped') && e.why === 'Ready in 3 s')).toBe(true);
    expect(isWaiting(g, move)).toBe(false);
  });
});

it('E and Q both count after the same dig, so the rig shoots to the side and falls up after that', () => {
  const g = digging();
  askCut(g);
  askFlip(g);
  until(g, () => g.rig.action.kind !== 'digging');
  run(g, 1, { right: true });
  expect([g.flip.pull, Math.floor(g.rig.x)]).toEqual([-1, COLUMN + CUT.tiles]);
});

it('a turn that has waited says why, if the dig has left too little fuel for it', () => {
  const g = digging();
  askFlip(g);
  // The dig burns almost a liter.
  g.rig.fuel = TOWN_RESERVE.liters + 0.7;
  const events = run(g, left(g) + 0.1);
  expect(events.filter(({ kind }) => kind === 'turned' || kind === 'flipStopped')).toEqual([{ kind: 'flipStopped', why: 'Not enough fuel to turn over' }]);
});

it('a press in the last half second of the wait also counts if the next dig begins before the wait is over', () => {
  for (const move of KEY_MOVES) {
    const g = digging();
    setCell(g.world, COLUMN, ROW + 1, CELL.empty);
    until(g, () => left(g) < 0.1);
    g[move].wait = 0.4;
    ask(g, move);
    g.events.length = 0;
    // With Down held, one dig follows the other.
    const events = run(g, 4, { down: true });
    const at = events.findIndex((event) => began([event], move));
    expect(at, move).toBeGreaterThan(0);
    expect(events.slice(0, at).filter(({ kind }) => kind === 'digStart')).toHaveLength(1);
  }
});
