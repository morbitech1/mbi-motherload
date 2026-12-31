import { WORLD } from '../config';
import { CEILING, FLOOR } from '../sim/arena';
import type { Game } from '../sim/state';
import { across, biteOf, chargeReach, HINGE, isCrackLit, isNewLight, isWhole, roomDepth, SIDES, slideOf, slotTop, tipsOf, VISE, wholeSides, type Bite, type Shot, type Side, type Vise } from '../sim/vise';
import { clamp, hash2, lerp } from '../util';
import { disc, poly, type Ctx } from './canvas';
import type { Area } from './pointerPlaces';

const INK = '#14131c';
const IRON = '#5c6672';
const IRON_LIGHT = '#8b97a4';
const IRON_DARK = '#39414d';
const RUST = '#9a5a3c';
const TOOTH = '#f1ead6';
const TOOTH_DARK = '#b9ae93';
const LIGHT = '#eafcff';
const AMBER = '#ffb04a';
const AMBER_LIGHT = '#fff0c0';
const BRASS = '#d9a441';
const DANGER = '#ef4a4a';

/** How long the teeth are, and how thick the plate is that they stand in. */
const TOOTH_LENGTH = 1.2;
const PLATE = 3;
/** Tiles from one arrowhead to the next. A narrow screen shows at least three of them. */
const ARROW_EVERY = 2;

type Look = 'plain' | 'gap' | 'crack' | 'broken';

const lookOf = (bite: Bite | null, side: Side, slot: number): Look =>
  (!bite ? 'plain' : slot === bite.gap ? 'gap' : slot !== bite.crack || side !== bite.cracked || !isCrackLit(bite) ? 'plain' : bite.opened === side ? 'broken' : 'crack');

/** One tooth between its gum and its tip, with the row `top` at its upper edge. */
function drawTooth(ctx: Ctx, gum: number, top: number, slot: number, isDead: boolean): void {
  const tip = gum + TOOTH_LENGTH;
  const lean = (hash2(slot, 3) - 0.5) * 0.3;
  poly(ctx, [[gum - 0.1, top + 0.08], [gum + 0.55, top + 0.2], [tip, top + 0.72 + lean], [tip, top + 1.28 + lean], [gum + 0.55, top + 1.8], [gum - 0.1, top + 1.92]]);
  ctx.fillStyle = isDead ? '#857f74' : TOOTH;
  ctx.fill();
  ctx.lineWidth = 0.09;
  ctx.strokeStyle = INK;
  ctx.stroke();
  poly(ctx, [[gum, top + 1.25], [gum + 0.6, top + 1.2], [tip - 0.06, top + 1.1 + lean], [tip - 0.06, top + 1.24 + lean], [gum + 0.52, top + 1.7], [gum, top + 1.8]]);
  ctx.fillStyle = isDead ? '#5f5a52' : TOOTH_DARK;
  ctx.fill();
}

