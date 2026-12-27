import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { BUILDINGS } from '../src/data/buildings';
import { GALLERY, JOB_KINDS, type JobKind } from '../src/data/jobs';
import { ORES } from '../src/data/ores';
import { sellAll } from '../src/sim/game';
import { acceptJob, collectJob, dropJob, heldForDelivery, isJobReady, jobProgress, refreshBoard, rollJob, type Job, type Marker } from '../src/sim/jobs';
import { loadGame, serialize, type SaveStore } from '../src/sim/save';
import { baySize, createGame, type Game } from '../src/sim/state';
import { CELL, isDiggable, oreCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, oreValueAt, setCell } from '../src/sim/world';
import { plainGame, putInCell, run } from './helpers';

function jobOf<K extends JobKind>(g: Game, kind: K): Extract<Job, { kind: K }> {
  const job = g.jobs.find((j): j is Extract<Job, { kind: K }> => j.kind === kind);
  if (!job) throw new Error(`no ${kind} job on the board`);
  return job;
}

const storeWith = (text: string): SaveStore => ({ getItem: () => text, setItem: () => {}, removeItem: () => {} });

function reload(g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  edit(data);
  const loaded = loadGame(storeWith(JSON.stringify(data)));
  if (loaded.kind !== 'loaded') throw new Error(`save did not load: ${loaded.kind}`);
  return loaded.game;
}

