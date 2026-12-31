import { openedByWin } from '../data/augments';
import { BOSS_KINDS, BOSS_NAMES, bossPay, ROUNDS, strengthText, type BossKind } from '../data/bosses';
import { MAPS } from '../data/maps';
import { MapPictures } from '../render/mapPicture';
import { rulesOf } from '../sim/augments';
import { isAugmentOpen, isMapOpen, openStrengths, type Profile } from '../sim/profile';
import { formatEchoes, formatInt, pick } from '../util';
import { lentNames, winOn } from './augments';
import { h, roomyText, withRoom } from './dom';
import type { MenuView } from './menu';

/** What the driver wants to play. */
export interface MapChoice {
  readonly map: BossKind;
  readonly strength: number;
}

const pictures = new MapPictures();

const timesBeaten = (wins: number): string => (wins > 2 ? `Beaten ${formatInt(wins)} times` : pick(['Not beaten yet', 'Beaten once', 'Beaten twice'], wins));

function howToOpen(profile: Profile, map: BossKind): string {
  const before = pick(BOSS_KINDS, BOSS_KINDS.indexOf(map) - 1);
  return `${winOn(before, isMapOpen(profile, before))}.`;
}

/** What this map lends for the run, and what a win on it opens. */
function augmentLines(profile: Profile, map: BossKind): readonly HTMLElement[] {
  const lent = lentNames(map);
  const opens = openedByWin(map).filter((id) => !isAugmentOpen(profile, id)).map((id) => rulesOf(id).name);
  return [
    ...(lent === null ? [] : [h('span', { class: 'map-lent' }, `Lends you ${lent}.`)]),
    ...(opens.length === 0 ? [] : [h('span', { class: 'map-lent' }, `A win opens ${opens.join(' and ')}.`)]),
  ];
}

/** What this strength changes, or strength at all if none is chosen, and what else there is to say. */
export const aboutStrength = (strength: number | null, more: string): string =>
  `${strength === null ? 'With more strength, a boss has more health and attacks faster.' : `Strength ${strength + 1}: ${strengthText(strength)}.`}${more === '' ? '' : ` ${more}`}`;

/** A button for each strength, with the text about the chosen one below. `open` is how many the driver can choose. Practice has the same. */
export const strengthRow = (key: string, strength: number | null, open: number, about: HTMLElement, onChoose: (strength: number) => void): HTMLElement =>
  h('div', { class: 'strengths' },
    h('div', { class: 'strength-row choices' }, ...Array.from({ length: ROUNDS }, (_, i) =>
      h('button', { class: i === strength ? 'chosen' : '', pressed: i === strength, key: `${key}-${i + 1}`, disabled: i >= open, title: `Strength ${i + 1}`, onClick: () => onChoose(i) }, String(i + 1)))),
    about);

/** A press starts a run on this map, or goes on to the augment that comes along. */
export function openCard(profile: Profile, { map, strength }: MapChoice, isMain: boolean, onStart: () => void, hasAugments = false): HTMLElement {
  const { name, line } = MAPS[map];
  const pay = (i: number): string => `A win pays ${formatEchoes(bossPay(map, i))}.`;
  return h('button', { class: isMain ? 'map-card primary' : 'map-card', key: `map-${map}`, onClick: onStart },
    h('span', { class: 'map-picture' }, pictures.of(map, true)),
    h('span', { class: 'map-text' }, h('strong', {}, name), h('span', { class: 'map-line dim' }, line),
      h('span', {}, `The ${BOSS_NAMES[map]} waits here. ${timesBeaten(profile.bosses[map].wins)}.`),
      ...(hasAugments ? augmentLines(profile, map) : []),
      h('span', { class: 'price roomy' }, ...withRoom('span', pay(strength), Array.from({ length: openStrengths(profile.bosses[map]) }, (_, i) => pay(i))))));
}

/** A press only chooses this map. For practice, where one row of strengths is for all maps. */
export const choiceCard = (map: BossKind, isChosen: boolean, onChoose: () => void): HTMLElement =>
  h('div', { class: isChosen ? 'map selected' : 'map' }, h('button', { class: 'map-card', pressed: isChosen, key: `map-${map}`, onClick: onChoose },
    h('span', { class: 'map-picture' }, pictures.of(map, true)),
    h('span', { class: 'map-text' }, h('strong', {}, MAPS[map].name), h('span', {}, `The ${BOSS_NAMES[map]}`))));

export const lockedCard = (map: BossKind, ...lines: readonly HTMLElement[]): HTMLElement =>
  h('div', { class: 'map locked' }, h('div', { class: 'map-card' },
    h('span', { class: 'map-picture' }, pictures.of(map, false)),
    h('span', { class: 'map-text' }, h('strong', {}, MAPS[map].name), ...lines)));

/** `choices` are the open maps, each with the strength that a press on its card starts with. */
export function mapsView(profile: Profile, choices: readonly MapChoice[], selected: BossKind, onStart: (choice: MapChoice) => void, onStrength: (choice: MapChoice) => void, onClose: () => void, hasAugments = false): MenuView {
  const cards = choices.map((choice) => {
    const { map, strength } = choice;
    const open = openStrengths(profile.bosses[map]);
    const isMain = map === selected;
    const about = (i: number): string => aboutStrength(i, open < ROUNDS ? `Beat strength ${open} to open ${open + 1}.` : '');
    return h('div', { class: isMain ? 'map selected' : 'map' }, openCard(profile, choice, isMain, () => onStart(choice), hasAugments),
      open === 1 ? null : strengthRow(map, strength, open, roomyText(about(strength), Array.from({ length: open }, (_, i) => about(i))), (next) => onStrength({ map, strength: next })));
  });
  return {
    title: 'Choose a map', className: 'maps', onClose,
    body: [h('div', { class: 'map-list' }, ...cards, ...BOSS_KINDS.slice(choices.length).map((map) => lockedCard(map, h('span', { class: 'dim' }, 'Locked'), h('span', {}, howToOpen(profile, map)))))],
  };
}
