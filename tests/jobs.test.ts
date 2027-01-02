import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { BUILDINGS } from '../src/data/buildings';
import { GEAR } from '../src/data/gear';
import { BOARD, DELIVERY, FIELD_KINDS, fieldRows, GALLERY, JOB_PAY, type JobId } from '../src/data/jobs';
import { ORES } from '../src/data/ores';
import { PART_IDS, PARTS } from '../src/data/parts';
import { NO_PERKS, PERKS } from '../src/data/perks';
import { radioFor } from '../src/data/radio';
import { pointerTargets } from '../src/render/pointers';
import { acceptJob, boardTierFor, collectJob, dropJob, isBoardDone, jobsLeft, jobsPaid, openBoard, refreshBoard, roundPay } from '../src/sim/board';
import { dropOre, sellAll } from '../src/sim/game';
import { partNeeded } from '../src/sim/gear';
import { columnsOf, describeJob, describeProgress, heldForDelivery, idOf, isJobReady, jobProgress, loadsOf, type Delivery, type Job, type OrePlace } from '../src/sim/jobs';
import { loadGame, serialize } from '../src/sim/save';
import { sightAt } from '../src/sim/sight';
import { baySize, createGame, maxFuel, type Game, type GameEvent } from '../src/sim/state';
import { CELL, isDiggable, oreCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, reachableCells, setCell } from '../src/sim/world';
import { deliveryJob, finishJob, finishTier, galleryJob, gearJob, offerOf, plainGame, putInCell, run, setJobs, surveyJob } from './helpers';

const TIERS = Array.from({ length: BOARD.tiers }, (_, i) => i + 1);
const ids = (g: Game): JobId[] => g.jobs.map(idOf);

/** A new board at some tier, for a rig whose parts are all at one tier, counted from 1. */
function at(tier: number, seed = 1, parts = Math.max(1, tier - 1), g = createGame(seed)): Game {
  for (const id of PART_IDS) g.upgrades[id] = parts - 1;
  openBoard(g, tier);
  return g;
}

/** Offers for the places that a test does not care about. */
const fillers = (...not: readonly JobId[]): Job[] =>
  PART_IDS.filter((id) => !not.includes(id)).slice(0, BOARD.offers - not.length).map((id) => gearJob(id, { accepted: false }));

function reload(g: Game, edit: (data: Record<string, unknown>) => void = () => undefined): Game {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  edit(data);
  const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => undefined, removeItem: () => undefined });
  if (loaded.kind !== 'loaded') throw new Error(`save did not load: ${loaded.kind}`);
  return loaded.game;
}

