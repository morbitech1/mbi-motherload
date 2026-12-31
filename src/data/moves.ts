import { BOSS_KINDS, type BossKind } from './bosses';

/**
 * What a driver could do in every run after a boss had fallen. New runs have augments with the same names in place of these.
 * A run from before the augments keeps its moves until it ends.
 */
export const MOVE_IDS = ['slam', 'pitch', 'cut', 'flip'] as const;
export type MoveId = (typeof MOVE_IDS)[number];

export interface Move {
  readonly name: string;
  readonly from: BossKind;
}

export const MOVES = {
  slam: { name: 'Dead weight', from: 'keeper' },
  pitch: { name: 'Perfect pitch', from: 'choir' },
  cut: { name: 'Short cut', from: 'listener' },
  flip: { name: 'Wrong way up', from: 'vise' },
} as const satisfies Readonly<Record<MoveId, Move>>;

/** The bosses fall in the order of the maps, so their number says which moves the driver has. */
export const hasMove = (bossesBeaten: number, id: MoveId): boolean => bossesBeaten > BOSS_KINDS.indexOf(MOVES[id].from);
