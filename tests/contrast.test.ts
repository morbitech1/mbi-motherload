// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { BOSS_KINDS, type BossKind } from '../src/data/bosses';
import { MAPS } from '../src/data/maps';
import { ORES, RELICS } from '../src/data/ores';
import { ROCKS } from '../src/data/rocks';
import { STRATA, type Stratum } from '../src/data/strata';
import { DARK } from '../src/render/fog';
import { buildGroundSprites, withMap } from '../src/render/ground';
import { GAS } from '../src/render/terrain';
import { contextOf, recordDrawing } from './recorder';

type Color = readonly [number, number, number];
interface Thing { readonly name: string; readonly from: number; readonly to: number; readonly colors: readonly Color[] }

/** Red, green, blue, and how much of it, from 0 to 1. */
const partsOf = (text: string): number[] =>
  (text.startsWith('#') ? [1, 3, 5].map((i) => parseInt(text.slice(i, i + 2), 16)) : (text.match(/[\d.]+/g) ?? []).map(Number));

/** Oklab, where the distance between two colors is about how different they look. With `under`, the first one is see-through and lies on it. */
function colorOf(text: string, under = '#000000', alpha = partsOf(text)[3] ?? 1): Color {
  const below = partsOf(under);
  const [r = NaN, g = NaN, b = NaN] = partsOf(text).slice(0, 3).map((part, i) => (below[i] ?? NaN) + (part - (below[i] ?? NaN)) * alpha).map((part) => (part <= 10 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const distance = (a: Color, b: Color): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Every solid color that something is painted with. */
const paintsOf = (canvas: HTMLCanvasElement): Color[] =>
  [...new Set(contextOf(canvas).calls.map(({ style }) => style))].flatMap((style) => (typeof style === 'string' && style.startsWith('#') ? [colorOf(style)] : []));

recordDrawing();

/** Everything that a driver has to find or to avoid, with the rows where it is. */
function things(): readonly Thing[] {
  const sprites = buildGroundSprites(48);
  const last = WORLD.soilRows - 1;
  const first = (pictures: readonly HTMLCanvasElement[] | undefined): Color[] => paintsOf(pictures?.[0] ?? document.createElement('canvas'));
  return [
    ...ORES.map(({ name, rows }, i) => ({ name, from: rows[0], to: rows[2], colors: first(sprites.ores[i]) })),
    ...RELICS.map(({ name, rows }, i) => ({ name, from: rows[0], to: rows[1], colors: first(sprites.relics.slice(i)) })),
    ...ROCKS.map(({ name, firstRow }, i) => ({ name, from: firstRow, to: last, colors: first(sprites.rocks[i]) })),
    { name: 'magma', from: 205, to: last, colors: ['#ffe08a', '#ff8a2a', '#c22a10', '#3a0d08'].map((color) => colorOf(color)) },
    { name: 'echo', from: 1, to: last, colors: first([sprites.echo]) },
    { name: 'the edge of the light', from: 0, to: last, colors: [colorOf(DARK)] },
    // These are over the ground or over a cave.
    ...['#4fd1b5', '#f2b14a', '#ef4a4a', '#ffd45e', '#c9b2ff'].map((color) => ({ name: `an arrow in ${color}`, from: 0, to: last, colors: [colorOf(color)] })),
  ];
}

/** What a boss or its warnings are painted with, on the wall of the chamber. */
const WARNINGS = ['#ef4a4a', '#ffcf5a', '#ff4f86', '#ffb3cb', '#e85f92', '#ffe9f1', '#ffc46e', '#ffb08a', '#ff8f80', '#c9bfae'];
/** The first row with gas. */
const GAS_FROM = 262;
/** The colors count here without their size, so a smaller difference than this says nothing. */
const EXACT = 0.98;
/**
 * The two deepest layers of the Mirror Flats are gray, and so are the Silent bell and the dark at the edge of the light.
 * A lighter ground would hide the bell, and a darker one the edge. So these two may stand out this much less there. All
 * ore, rock, magma, and gas has to stand out as much as anywhere else.
 */
const GRAY = { least: 0.955, firstLayer: 4, names: ['Silent bell', 'the edge of the light'] } as const;

const isIn = ({ from, to }: Pick<Thing, 'from' | 'to'>, index: number): boolean => to >= (STRATA[index]?.fromRow ?? 0) && from < (STRATA[index + 1]?.fromRow ?? WORLD.soilRows);
/** How much something stands out from the ground of a layer: how far its colors are from it, on average. */
const standsOut = ({ colors }: Pick<Thing, 'colors'>, ground: string): number => colors.reduce((sum, color) => sum + distance(color, colorOf(ground)), 0) / colors.length;

describe('the ground of each map', () => {
  it('lets everything in it stand out at least as much as the Old Claim does', () => {
    const misses: string[] = [];
    for (const thing of things()) {
      expect(thing.colors.length, thing.name).toBeGreaterThan(0);
      const least = Math.min(...STRATA.filter((_, i) => isIn(thing, i)).map(({ base }) => standsOut(thing, base)));
      for (const kind of BOSS_KINDS) for (const [i, layer] of MAPS[kind].layers.entries()) {
        const now = standsOut(thing, layer.base);
        const isGray = kind === 'understudy' && i >= GRAY.firstLayer && GRAY.names.some((name) => name === thing.name);
        if (isIn(thing, i) && now < least * (isGray ? GRAY.least : EXACT)) misses.push(`${thing.name} in ${layer.name}: ${now.toFixed(3)} instead of ${least.toFixed(3)}`);
      }
    }
    expect(misses).toEqual([]);
  });

  it('shows the faint bubbles of gas as well as the Old Claim does, on the ground and beside its pebbles', () => {
    const gas = { from: GAS_FROM, to: WORLD.soilRows - 1 };
    const old = buildGroundSprites(48);
    /** How far a bubble is from the plain ground, and from what has the color of the pebbles in it. Lines do not look like bubbles. */
    const bubbles = (kind: BossKind): { readonly name: string; readonly ground: number; readonly pebbles: number }[] =>
      MAPS[kind].layers.flatMap(({ name, base, pebble }, i) => {
        if (!isIn(gas, i)) return [];
        const bubble = colorOf(GAS, base);
        const alphas = contextOf(withMap(old, kind).soil.at(i)).calls.flatMap(({ name: how, style, alpha }) => (how !== 'stroke' && style === pebble ? [Number(alpha)] : []));
        expect(alphas.length, name).toBeGreaterThan(0);
        return [{ name, ground: distance(bubble, colorOf(base)), pebbles: Math.min(...alphas.map((alpha) => distance(bubble, colorOf(pebble, base, alpha)))) }];
      });
    const least = bubbles('keeper');
    expect(least).toHaveLength(3);
    for (const kind of BOSS_KINDS) for (const { name, ground, pebbles } of bubbles(kind)) {
      expect(ground, `gas in ${name}`).toBeGreaterThanOrEqual(Math.min(...least.map((it) => it.ground)));
      expect(pebbles, `gas beside the pebbles of ${name}`).toBeGreaterThanOrEqual(Math.min(...least.map((it) => it.pebbles)));
    }
  });

  it('shows gas on the grays of the Mirror Flats in no color as close to an ore, a rock, or magma as the closest on the Old Claim', () => {
    const others = things().filter(({ name }) => name === 'magma' || [...ORES, ...ROCKS].some((it) => it.name === name));
    expect(others).toHaveLength(ORES.length + ROCKS.length + 1);
    /** Gas is see-through, so its color depends on the ground. */
    const closest = (layers: readonly Pick<Stratum, 'base'>[]): number => Math.min(...layers.flatMap(({ base }, i) =>
      (isIn({ from: GAS_FROM, to: WORLD.soilRows - 1 }, i) ? others.filter((thing) => isIn(thing, i)).map(({ colors }) => {
        const bubble = colorOf(GAS, base);
        return colors.reduce((sum, color) => sum + distance(color, bubble), 0) / colors.length;
      }) : [])));
    expect(closest(MAPS.understudy.layers)).toBeGreaterThanOrEqual(closest(STRATA));
  });

  it('is as easy to tell from a tunnel, whose wall is darker', () => {
    const open = ({ base, wall }: Stratum): number => distance(colorOf(base), colorOf(wall));
    const least = Math.min(...STRATA.map(open));
    for (const kind of BOSS_KINDS) for (const layer of MAPS[kind].layers) {
      expect(open(layer), layer.name).toBeGreaterThanOrEqual(least);
      expect(colorOf(layer.wall)[0], layer.name).toBeLessThan(colorOf(layer.base)[0]);
    }
  });

  it('has a chamber where a boss and its warnings stand out as much', () => {
    for (const color of WARNINGS) {
      const [first, ...others] = BOSS_KINDS.map((kind) => standsOut({ colors: [colorOf(color)] }, MAPS[kind].layers.at(-1)?.wall ?? ''));
      for (const other of others) expect(other, color).toBeGreaterThanOrEqual((first ?? NaN) * EXACT);
    }
  });
});
