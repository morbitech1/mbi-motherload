// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { betterEchoes, echoesAt } from '../src/data/echoes';
import { ITEM_IDS, ITEMS } from '../src/data/items';
import { PERKS } from '../src/data/perks';
import { ORES } from '../src/data/ores';
import { radioFor } from '../src/data/radio';
import { Effects } from '../src/render/fx';
import { buildOutpost } from '../src/sim/outposts';
import { cashIn, loadProfile } from '../src/sim/profile';
import { hasSave, loadGame, saveGame } from '../src/sim/save';
import { createGame, damageRig, wreck, type Game } from '../src/sim/state';
import { formatCash } from '../src/util';
import { oldWin, putInCell } from './helpers';
import { begin, button, currentGame, menuTitle, newGame, play, reload, tap } from './page';

let game: Game;
const text = (selector: string): string => document.querySelector(selector)?.textContent ?? '';
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const click = (...keys: string[]): void => { for (const key of keys) button(key).click(); };

/** Loses the rig and waits for the menu. */
function lose(): void {
  wreck(game, 'fall');
  play(3);
  expect(menuTitle()).toBe('Rig lost');
}

/** Drives up to a building in town and goes in. */
function enter(id: BuildingId): void {
  const building = BUILDINGS.find((b) => b.id === id);
  if (!building) throw new Error(`no building ${id}`);
  game.rig.x = building.x + building.width / 2;
  play(0.2);
  tap('KeyE');
}

function standInNewOutpost(): void {
  putInCell(game, 10, 40);
  buildOutpost(game);
  play(0.2);
}

/** Every trip or visit that saves the run: what comes before it, and the step that saves. */
const SAVES: readonly [name: string, before: () => void, step: () => void][] = [
  ['entering a building', () => {}, () => enter('depot')],
  ['leaving a building', () => enter('depot'), () => tap('Escape')],
  ['traveling up', standInNewOutpost, () => tap('KeyE')],
  ['traveling down', () => { standInNewOutpost(); tap('KeyE'); play(0.2); }, () => tap('KeyE')],
  ['heading home after the ending of an old run', () => { begin(oldWin(game)); play(8); },
    () => { while (menuTitle() !== null) tap('Enter'); }],
];

/** Plays a run with some echoes, saves it, and opens the title. */
function quitWith(echoes: number): void {
  game.echoes = echoes;
  saveGame(localStorage, game);
  tap('Escape');
  click('title');
}

beforeEach(() => {
  localStorage.clear();
  game = begin(createGame(1));
  saveGame(localStorage, game);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('losing the rig', () => {
  it('ends the run at once, before any menu opens', () => {
    game.echoes = 9;
    damageRig(game, 1_000, 'fall'); // The hit itself would save the run.
    play(1 / 60);
    expect(menuTitle()).toBeNull();
    expect(hasSave(localStorage)).toBe(false);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 9, runsEnded: 1 });
    // Closing the page during the explosion changes nothing.
    reload();
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(false);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 9, runsEnded: 1 });
  });

  it('says why, sums up the run, and leads to the permanent upgrades', () => {
    game.echoes = 9;
    game.deepestRow = 250;
    game.playTime = 3_600 + 120;
    lose();
    expect(text('.menu-body')).toContain('You hit the ground too fast');
    expect(text('.menu-body')).toMatch(/cash, the equipment, and the cargo are gone.*echoes stay/i);
    expect(text('.stats')).toBe('Deepest point1,250 mTime played1 h 2 minEchoes kept9');
    expect(text('#screen')).not.toMatch(/save|load/i);
    expect(document.activeElement).toBe(button('perks'));
    click('perks');
    expect(menuTitle()).toBe('Permanent upgrades');
    expect(text('.menu-body')).toContain('9 echoes');
  });

  it('gives the time of a short run in seconds', () => {
    game.playTime = 41.7;
    lose();
    expect(text('.stats')).toContain('Time played41 s');
  });

  it('leads to the permanent upgrades with echoes from an earlier run', () => {
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 3, perks: {}, runsEnded: 1, endedSeeds: [] }));
    lose();
    expect(text('.stats')).toContain('Echoes kept0');
    expect(has('perks')).toBe(true);
  });

  it('leads straight to a new run when there is nothing to spend', () => {
    lose();
    expect(has('perks')).toBe(false);
    expect(document.activeElement).toBe(button('new'));
    newGame();
    expect(menuTitle()).toBeNull();
    expect(currentGame().seed).not.toBe(game.seed);
  });

  it('counts the echoes once, however long you look at the menu', () => {
    game.echoes = 9;
    lose();
    play(5);
    reload();
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 9, runsEnded: 1 });
  });

  it('erases nothing when the browser cannot store the echoes, and lets you try again', () => {
    game.echoes = 9;
    const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    wreck(game, 'fall');
    play(3);
    expect(menuTitle()).toBe('Echoes not stored');
    click('retry');
    expect(menuTitle()).toBe('Echoes not stored');
    expect(hasSave(localStorage)).toBe(true);
    blocked.mockRestore();
    click('retry');
    expect(menuTitle()).toBe('Rig lost');
    expect(hasSave(localStorage)).toBe(false);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 9, runsEnded: 1 });
  });
});

