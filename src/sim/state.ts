import { RIG, WORLD } from '../config';
import { BOSS_KINDS, termsInTurn, type BossKind, type Terms } from '../data/bosses';
import type { BetterEchoes } from '../data/echoes';
import type { ItemId } from '../data/items';
import type { JobKind } from '../data/jobs';
import type { MoveId } from '../data/moves';
import { ORES, RELICS } from '../data/ores';
import { PARTS, type PartId } from '../data/parts';
import type { RadioMessage } from '../data/radio';
import { ROCKS, type Rock } from '../data/rocks';
import type { Relic } from '../data/ores';
import { makeRng, pick, type Rng } from '../util';
import { feltLoad, onHurt, onWreck, type AugmentEvent } from './augments';
import { levelOf, type Augments } from './augments/level';
import { NO_LOOK, refreshBoard, type Job } from './jobs';
import { inKit, NO_PERKS, perkValue, type PerkLevels } from '../data/perks';
import { newGearLine, type GearLine } from './gear';
import type { Outpost } from './outposts';
import { createBoss, type Boss } from './boss';
import type { AttackKind } from './keeper';
import { fillChamber } from './listener';
import { newPitch, type Pitch } from './pitch';
import { look } from './sight';
import { bandOf, newTrip, type Trip } from './trip';
import type { Guard, Knock, Trick } from './understudy';
import { generateWorld, type World } from './world';

export type DigDirection = 'left' | 'right' | 'down' | 'up';

/** The moves with a key of their own. */
export const KEY_MOVES = ['cut', 'flip'] as const satisfies readonly MoveId[];
export type KeyMove = (typeof KEY_MOVES)[number];

export type RigAction =
  | { kind: 'free' }
  | {
      kind: 'digging';
      readonly dir: DigDirection;
      readonly tx: number;
      readonly ty: number;
      readonly fromX: number;
      readonly fromY: number;
      readonly duration: number;
      elapsed: number;
      /** The moves that the driver has asked for during this dig. They come when it ends. If anything calls it off, they are forgotten with it. */
      next?: readonly KeyMove[];
    }
  /** Shoots off, see `cut`. The ground opens in front of the rig, so it is never in the ground. */
  | {
      kind: 'charging';
      /** Which way it goes across. With 0, it goes straight to where the feet of the rig are. */
      readonly dir: -1 | 0 | 1;
      /** Tiles still to go. */
      left: number;
      elapsed: number;
      /** It has cut a tile or gone about a whole one. A charge that something stops before that costs no wait. */
      counts: boolean;
    };

/** The move that charges sideways. */
export interface Cut {
  /** Seconds until it is ready. They only run while the rig does not charge. */
  wait: number;
  /** Seconds in which the last press of its key still counts. */
  asked: number;
}

/** Which way things fall: 1 is down, and -1 is up. */
export type Pull = 1 | -1;

/** What turned gravity over. The clock turns it back when the time or the fuel is over, or at the surface. */
export type TurnedBy = 'driver' | 'boss' | 'clock';

/** The move that turns gravity over, see `flip`. */
export interface Flip {
  /** Which way the rig and everything loose falls now. It never changes during a dig or a charge. */
  pull: Pull;
  /** Seconds until up is down again. At 0, only the end of a dig or of a charge is still missing. */
  left: number;
  /** Who turned it over. For the driver, it burns fuel and needs a wait after it. */
  by: Exclude<TurnedBy, 'clock'>;
  /** Seconds until the driver can use it again. */
  wait: number;
  /** Seconds in which the last press of its key still counts. */
  asked: number;
  /** What a boss wants, as soon as the rig is free. */
  due: { readonly pull: Pull; readonly seconds: number; readonly costsWait: boolean } | null;
}

