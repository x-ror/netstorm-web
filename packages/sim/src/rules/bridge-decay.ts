/**
 * How bridges come down: shaken by what lands or falls on them, burnt, worn by age, and dropped once
 * nothing holds them.
 */
import { CRYSTAL_CRAB } from '../unit-types.js';
import { flies } from '../defs.js';
import {
  Terrain,
  isBridge,
  WEAR_CRACKED,
  DIRS,
  oppositeDir,
  LINK_ALL,
  W,
  TPS,
  WEAR_FULL,
  H,
  type Building,
} from '../state.js';
import type { WorldView } from '../view.js';
import type { World } from '../world.js';
import type { Rect } from './fences.js';

/** How far from the middle cell of a lost building bridge is shaken (FUN_004578b0). */
const SHAKEN = 2;
const CELL_HALF = 0.5;

/**
 * "When a unit explodes cracked bridge nearby will also crumble. Normal bridge that was adjacent to
 * the unit will crack, or become a jagged end." Salvaging affects bridge "in the same way". As the
 * original does it (the death handlers of buildings and of islets in netstorm.game 10.82):
 *  - the islet of a unit laid off a bridge falls with the unit;
 *  - a straight bridge cell that was joined to the islet becomes an end that points away from it,
 *    with four steps of wear left, or falls at once if nothing holds it on the far side;
 *  - other bridge within two cells of the unit's middle cell cracks if it is normal and falls if it
 *    is cracked. Hard bridge keeps its look. That is the ring of cells around a 3×3 unit, the row
 *    behind an Outpost, and nothing at all beside a Temple, a Workshop or an Altar, which are wider.
 * Call after the building is off the map.
 */
export function shakeBridges(world: World, b: Building): void {
  const joined = b.islet ? joinedToIslet(world, b) : new Map<number, number>();

  if (b.islet) {
    for (let y = b.y; y < b.y + b.fy; y++) {
      for (let x = b.x; x < b.x + b.fx; x++) {
        world.terrain[world.at(x, y)] = Terrain.Sky;
        world.owner[world.at(x, y)] = 0;
      }
    }

    world.emit({ what: 'islet fell', who: b.owner, data: { x: b.x, y: b.y, w: b.fx, h: b.fy } });
  }

  const shaken = squareAbout(b, SHAKEN);

  for (let y = shaken.y0; y <= shaken.y1; y++) {
    for (let x = shaken.x0; x <= shaken.x1; x++) {
      const i = world.inside(x, y) ? world.at(x, y) : -1;

      if (i < 0 || !isBridge(world.terrain[i])) {
        continue;
      }

      const side = joined.get(i);

      if (side !== undefined) {
        jag(world, x, y, side);
      } else if (world.terrain[i] === Terrain.Bridge) {
        crack(world, i);
        world.wear[i] = WEAR_CRACKED;
      } else if (world.terrain[i] === Terrain.CrackedBridge) {
        collapse(world, x, y);
      }
    }
  }

  world.invalidateTerrain();
}

/** The square of cells that goes `reach` cells every way from a building's middle cell. Of an even
 * number of cells the original takes the one before the middle (FUN_0041d8e0 rounds up the far
 * corner less half the footprint). */
export function squareAbout(
  b: Readonly<Pick<Building, 'x' | 'y' | 'fx' | 'fy'>>,
  reach: number,
): Rect {
  const x = b.x + Math.ceil(b.fx / 2) - 1;
  const y = b.y + Math.ceil(b.fy / 2) - 1;
  return { x0: x - reach, y0: y - reach, x1: x + reach, y1: y + reach };
}

/** Bridge cells joined to the building's islet, each with the side on which it joins it. */
function joinedToIslet(world: WorldView, b: Building): Map<number, number> {
  const joined = new Map<number, number>();

  for (let y = b.y; y < b.y + b.fy; y++) {
    for (let x = b.x; x < b.x + b.fx; x++) {
      for (const [dir, [dx, dy]] of DIRS.entries()) {
        if (world.joined(x, y, dir) && isBridge(world.terrain[world.at(x + dx, y + dy)])) {
          joined.set(world.at(x + dx, y + dy), oppositeDir(dir));
        }
      }
    }
  }

  return joined;
}

