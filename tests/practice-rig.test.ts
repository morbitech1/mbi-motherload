// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { AUGMENT_IDS, PART_OF } from '../src/data/augments';
import { PART_IDS, PARTS } from '../src/data/parts';
import { CEILING } from '../src/sim/arena';
import { rulesOf } from '../src/sim/augments';
import { levelOf } from '../src/sim/augments/level';
import { noteMeeting } from '../src/sim/met';
import { PROFILE_KEY } from '../src/sim/profile';
import { loadGame } from '../src/sim/save';
import { createGame, wreck, type Game } from '../src/sim/state';
import { bossAt, putInCell, withAugment } from './helpers';
import { begin, button, currentGame, menuTitle, play, reload, tap } from './page';

const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const press = (...keys: readonly string[]): void => { for (const key of keys) button(key).click(); };
/** What is on, on the page of the rig. */
const chosen = (): readonly (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('#screen [aria-pressed="true"]')].map((it) => it.dataset['key']);
/** What the card of this augment says that it does now. The other lines only keep the room. */
const says = (key: string): string => document.querySelector(`#screen button[data-key="${key}"] .roomy .roomy`)?.firstElementChild?.textContent ?? '';

/** The rig of a run that has met the Keeper: tier 3 with a Saw, a Magnet, and a lamp that is better. */
function fought(): Game {
  const g = createGame(3);
  for (const id of PART_IDS) g.upgrades[id] = 2;
  withAugment(withAugment(g, 'saw', 3), 'magnet', 3).upgrades.lamp = 4;
  noteMeeting(localStorage, g);
  return g;
}

/** From wherever a test has ended, to the practice menu of a driver who has met these bosses. */
function openPractice(): void {
  reload('kill');
  press('practice');
  expect(menuTitle()).toBe('Practice');
}

function toRig(): void {
  press('rig');
  expect(menuTitle()).toBe('Your rig for practice');
}

beforeEach(() => {
  if (menuTitle() === null) tap('Escape');
  if (menuTitle() === 'Your rig for practice') press('done');
  if (text().includes('This is practice.')) press('title');
  if (menuTitle() === 'Practice') press('leave');
  localStorage.clear();
});

