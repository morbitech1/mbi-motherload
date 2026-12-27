import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { OUTPOST } from '../src/data/outposts';
import { pointerTargets } from '../src/render/pointers';
import { buyItem, itemPrice, tremor, useItem } from '../src/sim/game';
import { gateAt, travel } from '../src/sim/outposts';
import { loadGame, serialize } from '../src/sim/save';
import type { Game } from '../src/sim/state';
import { CELL, oreCell, relicCell, rockCell } from '../src/sim/tiles';
import { getCell, setCell } from '../src/sim/world';
import { plainGame, putInCell, run } from './helpers';

/** Builds an outpost in a fresh cell. */
function build(g: Game, x: number, row: number): boolean {
  putInCell(g, x, row);
  g.items.outpost = 1;
  return useItem(g, 'outpost');
}

function refusal(g: Game): string | undefined {
  const event = g.events.splice(0).find((e) => e.kind === 'itemRefused');
  return event?.kind === 'itemRefused' ? event.reason : undefined;
}

function standOnPad(g: Game): void {
  Object.assign(g.rig, { x: WORLD.spawnX, y: -0.5, vx: 0, vy: 0, action: { kind: 'free' } });
  run(g, 0.3);
}

function reload(g: Game, edit: (data: Record<string, unknown>) => void = () => {}): Game {
  const data: Record<string, unknown> = JSON.parse(serialize(g));
  edit(data);
  const loaded = loadGame({ getItem: () => JSON.stringify(data), setItem: () => {}, removeItem: () => {} });
  if (loaded.kind !== 'loaded') throw new Error(`save did not load: ${loaded.kind}`);
  return loaded.game;
}

describe('outpost kits', () => {
  it('cost more each time, one at a time, until all are built', () => {
    const g = plainGame();
    g.cash = 1e9;
    OUTPOST.prices.forEach((price, i) => {
      const before = g.cash;
      expect(itemPrice(g, 'outpost')).toBe(price);
      expect(buyItem(g, 'outpost')).toBe(true);
      expect(before - g.cash).toBe(price);
      expect(buyItem(g, 'outpost')).toBe(false);
      putInCell(g, 10, 40 + i * 40);
      expect(useItem(g, 'outpost')).toBe(true);
    });
    expect(itemPrice(g, 'outpost')).toBeNull();
    expect(buyItem(g, 'outpost')).toBe(false);
    expect(g.outposts).toHaveLength(OUTPOST.prices.length);
  });

  it('keep the kit and say why when the spot is wrong', () => {
    const g = plainGame();
    expect(build(g, 10, OUTPOST.minRow - 1)).toBe(false);
    expect(refusal(g)).toContain('55 m');
    expect(build(g, 10, OUTPOST.maxRow + 1)).toBe(false);
    expect(refusal(g)).toBe('Too close to the chamber');
    expect(build(g, 10, 50)).toBe(true);
    expect(build(g, 14, 55)).toBe(false);
    expect(refusal(g)).toBe('Too close to another outpost');
    putInCell(g, 10, 90);
    g.rig.grounded = false;
    expect(useItem(g, 'outpost')).toBe(false);
    expect(refusal(g)).toBe('Stand still on the ground first');
    putInCell(g, 10, 90);
    run(g, 0.1, { down: true });
    expect(g.rig.action.kind).toBe('digging');
    expect(useItem(g, 'outpost')).toBe(false);
    expect(refusal(g)).toBe('Stand still on the ground first');
    g.rig.action = { kind: 'free' };
    for (const cell of [oreCell(0), relicCell(0), CELL.echo]) {
      putInCell(g, 10, 160);
      setCell(g.world, 10, 161, cell);
      expect(useItem(g, 'outpost')).toBe(false);
      expect(refusal(g)).toBe('Dig out what is right below first');
      expect(getCell(g.world, 10, 161)).toBe(cell);
    }
    expect(g.items.outpost).toBe(1);
    expect(g.outposts).toHaveLength(1);
  });

  it('do not seal the open shaft next to a ledge', () => {
    const g = plainGame();
    putInCell(g, 10, 60);
    for (let y = 60; y < 90; y++) setCell(g.world, 11, y, CELL.empty);
    g.rig.x = 11.2;
    run(g, 0.1);
    expect(g.rig.grounded).toBe(true);
    g.items.outpost = 1;
    expect(useItem(g, 'outpost')).toBe(false);
    expect(getCell(g.world, 11, 61)).toBe(CELL.empty);
  });

  it('need a way further down, also behind the cell next to them', () => {
    // A pocket of soil or old tunnel, five wide, in rock that the drill cannot cut.
    for (const inside of [CELL.soil, CELL.empty]) {
      const g = plainGame();
      const wall = (open: number | null): void => {
        for (let y = 119; y <= 122; y++) {
          for (let x = 17; x <= 23; x++) {
            const edge = y === 119 || y === 122 || x === 17 || x === 23;
            setCell(g.world, x, y, !edge ? (y === 121 ? CELL.soil : inside) : x === open && y === 122 ? CELL.soil : rockCell(3));
          }
        }
      };
      // The only gap below may not be the one that the outpost's own floor closes.
      for (const gap of [null, 20]) {
        wall(gap);
        expect(build(g, 20, 120)).toBe(false);
        expect(refusal(g)).toBe('An outpost here would block the way down. Try higher up');
      }
      wall(22);
      expect(build(g, 20, 120)).toBe(true);
    }
  });

  it('look 40 m down for that way, and leave the ground as it is', () => {
    // One solid layer of hard rock, this many rows below the outpost.
    for (const [below, allowed] of [[2, false], [8, false], [9, true]] as const) {
      const g = plainGame();
      for (let x = 0; x < g.world.width; x++) setCell(g.world, x, 120 + below, rockCell(3));
      putInCell(g, 20, 120);
      const before = g.world.cells.slice();
      g.items.outpost = 1;
      expect(useItem(g, 'outpost'), `rock ${below} rows below`).toBe(allowed);
      if (allowed) before[121 * g.world.width + 20] = CELL.foundation;
      expect(g.world.cells).toEqual(before);
    }
  });

  it('need 12 tiles between two outposts', () => {
    const g = plainGame();
    expect(build(g, 10, 60)).toBe(true);
    expect(build(g, 21, 60)).toBe(false);
    expect(build(g, 10, 71)).toBe(false);
    expect(build(g, 22, 60)).toBe(true);
  });
});