describe('the board', () => {
  it('offers six different jobs at every tier, and always some field work', () => {
    const seen = new Set<JobId>();
    for (const tier of TIERS) for (let seed = 1; seed <= 12; seed++) {
      const g = at(tier, seed);
      expect(new Set(ids(g)).size).toBe(BOARD.offers);
      expect(FIELD_KINDS.filter((kind) => ids(g).includes(kind)).length).toBeGreaterThanOrEqual(BOARD.leastField);
      for (const id of ids(g)) seen.add(id);
      for (const job of g.jobs) expect(job).toMatchObject({ accepted: false, paid: false });
    }
    expect(seen.size).toBe(FIELD_KINDS.length + PART_IDS.length);
  });

  it('has other jobs in another run, and at the next tier', () => {
    const boards = Array.from({ length: 12 }, (_, seed) => ids(at(1, seed + 1)).join());
    expect(new Set(boards).size).toBeGreaterThan(8);
  });

  it('has work for the equipment on every board, from the parts that a new rig has to the ones of tier 6', () => {
    for (const tier of TIERS) for (let seed = 1; seed <= 20; seed++) {
      const gear = at(tier, seed).jobs.filter((job) => job.kind === 'gear');
      expect(gear.length, `tier ${tier}, seed ${seed}`).toBeGreaterThanOrEqual(BOARD.most);
    }
    // A new rig can do all of them at the first tier, and each tier after that is one of the parts.
    const g = createGame(1);
    expect(PART_IDS.map((id) => partNeeded(g, id))).toEqual(PART_IDS.map(() => null));
    for (const id of PART_IDS) expect(PARTS[id].tiers.length, id).toBeGreaterThanOrEqual(BOARD.tiers);
  });

  it('offers jobs for the equipment to every rig', () => {
    for (const parts of [1, 6]) {
      const seen = new Set<JobId>();
      for (let seed = 1; seed <= 12; seed++) for (const id of ids(at(6, seed, parts))) seen.add(id);
      for (const id of PART_IDS) expect(seen.has(id), `${id} at ${parts}`).toBe(true);
    }
  });

  it('rolls its own dice, so what it offers changes nothing for the rest of a run', () => {
    const states = TIERS.map((tier) => { const g = createGame(1); openBoard(g, tier); return g.rng.state; });
    expect(new Set(states).size).toBe(1);
  });

  it('gives out three jobs and no more', () => {
    const g = createGame(1);
    const [a, b, c, d] = ids(g);
    if (!a || !b || !c || !d) throw new Error('too few offers');
    expect([a, b, c, d].map((id) => acceptJob(g, id))).toEqual([true, true, true, false]);
    expect(jobsLeft(g)).toBe(0);
    dropJob(g, b);
    expect(acceptJob(g, d)).toBe(true);
    // A job that is paid takes up its place until the next tier.
    finishJob(g, offerOf(g, a));
    collectJob(g, a);
    expect([jobsPaid(g), jobsLeft(g)]).toEqual([1, 0]);
    expect(acceptJob(g, b)).toBe(false);
    expect(acceptJob(g, a)).toBe(false);
  });

  it('goes up a tier as a whole after three jobs, and ends after the last tier', () => {
    const g = createGame(3);
    for (const tier of TIERS) {
      expect(g.jobTier).toBe(tier);
      const offers = [...g.jobs];
      for (const [i, job] of offers.slice(0, BOARD.most).entries()) {
        expect(g.jobs).toEqual(offers);
        expect(jobsPaid(g)).toBe(i);
        finishJob(g, job);
        expect(collectJob(g, idOf(job))).toBe(job.pay);
      }
      for (const job of g.jobs) expect(offers).not.toContain(job);
    }
    expect([g.jobTier, g.jobs.length, isBoardDone(g)]).toEqual([BOARD.tiers + 1, 0, true]);
    expect(g.stats.jobsDone).toBe(BOARD.tiers * BOARD.most);
    refreshBoard(g);
    expect(g.jobs).toEqual([]);
  });

  it('says once over the radio that nothing more comes', () => {
    const g = at(BOARD.tiers);
    run(g, 0.1);
    finishTier(g);
    const heard = (): number => run(g, 1).filter((e) => e.kind === 'radio' && e.message.trigger.kind === 'jobsDone').length;
    expect([heard(), heard()]).toEqual([1, 0]);
    for (let boss = 0; boss < 10; boss++) expect(radioFor(boss).filter(({ trigger }) => trigger.kind === 'jobsDone')).toHaveLength(1);
  });

  it('pays once for a job', () => {
    const g = createGame(1);
    const job = offerOf(g, 'hull');
    g.cash = 0;
    expect(collectJob(g, 'hull')).toBe(0);
    finishJob(g, job);
    expect([collectJob(g, 'hull'), collectJob(g, 'hull')]).toEqual([job.pay, 0]);
    expect(g.cash).toBe(job.pay);
    expect(g.stats).toMatchObject({ jobsDone: 1, jobPay: job.pay });
  });

  it('keeps its offers as long as they can be done, also over sales and new parts', () => {
    const g = at(3);
    const before = structuredClone(g.jobs);
    for (let i = 0; i < 5; i++) { g.cargo[0] = 1; sellAll(g); g.stats.trips += 1; refreshBoard(g); }
    g.upgrades.drill = 4;
    refreshBoard(g);
    expect(g.jobs).toEqual(before);
  });
});

describe('the pay', () => {
  const marketOf = (job: Job): number => (job.kind === 'delivery' ? loadsOf(job).reduce((sum, { ore, units }) => sum + units * (ORES[ore]?.value ?? 0), 0) : 0);

  it('goes by the tier, with more for the equipment, and a delivery also gets what its ore is worth', () => {
    for (const tier of TIERS) for (let seed = 1; seed <= 4; seed++) for (const job of at(tier, seed).jobs) {
      const base = JOB_PAY.tiers[tier - 1] ?? 0;
      const factor = job.kind !== 'gear' ? 1 : job.part === 'hull' || job.part === 'cooling' ? JOB_PAY.risky : JOB_PAY.gear;
      expect((job.pay - marketOf(job)) / base / factor, `${idOf(job)} ${tier}`).toBeCloseTo(1, 0);
    }
  });

  it('grows with every tier', () => {
    JOB_PAY.tiers.forEach((pay, i) => expect(pay).toBeGreaterThan(2 * (JOB_PAY.tiers[i - 1] ?? 0)));
  });

  it('is never better after a driver drops a job, however often', () => {
    for (const tier of [1, 4]) {
      const g = at(tier, 2, 6);
      for (const id of ids(g)) {
        const first = offerOf(g, id);
        for (let i = 0; i < 8; i++) {
          acceptJob(g, id);
          dropJob(g, id);
          const next = offerOf(g, id);
          // Other ore may sell for more. That is what the driver would get for it anyway. The board only shows round numbers.
          expect(next.pay - marketOf(next)).toBeLessThanOrEqual(first.pay - marketOf(first) + (next.pay < 10_000 ? 50 : 500));
        }
      }
    }
  });
});

