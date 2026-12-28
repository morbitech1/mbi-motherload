// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RIG, WORLD } from '../src/config';
import { ITEM_IDS } from '../src/data/items';
import { GALLERY } from '../src/data/jobs';
import { RADIO } from '../src/data/radio';
import { Fog } from '../src/render/fog';
import { Effects } from '../src/render/fx';
import { aimOf, EVERYWHERE, labelOf, layPointers, type Places, type Pointer, type Room, type Target } from '../src/render/pointerPlaces';
import { drawPointers, pointerTargets } from '../src/render/pointers';
import { Scene } from '../src/render/scene';
import { Terrain } from '../src/render/terrain';
import { columnsOf, type Job } from '../src/sim/jobs';
import { sightAt } from '../src/sim/sight';
import type { Game } from '../src/sim/state';
import { CELL } from '../src/sim/tiles';
import { setCell } from '../src/sim/world';
import { coveredForArrows } from '../src/ui/touch';
import { RadioPanel } from '../src/ui/hud';
import { pick } from '../src/util';
import { plainGame, putInCell, run } from './helpers';
import { contextOf, makeContext, recordDrawing } from './recorder';

recordDrawing();

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const cover = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;

function frame(scene: Scene, g: Game, fx = new Effects()): void { scene.draw(g, fx, 1, 0.016, null, false); }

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
  /** A survey and nothing else. */
  const survey = (g: Game, ...cells: readonly (readonly [x: number, row: number])[]): void => {
    g.jobs.splice(0, g.jobs.length, { kind: 'survey', markers: cells.map(([x, row]) => ({ x, row, reached: false })), pay: 1, accepted: true });
  };

  it.each([1, 1.6, 2.4])('keeps every arrow and label free when targets lie close together, and every arrow on the line to its target: size %d', (scale) => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const cells: [number, number][] = [[20, 320], [20, 330], [21, 331]];
    for (let row = 296; row <= 306; row++) for (let x = 17; x <= 23; x++) if (Math.hypot(x - 20, row - 300) > 2.5) cells.push([x, row]);
    let pairs = 0;
    for (const [i, first] of cells.entries()) for (const second of cells.slice(i + 1)) {
      survey(g, first, second);
      const drawn = drawnPointers(g, scale);
      if (drawn.length < 2) continue;
      pairs++;
      const name = `${first} and ${second}`;
      const [a, b] = drawn;
      if (!a || !b) throw new Error('two arrows were expected');
      expect(cover(a.arrow, b.label) || cover(b.arrow, a.label) || cover(a.label, b.label), name).toBe(false);
      expect(cover(a.arrow, b.arrow), name).toBe(false);
      const targets = pointerTargets(g);
      for (const [k, { arrow }] of drawn.entries()) {
        const { dx, dy } = targets[k] ?? { dx: NaN, dy: NaN };
        const [away, far] = [Math.hypot(arrow.x, arrow.y), Math.hypot(dx, dy)];
        expect((arrow.x * dx + arrow.y * dy) / away / far, name).toBeCloseTo(1, 9);
        expect(away + 0.3 * scale, name).toBeLessThan(far);
      }
    }
    expect(pairs).toBeGreaterThan(1_000);
  });

  it('moves the arrow to the farther of two targets outward, where there is room', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [20, 330], [20, 320]);
    const [closer, farther] = drawnPointers(g, 1).map(({ arrow }) => arrow.y);
    expect(closer).toBeCloseTo(2.5, 9);
    expect(farther).toBeCloseTo(3.8, 9);
  });

  it.each([1, 1.6, 2.4])('keeps every arrow and label off the rig, wherever two close targets are: size %d', (scale) => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const rig: Box = { x: 0, y: 0, w: RIG.halfWidth, h: RIG.halfHeight };
    const cells = [298, 299, 300, 301, 302].flatMap((row) => [16, 17, 18, 19, 20, 21, 22, 23, 24].map((x) => [x, row] as const));
    for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
      survey(g, a, b);
      for (const { arrow, label } of drawnPointers(g, scale)) {
        expect(cover(label, rig), `${a} and ${b}`).toBe(false);
        expect(Math.hypot(arrow.x, arrow.y), `${a} and ${b}`).toBeGreaterThan(0.8 - 1e-9);
      }
    }
  });

  it('moves an arrow inward only as far as it has to, and never onto the rig', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [20, 303], [20, 304]);
    const [inner = NaN, outer = NaN] = drawnPointers(g, 2.4).map(({ arrow }) => Math.hypot(arrow.x, arrow.y) / 2.4);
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
      survey(g, [20, 320], [x, row]);
      const arrow = drawnPointers(g, 1)[1]?.arrow;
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

  it('keeps arrows apart that lie on one line, also when others lie next to them', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const cells = [303, 308, 313, 318, 323].flatMap((row) => [21, 23, 25, 27, 29, 31].map((x) => [x, row] as const));
    for (const [i, a] of cells.entries()) for (const b of cells.slice(i + 1)) {
      survey(g, a, b);
      g.jobs.push(
        { kind: 'gallery', fromRow: 306, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true },
        { kind: 'delivery', ore: 0, units: 5, place: { fromRow: 309, side: null, found: [0, 0] }, pay: 1, accepted: true },
      );
      const drawn = drawnPointers(g, 1);
      expect(drawn).toHaveLength(4);
      expect(drawn.some((one, k) => drawn.slice(k + 1).some((other) => cover(one.arrow, other.arrow))), `${a} and ${b}`).toBe(false);
    }
  });

  it('leaves a label where it was while that place is free, so it does not switch sides on the way', () => {
    const g = plainGame();
    const places: Places = new Map();
    const labelsAt = (y: number, known?: Places): number[] => {
      Object.assign(g.rig, { x: 20.5, y });
      survey(g, [20, 304], [20, 305]);
      return drawnPointers(g, 1, known).map(({ arrow, label }) => Number((label.x - arrow.x).toFixed(3)));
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
      survey(g, [20, 304], [20, 305]);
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
    survey(g, [32, 300], [12, 290], [20, 315]);
    g.outposts.push({ x: 30, row: 280 });
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, 1);
    const turns = ctx.calls.filter((c) => c.name === 'rotate').map((c) => Number(c.args[0]));
    const targets = pointerTargets(g);
    expect(turns).toHaveLength(4);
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
    expect(Math.abs(x - g.rig.x)).toBeCloseTo(0.8, 9);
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
    expect([across[0], across[2]].map((x) => Math.abs(x ?? 0))).toEqual([expect.closeTo(0.8, 9), expect.closeTo(0.8, 9)]);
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

  it('counts only the markers behind the nearest one as further markers', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    const extras = (): (boolean | undefined)[] => pointerTargets(g).map((t) => t.isExtra);
    survey(g, [20, 340], [20, 320], [20, 330], [20, 350]);
    g.jobs.push({ kind: 'gallery', fromRow: 345, tiles: 9, dug: 0, width: 9, columns: [], pay: 1, accepted: true });
    expect(pointerTargets(g).map((t) => Math.round(t.dy + g.rig.y - 0.5))).toEqual([320, 330, 340, 345]);
    expect(extras()).toEqual([undefined, true, true, undefined]);
    // The nearest one is in the light and needs no arrow, so the next one takes its place.
    g.upgrades.lamp = 5;
    survey(g, [21, 300], [20, 320], [20, 330]);
    expect(sightAt(g, 21, 300)).toBe('lit');
    expect(extras()).toEqual([undefined, true]);
  });

  it('paints the arrow to an outpost in another color than those to a job', () => {
    const g = plainGame();
    putInCell(g, 20, 300);
    survey(g, [32, 300], [12, 290]);
    g.outposts.push({ x: 20, row: 293 });
    const ctx = makeContext(100, 100);
    const colors: unknown[] = [];
    Object.assign(ctx, { fill: () => { colors.push(ctx.fillStyle); } });
    drawPointers(ctx, g, 1);
    expect(pointerTargets(g).map((t) => t.name)).toEqual(['Outpost ', undefined, undefined]);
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
  const OPEN: Room = { left: -12, right: 12, top: -6, bottom: 6 };
  /** Something this far below the rig, and this far to the side. */
  const below = (key: string, dy: number, more: Partial<Target> = {}): Target => ({ key, dx: 0, dy, cell: [0, 0], color: '#fff', ...more });
  const lay = (targets: readonly Target[], room: Partial<Room>, places: Places = new Map(), dt = Infinity, scale = 1): Pointer[] =>
    layPointers(targets, scale, { ...OPEN, ...room }, places, dt);
  const isOnLine = (p: Pointer): boolean => p.beside === null;

  it('keeps arrows on their lines while they fit there, each a bit closer', () => {
    const targets = [below('a', 40), below('b', 50), below('c', 60)];
    const reaches = (bottom: number): number[] => lay(targets, { bottom }).map(({ arrow }) => arrow.y);
    expect(reaches(6)).toEqual([2.5, 3.8, 5.1].map((y) => expect.closeTo(y, 9)));
    // The tip of the last one ends at the edge.
    expect(reaches(4.83)).toEqual([2.5, 3.8, 4.5].map((y) => expect.closeTo(y, 9)));
    expect(reaches(3.33)).toEqual([1.8, 2.4, 3].map((y) => expect.closeTo(y, 9)));
  });

  it('puts the others beside the rig when only the nearest fits, and they still point at their targets', () => {
    const targets = [below('a', 40), below('b', 50, { name: 'Gallery ', columns: [-20, 20] }), below('c', 60, { dx: 4 })];
    const pointers = lay(targets, { bottom: 1.6 });
    expect(pointers.map(isOnLine)).toEqual([true, false, false]);
    expect(pointers.map(({ target }) => target.key)).toEqual(['a', 'b', 'c']);
    const [, gallery, ore] = pointers;
    if (!gallery || !ore) throw new Error('three arrows were expected');
    for (const { arrow, label } of [gallery, ore]) {
      expect(Math.abs(arrow.x)).toBeCloseTo(0.8, 9);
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
      const [one] = lay([below('far', 35 * down, { dx: 30 * across })], { bottom: 0.9, top: -0.9 });
      expect([one?.beside === null, Math.sign(one?.arrow.x ?? 0), Math.sign(one?.arrow.y ?? 0)]).toEqual([false, across, down]);
    }
    // On its line, an arrow to this one would point back at the rig.
    for (const dx of [0.3, 0.85, -0.85]) {
      const [close] = lay([below('close', 0.6, { dx })], {});
      if (!close) throw new Error('no arrow');
      expect(close.beside).not.toBeNull();
      expect(Math.hypot(close.arrow.x - dx, close.arrow.y - 0.6), `${dx} aside`).toBeGreaterThan(0.4);
    }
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

  it('gives a further marker an arrow only where nothing moves for it', () => {
    const targets = [below('a', 40), below('b', 50, { isExtra: true })];
    const reaches = (bottom: number, places?: Places): number[] => lay(targets, { bottom }, places).map(({ arrow }) => arrow.y);
    expect(reaches(6)).toEqual([expect.closeTo(2.5, 9), expect.closeTo(3.8, 9)]);
    expect(reaches(4)).toEqual([expect.closeTo(2.5, 9)]);
    // A job comes before a marker that is closer.
    const places: Places = new Map();
    expect(lay([below('a', 40), below('b', 50, { isExtra: true }), below('c', 60)], { bottom: 4.2 }, places).map(({ target }) => target.key)).toEqual(['a', 'c']);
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
    const targets = [below('a', 40), below('b', 50), below('c', 60, { isExtra: true }), below('d', 70, { dx: 8, name: 'Gallery ' })];
    for (let edge = 1.2; edge < 6; edge += 0.04) {
      const places: Places = new Map();
      const now = (frame: number): string => lay(targets, { bottom: edge + (frame % 2) * 0.1 }, places, 1 / 60).map((p) => `${p.target.key} ${p.beside} ${p.side}`).join();
      for (let frame = 0; frame < 4; frame++) now(frame);
      const first = now(4);
      for (let frame = 5; frame < 100; frame++) expect(now(frame), `edge at ${edge}`).toBe(first);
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

it('gives a message its full size from the first letter, so it does not push arrows away line by line', () => {
  document.body.insertAdjacentHTML('beforeend', '<div id="radio" hidden></div>');
  const radio = new RadioPanel();
  const message = pick(RADIO, 0);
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
function look(canvas: HTMLCanvasElement, scene: Scene, g: Game, dt = 1 / 60): Seen[] {
  const { calls } = contextOf(canvas);
  calls.length = 0;
  scene.draw(g, new Effects(), 1, dt, null, false);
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
  afterEach(() => { document.body.classList.remove('touch'); document.getElementById('radio')?.remove(); });

  /** What is wrong with the arrows of one frame. */
  function problems(scene: Scene, g: Game, seen: readonly Seen[]): string[] {
    const edges = coveredForArrows(g);
    const isFree = (box: Box): boolean => box.x - box.w > edges.sides - 1 && box.x + box.w < width - edges.sides + 1
      && box.y - box.h > edges.top - 1 && box.y + box.h < height - edges.bottom + 1;
    const wanted = new Set(pointerTargets(g).map((t) => t.name ?? ''));
    const at = scene.rigOnScreen(g);
    const lap = (a: Box, b: Box): boolean => cover({ ...a, w: a.w - 0.5, h: a.h - 0.5 }, { ...b, w: b.w - 0.5, h: b.h - 0.5 });
    return [
      ...seen.flatMap(({ text, arrow, label }, i) => [
        isFree(arrow) ? '' : `the arrow ${text} is covered`,
        isFree(label) ? '' : `the label ${text} is covered`,
        lap(arrow, { ...at, w: 0.3 * at.tile, h: 0.3 * at.tile }) ? `the arrow ${text} is on the rig` : '',
        ...seen.map((other, k) => (k !== i && (lap(arrow, other.arrow) || lap(label, other.label) || lap(arrow, other.label)) ? `${text} and ${other.text}` : '')),
      ]),
      ...[...wanted].map((name) => (seen.some(({ text }) => nameOf(text) === name) ? '' : `no arrow for ${name || 'a marker'}`)),
    ].filter((problem) => problem);
  }

  it('are free to see with every mix of jobs, at every zoom, in town and in the ground', () => {
    const wrong: string[] = [];
    let arrows = 0;
    for (const zoom of [0.01, 1, 100]) {
      const canvas = document.createElement('canvas');
      const scene = new Scene(canvas, zoom);
      for (const items of [0, 4]) for (const row of [15, 200]) for (const mix of [1, 2, 3, 4, 5, 6, 7]) {
        const g = plainGame();
        g.upgrades.lamp = 2;
        for (const id of ITEM_IDS.slice(0, items)) g.items[id] = 1;
        g.jobs.splice(0, g.jobs.length, ...jobsAt(row).filter((_, i) => mix & (1 << i)));
        const places = [...Array.from({ length: 9 }, (_, i) => [0.6 + i * 4.85, -RIG.halfHeight]),
          ...[-12, 1, 20].flatMap((down) => [0.6, 20.5, 39.4].map((x) => [x, row + down + 0.6]))];
        for (const [x = 0, y = 0] of places) {
          Object.assign(g.rig, { x, y, grounded: true });
          scene.snapTo(g);
          // A second is enough to come from any other place.
          const seen = look(canvas, scene, g, 1);
          arrows += seen.length;
          wrong.push(...problems(scene, g, seen).map((problem) => `${problem}, with the rig at ${x}, ${y}, ${mix} at row ${row}, zoom ${zoom}`));
        }
      }
    }
    expect(arrows).toBeGreaterThan(3_000);
    expect(wrong).toEqual([]);
  });

  it('glide when something comes up at the edge: over town, at an outpost, and with a message', () => {
    const radio = document.createElement('div');
    radio.id = 'radio';
    document.body.append(radio);
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    g.upgrades.lamp = 2;
    g.jobs.splice(0, g.jobs.length, ...jobsAt(200));
    g.outposts.push({ x: 20, row: 90 });
    let changes = 0;
    for (const [name, y, change] of [
      ['town', 0.05, () => { g.rig.y = -0.05; }],
      ['an outpost', 90.64, () => { g.rig.grounded = true; }],
      ['a message', 60.6, () => { radio.hidden = false; }],
    ] as const) {
      Object.assign(g.rig, { x: 20.5, y, grounded: false });
      radio.hidden = true;
      scene.snapTo(g);
      for (let i = 0; i < 60; i++) look(canvas, scene, g);
      let last = look(canvas, scene, g);
      const covered = JSON.stringify(coveredForArrows(g));
      change();
      if (JSON.stringify(coveredForArrows(g)) !== covered) changes++;
      const unit = Math.max(scene.rigOnScreen(g).tile, 38);
      for (let i = 0; i < 60; i++) {
        const seen = look(canvas, scene, g);
        for (const { text, place } of seen) {
          const [x, down] = last.find((one) => one.text === text)?.place ?? place;
          expect(Math.hypot(place[0] - x, place[1] - down) / unit, `${text} in frame ${i}, ${name}`).toBeLessThan(0.3);
        }
        last = seen;
      }
      expect(problems(scene, g, last), name).toEqual([]);
    }
    expect(changes).toBe(width > 1000 ? 2 : 1);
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
      scene.snapTo(g);
      const unit = Math.max(scene.rigOnScreen(g).tile, 38);
      let known = new Map<string, readonly (readonly [number, number])[]>();
      const turns = new Map<string, number>();
      for (let i = 0; i < 700 && g.rig.y < 125; i++) {
        run(g, 1 / 61);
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
          if (!name) continue; // Which marker is the nearest changes on the way.
          const [a, b] = before.get(name) ?? [];
          known.set(name, b ? [b, place] : a ? [a, place] : [place]);
          const last = b ?? a;
          if (last && Math.hypot(place[0] - last[0], place[1] - last[1]) > 0.3 * unit) wrong.push(`${name}jumps ${when}`);
          if (!a || !b) continue;
          const [there, back] = [[b[0] - a[0], b[1] - a[1]], [place[0] - b[0], place[1] - b[1]]] as const;
          if (Math.min(Math.hypot(...there), Math.hypot(...back)) > 0.5 && there[0] * back[0] + there[1] * back[1] < 0) turns.set(name, (turns.get(name) ?? 0) + 1);
        }
      }
      // An arrow can turn around once or twice, when it comes to a new place while the camera catches up.
      for (const [name, count] of turns) if (count > 2) wrong.push(`${name}turns around ${count} times, jobs at row ${row}, zoom ${zoom}`);
      expect(g.rig.y).toBeGreaterThan(100);
    }
    expect(wrong).toEqual([]);
  });
});
