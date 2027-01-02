// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { GEAR } from '../src/data/gear';
import { JOB_KINDS, JOB_OPENS } from '../src/data/jobs';
import { PART_IDS, PARTS, type PartId } from '../src/data/parts';
import { Effects } from '../src/render/fx';
import { acceptJob, jobProgress, opensAtMeters, type Job, type OrePlace } from '../src/sim/jobs';
import { createGame, type Game } from '../src/sim/state';
import { formatCash, formatMeters } from '../src/util';
import { finishGear, finishJob, putInCell } from './helpers';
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
    if (job.kind === 'gallery') {
      job.dug = job.tiles;
      job.columns.push(...Array(job.width).keys());
    }
    const { cash } = game;
    open('jobs');
    tap('Enter');
    expect(game.cash).toBe(cash + job.pay);
  });

  it('shows on the screen where the ore of a delivery has to come from', () => {
    const at = game.jobs.findIndex((job) => job.kind === 'delivery');
    game.jobs[at] = { kind: 'delivery', ore: 0, units: 6, place: { fromRow: 20, side: 'left', found: [0, 0] }, pay: 500, accepted: true };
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
    expect(text('.menu-body')).toContain('The board then offers the same level in another place. It is never a better deal than this one, and it only pays more if you have gone deeper or bought parts since.');
    button('drop').click();
    expect(find('survey')).not.toBe(job);
    expect(find('survey').accepted).toBe(false);
    expect(jobProgress(game, find('survey')).done).toBe(0);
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
    expect(find('survey').accepted).toBe(false);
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

describe('the button that collects everything', () => {
  const shown = (): string[] => [...button('collect-all').children].map((part) => part.textContent);

  it('shows the total of both lists, and pays it with one tap', () => {
    const survey = find('survey');
    finishJob(game, survey);
    finishGear(game, 'drill');
    finishGear(game, 'bay');
    const { cash } = game;
    open('jobs');
    expect(shown()).toEqual(['Collect all', formatCash(survey.pay + 200)]);
    expect(document.activeElement).toBe(button('collect-all'));
    button('collect-all').click();
    expect(game.cash).toBe(cash + survey.pay + 200);
    expect(text('.balance')).toBe(`You have ${formatCash(game.cash)}`);
    expect(menuTitle()).toBe('Job board');
    expect([...document.querySelectorAll('#screen .offer button:not(.ghost)')].map((b) => b.textContent)).toEqual(['Take job', 'Take job', 'Take job']);
  });

  it('counts down as you collect one job after the other, and stays in its place when nothing is left', () => {
    finishGear(game, 'drill');
    finishGear(game, 'bay');
    open('jobs');
    expect(shown()).toEqual(['Collect all', '$200']);
    button('gear-drill').click();
    expect(shown()).toEqual(['Collect all', '$120']);
    expect(button('collect-all').disabled).toBe(false);
    button('gear-bay').click();
    expect(shown()).toEqual(['Collect all', '$0']);
    expect(button('collect-all').disabled).toBe(true);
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
    finishGear(game, 'drill');
    open('jobs');
    button('collect-all').click();
    const { cash } = game;
    reload('kill');
    button('continue').click();
    expect(currentGame()).not.toBe(game);
    expect(currentGame().cash).toBe(cash);
    expect(currentGame().gear.drill.step).toBe(1);
  });
});

describe('a depth in a shop', () => {
  /** The first two find a depth with its unit, and the last one a number that could end up on another line than its unit. */
  const depths = (): number => text('#screen').match(/\d\u00a0m(?![a-z])/g)?.length ?? 0;
  const loose = (): string[] => text('#screen').match(/.{0,20}\d m(?![a-z])/g) ?? [];

  it('never leaves its unit alone on the next line: job board', () => {
    const base = { pay: 100, accepted: false };
    const markers = [{ x: 5, row: 30, reached: false }, { x: 9, row: 250, reached: false }];
    const place: OrePlace = { fromRow: 231, side: 'left', found: [0, 0] };
    const delivery = { ...base, kind: 'delivery', ore: 0, units: 6 } as const;
    const jobs: Job[] = [
      ...(['line', 'slope', 'zigzag', 'sides'] as const).map((shape): Job => ({ ...base, kind: 'survey', shape, markers })),
      { ...base, kind: 'survey', markers },
      { ...delivery, place },
      { ...delivery, place: { ...place, side: null } },
      { ...delivery, second: { ore: 3, units: 2 } },
      { ...base, kind: 'gallery', fromRow: 40, tiles: 9, dug: 0, width: 9, columns: [] },
    ];
    for (const job of jobs) {
      const at = game.jobs.findIndex((j) => j.kind === job.kind);
      game.jobs[at] = job;
      open('jobs');
      expect(loose(), JSON.stringify(job)).toEqual([]);
      expect(depths(), JSON.stringify(job)).toBeGreaterThan(0);
      tap('Escape');
    }
    game.jobs.splice(0);
    game.deepestRow = 5;
    for (const kind of JOB_KINDS) game.jobLevels[kind] = 9;
    open('jobs');
    expect(text('#screen')).toContain('Opens at');
    expect(loose()).toEqual([]);
  });

  it('never leaves its unit alone on the next line: jobs for the equipment, on the board and in the pause menu', () => {
    open('jobs');
    // The board holds a place for every job of a line, so all of them are on it.
    const gear = [...document.querySelectorAll('.gear .offer')].map((row) => row.textContent).join(' ');
    const goals = PART_IDS.flatMap((id) => GEAR[id].map(({ goal }) => goal));
    for (const goal of goals) {
      const row = goal.kind === 'depth' ? goal.row : 'fromRow' in goal ? goal.fromRow : null;
      if (row !== null) expect(gear).toContain(formatMeters(row * 5));
    }
    expect(loose()).toEqual([]);
    tap('Escape');
    putInCell(game, 20, 15);
    play(0.1);
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    expect(depths()).toBeGreaterThan(3);
    expect(loose()).toEqual([]);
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

/** What a row says to the player, without the hidden texts that hold its place. */
const says = (row: HTMLElement | undefined, part: string): string =>
  row?.querySelector(part === 'offer-progress' ? '.offer-progress > :not(.ghost)' : `.offer-work > :not(.ghost) .${part}`)?.textContent ?? 'nothing';
const heldBy = (row: HTMLElement): string[] =>
  [...row.querySelectorAll('.ghost :is(.offer-title, .offer-detail), .offer-progress .ghost, button.ghost')].map((ghost) => ghost.textContent);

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
  it('keeps the order of the board when you collect one', () => {
    const list = (): string[] => [...document.querySelectorAll('.job > :first-child')].map((job) => job.textContent.replace(/\d+/g, '#'));
    play(0.1);
    expect(list()).toEqual([]);
    for (const kind of JOB_KINDS) acceptJob(game, kind);
    play(0.1);
    const before = list();
    expect(before).toEqual(['Deliver # Rustbloom', 'Survey # markers', 'Dig a gallery of # tiles']);
    finishJob(game, find('delivery'));
    open('jobs');
    button('job-delivery').click();
    button('job-delivery').click();
    play(0.1);
    expect(game.jobLevels.delivery).toBe(2);
    expect(list()).toEqual(before);
  });
});

describe('the place of things on the board', () => {
  const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#screen .offers:not(.gear) .offer')];
  const shown = (row: number, part: string): string => says(rows()[row], part);
  const held = (): string[][] => rows().map(heldBy);
  const body = (): Element => document.querySelector('.menu-body') ?? document.body;

  it('says how a job is going in the same place before, while, and after you do it', () => {
    open('jobs');
    const places = held();
    expect(rows().map((_, i) => shown(i, 'offer-progress'))).toEqual(['Not taken', 'Not taken', 'Not taken']);
    button('job-survey').click();
    expect(shown(1, 'offer-progress')).toBe('0 of 3 markers');
    expect(held()).toEqual(places);
    button('job-gallery').click();
    expect(shown(2, 'offer-progress')).toMatch(/^0 of \d+ tiles, 0 of \d+ columns$/);
    const survey = find('survey');
    if (survey.kind === 'survey') for (const m of survey.markers) m.reached = true;
    open('jobs');
    expect(shown(1, 'offer-progress')).toBe('Done. Collect your pay.');
    button('job-survey').click();
    expect(rows()[1]?.textContent).toContain('Survey, 2 of 10');
    expect(shown(1, 'offer-progress')).toBe('Not taken');
    expect(held()).toEqual(places);
  });

  it('says before you take a delivery from one part of the map that ore from before does not count', () => {
    open('jobs');
    const places = held();
    expect(places[0]).toContain('Not taken. Only new ore counts.');
    const at = game.jobs.indexOf(find('delivery'));
    game.jobs[at] = { kind: 'delivery', ore: 0, units: 6, place: { fromRow: 20, side: 'left', found: [0, 0] }, pay: 500, accepted: false };
    open('jobs');
    expect(shown(0, 'offer-progress')).toBe('Not taken. Only new ore counts.');
    expect(held()).toEqual(places);
    button('job-delivery').click();
    expect(shown(0, 'offer-progress')).toBe('0 of 6');
  });

  it('keeps the place of a delivery while there is none', () => {
    open('jobs');
    const [places] = held();
    const delivery = find('delivery');
    acceptJob(game, 'delivery');
    if (delivery.kind === 'delivery') game.cargo[delivery.ore] = delivery.units + 1;
    open('jobs');
    button('job-delivery').click();
    expect(shown(0, 'offer-title')).toBe('No delivery job right now');
    expect(rows()[0]?.querySelector('button')?.disabled).toBe(true);
    expect(held()[0]?.filter((text) => text !== 'Take job')).toEqual(places);
  });

  it('has room for every text that a job can show', () => {
    open('jobs');
    for (const [seed, tier, deepest, level] of [[1, 2, 110, 5], [2, 4, 330, 8], [3, 5, 500, 10], [4, 5, 500, 10]] as const) {
      game = begin(createGame(seed));
      for (const id of ['drill', 'tank', 'bay', 'engine'] as const) game.upgrades[id] = tier;
      game.deepestRow = deepest;
      Object.assign(game.jobLevels, { delivery: level, survey: level, gallery: level });
      for (let i = 0; i < 15; i++) {
        game.stats.trips += 1;
        open('jobs');
        rows().forEach((row, at) => {
          const [title, detail] = [shown(at, 'offer-title'), shown(at, 'offer-detail')];
          // One place has to be long enough for the title and the text together.
          const isRoomy = [...row.querySelectorAll('.offer-work > .ghost')].some((ghost) => {
            const [first, second] = [...ghost.children].map((part) => part.textContent.length);
            return (first ?? 0) >= title.length && (second ?? 0) >= detail.length;
          });
          expect(isRoomy, `${title}. ${detail}`).toBe(true);
        });
        tap('Escape');
      }
    }
  });

  it('keeps the scroll position and the button when you take, keep, and drop a job', () => {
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
    expect(css).toMatch(/@media \(min-width: 760px\) \{\s+\.offers:not\(\.gear\) \{ grid-template-columns: repeat\(3, 1fr\); \}/);
    // Everything that scrolls.
    const scrolls = [...css.matchAll(/^([^\n{]+) \{[^}]*overflow(?:-y)?: auto/gm)].map((rule) => rule[1]);
    expect(scrolls).toContain('.menu-body');
    const styled = /^([^\n{]+) \{ scrollbar-width: thin; scrollbar-color: #/m.exec(css)?.[1]?.split(', ');
    expect(styled).toEqual(expect.arrayContaining(scrolls));
  });

  it('says that jobs grow, and how many there are', () => {
    open('jobs');
    expect(text('.menu-body')).toContain('Each kind has 10 levels that grow with your depth, and each pays once.');
  });

  it('shows where the next level opens, in the place of its last job', () => {
    for (const [at, kind] of JOB_KINDS.entries()) {
      game = begin(createGame(1));
      game.jobLevels[kind] = 4;
      game.deepestRow = 90;
      open('jobs');
      const places = held()[at]?.filter((text) => text !== 'Take job');
      finishJob(game, find(kind));
      open('jobs');
      game.jobLevels[kind] = 6;
      button(`job-${kind}`).click();
      const meters = opensAtMeters(game, kind) ?? 0;
      expect(rows()[at]?.textContent).toContain('7 of 10');
      expect(shown(at, 'offer-title')).toBe(`Opens at ${meters}\u00a0m`);
      expect(held()[at]).toContain('Opens at ' + Math.max(...JOB_OPENS[kind].map((row) => row * 5)).toLocaleString('en-US') + '\u00a0m');
      expect(rows()[at]?.querySelector('button')?.disabled).toBe(true);
      expect(held()[at]?.filter((text) => text !== 'Take job')).toEqual(places);
    }
  });

  it('shows a finished line in the place of its last job', () => {
    for (const [at, kind] of JOB_KINDS.entries()) {
      game = begin(createGame(1));
      game.jobLevels[kind] = 10;
      game.deepestRow = 500;
      open('jobs');
      const places = held()[at]?.filter((text) => text !== 'Take job');
      expect(rows()[at]?.textContent).toContain('10 of 10');
      finishJob(game, find(kind));
      open('jobs');
      button(`job-${kind}`).click();
      expect(rows()[at]?.textContent).toContain('finished');
      expect(shown(at, 'offer-title')).toBe('All 10 jobs done');
      expect(held()[at]).toEqual(expect.arrayContaining(['All 10 jobs done', shown(at, 'offer-detail')]));
      expect(rows()[at]?.querySelector('button')?.disabled).toBe(true);
      expect(held()[at]?.filter((text) => text !== 'Take job')).toEqual(places);
    }
  });

  it('says that nothing more comes once all jobs are done, in the place of the text about jobs', () => {
    const how = 'levels that grow with your depth';
    for (const kind of JOB_KINDS) {
      open('jobs');
      expect(text('.menu-body')).toContain(how);
      expect(text('.menu-body')).not.toContain('all 30 of these jobs');
      game.jobLevels[kind] = 11;
      game.jobs.splice(0, game.jobs.length, ...game.jobs.filter((job) => job.kind !== kind));
    }
    open('jobs');
    const [last] = [...document.querySelectorAll('.menu-body .dim .roomy')].slice(-1);
    expect(last?.firstElementChild?.textContent).toBe('You have done all 30 of these jobs. Nothing more goes up here in this run.');
    expect(last?.children[1]?.textContent).toContain(how);
    expect(last?.children[1]?.getAttribute('aria-hidden')).toBe('true');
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

describe('the equipment jobs on the board', () => {
  const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('#screen .gear .offer')];
  const row = (id: PartId): HTMLElement | undefined => rows()[PART_IDS.indexOf(id)];

  it('come after the three other jobs, one for each part, with nothing to take', () => {
    open('jobs');
    expect(rows().map((r) => r.querySelector('.offer-level')?.textContent)).toEqual(PART_IDS.map((id) => `${PARTS[id].label}, 1 of 6`));
    expect([...document.querySelectorAll('#screen .offer')].slice(3)).toEqual(rows());
    expect(rows().every((r) => r.querySelector('button')?.disabled)).toBe(true);
    expect(says(row('drill'), 'offer-title')).toBe('Dig 25 tiles in one trip');
    expect(says(row('drill'), 'offer-progress')).toBe('0 of 25 tiles');
  });

  it('say how the last trip went, and which part the next one needs', () => {
    game.gear.drill.count = 12;
    game.gear.hull.step = 1;
    open('jobs');
    expect(says(row('drill'), 'offer-progress')).toBe('Last trip: 12 of 25 tiles');
    expect(row('drill')?.querySelector('button')?.disabled).toBe(true);
    expect(says(row('hull'), 'offer-progress')).toBe('Needs the Riveted steel');
    expect(row('hull')?.classList.contains('taken')).toBe(false);
    game.upgrades.hull = 1;
    open('jobs');
    expect(says(row('hull'), 'offer-progress')).toBe('0 of 14 damage');
    expect(row('hull')?.classList.contains('taken')).toBe(true);
  });

  it('say that the engine needs a larger bay, and are not open then', () => {
    game.gear.engine.step = 3;
    game.upgrades.engine = 3;
    game.upgrades.bay = 2;
    open('jobs');
    expect(says(row('engine'), 'offer-title')).toBe('Fly 28 units up from 750\u00a0m');
    expect(says(row('engine'), 'offer-progress')).toBe('Needs the Double hopper');
    expect(row('engine')?.classList.contains('taken')).toBe(false);
    game.upgrades.bay = 3;
    open('jobs');
    expect(says(row('engine'), 'offer-progress')).toBe('0 of 28 units');
    expect(row('engine')?.classList.contains('taken')).toBe(true);
  });

  it('say which hull the magma needs, and are not open then', () => {
    game.gear.cooling.step = 3;
    Object.assign(game.upgrades, { cooling: 3, hull: 2 });
    open('jobs');
    expect(says(row('cooling'), 'offer-title')).toBe('Drill 3 tiles of magma');
    expect(says(row('cooling'), 'offer-progress')).toBe('Needs the Ceramic laminate');
    expect(row('cooling')?.classList.contains('taken')).toBe(false);
    game.upgrades.hull = 3;
    open('jobs');
    expect(says(row('cooling'), 'offer-progress')).toBe('0 of 3 tiles');
    expect(row('cooling')?.classList.contains('taken')).toBe(true);
  });

  it('pay with one tap, and nothing on the board changes its place', () => {
    for (const id of PART_IDS) {
      for (let step = 0; step < GEAR[id].length; step++) {
        game = begin(createGame(1));
        game.upgrades[id] = step;
        game.gear[id].step = step;
        open('jobs');
        // The place of each button is as wide as the button that comes there.
        const places = rows().map(heldBy);
        expect(places.every((held) => held.includes('Collect') && !held.includes('Take job'))).toBe(true);
        finishGear(game, id);
        open('jobs');
        expect(row(id)?.querySelector('button')?.textContent).toBe('Collect');
        expect(says(row(id), 'offer-progress')).toBe('Done. Collect your pay.');
        const { cash } = game;
        button(`gear-${id}`).click();
        expect(game.cash).toBeGreaterThan(cash);
        expect(rows().map(heldBy)).toEqual(places);
        expect(row(id)?.textContent).toContain(step === 5 ? 'All 6 jobs done' : `${step + 2} of 6`);
        expect(document.querySelector(`#screen button[data-key="gear-${id}"]`)).toBeNull();
      }
    }
  });

  it('have room for every text of their line', () => {
    for (const id of PART_IDS) {
      game = begin(createGame(1));
      open('jobs');
      const held = heldBy(row(id) ?? document.body);
      expect(held).toEqual(expect.arrayContaining(['All 6 jobs done', 'There is no more work of this kind in this run.']));
      // The last tier of the shield has no job.
      for (const [step, { name }] of PARTS[id].tiers.slice(0, GEAR[id].length).entries()) {
        game = begin(createGame(1));
        game.gear[id].step = step;
        open('jobs');
        expect(held).toContain(says(row(id), 'offer-title'));
        expect(held).toContain(says(row(id), 'offer-detail'));
        if (step > 0) expect(held).toContain(`Needs the ${name}`);
        if (step > 0 && id === 'engine') expect(held).toContain(`Needs the ${PARTS.bay.tiers[step]?.name}`);
        game.upgrades[id] = step;
        if (id === 'engine') game.upgrades.bay = step;
        game.gear[id].count = 1e9;
        for (const hull of id === 'cooling' ? PARTS.hull.tiers.keys() : []) {
          game.upgrades.hull = hull;
          open('jobs');
          expect(held).toContain(says(row(id), 'offer-progress'));
        }
        open('jobs');
        expect(held).toContain(says(row(id), 'offer-progress'));
      }
    }
  });

  it('show below ground what only needs the way home, and list the others in the pause menu', () => {
    // Below ground, a goal that is met stays on the screen until the rig is home.
    putInCell(game, 20, 15);
    play(0.1);
    expect(text('.jobs')).toBe('Fuel tank jobGet home to finish it');
    game.trip.tiles = 25;
    play(0.1);
    expect(text('.jobs')).toBe('2 equipment jobsGet home to finish them');
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    const goals = [...document.querySelectorAll('#screen .goals > *')].map((goal) => [...goal.children].map((part) => part.textContent));
    expect(goals).toHaveLength(7);
    expect(goals[0]).toEqual(['Dig 25 tiles in one trip', '25 of 25 tiles']);
    expect(goals[3]).toEqual(['Go to 75\u00a0m and back on one tank', '75 of 75\u00a0m']);
    // It comes after every button, so it pushes none of them away.
    const body = [...document.querySelectorAll('#screen .menu-body > *')];
    expect(body.findIndex((part) => part.matches('.goals'))).toBe(body.length - 1);
    expect(document.querySelector('#screen .menu')?.textContent).toContain('Jobs for your equipment');
    tap('Escape');
    for (const id of PART_IDS) game.gear[id].step = 6;
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    expect(document.querySelector('#screen .menu')?.textContent).not.toContain('Jobs for your equipment');
  });

  it('all have a line on the game screen of a computer', () => {
    for (const job of game.jobs) job.accepted = true;
    finishGear(game, 'hull');
    putInCell(game, 20, 15);
    play(0.1);
    expect(document.querySelectorAll('.job')).toHaveLength(5);
    expect(text('.jobs')).toContain('Fuel tank jobGet home to finish itHull job done');
  });

  it('show on the game screen that there is something to collect', () => {
    const sign = (): string => { tap('Escape'); play(0.1); return text('.jobs'); };
    game.gear.drill.count = 12;
    expect(sign()).toBe('');
    finishGear(game, 'drill');
    expect(sign()).toContain('Drill job doneCollect $80 at the job board');
    finishGear(game, 'bay');
    expect(sign()).toContain('2 equipment jobs doneCollect $200 at the job board');
    open('jobs');
    button('gear-drill').click();
    button('gear-bay').click();
    expect(sign()).toBe('');
  });
});
