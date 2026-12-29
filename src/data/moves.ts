import { BOSS_KINDS, bossKind, isReturn, type BossKind } from './bosses';

/** What a driver can do in every run after a boss has fallen. A new move goes at the end, with the boss it comes from. */
export const MOVE_IDS = ['slam', 'pitch', 'cut'] as const;
export type MoveId = (typeof MOVE_IDS)[number];

export interface Move {
  readonly name: string;
  readonly from: BossKind;
  /** What it does. It stands in the summary of the win and with the permanent upgrades. */
  readonly does: string;
}

export const MOVES = {
  slam: { name: 'Dead weight', from: 'keeper', does: 'Press down while you fall. After 3 tiles, you break the ground. After 12, you smash rock one kind too hard for your drill, but that costs about 8 hull. Anything inside is lost.' },
  pitch: { name: 'Perfect pitch', from: 'choir', does: 'Below ground, a pointer shows for 3 seconds, at most every 20. It turns to a relic within 15 tiles, or to an echo or a lot of ore while you see nothing good nearby. It says nothing about gas or magma. In a fight, it turns red and points to where the next hit comes from.' },
  cut: { name: 'Short cut', from: 'listener', does: 'Below ground, press E, or the round button above the joypad. You shoot 4 tiles in the direction you face, through ground or air. What the drill would collect goes into your cargo bay, for half the fuel. Rock that your drill does not cut stops you. After that, it needs 8 seconds.' },
} as const satisfies Readonly<Record<MoveId, Move>>;

/** The bosses fall in the order of the maps, so their number says which moves the driver has. */
export const hasMove = (bossesBeaten: number, id: MoveId): boolean => bossesBeaten > BOSS_KINDS.indexOf(MOVES[id].from);

/** The moves that a win over this boss brings. A boss that had fallen before brings none. */
export const movesFrom = (bossNumber: number, bossKinds?: number, beatenBefore?: number): readonly Move[] =>
  (isReturn(bossNumber, bossKinds, beatenBefore) ? [] : MOVE_IDS.map((id) => MOVES[id]).filter(({ from }) => from === bossKind(bossNumber, bossKinds)));
