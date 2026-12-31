import { AUGMENT_IDS, OPENED_BY, openedByWin, type AugmentId } from '../data/augments';
import { BOSS_KINDS, BOSS_NAMES } from '../data/bosses';
import { STONE_FINISH } from '../data/finish';
import { hasMove, MOVE_IDS, MOVES } from '../data/moves';
import { PERK_IDS, PERKS, type PerkId } from '../data/perks';
import { rulesOf } from '../sim/augments';
import { augmentPrice, buyAugment, buyPerk, finishOf, hasStoneFinish, isAugmentOpen, loadProfile, perkPrice, switchFinish, type Profile } from '../sim/profile';
import type { SaveStore } from '../sim/save';
import { formatEchoes } from '../util';
import { augmentIcon, partName } from './augments';
import { h } from './dom';
import type { MenuView } from './menu';

export interface PerkHooks {
  readonly store: SaveStore;
  readonly sound: { buy(): void; click(): void };
  readonly refresh: () => void;
  readonly start: () => void;
  readonly close: () => void;
  /** Whether new runs have augments. They take the place of the moves that bosses bring. */
  readonly hasAugments: boolean;
}

function perkRow(k: PerkHooks, profile: Profile, id: PerkId): HTMLElement {
  const { name, describe, levels } = PERKS[id];
  const level = profile.perks[id];
  const price = perkPrice(profile, id);
  const now = levels[level - 1];
  const next = levels[level];
  const effect = [now ? `Now: ${describe(now.value)}.` : null, next ? `Next: ${describe(next.value)}.` : null].filter((line) => line !== null);
  return h('div', { class: 'tier' },
    h('span', { class: 'grow' }, name, h('small', {}, effect.join(' '))),
    h('span', { class: 'dim' }, `${level} of ${levels.length}`),
    price === null
      ? h('span', { class: 'good' }, 'Complete')
      : h('button', { key: `perk-${id}`, disabled: profile.echoes < price, onClick: () => { if (buyPerk(k.store, id)) k.sound.buy(); k.refresh(); } },
        formatEchoes(price)));
}

function augmentRow(id: AugmentId, more: string, end: HTMLElement): HTMLElement {
  const { name, blurb } = rulesOf(id);
  return h('div', { class: 'tier' }, augmentIcon(id), h('span', { class: 'grow' }, name, h('small', {}, blurb), more === '' ? null : h('small', {}, more)), end);
}

/** The ones that echoes open. A driver buys the choice, and nothing here makes one stronger. */
function augmentsForSale(k: PerkHooks, profile: Profile): readonly HTMLElement[] {
  if (!k.hasAugments) return [];
  return [
    h('h3', {}, 'Augments'),
    h('p', { class: 'dim' }, 'An augment changes how a part of your rig works. You bring one along to each new run, and choose others in the Works. Echoes open these two for good.'),
    h('div', { class: 'tiers' }, ...AUGMENT_IDS.filter((id) => OPENED_BY[id].by === 'echoes').map((id) => {
      const price = augmentPrice(profile, id);
      return augmentRow(id, `For the ${partName(id)}. Tier 3: ${rulesOf(id).levels[0]}`,
        price === null ? h('span', { class: 'good' }, 'Open')
          : rulesOf(id).built === 0 ? h('span', { class: 'dim' }, `${formatEchoes(price)}, not built yet`)
            : h('button', { key: `open-${id}`, disabled: profile.echoes < price, onClick: () => { if (buyAugment(k.store, id)) k.sound.buy(); k.refresh(); } }, formatEchoes(price)));
    })),
  ];
}

const augmentsWon = (profile: Profile): readonly HTMLElement[] => BOSS_KINDS.flatMap((kind) =>
  openedByWin(kind).filter((id) => isAugmentOpen(profile, id)).map((id) => augmentRow(id, '', h('span', { class: 'good' }, `From the ${BOSS_NAMES[kind]}`))));

/** What the driver won from bosses. It has no price, so it stands on its own. */
function movesList(k: PerkHooks, profile: Profile): readonly HTMLElement[] {
  const won = k.hasAugments ? augmentsWon(profile) : movesWon(profile);
  const finish = finishRow(k, profile);
  if (won.length + finish.length === 0) return [];
  return [
    h('h3', {}, 'Won from bosses'),
    h('div', { class: 'tiers' }, ...won, ...finish),
  ];
}

const movesWon = (profile: Profile): readonly HTMLElement[] =>
  MOVE_IDS.filter((id) => hasMove(profile.bossesBeaten, id)).map((id) => MOVES[id]).map(({ name, does, from }) => h('div', { class: 'tier' },
    h('span', { class: 'grow' }, name, h('small', {}, does)),
    h('span', { class: 'good' }, `From the ${BOSS_NAMES[from]}`)));

/** The only thing here that a driver can take off again. */
function finishRow(k: PerkHooks, profile: Profile): readonly HTMLElement[] {
  if (!hasStoneFinish(profile)) return [];
  const isOn = finishOf(profile) === 'stone';
  return [h('div', { class: 'tier' },
    h('span', { class: 'grow' }, STONE_FINISH.name, h('small', {}, STONE_FINISH.does)),
    h('button', { key: 'finish', onClick: () => { switchFinish(k.store); k.sound.click(); k.refresh(); } }, isOn ? 'Take it off' : 'Put it on'))];
}

export function perksView(k: PerkHooks): MenuView {
  const profile = loadProfile(k.store);
  return {
    title: 'Permanent upgrades', className: 'large', onClose: k.close,
    body: [
      h('p', { class: 'balance' }, 'You have ', h('strong', {}, formatEchoes(profile.echoes))),
      h('p', { class: 'dim' }, 'These count in every run you start from now on. You get echoes by digging and by beating a boss, and you keep them when a run ends.'),
      h('div', { class: 'tiers' }, ...PERK_IDS.map((id) => perkRow(k, profile, id))),
      ...augmentsForSale(k, profile),
      ...movesList(k, profile),
      h('button', { class: 'wide', key: 'start', onClick: k.start }, 'Start a new run'),
    ],
  };
}
