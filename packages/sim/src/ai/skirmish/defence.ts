/**
 * The defence of the computer: how hard the enemy presses, and the guns and blasts that answer him or
 * free its own Priest.
 */
import { flies, type UnitDef } from '../../defs.js';
import { inCircle, boxOf } from '../../rules/reach.js';
import {
  TPS,
  W,
  Terrain,
  DIRS,
  isBridge,
  PIECE_HARDEN,
  type Building,
  type Transport,
} from '../../state.js';
import type { WorldView } from '../../view.js';
import { ALARM_DISTANCE, type Pressure } from '../goals.js';
import { hoarding } from '../economy.js';
import { LOSS_MOVES, type AiMemory } from '../memory.js';
import { scratch, nearRect } from './ground.js';
import {
  byId,
  UNIT_RADIUS,
  distance,
  type Move,
  type View,
  type Bounds,
  type Mark,
  type Target,
} from './move.js';
import { SLOT_HEADS, slotPieceFrom, drop, slotPiece, type SiteOk } from './pieces.js';
import { place, covers, bestUnit, seatInReach } from './placing.js';
import { centre, groundDps, knownShooters } from './sides.js';
import { headsNear } from './sky.js';

/** Whether any cell of a building's footprint lies under the enemy's fire. */
function underFire(move: Move, b: View<Building>, world: WorldView): boolean {
  for (let y = b.y; y < b.y + b.fy; y++) {
    for (let x = b.x; x < b.x + b.fx; x++) {
      if (move.threat[world.at(x, y)]! > 0) {
        return true;
      }
    }
  }

  return false;
}

/**
 * How the enemy presses this move: fire on own buildings or the Priest, buildings lost since the
 * last moves (the memory tells them from salvaged ones), and enemy ground coming within the
 * alarm of own ground, found by stepping out from own ground over anything.
 */
/** The pressure, with where to meet it: the own cell to defend and the enemy to face. */
export type Press = Pressure & {
  point: { x: number; y: number } | null;
  source: { x: number; y: number } | null;
};

export function sense(
  world: WorldView,
  move: Move,
  memory: AiMemory | undefined,
  bounds: Bounds | null,
): Press {
  const mine = world.buildingsOf(move.me);
  const priest = world.priestOf(move.me);
  const shot =
    mine.find((b) => underFire(move, b, world))
    ?? (priest && move.threat[world.at(priest.x, priest.y)]! > 0 ? priest : undefined);
  let losses = 0;

  if (memory) {
    const now = new Map(mine.map((b) => [b.id, { x: b.x, y: b.y }]));

    for (const [id, at] of memory.buildings) {
      if (!now.has(id)) {
        memory.losses.push({ ...at, tick: world.tick });
      }
    }

    memory.buildings = now;
    const horizon = LOSS_MOVES * move.params.moveSeconds * TPS;
    memory.losses = memory.losses.filter((loss) => world.tick - loss.tick <= horizon);
    losses = memory.losses.length;
  }

  const approach = bounds ? nearestEnemyBridge(world, move.me, bounds) : null;
  // What to face: the gun firing on us, else the bridge coming, else the gun nearest the latest
  // loss; and where to stand against it.
  const loss = memory?.losses.at(-1);
  let source: { x: number; y: number } | null = null;

  if (shot) {
    source = nearestGun(move, shot);
  } else if (approach) {
    source = approach.enemy;
  } else if (loss) {
    source = nearestGun(move, loss);
  }

  const point = shot ?? approach?.own ?? loss ?? null;

  return {
    fired: shot !== undefined,
    losses,
    approach: approach?.distance ?? null,
    point: point ? { x: point.x, y: point.y } : null,
    source,
  };
}

