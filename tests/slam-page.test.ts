// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { RIG } from '../src/config';
import { CEILING } from '../src/sim/arena';
import { CHOIR } from '../src/sim/choir';
import { placeRig } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { CELL, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { nextDig, steerControls, type Dig } from '../src/ui/steer';
import { pick } from '../src/util';
import { choirOf, plainGame } from './helpers';
import { begin, button, down, play, reload, rigOnScreen, up } from './page';

const COLUMN = 20;
const GROUND = 60;
let game: Game;

function find(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
}

/** A driver in the air over a deep shaft, with or without the move. */
function start(tiles = 14, bossNumber = 1): void {
  localStorage.clear();
  game = begin(plainGame(1, bossNumber));
  Object.assign(game.upgrades, { hull: 4, tank: 4, drill: 1 });
  Object.assign(game.rig, { hull: maxHull(game), fuel: maxFuel(game) });
  game.tremorIn = 1e9;
  for (let y = GROUND - 30; y < GROUND; y++) setCell(game.world, COLUMN, y, CELL.empty);
  // The camera glides to the rig, so the rig waits there until it has arrived.
  for (let i = 0; i < 90; i++) { placeRig(game, COLUMN + 0.5, GROUND - tiles - RIG.halfHeight); play(1 / 60); }
}

const isOpen = (row: number): boolean => getCell(game.world, COLUMN, row) === CELL.empty;
const rows = (): number => { let n = 0; while (isOpen(GROUND + n)) n += 1; return n; };
function land(): void { for (let i = 0; i < 300 && !game.rig.grounded; i++) play(1 / 60); expect(game.rig.grounded).toBe(true); }

const FINGER = { pointerId: 11, pointerType: 'touch', isPrimary: true };
/** Where the finger is, in pixels. */
let glass = { x: 0, y: 0 };
/** Tiles from the rig on the screen, for a finger that stays there on the glass. */
function point(kind: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): void {
  const rig = rigOnScreen();
  glass = { x: rig.x + x * rig.tile, y: rig.y + y * rig.tile };
  find('#game').dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: glass.x, clientY: glass.y, ...FINGER }));
}
const fill = (): number => Number(find('.steer-mark').style.getPropertyValue('--fill'));

describe('a slam with the keys', () => {
  it.each(['ArrowDown', 'KeyS'])('comes from a tap on %s in the air', (key) => {
    start();
    down(key);
    play(0.05);
    up(key);
    expect(game.rig.slamming).toBe(false);
    land();
    expect(rows()).toBe(3);
  });

  it('is saved as soon as it breaks the ground', () => {
    start();
    down('ArrowDown');
    play(0.05);
    up('ArrowDown');
    while (game.rig.slamming || !isOpen(GROUND)) play(1 / 60);
    const saved = loadGame(localStorage);
    if (saved.kind !== 'loaded') throw new Error('nothing was saved');
    expect(getCell(saved.game.world, COLUMN, GROUND)).toBe(CELL.empty);
  });
});

describe('the hint after a hard landing', () => {
  const told = (): string => (find('#toast').hidden ? '' : find('#toast').textContent);
  /** Falls with or without a tap on Down, and says how much hull that took. */
  function drop(tiles: number, isSlam: boolean, rock?: number): number {
    start(tiles);
    if (rock !== undefined) for (const row of [GROUND, GROUND + 1]) setCell(game.world, COLUMN, row, rockCell(rock));
    play(3);
    placeRig(game, COLUMN + 0.5, GROUND - tiles - RIG.halfHeight);
    game.rig.hull = maxHull(game);
    if (isSlam) down('ArrowDown');
    play(0.05);
    up('ArrowDown');
    for (let i = 0; i < 300 && game.rig.hull === maxHull(game); i++) play(1 / 60);
    return maxHull(game) - game.rig.hull;
  }

  it('comes after a plain fall', () => {
    expect(drop(14, false)).toBeGreaterThan(1);
    expect(told()).toMatch(/^Hard landing/);
  });

  it('does not come when a slam smashes a shelf, or has just said why it does not', () => {
    for (const [tiles, broken] of [[14, 2], [10, 0]] as const) {
      expect(drop(tiles, true, 0), `${tiles} tiles`).toBeGreaterThan(1);
      expect([rows(), told()]).toEqual([broken, '']);
    }
    // Rock that is two kinds too hard says which drill it needs.
    expect(drop(14, true, 1)).toBeGreaterThan(1);
    expect([rows(), told()]).toEqual([0, '']);
  });
});