describe('a run that has ended', () => {
  /** Another tab ends this run, and a third one that is still open saves it again. */
  function endElsewhere(): void {
    game.echoes = 7;
    cashIn(localStorage, game);
    saveGame(localStorage, game);
  }

  /** Another tab ends this run and starts a newer one. */
  function replaceElsewhere(): void {
    endElsewhere();
    const newer = createGame(2);
    newer.cash = 5_555;
    saveGame(localStorage, newer);
  }

  const newerRunIsSaved = (): void => {
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 2, cash: 5_555 } });
  };

  it('is not on the title, even if its save is back', () => {
    tap('Escape');
    endElsewhere();
    click('title');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(false);
    expect(hasSave(localStorage)).toBe(false);
  });

  const saysItEnded = (): void => {
    expect(menuTitle()).toBe('This run has ended');
    expect(text('.menu-body')).toContain('its echoes are stored');
    expect(text('#screen')).not.toMatch(/Loses|Keep|Scuttle|End the run/);
    click('title');
    expect(menuTitle()).toBe('Gravelheart');
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 7, runsEnded: 1 });
  };

  it('says so when you lose the rig in a tab where it still runs', () => {
    endElsewhere();
    wreck(game, 'fall');
    play(3);
    saysItEnded();
  });

  it('says so when you pause in a tab where it still runs', () => {
    endElsewhere();
    tap('Escape');
    saysItEnded();
  });

  it('says so when you enter a building in a tab where it still runs', () => {
    // The first echo sends a radio message, which would save and find out before the rig gets there.
    game.radioLog.push('echo');
    endElsewhere();
    enter('depot');
    saysItEnded();
  });

  it('says so while you drive on in a tab where it still runs', () => {
    endElsewhere();
    play(1.1);
    saysItEnded();
  });

  it('leads to the title when you press Esc, where the newer run waits', () => {
    replaceElsewhere();
    tap('Escape');
    expect(menuTitle()).toBe('This run has ended');
    tap('Escape');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(true);
    newerRunIsSaved();
  });

  it('adds nothing when it ends elsewhere while you look at the question about scuttling', () => {
    tap('Escape');
    click('scuttle');
    endElsewhere();
    click('scuttle');
    play(3);
    saysItEnded();
  });

  it.each(SAVES)('never replaces the save of a newer run, by %s', (_, before, step) => {
    before();
    replaceElsewhere();
    step();
    newerRunIsSaved();
  });

  it('does not open from a title that was already on the screen', () => {
    quitWith(7);
    endElsewhere();
    click('continue');
    expect(menuTitle()).toBe('This run has ended');
    expect(text('.menu-body')).toContain('It ended in another tab');
    expect(hasSave(localStorage)).toBe(false);
    tap('Enter');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(false);
  });

  it('does not show its ending in the next game', () => {
    begin(oldWin(game));
    play(1);
    begin(createGame(2));
    play(8);
    expect(menuTitle()).toBeNull();
  });
});

