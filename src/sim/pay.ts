import { JOB_KINDS } from '../data/jobs';
import { PART_IDS } from '../data/parts';
import { collectGear, gearPay } from './gear';
import { collectJob, isJobReady } from './jobs';
import type { Game } from './state';

/** The cash for everything on the board that is done and not paid yet, with the jobs for the equipment. */
export function payReady(g: Game): number {
  const jobs = g.jobs.reduce((sum, job) => sum + (isJobReady(g, job) ? job.pay : 0), 0);
  return PART_IDS.reduce((sum, id) => sum + (g.gear[id].ready ? gearPay(g, id) : 0), jobs);
}

/**
 * Pays for all of that at once, and returns the cash. Pay can open an equipment job that is done right away. That
 * one waits for the next time, so this never pays anything else than what `payReady` said.
 */
export function collectAll(g: Game): number {
  const jobs = JOB_KINDS.reduce((sum, kind) => sum + collectJob(g, kind), 0);
  return PART_IDS.reduce((sum, id) => sum + collectGear(g, id), jobs);
}
