import { LOW_FRACTION } from '../config';
import { ITEM_IDS, ITEMS, type ItemId } from '../data/items';
import { bossName, bossTitle } from '../data/bosses';
import { PART_IDS } from '../data/parts';
import type { RadioMessage } from '../data/radio';
import { layerAt, MAPS } from '../data/maps';
import { gearName, gearPay, gearToBringHome } from '../sim/gear';
import { describeJob, describePlace, describeProgress, describeShort, isJobReady, takenJobs } from '../sim/jobs';
import { bossHealth, isOverGlass, wouldWasteCharge } from '../sim/boss';
import { baySize, bossEchoes, cargoUnits, depthMeters, hasRoom, hasWon, keptEchoes, loadRatio, maxFuel, maxHull, type Game } from '../sim/state';
import { clamp, formatCash, formatEchoes, formatInt } from '../util';
import { byId, h, onPress } from './dom';
import { controlIcon, itemIcon } from './icons';
import type { Moves } from './moves';
import type { Entry, Stick } from './stick';
import { usesTouch } from './touch';

interface HudActions {
  readonly onItem: (id: ItemId) => void;
  readonly onDock: () => void;
  readonly onCargo: () => void;
  readonly onPause: () => void;
}

interface Slot {
  readonly root: HTMLElement;
  readonly count: HTMLElement;
  /** Seconds since the last one was used, or since the last press on the empty place. */
  emptyFor: number;
}

/** Seconds that a used-up item keeps its place, so the next item does not slide under the finger. */
const KEEP_PLACE = 1.5;
/** Seconds without an answer after the items did move, for a tap that was already on its way. */
const SETTLE = 0.4;

/** Lines of jobs that a phone has room for: the three that the board offers, and one for the equipment. */
const PHONE_LINES = 4;

interface JobLine {
  readonly ready: boolean;
  readonly title: string;
  readonly note: string;
}

class Gauge {
  private readonly fill = h('div', { class: 'gauge-fill' });
  private readonly value = h('span', { class: 'gauge-value' });
  readonly root: HTMLElement;
  private last = '';

  constructor(label: string, kind: string) {
    this.root = h('div', { class: `gauge gauge-${kind}` },
      h('span', { class: 'gauge-label' }, label),
      h('div', { class: 'gauge-track' }, this.fill),
      this.value);
  }

  set(fraction: number, text: string, alert: boolean): void {
    const next = `${fraction.toFixed(3)}|${text}|${alert}`;
    if (next === this.last) return;
    this.last = next;
    this.fill.style.transform = `scaleX(${clamp(fraction, 0, 1)})`;
    this.value.textContent = text;
    this.root.classList.toggle('alert', alert);
  }
}

/** What the Listener does, for those who play without sound. */
function newsOf({ boss }: Game): string {
  if (boss.kind !== 'listener' || boss.mode !== 'fighting') return '';
  const { act, passed, more } = boss;
  if (act.kind === 'wake') return ' is waking up';
  if (act.kind === 'roam' && more > 0) return ' waits for you';
  if (act.kind === 'listen') return ' is listening';
  if (act.kind === 'come' || (act.kind === 'roam' && passed > 0)) return ' heard something';
  return (act.kind === 'rise' || act.kind === 'feint') && act.blind ? ' comes for your engine' : '';
}

export class Hud {
  private readonly root = byId('hud');
  private readonly fuel = new Gauge('Fuel', 'fuel');
  private readonly hull = new Gauge('Hull', 'hull');
  private readonly bay = new Gauge('Cargo', 'bay');
  private readonly cash = h('div', { class: 'cash' });
  private readonly depth = h('div', { class: 'depth' });
  private readonly stratum = h('div', { class: 'stratum' });
  private readonly echoes = h('div', { class: 'echoes' });
  private readonly prompt = h('button', { class: 'prompt' });
  private readonly bossName = h('span', {});
  private readonly bossTracks = h('div', { class: 'boss-tracks' });
  private readonly bossPay = h('div', { class: 'boss-pay' });
  private readonly boss = h('div', { class: 'boss' }, this.bossName, this.bossTracks, this.bossPay);
  private readonly jobs = h('div', { class: 'panel jobs' });
  private jobsShown = '';
  private readonly slots = new Map<ItemId, Slot>();
  private sinceMove = 0;
  private shownCash = 0;
  private isPractice = false;

