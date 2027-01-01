export const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** How much of something the driver notices from this many tiles away, from 1 close by down to 0. */
export const nearness = (tiles: number): number => 1 - smoothstep(10, 40, tiles);

export const approach = (v: number, target: number, amount: number): number =>
  v < target ? Math.min(target, v + amount) : Math.max(target, v - amount);

/** Read a table entry, clamping the index so a bad tier can never return undefined. */
export function pick<T>(table: readonly [T, ...T[]] | readonly T[], index: number): T {
  const value = table[clamp(Math.trunc(index), 0, table.length - 1)];
  if (value === undefined) throw new Error('pick() needs a table with at least one entry');
  return value;
}

export interface Rng {
  (): number;
  /** Where the sequence stands. A save keeps it, so a reload never rolls the dice again. */
  state: number;
}

/** Small seeded generator (mulberry32). The same seed gives the same sequence. */
export function makeRng(seed: number): Rng {
  const rng: Rng = Object.assign(() => {
    rng.state = (rng.state + 0x6d2b79f5) >>> 0;
    let t = rng.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }, { state: seed >>> 0 });
  return rng;
}

/** Stable pseudo-random number in [0, 1) for a grid cell. */
export function hash2(x: number, y: number, salt = 0): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(salt | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const cashFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
export const formatCash = (n: number): string => `$${cashFormat.format(Math.floor(n))}`;
export const formatInt = (n: number): string => cashFormat.format(Math.round(n));
/** The no-break space keeps the unit on the same line as its number. */
export const formatMeters = (n: number): string => `${formatInt(n)}\u00a0m`;
export const formatTime = (seconds: number): string =>
  (seconds < 60 ? `${Math.floor(seconds)} s` : `${Math.floor(seconds / 3600)} h ${Math.floor(seconds / 60) % 60} min`);

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 4096) {
    out += String.fromCharCode(...bytes.subarray(i, i + 4096));
  }
  return btoa(out);
}

export function base64ToBytes(text: string): Uint8Array {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
/** Packs bytes that are 0 or 1, eight to a byte. */
export function packBits(flags: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(Math.ceil(flags.length / 8));
  flags.forEach((flag, i) => { if (flag) bytes[i >> 3] = (bytes[i >> 3] ?? 0) | (1 << (i & 7)); });
  return bytes;
}

export const unpackBits = (bytes: Uint8Array, length: number): Uint8Array =>
  Uint8Array.from({ length }, (_, i) => ((bytes[i >> 3] ?? 0) >> (i & 7)) & 1);

/** For example "a, b, and c". */
export const list = (parts: readonly string[]): string => new Intl.ListFormat('en-US').format(parts);
export const formatEchoes = (n: number): string => (n === 1 ? '1 echo' : `${formatInt(n)} echoes`);
const dayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });
export const formatDay = (at: number): string => dayFormat.format(at);
