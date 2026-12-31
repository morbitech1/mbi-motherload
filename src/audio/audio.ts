import type { Game, GameEvent } from '../sim/state';
import { CEILING } from '../sim/arena';
import { drillsBoss } from '../sim/boss';
import { isQuiet, wholeBells } from '../sim/choir';
import { isRumbling } from '../sim/listener';
import type { Guard, Trick } from '../sim/understudy';
import { stratumIndexAt } from '../data/strata';
import { clamp, nearness, pick } from '../util';
import { playCue } from './augments';

interface Loop { readonly gain: GainNode; readonly filter: BiquadFilterNode }

/** Note offsets in semitones for each stratum. Deeper ground gets a lower root and a darker set. */
const MOODS: readonly { root: number; steps: readonly number[] }[] = [
  { root: 220, steps: [0, 2, 5, 7, 9, 12] },
  { root: 196, steps: [0, 2, 3, 7, 10, 12] },
  { root: 174.6, steps: [0, 3, 5, 7, 10, 12] },
  { root: 155.6, steps: [0, 2, 3, 7, 8, 12] },
  { root: 138.6, steps: [0, 1, 5, 7, 8, 12] },
  { root: 123.5, steps: [0, 3, 6, 7, 10, 12] },
];

/** How high the growl before an attack ends. */
const WINDUP = { slam: 180, shards: 180, rockfall: 180, spines: 420, drop: 260, sing: 640, hush: 40, rise: 300, feint: 190, shake: 480, close: 60 } as const satisfies Record<Exclude<Windup, 'half' | 'leap' | 'rubble' | 'bite' | 'spit' | 'grind' | 'heat' | Trick | Guard | 'whirl' | 'rev'>, number>;
type Windup = Extract<GameEvent, { kind: 'bossWindup' }>['attack'];

const isHush = ({ boss }: Game): boolean => boss.kind === 'choir' && boss.mode === 'fighting' && isQuiet(boss);

/** Loud in the fight, and faint in the ground above the chamber. */
function humLevel(g: Game): number {
  const { boss, rig } = g;
  if (boss.kind !== 'choir' || boss.mode === 'fallen' || isQuiet(boss)) return 0;
  if (boss.mode === 'fighting') return 0.022 * wholeBells(boss).length;
  return 0.03 * clamp(1 - (CEILING - rig.y) / HUM_ROWS, 0, 1);
}
/** So many rows above the chamber the hum starts. */
const HUM_ROWS = 60;
/** Seconds between two chimes, and at most twice that. */
const CHIME_EVERY = 0.5;

/** The Listener in the ground. It is louder when it is close and after each noise that it let pass, and silent while it listens. */
function rumbleLevel({ boss, rig }: Game): number {
  if (boss.kind !== 'listener' || boss.mode !== 'fighting' || !isRumbling(boss)) return 0;
  return 0.35 + 0.5 * nearness(Math.abs(boss.x - rig.x)) + 0.15 * boss.passed;
}

