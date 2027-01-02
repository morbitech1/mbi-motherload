import { describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ACHIEVEMENT_IDS, ACHIEVEMENTS, type AchievementId, type Goal } from '../src/data/achievements';
import { BOSS_KINDS, BOSS_NAMES, type BossKind } from '../src/data/bosses';
import { ECHO, echoesAt } from '../src/data/echoes';
import { ITEM_IDS, ITEMS } from '../src/data/items';
import { JOB_KINDS, JOB_LEVEL, JOB_OPENS, type JobKind } from '../src/data/jobs';
import { ORES, RELICS } from '../src/data/ores';
import { OUTPOST } from '../src/data/outposts';
import { PART_IDS, PARTS } from '../src/data/parts';
import { NO_PERKS, PERKS } from '../src/data/perks';
import { checkAchievements, watchGame, type Watch } from '../src/sim/achievements';
import { CHOIR, hurtBell } from '../src/sim/choir';
import { hurtListener, LISTENER } from '../src/sim/listener';
import { hurtUnderstudy } from '../src/sim/understudy';
import { hurtJaw, VISE } from '../src/sim/vise';
import { respawn } from '../src/sim/departure';
import { sellAll, step, useItem } from '../src/sim/game';
import { collectGear } from '../src/sim/gear';
import { acceptJob, collectJob, columnsOf, isJobReady, isLineDone, refreshBoard, type Job } from '../src/sim/jobs';
import { placeRig } from '../src/sim/rig';
import { buyPerk, cashIn, loadProfile } from '../src/sim/profile';
import { loadGame, saveGame, serialize, takeSave } from '../src/sim/save';
import { createGame, damageRig, depthMeters, NO_INPUT, wreck, type Controls, type Game } from '../src/sim/state';
import { CELL, oreCell } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { formatInt, makeRng } from '../src/util';
import { DT, finishGear, finishJob, makeStore, oldWin, plainGame, putInCell, type TestStore, choirOf, keeperOf, listenerOf, understudyOf, viseOf, hurtKeeper } from './helpers';

const PROFILE = 'gravelheart.profile';
const TOWN = -RIG.halfHeight - 0.02;

/** A game that is watched the way the page does it. */
class Driver {
  readonly watch: Watch;
  readonly earlier: readonly AchievementId[];
  /** Everything that was reported while driving. */
  readonly got: AchievementId[] = [];

  constructor(readonly store: TestStore = makeStore(), readonly g: Game = plainGame()) {
    const { watch, earlier } = watchGame(store, g, 'this tab');
    this.watch = watch;
    this.earlier = earlier;
  }

  look(): void {
    this.got.push(...checkAchievements(this.store, this.g, this.watch));
    this.g.events.length = 0;
  }

  drive(seconds: number, input: (g: Game) => Partial<Controls> = () => ({})): void {
    for (let t = 0; t < seconds; t += DT * 2) {
      step(this.g, { ...NO_INPUT, ...input(this.g) }, DT);
      step(this.g, { ...NO_INPUT, ...input(this.g) }, DT);
      this.look();
    }
  }

  /** Stands the rig in a cell for a moment. */
  visit(x: number, y: number): void {
    putInCell(this.g, x, y);
    this.drive(0.05);
  }

  comeHome(): void {
    placeRig(this.g, WORLD.spawnX, TOWN);
    this.drive(0.2);
  }

  has(id: AchievementId): boolean { return loadProfile(this.store).achievements[id] !== undefined; }
}

const depth = (row: number): Case => ({
  almost: (d) => d.visit(10, row - 2),
  now: (d) => {
    d.visit(10, row - 1);
    expect(depthMeters(d.g)).toBe(row * WORLD.metersPerRow);
  },
});

/** Drops the rig next to the Keeper and wakes it. */
function wakeBoss(d: Driver): void {
  Object.assign(d.g.rig, { x: 5.5, y: WORLD.soilRows + 3, vy: 0, grounded: false, mercy: 1e6 });
  d.drive(0.05);
  expect(d.g.boss.mode).toBe('fighting');
}

/** Leaves the Keeper with one point. */
function wearKeeperDown(d: Driver): void {
  wakeBoss(d);
  hurtKeeper(d.g, keeperOf(d.g).hp - 1);
  d.look();
}

/** Breaks two bells, and leaves the last one with one point. */
function wearChoirDown(d: Driver): void {
  wakeBoss(d);
  const [last, ...others] = choirOf(d.g).bells;
  for (const bell of others) hurtBell(d.g, choirOf(d.g), bell, bell.hp);
  if (last) hurtBell(d.g, choirOf(d.g), last, last.hp - 1);
  d.look();
}

function breakLastBell(d: Driver): void {
  const [last] = choirOf(d.g).bells;
  if (last) hurtBell(d.g, choirOf(d.g), last, 1);
  d.look();
}

/** Leaves the Listener with one point. */
function wearListenerDown(d: Driver): void {
  // Room for the rig in the packed ground, or a save would find it buried.
  for (let y = WORLD.soilRows; y < WORLD.soilRows + 5; y++) setCell(d.g.world, 5, y, CELL.empty);
  wakeBoss(d);
  hurtListener(d.g, listenerOf(d.g), listenerOf(d.g).hp - 1);
  d.look();
}

/** Leaves the Vise with one jaw, and that with one point. */
function wearViseDown(d: Driver): void {
  for (let y = WORLD.soilRows; y < WORLD.soilRows + 5; y++) setCell(d.g.world, 5, y, CELL.empty);
  wakeBoss(d);
  hurtJaw(d.g, viseOf(d.g), 0, 1e6);
  hurtJaw(d.g, viseOf(d.g), 1, viseOf(d.g).jaws[1].hp - 1);
  d.look();
}
/** Leaves the Understudy with one point. */
function wearUnderstudyDown(d: Driver): void {
  for (let y = WORLD.soilRows; y < WORLD.soilRows + 5; y++) setCell(d.g.world, 5, y, CELL.empty);
  wakeBoss(d);
  hurtUnderstudy(d.g, understudyOf(d.g), understudyOf(d.g).hp - 1);
  d.look();
}
/** Drops the Understudy on one of its own charges, or on one of the driver. */
function trickUnderstudy(d: Driver, whose: 'its' | 'mine' = 'its'): void {
  const u = understudyOf(d.g);
  const floor = { x: 25, y: WORLD.soilRows + WORLD.chamberRows - 0.3, vy: 0, on: 1, fuse: 5 } as const;
  Object.assign(u, { x: 25, y: WORLD.soilRows + 11, vy: 4, way: 1, act: { kind: 'leap', isDone: false }, bombs: whose === 'its' ? [{ ...floor }] : [] });
  if (whose === 'mine') d.g.charges.push({ ...floor, radius: 1, bossDamage: 1, maxRock: 0, seenBelow: Infinity });
  d.drive(0.6);
  expect(u.act.kind).toBe('down');
}
const endUnderstudy = (d: Driver): void => { hurtUnderstudy(d.g, understudyOf(d.g), 1); d.look(); };
const breakLastJaw = (d: Driver): void => { hurtJaw(d.g, viseOf(d.g), 1, 1); d.look(); };
const endListener = (d: Driver): void => { hurtListener(d.g, listenerOf(d.g), 1); d.look(); };
const endKeeper = (d: Driver): void => { hurtKeeper(d.g, 1); d.look(); };

/** For each boss, how to leave it with one point and how to take that. */
const LAST_BLOWS: Readonly<Record<BossKind, readonly [wear: (d: Driver) => void, end: (d: Driver) => void]>> = {
  keeper: [wearKeeperDown, endKeeper],
  choir: [wearChoirDown, breakLastBell],
  listener: [wearListenerDown, endListener],
  vise: [wearViseDown, breakLastJaw],
  understudy: [wearUnderstudyDown, endUnderstudy],
};

/** Takes every job on the board and finishes some of them. None is collected yet. */
function finishJobs(g: Game, kinds: readonly JobKind[] = JOB_KINDS): void {
  for (const job of g.jobs) {
    if (kinds.includes(job.kind)) finishJob(g, job);
    else acceptJob(g, job.kind);
  }
}

function digEcho(d: Driver, row: number, drill: number): void {
  d.g.upgrades.drill = drill;
  Object.assign(d.g.rig, { fuel: 12, action: { kind: 'free' } });
  putInCell(d.g, 10, row);
  setCell(d.g.world, 10, row + 1, CELL.echo);
  d.drive(4, () => ({ down: true }));
}

/** Closes the page and goes on from the save. A test may change what is in it. */
function reopen(d: Driver, edit: (data: Record<string, unknown>) => void = () => {}): Driver {
  const data = JSON.parse(serialize(d.g));
  edit(data);
  d.store.data.set('gravelheart.save', JSON.stringify(data));
  const result = loadGame(d.store);
  if (result.kind !== 'loaded') throw new Error(`the save is ${result.kind}`);
  return new Driver(d.store, result.game);
}

function sellOre(d: Driver, ...kinds: number[]): void {
  for (const i of kinds) d.g.cargo[i] = 1;
  sellAll(d.g);
  d.look();
}

const brake = (g: Game): Partial<Controls> => ({ up: g.rig.vy > 6 });

