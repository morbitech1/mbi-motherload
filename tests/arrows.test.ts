// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { BOSS_KINDS } from '../src/data/bosses';
import { GALLERY } from '../src/data/jobs';
import type { RadioMessage } from '../src/data/radio';
import { Fog } from '../src/render/fog';
import { Effects } from '../src/render/fx';
import { aimOf, labelOf, layPointers, type Area, type Places, type Pointer, type Target } from '../src/render/pointerPlaces';
import { drawPointers, pointerTargets } from '../src/render/pointers';
import { Scene } from '../src/render/scene';
import { Terrain } from '../src/render/terrain';
import { columnsOf, type Job } from '../src/sim/jobs';
import { sightAt } from '../src/sim/sight';
import type { Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { RadioPanel } from '../src/ui/hud';
import { clamp } from '../src/util';
import { plainGame, putInCell, run } from './helpers';
import { contextOf, makeContext, recordDrawing } from './recorder';

recordDrawing();

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const cover = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;

function frame(scene: Scene, g: Game, fx = new Effects()): void { scene.draw(g, fx, 1, 0.016, null, false); }

const OPEN: Area = { left: -12, right: 12, top: -6, bottom: 6 };
const ALL: Area = { left: -Infinity, right: Infinity, top: -Infinity, bottom: Infinity };
/** What lies around a part of the screen, as if nothing else was free. */
const around = ({ left, right, top, bottom }: Area): Area[] => [{ ...ALL, right: left }, { ...ALL, left: right }, { ...ALL, bottom: top }, { ...ALL, top: bottom }];
/** Something this far below the rig, and this far to the side. */
const below = (key: string, dy: number, more: Partial<Target> = {}): Target => ({ key, dx: 0, dy, cell: [0, 0], color: '#fff', ...more });
/** The arrows on a screen that ends here, measured from the rig, with these panels on it. */
const lay = (targets: readonly Target[], screen: Partial<Area> = {}, places: Places = new Map(), dt = Infinity, panels: readonly Area[] = [], scale = 1): Pointer[] =>
  layPointers(targets, scale, [...around({ ...OPEN, ...screen }), ...panels], places, dt);

describe('the arrows around the rig', () => {
  it('never draws the tip of an arrow past what it points at', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    for (const scale of [1, 2.4]) {
      for (const away of [2, 3, 4, 8]) {
        g.jobs.splice(0, g.jobs.length, { kind: 'survey', markers: [{ x: 20 + away, row: 300, reached: false }], pay: 1, accepted: true });
        const ctx = makeContext(100, 100);
        drawPointers(ctx, g, scale);
        const [x] = ctx.calls.find((c) => c.name === 'translate')?.args ?? [];
        if (typeof x !== 'number') throw new Error('no arrow was drawn');
        // The tip is 0.3 further on.
        expect(x + 0.3 * scale, `${away} away at ${scale}`).toBeLessThan(20.5 + away);
        expect(x, `${away} away at ${scale}`).toBeGreaterThan(20.8);
      }
    }
  });

  /** The arrows and labels as they were drawn, as boxes with half their size, in tiles from the rig. */
  function drawnPointers(g: Game, scale: number, places?: Places): { arrow: Box; label: Box }[] {
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, scale, () => [], places);
    const moves = ctx.calls.filter((c) => c.name === 'translate').map(({ args: [x, y] }) => [Number(x), Number(y)] as const);
    return ctx.calls.filter((c) => c.name === 'fillText').map(({ args: [text] }, i) => {
      const [[x, y] = [NaN, NaN], [aside, down] = [NaN, NaN]] = moves.slice(i * 2);
      const arrow = { x: x - g.rig.x, y: y - g.rig.y, w: 0.2 * scale, h: 0.2 * scale };
      // The widest letters of this size are about 0.14 tiles wide.
      return { arrow, label: { x: arrow.x + aside * scale, y: arrow.y + down * scale, w: String(text).length * 0.065 * scale, h: 0.12 * scale } };
    });
  }
  type Cell = readonly [x: number, row: number];
  /** A survey and nothing else. */
  const survey = (g: Game, ...cells: readonly Cell[]): void => {
    g.jobs.splice(0, g.jobs.length, { kind: 'survey', markers: cells.map(([x, row]) => ({ x, row, reached: false })), pay: 1, accepted: true });
  };
  /** A target in a cell. */
  const inCell = ({ rig }: Game, [x, row]: Cell): Target => ({ key: `${x},${row}`, dx: x + 0.5 - rig.x, dy: row + 0.5 - rig.y, cell: [x, row], color: '#fff' });
  /** The arrows to some targets, nearest first, and their labels, as boxes with half their size, in tiles from the rig. */
  const arrowsTo = (targets: readonly Target[], scale: number, places: Places = new Map()): { target: Target; arrow: Box; label: Box }[] =>
    layPointers([...targets].sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy)), scale, [], places, Infinity).map(({ target, arrow, label }) => ({
      target,
      arrow: { x: arrow.x * scale, y: arrow.y * scale, w: 0.2 * scale, h: 0.2 * scale },
      label: { x: (arrow.x + label.x) * scale, y: (arrow.y + label.y) * scale, w: labelOf(target).length * 0.065 * scale, h: 0.12 * scale },
    }));

  it.each([1, 1.6, 2.4])('keeps every arrow and label free when targets lie close together, with the nearest on the line to its target: size %d', (scale) => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const cells: [number, number][] = [[20, 320], [20, 330], [21, 331]];
    for (let row = 296; row <= 306; row++) for (let x = 17; x <= 23; x++) if (Math.hypot(x - 20, row - 300) > Math.max(2.5, 1.6 * scale)) cells.push([x, row]);
    let pairs = 0;
    for (const [i, first] of cells.entries()) for (const second of cells.slice(i + 1)) {
      const drawn = arrowsTo([inCell(g, first), inCell(g, second)], scale);
      pairs++;
      const name = `${first} and ${second}`;
      const [a, b] = drawn;
      if (!a || !b) throw new Error('two arrows were expected');
      expect(cover(a.arrow, b.label) || cover(b.arrow, a.label) || cover(a.label, b.label), name).toBe(false);
      expect(cover(a.arrow, b.arrow), name).toBe(false);
      const [away, far] = [Math.hypot(a.arrow.x, a.arrow.y), Math.hypot(a.target.dx, a.target.dy)];
      expect((a.arrow.x * a.target.dx + a.arrow.y * a.target.dy) / away / far, name).toBeCloseTo(1, 9);
      expect(away + 0.3 * scale, name).toBeLessThan(far);
      expect(Math.hypot(b.target.dx - b.arrow.x, b.target.dy - b.arrow.y), name).toBeGreaterThan(0.3 * scale);
    }
    expect(pairs).toBeGreaterThan(500);
  });

  it.each([1, 1.6, 2.4])('keeps every arrow and label off the rig, wherever two close targets are: size %d', (scale) => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const rig: Box = { x: 0, y: 0, w: RIG.halfWidth, h: RIG.halfHeight };
    const cells = [298, 299, 300, 301, 302].flatMap((row) => [16, 17, 18, 19, 20, 21, 22, 23, 24].map((x) => [x, row] as const));
    for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
      for (const { arrow, label } of arrowsTo([inCell(g, a), inCell(g, b)], scale)) {
        expect(cover(label, rig), `${a} and ${b}`).toBe(false);
        expect(Math.hypot(arrow.x, arrow.y), `${a} and ${b}`).toBeGreaterThan(0.8 - 1e-9);
      }
    }
  });

  it('does not put an arrow on the rig when its target is right below that', () => {
    const g = plainGame();
    // In the dark, a gallery can be out of the light there.
    putInCell(g, 20, 500);
    Object.assign(g.rig, { x: 20.4, y: 500.5 });
    g.jobs.splice(0, g.jobs.length, { kind: 'gallery', fromRow: 502, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    expect(drawnPointers(g, 1).map(({ arrow }) => Math.hypot(arrow.x, arrow.y) > 1.5)).toEqual([true]);
  });

  it('puts an arrow beside the rig only where a nearer one points in nearly the same direction', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const second = (x: number, row: number): { x: number; y: number } => {
      const { arrow } = arrowsTo([inCell(g, [20, 320]), inCell(g, [x, row])], 1)[1] ?? {};
      return { x: arrow?.x ?? NaN, y: arrow?.y ?? NaN };
    };
    expect(second(25, 329)).toEqual({ x: 1.9, y: 0.65 }); // 10 degrees apart
    const { x, y } = second(37, 326); // 34 degrees apart
    expect(Math.hypot(x, y)).toBeCloseTo(2.5, 9);
    expect(x / y).toBeCloseTo(17 / 25.9, 2);
  });

  it('says what each arrow points at, and how far that is', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    g.rig.y = 300.6;
    const labels = (): unknown[] => {
      const ctx = makeContext(100, 100);
      drawPointers(ctx, g, 1);
      return ctx.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    };
    const gallery = (fromRow: number): Job => ({ kind: 'gallery', fromRow, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    g.outposts.push({ x: 20, row: 280 });
    g.jobs.splice(0, g.jobs.length, gallery(310),
      { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 330, side: null, found: [0, 0] }, pay: 1, accepted: true });
    expect(labels()).toEqual(['Gallery 47 m', 'Outpost 101 m', 'Ore 147 m']);
    survey(g, [32, 300]);
    g.jobs.push(gallery(260));
    expect(labels()).toEqual(['60 m', 'Outpost 101 m', `Gallery ${Math.round((40.6 - GALLERY.rows) * 5)} m`]);
  });

  it('has no arrow to a gallery that is done, or whose nearest row is in the light', () => {
    const g = plainGame();
    putInCell(g, 20, 100);
    const count = (fromRow: number, dug = 0): number => {
      const columns = Array.from({ length: dug }, (_, x) => x);
      g.jobs.splice(0, g.jobs.length, { kind: 'gallery', fromRow, tiles: 9, dug, width: 9, columns, pay: 1, accepted: true });
      return pointerTargets(g).length;
    };
    expect([count(120), count(120, 8), count(120, 9)]).toEqual([1, 1, 0]);
    // The light ends inside a band that lies above, so only its last row counts.
    const lit = Array.from({ length: 30 }, (_, up) => 99 - up).filter((row) => sightAt(g, 20, row) === 'lit' && g.rig.y - row - 1 > 0);
    const top = Math.min(...lit);
    expect(sightAt(g, 20, top - GALLERY.rows + 1)).not.toBe('lit');
    expect([count(top - GALLERY.rows + 1), count(top - GALLERY.rows)]).toEqual([0, 1]);
  });

  it('puts the arrows in place at once after a trip', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    survey(g, [20, 300]);
    const arrowAt = (row: number): number => {
      putInCell(g, 20, row);
      scene.snapTo(g);
      contextOf(canvas).calls.length = 0;
      frame(scene, g);
      const { calls } = contextOf(canvas);
      const turn = calls.findIndex((c) => c.name === 'rotate' && Math.abs(Math.abs(Number(c.args[0])) - Math.PI / 2) < 1e-9);
      return Number(calls.slice(0, turn).findLast((c) => c.name === 'translate')?.args[1]) - g.rig.y;
    };
    expect(arrowAt(280)).toBeCloseTo(2.5, 9);
    expect(arrowAt(320)).toBeCloseTo(-2.5, 9);
  });

  it('puts the label of a single arrow on the side away from the rig', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    for (let turn = 0; turn < 24; turn++) {
      const angle = (turn / 24) * 2 * Math.PI;
      g.outposts.splice(0, 1, { x: Math.floor(20.5 + 12 * Math.cos(angle)), row: Math.floor(300.6 + 12 * Math.sin(angle)) });
      const [one] = drawnPointers(g, 1);
      if (!one) throw new Error('no arrow was drawn');
      const [x, y] = [one.label.x - one.arrow.x, one.label.y - one.arrow.y];
      expect([x, y].filter((way) => way === 0), `turn ${turn}`).toHaveLength(1);
      expect((x * one.arrow.x + y * one.arrow.y) / Math.hypot(x, y) / Math.hypot(one.arrow.x, one.arrow.y), `turn ${turn}`).toBeGreaterThan(0.7);
      expect(cover(one.label, one.arrow), `turn ${turn}`).toBe(false);
    }
  });

  it('turns the head of every arrow to its target', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [12, 290]);
    g.outposts.push({ x: 30, row: 280 });
    g.jobs.push({ kind: 'gallery', fromRow: 315, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, 1);
    const turns = ctx.calls.filter((c) => c.name === 'rotate').map((c) => Number(c.args[0]));
    const targets = pointerTargets(g);
    expect(turns).toHaveLength(3);
    for (const [i, { dx, dy }] of targets.entries()) {
      const turn = turns[i] ?? NaN;
      expect([Math.cos(turn), Math.sin(turn)], `${dx}, ${dy}`).toEqual([expect.closeTo(dx / Math.hypot(dx, dy), 9), expect.closeTo(dy / Math.hypot(dx, dy), 9)]);
    }
    // The tip is the first corner, straight ahead, and the three others lie behind it.
    const corners = ctx.calls.filter((c) => c.name === 'moveTo' || c.name === 'lineTo').slice(0, 4).map((c) => c.args.map(Number));
    expect(corners[0]?.[1]).toBe(0);
    for (const [x] of corners.slice(1)) expect(x).toBeLessThan(corners[0]?.[0] ?? NaN);
  });

  it('turns the head of an arrow beside the rig to its target too', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [21, 312]);
    g.jobs.push({ kind: 'delivery', ore: 0, units: 5, place: { fromRow: 306, side: null, found: [0, 0] }, pay: 1, accepted: true });
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, 1, () => around({ left: -9, right: 9, top: -9, bottom: 1.4 }));
    const turns = ctx.calls.filter((c) => c.name === 'rotate').map((c) => Number(c.args[0]));
    const [, , [x = NaN, y = NaN] = []] = ctx.calls.filter((c) => c.name === 'translate').map((c) => c.args.map(Number));
    expect(Math.abs(x - g.rig.x)).toBeCloseTo(1.9, 9);
    expect(turns[1]).toBeCloseTo(Math.atan2(312.5 - y, 21.5 - x), 9);
    expect(turns[1]).not.toBeCloseTo(Math.atan2(312.5 - g.rig.y, 21.5 - g.rig.x), 2);
  });

  it('turns an arrow to something wide straight down, where it is below the arrow', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    g.jobs.splice(0, g.jobs.length,
      { kind: 'gallery', fromRow: 320, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
      { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 340, side: null, found: [0, 0] }, pay: 1, accepted: true });
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, 1, () => around({ left: -9, right: 9, top: -9, bottom: 1.2 }));
    expect(ctx.calls.filter((c) => c.name === 'rotate').map((c) => c.args[0])).toEqual([Math.PI / 2, Math.PI / 2]);
    const across = ctx.calls.filter((c) => c.name === 'translate').map((c) => Number(c.args[0]) - g.rig.x);
    expect([across[0], across[2]].map((x) => Math.abs(x ?? 0))).toEqual([expect.closeTo(1.9, 9), expect.closeTo(1.9, 9)]);
    // Ore on the right side of the map starts at its first column.
    putInCell(g, 2, 300);
    g.jobs.splice(0, g.jobs.length, { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 0, side: 'right', found: [0, 0] }, pay: 1, accepted: true });
    const [first] = columnsOf('right');
    expect(pointerTargets(g)).toEqual([expect.objectContaining({ dx: first - 2.5, dy: 0, columns: [first - 2.5, WORLD.width - 2.5] })]);
  });

  it('leaves out what is close and in the light, and nothing else', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    g.upgrades.lamp = 5;
    const count = (x: number): number => { survey(g, [x, 300]); return pointerTargets(g).length; };
    expect(sightAt(g, 26, 300)).toBe('lit');
    expect([count(24), count(26)]).toEqual([0, 1]);
  });

  it('has one arrow for a survey, which points at the nearest marker', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [20, 340], [20, 320], [12, 310], [20, 350]);
    const cells = (): unknown[] => pointerTargets(g).map((t) => t.cell);
    expect(cells()).toEqual([[12, 310]]);
    for (const job of g.jobs) if (job.kind === 'survey') for (const marker of job.markers) marker.reached = marker.row < 330;
    expect(cells()).toEqual([[20, 340]]);
  });

  it('does not switch between two markers that are about as far away', () => {
    const g = plainGame();
    survey(g, [10, 310], [30, 310]);
    const places: Places = new Map();
    const markerAt = (x: number): number | undefined => {
      Object.assign(g.rig, { x, y: 300.6 });
      drawPointers(makeContext(100, 100), g, 1, () => [], places);
      return places.get('survey')?.target.cell[0];
    };
    // Exactly between them is column 20.5. The other marker has to be clearly closer.
    expect([20.3, 20.7, 20.3, 21.4, 20.6].map(markerAt)).toEqual([10, 10, 10, 10, 10]);
    expect([22.5, 20.7, 20.3, 19.6].map(markerAt)).toEqual([30, 30, 30, 30]);
    expect(markerAt(18.5)).toBe(10);
    // A new arrow points at the nearest one.
    places.clear();
    expect(markerAt(20.7)).toBe(30);
    // The same for two in one column. Exactly between them is row 299.5.
    survey(g, [20, 279], [20, 319]);
    places.clear();
    const rowAt = (y: number): number | undefined => {
      Object.assign(g.rig, { x: 20.5, y });
      drawPointers(makeContext(100, 100), g, 1, () => [], places);
      return places.get('survey')?.target.cell[1];
    };
    expect([299, 300, 299, 302].map(rowAt)).toEqual([279, 279, 279, 319]);
  });

  it.each(BOSS_KINDS)('has no arrows in a fight with the %s, and has them back after it', (kind) => {
    const g = plainGame(1, BOSS_KINDS.indexOf(kind));
    expect(g.boss.kind).toBe(kind);
    putInCell(g, 20, 300);
    survey(g, [20, 330]);
    g.outposts.push({ x: 20, row: 280 });
    expect(drawnPointers(g, 1)).toHaveLength(2);
    g.boss.mode = 'fighting';
    expect(drawnPointers(g, 1)).toHaveLength(0);
    // A run from before a win ended it goes on after the boss has fallen.
    g.boss.mode = 'fallen';
    expect(drawnPointers(g, 1)).toHaveLength(2);
  });

  it('keeps enough room for every label', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [20, 420]);
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, 1);
    // A label is drawn at a hundredth of its size. In a browser, its widest letters take 0.57 of the size of the font.
    expect(ctx.calls.filter((c) => c.name === 'scale').at(-1)?.args).toEqual([0.01, 0.01]);
    const letter = Number.parseFloat(ctx.font.split(' ')[1] ?? '') * 0.01 * 0.57;
    // Beside the rig, a label starts 0.35 from the middle of its arrow.
    const beside = lay([below('a', 40), below('b', 50)], { bottom: 2.3 })[1];
    if (!beside) throw new Error('no arrow beside the rig');
    expect(beside.label.y).toBe(0);
    expect(2 * (Math.abs(beside.label.x) - 0.35)).toBeGreaterThanOrEqual(labelOf(beside.target).length * letter);
  });

  it('paints the arrow to an outpost in another color than those to a job', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [32, 300]);
    g.outposts.push({ x: 20, row: 293 });
    g.jobs.push({ kind: 'gallery', fromRow: 330, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    const ctx = makeContext(100, 100);
    const colors: unknown[] = [];
    Object.assign(ctx, { fill: () => { colors.push(ctx.fillStyle); } });
    drawPointers(ctx, g, 1);
    expect(pointerTargets(g).map((t) => t.name)).toEqual(['Outpost ', undefined, 'Gallery ']);
    expect(colors).toHaveLength(3);
    expect(colors[1]).toBe(colors[2]);
    expect(colors[0]).not.toBe(colors[1]);
  });

  it('finds a free place for each of three labels too, whatever place they had before', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const cells = [303, 304, 305].flatMap((row) => [18, 19, 20, 21, 22].map((x) => [x, row] as const));
    const places: Places = new Map();
    let groups = 0;
    for (const x of [20.2, 20.5, 20.8]) for (const a of cells) for (const b of [303, 304, 305]) for (const c of [303, 304, 305]) {
      g.rig.x = x;
      survey(g, a);
      g.jobs.push(
        { kind: 'gallery', fromRow: b, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
        { kind: 'delivery', ore: 0, units: 5, place: { fromRow: c, side: null, found: [0, 0] }, pay: 1, accepted: true },
      );
      const drawn = drawnPointers(g, 1.6, places);
      expect(drawn).toHaveLength(3);
      groups++;
      for (const [k, { label }] of drawn.entries()) {
        const others = drawn.filter((_, other) => other !== k);
        expect(others.some((o) => cover(label, o.label) || cover(label, o.arrow)), `${a} ${b} ${c}`).toBe(false);
      }
    }
    expect(groups).toBe(405);
  });
});

