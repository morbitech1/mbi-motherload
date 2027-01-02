import { PRICES, WORLD } from '../config';
import { AUGMENT_IDS, LENT_ON, levelAtTier, LEVEL_TIERS, PART_OF, SWITCH_SHARE, type AugmentId } from '../data/augments';
import { BOSS_KINDS } from '../data/bosses';
import type { BuildingId } from '../data/buildings';
import { MAPS } from '../data/maps';
import { GEAR } from '../data/gear';
import { ITEM_IDS, ITEMS } from '../data/items';
import { ORES, RELICS } from '../data/ores';
import { LAMP_ROWS, PART_IDS, PARTS, type PartId } from '../data/parts';
import { radioOf } from '../data/radio';
import { ROCKS } from '../data/rocks';
import { GALLERY, JOB_KINDS, JOB_LEVEL, JOB_OPENS, SURVEY, SURVEY_SHAPES, type JobKind } from '../data/jobs';
import { rulesOf } from '../sim/augments';
import { fitAugment, hasFreeChoice, isWorthChoosing, offerOf, type Offer } from '../sim/augments/fit';
import { levelOf } from '../sim/augments/level';
import { bayFor, collectGear, describeGear, describeGearProgress, gearLabel, gearPay, gearStep, tierNeeded } from '../sim/gear';
import { acceptJob, collectJob, describeJob, describeProgress, dropJob, isJobReady, isLineDone, jobLabel, opensAtMeters, refreshBoard, type Job } from '../sim/jobs';
import { outpostMeters } from '../sim/outposts';
import { collectAll, payReady } from '../sim/pay';
import {
  buyFuel, buyItem, buyPart, buyRepair, canTakeCharity, cargoValue, needsCharity, dropOre,
  isOffered, itemPrice, orePrice, quoteFuel, quoteRepair, saleValue, sellAll, takeCharity,
} from '../sim/game';
import type { HiddenLight } from '../render/scene';
import { baySize, cargoUnits, hardestHit, maxFuel, maxHull, type Game } from '../sim/state';
import { formatCash, formatInt, formatMeters, formatTime, pick } from '../util';
import { augmentIcon, howToOpen, levelText } from './augments';
import { byId, h } from './dom';
import { itemIcon, oreIcon, partIcon, relicIcon } from './icons';
import type { MenuView } from './menu';
import { usesTouch } from './touch';

/** Each visit to a building has its own. */
export interface ShopHooks {
  readonly game: Game;
  readonly refresh: () => void;
  readonly close: () => void;
  readonly save: () => boolean;
  readonly achievementsButton: () => HTMLElement;
  readonly sound: { click(): void; buy(): void; sell(): void };
  /** For a click that changes what the same button does next, on a page that stays. */
  readonly ignoreSecondClick: () => void;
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
    // On a phone, one of them opens under the finger that tapped the rig.
    return h('button', { class: `wide ${primary ? 'primary' : ''}`, key, always: true, disabled: quote.amount < 0.05, onClick: buy(liters) },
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
        ? h('button', { class: 'wide', key: 'charity', always: true, onClick: () => { takeCharity(g); k.sound.click(); k.refresh(); } },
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
      h('button', { class: 'wide primary', key: 'sell', always: true, disabled: total === 0, onClick: () => { sellAll(g); k.sound.sell(); k.refresh(); } },
        h('span', {}, 'Sell everything'), h('span', { class: 'price' }, formatCash(total))),
    ],
  };
}

let dropping: JobKind | null = null;

const NEXT_OFFER = 'It is never a better deal than this one, and it only pays more if you have gone deeper or bought parts since.';

function confirmDrop(k: ShopHooks, job: Job): MenuView {
  const back = (): void => { dropping = null; k.sound.click(); k.refresh(); };
  return {
    title: 'Drop this job?', onClose: back,
    body: [
      h('p', {}, `${describeJob(job).title}: ${describeProgress(k.game, job)} done. `, job.kind === 'delivery'
        ? 'The ore stays in your bay, and you can sell it. Once the bay is empty, the board offers the same level again. '
        : 'You lose this progress. The board then offers the same level in another place. ', NEXT_OFFER),
      h('button', { class: 'wide primary', key: 'keep', onClick: back }, 'Keep the job'),
      h('button', { class: 'wide', key: 'drop', onClick: () => { dropJob(k.game, job.kind); back(); } }, 'Drop the job'),
    ],
  };
}

