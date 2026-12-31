import { WORLD } from '../../config';
import { ORES } from '../../data/ores';
import type { PitchCue } from '../../sim/augments/pitch';
import { isWorthwhile, showsGlow } from '../../sim/pitch';
import { isInShaft, lampDistance, lightOf, litWithoutLamp, sightAt } from '../../sim/sight';
import type { Game } from '../../sim/state';
import { CELL, tileOf } from '../../sim/tiles';
import { getCell } from '../../sim/world';
import { hash2, lerp, pick, smoothstep } from '../../util';
import { makeCanvas, poly, type Ctx } from '../canvas';
import { ECHO, RELIC } from '../pointers';
import type { AugmentLook } from './look';

/** Pixels of the picture of a glow, and how many tiles it covers. */
const PIXELS = 64;
const ORE_TILES = 1.5;
const RARE_TILES = 2.4;
/** The light of the lamp begins to fade this far out, where 1 is its edge. */
const LAMP_FADE = 0.7;
/**
 * How bright the glow is in the light, where the picture of the thing is under it, and in the dark. The lamp of this level
 * lights most of the screen, so a glow in the dark alone would hardly ever show.
 */
const IN_LIGHT = 0.7;
const IN_DARK = 1;
/** For ore that is worth less than usual for its depth. The good ore stands out then. */
const CHEAP = 0.3;
const CAVE = { inside: 'rgba(110,145,215,0.17)', edge: 'rgba(150,185,255,0.24)' } as const;
const LINE = 0.05;
/** Each side of a cell: the cell beyond it, and the line inside the cell along that side. */
const SIDES = [[0, -1, 0, 0, 1, LINE], [0, 1, 0, 1 - LINE, 1, LINE], [-1, 0, 0, 0, LINE, 1], [1, 0, 1 - LINE, 0, LINE, 1]] as const;

/** Each glow is painted once, because the ground can show hundreds of them in every frame. */
const painted = new Map<string, HTMLCanvasElement>();
function glowOf(core: string, color: string, isRare = false): HTMLCanvasElement {
  const name = `${core} ${color} ${isRare}`;
  const known = painted.get(name);
  if (known) return known;
  const { canvas, ctx } = makeCanvas(PIXELS, PIXELS);
  const middle = PIXELS / 2;
  const light = ctx.createRadialGradient(middle, middle, 0, middle, middle, middle);
  for (const [at, tone, alpha] of [[0, core, 'ff'], [0.12, core, 'dd'], [0.3, color, '99'], [0.55, color, '38'], [1, color, '00']] as const) light.addColorStop(at, `${tone}${alpha}`);
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, PIXELS, PIXELS);
  if (isRare) {
    // A star, so that nobody takes it for ore of about the same color.
    poly(ctx, Array.from({ length: 8 }, (_, i) => {
      const [angle, far] = [(i / 8) * Math.PI * 2, middle * (i % 2 === 0 ? 0.9 : 0.14)];
      return [middle + Math.cos(angle) * far, middle + Math.sin(angle) * far] as const;
    }));
    ctx.fillStyle = color;
    ctx.fill();
  }
  painted.set(name, canvas);
  return canvas;
}

const RARE = { relic: RELIC.color, echo: ECHO.color } as const;
/** Voidpearl is too dark to glow in its own color. */
const oreGlow = (index: number): HTMLCanvasElement => { const { light, color, name } = pick(ORES, index); return glowOf(light, name === 'Voidpearl' ? light : color); };

/** The first and the last cell on the screen in each direction, without the sky and the chamber. */
function cellsOn(ctx: Ctx): readonly [x0: number, x1: number, y0: number, y1: number] {
  const { a: tile, e: left, f: top } = ctx.getTransform();
  return [
    Math.max(0, Math.floor(-left / tile)), Math.min(WORLD.width - 1, Math.floor((ctx.canvas.width - left) / tile)),
    Math.max(0, Math.floor(-top / tile)), Math.min(WORLD.soilRows - 1, Math.floor((ctx.canvas.height - top) / tile)),
  ];
}

/**
 * Everything that is open and that the driver has not seen, with a line along the ground around it. As one path, it took the
 * glow from 0.9 to 5.2 ms a frame at 2560 by 1440. The rectangles show no seams, because the light of two halves of a pixel
 * adds up.
 */
function drawCaves(ctx: Ctx, { world }: Game, caves: readonly (readonly [x: number, y: number])[]): void {
  ctx.fillStyle = CAVE.inside;
  for (const [x, y] of caves) ctx.fillRect(x, y, 1, 1);
  ctx.fillStyle = CAVE.edge;
  for (const [x, y] of caves) for (const [dx, dy, left, top, width, height] of SIDES) {
    if (getCell(world, x + dx, y + dy) !== CELL.empty) ctx.fillRect(x + left, y + top, width, height);
  }
}

/** Lets everything that is worth something glow, wherever it is on the screen, and shows the caves in the dark. */
function drawGlow(ctx: Ctx, g: Game, time: number): void {
  if (!showsGlow(g)) return;
  const { world } = g;
  const light = lightOf(g);
  const [x0, x1, y0, y1] = cellsOn(ctx);
  const caves: (readonly [x: number, y: number])[] = [];
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const code = getCell(world, x, y);
      if (code === CELL.soil) continue;
      const tile = tileOf(code);
      const isOre = tile.kind === 'ore';
      if (!isOre && tile.kind !== 'relic' && tile.kind !== 'echo' && tile.kind !== 'empty') continue;
      if (tile.kind === 'empty') {
        if (sightAt(g, x, y, light) === 'unseen') caves.push([x, y]);
        continue;
      }
      const isLit = isInShaft(light, x, y) || litWithoutLamp(g, x, y);
      const dark = isLit ? 0 : smoothstep(LAMP_FADE, 1, lampDistance(g, light, x + 0.5, y + 0.5));
      const beat = 0.85 + 0.15 * Math.sin(time * 2.2 + hash2(x, y) * 7);
      const size = isOre ? ORE_TILES : RARE_TILES;
      ctx.globalAlpha = lerp(IN_LIGHT, IN_DARK, dark) * beat * (isOre && !isWorthwhile(tile.index, y) ? CHEAP : 1);
      ctx.drawImage(tile.kind === 'ore' ? oreGlow(tile.index) : glowOf('#ffffff', RARE[tile.kind], true), x + 0.5 - size / 2, y + 0.5 - size / 2, size, size);
    }
  }
  ctx.globalAlpha = 1;
  drawCaves(ctx, g, caves);
  ctx.restore();
}

/** `src/render/pointers.ts` draws the pointer and the marks on gas, because both go by how large text is on the screen. */
export const PITCH_LOOK: AugmentLook<PitchCue> = { overDark: (ctx, g, _, time) => drawGlow(ctx, g, time) };