function nearestGun(move: Move, to: { x: number; y: number }): { x: number; y: number } | null {
  let best: View<Building> | null = null;
  let least = Infinity;

  for (const gun of move.guns) {
    const d = Math.max(Math.abs(gun.x - to.x), Math.abs(gun.y - to.y));

    if (d < least) {
      best = gun;
      least = d;
    }
  }

  return best ? centre(best) : null;
}

/** The nearest hostile bridge within the alarm of own island ground, stepping out from every own
 * island cell over sky and ground alike, with the own cell the way started from. A bridge is
 * what comes at an island; ground that merely lies near, or the AI's own bridge reaching the
 * enemy's shore, is no alarm. */
function nearestEnemyBridge(
  world: WorldView,
  me: number,
  bounds: Bounds,
): { enemy: { x: number; y: number }; own: { x: number; y: number }; distance: number } | null {
  const steps = scratch.field.fill(-1);
  const from = scratch.queue;
  const queue = scratch.order;
  let tail = 0;

  for (let y = bounds.y0; y <= bounds.y1; y++) {
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      if (world.owner[y * W + x] === me && world.terrain[y * W + x] === Terrain.Island) {
        steps[y * W + x] = 0;
        from[y * W + x] = y * W + x;
        queue[tail++] = y * W + x;
      }
    }
  }

  for (let head = 0; head < tail; head++) {
    const i = queue[head]!;
    const x = i % W;
    const y = (i / W) | 0;

    if (steps[i]! >= ALARM_DISTANCE) {
      break;
    }

    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;

      if (!world.inside(nx, ny) || steps[ny * W + nx] !== -1) {
        continue;
      }

      const j = ny * W + nx;
      steps[j] = steps[i]! + 1;
      from[j] = from[i]!;

      if (world.owner[j] && world.hostile(world.owner[j]!, me) && isBridge(world.terrain[j]!)) {
        return {
          enemy: { x: nx, y: ny },
          own: { x: from[i]! % W, y: (from[i]! / W) | 0 },
          distance: steps[j]!,
        };
      }

      queue[tail++] = j;
    }
  }

  return null;
}

/** Guns by the ground the enemy presses on, facing what presses: as many as the level lays. */
/** Cells from the blast of a salvaged unit within which bridge cracks or crumbles. */
const BLAST_REACH = 2;
/** Moves a breach unit is waited for before the plan is given up (invented). */
const BREACH_MOVES = 10;

/**
 * "You can break through enemy bridge by building an inexpensive unit right next to it, and then
 * Salvaging your unit": with an enemy bridge within the alarm of own ground, the cheapest unit
 * that makes an islet goes up within the blast's reach of the bridge, and is salvaged once it
 * stands. Normal bridge cracks at the first blast and crumbles at the next.
 */