export interface Rig {
  /** Center of the rig, in tiles. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: -1 | 1;
  grounded: boolean;
  onBoss: boolean;
  thrusting: boolean;
  driving: boolean;
  action: RigAction;
  fuel: number;
  hull: number;
  /** Seconds left in which the boss cannot hurt the rig again. */
  mercy: number;
  /** The row where this fall began. While the rig does not fall freely, that is where it is. */
  fallFrom: number;
  /**
   * What the key for down did. `new` was pressed in this flight, and `old` is still held from before it. `aimed` is a push
   * on the screen that only says where the driver wants to go. It lasts until the thumb lets go, wherever it slides. A key
   * that goes down meanwhile still counts.
   */
  press: 'none' | 'old' | 'aimed' | 'new';
  /** Seconds in which a second push on the screen toward the ceiling lets the weight down. They run once the first one is over. */
  again: number;
  /** Seconds for which the arrow that asks for it still has to blink before that push counts. */
  blink: number;
  /** The rig falls with its weight down, and breaks what it lands on. */
  slamming: boolean;
}

/** It falls like the rig and is as tall and wide, so it lies where the rig that sets it stands. */
export interface Charge {
  readonly x: number;
  y: number;
  vy: number;
  readonly radius: 1 | 2;
  readonly bossDamage: number;
  /** Index of the hardest rock the charge breaks. */
  readonly maxRock: number;
  /** Seconds left. At 0 it goes off as soon as it lies on something. */
  fuse: number;
  /** Which way it fell to where it lies. It stays there when gravity turns over. Null while it is in the air. */
  on: Pull | null;
  /** It was set so high that it does nothing to a boss, or to a bell, whose top is below this row at the blast. */
  readonly seenBelow: number;
}

/** What a boss can do to the rig, if it is not only the boss itself. The Listener comes for the `hum` of the engine if there was no noise, and the Vise spits a `tooth` or burns the rig at its `hinge`. The Understudy drops `rocks` and a `bomb`. */
export type BossHit = BossKind | 'hum' | 'tooth' | 'hinge' | 'rocks' | 'dash' | 'bomb';
/** What broke the rig. */
export type WreckCause = 'fuel' | 'fall' | 'magma' | 'gas' | 'scuttle' | BossHit;

export type Status =
  | { readonly kind: 'active' }
  /** The boss has fallen. Nothing can hurt the rig anymore, and nothing it does counts. */
  | { readonly kind: 'won' }
  | { readonly kind: 'wrecked'; readonly cause: WreckCause };

export interface Stats {
  tilesDug: number;
  oreSold: number;
  earned: number;
  trips: number;
  jobsDone: number;
  jobPay: number;
}

/** What the rig did in this trip and in this fight. Only achievements ask for it, and a reload must not forget it. */
export interface Feats {
  /** Deepest rows since the rig last stood in town: anywhere, and at the left and right edge of the map. */
  deepest: number;
  leftEdge: number;
  rightEdge: number;
  /** Used a slingshot, and not hurt since. */
  flung: boolean;
  /** A charge went off since the boss woke up. */
  blasted: boolean;
  /** The shock of the Choir hit the rig since the Choir woke up. */
  shocked: boolean;
  /** The Listener hit the rig since it woke up. */
  caught: boolean;
  /** The jaws of the Vise closed on the rig since it woke up. */
  bitten: boolean;
  /** The Understudy hurt the rig since it woke up, with anything. */
  struck: boolean;
  /** How often the Understudy landed on a charge of its own since it woke up. */
  tricked: number;
}

