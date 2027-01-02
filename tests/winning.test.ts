// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { BOSS_KINDS, bossKind, bossTitle, type BossKind } from '../src/data/bosses';
import { radioFor } from '../src/data/radio';
import { pointerTargets } from '../src/render/pointers';
import { bossStory } from '../src/data/stories';
import { watchGame } from '../src/sim/achievements';
import { CEILING, FLOOR } from '../src/sim/arena';
import { hurtBell } from '../src/sim/choir';
import { startRadio, useItem } from '../src/sim/game';
import { beatenInTurn, cashIn, loadProfile, newRun, saveProfile } from '../src/sim/profile';
import { hasSave, loadGame, saveGame, serialize, takeSave } from '../src/sim/save';
import { createGame, damageRig, maxFuel, wreck, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { hurtListener } from '../src/sim/listener';
import { hurtUnderstudy } from '../src/sim/understudy';
import { hurtJaw, SIDES } from '../src/sim/vise';
import { formatInt } from '../src/util';
import { choirOf, hurtKeeper, keeperOf, listenerOf, oldWin, putInCell, run, understudyOf, viseOf } from './helpers';
import { begin, button, currentGame, menuTitle, newGame, play, reload, tap } from './page';

const PROFILE = 'gravelheart.profile';
const WIN = 'gravelheart.win';
let game: Game;
const text = (selector: string): string => document.querySelector(selector)?.textContent ?? '';
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const click = (...keys: string[]): void => { for (const key of keys) button(key).click(); };
const setProfile = (data: object): void => localStorage.setItem(PROFILE, JSON.stringify(data));
const profile = (): ReturnType<typeof loadProfile> => loadProfile(localStorage);

/** Puts the rig into the chamber with a boss that has one point left. */
function wearDown(g: Game): Game {
  Object.assign(g.rig, { x: 5.5, y: WORLD.soilRows + 3, vx: 0, vy: 0, grounded: false, mercy: 1e6 });
  run(g, 0.05);
  expect(g.boss.mode).toBe('fighting');
  keeperOf(g).hp = 1;
  return g;
}

function beat(g: Game): void {
  wearDown(g);
  hurtKeeper(g, 1);
}

function wearChoirDown(g: Game): void {
  Object.assign(g.rig, { x: 5.5, y: WORLD.soilRows + 3, vx: 0, vy: 0, grounded: false, mercy: 1e6 });
  run(g, 0.05);
}

function beatChoir(g: Game): void {
  wearChoirDown(g);
  for (const bell of choirOf(g).bells) hurtBell(g, choirOf(g), bell, 1e6);
  expect(g.status.kind).toBe('won');
}

/** Reads the story to its end. */
function readOn(): void {
  for (let page = 0; page < bossStory(game.bossNumber).length; page++) if (has(`next${page}`)) click(`next${page}`);
}

/** Opens the page with a run from before a win ended it. */
function openOldWin(seed = 1): Game {
  const old = oldWin(createGame(seed));
  old.endingDue = false;
  saveGame(localStorage, old);
  return begin(old);
}

beforeEach(() => {
  localStorage.clear();
  game = begin(createGame(1));
  saveGame(localStorage, game);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('beating the boss', () => {
  it('ends the run at once and pays the echoes, before any menu opens', () => {
    game.echoes = 9;
    beat(game);
    play(1 / 60);
    expect(menuTitle()).toBeNull();
    expect(hasSave(localStorage)).toBe(false);
    expect(profile()).toMatchObject({ echoes: 9 + 500, runsEnded: 1, bosses: beatenInTurn(1), endedSeeds: [1] });
    // Closing the page before the story changes nothing about that.
    reload();
    expect(profile()).toMatchObject({ echoes: 509, runsEnded: 1, bossesBeaten: 1 });
  });

  it('is told, summed up, and leads to the permanent upgrades and a new run', () => {
    Object.assign(game, { echoes: 9, deepestRow: 534, playTime: 7_200 + 60 });
    beat(game);
    play(5);
    expect(menuTitle()).toBeNull();
    play(1.5);
    const pages: string[] = [];
    for (let page = 0; has(`next${page}`); page++) { pages.push(text('.menu-body p')); click(`next${page}`); }
    expect(pages).toEqual(bossStory(0));
    expect(menuTitle()).toBe('You beat the Keeper');
    expect(text('.stats')).toBe('Deepest point2,670 mTime played2 h 1 minEchoes found9Echoes for the Keeper500');
    expect(text('.menu-body')).toContain('You opened Bell Frost');
    expect(text('.menu-body')).toMatch(/You opened Dead weight\. .*Bring it along to a new run, or choose it in the Works once your hull has tier 3\./);
    expect(document.activeElement).toBe(button('perks'));
    expect(has('resume')).toBe(false);
    tap('Escape');
    expect(menuTitle()).toBe('You beat the Keeper');
    const hud = document.querySelector<HTMLElement>('#hud')!;
    expect(hud.hidden).toBe(false);
    click('perks');
    // The line about the win belongs to the run that is over.
    expect(hud.hidden).toBe(true);
    expect(text('.menu-body')).toContain('509 echoes');
    expect(text('.menu-body')).toMatch(/get echoes .*digging.* beating a boss/);
    newGame('start');
    expect(menuTitle()).toBeNull();
    expect(currentGame()).toMatchObject({ bossNumber: 1, cash: 20, echoes: 0, status: { kind: 'active' } });
    expect(currentGame().seed).not.toBe(1);
  });

  it.each([['a win', () => beat(game)], ['a scuttled rig', () => wreck(game, 'scuttle')]])('takes the last message off the screen before the menus after %s', (_, end) => {
    game.echoes = 9;
    end();
    startRadio(game);
    play(1.5);
    const radio = document.querySelector<HTMLElement>('#radio')!;
    expect(radio.hidden).toBe(false);
    play(5);
    expect(menuTitle()).not.toBeNull();
    expect(radio.hidden).toBe(true);
    readOn();
    click('perks');
    expect(radio.hidden).toBe(true);
  });

  it('says that a strength is new only when it is, also after a look at practice', () => {
    for (const isNew of [true, false]) {
      game = begin(newRun(isNew ? 5 : 6, profile(), 'keeper', 0));
      beat(game);
      play(6.5);
      readOn();
      const summary = text('.menu-body');
      expect(menuTitle()).toBe('You beat the Keeper');
      expect(summary.includes('You can now choose the Keeper at strength 2. A win over it pays 625 echoes.')).toBe(isNew);
      expect(summary.includes('You can now choose')).toBe(isNew);
      click('practice', 'close');
      expect(text('.menu-body')).toBe(summary);
    }
  });

  it('leaves no job or arrow on the screen that asks for a way home', () => {
    const job = game.jobs[0]!;
    job.accepted = true;
    game.outposts.push({ x: 20, row: 280 });
    putInCell(game, 20, 300);
    play(0.1);
    const jobs = document.querySelector<HTMLElement>('.panel.jobs')!;
    expect(jobs.hidden).toBe(false);
    expect(pointerTargets(game).length).toBeGreaterThan(0);
    beat(game);
    play(0.1);
    expect(jobs.hidden).toBe(true);
    expect(pointerTargets(game)).toEqual([]);
  });

  it.each([[0, 'Keeper', 500], [1, 'Choir', 750], [2, 'Listener', 1000], [3, 'Vise', 1250], [4, 'Understudy', 1500], [5, 'Keeper', 1000]])('says at the last hit that the run is won and what it pays (boss %i)', (number, name, reward) => {
    game = begin(createGame(1, undefined, number));
    game.echoes = 9;
    Object.assign(game.rig, { x: 5.5, y: WORLD.soilRows + 3, vx: 0, vy: 0, grounded: false, mercy: 1e6 });
    play(0.1);
    const sign = document.querySelector<HTMLElement>('.boss')!;
    expect(sign.hidden).toBe(false);
    const strength = number === BOSS_KINDS.length ? ' at strength 2' : '';
    expect(sign.textContent).toBe(`The ${name}${name === 'Listener' ? ' is waking up' : strength}`);
    expect(sign.className).toBe(name === 'Understudy' ? 'boss two-sided' : 'boss');
    expect(document.querySelectorAll('.boss-fill:not([hidden] *)').length).toBeGreaterThan(0);
    expect(text('.echoes')).toBe('9 echoes');
    if (name === 'Keeper') beat(game);
    else if (name === 'Choir') beatChoir(game);
    else if (name === 'Understudy') hurtUnderstudy(game, understudyOf(game), 1e6);
    else if (name === 'Vise') for (const side of SIDES) hurtJaw(game, viseOf(game), side, 1e6);
    else hurtListener(game, listenerOf(game), 1e6);
    play(1 / 60);
    expect(menuTitle()).toBeNull();
    expect(sign.hidden).toBe(false);
    expect(sign.textContent).toBe(`You beat the ${name}${strength}+${formatInt(reward)} echoes`);
    expect(sign.classList).toContain('won');
    expect(document.querySelectorAll('.boss-fill:not([hidden] *)')).toHaveLength(0);
    expect(text('.echoes')).toBe(`${formatInt(reward + 9)} echoes`);
  });

  it('keeps the arrows in an older run that goes on after the win, and counts its boss', () => {
    game = openOldWin();
    game.outposts.push({ x: 20, row: 280 });
    putInCell(game, 20, 300);
    play(0.1);
    expect(document.querySelector<HTMLElement>('.boss')!.hidden).toBe(true);
    expect(pointerTargets(game)).toHaveLength(1);
    expect(text('.echoes')).toBe('500 echoes');
  });

  it('shows the health of the next boss again', () => {
    beat(game);
    play(1);
    game = begin(createGame(2, undefined, 1));
    play(0.1);
    expect(document.querySelector<HTMLElement>('.boss')!.hidden).toBe(true);
    wearChoirDown(game);
    play(0.1);
    expect(text('.boss')).toBe('The Choir');
    expect(document.querySelector('.boss')!.classList).not.toContain('won');
    expect(document.querySelectorAll('.boss-fill:not([hidden] *)').length).toBeGreaterThan(0);
  });

  it('counts once, whatever the driver clicks and however long it takes', () => {
    beat(game);
    play(7);
    readOn();
    play(5);
    click('title');
    expect(document.querySelector<HTMLElement>('#hud')!.hidden).toBe(true);
    reload();
    expect(profile()).toMatchObject({ echoes: 500, runsEnded: 1, bossesBeaten: 1 });
  });

  it('erases nothing when the browser cannot store the echoes, and lets you try again', () => {
    game.echoes = 9;
    wearDown(game);
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    hurtKeeper(game, 1);
    play(7);
    readOn();
    expect(menuTitle()).toBe('Echoes not stored');
    expect(text('.menu-body')).toContain('509 echoes');
    expect(hasSave(localStorage)).toBe(true);
    blocked.mockRestore();
    click('retry');
    expect(menuTitle()).toBe('You beat the Keeper');
    expect(hasSave(localStorage)).toBe(false);
    expect(profile()).toMatchObject({ echoes: 509, bossesBeaten: 1 });
    // The driver saw the ending, so it does not come again.
    reload();
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('goes on to the story at once when you press Esc, and to nothing else', () => {
    beat(game);
    play(1);
    game.items.recall = 1;
    tap('KeyC');
    tap('Digit6');
    play(0.1);
    expect(menuTitle()).toBeNull();
    expect(game.items.recall).toBe(1);
    tap('Escape');
    play(0.1);
    expect(menuTitle()).toBe('Under the crystal');
  });

  it('pays nothing in a tab whose run goes on in another one', () => {
    wearDown(game);
    localStorage.setItem('gravelheart.page', 'another tab');
    hurtKeeper(game, 1);
    play(7);
    expect(menuTitle()).toBe('Open in another tab');
    expect(profile()).toMatchObject({ echoes: 0, bossesBeaten: 0 });
    expect(hasSave(localStorage)).toBe(true);
  });
});

describe('an ending that the page closed on', () => {
  const STATS = 'Deepest point2,670 mTime played2 h 1 minEchoes found9Echoes for the Keeper500';
  const paidOnce = (): void => expect(profile()).toMatchObject({ echoes: 509, runsEnded: 1, bossesBeaten: 1, endedSeeds: [1] });
  const win = (): void => {
    Object.assign(game, { echoes: 9, deepestRow: 534, playTime: 7_200 + 60 });
    beat(game);
    play(1 / 60);
  };
  const waits = (): boolean => has('story') && has('summary');

  it.each<[string, () => void]>([
    ['right after the fall', () => {}],
    ['in the middle of the story', () => { play(7); click('next0'); }],
  ])('comes at the next start, and pays nothing more: %s', (_, watch) => {
    win();
    watch();
    for (const how of ['close', 'kill'] as const) {
      reload(how);
      expect(menuTitle()).toBe('You beat the Keeper');
      expect(text('.menu-body')).toContain('You have not seen the end of that run yet. Its 509 echoes are stored.');
      paidOnce();
    }
    click('story');
    const pages: string[] = [];
    for (let page = 0; has(`next${page}`); page++) { pages.push(text('.menu-body p')); click(`next${page}`); }
    expect(pages).toEqual(bossStory(0));
    expect(menuTitle()).toBe('You beat the Keeper');
    expect(text('.stats')).toBe(STATS);
    expect(text('.menu-body')).toContain('You opened Bell Frost');
    click('title');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(false);
    reload();
    expect(menuTitle()).toBe('Gravelheart');
    paidOnce();
  });

  it('can be cut short, and leads to a new run', () => {
    win();
    reload();
    click('summary');
    expect(text('.stats')).toBe(STATS);
    newGame();
    expect(currentGame()).toMatchObject({ bossNumber: 1, echoes: 0, status: { kind: 'active' } });
    paidOnce();
  });

  it.each(['close', 'kill'] as const)('does not come again once the summary was open, also if the page closes on it (%s)', (how) => {
    win();
    play(7);
    readOn();
    expect(text('.stats')).toBe(STATS);
    reload(how);
    expect(menuTitle()).toBe('Gravelheart');
    paidOnce();
  });

  it.each(['close', 'kill'] as const)('does not come a third time if the page closes on the late summary (%s)', (how) => {
    win();
    reload();
    click('summary');
    reload(how);
    expect(menuTitle()).toBe('Gravelheart');
    paidOnce();
  });

  it('does not come after a run that was given up', () => {
    game.echoes = 4;
    wreck(game, 'scuttle');
    play(1 / 60);
    reload();
    expect(menuTitle()).toBe('Gravelheart');
  });

  it('waits only once the echoes are stored', () => {
    const { setItem } = Storage.prototype;
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key === PROFILE) throw new Error('full');
      setItem.call(this, key, value);
    });
    win();
    reload('kill');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(true);
    blocked.mockRestore();
  });

  it('survives an older version in another tab, which stores the profile and a run of its own', () => {
    win();
    const { echoes, perks, runsEnded, endedSeeds, achievements } = profile();
    setProfile({ echoes, perks, runsEnded, endedSeeds, achievements });
    saveGame(localStorage, createGame(9));
    reload();
    expect(waits()).toBe(true);
    click('summary');
    newGame();
    expect(menuTitle()).toBe('Replace your save?');
    click('keep');
    expect(has('continue')).toBe(true);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 9 } });
  });

  it('is not lost when another tab wins its own run while you read', () => {
    win();
    play(7);
    const other = createGame(60, undefined, 1);
    beatChoir(other);
    cashIn(localStorage, other);
    readOn();
    click('title');
    reload();
    expect(menuTitle()).toBe('You beat the Choir');
    expect(text('.menu-body')).toContain('750 echoes');
  });

  it('opens an augment only the first time that a boss falls', () => {
    // A win from before the third boss does not say how many there were, and then there were two.
    for (const bossKinds of [undefined, 2, 3, 4]) for (let bossNumber = 0; bossNumber <= 6; bossNumber++) {
      localStorage.setItem(WIN, JSON.stringify({ seed: 1, bossNumber, bossKinds, deepestRow: 534, playTime: 60, echoes: 0 }));
      reload();
      click('summary');
      expect(menuTitle()).toBe(`You beat the ${bossTitle(bossNumber, bossKinds ?? 2)}`);
      const opened = ['Dead weight', 'Perfect pitch', 'Short cut', 'Wrong way up'].slice(0, bossKinds ?? 2)[bossNumber];
      expect([...document.querySelectorAll('.menu-body strong')].map((name) => name.textContent).filter((name) => name.startsWith('You opened')), `boss ${bossNumber} of ${bossKinds}`).toEqual(opened === undefined ? [] : [`You opened ${opened}. `]);
    }
  });

  it.each(['', 'null', '{', '[]', '3', '"x"', '{}', '{"seed":1}', '{"bossNumber":1}', '{"seed":"1","bossNumber":1}', '{"seed":1,"bossNumber":-1}', '{"seed":1,"bossNumber":1.5}', '{"seed":1,"bossNumber":"1"}', '{"seed":1,"bossNumber":null}', '{"seed":1,"bossNumber":5,"bossKinds":6}'])(
    'is skipped when nobody can tell what it was: %s', (value) => {
      localStorage.setItem(WIN, value);
      reload();
      expect(menuTitle()).toBe('Gravelheart');
    });

  it.each([undefined, null, 'x', -4, 1e99, [3]])('counts a damaged number in it as nothing or as the most there is (%s)', (bad) => {
    setProfile({ echoes: 9 });
    localStorage.setItem(WIN, JSON.stringify({ seed: 1, bossNumber: 1, deepestRow: bad, playTime: bad, echoes: bad }));
    reload();
    expect(menuTitle()).toBe('You beat the Choir');
    click('summary');
    expect(text('.stats')).toMatch(/^Deepest point(0|2,670) m.*Echoes for the Choir750$/);
    expect(text('.stats')).not.toMatch(/NaN|undefined|null|Infinity/);
    expect(profile().echoes).toBe(9);
  });
});

