import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { GALLERY, JOB_KINDS, JOB_LEVEL, JOB_OPENS, SURVEY, type JobKind } from '../src/data/jobs';
import { ORES } from '../src/data/ores';
import { PARTS } from '../src/data/parts';
import { pointerTargets } from '../src/render/pointers';
import { sellAll } from '../src/sim/game';
import { acceptJob, collectJob, describeJob, describeProgress, dropJob, heldForDelivery, isJobReady, jobLabel, lookOf, opensAtMeters, refreshBoard, rollJob, type Job } from '../src/sim/jobs';
import { loadGame, serialize } from '../src/sim/save';
import { baySize, createGame, depthMeters, maxFuel, type Game } from '../src/sim/state';
import { CELL, isDiggable, oreCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, reachableCells, setCell } from '../src/sim/world';
import { finishJob, plainGame, putInCell, run } from './helpers';

type JobOf<K extends JobKind> = Extract<Job, { kind: K }>;
const isKind = <K extends JobKind>(job: Job, kind: K): job is JobOf<K> => job.kind === kind;

/** An offer for a driver who has reached some level. */
function offer<K extends JobKind>(g: Game, kind: K, level: number): JobOf<K> {
  g.jobLevels[kind] = level;
  const job = rollJob(g, kind);
  if (!isKind(job, kind)) throw new Error('wrong kind');
  return job;
}

const offers = <K extends JobKind>(g: Game, kind: K, level: number, count = 30): JobOf<K>[] =>
  Array.from({ length: count }, () => offer(g, kind, level));

/** A rig with every part at one tier. */
function rigged(g: Game, tier: number, deepestRow: number): Game {
  for (const id of ['drill', 'hull', 'engine', 'tank', 'cooling', 'bay'] as const) g.upgrades[id] = tier;
  g.deepestRow = deepestRow;
  g.rig.fuel = maxFuel(g);
  return g;
}

/** Repeats a step until something is true. A test that never gets there fails instead of hanging. */
function until(done: () => boolean, step: () => void): void {
  for (let i = 0; !done(); i++) {
    if (i > 5_000) throw new Error('it never happened');
    step();
  }
}

function dropAll(g: Game): void {
  for (const kind of JOB_KINDS) dropJob(g, kind);
}

const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / values.length;
const spread = (values: readonly number[]): number => Math.max(...values) - Math.min(...values);
const rowsOf = (job: JobOf<'survey'>): number[] => job.markers.map((m) => m.row);
const columnsOf = (job: JobOf<'survey'>): number[] => job.markers.map((m) => m.x);
const past = (level: number): number => (20 * Math.max(0, level - 4)) / 6;

describe('job levels', () => {
  it('come once each for the kind you collect, and end after the last one', () => {
    for (const kind of JOB_KINDS) {
      const g = createGame(1);
      g.deepestRow = 500;
      const others = JOB_KINDS.filter((k) => k !== kind);
      for (let level = 1; level <= JOB_LEVEL.max; level++) {
        expect(g.jobLevels[kind]).toBe(level);
        const job = g.jobs.find((j) => j.kind === kind);
        if (!job) throw new Error(`no ${kind} at level ${level}`);
        finishJob(g, job);
        expect(collectJob(g, kind)).toBe(job.pay);
        expect(collectJob(g, kind)).toBe(0);
        sellAll(g);
        refreshBoard(g);
      }
      expect(jobLabel(g, kind)).toContain('finished');
      expect(others.map((k) => g.jobLevels[k])).toEqual([1, 1]);
      expect(g.stats.jobsDone).toBe(JOB_LEVEL.max);
      for (let i = 0; i < 5; i++) {
        g.stats.trips += 1;
        refreshBoard(g);
        dropJob(g, kind);
        expect(g.jobs.map((j) => j.kind).sort()).toEqual([...others].sort());
      }
      const loaded = reload(g);
      refreshBoard(loaded);
      expect(loaded.jobs.map((j) => j.kind).sort()).toEqual([...others].sort());
    }
  });

  it('stay the same when you take or drop a job', () => {
    const g = createGame(1);
    for (const kind of JOB_KINDS) {
      acceptJob(g, kind);
      dropJob(g, kind);
      expect(collectJob(g, kind)).toBe(0);
    }
    expect(Object.values(g.jobLevels)).toEqual([1, 1, 1]);
    g.jobLevels.survey = 4;
    expect(jobLabel(g, 'survey')).toBe('Survey, 4 of 10');
  });
});

