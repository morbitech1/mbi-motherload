import { RIG, WORLD } from '../config';
import { bossStrength } from '../data/bosses';
import { approach, clamp, makeRng, pick } from '../util';
import { blastGap, BRACE_SECONDS, CEILING, FLOOR, hasLeft, isInArena, type BlastHit, type Body, type BossState, type Danger, type Platform } from './arena';
import { hitRig, partValue, win, type Charge, type Game } from './state';
import { countBlast, fadedDamage } from './blasts';
import { CELL } from './tiles';
import { getCell, isSolid, openWaysHome, setCell, type World } from './world';

/**
 * A blind thing in the ground under the chamber, which is packed with loose ground. It goes for the last loud
 * thing and bursts out there. In a hollow it cannot pull back at once, and hangs there with its throat open. Only
 * then the drill gets to it.
 */
export const LISTENER = {
  hp: 1_300,
  /** It hears nothing while it wakes up, so a driver has the time to read what comes over the radio. Later in the run it only takes a moment. */
  wakeSeconds: 10,
  againSeconds: 3,
  drillDamagePerSecond: 12.5,
  /** It breaks out over this many columns to each side of the middle one, and this many rows up from the floor there. */
  side: 1,
  rows: 4,
  /** Half the width of its open throat. */
  throat: 1.3,
  /** A charge that goes off in its throat does this many times its damage. With more, a few of them would beat it without the drill. */
  inside: 1.2,
  /** How fast it gets to a noise under the ground, in columns a second, and the least that this takes. */
  speed: 16,
  comeSeconds: 0.4,
  /** How fast it wanders while it has nothing to go for. */
  wander: 4,
  /** The rumble lasts about this long before it stops to listen. */
  roamSeconds: [2.4, 4.6],
  listenSeconds: 2,
  /** It hears nothing in the first moment, because a driver needs time to notice that the rumble is gone. A dig from then is forgiven to its end. */
  settleSeconds: 0.5,
  /** After so many times in a row in which it heard nothing, it goes for the hum of the engine. */
  patience: 2,
  /** How long the sign shows before it bursts out. A noise while it listens brings it up faster. */
  riseSeconds: 1.2,
  quickSeconds: 0.85,
  /** No sign is ever shorter than this. */
  minSign: 0.75,
  burstSeconds: 0.3,
  gapeSeconds: 4,
  /** For so long before its throat snaps shut, it trembles. */
  closeSeconds: 0.9,
  sinkSeconds: 0.9,
  damage: 30,
  /** A place is a hollow with this many open cells in the 3 by 3 over its floor. */
  hollowCells: 6,
} as const;

/** What it hears. Driving, flying, and landing are quiet. */
export type Noise = 'drill' | 'slam' | 'charge' | 'blast';

/** Where something was loud: the column, and the row of the ground below it. */
interface Heard { readonly x: number; readonly floor: number; readonly what: Noise }

/** Where it bursts out. It opens the ground from the row `top` to the one above `floor`. */
export interface Spot { readonly column: number; readonly floor: number; readonly top: number }

export type Act =
  /** It wakes up, and is still deaf. */
  | { kind: 'wake'; left: number }
  /** It rumbles, and wanders under the ground. */
  | { kind: 'roam'; left: number }
  /** It lies still and listens. */
  | { kind: 'listen'; left: number }
  /** It is on its way to the last noise. A new one draws it away. */
  | { kind: 'come'; left: number }
  /** The sign before it bursts out. `blind` is for when it goes for the engine. Then it keeps its throat shut. */
  | { kind: 'rise'; left: number; readonly spot: Spot; readonly blind: boolean }
  | { kind: 'burst'; left: number; readonly spot: Spot; readonly stuck: boolean; readonly again: boolean; readonly blind: boolean }
  /** It hangs in a hollow with its throat open. */
  | { kind: 'gape'; left: number; readonly spot: Spot }
  /** Goes back into the ground, and comes up `again` under the rig if it is frantic and has missed. */
  | { kind: 'sink'; left: number; readonly spot: Spot; readonly again: boolean };

