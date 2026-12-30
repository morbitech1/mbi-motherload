import { WORLD } from '../config';
import { CEILING, FLOOR } from '../sim/arena';
import type { Game } from '../sim/state';
import { dashStart, guardOf, isLying, standsAt, UNDERSTUDY, type Bomb, type Rock, type Understudy } from '../sim/understudy';
import { clamp, hash2 } from '../util';
import { disc, poly, type Ctx } from './canvas';
import { drawRig, type RigPose } from './rigArt';

const INK = '#14131c';
const DANGER = '#ef4a4a';
const HOT = '#fff3d6';
const SOFT = '#4fd1b5';
const STONE = '#8f9097';
const STONE_DARK = '#54555c';

/** It is the rig, this much larger. Its wheels are on its lower edge then. */
const SCALE = UNDERSTUDY.halfHeight / 0.36;

/** Arrowheads along a line, from its start. `dir` turns them. */
function chevrons(ctx: Ctx, count: number, every: number, size: number, color: string, time: number): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const slide = ((time * 2.6) % 1) * every;
  for (let i = 0; i < count; i++) {
    const at = i * every + slide;
    for (const [width, style] of [[0.24, INK], [0.12, color]] as const) {
      ctx.beginPath();
      ctx.moveTo(at - size * 0.5, -size);
      ctx.lineTo(at + size * 0.5, 0);
      ctx.lineTo(at - size * 0.5, size);
      ctx.lineWidth = width;
      ctx.strokeStyle = style;
      ctx.stroke();
    }
  }
}

/** The weight that it lets down: one flat, glowing bar over its whole width. Below the middle of the body, at `edge`. */
function drawPlate(ctx: Ctx, edge: number, time: number): void {
  const half = UNDERSTUDY.halfWidth + 0.25;
  const glow = ctx.createLinearGradient(0, edge, 0, edge + 1.5);
  glow.addColorStop(0, `rgba(239,74,74,${0.6 + 0.2 * Math.sin(time * 22)})`);
  glow.addColorStop(1, 'rgba(239,74,74,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-half, edge, half * 2, 1.5);
  poly(ctx, [[-half, edge - 0.12], [half, edge - 0.12], [half - 0.12, edge + 0.32], [-half + 0.12, edge + 0.32]]);
  ctx.fillStyle = HOT;
  ctx.fill();
  ctx.lineWidth = 0.13;
  ctx.strokeStyle = DANGER;
  ctx.stroke();
}

/** Open claws, dark and spread, with nothing between them but its soft middle. */
function drawClaws(ctx: Ctx, edge: number, time: number, isLimp: boolean): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const open = isLimp ? 0.45 : 1 + 0.06 * Math.sin(time * 9);
  for (const side of [-1, 1] as const) {
    for (const [from, out, down] of [[0.95, 0.95, 0.35], [0.7, 0.62, 0.85], [0.45, 0.2, 1.05]] as const) {
      const [x, tipX] = [side * from, side * (from + out * open)];
      for (const [width, style] of [[0.3, INK], [0.15, STONE_DARK]] as const) {
        ctx.beginPath();
        ctx.moveTo(x, edge - 0.05);
        ctx.quadraticCurveTo(x + side * out * 1.1 * open, edge + down * 0.35, tipX, edge + down);
        ctx.lineWidth = width;
        ctx.strokeStyle = style;
        ctx.stroke();
      }
    }
  }
  const pulse = 0.5 + 0.5 * Math.sin(time * 12);
  for (const [r, style] of [[0.36, INK], [0.27, SOFT], [0.13 + 0.05 * pulse, HOT]] as const) {
    poly(ctx, [[-r, edge], [0, edge - r], [r, edge], [0, edge + r]]);
    ctx.fillStyle = style;
    ctx.fill();
  }
}

