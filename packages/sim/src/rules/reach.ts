/**
 * What a gun reaches, as netstorm.game 10.82 measures it and as the game itself was seen to fire
 * (docs/game-rules.md, "Дальність"). A target is hit in the cells of its footprint and in as many
 * rows over it as its `height` says, for everything is drawn standing up:
 * - an archer or an anti-air gun reaches a circle round the middle of its footprint, up to the
 *   nearest edge of the target (FUN_0047f8f0);
 * - a cannon fires along one row or column, at the height of its barrel, to `range` cells from the
 *   middle cell of its footprint (FUN_0047fbf0): eastward and westward that is the top row of the
 *   footprint, and two rows above it for the tall Thunder Cannon.
 */
import { THUNDER_CANNON } from '../unit-types.js';
import { flies, type UnitDef } from '../defs.js';
import { DIRS, TPS, type Entity, type Facing, type Transport } from '../state.js';
import type { DeepReadonly as View, WorldView } from '../view.js';
import type { Rect } from './fences.js';

/** What a target is made of: its first cell, and its footprint if it is a building. */
export interface Mark {
  readonly x: number;
  readonly y: number;
  readonly fx?: number;
  readonly fy?: number;
}

type Shape = Readonly<Pick<UnitDef, 'footX' | 'footY' | 'height'>>;
type Gun = Shape & Readonly<Pick<UnitDef, 'id' | 'range'>>;

const HALF = 0.5;
/** A flyer's place is kept in hundredths of a cell, since it flies in a straight line. */
export const FLYER_SCALE = 100;
/** Cells an Aerial Transport rises before it flies and sinks before it lands: an altitude of 44 at
 * 11 a cell (BalloonProcess, FUN_004acce0). Every trip ends landed. */
export const CLIMB_CELLS = 4;
/** A flyer is taken before anything else in reach, however far it is: the original adds this to
 * the squared distance of all others. */
const NOT_A_FLYER = 1000;

/* biome-ignore-start lint/style/noMagicNumbers: launch points of the frames (_shapes.shp) in cells */
/**
 * Where a cannon's line runs, from the first cell of its footprint: the row it fires along to the
 * east and west, the row its line starts from to the north, and the columns to the east and west.
 */
const BARREL = { row: 0, north: -2, east: 2, west: 0 };
const TALL_BARREL = { row: -2, north: -5, east: 4, west: -1 };
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The cells a mark is hit in, `height` rows over its footprint among them. */
export function boxOf(mark: Mark, height: number): Rect {
  return {
    x0: mark.x,
    y0: mark.y - height,
    x1: mark.x + (mark.fx ?? 1) - 1,
    y1: mark.y + (mark.fy ?? 1) - 1,
  };
}

/** The footprint of a unit. Its cell is the far one of an Aerial Transport's, as the original
 * keeps every unit: the Balloon that takes a crystal has that corner over it. */
export function footOf(def: Readonly<UnitDef>, unit: Mark): Mark {
  return unit.fx === undefined && flies(def)
    ? { x: unit.x + 1 - def.footX, y: unit.y + 1 - def.footY, fx: def.footX, fy: def.footY }
    : unit;
}

/** Ticks an Aerial Transport of this speed takes to rise, and as many to land. */
export function climbTicks(speed: number): number {
  return Math.max(1, Math.round((CLIMB_CELLS / speed) * TPS));
}

/** Cells an Aerial Transport is off the ground: it climbs and sinks evenly. */
export function altitude(t: View<Transport>, speed: number): number {
  const total = climbTicks(speed);
  return (CLIMB_CELLS * (t.aloft ? total - t.climbing : t.climbing)) / total;
}

/**
 * The footprint of whatever stands or flies over the map, where it truly is. The board has no
 * height: what is in the air is as many cells farther north as it is up, and there the original
 * measures the way to it, not to the ground under it (FUN_004dcf80).
 */
export function markOf(world: WorldView, e: View<Entity>): Mark {
  if (e.kind === 'flyer') {
    return { x: e.px / FLYER_SCALE - 1, y: e.py / FLYER_SCALE - 1 };
  }

  if (e.kind !== 'transport') {
    return e;
  }

  const def = world.def(e.type);
  const foot = footOf(def, e);
  return flies(def) ? { ...foot, y: foot.y - altitude(e, def.speed) } : foot;
}

/** A Priest carried or chained is off the board: nothing round about reaches him. */
export function isHeld(e: View<Entity>): boolean {
  return e.kind === 'priest' && (e.state === 'carried' || e.state === 'chained');
}

