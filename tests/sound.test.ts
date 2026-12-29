import { beforeEach, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { createGame, type GameEvent } from '../src/sim/state';

/** What the sounds begin and end with: the pitch of a tone, and the volume of each part. Nothing here makes a noise. */
let played: number[] = [];
const node: unknown = new Proxy(function () {}, {
  get: (_, key) => key === 'setValueAtTime' || key === 'exponentialRampToValueAtTime' ? (value: number) => { played.push(value); } : key === Symbol.toPrimitive ? () => 0 : node,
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

it('gives every sign of the Keeper a sound of its own, and one to the rocks that break on its back', () => {
  const signs = (['spines', 'half', 'leap', 'rubble', 'slam'] as const).map((attack) => soundOf({ kind: 'bossWindup', attack }));
  const sounds = [...signs, soundOf({ kind: 'rubble', x: 10, y: 60 })];
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(sounds.length);
});