describe('the places of the arrows', () => {
  const at = (pointers: readonly Pointer[]): number[][] => pointers.map(({ arrow }) => [arrow.x, arrow.y]);
  const about = (...points: readonly (readonly [number, number])[]): unknown[] => points.map(([x, y]) => [expect.closeTo(x, 9), expect.closeTo(y, 9)]);
  /** What an arrow and its label cover. */
  const boxesOf = ({ target, arrow, label }: Pointer): Box[] => [
    { x: arrow.x, y: arrow.y, w: 0.3, h: 0.3 }, { x: arrow.x + label.x, y: arrow.y + label.y, w: labelOf(target).length * 0.065, h: 0.12 }];
  const boxOf = ({ left, right, top, bottom }: Area): Box => ({ x: (left + right) / 2, y: (top + bottom) / 2, w: (right - left) / 2, h: (bottom - top) / 2 });
  /** The arrows after some seconds. */
  function rest(seconds: number, ...[targets, screen, places, , panels, scale]: Parameters<typeof lay>): Pointer[] {
    for (let i = 1; i < seconds * 60; i++) lay(targets, screen, places, 1 / 60, panels, scale);
    return lay(targets, screen, places, 1 / 60, panels, scale);
  }
  const three = [below('a', 40), below('b', 50, { name: 'Gallery ' }), below('c', 60, { name: 'Ore ' })];
  /** How far from the rig the outermost arrow is. */
  const farthest = (places: Places): number => Math.max(...[...places.values()].map(({ spot: { arrow } }) => Math.hypot(arrow.x, arrow.y)));
  /** The left end of the town on a screen of 1280 x 720, and a long message there, with the rig this far to the right. */
  const town = (x = 0): Partial<Area> => ({ left: -1.5 - x, right: 21 - x, top: -9, bottom: 3.7 });
  const message = (x = 0): Area => ({ left: -1.3 - x, right: 5.4 - x, top: -0.9, bottom: 2.2 });

  it('are the line to the target for the nearest one, and beside the rig for others in that direction', () => {
    const targets = [below('a', 40), below('b', 50, { name: 'Gallery ', columns: [-20, 20] }), below('c', 60, { dx: 4 }), below('d', 70, { dx: 60 })];
    const pointers = lay(targets);
    const [, gallery, ore, aside] = pointers;
    if (!gallery || !ore || !aside) throw new Error('four arrows were expected');
    expect(at([...pointers.slice(0, 3)])).toEqual(about([0, 2.5], [1.9, 0.65], [-1.9, 0.65]));
    // The label is on the side away from the rig.
    for (const { arrow, label } of [gallery, ore]) expect(Math.sign(label.x)).toBe(Math.sign(arrow.x));
    // A gallery goes all the way across, so it is straight below. The other one is where it is.
    expect(aimOf(gallery.target, gallery.arrow, 1)).toEqual({ x: 0, y: expect.closeTo(49.35, 9) });
    expect(aimOf(ore.target, ore.arrow, 1)).toEqual({ x: expect.closeTo(5.9, 9), y: expect.closeTo(59.35, 9) });
    // There is room for this one on its own line.
    expect(aside.arrow.x / aside.arrow.y).toBeCloseTo(60 / 70, 9);
  });

  it('stay the same until something covers them, whatever happens to the others', () => {
    const targets = [below('a', 40), below('b', 50, { name: 'Gallery ' }), below('c', 60), below('d', 45, { dx: -70, name: 'Outpost ' })];
    const start = lay(targets);
    expect(start).toHaveLength(4);
    for (const [i, one] of start.entries()) for (const box of boxesOf(one)) {
      const places: Places = new Map();
      lay(targets, {}, places);
      const panel = { left: box.x - 0.2, right: box.x + 0.2, top: box.y - 0.1, bottom: box.y + 0.1 };
      const moved = rest(1, targets, {}, places, 0, [panel]);
      expect(at(moved.filter((_, k) => k !== i)), one.target.key).toEqual(at(start.filter((_, k) => k !== i)));
      expect(moved[i] && boxesOf(moved[i]).some((part) => cover(part, boxOf(panel))), one.target.key).toBe(false);
      // One beside the rig does not change sides for that.
      if (Math.abs(one.arrow.x) > 1.85) expect(Math.sign(moved[i]?.arrow.x ?? 0), one.target.key).toBe(Math.sign(one.arrow.x));
    }
  });

  it('are the same again when an arrow or a panel was there for a moment', () => {
    const targets = [below('b', 50), below('c', 60)];
    const places: Places = new Map();
    const start = at(lay(targets, {}, places));
    // A new target that is nearer looks for another place.
    const withNew = lay([below('a', 40), ...targets], {}, places, 1 / 60);
    expect(at(withNew)).toEqual([...about([-1.9, 0.65]), ...start]);
    expect(at(lay(targets, {}, places, 1 / 60))).toEqual(start);
  });

  it('go to the nearest target when there is room for one arrow only', () => {
    const screen = { left: -0.5, right: 3, top: -0.4, bottom: 0.4 };
    const places: Places = new Map();
    expect(at(lay([below('b', 50)], screen, places))).toEqual(about([1.9, 0]));
    const [only, ...others] = lay([below('a', 40), below('b', 50)], screen, places, 1 / 60);
    expect([only?.target.key, others]).toEqual(['a', []]);
  });

  it.each([
    ['right', 40, 0, 1.05], ['left', -40, 0, 1.05], ['bottom', 0, 40, 0.66], ['top', 0, -40, 0.66],
  ] as const)('follow the %s edge on the line to the target, and end beside the rig before they come too close', (edge, dx, dy, label) => {
    const targets = [below('a', dy, { dx })];
    const places: Places = new Map();
    lay(targets, {}, places);
    const way = Math.sign(dx + dy);
    let follows = 0;
    for (let end = 5; end > 1; end -= 0.01) {
      const [one] = lay(targets, { [edge]: way * end }, places, 1 / 60);
      if (!one) throw new Error('no arrow');
      const away = (dx === 0 ? one.arrow.y : one.arrow.x) * way;
      // The label ends at the edge.
      if (end - label > 1.61) expect(away, `edge at ${end}`).toBeCloseTo(Math.min(2.5, end - label), 2);
      if (end - label < 1.59) expect(places.get('a')?.spot.place.kind, `edge at ${end}`).toBe('beside');
      if (away < 2.49 && away > 1.61) follows++;
    }
    expect(follows).toBeGreaterThan(80);
  });

  it('are on the line again only after there was enough room for a second', () => {
    const targets = [below('a', 40)];
    const places: Places = new Map();
    const isBack = (seconds: number, bottom: number): boolean => rest(seconds, targets, { bottom }, places).length === 1 && places.get('a')?.spot.place.kind === 'line';
    const there = (seconds: number, bottom: number): boolean => { rest(1, targets, { bottom: 1.6 }, places); return isBack(seconds, bottom); };
    expect(there(0.95, 6)).toBe(false);
    expect(there(1.6, 6)).toBe(true);
    // An arrow needs 2.82 to fit, and a bit more to come.
    expect(there(3, 3.1)).toBe(false);
    expect(there(3, 3.15)).toBe(true);
    // One message goes and the next one comes.
    for (let i = 0; i < 5; i++) expect(there(0.5, 6), `message ${i}`).toBe(false);
  });

  it.each([['long', 5.4, 5], ['short', 2.6, 4]])('come back beside the rig a second after a %s message kept them far away', (_, right, least) => {
    const places: Places = new Map();
    lay(three, town(), places);
    expect(farthest(places)).toBeLessThan(3);
    rest(2, three, town(), places, 0, [{ ...message(), right }]);
    const away = farthest(places);
    expect(away).toBeGreaterThan(least);
    rest(0.9, three, town(), places);
    expect(farthest(places)).toBeCloseTo(away, 1);
    rest(0.2, three, town(), places);
    expect(farthest(places)).toBeLessThan(3);
  });

  it('do not hop while the rig drives from side to side under a message', () => {
    const places: Places = new Map();
    let [x, moves, wasAt] = [0, 0, ''];
    // Half a minute between the wall and six columns away from it.
    for (let i = 0; i < 1800; i++) {
      x = clamp(4.5 - 5 * Math.cos(i / 90), 0, 6);
      lay(three, town(x), places, 1 / 60, [message(x)]);
      const isAt = JSON.stringify([...places.values()].map(({ spot }) => spot.place));
      if (i > 600 && isAt !== wasAt) moves++;
      wasAt = isAt;
    }
    expect(farthest(places)).toBeGreaterThan(5);
    expect(moves).toBe(0);
  });

  it.each([['drives', 1, 0], ['flies up', 0, 1]])('look beside the rig only when it stops, and not while it %s, however slowly', (_, across, up) => {
    const places: Places = new Map();
    rest(2, three, town(), places, 0, [message()]);
    const screen = (way: number): Area => ({ ...OPEN, ...town(across * way), top: -9 + up * way, bottom: 3.7 + up * way });
    // This is 0.6 tiles a second.
    for (let i = 1; i <= 240; i++) lay(three, screen(i / 100), places, 1 / 60);
    expect(farthest(places)).toBeGreaterThan(5);
    // Digging down moves the rig a bit on the screen, and still counts as a stop.
    for (let i = 0; i < 70; i++) {
      const { top, bottom, ...sides } = screen(2.4);
      lay(three, { ...sides, top: top + 0.2 * Math.sin(i / 5), bottom: bottom + 0.2 * Math.sin(i / 5) }, places, 1 / 60);
    }
    expect(farthest(places)).toBeLessThan(3);
  });

  it.each([
    ['a message', 1, []], ['the zoom', 1.1, [message(20)]],
    ['the width of a panel', 1, [{ ...message(20), right: message(20).right + 0.3 }]], ['the height of a panel', 1, [{ ...message(20), bottom: message(20).bottom + 0.3 }]],
  ] as const)('look beside the rig once after a change of %s, and not because the rig stops', (_, scale, now) => {
    const places: Places = new Map();
    const free = message(20);
    rest(2, three, town(), places, 0, [free]);
    // The rig drives past a panel and back.
    rest(0.5, three, town(), places, 0, [message()]);
    rest(3, three, town(), places, 0, [free]);
    expect(farthest(places)).toBeGreaterThan(5);
    rest(0.9, three, town(), places, 0, now, scale);
    expect(farthest(places)).toBeGreaterThan(5);
    rest(0.2, three, town(), places, 0, now, scale);
    expect(farthest(places)).toBeLessThan(3);
  });

  it.each([30, 144])('take as long to come back at %d frames a second', (rate) => {
    const secondsTo = (isBack: (places: Places) => boolean, places: Places, targets: readonly Target[], screen?: Partial<Area>): number => {
      for (let i = 1; i < 5 * rate; i++) {
        lay(targets, screen, places, 1 / rate);
        if (isBack(places)) return i / rate;
      }
      return Infinity;
    };
    const [beside, line]: [Places, Places] = [new Map(), new Map()];
    rest(2, three, town(), beside, 0, [message()]);
    expect(Math.abs(secondsTo((places) => farthest(places) < 3, beside, three, town()) - 1)).toBeLessThan(0.1);
    rest(2, [below('a', 40)], { bottom: 1.6 }, line);
    expect(Math.abs(secondsTo((places) => places.get('a')?.spot.place.kind === 'line', line, [below('a', 40)]) - 1)).toBeLessThan(0.1);
  });

  it('wait a second for a place that another arrow leaves', () => {
    const places: Places = new Map();
    lay([below('b', 50)], {}, places);
    // The one that comes is nearer, but the line is taken.
    rest(3, [below('a', 40), below('b', 50)], {}, places);
    expect([...places.values()].map(({ spot }) => spot.place.kind)).toEqual(['beside', 'line']);
    rest(0.9, [below('a', 40)], {}, places);
    expect(places.get('a')?.spot.place.kind).toBe('beside');
    rest(0.2, [below('a', 40)], {}, places);
    expect(places.get('a')?.spot.place.kind).toBe('line');
  });

  it('come back to the best place there is', () => {
    const beside: Places = new Map();
    // This leaves only the left side. The first place in the list is on the right.
    rest(2, [below('a', 40), below('b', 50)], {}, beside, 0, [{ left: -2.5, right: 12, top: -3.5, bottom: 3.5 }]);
    expect(beside.get('b')?.spot.arrow.x).toBeLessThan(-4);
    rest(1.5, [below('a', 40), below('b', 50)], {}, beside);
    expect(beside.get('b')?.spot.arrow.x).toBeCloseTo(-1.9, 9);
    for (const [dx, dy] of [[0, 40], [0, -40], [40, 0], [-40, 0], [30, 30]] as const) {
      const [fresh, line]: [Places, Places] = [new Map(), new Map()];
      lay([below('a', dy, { dx })], {}, fresh);
      rest(1, [below('a', dy, { dx })], { left: -3, right: 3, top: -1, bottom: 1 }, line);
      expect(line.get('a')?.spot.place.kind, `${dx} aside, ${dy} below`).toBe('beside');
      rest(1.5, [below('a', dy, { dx })], {}, line);
      expect(line.get('a')?.spot.place, `${dx} aside, ${dy} below`).toEqual(fresh.get('a')?.spot.place);
    }
  });

  it('do not leave the sides of the rig for a place that is only a bit better', () => {
    const places: Places = new Map();
    lay([below('a', 40), below('b', 50)], {}, places);
    const start = places.get('b')?.spot.arrow;
    // The place above it would be better now, and the one on the other side would be better still. A panel far away comes and goes, so it looks.
    for (let dx = 0; dx > -50; dx -= 1) rest(1.2, [below('a', 40, { dx }), below('b', 50, { dx })], {}, places, 0, dx % 2 === 0 ? [] : [message(20)]);
    expect(places.get('b')?.spot.arrow).toEqual(start);
  });

  it('keep their label on the same side while the rig goes back and forth, and another side is only a bit better', () => {
    const places: Places = new Map();
    const seen = new Set<string>();
    // The target is right of the rig and below it, by turns a bit more to the right and a bit more below.
    for (let i = 0; i < 1800; i++) {
      lay([below('a', 40, { dx: 40 + 10 * Math.sin(i / 60) })], {}, places, 1 / 60);
      seen.add(JSON.stringify(places.get('a')?.spot.place));
    }
    expect([...seen]).toEqual([expect.stringContaining('line')]);
  });

  it('do not follow the edge of the screen in and out beside the rig', () => {
    const places: Places = new Map();
    const seen = new Set<number>();
    for (let frame = 0; frame < 900; frame++) {
      const edge = frame === 0 ? 4 : 2.8 + 0.1 * Math.sin(frame / 20);
      lay([below('a', 40), below('b', 50)], { left: -edge, right: edge }, places, 1 / 60);
      if (frame > 200) seen.add(places.get('b')?.spot.arrow.x ?? NaN);
    }
    expect([...seen]).toEqual([expect.closeTo(1.65, 2)]);
  });

  it('go out as far as they can at once when a close target goes away', () => {
    const places: Places = new Map();
    for (let dy = 2; dy < 6; dy += 0.02) {
      lay([below('a', dy)], {}, places, 1 / 60);
      expect(places.get('a')?.spot.arrow.y, `target ${dy} below`).toBeCloseTo(Math.min(2.5, dy - 0.8), 9);
    }
  });

  it('look at the panels a few times only while nothing changes', () => {
    let reads = 0;
    const panel = { right: 9, top: 5, bottom: 6, get left(): number { reads++; return 8; } };
    const targets = [below('a', 40), below('b', 50), below('c', 60), below('d', -50)];
    const places: Places = new Map();
    lay(targets, {}, places, Infinity, [panel]);
    const start = reads;
    lay(targets, {}, places, 1 / 60, [panel]);
    expect(reads - start).toBeLessThan(start / 10);
    // Also while a message keeps them far away, at rest and when the rig drives on.
    const far: Places = new Map();
    let x = 0;
    rest(2, three, town(), far, 0, [message(), panel]);
    expect(farthest(far)).toBeGreaterThan(5);
    for (let i = 0; i < 120; i++) {
      if (i > 60) x += 0.05;
      const before = reads;
      lay(three, town(x), far, 1 / 60, [message(x), panel]);
      expect(reads - before, `frame ${i}`).toBeLessThan(start / 10);
    }
  });

  it('do not change while the edge of the screen moves back and forth', () => {
    const targets = [below('a', 40), below('b', 50), below('c', 60), below('d', 70, { dx: 8, name: 'Gallery ' })];
    for (let edge = 1.2; edge < 6; edge += 0.04) {
      const places: Places = new Map();
      const now = (frame: number): string => {
        lay(targets, { bottom: edge + (frame % 2) * 0.25 }, places, 1 / 60);
        return [...places.values()].map(({ target, spot }) => `${target.key} ${JSON.stringify(spot.place)}`).join();
      };
      for (let frame = 0; frame < 70; frame++) now(frame);
      const first = now(70);
      for (let frame = 71; frame < 160; frame++) expect(now(frame), `edge at ${edge}`).toBe(first);
    }
  });

  it('do not go from one side to the other when the rig turns on a narrow screen', () => {
    const targets = [below('a', 60), below('b', 80, { name: 'Gallery ' })];
    const places: Places = new Map();
    const sides = new Set<number>();
    for (let frame = 0; frame < 900; frame++) {
      const x = 0.6 * Math.sin(frame / 20);
      const [, one] = lay(targets, { left: -4.2 - x, right: 4.2 - x }, places, 1 / 60);
      const [arrow, label] = one ? boxesOf(one) : [];
      if (!one || !arrow || !label) throw new Error('no arrow');
      if (frame <= 200) continue;
      sides.add(Math.sign(one.arrow.x));
      expect(cover(arrow, label), `frame ${frame}`).toBe(false);
    }
    expect(sides.size).toBe(1);
  });

  it('have their label beside them in another row, rather than under them', () => {
    // These cover the label beside an arrow in its best row, on both sides.
    const covers = [1, -1].map((side): Area => ({ left: side * 7 - 4.2, right: side * 7 + 4.2, top: 0.5, bottom: 0.8 }));
    const [, one] = lay([below('a', 40), below('b', 50)], {}, new Map(), Infinity, covers);
    expect(one && [Math.abs(one.arrow.x), one.arrow.y, one.label.y]).toEqual([1.9, 0, 0]);
  });

  it('keep the middle clear, wherever the screen ends', () => {
    const targets = [below('a', 40), below('b', 50, { dx: 9 }), below('c', 60, { name: 'Gallery ' })];
    for (let bottom = 6; bottom > -2; bottom -= 0.05) {
      const pointers = lay(targets, { bottom });
      expect(pointers, `edge at ${bottom}`).toHaveLength(3);
      for (const { arrow } of pointers) expect(Math.hypot(arrow.x, arrow.y), `edge at ${bottom}`).toBeGreaterThan(1.6 - 1e-9);
    }
    // A target can be closer than that, and then so is its arrow.
    expect(lay([below('close', 2)])[0]?.arrow.y).toBeCloseTo(1.2, 9);
  });

  it('are side by side when there is no room above and below', () => {
    const pointers = lay([below('a', 40), below('b', 50), below('c', 60)], { left: -0.5, top: -0.6, bottom: 0.6 });
    expect(at(pointers)).toEqual(about([1.9, 0], [4.6, 0], [7.3, 0]));
  });

  it.each([
    // A long message at the left end of the town: 1280 x 720 at the usual zoom, and 1366 x 650 at the smallest one.
    [22, 3.7, { left: -0.3, right: 6.4, top: -0.9, bottom: 2.2 }, { left: -0.3, right: 5, top: -7, bottom: -4.2 }],
    [35, 7.6, { left: -0.1, right: 9.7, top: -1, bottom: 3.4 }, { left: -0.1, right: 7.6, top: -8, bottom: -1.2 }],
  ])('are off a panel that covers the rig itself, on a screen that ends at %d', (right, bottom, ...panels) => {
    const targets = [below('a', 40), below('b', 50, { name: 'Gallery ' }), below('c', 60, { name: 'Ore ' }), below('d', 70, { name: 'Outpost ' })];
    const pointers = lay(targets, { left: -0.5, right, top: -9, bottom }, new Map(), Infinity, panels);
    expect(pointers).toHaveLength(4);
    for (const one of pointers) for (const box of boxesOf(one)) for (const panel of panels) expect(cover(box, boxOf(panel)), one.target.key).toBe(false);
  });

  it('leave the rig and a bit around it free, also when there is no other room for a label on the line to the target', () => {
    for (const height of [0.4, 0.8, 1.6]) for (let right = 1.5; right < 4; right += 0.1) for (let dy = 0; dy < 200; dy += 10) {
      const [one] = lay([below('a', dy, { dx: 400, name: 'Gallery ' })], { right, top: -height, bottom: height });
      if (!one) throw new Error('no arrow');
      for (const box of boxesOf(one)) expect(cover(box, { x: 0, y: 0, w: RIG.halfWidth + 0.07, h: RIG.halfHeight + 0.07 }), `${right} x ${height}, target ${dy} below`).toBe(false);
    }
  });

  it('make room for the nearest arrow when the rig turns that to them', () => {
    const [places, alone]: Places[] = [new Map(), new Map()];
    for (let dx = 0; dx < 40; dx += 0.2) {
      const nearest = below('a', 20, { dx });
      // Too fast for the others to go to the line that it leaves.
      const pointers = lay([nearest, below('b', 50), below('c', 60)], {}, places, 1 / 300);
      lay([nearest], {}, alone, 1 / 300);
      expect(pointers, `${dx} aside`).toHaveLength(3);
      expect(places?.get('a')?.spot, `${dx} aside`).toEqual(alone?.get('a')?.spot);
    }
  });

  it('are on the side of the rig where the target is, and never on a close target', () => {
    for (const [across, down] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
      const [one] = lay([below('far', 35 * down, { dx: 30 * across })], { bottom: 1.4, top: -1.4 });
      expect([Math.abs(one?.arrow.x ?? 0), Math.sign(one?.arrow.x ?? 0), Math.sign(one?.arrow.y ?? 0)]).toEqual([1.9, across, down]);
    }
    // On its line, an arrow to one of these would be on the rig. The last one is where its arrow would go first.
    for (const [dx, dy] of [[0.3, 0.6], [0.85, 0.6], [-0.85, 0.6], [1.5, 0.3]] as const) {
      const [close] = lay([below('close', dy, { dx })]);
      if (!close) throw new Error('no arrow');
      expect(Math.hypot(close.arrow.x, close.arrow.y), `${dx} aside`).toBeGreaterThan(1.5);
      expect(Math.hypot(close.arrow.x - dx, close.arrow.y - dy), `${dx} aside`).toBeGreaterThan(0.4);
    }
  });

  it('start anew for an arrow that was gone for a while', () => {
    const places: Places = new Map();
    lay([below('a', 40)], {}, places);
    lay([], {}, places, 1 / 60);
    expect(lay([below('a', 1, { dx: 40 })], {}, places, 1 / 60)[0]?.arrow.x).toBeCloseTo(2.5, 2);
  });

  it('change at a speed the eye can follow', () => {
    const targets = [below('a', 40, { name: 'Gallery ' })];
    const places: Places = new Map();
    let last = lay(targets, {}, places)[0];
    expect(lay(targets, { bottom: 1.6 }, new Map(places), 0)[0]).toMatchObject({ arrow: last?.arrow, label: last?.label });
    for (let frame = 0; frame < 60; frame++) {
      const [one] = lay(targets, { bottom: 1.6 }, places, 1 / 60);
      if (!one || !last) throw new Error('no arrow');
      for (const part of ['arrow', 'label'] as const) expect(Math.hypot(one[part].x - last[part].x, one[part].y - last[part].y), `the ${part} in frame ${frame}`).toBeLessThan(0.26);
      if (frame === 2) expect(one.arrow.y).toBeGreaterThan(1.7);
      if (frame === 20) expect(at([one])).toEqual([[expect.closeTo(1.9, 1), expect.closeTo(0.65, 1)]]);
      last = one;
    }
  });

  it('change at once when an arrow would go over the rig', () => {
    for (const [dx, dy] of [[40, 1], [30, 30], [1, 40]] as const) {
      const places: Places = new Map();
      lay([below('a', -dy, { dx: -dx })], {}, places);
      const now = lay([below('a', dy, { dx })], {}, places, 1 / 60);
      expect(at(now), `${dx}, ${dy}`).toEqual(at(lay([below('a', dy, { dx })])));
    }
    // A quarter of a turn goes around it.
    const places: Places = new Map();
    lay([below('a', 40)], {}, places);
    for (let frame = 0; frame < 60; frame++) {
      const [one] = lay([below('a', 0, { dx: 40 })], {}, places, 1 / 60);
      expect(Math.hypot(one?.arrow.x ?? 0, one?.arrow.y ?? 0), `frame ${frame}`).toBeGreaterThan(1.5);
      if (frame === 0) expect(one?.arrow.x).toBeLessThan(0.3);
    }
  });

  it.each([1, 2.4, 4])('are never on a close target while the rig goes past it: size %d', (scale) => {
    let arrows = 0;
    for (const bottom of [3, 6, 20]) for (const dx of [0, 1.5, 4]) {
      const places: Places = new Map();
      for (let dy = 12; dy > -3; dy -= 0.1) {
        lay([below('a', dy, { dx }), below('b', dy + 1.2, { dx: dx + 0.3 })], { bottom }, places, 1 / 60, [], scale);
        for (const { target, spot: { arrow } } of places.values()) {
          const aim = aimOf(target, arrow, scale);
          expect(Math.hypot(aim.x, aim.y), `${target.key}, ${dx} aside, ${dy} below, edge at ${bottom}`).toBeGreaterThan(0.3 * scale);
          arrows++;
        }
      }
    }
    expect(arrows).toBeGreaterThan(2_000);
  });
});