interface JobTexts {
  readonly title: string;
  readonly detail: string;
  readonly progress: string;
}

const FULL_BAY = { cargo: ORES.map(() => 99) };
const jobTexts = (job: Job): JobTexts => ({ ...describeJob(job), progress: describeProgress(FULL_BAY, job) });
const lastRow = WORLD.soilRows - 1;
const longestName = ORES.reduce((best, ore, i) => (ore.name.length > pick(ORES, best).name.length ? i : best), 0);
const biggest = { pay: 0, accepted: true };

const NO_DELIVERY: JobTexts = { title: 'No delivery job right now', detail: 'Sell the ore in your bay, and the next one goes up.', progress: '' };
const closedTexts = (meters: number): JobTexts => ({ title: `Opens at ${formatMeters(meters)}`, detail: 'Go that deep once, and the next job goes up.', progress: '' });
const finishedTexts = (count: number): JobTexts => ({ title: `All ${count} jobs done`, detail: 'There is no more work of this kind in this run.', progress: '' });
const FINISHED = finishedTexts(JOB_LEVEL.max);

/** The longest texts a row can ever show. They hold its place, so the board keeps its size when a job changes. */
const LONGEST_TEXTS: Readonly<Record<JobKind, readonly JobTexts[]>> = {
  delivery: [
    NO_DELIVERY,
    jobTexts({ ...biggest, kind: 'delivery', ore: longestName, units: 20 }),
    ...ORES.flatMap((_, ore) => {
      const job = { ...biggest, kind: 'delivery', ore: longestName, units: 20, second: { ore, units: 20 } } as const;
      return [jobTexts(job), jobTexts({ ...job, place: { fromRow: lastRow, side: 'right', found: [99, 99] } })];
    }),
  ],
  survey: SURVEY_SHAPES.map((shape) => jobTexts({
    ...biggest, kind: 'survey', shape, markers: Array.from({ length: SURVEY.markers[1] }, (_, i) => ({ x: i, row: lastRow - i, reached: true })),
  })),
  gallery: [jobTexts({
    ...biggest, kind: 'gallery', fromRow: lastRow - GALLERY.rows, tiles: 50, dug: 50, width: WORLD.width, columns: Array.from({ length: WORLD.width }, (_, x) => x),
  })],
};

const NOT_TAKEN = 'Not taken';
/** For a delivery from one part of the map. */
const NOT_TAKEN_YET = 'Not taken. Only new ore counts.';
const needs = (tier: string): string => `Needs the ${tier}`;
const DONE = 'Done. Collect your pay.';
const TAKE = 'Take job';
const COLLECT = 'Collect';

/** Something in a place that is large enough for each of the others too. */
function roomy(className: string, shown: HTMLElement, others: readonly HTMLElement[]): HTMLElement {
  for (const other of others) {
    other.className = 'ghost';
    other.setAttribute('aria-hidden', 'true');
  }
  return h('span', { class: `roomy ${className}` }, shown, ...others);
}

const line = (text: string): HTMLElement => h('span', {}, text);
const lines = (texts: readonly string[]): HTMLElement[] => [...new Set(texts)].map(line);
/** The title and the text below it share one place, so a short title leaves no gap. */
const work = ({ title, detail }: JobTexts): HTMLElement => h('span', {}, h('span', { class: 'offer-title' }, title), h('span', { class: 'offer-detail' }, detail));

interface OfferRow {
  readonly label: string;
  readonly texts: JobTexts;
  readonly pay: string;
  readonly button?: HTMLElement;
  /** Holds the place of the button while there is nothing to press. */
  readonly noButton: string;
  readonly taken: boolean;
}

