/**
 * The map of a multiplayer battle, in each of the four of the Map Mode option, as the original makes it
 * (terrainBuilder.cpp and ChunkMap.cpp of netstorm.game 10.82: FUN_004f5c80, FUN_00435fe0). The
 * homes stand in a ring, one for each of up to eight players; ground strewn over the square between
 * them grows until it covers the share of it that Map Density asks for. See "Карта мультиплеєра"
 * in docs/game-rules.md.
 */
import { syncRand } from './rng.js';
import { H, W } from './state.js';
import { AROUND, enclosing, islandChunks, type IslandSpec } from './terrain.js';

export interface Archipelago {
  /** "Map Size": chunks from the middle of the map to the middle of a home, one of MAP_SIZES. */
  size: number;
  /** The share of the square covered with ground, per cent: Map Density asks for a range of it. */
  coverage: number;
  /** What the ground and its Edge Farms are drawn from. */
  seed: number;
  /** "Map Mode"; left out, the traditional map. */
  mode?: MapMode;
}

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * "Map Mode" (DAT_00619a6e). `archipelago`: islands strewn between the homes. `single`: none, only
 * the homes. `duel`: the homes are close together in the middle of the archipelago. `divide`, "Wide
 * Divide": the archipelago reaches from the west edge of the map to the east, and there is more of it.
 */
export const MAP_MODES = ['archipelago', 'single', 'duel', 'divide'] as const;
export type MapMode = (typeof MAP_MODES)[number];

/* biome-ignore-start lint/style/noMagicNumbers: the constants of the original's generator */
/** "Map Size": Small, Medium, Large, Extra Large (FUN_0041ada0). */
export const MAP_SIZES = [3, 4, 5, 6] as const;
/** "Map Density": the least and the most per cent of ground (FUN_0041ad00, FUN_0041ad50). */
export const DENSITIES = {
  low: [15, 25],
  medium: [20, 30],
  high: [25, 35],
  extreme: [35, 45],
  random: [15, 50],
} as const;
export type MapDensity = keyof typeof DENSITIES;
export const MAP_DENSITIES = Object.keys(DENSITIES) as readonly MapDensity[];

const CHUNK = 16;
/** Home islands are of two by two chunks: the shape 'FG', 'IH'. */
export const HOME_SHAPE = 7;
/** The chunks 7 and 8 of the map are the middle; a home is so many chunks off to its side. */
const MIDDLE = 7;
const MIDDLE_END = 9;
/** Chunks from the middle to a home of a Duel, whatever the Map Size (FUN_00435fe0). Those of
 * players 5 to 8 are put one farther, as they would touch the rest (invented: there they are no
 * farther, but each island is known by a number of its own). */
const DUEL_SIZE = 2;
const DUEL_CORNER = 3;
/** Chunks the ground of a Wide Divide reaches west and east of the middle, and the least per cent of
 * ground there for each chunk it reaches north and south (0x4f5d65). */
const DIVIDE_WIDTH = 6;
const DIVIDE_COVERAGE = 8;
/** Chunks on a side of a home, which itself is outside of the field. */
const HOME_CHUNKS = 2;
/** Where each player's home is, clockwise from the north: players 1 and 2 face each other, and so
 * do 3 and 4, 5 and 6, 7 and 8 (the table at 0x5fb70c). */
const HOME_DIRECTIONS = [4, 0, 6, 2, 7, 3, 5, 1];
/** Seeds of the ground: 340 to 25 squares of a chunk, over a grid of four by four zones. */
const SEEDS = 340 / 25;
const GRID = 4;
const SEED_MARGIN = 2;
/** The ground never grows by more cells than this. */
const MOST = 15000;
const TRIES = 1000;
/** What the seed is multiplied by for the seeds of the ground, and for its growth. */
const SEEDS_SALT = 93;
const GROWTH_SALT = 443;
/** A cell of ground stays while its neighbours weigh more: two beside it, one on a diagonal. */
const LONELY = 4;
/** Cells of sky kept between a home and the ground strewn. The original keeps none, but tells the
 * islands apart by a number of their own; here ground that touches is one island (invented). */
const SHORE = 2;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

type Layout = Pick<Archipelago, 'size' | 'mode'>;

/** The top left chunk of a player's home. */
export function homeChunk(player: number, { size, mode }: Layout): [cx: number, cy: number] {
  const [dx, dy] = AROUND[HOME_DIRECTIONS[player - 1]!]!;
  const duel = dx && dy ? DUEL_CORNER : DUEL_SIZE;
  const away = mode === 'duel' ? duel : size;
  return [MIDDLE + dx * away, MIDDLE + dy * away];
}

/** Chunks the field reaches beyond the four in the middle, west and east, north and south
 * (DAT_0060f5a0, DAT_0060f5a4). In a `single` map the original leaves them as the battle before had
 * them; here they go by the Map Size as ever (invented). */
export function reachOf({ size, mode }: Layout): [x: number, y: number] {
  const reach = size - HOME_CHUNKS;
  return [mode === 'divide' ? DIVIDE_WIDTH : reach, reach];
}

/** The field between the homes, in cells: the ground is strewn over it, and the battle's geysers
 * and Obelisks come up in it (FUN_004a9170). */
export function battleField(map: Layout): Rect {
  const [x, y] = reachOf(map);
  return {
    x0: (MIDDLE - x) * CHUNK,
    y0: (MIDDLE - y) * CHUNK,
    x1: (MIDDLE_END + x) * CHUNK,
    y1: (MIDDLE_END + y) * CHUNK,
  };
}

/** The per cent of ground on a map for which so much was drawn. */
export function coverageOf(map: Layout, drawn: number): number {
  return map.mode === 'divide' ? Math.max(drawn, reachOf(map)[1] * DIVIDE_COVERAGE) : drawn;
}