describe('the next level', () => {
  it('waits until the driver has been deep enough for it, and then stays open', () => {
    for (const kind of JOB_KINDS) {
      const g = createGame(2);
      const isPosted = (): boolean => {
        refreshBoard(g);
        return g.jobs.some((job) => job.kind === kind);
      };
      for (let level = 1; level <= JOB_LEVEL.max; level++) {
        const row = JOB_OPENS[kind][level - 1] ?? Infinity;
        if (row > 0) {
          g.deepestRow = row - 1;
          expect(isPosted(), `${kind} ${level}`).toBe(false);
          expect(opensAtMeters(g, kind)).toBe(row * 5);
          expect(loadedJobs(g)).not.toContain(kind);
        }
        g.deepestRow = Math.max(g.deepestRow, row);
        expect(isPosted(), `${kind} ${level}`).toBe(true);
        expect(opensAtMeters(g, kind)).toBeNull();
        dropJob(g, kind);
        const job = g.jobs.find((j) => j.kind === kind);
        if (!job) throw new Error(`${kind} ${level} did not come back`);
        finishJob(g, job);
        collectJob(g, kind);
        sellAll(g);
      }
      expect(opensAtMeters(g, kind)).toBeNull();
    }
  });

  it('opens when the depth on the screen is what the board says', () => {
    const g = plainGame();
    g.jobLevels.survey = 4;
    const meters = opensAtMeters(g, 'survey') ?? 0;
    putInCell(g, 20, meters / 5 - 2);
    run(g, 0.1);
    expect(opensAtMeters(g, 'survey')).toBe(meters);
    putInCell(g, 20, meters / 5 - 1);
    run(g, 0.1);
    expect(depthMeters(g)).toBe(meters);
    expect(opensAtMeters(g, 'survey')).toBeNull();
  });

  it('is open from the start three times, then opens further and further down, one kind at a time', () => {
    const rows = JOB_KINDS.flatMap((kind) => {
      expect(JOB_OPENS[kind]).toHaveLength(JOB_LEVEL.max);
      expect(JOB_OPENS[kind].slice(0, 4).map((row) => row > 0)).toEqual([false, false, false, true]);
      return JOB_OPENS[kind].slice(3);
    }).sort((a, b) => a - b);
    expect(new Set(rows).size).toBe(rows.length);
    expect(rows.at(-1)).toBeGreaterThan(430);
    expect(rows.at(-1)).toBeLessThan(WORLD.soilRows - 40);
    rows.forEach((row, i) => { if (i > 0) expect(row - (rows[i - 1] ?? 0)).toBeLessThanOrEqual(50); });
  });
});

