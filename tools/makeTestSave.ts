import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { MAX_ITEM_STACK, RIG, WORLD } from '../src/config';
import { AUGMENT_IDS, PART_OF } from '../src/data/augments';
import { BOSS_KINDS, bossKind, bossTitle, fallenBefore, numberOf, ROUNDS, strengthOf } from '../src/data/bosses';
import { ITEM_IDS } from '../src/data/items';
import { MAPS } from '../src/data/maps';
import { PART_IDS, PARTS } from '../src/data/parts';
import { NO_PERKS, PERK_IDS, PERKS } from '../src/data/perks';
import { radioOf } from '../src/data/radio';
import { newAugments } from '../src/sim/augments';
import { fuelHome } from '../src/sim/home';
import { refreshBoard } from '../src/sim/jobs';
import { beatenInTurn, loadProfile, newRun, saveProfile } from '../src/sim/profile';
import { loadGame, saveGame, type SaveStore } from '../src/sim/save';
import { look } from '../src/sim/sight';
import { depthMeters, maxFuel, maxHull, rigRow, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { collectSave, sealSave, storeOf } from '../src/sim/transfer';
import { getCell, setCell } from '../src/sim/world';
import { formatInt, formatMeters } from '../src/util';

/** The rig stands at most this deep. The two rows below it are the ceiling of the chamber. */
const LAST_ROW = WORLD.soilRows - 3;
const MOST_NOTE = 200;
/** The tiers that every part has. */
const TIERS = Math.min(...PART_IDS.map((id) => PARTS[id].tiers.length));

const HELP = `Makes a test save. It opens next to the player's own game and never touches it.

  npm run test-save -- --row 300 --tier 4 --items cap=3 --note "Dig down to the shelf."

The run
  --seed <number>       The world. Default: 1
  --map <boss>          The map of ${BOSS_KINDS.join(', ')}. Default: as --boss
  --strength <1 to ${ROUNDS}>   Of the boss. Default: 1
  --boss <number>       Map and strength in one: 0 to ${BOSS_KINDS.length - 1} are the maps in order, ${BOSS_KINDS.length} is the first map at strength 2. Default: as --beaten
  --row <1 to ${LAST_ROW}>      Puts the rig in a cave this many rows down, with a shaft up to town. A row is ${WORLD.metersPerRow} m. Default: in town
  --column <0 to ${WORLD.width - 1}>   Default: ${Math.floor(WORLD.spawnX)}
  --tier <1 to ${TIERS}>       Of all parts. Default: 1
  --drill, --hull ...   The tier of one part: ${PART_IDS.join(', ')}. cooling is the shield, which has ${PARTS.cooling.tiers.length} tiers
  --fuel <liters>       Default: a full tank
  --health <points>     What is left of the hull. Default: all of it
  --cash <number>       Default: 20
  --echoes <number>     Found in this run. Default: 0
  --augments <list>     Opens all augments in this run, and puts these on, for example saw,magnet. At most one for each part: ${AUGMENT_IDS.join(', ')}. Default: open are the ones that the wins of the driver have opened, and none is on
  --moves               A run from before the augments, with the moves of the bosses that the driver has beaten
  --items <list>        For example jerrycan=2,cap=5. Up to ${MAX_ITEM_STACK} each: ${ITEM_IDS.join(', ')}
What the driver has from earlier runs
  --beaten <number>     Wins, one boss after the other and then again from the first. Default: just enough to choose this map and strength
  --kept <number>       Echoes to spend. Default: 0
  --perks <list>        Levels of permanent upgrades, for example dig=3,kit=1: ${PERK_IDS.join(', ')}
The save
  --note <text>         What to do or to look at. The game shows it. Up to ${MOST_NOTE} characters
  --out <file>          Default: test-save.txt
  --url <address>       Also prints a link that opens the save at this address`;

/** Something in the options that the person who typed them has to change. */
class WrongOption extends Error {}

function wholeNumber(name: string, text: string | undefined, lo: number, hi: number): number | null {
  if (text === undefined) return null;
  const value = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!(value >= lo && value <= hi)) throw new WrongOption(`--${name} takes a whole number from ${lo} to ${hi}, not "${text}"`);
  return value;
}

