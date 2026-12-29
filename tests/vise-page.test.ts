// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { radioFor } from '../src/data/radio';
import { CEILING, FLOOR } from '../src/sim/arena';
import { drillsBoss } from '../src/sim/boss';
import { maxFuel, maxHull, type BossHit, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { SIDES, slotTop, VISE, type Bite, type Side, type Vise } from '../src/sim/vise';
import { setCell } from '../src/sim/world';
import { bossAt, plainGame, viseOf } from './helpers';
import { begin, button, currentGame, down, play, playUntil, reload, rigOnScreen, tap, up } from './page';

let game: Game;
let v: Vise;

function find(selector: string): HTMLElement {
  const found = document.querySelector(selector);
  if (!(found instanceof HTMLElement)) throw new Error(`no ${selector} on the page`);
  return found;
}

const biteFor = (over: Partial<Bite> = {}): Bite => ({
  first: 0, meet: 20, gap: 1, cracked: 0, crack: 4, shows: 0, guard: null, lag: 4, way: 13 - VISE.rest, crank: 4, stop: 0.8, grind: null, caught: false, opened: null, ...over,
});

/** The rig in the chamber with good parts. The Vise rests until a test says something else. */
function start(): void {
  localStorage.clear();
  document.body.classList.remove('touch', 'lefty', 'joypad-away');
  game = begin(plainGame(1, bossAt('vise')));
  Object.assign(game.upgrades, { hull: 4, tank: 4, drill: 4, engine: 4, cooling: 4 });
  Object.assign(game.rig, { x: 20.5, y: CEILING + 7, hull: maxHull(game), fuel: maxFuel(game) });
  game.tremorIn = 1e9;
  v = viseOf(game);
  Object.assign(v, { mode: 'fighting', turn: { kind: 'rest', left: 99 } });
}
beforeEach(start);

/** The jaws stand still for a moment, and the rig is in front of the cracked tooth of this one. */
function atCrack(side: Side): void {
  const bite = biteFor({ first: side, cracked: side });
  v.jaws[side].out = 13;
  v.jaws[side === 0 ? 1 : 0].out = 9;
  Object.assign(v, { turn: { kind: 'close', bite } });
  Object.assign(game.rig, { x: side === 0 ? 16 : WORLD.width - 16, y: slotTop(bite, bite.crack) + 1, vx: 0, vy: 0 });
}
const KEYS = ['ArrowLeft', 'ArrowRight'] as const;
/** What the bar over the fight shows of each jaw, from 0 to 1. */
const bars = (): readonly number[] => [...document.querySelectorAll('.boss-fill')].map((bar) => (bar instanceof HTMLElement ? Number(/scaleX\((.+)\)/.exec(bar.style.transform)?.[1]) : NaN));

describe('Short cut and the drill against the Vise', () => {
  it('work with E and the arrow keys, on both jaws', () => {
    for (const side of SIDES) {
      start();
      atCrack(side);
      down(KEYS[side]);
      tap('KeyE');
      playUntil(() => v.turn.kind === 'hinge', 1);
      play(0.5);
      expect(drillsBoss(game)).toBe(side === 0 ? 'left' : 'right');
      const { hp } = v.jaws[side];
      play(0.5);
      up(KEYS[side]);
      expect(v.jaws[side].hp).toBeLessThan(hp);
      expect(game.cut.wait).toBeGreaterThan(6);
    }
  });

  it('work with the round button and the joypad', () => {
    document.body.classList.add('touch');
    atCrack(1);
    play(0.02);
    const finger = { isPrimary: true, pointerType: 'touch', bubbles: true, cancelable: true };
    find('.stick').getBoundingClientRect = () => new DOMRect(0, 0, 160, 160);
    find('.stick').dispatchEvent(new PointerEvent('pointerdown', { ...finger, pointerId: 1, clientX: 155, clientY: 80 }));
    find('.moves .move').dispatchEvent(new PointerEvent('pointerdown', { ...finger, pointerId: 2 }));
    playUntil(() => v.turn.kind === 'hinge', 1);
    play(0.6);
    expect(drillsBoss(game)).toBe('right');
    find('.stick').dispatchEvent(new PointerEvent('pointerup', { ...finger, pointerId: 1, clientX: 155, clientY: 80 }));
    play(0.1);
    expect(drillsBoss(game)).toBeNull();
  });

  it('work with a finger that rests on the hinge', () => {
    document.body.classList.add('touch');
    const bite = biteFor({ opened: 0 });
    v.jaws[0].out = 13;
    v.jaws[1].out = 9;
    Object.assign(v, { turn: { kind: 'hinge', left: 4, side: 0, bite, next: 99, last: null, heat: 0 } });
    Object.assign(game.rig, { x: 12, y: slotTop(bite, bite.crack) + VISE.slotRows - RIG.halfHeight });
    // The camera glides to the rig.
    for (let i = 0; i < 60; i++) { Object.assign(v.turn, { left: 4 }); play(1 / 60); }
    const rig = rigOnScreen();
    const hinge = 13 - VISE.roomDepth - 0.42;
    find('#game').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 11, pointerType: 'touch', isPrimary: true, clientX: rig.x + (hinge - game.rig.x) * rig.tile, clientY: rig.y + (slotTop(bite, bite.crack) + 1 - game.rig.y) * rig.tile }));
    play(1);
    expect(drillsBoss(game)).toBe('left');
    expect(v.jaws[0].hp).toBeLessThan(v.jaws[1].hp - 40);
    const [left = NaN, right = NaN, ...more] = bars();
    expect([right, more]).toEqual([1, []]);
    expect(left).toBeLessThan(0.95);
  });
});