describe('harder jobs', () => {
  it('lie deeper with every step, and go below the deepest row from level 5', () => {
    const g = rigged(plainGame(), 5, 200);
    const depth = [1, 4, 7, 10].map((level) => ({
      level,
      survey: offers(g, 'survey', level).map((job) => Math.max(...rowsOf(job))),
      gallery: offers(g, 'gallery', level).map((job) => job.fromRow + GALLERY.rows - 1),
    }));
    for (const [i, { level, survey, gallery }] of depth.entries()) {
      for (const row of [...survey, ...gallery]) expect(row, `level ${level}`).toBeLessThanOrEqual(200 + past(level));
      if (level > JOB_LEVEL.lastAbove) for (const row of survey) expect(row, `level ${level}`).toBeGreaterThan(200);
      const before = depth[i - 1];
      if (!before) continue;
      expect(mean(survey)).toBeGreaterThan(mean(before.survey));
      expect(mean(gallery)).toBeGreaterThan(mean(before.gallery));
    }
    expect(Math.max(...offers(g, 'survey', 10, 60).flatMap(rowsOf))).toBeGreaterThan(214);
  });

  it('ask a survey for more markers, further apart, at different depths', () => {
    const g = rigged(plainGame(), 5, 200);
    const [first, middle, last] = [1, 5, 10].map((level) => offers(g, 'survey', level, 60));
    if (!first || !middle || !last) throw new Error('no offers');
    expect([first, middle, last].map((jobs) => new Set(jobs.map((job) => job.markers.length)))).toEqual([new Set([3]), new Set([5]), new Set([7])]);
    for (const job of last) {
      expect(spread(columnsOf(job))).toBeGreaterThanOrEqual(34);
      expect(new Set(job.markers.map((m) => m.row * WORLD.width + m.x)).size).toBe(7);
      if (job.shape !== 'line') expect(spread(rowsOf(job))).toBeGreaterThanOrEqual(12);
    }
    expect(mean(middle.map((job) => spread(columnsOf(job))))).toBeGreaterThan(mean(first.map((job) => spread(columnsOf(job)))) + 5);
  });

  it('ask a gallery for more columns than a shaft or a block has', () => {
    const g = rigged(plainGame(), 5, 200);
    for (const job of offers(g, 'gallery', 1)) expect(job.width).toBeGreaterThanOrEqual(7);
    for (const job of offers(g, 'gallery', 10)) {
      expect(job.width).toBeGreaterThanOrEqual(24);
      expect(job.tiles).toBeGreaterThanOrEqual(job.width);
    }
  });

  it('ask for two ores from level 4, a common one and one from further down, in one load', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const g = rigged(createGame(seed), 3, 200);
      for (const job of offers(g, 'delivery', 3, 5)) expect(job.second).toBeUndefined();
      for (const level of [4, 10]) {
        for (const job of offers(g, 'delivery', level, 5)) {
          if (!job.second) throw new Error('one ore');
          expect(job.units + job.second.units).toBeLessThan(baySize(g));
          expect(ORES[job.second.ore]?.rows[1]).toBeGreaterThan(ORES[job.ore]?.rows[1] ?? Infinity);
          // The first ore is common in ground the driver knows, but not only far above it.
          expect(ORES[job.ore]?.rows[1]).toBeGreaterThanOrEqual(0.4 * 200);
        }
      }
      expect(mean(offers(g, 'delivery', 10, 10).map((job) => job.units + (job.second?.units ?? 0)))).toBeGreaterThan(15);
    }
  });

  it('pay more at a higher level', () => {
    const g = rigged(createGame(3), 3, 200);
    for (const kind of JOB_KINDS) {
      const pay = [1, 4, 7, 10].map((level) => mean(offers(g, kind, level, 40).map((job) => job.pay)));
      for (const [i, value] of pay.entries()) if (i > 0) expect(value, `${kind} ${pay.join(' ')}`).toBeGreaterThan(pay[i - 1] ?? Infinity);
    }
  });

  it('pay for more markers, columns, and tiles in the same ground', () => {
    const g = rigged(plainGame(), 5, 0);
    // In a new game the first jobs lie in the same rows at levels 1 to 4, where one ore is worth about the same.
    for (const kind of ['survey', 'gallery'] as const) {
      expect(mean(offers(g, kind, 4, 60).map((job) => job.pay))).toBeGreaterThan(mean(offers(g, kind, 1, 60).map((job) => job.pay)) * 1.05);
    }
  });
});