describe('the run after one that has ended', () => {
  it('finds the key of every item in the shop', () => {
    game = begin(createGame(2, undefined, 1));
    enter('supply');
    for (const [i, id] of ITEM_IDS.entries()) {
      expect(button(`item-${id}`).parentElement?.textContent).toContain(`${ITEMS[id].name}${ITEMS[id].blurb}0 held, key ${i + 1}`);
    }
  });

  it.each([0, 1, 2])('lists its own radio messages in the bunkhouse, with boss %i', (bossNumber) => {
    game = begin(createGame(2, undefined, bossNumber));
    game.radioLog.push('start', 'd80');
    enter('bunk');
    const messages = radioFor(bossNumber).filter(({ id }) => id === 'start' || id === 'd80');
    expect([...document.querySelectorAll('.log p')].map((line) => line.textContent)).toEqual(messages.map((m) => `${m.from} ${m.text}`));
  });

  beforeEach(() => {
    game.echoes = 1;
    lose();
    click('perks');
    newGame('start');
    game = currentGame();
  });

  it('is saved as soon as it starts', () => {
    expect(game.seed).not.toBe(1);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: game.seed } });
  });

  it.each(SAVES)('is saved by %s', (_, before, step) => {
    before();
    game.cash = 777;
    step();
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: game.seed, cash: 777 } });
  });

  it('hears in the bunkhouse whether the browser stored the save', () => {
    enter('bunk');
    expect(text('.menu-body')).toContain('Game saved');
    tap('Escape');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full'); });
    enter('bunk');
    expect(text('.menu-body')).toContain('The browser refused to store the save');
  });

  it('shows the usual menus when you enter a building, pause, or lose the rig', () => {
    enter('depot');
    expect(menuTitle()).toBe('Fuel depot');
    tap('Escape', 2);
    expect(menuTitle()).toBe('Paused');
    tap('Escape');
    lose();
  });
});

describe('scuttling the rig', () => {
  it('asks first, then ends the run at once', () => {
    game.echoes = 3;
    tap('Escape');
    expect(button('scuttle').textContent).toContain('Ends the run, keeps 3 echoes');
    click('scuttle');
    expect(menuTitle()).toBe('Scuttle the rig?');
    expect(text('.menu-body')).toMatch(/ends the run for good.*You keep 3 echoes/);
    tap('Enter');
    expect(menuTitle()).toBeNull();
    expect(game.rig.hull).toBeGreaterThan(0);
    tap('Escape');
    click('scuttle', 'scuttle');
    // No frame has run since the click.
    expect(hasSave(localStorage)).toBe(false);
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 3, runsEnded: 1 });
    play(3);
    expect(menuTitle()).toBe('Rig lost');
  });

  it('leaves the rig whole when you press Esc at the question', () => {
    tap('Escape');
    click('scuttle');
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    tap('Escape');
    play(3);
    expect(menuTitle()).toBeNull();
    expect(game.status.kind).toBe('active');
  });

  it('says so when there is nothing to keep', () => {
    tap('Escape');
    click('scuttle');
    expect(text('.menu-body')).toContain('You keep no echoes');
  });
});