describe('field work', () => {
  it('lies in the rows of its tier, where the drill gets to, away from magma and gas', () => {
    for (const tier of TIERS) for (const [seed, parts] of [[1, Math.max(1, tier - 1)], [2, tier], [3, 6]] as const) {
      const g = at(tier, seed, parts);
      const [from, to] = fieldRows(tier);
      const reachable = reachableCells(g.world, g.upgrades.drill, WORLD.soilRows - 1);
      for (const job of g.jobs) {
        if (job.kind === 'survey') for (const { x, row } of job.markers) {
          expect(row).toBeGreaterThanOrEqual(from);
          expect(row).toBeLessThanOrEqual(to);
          expect(reachable.has(row * WORLD.width + x), `marker ${x}, ${row}`).toBe(true);
          expect(['soil', 'ore', 'empty']).toContain(tileOf(getCell(g.world, x, row)).kind);
        }
        if (job.kind === 'gallery') {
          expect(job.fromRow).toBeGreaterThanOrEqual(from);
          expect(job.fromRow + GALLERY.rows - 1).toBeLessThanOrEqual(to);
          const good: number[] = [];
          for (let y = job.fromRow; y < job.fromRow + GALLERY.rows; y++) for (let x = 0; x < WORLD.width; x++) {
            const tile = tileOf(getCell(g.world, x, y));
            if (reachable.has(y * WORLD.width + x) && tile.kind !== 'magma' && tile.kind !== 'gas' && isDiggable(tile, g.upgrades.drill)) good.push(x);
          }
          expect(good.length).toBeGreaterThanOrEqual(job.tiles * 2);
          expect(new Set(good).size).toBeGreaterThan(job.width);
        }
        if (job.kind === 'delivery') for (const load of loadsOf(job)) {
          const left = [...reachable].filter((i) => i <= (to + 1) * WORLD.width && g.world.cells[i] === oreCell(load.ore)).length;
          expect(left, `ore ${load.ore}`).toBeGreaterThanOrEqual(load.units * 2);
        }
      }
    }
  });

  it('goes deeper and gets bigger with every tier', () => {
    const sizes = TIERS.map((tier) => {
      const g = at(tier, 3, 6);
      for (const kind of FIELD_KINDS) if (!ids(g).includes(kind)) for (let seed = 4; !ids(g).includes(kind); seed++) Object.assign(g, { jobs: [...g.jobs, ...at(tier, seed, 6).jobs.filter((job) => job.kind === kind)] });
      return FIELD_KINDS.map((kind) => jobProgress(g, offerOf(g, kind)).goal);
    });
    sizes.forEach((size, i) => size.forEach((goal, kind) => expect(goal, `${FIELD_KINDS[kind]} ${i + 1}`).toBeGreaterThanOrEqual((sizes[i - 1]?.[kind] ?? 0) * 0.85)));
    TIERS.slice(1).forEach((tier) => expect(fieldRows(tier)[0]).toBeGreaterThan(fieldRows(tier - 1)[0]));
  });

  it('fits into the bay of the tier before', () => {
    DELIVERY.units.forEach((units, i) => expect(units).toBeLessThan((PARTS.bay.tiers[Math.max(0, i - 1)]?.value ?? 0)));
  });

  it('has the job for the lamp only while there is enough ground left that the driver has not seen', () => {
    for (const tier of TIERS) {
      const { goal } = GEAR.lamp[tier - 1] ?? {};
      if (goal?.kind !== 'light') throw new Error('no light');
      for (let seed = 1; seed <= 12; seed++) {
        const g = createGame(seed);
        g.seen.fill(1);
        at(tier, seed, tier, g);
        expect(g.jobs).toHaveLength(BOARD.offers);
        expect(new Set(ids(g)).size).toBe(BOARD.offers);
        expect(ids(g), `tier ${tier}`).not.toContain('lamp');
      }
      const g = at(tier);
      const show = (dark: number): void => { g.seen.fill(1); g.seen.fill(0, 400, 400 + dark); };
      // It went up, and then the driver has seen nearly everything.
      const put = (accepted: boolean): void => { setJobs(g, gearJob('lamp', { accepted }), ...fillers('lamp')); };
      put(false);
      show(goal.count);
      refreshBoard(g);
      expect(ids(g)).toContain('lamp');
      show(goal.count - 1);
      refreshBoard(g);
      expect(ids(g)).not.toContain('lamp');
      expect(new Set(ids(g)).size).toBe(BOARD.offers);
      // A driver who has it can give it back, and gets something else.
      put(true);
      refreshBoard(g);
      expect(ids(g)).toContain('lamp');
      dropJob(g, 'lamp');
      expect(ids(g)).not.toContain('lamp');
      expect(new Set(ids(g)).size).toBe(BOARD.offers);
      put(true);
      show(goal.count * 2);
      dropJob(g, 'lamp');
      expect(ids(g)).toContain('lamp');
    }
  });

  it('never asks for more ore than the bay of the driver holds, however old that is', () => {
    for (const tier of TIERS) for (let seed = 1; seed <= 6; seed++) {
      const g = at(tier, seed, 1);
      for (const job of g.jobs) if (job.kind === 'delivery') expect(loadsOf(job).reduce((sum, { units }) => sum + units, 0), `tier ${tier}`).toBeLessThanOrEqual(baySize(g));
    }
  });

  it('leaves enough in the tank for the way home, for a rig that is a tier behind with half a load', () => {
    for (const tier of TIERS) {
      const g = plainGame();
      for (const id of PART_IDS) g.upgrades[id] = Math.max(0, tier - 2);
      const [, row] = fieldRows(tier);
      for (let y = 0; y <= row; y++) setCell(g.world, 39, y, CELL.empty);
      putInCell(g, 39, 0);
      g.rig.fuel = maxFuel(g);
      g.cargo[0] = (PARTS.engine.tiers[g.upgrades.engine]?.value ?? 0) / 2;
      for (let i = 0; g.rig.y < row; i++) { if (i > 5_000) throw new Error('never got down'); run(g, 0.1, { up: g.rig.vy > 8 }); }
      for (let i = 0; g.rig.y > 0; i++) { if (i > 5_000) throw new Error('never got up'); run(g, 0.05, { up: true }); }
      expect(g.status.kind).toBe('active');
      expect(g.rig.fuel / maxFuel(g), `tier ${tier}`).toBeGreaterThan(0.3);
    }
  });

  it('gives a dropped job another place, with nothing done', () => {
    const placeOf = (job: Job): unknown => (job.kind === 'survey' ? job.markers.map(({ x, row }) => [x, row]) : job.kind === 'gallery' ? [job.fromRow, job.tiles] : job);
    for (let seed = 1; seed <= 8; seed++) {
      const g = at(2, seed);
      for (const kind of ['survey', 'gallery'] as const) {
        if (!ids(g).includes(kind)) continue;
        const old = offerOf(g, kind);
        acceptJob(g, kind);
        if (old.kind === 'survey') for (const marker of old.markers) marker.reached = true;
        else old.dug = 7;
        dropJob(g, kind);
        const next = offerOf(g, kind);
        expect(next.accepted).toBe(false);
        expect(jobProgress(g, next).done).toBe(0);
        expect(placeOf(next), `${kind} ${seed}`).not.toEqual(placeOf(old));
      }
    }
  });

  it('moves when the driver has made it impossible, and only then', () => {
    const g = at(2, 1, 2, plainGame());
    for (let x = 0; x < WORLD.width; x++) for (const row of [35, 36, 37, 50]) setCell(g.world, x, row, oreCell(row === 37 ? 2 : 1));
    setJobs(g, deliveryJob({ ore: 1, units: 8, place: { fromRow: 49, side: null }, accepted: false }), surveyJob([[5, 40], [9, 40]], { accepted: false }), galleryJob(60, { tiles: 20, accepted: false }), ...fillers('delivery', 'survey', 'gallery'));
    const before = [...g.jobs];
    refreshBoard(g);
    expect(g.jobs).toEqual(before);
    for (let x = 0; x < WORLD.width; x++) for (let y = 48; y < 80; y++) setCell(g.world, x, y, CELL.empty);
    refreshBoard(g);
    expect(ids(g)).toEqual(before.map(idOf));
    expect(g.jobs[0]).not.toBe(before[0]);
    expect(g.jobs[1]).toBe(before[1]);
    expect(offerOf(g, 'gallery').fromRow).toBeLessThan(48);
    expect(g.jobs).toHaveLength(BOARD.offers);
  });

  it('leaves six offers on a map with nothing left at all, and the run can go on', () => {
    const g = plainGame();
    for (let y = 1; y < WORLD.soilRows; y++) for (let x = 0; x < WORLD.width; x++) setCell(g.world, x, y, CELL.empty);
    openBoard(g, 1);
    for (const tier of TIERS) {
      expect([g.jobTier, new Set(ids(g)).size]).toEqual([tier, BOARD.offers]);
      expect(ids(g)).not.toContain('delivery');
      expect(ids(g)).not.toContain('gallery');
      finishTier(g);
    }
    expect(isBoardDone(g)).toBe(true);
  });

  it('never lies behind rock that closes it off', () => {
    const g = plainGame();
    for (let y = 30; y <= 76; y++) for (let x = 0; x <= 24; x++) if (x === 24 || y < 31 || y > 75) setCell(g.world, x, y, rockCell(3));
    for (let i = 0; i < 12; i++) {
      openBoard(g, 2);
      for (const job of g.jobs) if (job.kind === 'survey') for (const { x } of job.markers) expect(x).toBeGreaterThan(24);
    }
  });
});