describe('two offers in a row', () => {
  it('never look alike', () => {
    for (const [tier, deepest, level] of [[0, 20, 1], [2, 110, 5], [4, 320, 8], [5, 450, 10]] as const) {
      for (let seed = 1; seed <= 3; seed++) {
        const g = rigged(createGame(seed), tier, deepest);
        for (const kind of JOB_KINDS) g.jobLevels[kind] = level;
        for (let i = 0; i < 12; i++) {
          const before = [...g.jobs];
          g.stats.trips += 1;
          refreshBoard(g);
          for (const [at, job] of g.jobs.entries()) {
            const old = before[at];
            if (!old || old.kind !== job.kind) throw new Error('the board changed its order');
            if (job.kind === 'gallery') expect(Math.abs(lookOf(job) - lookOf(old)), `gallery ${tier}`).toBeGreaterThanOrEqual(GALLERY.shift);
            // The first rows hold enough of one ore only.
            else if (job.kind === 'survey' || deepest > 20) expect(lookOf(job), `${job.kind} ${tier} ${i}`).not.toBe(lookOf(old));
          }
        }
      }
    }
  });

  it('differ also across a wait for an empty bay and a reload', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = rigged(createGame(seed), 2, 110);
      refreshBoard(g);
      const job = g.jobs.find((j) => j.kind === 'delivery');
      if (job?.kind !== 'delivery') throw new Error('no delivery');
      acceptJob(g, 'delivery');
      g.cargo[job.ore] = job.units;
      g.cargo[9] = 1;
      expect(collectJob(g, 'delivery')).toBe(job.pay);
      const loaded = reload(g);
      expect(loaded.jobLooks).toEqual(g.jobLooks);
      sellAll(loaded);
      refreshBoard(loaded);
      const next = loaded.jobs.find((j) => j.kind === 'delivery');
      if (next?.kind !== 'delivery') throw new Error('no delivery');
      expect(next.ore).not.toBe(job.ore);
    }
  });

  it('come in every shape', () => {
    const g = rigged(plainGame(), 5, 200);
    g.jobLooks.survey = -1;
    expect(new Set(offers(g, 'survey', 6, 80).map((job) => job.shape))).toEqual(new Set(['line', 'slope', 'zigzag', 'sides']));
    for (const job of offers(g, 'survey', 10, 80)) {
      const rows = rowsOf(job);
      const xs = columnsOf(job);
      const turns = rows.filter((row, i) => i > 0 && i < rows.length - 1 && (row - (rows[i - 1] ?? 0)) * (row - (rows[i + 1] ?? 0)) > 0).length;
      const gap = Math.max(...xs.map((x, i) => x - (xs[i - 1] ?? x)));
      if (job.shape === 'line') expect(spread(rows)).toBeLessThanOrEqual(2 * SURVEY.nudge);
      if (job.shape === 'slope') expect(turns).toBe(0);
      if (job.shape === 'zigzag') expect(turns).toBe(5);
      if (job.shape === 'sides') expect(gap).toBeGreaterThanOrEqual(10);
    }
  });
});

describe('jobs you can always do', () => {
  it('lie where the drill gets to, away from magma and gas, also below the deepest row', () => {
    for (let seed = 1; seed <= 10; seed++) {
      for (const [tier, deepest] of [[2, 110], [4, 330], [5, 470]] as const) {
        const g = rigged(createGame(seed), tier, deepest);
        const reachable = reachableCells(g.world, tier, WORLD.soilRows - 1);
        for (const job of offers(g, 'survey', 10, 4)) {
          for (const m of job.markers) {
            expect(reachable.has(m.row * WORLD.width + m.x), `marker ${m.x}, ${m.row}`).toBe(true);
            expect(['soil', 'ore', 'empty']).toContain(tileOf(getCell(g.world, m.x, m.row)).kind);
          }
        }
        for (const job of offers(g, 'gallery', 10, 4)) {
          const good: number[] = [];
          for (let y = job.fromRow; y < job.fromRow + GALLERY.rows; y++) {
            for (let x = 0; x < WORLD.width; x++) {
              const tile = tileOf(getCell(g.world, x, y));
              if (reachable.has(y * WORLD.width + x) && tile.kind !== 'magma' && tile.kind !== 'gas' && isDiggable(tile, tier)) good.push(x);
            }
          }
          expect(good.length).toBeGreaterThanOrEqual(job.tiles * 2);
          expect(new Set(good).size).toBeGreaterThan(job.width);
        }
        for (const job of offers(g, 'delivery', 10, 4)) {
          for (const load of job.second ? [job, job.second] : [job]) {
            const left = [...reachable].filter((i) => i < (deepest + 21) * WORLD.width && g.world.cells[i] === oreCell(load.ore)).length;
            expect(left, `ore ${load.ore}`).toBeGreaterThanOrEqual(load.units * 2);
          }
        }
      }
    }
  });

  it('fall back to a higher place above rock that the drill cannot cut', () => {
    const g = rigged(createGame(2), 3, 200);
    g.upgrades.drill = 1;
    for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, 200, rockCell(0));
    for (const job of offers(g, 'survey', 10, 40)) for (const row of rowsOf(job)) expect(row).toBeLessThan(200);
    for (const job of offers(g, 'gallery', 10, 40)) expect(job.fromRow).toBeLessThan(200);
  });

  it('never put a gallery over magma or gas', () => {
    const g = rigged(plainGame(), 5, 60);
    for (let y = 1; y < 90; y++) for (let x = 0; x < WORLD.width; x++) if (y < 40 || y > 46) setCell(g.world, x, y, y % 2 ? CELL.magma : CELL.gas);
    for (const job of offers(g, 'gallery', 6)) {
      expect(job.fromRow).toBeGreaterThan(40 - GALLERY.rows);
      expect(job.fromRow).toBeLessThanOrEqual(46);
    }
  });

  it('leave room for a mistake in a gallery', () => {
    const g = rigged(plainGame(), 5, 60);
    const clear = (keep: (x: number, y: number) => boolean): void => {
      for (let y = 1; y < 90; y++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, y, keep(x, y) ? CELL.soil : CELL.empty);
    };
    clear((x) => x < 28);
    for (const job of offers(g, 'gallery', 10, 60)) expect(job.width).toBeLessThanOrEqual(28 - GALLERY.spareColumns);
    clear((_, y) => y % 6 < 2);
    for (const job of offers(g, 'gallery', 10, 60)) expect(job.tiles).toBeLessThanOrEqual(40);
  });

  it('fit a small bay at every level', () => {
    const g = rigged(createGame(3), 0, 60);
    for (const level of [1, 4, 10]) for (const { units, second } of offers(g, 'delivery', level)) expect(units + (second?.units ?? 0)).toBeLessThanOrEqual(baySize(g) - 2);
  });

  it('never put two markers in one place, however few places are left', () => {
    const g = rigged(plainGame(), 0, 0);
    const good = [[3, 5], [20, 9], [31, 12]] as const;
    for (let y = 1; y < 30; y++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, y, good.some(([gx, gy]) => gx === x && gy === y) ? CELL.soil : CELL.magma);
    for (const job of offers(g, 'survey', 1)) expect(job.markers.map((m) => [m.x, m.row]).sort()).toEqual([...good].map((spot) => [...spot]).sort());
  });
});