/** The hinge of the Vise on its side. It turns the whole rig over. */
function drawHinge(ctx: Ctx, time: number, isFast: boolean): void {
  ctx.save();
  ctx.rotate(isFast ? time * 16 : 0.4);
  disc(ctx, 0, 0, 0.62);
  ctx.lineWidth = 0.12;
  ctx.strokeStyle = INK;
  ctx.fillStyle = '#d9a441';
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = INK;
  for (const turn of [0, Math.PI / 2]) { ctx.save(); ctx.rotate(turn); ctx.fillRect(-0.44, -0.09, 0.88, 0.18); ctx.restore(); }
  ctx.restore();
}

function exhaust(ctx: Ctx, time: number): void {
  for (const [scale, color] of [[1, '#ff7a3a'], [0.6, '#ffd27a']] as const) {
    const long = (1.1 + 0.35 * Math.sin(time * 43)) * scale;
    poly(ctx, [[-1.15, 0.1 * scale + 0.35], [-1.15 - long, 0.45], [-1.15, 0.9 - 0.1 * scale]]);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** The bar under its feet or on its roof, and the claws. Its feet are down here. */
function drawGuard(ctx: Ctx, u: Understudy, time: number): void {
  const guard = guardOf(u);
  if (!guard) return;
  const isOnRoof = u.act.kind === 'rev' || u.act.kind === 'charge' || u.act.kind === 'spent';
  ctx.save();
  if (isOnRoof) ctx.scale(1, -1);
  if (guard === 'plate') drawPlate(ctx, UNDERSTUDY.halfHeight, time);
  else drawClaws(ctx, UNDERSTUDY.halfHeight, time, u.act.kind === 'cross' && u.act.outdone);
  ctx.restore();
}

/** Where its feet point. They turn to the rig as soon as they show something, also while it still holds on to its side. */
export function feetOf(u: Understudy): 1 | -1 {
  const { act, way } = u;
  const isEarly = act.kind === 'cross' && !act.falls && act.age >= act.shows;
  return isEarly || isLying(u) ? (way > 0 ? -1 : 1) : way;
}

/** The Understudy in the middle of its own box. */
export function drawUnderstudy(ctx: Ctx, g: Game, u: Understudy, time: number): void {
  if (u.mode === 'fallen') return;
  const { act } = u;
  const lies = isLying(u);
  const rattles = act.kind === 'down' && act.left < UNDERSTUDY.rattleSeconds;
  /** It lifts itself off its side before it stamps, and presses against it before it shoots off. */
  const hop = act.kind === 'sign' && act.trick === 'rocks' ? Math.sin(clamp(1 - act.left / UNDERSTUDY.signSeconds.rocks, 0, 1) * Math.PI) * 1.1 : 0;
  const shakes = act.kind === 'rev' || act.kind === 'whirl' || rattles || (act.kind === 'sign' && act.trick === 'dash');
  const y = lies ? standsAt(u.way) + u.way * (UNDERSTUDY.halfHeight - UNDERSTUDY.lyingHeight * 0.5 - 0.1) : u.y - u.way * hop;
  ctx.save();
  ctx.translate(u.x + (shakes ? Math.sin(time * 70) * 0.05 : 0), y);
  ctx.scale(1, feetOf(u));
  if (act.kind === 'dash' || act.kind === 'charge' || act.kind === 'rev' || (act.kind === 'sign' && act.trick === 'dash')) {
    ctx.save();
    ctx.scale(u.facing, 1);
    exhaust(ctx, time);
    ctx.restore();
  }
  const pose: RigPose = {
    facing: u.facing, dig: null, thrusting: act.kind === 'cross' || act.kind === 'leap', driving: Math.abs(u.vx) > 0.5 || lies, time, tilt: 0,
    drillTier: g.upgrades.drill, hullTier: g.upgrades.hull, engineTier: g.upgrades.engine, tooth: 0.4, charging: false,
    finish: 'copy', dents: 1 - g.rig.hull / Math.max(1, g.rig.hull, 170),
  };
  ctx.save();
  ctx.scale(SCALE, SCALE);
  drawRig(ctx, pose);
  ctx.restore();
  if (u.hurtFlash > 0) {
    ctx.globalAlpha = 0.45;
    disc(ctx, 0, 0, 1.1);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.save();
  ctx.translate(-0.62 * u.facing, 0.15);
  drawHinge(ctx, time, act.kind === 'whirl' || act.kind === 'leap');
  ctx.restore();
  if (act.kind === 'sign' && act.trick === 'bombs') drawHeld(ctx, time);
  // After the last throw, its hands are empty.
  if (act.kind === 'bombs' && act.count > 0) drawHeld(ctx, time);
  drawGuard(ctx, u, time);
  ctx.restore();
}

/** The next charge, held out over its roof. That is toward the rig. */
function drawHeld(ctx: Ctx, time: number): void {
  ctx.lineWidth = 0.18;
  ctx.strokeStyle = INK;
  ctx.beginPath();
  ctx.moveTo(-0.5, -0.8);
  ctx.lineTo(-0.35, -1.35);
  ctx.moveTo(0.5, -0.8);
  ctx.lineTo(0.35, -1.35);
  ctx.stroke();
  ctx.save();
  ctx.translate(0, -1.5);
  drawBomb(ctx, time, 1);
  ctx.restore();
}

/** One of its charges: like those of the driver, but square and with a cross on it. */
function drawBomb(ctx: Ctx, time: number, blinks: number): void {
  const isOn = Math.sin(time * 14 * blinks) > 0;
  ctx.fillStyle = INK;
  ctx.fillRect(-0.42, -0.34, 0.84, 0.68);
  ctx.fillStyle = isOn ? DANGER : STONE;
  ctx.fillRect(-0.32, -0.24, 0.64, 0.48);
  ctx.strokeStyle = isOn ? HOT : INK;
  ctx.lineWidth = 0.09;
  ctx.beginPath();
  ctx.moveTo(-0.16, -0.12);
  ctx.lineTo(0.16, 0.12);
  ctx.moveTo(0.16, -0.12);
  ctx.lineTo(-0.16, 0.12);
  ctx.stroke();
}

/** Where a blast reaches, as a frame that fills up while the fuse burns. */
function drawBlastZone(ctx: Ctx, bomb: Bomb): void {
  if (bomb.on === null) return;
  const reach = UNDERSTUDY.bombReach;
  const share = 1 - clamp(bomb.fuse / UNDERSTUDY.bombLies, 0, 1);
  const ground = bomb.on > 0 ? FLOOR : CEILING;
  const far = reach + 0.36;
  const top = bomb.on > 0 ? ground - far : ground;
  ctx.fillStyle = 'rgba(239,74,74,0.16)';
  ctx.fillRect(bomb.x - reach, top, reach * 2, far);
  ctx.fillStyle = 'rgba(239,74,74,0.3)';
  ctx.fillRect(bomb.x - reach * share, top, reach * share * 2, far);
  ctx.strokeStyle = DANGER;
  ctx.lineWidth = 0.09;
  ctx.setLineDash([0.35, 0.2]);
  ctx.strokeRect(bomb.x - reach, top, reach * 2, far);
  ctx.setLineDash([]);
}

function drawRock(ctx: Ctx, { x, y, dust, isTorn }: Rock, pull: 1 | -1, time: number): void {
  const ground = pull > 0 ? FLOOR : CEILING;
  if (dust > 0) {
    ctx.fillStyle = 'rgba(225,226,234,0.75)';
    for (let i = 0; i < 6; i++) {
      const fall = (time * 1.7 + hash2(i, Math.floor(x * 9))) % 1;
      disc(ctx, x + (hash2(i, 3) - 0.5) * 0.6, y + pull * fall * 2.4, 0.09 * (1 - fall * 0.5));
      ctx.fill();
    }
  }
  // A mark where it lands, so that the free places show under the rig too.
  poly(ctx, [[x - 0.42, ground], [x + 0.42, ground], [x, ground - pull * 0.42]]);
  ctx.fillStyle = 'rgba(239,74,74,0.8)';
  ctx.fill();
  if (isTorn) {
    // It falls much faster than the others.
    ctx.strokeStyle = 'rgba(225,226,234,0.55)';
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    for (const off of [-0.24, 0, 0.24]) {
      ctx.moveTo(x + off, y - pull * 0.55);
      ctx.lineTo(x + off, y - pull * (off === 0 ? 1.9 : 1.3));
    }
    ctx.stroke();
  }
  const r = UNDERSTUDY.rockRadius;
  const turn = Math.floor(x * 7);
  ctx.save();
  ctx.translate(x + (dust > 0 ? Math.sin(time * 60 + x) * 0.04 : 0), y);
  poly(ctx, Array.from({ length: 7 }, (_, i): [number, number] => {
    const a = (i / 7) * Math.PI * 2 + turn;
    const d = r * (0.78 + hash2(i, turn) * 0.3);
    return [Math.cos(a) * d, Math.sin(a) * d];
  }));
  ctx.fillStyle = STONE;
  ctx.fill();
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.restore();
}

/** Where it will come down, as a frame over the ground of the rig, with arrowheads that point there. */
function drawLandingMark(ctx: Ctx, u: Understudy, pull: 1 | -1, time: number): void {
  const ground = pull > 0 ? FLOOR : CEILING;
  const half = UNDERSTUDY.halfWidth + 0.2;
  ctx.strokeStyle = DANGER;
  ctx.lineWidth = 0.12;
  ctx.setLineDash([0.4, 0.25]);
  ctx.strokeRect(u.x - half, pull > 0 ? ground - 2 : ground, half * 2, 2);
  ctx.setLineDash([]);
  ctx.save();
  ctx.translate(u.x, u.y + pull * 1.6);
  ctx.rotate((pull * Math.PI) / 2);
  chevrons(ctx, 5, 1.7, 0.5, DANGER, time);
  ctx.restore();
}

/** Glass on both sides, also across the shaft. */
function drawGlass(ctx: Ctx, time: number): void {
  for (const y of [CEILING, FLOOR]) {
    ctx.strokeStyle = 'rgba(235,240,255,0.75)';
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(WORLD.width, y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    for (let i = 0; i < 5; i++) {
      const x = ((i * 9 + time * 1.2) % (WORLD.width + 4)) - 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 1.4, y);
      ctx.stroke();
    }
  }
}

/** Everything of the fight. It goes over the darkness, because the Understudy has a lamp of its own, and nobody could tell what comes without it. */
export function drawUnderstudyFight(ctx: Ctx, g: Game, u: Understudy, time: number): void {
  if (u.mode !== 'fighting') { drawUnderstudy(ctx, g, u, time); return; }
  const { pull } = g.flip;
  const { act } = u;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, CEILING - 0.1, WORLD.width, FLOOR - CEILING + 0.2);
  ctx.clip();
  drawGlass(ctx, time);
  for (const bomb of u.bombs) drawBlastZone(ctx, bomb);
  if (act.kind === 'whirl' && u.way !== pull) drawLandingMark(ctx, u, pull, time);
  if ((act.kind === 'sign' && act.trick === 'dash') || act.kind === 'rev') {
    ctx.save();
    ctx.translate(u.x + act.dir * 2, u.y);
    ctx.scale(act.dir, 1);
    chevrons(ctx, 6, 1.7, 0.55, DANGER, time);
    ctx.restore();
  }
  if (act.kind === 'sign' && act.trick === 'dash') {
    // The same on the ground of the rig, because its driver looks there. They cover where rocks will fall, up to the wall.
    const from = dashStart(g, u, act);
    const room = act.dir > 0 ? WORLD.width - from : from;
    ctx.save();
    ctx.globalAlpha = 0.6;
    ctx.translate(from, (pull > 0 ? FLOOR : CEILING) - pull * 0.6);
    ctx.scale(act.dir, 1);
    chevrons(ctx, Math.min(9, Math.floor(room / 1.7)), 1.7, 0.4, DANGER, time);
    ctx.restore();
  }
  drawUnderstudy(ctx, g, u, time);
  for (const rock of u.rocks) drawRock(ctx, rock, pull, time);
  for (const bomb of u.bombs) {
    ctx.save();
    ctx.translate(bomb.x, bomb.y);
    drawBomb(ctx, time, bomb.on === null ? 1 : 2);
    ctx.restore();
  }
  ctx.restore();
}
