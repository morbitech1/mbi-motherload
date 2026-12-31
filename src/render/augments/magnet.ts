import type { ActiveLevel } from '../../data/augments';
import { ORES } from '../../data/ores';
import { REACH, type MagnetCue } from '../../sim/augments/magnet';
import type { Game } from '../../sim/state';
import { lerp, pick } from '../../util';
import type { Ctx } from '../canvas';
import { paintOreIcon } from '../ores';
import type { AugmentLook } from './look';

const INK = '#1d1626';
const STEEL = '#e8edff';
const PAINT = ['#ef5a4a', '#f2b14a', '#b47bff'] as const;
const FIELD = '#9cc4ff';

/** Seconds that a piece of ore is on its way, and how large it is then. */
const FLIGHT = 0.3;
const PIECE = 0.42;
/** Pixels of its picture. That is enough for the closest zoom. */
const PICTURE = 96;

/** A piece of ore on its way to the rig, or from a full bay to the place of a better one. */
interface Flight { readonly x: number; readonly y: number; readonly ore: number; readonly isBack: boolean; age: number }
const inFlight = new WeakMap<Game, Flight[]>();
const flightsOf = (g: Game): readonly Flight[] => inFlight.get(g) ?? [];

const pictures = new Map<number, HTMLCanvasElement>();
function pictureOf(ore: number): HTMLCanvasElement {
  const picture = pictures.get(ore) ?? paintOreIcon(pick(ORES, ore), PICTURE);
  pictures.set(ore, picture);
  return picture;
}

/** How far the magnet reaches, with waves that run toward the rig. */
function drawField(ctx: Ctx, { rig: { x, y } }: Game, level: ActiveLevel, time: number): void {
  const reach = REACH[level] + 0.5;
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = FIELD;
  ctx.lineWidth = 0.05;
  for (const start of [0, 0.5]) {
    const way = (time * 0.5 + start) % 1;
    ctx.globalAlpha = 0.3 * Math.sin(way * Math.PI);
    ctx.beginPath();
    ctx.arc(0, 0, lerp(reach, 0.5, way), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.3;
  ctx.setLineDash([0.22, 0.28]);
  ctx.beginPath();
  ctx.arc(0, 0, reach, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** It gets faster on its way in, and slower on its way back into the ground. */
function drawFlight(ctx: Ctx, { rig }: Game, { x, y, ore, isBack, age }: Flight): void {
  const t = Math.min(1, age / FLIGHT);
  const near = isBack ? (1 - t) ** 2 : t * t;
  const [atX, atY] = [lerp(x + 0.5, rig.x, near), lerp(y + 0.5, rig.y, near)];
  const behind = Math.max(0, near - 0.25);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = 0.1;
  ctx.globalAlpha = isBack ? 0.25 : 0.6;
  ctx.strokeStyle = pick(ORES, ore).light;
  ctx.beginPath();
  ctx.moveTo(lerp(x + 0.5, rig.x, behind), lerp(y + 0.5, rig.y, behind));
  ctx.lineTo(atX, atY);
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.drawImage(pictureOf(ore), atX - PIECE / 2, atY - PIECE / 2, PIECE, PIECE);
  ctx.restore();
}

/** A horseshoe on the back of the rig. Its ends glow while it pulls. */
function drawMagnet(ctx: Ctx, g: Game, level: ActiveLevel, time: number): void {
  const size = 0.09 + level * 0.015;
  const arm = size * 1.3;
  const horseshoe = (): void => {
    ctx.beginPath();
    ctx.moveTo(-arm, -size);
    ctx.lineTo(0, -size);
    ctx.arc(0, 0, size, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(-arm, size);
  };
  ctx.save();
  ctx.translate(-g.rig.facing * 0.4, 0);
  ctx.scale(g.rig.facing, 1);
  for (const [width, color] of [[0.13, INK], [0.08, pick(PAINT, level - 1)]] as const) {
    horseshoe();
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  const pulls = flightsOf(g).length > 0;
  ctx.lineWidth = 0.08;
  ctx.strokeStyle = pulls && Math.sin(time * 40) > 0 ? FIELD : STEEL;
  for (const y of [-size, size]) {
    ctx.beginPath();
    ctx.moveTo(-arm, y);
    ctx.lineTo(-arm + 0.04, y);
    ctx.stroke();
  }
  ctx.restore();
}

export const MAGNET_LOOK: AugmentLook<MagnetCue> = {
  rig: drawMagnet,
  world(ctx, g, level, time) {
    if (g.rig.y > 0) drawField(ctx, g, level, time);
    for (const flight of flightsOf(g)) drawFlight(ctx, g, flight);
  },
  frame(fx, g, _, dt) {
    const { x, y } = g.rig;
    inFlight.set(g, flightsOf(g).filter((flight) => {
      flight.age += dt;
      if (flight.age < FLIGHT) return true;
      const { color, light } = pick(ORES, flight.ore);
      if (!flight.isBack) fx.burst(x, y, 4, [color, light], 1.8, { gravity: 0, life: 0.3 });
      return false;
    }));
  },
  cue(fx, g, { x, y, ore, out }) {
    const flights: Flight[] = [{ x, y, ore, isBack: false, age: 0 }];
    if (out !== null) {
      flights.push({ x, y, ore: out, isBack: true, age: 0 });
      fx.label(x + 0.5, y + 0.6, `-1 ${pick(ORES, out).name}`, '#c9b9cf', 1.1, 1);
    }
    inFlight.set(g, [...flightsOf(g), ...flights]);
  },
};
