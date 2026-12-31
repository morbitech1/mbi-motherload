import { LENT_ON, OPENED_BY, PART_OF, type AugmentId } from '../data/augments';
import { BOSS_NAMES, type BossKind } from '../data/bosses';
import { MAPS } from '../data/maps';
import { PARTS } from '../data/parts';
import { rulesOf } from '../sim/augments';
import { formatEchoes } from '../util';
import { h } from './dom';
import { controlIcon } from './icons';

/** A closed line around the middle that goes out and in again so many times. */
const teeth = (count: number, out: number, inside: number): string =>
  `M${Array.from({ length: count * 2 }, (_, i) => {
    const [turn, far] = [(i * Math.PI) / count, i % 2 === 0 ? out : inside];
    return `${(12 + Math.sin(turn) * far).toFixed(1)} ${(12 - Math.cos(turn) * far).toFixed(1)}`;
  }).join('L')}z`;

/** Short cut and Wrong way up have the picture that is on their button. */
const PATHS: Readonly<Record<Exclude<AugmentId, 'cut' | 'flip'>, string>> = {
  saw: `<path d="${teeth(12, 10.8, 7.8)}" fill="#c4c9d4"/><circle cx="12" cy="12" r="3" fill="#3fae9f"/>`,
  living: '<path d="M12 21.5C5 16.5 2 12.8 2 8.8 2 5.7 4.3 3.5 7.1 3.5c2.1 0 3.9 1.2 4.9 3.2 1-2 2.8-3.2 4.9-3.2 2.8 0 5.1 2.2 5.1 5.3 0 4-3 7.7-10 12.7z" fill="#4fd1b5"/><path d="M12 9.5v7M8.5 13h7" fill="none" stroke-width="2.2"/>',
  slam: '<path d="M9.4 6.5a2.6 2.6 0 1 1 5.2 0" fill="none" stroke-width="2"/><path d="M7 6.5h10L20 16H4z" fill="#8b8494"/><path d="M1.5 19.5h5l2 2.5 2.5-3 2.5 3 2-2.5h7" fill="none" stroke="#f2b14a" stroke-width="1.8"/>',
  rocket: '<path d="M9.5 17c0 2.4 1.2 4.4 2.5 5.5 1.3-1.1 2.5-3.1 2.5-5.5z" fill="#f2b14a"/><path d="M7.5 10.5 3.5 15v3.5l4-2.5M16.5 10.5l4 4.5v3.5l-4-2.5" fill="#f2e6cf"/><path d="M12 1.5c3.2 3 4.5 6.3 4.5 9.7V17h-9v-5.8c0-3.4 1.3-6.7 4.5-9.7z" fill="#ef6a5b"/><circle cx="12" cy="9.5" r="2" fill="#9cc4ff"/>',
  pipeline: '<path d="M2 8h9a5.5 5.5 0 0 1 5.5 5.5V22" fill="none" stroke-width="8" stroke-linecap="butt"/><path d="M2 8h9a5.5 5.5 0 0 1 5.5 5.5V22" fill="none" stroke="#f2b14a" stroke-width="5.2" stroke-linecap="butt"/><path d="M5.5 2.8v10.4M11.3 18.5h10.4" fill="none" stroke-width="2.2"/>',
  freezer: '<path d="M12 1.5v21M2.9 6.75l18.2 10.5M21.1 6.75 2.9 17.25M9 3.5l3 2.5 3-2.5M9 20.5l3-2.5 3 2.5M3 11l3.7-1.3-.7-3.9M21 13l-3.7 1.3.7 3.9M21 11l-3.7-1.3.7-3.9M3 13l3.7 1.3-.7 3.9" fill="none" stroke="#9cdcff" stroke-width="1.9"/>',
  burst: `<path d="${teeth(9, 11, 6)}" fill="#f2b14a"/><path d="${teeth(9, 5.4, 3)}" fill="#fff3d6" stroke="none"/>`,
  ghost: '<path d="M4 21.5V10.5a8 8 0 0 1 16 0v11l-2.7-2.3-2.7 2.3-2.6-2.3-2.6 2.3-2.7-2.3z" fill="#d8c4ff" fill-opacity="0.45" stroke-dasharray="2.6 1.9"/><circle cx="9" cy="10.5" r="1.5" fill="#f2e6cf" stroke="none"/><circle cx="15" cy="10.5" r="1.5" fill="#f2e6cf" stroke="none"/>',
  magnet: '<path d="M3.5 3h5.5v10a3 3 0 0 0 6 0V3h5.5v10a8.5 8.5 0 0 1-17 0z" fill="#ef6a5b"/><path d="M3.5 3h5.5v4H3.5zM15 3h5.5v4H15z" fill="#f2e6cf"/>',
  bottomless: '<path d="M3 9.5h18l-2.5 12.5h-13z" fill="#a8784a"/><ellipse cx="12" cy="9.5" rx="9" ry="3.3" fill="#0f0a16"/><path d="M12 1.5v8M9 6.8l3 3 3-3" fill="none" stroke="#9cc4ff" stroke-width="2.2"/>',
  lens: '<path d="M8 4.5 22 12 8 19.5z" fill="#f2b14a" fill-opacity="0.65" stroke="none"/><path d="M7.5 2.5c3.6 5.5 3.6 13.5 0 19-3.6-5.5-3.6-13.5 0-19z" fill="#9cc4ff"/><path d="M18.5 8.5l1 1.8M22 12h.5M18.5 15.5l1-1.8" fill="none" stroke="#ef6a5b" stroke-width="2"/>',
  pitch: '<circle cx="12" cy="12" r="10" fill="#c9b2ff" fill-opacity="0.18"/><path d="M17.8 6.2 14 14l-7.8 3.8L10 10z" fill="#c9b2ff"/><circle cx="12" cy="12" r="1.2" fill="#1b1424" stroke="none"/>',
};

