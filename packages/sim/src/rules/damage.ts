/**
 * Damage and destruction: what a hit takes, who is paid for it, and how a building goes down with the
 * blast and the ground it leaves.
 */
import { OUTPOST, WIND_TOWER, ICE_TOWER, ARC_SPIRE } from '../unit-types.js';
import type { UnitDef } from '../defs.js';
import {
  DIRS,
  Terrain,
  W,
  type Building,
  type Entity,
  type Facing,
  type Transport,
} from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { centre2 } from './aiming.js';
import { squareAbout } from './bridge-decay.js';
import { PER_CENT } from './combat.js';
import { earn } from './economy.js';
import { overlaps } from './fences.js';
import { unitValue, feed } from './geysers.js';
import { isHeld, markOf } from './reach.js';
import { sacrificing } from './ritual.js';
import { breakPrayer } from './spells.js';

const HP_DECIMALS = 4; // hp is rounded to keep the simulation deterministic

/** A Temple and an Outpost give their owner the island they stand on. */
export function holdsIsland(world: World, b: Building): boolean {
  return b.type === OUTPOST || world.def(b.type).cls === 'Energy';
}

/** How far `to` lies from `from` along the facing and across it, in half cells. */
function alongAcross(from: Entity, to: Entity, facing: Facing): [number, number] {
  const [fx, fy] = centre2(from);
  const [tx, ty] = centre2(to);
  const [dx, dy] = DIRS[facing]!;
  return [(tx - fx) * dx + (ty - fy) * dy, (tx - fx) * dy - (ty - fy) * dx];
}

/** "On three sides it takes normal damage, but on its curved back it is utterly invulnerable":
 * the Wind Tower takes nothing from a ground unit that stands on the side it was faced to, the
 * Arc Spire excepted. A shooter exactly on a diagonal counts as north or south of it
 * (FUN_004b74e0, FUN_0041cbc0). */
function shielded(target: Entity, from: Building | undefined): boolean {
  if (
    target.kind !== 'building'
    || target.type !== WIND_TOWER
    || !from
    || from.type === ARC_SPIRE
  ) {
    return false;
  }

  const [along, across] = alongAcross(target, from, target.facing);
  const upright = DIRS[target.facing]![1] !== 0;
  return along > 0 && (upright ? Math.abs(across) <= along : Math.abs(across) < along);
}

// Damage a destroyed Temple deals to everything around it (netstorm.game 10.82).
// The function below this constant tells what a unit of a given type deals.
const TEMPLE_BLAST = 400;
const BLAST_GROUPS: ReadonlySet<string> = new Set(['archer', 'cannon', 'anti-air']);

/**
 * "When shooting units explode they also damage every other unit nearby! They may explode from
 * that damage in a chain reaction. Temples also explode in this way." In the original a destroyed
 * archer, cannon or anti-air gun deals half of its full hit points plus one, and a Temple 400, to
 * everything with hit points in a square around its middle cell, whoever owns it and whether it
 * stands or flies: the square goes half its foot_x plus one either way on both axes (FUN_004578b0),
 * and whatever has a cell in it is hit. That is one cell around a 3×3 shooter; around a Temple two
 * to the west and north and one to the east and south, for eight cells have no middle one. The
 * damage belongs to the player who destroyed the unit. Salvage does not come through here.
 */
export function explode(world: World, b: Building): void {
  const amount = blastDamage(world.def(b.type), b.hpMax);

  if (!amount) {
    return;
  }

  // ponytail: scans every entity for each explosion; use the cell index if blasts get frequent.
  for (const entity of world.entities.values()) {
    if (inBlast(world, b, entity)) {
      damage(world, b.killer, entity, amount);

      if (entity.kind === 'building' && entity.hp <= 0) {
        world.blasted.add(entity.id);
      }
    }
  }
}

/** Whether the explosion of the unit `b` reaches the other one. */
export function inBlast(
  world: WorldView,
  b: DeepReadonly<Building>,
  other: DeepReadonly<Entity>,
): boolean {
  const blast = squareAbout(b, Math.floor(b.fx / 2) + 1);
  return !isHeld(other) && overlaps(markOf(world, other), blast);
}

/** Damage a unit of this type deals around itself when it is destroyed, 0 if it does not explode. */
export function blastDamage(def: UnitDef, hpMax: number): number {
  if (def.cls === 'Energy') {
    return TEMPLE_BLAST;
  }

  return BLAST_GROUPS.has(def.group) ? Math.floor(hpMax / 2) + 1 : 0;
}

/** Take a building off the map. Its island, if it stood on one of its own, stays. */
export function removeBuilding(world: World, b: Building): void {
  for (let y = b.y; y < b.y + b.fy; y++) {
    for (let x = b.x; x < b.x + b.fx; x++) {
      world.occupant[world.at(x, y)] = 0;
    }
  }

  world.entities.delete(b.id);

  if (b.rising === 0 && !b.islet && holdsIsland(world, b)) {
    dominate(world, b.x, b.y);
  }
}

