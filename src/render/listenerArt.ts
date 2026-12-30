import { WORLD } from '../config';
import { CEILING, FLOOR } from '../sim/arena';
import { biteOf, boxOf, isRumbling, LISTENER, middleOf, neckOf, shakeOf, throatOf, type Act, type Area, type Listener, type Spot } from '../sim/listener';
import type { Game, Rig } from '../sim/state';
import { isSolid, type World } from '../sim/world';
import { clamp, hash2, pick } from '../util';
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

/**
 * The way that it takes out of the ground. `x` and `y` are where it breaks out, in the middle of its neck, and `dx` and
 * `dy` say where it goes from there. It opens `long` tiles of ground. The chamber goes on for `back` tiles behind them, and for `ahead` tiles after them.
 */
interface Way { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number; readonly long: number; readonly back: number; readonly ahead: number }

function wayOf(spot: Spot): Way {
  const { left, right, top, bottom } = boxOf(spot);
  const [x, y] = [(left + right) / 2, (top + bottom) / 2];
  switch (spot.side) {
    case 'below': return { x, y: bottom, dx: 0, dy: -1, long: bottom - top, back: FLOOR - bottom, ahead: top - CEILING };
    case 'above': return { x, y: top, dx: 0, dy: 1, long: bottom - top, back: top - CEILING, ahead: FLOOR - bottom };
    case 'left': return { x: left, y, dx: 1, dy: 0, long: right - left, back: left, ahead: WORLD.width - right };
    case 'right': return { x: right, y, dx: -1, dy: 0, long: right - left, back: WORLD.width - right, ahead: left };
    default: {
      const _exhaustive: never = spot.side;
      return _exhaustive;
    }
  }
}

/** A point on its way: so many tiles along it, and so many to the side of its middle. */
const at = ({ x, y, dx, dy }: Way, along: number, aside: number): readonly [number, number] => [x + dx * along - dy * aside, y + dy * along + dx * aside];

/** How far out of the ground its head hangs while its throat is open. From below, the throat is level with the floor. From the other sides, the rig fits between its jaws. */
function restOf({ side }: Spot, { long }: Way): number {
  switch (side) {
    case 'below': return 0;
    case 'above': return long - 2.1;
    case 'left':
    case 'right': return long - 3.1;
    default: {
      const _exhaustive: never = side;
      return _exhaustive;
    }
  }
}

/** How many tiles it is out of the ground, how wide its jaws are open from 0 to 1, and how many tiles its head moves to each side. */
interface Pose { readonly spot: Spot; readonly out: number; readonly open: number; readonly tremble: number }

