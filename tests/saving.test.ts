// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { PART_IDS } from '../src/data/parts';
import { tremor } from '../src/sim/game';
import { loadProfile } from '../src/sim/profile';
import { hasSave, loadGame, saveGame, serialize, takeSave } from '../src/sim/save';
import { createGame, damageRig, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { layFoundations, setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { oldWin, plainGame, putInCell } from './helpers';
import { begin, button, currentGame, down, menuTitle, play, reload, tap, up } from './page';

const FRAME = 1 / 60;
let game: Game;
const text = (selector: string): string => document.querySelector(selector)?.textContent ?? '';
const toasts = (): string => document.querySelector('#toast:not([hidden])')?.textContent ?? '';

function saved(): Game {
  const result = loadGame(localStorage);
  if (result.kind !== 'loaded') throw new Error(`save is ${result.kind}`);
  return result.game;
}

/** Everything a save holds. The rig finds out anew at every step whether it flies or drives. */
function contents(g: Game): Record<string, unknown> {
  const data = JSON.parse(serialize(g));
  Object.assign(data.rig, { thrusting: null, driving: null });
  return data;
}

const refuse = (): { mockRestore(): void } =>
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });

function enter(id: BuildingId): void {
  const building = BUILDINGS.find((b) => b.id === id);
  if (!building) throw new Error(`no building ${id}`);
  Object.assign(game.rig, { x: building.x + building.width / 2, y: -RIG.halfHeight, vx: 0, vy: 0, grounded: true });
  play(FRAME);
  tap('KeyE');
}

beforeEach(() => {
  localStorage.clear();
  game = plainGame();
  layFoundations(game.world); // Every load lays them, so without this a loaded world would differ.
  game.radioLog.push('d20', 'd45', 'd60');
  putInCell(game, 10, 50);
  game.deepestRow = 51;
  for (const id of PART_IDS) game.gear[id].step = 1; // They wait for a better part, so they say nothing. A message saves.
  begin(game);
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const code of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight']) up(code);
});

describe('the run is saved right after', () => {
  /** Each step takes less than the second after which the game saves anyway. */
  const STEPS: readonly [name: string, act: () => void, happened: (g: Game) => boolean][] = [
    ['a dug tile', () => { game.upgrades.drill = 5; down('ArrowDown'); }, (g) => g.stats.tilesDug > 0],
    ['an item', () => { game.items.foam = 1; game.rig.hull = 5; tap('Digit2'); }, (g) => g.rig.hull > 5],
    ['a hit', () => damageRig(game, 3, 'gas'), (g) => g.rig.hull < 20],
    ['a blast', () => { game.items.cap = 1; tap('Digit3'); }, (g) => g.world.cells[51 * WORLD.width + 11] === CELL.empty],
    ['a tremor', () => {
      game.radioLog.push('tremor'); // Only the first one comes with a message, which would save too.
      for (let x = 0; x < WORLD.width; x++) setCell(game.world, x, 20, CELL.empty);
      tremor(game);
    }, (g) => g.world.cells.subarray(20 * WORLD.width, 21 * WORLD.width).includes(CELL.soil)],
    ['a marker of a survey', () => {
      game.jobs.splice(0, 3, { kind: 'survey', markers: [{ x: 10, row: 50, reached: false }, { x: 1, row: 9, reached: false }], pay: 1, accepted: true });
    }, (g) => g.jobs.some((job) => job.kind === 'survey' && job.markers.some((m) => m.reached))],
    ['a bonus over the radio', () => { game.radioLog.splice(0); game.cash = 0; }, (g) => g.cash >= 250],
  ];

  it.each(STEPS)('%s', (_, act, happened) => {
    act();
    let frames = 0;
    while (!happened(game)) {
      expect(frames++, 'the step takes too long to tell it from the save of every second').toBeLessThan(55);
      play(FRAME);
    }
    if (!hasSave(localStorage)) play(FRAME); // Whatever happens between two frames is saved in the next one.
    expect(happened(saved())).toBe(true);
    expect(contents(saved())).toEqual(contents(game));
  });

  it('every trade in a shop, and before you close it', () => {
    game.cash = 1_000;
    enter('supply');
    button('item-foam').click();
    expect(saved()).toMatchObject({ cash: game.cash, items: { foam: 1 } });
  });

  it('a new lamp', () => {
    game.cash = 1_000_000;
    enter('works');
    for (const tier of [1, 2]) {
      button('buy-lamp').click();
      expect(game.upgrades.lamp).toBe(tier);
      expect(saved().upgrades.lamp).toBe(tier);
      expect(saved().seen).toEqual(game.seen);
    }
  });

  it('taking a job, and reading what the board offers', () => {
    game.jobs.splice(0);
    enter('jobs');
    expect(saved().jobs).toHaveLength(3);
    button('job-survey').click();
    expect(saved().jobs.find((job) => job.kind === 'survey')?.accepted).toBe(true);
  });

  it('dropping ore from the cargo bay', () => {
    game.cargo[0] = 2;
    tap('KeyC');
    button('drop0').click();
    expect(saved().cargo[0]).toBe(1);
  });
});