/** A row of the board, with room for all the other texts it can show. */
function offerRow({ label, texts, pay, button, noButton, taken }: OfferRow, others: readonly JobTexts[]): HTMLElement {
  return h('div', { class: taken ? 'offer taken' : 'offer' },
    h('span', { class: 'offer-top' }, h('span', { class: 'offer-level' }, label), h('span', { class: 'price' }, pay)),
    roomy('offer-work', work(texts), [...new Map(others.map((t) => [t.title + t.detail, t])).values()].map(work)),
    roomy('offer-progress', line(texts.progress), lines([DONE, ...others.map((t) => t.progress)])),
    button ?? h('button', { class: 'ghost', disabled: true }, noButton));
}

function jobRow(k: ShopHooks, kind: JobKind): HTMLElement {
  const { game: g } = k;
  const label = jobLabel(g, kind);
  const deepest = Math.max(...JOB_OPENS[kind]) * WORLD.metersPerRow;
  const others = [...LONGEST_TEXTS[kind], FINISHED, closedTexts(deepest), { ...FINISHED, progress: NOT_TAKEN },
    ...(kind === 'delivery' ? [{ ...FINISHED, progress: NOT_TAKEN_YET }] : [])];
  const job = g.jobs.find((j) => j.kind === kind);
  if (!job) {
    const closed = opensAtMeters(g, kind);
    const texts = isLineDone(g, kind) ? FINISHED : closed === null ? NO_DELIVERY : closedTexts(closed);
    return offerRow({ label, texts, pay: '', taken: false, noButton: TAKE }, others);
  }
  const act = (run: () => void, sound: () => void) => (): void => { run(); sound(); k.refresh(); };
  const click = k.sound.click.bind(k.sound);
  const ready = isJobReady(g, job);
  const button = ready
    ? h('button', { class: 'primary', key: `job-${kind}`, onClick: act(() => collectJob(g, kind), k.sound.sell.bind(k.sound)) }, COLLECT)
    : job.accepted
      ? h('button', { key: `job-${kind}`, onClick: act(() => { dropping = kind; }, click) }, 'Drop')
      : h('button', { key: `job-${kind}`, onClick: act(() => acceptJob(g, kind), click) }, TAKE);
  const progress = ready ? DONE : job.accepted ? describeProgress(g, job) : job.kind === 'delivery' && job.place ? NOT_TAKEN_YET : NOT_TAKEN;
  return offerRow({ label, texts: { ...describeJob(job), progress }, pay: formatCash(job.pay), button, noButton: TAKE, taken: job.accepted }, others);
}

/** Every text that the row of a part can show. */
const gearTexts = (id: PartId): readonly JobTexts[] => [
  finishedTexts(GEAR[id].length),
  ...GEAR[id].flatMap((step, i) => {
    const texts = describeGear(step);
    const bay = step.goal.kind === 'lift' ? bayFor(step.goal.units) : null;
    // Which hull a shield job waits for also depends on the shield and the upgrades of the driver.
    const waits = [pick(PARTS[id].tiers, i), ...(bay ? [bay] : []), ...(step.goal.kind === 'heat' ? PARTS.hull.tiers : [])];
    return [describeGearProgress(step, Infinity), ...waits.map(({ name }) => needs(name))].map((progress) => ({ ...texts, progress }));
  }),
];

function gearRow(k: ShopHooks, id: PartId): HTMLElement {
  const { game: g } = k;
  const label = gearLabel(g, id);
  const step = gearStep(g, id);
  if (!step) return offerRow({ label, texts: finishedTexts(GEAR[id].length), pay: '', taken: false, noButton: COLLECT }, gearTexts(id));
  const { count, ready } = g.gear[id];
  const tier = tierNeeded(g, id);
  const progress = ready ? DONE : tier === null ? describeGearProgress(step, count) : needs(tier);
  const collect = (): void => { collectGear(g, id); k.sound.sell(); k.refresh(); };
  return offerRow({
    label, texts: { ...describeGear(step), progress }, pay: formatCash(gearPay(g, id)), taken: tier === null, noButton: COLLECT,
    ...(ready && { button: h('button', { class: 'primary', key: `gear-${id}`, onClick: collect }, COLLECT) }),
  }, gearTexts(id));
}

