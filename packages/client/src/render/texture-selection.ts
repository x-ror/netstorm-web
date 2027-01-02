import type { DeepReadonly, Entity } from '@netstorm/sim';
import { MEDALLION, SHADOW_BASE, SLOT_COUNTS, SPELL_TYPES } from './slots.js';

/** The pseudo-gif under which the manifest lists frames by slot. */
export const SLOT_GIF = '@';
/** Grass tile sets of island ground by owner's Fury; `rgrass` is our guess for unowned rock. */
export const GROUND_TILES = {
  wind: 'wigrass',
  rain: 'ragrass',
  thunder: 'thgrass',
  neutral: 'rgrass',
} as const;
/* biome-ignore-start lint/style/noMagicNumbers: the numbers of FUN_004f4380 and of the C library */
/** The 36 pieces of ground of each grass set, the "core pieces" of isle.type: four pictures of three
 * cells by three, cut up row by row. */
const GROUND_FIRST = 47;
const BLOCK = 3;
const BLOCKS = 4;
export const GROUND_FRAMES: readonly number[] = Array.from(
  { length: BLOCKS * BLOCK * BLOCK },
  (_, piece) => GROUND_FIRST + piece,
);
/** What the pictures are shuffled by: numbers of which no two in a row name the same picture. The
 * original draws them anew at every start; ours are the first its C library would give. */
const SHUFFLE: readonly number[] = (() => {
  const table: number[] = [];
  let seed = 1;

  for (let i = 0; i < 99; i++) {
    seed = (Math.imul(seed, 214013) + 2531011) | 0;
    const drawn = (seed >>> 16) & 0x7fff;
    table.push(i > 0 && drawn % BLOCKS === table[i - 1]! % BLOCKS ? drawn + 1 : drawn);
  }

  return table;
})();
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The piece of ground inside an island at a cell (FUN_004f4380): the map is cut into squares of three
 * by three cells, and each has one of the four pictures whole, so that the ground runs on from
 * cell to cell. */
export function groundFrame(x: number, y: number): number {
  const column = Math.trunc(x / BLOCK);
  const row = Math.trunc(y / BLOCK);
  const drawn = (i: number) => SHUFFLE[i % SHUFFLE.length]!;
  const picture = (drawn(drawn(row) + drawn(column)) + row) % BLOCKS;
  return GROUND_FIRST + (picture * BLOCK + (y % BLOCK)) * BLOCK + (x % BLOCK);
}
/** Rim tile sets of island ground, by owner's Fury as GROUND_TILES. */
export const SHORE_TILES = {
  wind: 'wiisle',
  rain: 'raisle',
  thunder: 'thisle',
  neutral: 'risle',
} as const;
const SHORE_FRAME_COUNT = 37;
/* biome-ignore-start lint/style/noMagicNumbers: frame numbers of the rim sets, from isle.type */
/** Sides a cell can have open sky on, as bits; a corner is the two sides it lies between. */
export const SKY = { north: 1, east: 2, south: 4, west: 8 } as const;
/**
 * Frames of a rim set by the sides the sky is on, as isle.type groups them: the four edges, then
 * the four outside corners. Every group has a few variants.
 */
const SHORE_EDGES: Readonly<Record<number, readonly number[]>> = {
  [SKY.west]: [0, 1, 2, 3, 4],
  [SKY.north]: [5, 6, 7, 8, 9],
  [SKY.east]: [10, 11, 12, 13, 14],
  [SKY.south]: [21, 22, 23, 24, 25, 26],
  [SKY.north | SKY.west]: [19, 31],
  [SKY.north | SKY.east]: [20, 32],
  [SKY.south | SKY.east]: [15, 27],
  [SKY.south | SKY.west]: [16, 28],
};
/** Inside corners: ground on every side and sky across one corner, named by the side clockwise
 * of it (north: the north-east corner). Which frame is which corner is read off the pictures. */