describe('the radio in a fight', () => {
  it('drops older messages, because the advice for the boss is needed at once', () => {
    startRadio(game);
    play(0.5);
    expect(text('#radio p')).not.toBe('');
    game.upgrades.tank = 5;
    Object.assign(game.rig, { fuel: maxFuel(game), x: 5.5, y: WORLD.soilRows + 3, vx: 0, vy: 0, grounded: false, mercy: 1e6 });
    play(1);
    const advice = radioFor(0).find((m) => m.trigger.kind === 'bossWakes');
    expect(text('#radio p').length).toBeGreaterThan(20);
    expect(advice?.text.startsWith(text('#radio p'))).toBe(true);
  });

  it.each([['bossHalf', false], ['bossFalls', true]] as const)('replaces the last message with the one for %s', (kind, saidHalf) => {
    game.upgrades.tank = 5;
    Object.assign(game.rig, { fuel: maxFuel(game), x: 5.5, y: WORLD.soilRows + 3, vx: 0, vy: 0, grounded: false, mercy: 1e6 });
    play(1);
    const older = text('#radio p');
    expect(older).not.toBe('');
    const keeper = keeperOf(game);
    // As if the driver had read what came before.
    Object.assign(keeper, { hp: saidHalf ? 1 : 200, saidHalf, reading: 0 });
    if (saidHalf) game.charges.push({ x: keeper.x, y: FLOOR - RIG.halfHeight, vy: 0, radius: 1, bossDamage: 50, maxRock: 1, fuse: 0.01, on: null, seenBelow: FLOOR });
    play(0.5);
    const next = radioFor(0).find((m) => m.trigger.kind === kind);
    expect(text('#radio p')).not.toBe('');
    expect(next?.text.startsWith(text('#radio p'))).toBe(true);
  });
});