describe('the page of the rig for practice', () => {
  it('has every tier of every part, and all augments, also for a driver who has opened none', () => {
    noteMeeting(localStorage, createGame(3));
    openPractice();
    toRig();
    for (const part of PART_IDS) {
      for (const tier of PARTS[part].tiers.keys()) expect(has(`${part}-${tier + 1}`), `${part} ${tier + 1}`).toBe(true);
      expect(has(`${part}-${PARTS[part].tiers.length + 1}`), part).toBe(false);
    }
    expect(AUGMENT_IDS.filter((id) => !has(`augment-${id}`))).toEqual([]);
    // Every part has the ones that go on it below its tiers.
    for (const card of document.querySelectorAll('#screen .rig-part')) {
      const part = PART_IDS.find((id) => card.querySelector('.row-name')?.textContent === PARTS[id].label);
      expect([...card.querySelectorAll<HTMLElement>('.rig-augment')].map((it) => it.dataset['key'])).toEqual(AUGMENT_IDS.filter((id) => PART_OF[id] === part).map((id) => `augment-${id}`));
    }
  });

  it('puts together the rig that goes into the fight, and another try is with the same one', () => {
    noteMeeting(localStorage, createGame(3));
    openPractice();
    toRig();
    press('all-5', 'engine-6', 'hull-3', 'augment-rocket', 'augment-living', 'augment-lens');
    expect(chosen()).toEqual(['drill-5', 'hull-3', 'augment-living', 'engine-6', 'augment-rocket', 'tank-5', 'cooling-5', 'bay-5', 'lamp-5', 'augment-lens']);
    press('done');
    expect(button('rig').textContent).toBe('Your rigTiers 3 to 6, 3 augments');
    expect(text()).toContain('The tiers of your parts: drill 5, hull 3, engine 6, fuel tank 5, shield 5, cargo bay 5, lamp 5. Your augments: Living hull, Rocket, Burning lens.');
    press('start');
    for (const isAgain of [false, true]) {
      const g = currentGame();
      expect(g.upgrades, String(isAgain)).toEqual({ drill: 4, hull: 2, engine: 5, tank: 4, cooling: 4, bay: 4, lamp: 4 });
      expect(g.augments).toMatchObject({ fitted: { hull: 'living', engine: 'rocket', lamp: 'lens' }, brought: null });
      expect((['living', 'rocket', 'lens', 'saw'] as const).map((id) => levelOf(g, id))).toEqual([1, 3, 2, 0]);
      play(0.2);
      wreck(g, 'keeper');
      play(3.2);
      expect([menuTitle(), button('start').textContent]).toEqual(['Practice', 'Try again']);
      press('start');
    }
    wreck(currentGame(), 'keeper');
    play(3.2);
    toRig();
    press('augment-lens', 'done');
    // It is another fight without the lens.
    expect(button('start').textContent).toBe('Start');
  });

  it('has room for one augment on each part, and a second press takes it off', () => {
    noteMeeting(localStorage, createGame(3));
    openPractice();
    toRig();
    press('augment-saw', 'augment-cut');
    expect(chosen().filter((key) => key?.startsWith('augment'))).toEqual(['augment-cut']);
    press('augment-cut');
    expect(chosen().filter((key) => key?.startsWith('augment'))).toEqual([]);
  });

  it('says what each augment does at the tier of its part, and from which tier it works', () => {
    noteMeeting(localStorage, createGame(3));
    openPractice();
    toRig();
    const { levels } = rulesOf('saw');
    for (const [tier, line] of [[1, 'Works from tier 3'], [2, 'Works from tier 3'], [3, levels[0]], [4, levels[0]], [5, levels[1]], [6, levels[2]]] as const) {
      press(`drill-${tier}`);
      expect(says('augment-saw'), `tier ${tier}`).toBe(line);
    }
  });

  it('brings back the rig of the last fight, with its augments', () => {
    const { upgrades } = fought();
    openPractice();
    expect(button('rig').textContent).toBe('Your rigAs in your last fight');
    expect(text()).toContain('drill 3, hull 3, engine 3, fuel tank 3, shield 3, cargo bay 3, lamp 5. Your augments: Saw, Magnet.');
    toRig();
    expect(button('as-last').textContent).toBe('As in your last fightTiers 3 to 5, 2 augments');
    press('all-6', 'augment-saw');
    expect(chosen()).toEqual(['all-6', ...PART_IDS.flatMap((id) => (id === 'bay' ? ['bay-6', 'augment-magnet'] : [`${id}-6`]))]);
    press('as-last', 'done', 'start');
    expect(currentGame().upgrades).toEqual(upgrades);
    expect(currentGame().augments).toMatchObject({ fitted: { drill: 'saw', bay: 'magnet' } });
  });

  it('keeps an augment that came along at any tier, until the player takes it off', () => {
    const g = withAugment(createGame(3), 'saw', 1);
    g.augments = { ...g.augments!, brought: 'saw' };
    noteMeeting(localStorage, g);
    openPractice();
    toRig();
    expect(says('augment-saw')).toBe(rulesOf('saw').levels[0]);
    press('done', 'start');
    expect(levelOf(currentGame(), 'saw')).toBe(1);
    tap('Escape');
    press('title');
    toRig();
    press('augment-saw', 'augment-saw');
    expect(says('augment-saw')).toBe('Works from tier 3');
  });

  it('has no last fight to go back to on a map where the game remembers none', () => {
    fought();
    // A profile from before the game remembered rigs has only the strength.
    const profile: { met: object } = JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '');
    localStorage.setItem(PROFILE_KEY, JSON.stringify({ ...profile, met: { ...profile.met, choir: { strength: 0 } } }));
    openPractice();
    press('map-choir');
    toRig();
    expect(has('as-last')).toBe(false);
    press('done', 'map-keeper');
    toRig();
    expect(has('as-last')).toBe(true);
  });

  it('says what the map lends', () => {
    noteMeeting(localStorage, createGame(3, undefined, bossAt('choir')));
    openPractice();
    expect(text()).toContain('The map lends you Dead weight.');
    toRig();
    expect(text()).toContain('Bell Frost also lends you Dead weight.');
    // It works at any tier there, and gets stronger with the part once it is on.
    press('hull-2');
    expect([says('augment-slam'), says('augment-living')]).toEqual([rulesOf('slam').levels[0], 'Works from tier 3']);
    press('done', 'start');
    expect(levelOf(currentGame(), 'slam')).toBe(1);
  });
});

describe('a run of the player', () => {
  /** What a driver has built, and must never lose. */
  const kept = (g: Game): object => ({ upgrades: { ...g.upgrades }, augments: g.augments && { ...g.augments.fitted } });

  it.each([['with augments', true], ['from before the augments', false]])('keeps its rig, %s, while the player puts one together for practice', (_, hasAugments) => {
    fought();
    const g = begin(createGame(9));
    if (hasAugments) withAugment(g, 'cut', 3);
    putInCell(g, 12, 60);
    play(0.5);
    const before = kept(g);
    tap('Escape');
    press('title', 'practice');
    toRig();
    press('all-6', 'augment-saw', 'augment-ghost', 'done', 'start');
    play(0.5);
    expect(currentGame()).not.toBe(g);
    tap('Escape');
    press('title', 'leave');
    expect(currentGame()).toBe(g);
    expect(kept(g)).toEqual(before);
    press('continue');
    expect([currentGame().seed, kept(currentGame())]).toEqual([9, before]);
    const stored = loadGame(localStorage);
    expect(stored.kind === 'loaded' && kept(stored.game)).toEqual(before);
  });

  it('that was lost keeps its rig on the menu after it', () => {
    const g = begin(withAugment(createGame(9), 'cut', 3));
    Object.assign(g.rig, { x: 20.5, y: CEILING + 3, mercy: 1e9 });
    play(1);
    wreck(g, 'keeper');
    play(3.2);
    expect(menuTitle()).toBe('Rig lost');
    const back = currentGame();
    const before = kept(back);
    press('practice');
    toRig();
    press('all-6', 'augment-saw', 'done', 'leave');
    expect(menuTitle()).toBe('Rig lost');
    expect(currentGame()).toBe(back);
    expect(kept(back)).toEqual(before);
    press('continue');
    expect([menuTitle(), currentGame()]).toEqual([null, back]);
    play(1);
    expect(loadGame(localStorage)).toMatchObject({ kind: 'loaded', game: { seed: 9 } });
  });
});