function fling(d: Driver, input: (g: Game) => Partial<Controls>): void {
  putInCell(d.g, 10, 30);
  d.g.rig.hull = 20;
  d.g.items.slingshot = 1;
  expect(useItem(d.g, 'slingshot')).toBe(true);
  d.drive(4, input);
  expect(d.g.rig.grounded).toBe(true);
}

function setUpOutposts(d: Driver, from: number, to: number): void {
  for (let i = from; i < to; i++) {
    putInCell(d.g, 10, 40 + i * 40);
    d.g.items.outpost = 1;
    d.look();
    expect(useItem(d.g, 'outpost')).toBe(true);
    d.look();
  }
}

interface Case {
  /** Goes as far as possible without unlocking it. */
  readonly almost: (d: Driver) => void;
  /** Does the rest. */
  readonly now: (d: Driver) => void;
  /** The number of the boss that the run has, or 0. */
  readonly boss?: number;
}

const CASES: Readonly<Record<AchievementId, Case>> = {
  depth100: depth(20),
  depth500: depth(100),
  depth1000: depth(200),
  depth1600: depth(320),
  depth2000: depth(400),
  wake: {
    almost: (d) => d.visit(10, WORLD.soilRows - 1),
    now: wakeBoss,
  },
  beat: {
    almost: wearKeeperDown,
    now: endKeeper,
  },
  quiet: {
    almost: wearKeeperDown,
    now: endKeeper,
  },
  thinKeeper: {
    almost: wearKeeperDown,
    now: endKeeper,
  },
  hum: {
    boss: 1,
    almost: (d) => d.visit(10, WORLD.soilRows - 1),
    now: wakeBoss,
  },
  choir: {
    boss: 1,
    almost: wearChoirDown,
    now: breakLastBell,
  },
  offbeat: {
    boss: 1,
    almost: wearChoirDown,
    now: breakLastBell,
  },
  thinChoir: {
    boss: 1,
    almost: wearChoirDown,
    now: breakLastBell,
  },
  rumble: {
    boss: 2,
    almost: (d) => d.visit(10, WORLD.soilRows - 1),
    now: wakeBoss,
  },
  listener: {
    boss: 2,
    almost: wearListenerDown,
    now: endListener,
  },
  untouched: {
    boss: 2,
    almost: wearListenerDown,
    now: endListener,
  },
  thinListener: {
    boss: 2,
    almost: wearListenerDown,
    now: endListener,
  },
  jaws: {
    boss: 3,
    almost: (d) => d.visit(10, WORLD.soilRows - 1),
    now: wakeBoss,
  },
  vise: {
    boss: 3,
    almost: wearViseDown,
    now: breakLastJaw,
  },
  unbitten: {
    boss: 3,
    almost: wearViseDown,
    now: breakLastJaw,
  },
  thinVise: {
    boss: 3,
    almost: wearViseDown,
    now: breakLastJaw,
  },
  double: {
    boss: 4,
    almost: (d) => d.visit(10, WORLD.soilRows - 1),
    now: wakeBoss,
  },
  understudy: {
    boss: 4,
    almost: wearUnderstudyDown,
    now: endUnderstudy,
  },
  unstruck: {
    boss: 4,
    almost: wearUnderstudyDown,
    now: endUnderstudy,
  },
  tricked: {
    boss: 4,
    almost: (d) => { wearUnderstudyDown(d); trickUnderstudy(d); trickUnderstudy(d); },
    now: endUnderstudy,
  },
  thinUnderstudy: {
    boss: 4,
    almost: wearUnderstudyDown,
    now: endUnderstudy,
  },
  curtain: {
    almost: wearKeeperDown,
    now: endKeeper,
  },
  edges: {
    almost: (d) => { d.visit(0, 19); d.visit(WORLD.width - 2, 60); d.visit(WORLD.width - 1, 18); },
    now: (d) => d.visit(WORLD.width - 1, 19),
  },
  sale: {
    almost: (d) => { d.g.relics[0] = 1; expect(sellAll(d.g)).toBeGreaterThan(0); d.look(); },
    now: (d) => sellOre(d, 0),
  },
  tiles: {
    almost: (d) => { d.g.stats.tilesDug = 998; putInCell(d.g, 10, 5); d.drive(1.2, () => ({ down: true })); expect(d.g.stats.tilesDug).toBe(999); },
    now: (d) => { d.drive(1, () => ({ down: true })); expect(d.g.stats.tilesDug).toBe(1_000); },
  },
  ores: {
    almost: (d) => { for (let i = 0; i < ORES.length - 1; i++) sellOre(d, i, 0); },
    now: (d) => sellOre(d, ORES.length - 1),
  },
  relics: {
    almost: (d) => {
      for (let i = 0; i < RELICS.length - 1; i++) { d.g.relics[i] = 2; d.look(); }
      sellAll(d.g);
      d.look();
    },
    now: (d) => { d.g.relics[RELICS.length - 1] = 1; d.look(); },
  },
  job: {
    almost: (d) => { finishJobs(d.g, ['gallery']); d.look(); },
    now: (d) => { expect(collectJob(d.g, 'gallery')).toBeGreaterThan(0); d.look(); },
  },
  tenJobs: {
    almost: (d) => { d.g.stats.jobsDone = 19; finishJobs(d.g, ['gallery']); d.look(); },
    now: (d) => { collectJob(d.g, 'gallery'); d.look(); },
  },
  payday: {
    almost: (d) => { finishJobs(d.g, ['delivery', 'survey']); d.look(); },
    now: (d) => { finishJobs(d.g, ['gallery']); d.look(); },
  },
  outpost: {
    almost: (d) => { d.g.items.outpost = 1; d.visit(10, 40); },
    now: (d) => { expect(useItem(d.g, 'outpost')).toBe(true); d.look(); },
  },
  allOutposts: {
    almost: (d) => { setUpOutposts(d, 0, OUTPOST.prices.length - 1); d.g.items.outpost = 1; d.look(); },
    now: (d) => setUpOutposts(d, OUTPOST.prices.length - 1, OUTPOST.prices.length),
  },
  echo: {
    almost: (d) => { putInCell(d.g, 10, 120); d.drive(2, () => ({ down: true })); expect(d.g.echoes).toBe(0); },
    now: (d) => digEcho(d, 130, 0),
  },
  bigEcho: {
    almost: (d) => { d.g.echoes = 500; digEcho(d, 450, 4); expect(d.g.echoes).toBe(518); },
    now: (d) => { digEcho(d, 470, 5); expect(d.g.echoes).toBe(578); },
  },
  runEnded: {
    almost: (d) => { d.g.echoes = 1; d.g.rig.hull = 0.1; d.look(); },
    now: (d) => { wreck(d.g, 'scuttle'); d.look(); },
  },
  topPart: {
    almost: (d) => { for (const id of PART_IDS) d.g.upgrades[id] = PARTS[id].tiers.length - 2; d.look(); },
    now: (d) => { d.g.upgrades.tank += 1; d.look(); },
  },
  allParts: {
    almost: (d) => {
      for (const weak of PART_IDS) {
        for (const id of PART_IDS) d.g.upgrades[id] = id === weak ? 1 : 2;
        d.look();
      }
    },
    now: (d) => { for (const id of PART_IDS) d.g.upgrades[id] = 2; d.look(); },
  },
  fumes: {
    almost: (d) => {
      d.visit(10, 19);
      d.g.rig.fuel = 0.6;
      d.comeHome();
      expect(d.g.rig.fuel).toBeGreaterThan(0.5);
      d.g.rig.fuel = 0.5;
      d.drive(0.5);
      d.visit(20, 18);
      d.comeHome();
    },
    now: (d) => { d.visit(10, 19); d.comeHome(); },
  },
  scraps: {
    almost: (d) => {
      d.visit(10, 19);
      d.g.rig.hull = 2;
      d.comeHome();
      d.g.rig.hull = 1.9;
      d.drive(1);
      d.visit(20, 18);
      d.comeHome();
    },
    now: (d) => { d.visit(10, 19); d.comeHome(); },
  },
  landing: {
    almost: (d) => { fling(d, () => ({})); expect(d.g.rig.hull).toBeLessThan(20); expect(d.g.status.kind).toBe('active'); },
    now: (d) => { fling(d, brake); expect(d.g.rig.hull).toBe(20); },
  },
  lost: {
    almost: (d) => { d.g.rig.hull = 0.1; d.look(); },
    now: (d) => { wreck(d.g, 'fall'); d.look(); },
  },
};