describe('doing jobs', () => {
  it('pays for a survey once every marker is reached', () => {
    const g = plainGame();
    const job = offerOf(g, 'survey');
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
    const marker = offerOf(g, 'survey').markers[1];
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
    const marker = offerOf(g, 'survey').markers[0];
    if (!marker) throw new Error('no marker');
    putInCell(g, marker.x, marker.row);
    run(g, 0.05);
    expect(marker.reached).toBe(false);
  });

  it('counts tiles drilled inside the gallery band and none outside it', () => {
    const g = plainGame();
    const job = offerOf(g, 'gallery');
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
      const job = offerOf(g, 'gallery');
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
    const job = offerOf(g, 'gallery');
    acceptJob(g, 'gallery');
    job.dug = 7;
    dropJob(g, 'gallery');
    acceptJob(g, 'gallery');
    expect(jobProgress(g, offerOf(g, 'gallery')).done).toBe(0);
  });

  it('finishes a gallery dug sideways, which a straight shaft cannot do', () => {
    const g = plainGame();
    const job = offerOf(g, 'gallery');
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
    const job = deliveryJob({ ore: 1, units: 3, second: { ore: 2, units: 2 }, pay: 900 });
    setJobs(g, job);
    Object.assign(g.cargo, { 1: 4, 2: 1 });
    job.found.splice(0, 2, 4, 1);
    expect(describeProgress(g, job)).toBe('3 of 3 and 1 of 2');
    expect(collectJob(g, 'delivery')).toBe(0);
    g.cargo[2] = 3;
    job.found[1] = 3;
    expect([heldForDelivery(g, 1), heldForDelivery(g, 2), heldForDelivery(g, 0)]).toEqual([3, 2, 0]);
    expect(sellAll(g)).toBe((ORES[1]?.value ?? 0) + (ORES[2]?.value ?? 0));
    expect(collectJob(g, 'delivery')).toBe(900);
    expect([g.cargo[1], g.cargo[2]]).toEqual([0, 0]);
  });

  it('does not count ore for a delivery that was in the bay before the driver took the job', () => {
    const g = plainGame();
    g.cargo[0] = 5;
    setJobs(g, deliveryJob({ units: 2, accepted: false }));
    acceptJob(g, 'delivery');
    expect(heldForDelivery(g, 0)).toBe(0);
    for (const row of [10, 11]) setCell(g.world, 10, row, oreCell(0));
    putInCell(g, 10, 9);
    while (g.cargo[0] < 7) run(g, 0.05, { down: true });
    expect(heldForDelivery(g, 0)).toBe(2);
    expect(collectJob(g, 'delivery')).toBe(100);
    expect(g.cargo[0]).toBe(5);
  });

  it('is not done with enough tiles of a gallery in too few columns', () => {
    const g = plainGame();
    const job = galleryJob(20, { tiles: 6, width: 4 });
    setJobs(g, job);
    const texts: string[] = [];
    const drive = (input: object): void => {
      g.rig.fuel = 10;
      texts.push(...run(g, 0.1, input).flatMap((e) => (e.kind === 'job' ? [e.text] : [])));
    };
    putInCell(g, 10, 19);
    while (job.dug < 6) drive({ down: true });
    expect(isJobReady(g, job)).toBe(false);
    expect(describeProgress(g, job)).toBe('6 of 6 tiles, 1 of 4 columns');
    run(g, 1);
    putInCell(g, 20, 22);
    while (!isJobReady(g, job)) drive({ right: true });
    expect(job.columns).toEqual([10, 21, 22, 23]);
    expect(texts).toEqual(['5 of 6 tiles, 1 of 4 columns', '6 of 6 tiles, 1 of 4 columns', '6 of 6 tiles, 2 of 4 columns', '6 of 6 tiles, 3 of 4 columns', 'Job done. Collect at the board.']);
  });

  it('says which ores a delivery wants and where each one starts', () => {
    const { title, detail } = describeJob({ jobTier: 2, perks: NO_PERKS }, deliveryJob({ ore: 1, units: 3, second: { ore: 3, units: 2 } }));
    expect(title).toBe('Deliver 3 Saltglass and 2 Moonmilk');
    expect(detail).toBe('Saltglass starts at 40\u00a0m, Moonmilk at 325\u00a0m.');
  });
});

