import { beforeEach, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { createGame, type GameEvent } from '../src/sim/state';

/** What the sounds begin with: the pitch of a tone, and the volume of each part. Nothing here makes a noise. */
let played: number[] = [];
const node: unknown = new Proxy(function () {}, {
  get: (_, key) => key === 'setValueAtTime' ? (value: number) => { played.push(value); } : key === Symbol.toPrimitive ? () => 0 : node,
  set: () => true,
  apply: () => node,
  construct: () => Object(node),
});
beforeEach(() => { vi.stubGlobal('AudioContext', node); });

function soundOf(event: GameEvent): string {
  const sound = new Sound();
  sound.start();
  played = [];
  sound.onEvent(event, createGame(1));
  return played.join();
}

it('gives a charge, its end, and its return a sound', () => {
  const sounds = ([{ kind: 'cut', x: 10, y: 60, dir: 1 }, { kind: 'cutStopped', why: '' }, { kind: 'cutReady' }] as const).map(soundOf);
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(3);
});

it('gives everything that a slam does a sound of its own', () => {
  const at = { x: 10, y: 60 };
  const events: readonly GameEvent[] = [
    { kind: 'slamReady' }, { kind: 'slam', ...at, rows: 2, smashed: false }, { kind: 'slam', ...at, rows: 2, smashed: true },
    { kind: 'bossSlammed', ...at }, { kind: 'songBroken', ...at }, { kind: 'hitWasted', why: '' },
  ];
  const sounds = events.map(soundOf);
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(events.length);
  // This one comes with a slam, for every tile that had something in it.
  expect(soundOf({ kind: 'lost', what: 'Cobalt', ...at })).toBe('');
});

it('gives each sign and each blow of the Vise a sound of its own', () => {
  const at = { x: 10, y: 525 };
  const events: readonly GameEvent[] = [
    ...(['bite', 'spit', 'grind', 'heat'] as const).map((attack) => ({ kind: 'bossWindup', attack }) as const),
    { kind: 'jawsShut', ...at }, { kind: 'toothSpat', ...at }, { kind: 'toothBroke', ...at }, { kind: 'jawBroke', ...at },
  ];
  const sounds = events.map(soundOf);
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(events.length);
});
