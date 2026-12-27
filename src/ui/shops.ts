import { PRICES, WORLD } from '../config';
import type { BuildingId } from '../data/buildings';
import { ITEM_IDS, ITEMS } from '../data/items';
import { ORES, RELICS } from '../data/ores';
import { LAMP_ROWS, PART_IDS, PARTS, type PartId } from '../data/parts';
import { RADIO } from '../data/radio';
import { ROCKS } from '../data/rocks';
import { JOB_KINDS, type JobKind } from '../data/jobs';
import { acceptJob, collectJob, describeJob, dropJob, isJobReady, jobProgress, refreshBoard, type Job } from '../sim/jobs';
import { outpostMeters } from '../sim/outposts';
import {
  buyFuel, buyItem, buyPart, buyRepair, canTakeCharity, cargoValue, needsCharity, dropOre,
  itemPrice, orePrice, quoteFuel, quoteRepair, saleValue, sellAll, takeCharity,
} from '../sim/game';
import type { HiddenLight } from '../render/scene';
import { baySize, cargoUnits, maxFuel, maxHull, type Game } from '../sim/state';
import { formatCash, formatInt, formatTime, pick } from '../util';
import { h } from './dom';
import { itemIcon, oreIcon, relicIcon } from './icons';
import type { MenuView } from './menu';
import { usesTouch } from './touch';

export interface ShopHooks {
  readonly game: Game;
  readonly refresh: () => void;
  readonly close: () => void;
  readonly save: () => boolean;
  readonly sound: { click(): void; buy(): void; sell(): void };
  /** The columns the lamp lights and the screen shows, or null if the screen shows them all. */
  readonly hiddenLight: () => HiddenLight | null;
  readonly showAllLight: () => void;
}

const purse = (g: Game): HTMLElement => h('p', { class: 'balance' }, 'You have ', h('strong', {}, formatCash(g.cash)));

function emptyBayHint(g: Game): string {
  const delivery = g.jobs.find((job) => job.kind === 'delivery');
  if (delivery && isJobReady(g, delivery)) return 'Collect the pay for your delivery at the job board first.';
  return `Sell your ore first.${saleValue(g) < cargoValue(g) ? ' Drop the delivery job at the board to sell its ore.' : ''}`;
}

function depot(k: ShopHooks): MenuView {
  const { game: g } = k;
  const buy = (liters: number) => (): void => { buyFuel(g, liters); k.sound.buy(); k.refresh(); };
  const row = (label: string, liters: number, key: string, primary = false): HTMLElement => {
    const quote = quoteFuel(g, liters);
    return h('button', { class: `wide ${primary ? 'primary' : ''}`, key, disabled: quote.amount < 0.05, onClick: buy(liters) },
      h('span', {}, label), h('span', { class: 'price' }, `${quote.amount.toFixed(1)} L for ${formatCash(quote.cost)}`));
  };
  return {
    title: 'Fuel depot', onClose: k.close,
    body: [
      purse(g),
      h('p', {}, `Your tank holds ${g.rig.fuel.toFixed(1)} of ${maxFuel(g)} L. Fuel costs ${formatCash(PRICES.fuelPerLiter)} a liter.`),
      row('Fill the tank', Infinity, 'fill', true),
      row('Buy 5 L', 5, 'five'),
      canTakeCharity(g)
        ? h('button', { class: 'wide', key: 'charity', onClick: () => { takeCharity(g); k.sound.click(); k.refresh(); } },
          h('span', {}, 'Ask for a free splash'), h('span', { class: 'price' }, `up to ${PRICES.charityLiters} L`))
        : needsCharity(g)
          ? h('p', { class: 'dim' }, `Free fuel is only for a rig with an empty bay. ${emptyBayHint(g)}`)
          : null,
    ],
  };
}

export function cargoRows(g: Game, onDrop?: (index: number) => void): HTMLElement {
  const table = h('div', { class: 'cargo' });
  ORES.forEach((ore, i) => {
    const count = g.cargo[i] ?? 0;
    if (count === 0) return;
    table.append(h('div', { class: 'cargo-row' }, oreIcon(i),
      h('span', { class: 'grow' }, ore.name),
      h('span', { class: 'dim' }, `${count} x ${formatCash(orePrice(g, i))}`),
      h('span', { class: 'price' }, formatCash(count * orePrice(g, i))),
      onDrop ? h('button', { key: `drop${i}`, onClick: () => onDrop(i) }, 'Drop 1') : null));
  });
  RELICS.forEach((relic, i) => {
    const count = g.relics[i] ?? 0;
    if (count === 0) return;
    table.append(h('div', { class: 'cargo-row' }, relicIcon(i),
      h('span', { class: 'grow' }, relic.name, h('small', {}, relic.note)),
      h('span', { class: 'price' }, formatCash(count * relic.value))));
  });
  if (!table.hasChildNodes()) table.append(h('p', { class: 'dim' }, 'The cargo bay is empty.'));
  return table;
}

