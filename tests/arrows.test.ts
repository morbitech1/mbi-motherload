// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { RIG } from '../src/config';
import { GALLERY } from '../src/data/jobs';
import { Effects } from '../src/render/fx';
import { drawPointers, pointerTargets } from '../src/render/pointers';
import { Scene } from '../src/render/scene';
import type { Job } from '../src/sim/jobs';
import { sightAt } from '../src/sim/sight';
import type { Game } from '../src/sim/state';
import { plainGame, putInCell } from './helpers';
import { contextOf, makeContext, recordDrawing } from './recorder';

recordDrawing();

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
  function drawnPointers(g: Game, scale: number, places?: Map<string, number>): { arrow: Box; label: Box }[] {
    const ctx = makeContext(100, 100);
    drawPointers(ctx, g, scale, places);
    const moves = ctx.calls.filter((c) => c.name === 'translate').map(({ args: [x, y] }) => [Number(x), Number(y)] as const);
    return ctx.calls.filter((c) => c.name === 'fillText').map(({ args: [text] }, i) => {
      const [[x, y] = [NaN, NaN], [aside, down] = [NaN, NaN]] = moves.slice(i * 2);
      const arrow = { x: x - g.rig.x, y: y - g.rig.y, w: 0.2 * scale, h: 0.2 * scale };
      // The widest letters of this size are about 0.14 tiles wide.
      return { arrow, label: { x: arrow.x + aside * scale, y: arrow.y + down * scale, w: String(text).length * 0.065 * scale, h: 0.12 * scale } };
    });
  }
  interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  const cover = (a: Box, b: Box): boolean => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;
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
    const places = new Map<string, number>();
    const labelsAt = (y: number, known?: Map<string, number>): number[] => {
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

  it('keeps the places of the labels from one frame to the next', () => {
    const canvas = document.createElement('canvas');
    const scene = new Scene(canvas);
    const g = plainGame();
    const fx = new Effects();
    const labelAt = (y: number): unknown => {
      Object.assign(g.rig, { x: 20.5, y });
      survey(g, [20, 304], [20, 305]);
      const { calls } = contextOf(canvas);
      calls.length = 0;
      frame(scene, g, fx);
      const text = calls.findIndex((c) => c.name === 'fillText' && String(c.args[0]).endsWith(' m'));
      return calls.slice(0, text).findLast((c) => c.name === 'translate')?.args[0];
    };
    expect(labelAt(300.6)).toBeCloseTo(0, 9);
    const aside = labelAt(301.8);
    expect(aside).toBeGreaterThan(0.5);
    expect(labelAt(300.6)).toBeCloseTo(Number(aside), 9);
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
    const places = new Map<string, number>();
    let groups = 0;
    for (const [i, a] of cells.entries()) for (const [j, b] of cells.entries()) for (const c of cells.slice(j + 1)) {
      if (j <= i) continue;
      survey(g, a, b, c);
      const drawn = drawnPointers(g, 1.6, places);
      expect(drawn).toHaveLength(3);
      groups++;
      for (const [k, { label }] of drawn.entries()) {
        const others = drawn.filter((_, other) => other !== k);
        expect(others.some((o) => cover(label, o.label) || cover(label, o.arrow)), `${a} ${b} ${c}`).toBe(false);
      }
    }
    expect(groups).toBe(455);
  });
});
