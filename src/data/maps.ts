import type { BossKind } from './bosses';
import { STRATA, type Stratum } from './strata';

/** One of the claims on the moon. Its look is in `src/render/looks`. */
export interface ClaimMap {
  readonly name: string;
  /** The name after "in". */
  readonly place: string;
  readonly line: string;
  /** Its layers of ground, from the top. They begin at the same rows on every map. */
  readonly layers: readonly Stratum[];
}

type Paint = Omit<Stratum, 'fromRow'>;
const layers = (...paints: readonly [Paint, Paint, Paint, Paint, Paint, Paint]): readonly Stratum[] =>
  paints.map((paint, i) => ({ ...paint, fromRow: STRATA[i]?.fromRow ?? 0 }));

/** Each boss has a map of its own. They open one after the other, in the order of `BOSS_KINDS`. */
export const MAPS: Readonly<Record<BossKind, ClaimMap>> = {
  keeper: {
    name: 'Old Claim', place: 'the Old Claim',
    line: 'Dusk, dust, and the wrecks of the rigs that came before yours.',
    layers: STRATA,
  },
  choir: {
    name: 'Bell Frost', place: 'Bell Frost',
    line: 'A clear night on the cold side. The ice rings when you drill it.',
    layers: layers(
      { name: 'Snow crust', base: '#476a7d', dark: '#375768', light: '#5c7d8e', pebble: '#d3e8f2', wall: '#17242b', wallLight: '#23323a' },
      { name: 'Blue ice', base: '#33627f', dark: '#244f6a', light: '#497490', pebble: '#acd6ee', wall: '#0f212c', wallLight: '#1b2f3b' },
      { name: 'Lilac frost', base: '#524d6f', dark: '#403c5a', light: '#646080', pebble: '#c9c5e6', wall: '#1a1925', wallLight: '#272534' },
      { name: 'Night slate', base: '#2c4263', dark: '#1f314e', light: '#3e5374', pebble: '#a9c2e8', wall: '#0a121e', wallLight: '#151e2d' },
      { name: 'Green glass', base: '#174c49', dark: '#0a3c39', light: '#2f5d5a', pebble: '#9fd8cf', wall: '#051716', wallLight: '#0f2523' },
      { name: 'Singing crystal', base: '#3f3872', dark: '#2e275b', light: '#514b82', pebble: '#c6c2f5', wall: '#121023', wallLight: '#1e1c32' },
    ),
  },
  listener: {
    name: 'Hush Moor', place: 'Hush Moor',
    line: 'Low fog, a weak sun, and holes that no drill has made. Tread softly.',
    layers: layers(
      { name: 'Peat', base: '#5f5d38', dark: '#4d4b29', light: '#716f4c', pebble: '#c7c6ad', wall: '#201f11', wallLight: '#2d2c1c' },
      { name: 'Root mat', base: '#6a4d33', dark: '#563c25', light: '#7c6048', pebble: '#cdb798', wall: '#24190f', wallLight: '#32251a' },
      { name: 'Moss clay', base: '#485d46', dark: '#384b36', light: '#5c6f59', pebble: '#bbc9b0', wall: '#171f16', wallLight: '#232c22' },
      { name: 'Black bog', base: '#2a3e36', dark: '#1b2d26', light: '#3c4f47', pebble: '#9fb3a6', wall: '#0a120f', wallLight: '#161f1b' },
      { name: 'Sunken reeds', base: '#573f15', dark: '#442e06', light: '#68512c', pebble: '#cfb57c', wall: '#1c1305', wallLight: '#2a1f0e' },
      { name: 'Old bone', base: '#464437', dark: '#353327', light: '#585649', pebble: '#d8d2b8', wall: '#15150f', wallLight: '#22211b' },
    ),
  },
};