describe('job offers', () => {
  it('posts one job of each kind in a new game, close to the surface', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const g = createGame(seed);
      expect(g.jobs.map((j) => j.kind)).toEqual([...JOB_KINDS]);
      expect(jobOf(g, 'gallery').fromRow).toBeLessThanOrEqual(14);
      for (const m of jobOf(g, 'survey').markers) expect(m.row).toBeLessThanOrEqual(17);
    }
  });

  it('never sends the driver below the deepest row reached', () => {
    for (const deepest of [40, 150, 300, WORLD.soilRows]) {
      const g = createGame(deepest);
      g.deepestRow = deepest;
      // A gallery low enough to break the rule is rare, and the search takes longer the deeper it goes.
      for (let i = 0; i < (deepest === 40 ? 300 : 40); i++) {
        const survey = rollJob(g, 'survey');
        const gallery = rollJob(g, 'gallery');
        if (survey.kind !== 'survey' || gallery.kind !== 'gallery') throw new Error('wrong kind');
        for (const m of survey.markers) expect(m.row).toBeLessThanOrEqual(deepest);
        expect(gallery.fromRow + GALLERY.rows - 1).toBeLessThanOrEqual(deepest);
      }
    }
  });

  it('keeps jobs in the lower part of what the driver has seen', () => {
    const g = plainGame();
    g.upgrades.tank = 5;
    g.deepestRow = 300;
    for (let i = 0; i < 60; i++) {
      const survey = rollJob(g, 'survey');
      const gallery = rollJob(g, 'gallery');
      if (survey.kind !== 'survey' || gallery.kind !== 'gallery') throw new Error('wrong kind');
      for (const m of survey.markers) expect(m.row).toBeGreaterThanOrEqual(300 * 0.4 - 3);
      expect(gallery.fromRow).toBeGreaterThanOrEqual(300 * 0.4);
    }
  });

  it('keeps survey markers out of magma and gas', () => {
    const g = plainGame();
    g.deepestRow = 80;
    for (let y = 20; y <= 90; y++) for (let x = 0; x < WORLD.width; x++) if ((x + y) % 3) setCell(g.world, x, y, (x + y) % 3 === 1 ? CELL.magma : CELL.gas);
    for (let i = 0; i < 40; i++) {
      const job = rollJob(g, 'survey');
      if (job.kind !== 'survey') throw new Error('wrong kind');
      for (const m of job.markers) expect(tileOf(getCell(g.world, m.x, m.row)).kind).toBe('soil');
    }
  });

  it('spreads survey markers across the map', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const xs = jobOf(createGame(seed), 'survey').markers.map((m) => m.x);
      expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(12);
    }
  });

  it('never puts a marker where rock closes it off from the driver', () => {
    const g = plainGame();
    g.deepestRow = 80;
    const inRoom = (x: number, row: number): boolean => x < 24 && row > 25 && row < 75;
    // One wall of boulders around the left part of the map, and loose boulders everywhere else.
    for (let y = 25; y <= 75; y++) for (let x = 0; x <= 24; x++) if (!inRoom(x, y) || x === 24) setCell(g.world, x, y, rockCell(0));
    for (let y = 25; y <= 75; y += 2) for (let x = 26; x < WORLD.width; x += 2) setCell(g.world, x, y, rockCell(0));
    const markers = (drill: number): readonly Marker[] => {
      g.upgrades.drill = drill;
      return Array.from({ length: 80 }, () => rollJob(g, 'survey')).flatMap((job) => (job.kind === 'survey' ? job.markers : []));
    };
    for (const m of markers(1)) {
      expect(inRoom(m.x, m.row), `marker at ${m.x}, ${m.row}`).toBe(false);
      expect(tileOf(getCell(g.world, m.x, m.row)).kind).not.toBe('rock');
    }
    expect(markers(2).some((m) => inRoom(m.x, m.row))).toBe(true);
  });

  it('asks for ore that is still there, in loads that fit the bay', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const g = createGame(seed);
      for (let i = 0; i < 5; i++) {
        const job = rollJob(g, 'delivery');
        if (job.kind !== 'delivery') throw new Error('wrong kind');
        const left = g.world.cells.slice(0, 18 * WORLD.width).filter((code) => code === oreCell(job.ore)).length;
        expect(left, `seed ${seed}, ore ${job.ore}`).toBeGreaterThanOrEqual(job.units);
        expect(job.units).toBeLessThan(baySize(g));
      }
    }
  });

  it('pays about 16 ores for a survey and 13 for a gallery, and more than a small fixed sum', () => {
    for (const deepest of [14, 100, 250, 450]) {
      const g = createGame(deepest);
      g.deepestRow = deepest;
      for (let i = 0; i < 20; i++) {
        const survey = rollJob(g, 'survey');
        const gallery = rollJob(g, 'gallery');
        if (survey.kind !== 'survey' || gallery.kind !== 'gallery') throw new Error('wrong kind');
        const row = Math.round(survey.markers.reduce((sum, m) => sum + m.row, 0) / survey.markers.length);
        expect(survey.pay / Math.max(450, 16 * oreValueAt(row))).toBeCloseTo(1, 0);
        expect(gallery.pay / Math.max(380, 13 * oreValueAt(gallery.fromRow))).toBeCloseTo(1, 1);
      }
    }
  });

  it('pays twice what the ore of a delivery sells for, plus about five ores', () => {
    for (const deepest of [14, 100, 250, 450]) {
      const g = createGame(deepest);
      g.deepestRow = deepest;
      const values = Array.from({ length: 451 }, (_, row) => oreValueAt(row)).slice(6, Math.max(15, deepest * 0.9 + 1));
      for (let i = 0; i < 20; i++) {
        const job = rollJob(g, 'delivery');
        if (job.kind !== 'delivery') throw new Error('wrong kind');
        const ore = 2 * job.units * (ORES[job.ore]?.value ?? 0);
        expect(job.pay * 1.05).toBeGreaterThan(ore + 150);
        expect(job.pay * 0.95).toBeLessThan(ore + Math.max(150, 5 * Math.max(...values)));
      }
    }
  });

  it('puts a gallery in the one band that is not dug out yet', () => {
    const g = plainGame();
    g.deepestRow = 60;
    for (let y = 1; y < 70; y++) for (let x = 0; x < WORLD.width; x++) if (y < 40 || y > 46) setCell(g.world, x, y, CELL.empty);
    for (let i = 0; i < 30; i++) {
      const job = rollJob(g, 'gallery');
      if (job.kind !== 'gallery') throw new Error('wrong kind');
      expect(job.fromRow).toBeGreaterThan(40 - GALLERY.rows);
      expect(job.fromRow).toBeLessThanOrEqual(46);
    }
  });

  it('puts a gallery above rock that the driver cannot get through', () => {
    const g = plainGame();
    g.deepestRow = 80;
    for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, 60, rockCell(0));
    for (let i = 0; i < 40; i++) {
      const job = rollJob(g, 'gallery');
      if (job.kind !== 'gallery') throw new Error('wrong kind');
      expect(job.fromRow).toBeLessThan(60);
    }
  });

  it('puts a gallery where enough ground is left to dig', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const g = createGame(seed);
      const job = jobOf(g, 'gallery');
      let left = 0;
      for (let y = job.fromRow; y < job.fromRow + GALLERY.rows; y++) {
        for (let x = 0; x < WORLD.width; x++) if (isDiggable(tileOf(getCell(g.world, x, y)), 0)) left += 1;
      }
      expect(left).toBeGreaterThanOrEqual(job.tiles * 2);
    }
  });

  it('waits for an empty bay before posting the next delivery', () => {
    const g = createGame(3);
    const job = jobOf(g, 'delivery');
    acceptJob(g, 'delivery');
    g.cargo[job.ore] = 60;
    expect(collectJob(g, 'delivery')).toBe(job.pay);
    refreshBoard(g);
    expect(g.jobs.map((j) => j.kind).sort()).toEqual(['gallery', 'survey']);
    sellAll(g);
    refreshBoard(g);
    expect(jobOf(g, 'delivery')).not.toBe(job);
  });

  it('changes open offers after a sale and keeps accepted ones', () => {
    const g = createGame(5);
    const survey = jobOf(g, 'survey');
    const gallery = jobOf(g, 'gallery');
    acceptJob(g, 'survey');
    refreshBoard(g);
    expect(jobOf(g, 'gallery')).toBe(gallery);
    g.cargo[0] = 1;
    sellAll(g);
    refreshBoard(g);
    expect(jobOf(g, 'survey')).toBe(survey);
    expect(jobOf(g, 'gallery')).not.toBe(gallery);
  });

  it('offers a dropped job again in another place, with nothing done', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = createGame(seed);
      for (const kind of ['survey', 'gallery'] as const) {
        const old = jobOf(g, kind);
        acceptJob(g, kind);
        if (old.kind === 'survey') for (const m of old.markers) m.reached = true;
        else old.dug = 7;
        dropJob(g, kind);
        const next = jobOf(g, kind);
        expect(next.accepted).toBe(false);
        expect(jobProgress(g, next).done).toBe(0);
        const place = (job: Job): unknown => (job.kind === 'survey' ? job.markers.map((m) => [m.x, m.row]) : job.kind === 'gallery' ? job.fromRow : job);
        expect(place(next), `${kind} ${seed}`).not.toEqual(place(old));
      }
    }
  });

  it('asks for another delivery after you drop one, once the bay is empty', () => {
    const g = createGame(3);
    const job = jobOf(g, 'delivery');
    acceptJob(g, 'delivery');
    g.cargo[job.ore] = 2;
    dropJob(g, 'delivery');
    refreshBoard(g);
    expect(g.jobs.map((j) => j.kind).sort()).toEqual(['gallery', 'survey']);
    expect(heldForDelivery(g, job.ore)).toBe(0);
    sellAll(g);
    refreshBoard(g);
    expect(jobOf(g, 'delivery').accepted).toBe(false);
  });
});

