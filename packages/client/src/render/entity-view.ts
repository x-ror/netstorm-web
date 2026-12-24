import {
  captiveOf,
  FLYER_SCALE,
  flies,
  GEYSER_ISLAND_SIZE,
  stepShare,
  type Building,
  type DeepReadonly,
  type Entity,
  type WorldView,
} from '@netstorm/sim';
import { project, type Point } from './projection.js';

/** What the renderer asks about an entity: its kind and state, and where on the screen it is. */
export type EntityView = DeepReadonly<Entity>;
export type BuildingView = DeepReadonly<Building>;

export const CELL_CENTER = 0.5;

export function isAltar(entity: EntityView): entity is BuildingView {
  return entity.kind === 'building' && entity.type === 'altar';
}

/** Whether the unit is still being made: laid, but not yet there. */
export function isRising(e: EntityView): boolean {
  return 'rising' in e && e.rising > 0;
}

/** Whether a Workshop is being Upgraded: the picture of the next Level grows over the old one, but
 * no bar tells how far it is (seen in the game). An Altar has a picture of its own for it. */
export function isUpgrading(b: BuildingView): boolean {
  return b.upgrading > 0 && !isAltar(b);
}

/** An invisible unit is glass to its owner (`Units.drawGlass`) and nothing to the others
 * (`hiddenFrom`). */
export function isInvisible(entity: EntityView): boolean {
  return 'invisible' in entity && entity.invisible > 0;
}

/** The unit type of an entity, by which its hot spot is looked up; a geyser is one too. */
export function kindOf(entity: EntityView): string {
  return 'type' in entity ? entity.type : entity.kind;
}

/** The side of an entity; 0 for what is nobody's. */
export function ownerOf(entity: EntityView | undefined): number {
  return entity && 'owner' in entity ? entity.owner : 0;
}

/** Whose colour the picture over a unit wears: its owner's, but the horns of an Altar go by the
 * captive between them, who keeps the colour of his own side (FUN_00455070, FUN_004c2f30). */
export function wearerOf(entity: EntityView, world: WorldView): number {
  return isAltar(entity) ? ownerOf(captiveOf(world, entity.id)) : ownerOf(entity);
}

/** The Spell this unit is casting. */
export function castBy(entity: EntityView | undefined): string | null {
  return entity && 'casting' in entity && entity.casting > 0 ? entity.spell : null;
}

/** Whether a unit is of the kinds that fly and throw their shadow from afar. */
export function airborne(e: EntityView, world: WorldView): boolean {
  return e.kind === 'flyer' || (e.kind === 'transport' && flies(world.def(e.type)));
}

/** Whether it is off the ground now, over all that stands there. */
export function inAir(e: EntityView): boolean {
  return e.kind === 'flyer' || (e.kind === 'transport' && (e.aloft || e.climbing > 0));
}

/** Cells a building or a geyser's islet covers; the sprite stands on their bottom edge, which
 * also orders drawing so that nearer things cover those behind. */
export function footprintOf(
  entity: EntityView,
): { x: number; y: number; w: number; h: number } | null {
  if (entity.kind === 'building') {
    return { x: entity.x, y: entity.y, w: entity.fx, h: entity.fy };
  }

  // An Obelisk's picture hangs on the far corner of its cell, as a building's does.
  if (entity.kind === 'obelisk') {
    return { x: entity.x, y: entity.y, w: 1, h: 1 };
  }

  // A geyser stands in the middle of its 3×3 islet (World.addGeyser).
  return entity.kind === 'geyser'
    ? { x: entity.x - 1, y: entity.y - 1, w: GEYSER_ISLAND_SIZE, h: GEYSER_ISLAND_SIZE }
    : null;
}

/** The middle of what an entity stands on, in screen pixels. */
export function middle(entity: EntityView, world: WorldView): Point {
  const foot = footprintOf(entity);
  const at = foot ? project(foot.x + foot.w / 2, foot.y + foot.h / 2) : unitSpot(entity, world);
  return { x: at.sx, y: at.sy };
}

/** A flyer's place, in hundredths of a cell, on the board. */
export function flyerSpot(px: number, py: number): Point {
  const { sx, sy } = project(px / FLYER_SCALE, py / FLYER_SCALE);
  return { x: sx, y: sy };
}

/** Where a unit of one cell is drawn: a flyer at its exact place, the rest mid-cell. */
export function unitSpot(entity: EntityView, world: WorldView): { sx: number; sy: number } {
  if (entity.kind === 'flyer') {
    const { x, y } = flyerSpot(entity.px, entity.py);
    return { sx: x, sy: y };
  }

  // A walker is drawn on its way to the next cell of its path, as far as its move has come.
  const [nx, ny] = ('path' in entity && entity.path[0]) || [entity.x, entity.y];
  const share =
    'path' in entity
      ? stepShare(entity, world.def(entity.kind === 'transport' ? entity.type : 'priest'))
      : 0;
  return project(
    entity.x + (nx - entity.x) * share + CELL_CENTER,
    entity.y + (ny - entity.y) * share + CELL_CENTER,
  );
}
