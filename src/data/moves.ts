import { BOSS_KINDS, type BossKind } from './bosses';

/** What a driver can do in every run after a boss has fallen. A new move goes at the end, with the boss it comes from. */
export const MOVE_IDS = ['slam'] as const;
export type MoveId = (typeof MOVE_IDS)[number];

export interface Move {
  readonly name: string;
  readonly from: BossKind;
}

export const MOVES: Readonly<Record<MoveId, Move>> = {
  slam: { name: 'Dead weight', from: 'keeper' },
};

/** `bossesBeaten` is also the `bossNumber` of a run, so no save has to say which moves a driver has. */
export const hasMove = (bossesBeaten: number, id: MoveId): boolean => bossesBeaten > BOSS_KINDS.indexOf(MOVES[id].from);