describe('every achievement', () => {
  it.each(ACHIEVEMENT_IDS)('%s unlocks at the right moment, and not just before', (id) => {
    const d = new Driver(makeStore(), plainGame(1, CASES[id].boss));
    CASES[id].almost(d);
    expect(d.has(id), 'just before').toBe(false);
    CASES[id].now(d);
    expect(d.has(id), 'now').toBe(true);
    expect(d.got.filter((got) => got === id)).toEqual([id]);
  });

  it.each(ACHIEVEMENT_IDS)('%s unlocks just the same when the page closes right before', (id) => {
    const d = new Driver(makeStore(), plainGame(1, CASES[id].boss));
    CASES[id].almost(d);
    const later = reopen(d);
    expect(later.g.feats).toEqual(d.g.feats);
    expect(later.earlier).toEqual([]);
    expect(later.has(id)).toBe(false);
    CASES[id].now(later);
    expect(later.got.filter((got) => got === id)).toEqual([id]);
  });

  const THIN = { keeper: 'thinKeeper', choir: 'thinChoir', listener: 'thinListener', vise: 'thinVise', understudy: 'thinUnderstudy' } as const satisfies Record<BossKind, AchievementId>;
  /** The achievements about the shield that a win over a boss brings. */
  const shieldWins = (bossNumber: number, cooling: number): readonly AchievementId[] => {
    const d = new Driver(makeStore(), plainGame(1, bossNumber));
    d.g.upgrades.cooling = cooling;
    const [wear, end] = LAST_BLOWS[d.g.boss.kind];
    wear(d);
    end(d);
    expect(d.g.boss.mode).toBe('fallen');
    return d.got.filter((id) => ACHIEVEMENTS[id].goal.kind === 'thinShield');
  };

  it.each(BOSS_KINDS)('about a thin shield takes tier 3 or lower and the boss that it names, and Curtain call any boss with tier 1: %s', (kind) => {
    const first = BOSS_KINDS.indexOf(kind);
    // At the first strength, and at the last one.
    for (const bossNumber of [first, first + BOSS_KINDS.length * 3]) {
      expect(PARTS.cooling.tiers.map((_, cooling) => shieldWins(bossNumber, cooling))).toEqual([[THIN[kind], 'curtain'], [THIN[kind]], [THIN[kind]], [], [], [], []]);
    }
  });

  it('about a thin shield does not come for a win from before the game looked at the shield', () => {
    const d = new Driver(makeStore(), plainGame());
    wearKeeperDown(d);
    hurtKeeper(d.g, 1);
    d.store.data.delete(PROFILE);
    const later = new Driver(d.store, d.g);
    expect(later.earlier).toContain('beat');
    d.g.events.length = 0;
    later.drive(1);
    expect([later.has('thinKeeper'), later.has('curtain')]).toEqual([false, false]);
  });

  it('about a thin shield stands next to its boss, and Curtain call after all of them', () => {
    const about = ACHIEVEMENT_IDS.flatMap((id) => { const { goal } = ACHIEVEMENTS[id]; return goal.kind === 'thinShield' || goal.kind === 'bossAwake' || goal.kind === 'bossBeaten' ? [goal.boss ?? 'any'] : []; });
    expect(about).toEqual([...BOSS_KINDS.flatMap((kind) => about.filter((boss) => boss === kind)), 'any']);
    for (const kind of BOSS_KINDS) expect(ACHIEVEMENT_IDS.indexOf(THIN[kind])).toBe(ACHIEVEMENT_IDS.findLastIndex((id) => { const { goal } = ACHIEVEMENTS[id]; return 'boss' in goal && goal.boss === kind; }));
  });

  it('about every part does not wait for the seventh tier of the shield', () => {
    const d = new Driver();
    for (const id of PART_IDS) d.g.upgrades[id] = 2;
    d.look();
    expect(d.has('allParts')).toBe(true);
    expect(d.has('topPart')).toBe(false);
    d.g.upgrades.cooling = 6;
    d.look();
    expect(d.has('topPart')).toBe(true);
  });

  it('has a name and a text of its own', () => {
    const texts = ACHIEVEMENT_IDS.flatMap((id) => [ACHIEVEMENTS[id].name, ACHIEVEMENTS[id].how]);
    expect(new Set(texts).size).toBe(ACHIEVEMENT_IDS.length * 2);
  });

  it('says what to do, so its text reads well before and after, and it leaves the story out', () => {
    for (const id of ACHIEVEMENT_IDS) {
      const { name, how } = ACHIEVEMENTS[id];
      expect(how, id).toMatch(/^(Beat|Break|Collect|Come|Dig|Drill|End|Finish|Fit|Get|Have|Lose|Reach|Sell|Set|Touch|Use) .*\.$/);
      expect(`${name} ${how}`, id).not.toMatch(/Quill|heartstone/i);
    }
  });
});

describe('the text of an achievement', () => {
  const meters = (row: number): string => `${formatInt(row * WORLD.metersPerRow)} m`;
  const WORDS: Readonly<Record<number, string>> = { 0.1: 'a tenth', 0.5: 'half a liter', 3: 'three', 4: 'four', 10: 'ten', 20: 'twenty' };
  const word = (n: number): string => WORDS[n] ?? `no word for ${n}`;

  /** What must not happen, in words that leave nothing out. Every item that explodes counts as a charge. */
  const NEVER = {
    charge: [`let no ${ITEM_IDS.filter((id) => ITEMS[id].effect.kind === 'blast').map((id) => ITEMS[id].name.toLowerCase()).join(' or ')} go off`, 'in the whole fight'],
    shock: ['never let the shock from the floor hit you', 'in the whole fight'],
    hit: ['never let it hit the rig', 'in the whole fight'],
    harm: ['never let it hurt the rig', 'in the whole fight'],
    bite: ['never get bitten', 'in the whole fight', 'Short cut into a wrong tooth counts'],
  } as const satisfies Record<NonNullable<Extract<Goal, { kind: 'bossBeaten' }>['without']>, readonly string[]>;

  /** What the text has to say for the rule to be true. */
  function facts(goal: Goal): readonly string[] {
    switch (goal.kind) {
      case 'depth': return [meters(goal.row)];
      case 'bossAwake': return [meters(WORLD.soilRows), `wake the ${BOSS_NAMES[goal.boss]}`];
      case 'bossBeaten': return [`Beat the ${BOSS_NAMES[goal.boss]}`, ...(goal.tricks === 2 ? ['after it has landed on its own charges twice in the fight'] : goal.tricks ? ['no word for it'] : goal.without ? NEVER[goal.without] : goal.boss === 'choir' ? [`all ${word(CHOIR.bells)} bells`] : goal.boss === 'vise' ? ['both of its jaws'] : [])];
      case 'thinShield': return goal.boss
        ? [`Beat the ${BOSS_NAMES[goal.boss]} with a shield of tier ${goal.tier + 1} or lower.`]
        : ['any boss', goal.tier === 0 ? 'first shield' : 'no word for it', ...(PARTS.cooling.tiers[goal.tier]?.value === 0 ? ['blocks nothing'] : [])];
      case 'edges': return ['the left and the right edge', 'in one trip', `both at ${meters(goal.row)} or deeper`];
      // A charge clears tiles without digging them.
      case 'tiles': return [`${formatInt(goal.count)} tiles with the drill`, 'in one run'];
      case 'everyOre': return [`each of the ${word(ORES.length)} ores`, 'at the assay office', 'Several runs add up'];
      case 'everyRelic': return [`all ${word(RELICS.length)} kinds`, 'Several runs add up'];
      case 'jobs': return ['the pay', ...(goal.count === 1 ? ['a job'] : [`${word(goal.count)} jobs`, 'in one run'])];
      // The board also has equipment jobs, so the text names each kind.
      case 'everyJobReady': return ['the pay', ...JOB_KINDS.map((kind) => `the ${kind}`), 'waiting at the same time'];
      case 'outposts': return goal.all ? ['every outpost', 'in one run', `${word(OUTPOST.prices.length)} kits`] : ['an outpost'];
      case 'echo': return ['an echo, a violet crystal with two rings around it', `from ${meters(ECHO.firstRow)} or deeper`];
      case 'bigEcho': {
        const pays = (drill: number): number => Array.from({ length: WORLD.soilRows }, (_, row) => row).findIndex((row) => echoesAt(row, drill) >= goal.amount);
        const best = PARTS.drill.tiers.length - 1;
        return [`${goal.amount} echoes`, 'a single crystal', pays(best - 1) < 0 ? 'the last drill' : 'no word for it', `at ${meters(pays(best))} or deeper`];
      }
      case 'runEnded': return ['beat its boss, or scuttle the rig', 'at least one echo'];
      case 'topPart': return ['last tier of any part'];
      case 'everyPart': return ['every part', `tier ${goal.tier + 1} or better`];
      case 'lowFuel': return ['to town', `from ${meters(goal.row)} or deeper`, `${word(goal.liters)} of fuel or less`];
      case 'lowHull': return ['to town', `from ${meters(goal.row)} or deeper`, `less than ${word(goal.share)} of your hull`];
      case 'softLanding': return ['a slingshot', 'no damage until you have landed'];
      case 'sale': return ['at the assay office'];
      case 'rigLost': return ['Lose a rig'];
      default: {
        const _exhaustive: never = goal;
        return _exhaustive;
      }
    }
  }

  it.each(ACHIEVEMENT_IDS)('says for %s what its rule asks for, and no other number', (id) => {
    const { how, goal } = ACHIEVEMENTS[id];
    const wanted = facts(goal);
    for (const fact of wanted) expect(how.toLowerCase()).toContain(fact.toLowerCase());
    for (const [number] of how.matchAll(/\d[\d,.]*\d|\d/g)) expect(wanted.join(' ')).toContain(number);
  });
});