const HOW_JOBS_WORK = `Each kind has ${JOB_LEVEL.max} levels that grow with your depth, and each pays once. Take all three, and come back here for your pay. Offers you leave move after your next sale.`;
const ALL_DONE = `You have done all ${JOB_KINDS.length * JOB_LEVEL.max} of these jobs. Nothing more goes up here in this run.`;

function jobBoard(k: ShopHooks): MenuView {
  const { game: g } = k;
  const isAllDone = JOB_KINDS.every((kind) => isLineDone(g, kind));
  refreshBoard(g);
  const leaving = g.jobs.find((job) => job.kind === dropping && job.accepted);
  if (leaving) return confirmDrop(k, leaving);
  const total = payReady(g);
  return {
    title: 'Job board', className: 'job-board', onClose: k.close,
    body: [
      h('div', { class: 'shop-top' }, purse(g),
        // It stays while there is nothing to collect, so the board keeps its size.
        h('button', { class: 'wide primary', key: 'collect-all', disabled: total === 0, onClick: () => { collectAll(g); k.sound.sell(); k.refresh(); } },
          h('span', {}, 'Collect all'), h('span', { class: 'price' }, formatCash(total)))),
      h('div', { class: 'offers' }, ...JOB_KINDS.map((kind) => jobRow(k, kind))),
      h('p', { class: 'dim' }, roomy('', line(isAllDone ? ALL_DONE : HOW_JOBS_WORK), [line(HOW_JOBS_WORK)])),
      h('div', { class: 'gear-head' },
        h('h3', {}, 'Jobs for your equipment'),
        h('p', { class: 'dim' }, 'You do not take these. Most count what you do in one trip, once you are back in town.')),
      h('div', { class: 'offers gear' }, ...PART_IDS.map((id) => gearRow(k, id))),
    ],
  };
}

/** Where a player is in the Works. */
interface WorksPlace {
  /** The part that shows its details. */
  open: PartId | null;
  /** The part whose row had the last press. */
  last: PartId;
}
/** Each visit begins with all details closed. */
const worksPlaces = new WeakMap<ShopHooks, WorksPlace>();

/** The rock that a drill cuts from this tier on, for example ", also cuts boulders". */
function newRock(id: PartId, tier: number): string {
  const rock = id === 'drill' ? ROCKS.find((r) => r.minDrill === tier) : undefined;
  return rock ? `, also cuts ${rock.plural}` : '';
}

/** For example "2.5x cut, also cuts boulders." */
function tierEffect(id: PartId, tier: number): string {
  const { describe, tiers } = PARTS[id];
  const depth = id === 'lamp' ? `, bright down to ${formatMeters(pick(LAMP_ROWS, tier).bright * WORLD.metersPerRow)}` : '';
  return `${describe(pick(tiers, tier).value)}${newRock(id, tier)}${depth}.`;
}

/** A share alone hides that a hull can take no more hits with one tier of the shield than with the one before. */
function hitEffect(g: Game): string {
  const [hit, hull] = [hardestHit(g, g.upgrades.cooling), maxHull(g)];
  return ` A hard hit of a boss costs ${Math.round(hit)} ${hit < hull ? `of your ${hull} hull` : `hull, and you have ${hull}`}.`;
}

/** What the next tier does for the augment that is on the part, or nothing if that stays as strong as it is. */
function augmentGain(g: Game, part: PartId): string {
  const id = g.augments?.fitted[part];
  const level = levelAtTier(g.upgrades[part] + 1);
  return id !== undefined && level > levelOf(g, id) ? ` ${rulesOf(id).name}: ${levelText(id, level - 1)}.` : '';
}

/** What a part does now, and what the next tier brings. */
function partEffect(g: Game, id: PartId): HTMLElement {
  const tier = g.upgrades[id];
  const next = PARTS[id].tiers[tier + 1];
  const isShield = id === 'cooling';
  return h('small', { class: 'part-effect' },
    h('span', {}, `Now: ${tierEffect(id, tier)}${isShield ? hitEffect(g) : ''}`),
    ...(next ? [' ', h('span', {}, `Next: ${next.name}, ${tierEffect(id, tier + 1)}${isShield ? ` Then it costs ${Math.round(hardestHit(g, tier + 1))}.` : ''}${augmentGain(g, id)}`)] : []));
}