  constructor(actions: HudActions, private readonly stick: Stick, private readonly moves: Moves) {
    const cargo = h('button', { class: 'tool', title: 'Cargo bay' }, controlIcon('cargo'));
    const pause = h('button', { class: 'tool', title: 'Pause' }, controlIcon('pause'));
    onPress(cargo, actions.onCargo);
    onPress(pause, actions.onPause);
    const bar = h('div', { class: 'hotbar' }, cargo, pause, ...moves.forKeys);
    ITEM_IDS.forEach((id, i) => {
      const count = h('span', { class: 'slot-count' });
      const root = h('button', { class: 'slot', title: `${ITEMS[id].name}. ${ITEMS[id].blurb}` },
        h('span', { class: 'slot-key' }, String(i + 1)), itemIcon(id), count);
      root.setAttribute('aria-label', `Use ${ITEMS[id].name}`);
      root.hidden = true;
      const slot: Slot = { root, count, emptyFor: Infinity };
      onPress(root, () => {
        if (this.sinceMove < SETTLE) return;
        slot.emptyFor = 0;
        actions.onItem(id);
      });
      this.slots.set(id, slot);
      bar.append(root);
    });
    onPress(this.prompt, actions.onDock);
    this.root.append(
      h('div', { class: 'panel gauges' }, this.fuel.root, this.hull.root, this.bay.root),
      h('div', { class: 'panel purse' }, this.cash, this.depth, this.stratum, this.echoes),
      this.jobs, this.boss, stick.root, bar, moves.forTouch, this.prompt);
  }

  show(on: boolean): void { this.root.hidden = !on; }

  /** For a game that just began. Nothing in it changed yet, so the cash does not count and no item leaves a gap. */
  start(g: Game, isPractice = false): void {
    this.isPractice = isPractice;
    this.shownCash = g.cash;
    for (const slot of this.slots.values()) slot.emptyFor = Infinity;
  }

  update(g: Game, entry: Entry | null, dt: number): void {
    const { rig } = g;
    const fuel = rig.fuel / maxFuel(g);
    const hull = rig.hull / maxHull(g);
    const units = cargoUnits(g);
    this.fuel.set(fuel, `${rig.fuel.toFixed(1)} L`, fuel < LOW_FRACTION);
    this.hull.set(hull, formatInt(Math.ceil(rig.hull)), hull < LOW_FRACTION);
    this.bay.set(units / baySize(g), `${units} / ${baySize(g)}`, !hasRoom(g));
    this.bay.root.classList.toggle('heavy', loadRatio(g) > 0.85);

    // The number counts up or down to the real balance.
    const gap = g.cash - this.shownCash;
    this.shownCash = Math.abs(gap) < 1 ? g.cash : this.shownCash + gap * Math.min(1, dt * 9);
    // Money is of no use in practice, so its place says what this is.
    setText(this.cash, this.isPractice ? 'Practice' : formatCash(this.shownCash));
    const altitude = -rig.y - 0.4;
    setText(this.depth, altitude > 1 ? `${formatInt(altitude * 5)} m up` : `${formatInt(depthMeters(g))} m deep`);
    setText(this.stratum, this.isPractice ? 'Nothing counts' : rig.y < 0.5 ? MAPS[g.boss.kind].name : layerAt(g.boss.kind, rig.y).name);

    // A boss that has fallen counts at once, but not in practice.
    const echoes = this.isPractice ? g.echoes : keptEchoes(g);
    this.echoes.hidden = echoes === 0;
    setText(this.echoes, formatEchoes(echoes));

    this.sinceMove += dt;
    for (const [id, slot] of this.slots) {
      const none = g.items[id] === 0;
      slot.emptyFor = none ? slot.emptyFor + dt : 0;
      setText(slot.count, String(g.items[id]));
      slot.root.classList.toggle('none', none);
      const hidden = slot.emptyFor > KEEP_PLACE || this.isAway(id, g);
      if (slot.root.hidden === hidden) continue;
      slot.root.hidden = hidden;
      this.sinceMove = 0;
    }
    // In town it keeps its place, or the arrows there would move at every building.
    this.prompt.hidden = !entry && rig.y >= 0;
    this.prompt.style.visibility = entry ? '' : 'hidden';
    if (entry) setText(this.prompt, `Press E to ${entry.prompt}`);
    this.stick.offer(entry);
    this.moves.update(g, entry !== null);
    this.updateJobs(g);
    // After the last hit, the win takes the place of the health.
    const isWon = hasWon(g);
    this.boss.hidden = g.boss.mode !== 'fighting' && !isWon;
    this.boss.classList.toggle('braced', wouldWasteCharge(g));
    this.boss.classList.toggle('won', isWon);
    this.boss.classList.toggle('two-sided', isOverGlass(g));
    const news = isWon ? '' : newsOf(g);
    setText(this.bossName, `${isWon ? 'You beat the' : 'The'} ${news ? bossName(g.bossNumber, g.bossKinds) + news : bossTitle(g.bossNumber, g.bossKinds)}`);
    this.boss.classList.toggle('listening', g.boss.kind === 'listener' && g.boss.mode === 'fighting' && g.boss.act.kind === 'listen');
    this.bossTracks.hidden = isWon;
    setText(this.bossPay, isWon && !this.isPractice ? `+${formatEchoes(bossEchoes(g))}` : '');
    const health = bossHealth(g);
    while (this.bossTracks.childElementCount > health.length) this.bossTracks.lastElementChild?.remove();
    while (this.bossTracks.childElementCount < health.length) this.bossTracks.append(h('div', { class: 'boss-track' }, h('div', { class: 'boss-fill' })));
    for (const [i, fill] of this.bossTracks.querySelectorAll<HTMLElement>('.boss-fill').entries()) fill.style.transform = `scaleX(${health[i] ?? 0})`;
  }

