// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { acceptJob, jobProgress, type Job } from '../src/sim/jobs';
import { createGame, type Game } from '../src/sim/state';
import { begin, button, menuTitle, mouseClick, play, tap } from './page';

let game: Game;
const text = (selector: string): string => document.querySelector(selector)?.textContent ?? '';

function open(id: BuildingId): void {
  const building = BUILDINGS.find((b) => b.id === id);
  if (!building) throw new Error(`no building ${id}`);
  begin(game);
  Object.assign(game.rig, { x: building.x + building.width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
}

function find(kind: Job['kind']): Job {
  const job = game.jobs.find((j) => j.kind === kind);
  if (!job) throw new Error(`no ${kind}`);
  return job;
}

/** Accepts the survey and reaches two of its three markers. */
function startSurvey(): Job {
  const job = find('survey');
  acceptJob(game, 'survey');
  if (job.kind === 'survey') job.markers.slice(0, 2).forEach((m) => { m.reached = true; });
  return job;
}

beforeEach(() => { game = begin(createGame(1)); });

describe('the job board', () => {
  it('takes a job, shows it on the screen, and pays when it is done', () => {
    open('jobs');
    expect(menuTitle()).toBe('Job board');
    button('job-gallery').click();
    const job = find('gallery');
    expect(job.accepted).toBe(true);
    tap('Escape');
    play(0.1);
    expect(text('.jobs')).toContain(`0 of ${jobProgress(game, job).goal}`);
    if (job.kind === 'gallery') job.dug = job.tiles;
    const { cash } = game;
    open('jobs');
    tap('Enter');
    expect(game.cash).toBe(cash + job.pay);
  });

  it('asks before it drops a job, and Enter keeps the job', () => {
    const job = startSurvey();
    open('jobs');
    button('job-survey').focus();
    tap('Enter');
    expect(menuTitle()).toBe('Drop this job?');
    tap('Enter');
    expect(menuTitle()).toBe('Job board');
    expect(jobProgress(game, job).done).toBe(2);
    button('job-survey').click();
    button('drop').click();
    expect(job.accepted).toBe(false);
    expect(jobProgress(game, job).done).toBe(0);
    expect(menuTitle()).toBe('Job board');
  });

  it('keeps the job on Escape', () => {
    const job = startSurvey();
    open('jobs');
    button('job-survey').click();
    expect(menuTitle()).toBe('Drop this job?');
    tap('Escape');
    expect(menuTitle()).toBe('Job board');
    expect(job.accepted).toBe(true);
    expect(jobProgress(game, job).done).toBe(2);
  });

  it('ignores the second click of a double-click on Drop, and takes a later one', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(10_000);
    const job = startSurvey();
    open('jobs');
    clock.mockReturnValue(12_000);
    mouseClick('job-survey');
    clock.mockReturnValue(12_404);
    button('drop').focus();
    mouseClick('drop');
    expect(menuTitle()).toBe('Drop this job?');
    expect(job.accepted).toBe(true);
    expect(document.activeElement).toBe(button('keep'));
    clock.mockReturnValue(12_600);
    mouseClick('drop');
    expect(menuTitle()).toBe('Job board');
    expect(job.accepted).toBe(false);
    clock.mockRestore();
  });

  it('does not drop a job when you double-click to take it', () => {
    open('jobs');
    button('job-survey').click();
    button('job-survey').click();
    expect(find('survey').accepted).toBe(true);
    tap('Escape');
    expect(menuTitle()).toBe('Job board');
    tap('Escape');
    expect(menuTitle()).toBeNull();
  });

  it('keeps progress however often you tap Enter after collecting a delivery', () => {
    const survey = startSurvey();
    const delivery = find('delivery');
    acceptJob(game, 'delivery');
    if (delivery.kind === 'delivery') game.cargo[delivery.ore] = delivery.units;
    game.cargo[3] = (game.cargo[3] ?? 0) + 1;
    open('jobs');
    tap('Enter');
    expect(game.stats.jobsDone).toBe(1);
    tap('Enter', 5);
    expect(jobProgress(game, survey).done).toBe(2);
  });
});

describe('free fuel', () => {
  it('says why a driver who holds delivery ore does not get any', () => {
    const delivery = find('delivery');
    acceptJob(game, 'delivery');
    if (delivery.kind === 'delivery') game.cargo[delivery.ore] = 1;
    game.cash = 0;
    game.rig.fuel = 1;
    open('depot');
    expect(text('.menu-body')).toContain('Free fuel is only for a rig with an empty bay');
    expect(text('.menu-body')).toContain('Drop the delivery job');
    if (delivery.kind === 'delivery') game.cargo[delivery.ore] = delivery.units;
    open('depot');
    expect(text('.menu-body')).toContain('Collect the pay for your delivery');
    expect(text('.menu-body')).not.toContain('Drop the delivery job');
    game.cargo.fill(0);
    open('depot');
    expect(button('charity').disabled).toBe(false);
    expect(text('.menu-body')).not.toContain('empty bay');
  });
});
