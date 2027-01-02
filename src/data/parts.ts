/** Saves store these names, so do not change one. `cooling` is the shield. It kept heat out and nothing else until it got to work against bosses too. */
export const PART_IDS = ['drill', 'hull', 'engine', 'tank', 'cooling', 'bay', 'lamp'] as const;
export type PartId = (typeof PART_IDS)[number];

export interface Tier {
  readonly name: string;
  readonly price: number;
  readonly value: number;
}

export interface Part {
  readonly label: string;
  readonly blurb: string;
  readonly describe: (value: number) => string;
  readonly tiers: readonly Tier[];
}

/** Tier 0 is what a new rig starts with. */
export const PARTS: Readonly<Record<PartId, Part>> = {
  drill: {
    label: 'Drill',
    blurb: 'Cuts through ground in less time. Better drills also cut rock. The last three get more out of deep echoes.',
    describe: (v) => `${v.toFixed(1)}x cut`,
    tiers: [
      { name: 'Secondhand auger', price: 0, value: 1 },
      { name: 'Toothed auger', price: 900, value: 1.6 },
      { name: 'Carbide helix', price: 3_600, value: 2.5 },
      { name: 'Twin-cone bore', price: 16_000, value: 3.9 },
      { name: 'Resonance bore', price: 78_000, value: 5.8 },
      { name: 'Heartbreaker', price: 900_000, value: 8.5 },
    ],
  },
  hull: {
    label: 'Hull',
    blurb: 'Takes more damage before the rig breaks up. A new hull comes undamaged.',
    describe: (v) => `${v} hull`,
    tiers: [
      { name: 'Patched tin', price: 0, value: 20 },
      { name: 'Riveted steel', price: 800, value: 36 },
      { name: 'Ribbed alloy', price: 3_200, value: 62 },
      { name: 'Ceramic laminate', price: 14_000, value: 105 },
      { name: 'Woven basalt', price: 70_000, value: 170 },
      { name: 'Pearl lattice', price: 800_000, value: 260 },
    ],
  },
  engine: {
    label: 'Engine',
    blurb: 'Flies and drives faster, and loses less speed under a heavy load.',
    describe: (v) => `${v} lift`,
    tiers: [
      { name: 'Lawnmower twin', price: 0, value: 10 },
      { name: 'Tractor block', price: 900, value: 19 },
      { name: 'Flat six', price: 3_400, value: 34 },
      { name: 'Turbine pair', price: 15_000, value: 58 },
      { name: 'Ion quad', price: 72_000, value: 96 },
      { name: 'Quiet thunder', price: 850_000, value: 160 },
    ],
  },
  tank: {
    label: 'Fuel tank',
    blurb: 'Holds more fuel. Running dry loses the rig. A new tank comes full.',
    describe: (v) => `${v} L`,
    tiers: [
      { name: 'Paint can', price: 0, value: 12 },
      { name: 'Milk churn', price: 700, value: 20 },
      { name: 'Saddle tank', price: 2_900, value: 34 },
      { name: 'Belly tank', price: 13_000, value: 55 },
      { name: 'Pressure bladder', price: 64_000, value: 90 },
      { name: 'Cryo sphere', price: 750_000, value: 150 },
    ],
  },
  cooling: {
    label: 'Shield',
    blurb: 'Blocks damage from magma, gas, and the boss at the bottom, but not from falls. It decides how hard the boss is. With a thin shield, that is a real fight.',
    describe: (v) => `blocks ${Math.round(v * 100)}%`,
    tiers: [
      { name: 'Shower curtain', price: 0, value: 0 },
      { name: 'Oven door', price: 1_200, value: 0.14 },
      { name: 'Storm shutter', price: 4_500, value: 0.3 },
      { name: 'Kiln wall', price: 18_000, value: 0.48 },
      { name: 'Phase screen', price: 80_000, value: 0.66 },
      { name: 'Glacier wall', price: 875_000, value: 0.82 },
      // About eight good trips to the bottom layers with the best of everything else. It is for drivers who want the boss to be easy.
      { name: 'Last word', price: 6_000_000, value: 0.9 },
    ],
  },
  bay: {
    label: 'Cargo bay',
    blurb: 'Carries more ore per trip.',
    describe: (v) => `${v} units`,
    tiers: [
      { name: 'Bucket', price: 0, value: 8 },
      { name: 'Crate', price: 750, value: 14 },
      { name: 'Hopper', price: 3_000, value: 24 },
      { name: 'Double hopper', price: 14_500, value: 38 },
      { name: 'Folding hold', price: 74_000, value: 60 },
      { name: 'Cathedral hold', price: 825_000, value: 90 },
    ],
  },
  lamp: {
    label: 'Lamp',
    blurb: 'Shows the ground around you. Below its depth, a lamp lights less and less, until you see almost nothing.',
    describe: (v) => `${v} tiles to each side`,
    tiers: [
      { name: 'Candle jar', price: 0, value: 6 },
      { name: 'Bicycle lamp', price: 500, value: 8 },
      { name: "Miner's lamp", price: 2_000, value: 10 },
      { name: 'Arc light', price: 9_000, value: 13 },
      { name: 'Lighthouse lens', price: 45_000, value: 16 },
      { name: 'Second sun', price: 500_000, value: 20 },
    ],
  },
};

/**
 * The rows between which each lamp fades, by tier. It has all of its light down to `bright` and almost none
 * from `dark` on, which is where the lamp two tiers better starts to fade. From the third lamp on, `bright` is
 * the first row of the rock that the drill of the same tier does not cut. The last one is bright to the bottom.
 */
export const LAMP_ROWS: readonly { readonly bright: number; readonly dark: number }[] = [
  { bright: 40, dark: 150 },
  { bright: 80, dark: 270 },
  { bright: 150, dark: 390 },
  { bright: 270, dark: 520 },
  { bright: 390, dark: 600 },
  { bright: 520, dark: 600 },
];