/** Reads a list such as `cap=3,foam=1`. */
function amounts<Id extends string>(name: string, text: string | undefined, ids: readonly Id[], most: (id: Id) => number): Partial<Record<Id, number>> {
  const found: Partial<Record<Id, number>> = {};
  for (const entry of text?.split(',') ?? []) {
    const [key, amount] = entry.split('=');
    const id = ids.find((known) => known === key?.trim());
    if (!id) throw new WrongOption(`--${name} does not know "${entry}". It takes a list such as ${ids[0]}=1, with ${ids.join(', ')}`);
    found[id] = wholeNumber(`${name} ${id}=`, amount?.trim() ?? '', 0, most(id)) ?? 0;
  }
  return found;
}

function memory(): SaveStore {
  const texts = new Map<string, string>();
  return { getItem: (key) => texts.get(key) ?? null, setItem: (key, text) => { texts.set(key, text); }, removeItem: (key) => { texts.delete(key); } };
}

/** Puts the rig in a cave, with solid ground under it and an open shaft to the surface. It leaves the ground under the buildings alone. */
function putUnderground(g: Game, column: number, row: number): void {
  const { world, rig } = g;
  const top = Math.max(1, row - 3);
  for (let x = Math.max(0, column - 3); x <= Math.min(WORLD.width - 1, column + 3); x++) {
    for (let y = top; y <= row; y++) setCell(world, x, y, CELL.empty);
    setCell(world, x, row + 1, CELL.soil);
  }
  const exits = Array.from({ length: WORLD.width }, (_, x) => x).filter((x) => getCell(world, x, 0) !== CELL.foundation);
  const exit = exits.sort((a, b) => Math.abs(a - column) - Math.abs(b - column))[0] ?? column;
  for (let x = Math.min(column, exit); x <= Math.max(column, exit); x++) setCell(world, x, 1, CELL.empty);
  setCell(world, exit, 0, CELL.empty);
  // The rig comes down the shaft, so the driver has seen it. A tremor keeps only a way open that somebody has seen.
  for (let y = 1; y <= row; y++) {
    setCell(world, column, y, CELL.empty);
    Object.assign(rig, { x: column + 0.5, y: y + 1 - RIG.halfHeight });
    look(g);
  }
  g.deepestRow = rigRow(g);
}

function parse(args: readonly string[]) {
  const text = { type: 'string' } as const;
  try {
    return parseArgs({
      args: [...args],
      options: {
        seed: text, map: text, strength: text, boss: text, row: text, column: text, tier: text, fuel: text, health: text, cash: text, echoes: text, items: text, augments: text,
        beaten: text, kept: text, perks: text, note: text, out: text, url: text, help: { type: 'boolean' }, moves: { type: 'boolean' },
        drill: text, hull: text, engine: text, tank: text, cooling: text, bay: text, lamp: text,
      },
    }).values;
  } catch (error) {
    throw new WrongOption(error instanceof Error ? error.message : String(error));
  }
}
type Options = ReturnType<typeof parse>;

function linkTo(address: string, code: string): string {
  if (!/^https?:/.test(address) || !URL.canParse(address)) throw new WrongOption(`--url takes an address that starts with http, not "${address}"`);
  return Object.assign(new URL(address), { hash: `save=${code}` }).href;
}

export interface TestSave {
  readonly code: string;
  readonly file: string;
  /** What to tell the person who asked for it. */
  readonly report: readonly string[];
}

