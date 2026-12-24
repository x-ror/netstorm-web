/**
 * What a gun may shoot at and which of it it takes: sight, reach and the choice of a target.
 */
import { SUN_CANNON, CROSSBOW, WIND_TOWER, VANDER_TOWER } from '../unit-types.js';
import { flies, type DefTable, type UnitDef } from '../defs.js';
import { FACINGS, type Building, type Entity, type Facing } from '../state.js';
import type { World } from '../world.js';

import { liesBetween, type Rect } from './fences.js';
import { skims } from './movement.js';
import { hitBox, nearness, inLine, inArc, inCircle, footOf, markOf, boxOf } from './reach.js';

/** The Sun Cannon "will rotate itself to target an enemy"; other cannons keep their orientation. */
function selfAiming(def: UnitDef): boolean {
  return def.group === 'cannon' && def.theme === 'sun';
}

/**
 * "Certain defensive units, like Towers, can be interposed to force the attacker to choose a new
 * target": the moment a Tower or a Bulwark is done, every gun that was firing past it turns to it
 * (FUN_0047ff70, FUN_00481b40). An archer does if the straight way to its target leads over the
 * Tower, a cannon if the Tower stands in its line, and either only if the Tower is the nearer.
 * Nothing else makes a gun leave a target it can still hit. The Vander Tower fires at the air alone.
 */
export function drawFire(world: World, tower: Building): void {
  if (world.def(tower.type).group !== 'blocker') {
    return;
  }

  for (const gun of world.entities.values()) {
    if (gun.kind !== 'building' || gun.target === null || !targetable(world, gun, tower)) {
      continue;
    }

    const def = world.def(gun.type);
    const target = world.entities.get(gun.target);

    if (target && passes(world, gun, def, target, tower)) {
      gun.target = tower.id;
      gun.lastHit = world.tick;
      gun.burst = 0;
    }
  }
}

/** Whether a gun fires past a Tower at something farther off. */
function passes(
  world: World,
  gun: Building,
  def: UnitDef,
  target: Entity,
  tower: Building,
): boolean {
  const [gx, gy] = centre2(gun);
  const [tx, ty] = centre2(tower);
  const far = ((tx - gx) * (tx - gx) + (ty - gy) * (ty - gy)) / CENTRE_SCALE;
  const box = trueBox(world, target);

  if (def.group === 'cannon') {
    return (
      far < nearness(def, gun.x, gun.y, box, true)
      && inLine(def, gun.x, gun.y, gun.facing, tower, hitBox(world.def(tower.type), tower))
    );
  }

  return (
    def.group === 'archer'
    && far < nearness(def, gun.x, gun.y, box, target.kind === 'flyer')
    && inRadius(world, gun, def, tower)
    && aimsAt(world, gun, tower)
    && liesBetween(gun, markOf(world, target), tower)
  );
}

/** Whether a gun that faces a side when laid turns to another later: the Sun Cannon alone. */
export function turns(type: string): boolean {
  return type === SUN_CANNON;
}

/** Units that are aimed when they are laid: cannons along their line of fire, the Crossbow into
 * its arc, the Wind Tower with its invulnerable back. */
export function facesWhenLaid(def: UnitDef): boolean {
  return def.group === 'cannon' || def.id === CROSSBOW || def.id === WIND_TOWER;
}

/** Twice the centre of an entity, to keep the halves of even footprints whole numbers. */
export function centre2(e: Entity): [number, number] {
  const width = e.kind === 'building' ? e.fx : 1;
  const height = e.kind === 'building' ? e.fy : 1;
  return [e.x + e.x + width - 1, e.y + e.y + height - 1];
}

/** The same of what is aimed at, where it truly is: a flyer over its target, not on it. */
export function aim2(world: World, target: Entity): [number, number] {
  const { x, y, fx = 1, fy = 1 } = markOf(world, target);
  return [x + x + fx - 1, y + y + fy - 1];
}

/** The squares of doubled lengths are four times the squares. */
const CENTRE_SCALE = 4;

/** Flyers and Aerial Transports: what only archers and anti-air guns can hit. */
export function airborne(world: World, e: Entity): boolean {
  return 'type' in e && flies(world.def(e.type));
}

/** Whether this gun aims at such a target at all, wherever it stands. */
function aimsAt(world: World, b: Building, target: Entity): boolean {
  // The Vander Tower shoots at flyers only, and nothing can shoot down a Dust Devil. The Crossbow
  // shoots into its arc at both: "Crossbows can once again target air units" (DevLog 10.81 V1).
  if (b.type === CROSSBOW && !inArc(world.def(b.type), b.x, b.y, b.facing, markOf(world, target))) {
    return false;
  }

  if (airborne(world, target)) {
    return target.kind !== 'flyer' || world.def(target.type).hp > 0;
  }

  return b.type !== VANDER_TOWER;
}

export function lockedTarget(world: World, b: Building, def: UnitDef): Entity | null {
  const target = b.target === null ? undefined : world.entities.get(b.target);

  if (!target) {
    return null;
  }

  if (def.group === 'cannon') {
    return targetable(world, b, target)
      && inSights(world, b, def, b.facing, target)
      && !hiddenBefore(world, b, def, b.facing, target)
      ? target
      : null;
  }

  return targetable(world, b, target) && inRadius(world, b, def, target) && aimsAt(world, b, target)
    ? target
    : null;
}