function poseOf({ act, mode }: Listener): Pose | null {
  if (!('spot' in act)) return null;
  const way = wayOf(act.spot);
  const rest = restOf(act.spot, way);
  if (mode === 'fallen') return { spot: act.spot, out: act.spot.side === 'below' ? (way.long - 1) / 2 : rest, open: 0.7, tremble: 0 };
  switch (act.kind) {
    case 'burst': return { spot: act.spot, out: way.long - 1, open: act.stuck ? 0.75 : 0.25, tremble: 0 };
    case 'gape': {
      const closing = clamp(1 - act.left / LISTENER.closeSeconds, 0, 1);
      return { spot: act.spot, out: rest, open: 1 - closing * 0.45, tremble: closing > 0 ? 0.07 : throatOf(act) === 'shakes' ? 0.45 : 0 };
    }
    case 'sink': return { spot: act.spot, out: rest + (act.left / LISTENER.sinkSeconds - 1) * (rest + 1.6), open: 0, tremble: 0 };
    case 'feint':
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

const GLOW = [[1, '#7a1f2c'], [0.82, THROAT], [0.5, THROAT_LIGHT]] as const;

/** The light in its throat, and on its tongue. */
function drawThroat(ctx: Ctx, x: number, y: number, wide: number, time: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(time * 7);
  for (const [share, color] of GLOW) {
    ctx.beginPath();
    ctx.ellipse(x, y, wide * share, (0.42 + 0.05 * pulse) * share, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }
}

/** Its neck in the ground, with a throat that glows. */
function drawNeck(ctx: Ctx, long: number, open: number, time: number, flash: boolean): void {
  ctx.beginPath();
  ctx.rect(-NECK, 0, NECK * 2, long);
  ctx.fillStyle = flash ? '#ffffff' : HIDE;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = HIDE_LIGHT;
  ctx.fillRect(-NECK, 0, 0.35, long);
  ctx.fillStyle = HIDE_DARK;
  ctx.fillRect(NECK - 0.4, 0, 0.4, long);
  ctx.strokeStyle = HIDE_DARK;
  ctx.lineWidth = 0.09;
  for (let y = 0.5; y < long; y += 0.55) {
    ctx.beginPath();
    ctx.moveTo(-NECK, y);
    ctx.quadraticCurveTo(0, y + 0.3, NECK, y);
    ctx.stroke();
  }
  ctx.restore();
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = INK;
  ctx.strokeRect(-NECK, 0, NECK * 2, long);
  if (open > 0) drawThroat(ctx, 0, 0.1, LISTENER.throat * open, time);
}

/** Its tongue hangs out on the floor if it did not come from below. So what the drill can hurt is in the same place each time, and looks the same. */
function drawTongue(ctx: Ctx, spot: Spot, from: readonly [number, number], time: number): void {
  const x = spot.column + 0.5;
  for (const [width, color] of [[0.95, INK], [0.8, '#7a1f2c'], [0.55, THROAT]] as const) {
    ctx.beginPath();
    ctx.moveTo(...from);
    ctx.quadraticCurveTo(x, from[1], x, spot.floor);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  drawThroat(ctx, x, spot.floor + 0.1, LISTENER.throat, time);
}

/** The part of it that is out of the ground. */
export function drawListener(ctx: Ctx, l: Listener, time: number): void {
  const pose = poseOf(l);
  if (!pose) return;
  const { spot, out, open, tremble } = pose;
  const { left, right, top, bottom } = neckOf(spot);
  const way = wayOf(spot);
  const flash = l.hurtFlash > 0;
  const head = at(way, out, tremble * Math.sin(time * 70));
  ctx.save();
  ctx.beginPath();
  // Its jaws reach a bit over the edges of its hole. The bottom of the chamber hides the rest of it.
  ctx.rect(left - 0.5, Math.max(CEILING, top - 0.5), right - left + 1, bottom - Math.max(CEILING, top - 0.5) + (spot.side === 'below' ? 1 : 0.5));
  ctx.clip();
  ctx.save();
  ctx.translate(...head);
  ctx.rotate(Math.atan2(way.dx, -way.dy));
  drawNeck(ctx, out + way.back + 1, open, time, flash);
  for (const side of [-1, 1]) drawJaw(ctx, side, open, flash);
  ctx.restore();
  if (l.act.kind === 'gape' && spot.side !== 'below') drawTongue(ctx, spot, head, time);
  ctx.restore();
}

/** What goes over the rig: the edge of the lip, so the rig stands in the throat and not in front of it. */
export function drawListenerLip(ctx: Ctx, l: Listener): void {
  if (l.act.kind !== 'gape' || l.mode !== 'fighting') return;
  ctx.beginPath();
  ctx.ellipse(l.act.spot.column + 0.5, l.act.spot.floor + 0.02, LISTENER.throat, 0.24, 0, 0, Math.PI);
  ctx.lineWidth = 0.16;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.lineWidth = 0.09;
  ctx.strokeStyle = HIDE_LIGHT;
  ctx.stroke();
}

/** What the lines in the ground look like after each noise that it let pass, and at the end while it comes. */
const LINES = [
  { gap: 0.42, high: 0.16, speed: 20, color: '#f6e3c0' },
  { gap: 0.34, high: 0.2, speed: 26, color: '#ffd08a' },
  { gap: 0.27, high: 0.24, speed: 32, color: '#ffb35c' },
  { gap: 0.2, high: 0.28, speed: 38, color: '#ff8f5c' },
] as const;

/**
 * Lines in the ground, over the column where it is. They wave while it rumbles, lie flat while it listens, and are gray
 * while it is still deaf. The more it has heard, the closer they are to each other.
 */
function drawGroundLines(ctx: Ctx, l: Listener, rig: Rig, time: number): void {
  const isWaving = isRumbling(l);
  const { gap, high, speed, color } = pick(LINES, l.act.kind === 'come' ? LINES.length - 1 : l.passed);
  const y = Math.min(FLOOR - 0.6, rig.y + 4.2);
  ctx.lineCap = 'round';
  for (const [i, half] of [1.7, 1.25, 0.8].entries()) {
    ctx.beginPath();
    for (let step = 0; step <= 16; step++) {
      const x = l.x + (step / 8 - 1) * half;
      const line = y - i * gap + (isWaving ? Math.sin(step * 1.35 + time * speed + i) * high : 0);
      if (step === 0) ctx.moveTo(x, line);
      else ctx.lineTo(x, line);
    }
    ctx.lineWidth = 0.19;
    ctx.strokeStyle = 'rgba(26,15,32,0.75)';
    ctx.stroke();
    ctx.lineWidth = 0.1;
    ctx.strokeStyle = l.act.kind === 'wake' ? '#a89aa8' : isWaving ? color : '#9fd8e8';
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

const RED = 'rgba(239,74,74,';
const PALE = '#dfe6ff';

/** A part of its way, from so many tiles along it to so many: the left edge, the top, the width, and the height. */
function partOf(way: Way, from: number, to: number): readonly [number, number, number, number] {
  const [x0, y0] = at(way, from, -1.5);
  const [x1, y1] = at(way, to, 1.5);
  return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)];
}

const fillWay = (ctx: Ctx, way: Way, from: number, to: number): void => ctx.fillRect(...partOf(way, from, to));

/** Cracks in the ground, from behind the place up to so many tiles along the way. */
function drawCracks(ctx: Ctx, world: World, spot: Spot, way: Way, to: number, color: string): void {
  ctx.lineJoin = 'round';
  const from = Math.max(-1.5, -way.back);
  for (const [width, ink] of [[0.2, 'rgba(26,15,32,0.8)'], [0.1, color]] as const) {
    for (let i = 0; i < 4; i++) {
      let aside = -1.15 + i * 0.77;
      ctx.beginPath();
      ctx.moveTo(...at(way, from, aside));
      for (let along = from + 0.5; along < to - hash2(i, spot.column) * 0.8; along += 0.5) {
        const [x, y] = at(way, along, aside);
        // Not through the air, where they would cover the rig.
        if (!isSolid(world, Math.floor(x), Math.floor(y))) break;
        aside = clamp(aside + (hash2(i, Math.round(along * 2), spot.column) - 0.5) * 0.7, -1.4, 1.4);
        ctx.lineTo(...at(way, along, aside));
      }
      ctx.lineWidth = width;
      ctx.strokeStyle = ink;
      ctx.stroke();
    }
  }
}

/** Arrowheads that run along its way, so one look says which side it comes from. None of them covers the rig. */
function drawHeading(ctx: Ctx, way: Way, rig: Rig, time: number, color: string): void {
  ctx.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const along = way.long - 0.4 - (i + 1 - ((time * 2.4) % 1)) * 1.3;
    const [x, y] = at(way, along - 0.2, 0);
    if (along < 0.45 - way.back || Math.hypot(x - rig.x, y - rig.y) < 1.1) continue;
    for (const [width, ink] of [[0.34, 'rgba(26,15,32,0.8)'], [0.18, color]] as const) {
      ctx.beginPath();
      ctx.moveTo(...at(way, along - 0.45, -0.7));
      ctx.lineTo(...at(way, along, 0));
      ctx.lineTo(...at(way, along - 0.45, 0.7));
      ctx.lineWidth = width;
      ctx.strokeStyle = ink;
      ctx.stroke();
    }
  }
}

/** The two edges of its way, so it is clear how far away is far enough. They are dashed where only the shockwave hits, and a frame closes around the place of its body. */
function drawEdges(ctx: Ctx, way: Way, color: string): void {
  ctx.lineCap = 'butt';
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = color;
  ctx.setLineDash([0.3, 0.45]);
  for (const aside of [-1.5, 1.5]) {
    ctx.beginPath();
    ctx.moveTo(...at(way, -way.back, aside));
    ctx.lineTo(...at(way, way.long + way.ahead, aside));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.lineWidth = 0.14;
  ctx.strokeRect(...partOf(way, -way.back, way.long));
}

/** The red of its way. The place of its body is brighter from the start, because that hurts more, and it gets full from the side that it comes from. */
function fillSign(ctx: Ctx, way: Way, reach: number, time: number, share = 1): void {
  ctx.fillStyle = `${RED}${(0.17 + 0.07 * Math.sin(time * 24)) * share})`;
  fillWay(ctx, way, -way.back, way.long + way.ahead);
  fillWay(ctx, way, -way.back, way.long);
  fillWay(ctx, way, -way.back, reach);
}

/** What it hits ahead of its head: the ground breaks all along its way, and stones fly out of it. */
function drawBreak(ctx: Ctx, spot: Spot, left: number): void {
  const way = wayOf(spot);
  const gone = 1 - left;
  ctx.fillStyle = `${RED}${0.45 * left})`;
  fillWay(ctx, way, way.long, way.long + way.ahead);
  ctx.lineCap = 'round';
  for (let i = 0; i < way.ahead * 2; i++) {
    const along = way.long + i * 0.5 + gone * 2;
    if (along > way.long + way.ahead) break;
    const aside = (hash2(i, spot.column, spot.floor) - 0.5) * 2.8;
    ctx.beginPath();
    ctx.moveTo(...at(way, along - 0.5, aside));
    ctx.lineTo(...at(way, along, aside));
    ctx.lineWidth = 0.14 + 0.2 * hash2(i, spot.floor);
    ctx.strokeStyle = `rgba(239,230,210,${left})`;
    ctx.stroke();
  }
}

/** All that it hits turns red. The frame and the brighter red say which part its body takes. If it comes `blind`, its teeth are shut. */
function drawSign(ctx: Ctx, { rig, world }: Game, spot: Spot, part: number, time: number, blind: boolean): void {
  const way = wayOf(spot);
  const color = blind ? PALE : '#ff8f80';
  fillSign(ctx, way, part * way.long, time);
  drawCracks(ctx, world, spot, way, part * way.long, blind ? PALE : '#ffb08a');
  drawHeading(ctx, way, rig, time, color);
  drawEdges(ctx, way, color);
  if (!blind) return;
  for (const [width, ink] of [[0.26, INK], [0.12, TOOTH]] as const) {
    ctx.beginPath();
    for (let i = 0; i <= 8; i++) {
      const tooth = at(way, i % 2 === 0 ? 0.18 : -0.18, -1.1 + (i / 8) * 2.2);
      if (i === 0) ctx.moveTo(...tooth);
      else ctx.lineTo(...tooth);
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = ink;
    ctx.stroke();
  }
}

/** A false sign. It has the same red as a real one, but no edges and no arrowheads, and it goes back before it is full. */
function drawLie(ctx: Ctx, world: World, spot: Spot, part: number, time: number): void {
  const way = wayOf(spot);
  const reach = 0.7 * Math.sin(part * Math.PI) * way.long;
  fillSign(ctx, way, reach, time, Math.min(1, 2.5 * (1 - part)));
  drawCracks(ctx, world, spot, way, reach, '#ffb08a');
}

/** The corners of an area, so it is clear how far away is far enough. */
function drawCorners(ctx: Ctx, { left, right, top, bottom }: Area, color: string): void {
  ctx.lineWidth = 0.12;
  ctx.strokeStyle = color;
  for (const [x, side] of [[left, 1], [right, -1]] as const) {
    ctx.beginPath();
    ctx.moveTo(x + side * 0.5, top);
    ctx.lineTo(x, top);
    ctx.lineTo(x, top + 0.5);
    ctx.moveTo(x, bottom - 0.5);
    ctx.lineTo(x, bottom);
    ctx.lineTo(x + side * 0.5, bottom);
    ctx.stroke();
  }
}

/** What its open throat is about to do. All that turns red gets hit, so the throat is red before it snaps shut, and both sides of it are before it shakes its head. */
function drawThroatSign(ctx: Ctx, act: Extract<Act, { kind: 'gape' }>, time: number): void {
  const throat = throatOf(act);
  if (throat === 'open') return;
  const areas = throat === 'closing' ? [{ ...biteOf(act.spot), bottom: act.spot.floor }] : shakeOf(act.spot);
  for (const area of areas) {
    ctx.fillStyle = `${RED}${throat === 'shakes' ? 0.6 : 0.34 + 0.1 * Math.sin(time * 24)})`;
    ctx.fillRect(area.left, area.top, area.right - area.left, area.bottom - area.top);
    drawCorners(ctx, area, '#ff8f80');
  }
}

/** Two arrowheads that point down into its open throat, until the rig is in it. That is the place to drill, and while it shakes its head, the place to be. */
function drawWayIn(ctx: Ctx, spot: Spot, time: number): void {
  const x = middleOf(spot);
  const y = spot.floor - 0.75 + 0.14 * Math.sin(time * 9);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [width, ink] of [[0.34, INK], [0.17, '#ffe9a8']] as const) {
    for (const over of [0.5, 0]) {
      ctx.beginPath();
      ctx.moveTo(x - 0.42, y - over - 0.36);
      ctx.lineTo(x, y - over);
      ctx.lineTo(x + 0.42, y - over - 0.36);
      ctx.lineWidth = width;
      ctx.strokeStyle = ink;
      ctx.stroke();
    }
  }
}

/** The signs of it. These go over the darkness, because the lamp does not reach most of them. */
export function drawListenerSigns(ctx: Ctx, g: Game, l: Listener, time: number): void {
  if (l.mode !== 'fighting') return;
  const { act } = l;
  if (act.kind === 'wake' || act.kind === 'roam' || act.kind === 'come' || act.kind === 'listen') drawGroundLines(ctx, l, g.rig, time);
  drawHeard(ctx, l, time);
  if (act.kind === 'gape') {
    drawThroatSign(ctx, act, time);
    if (!g.rig.onBoss && throatOf(act) !== 'closing') drawWayIn(ctx, act.spot, time);
  }
  if (act.kind === 'feint') drawLie(ctx, g.world, act.lie, clamp(1 - act.left / LISTENER.minSign, 0, 1), time);
  if (act.kind === 'burst') drawBreak(ctx, act.spot, clamp(act.left / LISTENER.burstSeconds, 0, 1));
  if (act.kind === 'rise') drawSign(ctx, g, act.spot, clamp(1.15 - act.left / LISTENER.riseSeconds, 0.15, 1), time, act.blind);
}