describe('a slam with the joypad', () => {
  it('comes from a push down in the air, and not from one to the side', () => {
    for (const [x, y, broken] of [[50, 96, 3], [96, 60, 0]] as const) {
      start();
      const stick = find('.stick');
      stick.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
      const push = (kind: string): boolean => stick.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: y, ...FINGER }));
      push('pointerdown');
      play(0.1);
      push('pointerup');
      land();
      expect(rows()).toBe(broken);
    }
  });
});

describe('a slam with a finger', () => {
  const lift = (): void => point('pointerup', 0, 3);
  beforeEach(() => { start(); point('pointerup', 0, 0); play(0.05); });

  it('comes from a new press right below the rig, once the ring is full', () => {
    play(0.3);
    point('pointerdown', 0.3, 3);
    play(0.15);
    expect(fill()).toBeGreaterThan(0.3);
    expect(fill()).toBeLessThan(0.95);
    expect(game.rig.press).toBe('none');
    play(0.2);
    expect(fill()).toBe(1);
    expect(game.rig.press).toBe('new');
    land();
    expect(rows()).toBe(3);
    // The same finger does not dig on. A new press does.
    play(1);
    expect([game.rig.action.kind, rows(), fill()]).toEqual(['free', 3, 0]);
    lift();
    point('pointerdown', 0, 2);
    play(0.4);
    expect(game.rig.action.kind).toBe('digging');
  });

  /** Seconds that the finger was above the rig on the screen while it stood. A long fall leaves the camera behind. */
  function holdStill(seconds: number): number {
    let above = 0;
    for (let t = 0; t < seconds; t += 1 / 60) {
      play(1 / 60);
      const rig = rigOnScreen();
      if (game.rig.grounded && glass.y < rig.y - rig.tile / 2) above += 1 / 60;
      expect(game.rig.thrusting).toBe(false);
    }
    return above;
  }

  it('leaves the rig where it landed while the finger stays on the glass, also when the rig is below it on the screen', () => {
    setCell(game.world, COLUMN, GROUND, rockCell(3));
    point('pointerdown', 0.1, 0.6);
    expect(holdStill(3)).toBeGreaterThan(0);
    expect([rows(), game.rig.grounded, game.rig.action.kind]).toEqual([0, true, 'free']);
    expect(find('.steer-mark').classList.contains('idle')).toBe(true);
  });

  it('goes on with the drill on a bell that it landed on, also when the rig is below the finger on the screen', () => {
    start(14);
    const bell = pick(choirOf(game).bells, 1);
    Object.assign(choirOf(game), { mode: 'fighting', turn: { kind: 'rest', left: 1e6 } });
    for (let i = 0; i < 90; i++) { placeRig(game, bell.x, CEILING + 1); play(1 / 60); }
    Object.assign(bell, { x: game.rig.x, y: CHOIR.stuckY, place: { kind: 'stuck', left: 1e6, forked: false, slammed: false } });
    point('pointerdown', 0.1, 0.6);
    expect(holdStill(2.5)).toBeGreaterThan(0.03);
    expect(game.rig.onBoss).toBe(true);
    expect(bell.hp).toBeLessThan(CHOIR.bellHp * (1 - CHOIR.slamShare) - 5);
  });

  it('needs a full ring, and then the finger can lift', () => {
    for (const [seconds, broken] of [[0.1, 0], [0.3, 3]] as const) {
      start();
      point('pointerdown', 0, 3);
      play(seconds);
      lift();
      land();
      expect(rows(), `${seconds} s`).toBe(broken);
    }
  });

  it.each([['beside the way down', 1.6, 2.4], ['to the side', 3, 0]])('does not come from a press %s', (_, x, y) => {
    point('pointerdown', x, y);
    play(0.5);
    expect(game.rig.press).toBe('none');
    land();
    expect(rows()).toBe(0);
  });

  it('does not come from a finger that slid there while it steered', () => {
    point('pointerdown', 3, 0);
    play(0.2);
    for (let t = 0; t < 1 && !game.rig.grounded; t += 1 / 60) { point('pointermove', 0, 3); play(1 / 60); }
    land();
    expect(rows()).toBe(0);
  });

  it('needs the move. Without it, a press in the air only says where to land', () => {
    start(14, 0);
    point('pointerdown', 0, 3);
    play(0.6);
    expect(fill()).toBe(0);
    land();
    play(1);
    expect(rows()).toBe(0);
    expect(game.rig.action.kind).toBe('free');
  });

  it('needs time for the ring before the landing. A press that comes too late for it does not dig either', () => {
    const fall = (tiles: number): number => { start(tiles); let t = 0; while (!game.rig.grounded) { play(1 / 60); t += 1 / 60; } return t; };
    const whole = fall(8);
    // Shorter than 0.15 seconds, it is a press for the ground that the rig is about to reach.
    for (const [before, broken] of [[0.2, 0], [0.08, 1]] as const) {
      start(8);
      play(whole - before);
      expect(game.rig.grounded).toBe(false);
      point('pointerdown', 0, 2);
      land();
      expect(rows()).toBe(0);
      play(0.7);
      expect(rows() > 0 || game.rig.action.kind === 'digging', `${before} s`).toBe(broken > 0);
      lift();
    }
  });

  it('starts no dig when the fall was too short for it', () => {
    start(2.5);
    point('pointerdown', 0, 3);
    land();
    play(1);
    expect(rows()).toBe(0);
    expect(game.rig.action.kind).toBe('free');
  });

  it('is off once the finger clearly leaves, and drills the boss that it landed on', () => {
    const at = (degrees: number): [number, number] => [Math.sin(degrees * Math.PI / 180) * 3, -Math.cos(degrees * Math.PI / 180) * 3];
    const SLAM: Dig = { kind: 'slam', phase: 'press' };
    const AIR = { isStanding: false, isOnBoss: false, canSlam: true, moved: 100 };
    expect(steerControls(...at(180), SLAM)).toMatchObject({ down: true, left: false, right: false, up: false });
    expect(nextDig(SLAM, ...at(150), 0.02, AIR)).toEqual(SLAM);
    expect(nextDig(SLAM, ...at(130), 0.02, AIR)).toEqual({ kind: 'off' });
    // The rig has the press now, also when it could take another one after a hit.
    const over = nextDig(SLAM, ...at(180), 0.02, { ...AIR, canSlam: false });
    expect(over).toEqual({ kind: 'slam', phase: 'fall' });
    expect(steerControls(...at(180), nextDig(over, ...at(180), 0.02, AIR)).down).toBe(false);
    const ground = { ...AIR, isStanding: true };
    const boss = { ...ground, isOnBoss: true };
    const resting = nextDig(over, ...at(180), 0.02, ground);
    expect(resting).toEqual({ kind: 'slam', phase: 'rest' });
    // The rig can fall past a finger that never moved. It stays without a job then, also when the ground gives way.
    for (const place of [ground, { ...AIR, canSlam: false }, AIR]) expect(steerControls(0, -2, nextDig(resting, ...at(180), 0.02, { ...place, moved: 5 }))).toMatchObject({ up: false, down: false });
    expect(nextDig(resting, ...at(20), 0.02, ground)).toEqual({ kind: 'off' });
    // On a boss, the place of the finger only counts once the finger itself has moved.
    expect(steerControls(0, -2, nextDig(over, 0, -2, 0.02, { ...boss, moved: 5 }))).toMatchObject({ up: false, down: true });
    expect(nextDig(over, ...at(180), 0.02, boss)).toEqual({ kind: 'boss' });
    expect(nextDig(over, 0, -2, 0.02, boss)).toEqual({ kind: 'off' });
  });
});