export type GameEvent =
  | { readonly kind: 'digStart'; readonly x: number; readonly y: number }
  | { readonly kind: 'dug'; readonly x: number; readonly y: number }
  /** A charge went off and was too weak for this rock. */
  | { readonly kind: 'rockHeld'; readonly rock: Rock }
  | { readonly kind: 'blocked'; readonly x: number; readonly y: number; readonly rock: Rock | null }
  /** Near town, the rig does not start a dig that would empty its tank. Comes at every step while the key is down. */
  | { readonly kind: 'digRefused' }
  | { readonly kind: 'ore'; readonly index: number; readonly x: number; readonly y: number }
  | { readonly kind: 'bayFull'; readonly x: number; readonly y: number }
  | { readonly kind: 'echo'; readonly amount: number; readonly better: BetterEchoes | null; readonly x: number; readonly y: number }
  | { readonly kind: 'relic'; readonly relic: Relic; readonly x: number; readonly y: number }
  | { readonly kind: 'gas'; readonly x: number; readonly y: number }
  | { readonly kind: 'magma'; readonly x: number; readonly y: number }
  | { readonly kind: 'hurt'; readonly amount: number; readonly cause: WreckCause }
  /** `onHead` is true if the rig still flew the old way after a turn. */
  | { readonly kind: 'landed'; readonly speed: number; readonly pull: Pull; readonly onHead: boolean }
  /** The weight is down, and the rig will break what it lands on. */
  | { readonly kind: 'slamReady' }
  /** So many rows broke under the rig, from this row on in the direction of the fall. `smashed` says that the last ones were too hard for the drill. */
  | { readonly kind: 'slam'; readonly x: number; readonly y: number; readonly pull: Pull; readonly rows: number; readonly smashed: boolean }
  /** The weight broke a tile with something of value in it. */
  | { readonly kind: 'lost'; readonly what: string; readonly x: number; readonly y: number }
  /** The rig hit a boss with its weight. */
  | { readonly kind: 'bossSlammed'; readonly x: number; readonly y: number }
  /** It hit a bell that was about to sing. */
  | { readonly kind: 'songBroken'; readonly x: number; readonly y: number }
  | { readonly kind: 'chargeSet'; readonly x: number; readonly y: number }
  /** The boss saw a charge coming from high up, and braced for it. */
  | { readonly kind: 'blastSeen' }
  /** The first charge of a fight has hurt the boss. The next ones do less. */
  | { readonly kind: 'firstBlast' }
  /** A blast or a slam did less than it could, and this is why. */
  | { readonly kind: 'hitWasted'; readonly why: string }
  | { readonly kind: 'explosion'; readonly x: number; readonly y: number; readonly radius: number }
  | { readonly kind: 'itemUsed'; readonly id: ItemId }
  | { readonly kind: 'itemRefused'; readonly reason: string }
  | { readonly kind: 'tremor' }
  | { readonly kind: 'traveled' }
  /** Kinds of ore sold at the assay office, by position in ORES. */
  | { readonly kind: 'sold'; readonly ores: readonly number[] }
  | { readonly kind: 'job'; readonly text: string; readonly ready: boolean }
  | { readonly kind: 'radio'; readonly message: RadioMessage }
  | { readonly kind: 'bossWindup'; readonly attack: AttackKind | 'drop' | 'sing' | 'hush' | 'rise' | 'feint' | 'shake' | 'close' | 'bite' | 'spit' | 'grind' | 'heat' | Trick | Guard | 'whirl' | 'rev' }
  | { readonly kind: 'keeperSlam'; readonly x: number; readonly y: number }
  /** A rock broke on the back of the Keeper. */
  | { readonly kind: 'rubble'; readonly x: number; readonly y: number }
  | { readonly kind: 'bellLanded'; readonly x: number; readonly y: number }
  | { readonly kind: 'bellBroke'; readonly x: number; readonly y: number }
  /** The hush of the Choir is over, and the floor is dangerous. */
  | { readonly kind: 'shock' }
  /** The shock hit the rig. */
  | { readonly kind: 'shocked' }
  /** The Listener heard the drill here and did not come yet, for so many times in a row. */
  | { readonly kind: 'stirred'; readonly x: number; readonly y: number; readonly times: number }
  /** The Listener breaks out of the ground, over the floor at this row. `stuck` says that it hangs there with its throat open. */
  | { readonly kind: 'burst'; readonly x: number; readonly y: number; readonly stuck: boolean; readonly isNew: boolean }
  /** It shakes its head, and hits what is beside its throat. */
  | { readonly kind: 'thrash'; readonly x: number; readonly y: number }
  /** Its throat snaps shut. */
  | { readonly kind: 'snap'; readonly x: number; readonly y: number }
  /** It hit the rig. `isUnderRoof` says that it came from a side, and that a low roof kept the rig from flying up. */
  | { readonly kind: 'caught'; readonly isUnderRoof: boolean }
  /** A charge went off inside it. */
  | { readonly kind: 'swallowed'; readonly x: number; readonly y: number; readonly isBait: boolean }
  /** The hollow in which it hung falls in. */
  | { readonly kind: 'caveIn'; readonly x: number; readonly y: number }
  /** The rig shoots off from here, see `charging`. */
  | { readonly kind: 'cut'; readonly x: number; readonly y: number; readonly dir: -1 | 0 | 1 }
  /** Something stops it, or it does not even begin, and this is why. */
  | { readonly kind: 'cutStopped'; readonly why: string }
  /** The jaws of the Vise meet, at this place. */
  | { readonly kind: 'jawsShut'; readonly x: number; readonly y: number }
  /** Its teeth hit the rig. */
  | { readonly kind: 'bitten' }
  /** A tooth leaves the wall. */
  | { readonly kind: 'toothSpat'; readonly x: number; readonly y: number }
  /** The orange light comes on late, at the tooth that is here. */
  | { readonly kind: 'toothCracked'; readonly x: number; readonly y: number }
  /** The rig broke through the cracked tooth. */
  | { readonly kind: 'toothBroke'; readonly x: number; readonly y: number }
  /** One of its two jaws is broken. */
  | { readonly kind: 'jawBroke'; readonly x: number; readonly y: number }
  /** The Understudy comes down on its side of the chamber, or stamps there. */
  | { readonly kind: 'understudyLanded'; readonly x: number; readonly y: number }
  /** It is on its back now, or on its way there. */
  | { readonly kind: 'knockedOver'; readonly x: number; readonly y: number; readonly how: Knock }
  /** One of its own charges goes off. */
  | { readonly kind: 'bombBurst'; readonly x: number; readonly y: number }
  /** The wait is over. */
  | { readonly kind: 'cutReady' }
  /** Gravity turned over for the rig, and pulls it this way now. */
  | { readonly kind: 'turned'; readonly pull: Pull; readonly by: TurnedBy }
  /** The rig falls back in about a second. */
  | { readonly kind: 'turnEnds' }
  /** It does not turn over, and this is why. */
  | { readonly kind: 'flipStopped'; readonly why: string }
  | { readonly kind: 'flipReady' }
  /** The splinter on the dashboard has found something. */
  | { readonly kind: 'pitch' }
  | AugmentEvent
  | { readonly kind: 'bossHurt'; readonly x: number; readonly y: number }
  | { readonly kind: 'bossFell'; readonly x: number; readonly y: number }
  | { readonly kind: 'wrecked'; readonly cause: WreckCause };

