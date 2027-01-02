// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AUGMENT_IDS, PART_OF } from '../src/data/augments';
import { BUILDINGS } from '../src/data/buildings';
import { PART_IDS, PARTS, type PartId } from '../src/data/parts';
import { ROCKS } from '../src/data/rocks';
import { newAugments, rulesOf } from '../src/sim/augments';
import { createGame, type Game } from '../src/sim/state';
import { augmentIcon, howToOpen } from '../src/ui/augments';
import { partIcon } from '../src/ui/icons';
import { formatCash } from '../src/util';
import { begin, button, menuTitle, openPart, partRow, tap } from './page';

let game: Game;
const has = (key: string): boolean => document.querySelector(`#screen button[data-key="${key}"]`) !== null;
const part = (id: PartId, name: string): string | undefined => partRow(id).querySelector(`.part-${name}`)?.textContent ?? undefined;
/** The parts that show their details. */
const opened = (): readonly PartId[] => PART_IDS.filter((id) => partRow(id).querySelector('.part-details') !== null);

function openWorks(): void {
  const { x, width } = BUILDINGS.find(({ id }) => id === 'works')!;
  begin(game);
  Object.assign(game.rig, { x: x + width / 2, y: -0.36, vx: 0, vy: 0, grounded: true });
  tap('KeyE');
  expect(menuTitle()).toBe('The Works');
}

beforeEach(() => {
  localStorage.clear();
  game = Object.assign(createGame(1), { augments: newAugments(), cash: 1e8 });
});

describe('the row of a part', () => {
  it.each(PART_IDS)('shows the tier that the rig has and the next one, with its price, until the last: %s', (id) => {
    const { label, tiers } = PARTS[id];
    openWorks();
    for (const [i, { name }] of tiers.entries()) {
      expect(part(id, 'tier')).toBe(`Tier ${i + 1}`);
      expect(part(id, 'name')).toBe(`${label} ${name}`);
      const next = tiers[i + 1];
      if (!next) break;
      expect(part(id, 'effect')).toContain(` Next: ${next.name}, `);
      expect(button(`buy-${id}`).textContent).toBe(formatCash(next.price));
      const { cash } = game;
      button(`buy-${id}`).click();
      expect([game.upgrades[id], game.cash]).toEqual([i + 1, cash - next.price]);
    }
    expect(has(`buy-${id}`)).toBe(false);
    expect(part(id, 'buy')).toBe('Complete');
    expect(part(id, 'effect')).toMatch(/^Now: /);
    expect(part(id, 'effect')).not.toContain('Next');
    // The other parts are as they were.
    for (const other of PART_IDS) if (other !== id) expect(part(other, 'tier'), other).toBe('Tier 1');
  });

  it('shows the icon of its part, which no other part has', () => {
    openWorks();
    const icons = PART_IDS.map((id) => partRow(id).querySelector('.part-face > .icon')?.innerHTML);
    expect(icons).toEqual(PART_IDS.map((id) => partIcon(id).innerHTML));
    expect(new Set(icons).size).toBe(PART_IDS.length);
  });

  it('says what the part does now and with the next tier, and which rock a drill cuts then', () => {
    openWorks();
    expect(part('bay', 'effect')).toBe('Now: 8 units. Next: Crate, 14 units.');
    button('buy-drill').click();
    expect(part('drill', 'effect')).toBe('Now: 1.6x cut. Next: Carbide helix, 2.5x cut, also cuts boulders.');
    for (const { minDrill, plural } of ROCKS) {
      game.upgrades.drill = minDrill;
      openPart('drill');
      expect(part('drill', 'effect')).toMatch(new RegExp(`^Now: [\\d.]+x cut, also cuts ${plural}\\.`));
    }
  });

  it('sells nothing that costs more than the driver has', () => {
    game.cash = 900;
    openWorks();
    const forSale = PART_IDS.filter((id) => !button(`buy-${id}`).disabled);
    expect(forSale).toEqual(PART_IDS.filter((id) => (PARTS[id].tiers[1]?.price ?? NaN) <= 900));
    expect(forSale).toContain('drill');
    expect(forSale).not.toContain('cooling');
  });

  it('shows the augment that is on the part, or an empty place', () => {
    Object.assign(game.augments?.fitted ?? {}, { drill: 'saw', bay: 'magnet' });
    openWorks();
    expect(button('augment-drill').innerHTML).toBe(augmentIcon('saw').outerHTML);
    expect(button('augment-drill').title).toBe('Drill: Saw');
    expect(button('augment-bay').innerHTML).toBe(augmentIcon('magnet').outerHTML);
    expect(button('augment-hull').querySelector('.icon')).toBeNull();
    expect(button('augment-hull').querySelector('.no-augment')).not.toBeNull();
    expect(button('augment-hull').title).toBe('Hull: no augment');
  });
});

