/**
 * Edge Farms: the fields that grow on the rim of every island and refuse a bridge or a unit
 * (addRandom.cpp of netstorm.game 10.82, FUN_00402890). They are made again with the islands at
 * every load, never saved, and are the same every time: each island draws them from a seed of its
 * own. See docs/game-rules.md.
 */
import { syncRand } from './rng.js';
import { H, W } from './state.js';
import { islandChunks, shapeCells, type IslandSpec } from './terrain.js';

/* biome-ignore-start lint/style/noMagicNumbers: the constants of FUN_00402890 */
const CHUNK = 16;
/** Seeds tried for each island, and the box filled about a seed that took. */
const TRIES = 30000;
const REACH = 1;
const BOX = 2 * REACH + 1;
/** Farms a chunk of the island in the campaign, whatever its options: the "old code" kept for single
 * player. The rim of The War Begins! on the screen is these cells, all 271 in view. */
const CAMPAIGN_PER_CHUNK = 20;
/** Multiplayer: per chunk `trunc((Sx + Sy + 10) × C / 25)`, S = Map Size − 2 (3 for Large). */
const MAP_PAD = 6;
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

/**
 * The cells of Edge Farm on the islands `ground` holds (island index per cell, -1 for sky).
 * `coverage` is the multiplayer battle's island coverage, per cent; left out, the campaign's count.
 */
export function growFarms(
  ground: Int16Array,
  specs: readonly IslandSpec[],
  coverage?: number,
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

  for (const [id, spec] of specs.entries()) {
    const chunks = islandChunks(spec);

    if (!chunks.length) {
      continue;
    }

    const per =
      coverage === undefined
        ? CAMPAIGN_PER_CHUNK
        : Math.trunc(((MAP_PAD + PAD_BASE) * coverage) / COVERAGE_PART);
    const target = shapeCells(spec.shape).length * per;
    const xs = chunks.map(([cx]) => cx);
    const ys = chunks.map(([, cy]) => cy);
    const x0 = Math.min(...xs) * CHUNK;
    const y0 = Math.min(...ys) * CHUNK;
    const x1 = (Math.max(...xs) + 1) * CHUNK;
    const y1 = (Math.max(...ys) + 1) * CHUNK;
    const rng = { s: (spec.seed * SEED_STEP) >>> 0 };
    let left = target;

    // FUN_00401b20 for one cell: of this island, a rim frame and no farm yet. Whether it counts: an
    // inside corner made of such a cell (FUN_00401960: a diagonal off the island between two sides
    // on it) gets no farm but is counted as one.
    const plant = (x: number, y: number) => {
      const i = y * W + x;

      if (x < 0 || y < 0 || x >= W || y >= H || ground[i] !== id || farms.has(i) || !rim(x, y)) {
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

      for (let cell = 0; cell < BOX * BOX && left > 0; cell++) {
        plant(x + Math.trunc(cell / BOX) - REACH, y + (cell % BOX) - REACH);
      }
    }
  }

  return farms;
}