export async function makeTestSave(o: Options): Promise<TestSave> {
  const number = (name: 'seed' | 'strength' | 'boss' | 'row' | 'column' | 'tier' | 'fuel' | 'health' | 'cash' | 'echoes' | 'beaten' | 'kept' | (typeof PART_IDS)[number], lo: number, hi: number) =>
    wholeNumber(name, o[name], lo, hi);
  if (o.boss !== undefined && (o.map ?? o.strength) !== undefined) throw new WrongOption('--boss already says which map and which strength');
  const strength = number('strength', 1, ROUNDS);
  const map = BOSS_KINDS.find((known) => known === (o.map ?? BOSS_KINDS[0]));
  if (!map) throw new WrongOption(`--map takes ${BOSS_KINDS.join(', ')}, not "${o.map}"`);
  const chosen = o.map === undefined && strength === null ? null : numberOf(map, (strength ?? 1) - 1);
  const boss = chosen ?? number('boss', 0, 99) ?? number('beaten', 0, 99) ?? 0;
  const beaten = number('beaten', 0, 99) ?? boss;
  const perks = { ...NO_PERKS, ...amounts('perks', o.perks, PERK_IDS, (id) => PERKS[id].levels.length) };
  const note = o.note?.trim() ?? '';
  if (note.length > MOST_NOTE) throw new WrongOption(`--note has ${note.length} characters, and it can have ${MOST_NOTE}`);

  const store = memory();
  saveProfile(store, { ...loadProfile(store), echoes: number('kept', 0, 1e9) ?? 0, perks, runsEnded: beaten, bosses: beatenInTurn(beaten) });
  const profile = loadProfile(store);
  const kind = bossKind(boss);
  // With a small --beaten, the run knows of more wins than the profile, as after the loss of a profile.
  const bossesBeaten = Math.max(profile.bossesBeaten, fallenBefore(kind, strengthOf(boss)));
  const g = newRun(number('seed', 0, 2 ** 31 - 1) ?? 1, { ...profile, bossesBeaten }, kind, strengthOf(boss));
  const tier = number('tier', 1, TIERS) ?? 1;
  for (const id of PART_IDS) g.upgrades[id] = (number(id, 1, PARTS[id].tiers.length) ?? tier) - 1;
  if (o.moves && o.augments !== undefined) throw new WrongOption('--moves is for a run without augments, so it does not go with --augments');
  if (o.moves) g.augments = null;
  if (o.augments !== undefined) {
    g.augments = newAugments();
    for (const name of o.augments.split(',').map((text) => text.trim()).filter((text) => text !== '')) {
      const id = AUGMENT_IDS.find((known) => known === name);
      if (!id) throw new WrongOption(`--augments does not know "${name}". It takes ${AUGMENT_IDS.join(', ')}`);
      const old = g.augments.fitted[PART_OF[id]];
      if (old) throw new WrongOption(`--augments has ${old} and ${id}, and both go on the same part`);
      g.augments.fitted[PART_OF[id]] = id;
    }
  }
  Object.assign(g.items, amounts('items', o.items, ITEM_IDS, () => MAX_ITEM_STACK));
  g.cash = number('cash', 0, 1e9) ?? g.cash;
  g.echoes = number('echoes', 0, 1e6) ?? 0;
  const column = number('column', 0, WORLD.width - 1);
  const row = number('row', 1, LAST_ROW);
  if (row !== null) putUnderground(g, column ?? Math.floor(WORLD.spawnX), row);
  else if (column !== null) g.rig.x = column + 0.5;
  g.rig.fuel = number('fuel', 1, maxFuel(g)) ?? maxFuel(g);
  g.rig.hull = number('health', 1, maxHull(g)) ?? maxHull(g);
  // The board has to fit the depth and the parts. And the radio would tell about the whole way down at once, with a bonus each time.
  g.jobs.length = 0;
  refreshBoard(g);
  for (const { id, trigger } of radioOf(g)) {
    if (trigger.kind === 'start' || trigger.kind === 'shield' || (trigger.kind === 'depth' && trigger.row <= g.deepestRow) || (trigger.kind === 'echo' && g.echoes > 0)) g.radioLog.push(id);
  }

  saveGame(store, g);
  const save = { ...collectSave(store, true), note };
  const opened = loadGame(storeOf(save));
  if (opened.kind !== 'loaded' || opened.game.rig.y !== g.rig.y) throw new Error('The game does not open this save where the rig stands. That is a mistake in this script.');

  const code = await sealSave(save);
  const way = fuelHome(g);
  return {
    code, file: o.out ?? 'test-save.txt',
    report: [
      `Seed ${g.seed} in ${MAPS[kind].place}, with the ${bossTitle(boss)} at the bottom. The rig is ${row === null ? 'in town' : `${formatMeters(depthMeters(g))} down, at column ${Math.floor(g.rig.x)}`}.`,
      ...(way > g.rig.fuel ? [`The way home takes about ${Math.ceil(way)} L, and the tank has ${g.rig.fuel} L. The rig cannot get back on its own.`] : []),
      `The code has ${formatInt(code.length)} characters:`,
      code,
      ...(o.url === undefined ? [] : ['The link:', linkTo(o.url, code)]),
    ],
  };
}

function write(file: string, code: string): void {
  try {
    writeFileSync(file, code);
  } catch (error) {
    throw new WrongOption(`--out does not work: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Returns the exit code. */
export async function main(args: readonly string[], say: (line: string) => void = console.log): Promise<number> {
  try {
    const options = parse(args);
    if (options.help) { say(HELP); return 0; }
    const { code, file, report } = await makeTestSave(options);
    write(file, code);
    say(`Wrote ${file}.`);
    for (const line of report) say(line);
    return 0;
  } catch (error) {
    if (!(error instanceof WrongOption)) throw error;
    say(`${error.message}\nFor all options: npm run test-save -- --help`);
    return 1;
  }
}