/** The cells a unit is hit in. */
export function hitBox(def: Readonly<UnitDef>, unit: Mark): Rect {
  return boxOf(footOf(def, unit), def.height);
}

/** Whether a gun with its first cell at (x, y) has the box within `range` of its middle. */
export function inCircle(def: Shape, x: number, y: number, range: number, box: Rect): boolean {
  const cx = x + def.footX * HALF;
  const cy = y + def.footY * HALF;
  const dx = Math.max(box.x0 - cx, 0, cx - box.x1 - 1);
  const dy = Math.max(box.y0 - cy, 0, cy - box.y1 - 1);
  return dx * dx + dy * dy < range * range;
}

/** The side a mark lies on from a gun, middle to middle: the only way a cannon can fire at it. */
export function sideOf(def: Shape, x: number, y: number, mark: Mark): Facing {
  const dx = mark.x + (mark.fx ?? 1) * HALF - x - def.footX * HALF;
  const dy = mark.y + (mark.fy ?? 1) * HALF - y - def.footY * HALF;

  if (Math.abs(dy) < Math.abs(dx)) {
    // biome-ignore lint/style/noMagicNumbers: E, W
    return dx > 0 ? 1 : 3;
  }

  return dy < 0 ? 0 : 2;
}

/** The cells a cannon with its first cell at (x, y) fires along. */
export function fireLine(def: Gun, x: number, y: number, facing: Facing): Rect {
  const barrel = def.id === THUNDER_CANNON ? TALL_BARREL : BARREL;
  const cx = x + (def.footX >> 1);
  const cy = y + (def.footY >> 1);
  const row = y + barrel.row;

  switch (facing) {
    case 0:
      return { x0: cx, y0: cy - def.range - def.height, x1: cx, y1: y + barrel.north };
    case 1:
      return { x0: x + barrel.east, y0: row, x1: cx + def.range, y1: row };
    case 2:
      return { x0: cx, y0: y + 1, x1: cx, y1: cy + def.range };
    // biome-ignore lint/style/noMagicNumbers: Facing W
    case 3:
      return { x0: cx - def.range, y0: row, x1: x + barrel.west, y1: row };
  }
}

/** Whether a cannon at (x, y) that faces this way hits a mark, given the box it is hit in. */
export function inLine(
  def: Gun,
  x: number,
  y: number,
  facing: Facing,
  mark: Mark,
  box: Rect,
): boolean {
  if (sideOf(def, x, y, mark) !== facing) {
    return false;
  }

  const line = fireLine(def, x, y, facing);
  return line.x0 <= box.x1 && box.x0 <= line.x1 && line.y0 <= box.y1 && box.y0 <= line.y1;
}

/**
 * How near a target is to a gun, for "all units will always choose the closest available target":
 * the square of the way from the middle of the gun to the middle of the side the target turns to
 * it (FUN_0047fe70). The original takes the far corner of each cell for the cell, and so do we.
 */
export function nearness(def: Shape, x: number, y: number, box: Rect, flyer: boolean): number {
  const midX = (box.x0 + box.x1) * HALF + 1 - x - def.footX * HALF;
  const midY = (box.y0 + box.y1) * HALF + 1 - y - def.footY * HALF;
  const halfX = (box.x1 - box.x0) * HALF;
  const halfY = (box.y1 - box.y0) * HALF;
  const sideways = Math.abs(midY) < Math.abs(midX);
  const dx = sideways ? midX - Math.sign(midX) * halfX : midX;
  const dy = sideways ? midY : midY - Math.sign(midY) * halfY;
  return dx * dx + dy * dy + (flyer ? 0 : NOT_A_FLYER);
}

/** The Crossbow's arc has the half-angle whose squared tangent is a third: 30°. */
const ARC_RATIO = 3;

/** Whether a mark lies within 30° of a facing from the middle of a gun at (x, y). */
export function inArc(def: Shape, x: number, y: number, facing: Facing, mark: Mark): boolean {
  const [fx, fy] = DIRS[facing]!;
  const dx = mark.x + mark.x + (mark.fx ?? 1) - x - x - def.footX;
  const dy = mark.y + mark.y + (mark.fy ?? 1) - y - y - def.footY;
  const along = dx * fx + dy * fy;
  const across = dx * fy - dy * fx;
  return along > 0 && ARC_RATIO * across * across <= along * along;
}
