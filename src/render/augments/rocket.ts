import { RIG } from '../../config';
import type { ActiveLevel } from '../../data/augments';
import { layerAt } from '../../data/maps';
import { ROCKET, type Flight, type RocketCue } from '../../sim/augments/rocket';
import { stateOf } from '../../sim/augments/level';
import type { Game } from '../../sim/state';
import { box, poly, type Ctx } from '../canvas';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const SHELL = ['#c4c9d4', '#e0b45c', '#6fe0d2'] as const;
const FIRE = ['#ff6a2e', '#ffb04a', '#fff0c0'] as const;
const SMOKE = ['rgba(200,190,215,0.45)', 'rgba(120,108,130,0.45)'] as const;
/** The two boosters, to the sides of the rig. */
const SIDES = [-0.41, 0.41] as const;

/** The flight that is on. A run that has just been won stops in the middle of it, and the rig only falls then. */
const flightOf = (g: Game): Flight | null => (g.status.kind === 'active' ? stateOf(g, 'rocket').flight : null);

/** Which way the rocket flies now, along one of the axes. */
function heading({ rig: { vx, vy } }: Game): readonly [x: number, y: number] {
  return Math.abs(vx) > Math.abs(vy) ? [Math.sign(vx), 0] : [0, Math.sign(vy) || -1];
}

/** A flame that begins at the origin and points down. */
function drawFlame(ctx: Ctx, width: number, length: number, time: number): void {
  const flicker = 0.82 + 0.18 * Math.sin(time * 61 + width * 40);
  FIRE.forEach((color, i) => {
    const share = 1 - i * 0.3;
    ctx.beginPath();
    ctx.moveTo(-width * share, 0);
    ctx.quadraticCurveTo(0, length * flicker * share * 2, width * share, 0);
    ctx.fillStyle = color;
    ctx.fill();
  });
}

/** How long the flame of a booster is: a small one says that it is ready, and a larger one that it waits for the second press. */
function flameLength(g: Game, level: ActiveLevel): number {
  const { again, asked, rest } = stateOf(g, 'rocket');
  if (flightOf(g)) return 0.7 + 0.15 * level;
  if (again > 0 || asked) return 0.3;
  return g.rig.y > 0 && rest >= ROCKET.rest ? 0.1 : 0;
}

function drawBoosters(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void {
  const flight = flightOf(g);
  const [x, y] = heading(g);
  const length = flameLength(g, level);
  if (flight) {
    ctx.save();
    ctx.translate(-x * RIG.halfWidth, y === 0 ? 0.05 : -y * 0.28);
    ctx.rotate(Math.atan2(x, -y)); // The flame points away from where it flies.
    drawFlame(ctx, 0.2, 1.1 + level * 0.25, time);
    ctx.restore();
  }
  ctx.lineWidth = 0.03;
  ctx.lineJoin = 'round';
  for (const side of SIDES) {
    if (length > 0) {
      ctx.save();
      ctx.translate(side, 0.24);
      if (flight && y === 0) ctx.rotate(x * 0.9);
      drawFlame(ctx, 0.065, length, time + side);
      ctx.restore();
    }
    ctx.strokeStyle = INK;
    poly(ctx, [[side - 0.05, 0.14], [side + 0.05, 0.14], [side + 0.085, 0.25], [side - 0.085, 0.25]]);
    ctx.fillStyle = '#4a4356';
    ctx.fill();
    ctx.stroke();
    box(ctx, side - 0.065, -0.14, 0.13, 0.3, SHELL[level - 1] ?? SHELL[0], 0.03);
    poly(ctx, [[side - 0.065, -0.14], [side, -0.27], [side + 0.065, -0.14]]);
    ctx.fillStyle = '#ef6a5b';
    ctx.fill();
    ctx.stroke();
  }
}

/** Light that it leaves behind on its way. */
function drawTrail(ctx: Ctx, g: Game): void {
  const flight = flightOf(g);
  if (!flight) return;
  const { rig: { x, y } } = g;
  const [toX, toY] = heading(g);
  const length = Math.min(5, flight.speed * 0.16);
  const [endX, endY] = [x - toX * length, y - toY * length];
  const glow = ctx.createLinearGradient(x, y, endX, endY);
  glow.addColorStop(0, 'rgba(255,176,74,0.75)');
  glow.addColorStop(1, 'rgba(255,106,46,0)');
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(endX, endY);
  ctx.lineWidth = 0.5;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = glow;
  ctx.stroke();
}

export const ROCKET_LOOK: AugmentLook<RocketCue> = {
  rig: drawBoosters,
  world: drawTrail,
  frame(fx, g, level, dt) {
    const flight = flightOf(g);
    if (!flight) return;
    const { rig: { x, y } } = g;
    const [toX, toY] = heading(g);
    if (Math.random() < dt * 60) {
      fx.burst(x - toX * 0.5, y - toY * 0.5, 1, SMOKE, 0.8, { gravity: -0.5, drag: 1.5, size: 0.09, grow: 0.3, life: 0.7 });
      fx.burst(x - toX * 0.5, y - toY * 0.5, 1, FIRE, 2.4, { gravity: 2, life: 0.3, size: 0.05 });
    }
    if (level < 3 || !flight.breaks || y < 0) return;
    const { light, pebble, dark } = layerAt(g.boss.kind, y);
    fx.burst(x + toX * 0.5, y + toY * 0.5, 2, [light, pebble, dark], 4.5, { life: 0.5 });
  },
  cue(fx, g, cue) {
    const { rig: { x, y } } = g;
    const feet = y + RIG.halfHeight;
    switch (cue.kind) {
      case 'launch':
        fx.burst(x, feet, 26, FIRE, 4.5, { gravity: 1, life: 0.45 });
        fx.burst(x, feet, 14, SMOKE, 2.6, { gravity: -0.6, drag: 2, size: 0.14, grow: 0.4, life: 0.9 });
        fx.addShake(0.15);
        return;
      case 'over': fx.burst(x, feet, cue.isHome ? 14 : 8, cue.isHome ? FIRE : SMOKE, 1.6, { gravity: 0, life: 0.5 }); return;
      case 'blocked': fx.label(x, y - 0.6, cue.why, '#ffd27a', 1.6); return;
      case 'roar': return; // Only a sound. The dust comes in every frame.
      default: {
        const _exhaustive: never = cue;
        return _exhaustive;
      }
    }
  },
};
