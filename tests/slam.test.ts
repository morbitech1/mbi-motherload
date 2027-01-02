import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { LENT_ON } from '../src/data/augments';
import { BOSS_KINDS } from '../src/data/bosses';
import { ECHO } from '../src/data/echoes';
import { ITEMS } from '../src/data/items';
import { ORES, RELICS } from '../src/data/ores';
import type { PartId } from '../src/data/parts';
import { NO_PERKS, PERK_IDS, PERKS, perkValue } from '../src/data/perks';
import { ROCKS } from '../src/data/rocks';
import { BRACE_SECONDS, FLOOR } from '../src/sim/arena';
import { slamBoss } from '../src/sim/boss';
import { step, tremor } from '../src/sim/game';
import { FuelWatch, fuelToTurnBack } from '../src/sim/home';
import type { Job } from '../src/sim/jobs';
import { hurtKeeper, KEEPER, keeperHealth } from '../src/sim/keeper';
import { buildOutpost } from '../src/sim/outposts';
import { practiceGame, TIER_FIVE } from '../src/sim/practice';
import { digFuel, fallDamage, placeRig } from '../src/sim/rig';
import { loadGame, serialize } from '../src/sim/save';
import { slam } from '../src/sim/slam';
import { createGame, damageTaken, hitRig, maxFuel, maxHull, NO_INPUT, type Controls, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { bossAt, deliveryJob, DT, galleryJob, gearJob, keeperOf, plainGame, putInCell, run, until } from './helpers';

/** The shaft that the rig falls down, and the row of its floor. */
const COLUMN = 10;
const GROUND = 300;
const TERMINAL = RIG.terminalFall;

/** A rig high up in a shaft with open air below it, `tiles` above the ground. */
function above(tiles: number, bossNumber = 1, drill = 1): Game {
  const g = plainGame(1, bossNumber);
  Object.assign(g.upgrades, { drill, hull: 5, tank: 5 });
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  g.tremorIn = 1e9;
  g.radioLog.push('d20', 'd45', 'd60', 'd80', 'd100', 'd195', 'd255', 'dark');
  g.deepestRow = GROUND;
  for (let y = GROUND - 40; y < GROUND; y++) setCell(g.world, COLUMN, y, CELL.empty);
  placeRig(g, COLUMN + 0.5, GROUND - tiles - RIG.halfHeight);
  g.events.length = 0;
  return g;
}

/** Steps until the rig stands. `input` can change with the seconds since the start. */
function fall(g: Game, input: Partial<Controls> | ((t: number) => Partial<Controls>) = { down: true }): GameEvent[] {
  const events: GameEvent[] = [];
  for (let t = 0; t < 8; t += DT) {
    step(g, { ...NO_INPUT, ...(typeof input === 'function' ? input(t) : input) }, DT);
    events.push(...g.events.splice(0));
    if (g.rig.grounded) return events;
  }
  throw new Error('the rig never landed');
}

const tap = (at: number) => (t: number): Partial<Controls> => ({ down: t >= at && t < at + DT });
const layer = (g: Game, row: number, cell: number): void => setCell(g.world, COLUMN, row, cell);
/** How many rows below the shaft are open now. */
function depth(g: Game): number {
  let rows = 0;
  while (getCell(g.world, COLUMN, GROUND + rows) === CELL.empty) rows += 1;
  return rows;
}
/** The gallery on the board. */
const gearCount = (g: Game, part: PartId): number | undefined => g.jobs.flatMap((job) => (job.kind === 'gear' && job.part === part ? [job.count] : []))[0];

function galleryOf(g: Game): Extract<Job, { kind: 'gallery' }> {
  const job = g.jobs.find((j) => j.kind === 'gallery');
  if (job?.kind !== 'gallery') throw new Error('no gallery');
  return job;
}
const kinds = (events: readonly GameEvent[]): readonly string[] => events.map((e) => e.kind);
const lostHull = (g: Game): number => maxHull(g) - g.rig.hull;
/** What the game says about a slam that did less than it could. */
const reasons = (events: readonly GameEvent[]): readonly string[] => events.flatMap((e) => (e.kind === 'hitWasted' ? [e.why] : []));

describe('a slam', () => {
  it.each([[3, 1], [4, 1], [7.9, 1], [8, 2], [11.9, 2], [12, 3], [30, 3]])('breaks the ground after a fall of %d tiles: rows %d', (tiles, rows) => {
    const g = above(tiles);
    const events = fall(g, tap(0));
    expect(depth(g)).toBe(rows);
    expect(kinds(events).filter((kind) => kind === 'slamReady')).toHaveLength(1);
    expect(events.filter((e) => e.kind === 'slam')).toEqual([{ kind: 'slam', x: COLUMN + 0.5, y: GROUND, pull: 1, rows, smashed: false }]);
    // The rig comes to rest at the bottom of the hole, and none of this hurts.
    expect(g.rig.y).toBeCloseTo(GROUND + rows - RIG.halfHeight, 5);
    expect(lostHull(g)).toBe(0);
    expect(g.rig.slamming).toBe(false);
  });

  it('goes on down into the hole without a stop', () => {
    const g = above(12);
    until(g, () => depth(g) > 0, { down: true });
    // From a stand, three rows would take 0.65 seconds.
    expect(until(g, () => g.rig.grounded)).toBeCloseTo(0.53, 1);
  });

  it('takes a fall of 3 tiles', () => {
    const g = above(2.9);
    expect(kinds(fall(g))).not.toContain('slamReady');
    expect(depth(g)).toBe(0);
  });

  it('is ready before the rig hits, as soon as it has fallen 3 tiles with a press', () => {
    const early = above(20);
    const from = early.rig.y;
    run(early, DT, { down: true });
    until(early, () => early.rig.slamming);
    expect(early.rig.y - from).toBeGreaterThan(2.98);
    expect(early.rig.y - from).toBeLessThan(3.2);
    // A press later in the fall is ready at once.
    const late = above(20);
    run(late, 1.2);
    expect(late.rig.slamming).toBe(false);
    expect(kinds(run(late, DT, { down: true }))).toContain('slamReady');
  });

  it('hurts nobody who does not press, and the landing is as hard as before', () => {
    const g = above(20);
    const events = fall(g, {});
    expect(depth(g)).toBe(0);
    expect(kinds(events)).not.toContain('slam');
    expect(lostHull(g)).toBeCloseTo(damageTaken(g, fallDamage(TERMINAL)), 5);
  });

  it('does not come from a key that was down before the rig fell', () => {
    /** Digs through the roof of the shaft with Down held. */
    const through = (after: (t: number) => Partial<Controls>): Game => {
      const g = above(12);
      const roof = GROUND - 13;
      layer(g, roof, CELL.soil);
      putInCell(g, COLUMN, roof - 1);
      until(g, () => !g.rig.grounded && g.rig.action.kind !== 'digging', { down: true });
      expect(g.rig.y).toBeLessThan(roof + 1);
      fall(g, after);
      return g;
    };
    const held = through(() => ({ down: true }));
    expect(depth(held)).toBe(0);
    expect(lostHull(held)).toBeGreaterThan(1);
    // Another press does it.
    const again = through((t) => ({ down: t > 0.3 }));
    expect(depth(again)).toBeGreaterThan(1);
    expect(lostHull(again)).toBe(0);
  });

  it('is off once the thrusters burn, and then needs a fall and a press of its own', () => {
    const g = above(20);
    run(g, 0.9, { down: true });
    expect(g.rig.slamming).toBe(true);
    run(g, DT, { down: true, up: true });
    expect(g.rig.slamming).toBe(false);
    // Down is still held. That is no new press.
    run(g, 0.75, { down: true });
    expect(g.rig.slamming).toBe(false);
    run(g, DT);
    run(g, DT, { down: true });
    expect(g.rig.slamming).toBe(true);
  });

  it('counts from the highest point, also when the rig coasts up with its thrusters off', () => {
    const g = above(20);
    g.rig.vy = -6;
    const from = g.rig.y;
    let top = from;
    run(g, DT, { down: true });
    until(g, () => { top = Math.min(top, g.rig.y); return g.rig.slamming; });
    expect(from - top).toBeGreaterThan(1);
    expect(g.rig.y - top).toBeGreaterThan(2.98);
    expect(g.rig.y - top).toBeLessThan(3.2);
  });

  it('is off once something hits the rig', () => {
    const g = above(20);
    run(g, 0.9, { down: true });
    expect(hitRig(g, 'keeper', 1, 0, 2)).toBe(true);
    expect(g.rig.slamming).toBe(false);
    run(g, 0.3, { down: true });
    expect(g.rig.slamming).toBe(false);
  });

  // The hole is as wide as one tile, and a rig that stands on its edge would stay up there.
  it.each([-0.3, 0.3])('takes a rig into the hole that comes down %d tiles off the middle', (off) => {
    const g = above(12);
    for (let y = GROUND - 40; y < GROUND; y++) for (const x of [COLUMN - 1, COLUMN + 1]) setCell(g.world, x, y, CELL.empty);
    g.rig.x += off;
    until(g, () => g.rig.y > GROUND - 1, { down: true });
    g.rig.vx = -off * 5;
    until(g, () => depth(g) > 0);
    expect(g.rig).toMatchObject({ x: COLUMN + 0.5, vx: 0 });
    fall(g);
    expect(depth(g)).toBe(3);
    expect(g.rig).toMatchObject({ x: COLUMN + 0.5, y: GROUND + 3 - RIG.halfHeight });
  });

  it('is a real fall if a cave lies under the hole', () => {
    const g = above(12);
    for (let row = GROUND + 3; row < GROUND + 13; row++) layer(g, row, CELL.empty);
    expect(kinds(fall(g))).toContain('slam');
    expect(g.rig.y).toBeCloseTo(GROUND + 13 - RIG.halfHeight, 5);
    expect(lostHull(g)).toBeGreaterThan(1);
  });

  it('also stops at a cave that lies higher, and that is no ground that it cannot break', () => {
    const g = above(12);
    for (let row = GROUND + 1; row < GROUND + 5; row++) layer(g, row, CELL.empty);
    until(g, () => getCell(g.world, COLUMN, GROUND) === CELL.empty, { down: true });
    expect(g.events.filter((e) => e.kind === 'slam')).toMatchObject([{ rows: 1, smashed: false }]);
    expect(reasons(g.events)).toEqual([]);
    expect(lostHull(g)).toBe(0);
  });

  it('takes the fuel that the drill would take', () => {
    const slams = above(12);
    fall(slams);
    const falls = above(12);
    fall(falls, {});
    const digs = above(12);
    putInCell(digs, COLUMN, GROUND - 1);
    const before = digs.rig.fuel;
    until(digs, () => depth(digs) >= 3, { down: true });
    expect(falls.rig.fuel - slams.rig.fuel).toBeCloseTo(before - digs.rig.fuel, 1);
    expect(before - digs.rig.fuel).toBeGreaterThan(0.5);
  });

  /** Liters for two rows of a tile, all at once with the weight. */
  function litersFor(cell: number, drill: number, fuelLevel = 0): number {
    const g = above(12, 1, drill);
    Object.assign(g, { perks: { ...g.perks, fuel: fuelLevel } });
    for (const [i, at] of [cell, cell, CELL.foundation].entries()) layer(g, GROUND + i, at);
    g.rig.y += 12;
    const { fuel } = g.rig;
    slam(g, { row: GROUND, onBoss: false }, 5);
    expect(depth(g)).toBe(2);
    return fuel - g.rig.fuel;
  }

  it('takes the fuel of drilling for rock that the drill cuts, but only that of soil for rock that is too hard', () => {
    const soil = litersFor(CELL.soil, 1);
    for (const drill of [2, 3, 4]) {
      const g = above(12, 1, drill);
      for (const row of [0, 1]) layer(g, GROUND + row, rockCell(0));
      putInCell(g, COLUMN, GROUND - 1);
      const { fuel } = g.rig;
      until(g, () => depth(g) >= 2, { down: true });
      expect(litersFor(rockCell(0), drill), `drill tier ${drill}`).toBeCloseTo(fuel - g.rig.fuel, 0);
      expect(litersFor(rockCell(0), drill), `drill tier ${drill}`).toBeGreaterThan(litersFor(CELL.soil, drill) * 1.5);
    }
    expect(litersFor(rockCell(0), 1)).toBeCloseTo(soil, 9);
  });

  it('gets cheaper with the permanent upgrade for fuel, as drilling does', () => {
    for (const cell of [CELL.soil, rockCell(0)]) {
      PERKS.fuel.levels.forEach(({ value }, i) => expect(litersFor(cell, 1, i + 1)).toBeCloseTo(litersFor(cell, 1) * (1 - value), 9));
    }
  });

  it('leaves the way home open: a driver who has not heard to turn back can smash a shelf and still get to town', () => {
    for (const [tier, row, rock] of [[0, 46, 0], [0, 110, 0], [1, 140, 0], [2, 250, 1], [3, 380, 2]] as const) {
      const g = createGame(3, undefined, 1);
      for (const id of ['drill', 'hull', 'engine', 'tank'] as const) g.upgrades[id] = tier;
      for (let y = 0; y < row; y++) setCell(g.world, 20, y, CELL.empty);
      for (const y of [row, row + 1]) setCell(g.world, 20, y, rockCell(rock));
      Object.assign(g, { tremorIn: 1e9 });
      Object.assign(g.rig, { hull: maxHull(g) });
      placeRig(g, 20.5, row - 14);
      g.rig.fuel = fuelToTurnBack(g) + 0.1;
      expect(new FuelWatch().look(g)).not.toBe('turnBack');
      const events = fall(g, tap(0));
      expect(events.filter((e) => e.kind === 'slam')).toMatchObject([{ rows: 2, smashed: true }]);
      run(g, 1);
      until(g, () => g.rig.y < 0 || g.status.kind !== 'active', { up: true });
      expect(g.status.kind, `tier ${tier}, row ${row}`).toBe('active');
    }
  });

  it('breaks only what the tank can pay for, says so, and never empties it', () => {
    const spent = (fuel: number, cell: number = CELL.soil, rows = 1): Game => {
      const g = above(12);
      for (let i = 0; i < rows; i++) layer(g, GROUND + i, cell);
      until(g, () => g.rig.slamming && g.rig.y >= GROUND - 1.5, { down: true });
      g.rig.fuel = fuel;
      expect(reasons(fall(g, {}))).toEqual(['Not enough fuel to break it']);
      return g;
    };
    const oneTile = above(12);
    putInCell(oneTile, COLUMN, GROUND - 1);
    const before = oneTile.rig.fuel;
    until(oneTile, () => depth(oneTile) >= 1, { down: true });
    const liters = before - oneTile.rig.fuel;
    const some = spent(liters * 1.5);
    expect(depth(some)).toBe(1);
    const none = spent(liters * 0.6);
    expect(depth(none)).toBe(0);
    // Boulders are the next rock for this drill, so it is not the rock that stops it.
    const rock = spent(liters * 0.6, rockCell(0));
    expect(depth(rock)).toBe(0);
    const halfShelf = spent(liters * 1.5, rockCell(0), 2);
    expect(depth(halfShelf)).toBe(1);
    for (const g of [some, none, rock, halfShelf]) { expect(g.status.kind).toBe('active'); expect(g.rig.fuel).toBeGreaterThan(0); }
    expect(lostHull(none)).toBeGreaterThan(1);
  });

  it('leaves the ground whole when that would take the last drop', () => {
    const g = above(12);
    const liters = digFuel(g, GROUND, tileOf(CELL.soil));
    for (const [fuel, rows] of [[liters, 0], [liters + 0.01, 1]] as const) {
      g.rig.fuel = fuel;
      slam(g, { row: GROUND, onBoss: false }, 5);
      expect(depth(g)).toBe(rows);
    }
  });

  it('loses what is in the ground, like a blast, and says what that was', () => {
    const g = above(12);
    layer(g, GROUND, oreCell(2));
    layer(g, GROUND + 1, relicCell(0));
    layer(g, GROUND + 2, CELL.echo);
    const events = fall(g);
    expect(depth(g)).toBe(3);
    expect(kinds(events).filter((kind) => ['ore', 'relic', 'echo', 'dug'].includes(kind))).toEqual([]);
    const at = { kind: 'lost', x: COLUMN + 0.5 };
    expect(events.filter((e) => e.kind === 'lost')).toEqual([
      { ...at, what: ORES[2]?.name, y: GROUND + 0.5 }, { ...at, what: RELICS[0]?.name, y: GROUND + 1.5 }, { ...at, what: 'Echo', y: GROUND + 2.5 },
    ]);
    expect(kinds(fall(above(12)))).not.toContain('lost');
    expect(g.cargo.every((units) => units === 0)).toBe(true);
    expect(g.echoes).toBe(0);
  });

  it.each<[string, number, (g: Game) => number | undefined]>([
    ['all tiles dug', CELL.soil, (g) => g.stats.tilesDug],
    ['a job for the shield', CELL.magma, (g) => gearCount(g, 'cooling')],
    ['a job for the drill', rockCell(0), (g) => gearCount(g, 'drill')],
    ['the tiles of a gallery', CELL.soil, (g) => galleryOf(g).dug],
    ['the width of a gallery', CELL.soil, (g) => galleryOf(g).columns.length],
    ['the ore of a delivery', oreCell(2), (g) => g.jobs.flatMap((job) => (job.kind === 'delivery' ? job.found : []))[0]],
  ])('does not count for %s. The drill does', (_, cell, count) => {
    const g = (drill: number): Game => {
      const game = above(12, 1, drill);
      game.jobs.splice(0, game.jobs.length,
        galleryJob(GROUND, { tiles: 30, width: 20 }), deliveryJob({ ore: 2, units: 9, place: { fromRow: GROUND, side: null } }), gearJob('drill'), gearJob('cooling'),
      );
      game.jobTier = 3;
      game.upgrades.cooling = 5;
      layer(game, GROUND, cell);
      return game;
    };
    const digs = g(2);
    putInCell(digs, COLUMN, GROUND - 1);
    until(digs, () => depth(digs) > 0, { down: true });
    expect(count(digs)).toBe(1);
    // The first drill smashes the boulder, and the other one cuts it.
    for (const drill of [1, 2]) {
      const slams = g(drill);
      until(slams, () => depth(slams) > 0, { down: true });
      run(slams, DT);
      expect(count(slams), `drill tier ${drill}`).toBe(0);
    }
  });

  it.each([['magma', CELL.magma, 46], ['gas', CELL.gas, 78]] as const)('hurts at %s like the drill, and stops there', (kind, cell, damage) => {
    const slams = above(12);
    layer(slams, GROUND, cell);
    const events = run(slams, 1.4, { down: true });
    expect(events.filter((e) => e.kind === 'slam')).toMatchObject([{ rows: 1, smashed: false }]);
    expect(events.filter((e) => e.kind === kind)).toEqual([{ kind, x: COLUMN + 0.5, y: GROUND + 0.5 }]);
    expect(events.filter((e) => e.kind === 'hurt')).toMatchObject([{ cause: kind }]);
    // The first shield blocks nothing.
    expect(lostHull(slams)).toBeCloseTo(damage, 1);
    const digs = above(12);
    layer(digs, GROUND, cell);
    putInCell(digs, COLUMN, GROUND - 1);
    until(digs, () => lostHull(digs) > 0, { down: true });
    expect(lostHull(slams)).toBeCloseTo(lostHull(digs), 1);
    expect(getCell(slams.world, COLUMN, GROUND + 2)).toBe(CELL.soil);
  });

  it('leaves the pad, the buildings, and the outposts whole, and says that this ground does not break', () => {
    const g = above(14);
    putInCell(g, COLUMN, GROUND - 1);
    buildOutpost(g);
    placeRig(g, COLUMN + 0.5, GROUND - 14 - RIG.halfHeight);
    const events = fall(g);
    expect(kinds(events)).toContain('slamReady');
    expect(reasons(events)).toEqual(['This ground does not break']);
    expect(getCell(g.world, COLUMN, GROUND)).toBe(CELL.foundation);
    expect(lostHull(g)).toBeCloseTo(damageTaken(g, fallDamage(TERMINAL)), 5);
    for (let x = 0; x < WORLD.width; x++) {
      if (getCell(g.world, x, 0) !== CELL.foundation) continue;
      placeRig(g, x + 0.5, -10);
      g.rig.hull = maxHull(g);
      expect(reasons(fall(g))).toEqual(['This ground does not break']);
      expect(getCell(g.world, x, 0)).toBe(CELL.foundation);
    }
  });

  it.each([['right', 1, 0.9], ['left', -1, 0.1]])('lets a wide rig through where its %s side stood on the edge of a shaft', (_, side, at) => {
    const g = above(12);
    layer(g, GROUND, CELL.empty);
    g.rig.x = COLUMN + at;
    for (let y = GROUND - 40; y < GROUND; y++) setCell(g.world, COLUMN + side, y, CELL.empty);
    fall(g);
    expect(getCell(g.world, COLUMN + side, GROUND)).toBe(CELL.empty);
    expect(getCell(g.world, COLUMN - side, GROUND)).toBe(CELL.soil);
  });
});

describe('a slam on rock', () => {
  /** The first rock that a drill of this tier does not cut. */
  const next = (drill: number): number => ROCKS.findIndex(({ minDrill }) => minDrill > drill);
  const shelf = (g: Game, rock: number, row = GROUND, rows = 2): void => { for (let i = 0; i < rows; i++) layer(g, row + i, rockCell(rock)); };

  it.each([0, 1, 2, 3])('from 12 tiles smashes a whole shelf that is one kind too hard for drill tier %d, and hurts like a landing', (drill) => {
    const g = above(12, 1, drill);
    shelf(g, next(drill));
    const events = fall(g);
    expect(events.filter((e) => e.kind === 'slam')).toMatchObject([{ rows: 2, smashed: true }]);
    expect(depth(g)).toBe(2);
    expect(lostHull(g)).toBeCloseTo(damageTaken(g, fallDamage(TERMINAL)), 5);
    expect(kinds(events)).not.toContain('blocked');
    expect(kinds(events)).not.toContain('lost');
  });

  it('hurts less with the armor upgrade', () => {
    const g = above(12);
    Object.assign(g, { perks: { ...g.perks, armor: 1 } });
    shelf(g, next(1));
    fall(g);
    expect(depth(g)).toBe(2);
    expect(lostHull(g)).toBeCloseTo(fallDamage(TERMINAL) * (1 - perkValue(g.perks, 'armor')), 5);
    expect(lostHull(g)).toBeLessThan(fallDamage(TERMINAL));
  });

  it('also breaks the soil on top of the shelf', () => {
    for (const soil of [1, 2]) {
      const g = above(12);
      shelf(g, next(1), GROUND + soil);
      fall(g);
      expect(depth(g), `${soil} rows of soil`).toBe(soil + 2);
      expect(lostHull(g)).toBeCloseTo(damageTaken(g, fallDamage(TERMINAL)), 5);
    }
  });

  it.each([[0, 11.9], [1, 11.9], [1, 3.1]])('under %d rows of soil stops a slam from %d tiles, and says how far to fall', (soil, tiles) => {
    const g = above(tiles);
    shelf(g, next(1), GROUND + soil);
    // With a tap, because a key that is still down would try to dig, and then the drill says what it needs.
    const events = fall(g, tap(0));
    expect(depth(g)).toBe(soil);
    const isStopped = tiles / 4 > soil;
    expect(reasons(events)).toEqual(isStopped ? ['Fall 12 tiles to smash it'] : []);
    expect(lostHull(g) > 1).toBe(isStopped);
    expect(kinds(events)).not.toContain('blocked');
    expect(events.filter((e) => e.kind === 'slam')).toMatchObject(soil > 0 ? [{ rows: soil, smashed: false }] : []);
  });

  it('that is two kinds too hard stops it from any height, hurts, and says which drill it needs', () => {
    for (const soil of [0, 2]) {
      const g = above(30);
      shelf(g, next(1) + 1, GROUND + soil);
      const events = fall(g, tap(0));
      expect(depth(g)).toBe(soil);
      expect(lostHull(g)).toBeCloseTo(damageTaken(g, fallDamage(TERMINAL)), 5);
      expect(reasons(events)).toEqual(['Ironstone needs Twin-cone bore']);
    }
  });

  it('breaks as thick as a shelf is, and no more', () => {
    const g = above(30);
    shelf(g, next(1), GROUND, 4);
    expect(reasons(fall(g, tap(0)))).toEqual([]);
    expect(depth(g)).toBe(2);
  });

  it.each([['soil', CELL.soil], ['harder rock', rockCell(1)], ['magma', CELL.magma]])('ends with a shelf that is only one row thick, also over %s', (_, below) => {
    const g = above(30);
    shelf(g, next(1), GROUND, 1);
    layer(g, GROUND + 1, below);
    until(g, () => depth(g) > 0, { down: true });
    expect(depth(g)).toBe(1);
    expect(g.events.filter((e) => e.kind === 'slam')).toMatchObject([{ rows: 1, smashed: true }]);
  });

  it('goes through rock that the drill cuts, without a scratch', () => {
    const g = above(12, 1, 2);
    shelf(g, next(1), GROUND, 3);
    fall(g);
    expect(depth(g)).toBe(3);
    expect(lostHull(g)).toBe(0);
  });
});

describe('Dead weight', () => {
  it('comes with a run from before the augments after the Keeper has fallen, and with practice where the map lends it or the rig has it', () => {
    for (const bossNumber of [0, 1, 2, 3, 7]) {
      const g = above(12, bossNumber);
      fall(g);
      expect(depth(g), `boss ${bossNumber}`).toBe(bossNumber === 0 ? 0 : 3);
    }
    for (const kind of BOSS_KINDS) for (const isOnRig of [false, true]) {
      const p = practiceGame(1, bossAt(kind), { ...TIER_FIVE, fitted: isOnRig ? { hull: 'slam' } : {} });
      for (let y = WORLD.soilRows - 24; y < WORLD.soilRows; y++) setCell(p.world, 30, y, CELL.empty);
      placeRig(p, 30.5, WORLD.soilRows - 23);
      expect(kinds(run(p, 1, { down: true })).includes('slamReady'), `practice against the ${kind}, ${isOnRig}`).toBe(isOnRig || LENT_ON[kind].includes('slam'));
    }
  });

  it('is there at once in a run that was saved before the game had it', () => {
    const g = above(12);
    const data = JSON.parse(serialize(g));
    for (const key of ['fallFrom', 'press', 'slamming']) { expect(data.rig).toHaveProperty(key); delete data.rig[key]; }
    const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
    if (loaded.kind !== 'loaded') throw new Error('save did not load');
    expect(loaded.game.rig).toMatchObject({ fallFrom: g.rig.y, press: 'none', slamming: false });
    fall(loaded.game);
    expect(depth(loaded.game)).toBe(3);
  });

  it('goes on in a save from any moment of a slam', () => {
    for (const shelf of [false, true]) {
      const g = above(14);
      if (shelf) for (const row of [GROUND, GROUND + 1]) layer(g, row, rockCell(ROCKS.findIndex(({ minDrill }) => minDrill > 1)));
      for (let i = 0; !g.rig.grounded; i++) {
        step(g, { ...NO_INPUT, down: i < 5 }, DT);
        g.events.length = 0;
        if (i % 9 > 0) continue;
        const loaded = loadGame({ getItem: () => serialize(g), setItem: () => {}, removeItem: () => {} });
        if (loaded.kind !== 'loaded') throw new Error('save did not load');
        const one = structuredClone({ y: g.rig.y, press: g.rig.press, slamming: g.rig.slamming, fallFrom: g.rig.fallFrom });
        expect(loaded.game.rig).toMatchObject(one);
        if (!loaded.game.rig.grounded) fall(loaded.game, {});
        expect(depth(loaded.game), `after ${i} steps`).toBe(shelf ? 2 : 3);
      }
    }
  });
});

it('a save knows that Down is still held from before the fall', () => {
  const g = above(14);
  g.rig.press = 'old';
  run(g, 0.2, { down: true });
  const loaded = loadGame({ getItem: () => serialize(g), setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error('save did not load');
  expect(kinds(fall(loaded.game))).not.toContain('slamReady');
});

describe('a driver who slams the whole way', () => {
  /** Flies up the shaft for so many rows and comes down with the weight, again and again. */
  function slamDown(g: Game, x: number, rows: number, seconds: number, each: () => void = () => {}): void {
    for (let t = 0; t < seconds && g.status.kind === 'active';) {
      const { y } = g.rig;
      while (g.status.kind === 'active' && g.rig.y > Math.max(-1, y - rows) && t < seconds) { run(g, DT, { up: true, left: g.rig.x > x + 0.05, right: g.rig.x < x - 0.05 }); t += DT; }
      let isUp = false;
      do {
        isUp = g.rig.vy <= 0;
        run(g, DT, { down: !isUp });
        t += DT;
      } while (g.status.kind === 'active' && !g.rig.grounded && t < seconds);
      each();
    }
  }

  it('gets no deeper with a new rig than one who digs, so echoes stay about out of reach', () => {
    const levels = Object.fromEntries(PERK_IDS.map((id) => [id, PERKS[id].levels.length]));
    const deepest = (play: (g: Game) => void): number => {
      const g = createGame(1, { ...NO_PERKS, ...levels }, 1);
      g.world.cells.fill(CELL.soil, 0, g.world.width * g.world.soilRows);
      play(g);
      expect(g.status).toEqual({ kind: 'wrecked', cause: 'fuel' });
      return g.deepestRow;
    };
    const digs = deepest((g) => { run(g, 200, { down: true }); });
    expect(digs).toBeLessThan(ECHO.firstRow + 6);
    for (const [first, rows] of [[0, 5], [20, 5], [40, 9], [60, 13], [digs - 6, 5], [digs - 4, 13]] as const) {
      const slams = deepest((g) => {
        until(g, () => g.deepestRow >= first, { down: true }, 200);
        slamDown(g, WORLD.spawnX, rows, 400);
      });
      expect(slams, `after ${first} rows, from ${rows} above`).toBeLessThanOrEqual(digs);
    }
  });

  it('always has a way home, also when a tremor follows every slam', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const g = createGame(seed, undefined, 1);
      Object.assign(g.upgrades, { drill: 1 });
      const x = 6.5 + seed * 4;
      for (let y = 0; y < 16; y++) setCell(g.world, Math.floor(x), y, CELL.empty);
      placeRig(g, x, 15);
      run(g, 1);
      const refill = (): void => { Object.assign(g.rig, { fuel: 1e9, hull: 1e9 }); };
      refill();
      slamDown(g, x, 14, 90, () => { refill(); tremor(g); });
      expect(g.deepestRow, `seed ${seed}`).toBeGreaterThan(40);
      for (let t = 0; t < 60 && g.rig.y > 0; t++) { refill(); run(g, 1, { up: true }); }
      expect(g.rig.y, `seed ${seed}`).toBeLessThanOrEqual(0);
    }
  });
});

describe('a slam on the Keeper', () => {
  /** The rig in the air over the back of the Keeper, which stands still and does nothing. */
  function over(tiles: number): Game {
    const g = plainGame(1, bossAt('keeper', 1));
    Object.assign(g.upgrades, { hull: 5, tank: 5 });
    Object.assign(g.rig, { hull: maxHull(g), fuel: 1e9 });
    placeRig(g, 20, FLOOR - 4);
    run(g, 0.1);
    const k = keeperOf(g);
    expect(k.mode).toBe('fighting');
    Object.assign(k, { attack: { kind: 'idle', left: 1e6 }, shards: [], waves: [], rocks: [] });
    g.rig.mercy = 1e9;
    placeRig(g, k.x, k.y - KEEPER.halfHeight - RIG.halfHeight - tiles);
    g.events.length = 0;
    return g;
  }

  it('hurts like a blast cap, and then it braces', () => {
    const g = over(5);
    const k = keeperOf(g);
    const events = fall(g);
    expect(events.filter((e) => e.kind === 'bossSlammed')).toEqual([{ kind: 'bossSlammed', x: g.rig.x, y: k.y - KEEPER.halfHeight }]);
    expect(keeperHealth(bossAt('keeper', 1)) - k.hp).toBeCloseTo(50, 0);
    expect(ITEMS.cap.effect).toMatchObject({ bossDamage: 50 });
    expect(k.braced).toBeCloseTo(BRACE_SECONDS, 1);
    expect(lostHull(g)).toBe(0);
    // One more while it is braced does nothing, and says why.
    placeRig(g, k.x, k.y - KEEPER.halfHeight - RIG.halfHeight - 5);
    const hp = k.hp;
    expect(fall(g, tap(0.1)).filter((e) => e.kind === 'hitWasted')).toEqual([{ kind: 'hitWasted', why: 'The Keeper is braced' }]);
    expect(k.hp).toBe(hp);
  });

  it('is off when the boss falls before the rig lands', () => {
    const g = over(9);
    until(g, () => g.rig.slamming, { down: true });
    hurtKeeper(g, keeperOf(g), 1e6);
    g.events.length = 0;
    expect([g.status.kind, g.rig.slamming]).toEqual(['won', false]);
    const events = run(g, 3, { down: true });
    expect(kinds(events)).toContain('landed');
    expect(kinds(events)).not.toContain('slamReady');
    expect(reasons(events)).toEqual([]);
  });

  it('does nothing to a boss that does not fight', () => {
    for (const bossNumber of [1, 2]) for (const mode of ['asleep', 'fallen'] as const) {
      const g = plainGame(1, bossNumber);
      g.boss.mode = mode;
      slamBoss(g, FLOOR);
      expect(g.events).toEqual([]);
    }
  });

  it('does nothing without the fall', () => {
    const g = over(2.5);
    expect(kinds(fall(g))).not.toContain('bossSlammed');
  });
});
