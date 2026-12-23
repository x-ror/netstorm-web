/**
 * A battlefield for a battle of multiplayer, made up from a seed as the original makes its own
 * (archipelago.ts): a home for each side in the ring, and islands strewn between them. The geysers
 * are the battle's (rules/geysers.ts). The same seed and options always give the same map.
 */
import {
  coverageOf,
  DENSITIES,
  HOME_SHAPE,
  homeChunk,
  type Archipelago,
  type MapDensity,
  type MapMode,
} from './archipelago.js';
import { growIslands } from './terrain.js';
import type { MissionMap } from './mission.js';
import { Rng } from './rng.js';
import { H, W } from './state.js';
import type { Theme } from './defs.js';

export interface GeneratedSide {
  /** 1 to 8: it tells where in the ring the home is. */
  id: number;
  theme: Exclude<Theme, 'sun'>;
}

export interface GenerateOptions {
  /** "Map Size", one of MAP_SIZES; Large when left out, as in the original. */
  size?: number;
  /** "Map Density"; Medium when left out. */
  density?: MapDensity;
  /** "Map Mode"; Archipelago when left out. */
  mode?: MapMode;
  sides: readonly GeneratedSide[];
}

export const DEFAULT_MAP_SIZE = 5;
export const DEFAULT_MAP_DENSITY: MapDensity = 'medium';
/** The seed byte of a home is 1 to 254, never its first and last values (0x4e4d00). */
const HOME_SEEDS = 254;
const ARCHIPELAGO_SEEDS = 0xffffff;
const TEMPLE_W = 8;
const TEMPLE_H = 8;
/** Island cells kept clear around a Temple, so the Priest and the first units have room; fewer
 * where the home has no such spot (invented: in the original a player lays his home out himself). */
const TEMPLE_MARGINS = [2, 1] as const;
const PRIEST = 'priest';

export function generateMap(seed: number, options: GenerateOptions): MissionMap {
  const rng = new Rng(seed || 1);
  const size = options.size ?? DEFAULT_MAP_SIZE;
  const [least, most] = DENSITIES[options.density ?? DEFAULT_MAP_DENSITY];
  // Two draws of half the range each, so that the middle of it is the likeliest (0x4e966f).
  const half = () => (least >> 1) + rng.int((most >> 1) - (least >> 1) + 1);
  const layout = { size, mode: options.mode };
  const archipelago: Archipelago = {
    ...layout,
    coverage: coverageOf(layout, half() + half()),
    seed: 1 + rng.int(ARCHIPELAGO_SEEDS),
  };
  const specs = options.sides.map(({ id }) => {
    const [cx, cy] = homeChunk(id, layout);
    return { shape: HOME_SHAPE, cx, cy, seed: 1 + rng.int(HOME_SEEDS) };
  });
  const ground = growIslands(specs);
  const units: MissionMap['units'] = [];

  // A Temple on each home, as near the island's middle as its ground allows, the Priest below.
  for (const [home, side] of options.sides.entries()) {
    const [x0, y0] = templeSpot(ground, home)!;
    // A unit of the map is saved by its bottom right cell.
    units.push([`${side.theme}vortex`, side.id, x0 + TEMPLE_W - 1, y0 + TEMPLE_H - 1, 0]);
    units.push([PRIEST, side.id, x0 + (TEMPLE_W >> 1), y0 + TEMPLE_H, 0]);
  }

  return {
    islands: specs.map((s) => [s.shape, s.cx, s.cy, s.seed]),
    archipelago,
    // The geysers come with the battle: rules/geysers.ts.
    geysers: [],
    bridges: [],
    units,
  };
}

/** The top left of a Temple's cells on the island, with a margin of its ground all about, the
 * nearest to the island's middle; null when the island has no room, which a home always has: the
 * builder gives its second chunk a square of ten cells. */
function templeSpot(ground: Int16Array, island: number): [number, number] | null {
  let sumX = 0;
  let sumY = 0;
  let cells = 0;

  for (let i = 0; i < ground.length; i++) {
    if (ground[i] === island) {
      sumX += i % W;
      sumY += (i / W) | 0;
      cells++;
    }
  }

  if (cells === 0) {
    return null;
  }

  const midX = sumX / cells;
  const midY = sumY / cells;

  for (const margin of TEMPLE_MARGINS) {
    let best: [number, number] | null = null;
    let least = Infinity;

    for (let y0 = 0; y0 + TEMPLE_H <= H; y0++) {
      for (let x0 = 0; x0 + TEMPLE_W <= W; x0++) {
        const far = Math.abs(x0 + TEMPLE_W / 2 - midX) + Math.abs(y0 + TEMPLE_H / 2 - midY);

        if (far < least && onIsland(ground, island, x0, y0, margin)) {
          best = [x0, y0];
          least = far;
        }
      }
    }

    if (best) {
      return best;
    }
  }

  return null;
}

function onIsland(
  ground: Int16Array,
  island: number,
  x0: number,
  y0: number,
  margin: number,
): boolean {
  for (let y = y0 - margin; y < y0 + TEMPLE_H + margin; y++) {
    for (let x = x0 - margin; x < x0 + TEMPLE_W + margin; x++) {
      if (x < 0 || y < 0 || x >= W || y >= H || ground[y * W + x] !== island) {
        return false;
      }
    }
  }

  return true;
}