/** The cells of a zone of a rectangle cut four by four, numbered from 1 by rows (FUN_004a92c0). */
export function zoneOf(rect: Rect, zone: number): Rect {
  const w = (rect.x1 - rect.x0) / GRID;
  const h = (rect.y1 - rect.y0) / GRID;
  const col = (zone - 1) % GRID;
  const row = Math.floor((zone - 1) / GRID);
  return {
    x0: rect.x0 + col * w,
    y0: rect.y0 + row * h,
    x1: rect.x0 + (col + 1) * w,
    y1: rect.y0 + (row + 1) * h,
  };
}

/**
 * Strew the ground of an archipelago between the homes that `ground` already holds. Every island
 * of it gets a number of its own, on from the homes'; returns how many islands there are in all.
 */
export function strewIslands(
  ground: Int16Array,
  homes: readonly IslandSpec[],
  map: Archipelago,
): number {
  if (map.mode === 'single') {
    return homes.length;
  }

  const square = battleField(map);
  const land = new Uint8Array(W * H);
  seedGround(land, square, map);
  growGround(land, square, map);

  for (const home of homes) {
    clearHome(land, home);
  }

  closeGaps(land, square);
  dropSlivers(land, square);

  let islands = homes.length;

  for (let cell = 0; cell < land.length; cell++) {
    if (land[cell] && ground[cell]! < 0) {
      number(ground, land, cell, islands++);
    }
  }

  return islands;
}

/** Seeds of ground, as many in each zone (FUN_004f5a40). */
function seedGround(land: Uint8Array, square: Rect, map: Archipelago): void {
  const rng = { s: Math.imul(map.seed, SEEDS_SALT) };
  const zones = GRID * GRID;
  const [across, down] = reachOf(map);

  for (let left = Math.trunc((across + 1) * (down + 1) * SEEDS); left > 0; left -= zones) {
    for (let zone = 1; zone <= zones; zone++) {
      const { x0, y0, x1, y1 } = zoneOf(square, zone);
      const col = x0 + SEED_MARGIN + syncRand(rng, x1 - x0 - 2 * SEED_MARGIN);
      const row = y0 + SEED_MARGIN + syncRand(rng, y1 - y0 - 2 * SEED_MARGIN);
      land[row * W + col] = 1;
    }
  }
}

/** Growth: a random cell that is ground covers the square of cells about it (FUN_004f47c0). */
function growGround(land: Uint8Array, square: Rect, { coverage, seed }: Archipelago): void {
  const rng = { s: Math.imul(seed, GROWTH_SALT) };
  const width = square.x1 - square.x0;
  const height = square.y1 - square.y0;
  // biome-ignore lint/style/noMagicNumbers: per cent
  let left = Math.min(MOST, Math.trunc((width * height * coverage) / 100));
  let tries = TRIES;

  while (left > 0 && tries-- > 0) {
    const x = square.x0 + syncRand(rng, width - 1);
    const y = square.y0 + syncRand(rng, height - 1);
    syncRand(rng, 1);

    if (!land[y * W + x]) {
      continue;
    }

    for (let ny = Math.max(square.y0, y - 1); ny <= Math.min(square.y1, y + 1); ny++) {
      for (let nx = Math.max(square.x0, x - 1); nx <= Math.min(square.x1, x + 1); nx++) {
        if (!land[ny * W + nx]) {
          land[ny * W + nx] = 1;
          left--;
          tries = TRIES;
        }
      }
    }
  }
}

/** No ground where a home is (FUN_004f54d0). */
function clearHome(land: Uint8Array, home: IslandSpec): void {
  for (const [cx, cy] of islandChunks(home)) {
    for (let y = cy * CHUNK - SHORE; y < (cy + 1) * CHUNK + SHORE; y++) {
      land.fill(0, y * W + cx * CHUNK - SHORE, y * W + (cx + 1) * CHUNK + SHORE);
    }
  }
}

/** One pass that closes the gaps the ground walls in (FUN_004f4d60). */
function closeGaps(land: Uint8Array, square: Rect): void {
  const at = (x: number, y: number) => (land[y * W + x] ? 0 : null);

  for (let y = square.y0 + 1; y < square.y1; y++) {
    for (let x = square.x0 + 1; x < square.x1 - 1; x++) {
      const i = y * W + x;
      const beside = land[i - 1] || land[i + 1] || land[i - W] || land[i + W];

      if (!land[i] && beside && enclosing(at, x, y) !== null) {
        land[i] = 1;
      }
    }
  }
}

/** Ground with too little about it falls away, until there is none such (FUN_004f4ec0). */
function dropSlivers(land: Uint8Array, square: Rect): void {
  for (let dropped = true; dropped; ) {
    dropped = false;

    for (let y = square.y0 + 1; y < square.y1 - 1; y++) {
      for (let x = square.x0 + 1; x < square.x1 - 1; x++) {
        if (!land[y * W + x]) {
          continue;
        }

        const weight = AROUND.reduce(
          (sum, [dx, dy]) => sum + land[(y + dy) * W + x + dx]! * (dx && dy ? 1 : 2),
          0,
        );

        if (weight <= LONELY) {
          land[y * W + x] = 0;
          dropped = true;
        }
      }
    }
  }
}

/** Number the ground joined to a cell, side by side (FUN_00489330). */
function number(ground: Int16Array, land: Uint8Array, first: number, island: number): void {
  const queue = [first];
  ground[first] = island;

  for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
    for (const next of [cell - W, cell + 1, cell + W, cell - 1]) {
      if (land[next] && ground[next]! < 0) {
        ground[next] = island;
        queue.push(next);
      }
    }
  }
}