/** The run as it was when the rig last left town, see `departure.ts`. */
export interface Departure {
  /** All but the two maps, as in a save. */
  readonly run: Readonly<Record<string, unknown>>;
  /** The cells of the world. */
  readonly cells: Uint8Array;
  /** Which of them the driver had seen. */
  readonly seen: Uint8Array;
}

export interface Game extends Terms {
  readonly seed: number;
  readonly world: World;
  /** 1 for each cell the driver has seen, by the same index as the world's cells. */
  readonly seen: Uint8Array;
  readonly rig: Rig;
  readonly upgrades: Record<PartId, number>;
  readonly items: Record<ItemId, number>;
  /** Units carried, indexed like ORES. */
  readonly cargo: number[];
  /** Unsold relics carried, indexed like RELICS. */
  readonly relics: number[];
  readonly charges: Charge[];
  /** At most one job of each kind. */
  readonly jobs: Job[];
  /** The level on the board, from 1. It is one more than `JOB_LEVEL.max` once every level is done. */
  readonly jobLevels: Record<JobKind, number>;
  /** The look of the last offer of each kind, so the next one can differ. See `lookOf`. */
  readonly jobLooks: Record<JobKind, number>;
  /** How good the job was that the driver dropped, see `share` of a job. No offer of its level beats that. 0 is no limit. */
  readonly dropShares: Record<JobKind, number>;
  /** The jobs for each part of the rig. */
  readonly gear: Record<PartId, GearLine>;
  /** Tiles of rock that the drill cut in this run, indexed like ROCKS. */
  readonly rocksCut: number[];
  readonly outposts: Outpost[];
  /** The boss at the bottom and its strength, see `bossKind`. */
  readonly bossNumber: number;
  /** How many kinds of boss that number counts with. */
  readonly bossKinds: number;
  /**
   * How many bosses the driver has beaten by now, which decides about their moves. The page sets it from the profile. It is
   * not in the save, which only knows how many had fallen before.
   */
  bossesBeaten: number;
  /** Null in a run with the moves that bosses bring. */
  augments: Augments | null;
  readonly boss: Boss;
  readonly pitch: Pitch;
  readonly cut: Cut;
  readonly flip: Flip;
  readonly radioLog: string[];
  /** Permanent upgrades this run started with. */
  readonly perks: PerkLevels;
  readonly stats: Stats;
  readonly feats: Feats;
  readonly rng: Rng;
  /** Drained by the UI after every frame. */
  readonly events: GameEvent[];
  status: Status;
  /** The trip the rig is on, or the last one while it is in town. */
  trip: Trip;
  /** Where the run goes on if the rig is lost. Null while it stands in town. */
  departure: Departure | null;
  cash: number;
  /** Found in this run, and not cashed in yet. */
  echoes: number;
  deepestRow: number;
  /** Value of stats.trips when the board last changed its offers. */
  jobsTrip: number;
  tremorIn: number;
  tremorLeft: number;
  /** Only in a run from when a win did not end it: the boss has fallen, and the player has not seen the ending through yet. */
  endingDue: boolean;
  playTime: number;
}

