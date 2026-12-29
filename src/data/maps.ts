import { pick } from '../util';
import type { BossKind } from './bosses';
import { STRATA, stratumIndexAt, type Stratum } from './strata';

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
      { name: 'Snow crust', base: '#466870', dark: '#36555b', light: '#5b7b81', pebble: '#d3e8f2', wall: '#182427', wallLight: '#243236' },
      { name: 'Blue ice', base: '#2f636e', dark: '#20505a', light: '#45757e', pebble: '#acd6ee', wall: '#0f2225', wallLight: '#1b3034' },
      { name: 'Lilac frost', base: '#434662', dark: '#32354d', light: '#545973', pebble: '#c9c5e6', wall: '#0f111a', wallLight: '#1b1d29' },
      { name: 'Night slate', base: '#1a4a69', dark: '#0a3954', light: '#305b7a', pebble: '#a9c2e8', wall: '#04131e', wallLight: '#0d1f2e' },
      { name: 'Green glass', base: '#004e36', dark: '#003e27', light: '#225f46', pebble: '#9fd8cf', wall: '#010f0a', wallLight: '#081d15' },
      { name: 'Singing crystal', base: '#2c3e7e', dark: '#1b2c66', light: '#3d528f', pebble: '#c6c2f5', wall: '#091127', wallLight: '#141e36' },
    ),
  },
  listener: {
    name: 'Hush Moor', place: 'Hush Moor',
    line: 'Low fog, a weak sun, and holes that no drill has made. Tread softly.',
    layers: layers(
      { name: 'Peat', base: '#5f5d38', dark: '#4d4b29', light: '#716f4c', pebble: '#c7c6ad', wall: '#201f11', wallLight: '#2d2c1c' },
      { name: 'Root mat', base: '#6a4d33', dark: '#563c25', light: '#7c6048', pebble: '#cdb798', wall: '#24190f', wallLight: '#32251a' },
      { name: 'Moss clay', base: '#485d46', dark: '#384b36', light: '#5c6f59', pebble: '#bbc9b0', wall: '#171f16', wallLight: '#232c22' },
      { name: 'Bog oak', base: '#4e462f', dark: '#3d351f', light: '#615740', pebble: '#b98a64', wall: '#131007', wallLight: '#201c12' },
      { name: 'Sunken reeds', base: '#3b4b1e', dark: '#293910', light: '#4a5d34', pebble: '#c08a45', wall: '#0c1304', wallLight: '#182009' },
      { name: 'Bog iron', base: '#563f00', dark: '#442e00', light: '#69511b', pebble: '#cc8560', wall: '#170f00', wallLight: '#241a05' },
    ),
  },
  vise: {
    name: 'The Narrows', place: 'the Narrows',
    line: 'Noon in a red canyon. Its two cliffs lean a little closer every day.',
    layers: layers(
      { name: 'Red sand', base: '#883929', dark: '#732a1c', light: '#99503a', pebble: '#ecc0a9', wall: '#1d0a07', wallLight: '#2c140f' },
      { name: 'Brick stone', base: '#7f2e33', dark: '#6a1f25', light: '#914441', pebble: '#efbdb0', wall: '#1d0909', wallLight: '#2b1313' },
      { name: 'Rose marl', base: '#782b4b', dark: '#641d3b', light: '#8b4158', pebble: '#efbbbf', wall: '#1a080f', wallLight: '#28111a' },
      { name: 'Oxblood', base: '#6f262e', dark: '#5b1720', light: '#813b3c', pebble: '#efbdb2', wall: '#1b0708', wallLight: '#291112' },
      { name: 'Plum clay', base: '#662965', dark: '#531b52', light: '#7a3d72', pebble: '#e8bcd5', wall: '#150715', wallLight: '#221121' },
      { name: 'Grindstone', base: '#702512', dark: '#5b1504', light: '#813b24', pebble: '#ecc0a8', wall: '#180603', wallLight: '#260f0a' },
    ),
  },
  understudy: {
    name: 'Mirror Flats', place: 'Mirror Flats',
    line: 'White salt without a wrinkle, and the town a second time in the sky.',
    layers: layers(
      { name: 'White salt', base: '#6f7074', dark: '#5d5e62', light: '#85868a', pebble: '#dcdde2', wall: '#1d1d20', wallLight: '#2a2a2e' },
      { name: 'Chalk', base: '#646468', dark: '#525256', light: '#7a7a7e', pebble: '#d6d6dc', wall: '#19191b', wallLight: '#262629' },
      { name: 'Pencil slate', base: '#55565b', dark: '#444549', light: '#6a6b70', pebble: '#c8c9d0', wall: '#141416', wallLight: '#202023' },
      { name: 'Silver ash', base: '#4b4c51', dark: '#3a3b40', light: '#606166', pebble: '#c0c1c9', wall: '#101012', wallLight: '#1b1b1e' },
      { name: 'Soot', base: '#414247', dark: '#313236', light: '#55565b', pebble: '#b6b7c0', wall: '#0d0d0f', wallLight: '#17171a' },
      { name: 'Black glass', base: '#38393e', dark: '#292a2e', light: '#4c4d52', pebble: '#c4c5d0', wall: '#0a0a0c', wallLight: '#141416' },
    ),
  },
};

/** The ground of this map at a row. */
export const layerAt = (map: BossKind, row: number): Stratum => pick(MAPS[map].layers, stratumIndexAt(row));