/** The bridge cell at (x, y) loses the islet it was joined to on `side`. */
function jag(world: World, x: number, y: number, side: number): void {
  const i = world.at(x, y);
  const hard = world.terrain[i] === Terrain.HardBridge;
  const links = world.links[i] || LINK_ALL;

  if (!hard) {
    crack(world, i);
  }

  world.wear[i] = WEAR_CRACKED;

  if (links === NORTH_SOUTH || links === EAST_WEST) {
    letGo(world, x, y, side);
  }
}

/** A straight cell lets go on `side` and becomes an end, unless it is hard. With nothing on its
 * other side it has nothing left to hang on, hard or not, and falls (FUN_00422910). */
function letGo(world: World, x: number, y: number, side: number): void {
  const i = world.at(x, y);

  if (!world.joined(x, y, oppositeDir(side))) {
    collapse(world, x, y);
  } else if (world.terrain[i] !== Terrain.HardBridge) {
    world.links[i] = world.links[i]! & ~(1 << side);
  }
}

/** A Meltdown burns through the bridge round a Generator: what is not hard falls within `reach` less
 * half a cell of its middle, and half a cell past it a straight cell lets go of the side of the
 * blast (FUN_0041ef80). */
export function burnBridges(world: World, b: Readonly<Building>, reach: number): void {
  const from = { x: b.x + (b.fx - 1) / 2, y: b.y + (b.fy - 1) / 2 };
  const { x0, y0, x1, y1 } = squareAbout(b, reach);

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const far = Math.sqrt((x - from.x) ** 2 + (y - from.y) ** 2);
      const terrain = world.inside(x, y) ? world.terrain[world.at(x, y)] : Terrain.Sky;

      if (!isBridge(terrain) || terrain === Terrain.HardBridge || far > reach + CELL_HALF) {
        continue;
      }

      if (far <= reach - CELL_HALF) {
        collapse(world, x, y);
      } else {
        breakEnd(world, x, y, from);
      }
    }
  }

  world.invalidateTerrain();
}

/** A blast from the cell `from` reaches the bridge cell at (x, y) with its rim: a straight cell
 * lets go on the side of the blast and has four steps of wear left; corners and the like hold. */
export function breakEnd(world: World, x: number, y: number, from: { x: number; y: number }): void {
  const i = world.at(x, y);
  const links = world.links[i];

  if (links === NORTH_SOUTH || links === EAST_WEST) {
    const upDown = from.y <= y ? NORTH : SOUTH;
    const sideways = from.x > x ? EAST : WEST;
    world.wear[i] = WEAR_CRACKED;
    letGo(world, x, y, links === NORTH_SOUTH ? upDown : sideways);
  }
}

/** A cell of normal bridge cracks. */
function crack(world: World, i: number): void {
  if (world.terrain[i] === Terrain.CrackedBridge) {
    return;
  }

  world.terrain[i] = Terrain.CrackedBridge;
  world.emit({ what: 'bridge cracked', who: world.owner[i]!, data: { x: i % W, y: (i / W) | 0 } });
}

/** A bridge cell falls away. Transports on it are lost with it; a priest cannot be killed, so he is
 * left hanging in place and cannot move until bridge is laid under him again. Every walker on the
 * cell loses its footing (virtual 0xcc in netstorm.game, from `FUN_004237a0`): a transport carrying
 * a captive sets him down where it stood, still paralysed, and falls alone (`FUN_0042a980`). */
export function collapse(world: World, x: number, y: number): void {
  const i = world.at(x, y);
  world.emit({ what: 'bridge fell', who: world.owner[i]!, data: { x, y } });
  world.terrain[i] = Terrain.Sky;
  world.owner[i] = 0;
  world.links[i] = 0;
  world.wear[i] = 0;
  world.veils.delete(i);

  for (const e of world.entities.values()) {
    if (e.x !== x || e.y !== y) {
      continue;
    }

    // An Aerial Transport over the cell is not standing on it.
    if (e.kind === 'transport' && !flies(world.def(e.type))) {
      const captive = e.carrying === null ? undefined : world.entities.get(e.carrying);

      if (captive?.kind === 'priest') {
        e.carrying = null;
        captive.carriedBy = null;
        captive.state = 'down';
        captive.path = [];
        captive.move = 0;
      }

      e.hp = 0;
    } else if (e.kind === 'priest' && e.state !== 'carried' && e.state !== 'chained') {
      e.path = [];
    }
  }
}

// ---------- wear of loose bridge ends (bridge.cpp in netstorm.game 10.82)