export interface Controls {
  readonly left: boolean;
  readonly right: boolean;
  readonly up: boolean;
  readonly down: boolean;
  /**
   * Whether a thumb pushes the joypad or a finger presses on the game, in any direction, and no key for Down is down. They
   * say where to go on the screen, so while the rig falls up, one push up can mean just that. A key for Down means Down.
   */
  readonly byScreen?: boolean;
}

export const NO_INPUT: Controls = { left: false, right: false, up: false, down: false };

export const partValue = (g: Pick<Game, 'upgrades'>, id: PartId): number => pick(PARTS[id].tiers, g.upgrades[id]).value;
export const maxFuel = (g: Game): number => partValue(g, 'tank');
export const maxHull = (g: Game): number => partValue(g, 'hull');
export const baySize = (g: Game): number => partValue(g, 'bay');
export const cargoUnits = (g: Game): number => g.cargo.reduce((a, b) => a + b, 0);
/** Whether one more unit of ore fits. */
export const hasRoom = (g: Game): boolean => cargoUnits(g) < baySize(g) || levelOf(g, 'bottomless') > 0;
export const cargoWeight = (g: Game): number => ORES.reduce((sum, ore, i) => sum + ore.weight * (g.cargo[i] ?? 0), 0);
/** 0 is empty, 1 is as heavy as the engine can carry. Only an augment can make it more. */
export const loadRatio = (g: Game): number => feltLoad(g, cargoWeight(g) / partValue(g, 'engine'));
/** Row of the ground the rig stands on or in. Above the surface this is 0 or less. */
export const rigRow = (g: Game): number => Math.floor(g.rig.y + RIG.halfHeight - 0.001) + 1;
export const depthMeters = (g: Game): number =>
  Math.max(0, Math.round((g.rig.y + RIG.halfHeight) * WORLD.metersPerRow));

export const newFlip = (): Flip => ({ pull: 1, left: 0, by: 'driver', wait: 0, asked: 0, due: null });

/** A rig that stands on the landing pad and does nothing. */
export const parked = (): Omit<Rig, 'fuel' | 'hull'> => ({
  x: WORLD.spawnX, y: -RIG.halfHeight, vx: 0, vy: 0, facing: 1,
  grounded: true, onBoss: false, thrusting: false, driving: false, action: { kind: 'free' }, mercy: 0,
  fallFrom: -RIG.halfHeight, press: 'none', again: 0, blink: 0, slamming: false,
});

