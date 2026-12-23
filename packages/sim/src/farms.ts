/**
 * Edge Farms: the fields that grow on the rim of every island and refuse a bridge or a unit
 * (addRandom.cpp of netstorm.game 10.82, FUN_00402890). They are made again with the islands at
 * every load, never saved, and are the same every time: each island draws them from a seed of its
 * own. See docs/game-rules.md.
 */
import { battleField, reachOf, type Archipelago, type Rect } from './archipelago.js';
import { syncRand } from './rng.js';
import { H, W } from './state.js';
import { islandChunks, shapeCells, type IslandSpec } from './terrain.js';

/* biome-ignore-start lint/style/noMagicNumbers: the constants of FUN_00402890 */
const CHUNK = 16;
/** Seeds tried for each island, and the box filled about a seed that took. */
const TRIES = 30000;
const REACH = 1;
const ARCHIPELAGO_REACH = 2;
/** Farms a chunk of a home or of an island of the campaign (0x402916: an island that is some
 * player's). The rim of The War Begins! on the screen is these cells, all 271 in view. */
const PER_CHUNK = 20;
/** The ground between the homes: per chunk `trunc((Sx + Sy + 10) × C / 25)`, S the chunks it reaches
 * beyond the middle (3 for Large). */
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
  /** Whether a cell is of the island, by the chunk it lies in (FUN_00401660): ground that reaches
   * over into a chunk that is not the island's own grows no farm. */
  of: (x: number, y: number) => boolean;
  box: Rect;
  target: number;
  reach: number;
  seed: number;
}

/** Farms per chunk of the ground between the homes. */
const perChunk = (map: Archipelago): number => {
  const [x, y] = reachOf(map);
  return Math.trunc(((x + y + PAD_BASE) * map.coverage) / COVERAGE_PART);
};

const chunkOf = (x: number, y: number) => Math.floor(y / CHUNK) * W + Math.floor(x / CHUNK);

function rims(specs: readonly IslandSpec[], map?: Archipelago): Rim[] {
  const taken = new Set(specs.flatMap(islandChunks).map(([cx, cy]) => cy * W + cx));
  const list = specs.flatMap((spec): Rim[] => {
    const chunks = islandChunks(spec);
    const own = new Set(chunks.map(([cx, cy]) => cy * W + cx));

    if (!chunks.length) {
      return [];
    }

    const xs = chunks.map(([cx]) => cx);
    const ys = chunks.map(([, cy]) => cy);
    return [
      {
        of: (x, y) => own.has(chunkOf(x, y)),
        box: {
          x0: Math.min(...xs) * CHUNK,
          y0: Math.min(...ys) * CHUNK,
          x1: (Math.max(...xs) + 1) * CHUNK,
          y1: (Math.max(...ys) + 1) * CHUNK,
        },
        target: shapeCells(spec.shape).length * PER_CHUNK,
        reach: REACH,
        seed: spec.seed,
      },
    ];
  });

  if (map && map.mode !== 'single') {
    const box = battleField(map);
    list.push({
      of: (x, y) => !taken.has(chunkOf(x, y)),
      box,
      target: ((box.x1 - box.x0) / CHUNK) * ((box.y1 - box.y0) / CHUNK) * perChunk(map),
      reach: ARCHIPELAGO_REACH,
      seed: map.seed,
    });
  }

  return list;
}

/**
 * The cells of Edge Farm on the islands `ground` holds (island index per cell, -1 for sky). `map`
 * is what the ground between the homes of a multiplayer battle was strewn from; left out, there is
 * none.
 */
export function growFarms(
  ground: Int16Array,
  specs: readonly IslandSpec[],
  map?: Archipelago,
): Set<number> {
  const farms = new Set<number>();
  const isle = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < W && y < H && ground[y * W + x]! >= 0 && !farms.has(y * W + x);
  // The ground between the homes is one island here.
  const island = (i: number) => Math.min(ground[i]!, specs.length);
  // A rim cell: island with some sky or another island about it, as the rim frames of isle.type
  // are.
  const rim = (x: number, y: number) => {
    const own = island(y * W + x);

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;

        if (nx < 0 || ny < 0 || nx >= W || ny >= H || island(ny * W + nx) !== own) {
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

      if (x < 0 || y < 0 || x >= W || y >= H || !isle(x, y) || !of(x, y) || !rim(x, y)) {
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