function drawCracks(ctx: Ctx, gum: number, top: number, glow: number): void {
  for (const [width, color] of [[0.2, `rgba(255,138,40,${0.45 + glow * 0.4})`], [0.08, AMBER_LIGHT]] as const) {
    ctx.beginPath();
    ctx.moveTo(gum + 0.02, top + 0.5);
    ctx.lineTo(gum + 0.4, top + 0.85);
    ctx.lineTo(gum + 0.62, top + 0.6);
    ctx.lineTo(gum + TOOTH_LENGTH, top + 1);
    ctx.moveTo(gum + 0.4, top + 0.85);
    ctx.lineTo(gum + 0.3, top + 1.3);
    ctx.lineTo(gum + 0.8, top + 1.45);
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
}

/** The room behind the cracked tooth, with the hinge at its back. */
function drawRoom(ctx: Ctx, out: number, back: number, top: number, time: number, flash: boolean, heat: number | null): void {
  const gum = out - TOOTH_LENGTH;
  ctx.fillStyle = '#2a1c18';
  ctx.fillRect(back - 0.9, top, gum - back + 0.95, 2);
  // What is left of the tooth.
  ctx.fillStyle = TOOTH;
  poly(ctx, [[gum - 0.05, top + 0.05], [gum + 0.5, top + 0.12], [gum + 0.2, top + 0.42], [gum - 0.05, top + 0.36]]);
  ctx.fill();
  poly(ctx, [[gum - 0.05, top + 1.95], [gum + 0.42, top + 1.9], [gum + 0.18, top + 1.62], [gum - 0.05, top + 1.68]]);
  ctx.fill();
  const x = back + HINGE.sticksOut - HINGE.radius;
  // While the jaws open again, it is dark, because nothing drills it then.
  const isOpen = heat !== null;
  if (isOpen) {
    const glow = ctx.createRadialGradient(back - 0.3, top + 1, 0.1, back - 0.3, top + 1, 2.4);
    glow.addColorStop(0, 'rgba(255,176,74,0.7)');
    glow.addColorStop(1, 'rgba(255,176,74,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(back - 0.9, top, gum - back + 1.6, 2);
  }
  const isHot = isOpen && heat > 0 && heat <= VISE.hotSeconds;
  if (isOpen && heat > 0) {
    // It glows, and a red edge comes out of it as far as it will burn.
    const grown = isHot ? 1 : 1 - (heat - VISE.hotSeconds) / VISE.heatSign;
    const reach = VISE.heatReach + 0.2;
    ctx.fillStyle = `rgba(239,74,74,${isHot ? 0.75 + 0.2 * Math.sin(time * 40) : 0.25 + grown * 0.3})`;
    ctx.fillRect(back - 0.2, top, 0.2 + reach * grown, 2);
    ctx.fillStyle = DANGER;
    ctx.fillRect(back + reach - 0.05, top, 0.1, 2);
  }
  disc(ctx, x, top + 1, HINGE.radius);
  ctx.fillStyle = flash ? '#ffffff' : !isOpen ? IRON : isHot ? '#fff0c0' : heat > 0 ? DANGER : BRASS;
  ctx.fill();
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.save();
  ctx.translate(x, top + 1);
  ctx.rotate(flash ? time * 9 : 0.4);
  ctx.fillStyle = INK;
  ctx.fillRect(-0.44, -0.09, 0.88, 0.18);
  ctx.restore();
}

/** One jaw from its wall to the tips of its teeth. The middle of the chamber is to the right of it. */
function drawJaw(ctx: Ctx, v: Vise, side: Side, time: number): void {
  const jaw = v.jaws[side];
  const bite = biteOf(v);
  const isDead = !isWhole(jaw);
  const { turn } = v;
  const isTense = (turn.kind === 'sign' && turn.bite.first === side) || (turn.kind === 'hinge' && turn.left < VISE.trembleSeconds) || (bite?.grind && bite.grind.left < VISE.grindSeconds);
  const out = jaw.out + (isTense && !isDead ? Math.sin(time * 75) * 0.06 : 0);
  const gum = out - TOOTH_LENGTH;
  const slide = bite ? slideOf(bite) : 0;
  const top = (slot: number): number => CEILING + slot * VISE.slotRows + slide;

  // The dark behind the plate, with the screws that push it.
  ctx.fillStyle = '#17161f';
  ctx.fillRect(-4, CEILING, Math.max(0, gum - PLATE + 4.2), WORLD.chamberRows);
  for (const y of [CEILING + 2.6, CEILING + 7, CEILING + 11.4]) {
    const end = gum - PLATE + 0.2;
    ctx.fillStyle = IRON_DARK;
    ctx.fillRect(-4, y - 0.55, end + 4, 1.1);
    ctx.fillStyle = IRON;
    ctx.fillRect(-4, y - 0.55, end + 4, 0.35);
    ctx.lineWidth = 0.12;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    for (let x = end - 0.3; x > -4; x -= 0.6) { ctx.moveTo(x, y - 0.55); ctx.lineTo(x - 0.35, y + 0.55); }
    ctx.stroke();
  }

  for (let slot = -1; slot <= VISE.slots; slot++) {
    const y = top(slot);
    const look = isDead ? 'plain' : lookOf(bite, side, slot);
    const back = look === 'gap' ? out - VISE.gapDepth : look === 'broken' ? out - roomDepth(jaw) : gum;
    // A piece of the plate behind each tooth, so the gap goes right into it.
    ctx.fillStyle = isDead ? IRON_DARK : IRON;
    ctx.fillRect(gum - PLATE, y, back - gum + PLATE, VISE.slotRows + 0.02);
    ctx.fillStyle = isDead ? IRON : IRON_LIGHT;
    ctx.fillRect(gum - PLATE, y, back - gum + PLATE, 0.16);
    ctx.fillStyle = IRON_DARK;
    ctx.fillRect(gum - PLATE, y + VISE.slotRows - 0.16, back - gum + PLATE, 0.18);
    for (const [dx, dy] of [[0.5, 0.55], [1.6, 1.3]] as const) {
      if (gum - PLATE + dx > back) continue;
      disc(ctx, gum - PLATE + dx, y + dy, 0.13);
      ctx.fillStyle = hash2(slot, side) > 0.5 ? RUST : IRON_LIGHT;
      ctx.fill();
    }
    if (look === 'gap') {
      const glow = ctx.createLinearGradient(back, 0, out, 0);
      glow.addColorStop(0, 'rgba(234,252,255,0.95)');
      glow.addColorStop(1, 'rgba(234,252,255,0.25)');
      ctx.fillStyle = glow;
      ctx.fillRect(back, y, out - back, VISE.slotRows);
    } else if (look === 'broken') drawRoom(ctx, out, back, y, time, v.hurtFlash > 0, turn.kind === 'hinge' ? turn.heat : null);
    else {
      ctx.save();
      if (isDead) { ctx.translate(gum, y + 1); ctx.rotate((hash2(slot, side) - 0.3) * 0.7); ctx.translate(-gum, -y - 1); }
      if (!isDead || hash2(slot, side + 7) > 0.3) drawTooth(ctx, gum, y, slot, isDead);
      ctx.restore();
      if (look === 'crack') drawCracks(ctx, gum, y, 0.5 + 0.5 * Math.sin(time * 9));
    }
  }
  ctx.fillStyle = INK;
  ctx.fillRect(gum - PLATE - 0.08, CEILING, 0.16, WORLD.chamberRows);
}

/** The two walls. They are behind the rig, and it stands in their gap and at their hinge. */
export function drawVise(ctx: Ctx, _g: Game, v: Vise, time: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(-5, CEILING, WORLD.width + 10, WORLD.chamberRows);
  ctx.clip();
  ctx.lineJoin = 'round';
  // A broken jaw is behind the one that still closes.
  for (const side of [...SIDES].sort((a, b) => Number(isWhole(v.jaws[a])) - Number(isWhole(v.jaws[b])))) {
    ctx.save();
    if (side === 1) { ctx.translate(WORLD.width, 0); ctx.scale(-1, 1); }
    drawJaw(ctx, v, side, time);
    ctx.restore();
  }
  ctx.restore();
}

/** The columns between the tips of the teeth. */
function openColumns(v: Vise): readonly [left: number, right: number] {
  const whole = wholeSides(v);
  return [whole.includes(0) ? tipsOf(v, 0) : 0, whole.includes(1) ? tipsOf(v, 1) : WORLD.width];
}

/** Arrowheads in the light that show which way the teeth slide. */
function drawSlide(ctx: Ctx, left: number, right: number, y: number, by: -1 | 1, time: number): void {
  ctx.globalAlpha = 0.95;
  ctx.fillStyle = LIGHT;
  for (let x = Math.ceil(left) + 0.5; x < right - 0.3; x += 1.5) {
    const at = y + by * ((time * 2.4) % 0.6 - 0.3);
    poly(ctx, [[x - 0.32, at - by * 0.2], [x, at + by * 0.26], [x + 0.32, at - by * 0.2], [x, at + by * 0.02]]);
    ctx.fill();
  }
}

/** Arrowheads in the orange light run to the jaw with the cracked tooth. The light is bright as far as a charge of this rig gets to it. */
function drawWay(ctx: Ctx, g: Game, v: Vise, side: Side, length: number, top: number, strength: number, time: number): void {
  const tip = tipsOf(v, side);
  const away = side === 0 ? 1 : -1;
  ctx.globalAlpha = strength;
  if (v.turn.kind === 'close') {
    const reach = Math.min(length, chargeReach(g));
    const glow = ctx.createLinearGradient(tip, 0, tip + away * chargeReach(g), 0);
    glow.addColorStop(0, 'rgba(255,176,74,0.55)');
    glow.addColorStop(1, 'rgba(255,176,74,0.22)');
    ctx.fillStyle = glow;
    ctx.fillRect(Math.min(tip, tip + away * reach), top + 0.3, reach, VISE.slotRows - 0.6);
  }
  ctx.fillStyle = AMBER_LIGHT;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.05;
  // From the wall, so they do not jump when the jaw moves.
  const run = (time * 5) % ARROW_EVERY;
  for (let far = Math.ceil(across(side, tip) / ARROW_EVERY) * ARROW_EVERY + ARROW_EVERY - run; far < across(side, tip) + length - 0.5; far += ARROW_EVERY) {
    const x = across(side, far);
    poly(ctx, [[x + away * 0.2, top + 0.5], [x - away * 0.3, top + 1], [x + away * 0.2, top + 1.5], [x + away * 0.02, top + 1]]);
    ctx.fill();
    ctx.stroke();
  }
}

/** Light through the gap and through the crack. It goes across the whole chamber, so a driver finds the rows on any screen. */
function drawLight(ctx: Ctx, g: Game, v: Vise, bite: Bite, time: number): void {
  const [left, right] = openColumns(v);
  if (right <= left) return;
  const { grind } = bite;
  const flicker = grind && grind.left < VISE.grindSeconds && Math.sin(time * 15) > 0.2 ? 0.55 : 1;
  const gap = slotTop(bite, bite.gap);
  ctx.save();
  ctx.globalAlpha = flicker;
  const beam = ctx.createLinearGradient(0, gap, 0, gap + VISE.slotRows);
  beam.addColorStop(0, 'rgba(234,252,255,0.34)');
  beam.addColorStop(0.5, 'rgba(234,252,255,0.2)');
  beam.addColorStop(1, 'rgba(234,252,255,0.34)');
  ctx.fillStyle = beam;
  ctx.fillRect(left, gap, right - left, VISE.slotRows);
  ctx.fillStyle = LIGHT;
  ctx.globalAlpha = flicker * 0.75;
  ctx.fillRect(left, gap, right - left, 0.06);
  ctx.fillRect(left, gap + VISE.slotRows - 0.06, right - left, 0.06);

  if (grind && grind.left < VISE.grindSeconds) drawSlide(ctx, left, right, gap + VISE.slotRows / 2, grind.by, time);

  if (isCrackLit(bite)) {
    const top = slotTop(bite, bite.crack);
    if (isNewLight(bite)) {
      // The whole row lights up while the jaws wait, also where the tooth is not on the screen.
      ctx.globalAlpha = 0.42 + 0.14 * Math.sin(time * 14);
      ctx.fillStyle = AMBER;
      ctx.fillRect(left, top, right - left, VISE.slotRows);
    }
    for (const [at, width] of [[0.6, 0.09], [1, 0.16], [1.45, 0.07]] as const) {
      const pulse = 0.55 + 0.3 * Math.sin(time * 7 + at * 5);
      ctx.globalAlpha = flicker * pulse;
      ctx.fillStyle = AMBER;
      ctx.fillRect(left, top + at - width, right - left, width * 2);
      ctx.globalAlpha = flicker * Math.min(1, pulse + 0.2);
      ctx.fillStyle = AMBER_LIGHT;
      ctx.fillRect(left, top + at - width * 0.3, right - left, width * 0.6);
    }
    drawWay(ctx, g, v, bite.cracked, right - left, top, flicker, time);
  }
  ctx.restore();
}

/** The row that a tooth will take, and the tooth on its way. */
function drawShot(ctx: Ctx, { side, row, x, warn }: Shot, time: number): void {
  const dir = side === 0 ? 1 : -1;
  const y = row + 0.5;
  const end = side === 0 ? WORLD.width : 0;
  ctx.save();
  ctx.globalAlpha = 0.16 + 0.1 * Math.sin(time * 16);
  ctx.fillStyle = DANGER;
  ctx.fillRect(Math.min(x, end), row + 0.12, Math.abs(end - x), 0.76);
  ctx.globalAlpha = 0.95;
  ctx.setLineDash([0.45, 0.35]);
  ctx.lineDashOffset = -dir * time * 6;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(end, y);
  // With a dark edge and a light core it stands out on ground of any color, also on red.
  for (const [width, color] of [[0.2, INK], [0.12, DANGER], [0.035, '#ffe3dc']] as const) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  if (warn > 0) { ctx.restore(); return; }
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  ctx.fillStyle = 'rgba(241,234,214,0.35)';
  poly(ctx, [[-0.2, -0.24], [-2.2, 0], [-0.2, 0.24]]);
  ctx.fill();
  poly(ctx, [[-0.42, -0.3], [0.1, -0.24], [0.5, 0], [0.1, 0.24], [-0.42, 0.3]]);
  ctx.fillStyle = TOOTH;
  ctx.fill();
  ctx.lineWidth = 0.08;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.restore();
}

/** The mark at the edge of the screen gets wider while a jaw comes closer by this many tiles. */
export const MARK_TILES = 6;
const MARK_WIDTH = [0.32, 0.65] as const;
/** It stands away from the edge and has the colors of a panel, so nobody takes it for the jaw itself. */
const MARK = { edge: 0.12, fill: 'rgba(27,20,36,0.9)', line: '#a596c2' } as const;
/** It makes room for a panel, but it stays within this share of the screen. */
const MARK_SHARE = 0.3;

/** What the screen shows of the world, and the panels over it, in tiles. */
export interface Shown {
  readonly left: number;
  readonly right: number;
  /** The panels are only measured when there is a mark. */
  readonly panels: () => readonly Area[];
}

/** Where a part of the mark starts, so that no panel covers the middle of it, or null if there is no room. */
function markPlace(panels: readonly Area[], edge: number, dir: -1 | 1, width: number, top: number, most: number): number | null {
  let x = edge;
  // Each step gets past one panel.
  for (const _ of panels) {
    const [left, right] = [Math.min(x, x + dir * width), Math.max(x, x + dir * width)];
    const over = panels.find((panel) => panel.left < right && panel.right > left && panel.top < top + 1.5 && panel.bottom > top + 0.5);
    if (!over) break;
    x = dir > 0 ? over.right : over.left;
  }
  return Math.abs(x - edge) > most ? null : x;
}

/**
 * A flat strip at the edge of the screen while a jaw is outside of it. A narrow screen shows the jaw too late to time
 * a charge. The strip gets wider while the jaw comes closer. It is white at the gap, and orange at the cracked tooth
 * once the light shows.
 */
export function drawViseMarks(ctx: Ctx, v: Vise, { left, right, panels }: Shown, scale: number): void {
  const { turn } = v;
  if (v.mode !== 'fighting' || (turn.kind !== 'sign' && turn.kind !== 'close')) return;
  const { bite } = turn;
  const hidden = wholeSides(v).filter((side) => (side === 0 ? tipsOf(v, 0) < left : tipsOf(v, 1) > right));
  if (hidden.length === 0) return;
  const covers = panels();
  ctx.save();
  // The strip slides with the teeth, and would hang out of the chamber then.
  ctx.beginPath();
  ctx.rect(left, CEILING, right - left, WORLD.chamberRows);
  ctx.clip();
  ctx.lineWidth = 0.05 * scale;
  for (const side of hidden) {
    const [edge, dir] = side === 0 ? [left, 1] as const : [right, -1] as const;
    const near = clamp(1 - Math.abs(tipsOf(v, side) - edge) / MARK_TILES, 0, 1);
    const width = lerp(...MARK_WIDTH, near) * scale;
    for (let slot = 0; slot < VISE.slots; slot++) {
      const top = slotTop(bite, slot);
      const place = markPlace(covers, edge, dir, width + MARK.edge * scale, top, (right - left) * MARK_SHARE);
      if (place === null) continue;
      const look = lookOf(bite, side, slot);
      const x = place + dir * MARK.edge * scale - (dir < 0 ? width : 0);
      ctx.fillStyle = look === 'gap' ? LIGHT : look === 'crack' ? AMBER : MARK.fill;
      ctx.fillRect(x, top + 0.05, width, VISE.slotRows - 0.1);
      ctx.strokeStyle = look === 'plain' ? MARK.line : INK;
      ctx.strokeRect(x, top + 0.05, width, VISE.slotRows - 0.1);
      if (look !== 'crack') continue;
      // Orange and white are close to each other in gray, so this one has a crack.
      ctx.beginPath();
      ctx.moveTo(x + width * 0.5, top + 0.05);
      for (const [at, down] of [[0.2, 0.6], [0.8, 0.95], [0.3, 1.35], [0.5, 1.95]] as const) ctx.lineTo(x + width * at, top + down);
      ctx.stroke();
    }
  }
  ctx.restore();
}

/** The signs of what comes. They go over the darkness and over the rig. */
export function drawViseSigns(ctx: Ctx, g: Game, v: Vise, time: number): void {
  if (v.mode !== 'fighting') return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, CEILING, WORLD.width, FLOOR - CEILING);
  ctx.clip();
  const bite = biteOf(v);
  if (bite && v.turn.kind !== 'part' && v.turn.kind !== 'hinge') drawLight(ctx, g, v, bite, time);
  for (const shot of v.shots) drawShot(ctx, shot, time);
  ctx.restore();
}
