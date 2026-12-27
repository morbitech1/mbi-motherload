import { describe, expect, it } from 'vitest';
import { WORLD } from '../src/config';
import { OUTPOST } from '../src/data/outposts';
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
    for (const x of [19, 21]) setCell(g.world, x, 120, rockCell(3));
    expect(build(g, 20, 120)).toBe(false);
    expect(refusal(g)).toBe('No room to dig out from here');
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
