import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { AUGMENT_IDS, OPENED_BY } from '../src/data/augments';
import { BOSS_KINDS, strengthOf } from '../src/data/bosses';
import { BUILDINGS } from '../src/data/buildings';
import { JOB_DEPTH } from '../src/data/jobs';
import { hasMove } from '../src/data/moves';
import { PART_IDS } from '../src/data/parts';
import { askFlip } from '../src/sim/flip';
import { resumeRadio, tremor } from '../src/sim/game';
import { fuelHome } from '../src/sim/home';
import { loadProfile, openAugments } from '../src/sim/profile';
import { isInGround } from '../src/sim/rig';
import { loadGame } from '../src/sim/save';
import { sightAt } from '../src/sim/sight';
import { maxFuel, maxHull, type Game } from '../src/sim/state';
import { tileOf } from '../src/sim/tiles';
import { readSave, storeOf, type Save } from '../src/sim/transfer';
import { getCell } from '../src/sim/world';
import { main } from '../tools/makeTestSave';
import { DT, run } from './helpers';

const folder = mkdtempSync(join(tmpdir(), 'gravelheart-'));
const file = join(folder, 'save.txt');
let said: string[] = [];
const make = (...args: string[]): Promise<number> => { said = []; return main([...args, '--out', file], (line) => said.push(line)); };

afterAll(() => {
  unlinkSync(file);
  rmdirSync(folder);
});

async function open(code: string): Promise<{ save: Save; g: Game }> {
  const result = await readSave(code);
  if (result.kind !== 'read') throw new Error(result.reason);
  const run = loadGame(storeOf(result.save));
  if (run.kind !== 'loaded') throw new Error(`the run does not open: ${JSON.stringify(run)}`);
  return { save: result.save, g: run.game };
}

async function made(...args: string[]): Promise<{ save: Save; g: Game }> {
  expect(await make(...args), said.join('\n')).toBe(0);
  return open(readFileSync(file, 'utf8'));
}