describe('a delivery from one part of the map', () => {
  function wanting(place: OrePlace): { g: Game; job: Delivery; dig: (x: number, y: number, ore?: number) => GameEvent[] } {
    const g = plainGame();
    g.upgrades.bay = 3;
    const job = deliveryJob({ units: 2, second: { ore: 1, units: 1 }, place });
    setJobs(g, job);
    const dig = (x: number, y: number, ore = 0): GameEvent[] => {
      const events: GameEvent[] = [];
      putInCell(g, x, y - 1);
      setCell(g.world, x, y, oreCell(ore));
      while (getCell(g.world, x, y) !== CELL.empty) events.push(...run(g, 0.05, { down: true }));
      events.push(...run(g, 1.5));
      g.rig.fuel = maxFuel(g);
      return events;
    };
    return { g, job, dig };
  }

  it('counts only ore that the drill brings from there', () => {
    const { g, job, dig } = wanting({ fromRow: 20, side: 'left' });
    dig(5, 19);
    dig(DELIVERY.sideColumns, 25);
    expect(describeProgress(g, job)).toBe('0 of 2 and 0 of 1');
    dig(0, 30, 1);
    expect(describeProgress(g, job)).toBe('0 of 2 and 1 of 1');
    dig(DELIVERY.sideColumns - 1, 20);
    dig(3, 30, 2);
    expect(describeProgress(g, job)).toBe('1 of 2 and 1 of 1');
    expect(heldForDelivery(g, 0)).toBe(1);
    dig(3, 40);
    dig(5, 40);
    expect(describeProgress(g, job)).toBe('2 of 2 and 1 of 1');
    expect(isJobReady(g, job)).toBe(true);
    sellAll(g);
    expect(collectJob(g, 'delivery')).toBe(100);
    expect(g.cargo.every((units) => units === 0)).toBe(true);
  });

  it('knows the right side too', () => {
    const { g, job, dig } = wanting({ fromRow: 0, side: 'right' });
    dig(WORLD.width - DELIVERY.sideColumns - 1, 5);
    expect(job.found).toEqual([0, 0]);
    dig(WORLD.width - DELIVERY.sideColumns, 5);
    dig(WORLD.width - 1, 5);
    expect(job.found).toEqual([2, 0]);
    expect(describeProgress(g, job)).toBe('2 of 2 and 0 of 1');
  });

  it('forgets ore you throw out, after the ore that did not count', () => {
    const { g, job, dig } = wanting({ fromRow: 20, side: 'left' });
    dig(3, 30);
    dig(5, 30);
    dig(5, 9);
    dropOre(g, 0);
    expect(describeProgress(g, job)).toBe('2 of 2 and 0 of 1');
    dropOre(g, 0);
    expect(describeProgress(g, job)).toBe('1 of 2 and 0 of 1');
    for (let x = 5; x < 10; x++) dig(x, 12);
    expect(describeProgress(g, job)).toBe('1 of 2 and 0 of 1');
    dropOre(g, 1);
    expect(job.found).toEqual([1, 0]);
    dig(8, 30);
    expect(isJobReady(g, job)).toBe(false);
    dig(8, 40, 1);
    expect(isJobReady(g, job)).toBe(true);
  });

  it('says why the count stays the same, now and then, and only for ore it still needs', () => {
    const { g, dig } = wanting({ fromRow: 20, side: 'left' });
    const say = (x: number, row: number, ore = 0): string[] => dig(x, row, ore).flatMap((e) => (e.kind === 'job' && e.text.startsWith('Only') ? [e.text] : []));
    const text = 'Only counts from the left side, 100\u00a0m or deeper';
    expect(say(5, 9)).toEqual([text]);
    expect(say(30, 30)).toEqual([]);
    expect(say(5, 30)).toEqual([]);
    expect(say(5, 12)).toEqual([text]);
    expect(say(5, 15, 2)).toEqual([]);
    expect(say(7, 30)).toEqual([]);
    for (let x = 8; x < 12; x++) expect(say(x, 9)).toEqual([]);
    expect(say(5, 6, 1)).toEqual([text]);
    expect(g.cargo[0]).toBe(9);
  });

  it('has sides that a shaft under the town never touches', () => {
    // Five columns on either side of the place where the rig starts.
    expect(DELIVERY.sideColumns).toBeLessThan(WORLD.spawnX - 4.5);
    expect(WORLD.width - DELIVERY.sideColumns).toBeGreaterThan(WORLD.spawnX + 4.5);
  });

  it('counts nothing before you take it, and only what is still in the bay', () => {
    const { g, job, dig } = wanting({ fromRow: 0, side: null });
    job.accepted = false;
    dig(5, 5);
    expect(job.found).toEqual([0, 0]);
    job.accepted = true;
    dig(5, 9);
    expect(job.found).toEqual([1, 0]);
    g.cargo[0] = 0;
    expect(describeProgress(g, job)).toBe('0 of 2 and 0 of 1');
  });

  it('keeps its place and its count in a save', () => {
    const { g, job, dig } = wanting({ fromRow: 4, side: 'left' });
    dig(5, 5);
    setJobs(g, job, ...fillers('delivery'));
    expect(reload(g).jobs[0]).toEqual(job);
  });

  it('says where the ore has to come from', () => {
    const say = (fromRow: number, side: 'left' | 'right' | null): string => describeJob({ jobTier: 1, perks: NO_PERKS }, wanting({ fromRow, side }).job).detail;
    expect(say(20, null)).toBe('The ore must come from 100\u00a0m or deeper.');
    expect(say(0, 'left')).toBe('The ore must come from the left side of the map.');
    expect(say(240, 'right')).toBe('The ore must come from the right side of the map, 1,200\u00a0m or deeper.');
  });

  it('has an arrow that points there until the rig is inside or the job is done', () => {
    const { g, job } = wanting({ fromRow: 30, side: 'left' });
    putInCell(g, 30, 10);
    expect(pointerTargets(g)).toMatchObject([{ name: 'Ore ', dx: DELIVERY.sideColumns - 30.5, dy: 30 - g.rig.y }]);
    putInCell(g, 30, 40);
    expect(pointerTargets(g)).toMatchObject([{ dy: 0 }]);
    putInCell(g, 5, 10);
    expect(pointerTargets(g)).toMatchObject([{ dx: 0 }]);
    putInCell(g, 5, 40);
    expect(pointerTargets(g)).toEqual([]);
    putInCell(g, 30, 10);
    finishJob(g, job);
    expect(pointerTargets(g)).toEqual([]);
  });
});

