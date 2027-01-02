import { RIG, WORLD } from '../config';
import { layerAt } from '../data/maps';
import { ORES } from '../data/ores';
import { PARTS } from '../data/parts';
import { drillNeed } from '../data/rocks';
import { CEILING, FLOOR } from '../sim/arena';
import { isOverGlass } from '../sim/boss';
import { isRumbling } from '../sim/listener';
import { cellAt } from '../sim/rig';
import type { Game, GameEvent, Pull } from '../sim/state';
import type { Knock } from '../sim/understudy';
import { clamp, formatEchoes, formatInt, nearness, pick } from '../util';
import { emitAugments, showCue } from './augments';
import { disc, type Ctx } from './canvas';

interface Particle {
  x: number; y: number; vx: number; vy: number;
  gravity: number; drag: number;
  size: number; grow: number;
  age: number; life: number;
  color: string;
}

interface Label { x: number; y: number; text: string; color: string; age: number; life: number }

const MAX_PARTICLES = 700;
/** Why the Understudy lies on its back. */
const KNOCKED = {
  duel: 'You slammed first', roof: 'Hit on the roof', mine: 'It landed on your charge', own: 'It landed on its own charge',
} as const satisfies Record<Knock, string>;
/** How much the ground shakes while the Listener moves right under the rig. */
const RUMBLE = 0.05;

/** About half the width of a letter, in tiles. Only the canvas knows it exactly. */
const HALF_LETTER = 0.0625;
/** How far apart two rows of words are, in tiles. */
const WORD_ROW = 0.34;
/** How fast words rise, in tiles a second. */
const WORDS_RISE = 0.7;

/** A label at the edge of the map or of the screen moves inward to stay whole. `half` is half of its width. */
const inside = (x: number, half: number, from: number, to: number): number => clamp(x, Math.max(0, from) + half, Math.min(WORLD.width, to) - half);

/** Particles, floating labels and camera shake. Visual only, so it may use Math.random. */
export class Effects {
  private particles: Particle[] = [];
  private labels: Label[] = [];
  /** The columns on the screen and the size of the words, from the last frame. */
  private view: { readonly from: number; readonly to: number; readonly scale: number } = { from: 0, to: WORLD.width, scale: 1 };
  private shakePower = 0;
  /** Seconds until another "too hard" label may appear. */
  private hintWait = 0;
  flash = 0;

  clear(): void {
    this.particles = [];
    this.labels = [];
    this.shakePower = 0;
    this.flash = 0;
  }

  get shake(): number { return this.shakePower; }
  addShake(amount: number): void { this.shakePower = Math.min(0.6, this.shakePower + amount); }

  /** `way` is up or down: where it goes if another label is in its place. */
  label(x: number, y: number, text: string, color: string, life = 1.3, way: -1 | 1 = -1): void {
    // It starts on the closest free row, or it would cover another one. All labels rise at the same speed, so it stays clear of them.
    const row = WORD_ROW * this.view.scale;
    const own = this.spanOf(x, text);
    let start = y;
    for (const l of [...this.labels].sort((a, b) => (a.y - b.y) * way)) {
      const other = this.spanOf(l.x, l.text);
      const isBeside = Math.abs(other.middle - own.middle) >= other.half + own.half;
      if (!isBeside && Math.abs(l.y - start) < row * 0.99) start = l.y + row * way;
    }
    this.labels.push({ x, y: start, text, color, age: 0, life });
  }

  /** The columns that a label takes on the screen. One from outside of it is at the edge. */
  private spanOf(x: number, { length }: string): { readonly middle: number; readonly half: number } {
    const { from, to, scale } = this.view;
    const half = length * HALF_LETTER * scale + 0.1;
    return { middle: inside(x, half, from, to), half };
  }

