import { CEILING, FLOOR } from '../sim/arena';
import { isRumbling, LISTENER, spotSides, type Listener, type Spot } from '../sim/listener';
import type { Game, Rig } from '../sim/state';
import { isSolid, type World } from '../sim/world';
import { clamp, hash2 } from '../util';
import { poly, type Ctx } from './canvas';

const INK = '#1a0f20';
const HIDE = '#c9bfae';
const HIDE_LIGHT = '#efe6d2';
const HIDE_DARK = '#8d8276';
const THROAT = '#ff7a4a';
const THROAT_LIGHT = '#ffd98a';
const TOOTH = '#fffaf0';

/** Half the width of its neck, a bit less than the hole that it makes. */
const NECK = 1.42;

/** How far it is out of the ground, how wide its jaws are open, and how much it trembles, each from 0 to 1. */
interface Pose { readonly spot: Spot; readonly out: number; readonly open: number; readonly tremble: number }

function poseOf({ act, mode }: Listener): Pose | null {
  if (mode === 'fallen') return 'spot' in act ? { spot: act.spot, out: 0.5, open: 0.7, tremble: 0 } : null;
  switch (act.kind) {
    case 'burst': return { spot: act.spot, out: 1, open: act.stuck ? 0.75 : 0.25, tremble: 0 };
    case 'gape': {
      const closing = clamp(1 - act.left / LISTENER.closeSeconds, 0, 1);
      return { spot: act.spot, out: 0, open: 1 - closing * 0.25, tremble: closing > 0 ? 1 : 0 };
    }
    case 'sink': return { spot: act.spot, out: (act.left / LISTENER.sinkSeconds - 1) * 1.6, open: 0, tremble: 0 };
    case 'wake':
    case 'roam':
    case 'listen':
    case 'come':
    case 'rise': return null;
    default: {
      const _exhaustive: never = act;
      return _exhaustive;
    }
  }
}

