import { ACHIEVEMENT_IDS, ACHIEVEMENTS, type AchievementId } from '../data/achievements';
import { loadProfile, type Unlock } from '../sim/profile';
import type { SaveStore } from '../sim/save';
import { formatDay, formatTime } from '../util';
import { badgeIcon } from './badges';
import { byId, h } from './dom';
import type { MenuView } from './menu';
import { usesTouch } from './touch';

const countText = (store: SaveStore): string => `${Object.keys(loadProfile(store).achievements).length} of ${ACHIEVEMENT_IDS.length}`;

/** The button that opens the board from another menu. */
export const achievementsButton = (store: SaveStore, onClick: () => void): HTMLElement =>
  h('button', { class: 'wide', key: 'achievements', onClick }, h('span', {}, 'Achievements'), h('span', { class: 'dim' }, countText(store)));

const whenText = ({ at, run }: Unlock): string => (run
  ? `Run ${run.number}, ${formatTime(run.seconds)} in, on ${formatDay(at)}`
  : `From your earlier digging, added on ${formatDay(at)}`);

/** Nothing here may tell what a locked achievement is, except for the shape of its icon. That goes for attributes too. */
export function achievementsView(store: SaveStore, onClose: () => void): MenuView {
  const { achievements } = loadProfile(store);
  const detail = h('div', { class: 'badge-detail' },
    h('p', { class: 'dim' }, usesTouch() ? 'Tap an icon to look at it.' : 'Point at an icon, or go to it with the arrow keys.'));
  detail.setAttribute('role', 'status');
  const badges = ACHIEVEMENT_IDS.map((id, i) => {
    const unlock = achievements[id];
    const badge = h('button', { class: unlock ? 'badge' : 'badge locked', key: `badge-${i}` }, badgeIcon(id));
    badge.setAttribute('aria-label', unlock ? ACHIEVEMENTS[id].name : 'Not unlocked yet');
    // This changes the text only. Drawing the menu again would move the focus and the scroll position.
    const show = (): void => {
      for (const other of badges) other.classList.toggle('shown', other === badge);
      detail.replaceChildren(...(unlock
        ? [h('h3', {}, ACHIEVEMENTS[id].name), h('p', {}, ACHIEVEMENTS[id].how), h('p', { class: 'dim' }, whenText(unlock))]
        : [h('p', {}, 'Not unlocked yet')]));
    };
    for (const kind of ['pointerenter', 'focus', 'click']) badge.addEventListener(kind, show);
    return badge;
  });
  return {
    title: 'Achievements', className: 'large', onClose,
    body: [h('div', { class: 'board' },
      h('div', { class: 'board-side' }, h('p', { class: 'balance' }, h('strong', {}, countText(store))), detail),
      h('div', { class: 'badges' }, ...badges))],
  };
}

export interface Notice {
  /** Null for the quiet message about an older save. */
  readonly icon: AchievementId | null;
  readonly text: string;
}

const noticeView = ({ icon, text }: Notice): readonly HTMLElement[] =>
  [badgeIcon(icon), h('div', {}, icon && h('small', {}, 'Achievement'), text)];

/** For a menu that comes before the banner is done. */
export const noticesView = (notices: readonly Notice[]): HTMLElement | null =>
  (notices.length > 0 ? h('div', { class: 'notices' }, ...notices.map((notice) => h('div', {}, ...noticeView(notice)))) : null);

/** Seconds that a notice stays. */
const SHOWN_FOR = 4.5;
/** Seconds that its place has to be free first. The radio leaves a short gap between two messages. */
const CALM = 0.5;
/**
 * What the banner must never cover. Where it needs the same place as one of these, it waits.
 * A joypad that has stepped back keeps its box, but the player no longer sees it.
 */
const IN_THE_WAY = '#radio, #toast, #hud .prompt, #hud .hotbar, #hud .corner, body:not(.joypad-away) .stick, body:not(.joypad-away) .stick-label';

/** Shows what has just unlocked, one at a time. */
export class AchievementBanner {
  private readonly root = byId('banner');
  /** The first one is on the screen, or comes next. */
  private readonly line: Notice[] = [];
  private left = 0;
  private wait = 0;
  private isNew = false;

  constructor(private readonly ring: () => void) {}

  add(ids: readonly AchievementId[]): void {
    for (const id of ids) this.line.push({ icon: id, text: ACHIEVEMENTS[id].name });
  }

  /** One quiet message for everything that an older save has proved. */
  addEarlier(count: number): void {
    if (count === 0) return;
    this.line.push({ icon: null, text: `${count} ${count === 1 ? 'achievement' : 'achievements'} from your earlier digging` });
  }

  /** Takes everything out that has not been on the screen for its full time. */
  empty(): readonly Notice[] {
    this.left = 0;
    this.wait = 0;
    return this.line.splice(0);
  }

  /** For notices that `empty` took out before their time had come. */
  putBack(notices: readonly Notice[]): void {
    this.line.unshift(...notices);
  }

  /** Time stands still for a notice while it cannot be seen. */
  update(dt: number, canShow: boolean): void {
    const [notice] = this.line;
    if (notice && this.left <= 0 && canShow) this.start(notice);
    this.root.hidden = this.left <= 0 || !canShow;
    if (this.root.hidden) return;
    const isBlocked = [...document.querySelectorAll(IN_THE_WAY)].some((other) => overlap(this.root, other));
    this.wait = isBlocked ? CALM : this.wait - dt;
    this.root.classList.toggle('waiting', this.wait > 0);
    if (this.wait > 0) return;
    if (this.isNew) this.ring();
    this.isNew = false;
    this.left -= dt;
    if (this.left <= 0) this.line.shift();
  }

  private start(notice: Notice): void {
    this.root.replaceChildren(...noticeView(notice));
    this.left = SHOWN_FOR;
    this.isNew = notice.icon !== null;
  }
}

function overlap(a: Element, b: Element): boolean {
  const [p, q] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
  return p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom;
}