describe('coming back to town', () => {
  /** Uses up nearly everything on a deep trip. */
  function limpHome(d: Driver): void {
    d.visit(10, 40);
    Object.assign(d.g.rig, { fuel: 0.3, hull: 1 });
    d.comeHome();
  }

  it('counts only with a rig that still runs', () => {
    const d = new Driver();
    d.visit(10, 40);
    Object.assign(d.g.rig, { hull: 1, fuel: 0.3 });
    placeRig(d.g, WORLD.spawnX, -10, 0, 8);
    d.drive(2);
    expect(d.g.status).toEqual({ kind: 'wrecked', cause: 'fall' });
    expect(d.got).toEqual(['depth100', 'lost']);
  });

  it('starts a new trip, so the edges have to come in one', () => {
    const d = new Driver();
    d.visit(0, 40);
    d.comeHome();
    d.visit(WORLD.width - 1, 40);
    expect(d.has('edges')).toBe(false);
    d.visit(0, 50);
    expect(d.has('edges')).toBe(true);
  });

  it('does not end a trip while the rig only flies over the shaft', () => {
    const d = new Driver();
    d.visit(0, 40);
    placeRig(d.g, 5.5, -6);
    d.drive(0.1);
    d.visit(WORLD.width - 1, 40);
    expect(d.has('edges')).toBe(true);
  });

  it.each([['left', 1, WORLD.width - 1], ['right', 0, WORLD.width - 2]])('does not take the tile next to the %s edge for the edge', (_, left, right) => {
    const d = new Driver();
    d.visit(left, 40);
    d.visit(right, 40);
    expect(d.has('edges')).toBe(false);
  });

  it('can bring both close calls at once', () => {
    const d = new Driver();
    limpHome(d);
    expect(d.got).toEqual(['depth100', 'fumes', 'scraps']);
  });

  /** Flies up a shaft from row 12, which is 60 m, after a trip deep enough to count. */
  function flyHome(liters: number, half = (d: Driver): Driver => d): Driver {
    const start = new Driver();
    start.visit(10, 25);
    for (let y = 0; y < 12; y++) setCell(start.g.world, 17, y, CELL.empty);
    putInCell(start.g, 17, 11);
    start.g.rig.fuel = liters;
    start.drive(1, () => ({ up: true }));
    const d = half(start);
    expect(d.g.rig.y, 'still on the way').toBeGreaterThan(0);
    d.drive(6, ({ rig }) => ({ up: rig.x < 19 ? rig.y > -1.5 : rig.vy > 3, right: rig.y < -0.6 && rig.x < 19.5 }));
    expect(d.g.rig.grounded && d.g.rig.y < 0, 'in town').toBe(true);
    return d;
  }

  it.each([[0.6, 0.5], [0.51, 0.5], [0.3, 0.3]])('with %d L at 60 m brings %d L to town, which counts', (liters, left) => {
    for (const d of [flyHome(liters), flyHome(liters, reopen)]) {
      expect(d.g.rig.fuel).toBe(left);
      expect(d.has('fumes')).toBe(true);
    }
  });

  it('with 1.5 L at 60 m brings too much', () => {
    const d = flyHome(1.5);
    expect(d.g.rig.fuel).toBeGreaterThan(0.5);
    expect(d.has('fumes')).toBe(false);
  });

  it('is measured by the size of the hull', () => {
    const d = new Driver();
    d.g.upgrades.hull = 5;
    d.visit(10, 40);
    d.g.rig.hull = 25;
    d.comeHome();
    expect(d.has('scraps')).toBe(true);
  });
});

describe('a landing after a slingshot', () => {
  it('does not count after a hit on the way, or when the rig fell from somewhere else', () => {
    const d = new Driver();
    fling(d, (g) => { if (g.rig.y > -4 && g.rig.hull === 20) damageRig(g, 1, 'gas'); return brake(g); });
    placeRig(d.g, WORLD.spawnX, -8);
    d.drive(4, brake);
    expect(d.g.rig.hull).toBeGreaterThan(15);
    expect(d.has('landing')).toBe(false);
  });

  it('does not count after any other item', () => {
    const d = new Driver();
    d.g.items.jerrycan = 1;
    d.g.rig.fuel = 1;
    expect(useItem(d.g, 'jerrycan')).toBe(true);
    d.look();
    placeRig(d.g, WORLD.spawnX, -8);
    d.drive(4, brake);
    expect(d.g.rig.grounded).toBe(true);
    expect(d.has('landing')).toBe(false);
  });
});

describe('beating the Keeper without charges', () => {
  it('does not count when a charge went off in the fight, even next to it', () => {
    const d = new Driver();
    wakeBoss(d);
    d.g.items.cap = 1;
    useItem(d.g, 'cap');
    d.drive(2);
    wearKeeperDown(d);
    hurtKeeper(d.g, 1);
    d.look();
    expect(d.has('beat')).toBe(true);
    expect(d.has('quiet')).toBe(false);
  });

  it('does not count when the last blow is a charge', () => {
    const d = new Driver();
    wearKeeperDown(d);
    Object.assign(d.g.rig, { x: keeperOf(d.g).x, y: keeperOf(d.g).y - 2.5 });
    d.g.items.cap = 1;
    useItem(d.g, 'cap');
    for (let i = 0; i < 100 && d.g.boss.mode === 'fighting'; i++) d.drive(0.01);
    expect(d.has('beat')).toBe(true);
    expect(d.has('quiet')).toBe(false);
  });

  it('counts when a charge opened the way in, or went off in an earlier fight', () => {
    const d = new Driver();
    wakeBoss(d);
    d.g.items.cap = 2;
    useItem(d.g, 'cap');
    d.drive(1);
    // Far above the chamber the Keeper goes back to sleep.
    putInCell(d.g, 10, WORLD.soilRows - 20);
    useItem(d.g, 'cap');
    d.drive(1);
    expect(d.g.boss.mode).toBe('asleep');
    wearKeeperDown(d);
    hurtKeeper(d.g, 1);
    d.look();
    expect(d.has('quiet')).toBe(true);
  });
});

describe('beating the Choir on the beat', () => {
  /** Lets the shock run over the floor that the rig stands on. */
  const takeShock = (d: Driver): void => {
    Object.assign(d.g.rig, { x: 5.5, y: WORLD.soilRows + WORLD.chamberRows - RIG.halfHeight, vx: 0, vy: 0, mercy: 0, hull: 1e6 });
    choirOf(d.g).turn = { kind: 'shock', left: 0.3 };
    d.drive(0.1);
  };

  it('does not count when the shock hit the rig once', () => {
    const d = new Driver(makeStore(), plainGame(1, 1));
    wearChoirDown(d);
    takeShock(d);
    const later = reopen(d);
    breakLastBell(later);
    expect(later.has('choir')).toBe(true);
    expect(later.has('offbeat')).toBe(false);
  });

  it('counts when that was in an earlier fight', () => {
    const d = new Driver(makeStore(), plainGame(1, 1));
    wakeBoss(d);
    takeShock(d);
    expect(d.g.feats.shocked).toBe(true);
    d.visit(5, WORLD.soilRows - 40);
    expect(d.g.boss.mode).toBe('asleep');
    wearChoirDown(d);
    breakLastBell(d);
    expect(d.has('offbeat')).toBe(true);
  });
});

describe('beating the Listener before it finds you', () => {
  /** Stands still while it comes for the engine. */
  const getCaught = (d: Driver): void => {
    d.g.rig.hull = 1e6;
    d.visit(10, WORLD.soilRows + 8);
    d.g.rig.mercy = 0;
    listenerOf(d.g).act = { kind: 'rise', left: 0.02, spot: { side: 'below', column: 10, floor: WORLD.soilRows + 9, top: WORLD.soilRows + 5 }, blind: true };
    d.drive(LISTENER.burstSeconds);
    expect(d.g.feats.caught).toBe(true);
  };
  const finish = (d: Driver): void => { hurtListener(d.g, listenerOf(d.g), 1e6); d.look(); };

  it('does not count when it hit the rig once, also after the page was closed', () => {
    const d = new Driver(makeStore(), plainGame(1, 2));
    wakeBoss(d);
    getCaught(d);
    const later = reopen(d);
    expect(later.g.feats.caught).toBe(true);
    finish(later);
    expect([later.has('listener'), later.has('untouched')]).toEqual([true, false]);
  });

  it('counts when that was in an earlier fight', () => {
    const d = new Driver(makeStore(), plainGame(1, 2));
    wakeBoss(d);
    getCaught(d);
    d.visit(5, WORLD.soilRows - 40);
    expect(d.g.boss.mode).toBe('asleep');
    wakeBoss(d);
    finish(d);
    expect(d.has('untouched')).toBe(true);
  });
});

describe('beating the Vise without a bite', () => {
  /** Hangs in front of a jaw that closes, away from its gap. */
  function getBitten(d: Driver): void {
    const v = viseOf(d.g);
    Object.assign(d.g.rig, { hull: 1e6, fuel: 1e6, x: 8, y: WORLD.soilRows + 9, vx: 0, vy: 0, mercy: 0, action: { kind: 'free' } });
    v.jaws[0].out = 6;
    v.turn = { kind: 'close', bite: { first: 0, meet: 20, gap: 0, cracked: 0, crack: 6, shows: 0, guard: null, lag: 0, way: 6 - VISE.rest, crank: 20, stop: 0, grind: null, caught: false, opened: null } };
    d.drive(0.3);
  }

  it('does not count when it bit the rig once, also after the page was closed', () => {
    const d = new Driver(makeStore(), plainGame(1, 3));
    wakeBoss(d);
    expect(d.g.feats.bitten).toBe(false);
    getBitten(d);
    expect(d.g.feats.bitten).toBe(true);
    const later = reopen(d);
    expect(later.g.feats.bitten).toBe(true);
    for (const side of [0, 1] as const) hurtJaw(later.g, viseOf(later.g), side, 1e6);
    later.look();
    expect([later.has('vise'), later.has('unbitten')]).toEqual([true, false]);
  });

  it('counts when that was in an earlier fight', () => {
    const d = new Driver(makeStore(), plainGame(1, 3));
    wakeBoss(d);
    getBitten(d);
    d.visit(5, WORLD.soilRows - 40);
    expect(d.g.boss.mode).toBe('asleep');
    wakeBoss(d);
    for (const side of [0, 1] as const) hurtJaw(d.g, viseOf(d.g), side, 1e6);
    d.look();
    expect(d.has('unbitten')).toBe(true);
  });
});