export interface Listener extends BossState {
  readonly kind: 'listener';
  /** The column under which it is. */
  x: number;
  hp: number;
  act: Act;
  heard: Heard | null;
  /** How often in a row it has listened and heard nothing. */
  quiet: number;
  /** The column that it wanders to. */
  goal: number;
}

export const listenerHealth = (bossNumber: number, bossKinds?: number): number => LISTENER.hp * bossStrength(bossNumber, bossKinds).health;

export function createListener(bossNumber: number, bossKinds?: number): Listener {
  return {
    kind: 'listener', mode: 'asleep', saidHalf: false, hurtFlash: 0, braced: 0, blasted: 0,
    x: WORLD.width / 2, hp: listenerHealth(bossNumber, bossKinds), act: { kind: 'wake', left: LISTENER.wakeSeconds }, heard: null, quiet: 0, goal: WORLD.width / 2,
  };
}

/** The hollows that its chamber starts with, each in its own part of the map. */
const HOLLOWS = { count: 6, height: 3, widths: [5, 6, 7] } as const;

/** Packs the chamber with loose ground, with a few hollows in it. It has its own dice, so the rest of a world stays as its seed made it. */
export function fillChamber(world: World, seed: number): void {
  const rng = makeRng(seed ^ 0x3a7c51d);
  world.cells.fill(CELL.loose, CEILING * world.width);
  const slice = world.width / HOLLOWS.count;
  for (let i = 0; i < HOLLOWS.count; i++) {
    const width = pick(HOLLOWS.widths, Math.floor(rng() * HOLLOWS.widths.length));
    const left = clamp(Math.floor(slice * i + rng() * (slice - width + 2)), 1, world.width - 1 - width);
    const top = CEILING + 2 + Math.floor(rng() * (WORLD.chamberRows - 2 - HOLLOWS.height));
    for (let y = top; y < top + HOLLOWS.height; y++) for (let x = left; x < left + width; x++) setCell(world, x, y, CELL.empty);
  }
}

/** Half of its health is gone. From then on it comes a second time when it has missed. */
export const isFrantic = (g: Game, l: Listener): boolean => l.hp < listenerHealth(g.bossNumber, g.bossKinds) / 2;
const pace = (g: Game, l: Listener): number => bossStrength(g.bossNumber, g.bossKinds).pace * (isFrantic(g, l) ? 0.85 : 1);
const sign = (g: Game, l: Listener, seconds: number): number => Math.max(LISTENER.minSign, seconds * pace(g, l));

/** Whether the ground shakes, because it moves in it. */
export const isRumbling = ({ act }: Listener): boolean => act.kind === 'wake' || act.kind === 'roam' || act.kind === 'come' || act.kind === 'rise';

/** The columns that it breaks through, from the left edge to the right one. */
export const spotSides = ({ column }: Spot): { readonly left: number; readonly right: number } =>
  ({ left: column - LISTENER.side, right: column + LISTENER.side + 1 });

const middleOf = ({ column }: Spot): number => column + 0.5;

/** Its open throat is level with the floor of the hollow, and the rig can stand in it. */
export const listenerPlatforms = ({ act }: Listener): readonly Platform[] =>
  (act.kind === 'gape' ? [{ left: middleOf(act.spot) - LISTENER.throat, right: middleOf(act.spot) + LISTENER.throat, top: act.spot.floor }] : []);

/** What of it stands in the way of a charge: its neck in the ground, and all of it while it bursts out. */
export const listenerBody = ({ act }: Listener): readonly Body[] =>
  (act.kind === 'gape' || act.kind === 'burst' ? [{ ...spotSides(act.spot), top: act.kind === 'burst' ? act.spot.top : act.spot.floor, bottom: FLOOR }] : []);

