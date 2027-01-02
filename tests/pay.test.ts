import { describe, expect, it } from 'vitest';
import { GEAR } from '../src/data/gear';
import { JOB_KINDS } from '../src/data/jobs';
import { PART_IDS } from '../src/data/parts';
import { gearPay } from '../src/sim/gear';
import { acceptJob } from '../src/sim/jobs';
import { collectAll, payReady } from '../src/sim/pay';
import { createGame } from '../src/sim/state';
import { finishGear, finishJob } from './helpers';

describe('the pay for everything that is done', () => {
  it('is the pay of the three jobs and of those for the equipment, with the permanent upgrade', () => {
    for (const jobs of [0, 2]) {
      const g = createGame(1, { jobs, dig: 0, fuel: 0, armor: 0, price: 0, kit: 0 });
      const total = g.jobs.reduce((sum, job) => sum + job.pay, 0) + PART_IDS.reduce((sum, id) => sum + gearPay(g, id), 0);
      for (const job of g.jobs) finishJob(g, job);
      for (const id of PART_IDS) finishGear(g, id);
      const before = { cash: g.cash, items: { ...g.items } };
      for (const id of PART_IDS) { const item = GEAR[id][0]?.item; if (item) before.items[item] += 1; }
      expect(payReady(g)).toBe(total);
      expect(collectAll(g)).toBe(total);
      expect(g.cash).toBe(before.cash + total);
      expect(g.stats).toMatchObject({ jobsDone: JOB_KINDS.length + PART_IDS.length, jobPay: total });
      expect(g.jobLevels).toEqual({ delivery: 2, survey: 2, gallery: 2 });
      expect(PART_IDS.map((id) => g.gear[id].step)).toEqual(PART_IDS.map(() => 1));
      expect(before.items.cap).toBeGreaterThan(0);
      expect(g.items).toEqual(before.items);
      expect(g.cargo.every((units) => units === 0)).toBe(true);
      expect(payReady(g)).toBe(0);
      expect(collectAll(g)).toBe(0);
      expect(g.cash).toBe(before.cash + total);
    }
  });

  it('leaves everything that is not done as it is', () => {
    const g = createGame(1);
    acceptJob(g, 'survey');
    const [survey, gallery] = (['survey', 'gallery'] as const).map((kind) => g.jobs.find((job) => job.kind === kind));
    if (survey?.kind !== 'survey' || !gallery) throw new Error('no jobs');
    for (const marker of survey.markers.slice(1)) marker.reached = true;
    g.gear.tank.count = 5;
    finishGear(g, 'bay');
    const pay = gearPay(g, 'bay');
    expect(payReady(g)).toBe(pay);
    expect(collectAll(g)).toBe(pay);
    expect(g.jobs).toContain(survey);
    expect(g.jobs).toContain(gallery);
    expect(survey.accepted).toBe(true);
    expect(gallery.accepted).toBe(false);
    expect(g.gear.tank).toEqual({ step: 0, count: 5, ready: false });
  });

  it('does not pay for a job that the pay itself opens, until the next time', () => {
    const g = createGame(1);
    g.upgrades.drill = 3;
    g.gear.drill.step = 2;
    g.rocksCut.splice(0, 2, 40, 40);
    finishGear(g, 'drill');
    expect(payReady(g)).toBe(3_000);
    expect(collectAll(g)).toBe(3_000);
    expect(g.gear.drill).toEqual({ step: 3, count: 40, ready: true });
    expect(payReady(g)).toBe(13_000);
    expect(collectAll(g)).toBe(13_000);
    expect(payReady(g)).toBe(0);
  });
});
