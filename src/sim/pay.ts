import { collectJob } from './board';
import { idOf, isJobReady } from './jobs';
import type { Game } from './state';

/** The cash for everything on the board that is done and not paid yet. */
export const payReady = (g: Game): number => g.jobs.reduce((sum, job) => sum + (isJobReady(g, job) ? job.pay : 0), 0);

/** Pays for all of that at once, and returns the cash. The last job of a tier brings up the next one, as always. */
export const collectAll = (g: Game): number => [...g.jobs].reduce((sum, job) => sum + collectJob(g, idOf(job)), 0);
