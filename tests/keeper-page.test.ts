// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { RIG } from '../src/config';
import { Effects } from '../src/render/fx';
import { drawKeeper, drawKeeperAttacks } from '../src/render/keeperArt';
import { FLOOR } from '../src/sim/arena';
import { KEEPER, LANE, LONG_SPINES, PAST_MIDDLE, SIDE_OUT, SIDE_UP, signOf, type Attack, type AttackKind } from '../src/sim/keeper';
import type { Game } from '../src/sim/state';
import { keeperOf, until } from './helpers';
import { enterKeeper } from './keeperPilot';
import { begin, currentGame, play, playUntil } from './page';
import { makeContext, type Call } from './recorder';

const SIGNS = {
  spines: { kind: 'windup', next: 'spines', left: 0.5 },
  half: { kind: 'windup', next: 'spines', left: 0.5, side: 1 },
  leap: { kind: 'windup', next: 'leap', left: 0.5 },
  rubble: { kind: 'windup', next: 'rubble', left: 0.5, free: 1 },
} as const satisfies Partial<Record<AttackKind, Attack>>;
const REST: Attack = { kind: 'stalk', left: 1 };

beforeEach(() => { localStorage.clear(); });

/** A fight with the rig on the back of the Keeper, which is about to do this. */
function facing(attack: Attack): Game {
  const g = enterKeeper(1, 4);
  const k = keeperOf(g);
  Object.assign(k, { mode: 'fighting', x: 20, attack: { ...attack } });
  Object.assign(g.rig, { x: 20, y: k.y - KEEPER.halfHeight - RIG.halfHeight, hull: 1e9, fuel: 1e9, onBoss: true, grounded: true });
  return g;
}

function drawn(attack: Attack, time = 1): readonly Call[] {
  const k = keeperOf(facing(attack));
  const ctx = makeContext(400, 400);
  drawKeeper(ctx, k, time);
  drawKeeperAttacks(ctx, k, time);
  return ctx.calls;
}
const named = (calls: readonly Call[], name: string): readonly (readonly number[])[] => calls.filter((call) => call.name === name).map(({ args }) => args.map(Number));

/** Every corner of what is drawn, in tiles from the middle of the Keeper, however the canvas was moved and turned. */
function corners(calls: readonly Call[]): readonly (readonly [number, number])[] {
  let [a, b, c, d, x, y] = [1, 0, 0, 1, 0, 0];
  const saved: (readonly number[])[] = [];
  const list: (readonly [number, number])[] = [];
  for (const { name, args } of calls) {
    const [p = 0, q = 0] = args.map(Number);
    if (name === 'save') saved.push([a, b, c, d, x, y]);
    else if (name === 'restore') [a = 1, b = 0, c = 0, d = 1, x = 0, y = 0] = saved.pop() ?? [];
    else if (name === 'translate') [x, y] = [x + a * p + c * q, y + b * p + d * q];
    else if (name === 'rotate') { const [cos, sin] = [Math.cos(p), Math.sin(p)]; [a, b, c, d] = [a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin]; }
    else if (name === 'scale') [a, b, c, d] = [a * p, b * p, c * q, d * q];
    else if (name === 'moveTo' || name === 'lineTo') list.push([x + a * p + c * q - 20, y + b * p + d * q - (FLOOR - KEEPER.halfHeight)]);
  }
  return list;
}

