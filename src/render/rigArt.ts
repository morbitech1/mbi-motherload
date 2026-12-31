import type { DigDirection } from '../sim/state';
import { disc, poly, type Ctx } from './canvas';

export interface RigPose {
  readonly facing: -1 | 1;
  readonly dig: DigDirection | null;
  readonly thrusting: boolean;
  readonly driving: boolean;
  readonly time: number;
  readonly drillTier: number;
  readonly hullTier: number;
  readonly engineTier: number;
  readonly tilt: number;
  /** The tooth of the Listener on the front, and how ready it is, from 0 to 1. Null before the driver has it. */
  readonly tooth: number | null;
  /** Whether it shoots the rig forward now. */
  readonly charging: boolean;
  /** `stone` is what the Understudy leaves behind for the hull of the driver. A `copy` is the Understudy itself, with nobody in it. */
  readonly finish: 'paint' | 'stone' | 'copy';
  /** How battered a copy is, from 0 to 1. */
  readonly dents?: number;
}

const SHELL = ['#3fae9f', '#4a9fd0', '#7f86dd', '#d98f4a', '#c95f79', '#e9dff5'] as const;
const SHELL_DARK = ['#1f6b64', '#25638a', '#474c9c', '#8f5423', '#7c2f47', '#9a86b8'] as const;
const BIT = ['#a59a8c', '#c4c9d4', '#7f8794', '#e0b45c', '#6fe0d2', '#ff6f9c'] as const;
/** Stone keeps the color of the hull only in a stripe, so a driver still sees which one it is. */
const STONE = { shell: '#a3a4ab', dark: '#6b6c74', speck: '#d9dae1' } as const;
const INK = '#1d1626';
const CREAM = '#f2e6cf';

/** A drill cone pointing along +x, with its base at the origin. */
function drillCone(ctx: Ctx, length: number, tier: number, spin: number): void {
  const h = 0.2;
  poly(ctx, [[0, -h], [length, 0], [0, h]]);
  ctx.fillStyle = BIT[tier] ?? BIT[0];
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(29,22,38,0.65)';
  ctx.lineWidth = 0.035;
  for (let i = -1; i < 5; i++) {
    const x = (i + (spin % 1)) * 0.11;
    ctx.beginPath();
    ctx.moveTo(x, -h);
    ctx.lineTo(x + 0.09, h);
    ctx.stroke();
  }
  ctx.restore();
  poly(ctx, [[0, -h], [length, 0], [0, h]]);
  ctx.lineWidth = 0.035;
  ctx.strokeStyle = INK;
  ctx.stroke();
}