describe('a run that is won', () => {
  it('cannot hurt or lose the rig, and burns no fuel', () => {
    beat(game);
    Object.assign(game.rig, { hull: 1, fuel: 0.001, vy: 13 });
    run(game, 3);
    damageRig(game, 50, 'fall');
    wreck(game, 'fuel');
    expect(game.status.kind).toBe('won');
    // Without mercy, because a rig that was just hit blinks.
    expect(game.rig).toMatchObject({ hull: 1, fuel: 0.001, mercy: 0 });
  });

  it.each([['close to the boss', FLOOR - 6], ['far too high above it', CEILING + 1]])('lets a charge in the air go off, and still says that it is won: %s', (_, y) => {
    game = begin(createGame(1));
    wearDown(game);
    Object.assign(game.rig, { x: keeperOf(game).x, y });
    game.items.breach = 1;
    expect(useItem(game, 'breach')).toBe(true);
    play(0.1);
    hurtKeeper(game, 1);
    for (let i = 0; i < 20; i++) {
      play(0.1);
      expect(text('.boss')).toBe('You beat the Keeper+500 echoes');
      expect(document.querySelector('.boss')!.className).toBe('boss won');
      expect(text('#toast:not([hidden])')).toBe('');
    }
    expect(game.charges).toEqual([]);
    expect(game.status.kind).toBe('won');
  });

  it('gets no warning about its fuel', () => {
    beat(game);
    play(1 / 60);
    game.rig.fuel = 0.5;
    for (let i = 0; i < 25; i++) {
      play(0.2);
      expect(text('#toast:not([hidden])')).toBe('');
    }
  });

  it('is not paused when the window loses the focus, so the story still comes', () => {
    beat(game);
    play(1);
    window.dispatchEvent(new Event('blur'));
    expect(menuTitle()).toBeNull();
    play(5.5);
    expect(menuTitle()).toBe('Under the crystal');
  });

  it('still lets the rig fly around, but not dig', () => {
    beat(game);
    run(game, 2);
    const { x } = game.rig;
    expect(game.rig.grounded).toBe(true);
    run(game, 0.5, { right: true, up: true });
    expect(game.rig.x).toBeGreaterThan(x + 1);
    expect(game.rig.grounded).toBe(false);
    game.upgrades.drill = 5; // The first drill cannot cut the ground down there anyway.
    putInCell(game, 10, 400);
    setCell(game.world, 10, 401, CELL.echo);
    run(game, 4, { down: true });
    expect(getCell(game.world, 10, 401)).toBe(CELL.echo);
    expect(game.echoes).toBe(0);
  });

  it('stops a dig halfway and puts the rig back to where it can stand', () => {
    wearDown(game);
    putInCell(game, 10, 515);
    setCell(game.world, 10, 516, CELL.soil);
    game.upgrades.drill = 0;
    run(game, 0.5, { down: true });
    expect(game.rig.action.kind).toBe('digging');
    hurtKeeper(game, 1);
    expect(game.rig).toMatchObject({ action: { kind: 'free' } });
    run(game, 0.2);
    expect(game.rig.y).toBeLessThan(516);
    expect(getCell(game.world, 10, 516)).toBe(CELL.soil);
  });

  it('is not won if the rig was lost in the same moment', () => {
    wearDown(game);
    wreck(game, 'keeper');
    hurtKeeper(game, 1);
    expect(game.status.kind).toBe('wrecked');
    cashIn(localStorage, game);
    expect(profile()).toMatchObject({ echoes: 0, bossesBeaten: 0 });
  });

  it('is never saved', () => {
    beat(game);
    expect(saveGame(localStorage, game)).toBe(false);
  });

  it('sends its last message once', () => {
    beat(game);
    const events = run(game, 1);
    expect(events.filter((e) => e.kind === 'radio')).toHaveLength(0);
    const again = wearDown(createGame(3));
    keeperOf(again).reading = 0;
    again.items.breach = 1;
    Object.assign(again.rig, { x: keeperOf(again).x, y: keeperOf(again).y - 2 });
    again.charges.push({ x: keeperOf(again).x, y: keeperOf(again).y, vy: 0, radius: 2, bossDamage: 140, maxRock: 3, fuse: 0.01, on: null, seenBelow: FLOOR });
    const messages = run(again, 1).flatMap((e) => (e.kind === 'radio' ? [e.message.id] : []));
    expect(messages).toEqual(['half', 'fall']);
    expect(again.status.kind).toBe('won');
  });
});

