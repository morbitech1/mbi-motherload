import { WORLD } from '../config';
import { KEEPER, LANE, LONG_SPINES, PAST_MIDDLE, rubbleAt, shellAt, SIDE_OUT, SIDE_UP, type Keeper } from '../sim/keeper';
import { hash2 } from '../util';
import { disc, poly, type Ctx } from './canvas';

const INK = '#1a0f20';
const FLOOR = WORLD.soilRows + WORLD.chamberRows;
/** Its legs stretch this far below it in a jump. Higher up, the feet leave the floor. */
const LEGS = KEEPER.halfHeight + 2.4;

function crystal(ctx: Ctx, x: number, y: number, h: number, w: number, lean: number, hot: boolean): void {
  poly(ctx, [[x - w, y], [x - w * 0.8 + lean * 0.5, y - h * 0.6], [x + lean, y - h], [x + lean * 0.5, y]]);
  ctx.fillStyle = hot ? '#fff0c8' : '#ffb3cb';
  ctx.fill();
  poly(ctx, [[x + lean * 0.5, y], [x + lean, y - h], [x + w * 0.9 + lean * 0.5, y - h * 0.55], [x + w, y]]);
  ctx.fillStyle = hot ? '#ff9a4a' : '#d93a72';
  ctx.fill();
}

/** The edge of the shell that the spines are about to come out of. */
function glowBack(ctx: Ctx, side: number, time: number): void {
  const { halfWidth: hw, halfHeight: hh } = KEEPER;
  ctx.save();
  ctx.beginPath();
  ctx.rect(side > 0 ? -PAST_MIDDLE : -hw * 1.2, -hh * 2, side === 0 ? hw * 2.4 : hw * 1.2 + PAST_MIDDLE, hh * 2.4);
  ctx.clip();
  for (const [width, alpha] of [[0.7, 0.3], [0.34, 0.6]] as const) {
    ctx.beginPath();
    ctx.ellipse(0, 0.35, hw * 0.96, hh * 1.2, 0, Math.PI, 0);
    ctx.lineWidth = width;
    ctx.strokeStyle = `rgba(255,190,80,${alpha + 0.2 * Math.sin(time * 26)})`;
    ctx.stroke();
  }
  ctx.restore();
}

/** Where the outermost spines begin, seen from the middle of the Keeper. */
const RIM = { x: 1.95, y: -0.75 } as const;
/** Angles over the horizon at which they stick out. */
const FAN = [0.1, 0.42, 0.75, 1.05] as const;

