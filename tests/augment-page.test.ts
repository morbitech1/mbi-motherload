// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { AUGMENT_IDS, PART_OF, type AugmentId, type AugmentLevel } from '../src/data/augments';
import { BUILDINGS } from '../src/data/buildings';
import { PART_IDS } from '../src/data/parts';
import { GHOST_LOOK } from '../src/render/augments/ghost';
import { SAW_LOOK } from '../src/render/augments/saw';
import { drawRig } from '../src/render/rigArt';
import { newAugments, rulesOf } from '../src/sim/augments';
import { placeRig } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { baySize, createGame, maxFuel, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { slotFor } from '../src/ui/slot';
import { bossAt, plainGame, putInCell, withAugment } from './helpers';

vi.mock('../src/render/rigArt', { spy: true });
window.history.replaceState(null, '', '/?test');
// The page reads the address while it loads.
const { begin, button, currentGame, down, menuTitle, newGame, play, playUntil, reload, rigOnScreen, tap, up } = await import('./page');

const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';
const rows = (): readonly string[] => [...document.querySelectorAll('#screen .augment')].map((row) => row.textContent ?? '');
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;

function openWorks(game: Game, part = 'drill'): void {
  const { x, width } = BUILDINGS.find(({ id }) => id === 'works')!;
  Object.assign(game.rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
  expect(menuTitle()).toBe('The Works');
  button(`tab-${part}`).click();
}

/** A run with augments that has just begun, on the map of the Keeper. */
const fresh = (bossNumber = 0): Game => begin(Object.assign(createGame(1, undefined, bossNumber), { augments: newAugments() }));

/** As if so many levels of this one were built, until the test ends. */
function build(id: AugmentId, built: AugmentLevel): void {
  const rules = rulesOf(id);
  const before = rules.built;
  undo.push(() => Object.assign(rules, { built: before }));
  Object.assign(rules, { built });
}
let undo: (() => void)[] = [];

/** A rig that stands in the ground, on the map of the Keeper, whose driver has beaten so many bosses. */
function inGround(id: AugmentId, tier: number, bossesBeaten = 0): Game {
  const game = Object.assign(plainGame(), { bossesBeaten });
  putInCell(game, 10, 60);
  game.tremorIn = 1e9;
  begin(withAugment(game, id, tier));
  game.rig.fuel = maxFuel(game);
  play(0.1);
  return game;
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { for (const back of undo.splice(0)) back(); });

describe('on the page for test saves', () => {
  it('a new game has augments, and the Works offers the ones that are there', () => {
    reload();
    newGame();
    expect(currentGame().augments).toEqual(newAugments());
    const stored = loadGame(slotFor(true));
    expect(stored.kind === 'loaded' && stored.game.augments).toEqual(newAugments());
    openWorks(currentGame());
    expect(text()).toContain('Choose one augment');
    expect(rows()).toHaveLength(2);
    expect(rows()[0]).toMatch(/^SawA blade.*Tier 3: Cuts 2 tiles wideTier 5: Cuts 3 tiles wideTier 6: Cuts 5 tiles wideFrom tier 3$/);
    expect(has('fit-saw')).toBe(false);
  });

  it('a driver chooses one for free at tier 3, and pays to switch', () => {
    build('cut', 1);
    const game = fresh();
    Object.assign(game, { cash: 1_000_000 });
    openWorks(game);
    button('buy-drill-2').click();
    expect(button('fit-saw').textContent).toBe('Choose');
    const { cash } = game;
    button('fit-saw').click();
    expect([game.cash, game.augments?.fitted]).toEqual([cash, { drill: 'saw' }]);
    expect(rows()[0]).toMatch(/Fitted$/);
    // The rows of the tiers say what it does now and what the next ones bring, so its own row does not.
    expect(rows()[0]).not.toContain('Tier 3');
    const tiers = [...document.querySelectorAll('#screen .tier:not(.augment) small')].map((small) => small.textContent ?? '');
    expect(tiers.map((tier) => /Saw: (.*)$/.exec(tier)?.[1] ?? null)).toEqual([null, null, 'Cuts 2 tiles wide', null, 'Cuts 3 tiles wide', 'Cuts 5 tiles wide']);

    expect(button('fit-cut').textContent).toMatch(/^\$\d/);
    button('fit-cut').click();
    expect(game.cash).toBeLessThan(cash);
    expect(game.augments?.fitted).toEqual({ drill: 'cut' });
    // It only has the levels that somebody has built.
    const [now, later] = rulesOf('cut').levels;
    expect(text()).toContain(`Short cut: ${now}`);
    expect(text()).not.toContain(`${now} (not built yet)`);
    expect(text()).toContain(`Short cut: ${later} (not built yet)`);
    // It is still there after the page was closed.
    reload();
    button('continue').click();
    expect(currentGame().augments?.fitted).toEqual({ drill: 'cut' });
  });

  it('cannot switch without the money', () => {
    const game = begin(withAugment(createGame(1), 'saw', 3));
    game.cash = 0;
    openWorks(game);
    expect(button('fit-cut').disabled).toBe(true);
  });

  it('every part has two, and the ones to come have no button', () => {
    build('magnet', 0);
    const game = fresh();
    for (const id of PART_IDS) game.upgrades[id] = 5;
    openWorks(game);
    for (const part of PART_IDS) {
      button(`tab-${part}`).click();
      const own = AUGMENT_IDS.filter((id) => PART_OF[id] === part);
      expect(rows().map((row) => own.find((id) => row.startsWith(rulesOf(id).name)))).toEqual(own);
      for (const id of own) expect(has(`fit-${id}`), id).toBe(rulesOf(id).built > 0);
      for (const [i, id] of own.entries()) if (rulesOf(id).built === 0) expect(rows()[i]).toMatch(/Not built yet$/);
    }
  });

  it('the Works names the one that the map lends, and the Controls page explains it', () => {
    const game = fresh(bossAt('vise'));
    openWorks(game);
    expect(rows()[1]).toContain('You have it on loan in the Narrows.');
    expect(rows()[0]).not.toContain('loan');
    game.upgrades.drill = 2;
    button('tab-drill').click();
    button('fit-cut').click();
    expect(rows()[1]).toMatch(/Fitted$/);
    expect(rows()[1]).not.toContain('loan');
    tap('Escape');
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    button('controls').click();
    expect(text()).toContain('Short cut.');
    expect(text()).not.toContain('Perfect pitch');
    expect(text()).not.toContain('Dead weight');
  });

  it('the first of the moves belongs to the rig, and not to what its driver has beaten: the tooth of Short cut', () => {
    const tooth = (): number | null | undefined => vi.mocked(drawRig).mock.lastCall?.[1].tooth;
    inGround('cut', 3);
    expect(tooth()).toBe(1);
    inGround('saw', 3, 4);
    expect(tooth()).toBeNull();
  });

  it('a finger lets the weight down with Dead weight only', () => {
    const rowsBroken = (id: AugmentId, bossesBeaten: number): number => {
      const game = inGround(id, 3, bossesBeaten);
      game.upgrades.hull = 3;
      for (let y = 45; y <= 60; y++) setCell(game.world, 10, y, CELL.empty);
      const point = (kind: string): void => {
        const { x, y, tile } = rigOnScreen();
        document.querySelector('#game')?.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: y + 3 * tile, pointerId: 11, pointerType: 'touch', isPrimary: true }));
      };
      // The camera glides to the rig, so the rig waits there until it has arrived.
      for (let i = 0; i < 90; i++) { placeRig(game, 10.5, 47.5); play(1 / 60); }
      play(0.3);
      point('pointerdown');
      playUntil(() => game.rig.grounded);
      point('pointerup');
      let rows = 0;
      while (getCell(game.world, 10, 61 + rows) === CELL.empty) rows += 1;
      return rows;
    };
    expect(rowsBroken('slam', 0)).toBeGreaterThan(0);
    expect(rowsBroken('living', 4)).toBe(0);
  });

  it('the gauge of a bay that is over its size warns nobody who has Bottomless', () => {
    const warns = (id: AugmentId): boolean | undefined => {
      const game = inGround(id, 3);
      game.cargo[0] = baySize(game) + 5;
      play(0.1);
      return document.querySelectorAll('.gauge')[2]?.classList.contains('alert');
    };
    expect(warns('magnet')).toBe(true);
    expect(warns('bottomless')).toBe(false);
  });

  it('saves the run as soon as an augment has done something', () => {
    const game = inGround('saw', 3);
    // Right after one of the saves that come every second.
    const stored = (): string => { const save = loadGame(slotFor(true)); return save.kind === 'loaded' ? String(save.game.cash) : save.kind; };
    const wait = (): void => { game.cash += 1; const { cash } = game; playUntil(() => stored() === String(cash), 3); };
    wait();
    game.cash += 1;
    play(1 / 60);
    expect(stored()).not.toBe(String(game.cash));
    game.events.push({ kind: 'augment', id: 'saw', cue: { tiles: [] } });
    play(1 / 60);
    expect(stored()).toBe(String(game.cash));
  });

  it('an augment draws behind the rig, on it, and over the darkness, and it can change the rig before anything of it is drawn', () => {
    const order: string[] = [];
    const dust: unknown[] = [];
    const own = { ...GHOST_LOOK };
    undo.push(() => {
      for (const name of ['world', 'pose', 'rig', 'overDark', 'frame'] as const) delete GHOST_LOOK[name];
      Object.assign(GHOST_LOOK, own);
    });
    const draws = (name: string) => (_: unknown, __: Game, level: number): void => { order.push(`${name} ${level}`); };
    Object.assign(GHOST_LOOK, { world: draws('world'), pose: draws('pose'), rig: draws('on top'), overDark: draws('over'), frame: (...args: readonly unknown[]) => { dust.push(args.slice(2)); } });
    inGround('ghost', 5);
    vi.mocked(drawRig).mockImplementation(() => { order.push('rig'); });
    order.splice(0);
    dust.splice(0);
    play(1 / 60);
    vi.mocked(drawRig).mockReset();
    expect(order).toEqual(['world 2', 'pose 2', 'rig', 'on top 2', 'over 2']);
    expect(dust).toEqual([[2, expect.closeTo(1 / 60, 3)]]);
  });

  it('what an augment says reaches its drawing and its sound', () => {
    const game = inGround('saw', 3);
    const shown = vi.spyOn(SAW_LOOK, 'cue');
    const heard = vi.spyOn(Sound.prototype, 'hiss');
    undo.push(() => { shown.mockRestore(); heard.mockRestore(); });
    play(1 / 60);
    expect([shown.mock.calls.length, heard.mock.calls.length]).toEqual([0, 0]);
    const cue = { tiles: [[11, 60]] } as const;
    game.events.push({ kind: 'augment', id: 'saw', cue });
    play(1 / 60);
    expect(shown.mock.calls.map((args) => args[2])).toEqual([cue]);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('the Works says which ones the driver has not opened, and says only once that one is not built', () => {
    build('magnet', 0);
    const game = fresh();
    for (const id of PART_IDS) game.upgrades[id] = 5;
    game.augments = newAugments(['saw']);
    openWorks(game);
    expect(rows()[1]).toMatch(/Not open yet$/);
    expect(has('fit-cut')).toBe(false);
    button('tab-bay').click();
    expect(rows()[0]?.match(/not built yet/gi)).toHaveLength(1);
  });

  it('the Saw cuts as wide as it should while the page runs', () => {
    const game = plainGame();
    putInCell(game, 10, 60);
    begin(withAugment(game, 'saw', 6));
    game.rig.fuel = maxFuel(game);
    down('ArrowDown');
    play(3);
    up('ArrowDown');
    expect(game.stats.tilesDug).toBeGreaterThanOrEqual(10);
    expect(game.stats.tilesDug % 5).toBe(0);
  });
});