function flame(ctx: Ctx, x: number, y: number, size: number, time: number): void {
  const flicker = 0.75 + 0.25 * Math.sin(time * 47 + x * 9);
  for (const [scale, color] of [[1, '#ff7a3a'], [0.62, '#ffd27a']] as const) {
    ctx.beginPath();
    ctx.moveTo(x - 0.08 * scale, y);
    ctx.quadraticCurveTo(x, y + size * scale * flicker * 1.6, x + 0.08 * scale, y);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** A curved tooth in front of the lower half of the drill. It is dull after a charge, and white with a glint once it is ready again. */
function drawTooth(ctx: Ctx, ready: number, charging: boolean, time: number): void {
  const length = charging ? 0.46 : 0.28 + 0.04 * ready;
  ctx.save();
  ctx.translate(0.23, 0.17);
  ctx.beginPath();
  ctx.moveTo(-0.02, -0.055);
  ctx.quadraticCurveTo(length * 0.7, -0.07, length, -0.1);
  ctx.quadraticCurveTo(length * 0.75, 0.05, -0.02, 0.06);
  ctx.closePath();
  ctx.fillStyle = ready >= 1 || charging ? '#fffaf0' : '#8d8089';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.03;
  ctx.stroke();
  if (ready >= 1 && !charging) {
    const glint = 0.5 + 0.5 * Math.sin(time * 4);
    disc(ctx, length * 0.62, -0.035, 0.018 + 0.016 * glint);
    ctx.fillStyle = '#4fd1b5';
    ctx.fill();
  }
  ctx.restore();
}

/** The air that the rig cuts through on its way forward. */
function drawRush(ctx: Ctx, time: number): void {
  ctx.lineCap = 'round';
  ctx.lineWidth = 0.05;
  ctx.strokeStyle = '#fff3d6';
  for (const [y, length] of [[-0.3, 0.7], [-0.08, 1.1], [0.14, 1.3], [0.32, 0.6]] as const) {
    const x = -0.4 - (((time * 7 + y * 5) % 1) + 1) % 1 * 0.3;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x - length, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** Specks in the stone, and the dents that it has copied. */
function drawGrain(ctx: Ctx, dents: number): void {
  ctx.fillStyle = STONE.speck;
  for (const [x, y, r] of [[-0.3, -0.05, 0.016], [-0.2, -0.17, 0.022], [-0.02, -0.26, 0.016], [0.02, 0.0, 0.02], [0.27, -0.02, 0.016], [-0.12, 0.13, 0.02], [0.18, 0.14, 0.016], [-0.31, 0.13, 0.014]] as const) {
    disc(ctx, x, y, r);
    ctx.fill();
  }
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.022;
  for (const [i, [x, y, long]] of ([[-0.28, 0, 0.12], [-0.06, -0.2, 0.1], [0.2, 0.12, 0.09], [-0.2, 0.14, 0.1], [0.05, 0.06, 0.12]] as const).entries()) {
    if (dents * 5 <= i) return;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + long * 0.4, y + long * 0.5);
    ctx.lineTo(x + long * 0.6, y + long * 0.1);
    ctx.lineTo(x + long, y + long * 0.6);
    ctx.stroke();
  }
}

/** Draws the rig around the origin. One unit is one tile. */
export function drawRig(ctx: Ctx, pose: RigPose): void {
  const { facing, dig, time } = pose;
  const isStone = pose.finish !== 'paint';
  const isCopy = pose.finish === 'copy';
  const paint = SHELL[pose.hullTier] ?? SHELL[0];
  const shell = isStone ? STONE.shell : paint;
  const shellDark = isStone ? STONE.dark : SHELL_DARK[pose.hullTier] ?? SHELL_DARK[0];
  const spin = dig ? time * 9 : pose.driving ? time * 1.5 : 0;
  ctx.save();
  if (dig) ctx.translate(Math.sin(time * 90) * 0.012, Math.cos(time * 77) * 0.012);
  ctx.rotate(pose.tilt);
  ctx.scale(facing, 1);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // A charge straight down turns the tooth and the air with it.
  const alongCharge = (draw: () => void): void => {
    ctx.save();
    if (pose.charging && dig === 'down') ctx.rotate(Math.PI / 2);
    draw();
    ctx.restore();
  };
  if (pose.charging) alongCharge(() => { drawRush(ctx, time); });

  // Drill. It swings down for a vertical dig.
  ctx.save();
  if (dig === 'down') {
    ctx.translate(0, 0.22);
    ctx.rotate(Math.PI / 2);
    drillCone(ctx, 0.36, pose.drillTier, spin);
  } else {
    ctx.translate(0.27, 0.06);
    drillCone(ctx, dig ? 0.36 : 0.26, pose.drillTier, spin);
  }
  ctx.restore();

  // Thruster pods under the shell.
  if (pose.thrusting) {
    flame(ctx, -0.26, 0.26, 0.2 + pose.engineTier * 0.03, time);
    flame(ctx, 0.2, 0.26, 0.2 + pose.engineTier * 0.03, time + 1);
  }
  ctx.fillStyle = '#4a4356';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.035;
  for (const x of [-0.26, 0.2]) {
    poly(ctx, [[x - 0.07, 0.14], [x + 0.07, 0.14], [x + 0.095, 0.27], [x - 0.095, 0.27]]);
    ctx.fill();
    ctx.stroke();
  }

  // Three wheels.
  for (const x of [-0.27, -0.03, 0.21]) {
    disc(ctx, x, 0.27, 0.09);
    ctx.fillStyle = '#2c2436';
    ctx.fill();
    ctx.stroke();
    const a = spin * 5 + x;
    ctx.beginPath();
    ctx.moveTo(x - Math.cos(a) * 0.05, 0.27 - Math.sin(a) * 0.05);
    ctx.lineTo(x + Math.cos(a) * 0.05, 0.27 + Math.sin(a) * 0.05);
    ctx.strokeStyle = CREAM;
    ctx.lineWidth = 0.025;
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 0.035;
  }

  // Beetle shell.
  const body = (): void => {
    ctx.beginPath();
    ctx.moveTo(-0.37, 0.18);
    ctx.bezierCurveTo(-0.43, -0.16, -0.22, -0.34, 0.02, -0.34);
    ctx.bezierCurveTo(0.24, -0.34, 0.37, -0.14, 0.34, 0.18);
    ctx.closePath();
  };
  body();
  ctx.fillStyle = shell;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = shellDark;
  ctx.fillRect(-0.5, 0.08, 1, 0.2);
  if (isStone) drawGrain(ctx, pose.dents ?? 0);
  ctx.fillStyle = isCopy ? STONE.speck : isStone ? paint : CREAM;
  ctx.fillRect(-0.5, 0.045, 1, isStone ? 0.06 : 0.045);
  ctx.beginPath();
  ctx.ellipse(-0.12, -0.27, 0.16, 0.05, -0.35, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-0.08, -0.36);
  ctx.quadraticCurveTo(-0.17, -0.1, -0.1, 0.2);
  ctx.strokeStyle = shellDark;
  ctx.lineWidth = 0.03;
  ctx.stroke();
  ctx.restore();
  body();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.04;
  ctx.stroke();

  const { tooth } = pose;
  if (tooth !== null) alongCharge(() => { drawTooth(ctx, tooth, pose.charging, time); });

  // Cabin porthole and driver.
  disc(ctx, 0.13, -0.09, 0.125);
  ctx.fillStyle = isCopy ? '#26272e' : '#ffe3a1';
  ctx.fill();
  ctx.save();
  ctx.clip();
  if (isCopy) {
    // The empty seat, in a cold light.
    ctx.fillStyle = '#e8edff';
    ctx.fillRect(0.07, -0.03, 0.13, 0.03);
    ctx.fillRect(0.07, -0.13, 0.03, 0.12);
  } else {
    disc(ctx, 0.12, 0, 0.075);
    ctx.fillStyle = '#5b4168';
    ctx.fill();
    disc(ctx, 0.13, -0.08, 0.05);
    ctx.fillStyle = '#a86f52';
    ctx.fill();
    ctx.fillStyle = '#ef6a5b';
    ctx.fillRect(0.075, -0.135, 0.11, 0.035);
  }
  ctx.restore();
  disc(ctx, 0.13, -0.09, 0.125);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.045;
  ctx.stroke();

  // Lantern on a bent stalk.
  ctx.beginPath();
  ctx.moveTo(-0.16, -0.3);
  ctx.quadraticCurveTo(-0.2, -0.46, -0.08, -0.47);
  ctx.lineWidth = 0.03;
  ctx.stroke();
  disc(ctx, -0.06, -0.455, 0.045);
  ctx.fillStyle = '#ffe9a8';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * What is left of a turn, as a ring around the rig that gets shorter. In the last second it is thick and red, and
 * arrows show where the rig falls next. The place of the rig is its middle.
 */
export function drawTurnClock(ctx: Ctx, { x, y }: { readonly x: number; readonly y: number }, share: number, isEnding: boolean, time: number): void {
  const blink = isEnding && Math.sin(time * 19) < 0;
  const color = isEnding ? '#ff6a5b' : '#f2b14a';
  ctx.save();
  ctx.translate(x, y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [width, style] of [[isEnding ? 0.16 : 0.1, INK], [isEnding ? 0.1 : 0.05, blink ? CREAM : color]] as const) {
    ctx.beginPath();
    ctx.arc(0, 0, 0.74, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, share));
    ctx.lineWidth = width;
    ctx.strokeStyle = style;
    ctx.stroke();
  }
  for (let i = 0; isEnding && i < 3; i++) {
    const top = 0.98 + i * 0.26 + (time * 2.4 % 1) * 0.12;
    for (const [width, style] of [[0.17, INK], [0.09, blink ? CREAM : color]] as const) {
      ctx.beginPath();
      ctx.moveTo(-0.22, top);
      ctx.lineTo(0, top + 0.17);
      ctx.lineTo(0.22, top);
      ctx.lineWidth = width;
      ctx.strokeStyle = style;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawSlamArrow(ctx: Ctx, y: number, glow: string): void {
  for (const [width, color] of [[0.15, INK], [0.08, glow]] as const) {
    ctx.beginPath();
    ctx.moveTo(-0.2, y - 0.1);
    ctx.lineTo(0, y + 0.06);
    ctx.lineTo(0.2, y - 0.1);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
}

/** The first arrow of a slam, for a driver who has to push once more. It blinks, and the ballast is still in. */
export function drawFaintArrow(ctx: Ctx, time: number): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = time * 6 % 1 < 0.6 ? 0.75 : 0.25;
  drawSlamArrow(ctx, 0.62, '#ffc14d');
  ctx.restore();
}

/** More arrows than this would leave the light of the lamp. */
const MOST_ARROWS = 12;

/**
 * The ballast that hangs out under the rig while it slams. Each arrow stands for a row that will break, and all of it
 * is white once the fall is long enough to smash a shelf.
 */
export function drawBallast(ctx: Ctx, rows: number, smashes: boolean, time: number): void {
  const glow = smashes ? '#ffffff' : '#ffc14d';
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // The air that it cuts through.
  ctx.strokeStyle = glow;
  ctx.lineWidth = 0.05;
  for (const [x, length] of [[-0.46, 0.7], [0.46, 0.7], [-0.6, 0.4], [0.6, 0.4]] as const) {
    const y = 0.3 - ((time * 6 + x * 3) % 1 + 1) % 1 * 0.3;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y - length);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  poly(ctx, [[-0.42, 0.34], [0.42, 0.34], [0.3, 0.52], [-0.3, 0.52]]);
  ctx.fillStyle = smashes ? '#fff3d6' : '#6b6178';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.04;
  ctx.stroke();
  for (let i = 0; i < Math.min(rows, MOST_ARROWS); i++) drawSlamArrow(ctx, 0.72 + i * 0.24 + Math.sin(time * 14) * 0.03, glow);
  ctx.restore();
}