/** "All units will always choose the closest available target." */
export function acquire(world: World, b: Building, def: UnitDef): Entity | null {
  if (def.group !== 'cannon') {
    return radiusTarget(world, b, def);
  }

  if (!selfAiming(def)) {
    return lineTarget(world, b, def, b.facing)?.entity ?? null;
  }

  let best: { entity: Entity; far: number } | null = null;

  for (const facing of FACINGS) {
    const hit = lineTarget(world, b, def, facing);

    if (hit && (!best || hit.far < best.far)) {
      best = hit;
      b.facing = facing; // turning is instant here; the original has a turning speed
    }
  }

  return best?.entity ?? null;
}

export function targetable(world: World, b: { owner: number }, target: Entity): boolean {
  switch (target.kind) {
    case 'building':
      // A unit being built is no target until it is done.
      return (
        world.hostile(b.owner, target.owner)
        && target.regrow === 0
        && target.rising === 0
        && target.invisible === 0
      );
    case 'priest':
      return (
        world.hostile(b.owner, target.owner)
        && target.invisible === 0
        // "Knocked out": a Priest beaten down to his last point is left alone till he has more.
        && target.hp > 1
        && (target.state === 'normal' || target.state === 'down')
      );
    case 'transport':
      return (
        world.hostile(b.owner, target.owner)
        && target.hp > 0
        && target.rising === 0
        && target.invisible === 0
      );
    case 'flyer':
      return world.hostile(b.owner, target.owner) && target.hp > 0 && target.invisible === 0;
    case 'crystal':
    case 'geyser':
    case 'obelisk':
      return false;
  }
}

/** The most cells any unit takes up, its height over its footprint included, by the definitions. */
const spans = new WeakMap<DefTable, number>();

function spanOf(defs: DefTable): number {
  let span = spans.get(defs);

  if (span === undefined) {
    span = Math.max(
      ...[...defs.values()].map((def) => Math.max(def.footX, def.footY) + def.height),
    );
    spans.set(defs, span);
  }

  return span;
}

/** What stands near enough to a gun for the measures below to be worth taking: cells from its own to
 * the farthest it might hit, on the generous side. Most of a full map is out of it. */
function* about(world: World, b: Building, def: UnitDef): Generator<Entity> {
  const far = Math.max(def.range, def.airRange) + 2 * spanOf(world.defs);

  for (const e of world.entities.values()) {
    if (Math.abs(e.x - b.x) <= far && Math.abs(e.y - b.y) <= far) {
      yield e;
    }
  }
}

function inRadius(world: World, b: Building, def: UnitDef, target: Entity): boolean {
  const range = airborne(world, target) ? def.airRange || def.range : def.range;
  return inCircle(def, b.x, b.y, range, trueBox(world, target));
}

/** The definition of whatever a gun may fire at. */
function defOf(world: World, e: Entity): UnitDef {
  return world.def('type' in e ? e.type : 'priest');
}

/** The box a target is hit in by what fires all around: in the air, where it flies. */
function trueBox(world: World, e: Entity): Rect {
  return boxOf(markOf(world, e), defOf(world, e).height);
}

/** Whether a cannon that faces this way hits a target where it is. */
function inSights(
  world: World,
  b: Building,
  def: UnitDef,
  facing: Facing,
  target: Entity,
): boolean {
  if (airborne(world, target) && (target.kind !== 'transport' || !skims(world, target))) {
    return false;
  }

  const type = defOf(world, target);
  return inLine(def, b.x, b.y, facing, footOf(type, target), hitBox(type, target));
}

/** Whether an unseen Tower stands nearer than the target: "invisible blockers will still block".
 * Nothing else stops a shot: a cannon fires over whatever it does not aim at (Missile.cpp). */
function hiddenBefore(
  world: World,
  b: Building,
  def: UnitDef,
  facing: Facing,
  target: Entity,
): boolean {
  const far = nearness(def, b.x, b.y, hitBox(defOf(world, target), target), true);

  for (const e of world.entities.values()) {
    if (
      e.kind === 'building'
      && e.invisible > 0
      && e.rising === 0
      && e.regrow === 0
      && world.def(e.type).group === 'blocker'
      && world.hostile(b.owner, e.owner)
      && inSights(world, b, def, facing, e)
      && nearness(def, b.x, b.y, hitBox(world.def(e.type), e), true) < far
    ) {
      return true;
    }
  }

  return false;
}

/** The nearest enemy on a cannon's line, if no unseen Tower blocks the way to it. */
function lineTarget(
  world: World,
  b: Building,
  def: UnitDef,
  facing: Facing,
): { entity: Entity; far: number } | null {
  let best: Entity | null = null;
  let far = Infinity;

  for (const e of about(world, b, def)) {
    if (!targetable(world, b, e) || !inSights(world, b, def, facing, e)) {
      continue;
    }

    const near = nearness(def, b.x, b.y, hitBox(defOf(world, e), e), false);

    if (near < far) {
      best = e;
      far = near;
    }
  }

  return best && !hiddenBefore(world, b, def, facing, best) ? { entity: best, far } : null;
}

/** The closest enemy within reach all around, a flyer before anything else. */
function radiusTarget(world: World, b: Building, def: UnitDef): Entity | null {
  let best: Entity | null = null;
  let far = Infinity;

  for (const e of about(world, b, def)) {
    if (!targetable(world, b, e) || !inRadius(world, b, def, e) || !aimsAt(world, b, e)) {
      continue;
    }

    const near = nearness(def, b.x, b.y, trueBox(world, e), e.kind === 'flyer');

    if (near < far) {
      best = e;
      far = near;
    }
  }

  return best;
}
