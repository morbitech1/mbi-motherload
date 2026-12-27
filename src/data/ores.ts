export type OreShape =
  | 'petals' | 'cubes' | 'threads' | 'drops' | 'teardrop'
  | 'prisms' | 'stars' | 'orb' | 'pearl' | 'facet';

export interface Ore {
  readonly name: string;
  readonly value: number;
  readonly weight: number;
  /** Rows where the ore first appears, is most common, and runs out. */
  readonly rows: readonly [first: number, peak: number, last: number];
  readonly shape: OreShape;
  readonly color: string;
  readonly light: string;
  readonly dark: string;
}

/** Order matters: saves and world cells refer to ores by index. Add new ones at the end. */
export const ORES: readonly Ore[] = [
  { name: 'Rustbloom', value: 30, weight: 1.0, rows: [1, 14, 150], shape: 'petals', color: '#d9743f', light: '#ffb27a', dark: '#7d3516' },
  { name: 'Saltglass', value: 60, weight: 1.0, rows: [8, 45, 210], shape: 'cubes', color: '#cfe9ec', light: '#ffffff', dark: '#6f9ca6' },
  { name: 'Cobalt thread', value: 115, weight: 1.2, rows: [28, 90, 270], shape: 'threads', color: '#3f7df0', light: '#9cc4ff', dark: '#1c3a85' },
  { name: 'Moonmilk', value: 240, weight: 1.3, rows: [65, 140, 320], shape: 'drops', color: '#efe3c8', light: '#fffaf0', dark: '#a08c63' },
  { name: 'Amberlite', value: 520, weight: 1.4, rows: [115, 205, 380], shape: 'teardrop', color: '#f0a020', light: '#ffe08a', dark: '#8a4d05' },
  { name: 'Dusk quartz', value: 1_150, weight: 1.5, rows: [180, 275, 440], shape: 'prisms', color: '#9a6bf0', light: '#dcc6ff', dark: '#4a2796' },
  { name: 'Starglass', value: 2_600, weight: 1.6, rows: [245, 345, 519], shape: 'stars', color: '#6ff0dc', light: '#e6fffa', dark: '#1d8a7c' },
  { name: 'Embercore', value: 6_000, weight: 1.9, rows: [315, 415, 519], shape: 'orb', color: '#ff5a2a', light: '#ffd27a', dark: '#5c1206' },
  { name: 'Voidpearl', value: 14_000, weight: 2.2, rows: [385, 485, 519], shape: 'pearl', color: '#2a2347', light: '#b9a8ff', dark: '#0b0818' },
  { name: 'Heartstone', value: 36_000, weight: 2.6, rows: [450, 519, 519], shape: 'facet', color: '#ff4f86', light: '#ffd0df', dark: '#8a0f3c' },
];

export interface Relic {
  readonly name: string;
  readonly value: number;
  readonly rows: readonly [first: number, last: number];
  readonly count: number;
  readonly note: string;
}

/** One-off finds. They take no cargo space. The order is part of the save format. */
export const RELICS: readonly Relic[] = [
  { name: 'Dented lunch tin', value: 900, rows: [25, 140], count: 4, note: 'Scratched inside the lid: Q.' },
  { name: 'Coiled fossil', value: 4_500, rows: [110, 260], count: 4, note: 'It hums if you hold it to your helmet.' },
  { name: 'Survey plate', value: 22_000, rows: [230, 390], count: 4, note: 'A map of the shafts. Every line leads down.' },
  { name: 'Silent bell', value: 90_000, rows: [370, 510], count: 4, note: 'It has no clapper, but it rings at night.' },
];
