import { describe, expect, it } from 'vitest';
import readme from '../README.md?raw';
import { BURN, FLIP, FUSE_FALL, FUSE_SECONDS, RIG, SLAM, TOWN_RESERVE, WORLD } from '../src/config';
import { hasMove, MOVES } from '../src/data/moves';
import { bossKind } from '../src/data/bosses';
import { CEILING, FLOOR } from '../src/sim/arena';
import { askCut } from '../src/sim/cut';
import { askFlip, turnBack, turnRig } from '../src/sim/flip';
import { step, useItem } from '../src/sim/game';
import { buildOutpost, gateAt, outpostProblem } from '../src/sim/outposts';
import { fallDamage, isInGround, placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { lightOf } from '../src/sim/sight';
import { fallen, needsAgain } from '../src/sim/slam';
import { baySize, damageTaken, hitRig, isWaiting, maxFuel, maxHull, NO_INPUT, type Charge, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { stickControls } from '../src/ui/stick';
import { CELL, isDiggable, oreCell, relicCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { DT, plainGame, putInCell, run, until, viseOf } from './helpers';

const [COLUMN, ROW] = [15, 200];
const X = COLUMN + 0.5;
const HH = RIG.halfHeight;

/** A rig that stands in a hole in plain soil, with the move. The next boss is one that has nothing to do with it. */
function ready(drill = 1, bossNumber = 4): Game {
  const g = plainGame(1, bossNumber);
  Object.assign(g.upgrades, { drill, hull: 5, tank: 5 });
  putInCell(g, COLUMN, ROW);
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  g.tremorIn = 1e9;
  g.radioLog.push('d20', 'd45', 'd60', 'd80', 'd100', 'd195', 'd255', 'dark');
  g.deepestRow = ROW;
  run(g, 2 * DT);
  return g;
}

/** Opens the column from this row down to where the rig stands. */
function openUp(g: Game, top: number, bottom = ROW, x = COLUMN): void {
  for (let row = top; row <= bottom; row++) setCell(g.world, x, row, CELL.empty);
}

/** Presses the key and lets one step go by. */
function press(g: Game, input: Partial<Controls> = {}): GameEvent[] {
  askFlip(g);
  const events = g.events.splice(0);
  step(g, { ...NO_INPUT, ...input }, DT);
  return [...events, ...g.events.splice(0)];
}

const reasons = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'flipStopped' ? [e.why] : []));
const turns = (events: readonly GameEvent[]): readonly GameEvent[] => events.filter(({ kind }) => kind === 'turned');
const kinds = (events: readonly GameEvent[]): readonly string[] => events.map(({ kind }) => kind);
const reload = (g: Game, edit: (data: ReturnType<typeof JSON.parse>) => void = () => {}): Game => {
  const data = JSON.parse(serialize(g));
  edit(data);
  const text = JSON.stringify(data);
  const loaded = loadGame({ getItem: () => text, setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error('save did not load');
  loaded.game.bossesBeaten = g.bossesBeaten; // The page takes this from the profile.
  return loaded.game;
};
/** The rows of this column that are open. */
const openIn = (g: Game, from: number, to: number, x = COLUMN): readonly number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i).filter((row) => getCell(g.world, x, row) === CELL.empty);

describe('a turn', () => {
  it('comes from the Vise, for everybody who has beaten it', () => {
    expect(MOVES.flip.from).toBe('vise');
    for (const beaten of [0, 1, 2, 3, 4, 5, 9]) {
      expect(hasMove(beaten, 'flip')).toBe([...Array(beaten).keys()].some((number) => bossKind(number) === 'vise'));
      const g = ready();
      g.bossesBeaten = beaten;
      expect(kinds(press(g)).includes('turned')).toBe(beaten >= 4);
    }
  });

  it('lets the rig fall up for five seconds, and stands it on the ceiling as on a floor', () => {
    const g = ready();
    openUp(g, ROW - 3);
    expect(turns(press(g))).toEqual([{ kind: 'turned', pull: -1, by: 'driver' }]);
    expect([g.rig.grounded, g.flip.pull]).toEqual([false, -1]);
    until(g, () => g.rig.grounded);
    expect(g.rig.y).toBeCloseTo(ROW - 3 + HH, 5);
    const left = g.flip.left;
    expect(left).toBeGreaterThan(FLIP.seconds - 1);
    // It stays there, and drives there.
    const speed = (): number => { run(g, 0.2, { right: true }); return g.rig.vx; };
    for (let x = COLUMN; x < COLUMN + 5; x++) setCell(g.world, x, ROW - 3, CELL.empty);
    expect(speed()).toBeGreaterThan(3);
    expect([g.rig.y, g.rig.grounded]).toEqual([ROW - 3 + HH, true]);
    const events = run(g, left - 0.2 + 2 * DT);
    expect(turns(events)).toEqual([{ kind: 'turned', pull: 1, by: 'clock' }]);
    until(g, () => g.rig.grounded);
    expect(g.flip.pull).toBe(1);
  });

  it('takes twenty seconds until the next one, and says when that is over', () => {
    const g = ready();
    g.rig.fuel = 1e9;
    press(g);
    expect(run(g, FLIP.seconds + 0.1).filter(({ kind }) => kind === 'turned')).toHaveLength(1);
    expect(g.flip.wait).toBeCloseTo(FLIP.wait - 0.1, 1);
    expect(reasons(press(g))).toEqual(['Ready in 20 s']);
    expect(g.flip.pull).toBe(1);
    const events = run(g, FLIP.wait - 1);
    expect(events.some(({ kind }) => kind === 'flipReady')).toBe(false);
    expect(run(g, 1.1).filter(({ kind }) => kind === 'flipReady')).toHaveLength(1);
    expect(turns(press(g))).toHaveLength(1);
  });

  it('ends early with a second press, and the wait is the same', () => {
    const g = ready();
    press(g);
    run(g, 1);
    expect(turns(press(g))).toEqual([{ kind: 'turned', pull: 1, by: 'driver' }]);
    expect([g.flip.pull, g.flip.wait]).toEqual([1, FLIP.wait]);
  });

  it('warns once, one second before the rig falls back, but not if the driver ends it before that', () => {
    const g = ready();
    openUp(g, ROW - 3);
    press(g);
    expect(kinds(run(g, FLIP.seconds - FLIP.warn - 0.1))).not.toContain('turnEnds');
    const warned = run(g, 0.2);
    expect(kinds(warned).filter((kind) => kind === 'turnEnds')).toHaveLength(1);
    expect(g.flip.left).toBeCloseTo(FLIP.warn - 0.1, 1);
    expect(kinds(run(g, 3))).not.toContain('turnEnds');
    const early = ready();
    openUp(early, ROW - 3);
    press(early);
    run(early, 1);
    expect(kinds([...press(early), ...run(early, 6)])).not.toContain('turnEnds');
  });

  it('begins right after a wait or a charge that is over within half a second', () => {
    for (const [wait, comes] of [[0.45, true], [0.55, false]] as const) {
      const g = ready();
      g.flip.wait = wait;
      expect(reasons(press(g))).toHaveLength(comes ? 0 : 1);
      expect(turns(run(g, 0.7))).toHaveLength(comes ? 1 : 0);
    }
    const g = ready();
    askCut(g);
    step(g, { ...NO_INPUT, right: true }, DT);
    expect(g.rig.action.kind).toBe('charging');
    press(g, { right: true });
    expect([g.rig.action.kind, g.flip.pull]).toEqual(['charging', 1]);
    until(g, () => g.flip.pull < 0, {}, 0.5);
    expect(g.rig.x).toBe(X + 4);
  });

  it('ends after a dig that is on when the driver asks for that, however long it takes', () => {
    const g = ready(0);
    openUp(g, ROW - 3);
    press(g);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    press(g);
    expect(until(g, () => g.rig.action.kind === 'free')).toBeGreaterThan(1);
    step(g, NO_INPUT, DT);
    expect(turns(g.events)).toContainEqual({ kind: 'turned', pull: 1, by: 'driver' });
    expect(openIn(g, ROW - 5, ROW - 4)).toEqual([ROW - 4]);
  });

  it('does not begin anew with a press that was to end it, if the time or a boss does that first', () => {
    // The time is over during the dig.
    const g = ready(0);
    press(g);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    g.flip.left = 0.1;
    run(g, 0.2);
    press(g);
    expect(turns(run(g, 4))).toEqual([{ kind: 'turned', pull: 1, by: 'clock' }]);
    // A turn of a boss costs no wait, so a press that still counts could begin one.
    const h = ready();
    turnRig(h, -1);
    askFlip(h);
    turnRig(h, 1);
    h.events.length = 0;
    expect(turns(run(h, 1))).toEqual([]);
    expect(h.flip.pull).toBe(1);
  });

  it('does nothing at the surface, and says why', () => {
    const g = ready();
    for (const y of [-HH, -5]) {
      placeRig(g, WORLD.spawnX, y);
      expect(reasons(press(g))).toEqual([expect.stringMatching(/sky/)]);
      expect([g.flip.pull, g.flip.wait, g.flip.asked]).toEqual([1, 0, 0]);
    }
  });

  it('ends at the surface, so softly that the drop alone does not hurt', () => {
    const g = ready();
    openUp(g, 0, 12, 5);
    placeRig(g, 5.5, 12);
    press(g);
    until(g, () => g.rig.y <= 0);
    expect(g.rig.vy).toBeLessThan(-FLIP.outSpeed);
    const events = run(g, 0.05, { right: true });
    expect(turns(events)).toEqual([{ kind: 'turned', pull: 1, by: 'clock' }]);
    events.push(...run(g, 3, { right: true }));
    expect(g.rig.grounded && g.rig.y < 0).toBe(true);
    expect([kinds(events).includes('hurt'), kinds(events).includes('landed')]).toEqual([false, true]);
    expect(g.flip.wait).toBeGreaterThan(FLIP.wait - 4);
  });

  it('also ends when something puts the rig somewhere else', () => {
    for (const id of ['slingshot', 'recall'] as const) {
      const g = ready();
      g.items[id] = 1;
      press(g);
      expect(useItem(g, id)).toBe(true);
      expect(g.flip.pull).toBe(1);
      expect(g.flip.wait).toBe(FLIP.wait);
    }
  });

  it('burns twice what flying burns, and never the last fuel', () => {
    const burned = (setUp: (g: Game) => void, input: Partial<Controls> = {}): number => {
      const g = ready();
      setUp(g);
      const before = g.rig.fuel;
      run(g, 1, input);
      return before - g.rig.fuel;
    };
    const rest = burned(() => {});
    const turned = burned((g) => { press(g); });
    expect(turned - rest).toBeCloseTo(2 * BURN.thrust, 1);
    // Whatever else it does then comes on top.
    expect(burned((g) => { press(g); }, { up: true }) - turned).toBeCloseTo(BURN.thrust, 1);

    const g = ready();
    openUp(g, ROW - 3);
    g.rig.fuel = TOWN_RESERVE.liters + 0.6;
    press(g);
    const seconds = until(g, () => g.flip.pull > 0);
    expect(seconds).toBeLessThan(1.5);
    expect(g.rig.fuel).toBeGreaterThan(TOWN_RESERVE.liters - 0.01);
    g.flip.wait = 0;
    g.rig.fuel = TOWN_RESERVE.liters;
    expect(reasons(press(g))).toEqual([expect.stringMatching(/fuel/)]);
    expect([g.flip.pull, g.status.kind]).toEqual([1, 'active']);
  });
});

describe('a driver who presses twice because nothing happened at once', () => {
  it('is still upside down, and that press does not wait to end the turn later', () => {
    for (const [seconds, ends] of [[0.05, false], [0.2, false], [FLIP.sure - 0.05, false], [FLIP.sure + 0.05, true]] as const) {
      const g = ready();
      openUp(g, ROW - 5);
      press(g);
      run(g, seconds);
      expect([press(g), g.flip.asked > 0], `after ${seconds} s`).toEqual([ends ? [{ kind: 'turned', pull: 1, by: 'driver' }] : [], false]);
      expect(turns(run(g, 2))).toEqual([]);
      expect(g.flip.pull).toBe(ends ? 1 : -1);
    }
  });

  it('is still upside down if a dig ends between the two, or if the next one has begun already', () => {
    for (const gap of [0.1, 0.25, FLIP.sure - 0.05]) for (const before of [0.02, 0.1]) {
      const g = ready(4);
      until(g, () => g.rig.action.kind === 'digging', { down: true });
      until(g, () => g.rig.action.kind === 'digging' && g.rig.action.duration - g.rig.action.elapsed <= before, { down: true });
      askFlip(g);
      run(g, gap, { down: true });
      const { pull, asked } = g.flip;
      askFlip(g);
      expect([pull, asked, g.flip.asked, isWaiting(g, 'flip')], `${gap} s, ${before} s before the end`).toEqual([-1, 0, 0, false]);
      expect(turns(run(g, 2, { down: true }))).toEqual([]);
      expect(g.flip.pull).toBe(-1);
    }
  });

  it('is back on the ground if both presses came during a dig late in the turn', () => {
    const g = ready();
    press(g);
    until(g, () => g.rig.grounded);
    run(g, FLIP.sure);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    askFlip(g);
    run(g, 0.1);
    askFlip(g);
    until(g, () => g.rig.action.kind === 'free');
    expect(g.flip.pull).toBe(-1);
    expect(turns(run(g, 2))).toEqual([{ kind: 'turned', pull: 1, by: 'driver' }]);
  });

  it('can end the turn of a boss at once, because nobody asked for that one', () => {
    const g = ready(4, 3);
    g.bossesBeaten = 4;
    placeRig(g, 20.5, FLOOR - HH);
    run(g, 2 * DT);
    turnRig(g, -1, { seconds: FLIP.seconds });
    run(g, 0.1);
    expect([g.flip.pull, g.flip.by]).toEqual([-1, 'boss']);
    press(g);
    expect(g.flip.pull).toBe(1);
  });
});

describe('the numbers in the README', () => {
  it.each([
    ['how long a turn is', `You fall up for ${FLIP.seconds} seconds`],
    ['how long the wait is', `After that, it needs ${FLIP.wait} seconds, 10 at tier 5, and 2 at tier 6`],
    ['how long a double press is only one', `In the first ${FLIP.sure} seconds, that does nothing`],
    ['when the second push counts', `let go, and push again within ${SLAM.twice} seconds`],
    ['how far the rig falls before that', `once the rig has fallen ${SLAM.minFall} tiles`],
  ])('say %s', (_, words) => { expect(readme).toContain(words); });

  it('say the rest in words', () => {
    expect(readme).toContain('A press during a Short cut, during a dig, or in the last half second of the wait counts as soon as the rig is free.');
    expect(FLIP.remember).toBe(0.5);
    expect(readme).toContain('In the last second it turns red');
    expect(FLIP.warn).toBe(1);
    expect(readme).toContain('While the rig falls up, it burns twice the fuel of flying');
    expect(FLIP.fuel).toBe(2);
    expect(readme).toContain('The turn ends before the last half liter');
    expect(TOWN_RESERVE.liters).toBe(0.5);
  });
});

describe('the rig on the ceiling', () => {
  it('drills up with Down, and flies away from it with Up', () => {
    const g = ready();
    press(g);
    until(g, () => g.rig.grounded);
    until(g, () => g.rig.action.kind === 'digging', { down: true }, 1);
    expect(g.rig.action).toMatchObject({ dir: 'up', tx: COLUMN, ty: ROW - 1 });
    until(g, () => g.rig.action.kind === 'free', { down: true }, 2);
    expect(getCell(g.world, COLUMN, ROW - 1)).toBe(CELL.empty);
    expect(g.rig.y).toBeCloseTo(ROW - 1 + HH, 5);
    run(g, 0.2, { up: true });
    expect(g.rig.y).toBeGreaterThan(ROW - 1 + HH);
    expect(g.rig.vy).toBeGreaterThan(0);
  });

  it('gets from a dig up everything that it gets from a dig down', () => {
    const cells = [oreCell(2), relicCell(1), CELL.echo, rockCell(0), CELL.loose, CELL.magma, CELL.gas, CELL.soil];
    const tryOut = (cell: number, isUp: boolean): Game => {
      const g = ready(4);
      // The same cell in the same row, from below or from above.
      setCell(g.world, COLUMN, ROW, CELL.soil);
      putInCell(g, COLUMN, isUp ? ROW + 1 : ROW - 1);
      setCell(g.world, COLUMN, ROW, cell);
      const gallery = g.jobs.find((job) => job.kind === 'gallery');
      if (gallery?.kind !== 'gallery') throw new Error('no gallery');
      Object.assign(gallery, { accepted: true, fromRow: ROW - 1, width: 9, columns: [] });
      if (isUp) press(g);
      until(g, () => g.rig.grounded);
      until(g, () => g.stats.tilesDug === 1, { down: true }, 3);
      return g;
    };
    const seen = ({ cargo, relics, echoes, stats, trip: { tiles, heat, mined }, jobs, rocksCut, gear: { drill, bay }, rig: { hull } }: Game): unknown =>
      // The other lines count how deep the rig has been, and it starts one row deeper for a dig up.
      structuredClone({ cargo, relics, echoes, stats, trip: { tiles, heat, mined }, jobs, rocksCut, drill, bay, hull });
    for (const cell of cells) expect(seen(tryOut(cell, true)), `cell ${cell}`).toEqual(seen(tryOut(cell, false)));
    expect(tryOut(oreCell(2), true).cargo[2]).toBe(1);
  });

  it('takes as long and as much fuel for a dig as below, except for what the turn burns', () => {
    const dig = (isUp: boolean): readonly [number, number] => {
      const g = ready();
      if (isUp) press(g);
      until(g, () => g.rig.grounded);
      const before = g.rig.fuel;
      const seconds = until(g, () => g.stats.tilesDug === 1, { down: true });
      return [seconds, before - g.rig.fuel];
    };
    const [[down, downFuel], [up, upFuel]] = [dig(false), dig(true)];
    expect(up).toBeCloseTo(down, 1);
    expect(upFuel - downFuel).toBeCloseTo(up * 2 * BURN.thrust, 1);
  });

  it('stops at what no drill gets through, and says so at the ceiling', () => {
    for (const cell of [rockCell(1), CELL.foundation]) {
      const g = ready(0);
      setCell(g.world, COLUMN, ROW - 1, cell);
      press(g);
      until(g, () => g.rig.grounded);
      const events = run(g, 0.3, { down: true });
      expect(events.find(({ kind }) => kind === 'blocked')).toMatchObject({ x: X, y: ROW });
      expect(getCell(g.world, COLUMN, ROW - 1)).toBe(cell);
    }
  });

  it('slides over a gap in the ceiling and falls into it', () => {
    const g = ready();
    openUp(g, ROW - 4);
    setCell(g.world, COLUMN + 1, ROW, CELL.empty);
    // Half of it is under the ground beside the shaft.
    g.rig.x = COLUMN + 0.8;
    press(g);
    until(g, () => g.rig.grounded);
    expect(g.rig.y).toBeCloseTo(ROW + HH, 5);
    until(g, () => g.rig.y < ROW - 2, { down: true }, 2);
    expect(g.rig.x).toBeCloseTo(X, 0);
  });

  it('digs to the sides at the height where it stands', () => {
    const g = ready();
    press(g);
    until(g, () => g.rig.grounded);
    until(g, () => g.rig.action.kind === 'digging', { right: true }, 1);
    expect(g.rig.action).toMatchObject({ dir: 'right', tx: COLUMN + 1, ty: ROW });
    until(g, () => g.rig.action.kind === 'free', { right: true }, 2);
    expect([g.rig.x, g.rig.y]).toEqual([X + 1, ROW + HH]);
  });

  it('ends a dig that has begun before it falls, also when the time is over', () => {
    const g = ready();
    press(g);
    until(g, () => g.rig.grounded);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    g.flip.left = DT;
    run(g, 0.1);
    expect([g.flip.left, g.flip.pull, g.rig.action.kind]).toEqual([0, -1, 'digging']);
    const events = [...Array(400)].flatMap(() => { step(g, { ...NO_INPUT, down: true }, DT); return g.events.splice(0); });
    expect(kinds(events).filter((kind) => kind === 'dug' || kind === 'turned').slice(0, 2)).toEqual(['dug', 'turned']);
    // It drills down after that, and no second tile of the ceiling is gone.
    expect(openIn(g, ROW - 3, ROW)).toEqual([ROW - 1, ROW]);
  });

  it('cannot build or use an outpost there', () => {
    const g = ready();
    g.items.outpost = 1;
    putInCell(g, COLUMN, ROW);
    run(g, DT);
    expect(outpostProblem(g)).toBeNull();
    buildOutpost(g);
    expect(gateAt(g)).toMatchObject({ kind: 'outpost' });
    press(g);
    until(g, () => g.rig.grounded);
    expect(gateAt(g)).toBeNull();
    g.outposts.length = 0;
    expect(outpostProblem(g)).toMatch(/ceiling/);
  });

  it('sees up an open shaft, as it sees down one otherwise', () => {
    const g = ready();
    g.upgrades.lamp = 0;
    openUp(g, ROW - 5, ROW + 5);
    expect(lightOf(g).shaft).toMatchObject({ y0: ROW, y1: ROW + 6 });
    press(g);
    placeRigThere(g, ROW + 0.5);
    expect(lightOf(g).shaft).toMatchObject({ y0: ROW - 6, y1: ROW });
  });
});

/** Puts the rig somewhere and keeps which way it falls. */
function placeRigThere(g: Game, y: number, vy = 0): void {
  Object.assign(g.rig, { x: X, y, vy, vx: 0, grounded: false, onBoss: false, action: { kind: 'free' }, fallFrom: y, slamming: false });
}

describe('a fall up', () => {
  it('is as fast as a fall down, and a landing on the ceiling hurts as much', () => {
    for (const tiles of [2, 6, 20]) {
      const land = (isUp: boolean): readonly [number, number, number] => {
        const g = ready();
        openUp(g, ROW - tiles);
        if (isUp) press(g);
        else placeRig(g, X, ROW - tiles + HH);
        const seconds = until(g, () => g.rig.grounded);
        return [seconds, maxHull(g) - g.rig.hull, g.rig.y];
      };
      const [[up, upHull, y], [down, downHull]] = [land(true), land(false)];
      expect(up).toBeCloseTo(down, 1);
      expect(upHull).toBeCloseTo(downHull, 1);
      expect(upHull > 0).toBe(tiles > 4);
      expect(y).toBeCloseTo(ROW - tiles + HH, 5);
    }
  });

  it('is slower with the engine, so a driver who brakes lands softly', () => {
    const g = ready();
    g.upgrades.engine = 5;
    openUp(g, ROW - 20);
    press(g);
    until(g, () => g.rig.y < ROW - 14);
    until(g, () => g.rig.grounded || g.rig.vy > -5, { up: true });
    until(g, () => g.rig.grounded);
    expect(g.rig.hull).toBe(maxHull(g));
  });

  it('hurts too when the rig turns over just before it hits the ground', () => {
    const g = ready();
    openUp(g, ROW - 30, ROW);
    for (const isLate of [false, true]) {
      placeRig(g, X, ROW - 25);
      Object.assign(g.rig, { hull: maxHull(g) });
      Object.assign(g.flip, { wait: 0, asked: 0 });
      until(g, () => g.rig.vy >= RIG.terminalFall && g.rig.y > (isLate ? ROW + 1 - HH - 0.4 : ROW - 6));
      press(g);
      const events = run(g, 0.3);
      // With enough room, the turn stops the fall. Without it, the head hits the floor.
      expect(kinds(events).includes('hurt')).toBe(isLate);
      if (isLate) expect(maxHull(g) - g.rig.hull).toBeGreaterThan(damageTaken(g, fallDamage(12)));
    }
  });

  it('never puts the rig into the ground, whatever the driver does', () => {
    let seed = 7;
    const dice = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const g = ready(6);
    Object.assign(g.upgrades, { engine: 3 });
    for (let x = 2; x < 38; x++) for (let y = ROW - 40; y < ROW + 40; y++) if (dice() < 0.45) setCell(g.world, x, y, CELL.empty);
    let input: Controls = NO_INPUT;
    let turned = 0;
    for (let i = 0; i < 90 / DT; i++) {
      if (i % 20 === 0) input = { left: dice() < 0.3, right: dice() < 0.3, up: dice() < 0.3, down: dice() < 0.5 };
      if (dice() < 0.004) { g.flip.wait = 0; askFlip(g); }
      if (dice() < 0.002) { g.cut.wait = 0; askCut(g); }
      Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
      step(g, input, DT);
      turned += turns(g.events.splice(0)).length;
      if (g.rig.y < ROW - 60 || g.rig.y > ROW + 60) placeRig(g, g.rig.x, ROW);
      const { action, x, y } = g.rig;
      const at = action.kind === 'digging' ? [action.fromX, action.fromY] as const : [x, y] as const;
      expect(isInGround(g, ...at)).toBe(false);
    }
    expect(turned).toBeGreaterThan(30);
  });
});

describe('Dead weight toward the ceiling', () => {
  const KEY = { down: true } as const;
  /** What the joypad and a press on the game ask for. */
  const THUMB = { down: true, byScreen: true } as const;
  /** One short press. Before it, the key is up for a moment. */
  const pressDown = (g: Game, input: Partial<Controls> = KEY): GameEvent[] => [...run(g, DT), ...run(g, 0.05, input)];
  const slams = (events: readonly GameEvent[]): boolean => kinds(events).includes('slamReady');

  it('takes one press of the key, as toward the ground, and never asks for another one', () => {
    for (const seconds of [0, 0.3, 1]) {
      const g = ready();
      openUp(g, ROW - 40);
      press(g);
      run(g, seconds);
      pressDown(g);
      let asks = needsAgain(g);
      for (let t = 0; t < 1 && !g.rig.slamming; t += DT) { run(g, DT); asks ||= needsAgain(g); }
      expect([g.rig.slamming, asks], `after ${seconds} s`).toEqual([true, false]);
    }
  });

  /** A rig that has begun to fall up a long shaft, with the thumb off the joypad. */
  function falling(seconds: number): Game {
    const g = ready();
    openUp(g, ROW - 60);
    press(g);
    run(g, seconds);
    return g;
  }

  it('takes two pushes on the screen, the second one soon after the thumb lets go, because one push up means only that the driver wants to go up', () => {
    for (const held of [0.05, 0.4, 1.2]) for (const [pause, isSoon] of [[0.05, true], [0.3, true], [SLAM.twice - 0.05, true], [SLAM.twice + 0.05, false]] as const) {
      const g = falling(0.7);
      expect(fallen(g)).toBeGreaterThan(SLAM.minFall);
      expect(slams([...run(g, held, THUMB), ...run(g, pause)])).toBe(false);
      expect(slams(run(g, 0.05, THUMB)), `held for ${held} s, off for ${pause} s`).toBe(isSoon);
      // If it was too late, that push is the first one of a new pair.
      if (!isSoon) expect(slams([...run(g, 0.1), ...run(g, 0.05, THUMB)])).toBe(true);
    }
  });

  it('forgets the arrow of one fall in the next one', () => {
    const g = falling(0.1);
    until(g, () => needsAgain(g), THUMB);
    expect(g.rig.blink).toBeGreaterThan(0);
    run(g, 0.05, { up: true });
    expect([g.rig.again, g.rig.blink]).toEqual([0, 0]);
  });

  it('is never armed before the arrow has blinked long enough to be seen, however soon the thumb pushes', () => {
    for (const start of [0.05, 0.3, 0.5, 0.6, 0.7]) for (const held of [0.03, 0.08]) for (const pause of [0.03, 0.08, 0.2]) {
      const g = falling(start);
      let seen = 0;
      const play = (seconds: number, input: Partial<Controls> = {}): boolean => {
        for (let t = 0; t < seconds - DT / 2 && !g.rig.slamming; t += DT) { if (needsAgain(g)) seen += DT; run(g, DT, input); }
        return g.rig.slamming;
      };
      const about = `${start} s after the turn, ${held} s long, ${pause} s between them`;
      play(held, THUMB);
      play(pause);
      const wasAsked = needsAgain(g);
      play(held, THUMB);
      expect(play(0.8), about).toBe(wasAsked);
      // Two pushes before the arrow are one push. Then the arrow is there, and the next one counts.
      if (!wasAsked) expect([needsAgain(g), play(held, THUMB) || play(0.2)], about).toEqual([true, true]);
      expect(seen, about).toBeGreaterThan(SLAM.blink - 1.5 * DT);
    }
  });

  it('gives a driver who waits for the arrow the whole time, also if the first push was a tap right after the turn', () => {
    const g = falling(0.05);
    run(g, 0.05, THUMB);
    until(g, () => needsAgain(g));
    expect(fallen(g)).toBeCloseTo(SLAM.minFall, 0);
    run(g, 0.7);
    expect(needsAgain(g)).toBe(true);
    expect(slams(run(g, 0.05, THUMB))).toBe(true);
  });

  it('takes the arrow away a bit before the second push is too late, and at once if that push would do nothing', () => {
    const g = falling(0.7);
    run(g, 0.1, THUMB);
    until(g, () => !needsAgain(g));
    expect(g.rig.again).toBeCloseTo(SLAM.tooLate, 1);
    expect(slams(run(g, 0.05, THUMB))).toBe(true);
    // The thrusters begin a new fall, and so does the ceiling. The first push was for the old one.
    const begins: readonly ((h: Game) => void)[] = [
      (h) => { run(h, 0.1, { up: true }); },
      (h) => { until(h, () => h.rig.grounded); },
      (h) => { placeRig(h, X, ROW - 10); Object.assign(h.flip, { pull: -1, left: 3, by: 'driver' }); },
    ];
    for (const begin of begins) {
      const h = falling(0.7);
      setCell(h.world, COLUMN, ROW - 12, CELL.soil);
      expect(slams([...run(h, 0.1, THUMB), ...run(h, DT)])).toBe(false);
      expect(needsAgain(h)).toBe(true);
      begin(h);
      expect([needsAgain(h), h.rig.again]).toEqual([false, 0]);
    }
  });

  it('is never armed by a thumb that slides away from up and back, or that begins in another direction', () => {
    const at = (degrees: number): Controls => stickControls(Math.sin(degrees * Math.PI / 180) * 0.9, Math.cos(degrees * Math.PI / 180) * 0.9);
    const slide = (g: Game, places: readonly number[], seconds = 0.15): boolean => slams(places.flatMap((degrees) => [...run(g, seconds, at(degrees))]));
    for (const seconds of [0.05, 0.2]) for (const start of [0.1, 0.7]) {
      const g = falling(start);
      expect(slide(g, [0, 50, 0, -50, 0, 100, 0, 44, 40], seconds)).toBe(false);
      expect(g.rig.press).toBe('aimed');
    }
    // It has pushed up once by now. So it can still let go, and push up again.
    const g = falling(0.7);
    expect(slide(g, [0, 50, 0])).toBe(false);
    run(g, 0.1);
    expect(slide(g, [0])).toBe(true);
    // Up, off, and to the side only steers. After that, the thumb can slide up.
    const h = falling(0.7);
    expect(slide(h, [0])).toBe(false);
    run(h, 0.1);
    expect([slide(h, [60, 0]), needsAgain(h)]).toEqual([false, false]);
    run(h, 0.1);
    expect([slide(h, [0]), needsAgain(h)]).toEqual([false, true]);
    run(h, 0.1);
    expect(slide(h, [0])).toBe(true);
    // In the middle, the thumb has let go.
    const k = falling(0.7);
    expect(slide(k, [0])).toBe(false);
    run(k, 0.1, stickControls(0, 0.3));
    expect(slide(k, [0])).toBe(true);
  });

  it.each([['the mine', false], ['a chamber', true]] as const)('takes a key as a press of its own while a thumb holds the joypad up: %s', (_, isChamber) => {
    const start = (): Game => {
      if (isChamber) return inChamber();
      const g = ready();
      openUp(g, ROW - 40);
      return g;
    };
    // The thumb pushed up before the turn, and goes on.
    const g = start();
    run(g, 0.05, { up: true });
    press(g, { up: true });
    expect(slams(run(g, 0.8, THUMB))).toBe(false);
    expect(fallen(g)).toBeGreaterThan(SLAM.minFall);
    expect(slams(run(g, 0.05, KEY))).toBe(true);
    // The key was down before the turn. It is still no new press, and neither is the thumb that stays when the key goes up.
    const h = start();
    run(h, 0.05, KEY);
    if (h.rig.action.kind !== 'free') until(h, () => h.rig.action.kind === 'free');
    press(h, KEY);
    expect(slams([...run(h, 0.4, KEY), ...run(h, 0.4, THUMB)])).toBe(false);
    expect(fallen(h)).toBeGreaterThan(SLAM.minFall);
    expect(slams(run(h, 0.05, KEY))).toBe(true);
  });

  it('takes a key as a press of its own during the first push on the screen too', () => {
    const g = ready();
    openUp(g, ROW - 40);
    press(g);
    run(g, 0.7);
    expect(slams(run(g, 0.03, THUMB))).toBe(false);
    expect(needsAgain(g)).toBe(true);
    // It does not wait for the arrow either.
    expect(slams(run(g, 2 * DT, KEY))).toBe(true);
    expect(needsAgain(g)).toBe(false);
  });

  /** A rig on the floor of the chamber of the Vise, which has only just woken up. */
  function inChamber(): Game {
    const g = ready(4, 3);
    g.bossesBeaten = 4;
    placeRig(g, 20.5, FLOOR - HH);
    run(g, 2 * DT);
    expect(viseOf(g).mode).toBe('fighting');
    g.events.length = 0;
    return g;
  }

  it.each([['the driver', (g: Game) => { press(g); }], ['the boss', (g: Game) => { turnRig(g, -1, { seconds: 3 }); }]])('takes one push on the screen in a chamber, because a fight needs a quick one, in a turn by %s', (_, turnOver) => {
    const g = inChamber();
    turnOver(g);
    expect(g.flip.pull).toBe(-1);
    pressDown(g, THUMB);
    let asks = needsAgain(g);
    for (let t = 0; t < 1 && !g.rig.slamming; t += DT) { run(g, DT); asks ||= needsAgain(g); }
    expect([g.rig.slamming, asks]).toEqual([true, false]);
    // A push that goes on through the turn is no new one there either.
    const h = inChamber();
    run(h, 0.05, { up: true });
    turnOver(h);
    expect(slams(run(h, 0.8, THUMB))).toBe(false);
    expect(fallen(h)).toBeGreaterThan(SLAM.minFall);
    // A thumb that steers there does not have to let go first. It slides up, and that is the push.
    const k = inChamber();
    run(k, 0.05, { left: true, byScreen: true });
    turnOver(k);
    run(k, 0.3, { left: true, byScreen: true });
    expect(slams(run(k, 0.5, THUMB))).toBe(true);
  });

  it('is not armed by one push on the screen after a turn, so the roof and what is in it stay whole', () => {
    // The thumb pushes the joypad up, presses the button, and pushes up again.
    for (const pause of [0.05, 0.4, 1.5]) {
      const g = ready();
      openUp(g, ROW - 30);
      for (const row of [1, 2, 3]) setCell(g.world, COLUMN, ROW - 30 - row, oreCell(2));
      run(g, 0.3, { up: true });
      press(g);
      run(g, pause);
      const events = [...run(g, 2.5 - pause, THUMB)];
      expect(kinds(events).filter((kind) => kind === 'slamReady' || kind === 'lost')).toEqual([]);
      expect(openIn(g, ROW - 33, ROW - 31)).toEqual([]);
      // It goes on as a dig, and that gets the ore.
      until(g, () => openIn(g, ROW - 31, ROW - 31).length > 0, THUMB);
      expect(g.cargo[2]).toBe(1);
    }
  });

  it.each([['a key', KEY], ['the screen', THUMB]])('still takes one push toward the ground, also right after the fall back: %s', (_, input) => {
    for (const before of [{}, THUMB]) {
      const g = ready();
      openUp(g, ROW - 40);
      press(g);
      run(g, 1);
      run(g, 0.1, before);
      press(g);
      expect(g.flip.pull).toBe(1);
      run(g, 0.6);
      expect(slams(run(g, 1.5, input))).toBe(true);
    }
  });

  it.each([[4, 1], [8, 2], [12, 3], [30, 3]])('breaks the ground above after a fall of %i tiles: rows %i', (tiles, rows) => {
    const g = ready();
    openUp(g, ROW - tiles);
    press(g);
    const events = [...pressDown(g), ...run(g, 4, { down: true })];
    const slams = events.filter(({ kind }) => kind === 'slam');
    expect(slams[0]).toEqual({ kind: 'slam', x: X, y: ROW - tiles, pull: -1, rows, smashed: false });
    expect(kinds(events).filter((kind) => kind === 'slamReady')).toHaveLength(1);
    expect(openIn(g, ROW - tiles - 6, ROW - tiles - 1).length).toBeGreaterThanOrEqual(rows);
    expect(g.rig.hull).toBe(maxHull(g));
  });

  it.each([['magma', CELL.magma], ['gas', CELL.gas]] as const)('opens %s where it is, over the rig, and stops there', (kind, cell) => {
    const g = ready();
    openUp(g, ROW - 13);
    // Two rows of soil first.
    setCell(g.world, COLUMN, ROW - 16, cell);
    press(g);
    const events = [...pressDown(g), ...run(g, 1.5)];
    expect(events.filter((e) => e.kind === kind)).toEqual([{ kind, x: X, y: ROW - 16 + 0.5 }]);
    expect(events.find((e) => e.kind === 'slam')).toMatchObject({ rows: 3 });
    expect(g.rig.hull).toBeLessThan(maxHull(g));
  });

  it('smashes a shelf that is one kind too hard after a fall of 12 tiles, and hurts then', () => {
    for (const tiles of [11, 13]) {
      const g = ready(0);
      openUp(g, ROW - tiles);
      for (let x = 0; x < WORLD.width; x++) for (const row of [1, 2]) setCell(g.world, x, ROW - tiles - row, rockCell(0));
      expect(isDiggable(tileOf(rockCell(0)), 0)).toBe(false);
      press(g);
      const events = [...pressDown(g), ...run(g, 1.5, { down: true })];
      expect(events.some((e) => e.kind === 'slam' && e.smashed)).toBe(tiles >= 12);
      expect(openIn(g, ROW - tiles - 2, ROW - tiles - 1)).toHaveLength(tiles >= 12 ? 2 : 0);
      expect(g.rig.hull).toBeLessThan(maxHull(g));
    }
  });

  it('begins a new fall with each turn, and needs a new press', () => {
    const g = ready();
    openUp(g, ROW - 40, ROW + 10);
    placeRig(g, X, ROW - 20);
    run(g, 0.9, { down: true });
    expect(g.rig.slamming).toBe(true);
    press(g, { down: true });
    expect(g.rig.slamming).toBe(false);
    // Still held, so it is the old press.
    expect(kinds(run(g, 2.2, { down: true }))).not.toContain('slamReady');
    expect(fallen(g)).toBeGreaterThan(SLAM.minFall + 2);
    run(g, 0.05);
    expect(slams(pressDown(g))).toBe(true);
  });

  it.each(['up', 'down'] as const)('does not begin with a push that goes on through the turn: %s', (before) => {
    const g = ready();
    openUp(g, ROW - 40, ROW + 10);
    placeRig(g, X, ROW - 20);
    run(g, 0.2, { [before]: true });
    expect(g.rig.slamming).toBe(false);
    press(g, { [before]: true });
    // The joypad follows the screen. So a thumb that pushed up pushes toward the feet of the rig now.
    expect(slams(run(g, 1.6, before === 'up' ? THUMB : KEY))).toBe(false);
    expect(fallen(g)).toBeGreaterThan(SLAM.minFall + 2);
  });
});

describe('a charge', () => {
  const chargeIn = (g: Game): Charge => {
    const [charge] = g.charges;
    if (!charge) throw new Error('no charge');
    return charge;
  };

  it('falls up while gravity is turned over, and opens the ground above', () => {
    const g = ready();
    openUp(g, ROW - 6);
    g.items.cap = 1;
    press(g);
    expect(useItem(g, 'cap')).toBe(true);
    chargeIn(g).fuse = 2;
    until(g, () => chargeIn(g).on === -1);
    expect(chargeIn(g).y).toBeCloseTo(ROW - 6 + HH, 5);
    until(g, () => g.charges.length === 0);
    // A square of three, and one more tile straight into the ground that it lies on.
    expect(openIn(g, ROW - 10, ROW - 5)).toEqual([ROW - 8, ROW - 7, ROW - 6, ROW - 5]);
    expect(openIn(g, ROW - 10, ROW - 5, COLUMN + 1)).toEqual([ROW - 7, ROW - 6, ROW - 5]);
  });

  it('goes off in the air under a high ceiling, as far up as it falls down otherwise', () => {
    const g = ready();
    openUp(g, ROW - 20);
    g.items.cap = 1;
    press(g);
    const { y } = g.rig;
    useItem(g, 'cap');
    const events = run(g, FUSE_SECONDS + 0.05);
    const [blast] = events.flatMap((e) => (e.kind === 'explosion' ? [e.y] : []));
    expect(blast).toBeCloseTo(y - FUSE_FALL, 1);
    expect(g.charges).toEqual([]);
    expect(openIn(g, ROW - 22, ROW - 19)).toEqual([ROW - 20, ROW - 19]);
  });

  it('that lies on the ground stays there when gravity turns over, on the floor and on the ceiling', () => {
    const g = ready();
    openUp(g, ROW - 6);
    g.items.breach = 2;
    useItem(g, 'breach');
    run(g, 2 * DT);
    chargeIn(g).fuse = 1e9;
    expect(chargeIn(g).on).toBe(1);
    const { y } = chargeIn(g);
    press(g);
    run(g, 2);
    expect(chargeIn(g).y).toBe(y);
    g.charges.length = 0;
    expect(g.rig.grounded).toBe(true);
    useItem(g, 'breach');
    run(g, 2 * DT);
    chargeIn(g).fuse = 1e9;
    press(g);
    run(g, 2);
    expect(g.rig.y).toBeCloseTo(ROW + 1 - HH, 5);
    expect([chargeIn(g).y, chargeIn(g).on]).toEqual([ROW - 6 + HH, -1]);
  });

  it('that falls up out of an open shaft gets no higher than the rig can, and is there after a reload too', () => {
    const g = ready();
    openUp(g, 0);
    placeRig(g, X, 12);
    g.items.cap = 1;
    press(g);
    until(g, () => g.rig.vy <= -RIG.terminalFall || g.rig.y < 3);
    expect(useItem(g, 'cap')).toBe(true);
    const [charge] = g.charges;
    if (!charge) throw new Error('no charge');
    // The rig stops at the surface. Nothing does that for the charge, as long as the rig falls up.
    Object.assign(charge, { fuse: 1e6 });
    let highest = 0;
    for (let i = 0; i < 3 / DT; i++) {
      Object.assign(g.rig, { y: 5, vy: 0 });
      Object.assign(g.flip, { left: 1 });
      step(g, NO_INPUT, DT);
      highest = Math.min(highest, charge.y);
    }
    expect(highest).toBe(-WORLD.skyCeiling);
    expect(reload(g).charges[0]).toMatchObject({ y: charge.y, vy: charge.vy });
    // It comes back down as soon as gravity does.
    turnBack(g);
    run(g, 1);
    expect(charge.y).toBeGreaterThan(-WORLD.skyCeiling + 5);
  });

  it('in the air turns over with the rig, and never gets into the ground', () => {
    const g = ready();
    openUp(g, ROW - 20);
    // It is still so fast after the turn that it hits the ground.
    placeRig(g, X, ROW - 6);
    g.items.cap = 1;
    useItem(g, 'cap');
    chargeIn(g).fuse = 1e9;
    until(g, () => chargeIn(g).vy > 10);
    const heads: number[] = [];
    press(g);
    for (let t = 0; t < 3; t += DT) {
      step(g, NO_INPUT, DT);
      const { x, y } = chargeIn(g);
      heads.push(y);
      expect(isInGround(g, x, y)).toBe(false);
    }
    expect(Math.max(...heads)).toBeCloseTo(ROW + 1 - HH, 5);
    expect(chargeIn(g)).toMatchObject({ on: -1, vy: 0 });
  });

  it('that loses the ground under it falls the way that things fall now', () => {
    const g = ready();
    openUp(g, ROW - 6);
    g.items.cap = 1;
    useItem(g, 'cap');
    run(g, 2 * DT);
    chargeIn(g).fuse = 1e9;
    press(g);
    run(g, 0.5);
    setCell(g.world, COLUMN, ROW + 1, CELL.empty);
    run(g, 2);
    expect(chargeIn(g).on).toBe(-1);
    expect(chargeIn(g).y).toBeCloseTo(ROW - 6 + HH, 5);
    expect(FUSE_SECONDS).toBeLessThan(FLIP.seconds);
  });
});

describe('a boss that turns gravity over', () => {
  /** A fight with the Vise, with a rig in the air of its chamber. */
  function inFight(beaten = 0): Game {
    const g = ready(4, 3);
    g.bossesBeaten = beaten;
    placeRig(g, 20, CEILING + 7);
    run(g, 2 * DT);
    expect(viseOf(g).mode).toBe('fighting');
    g.events.length = 0;
    return g;
  }

  it('takes any driver along, burns no fuel, and costs no wait', () => {
    const g = inFight();
    const fuel = g.rig.fuel;
    turnRig(g, -1, { seconds: 2 });
    expect(g.events.splice(0)).toEqual([{ kind: 'turned', pull: -1, by: 'boss' }]);
    run(g, 1);
    expect(fuel - g.rig.fuel).toBeLessThan(0.05);
    expect([g.flip.pull, g.flip.wait]).toEqual([-1, 0]);
    expect(turns(run(g, 1.1))).toEqual([{ kind: 'turned', pull: 1, by: 'clock' }]);
    expect(g.flip.wait).toBe(0);
  });

  it('can turn it back, and can make the driver wait', () => {
    const g = inFight(4);
    press(g);
    turnRig(g, 1);
    expect(g.events.splice(0)).toEqual([{ kind: 'turned', pull: 1, by: 'boss' }]);
    expect(g.flip.wait).toBe(FLIP.wait);
    const h = inFight(4);
    turnRig(h, -1, { costsWait: true });
    run(h, 1);
    expect(h.flip.wait).toBeCloseTo(FLIP.wait - 1, 1);
  });

  it('waits for the end of a dig', () => {
    const g = inFight();
    placeRig(g, 20.5, FLOOR - HH);
    Object.assign(g.rig, { grounded: true, action: { kind: 'digging', dir: 'right', tx: 21, ty: FLOOR - 1, fromX: 20.5, fromY: FLOOR - HH, elapsed: 0, duration: 0.3 } });
    turnRig(g, -1);
    expect([g.flip.pull, g.events]).toEqual([1, []]);
    run(g, 0.2);
    expect(g.flip.pull).toBe(1);
    run(g, 0.2);
    expect(g.flip.pull).toBe(-1);
  });

  it('gives a driver with the move the choice to turn back, for the price of the move', () => {
    const g = inFight(4);
    turnRig(g, -1);
    run(g, 0.5);
    expect(turns(press(g))).toEqual([{ kind: 'turned', pull: 1, by: 'driver' }]);
    expect(g.flip.wait).toBe(FLIP.wait);
    turnRig(g, -1);
    run(g, 0.5);
    expect(reasons(press(g))).toHaveLength(1);
    expect(g.flip.pull).toBe(-1);
  });

  it('has no hold over a rig that left the chamber, or after the fight', () => {
    const g = inFight();
    turnRig(g, -1);
    Object.assign(g.rig, { x: WORLD.spawnX, y: CEILING - 1 });
    openUp(g, CEILING - 6, CEILING - 1, Math.floor(WORLD.spawnX));
    run(g, 2 * DT);
    expect(g.flip.pull).toBe(1);
    const h = inFight();
    turnRig(h, -1);
    viseOf(h).mode = 'asleep';
    placeRigThere(h, CEILING - 0.1);
    run(h, 2 * DT);
    expect(h.flip.pull).toBe(1);
  });

  it('hits a rig on the ceiling as it hits any other', () => {
    const g = inFight(4);
    press(g);
    until(g, () => g.rig.grounded);
    expect(g.rig.y).toBeCloseTo(CEILING + HH, 5);
    expect(hitRig(g, 'vise', 10, 3, 5)).toBe(true);
    run(g, DT);
    expect(g.rig.grounded).toBe(false);
  });
});

describe('the save', () => {
  it('goes on in the middle of a turn, of a dig up, and of a wait', () => {
    for (const seconds of [0.5, 1.2, 3, 7]) {
      const g = ready();
      openUp(g, ROW - 4);
      press(g);
      run(g, seconds, { down: true });
      const h = reload(g);
      expect(h.flip).toEqual(g.flip);
      const seen = ({ rig, flip, cargo, trip, charges }: Game): unknown => JSON.parse(JSON.stringify({ rig, flip, cargo, trip, charges }));
      expect(seen(h)).toEqual(seen(g));
      run(g, 2, { down: true });
      run(h, 2, { down: true });
      expect(seen(h)).toEqual(seen(g));
    }
  });

  it('keeps the first of two pushes for a slam, and no longer than it counts', () => {
    const g = ready();
    openUp(g, ROW - 40);
    press(g);
    run(g, 0.6);
    const push = { down: true, byScreen: true };
    run(g, 0.1, push);
    const again = (h: Game): boolean => kinds(run(h, 0.3, push)).includes('slamReady');
    // A thumb that still holds the first push does not begin a second one with the reload.
    expect([again(g), again(reload(g))]).toEqual([false, false]);
    run(g, 0.1);
    const old = reload(g, (data) => { delete data.rig.again; });
    const late = reload(g, (data) => { data.rig.again = 1e6; });
    expect(late.rig.again).toBe(SLAM.twice);
    expect([again(reload(g)), again(old)]).toEqual([true, false]);
    run(late, SLAM.twice + 0.1);
    expect(again(late)).toBe(false);
  });

  it('keeps how long the arrow still has to blink, and no longer than that', () => {
    const g = ready();
    openUp(g, ROW - 40);
    press(g);
    run(g, 0.4);
    const push = { down: true, byScreen: true };
    run(g, 0.05, push);
    until(g, () => needsAgain(g));
    run(g, 0.05);
    expect(g.rig.blink).toBeCloseTo(SLAM.blink - 0.05, 1);
    expect(reload(g).rig.blink).toBe(g.rig.blink);
    const late = reload(g, (data) => { data.rig.blink = 1e6; });
    expect(late.rig.blink).toBe(SLAM.blink);
    const old = reload(g, (data) => { delete data.rig.blink; });
    expect(old.rig.blink).toBe(0);
    for (const h of [late, old]) expect(kinds(run(h, 0.3, push))).toContain('slamReady');
    // Damage costs the trip, as for the rest of the rig, but never the run.
    expect(reload(g, (data) => { data.rig.blink = 'soon'; }).rig.y).toBeLessThan(0);
  });

  it('keeps a charge on the ceiling, and one that falls up', () => {
    const g = ready();
    openUp(g, ROW - 6);
    g.items.cap = 1;
    press(g);
    useItem(g, 'cap');
    run(g, 0.3);
    expect(reload(g).charges).toEqual(g.charges);
    for (const charge of g.charges) charge.fuse = FUSE_SECONDS;
    until(g, () => g.charges[0]?.on === -1, {}, 2);
    expect(reload(g).charges).toEqual(g.charges);
  });

  it('from before the move has it ready, and one that is damaged has to wait', () => {
    const g = ready();
    expect(reload(g, (data) => { delete data.flip; }).flip).toEqual({ pull: 1, left: 0, by: 'driver', wait: 0, asked: 0, due: null });
    for (const broken of [null, 7, 'up', {}, { pull: -1 }, { pull: -1, left: 'x', wait: 0, asked: 0 }]) {
      expect(reload(g, (data) => { data.flip = broken; }).flip, JSON.stringify(broken)).toMatchObject({ pull: 1, wait: FLIP.wait });
    }
    // A charge from before then lies or falls as it always did.
    g.items.cap = 1;
    useItem(g, 'cap');
    run(g, 2 * DT);
    const h = reload(g, (data) => { delete data.charges[0].on; });
    expect(h.charges[0]?.on).toBeNull();
    run(h, 2 * DT);
    expect(h.charges[0]?.on).toBe(1);
  });

  it('gives no more time and no shorter wait than a turn does', () => {
    const g = ready();
    press(g);
    const h = reload(g, (data) => { Object.assign(data.flip, { left: 1e6, wait: 0, asked: 99 }); });
    expect(h.flip).toMatchObject({ left: FLIP.seconds, wait: FLIP.wait, asked: FLIP.remember });
    const other = reload(g, (data) => { Object.assign(data.flip, { by: 'boss', left: 1e6, due: { pull: -1, seconds: 1e6 } }); });
    expect(other.flip).toMatchObject({ left: FLIP.longest, due: { pull: -1, seconds: FLIP.longest, costsWait: false } });
    // Outside of a fight, that is over at once.
    run(other, 3 * DT);
    expect(other.flip.pull).toBe(1);
  });

  it('does not let a rig drill up that falls down', () => {
    const g = ready();
    press(g);
    until(g, () => g.rig.action.kind === 'digging', { down: true });
    const h = reload(g, (data) => { data.flip.pull = 1; });
    // Only the trip is lost, as with any other damaged place of the rig.
    expect(h.rig.action.kind).toBe('free');
    expect(h.rig.y).toBeLessThan(0);
    expect(h.flip.pull).toBe(1);
  });

  it('holds a full bay to its limit on the way up too', () => {
    const g = ready();
    g.cargo[0] = baySize(g);
    setCell(g.world, COLUMN, ROW - 1, oreCell(2));
    press(g);
    const events = run(g, 2, { down: true });
    expect([kinds(events).includes('bayFull'), g.cargo[2]]).toEqual([true, 0]);
  });
});
