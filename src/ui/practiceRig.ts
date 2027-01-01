import { AUGMENT_IDS, LENT_ON, LEVEL_TIERS, levelAtTier, PART_OF, type AugmentId, type AugmentLevel } from '../data/augments';
import type { BossKind } from '../data/bosses';
import { MAPS } from '../data/maps';
import { PART_IDS, PARTS, type PartId } from '../data/parts';
import { rulesOf } from '../sim/augments';
import type { Loadout } from '../sim/met';
import { augmentIcon, lentNames, levelText } from './augments';
import { h, withRoom } from './dom';
import type { MenuView } from './menu';

/** The tiers that every part has, counted from 0. The shield has one more. */
const TIERS = Array.from({ length: Math.min(...PART_IDS.map((id) => PARTS[id].tiers.length)) }, (_, tier) => tier);

const fittedOn = ({ fitted }: Loadout): readonly AugmentId[] => PART_IDS.flatMap((id) => fitted[id] ?? []);

/** The tier of every part, or null if they differ. */
const sameTier = ({ parts }: Loadout): number | null => (PART_IDS.every((id) => parts[id] === parts.drill) ? parts.drill : null);

/** A rig in a few words. */
export function rigName(rig: Loadout): string {
  const same = sameTier(rig);
  const tiers = PART_IDS.map((id) => rig.parts[id] + 1);
  const count = fittedOn(rig).length;
  return `${same === null ? `Tiers ${Math.min(...tiers)} to ${Math.max(...tiers)}` : `All of tier ${same + 1}`}${count === 0 ? '' : `, ${count} augment${count === 1 ? '' : 's'}`}`;
}

/** All that is on a rig, and what the map lends for the fight. */
export function aboutRig(map: BossKind, rig: Loadout): string {
  const same = sameTier(rig);
  const names = fittedOn(rig).map((id) => rulesOf(id).name);
  const lent = lentNames(map);
  return [
    same === null ? `The tiers of your parts: ${PART_IDS.map((id) => `${PARTS[id].label.toLowerCase()} ${rig.parts[id] + 1}`).join(', ')}.` : `Every part of your rig has tier ${same + 1}.`,
    names.length === 0 ? '' : `Your augments: ${names.join(', ')}.`,
    lent === null ? '' : `The map lends you ${lent}.`,
  ].filter(Boolean).join(' ');
}

const withTier = (rig: Loadout, id: PartId, tier: number): Loadout => ({ ...rig, parts: { ...rig.parts, [id]: tier } });

const withAll = (rig: Loadout, tier: number): Loadout => ({ ...rig, parts: { drill: tier, hull: tier, engine: tier, tank: tier, cooling: tier, bay: tier, lamp: tier } });

/** Puts this augment on its part, or takes it off again. The one that came along to the last run only works at any tier while it stays on. */
function withAugment(rig: Loadout, id: AugmentId): Loadout {
  const part = PART_OF[id];
  const old = rig.fitted[part];
  const { [part]: _, ...others } = rig.fitted;
  return { ...rig, fitted: old === id ? others : { ...others, [part]: id }, brought: rig.brought === old ? null : rig.brought };
}

/** What the map lends works at any tier too. */
function levelOn(map: BossKind | null, rig: Loadout, id: AugmentId): AugmentLevel {
  const level = levelAtTier(rig.parts[PART_OF[id]]);
  return level === 0 && (rig.brought === id || (map !== null && LENT_ON[map].includes(id))) ? 1 : level;
}

/** What an augment does at one of its levels, or what it needs. */
const effect = (id: AugmentId, level: AugmentLevel): string => (level === 0 ? `Works from tier ${LEVEL_TIERS[0] + 1}` : levelText(id, level - 1));

export interface RigHooks {
  readonly map: BossKind | null;
  readonly rig: Loadout;
  /** Whether the player wants the rig of the last fight, and has not put one together. */
  readonly isAsLast: boolean;
  /** The rig of the last fight on this map, or null if there is none. */
  readonly last: Loadout | null;
  /** Null is the rig of the last fight. */
  readonly choose: (rig: Loadout | null) => void;
  readonly onClose: () => void;
}

/** A button for each tier. A press says it all, so none of them has to go gray at an end. */
const tierRow = (key: string, tiers: readonly number[], chosen: number | null, label: string, onChoose: (tier: number) => void): HTMLElement =>
  h('div', { class: 'strength-row tier-row' }, ...tiers.map((tier) =>
    h('button', { class: tier === chosen ? 'chosen' : '', pressed: tier === chosen, key: `${key}-${tier + 1}`, title: `${label}, tier ${tier + 1}`, onClick: () => onChoose(tier) }, String(tier + 1))));

function partCard({ map, rig, choose }: RigHooks, part: PartId): HTMLElement {
  const { label, tiers } = PARTS[part];
  return h('div', { class: 'rig-part' },
    h('p', { class: 'row-name' }, label),
    tierRow(part, [...tiers.keys()], rig.parts[part], label, (tier) => choose(withTier(rig, part, tier))),
    ...AUGMENT_IDS.filter((id) => PART_OF[id] === part).map((id) => {
      const isOn = rig.fitted[part] === id;
      return h('button', { class: isOn ? 'rig-augment on' : 'rig-augment', pressed: isOn, key: `augment-${id}`, title: rulesOf(id).blurb, onClick: () => choose(withAugment(rig, id)) },
        augmentIcon(id),
        h('span', { class: 'roomy' }, h('strong', {}, rulesOf(id).name),
          h('span', { class: 'roomy' }, ...withRoom('span', effect(id, levelOn(map, rig, id)), ([0, 1, 2, 3] as const).map((level) => effect(id, level)), 'dim'))));
    }));
}

/** Where the player puts a rig together for practice. Nothing here costs anything, and all augments are open. */
export function rigView(k: RigHooks): MenuView {
  const { map, rig, isAsLast, last, choose, onClose } = k;
  const lent = map === null ? null : lentNames(map);
  return {
    title: 'Your rig for practice', className: 'maps practice', onClose, startsAtTop: true, startsOn: 'done',
    body: [
      h('p', { class: 'dim' }, `All augments are open here. Press one to put it on, and again to take it off. They work from tier ${LEVEL_TIERS[0] + 1}, and get stronger at tiers ${LEVEL_TIERS[1] + 1} and ${LEVEL_TIERS[2] + 1}.${lent === null || map === null ? '' : ` ${MAPS[map].place.replace(/^t/, 'T')} also lends you ${lent}.`}`),
      last === null ? null : h('button', { class: isAsLast ? 'wide choice on' : 'wide choice', pressed: isAsLast, key: 'as-last', onClick: () => choose(null) },
        h('span', {}, 'As in your last fight'), h('span', { class: 'price' }, rigName(last))),
      h('p', { class: 'row-name' }, 'Tier of all parts'),
      tierRow('all', TIERS, sameTier(rig), 'All parts', (tier) => choose(withAll(rig, tier))),
      h('div', { class: 'rig-parts' }, ...PART_IDS.map((part) => partCard(k, part))),
      h('div', { class: 'actions one' }, h('button', { class: 'wide primary', key: 'done', onClick: onClose }, 'Done')),
    ],
  };
}