describe('beating the Understudy', () => {
  it.each([['its body', 'understudy'], ['its rocks', 'rocks'], ['its dash', 'dash'], ['its charges', 'bomb']] as const)('without a hit does not count once %s hurt the rig, also after the page was closed', (_, cause) => {
    const d = new Driver(makeStore(), plainGame(1, 4));
    wakeBoss(d);
    Object.assign(d.g.rig, { hull: 1e6, mercy: 0 });
    damageRig(d.g, 1, 'gas');
    d.look();
    expect(d.g.feats.struck).toBe(false);
    damageRig(d.g, 1, cause);
    d.look();
    expect(d.g.feats.struck).toBe(true);
    const later = reopen(d);
    hurtUnderstudy(later.g, understudyOf(later.g), 1e6);
    later.look();
    expect([later.has('understudy'), later.has('unstruck')]).toEqual([true, false]);
  });

  it('with a trick is there after more than two of its own charges too', () => {
    const d = new Driver(makeStore(), plainGame(1, 4));
    wakeBoss(d);
    for (let i = 0; i < 3; i++) trickUnderstudy(d);
    expect(d.g.feats.tricked).toBe(3);
    wearUnderstudyDown(d);
    expect(d.has('tricked')).toBe(false);
    endUnderstudy(d);
    expect(d.has('tricked')).toBe(true);
  });

  it('with a trick needs two of its own charges, because one happens by accident, and one from an earlier fight does not count', () => {
    const plain = new Driver(makeStore(), plainGame(1, 4));
    wakeBoss(plain);
    trickUnderstudy(plain);
    // One of the driver knocks it over too, and is no trick.
    trickUnderstudy(plain, 'mine');
    expect(plain.g.feats.tricked).toBe(1);
    wearUnderstudyDown(plain);
    endUnderstudy(plain);
    expect([plain.has('understudy'), plain.has('tricked')]).toEqual([true, false]);

    const again = new Driver(makeStore(), plainGame(1, 4));
    wakeBoss(again);
    trickUnderstudy(again);
    trickUnderstudy(again);
    expect(again.g.feats.tricked).toBe(2);
    again.visit(5, WORLD.soilRows - 40);
    expect(again.g.boss.mode).toBe('asleep');
    wearUnderstudyDown(again);
    endUnderstudy(again);
    expect([again.has('understudy'), again.has('tricked')]).toEqual([true, false]);
  });
});

describe('a page that closes in the middle', () => {
  const useCap = (d: Driver): void => { d.g.items.cap = 1; useItem(d.g, 'cap'); d.drive(2); };
  const finish = (d: Driver): void => {
    hurtKeeper(d.g, keeperOf(d.g).hp);
    d.look();
    expect(d.has('beat')).toBe(true);
  };

  it('of a trip keeps both edges and how deep it was', () => {
    let d = new Driver();
    d.visit(0, 40);
    d = reopen(d);
    d.visit(WORLD.width - 1, 40);
    expect(d.got).toEqual(['edges']);
    d.visit(10, 5);
    Object.assign(d.g.rig, { fuel: 0.4, hull: 1 });
    d = reopen(d);
    d.comeHome();
    expect(d.got).toEqual(['fumes', 'scraps']);
  });

  it('of a flight with the slingshot keeps it, but not after a hit', () => {
    for (const hit of [false, true]) {
      let d = new Driver();
      putInCell(d.g, 10, 30);
      d.g.items.slingshot = 1;
      useItem(d.g, 'slingshot');
      d.drive(0.2);
      if (hit) damageRig(d.g, 1, 'gas');
      d.look();
      d = reopen(d);
      expect(d.g.rig.grounded).toBe(false);
      d.drive(4, brake);
      expect(d.g.rig.grounded).toBe(true);
      expect(d.has('landing')).toBe(!hit);
    }
  });

  it('of the fight with the Understudy keeps how often it fell for its own charges. In an older save, once was enough', () => {
    for (const [older, isEnough] of [[false, false], [true, true]] as const) {
      const start = new Driver(makeStore(), plainGame(1, 4));
      wakeBoss(start);
      trickUnderstudy(start);
      const d = reopen(start, (data) => { if (older) data['feats'] = { ...start.g.feats, tricked: true }; });
      expect(d.g.feats.tricked).toBe(older ? 2 : 1);
      wearUnderstudyDown(d);
      endUnderstudy(d);
      expect([d.has('understudy'), d.has('tricked')]).toEqual([true, isEnough]);
    }
  });

  it('of the fight with the Keeper keeps whether a charge went off', () => {
    const d = new Driver();
    wakeBoss(d);
    useCap(d);
    const loud = reopen(d);
    finish(loud);
    expect(loud.has('quiet')).toBe(false);

    const start = new Driver();
    wakeBoss(start);
    const quiet = reopen(start);
    finish(quiet);
    expect(quiet.has('quiet')).toBe(true);
  });

  it.each([
    ['is missing, as in an older save', undefined],
    ['is damaged', { deepest: 'x', leftEdge: null, rightEdge: -5, flung: 1, blasted: 'no' }],
    ['is something else', 'feats'],
  ])('costs nothing but what cannot be proved when the note about it %s', (_, feats) => {
    const start = new Driver();
    wakeBoss(start);
    const d = reopen(start, (data) => { data['feats'] = feats; });
    expect(d.g.boss.mode).toBe('fighting');
    expect(d.g.feats).toEqual({ deepest: 0, leftEdge: 0, rightEdge: 0, flung: false, blasted: true, shocked: true, caught: true, bitten: true, struck: true, tricked: 0 });
    finish(d);
    expect(d.has('quiet')).toBe(false);
  });

  it('proves no way home when the rest of the trip is damaged', () => {
    const start = new Driver();
    start.visit(10, 40);
    Object.assign(start.g.rig, { fuel: 0.3, hull: 1 });
    const d = reopen(start, (data) => { data['charges'] = 'none'; });
    expect(d.g.rig.y).toBeLessThan(0);
    d.drive(0.5);
    expect(d.got).toEqual([]);
  });

  /** One step of a trip that a driver could take in any order. */
  const MOVES: readonly ((d: Driver) => void)[] = [
    (d) => d.visit(0, 30),
    (d) => d.visit(WORLD.width - 1, 30),
    (d) => d.visit(10, 60),
    (d) => { d.g.rig.fuel = 0.45; },
    (d) => { d.g.rig.hull = 1.5; },
    (d) => { d.comeHome(); Object.assign(d.g.rig, { fuel: 10, hull: 20 }); },
    (d) => { d.g.items.slingshot = 1; useItem(d.g, 'slingshot'); d.drive(0.1); },
    (d) => d.drive(1, brake),
    (d) => d.drive(1, brake),
    (d) => { damageRig(d.g, 1, 'gas'); d.look(); },
    (d) => { if (d.g.boss.mode !== 'fallen') wakeBoss(d); },
    useCap,
    useCap,
    (d) => { if (d.g.boss.mode === 'fighting') finish(d); },
  ];

  /** Makes the same moves for the same seed, and closes the page now and then if a test wants that. */
  function playAtRandom(seed: number, closes: boolean): Pick<Driver, 'got'> & Pick<Game, 'feats'> {
    const [dice, closing] = [makeRng(seed), makeRng(seed + 1_000)];
    const got: AchievementId[] = [];
    let d = new Driver();
    for (let i = 0; i < 40 && d.g.status.kind === 'active'; i++) {
      MOVES[Math.floor(dice() * MOVES.length)]?.(d);
      if (!closes || closing() < 0.6 || d.g.status.kind !== 'active') continue;
      got.push(...d.got);
      d = reopen(d);
      expect(d.earlier).toEqual([]);
    }
    return { got: [...got, ...d.got], feats: d.g.feats };
  }
  /** Chosen so that together they unlock everything that the test below names. */
  const SEEDS = [1, 72, 91, 99, 109, 124, 131, 148];

  it.each(SEEDS)('changes nothing about what unlocks, whatever the driver does and whenever it happens (%i)', (seed) => {
    expect(playAtRandom(seed, true)).toEqual(playAtRandom(seed, false));
  });

  it('of a trip with equipment jobs keeps both, and damage to one leaves the other alone', () => {
    const start = new Driver();
    start.visit(0, 30);
    start.drive(2, () => ({ down: true }));
    start.drive(1); // It finishes the tile it has started.
    start.g.rocksCut[0] = 4;
    const { feats, gear, trip } = start.g;
    expect(feats).toMatchObject({ leftEdge: start.g.trip.deepest, rightEdge: 0 });
    expect(trip.tiles).toBeGreaterThan(0);
    expect(trip.told).toEqual(['tank', 'cooling']);
    expect(gear.tank.count).toBeGreaterThanOrEqual(15);
    expect(reopen(start).g).toMatchObject({ feats, gear, trip, rocksCut: [4, 0, 0, 0] });
    expect(reopen(start, (data) => { data['feats'] = 7; }).g).toMatchObject({ gear, trip, rocksCut: [4, 0, 0, 0] });
    // The save of a version with achievements and without equipment jobs has none of the three.
    for (const bad of [undefined, 'x']) {
      start.store.data.delete(PROFILE);
      const later = reopen(start, (data) => { Object.assign(data, { gear: bad, trip: bad, rocksCut: bad }); });
      expect(later.g.feats).toEqual(feats);
      expect(PART_IDS.map((id) => later.g.gear[id].count)).toEqual(PART_IDS.map(() => 0));
      later.visit(WORLD.width - 1, 30);
      expect(later.got).toEqual(['edges']);
      later.comeHome();
      expect(later.g.gear.tank.ready).toBe(false);
    }
  });

  it('is tried with everything that a reload could spoil', () => {
    const runs = SEEDS.map((seed) => playAtRandom(seed, false).got);
    expect(new Set(runs.flat())).toEqual(new Set([...runs.flat(), 'edges', 'fumes', 'scraps', 'landing', 'quiet', 'lost']));
    expect(runs.some((got) => got.includes('beat') && !got.includes('quiet')), 'a charge in the fight').toBe(true);
  });
});