/** One of its two jaws, with a row of teeth on the inside. `side` is -1 for the left one. */
function drawJaw(ctx: Ctx, side: number, open: number, flash: boolean): void {
  ctx.save();
  ctx.scale(side, 1);
  ctx.translate(NECK - 0.12, 0.35);
  ctx.rotate((1 - open) * -0.95);
  poly(ctx, [[-0.22, 0.3], [-0.12, -0.7], [-0.42, -1.5], [0.12, -1.25], [0.42, -0.5], [0.38, 0.35]]);
  ctx.fillStyle = flash ? '#ffffff' : HIDE;
  ctx.fill();
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = INK;
  ctx.stroke();
  poly(ctx, [[0.02, -1.05], [0.28, -0.45], [0.24, 0.2], [0.1, 0.2], [0.08, -0.5]]);
  ctx.fillStyle = HIDE_LIGHT;
  ctx.fill();
  ctx.lineWidth = 0.05;
  for (const [y, size] of [[-1.2, 0.36], [-0.8, 0.3], [-0.42, 0.26]] as const) {
    const x = y < -1 ? -0.3 : -0.16;
    poly(ctx, [[x + 0.06, y - 0.12], [x - size, y - 0.02], [x + 0.06, y + 0.14]]);
    ctx.fillStyle = TOOTH;
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/** Its neck in the ground, with a throat that glows. */
function drawNeck(ctx: Ctx, top: number, bottom: number, open: number, time: number, flash: boolean): void {
  ctx.beginPath();
  ctx.rect(-NECK, top, NECK * 2, bottom - top);
  ctx.fillStyle = flash ? '#ffffff' : HIDE;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = HIDE_LIGHT;
  ctx.fillRect(-NECK, top, 0.35, bottom - top);
  ctx.fillStyle = HIDE_DARK;
  ctx.fillRect(NECK - 0.4, top, 0.4, bottom - top);
  ctx.strokeStyle = HIDE_DARK;
  ctx.lineWidth = 0.09;
  for (let y = top + 0.5; y < bottom; y += 0.55) {
    ctx.beginPath();
    ctx.moveTo(-NECK, y);
    ctx.quadraticCurveTo(0, y + 0.3, NECK, y);
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = INK;
  ctx.strokeRect(-NECK, top, NECK * 2, bottom - top);
  if (open <= 0) return;
  const pulse = 0.5 + 0.5 * Math.sin(time * 7);
  const wide = (NECK - 0.22) * open;
  for (const [share, color] of [[1, '#7a1f2c'], [0.82, THROAT], [0.5, THROAT_LIGHT]] as const) {
    ctx.beginPath();
    ctx.ellipse(0, top + 0.1, wide * share, (0.42 + 0.05 * pulse) * share, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** The part of it that is out of the ground. */
export function drawListener(ctx: Ctx, l: Listener, time: number): void {
  const pose = poseOf(l);
  if (!pose) return;
  const { spot, out, open, tremble } = pose;
  const { left, right } = spotSides(spot);
  const flash = l.hurtFlash > 0;
  // From level with the floor up to the top of the hole that it made.
  const y = spot.floor - out * (out > 0 ? spot.floor - spot.top - 1 : 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left - 0.5, CEILING, right - left + 1, FLOOR + 1 - CEILING);
  ctx.clip();
  ctx.translate((left + right) / 2 + tremble * Math.sin(time * 70) * 0.07, y);
  drawNeck(ctx, 0, FLOOR + 1 - y, open, time, flash);
  for (const side of [-1, 1]) drawJaw(ctx, side, open, flash);
  ctx.restore();
}

/** What goes over the rig: the edge of the lip, so the rig stands in the throat and not in front of it. */
export function drawListenerLip(ctx: Ctx, l: Listener): void {
  if (l.act.kind !== 'gape' || l.mode !== 'fighting') return;
  const { left, right } = spotSides(l.act.spot);
  ctx.beginPath();
  ctx.ellipse((left + right) / 2, l.act.spot.floor + 0.02, NECK - 0.1, 0.24, 0, 0, Math.PI);
  ctx.lineWidth = 0.16;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.lineWidth = 0.09;
  ctx.strokeStyle = HIDE_LIGHT;
  ctx.stroke();
}

/** Lines in the ground, over the column where it is. They wave while it rumbles, lie flat while it listens, and are gray while it is still deaf. */
function drawGroundLines(ctx: Ctx, l: Listener, rig: Rig, time: number): void {
  const isWaving = isRumbling(l);
  const y = Math.min(FLOOR - 0.6, rig.y + 4.2);
  ctx.lineCap = 'round';
  for (const [i, half] of [1.7, 1.25, 0.8].entries()) {
    const high = isWaving ? 0.16 : 0;
    ctx.beginPath();
    for (let step = 0; step <= 16; step++) {
      const x = l.x + (step / 8 - 1) * half;
      const line = y - i * 0.42 + Math.sin(step * 1.35 + time * (l.act.kind === 'come' ? 34 : 20) + i) * high;
      if (step === 0) ctx.moveTo(x, line);
      else ctx.lineTo(x, line);
    }
    ctx.lineWidth = 0.19;
    ctx.strokeStyle = 'rgba(26,15,32,0.75)';
    ctx.stroke();
    ctx.lineWidth = 0.1;
    ctx.strokeStyle = l.act.kind === 'wake' ? '#a89aa8' : isWaving ? '#f6e3c0' : '#9fd8e8';
    ctx.stroke();
  }
}

/** Rings around the noise that it heard, so the driver learns what is loud. */
function drawHeard(ctx: Ctx, l: Listener, time: number): void {
  if (l.act.kind !== 'come' || !l.heard) return;
  for (const shift of [0, 0.5]) {
    const grow = (time * 1.6 + shift) % 1;
    ctx.beginPath();
    ctx.arc(l.heard.x, Math.min(l.heard.floor, FLOOR) - 0.4, 0.5 + grow * 1.3, 0, Math.PI * 2);
    ctx.lineWidth = 0.1;
    ctx.strokeStyle = `rgba(242,177,74,${1 - grow})`;
    ctx.stroke();
  }
}

/** The place that it is about to fill turns red from below, and is full when it bursts out. The ground in it breaks. If it comes `blind`, its teeth are shut. */
function drawCracks(ctx: Ctx, world: World, spot: Spot, part: number, time: number, blind: boolean): void {
  const { left, right } = spotSides(spot);
  const top = spot.floor - part * (spot.floor - spot.top);
  ctx.fillStyle = `rgba(239,74,74,${0.17 + 0.07 * Math.sin(time * 24)})`;
  ctx.fillRect(left, spot.top, right - left, FLOOR - spot.top);
  ctx.fillRect(left, top, right - left, FLOOR - top);
  ctx.lineJoin = 'round';
  for (const [width, color] of [[0.2, 'rgba(26,15,32,0.8)'], [0.1, blind ? '#dfe6ff' : '#ffb08a']] as const) {
    for (let i = 0; i < 4; i++) {
      let x = left + 0.35 + i * 0.77;
      ctx.beginPath();
      ctx.moveTo(x, Math.min(FLOOR, spot.floor + 1.5));
      for (let y = Math.min(FLOOR, spot.floor + 1.5) - 0.5; y > top + hash2(i, spot.column) * 0.8; y -= 0.5) {
        // Not through the air, where they would cover the rig.
        if (y < spot.floor && !isSolid(world, Math.floor(x), Math.floor(y))) break;
        x = clamp(x + (hash2(i, Math.round(y * 2), spot.column) - 0.5) * 0.7, left + 0.1, right - 0.1);
        ctx.lineTo(x, y);
      }
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  // The corners of the place, so it is clear how far away is far enough.
  ctx.lineWidth = 0.12;
  ctx.strokeStyle = blind ? '#dfe6ff' : '#ff8f80';
  for (const [x, side] of [[left, 1], [right, -1]] as const) {
    ctx.beginPath();
    ctx.moveTo(x + side * 0.5, spot.top);
    ctx.lineTo(x, spot.top);
    ctx.lineTo(x, spot.top + 0.6);
    ctx.moveTo(x, spot.floor - 0.6);
    ctx.lineTo(x, spot.floor);
    ctx.lineTo(x + side * 0.5, spot.floor);
    ctx.stroke();
  }
  if (!blind) return;
  for (const [width, color] of [[0.26, INK], [0.12, TOOTH]] as const) {
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const at = [left + 0.4 + (i / 8) * (right - left - 0.8), spot.floor + (i % 2 === 0 ? -0.18 : 0.18)] as const;
      if (i === 0) ctx.moveTo(...at);
      else ctx.lineTo(...at);
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

/** The signs of it. These go over the darkness, because the lamp does not reach most of them. */
export function drawListenerSigns(ctx: Ctx, { rig, world }: Game, l: Listener, time: number): void {
  if (l.mode !== 'fighting') return;
  const { act } = l;
  if (act.kind === 'wake' || act.kind === 'roam' || act.kind === 'come' || act.kind === 'listen') drawGroundLines(ctx, l, rig, time);
  drawHeard(ctx, l, time);
  if (act.kind === 'rise') drawCracks(ctx, world, act.spot, clamp(1.15 - act.left / LISTENER.riseSeconds, 0.15, 1), time, act.blind);
}