describe('the run is also saved', () => {
  it('about once a second while the rig only moves', () => {
    down('ArrowUp');
    play(1.1);
    for (let i = 0; i < 150; i++) {
      play(FRAME);
      expect(game.playTime - saved().playTime).toBeLessThan(1.05);
    }
  });

  it.each(['pagehide', 'visibilitychange', 'blur'])('when the page goes away or loses the focus (%s)', (event) => {
    play(0.3);
    expect(hasSave(localStorage)).toBe(false);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(event !== 'blur');
    (event === 'visibilitychange' ? document : window).dispatchEvent(new Event(event));
    expect(contents(saved())).toEqual(contents(game));
    expect(menuTitle()).toBe('Paused');
  });

  it('with one pause menu when the browser reports all of that at once', () => {
    const leave = (): void => {
      window.dispatchEvent(new Event('blur'));
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
    };
    leave();
    tap('Escape');
    expect(menuTitle()).toBeNull();
    // A page inside the pause menu stays open too.
    tap('Escape');
    button('controls').click();
    leave();
    expect(menuTitle()).toBe('Controls');
  });

  it('when the page goes away while a menu is open', () => {
    tap('KeyC');
    game.cash = 5;
    window.dispatchEvent(new Event('pagehide'));
    expect(saved().cash).toBe(5);
    expect(menuTitle()).toBe('Cargo bay');
  });

  it.each(['pagehide', 'blur'])('but not when the page goes away on the title (%s)', (event) => {
    dropToTitle();
    localStorage.removeItem('gravelheart.save');
    window.dispatchEvent(new Event(event));
    expect(hasSave(localStorage)).toBe(false);
    expect(menuTitle()).toBe('Gravelheart');
  });
});

describe('the game does not pause', () => {
  it('when a button over the game or in a menu gets or loses the focus', () => {
    document.body.classList.add('touch'); // The buttons over the game only show on a touchscreen.
    for (const title of ['Cargo bay', 'Pause']) {
      const tool = document.querySelector<HTMLElement>(`#hud button[title="${title}"]`);
      tool?.focus();
      expect(document.activeElement).toBe(tool);
      tool?.blur();
      expect(menuTitle()).toBeNull();
    }
    document.body.classList.remove('touch');
    enter('depot');
    tap('Escape');
    play(0.1);
    expect(menuTitle()).toBeNull();
  });

  it('on a page that never had the focus', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    play(3);
    expect(menuTitle()).toBeNull();
  });

  it('while the rig breaks apart', () => {
    damageRig(game, 1_000, 'gas');
    play(0.5);
    window.dispatchEvent(new Event('blur'));
    expect(menuTitle()).toBeNull();
    play(2);
    expect(menuTitle()).toBe('Rig lost');
  });
});

function dropToTitle(): void {
  tap('Escape');
  button('title').click();
  expect(menuTitle()).toBe('Gravelheart');
}

describe('the pause menu', () => {
  it('offers to save and quit right below the first button, where a phone held sideways shows it', () => {
    tap('Escape');
    const keys = [...document.querySelectorAll<HTMLElement>('#screen .menu-body button')].map((b) => b.dataset['key']);
    expect(keys.slice(0, 2)).toEqual(['resume', 'title']);
    expect(keys.at(-1)).toBe('scuttle');
  });

  it('saves, says so, and lets you go on later from the middle of a trip', () => {
    Object.assign(game.rig, { y: 50.5, vy: 6, grounded: false });
    for (let y = 50; y < 60; y++) setCell(game.world, 10, y, CELL.empty);
    play(0.1);
    tap('Escape');
    const before = contents(game);
    expect(contents(saved())).toEqual(before);
    expect(text('.menu-body')).toContain('Saved just now. You can close the page');
    expect(button('title').textContent).toBe('Save and quitYour run waits for you');
    button('title').click();
    button('continue').click();
    // The rig hangs in the air until the player is ready.
    expect(menuTitle()).toBe('Paused');
    game = currentGame();
    expect(contents(game)).toEqual(before);
    play(1);
    expect(contents(game)).toEqual(before);
    tap('Enter');
    expect(menuTitle()).toBeNull();
    play(0.1);
    expect(game.rig.vy).toBeGreaterThan(6);
  });

  it('says so when the browser refuses to store the run', () => {
    refuse();
    tap('Escape');
    expect(text('.menu-body')).toContain('Not saved');
    expect(text('.menu-body')).not.toMatch(/Saved just now|waits for you|Save and quit/);
    expect(button('title').textContent).toBe('Quit without saving');
  });

  it('does not come up when you go on in town', () => {
    enter('depot');
    reload();
    button('continue').click();
    expect(menuTitle()).toBeNull();
    expect(currentGame().rig.x).toBeCloseTo(6.5);
  });

  const MOVING: readonly [name: string, act: () => void][] = [
    ['just above the ground', () => { Object.assign(game.rig, { y: -RIG.halfHeight - 0.05, vy: 3, grounded: false }); }],
    ['at the start of a dig', () => { Object.assign(game.rig, { x: 17.5, y: -RIG.halfHeight }); down('ArrowDown'); play(0.03); up('ArrowDown'); }],
  ];

  it.each(MOVING)('comes up when you go on %s', (_, act) => {
    act();
    expect(game.rig.y).toBeLessThan(-0.3);
    saveGame(localStorage, game);
    reload('kill');
    button('continue').click();
    expect(menuTitle()).toBe('Paused');
  });
});