describe('arrows', () => {
  const names = (g: Game): (string | undefined)[] => pointerTargets(g).map((t) => t.name);

  it('point to the nearest outpost, while the surface is further away', () => {
    const g = plainGame();
    build(g, 10, 60);
    build(g, 10, 160);
    putInCell(g, 20, 100);
    expect(names(g)).toEqual(['Outpost ']);
    expect(pointerTargets(g)[0]?.dy).toBeCloseTo(60 - 100, 0);
    putInCell(g, 20, 130);
    expect(pointerTargets(g)[0]?.dy).toBeCloseTo(160 - 130, 0);
    putInCell(g, 20, 25);
    expect(names(g)).toEqual([]);
    putInCell(g, 12, 60);
    expect(names(g)).toEqual([]);
  });
});

describe('the radio', () => {
  it('mentions outpost kits at 300 m, and not before', () => {
    for (const [row, heard] of [[58, false], [59, true]] as const) {
      const g = plainGame();
      putInCell(g, 10, row);
      const messages = run(g, 0.1).flatMap((e) => (e.kind === 'radio' ? [e.message] : []));
      expect(messages.some((m) => m.text.includes('outpost kits')), `row ${row}`).toBe(heard);
    }
  });
});

describe('outposts', () => {
  it('take the rig to town and back, and only from their own cell or the pad', () => {
    const g = plainGame();
    standOnPad(g);
    expect(gateAt(g)).toBeNull();
    build(g, 10, 60);
    const [outpost] = g.outposts;
    if (!outpost) throw new Error('no outpost');
    expect(gateAt(g)).toEqual({ kind: 'outpost', outpost });
    expect(travel(g, outpost)).toBe(true);
    run(g, 0.3);
    expect(g.rig.y).toBeLessThan(0);
    expect(gateAt(g)).toEqual({ kind: 'pad' });
    const { fuel, hull } = g.rig;
    expect(travel(g, outpost)).toBe(true);
    run(g, 0.3);
    expect([Math.floor(g.rig.x), Math.floor(g.rig.y)]).toEqual([10, 60]);
    expect(g.rig.grounded).toBe(true);
    expect(g.rig.hull).toBe(hull);
    expect(g.rig.fuel).toBeCloseTo(fuel, 1);
    putInCell(g, 12, 60);
    expect(gateAt(g)).toBeNull();
    expect(travel(g, outpost)).toBe(false);
    g.rig.x = 5;
    g.rig.y = -0.36;
    expect(travel(g, outpost)).toBe(false);
  });

  it('do not take a rig that flies or digs', () => {
    const g = plainGame();
    build(g, 10, 60);
    const [outpost] = g.outposts;
    if (!outpost) throw new Error('no outpost');
    run(g, 0.1, { left: true });
    expect(g.rig.action.kind).toBe('digging');
    expect(gateAt(g)).toBeNull();
    expect(travel(g, outpost)).toBe(false);
    putInCell(g, 10, 60);
    Object.assign(g.rig, { action: { kind: 'free' }, grounded: false });
    expect(gateAt(g)).toBeNull();
    expect(travel(g, outpost)).toBe(false);
    Object.assign(g.rig, { x: WORLD.spawnX, y: -3 });
    expect(travel(g, outpost)).toBe(false);
  });

  it('keep their floor through digging, blasts and tremors', () => {
    const g = plainGame();
    g.deepestRow = 100;
    build(g, 10, 60);
    run(g, 2, { down: true });
    expect(Math.floor(g.rig.y)).toBe(60);
    g.items.breach = 1;
    useItem(g, 'breach');
    run(g, 1);
    expect(getCell(g.world, 10, 61)).toBe(CELL.foundation);
    standOnPad(g);
    for (let i = 0; i < 60; i++) tremor(g);
    expect(getCell(g.world, 10, 60)).toBe(CELL.empty);
  });

  it('all stay in reach after a tremor, and so does the surface', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = plainGame(seed);
      g.deepestRow = 170;
      build(g, 14, 60);
      build(g, 14, 150);
      const open: [number, number][] = [[12, 60], [13, 60], [12, 150], [13, 150]];
      for (let y = 0; y <= 150; y++) open.push([12, y]);
      for (const [x, y] of open) setCell(g.world, x, y, CELL.empty);
      putInCell(g, 12, 130);
      tremor(g);
      for (const [x, y] of open) expect(getCell(g.world, x, y), `seed ${seed}, column ${x}, row ${y}`).toBe(CELL.empty);
    }
  });

  it('do not stop a tremor from closing a longer way to the surface', () => {
    let closed = 0;
    for (let seed = 1; seed <= 5; seed++) {
      const g = plainGame(seed);
      g.deepestRow = 140;
      for (let x = 11; x <= 30; x++) setCell(g.world, x, 130, CELL.empty);
      for (let y = 0; y <= 130; y++) for (const x of [11, 30]) setCell(g.world, x, y, CELL.empty);
      putInCell(g, 11, 130);
      tremor(g);
      for (let y = 0; y <= 130; y++) {
        expect(getCell(g.world, 11, y), `seed ${seed}, row ${y}`).toBe(CELL.empty);
        if (getCell(g.world, 30, y) !== CELL.empty) closed++;
      }
    }
    expect(closed).toBeGreaterThan(0);
  });

  it('count as a way home when a tremor closes tunnels', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const g = plainGame(seed);
      g.deepestRow = 140;
      build(g, 10, 60);
      for (let y = 60; y <= 130; y++) setCell(g.world, 11, y, CELL.empty);
      putInCell(g, 11, 130);
      tremor(g);
      for (let y = 60; y <= 130; y++) expect(getCell(g.world, 11, y), `seed ${seed}, row ${y}`).toBe(CELL.empty);
    }
  });

  it('are kept in saves', () => {
    const g = plainGame();
    build(g, 10, 60);
    g.items.outpost = 1;
    const loaded = reload(g);
    expect(loaded.outposts).toEqual([{ x: 10, row: 60 }]);
    expect(loaded.items.outpost).toBe(1);
    expect(getCell(loaded.world, 10, 61)).toBe(CELL.foundation);
  });

  it('are missing from older saves, which still load', () => {
    const loaded = reload(plainGame(), (data) => {
      delete data['outposts'];
      const items = data['items'];
      if (typeof items === 'object' && items !== null) Reflect.deleteProperty(items, 'outpost');
    });
    expect(loaded.outposts).toEqual([]);
    expect(loaded.items.outpost).toBe(0);
  });
});
