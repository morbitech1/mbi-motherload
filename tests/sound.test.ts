import { beforeEach, expect, it, vi } from 'vitest';
import { Sound } from '../src/audio/audio';
import { createGame, type Game, type GameEvent } from '../src/sim/state';

/** What the sounds begin and end with: the pitch of a tone, and the volume of each part. Nothing here makes a noise. */
let played: number[] = [];
const node: unknown = new Proxy(function () {}, {
  get: (_, key) => key === 'setValueAtTime' || key === 'exponentialRampToValueAtTime' ? (value: number) => { played.push(value); } : key === Symbol.toPrimitive ? () => 0 : node,
  set: () => true,
  apply: () => node,
  construct: () => Object(node),
});
beforeEach(() => { vi.stubGlobal('AudioContext', node); });

function soundOf(event: GameEvent, g = createGame(1), times = 1): string {
  const sound = new Sound();
  sound.start();
  played = [];
  for (let i = 0; i < times; i++) sound.onEvent(event, g);
  return played.join();
}

it('gives a charge, its end, and its return a sound', () => {
  const sounds = ([{ kind: 'cut', x: 10, y: 60, dir: 1 }, { kind: 'cutStopped', why: '' }, { kind: 'cutReady' }] as const).map((event) => soundOf(event));
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(3);
});

it('gives a turn, the way back, its last second, and its return a sound of their own', () => {
  const sounds = ([
    { kind: 'turned', pull: -1, by: 'driver' }, { kind: 'turned', pull: 1, by: 'driver' }, { kind: 'turnEnds' }, { kind: 'flipReady' }, { kind: 'flipStopped', why: '' },
  ] as const).map((event) => soundOf(event));
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(sounds.length);
  // The README says that three beeps warn of the fall back. An item that is used has one.
  const parts = (event: GameEvent): number => soundOf(event).split(',').length;
  expect(parts({ kind: 'turnEnds' })).toBe(3 * parts({ kind: 'itemUsed', id: 'cap' }));
});

it('lets the ice of Bell Frost ring softly under the drill, but not at every tile, on no other map, and not in the fight', () => {
  const dug: GameEvent = { kind: 'dug', x: 10, y: 60 };
  const [old, ice, moor] = [0, 1, 2].map((boss) => createGame(1, undefined, boss)) as [Game, Game, Game];
  const plain = soundOf(dug, old);
  expect(soundOf(dug, moor)).toBe(plain);
  const ringing = soundOf(dug, ice);
  expect(ringing.startsWith(`${plain},`)).toBe(true);
  // The time stands still in this test, so only the first tile can ring.
  expect(soundOf(dug, ice, 3).split(',')).toHaveLength(ringing.split(',').length + 2 * plain.split(',').length);
  ice.boss.mode = 'fighting';
  expect(soundOf(dug, ice)).toBe(plain);
});

it('gives everything that a slam does a sound of its own', () => {
  const at = { x: 10, y: 60 };
  const events: readonly GameEvent[] = [
    { kind: 'slamReady' }, { kind: 'slam', ...at, pull: 1, rows: 2, smashed: false }, { kind: 'slam', ...at, pull: 1, rows: 2, smashed: true },
    { kind: 'bossSlammed', ...at }, { kind: 'songBroken', ...at }, { kind: 'hitWasted', why: '' },
  ];
  const sounds = events.map((event) => soundOf(event));
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(events.length);
  // This one comes with a slam, for every tile that had something in it.
  expect(soundOf({ kind: 'lost', what: 'Cobalt', ...at })).toBe('');
});

it('gives each sign and each blow of the Vise a sound of its own', () => {
  const at = { x: 10, y: 525 };
  const events: readonly GameEvent[] = [
    ...(['bite', 'spit', 'grind', 'heat'] as const).map((attack) => ({ kind: 'bossWindup', attack }) as const),
    { kind: 'jawsShut', ...at }, { kind: 'toothSpat', ...at }, { kind: 'toothCracked', ...at }, { kind: 'toothBroke', ...at }, { kind: 'jawBroke', ...at },
  ];
  const sounds = events.map((event) => soundOf(event));
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(events.length);
});

it('gives each sign of the Listener a sound that no sign of the Vise has', () => {
  const sounds = (['rise', 'feint', 'shake', 'close', 'bite', 'spit', 'grind', 'heat'] as const).map((attack) => soundOf({ kind: 'bossWindup', attack }));
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(sounds.length);
});

it('gives every sign of the Keeper a sound of its own, and one to the rocks that break on its back', () => {
  const signs = (['spines', 'half', 'leap', 'rubble', 'slam'] as const).map((attack) => soundOf({ kind: 'bossWindup', attack }));
  const sounds = [...signs, soundOf({ kind: 'rubble', x: 10, y: 60 })];
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(sounds.length);
});

it('gives each sign and each blow of the Understudy a sound of its own', () => {
  const at = { x: 10, y: 525 };
  const events: readonly GameEvent[] = [
    ...(['claws', 'plate', 'rocks', 'bombs', 'dash', 'whirl', 'rev'] as const).map((attack) => ({ kind: 'bossWindup', attack }) as const),
    { kind: 'knockedOver', how: 'duel', ...at }, { kind: 'understudyLanded', ...at }, { kind: 'bombBurst', ...at },
  ];
  const sounds = events.map((event) => soundOf(event));
  expect(sounds).not.toContain('');
  expect(new Set(sounds).size).toBe(events.length);
});