/** The spines at the edges of its back. They stick out as far and as high as they reach, so they fill the space beside it. */
function drawFan(ctx: Ctx, isOut: boolean, time: number): void {
  const [out, up] = [KEEPER.halfWidth + SIDE_OUT - RIM.x, KEEPER.halfHeight + SIDE_UP + RIM.y];
  // Pale ones show how far they get, before they are there.
  if (!isOut) ctx.globalAlpha = 0.55 + 0.2 * Math.sin(time * 26);
  for (const side of [-1, 1] as const) {
    for (const angle of FAN) {
      ctx.save();
      ctx.translate(side * RIM.x, RIM.y);
      ctx.rotate(side * (Math.PI / 2 - angle));
      crystal(ctx, 0, 0, Math.min(out / Math.cos(angle), up / Math.sin(angle)), 0.17, 0, true);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
}

/** Dust that falls in a lane, down to the shell or past it to the floor. The rocks come after it. */
function drawDust(ctx: Ctx, k: Keeper, x: number, top: number, time: number): void {
  const bottom = shellAt(k, x).find(({ left, right }) => x > left && x < right)?.top ?? FLOOR;
  if (top >= bottom) return;
  const half = LANE / 2 - 0.12;
  ctx.fillStyle = 'rgba(226,196,150,0.2)';
  ctx.fillRect(x - half, top, half * 2, bottom - top);
  const rows = bottom - WORLD.soilRows;
  for (let i = 0; i < 26; i++) {
    const speed = 7 + hash2(i, 5) * 6;
    const y = WORLD.soilRows + ((hash2(i, 6) * rows + time * speed) % rows);
    if (y < top) continue;
    const size = 0.05 + hash2(i, 7) * 0.09;
    const column = x + (hash2(i, 8) - 0.5) * half * 1.8;
    ctx.fillStyle = i % 3 ? 'rgba(240,214,170,0.85)' : 'rgba(150,108,120,0.95)';
    ctx.fillRect(column - size / 2, Math.max(top, y - size * 5), size, Math.min(size * 5, y - top));
  }
  // It piles up where it lands.
  ctx.beginPath();
  ctx.ellipse(x, bottom, half * 1.1, 0.16 + 0.05 * Math.sin(time * 30), 0, Math.PI, 0);
  ctx.fillStyle = 'rgba(226,196,150,0.75)';
  ctx.fill();
}

/** The shape of its back, again and again on the way up: that is where it goes. */
function drawLeapPath(ctx: Ctx, k: Keeper, time: number): void {
  const { halfWidth: hw, halfHeight: hh } = KEEPER;
  const back = k.y - hh;
  const rows = back - WORLD.soilRows;
  for (let i = 0; i < 4; i++) {
    const up = (i / 4 + time * 1.1) % 1;
    const y = back - 0.4 - up * rows;
    for (const [width, color] of [[0.34, 'rgba(26,15,32,0.5)'], [0.17, 'rgba(190,236,255,0.95)']] as const) {
      ctx.globalAlpha = Math.min(1, (1 - up) * 1.6);
      ctx.beginPath();
      ctx.ellipse(k.x, y + hh, hw * 0.94, hh, 0, Math.PI * 1.08, Math.PI * 1.92);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

/** An old mining rig on four legs, grown over with heartstone. */
export function drawKeeper(ctx: Ctx, k: Keeper, time: number): void {
  const { halfWidth: hw, halfHeight: hh } = KEEPER;
  const fallen = k.mode === 'fallen';
  const { attack } = k;
  const winding = attack.kind === 'windup' ? attack.next : null;
  const spinesOut = attack.kind === 'spines';
  /** The half that the spines come out of, or 0 for the whole back. */
  const side = (attack.kind === 'spines' || (attack.kind === 'windup' && attack.next === 'spines') ? attack.side : undefined) ?? 0;
  ctx.save();
  ctx.translate(k.x, k.y);
  if (winding) ctx.translate(Math.sin(time * 70) * 0.04, 0);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = INK;

  // Legs reach the floor even while the body jumps.
  const floor = Math.min(FLOOR - k.y, LEGS);
  /** From 0 to 1, while it gathers itself for a leap. */
  const crouch = Math.max(0, hh - floor) * 2;
  // It stamps to bring the ceiling down.
  const walk = k.mode === 'fighting' && attack.kind === 'stalk' ? time * 6 : winding === 'rubble' ? time * 22 : 0;
  for (const [i, x] of [-1.9, -1.1, 1.1, 1.9].entries()) {
    const lift = Math.max(0, Math.sin(walk + i * 1.7)) * 0.25;
    const footX = x * (fallen ? 1.45 : 1.2 + crouch * 0.2);
    const kneeY = fallen ? 0.9 : 0.15 - crouch * 0.75;
    for (const [width, color] of [[0.36, INK], [0.24, '#7d4a3a']] as const) {
      ctx.beginPath();
      ctx.moveTo(x * 0.6, 0.5);
      ctx.lineTo(x * (1.25 + crouch * 0.25), kneeY - lift);
      ctx.lineTo(footX, floor - 0.1 - lift);
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      ctx.stroke();
    }
  }
  ctx.strokeStyle = INK;

  // Rusted beetle shell, the same outline as the player's rig.
  const body = (): void => {
    ctx.beginPath();
    ctx.moveTo(-hw * 0.92, 0.95);
    ctx.bezierCurveTo(-hw * 1.05, -0.8, -hw * 0.6, -hh * 0.98, 0, -hh * 0.98);
    ctx.bezierCurveTo(hw * 0.6, -hh * 0.98, hw * 1.05, -0.8, hw * 0.92, 0.95);
    ctx.closePath();
  };
  body();
  ctx.fillStyle = k.hurtFlash > 0 ? '#f7c2b0' : '#8d5140';
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(40,18,30,0.4)';
  ctx.fillRect(-hw, 0.45, hw * 2, 0.7);
  ctx.fillStyle = 'rgba(242,230,207,0.5)';
  ctx.fillRect(-hw, 0.3, hw * 2, 0.15);
  for (let i = 0; i < 16; i++) {
    ctx.beginPath();
    ctx.ellipse((hash2(i, 1) - 0.5) * hw * 2, (hash2(i, 2) - 0.6) * hh * 1.6, 0.12 + hash2(i, 3) * 0.24, 0.1, hash2(i, 4) * 3, 0, 7);
    ctx.fillStyle = i % 3 ? 'rgba(60,24,24,0.4)' : 'rgba(215,130,80,0.45)';
    ctx.fill();
  }
  ctx.restore();
  body();
  ctx.lineWidth = 0.11;
  ctx.stroke();
  for (let i = -4; i <= 4; i++) {
    disc(ctx, i * 0.46, 0.7, 0.05);
    ctx.fillStyle = INK;
    ctx.fill();
  }

  // Cabin.
  const cabin = k.facing * 1.05;
  disc(ctx, cabin, -0.35, 0.5);
  ctx.fillStyle = fallen ? '#ffe3a1' : winding || spinesOut ? '#ffcf5a' : '#ff4f86';
  ctx.fill();
  if (!fallen) {
    disc(ctx, cabin, -0.35, 0.2 + Math.sin(time * 3) * 0.04);
    ctx.fillStyle = '#fff4dc';
    ctx.fill();
  } else {
    // Quill, waving.
    disc(ctx, cabin, -0.05, 0.24);
    ctx.fillStyle = '#4b6a8a';
    ctx.fill();
    disc(ctx, cabin, -0.38, 0.17);
    ctx.fillStyle = '#c98f6b';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(cabin + 0.18, -0.1);
    ctx.lineTo(cabin + 0.34, -0.42 + Math.sin(time * 6) * 0.08);
    ctx.lineWidth = 0.09;
    ctx.strokeStyle = '#c98f6b';
    ctx.stroke();
    ctx.strokeStyle = INK;
  }
  disc(ctx, cabin, -0.35, 0.5);
  ctx.lineWidth = 0.12;
  ctx.stroke();

  // Heartstone growth on the back.
  if (!fallen) {
    const isGlowing = winding === 'spines' || spinesOut;
    if (isGlowing) glowBack(ctx, side, time);
    if (isGlowing && side === 0) drawFan(ctx, spinesOut, time);
    for (let i = 0; i < 9; i++) {
      const t = (i - 4) / 4.4;
      const x = t * hw * 0.88;
      const hot = isGlowing && (side === 0 || x * side > -PAST_MIDDLE);
      // What stays in lies flat, so half a back looks different from a whole one.
      const reach = hot ? (spinesOut ? 0.65 : 0.42) : side !== 0 || winding === 'leap' ? 0.02 : 0.24;
      const y = -hh * 0.98 * Math.sqrt(Math.max(0, 1 - t * t * 0.85)) + 0.18;
      const long = y + hh + LONG_SPINES - hash2(i, 9) * 0.3;
      if (hot && side !== 0 && !spinesOut) {
        // On half its back they get long. Pale ones show how far, before they are there.
        ctx.globalAlpha = 0.55 + 0.2 * Math.sin(time * 26);
        crystal(ctx, x, y, long, 0.17, t * 0.2, true);
        ctx.globalAlpha = 1;
      }
      crystal(ctx, x, y, hot && side !== 0 && spinesOut ? long : 0.3 + reach * (0.9 + hash2(i, 9) * 0.5), 0.17, t * 0.2, hot);
    }
  }
  for (const [x, y, h] of [[-1.7, 0.75, 0.7], [-0.4, 0.85, 0.5], [1.75, 0.8, 0.6]] as const) {
    crystal(ctx, x, y, fallen ? h * 0.4 : h, 0.2, x * 0.1, false);
  }
  ctx.restore();
}

export function drawKeeperAttacks(ctx: Ctx, k: Keeper, time: number): void {
  if (k.attack.kind === 'windup') {
    if (k.attack.next === 'leap') drawLeapPath(ctx, k, time);
    if (k.attack.next === 'rubble') for (const x of rubbleAt(k, k.attack.free)) drawDust(ctx, k, x, WORLD.soilRows, time);
  }
  // Up to two rocks fall in each lane. The dust goes on until the last one has.
  const last = new Map(k.rocks.filter(({ dusty }) => dusty).map(({ x, y }) => [x, y]));
  for (const [x, y] of last) drawDust(ctx, k, x, y, time);
  for (const s of k.shards) {
    ctx.save();
    ctx.translate(s.x, s.y);
    ctx.rotate(Math.atan2(s.vy, s.vx));
    poly(ctx, [[0.34, 0], [0, -0.12], [-0.24, 0], [0, 0.12]]);
    ctx.fillStyle = '#ffd0df';
    ctx.fill();
    ctx.lineWidth = 0.05;
    ctx.strokeStyle = '#ff4f86';
    ctx.stroke();
    ctx.restore();
  }
  for (const w of k.waves) {
    for (let i = 0; i < 4; i++) {
      const x = w.x - w.dir * i * 0.24;
      const h = (0.8 - i * 0.17) * (0.85 + 0.15 * Math.sin(time * 40 + i));
      crystal(ctx, x, FLOOR, h, 0.12, w.dir * 0.12, true);
    }
  }
  for (const r of k.rocks) {
    if (r.warn > 0) {
      if (r.dusty) continue;
      ctx.fillStyle = `rgba(255,140,90,${0.12 + 0.08 * Math.sin(time * 24)})`;
      ctx.fillRect(r.x - 0.35, WORLD.soilRows, 0.7, WORLD.chamberRows);
      continue;
    }
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.y * 0.8);
    poly(ctx, [[-0.35, -0.1], [-0.1, -0.36], [0.3, -0.24], [0.36, 0.14], [0.05, 0.36], [-0.3, 0.22]]);
    ctx.fillStyle = '#734a7c';
    ctx.fill();
    ctx.lineWidth = 0.07;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.restore();
  }
}

/** The moon's heart, set in the back wall of the chamber. */
export function drawHeart(ctx: Ctx, time: number): void {
  const beat = Math.pow(Math.max(0, Math.sin(time * 2.4)), 6);
  const x = WORLD.width / 2;
  const y = WORLD.soilRows + 5.2;
  const r = 2.6 + beat * 0.18;
  const glow = ctx.createRadialGradient(x, y, 0.4, x, y, r * 3.4);
  glow.addColorStop(0, `rgba(255,110,150,${0.5 + beat * 0.25})`);
  glow.addColorStop(1, 'rgba(255,60,110,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(x - r * 3.4, WORLD.soilRows, r * 6.8, WORLD.chamberRows);
  const faces: [readonly (readonly [number, number])[], string][] = [
    [[[0, -1], [-0.72, -0.45], [-0.15, -0.05]], '#ff9dbb'],
    [[[0, -1], [0.7, -0.5], [-0.15, -0.05]], '#ff6b98'],
    [[[-0.72, -0.45], [-0.8, 0.35], [-0.15, -0.05]], '#e2437a'],
    [[[-0.8, 0.35], [0, 1], [-0.15, -0.05]], '#b92a5f'],
    [[[0.7, -0.5], [0.82, 0.3], [-0.15, -0.05]], '#d63a70'],
    [[[0.82, 0.3], [0, 1], [-0.15, -0.05]], '#8f1c49'],
  ];
  ctx.globalAlpha = 0.8;
  for (const [points, color] of faces) {
    poly(ctx, points.map(([px, py]): [number, number] => [x + px * r, y + py * r]));
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}