describe('the signs of the Keeper', () => {
  it('differ in shape and not only in color', () => {
    // The recorder leaves out every color.
    const shapes = [REST, ...Object.values(SIGNS)].map((attack) => JSON.stringify(drawn(attack)));
    expect(new Set(shapes).size).toBe(shapes.length);
  });

  /** How far each of the nine spines on the back sticks out, from left to right. */
  const spines = (attack: Attack): readonly number[] => {
    const lines = drawn(attack).filter(({ name }) => name === 'moveTo' || name === 'lineTo');
    const heights = new Map<string, number>();
    lines.forEach(({ name, args }, i) => {
      const tip = lines[i + 2];
      if (name !== 'moveTo' || tip?.name !== 'lineTo' || lines[i + 1]?.name !== 'lineTo') return;
      const [x, y] = args.map(Number);
      const at = Array.from({ length: 9 }, (_, n) => ((n - 4) / 4.4) * KEEPER.halfWidth * 0.88).findIndex((column) => Math.abs(column - 0.17 - Number(x)) < 0.001);
      if (at >= 0) heights.set(`${at}`, Number(y) - Number(tip.args[1]));
    });
    return Array.from({ length: 9 }, (_, n) => heights.get(`${n}`) ?? NaN);
  };

  it('show half the spines on that half and just past the middle, and flat ones on the other half', () => {
    const [all, half, rest] = [spines(SIGNS.spines), spines(SIGNS.half), spines(REST)];
    expect(all.every((height, i) => height > Number(rest[i]))).toBe(true);
    half.forEach((height, i) => {
      // The one left of the middle belongs to both halves too.
      if (i >= 3) expect(height, `${i}`).toBeCloseTo(Number(all[i]));
      else expect(height, `${i}`).toBeLessThan(Number(rest[i]) - 0.1);
    });
    const [glow] = named(drawn(SIGNS.half), 'rect');
    expect(glow?.[0]).toBe(-PAST_MIDDLE);
    const [other] = named(drawn({ ...SIGNS.half, side: -1 }), 'rect');
    expect(Number(other?.[0]) + Number(other?.[2])).toBeCloseTo(PAST_MIDDLE);
    expect(named(drawn(REST), 'rect')).toEqual([]);
  });

  it('show how far the spines on half the back will come, which is much further than the whole ones', () => {
    /** The highest corner of anything that is drawn over the back, on the glowing half. */
    const top = (attack: Attack): number => KEEPER.halfHeight + Math.min(...drawn(attack).filter(({ name, args }) => name === 'lineTo' && Number(args[0]) > 0.5).map(({ args }) => Number(args[1])));
    const out = { kind: 'spines', left: 0.4 } as const;
    expect(top(SIGNS.half)).toBeCloseTo(-LONG_SPINES, 0);
    expect(top({ ...out, side: 1 })).toBeCloseTo(top(SIGNS.half));
    expect(top(out)).toBeGreaterThan(-LONG_SPINES + 0.5);
    expect(top(SIGNS.spines)).toBeGreaterThan(-LONG_SPINES + 1);
  });

  it('show the spines at the edges of the whole back as far and as high as they reach, from the first moment', () => {
    /** How far what is drawn sticks out past the back on this side, and how high it gets out there. */
    const reach = (attack: Attack, side: number): readonly [number, number] => {
      const beside = corners(drawn(attack)).filter(([x]) => x * side > KEEPER.halfWidth);
      return [Math.max(0, ...beside.map(([x]) => x * side - KEEPER.halfWidth)), Math.max(0, ...beside.map(([, y]) => -y - KEEPER.halfHeight))];
    };
    for (const side of [-1, 1]) {
      for (const attack of [{ ...SIGNS.spines, left: 0.75 }, { ...SIGNS.spines, left: 0.01 }, { kind: 'spines', left: 0.4 }] as const) {
        const [out, up] = reach(attack, side);
        expect(out).toBeCloseTo(SIDE_OUT, 1);
        expect(up).toBeCloseTo(SIDE_UP, 1);
      }
      for (const attack of [REST, SIGNS.half, SIGNS.leap]) expect(reach(attack, side)[1]).toBe(0);
    }
  });

  it('show the way of the leap with arcs that rise over the back', () => {
    const arcs = (time: number): readonly number[] => named(drawn(SIGNS.leap, time), 'ellipse').filter(([x, y]) => x === 20 && Number(y) < FLOOR - KEEPER.halfHeight).map(([, y]) => Number(y));
    expect(arcs(1).length).toBeGreaterThan(5);
    expect(Math.min(...arcs(1))).toBeLessThan(FLOOR - 8);
    // The last one of them has just begun again at the back.
    const risen = arcs(1.02).filter((y, i) => y < Number(arcs(1)[i]));
    expect(risen.length).toBeGreaterThan(5);
    expect(named(drawn(REST), 'ellipse').filter(([x]) => x === 20)).toEqual([]);
  });

  it('show dust where rocks will fall, until they have: in two lanes, and beside its back on both sides', () => {
    const lanes = (calls: readonly Call[]): readonly number[] => [-2, -1, 0, 1, 2].filter((lane) => named(calls, 'fillRect').filter(([x, , width]) => Math.abs(Number(x) + Number(width) / 2 - 20 - lane * LANE) < 0.6).length > 10);
    expect(lanes(drawn(SIGNS.rubble))).toEqual([-2, -1, 0, 2]);
    expect(lanes(drawn({ ...SIGNS.rubble, free: 0 }))).toEqual([-2, -1, 1, 2]);
    expect(lanes(drawn(REST))).toEqual([]);
    const k = keeperOf(facing(REST));
    k.rocks = [{ x: 20 - LANE, y: FLOOR - 9, vy: 3, warn: 0, dusty: true }];
    const ctx = makeContext(400, 400);
    drawKeeperAttacks(ctx, k, 1);
    expect(lanes(ctx.calls)).toEqual([-1]);
    // Beside its back the dust goes on to the floor, and over it only to the shell.
    const lowest = (lane: number): number => Math.max(...named(drawn(SIGNS.rubble), 'fillRect').filter(([x, , width]) => Math.abs(Number(x) + Number(width) / 2 - 20 - lane * LANE) < 0.6).map(([, y, , height]) => Number(y) + Number(height)));
    expect(lowest(2)).toBeGreaterThan(FLOOR - 0.3);
    expect(lowest(0)).toBeLessThan(FLOOR - 2 * KEEPER.halfHeight + 0.3);
  });

  it('are gone from the picture once it is beaten, and so is its shaking and stamping', () => {
    const beaten = (attack: Attack, time: number): { readonly body: readonly Call[]; readonly around: readonly Call[] } => {
      const g = facing(attack);
      const k = keeperOf(g);
      k.hp = 0.01;
      until(g, () => g.status.kind === 'won', { down: true }, 0.1);
      const [body, around] = [makeContext(400, 400), makeContext(400, 400)];
      drawKeeper(body, k, time);
      drawKeeperAttacks(around, k, time);
      return { body: body.calls, around: around.calls };
    };
    for (const time of [1, 1.03]) for (const [name, attack] of Object.entries(SIGNS)) {
      expect(beaten(attack, time), `${name} ${time}`).toEqual({ body: beaten(REST, time).body, around: [] });
    }
  });

  it('come up on the real page, each with the event that brings its sound', () => {
    const heard = vi.spyOn(Sound.prototype, 'onEvent');
    const g = begin(facing({ kind: 'stalk', left: 0.01 }));
    g.rng.state = 6; // All four come soon with these dice.
    const k = keeperOf(g);
    const seen = new Map<AttackKind, string>();
    for (let t = 0; t < 60 && seen.size < 4; t += 0.1) {
      Object.assign(g.rig, { hull: 1e9, fuel: 1e9, mercy: 1, vx: 0, vy: 0, x: k.x, y: k.y - KEEPER.halfHeight - RIG.halfHeight });
      play(0.1);
      for (const [event] of heard.mock.calls.splice(0)) {
        if (event.kind !== 'bossWindup') continue;
        const { attack } = k;
        if (attack.kind === 'windup' && event.attack in SIGNS) seen.set(signOf(attack), event.attack);
      }
    }
    heard.mockRestore();
    expect([...seen].every(([sign, attack]) => sign === attack)).toBe(true);
    expect(new Set(seen.keys())).toEqual(new Set(Object.keys(SIGNS)));
  });
});