/**
 * "The player with the most Outposts on an island dominates. If two players build simultaneously,
 * the island may still remain unowned until one player creates another Outpost there." Called when
 * a Temple or an Outpost is finished or gone, with a cell of its island. A Temple counts as one
 * Outpost (FUN_00462e40): it makes its owner the lord of an empty island ("the owner of this temple
 * now controls this island", tutorial2), but not of one with as many Outposts of another's. With
 * neither on it the island is nobody's, and changes colour the moment its Temple falls, as the
 * original shows. What touches the island is none of it: the original goes by the number of the
 * island a cell is of (FUN_00489d30), so an islet laid beside it stays with whoever laid it.
 */
export function dominate(world: World, x0: number, y0: number): void {
  const cells: number[] = [];
  const seen = new Set<number>([world.at(x0, y0)]);
  const queue = [world.at(x0, y0)];
  const holds = new Map<number, Set<number>>();

  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;

    if (world.terrain[i] !== Terrain.Island) {
      continue;
    }

    cells.push(i);
    const b = world.building(world.occupant[i]!);

    if (b?.rising === 0 && holdsIsland(world, b)) {
      holds.set(b.owner, (holds.get(b.owner) ?? new Set()).add(b.id));
    }

    for (const [dx, dy] of DIRS) {
      const x = (i % W) + dx;
      const y = Math.floor(i / W) + dy;

      const next = world.at(x, y);

      if (world.inside(x, y) && !seen.has(next) && world.isles[next] === world.isles[i]) {
        seen.add(next);
        queue.push(next);
      }
    }
  }

  const ranked = [...holds].sort((a, b) => b[1].size - a[1].size);
  const tied = ranked.length > 1 && ranked[0]![1].size === ranked[1]![1].size;
  const lord = ranked.length && !tied ? ranked[0]![0] : 0;

  for (const i of cells) {
    world.owner[i] = lord;
  }

  world.invalidateTerrain();
}

/** Units an air attack does nothing to: "invulnerable to air assault". */
const AIR_PROOF: ReadonlySet<string> = new Set(['thunderblocker', 'bulf']);

/**
 * Take hit points off an entity for a player. `from` is the gun that fired, for the Wind Tower's
 * back; `air` marks the strike of a flyer.
 */
export function damage(
  world: World,
  by: number,
  entity: Entity,
  amount: number,
  from?: Building,
  air = false,
): void {
  if (!('hp' in entity) || shielded(entity, from)) {
    return;
  }

  if (air && 'type' in entity && AIR_PROOF.has(entity.type)) {
    return;
  }

  // The Dust Devil has no hit points to lose.
  if (entity.kind === 'flyer' && world.def(entity.type).hp === 0) {
    return;
  }

  // A growing Ice Tower has nothing to hit, and a unit being built takes its hit points from the
  // progress of the work, whatever strikes it meanwhile.
  if (
    (entity.kind === 'building' && entity.regrow > 0)
    || ('rising' in entity && entity.rising > 0)
  ) {
    return;
  }

  // Nor can an Altar be hurt once the last rune is warded (FUN_00454780).
  if (
    entity.kind === 'building'
    && world.def(entity.type).cls === 'Altar'
    && sacrificing(world, entity.id)
  ) {
    return;
  }

  const before = entity.hp;

  // Any damage breaks a Priest's prayer off (FUN_004bd5a0).
  if (entity.kind === 'priest' && amount > 0) {
    breakPrayer(entity);
  }

  // A Priest cannot be destroyed: damage never takes him below one hit point.
  const least = entity.kind === 'priest' ? Math.min(1, before) : 0;
  entity.hp = Math.max(least, +(before - amount).toFixed(HP_DECIMALS));

  if (entity.kind === 'building' && before > 0 && entity.hp <= 0) {
    entity.killer = by;
  }

  // A priest is never destroyed by units, and only the shot that brings the unit down is paid.
  if (entity.kind !== 'priest' && entity.kind !== 'flyer' && before > 0 && entity.hp <= 0) {
    payFor(world, by, entity);
  }
}

/** "When you destroy an enemy unit you get 25% of its Storm Power value": pay a player for one.
 * Nothing is paid for an Ice Tower, even one dissolved for good, and what the killer is not paid
 * goes to new geysers (FUN_00458270). */
export function payFor(world: World, by: number, entity: Building | Transport): void {
  if (entity.type === ICE_TOWER) {
    return;
  }

  const value = unitValue(world, entity);
  const player = world.players.get(by);
  const amountPaid = player ? Math.floor((value * world.killReward) / PER_CENT) : 0;

  if (player && amountPaid > 0) {
    earn(player, amountPaid);
    world.emit({ what: 'reward', who: by, data: { id: entity.id, amount: amountPaid } });
  }

  feed(world, value - amountPaid);
}
