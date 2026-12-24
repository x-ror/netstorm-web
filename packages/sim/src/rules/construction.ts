/**
 * Buildings going up: the work on a new one, one given up, and an Ice Tower that grows back.
 */
import { TPS, Terrain, type Building } from '../state.js';
import type { World } from '../world.js';
import { drawFire } from './aiming.js';
import { workTicks } from './building.js';
import { holdsIsland, dominate, removeBuilding } from './damage.js';
import { earn } from './economy.js';

/** An Ice Tower grows back through thirteen of the fourteen pictures of growingrainblocker.type,
 * each shown for a fifteenth of 40 s: the first is skipped, since the step comes before the picture,
 * and the help picture of the type is only counted (FUN_004b7120). Measured in the game: 34.7 s. */
export const REGROW_FRAMES = 13;
/** The lines of the type that the 40 s are shared among. */
const REGROW_LINES = 15;
const REGROW_SECONDS = 40;
/** Ticks an Ice Tower takes to grow back. */
export const REGROW_TICKS = Math.round((REGROW_FRAMES * REGROW_SECONDS * TPS) / REGROW_LINES);

/**
 * A Temple, a Workshop and an Altar wait for the Priest to come up and take ten seconds; any other
 * unit waits for the Storm Power Stream and is there 0.6 s later. The hit points rise evenly over
 * that time whatever hits the unit meanwhile.
 */
export function construct(world: World, b: Building): void {
  if (b.builder !== null) {
    const p = world.entities.get(b.builder);

    const able = p?.kind === 'priest' && p.state === 'normal';

    if (!able || !world.adjacentTo(p.x, p.y, b)) {
      // He was stopped on the way: struck down, sent elsewhere or cut off.
      if (!able || p.goal !== 'build' || p.target !== b.id) {
        abandon(world, b);
      }

      return;
    }

    b.builder = null;
  }

  b.rising--;
  const total = workTicks(world.def(b.type));
  b.hp = Math.max(1, Math.floor((b.hpMax * (total - b.rising)) / total));

  if (b.rising === 0) {
    drawFire(world, b);
  }

  if (b.rising === 0 && holdsIsland(world, b)) {
    const { cls, theme } = world.def(b.type);
    const owner = world.players.get(b.owner)!;
    owner.home ??= world.at(b.x, b.y);

    // "The island will change to reflect the theme of which ever temple you build."
    if (cls === 'Energy' && theme) {
      owner.theme = theme;
    }

    // An islet of its own is the unit's owner's already, and rules nothing beside it.
    if (!b.islet) {
      dominate(world, b.x, b.y);
    }
  }
}

/** A site the Priest never reached is taken away and its whole price paid back. */
function abandon(world: World, b: Building): void {
  const refund = world.def(b.type).cost;
  removeBuilding(world, b);

  if (b.islet) {
    for (let y = b.y; y < b.y + b.fy; y++) {
      for (let x = b.x; x < b.x + b.fx; x++) {
        world.terrain[world.at(x, y)] = Terrain.Sky;
        world.owner[world.at(x, y)] = 0;
      }
    }

    world.invalidateTerrain();
  }

  earn(world.players.get(b.owner)!, refund);
  world.emit({ what: 'salvaged', who: b.owner, data: { id: b.id, type: b.type, refund } });
}

export function regrow(world: World, b: Building): void {
  b.regrow--;

  if (b.regrow === 0) {
    b.hp = b.hpMax;
    b.killer = 0;
    drawFire(world, b);
  }
}
