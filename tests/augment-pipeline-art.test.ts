// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { PIPELINE_SOUND } from '../src/audio/augments/pipeline';
import type { ActiveLevel } from '../src/data/augments';
import { PIPELINE_LOOK } from '../src/render/augments/pipeline';
import { Effects } from '../src/render/fx';
import { PIPELINE } from '../src/sim/augments/pipeline';
import { maxFuel, type Game } from '../src/sim/state';
import { DT, plainGame, putInCell, run, withAugment } from './helpers';
import { makeContext, recordDrawing, type Call } from './recorder';

recordDrawing();
const [X, ROW] = [20, 200];

/** A rig that is this many rows below the outpost. */
function plumber(below: number, tier = 3): Game {
  const g = withAugment(plainGame(), 'pipeline', tier);
  g.outposts.push({ x: X, row: ROW });
  g.tremorIn = 1e9;
  putInCell(g, X, ROW + below);
  g.rig.fuel = maxFuel(g) * 0.5;
  run(g, DT);
  return g;
}

function drawn(g: Game, what: 'rig' | 'world' | 'overDark', level: ActiveLevel = 1): readonly Call[] {
  const ctx = makeContext(100, 100);
  PIPELINE_LOOK[what]?.(ctx, g, level, 1);
  return ctx.calls;
}

describe('the Pipeline on the screen', () => {
  it('is a pipe from the rig to the outpost while the line has the rig', () => {
    const g = plumber(8);
    const pipe = drawn(g, 'world').find(({ name }) => name === 'lineTo');
    expect(pipe?.args).toEqual([expect.closeTo(X + 0.5, 5), expect.closeTo(ROW + 0.5, 5)]);
    expect(drawn(plumber(12), 'world')).toEqual([]);
  });

  it('has more fuel in the pipe the longer it is', () => {
    const drops = (below: number): number => drawn(plumber(below), 'world').filter(({ name }) => name === 'arc').length;
    expect(drops(8)).toBeGreaterThan(drops(3));
  });

  it('shows the edge of the line close to it, and brighter the closer the rig is', () => {
    const edge = (below: number): number => {
      const shown = drawn(plumber(below), 'overDark').find(({ name }) => name === 'stroke');
      return shown ? Number(/,([\d.]+)\)$/.exec(String(shown.style))?.[1]) : 0;
    };
    expect(edge(PIPELINE.tiles[1] + 20)).toBe(0);
    expect(edge(PIPELINE.tiles[1] + 5)).toBeGreaterThan(0);
    expect(edge(PIPELINE.tiles[1])).toBeGreaterThan(edge(PIPELINE.tiles[1] + 5));
  });

  it('shows one edge below everything at tier 6, which is lowest under the outpost', () => {
    const line = drawn(plumber(20, 6), 'overDark', 3).filter(({ name }) => name === 'lineTo').map(({ args: [x, y] }) => [Number(x), Number(y)] as const);
    const lowest = Math.max(...line.map(([, y]) => y));
    expect(lowest).toBeCloseTo(ROW + 0.5 + PIPELINE.tiles[3], 0);
    expect(line.filter(([, y]) => y === lowest).every(([x]) => Math.abs(x - X) <= 1)).toBe(true);
    for (const [, y] of line) expect(y).toBeGreaterThanOrEqual(ROW + 0.5);
  });

  it('has a lamp on the rig that is on while the line has the rig', () => {
    const lamp = (g: Game): unknown => drawn(g, 'rig').filter(({ name }) => name === 'fill').at(-1)?.style;
    const full = plumber(5);
    full.rig.fuel = maxFuel(full);
    expect(lamp(full)).not.toBe(lamp(plumber(30)));
  });

  it('says what happens in words', () => {
    const fx = new Effects();
    const label = vi.spyOn(fx, 'label');
    for (const kind of ['linked', 'left', 'full'] as const) PIPELINE_LOOK.cue?.(fx, plumber(5), { kind });
    expect(label.mock.calls.map(([, , text]) => text)).toEqual(['Pipeline: free fuel', 'The pipeline ends here', 'Tank full']);
  });
});

describe('the sound of the Pipeline', () => {
  const tones = (kind: 'linked' | 'left' | 'full', share: number): number => {
    const g = plumber(5);
    g.rig.fuel = maxFuel(g) * share;
    const sound = { tone: vi.fn(), hiss: vi.fn(), ring: vi.fn() };
    PIPELINE_SOUND(sound, { kind }, g);
    return sound.tone.mock.calls.length;
  };

  it('gurgles longer the emptier the tank is', () => {
    expect(tones('linked', 0.1)).toBeGreaterThan(tones('linked', 0.6));
    expect(tones('linked', 0.6)).toBeGreaterThan(tones('linked', 1));
    expect(tones('linked', 1)).toBeGreaterThan(0);
  });

  it('is there when the line lets go and when the tank is full', () => {
    for (const kind of ['left', 'full'] as const) expect(tones(kind, 1), kind).toBeGreaterThan(0);
  });
});
