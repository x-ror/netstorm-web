/**
 * Where the computer's bridges are to go: geysers it has no way to, and the spot from which its guns
 * besiege the enemy.
 */
import { flies } from '../../defs.js';
import { joins } from '../../rules/bridges.js';
import { holdsCaptive } from '../../rules/capture.js';
import { Terrain, DIRS, oppositeDir, W, H, type Building, type Priest } from '../../state.js';
import type { WorldView } from '../../view.js';
import type { AiMemory } from '../memory.js';
import { nearRect, farRect, besideReached, within } from './ground.js';
import { distance, type View, type Target, type Move } from './move.js';
import { knownShooters, centre, homeOf, captorOf } from './sides.js';
import { covers } from './placing.js';
import { openSky } from './sky.js';

/** Cells of sky a new siege point may save for each cell it lies from the last one: the arm
 * already built toward the last one is worth that much (invented). */
const SIEGE_DRIFT = 2;

/** How close to a geyser, and to an enemy priest, the bridge has to come (invented). The second
 * keeps a Disc Thrower laid off the bridge's end within its range of 8. */
export const GEYSER_REACH = 2;

/** Cells of the Temple's distance that weigh as much as one cell of bridge in a geyser's worth: a
 * transport walks there and back for every crystal (invented). */
const WALK_PER_BRIDGE = 4;
/** Cells the enemy's Priest may stray from where the bridge is headed before it is headed anew
 * (invented). */
const MARK_DRIFT = 8;

/**
 * Where to bring the bridge to for the guns to reach the enemy's Temple: a cell of open sky on one
 * of the Temple's rows or columns, within the range of the longest cannon the side knows, so a
 * cannon laid there fires down the line into it; without a cannon, a cell within an archer's
 * range of it. The nearest such cell to the side's own Temple, so the bridge is shortest. A gun
 * stands only beside an open end of the bridge, which is why the end must come to this very cell.
 */
function siegePoint(
  world: WorldView,
  me: number,
  home: View<Building>,
  temple: View<Building>,
  reached: Uint8Array | null,
  reach: Int32Array | null,
  memory: AiMemory | undefined,
): Target | null {
  const guns = knownShooters(world, me).filter((def) => def.group !== 'anti-air');
  const cannons = guns.filter((def) => def.group === 'cannon');
  const chosen = cannons.length ? cannons : guns;
  const range = chosen.reduce((most, def) => Math.max(most, def.range), 0);
  // The gun's footprint must fit somewhere over the point: a point in a channel of the shore too
  // narrow for it is no point at all.
  const foot = chosen.reduce((most, def) => Math.max(most, def.footX, def.footY), 1);
  const skyBlock = (ax: number, ay: number): boolean => {
    for (let fy = ay; fy < ay + foot; fy++) {
      for (let fx = ax; fx < ax + foot; fx++) {
        if (!world.inside(fx, fy) || world.terrain[world.at(fx, fy)] !== Terrain.Sky) {
          return false;
        }
      }
    }

    return true;
  };
  const roomFor = (x: number, y: number): boolean => {
    for (let ay = y - foot + 1; ay <= y; ay++) {
      for (let ax = x - foot + 1; ax <= x; ax++) {
        if (skyBlock(ax, ay)) {
          return true;
        }
      }
    }

    return false;
  };

  if (range === 0) {
    return null;
  }

  const open = openSky(world);
  const x1 = temple.x + temple.fx - 1;
  const y1 = temple.y + temple.fy - 1;
  // The point of the last move still serves while it is sky on the Temple's line within reach.
  const kept = memory?.siege;

  // A cell beside own ground that joins toward it takes a gun at once, whatever sky it lies in:
  // the own bridge may have walled the shore off from the open sky. Such a cell comes first.
  const besideOwn = (x: number, y: number): boolean =>
    reached !== null
    && DIRS.some(([dx, dy], dir) => {
      const nx = x + dx;
      const ny = y + dy;
      return (
        world.inside(nx, ny)
        && world.owner[world.at(nx, ny)] === me
        && reached[world.at(nx, ny)] === 1
        && joins(world, world.at(nx, ny), oppositeDir(dir))
      );
    });
  /** Sky a bridge can still come to: in the open, or beside own ground already. */
  const reachable = (x: number, y: number): boolean =>
    world.terrain[world.at(x, y)] === Terrain.Sky
    && (open[world.at(x, y)] === 1 || besideOwn(x, y));

  if (
    kept
    && reachable(kept.x, kept.y)
    && !memory.badSieges.has(world.at(kept.x, kept.y))
    && ((kept.x >= temple.x && kept.x <= x1) || (kept.y >= temple.y && kept.y <= y1))
    && nearRect(kept, temple) <= range - 1
  ) {
    return { ...kept, enemy: true, temple: true, exact: true };
  }

  let best: Target | null = null;
  let bestFar = Infinity;
  // The point with the shortest way through the sky from own ground (`reach`), one beside own
  // ground before all; a point with sky beyond it (`dx`, `dy`: away from the Temple) before one
  // wedged in a notch of the shore, which no bridge end can come onto straight.
  const consider = (x: number, y: number, dx: number, dy: number) => {
    if (!world.inside(x, y) || !reachable(x, y) || memory?.badSieges.has(world.at(x, y))) {
      return;
    }

    const beside = besideOwn(x, y);
    const way = reach?.[world.at(x, y)] ?? -1;

    if (!beside && way < 0) {
      return;
    }

    if (!roomFor(x, y)) {
      return;
    }

    const notch = !(world.inside(x + dx, y + dy) && reachable(x + dx, y + dy));
    // The arm already built counts: a point near the last one keeps the arm and its Generators,
    // where one across the island would start both over.
    const drift = kept ? SIEGE_DRIFT * Math.max(Math.abs(x - kept.x), Math.abs(y - kept.y)) : 0;
    const far = (beside ? 0 : way) + drift + (notch ? W + H : 0);

    if (far < bestFar) {
      best = { x, y, enemy: true, temple: true, exact: true };
      bestFar = far;
    }
  };

  if (cannons.length) {
    for (let x = temple.x; x <= x1; x++) {
      for (let d = 1; d <= range - 1; d++) {
        consider(x, temple.y - d, 0, -1);
        consider(x, y1 + d, 0, 1);
      }
    }

    for (let y = temple.y; y <= y1; y++) {
      for (let d = 1; d <= range - 1; d++) {
        consider(temple.x - d, y, -1, 0);
        consider(x1 + d, y, 1, 0);
      }
    }
  } else {
    const mid = centre(temple);

    for (let y = temple.y - (range - 1); y <= y1 + range - 1; y++) {
      for (let x = temple.x - (range - 1); x <= x1 + range - 1; x++) {
        if (farRect({ x, y }, temple) <= (range - 1) * (range - 1)) {
          consider(x, y, Math.sign(x - mid.x), Math.sign(y - mid.y));
        }
      }
    }
  }

  if (memory) {
    memory.siege = best ? { x: (best as Target).x, y: (best as Target).y } : null;
  }

  return best;
}

