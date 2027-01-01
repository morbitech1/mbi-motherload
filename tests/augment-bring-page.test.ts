// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUGMENT_IDS, FOR_ECHOES, OPENED_BY, PART_OF, type AugmentId } from '../src/data/augments';
import { BOSS_KINDS, BOSS_NAMES, strengthOf, type BossKind } from '../src/data/bosses';
import { BUILDINGS } from '../src/data/buildings';
import { PART_IDS, type PartId } from '../src/data/parts';
import { rulesOf } from '../src/sim/augments';
import { cashIn, loadProfile, PROFILE_KEY } from '../src/sim/profile';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame, type Game } from '../src/sim/state';
import { slotFor } from '../src/ui/slot';
import { oldWin } from './helpers';

window.history.replaceState(null, '', '/?test');
// The page reads the address while it loads.
const { button, currentGame, menuTitle, newGame, openPart, partRow, reload, tap } = await import('./page');
const slot = slotFor(true);

const text = (selector = '#screen'): string => document.querySelector(selector)?.textContent ?? '';
const all = (selector: string): readonly HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`#screen ${selector}`)];
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const nameOf = (id: AugmentId): string => rulesOf(id).name;
const beaten = (...kinds: readonly BossKind[]): object => ({ bosses: Object.fromEntries(kinds.map((kind) => [kind, { wins: 1, strengths: 1 }])) });
/** The name on each of these cards or rows. */
const names = (selector: string): readonly (string | undefined)[] => all(selector).map((card) => AUGMENT_IDS.map(nameOf).find((name) => card.textContent?.startsWith(name)));

let undo: (() => void)[] = [];
/** As if the game had these and no others, with all of their levels, until the test ends. */
function onlyBuilt(...ids: readonly AugmentId[]): void {
  for (const id of AUGMENT_IDS) {
    const rules = rulesOf(id);
    const { built } = rules;
    undo.push(() => Object.assign(rules, { built }));
    Object.assign(rules, { built: ids.includes(id) ? 3 : 0 });
  }
}

/** Opens the title for a driver with this profile, and with a run in the save if there is one. */
function openTitle(profile: object | null, waiting?: Game): void {
  localStorage.clear();
  if (profile) slot.setItem(PROFILE_KEY, JSON.stringify(profile));
  if (waiting) saveGame(slot, waiting);
  reload('kill');
}

/** The button that Enter presses, which is the only one that stands out. */
function selected(): string | undefined {
  const marked = all('.primary');
  expect(marked).toEqual([document.activeElement]);
  return marked[0]?.dataset['key'];
}

function toBring(map: BossKind = 'keeper'): void {
  button('new').click();
  button(`map-${map}`).click();
  expect(menuTitle()).toBe('Bring one augment');
}