const SCAN_SECONDS = 10;
/** Ticks between two looks at every bridge cell. */
export const BRIDGE_SCAN = SCAN_SECONDS * TPS;
/** A stretch of bridge that hangs in the sky with fewer cells than this falls at the next look. */
const MIN_FRAGMENT = 5;
/** Guard for the walk below: the original has none and relies on bridge not forming rings. */
const MAX_WALK = 16;
const CROSS = LINK_ALL;
// The sides of a cell, in the order of DIRS.
const NORTH = 0;
const EAST = 1;
const SOUTH = 2;
const WEST = 3;
// Link masks of the two straight cells, bits as in DIRS.
const NORTH_SOUTH = 5;
const EAST_WEST = 10;

/** Ground cells joined to the cell `i`. */
function joinedTo(world: WorldView, i: number): number[] {
  const x = i % W;
  const y = (i / W) | 0;
  const out: number[] = [];

  for (const [dir, [dx, dy]] of DIRS.entries()) {
    if (world.joined(x, y, dir)) {
      out.push(world.at(x + dx, y + dy));
    }
  }

  return out;
}

/** A corner, a tee or a cross of bridge: the walk goes on through these and stops at the rest,
 * which are straight bridge, stubs and island ground. */
function isJunction(world: WorldView, i: number): boolean {
  if (!isBridge(world.terrain[i])) {
    return false;
  }

  const links = world.links[i] || LINK_ALL;
  const straight = links === NORTH_SOUTH || links === EAST_WEST;
  return !straight && (links & (links - 1)) !== 0;
}

interface Walk {
  /** Cells that wear together. */
  cells: Set<number>;
  /** The loose end is confirmed: the cells do wear. */
  wears: boolean;
  /** A junction beside the loose end has at most two joins itself. */
  thin: boolean;
}

/** How many firm continuations lie beyond the junctions next to a loose end. With two or more the
 * end is held and does not wear. */
function supports(world: WorldView, walk: Walk, i: number, depth: number, from: number): number {
  let count = 0;

  if (depth > MAX_WALK) {
    return count;
  }

  for (const n of joinedTo(world, i)) {
    if (n === from) {
      continue;
    }

    if (isJunction(world, n)) {
      if (depth === 0 && joinedTo(world, n).length <= 2) {
        walk.thin = true;
      }

      count += supports(world, walk, n, depth + 1, i);
    } else if (depth > 1 || (depth === 1 && !walk.thin)) {
      count += joinedTo(world, n).length > 1 ? 1 : 0;
    }
  }

  return count;
}

/** Gather the cells that wear with the loose end `i`, and settle whether they wear at all. */
function gather(
  world: WorldView,
  walk: Walk,
  i: number,
  depth: number,
  from: number,
  cross: boolean,
): void {
  if (depth > MAX_WALK) {
    return;
  }

  const around = joinedTo(world, i);
  let firm = 0;

  for (const n of around) {
    if (n === from) {
      continue;
    }

    if (isBridge(world.terrain[n])) {
      walk.cells.add(n);
    }

    if (isJunction(world, n)) {
      if (depth === 0 && joinedTo(world, n).length <= 2) {
        walk.thin = true;
      }

      gather(world, walk, n, depth + 1, i, (world.links[n] || LINK_ALL) === CROSS);
    } else if (depth === 0 || (depth === 1 && walk.thin)) {
      walk.wears = true;
      walk.cells.delete(n);
    } else if (joinedTo(world, n).length > 1) {
      firm++;
      walk.cells.delete(n);
    } else {
      walk.wears = true;
    }
  }

  // A cross held on two sides stays, with everything around it.
  if (cross && firm > 1) {
    for (const n of around) {
      walk.cells.delete(n);
    }

    walk.cells.delete(i);
  }
}

/** Set the time a bridge cell has left; with none left it falls, below five it looks cracked. */
function wearTo(world: World, i: number, left: number): void {
  if (!isBridge(world.terrain[i])) {
    return;
  }

  if (left <= 0) {
    collapse(world, i % W, (i / W) | 0);
    return;
  }

  world.wear[i] = left;

  if (left <= WEAR_CRACKED && world.terrain[i] === Terrain.Bridge) {
    crack(world, i);
  }

  if (left <= FLEE_AT) {
    flee(world, i);
  }
}

// "If a Priest or a Crystal Crab is standing on a dangerous bridge, it will try to move
// automatically to a safer position." From bridge.cpp and carrier.cpp: the two are told to move
// when the cell under them has five steps left or fewer; bridge is dangerous while it wears and
// has fewer than seven left; they look five cells around.
const FLEE_AT = 5;
const FLEE_REACH = 5;

