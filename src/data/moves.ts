import { BOSS_KINDS, type BossKind } from './bosses';

/** What a driver can do in every run after a boss has fallen. A new move goes at the end, with the boss it comes from. */
export const MOVE_IDS = ['slam'] as const;
export type MoveId = (typeof MOVE_IDS)[number];

export interface Move {
  readonly name: string;
  readonly from: BossKind;
  /** What it does. It stands in the summary of the win and with the permanent upgrades. */
  readonly does: string;
}

export const MOVES = {
  slam: { name: 'Dead weight', from: 'keeper', does: 'Press down while you fall. After 3 tiles, you break the ground. After 12, you smash rock one kind too hard for your drill. Anything inside is lost.' },
} as const satisfies Readonly<Record<MoveId, Move>>;

/** `bossesBeaten` is also the number of the boss of a run, because each win puts the next boss at the bottom. */
export const hasMove = (bossesBeaten: number, id: MoveId): boolean => bossesBeaten > BOSS_KINDS.indexOf(MOVES[id].from);

/** The moves that a win over this boss brings. A boss that comes back brings none. */
export const movesFrom = (bossNumber: number): readonly Move[] =>
  MOVE_IDS.filter((id) => BOSS_KINDS.indexOf(MOVES[id].from) === bossNumber).map((id) => MOVES[id]);