describe('the script for test saves', () => {
  it('puts every option in the save, and prints the code that it writes', async () => {
    const { save, g } = await made('--seed', '77', '--boss', '1', '--row', '300', '--column', '8', '--tier', '4', '--drill', '6', '--lamp', '2', '--cash', '1234', '--echoes', '21',
      '--items', 'cap=3, fork=10', '--beaten', '3', '--kept', '400', '--perks', 'dig=3,kit=1', '--fuel', '30', '--health', '44', '--note', ' Dig down to the shelf. ', '--url', 'https://example.com/game/#top');
    expect(save).toMatchObject({ isTest: true, note: 'Dig down to the shelf.' });
    expect(g).toMatchObject({ seed: 77, bossNumber: 1, cash: 1_234, echoes: 21, deepestRow: 301, perks: { dig: 3, kit: 1, jobs: 0 } });
    expect(g.boss.kind).toBe('choir');
    expect([Math.floor(g.rig.x), Math.floor(g.rig.y), g.rig.fuel, g.rig.hull]).toEqual([8, 300, 30, 44]);
    expect(g.upgrades).toEqual({ drill: 5, hull: 3, engine: 3, tank: 3, cooling: 3, bay: 3, lamp: 1 });
    // The kit is the one from the permanent upgrade.
    expect(g.items).toEqual({ jerrycan: 0, foam: 0, cap: 3, breach: 0, slingshot: 0, recall: 0, outpost: 1, fork: 10 });
    expect(loadProfile(storeOf(save))).toMatchObject({ echoes: 400, bossesBeaten: 3, runsEnded: 3, perks: { dig: 3, kit: 1 } });
    const code = readFileSync(file, 'utf8');
    expect(said).toContain(code);
    expect(said).toContain(`https://example.com/game/#save=${code}`);
    expect(said[1]).toBe('Seed 77 in Bell Frost, with the Choir at the bottom. The rig is 1,505\u00a0m down, at column 8.');
  });

  it('opens all augments when asked, and puts these on their parts', async () => {
    expect(await make('--tier', '5', '--augments', 'saw, flip')).toBe(0);
    expect((await open(readFileSync(file, 'utf8'))).g.augments).toMatchObject({ fitted: { drill: 'saw', engine: 'flip' }, brought: null, open: AUGMENT_IDS });
    // None on the rig yet, so the driver chooses in the Works.
    expect(await make('--augments', '')).toBe(0);
    expect((await open(readFileSync(file, 'utf8'))).g.augments?.fitted).toEqual({});
    for (const [wrong, why] of [['laser', 'does not know "laser"'], ['saw,cut', 'saw and cut, and both go on the same part']] as const) {
      expect(await make('--augments', wrong)).toBe(1);
      expect(said.join(' ')).toContain(why);
    }
  });

  it('makes a run like a real new one without them, or one from before the augments', async () => {
    for (const [args, open] of [[[], []], [['--beaten', '2'], ['slam', 'pitch']]] as const) {
      const { save, g } = await made('--tier', '5', ...args);
      expect(g.augments).toMatchObject({ fitted: {}, brought: null, open: openAugments(loadProfile(storeOf(save))) });
      expect(g.augments?.open).toEqual(AUGMENT_IDS.filter((id) => OPENED_BY[id].by === 'start' || open.some((won) => won === id)));
    }
    const { save, g } = await made('--moves', '--beaten', '2');
    expect([g.augments, loadProfile(storeOf(save)).bossesBeaten]).toEqual([null, 2]);
  });

  it('knows the seventh tier, which only the shield has', async () => {
    expect((await made('--tier', '6', '--cooling', '7')).g.upgrades).toEqual({ drill: 5, hull: 5, engine: 5, tank: 5, cooling: 6, bay: 5, lamp: 5 });
    await make('--help');
    expect(said.join('\n')).toContain('cooling is the shield, which has 7 tiers');
  });

  it('makes a new rig in town without any option', async () => {
    const { save, g } = await made();
    expect(g).toMatchObject({ seed: 1, bossNumber: 0, cash: 20, echoes: 0, deepestRow: 0 });
    expect(g.rig).toMatchObject({ x: WORLD.spawnX, y: -RIG.halfHeight, fuel: 12, hull: 20 });
    expect(g.jobs).toHaveLength(3);
    expect(loadProfile(storeOf(save))).toMatchObject({ echoes: 0, bossesBeaten: 0 });
    expect((await made('--column', '3')).g.rig.x).toBe(3.5);
  });

  it('takes the number of the boss from the bosses beaten, and the other way around', async () => {
    const [byBoss, byBeaten] = [await made('--boss', '3'), await made('--beaten', '3')];
    for (const { save, g } of [byBoss, byBeaten]) expect([g.bossNumber, loadProfile(storeOf(save)).bossesBeaten]).toEqual([3, 3]);
  });

  it('takes a map and a strength, for a driver who has just opened both', async () => {
    for (const [i, map] of BOSS_KINDS.entries()) {
      const { save, g } = await made('--map', map);
      expect([g.boss.kind, g.bossPay, g.beatenBefore, loadProfile(storeOf(save)).bossesBeaten]).toEqual([map, [500, 750, 1_000, 1_250, 1_500][i], i, i]);
    }
    const { save, g } = await made('--map', 'choir', '--strength', '3');
    expect([g.boss.kind, strengthOf(g.bossNumber), g.bossPay]).toEqual(['choir', 2, 1_125]);
    expect(loadProfile(storeOf(save)).bosses.choir).toEqual({ wins: 2, strengths: 2 });
    expect((await made('--map', 'keeper', '--beaten', '9')).g).toMatchObject({ bossNumber: 0, beatenBefore: 5 });
    expect((await made('--strength', '2')).g).toMatchObject({ boss: { kind: 'keeper' }, bossPay: 625 });
  });

  it('gives a driver with four wins the move of the Vise on every map in a run from before the augments, and the radio tells how it works', async () => {
    for (const map of BOSS_KINDS) {
      const { save, g } = await made('--moves', '--beaten', '4', '--map', map, '--row', '300', '--tier', '5');
      expect(hasMove(loadProfile(storeOf(save)).bossesBeaten, 'flip')).toBe(true);
      // The page does this when it opens the save.
      g.bossesBeaten = loadProfile(storeOf(save)).bossesBeaten;
      g.events.length = 0;
      resumeRadio(g);
      expect(g.events.flatMap((e) => (e.kind === 'radio' ? [e.message.id] : []))).toContain('hinge');
      askFlip(g);
      run(g, DT);
      expect(g.flip.pull).toBe(-1);
    }
    expect(hasMove(loadProfile(storeOf((await made('--beaten', '3')).save)).bossesBeaten, 'flip')).toBe(false);
  });

  it('makes a run that knows of more wins than the profile', async () => {
    for (const [args, fallen] of [[['--map', 'listener'], 2], [['--map', 'choir', '--strength', '3'], 2], [['--map', 'vise'], 3], [['--map', 'understudy'], 4], [['--boss', '5'], 1]] as const) {
      const { save, g } = await made(...args, '--beaten', '0');
      const opened = loadGame(storeOf(save));
      expect([g.beatenBefore, opened.kind === 'loaded' && opened.game.beatenBefore, loadProfile(storeOf(save)).bossesBeaten]).toEqual([fallen, fallen, 0]);
    }
  });

  it.each([
    [['--map', 'moon'], /--map takes keeper, choir, listener, vise, understudy, not "moon"/],
    [['--strength', '5'], /--strength takes a whole number from 1 to 4/],
    [['--map', 'choir', '--boss', '1'], /--boss already says/],
  ])('refuses a map or strength that is not there: %s', async (args, says) => {
    expect(await make(...args)).toBe(1);
    expect(said.join('\n')).toMatch(says);
  });

  it('runs from the command line', async () => {
    const out = execFileSync(process.execPath, ['tools/test-save.mjs', '--row', '40', '--note', 'From the command line.', '--out', file], { cwd: `${import.meta.dirname}/..`, encoding: 'utf8' });
    const code = readFileSync(file, 'utf8');
    expect(out).toContain(code);
    expect((await open(code)).save.note).toBe('From the command line.');
    const failed = (): string => { try { execFileSync(process.execPath, ['tools/test-save.mjs', '--rows', '40'], { cwd: `${import.meta.dirname}/..`, encoding: 'utf8' }); return 'worked'; } catch (error) { return `${Reflect.get(Object(error), 'status')} ${Reflect.get(Object(error), 'stdout')}`; } };
    expect(failed()).toMatch(/^1 Unknown option '--rows'/);
  }, 30_000);
});