describe('a browser that refuses to store the run', () => {
  it('is reported once, not at every step', () => {
    play(1.1);
    expect(toasts()).toBe('');
    const blocked = refuse();
    play(1.1);
    expect(toasts()).toContain('Not saved');
    play(3);
    expect(toasts()).toBe('');
    // Once it works again, the next refusal is news.
    blocked.mockRestore();
    play(1.1);
    refuse();
    play(1.1);
    expect(toasts()).toContain('Not saved');
  });
});

describe('the ending of a run from when a win did not end it', () => {
  it('is no flight home for the jobs of the engine and the tank', () => {
    for (const id of PART_IDS) Object.assign(game.upgrades, { [id]: 5 });
    for (const id of ['engine', 'tank'] as const) game.gear[id].step = 5;
    game.rig.fuel = 100;
    game.cargo[0] = 70;
    for (const row of [385, 430]) { putInCell(game, 10, row); play(0.1); }
    expect(game.gear.engine.count).toBe(70);
    expect(game.gear.tank.count).toBeGreaterThanOrEqual(420);
    begin(oldWin(game));
    play(8);
    while (menuTitle() !== null) tap('Enter');
    play(1);
    expect(game.rig.y).toBeLessThan(0);
    expect(game.trip.away).toBe(false);
    for (const id of ['engine', 'tank'] as const) expect(game.gear[id]).toMatchObject({ step: 5, ready: false });
  });

  it('still comes when the page closed right after the Keeper fell', () => {
    Object.assign(game.rig, { x: 14, y: WORLD.soilRows + 5 });
    play(0.1);
    oldWin(game);
    play(0.1);
    reload();
    button('continue').click();
    tap('Escape');
    play(6.5);
    expect(menuTitle()).toBe('Under the crystal');
    while (menuTitle() !== null) tap('Enter');
    game = currentGame();
    expect(game.rig.y).toBeLessThan(0);
    // It comes once. Going back to the empty chamber later is no way to get home for free.
    expect(saved().endingDue).toBe(false);
  });
});

describe('a run from when the game saved only in town', () => {
  function putOldSave(): void {
    const data = JSON.parse(serialize(game));
    data.rig = { x: 17.5, fuel: 5, hull: 12 };
    localStorage.setItem('gravelheart.save', JSON.stringify(data));
  }

  it('says so once, before the rig moves', () => {
    putOldSave();
    reload('kill');
    button('continue').click();
    expect(menuTitle()).toBe('New rule');
    expect(text('.menu-body')).toMatch(/saves at every step.*lose the rig, you are back in town/);
    const { playTime } = currentGame();
    play(2);
    expect(currentGame().playTime).toBe(playTime);
    tap('Enter');
    expect(menuTitle()).toBeNull();
    play(1.1);
    reload('kill');
    button('continue').click();
    expect(menuTitle()).toBeNull();
  });

  it('is the only one that says so', () => {
    Object.assign(game.rig, { x: 17.5, y: -RIG.halfHeight, grounded: true });
    saveGame(localStorage, game);
    reload('kill');
    button('continue').click();
    expect(menuTitle()).toBeNull();
  });
});