it('gives a message its full size from the first letter, so it does not push arrows away line by line', () => {
  document.body.insertAdjacentHTML('beforeend', '<div id="radio" hidden></div>');
  const radio = new RadioPanel();
  const message: RadioMessage = { id: 'test', from: 'Bellwether', trigger: { kind: 'start' }, text: 'Morning, driller. Dig up ore, and sell it at the assay office.' };
  const typed = (): string => {
    const text = document.querySelector('#radio p')?.cloneNode(true);
    if (!(text instanceof HTMLElement)) throw new Error('no message');
    expect(text.textContent).toBe(message.text);
    for (const part of text.querySelectorAll('span')) if (part.style.visibility === 'hidden') part.remove();
    return text.textContent ?? '';
  };
  radio.push(message);
  radio.update(0.1);
  expect(typed()).toBe(message.text.slice(0, 5));
  radio.update(message.text.length / 48);
  expect(typed()).toBe(message.text);
  document.getElementById('radio')?.remove();
});

/** An arrow and its label as the scene drew them, in CSS pixels. Both boxes have half their size. */
interface Seen { readonly text: string; readonly turn: number; readonly arrow: Box; readonly label: Box; /** From the rig, without the rounding of the camera. */ readonly place: readonly [x: number, y: number] }

/** Draws one frame and reads the arrows back. */
function look(canvas: HTMLCanvasElement, scene: Scene, g: Game, dt = 1 / 60, hideRig = false): Seen[] {
  const { calls } = contextOf(canvas);
  calls.length = 0;
  scene.draw(g, new Effects(), 1, dt, null, hideRig);
  const at = scene.rigOnScreen(g);
  // The size of an arrow's own tile. It never gets smaller than this.
  const unit = Math.max(at.tile, 38);
  return calls.flatMap((call, i) => {
    const text = String(call.args[0]);
    if (call.name !== 'fillText' || !/\d m$/.test(text)) return [];
    const before = calls.slice(Math.max(0, i - 40), i);
    const [[x = NaN, y = NaN] = [], [aside = NaN, down = NaN] = []] = before.filter((c) => c.name === 'translate').slice(-2).map((c) => c.args.map(Number));
    const turn = Number(before.findLast((c) => c.name === 'rotate')?.args[0]);
    const place = [(x - g.rig.x) * at.tile, (y - g.rig.y) * at.tile] as const;
    const arrow = { x: at.x + place[0], y: at.y + place[1], w: 0.2 * unit, h: 0.2 * unit };
    return [{ text, turn, place, arrow, label: { x: arrow.x + aside * unit, y: arrow.y + down * unit, w: text.length * 0.065 * unit, h: 0.12 * unit } }];
  });
}

