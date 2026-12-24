/**
 * The Acid Barricade: "dissolves every enemy unit" on the line between two posts
 * (RainFencepostType in netstorm.game 10.82, FUN_004b4230 and FUN_004b1b90).
 *
 * It takes the walkers and what stands on 3×3 cells: guns, towers, Generators, posts and air bases,
 * seen or not. A Temple, a Workshop, an Outpost and an Altar it leaves alone, and so an Ice Tower
 * while that grows back. A Priest it strikes down. What it dissolves is gone at once: it does not
 * blow up, an Ice Tower does not grow back, and the reward goes to the owner of the posts.
 */
import type { World } from '../world.js';
import { flies } from '../defs.js';
import type { Building, Entity, Living, Transport } from '../state.js';
import { shakeBridges } from './bridge-decay.js';
import { damage, payFor, removeBuilding } from './damage.js';
import { line, overlaps, type Barrier, type Rect } from './fences.js';
import { removeTransport } from './movement.js';
import { isHeld, markOf } from './reach.js';

/** What the acid deals to a Priest, whom it cannot dissolve. */
const ON_PRIEST = 1000;
/** Too large for the acid: by class, the genus bits it does not ask for. */
const PROOF: ReadonlySet<string> = new Set(['Energy', 'Production', 'Altar']);

/* biome-ignore-start lint/style/noMagicNumbers: the boxes of FUN_004b4230, in cells */
/** How far beside the line a flyer is still caught: cells added to the west, north, east and south
 * of it. Aerial Transports are caught in a cell every way. */
const CAUGHT: Readonly<Record<string, readonly [number, number, number, number]>> = {
  rainflyer: [2, 2, 2, 1],
  windflyer: [3, 4, 2, 1],
  sunflyer: [1, 6, 3, 1],
};
const CAUGHT_BALLOON = [1, 1, 1, 1] as const;
const ON_THE_LINE = [0, 0, 0, 0] as const;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The acid of one barrier takes what is on it. */
export function dissolveAlong(world: World, post: Building, barrier: Barrier): void {
  const { x0, y0, x1, y1 } = line(barrier);

  for (const e of world.entities.values()) {
    if (!dissolves(world, post, e)) {
      continue;
    }

    const flying = 'type' in e && flies(world.def(e.type));
    const [west, north, east, south] = flying ? (CAUGHT[e.type] ?? CAUGHT_BALLOON) : ON_THE_LINE;
    const reach: Rect = { x0: x0 - west, y0: y0 - north, x1: x1 + east, y1: y1 + south };

    if (!overlaps(markOf(world, e), reach)) {
      continue;
    }

    if (e.kind === 'priest') {
      damage(world, post.owner, e, ON_PRIEST);
    } else {
      dissolve(world, post, barrier, e);
    }
  }
}

function dissolves(world: World, post: Building, e: Entity): e is Living {
  if (!('hp' in e) || e.hp <= 0 || isHeld(e) || !world.hostile(post.owner, e.owner)) {
    return false;
  }

  if ('rising' in e && e.rising > 0) {
    return false;
  }

  return e.kind !== 'building' || (e.regrow === 0 && !PROOF.has(world.def(e.type).cls));
}

function dissolve(
  world: World,
  post: Building,
  { from, to }: Barrier,
  e: Exclude<Living, { kind: 'priest' }>,
): void {
  world.emit({
    what: 'dissolved',
    who: e.owner,
    data: { id: e.id, type: e.type, from: from.id, to: to.id },
  });

  if (e.kind === 'flyer') {
    e.hp = 0;
    return;
  }

  payFor(world, post.owner, e);
  remove(world, e);
}

function remove(world: World, e: Building | Transport): void {
  if (e.kind === 'transport') {
    removeTransport(world, e);
  } else {
    removeBuilding(world, e);
    shakeBridges(world, e);
  }
}