/** The next hit, from the moment that its sign shows. It comes from so far below the floor and the rig that an arrow to it points down. */
const FROM_BELOW = 2.5;
export function listenerDangers({ rig }: Game, { act }: Listener): readonly Danger[] {
  switch (act.kind) {
    case 'rise':
    case 'burst':
    case 'gape': return act.kind === 'gape' && act.left > LISTENER.closeSeconds ? [] : [{ x: middleOf(act.spot), y: Math.max(act.spot.floor, rig.y) + FROM_BELOW, soon: act.left, what: act }];
    case 'wake':
    case 'roam':
    case 'listen':
    case 'come':
    case 'sink': return [];
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
}

/** How many rows over its floor count for a hollow. */
const HOLLOW_ROWS = 3;

/** The first solid row at or under a point, for something as wide as the rig. */
function floorUnder(world: World, x: number, feet: number): number {
  const columns = [Math.floor(x - RIG.halfWidth), Math.floor(x + RIG.halfWidth)];
  // A blast opens the ground below it, also what is under the chamber.
  let row = clamp(Math.floor(feet + 0.01), CEILING, FLOOR);
  while (row < FLOOR && !columns.some((column) => isSolid(world, column, row))) row++;
  return row;
}

/**
 * The place around a noise. It never opens the ground above the chamber. After a noise in the first rows it comes
 * from deeper ground, so that its hole is a hollow there too.
 */
function spotAt(x: number, floor: number): Spot {
  const column = clamp(Math.floor(x), LISTENER.side, WORLD.width - 1 - LISTENER.side);
  const row = clamp(floor, CEILING + HOLLOW_ROWS, FLOOR);
  return { column, floor: row, top: Math.max(CEILING, row - LISTENER.rows) };
}

/** Right under the rig, and up to it if it flies. */
function spotUnder({ rig, world }: Game): Spot {
  const spot = spotAt(rig.x, floorUnder(world, rig.x, rig.y + RIG.halfHeight));
  return { ...spot, top: clamp(Math.floor(rig.y) - 1, CEILING, spot.top) };
}

function isHollow(world: World, { column, floor }: Spot): boolean {
  let open = 0;
  for (let y = floor - HOLLOW_ROWS; y < floor; y++) {
    for (let x = column - 1; x <= column + 1; x++) if (y >= CEILING && getCell(world, x, y) === CELL.empty) open++;
  }
  return open >= LISTENER.hollowCells;
}

/**
 * Something is loud here. The ground above the chamber keeps it out, so nobody can call it from where it cannot hit back.
 * `since` is how many seconds ago the driver began with it. A dig cannot stop halfway. So one that began before the
 * driver could know better does not count, however slow the drill is.
 */
export function hear(g: Game, l: Listener, what: Noise, x: number, y: number, since = 0): void {
  if (l.mode !== 'fighting' || y <= CEILING) return;
  const { act } = l;
  switch (act.kind) {
    case 'roam':
      l.act = { kind: 'come', left: LISTENER.comeSeconds };
      break;
    case 'come': break;
    case 'listen':
      // A blast, from a charge that a rig in the shaft had set before it left.
      if (!isInArena(g)) { l.act = { kind: 'come', left: LISTENER.comeSeconds }; break; }
      if (LISTENER.listenSeconds - act.left - since < LISTENER.settleSeconds) return;
      l.quiet = 0;
      l.act = rise(g, l, LISTENER.quickSeconds, spotUnder(g), false);
      return;
    // It is deaf, it has made up its mind, or it is busy.
    case 'wake':
    case 'rise':
    case 'burst':
    case 'gape':
    case 'sink': return;
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
  l.quiet = 0;
  l.heard = { x, floor: floorUnder(g.world, x, y), what };
}

const isInSpot = (spot: Spot, x: number, y: number): boolean => {
  const { left, right } = spotSides(spot);
  return x > left && x < right && y > spot.top;
};

/** Whether it is on its way to this charge. The charge then waits for it, so it always gets there in time. */
export const isBait = (l: Listener, charge: Charge): boolean =>
  l.mode === 'fighting' && ((l.act.kind === 'come' && l.heard?.what === 'charge' && Math.floor(l.heard.x) === Math.floor(charge.x))
    || (l.act.kind === 'rise' && isInSpot(l.act.spot, charge.x, charge.y)));

export function hurtListener(g: Game, l: Listener, amount: number): void {
  // A rig that was lost in this same step has not won.
  if (l.mode !== 'fighting' || g.status.kind !== 'active') return;
  l.hp = Math.max(0, l.hp - amount);
  l.hurtFlash = 0.12;
  if (l.hp > 0) return;
  l.mode = 'fallen';
  l.heard = null;
  win(g, l.x, 'spot' in l.act ? l.act.spot.floor - 1 : FLOOR - 1);
}

/** What a blast here does to it, or null. It only reaches it while it is out of the ground. In its throat, a charge does a bit more. */
export function listenerBlast(g: Game, l: Listener, x: number, y: number, radius: number, damage: number): BlastHit | null {
  const { act } = l;
  if (act.kind !== 'gape' && act.kind !== 'burst') return null;
  const { floor } = act.spot;
  const { left, right } = spotSides(act.spot);
  if (blastGap(x, y, { left, right, top: floor - 1, bottom: floor + 1 }) > radius + 1) return null;
  // A charge lies in the throat, and the weight of the rig only hits its edge.
  const isInside = act.kind === 'gape' && Math.abs(x - middleOf(act.spot)) < LISTENER.throat && y < floor && y > floor - 1;
  return {
    top: floor,
    strike: () => {
      g.events.push({ kind: 'bossHurt', x: clamp(x, left, right), y: floor });
      if (isInside) g.events.push({ kind: 'swallowed', x, y: floor });
      hurtListener(g, l, damage * (isInside ? LISTENER.inside : 1));
    },
  };
}

/** Swallows the charges that lie where it bursts out. They go off inside it. */
function swallow(g: Game, l: Listener, spot: Spot): void {
  for (const charge of g.charges.filter(({ x, y }) => isInSpot(spot, x, y))) {
    g.charges.splice(g.charges.indexOf(charge), 1);
    if (l.braced > 0) { g.events.push({ kind: 'hitWasted', why: 'The Listener is braced' }); continue; }
    // It hears a charge that falls from high up, and spits it out.
    if (spot.floor > charge.seenBelow) { g.events.push({ kind: 'blastSeen' }); continue; }
    g.events.push({ kind: 'swallowed', x: charge.x, y: spot.floor });
    l.braced = BRACE_SECONDS;
    hurtListener(g, l, fadedDamage(l, charge.bossDamage) * LISTENER.inside);
    countBlast(g, l, charge.bossDamage);
  }
}

/** Hits the rig if any of it is in these columns, between these rows. */
function strike(g: Game, spot: Spot, top: number, bottom: number, blind: boolean): void {
  const { rig } = g;
  const { left, right } = spotSides(spot);
  const grace = RIG.halfWidth * 0.6;
  if (rig.x + grace <= left || rig.x - grace >= right || rig.y + RIG.halfHeight <= top || rig.y - RIG.halfHeight >= bottom) return;
  if (!hitRig(g, blind ? 'hum' : 'listener', LISTENER.damage, (rig.x < middleOf(spot) ? -1 : 1) * 7, -4)) return;
  g.events.push({ kind: 'caught' });
  // A dig goes on to its end. The push would only throw the rig around after that.
  if (rig.action.kind === 'digging') Object.assign(rig, { vx: 0, vy: 0 });
}

function burst(g: Game, l: Listener, spot: Spot, blind: boolean): Act {
  const wasHollow = isHollow(g.world, spot);
  const stuck = !blind && wasHollow;
  const { left, right } = spotSides(spot);
  for (let y = spot.top; y < spot.floor; y++) for (let x = left; x < right; x++) setCell(g.world, x, y, CELL.empty);
  l.x = middleOf(spot);
  g.events.push({ kind: 'burst', x: middleOf(spot), y: spot.floor, stuck, isNew: !wasHollow && isHollow(g.world, spot) });
  swallow(g, l, spot);
  return { kind: 'burst', left: LISTENER.burstSeconds, spot, stuck, again: !blind && isFrantic(g, l), blind };
}

/** A hollow falls in once it has hung there. The ways out of the chamber stay open, and so does the ground around the rig. */
function caveIn(g: Game, { column, floor, top }: Spot): void {
  const { world, rig } = g;
  const keep = openWaysHome(world, Math.floor(rig.x), Math.floor(rig.y), (_, y) => y === CEILING - 1);
  for (let y = top; y < floor; y++) {
    for (let x = column - 3; x <= column + 3; x++) {
      const isNear = Math.abs(x + 0.5 - rig.x) < 1.6 && Math.abs(y + 0.5 - rig.y) < 1.6;
      if (x < 0 || x >= world.width || isNear || keep.has(y * world.width + x) || getCell(world, x, y) !== CELL.empty) continue;
      setCell(world, x, y, CELL.loose);
    }
  }
  g.events.push({ kind: 'caveIn', x: column + 0.5, y: floor });
}

function roam(g: Game, l: Listener): Act {
  const [least, most] = LISTENER.roamSeconds;
  // It has no idea where the rig is, so it wanders around where it was last.
  l.goal = clamp(l.x + (g.rng() - 0.5) * 16, 2, WORLD.width - 2);
  return { kind: 'roam', left: (least + g.rng() * (most - least)) * pace(g, l) };
}

function rise(g: Game, l: Listener, seconds: number, spot: Spot, blind: boolean): Act {
  g.events.push({ kind: 'bossWindup', attack: 'rise' });
  return { kind: 'rise', left: sign(g, l, seconds), spot, blind };
}

/** What comes after this act. */
function nextAct(g: Game, l: Listener, act: Act): Act {
  switch (act.kind) {
    case 'wake': return roam(g, l);
    case 'roam': return { kind: 'listen', left: LISTENER.listenSeconds };
    case 'listen':
      l.quiet += 1;
      if (l.quiet < LISTENER.patience || !isInArena(g)) return roam(g, l);
      l.quiet = 0;
      return rise(g, l, LISTENER.riseSeconds, spotUnder(g), true);
    case 'come': {
      const { heard } = l;
      if (!heard) return roam(g, l);
      if (Math.abs(l.x - heard.x) > 0.5) return act;
      l.heard = null;
      return rise(g, l, LISTENER.riseSeconds, spotAt(heard.x, heard.floor), false);
    }
    case 'rise': return burst(g, l, act.spot, act.blind);
    case 'burst':
      return act.stuck ? { kind: 'gape', left: LISTENER.gapeSeconds, spot: act.spot } : { kind: 'sink', left: LISTENER.sinkSeconds, spot: act.spot, again: act.again };
    case 'gape':
      g.events.push({ kind: 'snap', x: middleOf(act.spot), y: act.spot.floor });
      strike(g, act.spot, act.spot.floor - 1.6, act.spot.floor + 1, false);
      caveIn(g, act.spot);
      return { kind: 'sink', left: LISTENER.sinkSeconds, spot: act.spot, again: false };
    case 'sink': return act.again && isInArena(g) ? rise(g, l, LISTENER.quickSeconds, spotUnder(g), true) : roam(g, l);
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
}

export function stepListener(g: Game, l: Listener, drilling: boolean, dt: number): void {
  const { rig } = g;
  if (l.mode === 'asleep') {
    if (!isInArena(g)) return;
    l.mode = 'fighting';
    l.act = { kind: 'wake', left: g.radioLog.includes('wake') ? LISTENER.againSeconds : LISTENER.wakeSeconds };
    return;
  }
  if (hasLeft(g)) {
    Object.assign(l, { ...createListener(g.bossNumber, g.bossKinds), saidHalf: l.saidHalf });
    fillChamber(g.world, g.seed);
    return;
  }

  if (rig.action.kind === 'digging') hear(g, l, 'drill', rig.action.fromX, rig.action.fromY + RIG.halfHeight, rig.action.elapsed);
  const { act } = l;
  act.left -= dt;
  if (act.kind === 'roam' || act.kind === 'wake') l.x = approach(l.x, l.goal, LISTENER.wander * dt);
  if (act.kind === 'come' && l.heard) l.x = approach(l.x, l.heard.x, (LISTENER.speed * dt) / pace(g, l));
  if (act.kind === 'burst') strike(g, act.spot, act.spot.top, FLOOR, act.blind);
  if (act.left <= 0) l.act = nextAct(g, l, act);

  if (!rig.onBoss || !drilling || l.act.kind !== 'gape') return;
  hurtListener(g, l, LISTENER.drillDamagePerSecond * partValue(g, 'drill') * dt);
  if (g.rng() < dt * 14) g.events.push({ kind: 'bossHurt', x: rig.x, y: rig.y + RIG.halfHeight });
}
