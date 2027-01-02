// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { GEAR } from '../src/data/gear';
import { BOARD, type JobId } from '../src/data/jobs';
import { PART_IDS, PARTS } from '../src/data/parts';
import { Effects } from '../src/render/fx';
import { collectJob, openBoard } from '../src/sim/board';
import { idOf, jobProgress, takenJobs, type Job, type OrePlace } from '../src/sim/jobs';
import { createGame, type Game } from '../src/sim/state';
import { formatCash, formatMeters } from '../src/util';
import { deliveryJob, finishJob, galleryJob, gearJob, offerOf, setJobs, surveyJob } from './helpers';
import { begin, button, css, currentGame, fitWindow, menuTitle, mouseClick, play, reload, tap } from './page';

let game: Game;
const text = (selector: string): string => document.querySelector(selector)?.textContent ?? '';

function open(id: BuildingId): void {
  const building = BUILDINGS.find((b) => b.id === id);
  if (!building) throw new Error(`no building ${id}`);
  begin(game);
  Object.assign(game.rig, { x: building.x + building.width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
}

/** Offers for the places on the board that a test does not care about. */
const others = (...ids: readonly JobId[]): Job[] =>
  PART_IDS.filter((id) => !ids.includes(id)).slice(0, BOARD.offers - ids.length).map((id) => gearJob(id, { accepted: false }));

/** A board where the driver has taken a survey and reached two of its three markers. */
function startSurvey(): Job {
  const job = surveyJob([[4, 12], [14, 12], [30, 12]]);
  job.markers.slice(0, 2).forEach((m) => { m.reached = true; });
  setJobs(game, job, ...others('survey'));
  return job;
}

/** Two jobs of this tier are paid, and the third one is done. */
function finishTierButOne(): void {
  const jobs = game.jobs.slice(0, BOARD.most);
  for (const job of jobs) finishJob(game, job);
  for (const job of jobs.slice(1)) collectJob(game, idOf(job));
}

const cards = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#screen .offers .offer')];
/** What a card says to the player, without the hidden texts that hold its place. */
const says = (card: HTMLElement | undefined, part: string): string => card?.querySelector(`.${part} > :not(.ghost)`)?.textContent ?? 'nothing';

beforeEach(() => { game = begin(createGame(1)); });

describe('the job board', () => {
  it('takes a job, shows it on the screen, and pays when it is done', () => {
    setJobs(game, galleryJob(9, { accepted: false }), ...others('gallery'));
    open('jobs');
    expect(menuTitle()).toBe('Job board');
    button('job-gallery').click();
    const job = offerOf(game, 'gallery');
    expect(job.accepted).toBe(true);
    tap('Escape');
    play(0.1);
    expect(text('.jobs')).toContain('0 of 9 tiles');
    finishJob(game, job);
    const { cash } = game;
    open('jobs');
    tap('Enter');
    expect(game.cash).toBe(cash + job.pay);
  });

  it('shows on the screen where the ore of a delivery has to come from', () => {
    setJobs(game, deliveryJob({ units: 6, place: { fromRow: 20, side: 'left' } }));
    play(0.1);
    expect(text('.jobs')).toContain('0 of 6, left side, 100\u00a0m or deeper');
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
    expect(text('.menu-body')).toContain('You lose this progress. The board then offers the same kind of work in another place, for the same pay.');
    button('drop').click();
    const next = offerOf(game, 'survey');
    expect(next).not.toBe(job);
    expect(next.accepted).toBe(false);
    expect(jobProgress(game, next).done).toBe(0);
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
    expect(offerOf(game, 'survey').accepted).toBe(false);
    clock.mockRestore();
  });

  it('does not drop a job when you double-click to take it', () => {
    startSurvey().accepted = false;
    open('jobs');
    button('job-survey').click();
    button('job-survey').click();
    expect(offerOf(game, 'survey').accepted).toBe(true);
    tap('Escape');
    expect(menuTitle()).toBe('Job board');
    tap('Escape');
    expect(menuTitle()).toBeNull();
  });

  it('keeps progress however often you tap Enter after collecting a job', () => {
    const survey = startSurvey();
    setJobs(game, deliveryJob({ units: 2, found: [2, 0] }), survey, ...others('delivery', 'survey'));
    Object.assign(game.cargo, [2, 0, 0, 1]);
    open('jobs');
    tap('Enter');
    expect(game.stats.jobsDone).toBe(1);
    tap('Enter', 5);
    expect(jobProgress(game, survey).done).toBe(2);
  });

  it('gives out three jobs, and the others wait', () => {
    open('jobs');
    expect(cards()).toHaveLength(BOARD.offers);
    expect(text('.tier-head')).toBe(`Tier 1 of ${BOARD.tiers}Take up to three of these.`);
    for (const job of game.jobs.slice(0, 2)) button(`job-${idOf(job)}`).click();
    expect(text('.tier-head')).toContain('Take one more of these.');
    button(`job-${idOf(game.jobs[2]!)}`).click();
    expect(text('.tier-head')).toContain('You have all the jobs that you can take. Finish all three for the next tier.');
    expect(cards().map((card) => [card.querySelector('button')?.textContent, card.querySelector('button')?.disabled])).toEqual([
      ...Array.from({ length: 3 }, () => ['Drop', false]), ...Array.from({ length: 3 }, () => ['Take job', true]),
    ]);
  });

  it('keeps a paid job in its place until the third one brings up the next tier', () => {
    const before = [...game.jobs];
    for (const job of before.slice(0, 3)) finishJob(game, job);
    open('jobs');
    const first = before[0]!;
    button(`job-${idOf(first)}`).click();
    expect(game.jobs).toEqual(before);
    expect(says(cards()[0], 'offer-progress')).toBe('Done and paid');
    expect(cards()[0]?.querySelector('button:not(.ghost)')).toBeNull();
    expect(text('.tier-head')).toContain('Finish both for the next tier.');
    button(`job-${idOf(before[1]!)}`).click();
    expect(text('.tier-head')).toContain('Finish the last one for the next tier.');
    expect(document.querySelectorAll('.pip.done')).toHaveLength(2);
    button(`job-${idOf(before[2]!)}`).click();
    expect(text('.tier-head')).toBe(`Tier 2 of ${BOARD.tiers}Take up to three of these.`);
    expect(document.querySelectorAll('.pip.done')).toHaveLength(0);
    expect(cards().every((card) => card.querySelector('button')?.textContent === 'Take job')).toBe(true);
  });

  it('takes no job of the next tier with the second click of the one that brought it up', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(20_000);
    finishTierButOne();
    open('jobs');
    clock.mockReturnValue(22_000);
    const last = game.jobs.find((job) => job.accepted)!;
    mouseClick(`job-${idOf(last)}`);
    expect(game.jobTier).toBe(2);
    clock.mockReturnValue(22_200);
    for (const job of game.jobs) mouseClick(`job-${idOf(job)}`);
    expect(game.jobs.some((job) => job.accepted)).toBe(false);
    clock.mockReturnValue(23_000);
    mouseClick(`job-${idOf(game.jobs[0]!)}`);
    expect(game.jobs[0]?.accepted).toBe(true);
    clock.mockRestore();
  });

  it('says that there is no more work after the last tier', () => {
    openBoard(game, BOARD.tiers);
    finishTierButOne();
    open('jobs');
    button(`job-${idOf(game.jobs.find((job) => job.accepted)!)}`).click();
    expect(cards()).toEqual([]);
    expect(text('.menu-body')).toContain(`You have done all ${BOARD.tiers} tiers. There is no more work here in this run.`);
    tap('Escape');
    expect(menuTitle()).toBeNull();
  });
});

describe('the button that collects everything', () => {
  const shown = (): string[] => [...button('collect-all').children].map((part) => part.textContent);
  /** Two jobs that are done, and a third one that is not. */
  const twoDone = (): void => setJobs(game, surveyJob([[4, 12], [9, 12]]), gearJob('drill', { ready: true, pay: 130 }), gearJob('bay', { ready: true, pay: 120 }), ...others('survey', 'drill', 'bay'));

  it('shows the total of all that is done, and pays it with one tap', () => {
    twoDone();
    const { cash } = game;
    open('jobs');
    expect(shown()).toEqual(['Collect all', '$250']);
    expect(document.activeElement).toBe(button('collect-all'));
    button('collect-all').click();
    expect(game.cash).toBe(cash + 250);
    expect(text('.balance')).toBe(`You have ${formatCash(game.cash)}`);
    expect(menuTitle()).toBe('Job board');
    expect([...document.querySelectorAll('#screen .offer button:not(.ghost)')].map((b) => b.textContent)).toEqual(['Drop', 'Take job', 'Take job', 'Take job']);
  });

  it('counts down as you collect one job after the other, and stays in its place when nothing is left', () => {
    twoDone();
    open('jobs');
    button('job-drill').click();
    expect(shown()).toEqual(['Collect all', '$120']);
    expect(button('collect-all').disabled).toBe(false);
    button('job-bay').click();
    expect(shown()).toEqual(['Collect all', '$0']);
    expect(button('collect-all').disabled).toBe(true);
  });

  it('brings up the next tier with the third job, and takes nothing from it with a second click', () => {
    const clock = vi.spyOn(performance, 'now').mockReturnValue(30_000);
    for (const job of game.jobs.slice(0, BOARD.most)) finishJob(game, job);
    open('jobs');
    clock.mockReturnValue(32_000);
    mouseClick('collect-all');
    expect([game.jobTier, game.stats.jobsDone]).toEqual([2, BOARD.most]);
    clock.mockReturnValue(32_200);
    for (const job of game.jobs) mouseClick(`job-${idOf(job)}`);
    expect(takenJobs(game)).toEqual([]);
    expect(shown()).toEqual(['Collect all', '$0']);
    clock.mockRestore();
  });

  // With more cash, the text before the button gets longer. In a narrow window, that must not push the button to another line.
  it.each([[320, true], [500, true], [590, true], [639, true], [640, false], [1366, false]])('has a line of its own in a narrow window, whatever the cash: %i px', (width, isAlone) => {
    fitWindow(width, 800);
    open('jobs');
    const cash = document.querySelector('.shop-top > .balance');
    if (!cash) throw new Error('no cash');
    expect(getComputedStyle(cash).flexBasis === '100%').toBe(isAlone);
  });

  it('saves the pay at once, so it is there after the page reloads', () => {
    twoDone();
    open('jobs');
    button('collect-all').click();
    const { cash } = game;
    reload('kill');
    button('continue').click();
    expect(currentGame()).not.toBe(game);
    expect(currentGame().cash).toBe(cash);
    expect(currentGame().jobs.filter(({ paid }) => paid)).toHaveLength(2);
  });
});

describe('a depth in a shop', () => {
  /** The first two find a depth with its unit, and the last one a number that could end up on another line than its unit. */
  const depths = (): number => text('#screen').match(/\d\u00a0m(?![a-z])/g)?.length ?? 0;
  const loose = (): string[] => text('#screen').match(/.{0,20}\d m(?![a-z])/g) ?? [];

  it('never leaves its unit alone on the next line: job board, and the pause menu', () => {
    const markers = [[5, 30], [9, 250]] as const;
    const place: OrePlace = { fromRow: 231, side: 'left' };
    const jobs: Job[] = [
      ...(['line', 'slope', 'zigzag', 'sides'] as const).map((shape) => surveyJob(markers, { shape })),
      deliveryJob({ place }), deliveryJob({ place: { ...place, side: null } }), deliveryJob({ second: { ore: 3, units: 2 } }), galleryJob(40),
    ];
    for (const job of jobs) {
      setJobs(game, job, ...others(idOf(job)));
      open('jobs');
      expect(loose(), JSON.stringify(job)).toEqual([]);
      expect(depths(), JSON.stringify(job)).toBeGreaterThan(0);
      tap('Escape');
      tap('Escape');
      expect(menuTitle()).toBe('Paused');
      expect(loose(), JSON.stringify(job)).toEqual([]);
      tap('Escape');
    }
  });

  it('never leaves its unit alone on the next line: jobs for the equipment', () => {
    for (let tier = 1; tier <= BOARD.tiers; tier++) for (const part of PART_IDS) {
      game.jobTier = tier;
      setJobs(game, gearJob(part), ...others(part));
      open('jobs');
      const { goal } = GEAR[part][tier - 1]!;
      const row = goal.kind === 'depth' || goal.kind === 'damage' ? goal.row : goal.kind === 'speed' ? goal.fromRow : null;
      if (row !== null) expect(text('.offers')).toContain(formatMeters(row * 5));
      expect(loose()).toEqual([]);
      tap('Escape');
    }
  });

  it.each([['supply', 1], ['bunk', 3]] as const)('never leaves its unit alone on the next line: %s', (id, least) => {
    game.deepestRow = 311;
    game.outposts.push({ x: 10, row: 60 }, { x: 30, row: 260 });
    open(id);
    expect(loose()).toEqual([]);
    expect(depths()).toBeGreaterThanOrEqual(least);
  });

  it('never leaves its unit alone on the next line: works, with each lamp', () => {
    for (const lamp of PARTS.lamp.tiers.keys()) {
      game.upgrades.lamp = lamp;
      open('works');
      expect(loose(), `tier ${lamp + 1}`).toEqual([]);
      // The depth of this lamp and of the next one.
      expect(depths(), `tier ${lamp + 1}`).toBe(lamp < PARTS.lamp.tiers.length - 1 ? 2 : 1);
    }
  });
});

describe('the text of a job at the rig', () => {
  it.each([
    ['5 of 16 tiles, 3 of 8 columns', 1.4],
    ['Only counts from the right side, 1,155 m or deeper', 2.6],
  ])('stays long enough to read it: %s', (line, seconds) => {
    const drawn: string[] = [];
    const canvas = document.createElement('canvas').getContext('2d');
    if (!canvas) throw new Error('no canvas');
    const ctx = new Proxy(canvas, { get: (real, key) => (key === 'fillText' ? (shown: string) => drawn.push(shown) : Reflect.get(real, key)) });
    const fx = new Effects();
    fx.onRigEvent(game, { kind: 'job', ready: false, text: line });
    fx.step(seconds - 0.1);
    fx.drawLabels(ctx, 1);
    expect(drawn).toEqual([line]);
    fx.step(0.2);
    fx.drawLabels(ctx, 1);
    expect(drawn).toEqual([line]);
  });
});

describe('the list of jobs on the screen', () => {
  it('has the jobs that the driver has taken, in the order of the board', () => {
    const list = (): string[] => [...document.querySelectorAll('.job > :first-child')].map((job) => job.textContent);
    play(0.1);
    expect(list()).toEqual([]);
    const jobs = [deliveryJob(), surveyJob([[5, 10], [9, 10]]), gearJob('tank')] as const;
    setJobs(game, ...jobs, ...others('delivery', 'survey', 'tank'));
    play(0.1);
    expect(list()).toEqual(['Deliver 5 Rustbloom', 'Survey 2 markers', 'Burn 7\u00a0L on one tank']);
    finishJob(game, jobs[1]);
    open('jobs');
    button('job-survey').click();
    play(0.1);
    expect(list()).toEqual(['Deliver 5 Rustbloom', 'Burn 7\u00a0L on one tank']);
  });

  it('says that there is something to collect', () => {
    setJobs(game, gearJob('drill', { ready: true, pay: 130 }), ...others('drill'));
    play(0.1);
    expect(text('.jobs')).toContain('Dig 25 tilesCollect $130 at the job board');
  });

  it('says more about each of them in the pause menu, after every button', () => {
    setJobs(game, gearJob('drill', { count: 12 }), gearJob('bay', { ready: true }), ...others('drill', 'bay'));
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    const goals = [...document.querySelectorAll('#screen .goals > *')].map((goal) => [...goal.children].map((part) => part.textContent));
    expect(goals).toEqual([
      ['Dig 25 tiles', '12 of 25 tiles', 'Any kind of ground counts. Also pays one blast cap.'],
      ['Dig up 7 units of ore at once', 'Done. Collect your pay at the job board.', 'They all have to be in the bay together.'],
    ]);
    const body = [...document.querySelectorAll('#screen .menu-body > *')];
    expect(body.findIndex((part) => part.matches('.goals'))).toBe(body.length - 1);
    tap('Escape');
    setJobs(game, ...others());
    tap('Escape');
    expect(document.querySelector('#screen .goals')).toBeNull();
  });
});

describe('the place of things on the board', () => {
  const body = (): Element => document.querySelector('.menu-body') ?? document.body;

  it('says how a job is going in the same place before, while, and after you do it', () => {
    setJobs(game, surveyJob([[5, 10], [9, 10]], { accepted: false }), gearJob('hull', { accepted: false }), ...others('survey', 'hull'));
    open('jobs');
    const held = (): string[][] => cards().map((card) => [...card.querySelectorAll('.offer-progress .ghost')].map((ghost) => ghost.textContent));
    const places = held();
    const shown = (at: number): string => says(cards()[at], 'offer-progress');
    expect(cards().map((_, i) => shown(i))).toEqual(Array.from({ length: BOARD.offers }, () => 'Not taken'));
    button('job-survey').click();
    button('job-hull').click();
    expect([shown(0), shown(1)]).toEqual(['0 of 2 markers', '0 of 6 hull']);
    for (const job of takenJobs(game)) finishJob(game, job);
    open('jobs');
    expect([shown(0), shown(1)]).toEqual(['Done. Collect your pay.', 'Done. Collect your pay.']);
    button('job-survey').click();
    expect([shown(0), shown(1)]).toEqual(['Done and paid', 'Done. Collect your pay.']);
    expect(held()).toEqual(places);
  });

  it('says which part a job is made for, to a driver who does not have it yet', () => {
    game.jobTier = 3;
    setJobs(game, gearJob('drill', { accepted: false }), gearJob('bay', { accepted: false }), ...others('drill', 'bay'));
    game.upgrades.bay = 2;
    open('jobs');
    const need = (at: number): string | undefined => cards()[at]?.querySelector('.offer-need')?.textContent;
    expect(need(0)).toBe(`Made for the ${PARTS.drill.tiers[2]?.name}. What you have is too weak.`);
    expect(need(1)).toBeUndefined();
    expect(button('job-drill').disabled).toBe(false);
    finishJob(game, offerOf(game, 'drill'));
    open('jobs');
    expect(need(0)).toBeUndefined();
  });

  it('keeps the scroll position and the button when you take, keep, and drop a job', () => {
    startSurvey().accepted = false;
    open('jobs');
    const onSurvey = (what: string): void => {
      expect(menuTitle()).toBe('Job board');
      expect(body().scrollTop, what).toBe(70);
      expect(document.activeElement, what).toBe(button('job-survey'));
    };
    button('job-survey').focus();
    body().scrollTop = 70;
    button('job-survey').click();
    onSurvey('taken');
    button('job-survey').click();
    expect(menuTitle()).toBe('Drop this job?');
    expect(body().scrollTop).toBe(0);
    expect(document.activeElement).toBe(button('keep'));
    button('keep').click();
    onSurvey('kept');
    button('job-survey').click();
    button('drop').click();
    onSurvey('dropped');
    tap('Escape');
    open('jobs');
    expect(body().scrollTop).toBe(0);
  });

  // These tests have no layout, so they can only look at the rules.
  it('uses the width of a large window, and never shows the white scrollbar of the browser', () => {
    open('jobs');
    const menu = document.querySelector('#screen .menu');
    expect(menu?.classList.contains('job-board')).toBe(true);
    // The achievements have a board too. No rule for anything but menus may hit this one.
    const selectors = [...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}@;]+)\{[^{}]*\}/g)].flatMap((rule) => rule[1]?.trim().split(/,(?![^(]*\))\s*/) ?? []);
    const hits = selectors.filter((selector) => /[.#]/.test(selector) && menu?.matches(selector));
    expect(hits).toContain('.menu');
    expect(hits.filter((selector) => !selector.includes('.menu'))).toEqual([]);
    const width = (menu: string): number => Number(new RegExp(`^\\.menu\\.${menu} \\{ width: min\\((\\d+)px, 100%\\); \\}`, 'm').exec(css)?.[1]);
    expect(width('job-board')).toBeGreaterThan(width('large') * 1.5);
    // Everything that scrolls.
    const scrolls = [...css.matchAll(/^([^\n{]+) \{[^}]*overflow(?:-y)?: auto/gm)].map((rule) => rule[1]);
    expect(scrolls).toContain('.menu-body');
    const styled = /^([^\n{]+) \{ scrollbar-width: thin; scrollbar-color: #/m.exec(css)?.[1]?.split(', ');
    expect(styled).toEqual(expect.arrayContaining(scrolls));
  });

  it('says how the board works', () => {
    open('jobs');
    expect(text('.menu-body')).toContain('Only what you do after you take a job counts.');
    expect(text('.menu-body')).toContain('After three jobs, the whole board goes up a tier');
  });
});

describe('free fuel', () => {
  it('says why a driver who holds delivery ore does not get any', () => {
    const delivery = deliveryJob({ units: 3, found: [1, 0] });
    setJobs(game, delivery);
    game.cargo[0] = 1;
    game.cash = 0;
    game.rig.fuel = 1;
    open('depot');
    expect(text('.menu-body')).toContain('Free fuel is only for a rig with an empty bay');
    expect(text('.menu-body')).toContain('Drop the delivery job');
    finishJob(game, delivery);
    open('depot');
    expect(text('.menu-body')).toContain('Collect the pay for your delivery');
    expect(text('.menu-body')).not.toContain('Drop the delivery job');
    game.cargo.fill(0);
    open('depot');
    expect(button('charity').disabled).toBe(false);
    expect(text('.menu-body')).not.toContain('empty bay');
  });
});