describe('the details of a part', () => {
  it('open below its row and close again, for one part at a time', () => {
    openWorks();
    expect(opened()).toEqual([]);
    for (const id of PART_IDS) {
      button(`augment-${id}`).click();
      expect(opened()).toEqual([id]);
      expect(part(id, 'details')).toContain(PARTS[id].blurb);
      expect(partRow(id).querySelectorAll('.augment'), id).toHaveLength(2);
      expect(PART_IDS.filter((own) => button(`augment-${own}`).getAttribute('aria-expanded') === 'true')).toEqual([id]);
    }
    button('augment-lamp').click();
    expect(opened()).toEqual([]);
    expect(button('augment-lamp').getAttribute('aria-expanded')).toBe('false');
  });

  it.each(PART_IDS)('name every tier after the next one, with its price: %s', (id) => {
    const { tiers } = PARTS[id];
    openWorks();
    for (let tier = 0; tier < tiers.length; tier++) {
      game.upgrades[id] = tier;
      openPart(id);
      const later = [...partRow(id).querySelectorAll('.later-tiers > span')].map((line) => line.textContent ?? '');
      expect(later).toHaveLength(Math.max(0, tiers.length - tier - 2));
      for (const [i, { name, price }] of tiers.slice(tier + 2).entries()) {
        expect(later[i]).toMatch(new RegExp(`^Tier ${tier + i + 3}: ${name}`));
        expect(later[i]).toContain(formatCash(price));
      }
      button(`augment-${id}`).click();
    }
    game.upgrades.drill = 0;
    openPart('drill');
    for (const { plural } of ROCKS.slice(1)) expect(part('drill', 'details')).toContain(`also cuts ${plural}`);
  });

  it('mark how strong the augment on the part is now', () => {
    Object.assign(game.augments?.fitted ?? {}, { drill: 'saw' });
    openWorks();
    for (const [tier, now] of [[2, 'Tier 3'], [3, 'Tier 3'], [4, 'Tier 5'], [5, 'Tier 6']] as const) {
      game.upgrades.drill = tier;
      openPart('drill');
      const marked = [...partRow('drill').querySelectorAll('small.now')].map((line) => line.textContent ?? '');
      expect(marked, `tier ${tier + 1}`).toHaveLength(1);
      expect(marked[0]).toMatch(new RegExp(`^${now}, active: `));
      button('augment-drill').click();
    }
  });

  it('stay open while the driver buys parts, and are closed at the next visit', () => {
    openWorks();
    button('augment-engine').click();
    button('buy-engine').click();
    button('buy-hull').click();
    expect(opened()).toEqual(['engine']);
    tap('Escape');
    expect(menuTitle()).toBeNull();
    tap('KeyE');
    expect(menuTitle()).toBe('The Works');
    expect(opened()).toEqual([]);
  });

  it('send no driver to a choice where every augment is closed, and say how to open each', () => {
    game.augments = newAugments(['saw', 'rocket', 'magnet'], 'saw');
    for (const id of PART_IDS) game.upgrades[id] = 5; // From tier 3 on, a choice would be free.
    openWorks();
    const closed = ['hull', 'tank', 'cooling', 'lamp'] as const;
    expect(PART_IDS.filter((id) => partRow(id).querySelector('.free-choice'))).toEqual(['engine', 'bay']);
    for (const id of closed) {
      openPart(id);
      expect(button(`augment-${id}`).title).toBe(`${PARTS[id].label}: no augment`);
      expect(partRow(id).textContent, id).not.toMatch(/choose|choice/i);
      const rows = [...partRow(id).querySelectorAll('.augment')].map((row) => row.textContent ?? '');
      const own = AUGMENT_IDS.filter((augment) => PART_OF[augment] === id);
      expect(rows).toHaveLength(own.length);
      for (const [i, augment] of own.entries()) {
        expect(rows[i]).toContain(rulesOf(augment).name);
        // Only the map of the Keeper is open to this driver.
        expect(rows[i]).toContain(howToOpen(augment, (map) => map === 'keeper'));
        expect(rows[i]).toMatch(/Not open yet$/);
      }
      expect(partRow(id).querySelector('.augment button')).toBeNull();
    }
    // The Saw is on the drill, and the other one for it is closed.
    openPart('drill');
    expect(partRow('drill').textContent).not.toMatch(/choose|choice/i);
    openPart('engine');
    expect(partRow('engine').textContent).toContain('Choose one augment');
  });

  it.each([
    ['a phone, where they are taller than the page', { view: 550, details: 600 }],
    ['a desktop, where they fit', { view: 630, details: 350 }],
  ])('come into view below their row, whichever part was open before and wherever the button was, on %s', (_, { view, details }) => {
    const ROW = 60;
    const heightOf = (id: PartId): number => ROW + (partRow(id).querySelector('.part-details') ? details : 0);
    const topOf = (id: PartId): number => PART_IDS.slice(0, PART_IDS.indexOf(id)).reduce((sum, above) => sum + heightOf(above), 0);
    let scroll = 0;
    /** The page ends with its last row. */
    const scrollTo = (to: number): void => { scroll = Math.max(0, Math.min(to, topOf('lamp') + heightOf('lamp') - view)); };
    // jsdom has no layout, so this does what a browser does for `nearest`.
    const moved = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement, how) {
      expect(how).toEqual({ block: 'nearest' });
      const id = PART_IDS.find((own) => partRow(own).contains(this))!;
      const height = this === partRow(id) ? heightOf(id) : ROW;
      scrollTo(scroll); // The part that was open has closed.
      const above = topOf(id) - scroll;
      const below = above + height - view;
      if (above < 0 === below > 0) return; // All of it is in view, or it fills the view.
      scrollTo(scroll + (above < 0 === height < view ? above : below));
    });
    openWorks();
    for (const before of PART_IDS) for (const id of PART_IDS) {
      if (before === id) continue;
      for (const at of ['top', 'end'] as const) {
        openPart(before);
        scrollTo(at === 'top' ? topOf(id) : topOf(id) + ROW - view);
        button(`augment-${id}`).click();
        const start = topOf(id) - scroll;
        const what = `${id} after ${before}, from the ${at}`;
        expect(start, what).toBeGreaterThanOrEqual(0);
        expect(start + Math.min(heightOf(id), view), what).toBeLessThanOrEqual(view);
      }
    }
    moved.mockRestore();
  });

  it('move nothing when they close', () => {
    openWorks();
    button('augment-lamp').click();
    const moved = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
    button('augment-lamp').click();
    expect(opened()).toEqual([]);
    expect(moved).not.toHaveBeenCalled();
    moved.mockRestore();
  });
});
