import { describe, expect, it } from 'vitest';
import { GEAR } from '../src/data/gear';
import { BOARD } from '../src/data/jobs';
import { PART_IDS } from '../src/data/parts';
import { NO_PERKS } from '../src/data/perks';
import { openBoard } from '../src/sim/board';
import { collectAll, payReady } from '../src/sim/pay';
import { createGame } from '../src/sim/state';
import { deliveryJob, finishJob, gearJob, setJobs, surveyJob } from './helpers';

describe('the pay for everything that is done', () => {
  it('is the pay of all three jobs, with the permanent upgrade, and brings up the next tier', () => {
    for (const jobs of [0, 2]) for (let tier = 1; tier <= BOARD.tiers; tier++) {
      const g = createGame(1, { ...NO_PERKS, jobs });
      openBoard(g, tier);
      const done = g.jobs.slice(-BOARD.most);
      const total = done.reduce((sum, job) => sum + job.pay, 0);
      for (const job of done) finishJob(g, job);
      const before = { cash: g.cash, items: { ...g.items } };
      for (const job of done) { const item = job.kind === 'gear' ? GEAR[job.part][tier - 1]?.item : undefined; if (item) before.items[item] += 1; }
      expect(payReady(g)).toBe(total);
      expect(collectAll(g)).toBe(total);
      expect(g.cash).toBe(before.cash + total);
      expect(g.stats).toMatchObject({ jobsDone: BOARD.most, jobPay: total });
      expect(g.jobTier).toBe(tier + 1);
      expect(g.items).toEqual(before.items);
      expect(g.cargo.every((units) => units === 0)).toBe(true);
      expect(payReady(g)).toBe(0);
      expect(collectAll(g)).toBe(0);
      expect(g.cash).toBe(before.cash + total);
    }
  });

  it('leaves everything that is not done as it is', () => {
    const g = createGame(1);
    const survey = surveyJob([[5, 10], [9, 10]]);
    survey.markers.slice(1).forEach((marker) => { marker.reached = true; });
    const waiting = [survey, deliveryJob({ accepted: false }), gearJob('tank', { count: 5 })] as const;
    setJobs(g, ...waiting, gearJob('bay', { ready: true, pay: 130 }), ...PART_IDS.slice(0, 2).map((id) => gearJob(id, { accepted: false })));
    const before = structuredClone(waiting);
    expect(payReady(g)).toBe(130);
    expect(collectAll(g)).toBe(130);
    expect(g.jobs.slice(0, 3)).toEqual(before);
    expect(g.jobs[3]).toMatchObject({ paid: true, accepted: false });
    expect(g.jobTier).toBe(1);
  });
});
