export interface Stratum {
  readonly name: string;
  readonly fromRow: number;
  readonly base: string;
  readonly dark: string;
  readonly light: string;
  readonly pebble: string;
  readonly wall: string;
  readonly wallLight: string;
}

export const STRATA: readonly Stratum[] = [
  { name: 'Lichen topsoil', fromRow: 0, base: '#6b5876', dark: '#58475f', light: '#7d6989', pebble: '#a595ab', wall: '#2a2132', wallLight: '#352a3f' },
  { name: 'Salt beds', fromRow: 60, base: '#4c717d', dark: '#3d5d68', light: '#628996', pebble: '#b7d3d6', wall: '#182a33', wallLight: '#203843' },
  { name: 'Rust seams', fromRow: 140, base: '#87513a', dark: '#6d402c', light: '#a0674a', pebble: '#d19a6c', wall: '#2c1811', wallLight: '#3a2118' },
  { name: 'Black shale', fromRow: 240, base: '#40465a', dark: '#313645', light: '#545c74', pebble: '#8a94b0', wall: '#13151d', wallLight: '#1c1f2a' },
  { name: 'Ember beds', fromRow: 340, base: '#6e3037', dark: '#562329', light: '#884146', pebble: '#d9754f', wall: '#230d12', wallLight: '#31141a' },
  { name: 'Heartrock', fromRow: 440, base: '#5a3763', dark: '#46284e', light: '#734a7c', pebble: '#e08bb5', wall: '#1b0d21', wallLight: '#281432' },
];

export function stratumIndexAt(row: number): number {
  let index = 0;
  STRATA.forEach((s, i) => { if (row >= s.fromRow) index = i; });
  return index;
}