describe('the end of a run', () => {
  it('without echoes is a lost rig and nothing more', () => {
    const d = new Driver();
    wreck(d.g, 'fall');
    d.look();
    expect(cashIn(d.store, d.g)).toBe(true);
    expect(d.got).toEqual(['lost']);
    expect(new Driver(d.store, plainGame(2)).earlier).toEqual([]);
    expect(Object.keys(loadProfile(d.store).achievements)).toEqual(['lost']);
  });

  it('with echoes unlocks both, in the run that ended', () => {
    const d = new Driver();
    d.g.echoes = 1;
    d.look();
    wreck(d.g, 'scuttle');
    d.look();
    cashIn(d.store, d.g);
    expect(d.got).toEqual(['echo', 'runEnded', 'lost']);
    expect(loadProfile(d.store).achievements.runEnded?.run?.number).toBe(1);
  });

  it.each<[string, () => Game]>([
    ['echoes on board', () => Object.assign(plainGame(), { echoes: 5 })],
    ['the echoes of an old win to come', () => oldWin(plainGame())],
  ])('is not the loss of a rig with %s, because that run goes on', (_, game) => {
    const d = new Driver(makeStore(), game());
    wreck(d.g, 'fall');
    d.look();
    expect([d.has('lost'), d.has('runEnded')]).toEqual([true, false]);
    const back = new Driver(d.store, respawn(d.g));
    back.drive(0.1);
    expect(back.has('runEnded')).toBe(false);
    wreck(back.g, 'scuttle');
    back.look();
    expect(back.has('runEnded')).toBe(true);
  });
});

describe('the job board', () => {
  /** A run on a real map, with the jobs that its board offers. */
  const newRun = (): Driver => new Driver(makeStore(), createGame(1));

  function jobOf<K extends JobKind>(g: Game, kind: K): Extract<Job, { kind: K }> {
    const job = g.jobs.find((j): j is Extract<Job, { kind: K }> => j.kind === kind);
    if (!job) throw new Error(`no ${kind}`);
    return job;
  }

  /** Finishes some jobs one after the other, and collects the pay for each. */
  function work(d: Driver, levels: number, kinds: readonly JobKind[] = JOB_KINDS): void {
    for (let i = 0; i < levels; i++) for (const kind of kinds) {
      const job = jobOf(d.g, kind);
      finishJob(d.g, job);
      expect(collectJob(d.g, kind)).toBe(job.pay);
      d.look();
    }
  }

  /** Finishes equipment jobs, and collects the pay for each. */
  function workGear(d: Driver, jobs: number): void {
    for (let i = 0; i < jobs; i++) {
      const id = PART_IDS[i % PART_IDS.length] ?? 'drill';
      finishGear(d.g, id);
      expect(collectGear(d.g, id)).toBeGreaterThan(0);
      d.look();
    }
  }

  it('counts the first equipment job too', () => {
    const d = newRun();
    finishGear(d.g, 'hull');
    d.look();
    expect(d.got, 'the pay still waits').toEqual([]);
    expect(collectGear(d.g, 'hull')).toBeGreaterThan(0);
    d.look();
    expect(d.got).toEqual(['job']);
  });

  it('has a payday for a delivery, a survey, and a gallery only', () => {
    const d = newRun();
    for (const id of PART_IDS) finishGear(d.g, id);
    finishJobs(d.g, ['delivery', 'survey']);
    d.look();
    expect(d.has('payday'), 'equipment jobs do not stand in for the gallery').toBe(false);
    for (const id of PART_IDS) Object.assign(d.g.gear[id], { count: 0, ready: false });
    finishJobs(d.g, ['gallery']);
    d.look();
    expect(d.has('payday'), 'and they do not have to be done').toBe(true);
  });

  it('keeps "Model employee" for a driver who got it when it asked for ten jobs', () => {
    const store = makeStore();
    const tenJobs = { at: 1_790_000_000_000, run: { number: 2, seconds: 3_600 } };
    store.data.set(PROFILE, JSON.stringify({ echoes: 0, perks: {}, runsEnded: 1, endedSeeds: [], achievements: { tenJobs } }));
    const d = new Driver(store, createGame(1));
    expect(d.has('tenJobs')).toBe(true);
    d.g.stats.jobsDone = 20;
    d.look();
    expect(d.got).toEqual(['job']);
    expect(loadProfile(store).achievements.tenJobs).toEqual(tenJobs);
  });

  /** Digs down until there is this much of an ore in the bay. */
  function mine(d: Driver, ore: number, units: number, x: number, row: number): void {
    Object.assign(d.g.upgrades, { drill: 5, bay: 5 });
    d.g.rig.fuel = 10;
    putInCell(d.g, x, row);
    for (let y = row + 1; y <= row + units; y++) setCell(d.g.world, x, y, oreCell(ore));
    const wanted = (d.g.cargo[ore] ?? 0) + units;
    d.drive(units, (g) => ({ down: (g.cargo[ore] ?? 0) < wanted }));
    expect(d.g.cargo[ore]).toBe(wanted);
  }

  it.each([1, 2, 3])('has a payday at level %i, and only with all three jobs done', (level) => {
    for (const last of JOB_KINDS) {
      const d = newRun();
      work(d, level - 1);
      expect(d.g.jobLevels).toEqual({ delivery: level, survey: level, gallery: level });
      finishJobs(d.g, JOB_KINDS.filter((kind) => kind !== last));
      d.look();
      expect(d.has('payday'), `without the ${last}`).toBe(false);
      finishJobs(d.g, [last]);
      d.look();
      expect(d.has('payday')).toBe(true);
    }
  });

  it('wants enough columns of a gallery and both ores of a delivery for a payday', () => {
    const d = newRun();
    d.g.deepestRow = 40;
    work(d, 3);
    const gallery = jobOf(d.g, 'gallery');
    const { ore, units, second } = jobOf(d.g, 'delivery');
    if (!second) throw new Error('level 4 asks for one ore');
    finishJobs(d.g, ['survey']);
    d.g.cargo[ore] = units;
    gallery.dug = gallery.tiles;
    d.look();
    d.g.cargo[second.ore] = second.units;
    d.look();
    expect(d.has('payday'), 'too few columns').toBe(false);
    finishJobs(d.g, ['gallery']);
    d.g.cargo[second.ore] = second.units - 1;
    d.look();
    expect(d.has('payday'), 'too little of the second ore').toBe(false);
    d.g.cargo[second.ore] = second.units;
    d.look();
    expect(d.has('payday')).toBe(true);
  });

  it.each([[2, 'too high up'], [3, 'from the wrong side']])('counts no ore for a payday at level %i that is %s', (level) => {
    const d = newRun();
    work(d, level - 1);
    const { ore, units, place } = jobOf(d.g, 'delivery');
    if (!place) throw new Error('the ore may come from anywhere');
    finishJobs(d.g, ['survey', 'gallery']);
    mine(d, ore, units, 20, 1);
    expect(d.has('payday')).toBe(false);
    mine(d, ore, units, columnsOf(place.side)[0] + 5, place.fromRow + 1);
    expect(d.has('payday')).toBe(true);
  });

  it('has no payday while a level waits for more depth, and has one again after that', () => {
    const d = newRun();
    work(d, 3);
    expect(d.g.jobs).toEqual([]);
    for (const kind of JOB_KINDS) {
      expect(d.has('payday'), `before the ${kind}`).toBe(false);
      d.visit(10, JOB_OPENS[kind][3] ?? 0);
      refreshBoard(d.g);
      finishJobs(d.g, [kind]);
      d.look();
    }
    expect(d.has('payday')).toBe(true);
  });

  it('has no payday once a kind is finished for the run', () => {
    const d = newRun();
    d.g.deepestRow = 500;
    work(d, JOB_LEVEL.max, ['survey']);
    expect(isLineDone(d.g, 'survey')).toBe(true);
    finishJobs(d.g);
    expect(d.g.jobs.map((job) => isJobReady(d.g, job))).toEqual([true, true]);
    d.look();
    expect(d.has('payday')).toBe(false);
  });

  it('counts every pay you collect, for the first job and for twenty in one run', () => {
    let d = newRun();
    work(d, 1, ['gallery']);
    expect(d.got).toEqual(['job']);
    work(d, 2, ['gallery']);
    work(d, 3, ['delivery', 'survey']);
    workGear(d, 10);
    expect(d.g.stats.jobsDone).toBe(19);
    d.visit(10, 40);
    refreshBoard(d.g);
    finishJobs(d.g, ['survey']);
    d.look();
    expect(d.got).toEqual(['job', 'depth100']);
    d = reopen(d);
    expect(collectJob(d.g, 'survey')).toBeGreaterThan(0);
    d.look();
    expect(d.got).toEqual(['tenJobs']);
  });

  /** A trip to the left edge with three jobs of level 5 that are partly done. */
  function halfway(): Driver {
    const d = newRun();
    d.g.deepestRow = 500;
    work(d, 4);
    finishJobs(d.g, []);
    const [delivery, survey, gallery] = [jobOf(d.g, 'delivery'), jobOf(d.g, 'survey'), jobOf(d.g, 'gallery')];
    if (!delivery.second || !delivery.place) throw new Error('level 5 asks for too little');
    d.g.cargo[delivery.ore] = 2;
    d.g.cargo[delivery.second.ore] = 1;
    delivery.place.found.splice(0, 2, 1, 1);
    for (const marker of survey.markers.slice(1)) marker.reached = true;
    Object.assign(gallery, { dug: 6, columns: [4, 5, 6] });
    d.visit(0, 40);
    return d;
  }

  it.each([
    ['', (start: Driver) => start.g.feats, true],
    [', also when the note about the trip is damaged', () => ({ deepest: 'x', leftEdge: -1, flung: 1 }), false],
  ])('and what the trip has done both come back in the middle of a trip%s', (_, note, isWhole) => {
    const start = halfway();
    const d = reopen(start, (data) => { data['feats'] = note(start); });
    expect(d.g.jobs).toEqual(start.g.jobs);
    expect(d.g.jobLevels).toEqual({ delivery: 5, survey: 5, gallery: 5 });
    expect(d.g.feats).toEqual(isWhole ? start.g.feats : { deepest: 0, leftEdge: 0, rightEdge: 0, flung: false, blasted: true, shocked: true, caught: true, bitten: true, struck: true, tricked: 0 });
    expect(d.has('payday')).toBe(false);
    finishJobs(d.g);
    d.visit(WORLD.width - 1, 40);
    expect(d.got).toEqual(isWhole ? ['edges', 'payday'] : ['payday']);
  });
});

