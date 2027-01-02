import { FUSE_SECONDS, MAX_ITEM_STACK, PRICES, RIG, SIGHT, TREMOR, WORLD } from '../config';
import { bossName } from '../data/bosses';
import { ITEMS, type ItemId } from '../data/items';
import { hasMove } from '../data/moves';
import { ORES, RELICS } from '../data/ores';
import { PARTS, type PartId } from '../data/parts';
import { perkValue } from '../data/perks';
import { radioOf, SHIELD_NEWS, type RadioMessage, type RadioTrigger } from '../data/radio';
import type { Rock } from '../data/rocks';
import { CEILING, isInArena } from './arena';
import { levelOf } from './augments/level';
import { isGearDone, openGear, stepGear } from './gear';
import { heldForDelivery, isLineDone, noteDepth, noteThrown, stepJobs } from './jobs';
import { blastBoss, chargeLimit, chargePlatforms, hasGlass, isBossBait, isHalfBeaten, isOnLastJaw, makeNoise, stepBoss, wouldWasteCharge } from './boss';
import { forkProblem, strikeFork } from './choir';
import { followDeparture } from './departure';
import { pullOn } from './flip';
import { dropKeeper, READ_HALF, signOf } from './keeper';
import { buildOutpost, isOutpostCell, kitPrice, outpostProblem } from './outposts';
import { stepPitch } from './pitch';
import { bump, isInGround, landing, placeRig, rideHome, stepRig } from './rig';
import { inChamber, lampPower, lightOf, look, sightAt } from './sight';
import { cargoUnits, hasWon, isThin, maxFuel, maxHull, rigRow, type Charge, type Controls, type Game } from './state';
import { CELL, tileOf } from './tiles';
import { standsInTown } from './trip';
import { getCell, openWaysHome, setCell } from './world';

// ---- Radio -----------------------------------------------------------------

function sendRadio(g: Game, matches: (t: RadioTrigger) => boolean): void {
  for (const message of radioOf(g)) if (matches(message.trigger) && !g.radioLog.includes(message.id)) send(g, message);
}

function send(g: Game, message: RadioMessage): void {
  g.radioLog.push(message.id);
  g.cash += message.bonus ?? 0;
  g.events.push({ kind: 'radio', message });
}

/** Messages about moves that the driver has and has not heard of in this run. A run with augments has no such messages. */
const newMoves = (g: Game): readonly RadioMessage[] =>
  radioOf(g).filter(({ id, trigger }) => trigger.kind === 'move' && hasMove(g.bossesBeaten, trigger.move) && !g.radioLog.includes(id));

/** The word about the shield, for a run whose boss hits harder than before and whose driver does not know. */
const shieldNews = (g: Game): RadioMessage | null => (isThin(g) && g.boss.mode !== 'fallen' && !g.radioLog.includes(SHIELD_NEWS.id) ? SHIELD_NEWS : null);

const isInFight = (g: Game): boolean => g.boss.mode === 'fighting' && isInArena(g);

/** The same in the middle of a fight. There the panel of the radio could cover a sign, so the pause menu says it, and nothing moves meanwhile. */
export const newsInFight = (g: Game): RadioMessage | null => (isInFight(g) ? shieldNews(g) : null);

/** Seconds between two messages about augments. Each stays on the screen for about 10, and a rich driver can choose 7 at once. */
const NEWS_SECONDS = 12;

/**
 * Says something about an augment, the first time that the rig has it at this level. It waits until the rig is below ground, because the
 * driver reads the first message of the run in town.
 */
function tellAboutAugments(g: Game, dt: number): void {
  if (g.playTime % NEWS_SECONDS >= dt || !g.augments || rigRow(g) <= 0 || isInFight(g)) return;
  const news = radioOf(g).find(({ id, trigger: t }) => {
    if (t.kind !== 'augment' || g.radioLog.includes(id)) return false;
    const level = levelOf(g, t.id);
    return level >= t.from && level <= t.to;
  });
  if (news) send(g, news);
}