/** The tiers that the row does not name yet, or null. The radio, a rock, and the job board can name one of them long before the driver gets there. */
function laterTiers(g: Game, id: PartId): HTMLElement | null {
  const from = g.upgrades[id] + 2;
  const later = PARTS[id].tiers.slice(from).map(({ name, price }, i) => h('span', {}, `Tier ${from + i + 1}: ${name}${newRock(id, from + i)}, ${formatCash(price)}.`));
  return later.length === 0 ? null : h('p', { class: 'dim later-tiers' }, 'After that:', ...later.flatMap((tier) => [' ', tier]));
}

/** Without this, a better lamp seems to do nothing on a screen that shows fewer columns than it lights. */
function zoomHint(k: ShopHooks, place: WorksPlace): HTMLElement | null {
  const light = k.hiddenLight();
  return light && h('div', { class: 'hint' },
    h('span', { class: 'grow' }, `It lights ${light.lit} tiles across. Your screen shows ${light.shown}.`),
    h('button', { key: 'show-light', onClick: () => { place.last = 'lamp'; k.showAllLight(); k.sound.click(); k.refresh(); } }, 'Zoom out'));
}

/** The end of the row of an augment: a button, or why there is none. */
function offerEnd(k: ShopHooks, place: WorksPlace, id: AugmentId, offer: Offer): HTMLElement {
  const { game: g } = k;
  const fit = (): void => {
    place.last = PART_OF[id];
    if (fitAugment(g, id)) k.sound.buy();
    k.refresh();
  };
  const note = (text: string): HTMLElement => h('span', { class: 'dim' }, text);
  switch (offer.kind) {
    case 'fitted': return note('Fitted');
    case 'unbuilt': return note('Not built yet');
    case 'closed': return note('Not open yet');
    case 'early': return note(`From tier ${LEVEL_TIERS[0] + 1}`);
    case 'sale': return h('button', { key: `fit-${id}`, disabled: g.cash < offer.price, onClick: fit },
      offer.price > 0 ? formatCash(offer.price) : 'Choose');
    default: {
      const _exhaustive: never = offer;
      return _exhaustive;
    }
  }
}

/** What else there is to say about an augment in this run, or null. */
function augmentNote(g: Game, id: AugmentId, offer: Offer): HTMLElement | null {
  if (offer.kind === 'closed') return h('small', {}, howToOpen(id, (map) => BOSS_KINDS.indexOf(map) <= g.beatenBefore));
  if (offer.kind !== 'fitted') {
    if (!LENT_ON[g.boss.kind].includes(id)) return null;
    const more = isWorthChoosing(g, id) ? 'Choose it here to make it stronger.' : `That is as strong as at tier ${LEVEL_TIERS[0] + 1}, so a choice pays off from tier ${LEVEL_TIERS[1] + 1} on.`;
    return h('small', { class: 'good' }, `You have it on loan in ${MAPS[g.boss.kind].place}. ${more}`);
  }
  if (g.augments?.brought !== id) return null;
  if (g.upgrades[PART_OF[id]] < LEVEL_TIERS[0]) return h('small', { class: 'good' }, `You brought it along. It is as strong as at tier ${LEVEL_TIERS[0] + 1} already.`);
  const hasOther = AUGMENT_IDS.some((other) => PART_OF[other] === PART_OF[id] && isWorthChoosing(g, other));
  return h('small', { class: 'good' }, `You brought it along.${hasOther ? ' If you want the other one, that is free the first time.' : ''}`);
}