describe('a line of jobs that cannot get stuck', () => {
  /** Clears the ground down to a row, apart from some cells. */
  function clear(g: Game, lastRow: number, keep: readonly (readonly [x: number, y: number, code: number])[] = []): void {
    for (let y = 1; y <= lastRow; y++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, y, CELL.empty);
    for (const [x, y, code] of keep) setCell(g.world, x, y, code);
  }

  const everything = WORLD.soilRows - 1;

  it('asks for no more than what is left', () => {
    const g = rigged(plainGame(), 0, 60);
    clear(g, 90, [[4, 12, oreCell(1)], [5, 12, CELL.soil], [30, 14, CELL.soil]]);
    for (const level of [1, 6, 10]) {
      expect(offer(g, 'delivery', level)).toMatchObject({ ore: 1, units: 1 });
      expect(offer(g, 'gallery', level)).toMatchObject({ tiles: 3, width: 3 });
    }
  });

  it('looks further down when all the ground close by is gone', () => {
    const g = rigged(plainGame(), 0, 60);
    clear(g, 299);
    for (let x = 0; x < 20; x++) setCell(g.world, x, 310, oreCell(4));
    expect(offer(g, 'delivery', 3)).toMatchObject({ ore: 4, units: 4 });
    const { fromRow, tiles, width } = offer(g, 'gallery', 3);
    expect(fromRow + GALLERY.rows - 1).toBeGreaterThanOrEqual(300);
    expect([tiles, width]).toEqual([16, 8]);
  });

  it('goes on through all ten levels on a map with nothing left at all', () => {
    const g = rigged(plainGame(), 3, 500);
    clear(g, everything);
    dropAll(g);
    for (let i = 0; i < JOB_LEVEL.max; i++) {
      for (const kind of ['delivery', 'gallery'] as const) {
        acceptJob(g, kind);
        expect(collectJob(g, kind), `${kind} ${i}`).toBeGreaterThan(0);
      }
      const survey = g.jobs.find((job) => job.kind === 'survey');
      if (survey?.kind !== 'survey') throw new Error('no survey');
      acceptJob(g, 'survey');
      for (const m of survey.markers) {
        putInCell(g, m.x, m.row);
        run(g, 0.05);
      }
      expect(collectJob(g, 'survey')).toBeGreaterThan(0);
    }
    expect(g.jobs).toEqual([]);
    expect(Object.values(g.jobLevels)).toEqual([11, 11, 11]);
  });

  it('offers something else after you drop a job that got impossible', () => {
    const g = rigged(createGame(6), 2, 100);
    dropAll(g);
    for (const kind of JOB_KINDS) acceptJob(g, kind);
    const [gallery, delivery] = [g.jobs.find((j) => j.kind === 'gallery'), g.jobs.find((j) => j.kind === 'delivery')];
    if (gallery?.kind !== 'gallery' || delivery?.kind !== 'delivery') throw new Error('no jobs');
    // Blast the whole band, and every unit of the ore.
    for (let y = gallery.fromRow; y < gallery.fromRow + GALLERY.rows; y++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, y, CELL.empty);
    g.world.cells.forEach((code, i) => { if (code === oreCell(delivery.ore)) g.world.cells[i] = CELL.empty; });
    dropAll(g);
    const next = g.jobs.find((j) => j.kind === 'delivery');
    const band = g.jobs.find((j) => j.kind === 'gallery');
    if (next?.kind !== 'delivery' || band?.kind !== 'gallery') throw new Error('no jobs');
    const reachable = reachableCells(g.world, 2, everything);
    expect([...reachable].filter((i) => g.world.cells[i] === oreCell(next.ore)).length).toBeGreaterThanOrEqual(next.units);
    const left = [...reachable].filter((i) => i >= band.fromRow * WORLD.width && i < (band.fromRow + GALLERY.rows) * WORLD.width && isDiggable(tileOf(g.world.cells[i] ?? 0), 2));
    expect(left.length).toBeGreaterThanOrEqual(band.tiles);
    expect(Object.values(g.jobLevels)).toEqual([1, 1, 1]);
  });
});