describe('outposts with the kit from the permanent upgrades', () => {
  it('take one more to have them all', () => {
    const d = new Driver(makeStore(), createGame(1, { ...NO_PERKS, kit: 1 }));
    for (let i = 0; i < d.g.world.cells.length; i++) if (i < WORLD.width * WORLD.soilRows) d.g.world.cells[i] = CELL.soil;
    setUpOutposts(d, 0, OUTPOST.prices.length);
    expect(d.has('allOutposts')).toBe(false);
    setUpOutposts(d, OUTPOST.prices.length, OUTPOST.prices.length + 1);
    expect(d.has('allOutposts')).toBe(true);
  });
});

describe('a new achievement', () => {
  it('remembers the run, how far into it, and the day', () => {
    const store = makeStore();
    store.data.set(PROFILE, JSON.stringify({ echoes: 0, perks: {}, runsEnded: 2, endedSeeds: [] }));
    const d = new Driver(store);
    d.g.playTime = 4_000.7;
    const before = Date.now();
    d.visit(10, 40);
    const at = loadProfile(store).achievements.depth100;
    expect(at?.run).toEqual({ number: 3, seconds: 4_000 });
    expect(at?.at).toBeGreaterThanOrEqual(before);
    expect(at?.at).toBeLessThanOrEqual(Date.now());
  });

  it('is kept at once, also when the rig is lost before the next save', () => {
    const d = new Driver();
    saveGame(d.store, d.g);
    d.visit(10, 40);
    wreck(d.g, 'fall');
    d.look();
    const saved = loadGame(d.store);
    if (saved.kind !== 'loaded') throw new Error('no save');
    expect(saved.game.deepestRow).toBe(0);
    const next = new Driver(d.store, saved.game);
    expect(next.has('depth100')).toBe(true);
    expect(next.earlier).toEqual([]);
    next.visit(10, 41);
    expect(next.got).toEqual([]);
  });

  it('pays nothing and changes nothing in the game', () => {
    const [watched, alone] = [new Driver(), plainGame()];
    finishJobs(watched.g);
    finishJobs(alone);
    for (const g of [watched.g, alone]) Object.assign(g.stats, { tilesDug: 5_000, oreSold: 3, jobsDone: 20 });
    watched.look();
    expect(watched.got).toEqual(['sale', 'tiles', 'job', 'tenJobs', 'payday']);
    expect(serialize(watched.g)).toBe(serialize(alone));
  });

  it('stays when the driver buys an upgrade and ends a run', () => {
    const d = new Driver();
    d.g.echoes = 9;
    d.visit(10, 40);
    sellOre(d, 2);
    d.g.relics[1] = 1;
    wreck(d.g, 'scuttle');
    d.look();
    const first = loadProfile(d.store);
    expect(cashIn(d.store, d.g)).toBe(true);
    expect(buyPerk(d.store, 'fuel')).toBe(true);
    const { achievements, oresSold, relicsFound } = loadProfile(d.store);
    expect(achievements).toEqual(first.achievements);
    expect(Object.keys(first.achievements).sort()).toEqual(['depth100', 'echo', 'lost', 'runEnded', 'sale']);
    expect({ oresSold, relicsFound }).toEqual({ oresSold: [2], relicsFound: [1] });
  });

  it('collects ores and relics over several runs', () => {
    const store = makeStore();
    const half = ORES.length / 2;
    const first = new Driver(store);
    sellOre(first, ...[...ORES.keys()].slice(0, half));
    first.g.relics.fill(1, 0, 2);
    first.look();
    const second = new Driver(store, plainGame(2));
    second.g.relics.fill(1, 2);
    second.look();
    expect(second.got).toEqual(['relics']);
    sellOre(second, ...[...ORES.keys()].slice(half));
    expect(second.got).toEqual(['relics', 'ores']);
  });

  it('counts no ore that stays in the bay for a delivery', () => {
    const d = new Driver();
    d.g.jobs.splice(0, d.g.jobs.length, { kind: 'delivery', ore: 3, units: 2, pay: 100, accepted: true });
    d.g.cargo[3] = 2;
    d.g.cargo[1] = 1;
    sellAll(d.g);
    d.look();
    expect(loadProfile(d.store).oresSold).toEqual([1]);
  });
});

describe('storage', () => {
  it('is left alone when you sell a known ore or carry a known relic', () => {
    const d = new Driver();
    sellOre(d, 2);
    d.g.relics[1] = 1;
    d.look();
    const write = vi.spyOn(d.store, 'setItem');
    d.look();
    sellOre(d, 2);
    d.g.relics[1] = 1;
    d.look();
    // A second run knows them too, and what the first one unlocked.
    const next = new Driver(d.store, plainGame(2));
    next.g.relics[1] = 1;
    sellOre(next, 2);
    expect(write).not.toHaveBeenCalled();
  });

  it('is never read or written while nothing is new', () => {
    const d = new Driver();
    d.visit(10, 40);
    const read = vi.spyOn(d.store, 'getItem');
    const write = vi.spyOn(d.store, 'setItem');
    d.drive(3, () => ({ right: true }));
    expect(d.g.stats.tilesDug).toBeGreaterThan(0);
    expect(read).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });

  it('that refuses is asked once and not every frame, and unlocks nothing', () => {
    const d = new Driver();
    d.store.full = true;
    const write = vi.spyOn(d.store, 'setItem');
    d.visit(10, 40);
    d.drive(1);
    expect(d.got).toEqual([]);
    expect(write).toHaveBeenCalledOnce();
    d.store.full = false;
    expect(new Driver(d.store, d.g).earlier).toEqual(['depth100']);
  });
});

describe('another tab', () => {
  it('that ended this run stops it from unlocking anything', () => {
    const d = new Driver();
    d.g.echoes = 4;
    d.look();
    cashIn(d.store, d.g);
    const before = d.store.data.get(PROFILE);
    const read = vi.spyOn(d.store, 'getItem');
    d.visit(10, 40);
    sellOre(d, 1);
    wreck(d.g, 'fall');
    d.look();
    expect(d.got).toEqual(['echo']);
    expect(read, 'once is enough').toHaveBeenCalledOnce();
    expect(d.store.data.get(PROFILE)).toBe(before);
  });

  it('that goes on with this run stops it too, also from losing the rig', () => {
    const d = new Driver();
    takeSave(d.store, 'another tab');
    d.visit(10, 40);
    sellOre(d, 1);
    d.g.echoes = 4;
    wreck(d.g, 'fall');
    d.look();
    expect(d.got).toEqual([]);
    expect(d.store.data.has(PROFILE)).toBe(false);
  });

  it('that unlocked the same thing first keeps its date, and it is not announced twice', () => {
    const store = makeStore();
    const [first, second] = [new Driver(store), new Driver(store, plainGame(2))];
    first.g.playTime = 100;
    first.visit(10, 40);
    second.g.playTime = 900;
    second.visit(10, 101);
    expect(second.got).toEqual(['depth500']);
    expect(loadProfile(store).achievements.depth100?.run?.seconds).toBe(100);
  });

  it('that sold other ores and found other relics adds to the same list', () => {
    const store = makeStore();
    const [first, second] = [new Driver(store), new Driver(store, plainGame(2))];
    sellOre(first, 0, 1, 2, 3);
    first.g.relics.fill(1, 0, 2);
    first.look();
    second.g.relics.fill(1, 2);
    second.look();
    sellOre(second, 4, 5, 6, 7, 8, 9);
    expect(second.got).toEqual(['relics', 'ores']);
  });
});