/** The first message of a run. It has a word about the moves of the driver, so the long message about them only goes into the log. */
export function startRadio(g: Game): void {
  sendRadio(g, (t) => t.kind === 'start');
  if (g.augments?.brought) sendRadio(g, (t) => t.kind === 'brought');
  g.radioLog.push(...newMoves(g).map(({ id }) => id));
  heardRadio(g, SHIELD_NEWS); // This run never had anything else.
}

/** Tells about the shield, or a move, that came into the game after this run had started. It comes again in the next session, until `heardRadio`. */
export function resumeRadio(g: Game): void {
  if (g.status.kind !== 'active') return;
  const news = isInFight(g) ? null : shieldNews(g);
  if (news) g.events.push({ kind: 'radio', message: news });
  g.events.push(...newMoves(g).map((message) => ({ kind: 'radio', message }) as const));
}

/** The driver had the time to read a message. The others are in the log since they were sent. */
export function heardRadio(g: Game, { id }: RadioMessage): void {
  if (!g.radioLog.includes(id)) g.radioLog.push(id);
}

// ---- Charges and tremors ----------------------------------------------------

/** Clears a square, and one more tile straight the way it falls, so the smallest charge gets through a whole shelf that it lies on. */
function explode(g: Game, charge: Charge): void {
  const { x, y, radius, bossDamage, maxRock, seenBelow } = charge;
  const pull = pullOn(g, charge);
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let held: Rock | null = null;
  // The rows go by the fall, from the one behind the charge to the last one ahead of it.
  for (let i = -radius; i <= radius + 1; i++) {
    const ty = cy + pull * i;
    const reach = i > radius ? 0 : radius;
    for (let tx = cx - reach; tx <= cx + reach; tx++) {
      const tile = tileOf(getCell(g.world, tx, ty));
      if (tile.kind === 'foundation' || (ty < CEILING && hasGlass(g))) continue;
      if (tile.kind === 'rock' && tile.index > maxRock) {
        held = tile.rock;
        continue;
      }
      setCell(g.world, tx, ty, CELL.empty);
    }
  }
  g.events.push({ kind: 'explosion', x, y, radius });
  if (held) g.events.push({ kind: 'rockHeld', rock: held });
  blastBoss(g, x, y, radius, bossDamage, seenBelow);
  if (y <= seenBelow) makeNoise(g, 'blast', x, cy + radius + 1);
}

/** Lets a charge fall the way the rig does, and says whether it lies on something. */
function dropCharge(g: Game, charge: Charge, dt: number): boolean {
  // The rig can set one while it digs, and then the charge stays in the ground until the hole is open.
  if (isInGround(g, charge.x, charge.y, false)) return true;
  const pull = pullOn(g, charge);
  const feet = charge.y + pull * RIG.halfHeight;
  charge.vy = Math.min(RIG.terminalFall, charge.vy * pull + RIG.gravity * dt) * pull;
  const way = charge.vy * dt;
  const end = way * pull >= 0 ? landing(g, charge.x, feet, feet + way, chargePlatforms(g.boss, charge.x, pull), pull) : null;
  // It still flies the other way for a moment after gravity turned over.
  const y = way * pull < 0 ? bump(g, charge.x, charge.y + way, pull) : null;
  charge.on = end ? pull : null;
  if (end) Object.assign(charge, { y: end.row - pull * RIG.halfHeight, vy: 0 });
  else if (y !== null) Object.assign(charge, { y, vy: 0 });
  else charge.y += way;
  // The sky ends here for the rig too.
  if (charge.y < -WORLD.skyCeiling) Object.assign(charge, { y: -WORLD.skyCeiling, vy: 0 });
  return end !== null;
}

function stepCharges(g: Game, dt: number): void {
  for (const charge of [...g.charges]) {
    const isLying = dropCharge(g, charge, dt);
    // In the air, nothing holds the fuse up.
    if (!isLying || !isBossBait(g, charge)) charge.fuse = Math.max(0, charge.fuse - dt);
    if (charge.fuse > 0) continue;
    g.charges.splice(g.charges.indexOf(charge), 1);
    explode(g, charge);
  }
}

