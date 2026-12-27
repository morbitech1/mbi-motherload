export const BUILDING_IDS = ['depot', 'assay', 'works', 'supply', 'bunk'] as const;
export type BuildingId = (typeof BUILDING_IDS)[number];

export interface Building {
  readonly id: BuildingId;
  readonly name: string;
  /** Left edge and width, in tiles. The ground under a building cannot be dug. */
  readonly x: number;
  readonly width: number;
}

export const BUILDINGS: readonly Building[] = [
  { id: 'depot', name: 'Fuel depot', x: 5, width: 3 },
  { id: 'assay', name: 'Assay office', x: 12, width: 3 },
  { id: 'works', name: 'The Works', x: 23, width: 4 },
  { id: 'supply', name: 'Odds & Ends', x: 30, width: 3 },
  { id: 'bunk', name: 'Bunkhouse', x: 35, width: 3 },
];