export function breach(
  world: WorldView,
  move: Move,
  memory: AiMemory,
  pressure: Press,
  bounds: Bounds | null,
  reached: Uint8Array | null,
): void {
  const me = move.me;

  if (pressure.approach === null || !pressure.source || !pressure.point) {
    memory.breach = null;
    return;
  }

  const bridge = pressure.source;
  const blastReaches = (b: View<Building>) =>
    Math.max(Math.abs(b.x + (b.fx >> 1) - bridge.x), Math.abs(b.y + (b.fy >> 1) - bridge.y))
    <= BLAST_REACH;
  // Whatever own building already stands within the blast's reach, the cheapest, is the charge:
  // a gun the defence laid there serves as well as a unit raised for it.
  const standing = world
    .buildingsOf(me)
    .filter((b) => b.rising === 0 && blastReaches(b) && world.def(b.type).createsIsland)
    .sort((a, b) => world.def(a.type).cost - world.def(b.type).cost || a.id - b.id);

  if (standing[0]) {
    move.commands.push({ t: 'salvage', player: me, target: standing[0].id });
    memory.breach = null;
    return;
  }

  if (memory.breach) {
    const { cell, since } = memory.breach;
    const unit = world.buildingsOf(me).find((b) => world.at(b.x, b.y) === cell);

    if (unit || world.tick - since <= BREACH_MOVES * move.params.moveSeconds * TPS) {
      return; // still rising, or on its way
    }

    memory.breach = null;
  }

  const cheapest = [...world.players.get(me)!.tech]
    .map((id) => world.defs.get(id))
    .filter(
      (def): def is Readonly<UnitDef> =>
        def !== undefined && def.createsIsland && def.level > 0 && def.group !== 'aviary',
    )
    .sort((a, b) => a.cost - b.cost || byId(a, b));
  // Within reach of the blast: the unit's centre no farther than the blast reaches from the bridge.
  const near = (x: number, y: number, def: Readonly<UnitDef>) =>
    Math.max(Math.abs(x + (def.footX >> 1) - bridge.x), Math.abs(y + (def.footY >> 1) - bridge.y))
    <= BLAST_REACH
      ? undefined
      : false;

  for (const def of cheapest) {
    const before = move.commands.length;

    if (
      place(world, move, def, pressure.point, undefined, UNIT_RADIUS, (x, y) => near(x, y, def))
        .placed
    ) {
      const laid = move.commands[before];

      if (laid?.t === 'build') {
        memory.breach = { cell: world.at(laid.x, laid.y), since: world.tick };
      }

      return;
    }
  }

  // No site within the blast's reach: a piece whose end leaves room for the unit there.
  const def = cheapest[0];

  if (!def || !bounds || !reached || def.cost > move.budget) {
    return;
  }

  const within: SiteOk = (unit, ax, ay) => near(ax, ay, unit) === undefined;
  const hand = world.players.get(me)!.hand;

  for (const head of headsNear(world, me, bounds, reached, [bridge]).slice(0, SLOT_HEADS)) {
    for (let index = 0; index < hand.length; index++) {
      if (hand[index]!.age < PIECE_HARDEN || move.usedHands.has(index)) {
        continue;
      }

      const piece = slotPieceFrom(world, move, head, index, [def], within);

      if (piece) {
        drop(world, move, piece);
        return;
      }
    }
  }
}

/**
 * The own Priest lies under enemy guns and never gets up while they fire: no captive of the side
 * is sacrificed meanwhile, and any transport carries him off. So guns go where they reach the
 * nearest of the guns on him, from by him or from the own ground nearest it; where no end of the
 * bridge has room for one, a piece that makes room. Returns the price of a gun to be saved.
 */
export function freePriest(
  world: WorldView,
  move: Move,
  memory: AiMemory | undefined,
  bounds: Bounds | null,
  reached: Uint8Array | null,
): number {
  const priest = world.priestOf(move.me);

  if (!priest || priest.state !== 'down' || !bounds || !reached) {
    return 0;
  }

  const on = move.guns
    .filter((b) => covers(world, b, priest))
    .sort(
      (a, b) =>
        distance(a.x, a.y, priest.x, priest.y) - distance(b.x, b.y, priest.x, priest.y)
        || a.id - b.id,
    )[0];

  return on ? strike(world, move, memory, bounds, reached, on, priest) : 0;
}

/** The way of the transport on foot with the fewest steps to a downed Priest, empty if none has. */
export function roadTo(
  world: WorldView,
  me: number,
  transports: readonly View<Transport>[],
  captive: { x: number; y: number },
): [number, number][] {
  let road: [number, number][] = [];

  for (const t of transports) {
    const way = flies(world.def(t.type))
      ? null
      : world.findPath(me, t.x, t.y, ([x, y]) => distance(x, y, captive.x, captive.y) <= 1);

    if (way && (!road.length || way.length < road.length)) {
      road = way;
    }
  }

  return road;
}

/**
 * His Priest lies among guns that would bring down whatever comes for him: the one of them nearest
 * to the own ground is brought down first, then the next. Returns the price of a gun to be saved.
 */
