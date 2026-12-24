/**
 * How a side takes its own units down: a unit salvaged for its Storm Power, a Generator melted down.
 */
import type { Command, CommandError } from '../commands.js';
import { REFUND_SHARE, type Building, type Transport, type Entity } from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { shakeBridges, burnBridges } from './bridge-decay.js';
import { sacrificing } from './ritual.js';
import { removeBuilding, damage } from './damage.js';
import { earn } from './economy.js';
import { unitValue, feed } from './geysers.js';
import { removeTransport } from './movement.js';
import { isHeld, markOf } from './reach.js';

/** The Storm Power a unit gives back when it is Salvaged now (FUN_004581b0): a share of what went
 * into it, a Workshop's Upgrades included, by the health it has left. An Altar gives nothing, nor
 * does an Ice Tower that is growing back. */
export function refundOf(world: WorldView, unit: DeepReadonly<Building | Transport>): number {
  const growing = unit.kind === 'building' && unit.regrow > 0;

  if (growing || world.def(unit.type).cls === 'Altar' || unit.hp < Math.floor(unit.hpMax / 2)) {
    return 0;
  }

  return Math.floor((unitValue(world, unit) * REFUND_SHARE * unit.hp) / unit.hpMax);
}

/** "You may Salvage any unit and recoup 25% of the Storm Power you spent to build it. If the unit has
 * been damaged, you will recoup less... If the damage goes beyond half of the unit's hit points you
 * will recoup no Storm Power at all." Salvaging does not cause an explosion. */
export function salvage(world: World, c: Extract<Command, { t: 'salvage' }>): CommandError | null {
  const unit = world.entities.get(c.target);

  if (!unit || (unit.kind !== 'building' && unit.kind !== 'transport') || unit.owner !== c.player) {
    return 'bad target';
  }

  // The Furies are at it (ours, `?`: the original's answer is not read).
  if (sacrificing(world, unit.id)) {
    return 'not ready';
  }

  const refund = refundOf(world, unit);

  if (unit.kind === 'building') {
    removeBuilding(world, unit);
    shakeBridges(world, unit);
  } else {
    removeTransport(world, unit);
  }

  earn(world.players.get(c.player)!, refund);
  world.emit({ what: 'salvaged', who: c.player, data: { id: unit.id, type: unit.type, refund } });
  feed(world, unitValue(world, unit) - refund);
  return null;
}

/** What a Meltdown deals to each enemy unit it reaches, and how many cells from the middle of the
 * Generator that is, half the width of the other thing added (FUN_0041f1f0, FUN_0041edb0). */
const MELTDOWN_DAMAGE = 100;
export const MELTDOWN_REACH = 4;

/** Whether a Meltdown of the Generator `b` hurts the other unit. */
export function inMeltdown(
  world: WorldView,
  b: DeepReadonly<Building>,
  e: DeepReadonly<Entity>,
): boolean {
  if (!('hp' in e) || e.kind === 'flyer' || isHeld(e) || !world.hostile(b.owner, e.owner)) {
    return false;
  }

  const { x, y, fx = 1, fy = 1 } = markOf(world, e);
  const far = Math.sqrt((x + (fx - b.fx) / 2 - b.x) ** 2 + (y + (fy - b.fy) / 2 - b.y) ** 2);
  return far <= MELTDOWN_REACH + fx / 2;
}

/**
 * "You can cause Generators to Meltdown to slightly damage enemy units or break through bridges";
 * "Sun Generators ... will never Meltdown". The original offers it for a Generator of the player's
 * own that has more than half of its hit points (netstorm.game 10.82). Bridge that is not hard
 * falls within three and a half cells of its middle, and lets go of the side of the blast a cell
 * farther out; enemy units are hurt, those of the Air Attack Bases excepted. Then the Generator is
 * lost, without a blast of its own, and shakes the bridge beside it as any lost unit does.
 */
export function meltdown(
  world: World,
  c: Extract<Command, { t: 'meltdown' }>,
): CommandError | null {
  const b = world.building(c.target);
  const def = b && world.def(b.type);

  if (
    !b
    || !def
    || b.owner !== c.player
    || def.group !== 'battery'
    || def.theme === 'sun'
    || b.rising > 0
    || b.hp * 2 <= b.hpMax
  ) {
    return 'bad target';
  }

  burnBridges(world, b, MELTDOWN_REACH);

  for (const e of world.entities.values()) {
    if (inMeltdown(world, b, e)) {
      damage(world, b.owner, e, MELTDOWN_DAMAGE);
    }
  }

  removeBuilding(world, b);
  shakeBridges(world, b);

  world.emit({ what: 'destroyed', who: b.owner, data: { id: b.id, type: b.type, melted: true } });
  return null;
}
