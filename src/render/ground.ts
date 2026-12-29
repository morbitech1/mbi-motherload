import type { BossKind } from '../data/bosses';
import { MAPS } from '../data/maps';
import { ORES, RELICS } from '../data/ores';
import { ROCKS } from '../data/rocks';
import { STRATA, type Stratum } from '../data/strata';
import { makeRng, pick } from '../util';
import { disc, makeCanvas, poly, type Ctx } from './canvas';
import { LOOKS, type Look } from './looks';
import { blots, type Patch } from './looks/look';
import { ORE_VARIANTS, paintEcho, paintOreTile, paintRelic } from './ores';

/** Ground textures repeat every this many tiles. */
export const PATCH = 6;
/** Size of a rounded tunnel corner, as a share of a tile. */
export const CORNER = 0.3;

/** How many pictures there are of each trim of a tunnel. */
const TRIMS = 5;

/** Where the wall of the chamber is in its sheets. */
export const CHAMBER = STRATA.length;

/** Pictures for each layer of ground. Each one is painted when somebody first asks for it, so a new map is there at once. */
export class Sheets<T> {
  private readonly painted: T[] = [];
  constructor(private readonly paint: (index: number) => T) {}
  at(index: number): T { return (this.painted[index] ??= this.paint(index)); }
}

/** What depends on the map. */
interface LayerSprites {
  readonly map: BossKind;
  readonly soil: Sheets<HTMLCanvasElement>;
  /** With one more for the chamber, where nothing may look like a part of the boss. */
  readonly wall: Sheets<HTMLCanvasElement>;
  /** Rounded inside corners for tunnels: top-left, top-right, bottom-right, bottom-left. */
  readonly corners: Sheets<readonly HTMLCanvasElement[]>;
  readonly floor: Sheets<readonly HTMLCanvasElement[]>;
  readonly ceiling: Sheets<readonly HTMLCanvasElement[]>;
}

/** What looks the same on every map, so that players know it again. */
interface ThingSprites {
  readonly ores: readonly (readonly HTMLCanvasElement[])[];
  readonly relics: readonly HTMLCanvasElement[];
  readonly echo: HTMLCanvasElement;
  /** By rock index, then variant. */
  readonly rocks: readonly (readonly HTMLCanvasElement[])[];
  readonly magma: HTMLCanvasElement;
  readonly glow: HTMLCanvasElement;
}

export interface GroundSprites extends LayerSprites, ThingSprites { readonly tile: number }

/** Runs a painter at every wrapped offset, so shapes that cross an edge continue on the other side. */
function wrapped(ctx: Ctx, size: number, x: number, y: number, r: number, paint: (x: number, y: number) => void): void {
  for (const ox of [-size, 0, size]) {
    for (const oy of [-size, 0, size]) {
      if (x + ox + r < 0 || x + ox - r > size || y + oy + r < 0 || y + oy - r > size) continue;
      ctx.save();
      paint(x + ox, y + oy);
      ctx.restore();
    }
  }
}

function paintPatch(layer: Stratum, tile: number, seed: number, wall: 'plain' | 'marked' | null, look: Look): HTMLCanvasElement {
  const size = PATCH * tile;
  const { canvas, ctx } = makeCanvas(size, size);
  ctx.fillStyle = wall ? layer.wall : layer.base;
  ctx.fillRect(0, 0, size, size);
  const patch: Patch = {
    ctx, side: PATCH, layer, rng: makeRng(seed),
    stamp: (x, y, reach, paint) => wrapped(ctx, size, x * tile, y * tile, reach * tile, (px, py) => {
      ctx.translate(px, py);
      ctx.scale(tile, tile);
      paint();
    }),
  };
  if (wall) {
    blots(patch, layer.wallLight, 60, 0.14, 0.5, 0.5);
    blots(patch, '#000000', 40, 0.12, 0.4, 0.16);
    if (wall === 'marked') look.wallMarks(patch);
  } else look.soil(patch);
  return canvas;
}