describe('how many bosses a driver has beaten', () => {
  it('decides the boss of the next run, and a run that was given up changes nothing', () => {
    setProfile({ echoes: 0, perks: {}, runsEnded: 4, endedSeeds: [], bossesBeaten: 1 });
    tap('Escape');
    click('title');
    newGame();
    click('replace');
    game = currentGame();
    expect(game.boss.kind).toBe('choir');
    wreck(game, 'scuttle');
    play(3);
    expect(profile()).toMatchObject({ bossesBeaten: 1, bosses: beatenInTurn(1) });
  });

  it('grows with each boss that falls for the first time, and every win counts for its own boss', () => {
    const win = (seed: number, map: BossKind, strength = 0): ReturnType<typeof profile> => {
      const g = newRun(seed, profile(), map, strength);
      g.boss.mode = 'fallen';
      cashIn(localStorage, g);
      cashIn(localStorage, g); // A run counts once.
      return profile();
    };
    setProfile({});
    expect(win(50, 'keeper')).toMatchObject({ bossesBeaten: 1, bosses: { keeper: { wins: 1, strengths: 1 }, choir: { wins: 0, strengths: 0 } } });
    // Again, and then one strength higher. No other boss has fallen by that.
    expect(win(51, 'keeper')).toMatchObject({ bossesBeaten: 1, bosses: { keeper: { wins: 2, strengths: 1 }, choir: { wins: 0 } } });
    expect(win(52, 'keeper', 1)).toMatchObject({ bossesBeaten: 1, bosses: { keeper: { wins: 3, strengths: 2 }, choir: { wins: 0 } } });
    expect(win(53, 'keeper')).toMatchObject({ bossesBeaten: 1, bosses: { keeper: { wins: 4, strengths: 2 } } });
    expect(win(54, 'choir')).toMatchObject({ bossesBeaten: 2, bosses: { choir: { wins: 1, strengths: 1 }, listener: { wins: 0 } } });
  });

  it('is one for a profile from before bosses were counted, if it has the achievement', () => {
    setProfile({ echoes: 4, achievements: { beat: { at: 1, run: null } } });
    expect(profile().bossesBeaten).toBe(1);
    setProfile({ echoes: 4, achievements: { wake: { at: 1, run: null } } });
    expect(profile().bossesBeaten).toBe(0);
    setProfile({ echoes: 4, bossesBeaten: 'many' });
    expect(profile()).toMatchObject({ echoes: 4, bossesBeaten: 0 });
  });

  it('survives a tab that has read the profile before the win', () => {
    setProfile({ echoes: 10, perks: {}, runsEnded: 0, endedSeeds: [] });
    const early = profile();
    setProfile({ echoes: 510, perks: {}, runsEnded: 1, endedSeeds: [1], bossesBeaten: 1 });
    saveProfile(localStorage, early);
    expect(profile().bossesBeaten).toBe(1);
  });

  it('goes with the run into the save', () => {
    const g = createGame(8, undefined, 7);
    saveGame(localStorage, g);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { bossNumber: 7 } });
    const { boss, ...data } = JSON.parse(serialize(g));
    expect(boss).toEqual({ kind: 'listener', strength: 1 });
    for (const bad of [undefined, 'x', -3, null]) {
      localStorage.setItem('gravelheart.save', JSON.stringify({ ...data, bossNumber: bad }));
      expect(loadGame(localStorage), String(bad)).toMatchObject({ kind: 'loaded', game: { bossNumber: 0 } });
    }
  });

  it('gives every boss a kind and a story', () => {
    for (let n = 0; n < 9; n++) expect(bossKind(n)).toBe(BOSS_KINDS[n % BOSS_KINDS.length]);
    for (const number of BOSS_KINDS.keys()) expect(bossStory(number).length).toBeGreaterThan(2);
  });
});