describe('an old save', () => {
  /** A run that got far before the game had achievements. */
  function veteran(): Game {
    const g = plainGame();
    Object.assign(g, { deepestRow: 350, echoes: 12, playTime: 9_000 });
    Object.assign(g.stats, { tilesDug: 2_345, oreSold: 80, jobsDone: 21 });
    for (const id of PART_IDS) g.upgrades[id] = 3;
    g.upgrades.drill = 5;
    g.relics[2] = 1;
    g.outposts.push({ x: 10, row: 40 });
    return g;
  }

  it('unlocks what it proves, without a time', () => {
    const d = new Driver(makeStore(), veteran());
    expect(d.earlier).toEqual(['depth100', 'depth500', 'depth1000', 'depth1600', 'sale', 'tiles', 'job', 'tenJobs', 'outpost', 'echo', 'topPart', 'allParts']);
    expect(loadProfile(d.store).achievements.tiles).toEqual({ at: expect.any(Number), run: null });
    expect(loadProfile(d.store).relicsFound).toEqual([2]);
    d.look();
    expect(d.got).toEqual([]);
    expect(new Driver(d.store, d.g).earlier).toEqual([]);
  });

  it('from before the lamp proves a rig without weak spots, because it loads with a lamp of tier 3', () => {
    const store = makeStore();
    const save = JSON.parse(serialize(veteran()));
    delete save.upgrades.lamp;
    store.data.set('gravelheart.save', JSON.stringify(save));
    const result = loadGame(store);
    if (result.kind !== 'loaded') throw new Error('not loaded');
    expect(result.game.upgrades.lamp).toBe(2);
    expect(new Driver(store, result.game).earlier).toContain('allParts');
  });

  it('proves the Keeper, both that it woke and that it fell', () => {
    const woken = plainGame();
    woken.radioLog.push('wake');
    expect(new Driver(makeStore(), woken).earlier).toEqual(['wake']);
    const beaten = plainGame();
    beaten.boss.mode = 'fallen';
    expect(new Driver(makeStore(), beaten).earlier).toEqual(['wake', 'beat']);
  });

  it.each([
    ['echoes', { echoes: 3, perks: {} }, ['echo', 'runEnded', 'lost']],
    ['an upgrade that took the last echo', { echoes: 0, perks: { fuel: 2 } }, ['echo', 'runEnded', 'lost']],
    ['an augment that took the last echo', { echoes: 0, perks: {}, boughtAugments: ['living'] }, ['echo', 'runEnded', 'lost']],
    ['neither', { echoes: 0, perks: {} }, ['lost']],
  ])('comes with a profile whose ended runs prove a little more, with %s', (_, kept, earlier) => {
    const store = makeStore();
    store.data.set(PROFILE, JSON.stringify({ ...kept, runsEnded: 1, endedSeeds: [77] }));
    expect(new Driver(store).earlier).toEqual(earlier);
    expect(loadProfile(store)).toMatchObject({ ...kept, runsEnded: 1, endedSeeds: [77] });
  });
});

describe('a damaged profile', () => {
  const load = (data: object): ReturnType<typeof loadProfile> => {
    const store = makeStore();
    store.data.set(PROFILE, JSON.stringify({ echoes: 8, perks: { fuel: 2 }, runsEnded: 1, endedSeeds: [7, 'x'], ...data }));
    const profile = loadProfile(store);
    expect(profile).toMatchObject({ echoes: 8, perks: { fuel: 2 }, runsEnded: 1, endedSeeds: [7] });
    return profile;
  };

  it('from before achievements loads as before', () => {
    expect(load({})).toMatchObject({ achievements: {}, oresSold: [], relicsFound: [] });
  });

  it('loses only the achievements that are damaged', () => {
    const good = { at: 1_700_000_000_000, run: { number: 2, seconds: 60 } };
    const achievements = {
      depth100: good, depth500: 'yes', wake: null, beat: { at: 'noon' }, edges: { at: 1e300, run: null }, nonsense: good,
      sale: { at: 5, run: 'first' }, tiles: { at: 5, run: { number: 0 } }, job: { at: 5, run: { number: 1, seconds: 'x' } },
    };
    expect(load({ achievements }).achievements).toEqual({
      depth100: good, sale: { at: 5, run: null }, tiles: { at: 5, run: null }, job: { at: 5, run: { number: 1, seconds: 0 } },
    });
    expect(load({ achievements: [good] }).achievements).toEqual({});
  });

  it('loses only the kinds of ore and relic that do not exist', () => {
    expect(load({ oresSold: [1, 99, 'x', 1, -1, 0.5, 3], relicsFound: 'all' })).toMatchObject({ oresSold: [1, 3], relicsFound: [] });
  });
});

describe('a profile that this version does not fully understand', () => {
  const read = (store: TestStore): unknown => JSON.parse(store.data.get(PROFILE) ?? 'null');

  it('keeps what a newer version has stored there, whatever this one writes', () => {
    const store = makeStore();
    const newer = {
      echoes: 500, perks: { fuel: 1, armor: 9, wings: 3 }, runsEnded: 1, endedSeeds: [7],
      achievements: { flew: { at: 5, run: null } }, best: { depth: 480 },
      oresSold: [0, ORES.length], relicsFound: [RELICS.length],
    };
    const kept = {
      perks: { armor: 9, wings: 3 }, achievements: { flew: { at: 5, run: null } }, best: { depth: 480 },
      oresSold: expect.arrayContaining([0, ORES.length]), relicsFound: expect.arrayContaining([RELICS.length]),
    };
    store.data.set(PROFILE, JSON.stringify(newer));
    const d = new Driver(store);
    d.visit(10, 40);
    expect(read(store)).toMatchObject({ ...kept, echoes: 500, achievements: { flew: { at: 5 }, depth100: { run: { number: 2 } } } });
    sellOre(d, 2);
    d.g.relics[1] = 1;
    d.look();
    const kinds = { oresSold: [0, 2, ORES.length], relicsFound: [1, RELICS.length] };
    expect(read(store)).toMatchObject({ ...kept, ...kinds });
    expect(buyPerk(store, 'fuel')).toBe(true);
    expect(read(store)).toMatchObject({ ...kept, perks: { fuel: 2, armor: 9, wings: 3 } });
    d.g.echoes = 3;
    expect(cashIn(store, d.g)).toBe(true);
    expect(read(store)).toMatchObject({ ...kept, ...kinds, runsEnded: 2 });
  });

  it('counts and shows only what this version knows', () => {
    const store = makeStore();
    const last = ORES.length - 1;
    store.data.set(PROFILE, JSON.stringify({ echoes: 9999, perks: { armor: 9 }, oresSold: [...ORES.keys()].map((i) => (i === last ? ORES.length : i)) }));
    const d = new Driver(store);
    d.visit(10, 40);
    const { perks, oresSold } = loadProfile(store);
    expect(perks.armor).toBe(PERKS.armor.levels.length);
    expect(oresSold).toHaveLength(last);
    expect(buyPerk(store, 'armor')).toBe(false);
    expect(d.has('ores')).toBe(false);
    sellOre(d, last);
    expect(d.has('ores')).toBe(true);
  });

  it('lets a new unlock and a new level replace damaged ones', () => {
    const store = makeStore();
    store.data.set(PROFILE, JSON.stringify({ echoes: 50, perks: { fuel: 'x' }, achievements: { depth100: 'yes' } }));
    const d = new Driver(store);
    d.visit(10, 40);
    expect(d.got).toEqual(['depth100']);
    expect(read(store)).toMatchObject({ perks: { fuel: 0 }, achievements: { depth100: { run: { number: 1 } } } });
    expect(buyPerk(store, 'fuel')).toBe(true);
    expect(read(store)).toMatchObject({ perks: { fuel: 1 } });
  });

  it.each(['{"echoes": 70, "per', '[1, 2]', '"text"'])('is put aside before the first write when it cannot be read: %s', (text) => {
    const store = makeStore();
    store.data.set(PROFILE, text);
    const d = new Driver(store);
    expect(store.data.get(PROFILE)).toBe(text);
    d.visit(10, 40);
    expect(d.got).toEqual(['depth100']);
    expect(store.data.get(`${PROFILE}.unreadable`)).toBe(text);
    d.visit(10, 101);
    expect(store.data.get(`${PROFILE}.unreadable`)).toBe(text);
    expect(d.has('depth500')).toBe(true);
  });

  it('is not put aside when there was none, or when it can be read', () => {
    const d = new Driver();
    d.visit(10, 40);
    d.visit(10, 101);
    expect([...d.store.data.keys()]).toEqual([PROFILE]);
  });
});
