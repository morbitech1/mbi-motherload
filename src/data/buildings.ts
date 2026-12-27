export const BUILDING_IDS = ['depot', 'jobs', 'assay', 'works', 'supply', 'bunk'] as const;
export type BuildingId = (typeof BUILDING_IDS)[number];

export interface Building {
  readonly id: BuildingId;
  readonly name: string;
  /** Finishes the sentence "Press E to ...". On a touchscreen it is the text of a button. */
  readonly prompt: string;
  /** Left edge and width, in tiles. The ground under a building cannot be dug. */
  readonly x: number;
  readonly width: number;
}

export const BUILDINGS: readonly Building[] = [
  { id: 'depot', name: 'Fuel depot', prompt: 'enter the fuel depot', x: 5, width: 3 },
  { id: 'jobs', name: 'Job board', prompt: 'read the job board', x: 9, width: 2 },
  { id: 'assay', name: 'Assay office', prompt: 'enter the assay office', x: 12, width: 3 },
  { id: 'works', name: 'The Works', prompt: 'enter the Works', x: 23, width: 4 },
  { id: 'supply', name: 'Odds & Ends', prompt: 'enter Odds & Ends', x: 30, width: 3 },
  { id: 'bunk', name: 'Bunkhouse', prompt: 'enter the bunkhouse', x: 35, width: 3 },
];