/**
 * Where the bridge may grow, best first. Free geysers by their worth, the stock over the bridge
 * it takes (by the sky, around islands and the enemy's fire) and the walk from the Temple, as
 * many as the level weighs; and the nearest enemy's High Priest, where he was last headed for
 * while he stays near it, or his Temple while he is carried. Attacking, the enemy comes first,
 * and the geysers follow only for the levels that grow more than one bridge a move. Before them
 * all come the own Priest and a transport with a captive once the bridge behind them is gone.
 */
export function bridgeTargets(
  world: WorldView,
  move: Move,
  memory: AiMemory | undefined,
  attack: boolean,
  prefer: number | undefined,
  reach: Int32Array | null,
  reached: Uint8Array | null,
): Target[] {
  const me = move.me;
  // The side a mission names as this one's enemy comes first while it stands.
  const chosen =
    prefer !== undefined
    && world.players.get(prefer)?.alive
    && world.hostile(prefer, me)
    && world.templeOf(prefer)
      ? prefer
      : undefined;
  const home = homeOf(world, me);

  if (!home) {
    return [];
  }

  const from = centre(home);
  const byDistance = (a: Target, b: Target) =>
    distance(a.x, a.y, from.x, from.y) - distance(b.x, b.y, from.x, from.y);
  const geysers: { target: Target; worth: number }[] = [];
  const enemies: Target[] = [];

  if (!attack || move.params.bridgeHeads > 1) {
    for (const entity of world.entities.values()) {
      if (
        entity.kind !== 'geyser'
        || entity.stock <= 0
        || world.owner[world.at(entity.x, entity.y)]
        // Come to already, on an island that is nobody's.
        || (reached && besideReached(world, entity, reached))
      ) {
        continue;
      }

      const bridge = reach ? bridgeTo(world, reach, entity) : 0;

      if (bridge < 0) {
        continue; // no way there through the sky
      }

      geysers.push({
        target: { x: entity.x, y: entity.y, enemy: false },
        worth:
          entity.stock
          / (bridge + 1 + distance(entity.x, entity.y, from.x, from.y) / WALK_PER_BRIDGE),
      });
    }
  }

  geysers.sort((a, b) => b.worth - a.worth || a.target.y - b.target.y || a.target.x - b.target.x);

  for (const [id, other] of world.players) {
    const foe = world.hostile(id, me) && other.alive && (chosen === undefined || chosen === id);
    const enemy = foe ? world.templeOf(id) : undefined;
    const priest = foe ? world.priestOf(id) : undefined;

    // His Temple: it stands still, heals his Priest past half and is where the Priest keeps to, so
    // the bridge goes for the shore nearest it and the guns reach both. A side whose Temple fell
    // still has its Priest to be taken.
    if (enemy) {
      enemies.push(
        siegePoint(world, me, home, enemy, reached, reach, memory) ?? {
          ...centre(enemy),
          enemy: true,
          temple: true,
        },
      );
    } else if (priest && priest.state !== 'carried' && !heldByUs(world, me, priest)) {
      enemies.push({ x: priest.x, y: priest.y, enemy: true });
    }
  }

  // With no Temple to go for, whoever holds the own Priest comes first: nobody else raises an Altar
  // or a Temple, and he is free once his captor or the Altar he is on is gone.
  const holder = enemies.some((t) => t.temple)
    ? undefined
    : (captorOf(world, me) ?? (enemies.length ? undefined : pinnedBy(world, move)));
  const nearest: Target[] = holder
    ? [{ x: holder.x, y: holder.y, enemy: true }]
    : enemies.sort(byDistance).slice(0, 1);

  // A Priest who paces about his island would have the bridge turn after him every move: it is
  // headed for where he was, until he strays.
  if (memory && nearest[0] && !nearest[0].temple) {
    const mark = memory.mark;
    const near =
      mark
      && Math.max(Math.abs(mark.x - nearest[0].x), Math.abs(mark.y - nearest[0].y)) <= MARK_DRIFT;
    memory.mark = near ? mark : { x: nearest[0].x, y: nearest[0].y };
    nearest[0] = { ...memory.mark, enemy: true };
  }

  const wanted = geysers.slice(0, move.params.planningGeysers).map((g) => g.target);
  const list = attack ? [...nearest, ...wanted] : [...wanted, ...nearest];
  // The own Priest with no way home: a captive waits on the Altar for him, and he raises nothing.
  // Nor is a captive anything won while the transport on foot that has him cannot come home.
  const priest = world.priestOf(me);
  const away: { x: number; y: number }[] =
    priest?.state === 'normal' || priest?.state === 'down' ? [priest] : [];

  for (const t of world.entities.values()) {
    if (
      t.kind === 'transport'
      && t.owner === me
      && !flies(world.def(t.type))
      && holdsCaptive(world, t)
    ) {
      away.push(t);
    }
  }

  // Over the sky he hangs also with a bridge right beside him.
  const lost = away.filter(
    (at) =>
      reached
      && (world.terrain[world.at(at.x, at.y)] === Terrain.Sky || !within(world, reached, at)),
  );
  return [...lost.map(({ x, y }) => ({ x, y, enemy: false, cutOff: true })), ...list];
}

