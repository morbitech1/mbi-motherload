// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { GALLERY } from '../src/data/jobs';
import type { RadioMessage } from '../src/data/radio';
import { Fog } from '../src/render/fog';
import { Effects } from '../src/render/fx';
import { aimOf, chooseRoom, EVERYWHERE, labelOf, layPointers, type Places, type Pointer, type Room, type Target } from '../src/render/pointerPlaces';
import { drawPointers, pointerTargets } from '../src/render/pointers';
import { Scene } from '../src/render/scene';
import { Terrain } from '../src/render/terrain';
import { columnsOf, type Job } from '../src/sim/jobs';
import { sightAt } from '../src/sim/sight';
import type { Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { RadioPanel } from '../src/ui/hud';
import { makeRng } from '../src/util';
import { plainGame, putInCell, run } from './helpers';
import { contextOf, makeContext, recordDrawing } from './recorder';

recordDrawing();

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const cover = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;

function frame(scene: Scene, g: Game, fx = new Effects()): void { scene.draw(g, fx, 1, 0.016, null, false); }

const OPEN: Room = { left: -12, right: 12, top: -6, bottom: 6 };
/** Something this far below the rig, and this far to the side. */
const below = (key: string, dy: number, more: Partial<Target> = {}): Target => ({ key, dx: 0, dy, cell: [0, 0], color: '#fff', ...more });
const lay = (targets: readonly Target[], room: Partial<Room>, places: Places = new Map(), dt = Infinity, scale = 1): Pointer[] =>
  layPointers(targets, scale, { ...OPEN, ...room }, places, dt);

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
    drawPointers(ctx, g, scale, EVERYWHERE, places);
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
    layPointers([...targets].sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy)), scale, EVERYWHERE, places, Infinity).map(({ target, arrow, label }) => ({
      target,
      arrow: { x: arrow.x * scale, y: arrow.y * scale, w: 0.2 * scale, h: 0.2 * scale },
      label: { x: (arrow.x + label.x) * scale, y: (arrow.y + label.y) * scale, w: labelOf(target).length * 0.065 * scale, h: 0.12 * scale },
    }));

  it.each([1, 1.6, 2.4])('keeps every arrow and label free when targets lie close together, and every arrow on the line to its target: size %d', (scale) => {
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
      for (const { arrow, target: { dx, dy } } of drawn) {
        const [away, far] = [Math.hypot(arrow.x, arrow.y), Math.hypot(dx, dy)];
        expect((arrow.x * dx + arrow.y * dy) / away / far, name).toBeCloseTo(1, 9);
        expect(away + 0.3 * scale, name).toBeLessThan(far);
      }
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

  it('moves an arrow inward only as far as it has to, and never onto the rig', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const [inner = NaN, outer = NaN] = arrowsTo([inCell(g, [20, 303]), inCell(g, [20, 304])], 2.4).map(({ arrow }) => Math.hypot(arrow.x, arrow.y) / 2.4);
    expect(outer - inner).toBeGreaterThan(0.5);
    expect(outer - inner).toBeLessThan(0.6 + 1e-9);
    // In the dark, a gallery can be out of the light right below the rig.
    putInCell(g, 20, 500);
    Object.assign(g.rig, { x: 20.4, y: 500.5 });
    g.jobs.splice(0, g.jobs.length, { kind: 'gallery', fromRow: 502, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    expect(drawnPointers(g, 1).map(({ arrow }) => Math.hypot(arrow.x, arrow.y))).toEqual([expect.closeTo(0.8, 9)]);
  });

  it('moves an arrow outward only where a closer one points in nearly the same direction', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const outer = (x: number, row: number): number => {
      const arrow = arrowsTo([inCell(g, [20, 320]), inCell(g, [x, row])], 1)[1]?.arrow;
      return Math.hypot(arrow?.x ?? NaN, arrow?.y ?? NaN);
    };
    expect(outer(30, 329)).toBeCloseTo(3.8, 9); // 19 degrees apart
    expect(outer(37, 326)).toBeCloseTo(2.5, 9); // 34 degrees apart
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

  it('leaves a label where it was while that place is free, so it does not switch sides on the way', () => {
    const g = plainGame();
    const places: Places = new Map();
    const labelsAt = (y: number, known?: Places): number[] => {
      Object.assign(g.rig, { x: 20.5, y });
      return arrowsTo([inCell(g, [20, 304]), inCell(g, [20, 305])], 1, known).map(({ arrow, label }) => Number((label.x - arrow.x).toFixed(3)));
    };
    expect(labelsAt(300.6, places)).toEqual([0, 0]);
    // Close to both targets there is no room for the first label between the arrows.
    const [aside = NaN, ahead] = labelsAt(301.8, places);
    expect(aside).toBeGreaterThan(0.5);
    expect(ahead).toBe(0);
    expect(labelsAt(300.6, places)).toEqual([aside, 0]);
    expect(labelsAt(300.6)).toEqual([0, 0]);
    // The cell that shows a gallery moves along with the rig, and the label stays all the same.
    const besideGallery = (x: number, y: number): number => {
      Object.assign(g.rig, { x, y });
      g.jobs.splice(0, g.jobs.length, { kind: 'gallery', fromRow: 305, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
        { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 306, side: null, found: [0, 0] }, pay: 1, accepted: true });
      const [first] = drawnPointers(g, 1, places);
      return first ? first.label.x - first.arrow.x : NaN;
    };
    expect(besideGallery(20.9, 300.6)).toBeCloseTo(0, 9);
    expect(besideGallery(20.9, 302.4)).toBeGreaterThan(0.5);
    expect(besideGallery(21.1, 300.6)).toBeGreaterThan(0.5);
  });

  it('keeps the places of the labels from one frame to the next, and moves them there at a speed that shows the way', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    const fx = new Effects();
    putInCell(g, 20, 300);
    scene.snapTo(g);
    const labelAt = (y: number, frames = 60): unknown => {
      Object.assign(g.rig, { x: 20.5, y });
      survey(g, [20, 304]);
      g.jobs.push({ kind: 'delivery', ore: 0, units: 5, place: { fromRow: 305, side: null, found: [0, 0] }, pay: 1, accepted: true });
      const { calls } = contextOf(canvas);
      for (let i = 1; i < frames; i++) frame(scene, g, fx);
      calls.length = 0;
      frame(scene, g, fx);
      const text = calls.findIndex((c) => c.name === 'fillText' && String(c.args[0]).endsWith(' m'));
      return calls.slice(0, text).findLast((c) => c.name === 'translate')?.args[0];
    };
    expect(labelAt(300.6)).toBeCloseTo(0, 9);
    const first = labelAt(301.8, 1);
    expect(first).toBeGreaterThan(0.05);
    expect(first).toBeLessThan(0.3);
    const aside = labelAt(301.8);
    expect(aside).toBeGreaterThan(0.5);
    expect(labelAt(300.6)).toBeCloseTo(Number(aside), 9);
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

  it('puts the label of a single arrow ahead of it on every side', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    for (let turn = 0; turn < 24; turn++) {
      const angle = (turn / 24) * 2 * Math.PI;
      // A long label comes close to its own arrow, and that is fine.
      g.outposts.splice(0, 1, { x: Math.floor(20.5 + 12 * Math.cos(angle)), row: Math.floor(300.6 + 12 * Math.sin(angle)) });
      const [target] = pointerTargets(g);
      const [one] = drawnPointers(g, 1);
      if (!target || !one) throw new Error('no arrow was drawn');
      const far = Math.hypot(target.dx, target.dy);
      expect(one.label.x - one.arrow.x, `turn ${turn}`).toBeCloseTo((target.dx / far) * 0.75, 9);
      expect(one.label.y - one.arrow.y, `turn ${turn}`).toBeCloseTo((target.dy / far) * 0.6, 9);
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
    drawPointers(ctx, g, 1, { left: -9, right: 9, top: -9, bottom: 1.4 });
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
    drawPointers(ctx, g, 1, { left: -9, right: 9, top: -9, bottom: 0.9 });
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
      drawPointers(makeContext(100, 100), g, 1, EVERYWHERE, places);
      return places.get('survey')?.target.cell[0];
    };
    // Exactly between them is column 20.5. The other marker has to be clearly closer.
    expect([20.3, 20.7, 20.3, 21.4, 20.6].map(markerAt)).toEqual([10, 10, 10, 10, 10]);
    expect([22.5, 20.7, 20.3, 19.6].map(markerAt)).toEqual([30, 30, 30, 30]);
    expect(markerAt(18.5)).toBe(10);
    // A new arrow points at the nearest one.
    places.clear();
    expect(markerAt(20.7)).toBe(30);
  });

  it('has no arrows in a fight, and has them back after it', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [20, 330]);
    g.outposts.push({ x: 20, row: 280 });
    expect(drawnPointers(g, 1)).toHaveLength(2);
    g.keeper.mode = 'fighting';
    expect(drawnPointers(g, 1)).toHaveLength(0);
    g.keeper.mode = 'fallen';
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

describe('where arrows go when there is little room', () => {
  const isOnLine = (p: Pointer): boolean => p.beside === null;

  it('keeps arrows on their lines while they fit there, each a bit closer', () => {
    const targets = [below('a', 40), below('b', 50), below('c', 60)];
    const reaches = (bottom: number): number[] => lay(targets, { bottom }).map(({ arrow }) => arrow.y);
    expect(reaches(6)).toEqual([2.5, 3.8, 5.1].map((y) => expect.closeTo(y, 9)));
    // The tip of the last one ends at the edge.
    expect(reaches(4.83)).toEqual([2.5, 3.8, 4.5].map((y) => expect.closeTo(y, 9)));
    expect(reaches(3.33)).toEqual([1.8, 2.4, 3].map((y) => expect.closeTo(y, 9)));
  });

  it.each([
    ['right', 40, 0], ['left', -40, 0], ['bottom', 0, 40], ['top', 0, -40],
  ] as const)('stops an arrow at the %s edge on its line', (edge, dx, dy) => {
    const [pointer] = lay([below('a', dy, { dx })], { [edge]: Math.sign(dx + dy) * 2.1 });
    expect(pointer?.beside).toBeNull();
    expect(Math.abs(pointer?.arrow.x ?? NaN) + Math.abs(pointer?.arrow.y ?? NaN)).toBeCloseTo(2.1 - 0.33, 9);
  });

  it('puts the others beside the rig when only the nearest fits, and they still point at their targets', () => {
    const targets = [below('a', 40), below('b', 50, { name: 'Gallery ', columns: [-20, 20] }), below('c', 60, { dx: 4 })];
    const pointers = lay(targets, { bottom: 2.3 });
    expect(pointers.map(isOnLine)).toEqual([true, false, false]);
    expect(pointers.map(({ target }) => target.key)).toEqual(['a', 'b', 'c']);
    const [, gallery, ore] = pointers;
    if (!gallery || !ore) throw new Error('three arrows were expected');
    for (const { arrow, label } of [gallery, ore]) {
      expect(Math.abs(arrow.x)).toBeCloseTo(1.9, 9);
      // The label is on the side away from the rig.
      expect(Math.sign(label.x)).toBe(Math.sign(arrow.x));
    }
    // A gallery goes all the way across, so it is straight below. The other one is where it is.
    expect(aimOf(gallery.target, gallery.arrow, 1)).toEqual({ x: 0, y: expect.closeTo(50 - gallery.arrow.y, 9) });
    expect(aimOf(ore.target, ore.arrow, 1)).toEqual({ x: expect.closeTo(4 - ore.arrow.x, 9), y: expect.closeTo(60 - ore.arrow.y, 9) });
    expect(ore.arrow).not.toEqual(gallery.arrow);
  });

  it('puts an arrow on the side of the rig where its target is, and never on a close target', () => {
    for (const [across, down] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
      const [one] = lay([below('far', 35 * down, { dx: 30 * across })], { bottom: 1.1, top: -1.1 });
      expect([one?.beside === null, Math.sign(one?.arrow.x ?? 0), Math.sign(one?.arrow.y ?? 0)]).toEqual([false, across, down]);
    }
    // On its line, an arrow to this one would point back at the rig.
    for (const dx of [0.3, 0.85, -0.85]) {
      const [close] = lay([below('close', 0.6, { dx })], {});
      if (!close) throw new Error('no arrow');
      expect(close.beside).not.toBeNull();
      expect(Math.hypot(close.arrow.x - dx, close.arrow.y - 0.6), `${dx} aside`).toBeGreaterThan(0.4);
    }
    // This one is where its arrow would go first.
    const [aside] = lay([below('close', 0.75, { dx: 1.9 })], { left: 1.5 });
    if (!aside) throw new Error('no arrow');
    expect(aside.beside).not.toBeNull();
    expect(Math.hypot(aside.arrow.x - 1.9, aside.arrow.y - 0.75)).toBeGreaterThan(0.4);
  });

  it('puts one beside another when there is no room above and below', () => {
    const pointers = lay([below('a', 40), below('b', 50), below('c', 60)], { left: -0.5, top: -0.6, bottom: 0.6 });
    // The last one finds only a place close to the rig.
    expect(pointers.map(({ arrow }) => [arrow.x, arrow.y])).toEqual([1.9, 4.6, 0.93].map((x) => [expect.closeTo(x, 9), 0]));
  });

  it('gives a label a place with some room around it, but leaves it where it is while it fits', () => {
    const places: Places = new Map();
    const labelAt = (bottom: number, known?: Places): number => lay([below('a', 40)], { bottom }, known)[0]?.label.y ?? NaN;
    expect(labelAt(3.4, places)).toBeCloseTo(0.6, 9);
    expect(labelAt(3.3, places)).toBeCloseTo(0.6, 9);
    expect(labelAt(3.3)).toBe(0);
    expect(labelAt(3.2, places)).toBe(0);
  });

  it('starts an arrow at its own place again when it was gone for a while', () => {
    const places: Places = new Map();
    lay([below('a', 40)], {}, places);
    lay([], {}, places, 1 / 60);
    expect(lay([below('a', -40)], {}, places, 1 / 60)[0]?.arrow.y).toBeCloseTo(-2.5, 9);
  });

  it('keeps a label on the screen while it moves to the other side of its arrow', () => {
    const targets = [below('a', 1, { dx: 40, name: 'Gallery ' })];
    const places: Places = new Map();
    lay(targets, { right: 9 }, places);
    let right = 9;
    for (let frame = 0; frame < 90; frame++) {
      right = Math.max(1.3, right - 0.2);
      const [one] = lay(targets, { right }, places, 1 / 60);
      if (!one) throw new Error('no arrow');
      expect(one.arrow.x + one.label.x + labelOf(one.target).length * 0.07, `frame ${frame}`).toBeLessThan(right + 1e-9);
    }
  });

  it('keeps the middle clear, and goes beside the rig before it comes closer than that', () => {
    const targets = [below('a', 40), below('b', 50, { dx: 9 }), below('c', 60, { name: 'Gallery ' })];
    for (let bottom = 6; bottom > -2; bottom -= 0.05) {
      const pointers = lay(targets, { bottom });
      expect(pointers, `edge at ${bottom}`).toHaveLength(3);
      for (const { arrow } of pointers) expect(Math.hypot(arrow.x, arrow.y), `edge at ${bottom}`).toBeGreaterThan(1.6 - 1e-9);
    }
    // A target can be closer than that, and then so is its arrow.
    expect(lay([below('close', 2)], {})[0]?.arrow.y).toBeCloseTo(1.2, 9);
  });

  it('follows the edge of the screen without steps', () => {
    for (const dx of [0, 9, 22]) {
      const targets = [below('a', 40), below('b', 50, { dx }), below('c', 60)];
      const places: Places = new Map();
      let last = lay(targets, {}, places);
      let moved = 0;
      for (let bottom = 6; bottom > 0.6; bottom -= 0.0005) {
        const now = lay(targets, { bottom }, places);
        const isSame = now.every(({ beside }, i) => beside === last[i]?.beside);
        for (const [i, { arrow }] of now.entries()) {
          const from = last[i]?.arrow ?? arrow;
          if (!isSame) continue; // One went beside the rig, so the others have more room.
          const step = Math.hypot(arrow.x - from.x, arrow.y - from.y);
          expect(step, `${dx} aside, edge at ${bottom}`).toBeLessThan(0.02);
          if (step > 0) moved++;
        }
        last = now;
      }
      expect(moved).toBeGreaterThan(5_000);
    }
  });

  it('does not come and go while the edge moves back and forth', () => {
    const targets = [below('a', 40), below('b', 50), below('c', 60), below('d', 70, { dx: 8, name: 'Gallery ' })];
    for (let edge = 1.2; edge < 6; edge += 0.04) {
      const places: Places = new Map();
      const now = (frame: number): string => lay(targets, { bottom: edge + (frame % 2) * 0.1 }, places, 1 / 60).map((p) => `${p.target.key} ${p.beside} ${p.side}`).join();
      // Until then, an arrow can still find room on its line.
      for (let frame = 0; frame < 40; frame++) now(frame);
      const first = now(40);
      for (let frame = 41; frame < 130; frame++) expect(now(frame), `edge at ${edge}`).toBe(first);
    }
  });

  it('waits a moment before an arrow goes back to its line', () => {
    const targets = [below('a', 40), below('b', 50)];
    const places: Places = new Map();
    const isBack = (bottom: number, dt: number): boolean | undefined => lay(targets, { bottom }, places, dt).map(isOnLine)[1];
    for (let i = 0; i < 60; i++) expect(isBack(6, 1 / 60)).toBe(true);
    expect(isBack(1.6, 1 / 60)).toBe(false);
    for (let i = 0; i < 24; i++) expect(isBack(6, 1 / 60), `frame ${i}`).toBe(false);
    for (let i = 0; i < 10; i++) isBack(6, 1 / 60);
    expect(isBack(6, 1 / 60)).toBe(true);
  });

  it('moves arrows to a new place at a speed the eye can follow, and never off the screen', () => {
    const targets = [below('a', 40), below('b', 50), below('c', 60, { name: 'Gallery ' })];
    const places: Places = new Map();
    const start = lay(targets, {}, places);
    const points = (pointers: readonly Pointer[]): number[] => pointers.flatMap(({ arrow, label }) => [arrow.x, arrow.y, label.x, label.y]);
    expect(points(lay(targets, {}, places, 0))).toEqual(points(start));
    // The camera turns around, so the edge below stays put and the arrows look for room beside the rig.
    let last = start;
    let frames = 0;
    for (let bottom = 6; frames < 120; frames++) {
      bottom = Math.max(1.6, bottom - 0.1);
      const now = lay(targets, { bottom }, places, 1 / 60);
      for (const [i, { arrow, label, target }] of now.entries()) {
        const from = last[i]?.arrow ?? arrow;
        expect(Math.hypot(arrow.x - from.x, arrow.y - from.y), `${target.key} in frame ${frames}`).toBeLessThan(0.36);
        expect(arrow.y + 0.33, `${target.key} in frame ${frames}`).toBeLessThan(bottom + 1e-9);
        expect(arrow.y + label.y + 0.16, `the label of ${target.key} in frame ${frames}`).toBeLessThan(bottom + 1e-9);
      }
      last = now;
    }
    expect(points(last)).toEqual(points(lay(targets, { bottom: 1.6 }, new Map(places))).map((at) => expect.closeTo(at, 3)));
  });

  it.each([1, 2.4, 4])('never lies past a close target, also on the way there: size %d', (scale) => {
    let arrows = 0;
    for (const speed of [3, 7, 13]) for (const bottom of [3, 6, 20]) for (const dx of [0, 1.5, 4]) {
      const places: Places = new Map();
      for (let dy = 12; dy > -3; dy -= speed / 60) {
        const targets = [below('a', dy, { dx }), below('b', dy + 1.2, { dx: dx + 0.3 })];
        for (const { target, arrow } of lay(targets, { bottom: bottom * scale }, places, 1 / 60, scale)) {
          const aim = aimOf(target, arrow, scale);
          expect(Math.hypot(aim.x, aim.y), `${target.key}, ${dx} aside, ${dy} below, edge at ${bottom}, speed ${speed}`).toBeGreaterThan(0.3 * scale);
          arrows++;
        }
      }
    }
    expect(arrows).toBeGreaterThan(300);
  });
});

describe('the room for arrows', () => {
  const screen: Room = { left: 0, right: 100, top: 0, bottom: 60 };
  const sizeOf = (a: Room, b: Room): number => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const nearTo = (x: number, y: number): Room => ({ left: x - 30, right: x + 30, top: y - 18, bottom: y + 18 });

  it('is the largest part near the rig that no panel covers', () => {
    const random = makeRng(5);
    const some = (most: number): number => Math.floor(random() * most);
    for (let round = 0; round < 400; round++) {
      const panels = Array.from({ length: some(5) }, (): Room => {
        const [left, top] = [some(90), some(50)];
        return { left, top, right: left + 5 + some(40), bottom: top + 5 + some(25) };
      });
      const near = nearTo(some(100), some(60));
      const room = chooseRoom(panels, near, screen, null);
      // Every part that is free ends at the edge of the screen or of a panel.
      let most = 0;
      for (const left of [0, ...panels.map((p) => p.right)]) for (const right of [100, ...panels.map((p) => p.left)]) {
        for (const top of [0, ...panels.map((p) => p.bottom)]) for (const bottom of [60, ...panels.map((p) => p.top)]) {
          const part = { left, right: Math.min(right, 100), top, bottom: Math.min(bottom, 60) };
          if (left < right && top < bottom && !panels.some((p) => sizeOf(p, part) > 0)) most = Math.max(most, sizeOf(part, near));
        }
      }
      expect(sizeOf(room, near), `round ${round}`).toBe(most);
      if (most > 0) expect(panels.every((p) => sizeOf(p, room) === 0), `round ${round}`).toBe(true);
    }
  });

  it('stays the same until another part is clearly larger, or something comes up in it', () => {
    // The rig goes past the lower right corner of a panel and back.
    const list = { left: 0, right: 30, top: 0, bottom: 20 };
    const [beside, under] = [chooseRoom([list], nearTo(80, 5), screen, null), chooseRoom([list], nearTo(5, 50), screen, null)];
    expect([beside, under]).toEqual([{ ...screen, left: 30 }, { ...screen, top: 20 }]);
    // Beside it there is a bit less room here, and a bit further there is more.
    const near = nearTo(45, 28);
    expect(chooseRoom([list], near, screen, beside)).toEqual(beside);
    expect(chooseRoom([list], near, screen, under)).toEqual(under);
    expect(chooseRoom([list], nearTo(5, 50), screen, beside)).toEqual(under);
    const message = { left: 60, right: 100, top: 50, bottom: 60 };
    expect(chooseRoom([list, message], near, screen, beside)).toEqual({ ...screen, left: 30, bottom: 50 });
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

const SCREENS = [[1280, 720], [1366, 650], [844, 390], [667, 331], [390, 844], [320, 568]] as const;
/** Everything smaller than a computer is a phone here. */
function useScreen(width: number, height: number): void {
  Object.assign(window, { innerWidth: width, innerHeight: height, devicePixelRatio: width < 1000 ? 2 : 1 });
  document.body.classList.toggle('touch', width < 1000);
}

type PanelName = 'gauges' | 'purse' | 'jobs' | 'radio' | 'hotbar' | 'stick' | 'prompt';
/** Where a browser shows the panels, with three jobs, four items, and a long message: left, top, right, and bottom. */
function placeOf(name: PanelName, width: number, height: number): DOMRect | null {
  const at = (left: number, top: number, right: number, bottom: number): DOMRect => new DOMRect(left, top, right - left, bottom - top);
  const [isTouch, isUpright] = [width < 1000, height > width];
  switch (name) {
    case 'gauges': return isTouch ? at(12, 12, Math.min(212, width - 156), 88) : at(16, 16, 306, 109);
    case 'purse': return isTouch ? at(width - 128, 12, width - 12, 102) : at(width - 186, 16, width - 16, 140);
    case 'jobs': return !isTouch ? at(16, 124, 306, 276) : isUpright ? at(12, 106, width - 12, 165) : at(224, 8, Math.min(width - 164, 644), 67);
    case 'radio': return !isTouch ? at(16, height - 257, 386, height - 90) : isUpright ? at(12, 106, width - 12, 196) : at(166, height - 93, width - 166, height - 3);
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
        cover({ ...arrow, w: 0, h: 0 }, { ...at, w: clear * at.tile, h: clear * at.tile }) ? `the arrow ${text} is close to the rig` : '',
        ...seen.map((other, k) => (k !== i && (lap(arrow, other.arrow) || lap(label, other.label) || lap(arrow, other.label)) ? `${text} and ${other.text}` : '')),
      ]),
      ...[...wanted].map((name) => (seen.some(({ text }) => nameOf(text) === name) ? '' : `no arrow for ${name || 'a marker'}`)),
    ].filter((problem) => problem);
  }

  it.each([
    ['', ALWAYS],
    [' with a message', ['radio', ...ALWAYS]],
  ] as const)('are free to see with every mix of jobs, at every zoom, in town and in the ground%s', (_, names) => {
    const wrong: string[] = [];
    let arrows = 0;
    for (const zoom of [0.01, 1, 100]) {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas, zoom);
      for (const row of [15, 200]) for (const mix of [1, 2, 3, 4, 5, 6, 7]) {
        const g = plainGame();
        g.upgrades.lamp = 2;
        g.jobs.splice(0, g.jobs.length, ...jobsAt(row).filter((_, i) => mix & (1 << i)));
        const places = [...Array.from({ length: 9 }, (_, i) => [0.6 + i * 4.85, -RIG.halfHeight]),
          ...[-12, 1, 20].flatMap((down) => [0.6, 3.5, 7, 20.5, 39.4].map((x) => [x, row + down + 0.6]))];
        for (const [x = 0, y = 0] of places) {
          Object.assign(g.rig, { x, y, grounded: true });
          const panels = y < 0 ? showPanels(...names, 'prompt') : showPanels(...names);
          scene.snapTo(g);
          // A second is enough to come from any other place. In town, every target is far enough away, but at the
          // largest zoom, not every arrow finds room there.
          const seen = look(canvas, scene, g, 1);
          arrows += seen.length;
          wrong.push(...problems(scene, g, seen, panels, y < 0 && zoom < 100 ? 1.5 : 0.5).map((problem) => `${problem}, with the rig at ${x}, ${y}, ${mix} at row ${row}, zoom ${zoom}`));
        }
      }
    }
    expect(arrows).toBeGreaterThan(1_200);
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
        const [x, down] = last.find((one) => one.text === text)?.place ?? place;
        expect(Math.hypot(place[0] - x, place[1] - down) / unit, `${text} in frame ${i}`).toBeLessThan(0.3);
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
          if (last && Math.hypot(place[0] - last[0], place[1] - last[1]) > 0.3 * unit) wrong.push(`${name || 'marker '}jumps ${when}`);
          if (!a || !b) continue;
          const [there, back] = [[b[0] - a[0], b[1] - a[1]], [place[0] - b[0], place[1] - b[1]]] as const;
          if (Math.min(Math.hypot(...there), Math.hypot(...back)) > 0.5 && there[0] * back[0] + there[1] * back[1] < 0) turns.set(name, (turns.get(name) ?? 0) + 1);
        }
      }
      // An arrow makes room when another one comes to its line, and then follows the edge again. Trembling would be many turns.
      for (const [name, count] of turns) if (count > 4) wrong.push(`${name || 'marker '}turns around ${count} times, jobs at row ${row}, zoom ${zoom}`);
      expect(g.rig.y).toBeGreaterThan(100);
    }
    expect(wrong).toEqual([]);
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

it('leaves the arrows where they are while the rig paces between two parts of the screen that are equally good', () => {
  useScreen(1366, 650);
  const canvas = document.createElement('canvas');
  const scene = new Scene(canvas);
  const g = plainGame();
  g.jobs.splice(0, g.jobs.length, ...jobsAt(200).filter((job) => job.kind === 'gallery'));
  showPanels('radio', ...ALWAYS);
  const seen: number[] = [];
  for (let i = 0; i < 90; i++) {
    // In this column, there is as much room above the message as beside it.
    Object.assign(g.rig, { x: 3.2 + 0.2 * Math.sin(i / 7), y: 60.6, grounded: true });
    if (i === 0) scene.snapTo(g);
    seen.push(...look(canvas, scene, g).map(({ place }) => place[0]));
  }
  document.getElementById('hud')?.remove();
  expect(seen).toHaveLength(90);
  // The rig itself moves by 22 pixels, and the edge of the screen stays where it is.
  expect(Math.max(...seen.slice(45)) - Math.min(...seen.slice(45))).toBeLessThan(30);
});