function openWorks(part: PartId): void {
  const { x, width } = BUILDINGS.find(({ id }) => id === 'works')!;
  Object.assign(currentGame().rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
  expect(menuTitle()).toBe('The Works');
  openPart(part);
}
const row = (id: AugmentId): string => all('.augment').map((own) => own.textContent ?? '').find((own) => own.startsWith(nameOf(id))) ?? '';

beforeEach(() => { onlyBuilt(...AUGMENT_IDS); });
afterEach(() => { for (const back of undo.splice(0).reverse()) back(); });

describe('a new game', () => {
  it('starts right after the map in the first run of a driver, with nothing on the rig', () => {
    openTitle(null);
    button('new').click();
    expect(menuTitle()).toBe('Choose a map');
    tap('Enter');
    expect(menuTitle()).toBeNull();
    expect(currentGame().augments).toMatchObject({ brought: null, fitted: {}, open: AUGMENT_IDS.filter((id) => OPENED_BY[id].by === 'start') });
  });

  it('asks which augment comes along from the second run on, and Enter twice starts it', () => {
    openTitle({ runsEnded: 1 });
    button('new').click();
    tap('Enter');
    expect(menuTitle()).toBe('Bring one augment');
    expect(selected()).toBe('bring-saw');
    tap('Enter');
    expect(menuTitle()).toBeNull();
    expect(currentGame().augments).toMatchObject({ brought: 'saw', fitted: { drill: 'saw' } });
    // It is there after the page was closed too.
    reload();
    button('continue').click();
    expect(currentGame().augments).toMatchObject({ brought: 'saw', fitted: { drill: 'saw' } });
  });

  it('begins with the one that came along last time', () => {
    openTitle({ runsEnded: 1 });
    toBring();
    button('bring-magnet').click();
    expect(currentGame().augments).toMatchObject({ brought: 'magnet', fitted: { bay: 'magnet' } });
    expect(loadProfile(slot).lastBrought).toBe('magnet');
    slot.removeItem('gravelheart.save');
    reload('kill');
    toBring();
    expect(selected()).toBe('bring-magnet');
    // It is the first one, so the menu opens at its top and shows what the map lends.
    const own = AUGMENT_IDS.filter((id) => OPENED_BY[id].by === 'start' && id !== 'magnet');
    expect(all('button.bring-card').map((card) => card.dataset['key'])).toEqual(['magnet', ...own].map((id) => `bring-${id}`));
  });

  it('goes back to the same map and strength, and takes the strength along', () => {
    openTitle({ bosses: { keeper: { wins: 2, strengths: 2 } }, boughtAugments: ['lens'] });
    button('new').click();
    button('keeper-3').click();
    button('map-keeper').click();
    tap('Escape');
    expect(menuTitle()).toBe('Choose a map');
    expect(selected()).toBe('map-keeper');
    expect(button('keeper-3').getAttribute('aria-pressed')).toBe('true');
    button('map-keeper').click();
    button('bring-lens').click();
    const { boss, bossNumber, bossKinds, augments } = currentGame();
    expect([boss.kind, strengthOf(bossNumber, bossKinds), augments?.brought]).toEqual(['keeper', 2, 'lens']);
  });

  it('leaves a run that waits alone until the driver has said yes, and says what comes along', () => {
    openTitle({ runsEnded: 1 }, Object.assign(createGame(7), { cash: 321, playTime: 60 }));
    const before = slot.getItem('gravelheart.save');
    toBring();
    button('bring-rocket').click();
    expect(menuTitle()).toBe('Replace your save?');
    expect(button('replace').textContent).toBe('Start over in the Old Claim with Rocket');
    // One step back is the augment, and another one the map.
    tap('Escape');
    expect(menuTitle()).toBe('Bring one augment');
    expect(selected()).toBe('bring-rocket');
    tap('Escape');
    expect(menuTitle()).toBe('Choose a map');
    tap('Enter');
    expect(selected()).toBe('bring-rocket');
    tap('Enter');
    button('maps').click();
    expect(menuTitle()).toBe('Choose a map');
    tap('Enter');
    tap('Enter');
    button('keep').click();
    expect(menuTitle()).toBe('Gravelheart');
    expect(slot.getItem('gravelheart.save')).toBe(before);
    expect(loadProfile(slot).lastBrought).toBeNull();
    toBring();
    button('bring-rocket').click();
    button('replace').click();
    expect(currentGame()).toMatchObject({ cash: createGame(1).cash, augments: { brought: 'rocket' } });
    const stored = loadGame(slot);
    expect(stored.kind === 'loaded' && stored.game.augments?.brought).toBe('rocket');
  });

  it('has what the boss of the run that waits opens, if that boss has fallen', () => {
    openTitle(null, oldWin(createGame(7)));
    toBring();
    button('bring-slam').click();
    expect(menuTitle()).toBe('Replace your save?');
    button('replace').click();
    expect(currentGame().augments).toMatchObject({ brought: 'slam', fitted: { hull: 'slam' }, open: expect.arrayContaining(['slam']) });
    expect(loadProfile(slot)).toMatchObject({ bossesBeaten: 1, lastBrought: 'slam' });
  });

  it('asks nothing if none is there that could come along', () => {
    onlyBuilt('cut');
    openTitle({ runsEnded: 1 });
    newGame();
    expect(menuTitle()).toBeNull();
    expect(currentGame().augments).toMatchObject({ brought: null, fitted: {} });
  });
});

describe('the menu to bring one', () => {
  it('says what each open one does now and at the end, and has a button for each of them only', () => {
    onlyBuilt('saw', 'rocket', 'slam', 'cut');
    openTitle({ runsEnded: 1, ...beaten('keeper') });
    toBring();
    expect(all('button.bring-card').map((card) => card.dataset['key'])).toEqual(['bring-saw', 'bring-slam', 'bring-rocket']);
    for (const id of ['saw', 'slam', 'rocket'] as const) {
      const { name, blurb, levels } = rulesOf(id);
      const card = button(`bring-${id}`).textContent;
      for (const part of [name, blurb, `Now: ${levels[0]}`, `Tier 6: ${levels[2]}`]) expect(card, id).toContain(part);
    }
    expect(names('.bring-card')).toEqual(['saw', 'slam', 'rocket', ...AUGMENT_IDS.filter((id) => !['saw', 'slam', 'rocket'].includes(id))].map((id) => nameOf(id as AugmentId)));
    expect(text()).toContain('It comes along to the Old Claim and works from the first minute, as strong as at tier 3.');
  });

  it('says how to open each closed one, and keeps the names of bosses to itself that the driver has not met', () => {
    onlyBuilt(...AUGMENT_IDS.filter((id) => !['magnet', 'bottomless', 'ghost'].includes(id)));
    openTitle({ runsEnded: 1, ...beaten('keeper') });
    toBring();
    const closed = Object.fromEntries(all('.bring-card.closed').map((card) => [AUGMENT_IDS.find((id) => card.textContent?.startsWith(nameOf(id))), card.querySelector('.bring-how')?.textContent]));
    expect(closed).toEqual({
      cut: 'Beat the boss of Hush Moor to open it.',
      living: '100 echoes open it for every new run, in Permanent upgrades.',
      flip: 'Beat the boss of the Narrows to open it.',
      pipeline: '550 echoes open it for every new run, in Permanent upgrades.',
      freezer: '1,300 echoes open it for every new run, in Permanent upgrades.',
      burst: '250 echoes open it for every new run, in Permanent upgrades.',
      ghost: 'Beat the boss of Mirror Flats to open it. It is not built yet.',
      magnet: 'Not built yet.',
      bottomless: '1,950 echoes open it for every new run, in Permanent upgrades. It is not built yet.',
      lens: '850 echoes open it for every new run, in Permanent upgrades.',
      pitch: 'Beat the Choir in Bell Frost to open it.',
    });
    for (const kind of ['listener', 'vise', 'understudy'] as const) expect(text()).not.toContain(BOSS_NAMES[kind]);
  });

  it('has nothing closed left for a driver who has them all', () => {
    openTitle({ runsEnded: 9, boughtAugments: FOR_ECHOES.map(({ id }) => id), ...beaten(...BOSS_KINDS) });
    toBring();
    expect(all('button.bring-card')).toHaveLength(AUGMENT_IDS.length);
    expect(text()).not.toContain('Still closed');
  });

  it('says what the map lends, and starts on another one', () => {
    openTitle({ runsEnded: 1, lastBrought: 'slam', ...beaten('keeper') });
    toBring('choir');
    expect(text()).toContain('Bell Frost also lends you Dead weight. That takes no room on your rig.');
    expect(button('bring-slam').textContent).toContain('You have it on loan in Bell Frost anyway.');
    expect(button('bring-saw').textContent).not.toContain('on loan');
    expect(selected()).toBe('bring-saw');
    tap('Escape');
    button('map-keeper').click();
    expect(text()).not.toContain('lends');
    expect(text()).not.toContain('on loan');
    expect(selected()).toBe('bring-slam');
  });
});

describe('the maps', () => {
  const lines = (): readonly (readonly string[])[] => all('.map-card').map((card) => [...card.querySelectorAll('.map-lent')].map((line) => line.textContent ?? ''));

  it('say what they lend and what a win opens, for as long as that is closed', () => {
    openTitle(null);
    button('new').click();
    expect(lines()).toEqual([['A win opens Dead weight.'], [], [], [], []]);
    openTitle(beaten('keeper', 'choir'));
    button('new').click();
    expect(lines()).toEqual([[], ['Lends you Dead weight.'], ['Lends you Perfect pitch.', 'A win opens Short cut.'], [], []]);
    openTitle(beaten('keeper', 'choir', 'listener', 'vise'));
    button('new').click();
    expect(lines()).toEqual([[], ['Lends you Dead weight.'], ['Lends you Perfect pitch.'], ['Lends you Short cut.'], ['Lends you Wrong way up and Dead weight.', 'A win opens Ghost.']]);
  });
});

describe('the end of a run that was won', () => {
  /** Wins a run on this map and reads up to the summary. */
  function win(profile: object, map: BossKind): string {
    openTitle(profile);
    button('new').click();
    button(`map-${map}`).click();
    if (menuTitle() === 'Bring one augment') tap('Enter');
    const g = currentGame();
    g.boss.mode = 'fallen';
    g.status = { kind: 'won' };
    cashIn(slot, g);
    reload('kill');
    button('story').click();
    for (let page = 0; has(`next${page}`); page++) button(`next${page}`).click();
    expect(menuTitle()).toBe(`You beat the ${BOSS_NAMES[map]}`);
    return text('.menu-body');
  }

  it.each([
    ['keeper', 'slam', 'hull'], ['choir', 'pitch', 'lamp'], ['listener', 'cut', 'drill'], ['vise', 'flip', 'engine'], ['understudy', 'ghost', 'shield'],
  ] as const)('says that the %s has opened %s, and the next run can bring it', (map, id, part) => {
    const before = beaten(...BOSS_KINDS.slice(0, BOSS_KINDS.indexOf(map)));
    const page = win(before, map);
    expect(page).toContain(`You opened ${nameOf(id)}. ${rulesOf(id).blurb} Bring it along to a new run, or choose it in the Works once your ${part} has tier 3.`);
    button('new').click();
    button('map-keeper').click();
    button(`bring-${id}`).click();
    expect(currentGame().augments).toMatchObject({ brought: id, fitted: { [PART_OF[id]]: id } });
  });

  it('says nothing of that after another win over the same boss', () => {
    const page = win(beaten('keeper'), 'keeper');
    expect(page).not.toContain('You opened');
    expect(page).not.toContain('You got');
  });

  it('shows what the next map lends and opens', () => {
    win({}, 'keeper');
    expect(all('.map-card .map-lent').map((line) => line.textContent)).toEqual(['Lends you Dead weight.', 'A win opens Perfect pitch.']);
  });
});

describe('the permanent upgrades', () => {
  const section = (title: string): readonly string[] => {
    const head = all('h3').find((own) => own.textContent === title);
    let next = head?.nextElementSibling;
    while (next && !next.classList.contains('tiers')) next = next.nextElementSibling;
    return [...next?.children ?? []].map((own) => own.textContent ?? '');
  };

  it('sell six augments for echoes, the cheapest first, and the next run can bring and choose the ones that are open', () => {
    openTitle({ runsEnded: 1, echoes: 340 });
    button('perks').click();
    const order = ['living', 'burst', 'pipeline', 'lens', 'freezer', 'bottomless'] as const;
    expect(section('Augments').map((own) => order.find((id) => own.startsWith(nameOf(id))))).toEqual(order);
    expect(section('Augments')[0]).toBe(`Living hull${rulesOf('living').blurb}For the hull. Tier 3: ${rulesOf('living').levels[0]}100 echoes`);
    expect(section('Augments')[4]).toMatch(/^Freezer.*For the fuel tank\. .*1,300 echoes$/);
    expect(order.filter((id) => !button(`open-${id}`).disabled)).toEqual(['living', 'burst']);
    button('open-burst').click();
    expect(text('.balance')).toBe('You have 90 echoes');
    expect(section('Augments')[1]).toMatch(/Open$/);
    expect(has('open-burst')).toBe(false);
    expect(button('open-living').disabled).toBe(true);
    button('start').click();
    button('map-keeper').click();
    expect(has('bring-living')).toBe(false);
    button('bring-burst').click();
    expect(currentGame().augments).toMatchObject({ brought: 'burst', open: expect.arrayContaining(['burst']) });
  });

  it('do not sell one that nobody has built', () => {
    onlyBuilt('saw');
    openTitle({ runsEnded: 1, echoes: 9_000 });
    button('perks').click();
    expect(section('Augments')).toHaveLength(6);
    for (const own of section('Augments')) expect(own).toMatch(/\d echoes, not built yet$/);
    expect(FOR_ECHOES.filter(({ id }) => has(`open-${id}`))).toEqual([]);
  });

  it('list the ones that bosses have opened, in the order of the bosses, in place of the moves', () => {
    openTitle({ runsEnded: 1 });
    button('perks').click();
    expect(text()).not.toContain('Won from bosses');
    openTitle({ runsEnded: 1, ...beaten('keeper', 'choir', 'listener', 'vise') });
    button('perks').click();
    expect(section('Won from bosses').slice(0, 4)).toEqual((['slam', 'pitch', 'cut', 'flip'] as const).map((id, i) => `${nameOf(id)}${rulesOf(id).blurb}From the ${BOSS_NAMES[BOSS_KINDS[i]!]}`));
  });
});

describe('the Works', () => {
  /** A run on this map with all parts at tier 1, that has brought the Saw. */
  function withSaw(profile: object = {}, map: BossKind = 'keeper'): Game {
    openTitle({ runsEnded: 1, ...profile });
    toBring(map);
    button('bring-saw').click();
    return currentGame();
  }
  const marked = (): readonly (string | undefined)[] => all('button').filter((own) => own.querySelector('.free-choice')).map((own) => own.dataset['key']);

  it('says what the first choice and a switch cost, for a part that has one', () => {
    withSaw();
    openWorks('engine');
    expect(text()).toContain('Choose one augment');
    expect(text()).toContain('The first choice for each part is free, from tier 3 on. After that, a switch costs 5% of the price of the tier.');
  });

  it('lets a driver who has brought one for a part choose the other one for free, once', () => {
    const game = withSaw(beaten('keeper', 'choir', 'listener'));
    openWorks('drill');
    expect(row('saw')).toContain('You brought it along. It is as strong as at tier 3 already.');
    expect(row('cut')).toMatch(/From tier 3$/);
    game.upgrades.drill = 2;
    openPart('drill');
    expect(row('saw')).toContain('You brought it along. If you want the other one, that is free the first time.');
    expect(button('fit-cut').textContent).toBe('Choose');
    game.cash = 0;
    button('fit-cut').click();
    expect(game.augments).toMatchObject({ brought: null, fitted: { drill: 'cut' } });
    expect(row('saw')).not.toContain('You brought it along');
    expect(button('fit-saw').textContent).toMatch(/^\$\d/);
    expect(button('fit-saw').disabled).toBe(true);
  });

  it('sends no driver to a choice that is no stronger than what the map lends', () => {
    const game = withSaw(beaten('keeper', 'choir', 'listener'), 'vise');
    openWorks('drill');
    for (const tier of [1, 3, 4]) {
      game.upgrades.drill = tier - 1;
      openPart('drill');
      expect(row('cut'), `tier ${tier}`).toContain('You have it on loan in the Narrows. That is as strong as at tier 3, so a choice pays off from tier 5 on.');
      expect(row('saw'), `tier ${tier}`).not.toContain('If you want the other one');
    }
    game.upgrades.drill = 4;
    openPart('drill');
    expect(row('cut')).toContain('You have it on loan in the Narrows. Choose it here to make it stronger.');
    expect(row('saw')).toContain('If you want the other one, that is free the first time.');
  });

  it('promises no other one that is closed, and says how to open it', () => {
    const game = withSaw();
    game.upgrades.drill = 2;
    openWorks('drill');
    expect(row('saw')).toMatch(/You brought it along\.Fitted$/);
    expect(row('cut')).toContain('Beat the boss of Hush Moor to open it.');
    openPart('tank');
    expect(row('freezer')).toContain('1,300 echoes open it for every new run, in Permanent upgrades.');
    expect(text()).not.toContain(BOSS_NAMES.listener);
  });

  it('marks each part that still has a free choice', () => {
    const game = withSaw({ boughtAugments: ['living', 'lens'] });
    openWorks('hull');
    expect(marked()).toEqual([]);
    Object.assign(game.upgrades, { drill: 2, hull: 2, lamp: 4 });
    openPart('hull');
    expect(marked()).toEqual(['augment-hull', 'augment-lamp']);
    expect(button('augment-hull').title).toBe('Hull: you can choose an augment for free');
    button('fit-living').click();
    expect(marked()).toEqual(['augment-lamp']);
    expect(button('augment-hull').title).toBe('Hull: Living hull');
  });

  it('promises nothing of the next tier that the one from home does already', () => {
    const game = withSaw();
    openWorks('drill');
    const gain = (tier: number): string | undefined => {
      game.upgrades.drill = tier - 1;
      openPart('drill');
      return / Saw: (.*)\.$/.exec(partRow('drill').querySelector('.part-effect')?.textContent ?? '')?.[1];
    };
    expect([1, 2, 3, 4, 5, 6].map(gain)).toEqual([undefined, undefined, undefined, 'Cuts 3 tiles wide', 'Cuts 5 tiles wide', undefined]);
  });

  it('has a picture for each augment', () => {
    withSaw();
    openWorks('drill');
    const pictures = new Set<string>();
    for (const part of PART_IDS) {
      openPart(part);
      for (const icon of all('.augment .icon')) pictures.add(icon.innerHTML);
    }
    expect(pictures.size).toBe(AUGMENT_IDS.length);
  });
});
