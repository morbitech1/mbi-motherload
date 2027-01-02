import { RIG, SIGHT, WORLD } from '../config';
import { LAMP_ROWS } from '../data/parts';
import { clamp, lerp, pick, smoothstep } from '../util';
import { boxOf, type Listener } from './listener';
import { partValue, type Game } from './state';
import { CELL } from './tiles';
import { getCell, isSolid } from './world';

/** What the driver knows about a cell of ground. A remembered cell shows what is in it, but nothing that moves. */
export type Sight = 'unseen' | 'remembered' | 'lit';

/** The light of the rig, wherever it is right now. Work it out once, and then ask about many cells. */
export interface Light {
  /** How far the lamp reaches from the middle of the rig, to the sides and up and down. The lit area is an ellipse. */
  readonly across: number;
  readonly upDown: number;
  /** The open shaft where the rig would fall, with its walls and its end. */
  readonly shaft: { readonly x0: number; readonly x1: number; readonly y0: number; readonly y1: number };
}

/** How much of its light the lamp has at the depth of the rig, from 1 down to 0. */
export function lampPower(g: Pick<Game, 'upgrades' | 'rig'>): number {
  const { bright, dark } = pick(LAMP_ROWS, g.upgrades.lamp);
  return (1 - clamp((g.rig.y - bright) / (dark - bright), 0, 1)) ** 2;
}

/** How many columns the lamp lights where it is bright. The zoom goes by this, so it stays the same on the way down. */
export const lampColumns = (g: Pick<Game, 'upgrades'>): number => partValue(g, 'lamp') * 2 + 1;

/**
 * The ground at the end of an open shaft is lit however weak the lamp is, or a falling rig would meet it too late.
 * A rig between two columns lands on the nearer end.
 */
function shaftUnder({ rig, world, flip: { pull } }: Game): Light['shaft'] {
  const from = Math.floor(rig.x - RIG.halfWidth);
  const to = Math.floor(rig.x + RIG.halfWidth);
  const row = Math.floor(rig.y);
  const last = Math.floor(rig.y + pull * (SIGHT.minUpDown - 0.5));
  let end = row;
  while (end !== last && !isSolid(world, from, end) && !isSolid(world, to, end)) end += pull;
  return { x0: from - 1, x1: to + 1, y0: Math.min(row, end), y1: Math.max(row, end) };
}

export function lightOf(g: Game): Light {
  const tiles = partValue(g, 'lamp');
  const power = lampPower(g);
  const dust = dustAt(g);
  const throughDust = (reach: number): number => lerp(reach, Math.min(reach, SIGHT.dustReach), dust);
  return {
    // The half tile is the rig's own.
    across: throughDust(lerp(SIGHT.leastReach, tiles + 0.5, power)),
    upDown: throughDust(lerp(SIGHT.leastReach, Math.max(SIGHT.minUpDown, 5 + tiles / 4), power)),
    shaft: shaftUnder(g),
  };
}

/** The Listener, while it keeps its chamber dark. */
const darkener = ({ boss }: Game): Listener | null => (boss.kind === 'listener' && boss.mode !== 'fallen' ? boss : null);

/** How thick the dust of the Listener is around the rig, from 0 to 1. */
const dustAt = (g: Game): number => (darkener(g) ? smoothstep(WORLD.soilRows - SIGHT.dustRows, WORLD.soilRows, g.rig.y) : 0);

export const inChamber = (g: Game): boolean => g.rig.y > WORLD.soilRows;

/**
 * The chamber of a boss is one open room, so a rig in it sees all of it. It also stays lit during a fight, because
 * the rig can hide in the shaft above it. Only the one of the Listener is packed and dark.
 */
export const isChamberLit = (g: Game): boolean => !darkener(g) && (inChamber(g) || g.boss.mode === 'fighting');

/** The Listener shows wherever it is out of the ground, so the driver can find it. */
function isInThroatGlow(g: Game, x: number, y: number): boolean {
  const act = darkener(g)?.act;
  if (act?.kind !== 'burst' && act?.kind !== 'gape') return false;
  const { left, right, top, bottom } = boxOf(act.spot);
  const across = Math.max(left - (x + 0.5), x + 0.5 - right, 0);
  const down = Math.max(top - (y + 0.5), y + 0.5 - bottom, 0);
  return Math.hypot(across, down) <= SIGHT.throatGlow - 1.5;
}

/** Where a point lies in the lamp's light: 0 is the rig, and 1 is the edge. */
export const lampDistance = (g: Game, { across, upDown }: Light, x: number, y: number): number =>
  Math.hypot((x - g.rig.x) / across, (y - g.rig.y) / upDown);

