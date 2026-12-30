import { bossKind, isReturn, type BossKind } from './bosses';

/** A look for the rig, and nothing else. The last boss leaves it behind in place of a move. */
export const STONE_FINISH = {
  name: 'Stone finish', from: 'understudy',
  does: 'Your rig wears the gray stone of the Understudy, with a stripe in the color of its hull. It only changes how it looks.',
} as const satisfies { readonly name: string; readonly from: BossKind; readonly does: string };

/** Whether a win over this boss brings it. A boss that had fallen before brings nothing new. */
export const bringsFinish = (bossNumber: number, bossKinds?: number, beatenBefore?: number): boolean =>
  bossKind(bossNumber, bossKinds) === STONE_FINISH.from && !isReturn(bossNumber, bossKinds, beatenBefore);
