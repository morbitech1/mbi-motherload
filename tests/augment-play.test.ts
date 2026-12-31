import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { AUGMENT_IDS, LEVEL_TIERS } from '../src/data/augments';
import { BOSS_KINDS } from '../src/data/bosses';
import { PART_IDS } from '../src/data/parts';
import { rulesOf } from '../src/sim/augments';
import { askCut } from '../src/sim/cut';
import { askFlip } from '../src/sim/flip';
import { step } from '../src/sim/game';
import { isInGround } from '../src/sim/rig';
import { loadGame, saveGame } from '../src/sim/save';
import { createGame, maxFuel, maxHull, type Controls, type Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { makeRng } from '../src/util';
import { bossAt, DT, makeStore, withAugment } from './helpers';

const SECONDS = 40;
/** The buildings stand on the same ground in every world. */
const UNTOUCHED = createGame(1);

/** Holds random keys for a while. */
function playAtRandom(g: Game, seed: number): void {
  const random = makeRng(seed);
  const chance = (share: number): boolean => random() < share;
  let input: Controls = { left: false, right: false, up: false, down: false };
  let holdFor = 0;
  for (let t = 0; t < SECONDS && g.status.kind === 'active'; t += DT) {
    holdFor -= DT;
    if (holdFor <= 0) {
      holdFor = 0.1 + random() * 1.4;
      const [left, up] = [chance(0.35), chance(0.3)];
      input = { left, right: !left && chance(0.5), up, down: !up && chance(0.6) };
      if (chance(0.2)) askCut(g);
      if (chance(0.2)) askFlip(g);
      // A reload finds the rig where it is, and never sends it home.
      const store = makeStore();
      g.events.length = 0;
      expect(saveGame(store, g)).toBe(true);
      const loaded = loadGame(store);
      if (loaded.kind !== 'loaded') throw new Error(JSON.stringify(loaded));
      expect([loaded.game.rig.x, loaded.game.rig.y, loaded.game.augments]).toEqual([g.rig.x, g.rig.y, g.augments]);
    }
    step(g, input, DT);
    g.events.length = 0;
    const { rig } = g;
    const where = `after ${t.toFixed(2)} s`;
    expect([rig.x, rig.y, rig.vx, rig.vy, rig.fuel, rig.hull].every(Number.isFinite), where).toBe(true);
    if (rig.action.kind === 'free') expect(isInGround(g, rig.x, rig.y), `in the ground ${where}`).toBe(false);
  }
  // Nothing breaks what holds up the town.
  for (let x = 0; x < WORLD.width; x++) if (getCell(UNTOUCHED.world, x, 0) === CELL.foundation) expect(getCell(g.world, x, 0)).toBe(CELL.foundation);
}

describe('random play with each augment', () => {
  const cases = AUGMENT_IDS.flatMap((id) => LEVEL_TIERS.slice(0, rulesOf(id).built).map((tier) => [rulesOf(id).name, tier + 1, id] as const));

  it.each(cases)('%s at tier %i breaks nothing on any map', (_, tier, id) => {
    for (const [i, kind] of BOSS_KINDS.entries()) {
      const g = createGame(i + 1, undefined, bossAt(kind));
      for (const part of PART_IDS) g.upgrades[part] = tier - 1;
      withAugment(g, id, tier);
      // Half of the runs start right above the chamber of the boss.
      const row = (i + tier) % 2 === 0 ? 40 : WORLD.soilRows - 3;
      for (let x = 17; x <= 22; x++) setCell(g.world, x, row, CELL.empty);
      Object.assign(g.rig, { x: 20, y: row + 0.6, fallFrom: row + 0.6, fuel: maxFuel(g), hull: maxHull(g) });
      playAtRandom(g, 100 * tier + i);
    }
  });
});
