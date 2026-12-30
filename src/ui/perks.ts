import { BOSS_NAMES } from '../data/bosses';
import { STONE_FINISH } from '../data/finish';
import { hasMove, MOVE_IDS, MOVES } from '../data/moves';
import { PERK_IDS, PERKS, type PerkId } from '../data/perks';
import { buyPerk, finishOf, hasStoneFinish, loadProfile, perkPrice, switchFinish, type Profile } from '../sim/profile';
import type { SaveStore } from '../sim/save';
import { formatEchoes } from '../util';
import { h } from './dom';
import type { MenuView } from './menu';

export interface PerkHooks {
  readonly store: SaveStore;
  readonly sound: { buy(): void; click(): void };
  readonly refresh: () => void;
  readonly start: () => void;
  readonly close: () => void;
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

/** What the driver won from bosses. It has no price, so it stands on its own. */
function movesList(k: PerkHooks, profile: Profile): readonly HTMLElement[] {
  const won = MOVE_IDS.filter((id) => hasMove(profile.bossesBeaten, id)).map((id) => MOVES[id]);
  const finish = finishRow(k, profile);
  if (won.length + finish.length === 0) return [];
  return [
    h('h3', {}, 'Won from bosses'),
    h('div', { class: 'tiers' }, ...won.map(({ name, does, from }) => h('div', { class: 'tier' },
      h('span', { class: 'grow' }, name, h('small', {}, does)),
      h('span', { class: 'good' }, `From the ${BOSS_NAMES[from]}`))), ...finish),
  ];
}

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
      ...movesList(k, profile),
      h('button', { class: 'wide', key: 'start', onClick: k.start }, 'Start a new run'),
    ],
  };
}
