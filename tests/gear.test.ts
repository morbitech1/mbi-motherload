import { describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { GEAR, type GearGoal } from '../src/data/gear';
import { BOARD } from '../src/data/jobs';
import { ITEMS } from '../src/data/items';
import { LAMP_ROWS, PART_IDS, PARTS, type PartId } from '../src/data/parts';
import { NO_PERKS, PERK_IDS, PERKS, type PerkLevels } from '../src/data/perks';
import { ROCKS } from '../src/data/rocks';
import { acceptJob, collectJob, dropJob } from '../src/sim/board';
import { respawn } from '../src/sim/departure';
import { useItem } from '../src/sim/game';
import { describeGear, describeGearProgress, gearGoal, partNeeded, type GearJob } from '../src/sim/gear';
import { findJob } from '../src/sim/jobs';
import { loadGame, serialize } from '../src/sim/save';
import { baySize, cargoUnits, createGame, damageRig, maxFuel, maxHull, wreck, type Game, type GameEvent } from '../src/sim/state';
import { CELL, oreCell, rockCell, tileOf } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { DT, finishJob, gearJob, offerOf, plainGame, putInCell, run, setJobs, takeJob, withAugment } from './helpers';

const TIERS = Array.from({ length: BOARD.tiers }, (_, i) => i + 1);
const CASES = TIERS.flatMap((tier) => PART_IDS.map((part) => [part, tier] as const));
const ALL_PERKS: PerkLevels = PERK_IDS.reduce((levels, id) => ({ ...levels, [id]: PERKS[id].levels.length }), NO_PERKS);

/**
 * A driver on plain ground who has just taken the job for a part. The part is at `have`, counted from 1 as on the screen, and
 * every other part is a tier behind the board.
 */
function onJob(part: PartId, tier: number, have = tier, perks = NO_PERKS): { readonly g: Game; readonly job: GearJob } {
  const g: Game = { ...plainGame(), perks };
  for (const id of PART_IDS) g.upgrades[id] = Math.max(0, tier - 2);
  g.upgrades[part] = have - 1;
  g.jobTier = tier;
  g.jobs.length = 0;
  Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
  return { g, job: takeJob(g, part) };
}

/** Stands the rig in a row for a moment. */
function visit(g: Game, row: number, x = 20): GameEvent[] {
  putInCell(g, x, row);
  return run(g, DT / 2);
}

const isOver = (g: Game, job: GearJob): boolean => job.ready || g.status.kind !== 'active';

/** Drives to the right through a row that is full of something, and on in the next one, for so many tiles. */
function dig(g: Game, job: GearJob, row: number, code: number, tiles: number, help: () => void = () => undefined): void {
  const start = g.stats.tilesDug;
  for (let lane = 0; g.stats.tilesDug - start < tiles && !isOver(g, job); lane++) {
    const y = row + lane * 3;
    for (let x = 0; x < WORLD.width; x++) { setCell(g.world, x, y, code); setCell(g.world, x, y + 1, CELL.soil); }
    putInCell(g, 0, y);
    for (let i = 0, at = g.stats.tilesDug; g.rig.x < WORLD.width - 2 && !isOver(g, job); i++) {
      if (g.stats.tilesDug > at) { at = g.stats.tilesDug; i = 0; }
      // A drill that is too weak stays where it is.
      if (i > 100) return;
      g.rig.fuel = maxFuel(g);
      help();
      run(g, 0.1, { right: true });
    }
  }
}

/** Opens a shaft and flies up in it with a load. */
function climb(g: Game, job: GearJob, rows: number, weight: number): void {
  for (let y = 1; y <= rows + 12; y++) setCell(g.world, 20, y, CELL.empty);
  setCell(g.world, 20, rows + 12, CELL.soil);
  g.cargo[0] = weight;
  putInCell(g, 20, rows + 11);
  for (let i = 0; g.rig.y > 1 && !isOver(g, job); i++) {
    if (i > 2_000) return;
    g.rig.fuel = maxFuel(g);
    run(g, 0.05, { up: true });
  }
}

/** Does all that a goal asks for, as well as this rig can. `isHelped` mends the hull all the time. */
function work(g: Game, job: GearJob, isHelped: boolean): void {
  const goal: GearGoal = gearGoal(g, job.part);
  switch (goal.kind) {
    case 'tiles': dig(g, job, 5, CELL.soil, goal.count); return;
    case 'speed': dig(g, job, goal.fromRow, CELL.soil, goal.count * 3); return;
    case 'rock': dig(g, job, ROCKS[goal.rock]?.firstRow ?? 0, rockCell(goal.rock), goal.count); return;
    case 'magma': dig(g, job, WORLD.magmaRow, CELL.magma, goal.count, () => { if (isHelped) g.rig.hull = maxHull(g); }); return;
    case 'climb': climb(g, job, goal.rows, goal.weight); return;
    case 'depth': for (let row = 1; row <= goal.row + 20 && !isOver(g, job); row++) visit(g, row); return;
    case 'damage':
      visit(g, goal.row);
      while (!isOver(g, job)) { damageRig(g, 0.5, 'fall'); run(g, DT / 2); }
      return;
    case 'fuel':
      visit(g, 20);
      while (g.rig.fuel > 0.1 && !isOver(g, job)) { g.rig.fuel -= 0.05; run(g, DT / 2); }
      return;
    case 'units':
      visit(g, 20);
      while (cargoUnits(g) < baySize(g) && !isOver(g, job)) { g.cargo[0] = (g.cargo[0] ?? 0) + 1; run(g, DT / 2); }
      return;
    case 'light': {
      // Down one shaft after the other, as far as the lamp of this tier is made for.
      const last = LAMP_ROWS[g.jobTier - 1]?.bright ?? 0;
      for (const x of [20, 5, 34]) for (let row = 3; row < last && !isOver(g, job); row++) visit(g, row, x);
      return;
    }
    default: {
      const _exhaustive: never = goal;
      return _exhaustive;
    }
  }
}

describe('a job for a part of the rig', () => {
  it.each(CASES)('is done by the %s of tier %i, with everything else a tier behind', (part, tier) => {
    for (const perks of [NO_PERKS, ALL_PERKS]) {
      const { g, job } = onJob(part, tier, tier, perks);
      work(g, job, false);
      expect(g.status.kind).toBe('active');
      expect(job.ready, `${describeGearProgress(g, job)}, ${perks === NO_PERKS ? 'new driver' : 'all upgrades'}`).toBe(true);
    }
  });

  it.each(CASES.filter(([, tier]) => tier > 1))('is never done by a %s from before tier %i', (part, tier) => {
    for (const perks of [NO_PERKS, ALL_PERKS]) {
      const { g, job } = onJob(part, tier, tier - 1, perks);
      // Everything else is as good as it gets.
      for (const id of PART_IDS) if (id !== part) g.upgrades[id] = PARTS[id].tiers.length - 1;
      Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
      work(g, job, true);
      expect(job.ready, `${describeGearProgress(g, job)}, ${perks === NO_PERKS ? 'new driver' : 'all upgrades'}`).toBe(false);
    }
  });

  it.each(CASES)('is done by a better %s than that of tier %i', (part, tier) => {
    const { g, job } = onJob(part, tier, PARTS[part].tiers.length);
    work(g, job, false);
    expect(job.ready, describeGearProgress(g, job)).toBe(true);
  });

  it('counts nothing before the driver takes it', () => {
    for (const [part, tier] of CASES) {
      const { g, job } = onJob(part, tier);
      job.accepted = false;
      const goal = gearGoal(g, part);
      // The next test is about these.
      if (goal.kind === 'damage' || goal.kind === 'fuel' || goal.kind === 'units') continue;
      // Without the job, nothing ends the work.
      if (goal.kind === 'tiles') dig(g, job, 5, CELL.soil, goal.count);
      else if (goal.kind === 'depth') visit(g, goal.row);
      else if (goal.kind === 'light') for (let row = 3; row < 30; row++) visit(g, row);
      else if (goal.kind === 'climb') climb(g, job, goal.rows, goal.weight);
      else dig(g, job, 30, goal.kind === 'rock' ? rockCell(goal.rock) : goal.kind === 'magma' ? CELL.magma : CELL.soil, 3, () => { g.rig.hull = maxHull(g); });
      expect(job, `${part} ${tier}`).toMatchObject({ count: 0, ready: false });
    }
  });

  it('counts only what comes on top of the damage, the used fuel, and the ore from before the driver took it', () => {
    for (const tier of TIERS) for (const part of ['hull', 'tank', 'bay'] as const) {
      const { g, job } = onJob(part, tier);
      const what = `${part} ${tier}`;
      job.accepted = false;
      Object.assign(g.rig, { hull: 1, fuel: 1 });
      g.cargo[0] = baySize(g) - 1;
      expect(acceptJob(g, part)).toBe(true);
      visit(g, 400);
      expect(job.ready, what).toBe(false);
      expect(job.count, what).toBeLessThan(0.1);
      g.cargo[0] += 1;
      visit(g, 400);
      if (part === 'bay') expect(job.count, what).toBe(1);
      // With a repair, new fuel, and a sale, it can do the whole job.
      Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
      g.cargo[0] = 0;
      visit(g, 400);
      work(g, job, false);
      expect(job.ready, what).toBe(true);
    }
  });

  it('starts over with a repair, a full tank, or a sale', () => {
    for (const part of ['hull', 'tank', 'bay'] as const) {
      const { g, job } = onJob(part, 2);
      Object.assign(g.rig, { hull: maxHull(g) - 10, fuel: maxFuel(g) - 10 });
      g.cargo[0] = 10;
      visit(g, 30);
      expect(Math.round(job.count), part).toBe(10);
      Object.assign(g.rig, { hull: maxHull(g), fuel: maxFuel(g) });
      g.cargo[0] = 0;
      visit(g, 31);
      expect(job.count, part).toBeLessThan(0.1);
    }
  });

  it('is never lost again once it is done, and says so once', () => {
    const { g, job } = onJob('hull', 2);
    visit(g, 30);
    damageRig(g, 26, 'fall');
    const texts = run(g, 0.2).flatMap((e) => (e.kind === 'job' ? [e.text] : []));
    expect(texts).toEqual(['Hull job done. Collect at the board.']);
    g.rig.hull = maxHull(g);
    expect(run(g, 0.2).filter((e) => e.kind === 'job')).toEqual([]);
    expect(job.ready).toBe(true);
  });

  it('wants the damage of the hull at its depth, and keeps what the driver has lost higher up', () => {
    const { g, job } = onJob('hull', 2);
    visit(g, 10);
    damageRig(g, 26, 'fall');
    visit(g, 11);
    expect(job.ready).toBe(false);
    expect(describeGearProgress(g, job)).toBe('Now go down to 150\u00a0m');
    visit(g, 30);
    expect(job.ready).toBe(true);
  });

  it('goes back to what it was when the rig is lost', () => {
    const { g, job } = onJob('drill', 1);
    setJobs(g, job, ...PART_IDS.filter((id) => id !== 'drill').slice(0, BOARD.offers - 1).map((id) => gearJob(id, { accepted: false })));
    dig(g, job, 5, CELL.soil, 6);
    expect(job.count).toBeGreaterThan(3);
    wreck(g, 'scuttle');
    expect(findJob(respawn(g), 'drill')).toMatchObject({ accepted: true, count: 0, ready: false });
  });
});

describe('help that does not count', () => {
  it('leaves rock from a charge out', () => {
    const { g, job } = onJob('drill', 3);
    for (let y = 48; y < 56; y++) for (let x = 14; x < 26; x++) setCell(g.world, x, y, rockCell(0));
    putInCell(g, 20, 51);
    g.items.cap = 1;
    expect(useItem(g, 'cap')).toBe(true);
    run(g, 4);
    expect(getCell(g.world, 21, 51)).toBe(CELL.empty);
    expect(job.count).toBe(0);
  });

  it('leaves a slingshot and a light bay out of a climb', () => {
    const { g, job } = onJob('engine', 2);
    for (let y = 1; y <= 60; y++) setCell(g.world, 20, y, CELL.empty);
    g.cargo[0] = 8;
    putInCell(g, 20, 60);
    g.items.slingshot = 1;
    expect(useItem(g, 'slingshot')).toBe(true);
    run(g, 2);
    expect(g.rig.y).toBeLessThan(20);
    expect(job.ready).toBe(false);

    const light = onJob('engine', 2, 6);
    climb(light.g, light.job, 40, 7);
    expect(light.job.ready).toBe(false);
    expect(describeGearProgress(light.g, light.job)).toBe('Ore weighs 7 of 8');
  });

  it('can be done with the drill of its tier at every depth that the card names, across and down', () => {
    for (const perks of [NO_PERKS, ALL_PERKS]) for (const have of [1, 2]) {
      const goal = gearGoal(onJob('drill', 2).g, 'drill');
      if (goal.kind !== 'speed') throw new Error('no speed');
      for (const row of [goal.fromRow, 30, goal.toRow]) {
        const { g, job } = onJob('drill', 2, have, perks);
        dig(g, job, row, CELL.soil, goal.count * 3);
        expect(job.ready, `drill ${have} across at ${row}`).toBe(have === 2);
      }
      for (const row of [goal.fromRow, goal.toRow - goal.count]) {
        const { g, job } = onJob('drill', 2, have, perks);
        for (let y = row; y <= goal.toRow + 20; y++) setCell(g.world, 20, y, CELL.soil);
        putInCell(g, 20, row - 1);
        for (let i = 0; i < 400 && g.rig.y < goal.toRow + 10 && !job.ready; i++) { g.rig.fuel = maxFuel(g); run(g, 0.05, { down: true }); }
        expect(job.ready, `drill ${have} down from ${row}`).toBe(have === 2);
      }
    }
    // Below that, no tile counts.
    const { g, job } = onJob('drill', 2, 6);
    dig(g, job, 41, CELL.soil, 30);
    expect(job.count).toBe(0);
  });

  it('leaves the sky over the town out of a climb', () => {
    for (const tier of TIERS) {
      const { g, job } = onJob('engine', tier, 6);
      const goal = gearGoal(g, 'engine');
      if (goal.kind !== 'climb') throw new Error('no climb');
      g.cargo[0] = goal.weight;
      // From a few rows below the town, or from the landing pad.
      for (const below of [goal.rows - 2, 0]) {
        for (let y = 0; y <= below; y++) setCell(g.world, 20, y, CELL.empty);
        if (below > 0) putInCell(g, 20, below);
        else Object.assign(g.rig, { x: WORLD.spawnX, y: -RIG.halfHeight, vy: 0 });
        for (let i = 0; i < 300; i++) { g.rig.fuel = maxFuel(g); run(g, 0.05, { up: true }); }
        expect(g.rig.y).toBeLessThan(-8);
        expect(job.ready, `tier ${tier} from ${below}`).toBe(false);
      }
    }
  });

  it('counts a tile that the Lens melts for the drill as long as the drill alone takes', () => {
    for (const level of [3, 5, 6]) for (const perks of [NO_PERKS, ALL_PERKS]) {
      const weak = onJob('drill', 2, 1, perks);
      withAugment(weak.g, 'lens', level);
      dig(weak.g, weak.job, 20, CELL.soil, 120);
      expect(weak.g.stats.tilesDug).toBeGreaterThan(60);
      expect(weak.job.ready, `Lens ${level}`).toBe(false);
      const right = onJob('drill', 2, 2, perks);
      withAugment(right.g, 'lens', level);
      dig(right.g, right.job, 20, CELL.soil, 60);
      expect(right.job.ready, `Lens ${level}`).toBe(true);
    }
  });

  it('lets what was there before go first, with a sale, a repair, or fuel', () => {
    const bay = onJob('bay', 1);
    bay.job.accepted = false;
    bay.g.cargo[0] = 2;
    acceptJob(bay.g, 'bay');
    bay.g.cargo[1] = 6;
    visit(bay.g, 20);
    expect(bay.job.count).toBe(6);
    bay.g.cargo[0] = 0;
    visit(bay.g, 20);
    expect(bay.job.count).toBe(6);
    bay.g.cargo[1] = 5;
    visit(bay.g, 20);
    expect(bay.job.count).toBe(5);
    bay.g.cargo[1] = 7;
    visit(bay.g, 20);
    expect(bay.job.ready).toBe(true);

    const { g, job } = onJob('hull', 2);
    job.accepted = false;
    g.rig.hull = maxHull(g) - 12;
    acceptJob(g, 'hull');
    // 20 of damage, of which a kit repairs 10 and then another 10.
    for (const [change, count] of [[-20, 20], [10, 20], [10, 12], [-11, 23], [-1, 24]] as const) {
      g.rig.hull += change;
      visit(g, 40);
      expect(job.count, `after ${change}`).toBeCloseTo(count);
    }
    expect(job.ready).toBe(true);
  });

  it('takes nothing back for the fuel of the Pipeline, and a weaker tank is still not enough', () => {
    const { g, job } = onJob('tank', 6);
    withAugment(g, 'pipeline', 6);
    g.outposts.push({ x: 20, row: 200 });
    putInCell(g, 20, 300);
    for (let i = 0; i < 90; i++) { g.rig.fuel -= 1; run(g, DT / 2); }
    expect(job.ready).toBe(false);
    expect(job.count).toBeGreaterThan(89);
    putInCell(g, 20, 205);
    run(g, 5);
    expect(g.rig.fuel).toBeCloseTo(maxFuel(g), 1);
    expect(job.count).toBeGreaterThan(89);
    for (let i = 0; i < 10; i++) { g.rig.fuel -= 1; run(g, DT / 2); }
    expect(job.ready).toBe(true);

    for (const tier of TIERS.slice(1)) {
      const weak = onJob('tank', tier, tier - 1, ALL_PERKS);
      withAugment(weak.g, 'pipeline', 6);
      weak.g.upgrades.tank = tier - 2;
      putInCell(weak.g, 20, 8);
      for (let i = 0; i < 400; i++) { weak.g.rig.fuel = Math.max(1, weak.g.rig.fuel - 1); run(weak.g, DT); }
      expect(weak.job.ready, `tank ${tier}`).toBe(false);
    }
  });

  it('takes nothing back for what the Living hull repairs, and a weaker hull is still not enough', () => {
    const mine = (g: Game): void => {
      const ty = Math.floor(g.rig.y) + 1;
      setCell(g.world, 20, ty, oreCell(0));
      const { hull } = g.rig;
      for (let i = 0; i < 200 && g.rig.hull === hull; i++) { g.rig.fuel = maxFuel(g); run(g, DT, { down: true }); }
      expect(g.rig.hull).toBeGreaterThan(hull);
      g.cargo[0] = 0;
    };
    const { g, job } = onJob('hull', 6);
    withAugment(g, 'living', 6);
    putInCell(g, 20, 395);
    damageRig(g, 170, 'fall');
    run(g, DT);
    expect(job.count).toBeCloseTo(170);
    mine(g);
    expect(job.count).toBeCloseTo(170);
    damageRig(g, 6, 'fall');
    run(g, DT);
    expect(job.ready).toBe(true);

    const weak = onJob('hull', 4, 3);
    withAugment(weak.g, 'living', 5);
    weak.g.upgrades.hull = 2;
    putInCell(weak.g, 20, 155);
    // That is much more damage than the job asks for, and the ore repairs all of it.
    for (let i = 0; i < 90; i++) {
      damageRig(weak.g, 1, 'fall');
      mine(weak.g);
    }
    expect(weak.job.count).toBe(maxHull(weak.g));
    expect(weak.job.ready).toBe(false);
  });

  it('does not count what the Bottomless bay holds on top of its size', () => {
    for (const tier of TIERS.slice(1)) {
      const { g, job } = onJob('bay', tier, tier - 1, ALL_PERKS);
      withAugment(g, 'bottomless', 6);
      g.upgrades.bay = tier - 2;
      g.cargo[0] = 300;
      visit(g, 20);
      expect(job.count, `bay ${tier}`).toBe(baySize(g));
      expect(job.ready, `bay ${tier}`).toBe(false);
    }
  });

  it('never counts ground for the lamp that the driver has seen before', () => {
    const { g, job } = onJob('lamp', 2);
    g.seen.fill(1);
    for (let row = 3; row < 70; row++) visit(g, row);
    expect(job.count).toBe(0);
  });
});

describe('the offers for the equipment', () => {
  it('say which part they are made for, only to a driver who does not have it', () => {
    for (const [part, tier] of CASES) {
      const g = createGame(1);
      g.jobTier = tier;
      g.upgrades[part] = tier - 1;
      expect(partNeeded(g, part)).toBeNull();
      if (tier === 1) continue;
      g.upgrades[part] = tier - 2;
      expect(partNeeded(g, part)).toBe(PARTS[part].tiers[tier - 1]?.name);
    }
  });

  it('can be taken without the part, and done once the driver has bought it', () => {
    const { g, job } = onJob('bay', 3, 2);
    expect(job.accepted).toBe(true);
    work(g, job, true);
    expect(job.ready).toBe(false);
    g.upgrades.bay = 2;
    work(g, job, true);
    expect(job.ready).toBe(true);
  });

  it('pay, give the item, and go back to nothing when the driver drops them', () => {
    const { g, job } = onJob('drill', 1);
    job.count = 9;
    dropJob(g, 'drill');
    expect(offerOf(g, 'drill')).toMatchObject({ count: 0, accepted: false });
    acceptJob(g, 'drill');
    const taken = offerOf(g, 'drill');
    finishJob(g, taken);
    const { cash, items: { cap } } = g;
    expect(collectJob(g, 'drill')).toBe(taken.pay);
    expect(g.cash).toBe(cash + taken.pay);
    expect(g.items.cap).toBe(cap + 1);
    expect(collectJob(g, 'drill')).toBe(0);
  });

  it('ask for what is there', () => {
    const worlds = [1, 2, 3].map((seed) => createGame(seed).world);
    const inGround = (has: (tile: ReturnType<typeof tileOf>) => boolean): number =>
      Math.min(...worlds.map((world) => world.cells.reduce((sum, code) => sum + (has(tileOf(code)) ? 1 : 0), 0)));
    for (const [part, tier] of CASES) {
      const goal = gearGoal({ jobTier: tier, perks: NO_PERKS }, part);
      if (goal.kind === 'rock') {
        expect(ROCKS[goal.rock]?.minDrill).toBe(tier - 1);
        expect(inGround((tile) => tile.kind === 'rock' && tile.index === goal.rock)).toBeGreaterThan(5 * goal.count);
      }
      if (goal.kind === 'magma') expect(inGround((tile) => tile.kind === 'magma')).toBeGreaterThan(5 * goal.count);
    }
    expect(Math.min(...worlds.map((world) => world.cells.indexOf(CELL.magma)))).toBeGreaterThanOrEqual(WORLD.magmaRow * WORLD.width);
  });

  it('name the item that comes with the pay', () => {
    const { detail } = describeGear({ jobTier: 1, perks: NO_PERKS }, 'drill');
    expect(detail).toContain(`Also pays one ${ITEMS.cap.name.toLowerCase()}.`);
  });

  it('have words that fit a phone, for each job and its progress', () => {
    for (const [part, tier] of CASES) for (const perks of [NO_PERKS, ALL_PERKS]) {
      const { g, job } = onJob(part, tier, tier, perks);
      const { title, detail } = describeGear(g, part);
      expect(title.length, title).toBeLessThanOrEqual(34);
      expect(detail.length, detail).toBeLessThanOrEqual(110);
      job.count = 1e6;
      expect(describeGearProgress(g, job).length).toBeLessThanOrEqual(34);
    }
  });

  it('have a goal for every part and every tier', () => {
    for (const part of PART_IDS) expect(GEAR[part]).toHaveLength(BOARD.tiers);
  });
});

describe('a job for the equipment in a save', () => {
  it('comes back with what is done', () => {
    const g = createGame(2);
    g.jobTier = 2;
    takeJob(g, 'drill');
    takeJob(g, 'engine');
    Object.assign(offerOf(g, 'drill'), { count: 3, times: [1, 2.5, 3] });
    Object.assign(offerOf(g, 'engine'), { from: 14, ready: true });
    const loaded = loadGame({ getItem: () => serialize(g), setItem: () => undefined, removeItem: () => undefined });
    if (loaded.kind !== 'loaded') throw new Error(loaded.kind);
    expect(loaded.game.jobs).toEqual(g.jobs);
  });
});