describe('the words about Dead weight', () => {
  const beaten = (bossesBeaten: number): void => {
    localStorage.clear();
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 10, runsEnded: 1, bossesBeaten }));
  };
  const open = (key: string): string => { reload('kill'); button(key).click(); return find('#screen').textContent ?? ''; };

  it.each([
    ['keys', [], 'Press down'],
    ['the joypad', ['touch'], 'Push down'],
    ['a finger', ['touch', 'joypad-away'], 'Hold below the rig'],
  ])('stand on the Controls page for %s, once the Keeper has fallen', (_, classes, how) => {
    for (const count of [0, 1, 2]) {
      beaten(count);
      reload('kill');
      document.body.classList.remove('touch', 'joypad-away');
      document.body.classList.add(...classes);
      button('controls').click();
      const line = [...document.querySelectorAll('.keys dt')].find((dt) => dt.textContent === 'In the air')?.nextElementSibling?.textContent;
      expect(line?.startsWith(`${how} for Dead weight.`), `${count} beaten`).toBe(count > 0 ? true : undefined);
      if (line) expect(line).toMatch(/3 tiles.*break the ground.*12.*smash rock.*lost$/);
      document.body.classList.remove('touch', 'joypad-away');
    }
  });

  it('stand with the permanent upgrades, once the Keeper has fallen', () => {
    for (const count of [0, 1, 2]) {
      beaten(count);
      const perks = open('perks');
      expect(perks.includes('Won from bosses')).toBe(count > 0);
      expect(/Dead weight.*3 tiles.*12.*smash rock.*lost.*From the Keeper/s.test(perks)).toBe(count > 0);
    }
  });

  const shown = (key: string): HTMLElement | null => document.querySelector<HTMLElement>(`#screen:not([hidden]) button[data-key="${key}"]`);
  /** Plays for some seconds after a click on this button, and says what comes over the radio. */
  function heard(key: string, seconds: number): readonly string[] {
    button(key).click();
    const seen = new Set<string>();
    for (let t = 0; t < seconds; t += 0.5) {
      shown('resume')?.click();
      play(0.5);
      if (!find('#radio').hidden) seen.add(find('#radio p').textContent);
    }
    return [...seen];
  }
  const TOLD = /^My old ballast is .*Press down while you fall\..*3 tiles.*12.*smash.*lost\.$/;

  it.each([[0, 0], [1, 1], [2, 1], [3, 1], [6, 1]])('come over the radio in a run with boss %d that is older than the move, times %d', (bossNumber, times) => {
    start(14, bossNumber);
    placeRig(game, 20, -RIG.halfHeight);
    game.radioLog.push('start');
    reload();
    expect(heard('continue', 2)).toEqual(times > 0 ? [expect.stringMatching(TOLD)] : []);
    reload('kill');
    expect(heard('continue', 2)).toEqual([]);
  });

  it('come with the first message of a new run, and then not again', () => {
    for (const count of [1, 2, 3]) {
      beaten(count);
      reload('kill');
      // A second message would come once the first one is gone.
      expect(heard('new', 14), `${count} beaten`).toEqual([expect.stringMatching(/^(Morning|New claim), driller.*press down while you fall/)]);
      reload();
      expect(heard('continue', 2)).toEqual([]);
    }
  });
});
