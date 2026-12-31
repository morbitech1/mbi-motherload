import { AUGMENT_IDS, LENT_ON, PART_OF, type AugmentId } from '../data/augments';
import type { BossKind } from '../data/bosses';
import { MAPS } from '../data/maps';
import { PARTS } from '../data/parts';
import { rulesOf } from '../sim/augments';
import { bringable, isAugmentOpen, isMapOpen, type Profile } from '../sim/profile';
import { augmentIcon, howToOpen, lentNames, levelText } from './augments';
import { h } from './dom';
import type { MenuView } from './menu';

/** The last level, counted from 0. */
const TOP = 2;

/** The one that the menu starts on: what came along last time, or else the first one that this map does not lend anyway. */
export function firstToBring(profile: Profile, map: BossKind): AugmentId | null {
  const own = bringable(profile).filter((id) => !LENT_ON[map].includes(id));
  return own.find((id) => id === profile.lastBrought) ?? own[0] ?? null;
}

const about = (id: AugmentId, ...lines: readonly (HTMLElement | null)[]): readonly HTMLElement[] => [
  augmentIcon(id),
  h('span', { class: 'bring-text' }, h('span', { class: 'bring-name' }, h('strong', {}, rulesOf(id).name), h('small', {}, PARTS[PART_OF[id]].label)), h('span', {}, rulesOf(id).blurb), ...lines),
];

/** After the choice of a map. A press on an augment takes it along. */
export function bringView(profile: Profile, map: BossKind, selected: AugmentId | null, onBring: (id: AugmentId) => void, onClose: () => void): MenuView {
  const { place } = MAPS[map];
  const first = firstToBring(profile, map);
  // The one that the menu starts on is at the top, so what the map lends is in view above it.
  const ready = [...bringable(profile)].sort((a, b) => Number(b === first) - Number(a === first));
  const how = (id: AugmentId): string => (isAugmentOpen(profile, id) ? 'Not built yet.'
    : `${howToOpen(id, (of) => isMapOpen(profile, of))}${rulesOf(id).built === 0 ? ' It is not built yet.' : ''}`);
  const waiting = AUGMENT_IDS.filter((id) => !ready.includes(id));
  const lent = lentNames(map);
  return {
    title: 'Bring one augment', className: 'bring', onClose,
    body: [
      h('p', {}, `It comes along to ${place} and works from the first minute, as strong as at tier 3.`),
      lent === null ? null : h('p', { class: 'good' }, `${place.replace(/^t/, 'T')} also lends you ${lent}. That takes no room on your rig.`),
      h('div', { class: 'bring-list' }, ...ready.map((id) =>
        h('button', { class: id === selected ? 'bring-card primary' : 'bring-card', key: `bring-${id}`, onClick: () => onBring(id) }, ...about(id,
          h('span', { class: 'bring-now' }, `Now: ${levelText(id, 0)}`),
          h('small', {}, `Tier 6: ${levelText(id, TOP)}`),
          LENT_ON[map].includes(id) ? h('span', { class: 'bring-lent' }, `You have it on loan in ${place} anyway.`) : null)))),
      waiting.length === 0 ? null : h('h3', {}, 'Still closed'),
      waiting.length === 0 ? null : h('div', { class: 'bring-list' }, ...waiting.map((id) =>
        h('div', { class: 'bring-card closed' }, ...about(id, h('span', { class: 'bring-how' }, how(id)))))),
    ],
  };
}