describe('the words of Quill on the page', () => {
  const words = (): string => document.querySelector('#radio p span')?.textContent ?? '';
  /** Lets the page run until this attack hits or could, and says what the driver could read by then. */
  function readBefore(sign: AttackKind, isOut: (g: Game) => boolean): string {
    const g = begin(facing(REST));
    const k = keeperOf(g);
    // As if everything else was there before.
    g.radioLog.push(...['wake', 'sign.half', 'sign.leap', 'sign.rubble', 'sign.slam'].filter((id) => id !== `sign.${sign}`));
    k.lastMove = 'spines';
    playUntil(() => {
      Object.assign(g.rig, { hull: 1e9, fuel: 1e9, mercy: 1 });
      const { attack } = k;
      // Any other attack is over at once.
      if (attack.kind === 'windup' && signOf(attack) !== sign) k.attack = { kind: 'stalk', left: 0.01 };
      return isOut(g);
    }, 60);
    return words();
  }

  it('about the first spines are all there long before they come out', () => {
    const g = enterKeeper(1, 4);
    const k = keeperOf(g);
    Object.assign(g.rig, { x: k.x, y: k.y - KEEPER.halfHeight - 2, hull: 1e9 });
    begin(g);
    const typed = playUntil(() => words().endsWith('glow.'));
    expect(words()).toMatch(/^That is the Keeper\. .*spines glow\.$/);
    expect(playUntil(() => k.attack.kind === 'windup' && k.attack.next === 'spines') + playUntil(() => k.attack.kind === 'spines')).toBeGreaterThan(typed + 1);
  });

  it.each([
    ['half', /Cross to the other\.$/, (g: Game) => keeperOf(g).attack.kind === 'spines'],
    ['leap', /get aside\.$/, (g: Game) => keeperOf(g).attack.kind === 'leap'],
    ['rubble', /Stand where none falls\.$/, (g: Game) => keeperOf(g).rocks.length > 0],
  ] as const)('about the first %s are all there before it hits', (sign, words, isOut) => { expect(readBefore(sign, isOut)).toMatch(words); });

  it.each(['half', 'leap', 'rubble'] as const)('about the first %s go when the next sign starts, and not before', (sign) => {
    readBefore(sign, (g) => { const { attack } = keeperOf(g); return attack.kind === 'windup' && signOf(attack) === sign; });
    const g = currentGame();
    const k = keeperOf(g);
    const isShown = (): boolean => document.querySelector('#radio')?.hasAttribute('hidden') === false;
    play(0.1);
    expect(isShown()).toBe(true);
    const { attacksMade } = k;
    let shown = 0;
    playUntil(() => {
      Object.assign(g.rig, { hull: 1e9, fuel: 1e9, mercy: 1 });
      if (k.attacksMade === attacksMade && isShown()) shown += 1;
      return k.attacksMade > attacksMade;
    });
    play(0.05);
    expect(shown).toBeGreaterThan(20);
    expect(isShown()).toBe(false);
  });

  it('about anything else stay when a sign starts', () => {
    const g = begin(facing(REST));
    g.radioLog.push('wake', 'sign.half', 'sign.leap', 'sign.rubble', 'sign.slam');
    const k = keeperOf(g);
    k.lastMove = 'spines';
    k.hp *= 0.49;
    play(0.5);
    const said = words();
    expect(said.length).toBeGreaterThan(10);
    const { attacksMade } = k;
    playUntil(() => { Object.assign(g.rig, { hull: 1e9, fuel: 1e9, mercy: 1 }); return k.attacksMade > attacksMade; });
    play(0.05);
    expect(words().startsWith(said)).toBe(true);
    expect(document.querySelector('#radio')?.hasAttribute('hidden')).toBe(false);
  });
});

it('stone breaks on the back where a rock falls on it', () => {
  const effects = new Effects();
  const ctx = makeContext(400, 400);
  effects.onEvent({ kind: 'rubble', x: 20, y: 60 });
  effects.draw(ctx);
  expect(ctx.calls.length).toBeGreaterThan(0);
});