export function clearWay(
  world: WorldView,
  move: Move,
  memory: AiMemory | undefined,
  bounds: Bounds | null,
  reached: Uint8Array | null,
  captive: { x: number; y: number },
  road: readonly (readonly [number, number])[],
): number {
  if (!bounds || !reached) {
    return 0;
  }

  const aboutHim = move.guns.filter((b) => {
    const def = world.def(b.type);
    return (
      covers(world, b, captive)
      || (def.airRange > 0 && inCircle(def, b.x, b.y, def.airRange, boxOf(captive, 0)))
    );
  });
  // Nobody guards him, yet a single gun by the bridges to him kills whoever is sent.
  const about = aboutHim.length
    ? aboutHim
    : move.guns.filter((b) => road.some(([x, y]) => covers(world, b, { x, y })));
  const marks = about.map((b) => ({ x: b.x, y: b.y, fx: b.fx, fy: b.fy }));
  const head = marks.length ? headsNear(world, move.me, bounds, reached, marks)[0] : undefined;
  const on = head && about.sort((a, b) => nearRect(head, a) - nearRect(head, b) || a.id - b.id)[0];
  const before = move.actions;
  const fare = on ? strike(world, move, memory, bounds, reached, on) : 0;

  // No room by the bridge heads: a hoard buys a gun from wherever it hits one that nothing hits yet.
  if (move.actions === before && hoarding(move.budget, knownShooters(world, move.me))) {
    const own = world.buildingsOf(move.me).filter((b) => groundDps(world.def(b.type)) > 0);
    const spared = marks.filter((mark) => !own.some((b) => covers(world, b, mark)));

    if (spared.length && seatInReach(world, move, spared)) {
      return 0;
    }
  }

  return fare;
}

/** Lay guns where they reach an enemy gun, by a spot of the side's own first if one is given. */
function strike(
  world: WorldView,
  move: Move,
  memory: AiMemory | undefined,
  bounds: Bounds,
  reached: Uint8Array,
  on: View<Building>,
  spot?: { x: number; y: number },
): number {
  const mark: Mark = { x: on.x, y: on.y, fx: on.fx, fy: on.fy };
  const target: Target = { ...centre(on), enemy: true };
  let covering = world
    .buildingsOf(move.me)
    .filter((b) => groundDps(world.def(b.type)) > 0 && covers(world, b, mark)).length;

  const heads = headsNear(world, move.me, bounds, reached, [mark]);
  const before = move.actions;

  for (const head of [...(spot ? [spot] : []), ...heads]) {
    while (
      covering < GUARD
      && move.actions < move.params.actionsPerMove
      && bestUnit(world, move, head, target, [mark])
    ) {
      covering++;
    }
  }

  if (covering > 0 || move.actions > before) {
    return 0;
  }

  const guns = knownShooters(world, move.me).filter((def) => groundDps(def) > 0);
  const far = guns.filter((def) => def.range >= world.def(on.type).range);
  const fare = Math.min(...(far.length ? far : guns).map((def) => def.cost));
  const piece = slotPiece(world, move, memory, heads, move.usedHands, [mark]);

  if (piece) {
    drop(world, move, piece);
  }

  return Number.isFinite(fare) ? fare : 0;
}

export function defendGround(
  world: WorldView,
  move: Move,
  pressure: Press,
  bounds: Bounds | null,
): void {
  if (!pressure.source || !pressure.point || !bounds) {
    return;
  }

  const target: Target = { ...pressure.source, enemy: true };
  const point = pressure.point;
  // Guns already reaching the pressed ground.
  let covering = world
    .buildingsOf(move.me)
    .filter((b) => groundDps(world.def(b.type)) > 0 && covers(world, b, point)).length;

  while (
    covering < GUARD
    && move.actions < move.params.actionsPerMove
    && bestUnit(world, move, point, target)
  ) {
    covering++;
  }
}

/** Guns that cover a pressed place before the defence rests (invented). */
const GUARD = 3;
