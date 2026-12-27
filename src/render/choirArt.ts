import { WORLD } from '../config';
import { CEILING, FLOOR } from '../sim/arena';
import { CHOIR, isQuiet, type Bell, type Choir } from '../sim/choir';
import { clamp, hash2 } from '../util';
import { disc, poly, type Ctx } from './canvas';

const INK = '#1a0f20';
const { halfWidth: HW, height: H } = CHOIR;
/** The outline of a bell, from the crown to the lip. The mouth is at y 0. */
const SIDE: readonly (readonly [number, number])[] = [[0.3, -H], [0.62, -H * 0.86], [0.7, -H * 0.42], [HW * 0.86, -H * 0.14], [HW, 0]];
const outline = (ctx: Ctx): void => poly(ctx, [...SIDE.map(([x, y]) => [-x, y] as const), ...SIDE.toReversed()]);

/** A crystal bell. `health` is the share that is left, and cracks show the rest. */
function drawBell(ctx: Ctx, bell: Bell, c: Choir, i: number, health: number, time: number): void {
  const { place } = bell;
  const quiet = isQuiet(c);
  const singing = c.turn.kind === 'sing' && c.turn.bell === i;
  const loose = place.kind === 'shake' || (place.kind === 'stuck' && place.left < 0.7);
  const isDown = place.kind === 'fall' || place.kind === 'stuck';
  const hum = Math.sin(time * 9 + i * 2.1);
  ctx.save();
  ctx.translate(bell.x + (loose ? Math.sin(time * 75) * 0.06 : quiet || isDown ? 0 : hum * 0.015), bell.y);
  if (!isDown && place.kind !== 'rise') {
    ctx.beginPath();
    ctx.moveTo(0, CEILING - bell.y);
    ctx.lineTo(0, -H);
    ctx.lineWidth = 0.2;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.lineWidth = 0.09;
    ctx.strokeStyle = quiet ? '#4a3350' : '#b7648a';
    ctx.stroke();
  }
  if (!quiet && !isDown) {
    const reach = singing ? 2.6 : 1.9 + hum * 0.1;
    const glow = ctx.createRadialGradient(0, -H * 0.45, 0.2, 0, -H * 0.45, reach);
    glow.addColorStop(0, `rgba(255,150,190,${singing ? 0.6 : 0.3})`);
    glow.addColorStop(1, 'rgba(255,110,160,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-reach, -H * 0.45 - reach, reach * 2, reach * 2);
  }
  outline(ctx);
  ctx.fillStyle = quiet ? '#3b2643' : singing ? '#ffe9f1' : '#e85f92';
  ctx.fill();
  ctx.save();
  ctx.clip();
  // The light comes from the left, as on the other crystals.
  poly(ctx, [[-HW, 0], [-0.8, -H], [-0.05, -H], [-0.35, 0]]);
  ctx.fillStyle = quiet ? '#4d3357' : singing ? '#ffffff' : '#ffb3cb';
  ctx.fill();
  poly(ctx, [[0.45, 0], [0.3, -H], [HW, -H], [HW, 0]]);
  ctx.fillStyle = quiet ? '#2a1a31' : singing ? '#ffc6da' : '#b92a5f';
  ctx.fill();
  if (c.hurtFlash > 0 && place.kind === 'stuck') { ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.fillRect(-HW, -H, HW * 2, H); }
  const cracks = Math.ceil((1 - health) * 6);
  ctx.lineWidth = 0.06;
  ctx.strokeStyle = INK;
  for (let n = 0; n < cracks; n++) {
    let [x, y] = [(hash2(n, i + 3) - 0.5) * 1.1, -H];
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let part = 0; part < 4; part++) {
      x += (hash2(n * 5 + part, i) - 0.5) * 0.6;
      y += 0.22 + hash2(n, part) * 0.28;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.restore();
  outline(ctx);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 0.11;
  ctx.strokeStyle = INK;
  ctx.stroke();
  // A band around the lip, and the clapper below it.
  ctx.beginPath();
  ctx.moveTo(-HW * 0.93, -0.24);
  ctx.lineTo(HW * 0.93, -0.24);
  ctx.lineWidth = 0.08;
  ctx.strokeStyle = quiet ? '#241529' : '#7d1d42';
  ctx.stroke();
  if (!isDown) {
    disc(ctx, quiet ? 0 : hum * 0.12, 0.12, 0.17);
    ctx.fillStyle = quiet ? '#2a1a31' : '#ffd98a';
    ctx.fill();
    ctx.lineWidth = 0.07;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }
  ctx.restore();
}

/** Where the next bell will land. Dashed lines show it while the bell still slides over the rig. */
function drawTarget(ctx: Ctx, bell: Bell, time: number): void {
  const { place } = bell;
  if (place.kind !== 'aim' && place.kind !== 'shake' && place.kind !== 'fall') return;
  const locked = place.kind !== 'aim';
  ctx.fillStyle = `rgba(255,170,90,${locked ? 0.2 + 0.08 * Math.sin(time * 24) : 0.13})`;
  ctx.fillRect(bell.x - HW, bell.y, HW * 2, FLOOR - bell.y);
  if (!locked) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,196,110,0.55)';
    ctx.lineWidth = 0.06;
    ctx.setLineDash([0.3, 0.3]);
    for (const x of [bell.x - HW, bell.x + HW]) {
      ctx.beginPath();
      ctx.moveTo(x, bell.y);
      ctx.lineTo(x, FLOOR);
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  ctx.fillStyle = 'rgba(255,196,110,0.9)';
  ctx.fillRect(bell.x - HW, FLOOR - 0.1, HW * 2, 0.1);
  for (const side of [-1, 1]) {
    poly(ctx, [[bell.x + side * HW, FLOOR - 0.6], [bell.x + side * (HW - 0.3), FLOOR - 0.1], [bell.x + side * HW, FLOOR - 0.1]]);
    ctx.fill();
  }
}

export function drawChoir(ctx: Ctx, c: Choir, health: readonly number[], time: number): void {
  if (c.mode === 'fallen') return;
  for (const [i, bell] of c.bells.entries()) {
    if (bell.hp <= 0) continue;
    drawTarget(ctx, bell, time);
    drawBell(ctx, bell, c, i, health[i] ?? 1, time);
  }
}

/** The silence before the shock heats the floor and every bell that sticks in it, and then crystal shoots up. */
function drawHotFloor(ctx: Ctx, c: Choir, time: number): void {
  const { turn } = c;
  if (turn.kind !== 'hush' && turn.kind !== 'shock') return;
  const stuck = c.bells.filter((bell) => bell.hp > 0 && bell.place.kind === 'stuck');
  const heat = turn.kind === 'shock' ? 1 : clamp(1.15 - turn.left * 0.6, 0.45, 0.95);
  const glow = ctx.createLinearGradient(0, FLOOR - 1.6, 0, FLOOR);
  glow.addColorStop(0, 'rgba(255,150,60,0)');
  glow.addColorStop(1, `rgba(255,170,80,${0.75 * heat})`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, FLOOR - 1.6, WORLD.width, 1.6);
  ctx.fillStyle = `rgba(255,236,180,${heat})`;
  ctx.fillRect(0, FLOOR - 0.12, WORLD.width, 0.12);
  for (const bell of stuck) ctx.fillRect(bell.x - 0.75, bell.y - H - 0.1, 1.5, 0.14);
  if (turn.kind === 'hush') {
    // Arrows that rise from the floor say what to do.
    ctx.lineWidth = 0.09;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let x = 1; x < WORLD.width; x += 2) {
      const rise = (time * 1.6 + hash2(x, 5)) % 1;
      ctx.strokeStyle = `rgba(255,236,180,${(1 - rise) * heat})`;
      const y = FLOOR - 0.3 - rise * 1.1;
      ctx.beginPath();
      ctx.moveTo(x - 0.22, y);
      ctx.lineTo(x, y - 0.22);
      ctx.lineTo(x + 0.22, y);
      ctx.stroke();
    }
    return;
  }
  const height = Math.sin(clamp(turn.left / CHOIR.shockSeconds, 0, 1) * Math.PI);
  for (let i = 0; i < WORLD.width * 2; i++) {
    const x = (i + hash2(i, 2) * 0.6) / 2;
    const up = (0.35 + hash2(i, 7) * 0.4) * height;
    poly(ctx, [[x - 0.16, FLOOR], [x + (hash2(i, 9) - 0.5) * 0.2, FLOOR - up], [x + 0.16, FLOOR]]);
    ctx.fillStyle = i % 2 ? '#fff0c8' : '#ff9a4a';
    ctx.fill();
  }
}

export function drawChoirAttacks(ctx: Ctx, c: Choir, time: number): void {
  drawHotFloor(ctx, c, time);
  for (const note of c.notes) {
    disc(ctx, note.x, note.y, 0.3);
    ctx.fillStyle = 'rgba(255,110,160,0.35)';
    ctx.fill();
    disc(ctx, note.x, note.y, 0.17);
    ctx.fillStyle = '#fff4dc';
    ctx.fill();
    ctx.lineWidth = 0.07;
    ctx.strokeStyle = '#ff4f86';
    ctx.stroke();
  }
}