describe('a job in the fog', () => {
  it.each([[30, 60], [60, 60], [300, 8]])('keeps its arrow until the first lamp shows the marker or the band, also in the dark: row %i', (depth, least) => {
    const g = plainGame();
    putInCell(g, 20, depth);
    const { x, y } = g.rig;
    let without = 0;
    for (let row = depth - 12; row <= depth + 12; row++) {
      for (let column = 8; column <= 32; column++) {
        setJobs(g, surveyJob([[column, row]]));
        if (pointerTargets(g).length > 0) continue;
        without += 1;
        expect(sightAt(g, column, row), `${column - x}, ${row - y}`).toBe('lit');
      }
      setJobs(g, galleryJob(row));
      const isInside = row <= y && row + GALLERY.rows >= y;
      if (pointerTargets(g).length === 0 && !isInside) expect(sightAt(g, 20, row > y ? row : row + GALLERY.rows - 1), `band ${row}`).toBe('lit');
    }
    expect(without).toBeGreaterThan(least);
  });

  it('keeps its arrow to the ore until the first lamp shows ground where it counts', () => {
    const g = plainGame();
    let without = 0;
    for (const side of ['left', 'right', null] as const) for (let column = 1; column < WORLD.width - 1; column++) {
      putInCell(g, column, 300);
      for (let fromRow = 296; fromRow <= 306; fromRow++) {
        setJobs(g, deliveryJob({ place: { fromRow, side } }));
        const [first, last] = columnsOf(side);
        const counts = sightAt(g, Math.min(last, Math.max(first, column)), Math.max(300, fromRow)) === 'lit';
        expect(pointerTargets(g).length, `${side} ${column}, ${fromRow}`).toBe(counts ? 0 : 1);
        if (counts) without += 1;
      }
    }
    expect(without).toBeGreaterThan(300);
  });

  it('keeps its arrow on ground that the driver has only seen before', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    g.seen.fill(1);
    for (const [column, row] of [[23, 300], [17, 300], [20, 296], [22, 303]] as const) {
      setJobs(g, surveyJob([[column, row]]));
      expect(Math.hypot(column + 0.5 - g.rig.x, row + 0.5 - g.rig.y)).toBeLessThan(5);
      expect(sightAt(g, column, row), `${column}, ${row}`).toBe('remembered');
      expect(pointerTargets(g), `${column}, ${row}`).toHaveLength(1);
    }
    setJobs(g, deliveryJob({ place: { fromRow: 304, side: null } }));
    expect(sightAt(g, 20, 304)).toBe('remembered');
    expect(pointerTargets(g)).toHaveLength(1);
  });
});