describe('permanent upgrades', () => {
  it('count in the next run, and not before', () => {
    const [first] = PERKS.price.levels;
    game.echoes = 15;
    lose();
    click('perks', 'perk-price');
    expect(loadProfile(localStorage)).toMatchObject({ echoes: 15 - (first?.price ?? 0), perks: { price: 1 } });
    expect(game.perks.price).toBe(0);
    expect(button('perk-price').disabled).toBe(true);
    newGame('start');
    expect(menuTitle()).toBeNull();
    expect(currentGame().perks.price).toBe(1);
    expect(currentGame().echoes).toBe(0);
  });

  it('ask before a new run overwrites a save', () => {
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 0, perks: {}, runsEnded: 1, endedSeeds: [] }));
    quitWith(5);
    click('perks');
    newGame('start');
    expect(menuTitle()).toBe('Replace your save?');
    click('keep');
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: game.seed, echoes: 5 } });
  });

  it('show the level you own, what it does, and what comes next', () => {
    const perks = { jobs: 2, fuel: PERKS.fuel.levels.length };
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 0, perks, runsEnded: 1, endedSeeds: [] }));
    localStorage.removeItem('gravelheart.save');
    tap('Escape');
    click('title', 'perks');
    const row = (name: string): string => [...document.querySelectorAll('.tier')].find((r) => r.textContent?.includes(name))?.textContent ?? '';
    expect(row('Good references')).toBe('Good referencesNow: Jobs pay 40% more. Next: Jobs pay 60% more.2 of 8100 echoes');
    expect(row('Practiced hands')).toBe('Practiced handsNext: Dig 10% faster.0 of 812 echoes');
    expect(row('Light touch')).toBe('Light touchNow: Burn 45% less fuel.8 of 8Complete');
  });

  it('stay on the title when every echo is spent', () => {
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 0, perks: {}, runsEnded: 1, endedSeeds: [] }));
    tap('Escape');
    click('title');
    expect(has('perks')).toBe(true);
  });

  it('show in the prices of the cargo bay', () => {
    game = begin(createGame(1, { ...game.perks, price: 5 }));
    game.cargo[3] = 2;
    tap('KeyC');
    const price = Math.round((ORES[3]?.value ?? 0) * 1.4);
    expect(text('.cargo-row')).toContain(`2 x ${formatCash(price)}`);
    expect(text('.cargo-row .price')).toBe(formatCash(price * 2));
  });

  it('are on the title only after a run has ended', () => {
    quitWith(5);
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('perks')).toBe(false);
    click('continue');
    game = currentGame();
    lose();
    click('title');
    expect(menuTitle()).toBe('Gravelheart');
    expect(has('continue')).toBe(false);
    expect(has('perks')).toBe(true);
  });
});

describe('echoes on the screen', () => {
  it.each([
    [120, 0, '1 echo'],
    [160, 1, '1 echo, 3 with Twin-cone bore'],
    [300, 3, '3 echoes, 18 with Resonance bore'],
    [450, 3, '3 echoes, 18 with Resonance bore'],
    [450, 4, '18 echoes, 60 with Heartbreaker'],
    [450, 5, '60 echoes'],
  ])('name the next drill that gets more (row %i, drill tier %i)', (row, drill, label) => {
    const drawn: string[] = [];
    const canvas = document.createElement('canvas').getContext('2d');
    if (!canvas) throw new Error('no canvas');
    const ctx = new Proxy(canvas, { get: (real, key) => (key === 'fillText' ? (shown: string) => drawn.push(shown) : Reflect.get(real, key)) });
    const fx = new Effects();
    fx.onEvent({ kind: 'echo', amount: echoesAt(row, drill), better: betterEchoes(row, drill), x: 20, y: row });
    fx.drawLabels(ctx, 1);
    expect(drawn).toEqual([label]);
  });

  it('are counted in the bunkhouse', () => {
    game.echoes = 1_234;
    enter('bunk');
    expect(menuTitle()).toBe('Bunkhouse');
    expect(text('.stats')).toContain('Echoes in this run1,234');
  });

  it('show next to the cash once you have some', () => {
    play(0.1);
    expect(document.querySelector<HTMLElement>('.echoes')?.hidden).toBe(true);
    game.echoes = 1;
    play(0.1);
    expect(document.querySelector<HTMLElement>('.echoes')?.hidden).toBe(false);
    expect(text('.echoes')).toBe('1 echo');
  });

  it('come with a warning before a new game overwrites them', () => {
    quitWith(5);
    newGame();
    expect(text('.menu-body')).toContain('You also lose its 5 echoes');
    click('keep');
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { echoes: 5 } });
  });
});