function assay(k: ShopHooks): MenuView {
  const { game: g } = k;
  const total = saleValue(g);
  const held = cargoValue(g) > total;
  return {
    title: 'Assay office', onClose: k.close,
    body: [
      purse(g),
      cargoRows(g),
      held ? h('p', { class: 'dim' }, 'Ore for your delivery job stays in the bay. Drop the job at the board to sell it here.') : null,
      h('button', { class: 'wide primary', key: 'sell', disabled: total === 0, onClick: () => { sellAll(g); k.sound.sell(); k.refresh(); } },
        h('span', {}, 'Sell everything'), h('span', { class: 'price' }, formatCash(total))),
    ],
  };
}

/** Adds the rock a drill tier unlocks, for example "2.5x cut, cuts boulders". */
function tierEffect(id: PartId, tier: number, value: number): string {
  const rock = id === 'drill' ? ROCKS.find((r) => r.minDrill === tier) : undefined;
  const depth = id === 'lamp' ? pick(LAMP_ROWS, tier).bright * WORLD.metersPerRow : 0;
  return PARTS[id].describe(value) + (rock ? `, cuts ${rock.plural}` : '') + (depth ? `, bright down to ${formatInt(depth)} m` : '');
}

let dropping: JobKind | null = null;

function confirmDrop(k: ShopHooks, job: Job): MenuView {
  const { done, goal } = jobProgress(k.game, job);
  const back = (): void => { dropping = null; k.sound.click(); k.refresh(); };
  return {
    title: 'Drop this job?', onClose: back,
    body: [
      h('p', {}, `${describeJob(job).title}: ${done} of ${goal} done. `, job.kind === 'delivery'
        ? 'The ore stays in your bay, and you can sell it.'
        : 'You lose this progress. The job stays on the board, and you can start it again.'),
      h('button', { class: 'wide primary', key: 'keep', onClick: back }, 'Keep the job'),
      h('button', { class: 'wide', key: 'drop', onClick: () => { dropJob(k.game, job.kind); back(); } }, 'Drop the job'),
    ],
  };
}

function jobBoard(k: ShopHooks): MenuView {
  const { game: g } = k;
  refreshBoard(g);
  const leaving = g.jobs.find((job) => job.kind === dropping && job.accepted);
  if (leaving) return confirmDrop(k, leaving);
  const act = (run: () => void, sound: () => void) => (): void => { run(); sound(); k.refresh(); };
  return {
    title: 'Job board', className: 'large', onClose: k.close,
    body: [
      purse(g),
      h('div', { class: 'tiers' }, ...JOB_KINDS.map((kind) => {
        const job = g.jobs.find((j) => j.kind === kind);
        if (!job) return h('div', { class: 'tier' }, h('span', { class: 'grow' }, 'No delivery job right now', h('small', {}, 'Sell the ore in your bay, and the next one goes up.')));
        const { title, detail } = describeJob(job);
        const { done, goal } = jobProgress(g, job);
        const click = k.sound.click.bind(k.sound);
        const button = isJobReady(g, job)
          ? h('button', { class: 'primary', key: `job-${kind}`, onClick: act(() => collectJob(g, kind), k.sound.sell.bind(k.sound)) }, 'Collect')
          : job.accepted
            ? h('button', { key: `job-${kind}`, onClick: act(() => { dropping = kind; }, click) }, 'Drop')
            : h('button', { key: `job-${kind}`, onClick: act(() => acceptJob(g, kind), click) }, 'Take job');
        return h('div', { class: job.accepted ? 'tier fitted' : 'tier' },
          h('span', { class: 'grow' }, title, h('small', {}, job.accepted ? `${detail} ${done} of ${goal} done.` : detail)),
          h('span', { class: 'price' }, formatCash(job.pay)), button);
      })),
      h('p', { class: 'dim' }, 'You can take all three at once. Come back here for your pay. Offers you leave change after your next sale.'),
    ],
  };
}

let openPart: PartId = 'drill';

/** Without this, a better lamp seems to do nothing on a screen that shows fewer columns than it lights. */
function zoomHint(k: ShopHooks): HTMLElement | null {
  const light = k.hiddenLight();
  return light && h('div', { class: 'hint' },
    h('span', { class: 'grow' }, `It lights ${light.lit} tiles across. Your screen shows ${light.shown}.`),
    h('button', { key: 'show-light', onClick: () => { k.showAllLight(); k.sound.click(); k.refresh(); } }, 'Zoom out'));
}