  /**
   * A phone has room for all items but one. No outpost fits in the chamber, and a tuning fork only works there,
   * so these two share a place.
   */
  private isAway(id: ItemId, g: Game): boolean {
    const isFight = g.boss.mode === 'fighting';
    return id === 'outpost' ? isFight : id === 'fork' && !isFight && this.slots.get('outpost')?.root.hidden === false;
  }

  private updateJobs(g: Game): void {
    if (this.isPractice || hasWon(g)) { this.jobs.hidden = true; this.jobsShown = ''; return; }
    const jobs = takenJobs(g).map((job): JobLine => {
      const ready = isJobReady(g, job);
      if (usesTouch()) return { ready, ...describeShort(g, job) };
      const place = job.kind === 'delivery' && job.place && !ready ? `, ${describePlace(job.place)}` : '';
      return { ready, title: describeJob(job).title, note: ready ? `Collect ${formatCash(job.pay)} at the job board` : describeProgress(g, job) + place };
    });
    const rows = [...jobs, ...gearLines(g)].slice(0, usesTouch() ? PHONE_LINES : undefined);
    const next = JSON.stringify(rows);
    if (next === this.jobsShown) return;
    this.jobsShown = next;
    this.jobs.hidden = rows.length === 0;
    this.jobs.replaceChildren(...rows.map((row) =>
      h('div', { class: row.ready ? 'job ready' : 'job' }, h('span', {}, row.title), h('span', { class: 'job-note' }, row.note))));
  }
}