/** A few pictures of what lies on the floor of a tunnel or hangs from its ceiling, each for one open tile. */
function paintTrim(layer: Stratum, tile: number, seed: number, paint: Look['floor']): readonly HTMLCanvasElement[] {
  if (!paint) return [];
  return Array.from({ length: TRIMS }, (_, i) => {
    const { canvas, ctx } = makeCanvas(tile, tile);
    ctx.scale(tile, tile);
    paint(ctx, makeRng(seed + i), layer);
    return canvas;
  });
}

function paintCorners(s: Stratum, tile: number): HTMLCanvasElement[] {
  const r = tile * CORNER;
  return [0, 1, 2, 3].map((turn) => {
    const { canvas, ctx } = makeCanvas(r, r);
    ctx.translate(r / 2, r / 2);
    ctx.rotate((turn * Math.PI) / 2);
    ctx.translate(-r / 2, -r / 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(r, 0);
    ctx.arc(r, r, r, -Math.PI / 2, Math.PI, true);
    ctx.closePath();
    ctx.fillStyle = s.base;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(r, r, r, -Math.PI / 2, Math.PI, true);
    ctx.lineWidth = Math.max(1, tile * 0.045);
    ctx.strokeStyle = s.light;
    ctx.stroke();
    return canvas;
  });
}

function paintBoulder(tile: number, variant: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(tile, tile);
  const rng = makeRng(900 + variant);
  const c = tile / 2;
  const outline = Array.from({ length: 9 }, (_, i): [number, number] => {
    const a = (i / 9) * Math.PI * 2 + 0.2;
    const d = tile * (0.42 + rng() * 0.07);
    return [c + Math.cos(a) * d, c + Math.sin(a) * d];
  });
  poly(ctx, outline);
  ctx.fillStyle = '#6f7280';
  ctx.fill();
  ctx.save();
  ctx.clip();
  poly(ctx, [[0, 0], [tile, 0], [tile * 0.72, tile * 0.34], [tile * 0.3, tile * 0.42], [0, tile * 0.7]]);
  ctx.fillStyle = '#9498a8';
  ctx.fill();
  poly(ctx, [[tile, tile * 0.3], [tile, tile], [tile * 0.25, tile], [tile * 0.62, tile * 0.68]]);
  ctx.fillStyle = '#4b4e5a';
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = tile * 0.05;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#25262e';
  poly(ctx, outline);
  ctx.stroke();
  ctx.lineWidth = tile * 0.03;
  ctx.beginPath();
  ctx.moveTo(tile * (0.35 + rng() * 0.1), tile * 0.4);
  ctx.lineTo(tile * 0.5, tile * 0.56);
  ctx.lineTo(tile * (0.44 + rng() * 0.12), tile * 0.74);
  ctx.stroke();
  return canvas;
}

/** Flat plates of dark iron with rust between them. */
function paintIronstone(tile: number, variant: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(tile, tile);
  const rng = makeRng(940 + variant);
  ctx.lineJoin = 'round';
  ctx.lineWidth = tile * 0.045;
  ctx.strokeStyle = '#1f1614';
  for (let i = 0; i < 3; i++) {
    const y = tile * (0.06 + i * 0.3);
    const inset = tile * (0.04 + rng() * 0.09);
    ctx.beginPath();
    ctx.roundRect(inset, y, tile - inset * 2 - tile * rng() * 0.06, tile * 0.29, tile * 0.07);
    ctx.fillStyle = ['#5d5a63', '#716d78', '#4c4952'][i] ?? '#5d5a63';
    ctx.fill();
    ctx.fillStyle = '#b5623a';
    ctx.fillRect(inset + tile * 0.06, y + tile * 0.2, tile * (0.4 + rng() * 0.35), tile * 0.045);
    ctx.stroke();
    for (const x of [0.2, 0.8]) {
      disc(ctx, tile * x, y + tile * 0.1, tile * 0.035);
      ctx.fillStyle = '#d9b9a0';
      ctx.fill();
    }
  }
  return canvas;
}

/** Sharp black glass with a cold edge light. */
function paintObsidian(tile: number, variant: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(tile, tile);
  const t = tile;
  if (variant % 2) { ctx.translate(t, 0); ctx.scale(-1, 1); }
  const lean = variant * 0.03;
  const shards: [readonly (readonly [number, number])[], string][] = [
    [[[0.04, 0.95], [0.12, 0.36], [0.34, 0.12 + lean], [0.42, 0.95]], '#1c1a2c'],
    [[[0.3, 0.96], [0.4, 0.2], [0.62, 0.03], [0.74, 0.5], [0.7, 0.96]], '#2a2742'],
    [[[0.6, 0.96], [0.68, 0.42 - lean], [0.88, 0.22], [0.97, 0.95]], '#15131f'],
  ];
  ctx.lineJoin = 'round';
  for (const [points, color] of shards) {
    poly(ctx, points.map(([x, y]): [number, number] => [x * t, y * t]));
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = t * 0.04;
    ctx.strokeStyle = '#7fd4e8';
    ctx.stroke();
  }
  ctx.lineWidth = t * 0.035;
  ctx.strokeStyle = '#e4fbff';
  ctx.beginPath();
  ctx.moveTo(t * 0.46, t * 0.62);
  ctx.lineTo(t * 0.58, t * 0.18);
  ctx.moveTo(t * 0.17, t * 0.72);
  ctx.lineTo(t * 0.27, t * 0.34);
  ctx.stroke();
  return canvas;
}

/** A heavy pale block, split by veins of gold. */
function paintCrownrock(tile: number, variant: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(tile, tile);
  const t = tile;
  const block: readonly (readonly [number, number])[] = [
    [0.2, 0.04], [0.8, 0.04], [0.97, 0.3], [0.97, 0.75], [0.78, 0.97], [0.2, 0.97], [0.03, 0.72], [0.03, 0.28],
  ];
  const outline = block.map(([x, y]): [number, number] => [x * t, y * t]);
  if (variant % 2) { ctx.translate(t, 0); ctx.scale(-1, 1); }
  poly(ctx, outline);
  ctx.fillStyle = '#cfc3ae';
  ctx.fill();
  ctx.save();
  ctx.clip();
  poly(ctx, [[0, 0], [t, 0], [t * 0.7, t * 0.28], [t * 0.26, t * 0.34], [0, t * 0.6]]);
  ctx.fillStyle = '#f1e8d6';
  ctx.fill();
  poly(ctx, [[t, t * 0.3], [t, t], [t * 0.3, t], [t * 0.68, t * 0.7]]);
  ctx.fillStyle = '#93866f';
  ctx.fill();
  ctx.lineJoin = 'round';
  const bend = 0.44 + variant * 0.05;
  for (const [width, color] of [[0.1, '#7a4a12'], [0.055, '#ffc24d']] as const) {
    ctx.beginPath();
    ctx.moveTo(0, t * 0.4);
    ctx.lineTo(t * bend, t * 0.55);
    ctx.lineTo(t, t * 0.38);
    ctx.moveTo(t * bend, t * 0.55);
    ctx.lineTo(t * 0.56, t);
    ctx.lineWidth = t * width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  ctx.restore();
  poly(ctx, outline);
  ctx.lineJoin = 'round';
  ctx.lineWidth = t * 0.06;
  ctx.strokeStyle = '#33241b';
  ctx.stroke();
  return canvas;
}

function paintRock(index: number, tile: number, variant: number): HTMLCanvasElement {
  const paint = pick([paintBoulder, paintIronstone, paintObsidian, paintCrownrock], index);
  return paint(tile, variant);
}

function paintMagma(tile: number): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(tile, tile);
  ctx.beginPath();
  ctx.roundRect(tile * 0.06, tile * 0.06, tile * 0.88, tile * 0.88, tile * 0.3);
  ctx.fillStyle = '#3a0d08';
  ctx.fill();
  const g = ctx.createRadialGradient(tile / 2, tile / 2, tile * 0.05, tile / 2, tile / 2, tile * 0.5);
  g.addColorStop(0, '#ffe08a');
  g.addColorStop(0.45, '#ff8a2a');
  g.addColorStop(1, '#c22a10');
  ctx.beginPath();
  ctx.roundRect(tile * 0.13, tile * 0.13, tile * 0.74, tile * 0.74, tile * 0.24);
  ctx.fillStyle = g;
  ctx.fill();
  const rng = makeRng(77);
  ctx.fillStyle = 'rgba(70,14,6,0.75)';
  for (let i = 0; i < 7; i++) {
    ctx.beginPath();
    ctx.ellipse(tile * (0.22 + rng() * 0.56), tile * (0.22 + rng() * 0.56), tile * (0.05 + rng() * 0.07), tile * 0.035, rng() * 3, 0, 7);
    ctx.fill();
  }
  return canvas;
}

function paintGlow(): HTMLCanvasElement {
  const { canvas, ctx } = makeCanvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.28)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = '#ff7a2e';
  ctx.fillRect(0, 0, 128, 128);
  return canvas;
}