describe('the board in a save', () => {
  it('comes back with its tier, its progress, and what is paid', () => {
    const g = at(3, 4);
    const [a, b, c] = g.jobs;
    if (!a || !b || !c) throw new Error('too few offers');
    finishJob(g, a);
    collectJob(g, idOf(a));
    acceptJob(g, idOf(b));
    acceptJob(g, idOf(c));
    const loaded = reload(g);
    expect(loaded.jobs).toEqual(g.jobs);
    expect(loaded.jobTier).toBe(3);
    expect(loaded.stats).toMatchObject({ jobsDone: 1, jobPay: a.pay });
  });

  it('is still done after the last tier', () => {
    const g = at(BOARD.tiers);
    finishTier(g);
    expect(reload(g)).toMatchObject({ jobTier: BOARD.tiers + 1, jobs: [] });
  });

  it('is new at the tier of the rig for a run from before the tiers, and the run keeps the rest', () => {
    for (const [parts, tier] of [[0, 1], [2, 3], [5, 6]] as const) {
      const g = createGame(4);
      for (const id of PART_IDS) g.upgrades[id] = parts;
      g.cash = 777;
      g.stats.jobsDone = 31;
      const old = reload(g, (data) => {
        delete data['jobTier'];
        data['jobs'] = [{ kind: 'gallery', fromRow: 20, tiles: 9, dug: 3, pay: 500, accepted: true, width: 9, columns: [1, 2], level: 4 }];
        data['jobLevels'] = { delivery: 3, survey: 2, gallery: 4 };
      });
      expect(old).toMatchObject({ jobTier: tier, cash: 777, stats: { jobsDone: 31 } });
      expect(old.jobs).toHaveLength(BOARD.offers);
      expect(old.jobs.every((job) => !job.accepted)).toBe(true);
      expect(boardTierFor(g)).toBe(tier);
    }
  });

  it('pays what a run from before the tiers has done and not collected, and nothing else', () => {
    const load = (jobs: readonly object[], gear: object, perks = NO_PERKS): Game => {
      const g = createGame(4, perks);
      for (const id of PART_IDS) g.upgrades[id] = 4;
      Object.assign(g, { cash: 1_000 });
      g.cargo[0] = 9;
      g.cargo[1] = 4;
      return reload(g, (data) => {
        delete data['jobTier'];
        Object.assign(data, { jobs, gear });
      });
    };
    const markers = (...reached: boolean[]): object[] => reached.map((is, i) => ({ x: i, row: 20, reached: is }));
    const survey = { kind: 'survey', pay: 500, accepted: true, markers: markers(true, true) };
    const gallery = { kind: 'gallery', pay: 700, accepted: true, fromRow: 20, tiles: 4, dug: 5, width: 2, columns: [3, 4] };
    const delivery = { kind: 'delivery', pay: 900, accepted: true, ore: 0, units: 6 };

    const done = load([survey, gallery, { ...delivery, second: { ore: 1, units: 4 }, place: { fromRow: 10, side: null, found: [6, 4] } }], {
      hull: { step: 4, count: 80, ready: true }, drill: { step: 0, count: 25, ready: true }, tank: { step: 1, count: 12, ready: false },
    });
    expect(done.cash).toBe(1_000 + 500 + 700 + 900 + 110_000 + 80);
    expect(done.stats).toMatchObject({ jobsDone: 5, jobPay: 500 + 700 + 900 + 110_000 + 80 });
    expect(done.cargo.slice(0, 2)).toEqual([3, 0]);
    expect(done.items.cap).toBe(createGame(4).items.cap + 1);
    expect(done.jobs).toHaveLength(BOARD.offers);
    // From then on it is a run with tiers, so nothing pays twice.
    expect(reload(done).cash).toBe(done.cash);

    // From before galleries had columns.
    expect(load([{ kind: 'gallery', pay: 700, accepted: true, fromRow: 20, tiles: 4, dug: 4 }], {}).cash).toBe(1_700);
    for (const job of [
      { ...survey, markers: markers(true, false) }, { ...survey, markers: [] }, { ...survey, accepted: false }, { ...survey, pay: 'a lot' },
      { ...gallery, dug: 3 }, { ...gallery, columns: [3, 3] },
      { ...delivery, units: 10 }, { ...delivery, second: { ore: 1, units: 5 } }, { ...delivery, place: { fromRow: 10, side: null, found: [5, 0] } },
      { ...delivery, kind: 'mystery' }, 7, null,
    ]) expect(load([Object(job)], {}), JSON.stringify(job)).toMatchObject({ cash: 1_000, stats: { jobsDone: 0 } });
    // No driver could have done these.
    for (const line of [{ step: 5, count: 0, ready: true }, { step: 6, count: 0, ready: true }, 7]) expect(load([], { hull: line }).cash).toBe(1_000);
    const paid = load([survey], { bay: { step: 2, count: 1, ready: true } }, { ...NO_PERKS, jobs: PERKS.jobs.levels.length });
    expect(paid.cash).toBe(1_500 + roundPay(3_000 * (1 + (PERKS.jobs.levels.at(-1)?.value ?? 0))));
  });

  it('is new in a save from before there was a board', () => {
    const old = reload(createGame(4), (data) => {
      delete data['jobs'];
      delete data['jobTier'];
      const stats = data['stats'];
      if (typeof stats === 'object' && stats) for (const key of ['jobsDone', 'jobPay']) Reflect.deleteProperty(stats, key);
    });
    expect(old).toMatchObject({ jobTier: 1, stats: { jobsDone: 0, jobPay: 0 } });
    expect(old.jobs).toHaveLength(BOARD.offers);
  });

  it('is new at the same tier when it makes no sense, and the run keeps the rest', () => {
    const g = at(4, 2);
    g.cash = 777;
    const taken = structuredClone(g.jobs).map((job) => ({ ...job, accepted: true }));
    const paid = structuredClone(g.jobs).map((job, i) => ({ ...job, paid: i < 3 }));
    for (const jobs of [[], 7, g.jobs.slice(1), [...g.jobs.slice(1), g.jobs[1]], taken, paid, g.jobs.map((job) => ({ ...job, kind: 'mystery' })), g.jobs.map((job) => ({ ...job, pay: 'a lot' }))]) {
      const loaded = reload(g, (data) => { data['jobs'] = jobs; });
      expect(loaded).toMatchObject({ jobTier: 4, cash: 777 });
      expect(loaded.jobs).toHaveLength(BOARD.offers);
      expect(loaded.jobs.every((job) => !job.accepted && !job.paid)).toBe(true);
    }
  });

  it('puts solid ground under every building in an old save', () => {
    const loaded = reload(plainGame(4));
    for (const b of BUILDINGS) {
      for (let x = b.x; x < b.x + b.width; x++) expect(isDiggable(tileOf(getCell(loaded.world, x, 0)), 5)).toBe(false);
    }
  });
});