export const isInShaft = ({ shaft }: Light, x: number, y: number): boolean =>
  x >= shaft.x0 && x <= shaft.x1 && y >= shaft.y0 && y <= shaft.y1;

/** Whether a cell has light of its own: the top of the ground, the chamber around the rig, an open throat, and the outposts. */
export const litWithoutLamp = (g: Game, x: number, y: number): boolean =>
  y < SIGHT.openRows
  || (y >= WORLD.soilRows && (isChamberLit(g) || isInThroatGlow(g, x, y)))
  || g.outposts.some((o) => Math.hypot(o.x - x, o.row - y) <= SIGHT.outpostRadius);

/** Magma glows, so the driver sees it from here even where the lamp shows nothing. */
const isGlowing = (g: Game, x: number, y: number): boolean =>
  getCell(g.world, x, y) === CELL.magma && Math.hypot(x + 0.5 - g.rig.x, y + 0.5 - g.rig.y) <= SIGHT.glowRadius;

/** Rock beyond the map counts as seen where the edge of the map next to it is. */
export function sightAt(g: Game, x: number, y: number, light = lightOf(g)): Sight {
  if (lampDistance(g, light, x + 0.5, y + 0.5) <= 1 || isInShaft(light, x, y) || litWithoutLamp(g, x, y) || isGlowing(g, x, y)) return 'lit';
  const column = clamp(x, 0, g.world.width - 1);
  const row = clamp(y, 0, g.world.height - 1);
  return g.seen[row * g.world.width + column] === 1 ? 'remembered' : 'unseen';
}

/**
 * Remembers everything in the light of the rig. This runs in every step, so it fills whole rows at once. Returns how much of it
 * was new and lies at least `away` tiles to the left or right.
 */
export function look(g: Game, away = Infinity): number {
  const { rig, seen } = g;
  const { across, upDown, shaft } = lightOf(g);
  if (inChamber(g) && isChamberLit(g)) seen.fill(1, WORLD.soilRows * WORLD.width);
  let fresh = 0;
  const see = (y: number, from: number, to: number): void => {
    const [first, last] = [Math.max(0, from), Math.min(WORLD.width - 1, to)];
    // Only a job for the lamp asks for that.
    if (away < Infinity) for (let x = first; x <= last; x++) if (seen[y * WORLD.width + x] === 0 && Math.abs(x + 0.5 - rig.x) >= away) fresh += 1;
    seen.fill(1, y * WORLD.width + first, y * WORLD.width + last + 1);
  };
  const bottom = WORLD.soilRows + WORLD.chamberRows - 1;
  const act = darkener(g)?.act;
  if (act?.kind === 'burst' || act?.kind === 'gape') {
    const { left, right } = boxOf(act.spot);
    const far = SIGHT.throatGlow;
    for (let y = Math.max(0, act.spot.top - far); y <= Math.min(bottom, act.spot.floor + far); y++) {
      for (let x = Math.max(0, left - far); x < Math.min(WORLD.width, right + far); x++) if (isInThroatGlow(g, x, y)) see(y, x, x);
    }
  }
  const last = Math.min(bottom, Math.floor(rig.y + upDown - 0.5));
  for (let y = Math.max(0, Math.ceil(rig.y - upDown - 0.5)); y <= last; y++) {
    const half = across * Math.sqrt(1 - ((y + 0.5 - rig.y) / upDown) ** 2);
    see(y, Math.ceil(rig.x - half - 0.5), Math.floor(rig.x + half - 0.5));
  }
  for (let y = Math.max(0, shaft.y0); y <= Math.min(bottom, shaft.y1); y++) see(y, shaft.x0, shaft.x1);
  // A lamp that reaches past the glow has shown the magma already.
  const glow = SIGHT.glowRadius;
  if (Math.min(across, upDown) >= glow) return fresh;
  for (let y = Math.max(0, Math.ceil(rig.y - glow - 0.5)); y <= Math.min(bottom, rig.y + glow - 0.5); y++) {
    const half = Math.sqrt(glow ** 2 - (y + 0.5 - rig.y) ** 2);
    const to = Math.min(WORLD.width - 1, Math.floor(rig.x + half - 0.5));
    for (let x = Math.max(0, Math.ceil(rig.x - half - 0.5)); x <= to; x++) if (getCell(g.world, x, y) === CELL.magma) see(y, x, x);
  }
  return fresh;
}
