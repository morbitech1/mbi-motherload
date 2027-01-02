import { WORLD } from '../config';
import { BOARD } from '../data/jobs';
import { PART_IDS } from '../data/parts';
import { NO_PERKS, type PerkLevels } from '../data/perks';
import { radioOf } from '../data/radio';
import { newAugments } from './augments';
import { openBoard } from './board';
import type { Loadout } from './met';
import { createGame, maxFuel, maxHull, type Game } from './state';
import { CELL } from './tiles';
import { setCell } from './world';

/** Tier 5 of every part, and no augment. A driver who takes no risks has about these parts when the chamber is close. */
export const TIER_FIVE: Loadout = { parts: { drill: 4, hull: 4, engine: 4, tank: 4, cooling: 4, bay: 4, lamp: 4 }, fitted: {}, brought: null };

/** The cave above the chamber, with the way up that a rig needs to get out of a fight. */
const CAVE = { left: 17, right: 23, top: WORLD.soilRows - 6, shaftTop: WORLD.soilRows - 24 } as const;

/** Whether these are the same parts with the same augments. */
export const isSameRig = (a: Loadout, b: Loadout): boolean =>
  a.brought === b.brought && PART_IDS.every((id) => a.parts[id] === b.parts[id] && a.fitted[id] === b.fitted[id]);

/** Puts these parts and augments on the rig of a game. Practice has augments as every new run does, and what the map lends comes on top. */
export function equip(g: Game, { parts, fitted, brought }: Loadout): void {
  Object.assign(g.upgrades, parts);
  g.augments = { ...newAugments(), fitted: { ...fitted }, brought };
}

/** A run that starts two tiles above the chamber. Nothing in it is worth keeping. */
export function practiceGame(seed: number, bossNumber: number, rig: Loadout = TIER_FIVE, perks: PerkLevels = NO_PERKS): Game {
  const g = createGame(seed, perks, bossNumber);
  const x = WORLD.spawnX;
  equip(g, rig);
  openBoard(g, BOARD.tiers + 1); // Nothing counts here, so there is no work either.
  Object.assign(g.items, { jerrycan: 2, foam: 3, cap: 5, breach: 2, slingshot: 0, recall: 0, outpost: 0, fork: g.boss.kind === 'choir' ? 3 : 0 });
  for (let row = CAVE.shaftTop; row < WORLD.soilRows; row++) {
    for (let column = CAVE.left; column <= CAVE.right; column++) {
      const isFloor = row >= WORLD.soilRows - 2;
      if (isFloor || row >= CAVE.top || column === Math.floor(x)) setCell(g.world, column, row, isFloor ? CELL.soil : CELL.empty);
    }
  }
  const y = WORLD.soilRows - 2.4;
  // A fall from the surface would count for a slam, and that breaks right through the floor.
  Object.assign(g.rig, { x, y, fallFrom: y, fuel: maxFuel(g), hull: maxHull(g) });
  g.deepestRow = WORLD.soilRows - 3;
  // The last message before the chamber tells about the boss. The older ones would only be in its way.
  for (const { id, trigger } of radioOf(g)) if (!trigger.kind.startsWith('boss') && id !== 'd470') g.radioLog.push(id);
  return g;
}
