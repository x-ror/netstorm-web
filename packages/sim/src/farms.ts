/**
 * Edge Farms: the fields that grow on the rim of every island and refuse a bridge or a unit
 * (addRandom.cpp of netstorm.game 10.82, FUN_00402890). They are made again with the islands at
 * every load, never saved, and are the same every time: each island draws them from a seed of its
 * own. See docs/game-rules.md.
 */
import { battleSquare, squareChunks, type Archipelago, type Rect } from './archipelago.js';
import { syncRand } from './rng.js';
import { H, W } from './state.js';
import { islandChunks, shapeCells, type IslandSpec } from './terrain.js';

/* biome-ignore-start lint/style/noMagicNumbers: the constants of FUN_00402890 */
const CHUNK = 16;
/** Seeds tried for each island, and the box filled about a seed that took. */
const TRIES = 30000;
const REACH = 1;
const ARCHIPELAGO_REACH = 2;
/** Farms a chunk of the island in the campaign, whatever its options: the "old code" kept for single
 * player. The rim of The War Begins! on the screen is these cells, all 271 in view. */
const CAMPAIGN_PER_CHUNK = 20;
/** Multiplayer: per chunk `trunc((2 × S + 10) × C / 25)`, S = Map Size − 2 (3 for Large). */
const SIZE_BASE = 2;
const PAD_BASE = 10;
const COVERAGE_PART = 25;
/** The seed of an island's farms: its Rand Seed times this. */
const SEED_STEP = 0x4d;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

const DIAGONALS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/** The farms of one island, or of the whole ground strewn between the homes. */
interface Rim {
  /** Whether an island of the ground is meant. */
  of: (island: number) => boolean;
  box: Rect;
  target: number;
  reach: number;
  seed: number;
}

/** Farms per chunk of the multiplayer map. */
const perChunk = ({ size, coverage }: Archipelago): number =>
  Math.trunc(((2 * (size - SIZE_BASE) + PAD_BASE) * coverage) / COVERAGE_PART);

function rims(specs: readonly IslandSpec[], map?: Archipelago): Rim[] {
  const per = map ? perChunk(map) : CAMPAIGN_PER_CHUNK;
  const list = specs.flatMap((spec, id): Rim[] => {
    const chunks = islandChunks(spec);

    if (!chunks.length) {
      return [];
    }

    const xs = chunks.map(([cx]) => cx);
    const ys = chunks.map(([, cy]) => cy);
    return [
      {
        of: (island) => island === id,
        box: {
          x0: Math.min(...xs) * CHUNK,
          y0: Math.min(...ys) * CHUNK,
          x1: (Math.max(...xs) + 1) * CHUNK,
          y1: (Math.max(...ys) + 1) * CHUNK,
        },
        target: shapeCells(spec.shape).length * per,
        reach: REACH,
        seed: spec.seed,
      },
    ];
  });

  if (map) {
    list.push({
      of: (island) => island >= specs.length,
      box: battleSquare(map.size),
      target: squareChunks(map.size) ** 2 * per,
      reach: ARCHIPELAGO_REACH,
      seed: map.seed,
    });
  }

  return list;
}

/**
 * The cells of Edge Farm on the islands `ground` holds (island index per cell, -1 for sky). `map`
 * is what the ground between the homes of a multiplayer battle was strewn from; left out, the
 * farms are the campaign's.
 */
export function growFarms(
  ground: Int16Array,
  specs: readonly IslandSpec[],
  map?: Archipelago,
): Set<number> {
  const farms = new Set<number>();
  const isle = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < W && y < H && ground[y * W + x]! >= 0 && !farms.has(y * W + x);
  // A rim cell: island with some sky about it, as the rim frames of isle.type are.
  const rim = (x: number, y: number) => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;

        if (nx < 0 || ny < 0 || nx >= W || ny >= H || ground[ny * W + nx]! < 0) {
          return true;
        }
      }
    }

    return false;
  };

  for (const { of, box, target, reach, seed } of rims(specs, map)) {
    const { x0, y0, x1, y1 } = box;
    const side = 2 * reach + 1;
    const rng = { s: Math.imul(seed, SEED_STEP) >>> 0 };
    let left = target;

    // FUN_00401b20 for one cell: of this island, a rim frame and no farm yet. Whether it counts: an
    // inside corner made of such a cell (FUN_00401960: a diagonal off the island between two sides
    // on it) gets no farm but is counted as one.
    const plant = (x: number, y: number) => {
      const i = y * W + x;

      if (x < 0 || y < 0 || x >= W || y >= H || !of(ground[i]!) || farms.has(i) || !rim(x, y)) {
        return false;
      }

      if (
        DIAGONALS.every(([dx, dy]) => isle(x + dx, y + dy) || !isle(x + dx, y) || !isle(x, y + dy))
      ) {
        farms.add(i);
      }

      left--;
      return true;
    };

    // The row is drawn before the column. A cell that takes is followed by the box about it,
    // column by column: "group edge farms together in clusters".
    for (let i = 0; i < TRIES && left > 0; i++) {
      const y = y0 + syncRand(rng, y1 - y0);
      const x = x0 + syncRand(rng, x1 - x0);

      if (!plant(x, y)) {
        continue;
      }

      for (let cell = 0; cell < side * side && left > 0; cell++) {
        plant(x + Math.trunc(cell / side) - reach, y + (cell % side) - reach);
      }
    }
  }

  return farms;
}