describe('one tank', () => {
  /** Liters to fly down an open shaft to a row and back up to the grass, with half a load. */
  function flightFuel(g: Game, row: number): number {
    for (let y = 0; y <= row; y++) setCell(g.world, 39, y, CELL.empty);
    putInCell(g, 39, 0);
    const { fuel } = g.rig;
    // Rustbloom weighs 1.
    g.cargo[0] = (PARTS.engine.tiers[g.upgrades.engine]?.value ?? 0) / 2;
    until(() => g.rig.y > row, () => run(g, 0.1, { up: g.rig.vy > 8 }));
    until(() => g.rig.y < 0, () => run(g, 0.05, { up: true }));
    g.cargo[0] = 0;
    return fuel - g.rig.fuel;
  }

  it('is enough for the jobs of a cheap rig that dived to 2,000 m once', () => {
    for (const level of [1, 5, 10]) {
      const g = rigged(plainGame(), 0, 400);
      const surveys = offers(g, 'survey', level);
      const galleries = offers(g, 'gallery', level);
      const lowest = Math.max(...surveys.flatMap(rowsOf), ...galleries.map((job) => job.fromRow + GALLERY.rows));
      expect(lowest).toBeGreaterThan(20);
      expect(new Set(surveys.map((job) => job.shape)).size).toBeGreaterThan(1);
      expect(flightFuel(g, lowest)).toBeLessThan(maxFuel(g) * 0.5);
    }
  });

  it('lasts for the way down, a whole gallery, and the way home', () => {
    for (const [tier, deepest] of [[0, 400], [1, 90], [2, 160]] as const) {
      const g = rigged(plainGame(), tier, deepest);
      const job = offer(g, 'gallery', 10);
      job.accepted = true;
      g.jobs.splice(0, g.jobs.length, job);
      g.rig.fuel = maxFuel(g);
      const flight = flightFuel(g, job.fromRow + GALLERY.rows);
      putInCell(g, 1, job.fromRow);
      g.rig.fuel = maxFuel(g) - flight;
      until(() => isJobReady(g, job) || g.status.kind !== 'active', () => {
        const row = Math.floor(g.rig.y) - job.fromRow;
        const atEnd = row % 2 === 0 ? g.rig.x > 37 : g.rig.x < 2;
        run(g, 0.05, { down: atEnd, right: !atEnd && row % 2 === 0, left: !atEnd && row % 2 === 1 });
      });
      expect(g.status.kind).toBe('active');
    }
  });

  it('brings deeper and bigger jobs when it holds more', () => {
    const g = rigged(plainGame(), 0, 400);
    const small = offers(g, 'survey', 10);
    g.upgrades.tank = 5;
    g.upgrades.drill = 4;
    const large = offers(g, 'survey', 10);
    expect(mean(large.flatMap(rowsOf))).toBeGreaterThan(mean(small.flatMap(rowsOf)) + 200);
    expect(mean(large.map((job) => job.markers.length))).toBeGreaterThan(mean(small.map((job) => job.markers.length)));
  });
});