/** Whether an arrow moved too far for one frame. It may do that only to the other side of the rig. */
const isJump = ([ax, ay]: Seen['place'], [bx, by]: Seen['place'], unit: number): boolean =>
  Math.hypot(bx - ax, by - ay) > 0.34 * unit && ax * bx + ay * by > -unit * unit;

const SCREENS = [[1920, 1080], [1280, 720], [1366, 650], [844, 390], [667, 331], [390, 844], [320, 568]] as const;
/** Everything smaller than a computer is a phone here. */
function useScreen(width: number, height: number): void {
  Object.assign(window, { innerWidth: width, innerHeight: height, devicePixelRatio: width < 1000 ? 2 : 1 });
  document.body.classList.toggle('touch', width < 1000);
}

type PanelName = 'gauges' | 'purse' | 'jobs' | 'radio' | 'banner' | 'hotbar' | 'stick' | 'prompt';
/** Where a browser shows the panels, with three jobs, four items, and a long message: left, top, right, and bottom. */
function placeOf(name: PanelName, width: number, height: number): DOMRect | null {
  const at = (left: number, top: number, right: number, bottom: number): DOMRect => new DOMRect(left, top, right - left, bottom - top);
  const [isTouch, isUpright] = [width < 1000, height > width];
  switch (name) {
    case 'gauges': return isTouch ? at(12, 12, Math.min(212, width - 156), 88) : at(16, 16, 306, 109);
    case 'purse': return isTouch ? at(width - 128, 12, width - 12, 102) : at(width - 186, 16, width - 16, 140);
    case 'jobs': return !isTouch ? at(16, 124, 306, 276) : isUpright ? at(12, 106, width - 12, 165) : at(224, 8, Math.min(width - 164, 644), 67);
    case 'radio': return !isTouch ? at(16, height - 257, 386, height - 90) : isUpright ? at(12, 106, width - 12, 196) : at(166, height - 93, width - 166, height - 3);
    case 'banner': return !isTouch ? at(width - 316, 152, width - 16, 211) : isUpright ? at(12, 106, width - 12, 140) : at(12, 94, 162, 152);
    case 'hotbar': return isTouch ? at(8, height - 108, 162, height - 8) : at(width / 2 - 121, height - 72, width / 2 + 121, height - 16);
    case 'stick': return isTouch ? at(width - 156, height - 156, width, height) : null;
    case 'prompt': return isTouch ? null : at(width / 2 - 139, height - 130, width / 2 + 139, height - 92);
    default: { const never: never = name; throw new Error(`unknown panel ${String(never)}`); }
  }
}
const ALWAYS = ['gauges', 'purse', 'jobs', 'hotbar', 'stick'] as const;
/** Puts panels on the page, and gives their places as boxes with half their size. */
function showPanels(...names: readonly PanelName[]): Box[] {
  document.getElementById('hud')?.remove();
  const hud = document.createElement('div');
  hud.id = 'hud';
  document.body.append(hud);
  return names.flatMap((name) => {
    const place = placeOf(name, window.innerWidth, window.innerHeight);
    if (!place) return [];
    const panel = document.createElement('div');
    panel.getBoundingClientRect = () => place;
    hud.append(panel);
    return [{ x: place.x + place.width / 2, y: place.y + place.height / 2, w: place.width / 2, h: place.height / 2 }];
  });
}