/** Without terms, the run gets those from when the bosses came in turn. */
export function createGame(seed: number, perks: PerkLevels = NO_PERKS, bossNumber = 0, bossKinds: number = BOSS_KINDS.length, terms: Terms = termsInTurn(bossNumber, bossKinds)): Game {
  const world = generateWorld(seed);
  const boss = createBoss(bossNumber, bossKinds);
  if (boss.kind === 'listener') fillChamber(world, seed);
  const g: Game = {
    seed,
    world,
    seen: new Uint8Array(world.cells.length),
    rig: { ...parked(), fuel: PARTS.tank.tiers[0]?.value ?? 1, hull: PARTS.hull.tiers[0]?.value ?? 1 },
    upgrades: { drill: 0, hull: 0, engine: 0, tank: 0, cooling: 0, bay: 0, lamp: 0 },
    items: { jerrycan: 0, foam: 0, cap: 0, breach: 0, slingshot: inKit(perks, 'slingshot'), recall: inKit(perks, 'recall'), outpost: inKit(perks, 'outpost'), fork: 0 },
    cargo: ORES.map(() => 0),
    relics: RELICS.map(() => 0),
    charges: [],
    jobs: [],
    jobLevels: { delivery: 1, survey: 1, gallery: 1 },
    jobLooks: { delivery: NO_LOOK, survey: NO_LOOK, gallery: NO_LOOK },
    dropShares: { delivery: 0, survey: 0, gallery: 0 },
    gear: {
      drill: newGearLine(), hull: newGearLine(), engine: newGearLine(), tank: newGearLine(), cooling: newGearLine(), bay: newGearLine(), lamp: newGearLine(),
    },
    rocksCut: ROCKS.map(() => 0),
    outposts: [],
    bossNumber,
    bossKinds,
    ...terms,
    bossesBeaten: terms.beatenBefore,
    augments: null,
    boss,
    pitch: newPitch(),
    cut: { wait: 0, asked: 0 },
    flip: newFlip(),
    radioLog: [],
    perks,
    stats: { tilesDug: 0, oreSold: 0, earned: 0, trips: 0, jobsDone: 0, jobPay: 0 },
    feats: { deepest: 0, leftEdge: 0, rightEdge: 0, flung: false, blasted: false, shocked: false, caught: false, bitten: false, struck: false, tricked: 0 },
    rng: makeRng(seed ^ 0x5bd1e995),
    events: [],
    status: { kind: 'active' },
    trip: newTrip(),
    departure: null,
    cash: 20,
    echoes: 0,
    deepestRow: 0,
    jobsTrip: 0,
    tremorIn: 300,
    tremorLeft: 0,
    endingDue: false,
    playTime: 0,
  };
  refreshBoard(g);
  look(g); // The title screen shows the world before its first step.
  return g;
}

/** What is left of some damage with the permanent upgrades of the driver. */
export const damageTaken = (g: Game, amount: number): number => amount * (1 - perkValue(g.perks, 'armor'));

/** What gets through the shield, from 0 to 1. */
export const pastShield = (g: Pick<Game, 'upgrades'>): number => 1 - partValue(g, 'cooling');

/** The numbers of the bosses say what a hit costs with this tier of the shield, counted from 0. A rig on its way to the chamber has about that. */
const USUAL_SHIELD = 4;
/** No hit costs more, so one never breaks the fourth hull if that is whole. */
const HIT_LIMIT = 100;
/** What the hardest hit of each boss costs with that tier. The Works shows it, because a share alone does not say how many hits a hull takes. */
export const HARDEST_HITS = { keeper: 30, choir: 32, listener: 30, vise: 50, understudy: 50 } as const satisfies Readonly<Record<BossKind, number>>;

/** What a hit of a boss costs with the shield of this rig, before the permanent upgrades. Every hit goes through `hitRig`, so the shield works against all of them. */
export const bossDamage = (g: Pick<Game, 'upgrades'>, usual: number): number =>
  Math.min(HIT_LIMIT, usual * (pastShield(g) / (1 - pick(PARTS.cooling.tiers, USUAL_SHIELD).value)));

/** What the hardest hit of the boss in this run would cost this driver with some tier of the shield. */
export const hardestHit = (g: Game, shield: number): number =>
  damageTaken(g, bossDamage({ upgrades: { ...g.upgrades, cooling: shield } }, HARDEST_HITS[g.boss.kind]));