  burst(x: number, y: number, count: number, colors: readonly string[], speed: number, options: Partial<Particle> = {}): void {
    for (let i = 0; i < count && this.particles.length < MAX_PARTICLES; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        gravity: 9, drag: 1.2, size: 0.05 + Math.random() * 0.06, grow: -0.03,
        age: 0, life: 0.5 + Math.random() * 0.5,
        color: pick(colors, Math.floor(Math.random() * colors.length)),
        ...options,
      });
    }
  }

  private smoke(x: number, y: number, count: number, color: string): void {
    this.burst(x, y, count, [color], 1.2, { gravity: -1.2, drag: 2, size: 0.12, grow: 0.35, life: 0.9 });
  }

  onEvent(event: GameEvent): void {
    switch (event.kind) {
      case 'ore': {
        const ore = pick(ORES, event.index);
        this.burst(event.x, event.y, 12, [ore.color, ore.light], 3.4, { gravity: 3 });
        this.label(event.x, event.y - 0.5, `+1 ${ore.name}`, ore.light);
        return;
      }
      case 'blocked':
        if (!event.rock || this.hintWait > 0) return;
        this.hintWait = 1.6;
        this.label(event.x, event.y - 0.7, drillNeed(event.rock), '#ffd27a', 1.6);
        return;
      case 'bayFull': this.label(event.x, event.y - 0.5, 'Cargo bay full', '#ef6a5b'); return;
      case 'lost': this.label(event.x, event.y - 0.5, `${event.what} lost`, '#ef6a5b'); return;
      case 'echo':
        this.burst(event.x, event.y, 22, ['#d8c4ff', '#ffffff', '#8f7bff'], 3.4, { gravity: -1 });
        this.label(event.x, event.y - 0.6, `${formatEchoes(event.amount)}${event.better ? `, ${event.better.amount} with ${pick(PARTS.drill.tiers, event.better.drill).name}` : ''}`, '#d8c4ff', 2);
        return;
      case 'relic':
        this.burst(event.x, event.y, 26, ['#ffe9a8', '#ffffff', '#f2a541'], 4, { gravity: 1 });
        this.label(event.x, event.y - 0.6, event.relic.name, '#ffe9a8', 2.4);
        return;
      case 'magma':
        this.burst(event.x, event.y, 34, ['#ffd27a', '#ff7a2e', '#c22a10'], 5);
        this.smoke(event.x, event.y, 8, 'rgba(60,40,50,0.5)');
        this.addShake(0.2);
        return;
      case 'gas':
        this.burst(event.x, event.y, 44, ['#d8ff8a', '#ffe08a', '#ff8a3a'], 7, { gravity: 0, drag: 3 });
        this.smoke(event.x, event.y, 12, 'rgba(90,110,60,0.5)');
        this.addShake(0.35);
        return;
      case 'explosion':
        this.burst(event.x, event.y, 40 * event.radius, ['#fff0c0', '#ffb04a', '#ff6a2e'], 7 + event.radius * 2, { gravity: 2, drag: 3, size: 0.11 });
        this.smoke(event.x, event.y, 16 * event.radius, 'rgba(70,60,80,0.55)');
        return;
      case 'hurt':
        if (event.amount < 0.5) return;
        this.flash = 1;
        this.addShake(Math.min(0.3, event.amount * 0.012));
        return;
      case 'slam':
        this.burst(event.x, event.y, event.smashed ? 26 : 12, ['#ffffff', '#ffe9a8', '#c9b9cf'], 6, { gravity: 4, life: 0.5 });
        this.addShake(event.smashed ? 0.35 : Math.min(0.35, 0.08 + event.rows * 0.05));
        return;
      case 'bossSlammed':
        this.burst(event.x, event.y, 16, ['#ffffff', '#ffe9a8', '#ffb3cb'], 6, { gravity: 4, life: 0.5 });
        this.addShake(0.2);
        return;
      case 'cut':
        // Exhaust, on the side that the rig comes from.
        for (let i = 0; i < 16; i++) this.burst(event.x - event.dir * 0.4, event.y + 0.1, 1, ['#fffaf0', '#ffe9a8', '#c9b9cf'], 1.5, { gravity: 0, drag: 3, life: 0.45, vx: -event.dir * (2 + Math.random() * 6) });
        this.addShake(0.12);
        return;
      case 'songBroken': this.label(event.x, event.y - 0.8, 'Song broken', '#ffffff', 1.6); return;
      case 'tremor': this.addShake(0.3); return;
      case 'bossHurt': this.burst(event.x, event.y, 6, ['#ff4f86', '#ffd0df', '#ffb04a'], 5); return;
      case 'keeperSlam':
        this.burst(event.x, event.y - 0.2, 40, ['#8a5a90', '#e08bb5', '#46284e'], 7);
        this.addShake(0.4);
        return;
      case 'rubble':
        this.burst(event.x, event.y, 10, ['#734a7c', '#b08a94', '#46284e'], 3.5, { life: 0.5 });
        this.addShake(0.05);
        return;
      case 'bellLanded':
        this.burst(event.x, event.y - 0.2, 26, ['#8a5a90', '#ffd0df', '#46284e'], 6);
        this.addShake(0.25);
        return;
      case 'bellBroke':
        this.burst(event.x, event.y, 90, ['#ff4f86', '#ffd0df', '#ffffff', '#ffb3cb'], 8, { gravity: 6, life: 1.2, size: 0.12 });
        this.addShake(0.35);
        return;
      case 'shock': this.addShake(0.3); return;
      case 'stirred':
        this.burst(event.x, event.y - 0.3, 10 * event.times, ['#b58aa0', '#d8c3b0'], 2 + event.times, { life: 0.5 });
        this.addShake(0.08 * event.times);
        return;
      case 'burst':
        this.burst(event.x, event.y - 1, 50, ['#b58aa0', '#8a5a90', '#efe6d2'], 7);
        // A driver who finds no hollow can call it to the same place again.
        if (event.isNew) this.label(event.x, event.y - 1.5, 'New hollow', '#efe6d2', 1.8);
        this.addShake(0.35);
        return;
      case 'thrash':
        for (const side of [-1, 1]) this.burst(event.x + side * 2.6, event.y - 0.6, 16, ['#b58aa0', '#efe6d2'], 6);
        this.addShake(0.3);
        return;
      case 'snap':
        this.burst(event.x, event.y - 0.5, 18, ['#fffaf0', '#efe6d2'], 5, { gravity: 5 });
        this.addShake(0.15);
        return;
      case 'caveIn': this.smoke(event.x, event.y - 1, 14, 'rgba(150,120,140,0.5)'); return;
      case 'swallowed':
        this.burst(event.x, event.y, 40, ['#fff0c0', '#ffb04a', '#ff6a2e'], 7, { gravity: 2, drag: 3 });
        this.label(event.x, event.y - 1.2, event.isBait ? 'Swallowed, so its throat stays shut' : 'Swallowed, a fifth more damage', '#ffe9a8', 1.8);
        this.addShake(0.3);
        return;
      case 'jawsShut':
        this.burst(event.x, event.y, 40, ['#f1ead6', '#9aa3ad', '#5c6672'], 7, { gravity: 5 });
        this.addShake(0.4);
        return;
      case 'toothSpat': this.burst(event.x, event.y, 6, ['#f1ead6', '#9aa3ad'], 3); return;
      case 'toothCracked': this.burst(event.x, event.y, 26, ['#ffb04a', '#fff0c0', '#f1ead6'], 6, { gravity: 4 }); return;
      case 'toothBroke':
        this.burst(event.x, event.y, 60, ['#ffb04a', '#fff0c0', '#f1ead6'], 8, { gravity: 5, size: 0.11 });
        this.label(event.x, event.y - 1.3, 'Drill the hinge', '#ffd98a', 2);
        this.addShake(0.3);
        return;
      case 'jawBroke':
        this.burst(event.x, event.y, 110, ['#ffb04a', '#9aa3ad', '#5c6672', '#f1ead6'], 9, { gravity: 6, life: 1.4, size: 0.13 });
        this.addShake(0.5);
        return;
      case 'understudyLanded':
        for (const side of [-1, 1]) this.burst(event.x + side * 1.2, event.y + (event.y > WORLD.soilRows + 1 ? -0.2 : 0.2), 14, ['#d9dae1', '#8f9097'], 4, { life: 0.5 });
        this.addShake(0.22);
        return;
      case 'knockedOver':
        this.burst(event.x, event.y, 50, ['#ffffff', '#d9dae1', '#4fd1b5'], 7, { gravity: 3 });
        this.label(event.x, event.y, KNOCKED[event.how], '#8ff0da', 1.8);
        this.addShake(0.3);
        return;
      case 'bombBurst':
        this.burst(event.x, event.y, 60, ['#fff0c0', '#ffb04a', '#ff6a2e', '#8f9097'], 8, { gravity: 3, drag: 2 });
        this.addShake(0.3);
        return;
      case 'bossFell':
        this.burst(event.x, event.y, 160, ['#ff4f86', '#ffd0df', '#ffffff', '#ff8fb3'], 10, { gravity: 3, life: 1.8, size: 0.13 });
        this.addShake(0.6);
        return;
      // onRigEvent shows some of these. The rest have nothing to show.
      case 'dug':
      case 'job':
      case 'traveled':
      case 'sold':
      case 'landed':
      case 'slamReady':
      case 'wrecked':
      case 'digStart':
      case 'digRefused':
      case 'chargeSet':
      case 'firstBlast':
      case 'blastSeen':
      case 'hitWasted':
      case 'rockHeld':
      case 'itemUsed':
      case 'itemRefused':
      case 'radio':
      case 'bossWindup':
      case 'shocked':
      case 'caught':
      case 'bitten':
      case 'pitch':
      case 'augment':
      case 'cutStopped':
      case 'cutReady':
      case 'turned':
      case 'turnEnds':
      case 'flipStopped':
      case 'flipReady':
        return;
      default: {
        const _exhaustive: never = event;
        return _exhaustive;
      }
    }
  }

  /**
   * Words at the rig. They rise from `up` above it. In the upper half of a chamber that fills the screen, they rise from below
   * and end under the rig instead, or the health bar of the boss would cover them.
   */
  private say(g: Game, text: string, color: string, life = 1.3, up = 0.7): void {
    const { x, y } = g.rig;
    if (isOverGlass(g) && y < (CEILING + FLOOR) / 2) this.label(x, y + up + life * WORDS_RISE, text, color, life, 1);
    else this.label(x, y - up, text, color, life);
  }

  /** Effects that need the rig's position, or the ground of the map for the color of its dust. */
  onRigEvent(g: Game, event: GameEvent): void {
    const { x, y } = g.rig;
    const feet = RIG.halfHeight * g.flip.pull;
    if (event.kind === 'dug') {
      const { light, pebble, dark } = layerAt(g.boss.kind, event.y);
      this.burst(event.x, event.y + 0.2, 9, [light, pebble, dark], 3);
    } else if (event.kind === 'augment') {
      showCue(this, g, event);
    } else if (event.kind === 'slam') {
      for (let i = 0; i < event.rows; i++) {
        const row = cellAt(event.y, event.pull) + event.pull * i;
        const { light, pebble, dark } = layerAt(g.boss.kind, row);
        this.burst(event.x, row + 0.5, 12, [light, pebble, dark], 5);
      }
    } else if (event.kind === 'turned') {
      // Everything loose around the rig falls the other way.
      for (let i = 0; i < 26; i++) this.burst(x + (Math.random() - 0.5) * 5, y + (Math.random() - 0.5) * 4, 1, ['#c9b9cf', '#8f7d98', '#fff0c0'], 0.4, { gravity: 13, drag: 0.4, life: 0.6 + Math.random() * 0.4 });
    } else if (event.kind === 'landed' && event.speed > 5) {
      this.burst(x, y + feet, 8, ['#c9b9cf', '#8f7d98'], 2.2, { gravity: 2, life: 0.4 });
    } else if (event.kind === 'hurt' && event.amount >= 0.5) {
      this.say(g, `-${formatInt(event.amount)} hull`, '#ff8f80', 1.3, 0.6);
    } else if (event.kind === 'explosion') {
      this.addShake((0.25 + event.radius * 0.12) * nearness(Math.hypot(event.x - x, event.y - y)));
    } else if (event.kind === 'blastSeen' || event.kind === 'hitWasted' || event.kind === 'rockHeld') {
      const why = event.kind === 'blastSeen' ? `Too high. It ${g.boss.kind === 'listener' ? 'heard that fall' : 'saw that coming'}` : event.kind === 'hitWasted' ? event.why : `${event.rock.name} needs a breaching charge`;
      // The rig can be far from the charge by then, so the charge can be off the screen.
      this.say(g, why, '#ffd27a', 1.8);
      // Down is often still held after a slam. What the drill has to say about the same rock comes after this.
      this.hintWait = 1.6;
    } else if (event.kind === 'cutStopped' || event.kind === 'flipStopped') {
      this.say(g, event.why, '#ffd27a', 1.6);
      this.hintWait = 1.6;
    } else if (event.kind === 'job') {
      // A whole sentence takes longer to read than a count.
      this.say(g, event.text, '#8ff0da', event.ready || event.text.length > 30 ? 2.6 : 1.4);
    } else if (event.kind === 'firstBlast') {
      this.say(g, 'Charges hurt it less from now on', '#ffd27a', 2.6);
    } else if (event.kind === 'traveled' || (event.kind === 'itemUsed' && ['slingshot', 'recall', 'outpost'].includes(event.id))) {
      this.burst(x, y, 36, ['#9cc4ff', '#ffffff', '#4fd1b5'], 5, { gravity: 0 });
    } else if (event.kind === 'wrecked') {
      this.burst(x, y, 90, ['#fff0c0', '#ffb04a', '#ff6a2e', '#4a4356'], 9);
      this.smoke(x, y, 24, 'rgba(50,42,60,0.6)');
      this.addShake(0.5);
    }
  }

  emitRigTrail(g: Game, dt: number): void {
    emitAugments(this, g, dt);
    const { rig, flip: { pull } } = g;
    if (rig.thrusting && Math.random() < dt * 28) {
      const side = Math.random() < 0.5 ? -0.24 : 0.22;
      this.burst(rig.x + side * rig.facing, rig.y + RIG.halfHeight * pull, 1, ['rgba(200,190,215,0.4)'], 0.5, { gravity: -0.5, drag: 1, size: 0.06, grow: 0.22, life: 0.6, vy: 2.4 * pull });
    }
    if (rig.action.kind === 'charging') {
      const { dir } = rig.action;
      const aside = (Math.random() - 0.5) * 0.6;
      const look = { gravity: 0, drag: 2, size: 0.05, life: 0.35 };
      if (dir === 0) this.burst(rig.x + aside, rig.y - pull * 0.4, 2, ['#fffaf0', '#ffe9a8'], 0.6, { ...look, vy: -pull * 2 });
      else this.burst(rig.x - dir * 0.4, rig.y + aside, 2, ['#fffaf0', '#ffe9a8'], 0.6, { ...look, vx: -dir * 2 });
    }
    if (rig.action.kind === 'digging' && Math.random() < dt * 40) {
      const s = layerAt(g.boss.kind, rig.action.ty);
      const dx = rig.action.dir === 'left' ? -0.42 : rig.action.dir === 'right' ? 0.42 : 0;
      const dy = rig.action.dir === 'down' ? 0.42 : rig.action.dir === 'up' ? -0.42 : 0.05;
      this.burst(rig.x + dx, rig.y + dy, 1, [s.light, s.pebble], 3, { life: 0.35 });
    }
  }

  /** The ground shakes a bit while the Listener moves in it, and dust falls around the rig. The closer it is, the more. */
  emitRumble({ boss, rig }: Game, dt: number): void {
    if (boss.kind !== 'listener' || boss.mode !== 'fighting' || !isRumbling(boss)) return;
    const near = nearness(Math.abs(boss.x - rig.x));
    if (Math.random() < dt * 14 * near) {
      this.burst(rig.x + (Math.random() - 0.5) * 6, rig.y - 1 - Math.random() * 1.5, 1, ['#b58aa0', '#d8c3b0'], 0.4, { gravity: 5, life: 0.7 });
    }
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) this.shakePower = Math.max(this.shakePower, RUMBLE * near);
  }

  /** Dust and splinters fall the way the rig does, with `pull`. Words always rise. */
  step(dt: number, pull: Pull = 1): void {
    this.shakePower = Math.max(0, this.shakePower - dt * (0.35 + this.shakePower * 1.6));
    this.flash = Math.max(0, this.flash - dt * 3);
    this.hintWait = Math.max(0, this.hintWait - dt);
    for (const p of this.particles) {
      p.age += dt;
      p.vy += p.gravity * pull * dt;
      const keep = Math.exp(-p.drag * dt);
      p.vx *= keep;
      p.vy *= keep;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.size = Math.max(0, p.size + p.grow * dt);
    }
    this.particles = this.particles.filter((p) => p.age < p.life && p.size > 0);
    for (const l of this.labels) { l.age += dt; l.y -= dt * WORDS_RISE; }
    this.labels = this.labels.filter((l) => l.age < l.life);
  }

  draw(ctx: Ctx): void {
    for (const p of this.particles) {
      ctx.globalAlpha = Math.max(0, 1 - p.age / p.life);
      disc(ctx, p.x, p.y, p.size);
      ctx.fillStyle = p.color;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /** `scale` is 1 at the usual size. `from` and `to` are the first and the last column on the screen. */
  drawLabels(ctx: Ctx, scale: number, from = 0, to: number = WORLD.width): void {
    this.view = { from, to, scale };
    for (const l of this.labels) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (l.life - l.age) * 2.5);
      ctx.font = '600 28px Bahnschrift, "DIN Alternate", "Segoe UI", sans-serif';
      const half = (ctx.measureText(l.text).width / 200) * scale + 0.1;
      ctx.translate(inside(l.x, half, from, to), l.y);
      ctx.scale(0.01 * scale, 0.01 * scale);
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 7;
      ctx.strokeStyle = 'rgba(20,14,28,0.85)';
      ctx.strokeText(l.text, 0, 0);
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, 0, 0);
      ctx.restore();
    }
  }
}