describe('the first seconds of the fight', () => {
  /** Drops the rig into the chamber through a shaft of its own. */
  function enter(): void {
    v.mode = 'asleep';
    Object.assign(v, { turn: { kind: 'wake', left: VISE.wakeSeconds } });
    for (let row = CEILING - 3; row < CEILING; row++) setCell(game.world, 20, row, CELL.empty);
    Object.assign(game.rig, { x: 20.5, y: CEILING - 1, vx: 0, vy: 0 });
  }
  const typed = (): string => (find('#radio').hidden ? '' : find('#radio p span').textContent);

  it('leave the time to read what Quill says before anything moves', () => {
    enter();
    const text = radioFor(bossAt('vise')).find(({ id }) => id === 'wake')!.text;
    const start = playUntil(() => v.mode === 'fighting');
    const whole = playUntil(() => typed() === text);
    const sign = whole + playUntil(() => v.turn.kind !== 'wake');
    expect(start).toBeLessThan(2);
    // That is about 250 words a minute.
    expect(sign).toBeGreaterThan(text.length / 25);
    expect(game.rig.hull).toBeGreaterThan(maxHull(game) - 15);
    // It also fits on an upright phone, with the fight below it.
    expect(text.length).toBeLessThan(230);
  });
});

describe('what Quill says in the fight', () => {
  const [half = '', last = ''] = ['half', 'last'].map((id) => radioFor(bossAt('vise')).find((message) => message.id === id)?.text);
  const typed = (): string => (find('#radio').hidden ? '' : find('#radio p span').textContent);
  /** How long a message stays once all of it is there. */
  const readsFor = (text: string): number => { playUntil(() => typed() === text, 15); return playUntil(() => typed() !== text, 15); };

  it.each([['much later', 12], ['before the first message is over', 1], ['in the same moment', 0]] as const)('has a message for the first hurt and one for the first broken jaw, also if that comes %s', (_, seconds) => {
    // The messages from the way down are all out by then.
    play(0.1);
    v.jaws[1].hp *= 1 - VISE.wornShare - 0.01;
    if (seconds > 0) play(seconds);
    // Nobody hears of the last jaw before there is one.
    expect(game.radioLog.includes('half')).toBe(seconds > 0);
    expect(game.radioLog).not.toContain('last');
    v.jaws[1].hp = 0;
    if (seconds < 10) expect(readsFor(half)).toBeGreaterThan(half.length / 25);
    expect(readsFor(last)).toBeGreaterThan(last.length / 25);
    // Neither comes again.
    play(3);
    expect(typed()).toBe('');
    expect(game.radioLog.filter((id) => id === 'half' || id === 'last')).toEqual(['half', 'last']);
  });

  it('is cut off by the end of the fight', () => {
    v.jaws[1].hp = 0;
    play(1);
    const bite = biteFor({ opened: 0 });
    Object.assign(v.jaws[0], { hp: 1, out: 13 });
    Object.assign(v, { turn: { kind: 'hinge', left: 4, side: 0, bite, next: 99, last: null, heat: 0 } });
    Object.assign(game.rig, { x: 13 - VISE.roomDepth + RIG.halfWidth + 0.02, y: slotTop(bite, bite.crack) + VISE.slotRows - RIG.halfHeight });
    down('ArrowLeft');
    play(1);
    up('ArrowLeft');
    expect(game.status.kind).toBe('won');
    const fall = radioFor(bossAt('vise')).find(({ id }) => id === 'fall')!.text;
    expect(typed()).not.toBe('');
    expect(fall).toContain(typed());
  });
});

describe('the end of a run in the jaws', () => {
  it.each([
    ['vise', /jaws.*white light/is], ['tooth', /tooth.*red line/is], ['hinge', /hinge.*glows red/is],
  ] as const satisfies readonly (readonly [BossHit, RegExp])[])('says what the %s did, and how to get away from it', (cause, text) => {
    game.rig.hull = 1;
    game.rig.mercy = 0;
    if (cause === 'vise') {
      atCrack(0);
      Object.assign(game.rig, { x: 14, y: FLOOR - RIG.halfHeight });
    } else if (cause === 'tooth') {
      v.shots.push({ side: 0, row: Math.floor(game.rig.y), x: 18, warn: 0 });
      v.shots.push({ side: 0, row: Math.floor(game.rig.y) + 1, x: 18, warn: 0 });
    } else {
      const bite = biteFor({ opened: 0 });
      for (const jaw of v.jaws) jaw.out = 13;
      Object.assign(v, { turn: { kind: 'hinge', left: 4, side: 0, bite, next: 99, last: null, heat: VISE.hotSeconds } });
      Object.assign(game.rig, { x: 13 - VISE.roomDepth + RIG.halfWidth, y: slotTop(bite, bite.crack) + 1 });
    }
    playUntil(() => game.status.kind === 'wrecked', 4);
    expect(game.status).toEqual({ kind: 'wrecked', cause });
    play(3);
    expect(find('#screen').textContent).toMatch(text);
  });
});

it('a page that closes in the middle of a bite brings back the same bite', () => {
  Object.assign(v, { turn: { kind: 'close', bite: biteFor({ shows: 14, guard: 13.5, stop: 0.5 }) } });
  v.jaws[0].out = 13;
  v.jaws[1].out = 9;
  Object.assign(game.rig, { y: slotTop(biteFor(), 1) + 1 });
  play(0.2);
  const before = structuredClone({ turn: v.turn, jaws: v.jaws, cut: game.cut });
  reload();
  button('continue').click();
  const later = viseOf(currentGame());
  expect({ turn: later.turn, jaws: later.jaws, cut: currentGame().cut }).toEqual(before);
});