/** The two augments of a part. A run without augments shows nothing. */
function augmentRows(k: ShopHooks, place: WorksPlace, part: PartId): readonly HTMLElement[] {
  const { game: g } = k;
  const offers = AUGMENT_IDS.filter((id) => PART_OF[id] === part).flatMap((id) => {
    const offer = offerOf(g, id);
    return offer ? [{ id, offer }] : [];
  });
  if (offers.length === 0) return [];
  // In the first runs of a driver, both can be closed.
  const canChoose = offers.some(({ offer }) => offer.kind === 'sale' || offer.kind === 'early');
  const rows = offers.map(({ id, offer }) => {
    const { name, blurb, built } = rulesOf(id);
    const now = levelOf(g, id) - 1;
    return h('div', { class: offer.kind === 'fitted' ? 'tier augment fitted' : 'tier augment' }, augmentIcon(id),
      h('span', { class: 'grow' }, name, h('small', {}, blurb),
        ...LEVEL_TIERS.map((from, i) => h('small', i === now ? { class: 'now' } : {}, `Tier ${from + 1}${i === now ? ', active' : ''}: ${built === 0 ? rulesOf(id).levels[i] : levelText(id, i)}`)),
        augmentNote(g, id, offer)),
      offerEnd(k, place, id, offer));
  });
  return [
    h('h3', {}, canChoose ? 'Choose one augment' : 'Augments'),
    h('p', { class: 'dim' }, !canChoose ? 'What you open counts from your next run on.' : `The first choice for each part is free, from tier ${LEVEL_TIERS[0] + 1} on. After that, a switch costs ${Math.round(SWITCH_SHARE * 100)}% of the price of the tier.`),
    h('div', { class: 'tiers' }, ...rows),
  ];
}

/** Shows the augment that is on a part, and opens and closes the details of that part. */
function detailsButton(k: ShopHooks, place: WorksPlace, id: PartId): HTMLElement {
  const { game: g } = k;
  const { label } = PARTS[id];
  const fitted = g.augments?.fitted[id];
  const isFree = hasFreeChoice(g, id);
  const toggle = (): void => {
    place.open = place.open === id ? null : id;
    place.last = id;
    k.sound.click();
    k.ignoreSecondClick(); // The page can scroll, and another button comes under the pointer.
    k.refresh();
    // The details of a low row would open out of view.
    const part = byId('screen').querySelector('.part.open');
    part?.scrollIntoView({ block: 'nearest' });
    // On a phone, they can be taller than the page. Then that can show only their end, and not the row.
    part?.querySelector('.part-row')?.scrollIntoView({ block: 'nearest' });
  };
  const mark = h('span', { class: 'free-choice' }, '!');
  mark.setAttribute('aria-hidden', 'true'); // The title says it.
  return h('button', {
    class: 'part-augment', key: `augment-${id}`, expanded: place.open === id, onClick: toggle,
    title: g.augments === null ? `About the ${label.toLowerCase()}` : `${label}: ${isFree ? 'you can choose an augment for free' : fitted ? rulesOf(fitted).name : 'no augment'}`,
  }, g.augments === null ? 'About' : fitted ? augmentIcon(fitted) : h('span', { class: 'no-augment' }, 'Augment'), isFree ? mark : null);
}

/** A part on a single line. Its details open below that. */
function partRow(k: ShopHooks, place: WorksPlace, id: PartId): HTMLElement {
  const { game: g } = k;
  const { label, blurb, tiers } = PARTS[id];
  const tier = g.upgrades[id];
  const next = tiers[tier + 1];
  const isOpen = place.open === id;
  const buy = (): void => {
    place.last = id;
    if (buyPart(g, id)) {
      k.sound.buy();
      k.ignoreSecondClick(); // The same button sells the next tier now, for several times as much.
    }
    k.refresh();
  };
  return h('div', { class: isOpen ? 'part open' : 'part' },
    h('div', { class: 'part-row' },
      h('div', { class: 'part-face' }, partIcon(id), h('span', { class: 'part-tier' }, h('small', {}, 'Tier '), String(tier + 1))),
      h('span', { class: 'part-name' }, label, ' ', h('span', { class: 'dim' }, pick(tiers, tier).name)),
      partEffect(g, id),
      detailsButton(k, place, id),
      next
        ? h('button', { class: 'part-buy', key: `buy-${id}`, title: `Buy the ${next.name}`, disabled: g.cash < next.price, onClick: buy }, formatCash(next.price))
        : h('span', { class: 'part-buy good' }, 'Complete')),
    id === 'lamp' ? zoomHint(k, place) : null,
    isOpen ? h('div', { class: 'part-details' }, h('p', { class: 'dim' }, blurb), laterTiers(g, id), ...augmentRows(k, place, id)) : null);
}