/** Paints one item at a time and stops after each. */
function* paintEach<T, R>(items: readonly T[], paint: (item: T, index: number) => R): Generator<void, R[], void> {
  const painted: R[] = [];
  for (const [index, item] of items.entries()) {
    painted.push(paint(item, index));
    yield;
  }
  return painted;
}

function layerSprites(map: BossKind, tile: number): LayerSprites {
  const look = LOOKS[map];
  const layer = (index: number): Stratum => pick(MAPS[map].layers, index);
  return {
    map,
    soil: new Sheets((i) => paintPatch(layer(i), tile, 100 + i, null, look)),
    wall: new Sheets((i) => paintPatch(layer(i), tile, 200 + i, i === CHAMBER ? 'plain' : 'marked', look)),
    corners: new Sheets((i) => paintCorners(layer(i), tile)),
    floor: new Sheets((i) => paintTrim(layer(i), tile, 300 + i * TRIMS, look.floor)),
    ceiling: new Sheets((i) => paintTrim(layer(i), tile, 400 + i * TRIMS, look.ceiling)),
  };
}

/** The same sprites with the ground of another map. */
export const withMap = (sprites: GroundSprites, map: BossKind): GroundSprites => ({ ...sprites, ...layerSprites(map, sprites.tile) });

/** Paints the layers that nobody has asked for yet, so that the game never stops for one on the way down. */
export function* paintLayers(sprites: GroundSprites): Generator<void, GroundSprites, void> {
  for (let i = 0; i < STRATA.length; i++) {
    for (const sheets of [sprites.soil, sprites.wall, sprites.corners, sprites.floor, sprites.ceiling]) {
      sheets.at(i);
      yield;
    }
  }
  sprites.wall.at(CHAMBER);
  return sprites;
}

