import type { BossKind } from '../../data/bosses';
import { bellFrost } from './bellFrost';
import { hushMoor } from './hushMoor';
import type { Look } from './look';
import { mirrorFlats } from './mirrorFlats';
import { narrows } from './narrows';
import { oldClaim } from './oldClaim';

export type { Look, SkyView } from './look';

/** How the map of each boss looks. Its name and the colors of its ground are in `src/data/maps.ts`. */
export const LOOKS: Readonly<Record<BossKind, Look>> = { keeper: oldClaim, choir: bellFrost, listener: hushMoor, vise: narrows, understudy: mirrorFlats };
