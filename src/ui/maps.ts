import { BOSS_KINDS, BOSS_NAMES, bossReward, type BossKind } from '../data/bosses';
import { MAPS } from '../data/maps';
import { MapPictures } from '../render/mapPicture';
import { isMapOpen, type Profile } from '../sim/profile';
import { formatEchoes, formatInt, pick } from '../util';
import { h } from './dom';
import type { MenuView } from './menu';

const pictures = new MapPictures();

const timesBeaten = (wins: number): string => (wins > 2 ? `Beaten ${formatInt(wins)} times` : pick(['Not beaten yet', 'Beaten once', 'Beaten twice'], wins));

/** How to open a map. It keeps the name of a boss to itself that the driver has not met. */
function howToOpen(profile: Profile, map: BossKind): string {
  const before = pick(BOSS_KINDS, BOSS_KINDS.indexOf(map) - 1);
  return `Beat the ${isMapOpen(profile, before) ? `${BOSS_NAMES[before]} in` : 'boss of'} ${MAPS[before].place}.`;
}

/** A map as the driver chooses it: a press starts a run on it. A locked one only says how to open it. */
export function mapCard(profile: Profile, map: BossKind, isMain: boolean, onStart: () => void): HTMLElement {
  const isOpen = isMapOpen(profile, map);
  const { name, line } = MAPS[map];
  const picture = h('span', { class: 'map-picture' }, pictures.of(map, isOpen));
  if (!isOpen) {
    return h('div', { class: 'map locked' }, picture,
      h('span', { class: 'map-text' }, h('strong', {}, name), h('span', { class: 'dim' }, 'Locked'), h('span', {}, howToOpen(profile, map))));
  }
  const { wins } = profile.bosses[map];
  return h('button', { class: isMain ? 'map primary' : 'map', key: `map-${map}`, onClick: onStart }, picture,
    h('span', { class: 'map-text' }, h('strong', {}, name), h('span', { class: 'dim' }, line),
      h('span', {}, `The ${BOSS_NAMES[map]} waits here. ${timesBeaten(wins)}.`),
      h('span', { class: 'price' }, `A win pays ${formatEchoes(bossReward(BOSS_KINDS.indexOf(map)))}.`)));
}

export function mapsView(profile: Profile, selected: BossKind, onStart: (map: BossKind) => void, onClose: () => void): MenuView {
  return {
    title: 'Choose a map', className: 'maps', onClose,
    body: [h('div', { class: 'map-list' }, ...BOSS_KINDS.map((map) => mapCard(profile, map, map === selected, () => onStart(map))))],
  };
}