/** With the usual tier or a better one, no hit costs more than it did before the shield worked against bosses. */
export const isThin = ({ upgrades }: Pick<Game, 'upgrades'>): boolean => upgrades.cooling < USUAL_SHIELD;

export function damageRig(g: Game, amount: number, cause: WreckCause): void {
  if (g.status.kind !== 'active' || amount <= 0) return;
  const taken = damageTaken(g, amount);
  g.rig.hull = Math.max(0, g.rig.hull - taken);
  const band = bandOf(rigRow(g));
  g.trip.damage[band] = (g.trip.damage[band] ?? 0) + taken;
  g.events.push({ kind: 'hurt', amount: taken, cause });
  if (g.rig.hull <= 0) wreck(g, cause);
  if (g.rig.hull > 0) onHurt(g, { amount: taken, cause });
}

/** Keeps a press until the dig that is on now has ended, however long that takes. Returns false if the rig does not dig. */
export function waitForDig({ rig: { action } }: Game, move: KeyMove): boolean {
  if (action.kind !== 'digging') return false;
  action.next = [...new Set([...(action.next ?? []), move])];
  return true;
}

/** Whether the driver has asked for this move, and it has not begun yet. */
export const isWaiting = (g: Pick<Game, 'rig' | KeyMove>, move: KeyMove): boolean =>
  g[move].asked > 0 || (g.rig.action.kind === 'digging' && (g.rig.action.next ?? []).includes(move));

/** Forgets every press that still waits. The rig is somewhere else now, or the driver does something else. */
export function forgetPresses({ rig: { action }, cut, flip }: Pick<Game, 'rig' | KeyMove>): void {
  cut.asked = 0;
  flip.asked = 0;
  if (action.kind === 'digging') delete action.next;
}

/** Ends the fall where the rig is. The next slam takes another press of Down. */
export function endFall(rig: Rig): void {
  Object.assign(rig, { fallFrom: rig.y, slamming: false, again: 0, blink: 0 });
  if (rig.press === 'new') rig.press = 'old';
}

/** Hurts and pushes the rig, unless it was hit a moment ago. Returns whether it did. */
export function hitRig(g: Game, by: BossHit, damage: number, pushX: number, pushY: number): boolean {
  const { rig } = g;
  if (rig.mercy > 0) return false;
  rig.mercy = 0.9;
  rig.vx = pushX;
  rig.vy = pushY;
  endFall(rig);
  damageRig(g, bossDamage(g, damage), by);
  return true;
}

/** Asks for the status as it is now. A step can change it halfway. */
export const hasWon = (g: Pick<Game, 'status'>): boolean => g.status.kind === 'won';
/** Whether the run is over. A lost rig does not end it, unless the driver blew that up. */
export const isRunOver = ({ status }: Pick<Game, 'status'>): boolean => status.kind === 'won' || (status.kind === 'wrecked' && status.cause === 'scuttle');

export function wreck(g: Game, cause: WreckCause): void {
  if (g.status.kind !== 'active' || (cause !== 'scuttle' && onWreck(g, cause))) return;
  g.status = { kind: 'wrecked', cause };
  g.events.push({ kind: 'wrecked', cause });
}

/** Ends the run with the fall of the boss, which is at this place. */
export function win(g: Game, x: number, y: number): void {
  const { rig } = g;
  g.status = { kind: 'won' };
  rig.mercy = 0;
  rig.slamming = false;
  // A dig has no end anymore, so the rig goes back to where it started.
  if (rig.action.kind === 'digging') Object.assign(rig, { x: rig.action.fromX, y: rig.action.fromY });
  rig.action = { kind: 'free' };
  g.events.push({ kind: 'bossFell', x, y });
}

/** What the driver keeps when the run ends now: the echoes found, and the ones for the boss if it has fallen. */
export const bossEchoes = (g: Pick<Game, 'boss' | 'bossPay'>): number => (g.boss.mode === 'fallen' ? g.bossPay : 0);
export const keptEchoes = (g: Pick<Game, 'boss' | 'bossPay' | 'echoes'>): number => g.echoes + bossEchoes(g);