describe('a gallery', () => {
  function digging(width: number, tiles: number): { g: Game; job: JobOf<'gallery'> } {
    const g = plainGame();
    const job: JobOf<'gallery'> = { kind: 'gallery', fromRow: 20, tiles, width, dug: 0, columns: [], pay: 100, accepted: true };
    g.jobs.splice(0, g.jobs.length, job);
    return { g, job };
  }

  it('is not done with enough tiles in too few columns', () => {
    const { g, job } = digging(4, 6);
    putInCell(g, 10, 19);
    const texts: string[] = [];
    const drive = (seconds: number, input: object): void => {
      g.rig.fuel = 10;
      texts.push(...run(g, seconds, input).flatMap((e) => (e.kind === 'job' && !e.text.includes('get home') ? [e.text] : [])));
    };
    until(() => job.dug >= 6, () => drive(0.1, { down: true }));
    expect(isJobReady(g, job)).toBe(false);
    expect(describeProgress(g, job)).toBe('6 of 6 tiles, 1 of 4 columns');
    run(g, 1);
    putInCell(g, 20, 22);
    until(() => isJobReady(g, job), () => drive(0.1, { right: true }));
    expect(job.columns).toEqual([10, 21, 22, 23]);
    expect(texts).toEqual(['5 of 6 tiles, 1 of 4 columns', '6 of 6 tiles, 1 of 4 columns', '6 of 6 tiles, 2 of 4 columns', '6 of 6 tiles, 3 of 4 columns', 'Job done. Collect at the board.']);
  });

  it('starts over with its columns after you drop it', () => {
    const { g, job } = digging(4, 6);
    job.dug = 5;
    job.columns.push(3, 4);
    dropJob(g, 'gallery');
    expect(g.jobs.find((j) => j.kind === 'gallery')).toMatchObject({ dug: 0, columns: [], accepted: false });
  });
});

describe('a delivery of two ores', () => {
  it('holds back both, needs both, and takes both', () => {
    const g = createGame(1);
    const job: JobOf<'delivery'> = { kind: 'delivery', ore: 1, units: 3, second: { ore: 2, units: 2 }, pay: 900, accepted: true };
    g.jobs.splice(0, g.jobs.length, job);
    Object.assign(g.cargo, { 1: 4, 2: 1 });
    expect(describeProgress(g, job)).toBe('3 of 3 and 1 of 2');
    expect(collectJob(g, 'delivery')).toBe(0);
    g.cargo[2] = 3;
    expect([heldForDelivery(g, 1), heldForDelivery(g, 2), heldForDelivery(g, 0)]).toEqual([3, 2, 0]);
    expect(sellAll(g)).toBe((ORES[1]?.value ?? 0) + (ORES[2]?.value ?? 0));
    expect(collectJob(g, 'delivery')).toBe(900);
    expect([g.cargo[1], g.cargo[2]]).toEqual([0, 0]);
  });

  it('says which ores it wants and where the deeper one starts', () => {
    const { title, detail } = describeJob({ kind: 'delivery', ore: 1, units: 3, second: { ore: 3, units: 2 }, pay: 900, accepted: true });
    expect(title).toBe('Deliver 3 Saltglass and 2 Moonmilk');
    expect(detail).toContain('Moonmilk starts at 325 m.');
  });
});

describe('arrows', () => {
  it('point at the three nearest markers of a large survey, and at the next one when those are reached', () => {
    const g = plainGame();
    const markers = [2, 8, 14, 20, 26, 32, 38].map((x) => ({ x, row: 40, reached: false }));
    g.jobs.splice(0, g.jobs.length, { kind: 'survey', shape: 'line', markers, pay: 100, accepted: true });
    putInCell(g, 2, 10);
    const targets = (): number[] => pointerTargets(g).map((t) => Math.round(t.dx) + 2);
    expect(targets()).toEqual([2, 8, 14]);
    for (const m of markers.slice(0, 2)) m.reached = true;
    expect(targets()).toEqual([14, 20, 26]);
  });
});