const SHORE_INSIDE: Readonly<Record<number, readonly number[]>> = {
  [SKY.north]: [35, 36],
  [SKY.east]: [18, 30],
  [SKY.south]: [17, 29],
  [SKY.west]: [33, 34],
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/**
 * Slots of the Bridge type by the sides a cell joins on (bits: north 1, east 2, south 4, west 8):
 * its whole frames, its cracked ones and its hard one. bridge.type has a letter for each way of
 * joining, A to K, with the closed sides walled; the second whole frame of the T-pieces carries a
 * grate. The letters L to O are the jagged stumps left when a neighbour falls: which stump hangs
 * on which side is read off the pictures (`?`).
 */
const BRIDGE_SLOTS: Readonly<
  Record<number, { whole: readonly number[]; cracked: readonly number[]; hard: number }>
> = {
  15: { whole: [0], cracked: [1], hard: 2 },
  7: { whole: [3, 4], cracked: [5, 6], hard: 7 },
  14: { whole: [8, 9], cracked: [10, 11], hard: 12 },
  13: { whole: [13, 14], cracked: [15, 16], hard: 17 },
  11: { whole: [18, 19], cracked: [20, 21], hard: 22 },
  6: { whole: [23], cracked: [24], hard: 25 },
  12: { whole: [26], cracked: [27], hard: 28 },
  9: { whole: [29], cracked: [30], hard: 31 },
  3: { whole: [32], cracked: [33], hard: 34 },
  5: { whole: [35, 36], cracked: [37, 38], hard: 40 },
  10: { whole: [41, 42], cracked: [43, 44], hard: 46 },
  4: { whole: [47], cracked: [48], hard: 49 },
  8: { whole: [50], cracked: [51], hard: 52 },
  1: { whole: [53], cracked: [54], hard: 55 },
  2: { whole: [56], cracked: [57], hard: 58 },
};
/** One cell in this many takes the second frame of its letter, the one with the grate (ours). */
const BRIDGE_SCATTER = 5;

/**
 * The Bridge slot of a cell that joins on `links`, by its strength. A cell laid without a piece
 * (no links recorded) joins on every side. As bridge.type asks, a cracked cell keeps the variant
 * of the whole one it was.
 */
export function bridgeSlot(
  links: number,
  strength: 'whole' | 'cracked' | 'hard',
  pick: number,
): number {
  const letter = BRIDGE_SLOTS[links] ?? BRIDGE_SLOTS[15]!;

  if (strength === 'hard') {
    return letter.hard;
  }

  const frames = letter[strength];
  return frames[pick % BRIDGE_SCATTER === 0 ? frames.length - 1 : 0]!;
}

/** A group of the Fringe type: its first slot, how many frames without a window it opens with, and
 * how many pairs of a lit window and the same one unlit follow them. */
interface FringeGroup {
  readonly first: number;
  readonly plain: number;
  readonly windows: number;
}

/* biome-ignore-start lint/style/noMagicNumbers: slots of the groups in fringe.type, and the rim
   frames of isle.type that carry them (its `fringe` flag) */
const FRINGE_EDGE: FringeGroup = { first: 0, plain: 9, windows: 15 }; // EA
const FRINGE_SOUTH_WEST: FringeGroup = { first: 39, plain: 2, windows: 2 }; // IA
const FRINGE_SOUTH_EAST: FringeGroup = { first: 63, plain: 2, windows: 2 }; // HA
const FRINGE_INSIDE_WEST: FringeGroup = { first: 81, plain: 1, windows: 0 }; // AB
const FRINGE_INSIDE_EAST: FringeGroup = { first: 82, plain: 1, windows: 0 }; // AE
/** The rock that hangs under an island's southern rim: its group for each rim frame it goes with.
 * fringe.type names its groups after those of isle.type. */
const FRINGE_OF_SHORE: ReadonlyMap<number, FringeGroup> = new Map([
  ...[21, 22, 23, 24, 25, 26].map((shore) => [shore, FRINGE_EDGE] as const),
  ...[16, 28].map((shore) => [shore, FRINGE_SOUTH_WEST] as const),
  ...[15, 27].map((shore) => [shore, FRINGE_SOUTH_EAST] as const),
  ...[17, 29].map((shore) => [shore, FRINGE_INSIDE_WEST] as const),
  ...[18, 30].map((shore) => [shore, FRINGE_INSIDE_EAST] as const),
]);
/* biome-ignore-end lint/style/noMagicNumbers: see above */
const FRINGE_GROUPS: readonly FringeGroup[] = [...new Set(FRINGE_OF_SHORE.values())];

/**
 * The Fringe slot under the rim frame `shore`, or undefined for none; `pick` chooses among the
 * variants. The original asks for any frame but an unlit window on an island that belongs to
 * somebody, and for no windows at all on one that is nobody's (FUN_004f4230).
 */
export function fringeSlot(shore: number, pick: number, inhabited: boolean): number | undefined {
  const group = FRINGE_OF_SHORE.get(shore);

  if (!group) {
    return undefined;
  }

  const chosen = pick % (group.plain + (inhabited ? group.windows : 0));
  return group.first + chosen + Math.max(0, chosen - group.plain);
}

/** The slot of the same rock with its window lit, or put out; undefined where it has no window. */
export function windowSwitched(slot: number): number | undefined {
  const group = FRINGE_GROUPS.find(
    ({ first, plain, windows }) => slot >= first && slot < first + plain + 2 * windows,
  );
  const along = group ? slot - group.first - group.plain : -1;
  return along < 0 ? undefined : slot + (along % 2 === 0 ? 1 : -1);
}

/** For a cell the original's islands never have, with sky on three sides or on opposite ones: the
 * corners and edges to settle for, the southern ones first because they carry the rock face. */
const SHORE_FALLBACK: readonly number[] = [
  SKY.south | SKY.west,
  SKY.south | SKY.east,
  SKY.north | SKY.west,
  SKY.north | SKY.east,
  SKY.south,
  SKY.west,
  SKY.east,
  SKY.north,
];

/**
 * The rim frame of an island cell, or undefined where plain grass goes. `sides` and `corners` are
 * SKY bits of where the island ends; `pick` chooses among the variants.
 */
export function shoreFrame(sides: number, corners: number, pick: number): number | undefined {
  const inside = Object.entries(SHORE_INSIDE).find(([corner]) => corners & Number(corner))?.[1];
  const settled = SHORE_FALLBACK.find((bits) => (sides & bits) === bits);
  const group = sides === 0 ? inside : (SHORE_EDGES[sides] ?? SHORE_EDGES[settled ?? 0]);
  return group?.[pick % group.length];
}

export const BRIDGE_FRAMES = { solid: 0, cracked: 35, hard: 50 } as const;

/* biome-ignore-start lint/style/noMagicNumbers: frame numbers from the .type files */
/**
 * The frame of each facing (north, east, south, west) of the units that have one: the first frame
 * of the groups L, M, N and O of their .type files, which raincannon.type and suncannon.type label
 * N, E, S and W. The gif is given per facing where the sets differ.
 */
export const FACING_FRAMES: Readonly<
  Record<string, readonly (readonly [gif: string, frame: number])[]>
> = {
  suncannon: [
    ['scannon', 10],
    ['scannon', 5],
    ['scannon', 0],
    ['scannon', 14],
  ],
  thundercannon: [
    ['tcannon', 12],
    ['tcannon', 0],
    ['tcannon', 24],
    ['tcannon', 36],
  ],
  raincannon: [
    ['rcannon', 0],
    ['rcannon', 9],
    ['rcannon', 3],
    ['rcannon', 6],
  ],
  windarcher: [
    ['warch1', 0],
    ['warch1', 26],
    ['warch1', 51],
    ['warch2', 76],
  ],
  windblocker: [
    ['wblocker', 0],
    ['wblocker', 3],
    ['wblocker', 1],
    ['wblocker', 2],
  ],
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */
const FACING_TEXTURES = Object.entries(FACING_FRAMES).flatMap(([type, frames]) =>
  frames.map(([gif, frame], facing) => [`${type}:${facing}`, type, gif, frame] as const),
);

/** Frames used by the current scene. Shared by the loader and production packaging. */
export const TEXTURES: ReadonlyArray<readonly [string, string, string, number?]> = [
  ...Object.entries(GROUND_TILES).flatMap(([owner, gif]) =>
    GROUND_FRAMES.map((frame) => [`ground:${owner}:${frame}`, 'isle', gif, frame] as const),
  ),
  ...Object.entries(SHORE_TILES).flatMap(([owner, gif]) =>
    Array.from(
      { length: SHORE_FRAME_COUNT },
      (_, frame) => [`shore:${owner}:${frame}`, 'isle', gif, frame] as const,
    ),
  ),
  ...Object.entries(BRIDGE_FRAMES).map(
    ([state, frame]) => [`bridge:${state}`, 'bridge', 'bridge', frame] as const,
  ),
  ...FACING_TEXTURES,
  // Every slot, and its shadow where the type has shadows.
  ...Object.entries(SLOT_COUNTS).flatMap(([type, count]) =>
    [0, ...(type in SHADOW_BASE ? [SHADOW_BASE[type]!] : [])].flatMap((from) =>
      Array.from(
        { length: count },
        (_, slot) => [`slot:${type}:${from + slot}`, type, SLOT_GIF, from + slot] as const,
      ),
    ),
  ),
  // The crystal beside an amount of Storm Power.
  ['slot:fortgump:3', 'fortgump', SLOT_GIF, 3],
  ...SPELL_TYPES.map(
    (spell) => [`slot:${spell}:${MEDALLION}`, spell, SLOT_GIF, MEDALLION] as const,
  ),
  // By slot: the lists under the gifs of these three also hold pictures of other units, the Cloud
  // among those of the Crab. The Crab's default frame is 2, as its .type file names it.
  ['sunwalker', 'sunwalker', SLOT_GIF, 0],
  ['windwalker', 'windwalker', SLOT_GIF, 0],
  ['rainwalker', 'rainwalker', SLOT_GIF, 2],
  ['bulf', 'bulf', 'bulfwalk'],
  ['priest', 'priest', 'priest'],
  ['priest:down', 'priest', 'pchant'],
  ['geyser', 'geyser', 'f'],
  ['nugget', 'nugget', 'nugget'],
  ['obelisk', 'buried', 'obelisk', 0],
  ['outpost', 'outpost', 'embassy', 0],
  // The whole Altar as it stands before a sacrifice: the last frame of its ring.
  ['altar', 'altar', 'altar01', 3],
  // The default frame of each type, as its .type file names it.
  ['sunbattery', 'sunbattery', 'sbattery', 1],
  ['windbattery', 'windbattery', 'focus', 0],
  ['rainbattery', 'rainbattery', 'focus', 2],
  ['thunderbattery', 'thunderbattery', 'focus', 1],
  ['sunblocker', 'sunblocker', 'sunblock', 0],
  ['windvortex', 'windvortex', 'wvortex', 13],
  ['rainvortex', 'rainvortex', 'rvortex', 0],
  ['thundervortex', 'thundervortex', 'tvortex2', 7],
  ['sunfactory', 'sunfactory', 'sfactory', 0],
  ['windfactory', 'windfactory', 'wfactory', 0],
  ['rainfactory', 'rainfactory', 'rfactory', 0],
  ['thunderfactory', 'thunderfactory', 'tfactory', 0],
  ['rainblocker', 'rainblocker', 'rblock', 14],
  ['thunderblocker', 'thunderblocker', 'thblock', 1],
  ['sunaviary', 'sunaviary', 'sflyer', 8],
  ['windaviary', 'windaviary', 'wflyer', 42],
  ['rainaviary', 'rainaviary', 'rflyer', 0],
  ['sunfence', 'sunfence', 'sfence', 5],
  ['rainfence', 'rainfence', 'sfence', 0],
  ['thunderfence', 'thunderfence', 'tfence', 0],
  ['thunderarcher', 'thunderarcher', 'tarcher', 0],
  ['sunballoon', 'sunballoon', 'sunbaloo', 0],
  ['windballoon', 'windballoon', 'ship', 0],
  ['rainballoon', 'rainballoon', 'rballoon', 0],
  ['sunflyer', 'sunflyer', 'sflyer', 0],
  ['windflyer', 'windflyer', 'wflyer', 0],
  ['rainflyer', 'rainflyer', 'rflyer', 13],
];

/**
 * Paths of the shipped frames by type, gif and frame number. Under the pseudo-gif "@" a type lists
 * frames by slot instead, each path followed by "#x,y": where the picture lies from the hot spot
 * of its frame (scripts/anim-frames.py).
 */
export type Manifest = Record<string, Record<string, Record<string, string>>>;

/** A manifest path split into the file and, for a slot, the offset of its picture. */
export function parsePath(entry: string): { file: string; offset?: [x: number, y: number] } {
  const [file = '', at] = entry.split('#');
  const [x, y] = (at ?? '').split(',').map(Number);
  return at === undefined || x === undefined || y === undefined
    ? { file }
    : { file, offset: [x, y] };
}

export function selectFrame(
  manifest: Manifest,
  type: string,
  gif: string,
  frame?: number,
): [string, string] | undefined {
  const frames = manifest[type]?.[gif];

  if (!frames) {
    return undefined;
  }

  if (frame !== undefined && frames[frame]) {
    return [String(frame), frames[frame]];
  }

  return Object.entries(frames)[0];
}

export function textureKey(entity: DeepReadonly<Entity>): string {
  switch (entity.kind) {
    case 'building':
      return entity.type in FACING_FRAMES ? `${entity.type}:${entity.facing}` : entity.type;
    case 'transport':
    case 'flyer':
      return entity.type;
    case 'priest':
      return entity.state === 'normal' ? 'priest' : 'priest:down';
    case 'geyser':
      return 'geyser';
    case 'crystal':
      return 'nugget';
    case 'obelisk':
      return 'obelisk';
  }
}