export function augmentIcon(id: AugmentId): HTMLElement {
  if (id === 'cut' || id === 'flip') return controlIcon(id);
  const span = h('span', { class: 'icon' });
  span.innerHTML = `<svg viewBox="0 0 24 24" stroke="#f2e6cf" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${PATHS[id]}</svg>`;
  return span;
}

/** What an augment does at one of its levels, counted from 0. */
export function levelText(id: AugmentId, level: number): string {
  const { levels, built } = rulesOf(id);
  return `${levels[level] ?? ''}${level < built ? '' : ' (not built yet)'}`;
}

/** The part of the rig in the middle of a sentence. */
export const partName = (id: AugmentId): string => PARTS[PART_OF[id]].label.toLowerCase();

/** Asks for a win on this map. It keeps the name of a boss to itself that the driver has not met, which is so while the map is locked. */
export const winOn = (map: BossKind, isMapOpen: boolean): string =>
  `Beat the ${isMapOpen ? `${BOSS_NAMES[map]} in` : 'boss of'} ${MAPS[map].place}`;

/** How to open an augment that is closed. */
export function howToOpen(id: AugmentId, isMapOpen: (map: BossKind) => boolean): string {
  const opening = OPENED_BY[id];
  switch (opening.by) {
    case 'start': return 'It is open from the start.';
    case 'echoes': return `${formatEchoes(opening.price)} open it for every new run, in Permanent upgrades.`;
    case 'boss': return `${winOn(opening.boss, isMapOpen(opening.boss))} to open it.`;
    default: {
      const _exhaustive: never = opening;
      return _exhaustive;
    }
  }
}

/** The names of the augments that a map lends, or null if it lends none. */
export function lentNames(map: BossKind): string | null {
  const names = LENT_ON[map].map((id) => rulesOf(id).name);
  return names.length > 0 ? names.join(' and ') : null;
}