describe('a wrong option', () => {
  beforeAll(async () => { await make('--seed', '5'); });

  const WRONG: readonly (readonly [args: string, says: string])[] = [
    ['--deep 5', "Unknown option '--deep'"],
    ['300', "Unexpected argument '300'"],
    ['--row', "Option '--row' argument"],
    ['--row 0', '--row takes a whole number from 1 to 517, not "0"'],
    ['--row 518', 'from 1 to 517'],
    ['--row 1.5', 'not "1.5"'],
    ['--column 40', '--column takes a whole number from 0 to 39'],
    ['--tier 0', '--tier takes a whole number from 1 to 6'],
    ['--drill 7', '--drill takes a whole number from 1 to 6'],
    ['--tier 7', '--tier takes a whole number from 1 to 6'],
    ['--cooling 8', '--cooling takes a whole number from 1 to 7'],
    ['--cash lots', 'not "lots"'],
    ['--cash=-5', 'not "-5"'],
    ['--fuel 13', '--fuel takes a whole number from 1 to 12'],
    ['--health 21', '--health takes a whole number from 1 to 20'],
    ['--items rope=1', '--items does not know "rope=1". It takes a list such as jerrycan=1'],
    ['--items cap', 'takes a whole number from 0 to 10, not ""'],
    ['--items cap=11', '--items cap= takes a whole number from 0 to 10, not "11"'],
    ['--perks kit=4', '--perks kit= takes a whole number from 0 to 3'],
    ['--moves --augments saw', '--moves is for a run without augments, so it does not go with --augments'],
    ['--url example.com', '--url takes an address that starts with http'],
    [`--note ${'x'.repeat(201)}`, '--note has 201 characters, and it can have 200'],
  ];

  it.each(WRONG)('%s stops with a clear message and writes nothing', async (args, says) => {
    const before = readFileSync(file, 'utf8');
    expect(await make(...args.split(' '))).toBe(1);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(says);
    expect(said[0]).toContain('npm run test-save -- --help');
    expect(readFileSync(file, 'utf8')).toBe(before);
  });

  it('is also a file that nobody can write', async () => {
    expect(await main(['--out', join(folder, 'missing', 'save.txt')], (line) => said.push(line))).toBe(1);
    expect(said.at(-1)).toMatch(/^--out does not work: .*no such file or directory/);
  });

  it('is easy to find in the help, which names every option', async () => {
    expect(await make('--help')).toBe(0);
    for (const name of ['seed', 'map', 'strength', 'boss', 'row', 'column', 'tier', 'fuel', 'health', 'cash', 'echoes', 'items', 'beaten', 'kept', 'perks', 'augments', 'moves', 'note', 'out', 'url', ...PART_IDS]) expect(said[0], name).toMatch(new RegExp(`--${name}|\\b${name}\\b`));
  });
});

