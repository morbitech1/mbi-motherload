import { describe, expect, it, vi } from 'vitest';
import { WORLD } from '../src/config';
import { useItem } from '../src/sim/game';
import { cashIn, dropEndedSave, loadProfile, saveProfile } from '../src/sim/profile';
import { hasSave, holdsSave, loadGame, saveGame, serialize, takeSave, type SaveStore } from '../src/sim/save';
import { seal, unseal } from '../src/sim/seal';
import { createGame, endFall, maxFuel, maxHull, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { collectSave, isEmpty, leaveRun, noteOf, placeSave, readSave, refusalFor, sealSave, storedIn, storeOf, unreadableIn, withRun, type Save } from '../src/sim/transfer';
import { loadWin } from '../src/sim/win';
import { setCell } from '../src/sim/world';
import * as worlds from '../src/sim/world';
import { makeStore, putInCell, run, type TestStore } from './helpers';

/** A run that has been going on for a while. */
function game(seed: number, playTime = 100, cash = 777): Game {
  return Object.assign(createGame(seed), { playTime, cash });
}

/** A device with a run and some echoes. */
function device(g: Game | null, echoes = 0): TestStore {
  const store = makeStore();
  if (echoes > 0) saveProfile(store, { ...loadProfile(store), echoes });
  if (g) saveGame(store, g);
  return store;
}

/** Sends everything on a device through the text of a code. */
async function pack(store: SaveStore, isTest = false): Promise<Save> {
  const result = await readSave(await sealSave(collectSave(store, isTest)));
  if (result.kind !== 'read') throw new Error(`refused: ${result.reason}`);
  return result.save;
}

function opened(store: SaveStore): Game {
  const result = loadGame(store);
  if (result.kind !== 'loaded') throw new Error(`no run: ${JSON.stringify(result)}`);
  return result.game;
}

/** Everything a save holds. The rig finds out anew at every step whether it flies or drives. */
function state(g: Game): unknown {
  const data = JSON.parse(serialize(g));
  Object.assign(data.rig, { thrusting: null, driving: null });
  return data;
}

/** Has room for this many letters, as a real one does. */
function small(store: TestStore, room: number): TestStore {
  const { data } = store;
  return { ...store, setItem: (key, value) => {
    const used = [...data].reduce((sum, [k, text]) => sum + (k === key ? 0 : text.length), 0);
    if (used + value.length > room) throw new Error('storage is full');
    data.set(key, value);
  } };
}

const contents = (store: TestStore): ReadonlyMap<string, string> => new Map(store.data);

describe('a run that goes from one device to another', () => {
  function rig(row: number, bossNumber = 0): Game {
    const g = createGame(9, undefined, bossNumber);
    Object.assign(g.upgrades, { drill: 4, hull: 4, tank: 4, engine: 3, cooling: 3, bay: 2, lamp: 3 });
    Object.assign(g.items, { cap: 3, foam: 2 });
    Object.assign(g.rig, { fuel: maxFuel(g), hull: maxHull(g) });
    g.echoes = 7;
    putInCell(g, 14, row);
    g.deepestRow = row + 1;
    return g;
  }

  /** A rig that has fallen this long into a shaft with a floor 25 rows down. It has the move from the Keeper. */
  function aboveShaft(seconds: number, down = false): Game {
    const g = rig(200, 1);
    for (let y = 201; y < 225; y++) setCell(g.world, 14, y, CELL.empty);
    setCell(g.world, 14, 225, CELL.soil);
    endFall(g.rig); // It begins here, and not where the rig was before.
    run(g, 0.05);
    run(g, seconds, { down });
    return g;
  }

  const MOMENTS: readonly [name: string, make: () => Game, isThere: (g: Game) => boolean, input: Partial<Controls>][] = [
    ['a dig', () => { const g = rig(200); setCell(g.world, 14, 201, CELL.soil); run(g, 0.2, { down: true }); return g; }, (g) => g.rig.action.kind === 'digging', { down: true }],
    ['a fall', () => { const g = rig(200); for (let y = 201; y < 215; y++) setCell(g.world, 14, y, CELL.empty); run(g, 0.5); return g; }, (g) => g.rig.vy > 3 && !g.rig.grounded, {}],
    // Down counts only if the driver pressed it in the air, so the save has to know when that was.
    ['a fall with the key for a slam down', () => aboveShaft(0.45, true), (g) => g.rig.press === 'new' && !g.rig.slamming && g.rig.y - g.rig.fallFrom > 1, { down: true }],
    ['a fall with that key held since before', () => { const g = aboveShaft(0.5); g.rig.press = 'old'; run(g, 0.1, { down: true }); return g; }, (g) => g.rig.press === 'old' && g.rig.y - g.rig.fallFrom > 1, { down: true }],
    ['a slam', () => aboveShaft(0.8, true), (g) => g.rig.slamming && g.rig.y - g.rig.fallFrom > 3, {}],
    ['the fall of a charge', () => {
      const g = rig(200, 1);
      for (let y = 201; y < 260; y++) for (const x of [14, 15]) setCell(g.world, x, y, CELL.empty);
      g.items.breach = 1;
      useItem(g, 'breach');
      run(g, 0.4);
      return g;
    }, (g) => (g.charges[0]?.vy ?? 0) > 3 && g.charges[0]!.seenBelow < 210, {}],
    ['a fight with the Keeper', () => { const g = rig(300); Object.assign(g.rig, { y: WORLD.soilRows + 4 }); run(g, 5, { up: true }); return g; }, (g) => g.boss.mode === 'fighting', { up: true }],
    ['a fight with the Choir', () => { const g = rig(300, 1); Object.assign(g.rig, { y: WORLD.soilRows + 4 }); run(g, 5, { up: true }); return g; }, (g) => g.boss.mode === 'fighting', { up: true }],
  ];

  it.each(MOMENTS.flatMap((moment) => [false, true].map((isTest) => [moment[0], isTest, moment] as const)))('goes on in the middle of %s (as a test save: %s)', async (_, isTest, [, make, isThere, input]) => {
    const g = make();
    expect(isThere(g)).toBe(true);
    const there = makeStore();
    expect(placeSave(there, await pack(device(g), isTest), 'page')).toBeNull();
    const moved = opened(there);
    expect(isThere(moved)).toBe(true);
    expect(state(moved)).toEqual(state(g));
    expect(moved.world.cells).toEqual(g.world.cells);
    for (const each of [g, moved]) run(each, 2, input);
    expect(state(moved)).toEqual(state(g));
    expect(moved.world.cells).toEqual(g.world.cells);
  });

  it('comes with everything else that the driver has, also what only a newer version knows', async () => {
    const here = device(game(5), 120);
    const profile = { ...JSON.parse(here.getItem('gravelheart.profile') ?? ''), bossesBeaten: 2, runsEnded: 3, badges: ['later'] };
    here.setItem('gravelheart.profile', JSON.stringify(profile));
    here.setItem('gravelheart.win', JSON.stringify({ seed: 3, bossNumber: 1, deepestRow: 534, playTime: 60, echoes: 2 }));
    const there = device(game(6), 40);
    expect(placeSave(there, await pack(here), 'page')).toBeNull();
    for (const key of ['save', 'win']) expect(there.getItem(`gravelheart.${key}`), key).toBe(here.getItem(`gravelheart.${key}`));
    expect(JSON.parse(there.getItem('gravelheart.profile') ?? '')).toEqual(profile);
    expect(loadProfile(there)).toMatchObject({ echoes: 120, bossesBeaten: 2, runsEnded: 3 });
    expect(loadWin(there)?.bossNumber).toBe(1);
  });

  it('brings no profile if there is none, so the device has only the run', async () => {
    const there = device(null, 40);
    placeSave(there, await pack(device(game(5))), 'page');
    expect(there.getItem('gravelheart.profile')).toBeNull();
  });

  it('leaves the settings of both devices where they are', async () => {
    const here = device(game(5));
    for (const key of ['zoom', 'joypad', 'steering']) here.setItem(`gravelheart.${key}`, 'here');
    const there = makeStore();
    there.setItem('gravelheart.joypad', 'left');
    expect(await sealSave(collectSave(here, false))).toBe(await sealSave(collectSave(device(game(5)), false)));
    placeSave(there, await pack(here), 'page');
    expect(there.getItem('gravelheart.joypad')).toBe('left');
    for (const key of ['zoom', 'steering']) expect(there.getItem(`gravelheart.${key}`)).toBeNull();
  });

  it('is not all that makes an export worth it', () => {
    expect(isEmpty(collectSave(makeStore(), false))).toBe(true);
    const store = makeStore();
    // Its echoes are in the profile. Without one that somebody can read, it says little.
    store.setItem('gravelheart.win', JSON.stringify({ seed: 3, bossNumber: 0 }));
    expect(isEmpty(collectSave(store, false))).toBe(true);
    expect(isEmpty(collectSave(device(null, 3), false))).toBe(false);
    expect(isEmpty(collectSave(device(game(5)), false))).toBe(false);
  });

  it('takes the place of what was there, also if the save has no run', async () => {
    const there = device(game(6), 40);
    there.setItem('gravelheart.win', JSON.stringify({ seed: 3, bossNumber: 0 }));
    placeSave(there, await pack(device(null, 15)), 'page');
    expect(hasSave(there)).toBe(false);
    expect(loadWin(there)).toBeNull();
    expect(loadProfile(there).echoes).toBe(15);
  });

  it('is the one on the screen, if the browser refused to store that', () => {
    const store = device(game(5, 100), 40);
    const before = new Map(store.data);
    const screen = withRun(store, game(5, 130, 999));
    expect(opened(storeOf(collectSave(screen, false)))).toMatchObject({ playTime: 130, cash: 999 });
    expect(loadProfile(screen).echoes).toBe(40);
    expect(store.data).toEqual(before);
  });

  it('has ended if the one on the screen has, also if the browser refused to store that', () => {
    const store = device(game(5, 100), 40);
    const before = new Map(store.data);
    const g = Object.assign(game(5, 130), { echoes: 7 });
    g.status = { kind: 'wrecked', cause: 'gas' };
    const save = collectSave(withRun(store, g), false);
    expect(save.run).toBeNull();
    expect(loadProfile(storeOf(save))).toMatchObject({ echoes: 47, endedSeeds: [5] });
    expect(store.data).toEqual(before);
  });

  it('makes room for another one with what the screen knows of it, and a refusal puts back only what was stored', async () => {
    const save = await pack(device(game(6), 90));
    const older = await pack(device(game(5, 129)));
    const [playing, over] = [game(5, 130), Object.assign(game(5, 130), { echoes: 7 })];
    over.status = { kind: 'wrecked', cause: 'gas' };
    for (const [g, reason] of [[playing, 'older'], [over, 'ended']] as const) {
      const there = device(game(5, 100), 40);
      const before = contents(there);
      const room = save.run!.length + before.get('gravelheart.profile')!.length + 2; // Not for the times.
      expect(placeSave(small(there, room), save, 'page', withRun(there, g))).toBe('notStored');
      expect(placeSave(there, older, 'page', withRun(there, g))).toBe(reason);
      expect(contents(there)).toEqual(before);
      expect(placeSave(there, save, 'page', withRun(there, g))).toBeNull();
      expect(loadProfile(there).echoes).toBe(90);
      expect(placeSave(there, older, 'page')).toBe(reason);
    }
  });

  it('comes on top of everything that is stored, also of a run that it could not replace', async () => {
    const save = await pack(device(game(6)));
    const old = await Promise.all(([[5, 99, 'older'], [9, 3, 'older'], [7, 1, 'ended']] as const).map(async ([seed, playTime, reason]) => [await pack(device(game(seed, playTime))), reason] as const));
    const win = JSON.stringify({ seed: 3, bossNumber: 0 });
    const [playing, over] = [game(8, 1), game(8, 1)];
    over.status = { kind: 'wrecked', cause: 'gas' };
    for (const g of [playing, over]) {
      const there = device(game(5, 100));
      saveProfile(there, { ...loadProfile(there), endedSeeds: [7] });
      there.setItem('gravelheart.left', '{"9":4}');
      there.setItem('gravelheart.win', win);
      const before = contents(there);
      const view = withRun(there, g);
      for (const [copy, reason] of old) expect(refusalFor(view, copy)).toBe(reason);
      expect(collectSave(view, false).win).toBe(win);
      expect(contents(there)).toEqual(before);
      expect(placeSave(there, save, 'page', view)).toBeNull();
      for (const [copy, reason] of old) expect(refusalFor(there, copy)).toBe(reason);
      expect(refusalFor(there, await pack(device(game(5, 100))))).toBeNull();
    }
    const there = makeStore();
    there.setItem('gravelheart.save', 'broken');
    expect(opened(withRun(there, playing)).seed).toBe(8);
  });

  it('stops another tab that has the old one open', async () => {
    const there = device(game(6));
    takeSave(there, 'another tab');
    placeSave(there, await pack(device(game(5))), 'this tab');
    expect(holdsSave(there, 'another tab')).toBe(false);
    expect(holdsSave(there, 'this tab')).toBe(true);
  });
});

describe('what nobody can read', () => {
  it('stays behind, so the rest still opens elsewhere', async () => {
    const here = device(null, 15);
    here.setItem('gravelheart.save', '{"version":1,"seed":5');
    const save = await pack(here);
    expect(save.run).toBeNull();
    expect(placeSave(makeStore(), save, 'page')).toBeNull();
    here.setItem('gravelheart.profile', 'broken');
    here.setItem('gravelheart.win', 'broken');
    expect(isEmpty(collectSave(here, false))).toBe(true);
  });

  it('keeps its copy when a save takes the place of a profile', async () => {
    const there = makeStore();
    there.setItem('gravelheart.profile', 'broken');
    placeSave(there, await pack(device(null, 15)), 'page');
    expect(loadProfile(there).echoes).toBe(15);
    expect(there.getItem('gravelheart.profile.unreadable')).toBe('broken');
    // The next one finds a profile that is fine, or none, and leaves that copy alone.
    placeSave(there, await pack(device(null, 16)), 'page');
    there.removeItem('gravelheart.profile');
    placeSave(there, await pack(device(null, 17)), 'page');
    expect(there.getItem('gravelheart.profile.unreadable')).toBe('broken');
  });

  it('keeps a copy of a run too, or changes nothing if there is no room for that', async () => {
    const newer = `{"version":2,"later":"${'x'.repeat(5_000)}"}`;
    const save = await pack(device(game(5)));
    const there = device(null, 15);
    there.setItem('gravelheart.save', newer);
    expect(unreadableIn(there)).toEqual(['run']);
    const before = contents(there);
    expect(placeSave(small(there, newer.length + save.run!.length), save, 'page')).toBe('notStored');
    expect(contents(there)).toEqual(before);
    // Also if the run on the screen could not take its place.
    expect(placeSave(there, save, 'page', withRun(there, game(8)))).toBeNull();
    expect(there.getItem('gravelheart.save.unreadable')).toBe(newer);
    expect(unreadableIn(there)).toEqual([]);
    // The next one finds a run that is fine, and leaves that copy alone.
    placeSave(there, await pack(device(game(6))), 'page');
    expect(there.getItem('gravelheart.save.unreadable')).toBe(newer);
  });

  it('still counts as something on the device', () => {
    const store = makeStore();
    expect(storedIn(store)).toBeNull();
    store.setItem('gravelheart.zoom', '1');
    expect(storedIn(store)).toBeNull();
    const seen = new Set([null]) as Set<string | null>;
    for (const [key, value] of [['save', '{"version":2}'], ['profile', '[]'], ['win', 'x'], ['save', '{"version":3}']]) {
      store.setItem(`gravelheart.${key}`, value ?? '');
      seen.add(storedIn(store));
    }
    expect(seen.size).toBe(5);
  });

  it('is refused as a run, and nothing changes', async () => {
    const there = device(game(6), 40);
    const before = contents(there);
    const save: Save = { ...collectSave(device(game(5)), false), run: '{"version":2}' };
    expect(refusalFor(there, save)).toBe('unreadable');
    expect(placeSave(there, save, 'page')).toBe('unreadable');
    expect(contents(there)).toEqual(before);
  });

  it('is refused if it is signed and still no save', async () => {
    for (const content of [null, 5, [], {}, { isTest: 'no' }, { isTest: true, run: 'no JSON' }, { isTest: true, run: '{"seed":5,"world":"%"}' }]) {
      expect(await readSave(await seal(content))).toEqual({ kind: 'refused', reason: 'damaged' });
    }
    // Only a text can be a part.
    expect(await readSave(await seal({ isTest: false, note: 7, run: 5, profile: {}, win: [] }))).toEqual({ kind: 'read', save: { isTest: false, note: '', run: null, profile: null, win: null } });
  });
});

describe('a run that has ended', () => {
  const end = (store: SaveStore, g: Game): void => { g.status = { kind: 'wrecked', cause: 'gas' }; expect(cashIn(store, g)).toBe(true); };

  it('does not come back to the device where it ended', async () => {
    const here = device(game(5), 40);
    const copy = await pack(here);
    end(here, opened(here));
    const before = contents(here);
    expect(refusalFor(here, copy)).toBe('ended');
    expect(placeSave(here, copy, 'page')).toBe('ended');
    expect(contents(here)).toEqual(before);
  });

  it('takes the old copy on another device with it', async () => {
    const [here, there] = [device(game(5)), device(null)];
    const copy = await pack(here);
    placeSave(there, copy, 'page');
    const g = opened(there);
    g.echoes = 12;
    end(there, g);
    expect(placeSave(here, await pack(there), 'page')).toBeNull();
    expect(hasSave(here)).toBe(false);
    expect(loadProfile(here)).toMatchObject({ echoes: 12, runsEnded: 1 });
    // Neither the code from before nor a save that another tab still writes opens it again.
    expect(placeSave(here, copy, 'page')).toBe('ended');
    saveGame(here, game(5));
    dropEndedSave(here);
    expect(hasSave(here)).toBe(false);
  });

  it('stays ended on this device after a save that does not know about it', async () => {
    const [here, there] = [makeStore(), makeStore()];
    for (const seed of [1, 2]) end(here, game(seed));
    for (const seed of [2, 3]) end(there, game(seed));
    const copy = await pack(device(game(1)));
    expect(placeSave(here, await pack(there), 'page')).toBeNull();
    expect([...loadProfile(here).endedSeeds].sort()).toEqual([1, 2, 3]);
    expect(placeSave(here, copy, 'page')).toBe('ended');
    // Also if that save has no profile at all.
    expect(placeSave(here, await pack(device(game(4))), 'page')).toBeNull();
    expect([...loadProfile(here).endedSeeds].sort()).toEqual([1, 2, 3]);
    // And from here the list goes on to the next device.
    const third = makeStore();
    placeSave(third, await pack(here), 'page');
    expect(placeSave(third, copy, 'page')).toBe('ended');
  });

  it('does not cost what only a newer version knows, on whichever side it ended', async () => {
    for (const [endedHere, endedThere] of [[[1], []], [[], [2]], [[1], [2]]] as const) {
      const [here, there] = [device(null, 9), device(null, 5)];
      saveProfile(here, { ...loadProfile(here), endedSeeds: endedHere });
      saveProfile(there, { ...loadProfile(there), endedSeeds: endedThere });
      const profile = { ...JSON.parse(here.getItem('gravelheart.profile') ?? ''), badges: ['later'], perks: { dig: 9, later: 2 } };
      here.setItem('gravelheart.profile', JSON.stringify(profile));
      expect(placeSave(there, await pack(here), 'page')).toBeNull();
      expect(JSON.parse(there.getItem('gravelheart.profile') ?? '')).toEqual({ ...profile, endedSeeds: [...endedHere, ...endedThere] });
    }
  });

  it('is not in an export, although its save is still there', () => {
    const here = device(null);
    const g = game(5);
    end(here, g);
    g.status = { kind: 'active' };
    saveGame(here, g);
    expect(collectSave(here, false).run).toBeNull();
  });
});

describe('an older copy of a run', () => {
  it('does not take the run on this device back in time, but a newer one goes on with it', async () => {
    const here = device(game(5, 100));
    const [old, same, newer] = [await pack(device(game(5, 99.9))), await pack(here), await pack(device(game(5, 100.1)))];
    const before = contents(here);
    expect(placeSave(here, old, 'page')).toBe('older');
    expect(contents(here)).toEqual(before);
    expect(placeSave(here, same, 'page')).toBeNull();
    expect(placeSave(here, newer, 'page')).toBeNull();
    expect(placeSave(here, same, 'page')).toBe('older');
  });

  it('does not either after another run took its place, by a save or by a new game', async () => {
    for (const replace of [async (store: SaveStore) => { placeSave(store, await pack(device(game(8))), 'page'); }, (store: SaveStore) => { leaveRun(store); saveGame(store, game(8, 0)); }]) {
      const here = device(game(5, 100));
      const old = await pack(here);
      saveGame(here, game(5, 160));
      const last = await pack(here);
      await replace(here);
      expect(opened(here).seed).toBe(8);
      expect(placeSave(here, old, 'page')).toBe('older');
      // The export that the menu offers before it replaces a run has to open again.
      expect(placeSave(here, last, 'page')).toBeNull();
      expect(opened(here)).toMatchObject({ seed: 5, playTime: 160 });
    }
  });

  it('opens on a device that has never seen the run', async () => {
    const there = device(game(6, 500));
    expect(placeSave(there, await pack(device(game(5, 1))), 'page')).toBeNull();
  });

  it('is no reason to stop a new game when the browser refuses to note it', () => {
    const here = device(game(5));
    here.full = true;
    expect(() => leaveRun(here)).not.toThrow();
  });
});

describe('a browser that refuses to store a save', () => {
  /** A store that takes this many writes and then refuses one, or all of them. */
  function refusing(store: TestStore, writes: number, forGood: boolean): TestStore {
    let count = 0;
    return { ...store, setItem: (key, value) => {
      const n = count++;
      if (forGood ? n >= writes : n === writes) throw new Error('no');
      store.data.set(key, value);
    } };
  }

  const WITH_RUN: readonly [name: string, run: Game | null][] = [['with a run', game(5)], ['without a run', null]];

  it.each(WITH_RUN)('keeps the run here and tells the truth, whichever write it refuses, for a save %s', async (_, g) => {
    const from = device(g, 120);
    from.setItem('gravelheart.win', JSON.stringify({ seed: 3, bossNumber: 1, deepestRow: 534, playTime: 60, echoes: 2 }));
    const save = await pack(from);
    const done = device(game(6), 40);
    placeSave(done, save, 'page');
    const parts = (texts: ReadonlyMap<string, string>): unknown[] => ['save', 'profile', 'win', 'left'].map((key) => texts.get(`gravelheart.${key}`));
    for (const forGood of [true, false]) {
      const results = new Set<string | null>();
      for (let writes = 0; writes < 12; writes++) {
        const there = device(game(6), 40);
        const before = contents(there);
        const result = placeSave(refusing(there, writes, forGood), save, 'page');
        results.add(result);
        const after = contents(there);
        const name = `${forGood ? 'all' : 'one'} after ${writes} writes`;
        if (result === 'notStored') expect(after, name).toEqual(before);
        else if (result === null) expect(parts(after), name).toEqual(parts(done.data));
        else {
          // Each part is the old one or the new one, and the run did not go away for nothing.
          expect(after, name).not.toEqual(before);
          parts(after).forEach((part, i) => expect([parts(before)[i], parts(done.data)[i]], name).toContain(part));
          expect(hasSave(there), name).toBe(true);
        }
      }
      expect(results).toEqual(new Set(forGood ? ['notStored', 'halfStored', null] : [null]));
    }
  });

  it.each(WITH_RUN)('changes nothing if it stores nothing at all, for a save %s', async (_, g) => {
    const save = await pack(device(g, 120));
    const there = device(game(6), 40);
    const before = contents(there);
    there.full = true;
    expect(placeSave(there, save, 'page')).toBe('notStored');
    expect(contents(there)).toEqual(before);
  });

  it('puts everything else back if it refuses to take one of the old texts again', async () => {
    const save = await pack(device(game(5), 120));
    const there = device(game(6), 40);
    const before = contents(there);
    // It takes the run and the profile of the save, and then neither the rest nor the profile from before.
    const odd: TestStore = { ...there, setItem: (key, value) => {
      if (key === 'gravelheart.left' || value === before.get('gravelheart.profile')) throw new Error('no');
      there.data.set(key, value);
    } };
    expect(placeSave(odd, save, 'page')).toBe('halfStored');
    expect(there.getItem('gravelheart.save')).toBe(before.get('gravelheart.save'));
    expect(loadProfile(there).echoes).toBe(120);
  });

  it('gets the room of the run that goes away if it is only full, and puts that back if it is still too little', async () => {
    const from = device(null);
    const size = serialize(game(6)).length;
    from.setItem('gravelheart.profile', JSON.stringify({ echoes: 120, later: 'x'.repeat(size + 3_000) }));
    const save = await pack(from);
    for (const [room, reason] of [[1_000, null], [-1_000, 'notStored']] as const) {
      const there = device(game(6), 40);
      const before = contents(there);
      expect(placeSave(small(there, save.profile!.length + room), save, 'page')).toBe(reason);
      if (reason) expect(contents(there)).toEqual(before);
      else expect([hasSave(there), loadProfile(there).echoes]).toEqual([false, 120]);
    }
  });

  it('changes nothing if the room runs out halfway', async () => {
    const here = device(game(5), 120);
    here.setItem('gravelheart.profile', JSON.stringify({ echoes: 120, later: 'x'.repeat(5_000) }));
    const save = await pack(here);
    const there = device(game(6), 40);
    const before = contents(there);
    const used = [...there.data.values()].reduce((sum, text) => sum + text.length, 0);
    expect(placeSave(small(there, used + 1_000), save, 'page')).toBe('notStored');
    expect(contents(there)).toEqual(before);
    expect(placeSave(small(there, used + 10_000), save, 'page')).toBeNull();
  });
});

describe('a test save', () => {
  const testSave = async (g: Game, note = ''): Promise<Save> => ({ ...await pack(device(g, 30), true), note });

  it('starts over each time, also after its run was lost', async () => {
    const slot = makeStore();
    const save = await testSave(game(5, 100), 'Dig.');
    expect(placeSave(slot, save, 'page')).toBeNull();
    expect(noteOf(slot)).toBe('Dig.');
    const g = opened(slot);
    run(g, 5, { left: true });
    saveGame(slot, g);
    expect(placeSave(slot, save, 'page')).toBeNull();
    expect(opened(slot).playTime).toBe(100);
    g.echoes = 50;
    g.status = { kind: 'wrecked', cause: 'gas' };
    cashIn(slot, g);
    expect(loadProfile(slot)).toMatchObject({ echoes: 80, endedSeeds: [5] });
    expect(placeSave(slot, save, 'page')).toBeNull();
    dropEndedSave(slot);
    expect(opened(slot).playTime).toBe(100);
    expect(loadProfile(slot)).toMatchObject({ echoes: 30, endedSeeds: [] });
    expect(placeSave(slot, await testSave(game(6)), 'page')).toBeNull();
    expect([noteOf(slot), slot.getItem('gravelheart.note')]).toEqual(['', null]);
  });

  it('opens without a run too', async () => {
    const slot = device(game(6));
    expect(placeSave(slot, await pack(device(null, 30), true), 'page')).toBeNull();
    expect(hasSave(slot)).toBe(false);
    expect(loadProfile(slot).echoes).toBe(30);
  });

  it('takes a win along whose end nobody has seen', async () => {
    const [slot, there] = [device(game(5)), makeStore()];
    slot.setItem('gravelheart.win', JSON.stringify({ seed: 3, bossNumber: 1 }));
    expect(placeSave(there, await pack(slot, true), 'page')).toBeNull();
    expect(loadWin(there)?.bossNumber).toBe(1);
  });

  it('says that it is one, and keeps its note when it goes on to another device', async () => {
    const slot = makeStore();
    placeSave(slot, await testSave(game(5), 'Dig.'), 'page');
    expect(await pack(slot, true)).toMatchObject({ isTest: true, note: 'Dig.' });
    // Only a test can have a note.
    expect(await pack(slot)).toMatchObject({ isTest: false, note: '' });
  });

  it('is far shorter than a save of the game, because its world comes from the seed', async () => {
    const g = game(5);
    const [real, test] = [await sealSave(collectSave(device(g), false)), await sealSave(collectSave(device(g), true))];
    expect(test.length).toBeLessThan(2_000);
    expect(real.length).toBeGreaterThan(8_000);
  });

  it('tells worlds apart by the same number as ever, or older ones would not open', async () => {
    const g = game(5);
    const { cells } = worlds.generateWorld(5);
    const unsealed = await unseal(await sealSave(collectSave(device(g), true)));
    expect(unsealed).toMatchObject({ kind: 'open', content: { check: cells.reduce((sum, cell) => (sum * 31 + cell) | 0, 0) } });
  });

  it('is refused if its seed gives another world now, and a save of the game is not', async () => {
    const g = game(5);
    const [real, test] = [await sealSave(collectSave(device(g), false)), await sealSave(collectSave(device(g), true))];
    const generate = worlds.generateWorld;
    const later = vi.spyOn(worlds, 'generateWorld').mockImplementation((seed) => {
      const world = generate(seed);
      setCell(world, 7, 300, CELL.magma);
      setCell(world, 8, 300, CELL.soil);
      setCell(world, 9, 300, CELL.magma);
      return world;
    });
    const [realResult, testResult] = [await readSave(real), await readSave(test)];
    later.mockRestore();
    expect(testResult).toEqual({ kind: 'refused', reason: 'otherWorld' });
    expect(realResult.kind).toBe('read');
    if (realResult.kind === 'read') expect(opened(storeOf(realResult.save)).world.cells).toEqual(g.world.cells);
  });

  it('does not open if its run has no world to put back', async () => {
    const run = JSON.parse(serialize(game(5)));
    for (const broken of [{ ...run, world: 5 }, { ...run, seed: 'x' }, [], null]) {
      expect(await readSave(await seal({ isTest: true, note: '', run: JSON.stringify(broken), check: 1 }))).toEqual({ kind: 'refused', reason: 'otherWorld' });
    }
  });
});
