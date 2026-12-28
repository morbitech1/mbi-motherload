// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { RIG } from '../src/config';
import { placeRig } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { nextDig, steerControls, type Dig } from '../src/ui/steer';
import { plainGame } from './helpers';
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
  placeRig(game, COLUMN + 0.5, GROUND - tiles - RIG.halfHeight);
}

const isOpen = (row: number): boolean => getCell(game.world, COLUMN, row) === CELL.empty;
const rows = (): number => { let n = 0; while (isOpen(GROUND + n)) n += 1; return n; };
function land(): void { for (let i = 0; i < 300 && !game.rig.grounded; i++) play(1 / 60); expect(game.rig.grounded).toBe(true); }

const FINGER = { pointerId: 11, pointerType: 'touch', isPrimary: true };
/** Tiles from the rig on the screen, for a finger that stays there on the glass. */
function point(kind: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): void {
  const rig = rigOnScreen();
  find('#game').dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: rig.x + x * rig.tile, clientY: rig.y + y * rig.tile, ...FINGER }));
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
    const SLAM: Dig = { kind: 'slam', isOver: false };
    const AIR = { isStanding: false, isOnBoss: false, canSlam: true, moved: 100 };
    expect(steerControls(...at(180), SLAM)).toMatchObject({ down: true, left: false, right: false, up: false });
    expect(nextDig(SLAM, ...at(150), 0.02, AIR)).toEqual(SLAM);
    expect(nextDig(SLAM, ...at(130), 0.02, AIR)).toEqual({ kind: 'off' });
    // The rig has the press now, also when it could take another one after a hit.
    const over = nextDig(SLAM, ...at(180), 0.02, { ...AIR, canSlam: false });
    expect(over).toEqual({ kind: 'slam', isOver: true });
    expect(steerControls(...at(180), nextDig(over, ...at(180), 0.02, AIR)).down).toBe(false);
    expect(nextDig(SLAM, ...at(180), 0.02, { ...AIR, isStanding: true })).toEqual({ kind: 'off' });
    expect(nextDig(SLAM, ...at(180), 0.02, { ...AIR, isStanding: true, isOnBoss: true })).toEqual({ kind: 'boss' });
  });
});

describe('the words about Dead weight', () => {
  const beaten = (bossesBeaten: number): void => {
    localStorage.clear();
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 10, runsEnded: 1, bossesBeaten }));
  };
  const open = (key: string): string => { reload('kill'); button(key).click(); return find('#screen').textContent ?? ''; };

  it('stand on the Controls page and with the permanent upgrades, once the Keeper has fallen', () => {
    for (const count of [0, 1, 2]) {
      beaten(count);
      const has = count > 0;
      expect(open('controls').includes('Down in the air'), `${count} beaten`).toBe(has);
      beaten(count);
      const perks = open('perks');
      expect(perks.includes('Won from bosses')).toBe(has);
      expect(/Dead weight.*3 tiles.*From the Keeper/s.test(perks)).toBe(has);
    }
  });
});