describe('a run from before a win ended it', () => {
  it('goes on, and says in the pause menu that the reward waits', () => {
    game = openOldWin();
    game.echoes = 3;
    putInCell(game, 10, 100);
    play(8);
    expect(menuTitle()).toBeNull();
    expect(game.status.kind).toBe('active');
    tap('Escape');
    expect(text('.menu-body')).toContain('You have beaten the Keeper. When this run ends, in any way, you get 500 echoes for it.');
    expect(button('scuttle').textContent).toContain('keeps 503 echoes');
    click('scuttle');
    expect(text('.menu-body')).toContain('You keep 503 echoes');
  });

  it('says nothing about a reward before the boss has fallen', () => {
    tap('Escape');
    expect(text('.menu-body')).not.toContain('You have beaten');
  });

  it('does not pay for the loss of the rig, because it goes on with the reward still to come', () => {
    game = openOldWin(77);
    game.echoes = 3;
    wreck(game, 'fall');
    play(3);
    click('continue');
    game = currentGame();
    expect(game).toMatchObject({ seed: 77, boss: { mode: 'fallen' }, status: { kind: 'active' } });
    expect(profile()).toMatchObject({ echoes: 0, runsEnded: 0 });
    tap('Escape');
    click('scuttle', 'scuttle');
    expect(profile()).toMatchObject({ echoes: 503, runsEnded: 1, endedSeeds: [77] });
  });

  it.each<[string, () => void]>([
    ['scuttling', () => { tap('Escape'); click('scuttle', 'scuttle'); play(3); }],
    ['a new game over its save', () => { tap('Escape'); click('title'); newGame(); click('replace'); }],
  ])('pays its reward once with %s, and counts as beaten', (_, end) => {
    game = openOldWin(77);
    game.echoes = 3;
    end();
    expect(profile()).toMatchObject({ echoes: 503, runsEnded: 1, bosses: beatenInTurn(1), endedSeeds: [77] });
    expect(profile().achievements.beat).toBeDefined();
    if (menuTitle() !== null) {
      expect(text('.stats')).toContain('Echoes kept3Echoes for the Keeper500');
      newGame();
    }
    expect(currentGame()).toMatchObject({ bossNumber: 1, status: { kind: 'active' } });
    reload();
    expect(menuTitle()).toBe('Gravelheart');
    expect(profile()).toMatchObject({ echoes: 503, runsEnded: 1, bossesBeaten: 1 });
  });

  it('counts what a save proves, also when nobody opens it again', () => {
    const old = oldWin(createGame(78));
    old.echoes = 2;
    tap('Escape');
    click('title');
    saveGame(localStorage, old);
    localStorage.removeItem(PROFILE);
    // Another tab was the last one to hold this save.
    localStorage.setItem('gravelheart.page', 'another tab');
    newGame();
    expect(text('.menu-body')).toContain('has beaten the Keeper, so you keep its echoes, 502 in all');
    expect(text('.menu-body')).not.toContain('You also lose');
    click('replace');
    // The choice knew of the win too, so the next map was open and selected.
    expect(currentGame().boss.kind).toBe('choir');
    expect(profile()).toMatchObject({ echoes: 502, bosses: beatenInTurn(1) });
    expect(Object.keys(profile().achievements)).toEqual(expect.arrayContaining(['beat', 'echo']));
  });

  it('is not replaced when the browser cannot store its echoes', () => {
    game = openOldWin(79);
    tap('Escape');
    click('title');
    newGame();
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    click('replace');
    expect(menuTitle()).toBe('Echoes not stored');
    expect(text('.menu-body')).toContain('500 echoes');
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 79 } });
    blocked.mockRestore();
    click('retry');
    expect(menuTitle()).toBeNull();
    expect(profile()).toMatchObject({ echoes: 500, bossesBeaten: 1 });
    expect(currentGame().bossNumber).toBe(1);
  });

  it('shows an ending that is still to come, and then goes on in town', () => {
    begin(oldWin(game));
    startRadio(game);
    play(7);
    expect(menuTitle()).toBe('Under the crystal');
    // This run goes on, so its last message does too.
    expect(document.querySelector<HTMLElement>('#radio')?.hidden).toBe(false);
    for (let page = 0; page < bossStory(0).length - 1; page++) click(`next${page}`);
    expect(text('.menu-body')).toContain('You can keep digging. When it ends, you get 500 echoes for the Keeper.');
    readOn();
    expect(menuTitle()).toBeNull();
    expect(game).toMatchObject({ status: { kind: 'active' }, endingDue: false });
    expect(game.rig.y).toBeLessThan(0);
    expect(profile().echoes).toBe(0);
  });
});

describe('the achievements after a win', () => {
  it('do not count a won run as a lost rig, or its reward as an echo that was found', () => {
    beat(game);
    play(1 / 60);
    const got = (): string[] => Object.keys(profile().achievements);
    takeSave(localStorage, 'this tab');
    expect(got()).toEqual(expect.arrayContaining(['beat', 'runEnded']));
    watchGame(localStorage, createGame(2, undefined, 1), 'this tab');
    expect(got()).not.toContain('lost');
    expect(got()).not.toContain('echo');
  });

  it('still count what a profile from before achievements proves', () => {
    setProfile({ echoes: 5, runsEnded: 2, endedSeeds: [] });
    takeSave(localStorage, 'this tab');
    watchGame(localStorage, createGame(2), 'this tab');
    expect(Object.keys(profile().achievements)).toEqual(['echo', 'runEnded', 'lost']);
  });
});