function works(k: ShopHooks): MenuView {
  const { game: g } = k;
  const place: WorksPlace = worksPlaces.get(k) ?? { open: null, last: 'drill' };
  worksPlaces.set(k, place);
  const repair = quoteRepair(g);
  return {
    title: 'The Works', className: 'works', onClose: k.close,
    // Also for when the button with the focus turns gray or goes away. Enter never buys anything there.
    startsOn: `augment-${place.last}`,
    body: [
      h('div', { class: 'shop-top' }, purse(g),
        h('button', { class: 'wide', key: 'repair', disabled: repair.amount < 0.05, onClick: () => { buyRepair(g); k.sound.buy(); k.refresh(); } },
          h('span', {}, `Repair hull (${formatInt(Math.ceil(g.rig.hull))} of ${maxHull(g)})`),
          h('span', { class: 'price' }, repair.amount < 0.05 ? (g.rig.hull >= maxHull(g) ? 'No damage' : 'No cash') : formatCash(repair.cost)))),
      h('div', { class: 'parts' }, ...PART_IDS.map((id) => partRow(k, place, id))),
    ],
  };
}

function supply(k: ShopHooks): MenuView {
  const { game: g } = k;
  return {
    title: 'Odds & Ends', className: 'large', onClose: k.close,
    body: [
      purse(g),
      h('div', { class: 'tiers' }, ...ITEM_IDS.filter((id) => isOffered(g, id)).map((id) => {
        const item = ITEMS[id];
        const price = itemPrice(g, id);
        const none = id === 'outpost' && g.items.outpost === 0 ? 'All built' : 'Full';
        return h('div', { class: 'tier' }, itemIcon(id),
          h('span', { class: 'grow' }, item.name, h('small', {}, item.blurb)),
          h('span', { class: 'dim' }, usesTouch() ? `${g.items[id]} held` : `${g.items[id]} held, key ${ITEM_IDS.indexOf(id) + 1}`),
          h('button', { key: `item-${id}`, disabled: price === null || g.cash < price, onClick: () => { if (buyItem(g, id)) k.sound.buy(); k.refresh(); } },
            price === null ? none : formatCash(price)));
      })),
    ],
  };
}

function bunk(k: ShopHooks): MenuView {
  const { game: g } = k;
  const saved = k.save();
  const log = radioOf(g).filter((m) => m.trigger.kind !== 'shield' && g.radioLog.includes(m.id));
  return {
    title: 'Bunkhouse', className: 'large', onClose: k.close,
    body: [
      h('p', { class: saved ? 'good' : 'bad' }, saved
        ? 'Game saved. It also saves on its own at every step, so you can close the page anywhere and go on later.'
        : 'The browser refused to store the save. Check that this site may keep data.'),
      h('dl', { class: 'stats' },
        h('dt', {}, 'Time played'), h('dd', {}, formatTime(g.playTime)),
        h('dt', {}, 'Deepest point'), h('dd', {}, formatMeters(g.deepestRow * 5)),
        h('dt', {}, 'Ground dug'), h('dd', {}, `${formatInt(g.stats.tilesDug)} tiles`),
        h('dt', {}, 'Ore sold'), h('dd', {}, `${formatInt(g.stats.oreSold)} units`),
        h('dt', {}, 'Earned from ore'), h('dd', {}, formatCash(g.stats.earned)),
        h('dt', {}, 'Echoes in this run'), h('dd', {}, formatInt(g.echoes)),
        h('dt', {}, 'Outposts'), h('dd', {}, g.outposts.map((o) => formatMeters(outpostMeters(o))).join(', ') || 'None yet'),
        h('dt', {}, 'Jobs done'), h('dd', {}, `${formatInt(g.stats.jobsDone)} for ${formatCash(g.stats.jobPay)}`)),
      k.achievementsButton(),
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