describe('a rig that starts underground', () => {
  /** Flies up the shaft and then sideways to the hole in the ground, as a player would. */
  function flyHome(g: Game): void {
    const exits = Array.from({ length: WORLD.width }, (_, x) => x).filter((x) => getCell(g.world, x, 0) === 0);
    for (let t = 0; t < 200 && g.rig.y > -1 && g.status.kind === 'active'; t += DT) {
      const target = g.rig.y > 1.9 ? Math.floor(g.rig.x) + 0.5 : (exits.sort((a, b) => Math.abs(a - g.rig.x) - Math.abs(b - g.rig.x))[0] ?? 0) + 0.5;
      const gap = target - g.rig.x;
      run(g, DT / 2, { up: true, left: gap < -0.08, right: gap > 0.08 });
    }
  }

  const PLACES = [1, 2, 3, 4, 40, 200, 517].flatMap((row) => [0, 6, 13, 19, 25, 36, 39].map((column) => [row, column] as const));

  it.each(PLACES)('stands in an open cave at row %i and column %i, and stays there', async (row, column) => {
    const { g } = await made('--seed', String(row * 40 + column), '--tier', '5', '--row', String(row), '--column', String(column));
    expect(isInGround(g, g.rig.x, g.rig.y)).toBe(false);
    for (let x = Math.max(0, column - 3); x <= Math.min(39, column + 3); x++) {
      for (let y = Math.max(1, row - 3); y <= row; y++) expect(getCell(g.world, x, y), `${x}, ${y}`).toBe(0);
      expect(tileOf(getCell(g.world, x, row + 1)).kind).toBe('soil');
    }
    for (const b of BUILDINGS) for (let x = b.x; x < b.x + b.width; x++) expect(tileOf(getCell(g.world, x, 0)).kind).toBe('foundation');
    const { y } = g.rig;
    const events = run(g, 1);
    expect(g.rig.y).toBeCloseTo(y, 1);
    expect(g.rig.grounded).toBe(true);
    expect(g.rig.hull).toBe(maxHull(g));
    // No bonus for a way down that nobody drove, and no messages about it.
    expect(g.cash).toBe(20);
    expect(events.filter((e) => e.kind === 'radio' && e.message.trigger.kind === 'depth')).toEqual([]);
  });

  it.each([[40, 19], [200, 6], [517, 25], [517, 0]])('gets home from row %i and column %i on less than the tank it has, also after tremors', async (row, column) => {
    const { g } = await made('--tier', '5', '--row', String(row), '--column', String(column));
    const way = fuelHome(g);
    expect(way).toBeGreaterThan(0);
    expect(way).toBeLessThan(maxFuel(g));
    for (let y = 1; y <= row; y++) expect(sightAt(g, column, y), `row ${y}`).not.toBe('unseen');
    for (let i = 0; i < 20; i++) tremor(g);
    flyHome(g);
    expect(g.status.kind).toBe('active');
    expect(g.rig.y).toBeLessThan(0);
    expect(said.join()).not.toContain('cannot get back');
  });

  it('comes with a word about a tank that is too small for the way home', async () => {
    await made('--row', '400');
    expect(said.join('\n')).toMatch(/The way home takes about \d+ L, and the tank has 12 L\. The rig cannot get back on its own\./);
  });

  const jobRows = ({ jobs }: Game): readonly number[] =>
    jobs.flatMap((job) => (job.kind === 'survey' ? job.markers.map((m) => m.row) : job.kind === 'gallery' ? [job.fromRow] : []));

  it.each(['1', '2', '3', '4'])('has jobs for its depth, unless its parts are too weak for that (seed %s)', async (seed) => {
    for (const row of [200, 517]) {
      const [strong, weak] = [await made('--seed', seed, '--row', String(row), '--tier', '5'), await made('--seed', seed, '--row', String(row))];
      expect(strong.g.jobs.map((job) => job.kind)).toEqual(['delivery', 'survey', 'gallery']);
      const rows = jobRows(strong.g);
      expect(Math.min(...rows)).toBeGreaterThan(row * JOB_DEPTH.from[0] - 5);
      expect(Math.max(...rows)).toBeLessThanOrEqual(row + 1);
      // One small tank is not enough for anything deeper.
      expect(Math.max(...jobRows(weak.g))).toBeLessThan(40);
    }
  });

  it('has heard about echoes if it has some, and only then', async () => {
    const heard = async (echoes: string): Promise<boolean> => {
      const { g } = await made('--tier', '5', '--row', '200', '--echoes', echoes);
      const isNew = run(g, 1).some((e) => e.kind === 'radio' && e.message.trigger.kind === 'echo');
      expect(isNew).toBe(false);
      return g.radioLog.includes('echo');
    };
    expect(await heard('5')).toBe(true);
    expect(await heard('0')).toBe(false);
  });

  it('is a new run, so nobody tells it that the cooling became a shield', async () => {
    for (const args of [[], ['--row', '300'], ['--tier', '3', '--row', '517']]) {
      const { g } = await made(...args);
      expect(g.upgrades.cooling).toBeLessThan(4);
      resumeRadio(g);
      expect(g.events, args.join(' ')).toEqual([]);
    }
  });

  it('digs on into the chamber from the last row', async () => {
    const { g } = await made('--tier', '5', '--row', '517', '--boss', '1');
    run(g, 6, { down: true });
    expect(g.boss.mode).toBe('fighting');
  });
});