function reload(g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  edit(data);
  const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`save did not load: ${loaded.kind === 'broken' ? loaded.reason : loaded.kind}`);
  return loaded.game;
}

describe('job levels in a save', () => {
  it('come back with the jobs, their shapes, and their progress', () => {
    const g = rigged(createGame(4), 3, 200);
    Object.assign(g.jobLevels, { delivery: 4, survey: 7, gallery: 9 });
    g.stats.trips += 1;
    refreshBoard(g);
    acceptJob(g, 'gallery');
    const gallery = g.jobs.find((j) => j.kind === 'gallery');
    if (gallery?.kind !== 'gallery') throw new Error('no gallery');
    gallery.dug = 3;
    gallery.columns.push(7, 8);
    const loaded = reload(g);
    expect(loaded.jobs).toEqual(g.jobs);
    expect(loaded.jobLevels).toEqual({ delivery: 4, survey: 7, gallery: 9 });
    expect(loaded.jobLooks).toEqual(g.jobLooks);
  });

  it('start at 1 in a save from before them, which keeps its jobs and progress', () => {
    const g = reload(createGame(4), (data) => {
      delete data['jobLevels'];
      delete data['jobLooks'];
      data['stats'] = { tilesDug: 90, oreSold: 9, earned: 900, trips: 3, jobsDone: 7, jobPay: 500 };
      data['jobs'] = [
        { kind: 'delivery', ore: 1, units: 4, pay: 300, accepted: true },
        { kind: 'survey', markers: [{ x: 4, row: 9, reached: true }, { x: 12, row: 9, reached: false }], pay: 450, accepted: true },
        { kind: 'gallery', fromRow: 9, tiles: 16, dug: 15, pay: 380, accepted: true },
      ];
    });
    expect(Object.values(g.jobLevels)).toEqual([1, 1, 1]);
    expect(g.stats.jobsDone).toBe(7);
    expect(g.jobLooks).toEqual({ delivery: 1, survey: -1, gallery: 9 });
    expect(describeProgress(g, g.jobs[2] ?? noJob())).toBe('15 of 16 tiles');
    expect(describeJob(g.jobs[1] ?? noJob()).title).toBe('Survey 2 markers');
    g.deepestRow = 400;
    g.jobLevels.survey = 9;
    dropJob(g, 'survey');
    expect(g.jobs.some((job) => job.kind === 'survey')).toBe(true);
    g.jobLevels.survey = 1;
    // The last tile may lie in any column.
    putInCell(g, 20, 10);
    until(() => g.stats.tilesDug > 90, () => run(g, 0.05, { down: true }));
    expect(collectJob(g, 'gallery')).toBe(380);
    expect(g.jobLevels.gallery).toBe(2);
  });

  it('are repaired or refused when they make no sense', () => {
    const g = rigged(createGame(4), 3, 200);
    const odd = reload(g, (data) => {
      data['jobLevels'] = { delivery: 0, survey: 99, gallery: 2.7 };
      data['jobs'] = [{ kind: 'gallery', fromRow: 9, tiles: 16, dug: 5, width: 8, columns: [3, 3, 99, -1, 'x', 4.5, 5], pay: 380, accepted: true }];
    });
    expect(odd.jobLevels).toEqual({ delivery: 1, survey: 11, gallery: 2 });
    expect(odd.jobs[0]).toMatchObject({ columns: [3, 5] });
    const survey = { kind: 'survey', markers: [], pay: 1, accepted: false, shape: 'spiral' };
    expect(() => reload(g, (data) => { data['jobs'] = [survey]; })).toThrow('survey shape');
    expect(() => reload(g, (data) => { data['jobs'] = [{ kind: 'delivery', ore: 1, units: 2, second: 5, pay: 1 }]; })).toThrow('second');
    expect(() => reload(g, (data) => { data['jobLevels'] = 3; })).toThrow('jobLevels');
    expect(() => reload(g, (data) => { data['jobLevels'] = { delivery: 1, survey: 11, gallery: 1 }; })).toThrow('finished');
  });
});

function loadedJobs(g: Game): JobKind[] {
  const loaded = reload(g);
  refreshBoard(loaded);
  return loaded.jobs.map((job) => job.kind);
}

function noJob(): never {
  throw new Error('no job');
}