/** One line for the equipment jobs that only need the way home, and then one for those to collect, which can wait. */
function gearLines(g: Game): readonly JobLine[] {
  const met = gearToBringHome(g);
  const done = PART_IDS.filter((id) => g.gear[id].ready);
  const collect = `Collect ${formatCash(done.reduce((sum, id) => sum + gearPay(g, id), 0))}`;
  const finish = met.length === 1 ? 'Get home to finish it' : `Get home to finish${usesTouch() ? '' : ' them'}`;
  return [
    ...(met.length > 0 ? [{ ready: true, title: gearName(met), note: finish }] : []),
    ...(done.length > 0 ? [{
      ready: true,
      ...(usesTouch() ? { title: gearName(done), note: collect } : { title: `${gearName(done)} done`, note: `${collect} at the job board` }),
    }] : []),
  ];
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

/** Shows messages one at a time and types them out. */
export class RadioPanel {
  private readonly root = byId('radio');
  private queue: RadioMessage[] = [];
  private current: { message: RadioMessage; age: number; typed: HTMLElement; rest: HTMLElement } | null = null;

  /** `onHeard` gets each message that stood there until its time was up. */
  constructor(private readonly onHeard: (message: RadioMessage) => void = () => {}) {}

  /** Messages during the fight replace whatever is showing, because the advice is needed at once. */
  push(message: RadioMessage): void {
    const { kind } = message.trigger;
    // The first jaw of the Vise can break right after it is hurt, and the driver needs both messages. So the second one waits.
    if (kind.startsWith('boss')) this.keep(({ trigger }) => kind === 'bossLast' && trigger.kind === 'bossHalf');
    this.queue.push(message);
  }

  clear(): void { this.queue = []; this.current = null; this.root.hidden = true; }

  /** Also in the frame between two messages, or whatever waits for the radio would flash there. */
  get isOn(): boolean { return this.current !== null || this.queue.length > 0; }

  /** Takes back what a fight has no room for. */
  drop(kind: RadioMessage['trigger']['kind']): void { this.keep(({ trigger }) => trigger.kind !== kind); }

  private keep(isNeeded: (message: RadioMessage) => boolean): void {
    this.queue = this.queue.filter(isNeeded);
    if (!this.current || isNeeded(this.current.message)) return;
    this.current = null;
    this.root.hidden = true;
  }

  update(dt: number): void {
    if (!this.current) {
      const message = this.queue.shift();
      if (!message) return;
      // What is still to come takes its place already, so a message does not grow and push arrows away line by line.
      const [typed, rest] = [h('span'), h('span', { style: 'visibility: hidden' })];
      const from = h('div', { class: 'radio-from' }, message.from);
      if (message.bonus) from.append(h('span', { class: 'radio-bonus' }, `+${formatCash(message.bonus)}`));
      this.root.replaceChildren(from, h('p', {}, typed, rest));
      this.root.classList.toggle('stranger', message.from !== 'Bellwether');
      this.root.hidden = false;
      this.current = { message, age: 0, typed, rest };
    }
    const { message, typed, rest } = this.current;
    this.current.age += dt;
    const letters = Math.ceil(this.current.age * 48);
    setText(typed, message.text.slice(0, letters));
    setText(rest, message.text.slice(letters));
    if (this.current.age > message.text.length / 48 + 6.5) {
      this.current = null;
      this.root.hidden = true;
      this.onHeard(message);
    }
  }
}

export const TOAST_SECONDS = 2;

interface Hint {
  readonly text: string;
  readonly seconds: number;
  readonly onRead: () => void;
  /** Whether it shows while the radio is on, because it is only true for a few seconds. */
  readonly isUrgent: boolean;
}

export class Toast {
  private readonly root = byId('toast');
  private left = 0;
  /** The hint that is on the screen. */
  private shown: Hint | null = null;
  /** The last hint, until it was there for its whole time. */
  private unread: Hint | null = null;

  show(text: string): void { this.set(text, TOAST_SECONDS, null); }

  /**
   * Good news, or something to know. It must not look like a refusal, and it waits until a message before it is gone. If
   * another message takes its place, it comes back after that one. `onRead` runs once it was there for its whole time.
   * It never covers the radio, and mostly waits for that too.
   */
  hint(text: string, seconds: number, { onRead = () => {}, isUrgent = false }: Partial<Pick<Hint, 'onRead' | 'isUrgent'>> = {}): void {
    this.unread = { text, seconds, onRead, isUrgent };
  }

  /** Takes a hint away that is no longer true, or every hint. Returns whether it was on the screen. */
  dropHint(text?: string): boolean {
    const isIt = (hint: Hint | null): boolean => hint !== null && (text === undefined || hint.text === text);
    if (isIt(this.unread)) this.unread = null;
    const isThere = isIt(this.shown);
    if (isThere) this.hide();
    return isThere;
  }

  private hide(): void {
    this.left = 0;
    this.shown = null;
    this.root.hidden = true;
  }

  private set(text: string, seconds: number, hint: Hint | null): void {
    this.root.textContent = text;
    this.root.classList.toggle('hint', hint !== null);
    this.root.hidden = false;
    this.left = seconds;
    this.shown = hint;
  }

  /** `isCovered` is whether a menu is over it. Nobody can read a hint then. */
  update(dt: number, isCovered: boolean, isRadioOn: boolean): void {
    const waits = (hint: Hint): boolean => isRadioOn && !hint.isUrgent;
    if (this.shown && waits(this.shown)) this.hide();
    if (this.left > 0 && !(isCovered && this.shown)) {
      this.left -= dt;
      if (this.left <= 0) {
        const { shown } = this;
        this.hide();
        shown?.onRead();
        if (this.unread === shown) this.unread = null;
      }
    }
    if (this.left <= 0 && this.unread && !waits(this.unread)) this.set(this.unread.text, this.unread.seconds, this.unread);
  }
}