function* paintThings(tile: number): Generator<void, ThingSprites, void> {
  return {
    ores: yield* paintEach(ORES, (ore) => Array.from({ length: ORE_VARIANTS }, (_, v) => paintOreTile(ore, tile, v))),
    relics: yield* paintEach(RELICS, (_, i) => paintRelic(i, tile)),
    echo: paintEcho(tile),
    rocks: yield* paintEach(ROCKS, (_, i) => [0, 1, 2].map((v) => paintRock(i, tile, v))),
    magma: paintMagma(tile),
    glow: paintGlow(),
  };
}

/** Painting everything takes long enough to stop the game for a moment, so this does it in small parts. */
export function* paintGroundSprites(tile: number, map: BossKind): Generator<void, GroundSprites, void> {
  return yield* paintLayers({ tile, ...layerSprites(map, tile), ...(yield* paintThings(tile)) });
}

/** Sprites that are ready at once, apart from the layers that nobody has asked for. */
export function buildGroundSprites(tile: number, map: BossKind = 'keeper'): GroundSprites {
  const painting = paintThings(tile);
  for (;;) {
    const step = painting.next();
    if (step.done) return { tile, ...layerSprites(map, tile), ...step.value };
  }
}

/** The stratum for a row, and how far the next one has faded in over the last rows. */
export function blendAt(row: number): { index: number; next: number; amount: number } {
  let index = 0;
  STRATA.forEach((s, i) => { if (row >= s.fromRow) index = i; });
  const next = Math.min(index + 1, STRATA.length - 1);
  const gap = pick(STRATA, next).fromRow - row;
  const amount = next === index || gap > 8 ? 0 : 1 - gap / 9;
  return { index, next, amount };
}