function works(k: ShopHooks): MenuView {
  const { game: g } = k;
  const part = PARTS[openPart];
  const repair = quoteRepair(g);
  const tabs = h('div', { class: 'tabs' }, ...PART_IDS.map((id) =>
    h('button', { class: id === openPart ? 'tab on' : 'tab', key: `tab-${id}`, onClick: () => { openPart = id; k.sound.click(); k.refresh(); } },
      PARTS[id].label, h('small', {}, `Tier ${g.upgrades[id] + 1}`))));
  const tiers = h('div', { class: 'tiers' }, ...part.tiers.map((tier, i) => {
    const owned = i <= g.upgrades[openPart];
    const fitted = i === g.upgrades[openPart];
    return h('div', { class: `tier ${fitted ? 'fitted' : owned ? 'past' : ''}` },
      h('span', { class: 'tier-n' }, String(i + 1)),
      h('span', { class: 'grow' }, tier.name, h('small', {}, tierEffect(openPart, i, tier.value))),
      owned
        ? h('span', { class: 'dim' }, fitted ? 'Fitted' : '')
        : h('button', { key: `buy-${openPart}-${i}`, disabled: g.cash < tier.price, onClick: () => { if (buyPart(g, openPart, i)) k.sound.buy(); k.refresh(); } },
          formatCash(tier.price)));
  }));
  return {
    title: 'The Works', className: 'large', onClose: k.close,
    body: [
      purse(g),
      h('button', { class: 'wide', key: 'repair', disabled: repair.amount < 0.05, onClick: () => { buyRepair(g); k.sound.buy(); k.refresh(); } },
        h('span', {}, `Repair hull (${formatInt(Math.ceil(g.rig.hull))} of ${maxHull(g)})`),
        h('span', { class: 'price' }, repair.amount < 0.05 ? (g.rig.hull >= maxHull(g) ? 'No damage' : 'No cash') : formatCash(repair.cost))),
      tabs,
      h('p', { class: 'dim' }, part.blurb),
      openPart === 'lamp' ? zoomHint(k) : null,
      tiers,
    ],
  };
}

function supply(k: ShopHooks): MenuView {
  const { game: g } = k;
  return {
    title: 'Odds & Ends', className: 'large', onClose: k.close,
    body: [
      purse(g),
      h('div', { class: 'tiers' }, ...ITEM_IDS.map((id, i) => {
        const item = ITEMS[id];
        const price = itemPrice(g, id);
        const none = id === 'outpost' && g.items.outpost === 0 ? 'All built' : 'Full';
        return h('div', { class: 'tier' }, itemIcon(id),
          h('span', { class: 'grow' }, item.name, h('small', {}, item.blurb)),
          h('span', { class: 'dim' }, usesTouch() ? `${g.items[id]} held` : `${g.items[id]} held, key ${i + 1}`),
          h('button', { key: `item-${id}`, disabled: price === null || g.cash < price, onClick: () => { if (buyItem(g, id)) k.sound.buy(); k.refresh(); } },
            price === null ? none : formatCash(price)));
      })),
    ],
  };
}

function bunk(k: ShopHooks): MenuView {
  const { game: g } = k;
  const saved = k.save();
  const log = RADIO.filter((m) => g.radioLog.includes(m.id));
  return {
    title: 'Bunkhouse', className: 'large', onClose: k.close,
    body: [
      h('p', { class: saved ? 'good' : 'bad' }, saved
        ? 'Game saved. It also saves on its own at every step, so you can close the page anywhere and go on later.'
        : 'The browser refused to store the save. Check that this site may keep data.'),
      h('dl', { class: 'stats' },
        h('dt', {}, 'Time played'), h('dd', {}, formatTime(g.playTime)),
        h('dt', {}, 'Deepest point'), h('dd', {}, `${formatInt(g.deepestRow * 5)} m`),
        h('dt', {}, 'Ground dug'), h('dd', {}, `${formatInt(g.stats.tilesDug)} tiles`),
        h('dt', {}, 'Ore sold'), h('dd', {}, `${formatInt(g.stats.oreSold)} units`),
        h('dt', {}, 'Earned from ore'), h('dd', {}, formatCash(g.stats.earned)),
        h('dt', {}, 'Echoes in this run'), h('dd', {}, formatInt(g.echoes)),
        h('dt', {}, 'Outposts'), h('dd', {}, g.outposts.map((o) => `${formatInt(outpostMeters(o))} m`).join(', ') || 'None yet'),
        h('dt', {}, 'Jobs done'), h('dd', {}, `${formatInt(g.stats.jobsDone)} for ${formatCash(g.stats.jobPay)}`)),
      h('h3', {}, 'Radio log'),
      h('div', { class: 'log' }, ...log.map((m) => h('p', {}, h('strong', {}, m.from), ' ', m.text))),
    ],
  };
}

const SHOPS: Readonly<Record<BuildingId, (k: ShopHooks) => MenuView>> = { depot, jobs: jobBoard, assay, works, supply, bunk };
export const shopView = (id: BuildingId, hooks: ShopHooks): MenuView => SHOPS[id](hooks);

export function cargoView(g: Game, refresh: () => void, close: () => void): MenuView {
  return {
    title: 'Cargo bay', onClose: close,
    body: [
      h('p', {}, `${cargoUnits(g)} of ${baySize(g)} units, worth ${formatCash(cargoValue(g))}.`),
      cargoRows(g, (i) => { dropOre(g, i); refresh(); }),
    ],
  };
}