describe('doing jobs', () => {
  it('pays for a survey once every marker is reached', () => {
    const g = plainGame();
    const job = jobOf(g, 'survey');
    acceptJob(g, 'survey');
    g.cash = 0;
    const texts: string[] = [];
    for (const m of job.markers) {
      expect(collectJob(g, 'survey')).toBe(0);
      putInCell(g, m.x, m.row);
      texts.push(...run(g, 0.05).flatMap((e) => (e.kind === 'job' ? [e.text] : [])));
    }
    expect(texts).toEqual(['Marker 1 of 3', 'Marker 2 of 3', 'Job done. Collect at the board.']);
    expect(collectJob(g, 'survey')).toBe(job.pay);
    expect(g.cash).toBe(job.pay);
    expect(g.stats).toMatchObject({ jobsDone: 1, jobPay: job.pay });
    expect(collectJob(g, 'survey')).toBe(0);
  });

  it('counts a marker from the next tile, but not from two tiles away', () => {
    const g = plainGame();
    const marker = jobOf(g, 'survey').markers[1];
    if (!marker) throw new Error('no marker');
    acceptJob(g, 'survey');
    putInCell(g, marker.x + 2, marker.row);
    run(g, 0.05);
    expect(marker.reached).toBe(false);
    putInCell(g, marker.x + 1, marker.row);
    run(g, 0.05);
    expect(marker.reached).toBe(true);
  });

  it('ignores markers and digging for a job that was not accepted', () => {
    const g = plainGame();
    const marker = jobOf(g, 'survey').markers[0];
    if (!marker) throw new Error('no marker');
    putInCell(g, marker.x, marker.row);
    run(g, 0.05);
    expect(marker.reached).toBe(false);
  });

  it('counts tiles drilled inside the gallery band and none outside it', () => {
    const g = plainGame();
    const job = jobOf(g, 'gallery');
    acceptJob(g, 'gallery');
    putInCell(g, 10, job.fromRow - 3);
    const before = g.stats.tilesDug;
    while (g.rig.y < job.fromRow - 1) run(g, 0.1, { down: true });
    expect(g.stats.tilesDug).toBeGreaterThan(before);
    expect(job.dug).toBe(0);
  });

  it('counts the last row of a gallery, but not the row under it', () => {
    const digBelow = (rowsDown: number): number => {
      const g = plainGame();
      const job = jobOf(g, 'gallery');
      acceptJob(g, 'gallery');
      putInCell(g, 10, job.fromRow + rowsDown);
      while (g.stats.tilesDug === 0) run(g, 0.05, { down: true });
      return job.dug;
    };
    expect(digBelow(GALLERY.rows - 2)).toBe(1);
    expect(digBelow(GALLERY.rows - 1)).toBe(0);
  });

  it('starts a gallery from zero after you drop it', () => {
    const g = plainGame();
    const job = jobOf(g, 'gallery');
    acceptJob(g, 'gallery');
    job.dug = 7;
    dropJob(g, 'gallery');
    acceptJob(g, 'gallery');
    expect(jobProgress(g, jobOf(g, 'gallery')).done).toBe(0);
  });

  it('finishes a gallery dug sideways, which a straight shaft cannot do', () => {
    const g = plainGame();
    const job = jobOf(g, 'gallery');
    acceptJob(g, 'gallery');
    expect(job.tiles).toBeGreaterThan(GALLERY.rows);
    putInCell(g, 2, job.fromRow + 2);
    for (let i = 0; i < 400 && !isJobReady(g, job); i++) {
      g.rig.fuel = 10;
      run(g, 0.1, { right: true });
    }
    expect(job.dug).toBe(job.tiles);
  });

  it('holds back delivery ore from a sale, then takes it for the pay', () => {
    const g = createGame(2);
    const job = jobOf(g, 'delivery');
    acceptJob(g, 'delivery');
    g.cash = 0;
    g.cargo[job.ore] = job.units + 2;
    expect(heldForDelivery(g, job.ore)).toBe(job.units);
    expect(sellAll(g)).toBe(2 * (ORES[job.ore]?.value ?? 0));
    expect(g.cargo[job.ore]).toBe(job.units);
    expect(sellAll(g)).toBe(0);
    g.cash = 0;
    expect(collectJob(g, 'delivery')).toBe(job.pay);
    expect(g.cargo[job.ore]).toBe(0);
    expect(job.pay).toBeGreaterThan(2 * job.units * (ORES[job.ore]?.value ?? 0));
  });
});