/**
 * The cells that no tremor may fill. The shortest way home can lead through a cave that the driver never saw in
 * the dark. Then the shortest one over seen ground stays open too, or the rig would seem to be buried.
 */
function waysToKeep(g: Game): ReadonlySet<number> {
  const light = lightOf(g);
  const waysOver = (isKnown?: (x: number, y: number) => boolean): ReadonlySet<number> =>
    openWaysHome(g.world, Math.floor(g.rig.x), Math.floor(g.rig.y), (x, y) => isOutpostCell(g, x, y), isKnown);
  return new Set([...waysOver(), ...waysOver((x, y) => sightAt(g, x, y, light) !== 'unseen')]);
}

/** Fills some open cells back in. Cells near the rig and in the chamber stay open. */
export function tremor(g: Game): void {
  const { world, rig } = g;
  const last = Math.min(world.soilRows - 3, g.deepestRow + 8);
  const waysHome = waysToKeep(g);
  for (let y = 3; y <= last; y++) {
    for (let x = 0; x < world.width; x++) {
      if (getCell(world, x, y) !== CELL.empty || g.rng() >= TREMOR.refillChance) continue;
      if (Math.hypot(x + 0.5 - rig.x, y + 0.5 - rig.y) <= TREMOR.safeRadius || waysHome.has(y * world.width + x) || isOutpostCell(g, x, y)) continue;
      setCell(world, x, y, CELL.soil);
    }
  }
  g.tremorLeft = TREMOR.duration;
  g.events.push({ kind: 'tremor' });
  sendRadio(g, (t) => t.kind === 'tremor');
}

function stepTremor(g: Game, dt: number): void {
  g.tremorLeft = Math.max(0, g.tremorLeft - dt);
  if (g.deepestRow < TREMOR.minDeepestRow || g.boss.mode === 'fighting') return;
  g.tremorIn -= dt;
  if (g.tremorIn > 0) return;
  g.tremorIn = TREMOR.minGap + g.rng() * (TREMOR.maxGap - TREMOR.minGap);
  tremor(g);
}

// ---- Main step ---------------------------------------------------------------

export function step(g: Game, input: Controls, dt: number): void {
  if (g.status.kind === 'wrecked') return;
  if (hasWon(g)) {
    // The driver can still move and look around until the story comes.
    stepRig(g, input, dt);
    look(g);
    stepCharges(g, dt);
    if (g.boss.kind === 'keeper') dropKeeper(g.boss, dt);
    return;
  }
  g.playTime += dt;
  const { trip } = g;
  const wasInTown = standsInTown(g);
  stepRig(g, input, dt);
  followDeparture(g, trip, wasInTown);
  look(g);
  if (lampPower(g) < SIGHT.tellBelow && !inChamber(g)) sendRadio(g, (t) => t.kind === 'dark');
  if (g.echoes > 0) sendRadio(g, (t) => t.kind === 'echo');
  stepJobs(g);
  stepCharges(g, dt);
  const before = g.boss.mode;
  stepBoss(g, input.down, dt);
  if (before === 'asleep' && g.boss.mode === 'fighting') sendRadio(g, (t) => t.kind === 'bossWakes');
  if (g.boss.kind === 'keeper' && g.boss.attack.kind === 'windup' && g.boss.isNew) {
    const sign = signOf(g.boss.attack);
    sendRadio(g, (t) => t.kind === 'bossSign' && t.sign === sign);
  }
  const isReading = g.boss.kind === 'keeper' && g.boss.reading > 0;
  if (g.boss.mode === 'fighting' && !g.boss.saidHalf && isHalfBeaten(g) && !isReading) {
    g.boss.saidHalf = true;
    if (g.boss.kind === 'keeper') g.boss.reading = READ_HALF;
    sendRadio(g, (t) => t.kind === 'bossHalf');
  }
  // It comes once, so it does not go out with the hit that ends the fight. Nobody would see it then.
  if (g.status.kind === 'active' && g.events.some((event) => event.kind === 'caught' && event.isUnderRoof)) sendRadio(g, (t) => t.kind === 'bossRoof');
  if (g.boss.mode === 'fighting' && isOnLastJaw(g)) sendRadio(g, (t) => t.kind === 'bossLast');
  if (hasWon(g)) {
    sendRadio(g, (t) => t.kind === 'bossFalls');
    return;
  }
  stepTremor(g, dt);
  if (g.status.kind === 'active') { stepGear(g); stepPitch(g, dt); tellAboutAugments(g, dt); }
  sendRadio(g, (t) => (t.kind === 'jobsDone' && isLineDone(g, t.job)) || (t.kind === 'gearDone' && isGearDone(g, t.part)));
  const row = rigRow(g);
  noteDepth(g, row);
  sendRadio(g, (t) => t.kind === 'depth' && row >= t.row
    && (t.drill === undefined || (g.upgrades.drill >= t.drill && g.boss.mode !== 'fallen')));
}