/** Bridge that has begun to wear and is past its first step. */
function dangerous(world: WorldView, i: number): boolean {
  return isBridge(world.terrain[i]) && world.wear[i]! > 0 && world.wear[i]! < WEAR_FULL;
}

/** Send the Priest or Crystal Crab standing still on the cell `i` to the nearest safe ground it
 * can walk to. Other transports stay and fall with the bridge. */
function flee(world: World, i: number): void {
  const x = i % W;
  const y = (i / W) | 0;

  // ponytail: scans every entity when a cell gets this worn; use the cell index if it shows up.
  for (const e of world.entities.values()) {
    const minds =
      (e.kind === 'priest' && e.state === 'normal')
      || (e.kind === 'transport' && e.type === CRYSTAL_CRAB && e.goal === 'idle' && e.rising === 0);

    if (!minds || e.x !== x || e.y !== y || e.path.length > 0) {
      continue;
    }

    const spots: [number, number, number][] = [];

    for (let cy = y - FLEE_REACH; cy <= y + FLEE_REACH; cy++) {
      for (let cx = x - FLEE_REACH; cx <= x + FLEE_REACH; cx++) {
        if (
          (cx !== x || cy !== y)
          && world.walkable(e.owner, cx, cy)
          && !dangerous(world, world.at(cx, cy))
        ) {
          spots.push([cx, cy, (cx - x) ** 2 + (cy - y) ** 2]);
        }
      }
    }

    spots.sort((a, b) => a[2] - b[2] || a[1] - b[1] || a[0] - b[0]);

    for (const [cx, cy] of spots) {
      const path = world.findPath(
        e.owner,
        x,
        y,
        (cell) => cell[0] === cx && cell[1] === cy,
        e.kind === 'priest',
      );

      if (path) {
        e.path = path;
        break;
      }
    }
  }
}

/** Bridge that hangs in the sky in a stretch of fewer than five cells falls at once. */
function dropFragments(world: World, seen: Uint8Array): void {
  for (let start = 0; start < W * H; start++) {
    if (seen[start] || !isBridge(world.terrain[start])) {
      continue;
    }

    const cells = [start];
    let anchored = false;
    seen[start] = 1;

    for (let head = 0; head < cells.length; head++) {
      for (const n of joinedTo(world, cells[head]!)) {
        if (world.terrain[n] === Terrain.Island) {
          anchored = true;
        } else if (!seen[n]) {
          seen[n] = 1;
          cells.push(n);
        }
      }
    }

    if (!anchored && cells.length < MIN_FRAGMENT) {
      for (const i of cells) {
        collapse(world, i % W, (i / W) | 0);
      }
    }
  }
}

/**
 * The look the original takes at every bridge cell once in ten seconds. A cell joined to one thing
 * only is a loose end, and a loose end wears: it and the cells the walk gathers with it are set a
 * step below the least time any of them has left, starting from seven. So normal bridge left
 * hanging falls in about eighty seconds and cracked bridge in forty, end first, and bridge joined
 * at both ends, to an island or to a unit's islet, stays. Hard bridge never starts to wear.
 */
export function ageBridges(world: World): void {
  dropFragments(world, new Uint8Array(W * H));

  for (let i = 0; i < W * H; i++) {
    const terrain = world.terrain[i];

    if (terrain !== Terrain.Bridge && terrain !== Terrain.CrackedBridge) {
      continue;
    }

    const around = joinedTo(world, i);

    if (around.length === 0) {
      wearTo(world, i, world.wear[i]! - 1);
      continue;
    }

    if (around.length > 1) {
      continue;
    }

    const walk: Walk = { cells: new Set([i]), wears: false, thin: false };

    if (supports(world, walk, i, 0, -1) > 1) {
      continue;
    }

    walk.thin = false;
    gather(world, walk, i, 0, -1, false);

    if (!walk.wears) {
      continue;
    }

    let least = Infinity;

    for (const cell of walk.cells) {
      if (world.wear[cell]! > 0) {
        least = Math.min(least, world.wear[cell]!);
      }
    }

    const left = least === Infinity ? WEAR_FULL : least - 1;

    for (const cell of walk.cells) {
      wearTo(world, cell, left);
    }
  }

  world.invalidateTerrain();
}