describe('job saves', () => {
  it('keeps the board, its progress and the job totals', () => {
    const g = createGame(4);
    acceptJob(g, 'survey');
    const marker = jobOf(g, 'survey').markers[1];
    if (!marker) throw new Error('no marker');
    marker.reached = true;
    g.stats.jobsDone = 3;
    g.stats.jobPay = 1_200;
    const loaded = reload(g);
    expect(loaded.jobs).toEqual(g.jobs);
    expect(loaded.jobsTrip).toBe(g.jobsTrip);
    expect(loaded.stats).toMatchObject({ jobsDone: 3, jobPay: 1_200 });
  });

  it('gives a save from before the board offers that fit the depth it reached', () => {
    const g = createGame(4);
    g.deepestRow = 300;
    g.upgrades.tank = 5;
    const loaded = reload(g, (data) => {
      delete data['jobs'];
      delete data['jobsTrip'];
      const stats = data['stats'];
      if (typeof stats === 'object' && stats !== null) {
        Reflect.deleteProperty(stats, 'jobsDone');
        Reflect.deleteProperty(stats, 'jobPay');
      }
    });
    expect(loaded.jobs.map((j) => j.kind)).toEqual([...JOB_KINDS]);
    expect(jobOf(loaded, 'gallery').fromRow).toBeGreaterThanOrEqual(120);
    expect(loaded.stats.jobsDone).toBe(0);
  });

  it('puts solid ground under every building in an old save', () => {
    const loaded = reload(plainGame(4));
    for (const b of BUILDINGS) {
      for (let x = b.x; x < b.x + b.width; x++) expect(isDiggable(tileOf(getCell(loaded.world, x, 0)), 5)).toBe(false);
    }
  });

  it('reports a damaged board instead of loading it', () => {
    const text = serialize(createGame(4)).replace('"kind":"survey"', '"kind":"mystery"');
    expect(loadGame(storeWith(text)).kind).toBe('broken');
  });
});
