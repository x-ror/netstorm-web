/**
 * The cells a unit is laid on: what is wrong with each of them, and with the site as a whole.
 */
import { OUTPOST } from '../unit-types.js';
import type { CommandError } from '../commands.js';
import type { UnitDef } from '../defs.js';
import { DIRS, isBridge, oppositeDir, HEADINGS, Terrain } from '../state.js';
import type { WorldView } from '../view.js';
import { joins } from './bridges.js';
import { onePiece } from '../spatial/footing.js';
import { TRANSPORTS } from './workshops.js';

/** The player's bridge cells that a unit laid in the sky at (x0, y0) stands off: "Stationary units
 * are placed at the end of bridges", so the cell has to join on the side that faces the unit, as it
 * would for another piece. */
export function bridgesAt(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): number[] {
  const found: number[] = [];

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      for (const [dir, [dx, dy]] of DIRS.entries()) {
        const nx = x + dx;
        const ny = y + dy;

        if (
          world.isOwnGround(player, nx, ny)
          && isBridge(world.terrain[world.at(nx, ny)])
          && joins(world, world.at(nx, ny), oppositeDir(dir))
        ) {
          found.push(world.at(nx, ny));
        }
      }
    }
  }

  return found;
}

/** Whether an island cell is on the rim: one of the eight round it is no ground of the island. An
 * Edge Farm grows on the rim, so it is one. */
function isRim(world: WorldView, x: number, y: number): boolean {
  return HEADINGS.some(([dx, dy]) => {
    if (!world.inside(x + dx, y + dy)) {
      return true;
    }

    const next = world.at(x + dx, y + dy);
    const terrain = world.terrain[next];
    return (
      (terrain !== Terrain.Island && terrain !== Terrain.EdgeFarm)
      || !onePiece(world, world.at(x, y), next)
    );
  });
}

/** Whether a building laid at (x0, y0) closes a cell to walkers: all but its outermost ones. */
function closes(def: UnitDef, x0: number, y0: number, x: number, y: number): boolean {
  return x > x0 && y > y0 && x < x0 + def.footX - 1 && y < y0 + def.footY - 1;
}

/** Whether a Priest keeps a unit off a cell. A building goes up over the player's own, who steps
 * aside, and round anybody's; over another's it does not (FUN_0044e5b0). */
function priestBars(
  world: WorldView,
  player: number,
  def: UnitDef,
  [x0, y0]: readonly [number, number],
  [x, y]: readonly [number, number],
): boolean {
  const priest = world.priestAt(x, y);
  return (
    priest !== undefined
    && (TRANSPORTS.has(def.cls) || (priest.owner !== player && closes(def, x0, y0, x, y)))
  );
}

/** What keeps a unit with its first cell at `corner` off one cell whatever its neighbours are:
 * something there already, or an island that is not the player's to build on. Open sky is no fault
 * here, nor with `cleared` a building. */
function cellFaults(
  world: WorldView,
  player: number,
  def: UnitDef,
  corner: readonly [number, number],
  cleared = false,
): (x: number, y: number) => 'taken' | 'foreign' | null {
  let joined: Uint8Array | null | undefined;
  const open = (x: number, y: number) => {
    const owner = world.owner[world.at(x, y)]!;
    // A transport comes "Only on Controlled Island".
    return owner === 0 ? !TRANSPORTS.has(def.cls) : !world.hostile(player, owner);
  };

  return (x, y) => {
    if (
      !world.inside(x, y)
      || (!cleared && world.occupant[world.at(x, y)])
      || priestBars(world, player, def, corner, [x, y])
      || world.residenceAt(x, y)
    ) {
      return 'taken';
    }

    const terrain = world.terrain[world.at(x, y)];

    if (isBridge(terrain) || terrain === Terrain.EdgeFarm) {
      return 'taken';
    }

    // Transports and Workshops go on the inside of an island alone (FUN_004c6680; seen in the game).
    if (terrain === Terrain.Island && !def.onRim && isRim(world, x, y)) {
      return 'taken';
    }

    return terrain === Terrain.Island
      // "You can build units ... on any un-owned island which is connected by bridges to your
      // home island", and likewise on an ally's and on the player's own (FUN_00479b80).
      && !(open(x, y) && (joined ??= world.attachedGround(player))?.[world.at(x, y)] === 1)
      // A Temple and an Outpost need no such bridge on an island nobody owns, which is how it is
      // taken: a Temple may be laid "any place your Priest can walk" (tutorial2).
      && !((def.id === OUTPOST || def.cls === 'Energy') && world.owner[world.at(x, y)] === 0)
      ? 'foreign'
      : null;
  };
}

/**
 * The cells that keep a unit from being laid with its top-left cell at (x0, y0), for the picture
 * under the cursor, and whether one of them is an island the player does not control, or for a
 * transport no island at all ("Only on Controlled Island"). Where the site is partly over the edge
 * of an island its cells of sky are at fault; a site all in the sky has none, even if no bridge
 * ends beside it.
 */
export function siteFaults(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): { cells: [number, number][]; foreign: boolean } {
  const fault = cellFaults(world, player, def, [x0, y0]);
  const cells: [number, number][] = [];
  const sky: [number, number][] = [];
  let foreign = false;

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      const why = fault(x, y);

      if (why) {
        cells.push([x, y]);
        foreign ||= why === 'foreign';
      } else if (world.terrain[world.at(x, y)] === Terrain.Sky) {
        sky.push([x, y]);
      }
    }
  }

  return {
    cells: def.createsIsland && sky.length === def.footX * def.footY ? cells : [...cells, ...sky],
    foreign: foreign || (TRANSPORTS.has(def.cls) && sky.length > 0),
  };
}

/** The buildings that alone keep a unit from an island site, or null where something else does. */
export function unitsOnSite(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): number[] | null {
  const fault = cellFaults(world, player, def, [x0, y0], true);
  const found = new Set<number>();

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      if (fault(x, y) || world.terrain[world.at(x, y)] !== Terrain.Island) {
        return null;
      }

      const unit = world.occupant[world.at(x, y)]!;

      if (unit !== 0) {
        found.add(unit);
      }
    }
  }

  return [...found];
}

/** "You can build units on your home island, on any un-owned island connected by bridges, or off of
 * any bridge that you own" — but "never directly on" a bridge. A unit laid off a bridge gets an
 * island of its own. */
export function siteError(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): CommandError | null {
  let sky = 0;
  const fault = cellFaults(world, player, def, [x0, y0]);

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      if (fault(x, y)) {
        return 'blocked';
      }

      if (world.terrain[world.at(x, y)] === Terrain.Sky) {
        sky++;
      }
    }
  }

  // Either entirely on own island, or entirely in the sky at an open end of an own bridge.
  if (sky === 0) {
    return null;
  }

  // Only a unit that makes an islet for itself can stand off a bridge.
  if (sky !== def.footX * def.footY || !def.createsIsland) {
    return 'blocked';
  }

  return bridgesAt(world, player, def, x0, y0).length ? null : 'not connected';
}