describe('a lost rig', () => {
  it('is never saved', () => {
    saveGame(localStorage, game);
    game.cash = 9_999;
    game.status = { kind: 'wrecked', cause: 'gas' };
    expect(saveGame(localStorage, game)).toBe(false);
    expect(saved().cash).not.toBe(9_999);
  });

  it('goes back to town when a save of it turns up anyway', () => {
    game.echoes = 4;
    game.rig.hull = 0;
    localStorage.setItem('gravelheart.save', serialize(game));
    expect(saved().status.kind).toBe('wrecked');
    reload('kill');
    button('continue').click();
    play(3);
    expect(menuTitle()).toBe('Rig lost');
    button('continue').click();
    play(1.1);
    expect(menuTitle()).toBeNull();
    expect(saved()).toMatchObject({ echoes: 4, rig: { x: WORLD.spawnX, hull: 1 }, status: { kind: 'active' } });
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 0, runsEnded: 0 });
  });
});

describe('two tabs', () => {
  /** Another tab opens the run, plays on for a while, and saves. */
  function playElsewhere(): void {
    const other = saved();
    other.cash = 4_444;
    takeSave(localStorage, 'another tab');
    saveGame(localStorage, other);
  }

  const WAYS: readonly [name: string, act: () => void][] = [
    ['playing on', () => play(1.1)],
    ['pausing', () => tap('Escape')],
    ['entering a building', () => enter('depot')],
  ];

  it.each(WAYS)('never let you go back to before a trip in the other tab, by %s', (_, act) => {
    tap('Escape');
    tap('Escape');
    playElsewhere();
    act();
    expect(menuTitle()).toBe('Open in another tab');
    expect(saved().cash).toBe(4_444);
    // From the title it goes on from where the other tab is.
    button('title').click();
    button('continue').click();
    expect(currentGame().cash).toBe(4_444);
    expect(menuTitle()).toBe('Paused');
  });

  it('do not end the run of the other one', () => {
    tap('Escape');
    tap('Escape');
    playElsewhere();
    game.echoes = 5;
    game.radioLog.push('echo');
    damageRig(game, 1_000, 'gas');
    play(3);
    expect(menuTitle()).toBe('Open in another tab');
    expect(saved().cash).toBe(4_444);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 0, runsEnded: 0 });
  });
});

describe('random play with random reloads', () => {
  const KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'ArrowDown'];

  it.each([1, 2, 3, 4])('goes on where it was, and a lost trip never comes back (%i)', (seed) => {
    const dice = makeRng(seed);
    game = createGame(seed);
    putInCell(game, 20, 300);
    game.deepestRow = 301;
    game.upgrades.drill = 4;
    game.tremorIn = 8;
    game.items.breach = 5;
    game.rig.fuel = 6;
    game.echoes = 3;
    begin(game);
    const start = game.world.cells.slice();
    play(1.1);
    for (let turn = 0; turn < 200; turn++) {
      const key = KEYS[Math.floor(dice() * KEYS.length)] ?? 'ArrowDown';
      down(key);
      if (dice() < 0.1) tap('Digit4');
      play(dice() * 0.8);
      up(key);
      if (game.status.kind === 'wrecked') break;
      if (dice() < 0.5) continue;
      const before = contents(game);
      const { playTime } = game;
      const [ground, seen] = [game.world.cells.slice(), game.seen.slice()];
      const how = dice() < 0.5 ? 'close' : 'kill';
      reload(how);
      button('continue').click();
      game = currentGame();
      expect(game.world.cells).toEqual(ground);
      if (how === 'close') {
        expect(contents(game)).toEqual(before);
        expect(game.seen).toEqual(seen);
      } else {
        // At most the last second is gone, and only if nothing but driving happened in it.
        expect(playTime - game.playTime).toBeLessThan(1.05);
        expect(contents(game)).toMatchObject({ stats: before['stats'], world: before['world'], items: before['items'], cash: before['cash'] });
      }
      if (menuTitle() === 'Paused') tap('Escape');
    }
    expect(game.status.kind, 'the run was long enough to lose the rig').toBe('wrecked');
    const { playTime } = game;
    for (let i = 0; i < 3; i++) {
      reload(dice() < 0.5 ? 'close' : 'kill');
      button('continue').click();
      const back = currentGame();
      expect(menuTitle()).toBeNull();
      expect(back).toMatchObject({ echoes: 3, items: { breach: 5 }, stats: { tilesDug: 0 }, deepestRow: 301, rig: { x: WORLD.spawnX, action: { kind: 'free' } }, status: { kind: 'active' } });
      layFoundations(Object.assign(createGame(seed).world, { cells: start })); // Every load lays them.
      expect(back.world.cells).toEqual(start);
      expect(back.playTime).toBeGreaterThanOrEqual(playTime);
      expect(loadProfile(localStorage)).toMatchObject({ echoes: 0, runsEnded: 0 });
    }
  });
});