// ---- Items -------------------------------------------------------------------

export function useItem(g: Game, id: ItemId): boolean {
  if (g.status.kind !== 'active') return false;
  const refuse = (reason: string): false => {
    g.events.push({ kind: 'itemRefused', reason });
    return false;
  };
  if (g.items[id] <= 0) return refuse(`No ${ITEMS[id].name.toLowerCase()} left`);
  const { rig } = g;
  const { effect } = ITEMS[id];
  const atSurface = rig.y < 0.2;
  switch (effect.kind) {
    case 'refuel':
      if (rig.fuel >= maxFuel(g) - 0.5) return refuse('Tank is already full');
      rig.fuel = Math.min(maxFuel(g), rig.fuel + effect.liters);
      g.trip.jerrycan = true;
      break;
    case 'repair':
      if (rig.hull >= maxHull(g)) return refuse('Hull is already sound');
      rig.hull = Math.min(maxHull(g), rig.hull + effect.points);
      break;
    case 'blast':
      if (atSurface) return refuse('No blasting in town');
      if (g.charges.some((charge) => isBossBait(g, charge))) return refuse(`Your charge is waiting for the ${bossName(g.bossNumber, g.bossKinds)}. One at a time`);
      if (wouldWasteCharge(g)) return refuse(`The ${bossName(g.bossNumber, g.bossKinds)} is braced. One blast at a time`);
      g.charges.push({ x: rig.x, y: rig.y, vy: 0, radius: effect.radius, bossDamage: effect.bossDamage, maxRock: effect.maxRock, fuse: FUSE_SECONDS, on: null, seenBelow: chargeLimit(g, rig.y) });
      g.events.push({ kind: 'chargeSet', x: rig.x, y: rig.y });
      makeNoise(g, 'charge', rig.x, rig.y + RIG.halfHeight);
      break;
    case 'fling':
      if (atSurface) return refuse('You are already up top');
      placeRig(g, WORLD.spawnX + (g.rng() - 0.5) * 10, -7 - g.rng() * 6, (g.rng() - 0.5) * 10, 4);
      g.trip.ride = true;
      break;
    case 'recall':
      if (atSurface) return refuse('You are already up top');
      rideHome(g);
      break;
    case 'fork': {
      const problem = forkProblem(g);
      if (problem) return refuse(problem);
      strikeFork(g);
      break;
    }
    case 'outpost': {
      const problem = outpostProblem(g);
      if (problem) return refuse(problem);
      buildOutpost(g);
      break;
    }
    default: {
      const _exhaustive: never = effect;
      return _exhaustive;
    }
  }
  g.items[id] -= 1;
  g.events.push({ kind: 'itemUsed', id });
  return true;
}

// ---- Trade ------------------------------------------------------------------

export interface Quote { readonly amount: number; readonly cost: number }

/** How much fuel the driver can pay for, up to `liters` or a full tank. */
export function quoteFuel(g: Game, liters: number): Quote {
  const amount = Math.max(0, Math.min(liters, maxFuel(g) - g.rig.fuel, g.cash / PRICES.fuelPerLiter));
  return { amount, cost: Math.min(g.cash, Math.ceil(amount * PRICES.fuelPerLiter)) };
}

