// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { RIG } from '../src/config';
import { BOSS_KINDS } from '../src/data/bosses';
import { BUILDINGS, type BuildingId } from '../src/data/buildings';
import { PART_IDS, PARTS } from '../src/data/parts';
import { SHIELD_NEWS } from '../src/data/radio';
import { CEILING } from '../src/sim/arena';
import { noteMeeting } from '../src/sim/met';
import { placeRig } from '../src/sim/rig';
import { createGame, maxFuel, maxHull, wreck, type Game, type WreckCause } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { oldWin, plainGame } from './helpers';
import { begin, button, currentGame, menuTitle, newGame, openPart, partRow, play, reload, tap } from './page';

let game: Game;
const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';

function visit(id: BuildingId, title: string): void {
  const { x, width } = BUILDINGS.find((building) => building.id === id)!;
  Object.assign(game.rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
  expect(menuTitle()).toBe(title);
}
const openWorks = (): void => visit('works', 'The Works');

beforeEach(() => {
  localStorage.clear();
  game = begin(createGame(1));
});

describe('the shield in the Works', () => {
  /** What the row of the shield says at each of its tiers, for a rig with this hull. */
  const rows = (hull: number, bossNumber = 0): readonly string[] => PARTS.cooling.tiers.map((_, cooling) => {
    game = begin(createGame(1, undefined, bossNumber));
    Object.assign(game.upgrades, { hull, cooling });
    openWorks();
    return partRow('cooling').querySelector('.part-effect')?.textContent ?? '';
  });

  it('says what its tier blocks and what the next one will, and that it decides how hard the boss is', () => {
    openWorks();
    openPart('cooling');
    expect(partRow('cooling').querySelector('.part-tier')?.textContent).toBe('Tier 1');
    expect(text()).toMatch(/Blocks damage from magma, gas, and the boss at the bottom, but not from falls\. It decides how hard the boss is\./);
    const shares = ['0', '14', '30', '48', '66', '82', '90'];
    expect(rows(3).map((row) => /^Now: blocks (\d+)%\. /.exec(row)?.[1])).toEqual(shares);
    expect(rows(3).map((row) => / Next: [A-Z][a-z ]+, blocks (\d+)%\. /.exec(row)?.[1])).toEqual([...shares.slice(1), undefined]);
  });

  it('says what a hard hit costs now, next to the hull that has to take it, and with the next tier', () => {
    const tiers = [[0, 88], [14, 76], [30, 62], [48, 46], [66, 30], [82, 16], [90, 9]] as const;
    expect(rows(3)).toEqual(tiers.map(([share, hit], i) => {
      const next = tiers[i + 1];
      return `Now: blocks ${share}%. A hard hit of a boss costs ${hit} of your 105 hull.${next ? ` Next: ${PARTS.cooling.tiers[i + 1]?.name}, blocks ${next[0]}%. Then it costs ${next[1]}.` : ''}`;
    }));
    // The bells of the Choir hit harder.
    expect(rows(3, 1)[0]).toContain('Now: blocks 0%. A hard hit of a boss costs 94 of your 105 hull.');
    // That hit ends the run.
    const thin = rows(0);
    expect(thin[3]).toContain('Now: blocks 48%. A hard hit of a boss costs 46 hull, and you have 20.');
    expect(thin[4]).toContain('Now: blocks 66%. A hard hit of a boss costs 30 hull, and you have 20.');
    expect(thin[5]).toContain('Now: blocks 82%. A hard hit of a boss costs 16 of your 20 hull.');
    // No other part says anything about it.
    for (const id of PART_IDS.filter((part) => part !== 'cooling')) {
      openPart(id);
      expect(partRow(id).textContent, id).not.toContain('hard hit');
    }
  });

  it('sells a seventh tier, which no other part has', () => {
    game.cash = 6_000_000;
    for (const id of PART_IDS) game.upgrades[id] = 5;
    openWorks();
    const forSale = (): readonly (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('#screen .part button[data-key^="buy-"]')].map((own) => own.dataset['key']);
    expect(forSale()).toEqual(['buy-cooling']);
    expect(button('buy-cooling').textContent).toBe('$6,000,000');
    button('buy-cooling').click();
    expect([game.upgrades.cooling, game.cash]).toEqual([6, 0]);
    expect(forSale()).toEqual([]);
    expect(partRow('cooling').querySelector('.part-tier')?.textContent).toBe('Tier 7');
    expect(partRow('cooling').querySelector('.part-name')?.textContent).toBe(`Shield ${PARTS.cooling.tiers[6]?.name}`);
  });
});

describe('the menu after a lost rig', () => {
  const lose = (cause: WreckCause, cooling = 0): string => {
    localStorage.clear();
    game = begin(createGame(1));
    game.upgrades.cooling = cooling;
    play(0.1);
    wreck(game, cause);
    play(2.5);
    expect(menuTitle()).toBe(cause === 'scuttle' ? 'Run over' : 'Rig lost');
    return text();
  };

  it('says how much the shield blocked when a boss broke the rig, and that there is a better one', () => {
    for (const cause of ['keeper', 'choir', 'listener', 'hum', 'vise', 'tooth', 'hinge'] as const) expect(lose(cause), cause).toContain(' Your shield blocked 0% of each hit, and the best one blocks 90%.You are back in town');
    expect(lose('keeper', 3)).toContain('Your shield blocked 48% of each hit, and the best one blocks 90%.');
    expect(lose('keeper', 6)).toContain('Your shield blocked 90% of each hit.You are back in town');
  });

  it('names the shield after magma unless it is the best one, and says nothing about it where it does not help', () => {
    for (const cooling of [0, 4, 5]) expect(lose('magma', cooling)).toContain('The magma ate through the hull. A better shield cuts the damage.You are back in town');
    expect(lose('magma', 6)).toContain('The magma ate through the hull.You are back in town');
    for (const cause of ['fuel', 'fall', 'gas', 'scuttle'] as const) expect(lose(cause), cause).not.toMatch(/shield/i);
  });

  it('says the same after a lost practice fight, about the shield of that fight', () => {
    for (const [number, kind] of BOSS_KINDS.entries()) for (const [cooling, said] of [[2, 'Your shield blocked 30% of each hit, and the best one blocks 90%.'], [6, 'Your shield blocked 90% of each hit.']] as const) {
      localStorage.clear();
      const met = createGame(1, undefined, number);
      met.upgrades.cooling = cooling;
      noteMeeting(localStorage, met);
      reload('kill');
      button('practice').click();
      button('start').click();
      expect(currentGame().upgrades.cooling, kind).toBe(cooling);
      play(0.1);
      wreck(currentGame(), kind);
      play(3);
      expect(menuTitle()).toMatch(/^Practice/);
      expect(text(), kind).toContain(said);
      button('leave').click();
    }
  });
});

describe('a run from when the cooling did nothing against a boss', () => {
  const NEWS = SHIELD_NEWS.text;
  const READ = Math.ceil(NEWS.length / 48 + 7);
  const onRadio = (): string => (document.querySelector<HTMLElement>('#radio')?.hidden ? '' : text('#radio p'));

  /** Leaves such a run, with the rig in town or this far below the ceiling of the chamber. */
  function leave(cooling = 3, bossNumber = 0, rows: number | null = null): void {
    game = begin(plainGame(1, bossNumber));
    Object.assign(game.upgrades, { hull: 5, tank: 5, cooling });
    Object.assign(game.rig, { hull: maxHull(game), fuel: maxFuel(game) });
    game.radioLog.push('start', 'd470', 'dark');
    game.tremorIn = 1e9;
    for (let y = CEILING - 12; y < CEILING + 6; y++) for (let x = 15; x < 26; x++) setCell(game.world, x, y, CELL.empty);
    placeRig(game, 20, rows === null ? -RIG.halfHeight : CEILING + rows);
    play(0.1);
  }
  /** Goes on with the run for some seconds, and says which messages the panel showed. */
  function goOn(seconds: number): readonly string[] {
    button('continue').click();
    const seen = new Set<string>();
    for (let t = 0; t < seconds; t += 0.5) {
      document.querySelector<HTMLElement>('#screen:not([hidden]) button[data-key="resume"]')?.click();
      play(0.5);
      seen.add(onRadio());
    }
    return [...seen].filter((message) => message !== '');
  }

  it('says what changed and what to do', () => {
    expect(NEWS).toMatch(/cooling is a shield now.*blocks the hits of the boss.*hits harder.*below tier 5.*costs you more.*better ones/s);
  });

  it.each([['in town', null], ['on the way down', -200]] as const)('hears over the radio that the boss hits harder, once, if its rig is %s', (_, rows) => {
    leave(3, 0, rows);
    reload();
    // Nobody can read it in three seconds.
    for (const how of ['kill', 'close'] as const) {
      expect(goOn(3)).toEqual([NEWS]);
      reload(how);
    }
    expect(goOn(READ)).toEqual([NEWS]);
    expect(currentGame().radioLog).toContain('shield');
    reload();
    expect(goOn(3)).toEqual([]);
  });

  it.each([0, 1, 2, 3])('hears it with every shield below tier 5, counted from 0: %d', (cooling) => {
    leave(cooling);
    reload();
    expect(goOn(1)).toEqual([NEWS]);
  });

  it.each([4, 5, 6])('hears nothing with a shield that made nothing harder, counted from 0: %d', (cooling) => {
    leave(cooling);
    reload();
    expect(goOn(2)).toEqual([]);
  });

  it('hears nothing once its boss has fallen, or when its rig is lost', () => {
    leave();
    oldWin(game).endingDue = false;
    game.radioLog.push('ballast');
    reload();
    expect(goOn(2)).toEqual([]);
    leave();
    reload();
    const save = JSON.parse(localStorage.getItem('gravelheart.save') ?? '');
    save.rig.hull = 0;
    localStorage.setItem('gravelheart.save', JSON.stringify(save));
    expect(goOn(2)).toEqual([]);
  });

  it.each(BOSS_KINDS.map((kind, number) => [kind, number] as const))('reads it in the pause menu if it stopped in a fight, where the panel could cover a sign: %s', (_, number) => {
    leave(3, number, 1);
    expect(game.boss.mode).toBe('fighting');
    reload('kill');
    button('continue').click();
    expect(menuTitle()).toBe('Paused');
    expect(text()).toContain(`${SHIELD_NEWS.from} ${NEWS}`);
    // It stays there after a look at another page, and until the driver goes on.
    button('controls').click();
    button('ok').click();
    expect(text()).toContain(NEWS);
    reload('kill');
    button('continue').click();
    expect(text()).toContain(NEWS);
    tap('Escape');
    expect(menuTitle()).toBeNull();
    for (let t = 0; t < 3; t += 0.25) { play(0.25); expect(onRadio()).not.toBe(NEWS); }
    tap('Escape');
    expect(menuTitle()).toBe('Paused');
    expect(text()).not.toContain(NEWS);
    reload();
    button('continue').click();
    expect(text()).not.toContain(NEWS);
  });

  it('does not take the message along into a fight that is on, and hears it another time', () => {
    leave(3, 0, 1);
    expect(game.boss.mode).toBe('fighting');
    placeRig(game, 20, -RIG.halfHeight);
    play(0.1);
    reload();
    expect(goOn(1)).toEqual([NEWS]);
    placeRig(currentGame(), 20, CEILING + 1);
    play(0.1);
    expect(onRadio()).toBe('');
    play(1);
    expect(onRadio()).toBe('');
    expect(currentGame().radioLog).not.toContain('shield');
    tap('Escape');
    expect(text()).toContain(NEWS);
  });

  it('hears it before the words about a move that is new to the run too', () => {
    leave();
    localStorage.setItem('gravelheart.profile', JSON.stringify({ echoes: 0, perks: {}, runsEnded: 1, bossesBeaten: 1 }));
    reload();
    expect(goOn(READ + 2)).toEqual([NEWS, expect.stringMatching(/^My old ballast/)]);
  });

  it('is an old one: a new run hears nothing about it, and does not list it in the bunkhouse', () => {
    localStorage.clear();
    reload('kill');
    newGame();
    game = currentGame();
    expect(game.radioLog).toContain('shield');
    play(15);
    expect(onRadio()).toBe('');
    game.boss.mode = 'fighting';
    tap('Escape');
    expect(text()).not.toContain(NEWS);
    tap('Escape');
    visit('bunk', 'Bunkhouse');
    expect(text('.log')).toContain('Morning, driller.');
    expect(text('.log')).not.toContain(NEWS);
    tap('Escape');
    reload();
    expect(goOn(2)).toEqual([]);
  });
});