/** All sound is synthesized. Nothing plays until start() runs from a key press or click. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private music: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private drill: Loop | null = null;
  private jet: Loop | null = null;
  private rumble: Loop | null = null;
  /** The three notes of the Choir. It stops when they do. */
  private hum: GainNode | null = null;
  private nextNote = 0;
  private nextAlarm = 0;
  private lastClank = 0;
  private nextChime = 0;
  muted = false;

  start(): void {
    if (this.ctx) { void this.ctx.resume(); return; }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const samples = this.noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;

    this.music = ctx.createGain();
    this.music.gain.value = 0.32;
    const echo = ctx.createDelay(2);
    echo.delayTime.value = 0.62;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.42;
    this.music.connect(this.master);
    this.music.connect(echo);
    echo.connect(feedback).connect(echo);
    feedback.connect(this.master);

    this.drill = this.noiseLoop(this.master, 'bandpass', 380, 1.4, 62);
    this.jet = this.noiseLoop(this.master, 'lowpass', 620, 0.6);
    this.rumble = this.noiseLoop(this.master, 'lowpass', 130, 2, 41);
    this.hum = ctx.createGain();
    this.hum.gain.value = 0;
    this.hum.connect(this.master);
    for (const pitch of [110, 164.8, 220.9]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = pitch;
      osc.connect(this.hum);
      osc.start();
    }
    this.nextNote = ctx.currentTime + 0.4;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.5, this.ctx.currentTime, 0.03);
  }

  private noiseLoop(out: AudioNode, type: BiquadFilterType, frequency: number, q: number, hum?: number): Loop | null {
    const { ctx, noise } = this;
    if (!ctx || !noise) return null;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    source.connect(filter).connect(gain).connect(out);
    if (hum !== undefined) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = hum;
      const level = ctx.createGain();
      level.gain.value = 0.35;
      osc.connect(level).connect(gain);
      osc.start();
    }
    source.start();
    return { gain, filter };
  }

  tone(from: number, to: number, seconds: number, volume: number, type: OscillatorType = 'triangle', delay = 0): void {
    const { ctx, master } = this;
    if (!ctx || !master) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    osc.connect(gain).connect(master);
    osc.start(t);
    osc.stop(t + seconds + 0.05);
  }

  hiss(frequency: number, seconds: number, volume: number): void {
    const { ctx, master, noise } = this;
    if (!ctx || !master || !noise) return;
    const t = ctx.currentTime;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(60, t + seconds);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    source.connect(filter).connect(gain).connect(master);
    source.start(t, Math.random());
    source.stop(t + seconds + 0.05);
  }

  /** What each attack sounds like before it comes. A driver on the back of the Keeper can tell them apart with closed eyes. */
  private windup(attack: Windup): void {
    switch (attack) {
      // Two short growls for half of the back, and a long one for all of it.
      case 'half': [0, 0.24].forEach((delay) => this.tone(120, 420, 0.2, 0.26, 'sawtooth', delay)); return;
      // The legs creak as they bend.
      case 'leap': this.tone(330, 55, 0.7, 0.3, 'sawtooth'); return;
      case 'rubble':
        this.hiss(900, 0.9, 0.55);
        [0, 0.13, 0.22, 0.38, 0.5].forEach((delay, i) => this.tone(260 - i * 25, 90, 0.07, 0.22, 'square', delay));
        return;
      // The Vise often does two things at once, so each of its signs has a sound of another kind.
      case 'bite': this.tone(90, 150, 0.7, 0.3, 'sawtooth'); this.tone(240, 180, 0.12, 0.25, 'square', 0.05); return;
      case 'spit': this.tone(520, 520, 0.05, 0.12, 'square'); this.tone(660, 660, 0.05, 0.12, 'square', 0.1); return;
      case 'grind': this.hiss(260, 1.1, 0.6); this.tone(60, 46, 1.1, 0.35, 'sawtooth'); return;
      case 'heat': this.tone(300, 1_100, 0.8, 0.16, 'triangle'); this.hiss(4_200, 0.8, 0.14); return;
      // The two that count most sound nothing alike: a dry click for claws, and a heavy blow for the plate.
      case 'claws': [0, 0.07].forEach((delay) => this.tone(1_500, 1_900, 0.05, 0.16, 'triangle', delay)); return;
      case 'plate': this.tone(140, 70, 0.4, 0.5, 'square'); this.hiss(1_600, 0.2, 0.4); return;
      case 'rocks': this.tone(70, 200, 0.7, 0.3, 'triangle'); return;
      case 'bombs': [0, 0.2, 0.4, 0.6].forEach((delay) => this.tone(900, 900, 0.05, 0.12, 'square', delay)); return;
      case 'dash': this.tone(90, 340, 0.9, 0.22, 'sawtooth'); this.hiss(900, 0.9, 0.22); return;
      // On the ground of the rig, it growls twice.
      case 'rev': [0, 0.42].forEach((delay) => this.tone(48, 210, 0.4, 0.34, 'sawtooth', delay)); this.hiss(600, 0.9, 0.35); return;
      case 'whirl': [0, 0.22, 0.4, 0.55, 0.67].forEach((delay, i) => this.tone(240 + i * 70, 300 + i * 70, 0.1, 0.2, 'triangle', delay)); return;
      default: this.tone(90, WINDUP[attack], 0.6, 0.26, 'sawtooth');
    }
  }

  /** The clang of a crystal bell. */
  ring(pitch: number, seconds: number): void {
    [1, 2.4, 3.9].forEach((ratio, i) => this.tone(pitch * ratio, pitch * ratio * 0.99, seconds / (i + 1), 0.22 / (i + 1), 'sine'));
  }

  /** The ice of Bell Frost. It is soft, not at every tile, and in tune with the music, because the driver hears it for hours. */
  private chime(row: number): void {
    const now = this.ctx?.currentTime ?? 0;
    if (now < this.nextChime) return;
    this.nextChime = now + CHIME_EVERY + Math.random() * CHIME_EVERY;
    const { root, steps } = pick(MOODS, stratumIndexAt(row));
    const pitch = root * 2 * 2 ** (pick(steps, Math.floor(Math.random() * steps.length)) / 12);
    this.tone(pitch, pitch, 0.7, 0.05, 'sine');
    this.tone(pitch * 2.76, pitch * 2.76, 0.25, 0.02, 'sine');
  }

  click(): void { this.tone(520, 660, 0.06, 0.1); }
  sell(): void { [0, 4, 7, 12].forEach((s, i) => this.tone(440 * 2 ** (s / 12), 440 * 2 ** (s / 12), 0.22, 0.16, 'triangle', i * 0.07)); }
  buy(): void { this.tone(300, 600, 0.12, 0.18, 'square'); this.tone(600, 900, 0.16, 0.14, 'triangle', 0.1); }
  unlock(): void { [0, 4, 9, 16].forEach((s, i) => this.tone(587 * 2 ** (s / 12), 587 * 2 ** (s / 12), 0.34, 0.12, 'triangle', i * 0.09)); }

  onEvent(event: GameEvent, game: Game): void {
    const { rig, boss } = game;
    switch (event.kind) {
      case 'ore': {
        const base = 392 * 2 ** (event.index / 12);
        this.tone(base, base * 1.5, 0.12, 0.2);
        this.tone(base * 2, base * 2, 0.18, 0.12, 'sine', 0.07);
        return;
      }
      case 'echo': [0, 12, 19].forEach((s, i) => this.tone(520 * 2 ** (s / 12), 520 * 2 ** (s / 12), 0.6, 0.13, 'sine', i * 0.07)); return;
      case 'relic': [0, 7, 12, 19].forEach((s, i) => this.tone(330 * 2 ** (s / 12), 330 * 2 ** (s / 12), 0.5, 0.16, 'sine', i * 0.11)); return;
      case 'bayFull': this.tone(220, 160, 0.16, 0.16, 'square'); return;
      case 'dug':
        this.hiss(900, 0.1, 0.16);
        // In the fight, only the bells of the Choir ring.
        if (boss.kind === 'choir' && boss.mode !== 'fighting') this.chime(rig.y);
        return;
      case 'blocked':
      case 'digRefused': {
        const now = this.ctx?.currentTime ?? 0;
        if (now - this.lastClank < 0.22) return;
        this.lastClank = now;
        this.tone(900, 500, 0.06, 0.1, 'square');
        return;
      }
      case 'landed': if (event.speed > 4) this.hiss(300 + event.speed * 20, 0.16, clamp(event.speed * 0.035, 0, 0.45)); return;
      case 'slamReady': this.tone(140, 420, 0.12, 0.2, 'square'); return;
      case 'slam': this.hiss(event.smashed ? 1_100 : 600, 0.35, event.smashed ? 0.9 : 0.6); this.tone(110, 34, 0.35, 0.6, 'sine'); return;
      case 'bossSlammed': this.hiss(1_400, 0.2, 0.5); this.tone(150, 50, 0.3, 0.5, 'sine'); return;
      case 'songBroken': this.ring(440, 1.2); this.tone(900, 120, 0.4, 0.25, 'triangle'); return;
      case 'hurt': if (event.amount >= 0.5) this.tone(180, 70, 0.2, 0.3, 'sawtooth'); return;
      case 'magma': this.hiss(2200, 0.6, 0.4); return;
      case 'gas': this.hiss(1600, 0.9, 0.8); this.tone(120, 35, 0.6, 0.5, 'sine'); return;
      case 'explosion': {
        const near = nearness(Math.hypot(event.x - rig.x, event.y - rig.y));
        if (near === 0) return;
        this.hiss(1100, 0.8 + event.radius * 0.2, 0.9 * near);
        this.tone(100, 28, 0.7, 0.7 * near, 'sine');
        return;
      }
      case 'chargeSet': [0, 0.2, 0.4, 0.55].forEach((d) => this.tone(1200, 1200, 0.05, 0.12, 'square', d)); return;
      case 'traveled': this.tone(260, 1040, 0.35, 0.2, 'sine'); this.tone(390, 1560, 0.35, 0.12, 'triangle', 0.06); return;
      case 'itemUsed': this.tone(500, 1000, 0.2, 0.18); return;
      case 'cut': this.tone(120, 620, 0.3, 0.3, 'sawtooth'); this.hiss(1_800, 0.35, 0.5); return;
      case 'cutReady': this.tone(784, 1_175, 0.1, 0.1); return;
      case 'turned': this.tone(event.pull < 0 ? 160 : 480, event.pull < 0 ? 480 : 160, 0.4, 0.3, 'triangle'); this.hiss(500, 0.4, 0.3); return;
      case 'flipReady': this.tone(587, 880, 0.12, 0.1); return;
      case 'turnEnds': [0, 0.33, 0.66].forEach((d) => this.tone(988, 740, 0.12, 0.2, 'square', d)); return;
      case 'flipStopped':
      case 'cutStopped':
      case 'rockHeld':
      case 'hitWasted':
      case 'blastSeen':
      case 'itemRefused': this.tone(200, 170, 0.12, 0.14, 'square'); return;
      case 'tremor': this.hiss(180, 2.6, 0.9); return;
      case 'radio': [0, 0.09, 0.2].forEach((d, i) => this.tone(700 + i * 160, 700 + i * 160, 0.06, 0.09, 'square', d)); return;
      case 'job': (event.ready ? [0, 5, 9, 12] : [0, 7]).forEach((s, i) => this.tone(523 * 2 ** (s / 12), 523 * 2 ** (s / 12), 0.2, 0.15, 'triangle', i * 0.08)); return;
      case 'bossWindup': this.windup(event.attack); return;
      case 'keeperSlam': this.hiss(500, 0.7, 0.9); this.tone(70, 26, 0.6, 0.7, 'sine'); return;
      case 'rubble': this.hiss(700, 0.15, 0.3); return;
      case 'bellLanded': this.hiss(700, 0.5, 0.6); this.ring(220, 1.2); return;
      case 'bellBroke': this.hiss(3000, 0.9, 0.5); this.ring(330, 1.6); this.tone(500, 90, 0.8, 0.3, 'sawtooth'); return;
      case 'shock': this.hiss(420, 0.7, 0.9); this.tone(60, 240, 0.4, 0.5, 'sawtooth'); return;
      case 'stirred': this.tone(48 + 22 * event.times, 70 + 34 * event.times, 0.45, 0.3, 'sawtooth'); return;
      case 'burst': this.hiss(800, 0.6, 0.9); this.tone(60, 200, 0.35, 0.6, 'sawtooth'); return;
      case 'thrash': this.hiss(900, 0.35, 0.8); this.tone(150, 60, 0.25, 0.5, 'sawtooth'); return;
      case 'snap': this.tone(1_200, 300, 0.09, 0.3, 'square'); this.hiss(500, 0.3, 0.6); return;
      case 'caveIn': this.hiss(260, 0.9, 0.6); return;
      case 'swallowed': this.tone(90, 30, 0.6, 0.8, 'sine'); this.hiss(420, 0.5, 0.7); return;
      case 'pitch': [0, 7].forEach((s, i) => this.tone(1_046 * 2 ** (s / 12), 1_046 * 2 ** (s / 12), 0.7, 0.07, 'sine', i * 0.12)); return;
      case 'augment': playCue(this, event, game); return;
      case 'jawsShut': this.hiss(700, 0.6, 0.9); this.tone(80, 28, 0.6, 0.7, 'sine'); return;
      case 'toothSpat': this.tone(900, 240, 0.12, 0.16, 'triangle'); this.hiss(1_800, 0.12, 0.2); return;
      // A crack, and then two clear notes that go up. Nothing else in this fight rings.
      case 'toothCracked': this.hiss(4_800, 0.09, 0.5); [0, 0.1].forEach((delay, i) => this.tone(784 + i * 392, 784 + i * 392, 0.4, 0.24, 'sine', delay)); return;
      case 'toothBroke': this.hiss(3_200, 0.5, 0.6); this.tone(1_400, 200, 0.3, 0.3, 'square'); return;
      case 'jawBroke': this.hiss(1_200, 1.2, 0.9); this.tone(160, 24, 1.2, 0.6, 'sawtooth'); return;
      case 'understudyLanded': this.hiss(420, 0.4, 0.7); this.tone(90, 40, 0.35, 0.5, 'sine'); return;
      case 'knockedOver': this.hiss(1_400, 0.4, 0.7); this.tone(520, 90, 0.5, 0.4, 'square'); this.tone(784, 1_175, 0.2, 0.2, 'triangle', 0.1); return;
      case 'bombBurst': this.hiss(1_000, 0.7, 0.8); this.tone(110, 30, 0.5, 0.6, 'sine'); return;
      case 'bitten':
      case 'caught': // The damage has a sound.
      case 'firstBlast':
      case 'shocked': return;
      case 'bossHurt': this.tone(700 + Math.random() * 300, 300, 0.07, 0.1, 'square'); return;
      case 'bossFell': [0, 5, 9, 12, 17].forEach((s, i) => this.tone(196 * 2 ** (s / 12), 196 * 2 ** (s / 12), 1.4, 0.2, 'triangle', i * 0.2)); return;
      case 'wrecked': this.hiss(900, 1.6, 0.9); this.tone(220, 30, 1.4, 0.4, 'sawtooth'); return;
      case 'sold': // The button plays it.
      case 'lost': // Comes with a slam.
      case 'digStart': return;
      default: {
        const _exhaustive: never = event;
        return _exhaustive;
      }
    }
  }

  /** Called every frame. Pass null while no rig is running. */
  update(g: Game | null, lowFuel: boolean): void {
    const { ctx } = this;
    if (!ctx) return;
    const now = ctx.currentTime;
    const digging = g !== null && (g.rig.action.kind === 'digging' || drillsBoss(g) !== null);
    this.drill?.gain.gain.setTargetAtTime(digging ? 0.2 : 0, now, 0.03);
    this.jet?.gain.gain.setTargetAtTime(g?.rig.thrusting ? 0.17 : 0, now, 0.05);
    if (g) this.jet?.filter.frequency.setTargetAtTime(520 + g.upgrades.engine * 90, now, 0.1);

    this.rumble?.gain.gain.setTargetAtTime(g ? rumbleLevel(g) : 0, now, 0.06);
    this.hum?.gain.setTargetAtTime(g ? humLevel(g) : 0, now, 0.05);

    if (lowFuel && now > this.nextAlarm) {
      this.nextAlarm = now + 1.1;
      this.tone(620, 620, 0.09, 0.09, 'square');
      this.tone(470, 470, 0.12, 0.09, 'square', 0.13);
    }
    if (now > this.nextNote && !(g && isHush(g))) this.playPad(g);
  }

  private playPad(g: Game | null): void {
    const { ctx, music } = this;
    if (!ctx || !music) return;
    const now = ctx.currentTime;
    const mood = pick(MOODS, g ? stratumIndexAt(g.rig.y) : 0);
    const fighting = g?.boss.mode === 'fighting';
    const step = pick(mood.steps, Math.floor(Math.random() * mood.steps.length));
    const octave = Math.random() < 0.3 ? 2 : 1;
    const frequency = mood.root * octave * 2 ** (step / 12);
    const length = fighting ? 1.1 : 4.5;
    for (const [ratio, level] of [[1, 0.16], [0.5, 0.1], [2.005, 0.03]] as const) {
      const osc = ctx.createOscillator();
      osc.type = ratio === 1 ? 'triangle' : 'sine';
      osc.frequency.value = frequency * ratio;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(level, now + length * 0.3);
      gain.gain.linearRampToValueAtTime(0.0001, now + length);
      osc.connect(gain).connect(music);
      osc.start(now);
      osc.stop(now + length + 0.05);
    }
    this.nextNote = now + (fighting ? 0.42 : 1.6 + Math.random() * 2.4);
  }
}