/** Three jobs around a row. */
const jobsAt = (row: number): Job[] => [
  { kind: 'survey', markers: [[4, row + 5], [19, row - 6], [36, row]].map(([x = 0, y = 0]) => ({ x, row: y, reached: false })), pay: 1, accepted: true },
  { kind: 'gallery', fromRow: row + 2, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
  { kind: 'delivery', ore: 0, units: 5, place: { fromRow: row + 1, side: 'left', found: [0, 0] }, pay: 1, accepted: true },
];
const nameOf = (text: string): string => text.replace(/\d+ m$/, '');

describe.each(SCREENS)('the arrows on a screen of %d x %d', (width, height) => {
  beforeEach(() => {
    useScreen(width, height);
    // Only the arrows count here, and there are thousands of frames.
    vi.spyOn(Terrain.prototype, 'draw').mockImplementation(() => {});
    vi.spyOn(Fog.prototype, 'draw').mockImplementation(() => {});
  });
  afterEach(() => { document.body.classList.remove('touch'); document.getElementById('hud')?.remove(); });

  /** What is wrong with the arrows of one frame. */
  function problems(scene: Scene, g: Game, seen: readonly Seen[], panels: readonly Box[], clear: number): string[] {
    const isFree = (box: Box): boolean => box.x - box.w > -1 && box.x + box.w < width + 1 && box.y - box.h > -1 && box.y + box.h < height + 1
      && !panels.some((panel) => lap(box, panel));
    const wanted = new Set(pointerTargets(g).map((t) => t.name ?? ''));
    const at = scene.rigOnScreen(g);
    const lap = (a: Box, b: Box): boolean => cover({ ...a, w: a.w - 0.5, h: a.h - 0.5 }, { ...b, w: b.w - 0.5, h: b.h - 0.5 });
    return [
      ...seen.flatMap(({ text, arrow, label }, i) => [
        isFree(arrow) ? '' : `the arrow ${text} is covered`,
        isFree(label) ? '' : `the label ${text} is covered`,
        lap(label, arrow) ? `the label ${text} is on its own arrow` : '',
        cover({ ...arrow, w: 0, h: 0 }, { ...at, w: clear * at.tile, h: clear * at.tile }) ? `the arrow ${text} is close to the rig` : '',
        ...seen.map((other, k) => (k !== i && (lap(arrow, other.arrow) || lap(label, other.label) || lap(arrow, other.label)) ? `${text} and ${other.text}` : '')),
      ]),
      ...[...wanted].map((name) => (seen.some(({ text }) => nameOf(text) === name) ? '' : `no arrow for ${name || 'a marker'}`)),
    ].filter((problem) => problem);
  }

  it.each([
    ['', ALWAYS],
    [' with a message and a banner', ['radio', 'banner', ...ALWAYS]],
  ] as const)('are free to see with every mix of jobs, at every zoom, in town and in the ground%s', (_, names) => {
    const wrong: string[] = [];
    let arrows = 0;
    const g = plainGame();
    g.upgrades.lamp = 2;
    for (const zoom of [0.01, 1, 100]) {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas, zoom);
      for (const row of [15, 200]) for (const mix of [1, 2, 4, 6, 15]) {
        g.jobs.splice(0, g.jobs.length, ...jobsAt(row).filter((_, i) => mix & (1 << i)));
        // With three jobs, the way back is the fourth arrow.
        g.outposts.splice(0, 1, ...(mix > 7 ? [{ x: 12, row: row - 10 }] : []));
        const places = [...Array.from({ length: 9 }, (_, i) => [0.6 + i * 4.85, -RIG.halfHeight]),
          ...[-12, 1, 20].flatMap((down) => [0.6, 3.5, 7, 20.5, 39.4].map((x) => [x, row + down + 0.6]))];
        for (const [x = 0, y = 0] of places) {
          Object.assign(g.rig, { x, y, grounded: true });
          const panels = y < 0 ? showPanels(...names, 'prompt') : showPanels(...names);
          scene.snapTo(g);
          const seen = look(canvas, scene, g);
          arrows += seen.length;
          // In town, every target is far enough away.
          wrong.push(...problems(scene, g, seen, panels, y < 0 ? 1.5 : 0.5).map((problem) => `${problem}, with the rig at ${x}, ${y}, ${mix} at row ${row}, zoom ${zoom}`));
        }
      }
    }
    expect(arrows).toBeGreaterThan(900);
    expect(wrong).toEqual([]);
  });

  it.each([['town', -0.05, 'prompt'], ['the ground', 60.6, 'radio']] as const)('glide when something comes up in %s', (_, y, more) => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    g.upgrades.lamp = 2;
    g.jobs.splice(0, g.jobs.length, ...jobsAt(200));
    Object.assign(g.rig, { x: 20.5, y, grounded: false });
    showPanels(...ALWAYS);
    scene.snapTo(g);
    for (let i = 0; i < 60; i++) look(canvas, scene, g);
    let last = look(canvas, scene, g);
    const panels = showPanels(...ALWAYS, more);
    const unit = Math.max(scene.rigOnScreen(g).tile, 38);
    for (let i = 0; i < 60; i++) {
      const seen = look(canvas, scene, g);
      for (const { text, place } of seen) {
        expect(isJump(last.find((one) => one.text === text)?.place ?? place, place, unit), `${text} in frame ${i}`).toBe(false);
      }
      last = seen;
    }
    expect(problems(scene, g, last, panels, 1.5)).toEqual([]);
  });

  it('do not tremble by parts of a pixel while the camera follows the rig', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    g.jobs.splice(0, g.jobs.length, ...jobsAt(200));
    showPanels(...ALWAYS);
    const seen = new Map<string, number[]>();
    for (let i = 0; i < 20; i++) {
      Object.assign(g.rig, { x: 20.5, y: 60.6 + i * 0.003 });
      scene.snapTo(g);
      for (const { text, place } of look(canvas, scene, g)) seen.set(nameOf(text), [...(seen.get(nameOf(text)) ?? []), place[1]]);
    }
    expect(seen.size).toBe(3);
    for (const [name, places] of seen) expect(Math.max(...places) - Math.min(...places), name).toBeLessThan(0.1);
  });

  it('stay free to see on a long way down, and never tremble or jump', () => {
    const wrong: string[] = [];
    for (const zoom of [0.01, 1, 100]) for (const row of [60, 220]) {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas, zoom);
      const g = plainGame();
      g.upgrades.lamp = 2;
      g.jobs.splice(0, g.jobs.length, ...jobsAt(row));
      for (let y = 0; y < 130; y++) setCell(g.world, 20, y, CELL.empty);
      Object.assign(g.rig, { x: 20.5, y: 0.6, vx: 0, vy: 0, grounded: false });
      showPanels(...ALWAYS);
      scene.snapTo(g);
      const unit = Math.max(scene.rigOnScreen(g).tile, 38);
      let known = new Map<string, readonly (readonly [number, number])[]>();
      const turns = new Map<string, number>();
      for (let i = 0; i < 700 && g.rig.y < 125; i++) {
        run(g, 1 / 61);
        if (i === 150) showPanels(...ALWAYS, 'radio');
        if (i === 390) showPanels(...ALWAYS);
        g.rig.hull = 100;
        const seen = look(canvas, scene, g);
        const when = `at ${Math.round(g.rig.y * 5)} m, jobs at row ${row}, zoom ${zoom}`;
        for (const { arrow, label, text } of seen) {
          for (const box of [arrow, label]) {
            if (box.x - box.w < -1 || box.x + box.w > width + 1 || box.y - box.h < -1 || box.y + box.h > height + 1) wrong.push(`${text} is off the screen ${when}`);
          }
        }
        const before = known;
        known = new Map();
        for (const { text, place } of seen) {
          const name = nameOf(text);
          const [a, b] = before.get(name) ?? [];
          known.set(name, b ? [b, place] : a ? [a, place] : [place]);
          const last = b ?? a;
          if (last && isJump(last, place, unit)) wrong.push(`${name || 'marker '}jumps ${when}`);
          if (!a || !b) continue;
          const [there, back] = [[b[0] - a[0], b[1] - a[1]], [place[0] - b[0], place[1] - b[1]]] as const;
          if (Math.min(Math.hypot(...there), Math.hypot(...back)) > 0.5 && there[0] * back[0] + there[1] * back[1] < 0) turns.set(name, (turns.get(name) ?? 0) + 1);
        }
      }
      // The edge of the screen can turn an arrow around when the rig starts to fall. Trembling would be many turns.
      for (const [name, count] of turns) if (count > 2) wrong.push(`${name || 'marker '}turns around ${count} times, jobs at row ${row}, zoom ${zoom}`);
      expect(g.rig.y).toBeGreaterThan(100);
    }
    expect(wrong).toEqual([]);
  });

  /** How often each arrow goes to another place, from the rig, in some frames of a game that never rests. */
  function countMoves(scene: Scene, canvas: HTMLCanvasElement, g: Game, frames: number, step: (i: number) => void): number {
    const last = new Map<string, readonly [number, number]>();
    const moving = new Set<string>();
    let moves = 0;
    for (let i = 0; i < frames; i++) {
      step(i);
      const unit = Math.max(scene.rigOnScreen(g).tile, 38);
      for (const { text, place } of look(canvas, scene, g)) {
        const name = nameOf(text);
        const [x, y] = last.get(name) ?? place;
        // A bit faster than the camera catches up with the rig.
        const isFast = Math.hypot(place[0] - x, place[1] - y) > unit / 12;
        if (isFast && !moving.has(name)) moves++;
        if (isFast) moving.add(name);
        else moving.delete(name);
        last.set(name, place);
      }
    }
    return moves;
  }

  it('stay where they are while the player digs down to three jobs and messages come and go', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    g.jobs.splice(0, g.jobs.length, ...jobsAt(300));
    Object.assign(g.rig, { x: 20.5, y: 60.6, grounded: true });
    showPanels(...ALWAYS);
    scene.snapTo(g);
    // Five messages in a minute, and the last three follow each other at once.
    const starts = [300, 1200, 2400, 2701, 3002];
    const moves = countMoves(scene, canvas, g, 3600, (i) => {
      if (starts.includes(i)) showPanels(...ALWAYS, 'radio');
      if (starts.includes(i - 300)) showPanels(...ALWAYS);
      // Digs a tile in half a second.
      g.rig.y = 60.6 + Math.floor(i / 30) + Math.min(1, (i % 30) / 20);
    });
    // The nearest one makes room for a message, and comes back after it.
    expect(moves).toBeLessThanOrEqual(6);
  });

  it('are back on the line to the target soon after a message', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    g.jobs.splice(0, g.jobs.length, ...jobsAt(300));
    Object.assign(g.rig, { x: 4.5, y: 158.6, grounded: true });
    const nearest = (seconds: number): number[] => {
      for (let i = 0; i < seconds * 60; i++) look(canvas, scene, g);
      return look(canvas, scene, g).filter(({ text }) => nameOf(text) === '').flatMap(({ place }) => place.map(Math.round));
    };
    showPanels(...ALWAYS);
    scene.snapTo(g);
    const before = nearest(1);
    expect(before).toHaveLength(2);
    showPanels(...ALWAYS, 'radio', 'banner');
    nearest(3);
    showPanels(...ALWAYS);
    expect(nearest(1.5)).toEqual(before);
  });

  it('stay on their side while the rig turns around in town', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    g.jobs.splice(0, g.jobs.length, ...jobsAt(200));
    showPanels(...ALWAYS, 'prompt');
    // In the third one, the camera reaches the edge of the world on a narrow screen.
    for (const x of [2, 8, 10.5, 32]) {
      Object.assign(g.rig, { x, y: -RIG.halfHeight, grounded: true });
      scene.snapTo(g);
      const pace = (i: number): void => { g.rig.x = x + 0.6 * Math.sin(i / 15); };
      // An arrow can still find a better place in the first seconds.
      countMoves(scene, canvas, g, 240, pace);
      expect(countMoves(scene, canvas, g, 200, pace), `at column ${x}`).toBe(0);
    }
  });

  it('are gone once the rig is', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    putInCell(g, 20, 100);
    g.jobs.splice(0, g.jobs.length, ...jobsAt(200));
    scene.snapTo(g);
    expect(look(canvas, scene, g)).not.toHaveLength(0);
    expect(look(canvas, scene, g, 1 / 60, true)).toHaveLength(0);
  });
});

it('does not look at the page while there is nothing to point at', () => {
  const g = plainGame();
  putInCell(g, 20, 300);
  const readCovers = vi.fn(() => []);
  drawPointers(makeContext(100, 100), g, 1, readCovers);
  expect(readCovers).not.toHaveBeenCalled();
  g.outposts.push({ x: 20, row: 280 });
  drawPointers(makeContext(100, 100), g, 1, readCovers);
  expect(readCovers).toHaveBeenCalledOnce();
});