export function buyFuel(g: Game, liters: number): Quote {
  const quote = quoteFuel(g, liters);
  g.rig.fuel += quote.amount;
  g.cash -= quote.cost;
  return quote;
}

export const needsCharity = (g: Game): boolean =>
  g.cash < PRICES.fuelPerLiter * PRICES.charityLiters && g.rig.fuel < PRICES.charityLiters;

export const canTakeCharity = (g: Game): boolean => needsCharity(g) && cargoUnits(g) === 0;

export function takeCharity(g: Game): void {
  if (canTakeCharity(g)) g.rig.fuel = PRICES.charityLiters;
}

export function quoteRepair(g: Game): Quote {
  const amount = Math.max(0, Math.min(maxHull(g) - g.rig.hull, g.cash / PRICES.repairPerPoint));
  return { amount, cost: Math.min(g.cash, Math.ceil(amount * PRICES.repairPerPoint)) };
}

export function buyRepair(g: Game): Quote {
  const quote = quoteRepair(g);
  g.rig.hull += quote.amount;
  g.cash -= quote.cost;
  return quote;
}

/** What the Assay office pays for one unit. */
export const orePrice = (g: Game, index: number): number =>
  Math.round((ORES[index]?.value ?? 0) * (1 + perkValue(g.perks, 'price')));

export const cargoValue = (g: Game): number =>
  g.cargo.reduce((sum, units, i) => sum + orePrice(g, i) * units, 0) +
  RELICS.reduce((sum, relic, i) => sum + relic.value * (g.relics[i] ?? 0), 0);

const heldValue = (g: Game): number => ORES.reduce((sum, _, i) => sum + orePrice(g, i) * heldForDelivery(g, i), 0);
/** What "Sell everything" pays. Ore for an accepted delivery stays in the bay. */
export const saleValue = (g: Game): number => cargoValue(g) - heldValue(g);

export function sellAll(g: Game): number {
  const total = saleValue(g);
  if (total === 0) return 0;
  const held = ORES.map((_, i) => heldForDelivery(g, i));
  g.stats.oreSold += cargoUnits(g) - held.reduce((a, b) => a + b, 0);
  g.stats.earned += total;
  g.stats.trips += 1;
  g.events.push({ kind: 'sold', ores: [...g.cargo.keys()].filter((i) => (g.cargo[i] ?? 0) > (held[i] ?? 0)) });
  held.forEach((units, i) => { g.cargo[i] = units; });
  g.relics.fill(0);
  g.cash += total;
  return total;
}

export function dropOre(g: Game, index: number): void {
  g.cargo[index] = Math.max(0, (g.cargo[index] ?? 0) - 1);
  noteThrown(g, index);
}

/** Buys the next tier of a part. Nobody can skip one. A new hull comes undamaged, and a new tank comes full. */
export function buyPart(g: Game, id: PartId): boolean {
  const next = PARTS[id].tiers[g.upgrades[id] + 1];
  if (!next || g.cash < next.price) return false;
  g.cash -= next.price;
  g.upgrades[id] += 1;
  if (id === 'hull') g.rig.hull = maxHull(g);
  if (id === 'tank') g.rig.fuel = maxFuel(g);
  openGear(g, id);
  return true;
}

/** Only the Choir answers a tuning fork, so the store has none in the other runs. */
export const isOffered = (g: Game, id: ItemId): boolean => id !== 'fork' || g.boss.kind === 'choir';

/** What the next one costs, or null when the driver cannot hold more. */
export function itemPrice(g: Game, id: ItemId): number | null {
  if (id === 'outpost') return g.items.outpost > 0 ? null : kitPrice(g);
  return g.items[id] >= MAX_ITEM_STACK ? null : ITEMS[id].price;
}

export function buyItem(g: Game, id: ItemId): boolean {
  const price = itemPrice(g, id);
  if (price === null || g.cash < price || !isOffered(g, id)) return false;
  g.cash -= price;
  g.items[id] += 1;
  return true;
}