/** The enemy gun nearest the own Priest of those that keep him down: with nothing left of the enemy
 * to go for, his captive still waits on the Altar for a Priest who never gets up under it. */
function pinnedBy(world: WorldView, move: Move): { x: number; y: number } | undefined {
  const priest = world.priestOf(move.me);

  if (priest?.state !== 'down') {
    return undefined;
  }

  const far = (b: View<Building>) => distance(b.x, b.y, priest.x, priest.y);
  const [gun] = move.guns
    .filter((b) => covers(world, b, priest))
    .sort((a, b) => far(a) - far(b) || a.id - b.id);
  return gun && centre(gun);
}

/** Whether a Priest is chained on an own or an ally's Altar: he is taken already, and bridges and
 * guns sent after him would only crowd the own island. */
function heldByUs(world: WorldView, me: number, priest: View<Priest>): boolean {
  const holder = priest.chainedAt === null ? undefined : world.entities.get(priest.chainedAt);
  return holder?.kind === 'building' && !world.hostile(holder.owner, me);
}

/** The bridge it takes to come within GEYSER_REACH of a geyser, from the field of bridge costs
 * out from own ground; -1 when the sky does not lead there. */
function bridgeTo(world: WorldView, reach: Int32Array, g: { x: number; y: number }): number {
  let least = -1;

  for (let y = g.y - GEYSER_REACH; y <= g.y + GEYSER_REACH; y++) {
    for (let x = g.x - GEYSER_REACH; x <= g.x + GEYSER_REACH; x++) {
      const cost = world.inside(x, y) ? reach[world.at(x, y)]! : -1;

      if (cost >= 0 && (least < 0 || cost < least)) {
        least = cost;
      }
    }
  }

  return least;
}
