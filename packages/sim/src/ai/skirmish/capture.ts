/**
 * The capture of an enemy Priest: who fetches him, how that is paid for, and how he is kept until the
 * Sacrifice is over.
 */
import { ALTAR } from '../../unit-types.js';
import { flies, upgradeCost, type UnitDef } from '../../defs.js';
import { energyIcons } from '../../rules/energy.js';
import { canMake } from '../../rules/workshops.js';
import { captiveOf, atAltar } from '../../rules/ritual.js';
import { holdsCaptive } from '../../rules/capture.js';
import {
  CRYSTAL_VALUE,
  centreOf,
  W,
  H,
  Terrain,
  WORKSHOP_SLOTS,
  MAX_UPGRADES,
  type Transport,
} from '../../state.js';
import type { WorldView } from '../../view.js';
import { airWays, airLeg, airTrip, type AirWays } from '../airways.js';
import type { ThreatMap } from '../threat.js';
import { airGrid, waysTo, type Ways } from './ground.js';
import { byId, type View, type Move } from './move.js';
import { covers, bestUnit, order, feed } from './placing.js';
import { enemyPriest, homeOf, centre, groundDps, outOfFight, onFeet } from './sides.js';
import { transportKinds } from './transports.js';

/** Seconds a crystal in its hands counts for against a transport that could go for a captive. */
const LOAD_SECONDS = 5;

/** The crystals a transport has to put down before it takes a captive, 0 with empty hands; null
 * for one that cannot: with a Priest or a Spell, or in the air with its load. */
export function crystalsIn(world: WorldView, t: View<Transport>): number | null {
  if (t.carrying === null) {
    return 0;
  }

  const load = world.entities.get(t.carrying);
  return load?.kind === 'crystal' && !flies(world.def(t.type)) ? load.value / CRYSTAL_VALUE : null;
}

/** Send the transports soonest with a downed enemy Priest for him, on foot where the ground leads
 * to him, through the air anywhere, unless enough are already on their way. */
export function capture(world: WorldView, move: Move, transports: View<Transport>[]): void {
  const altar = world.buildingsOf(move.me).find((b) => b.type === ALTAR && b.rising === 0);

  // A captive held by a transport that stands goes on to the Altar, unless there is one on it.
  for (const t of altar && !captiveOf(world, altar.id) ? transports : []) {
    if (!holdsCaptive(world, t)) {
      continue;
    }

    if (flies(world.def(t.type))) {
      const [x, y] = centreOf(altar!);
      fly(move, t, airWays(airGrid(world, move), { x, y }), t.carrying!);
    } else if (t.goal === 'idle') {
      move.commands.push({
        t: 'capturePriest',
        player: move.me,
        transport: t.id,
        target: t.carrying!,
      });
    }
  }

  // With no Altar to take him to, he is kept at an ally's or at home.
  for (const t of altar ? [] : transports) {
    if (t.goal === 'idle' && t.path.length === 0 && holdsCaptive(world, t)) {
      keepCaptive(world, move, t);
    }
  }

  const captive = enemyPriest(world, move.me, 'down');

  if (!captive) {
    return;
  }

  // He is up again within seconds: the transports that are soonest with him go, idle or not, on
  // foot where ground leads to within a step of him, through the air anywhere; and more than one,
  // in case the first is shot down on the way. An Altar can wait: he heals, but is held.
  const ways = waysTo(world, move, captive);
  const runners = transports
    .map((t) => ({ t, load: crystalsIn(world, t) }))
    .filter((r): r is { t: View<Transport>; load: number } => r.load !== null)
    .map(({ t, load }) => ({
      t,
      load,
      time: catchSeconds(world, t, captive, ways) + load * LOAD_SECONDS,
    }))
    .filter((r) => r.time < Infinity)
    .sort((a, b) => a.time - b.time || a.t.id - b.t.id)
    .slice(0, CATCHERS);

  for (const { t, load } of runners) {
    if (flies(world.def(t.type))) {
      fly(move, t, ways.air, captive.id);
      continue;
    }

    if (t.goal === 'capture' && t.target === captive.id) {
      continue;
    }

    // Its crystals it puts down: he is worth more, and another fetches them.
    for (let i = 0; i < load; i++) {
      move.commands.push({ t: 'dropCargo', player: move.me, transport: t.id });
    }

    move.commands.push({
      t: 'capturePriest',
      player: move.me,
      transport: t.id,
      target: captive.id,
    });
  }
}

/** Send a flyer on along the best way to a Priest, or with one to the Altar: straight there from
 * the last bend, and to the next bend before it. */
function fly(move: Move, t: View<Transport>, ways: AirWays, priest: number): void {
  const { x, y } = airLeg(ways, t);
  const there = ways.next[y * W + x] === y * W + x;
  const end = t.path.at(-1);
  const bound = t.goal === ALTAR || (t.goal === 'capture' && t.target === priest);

  if (there && !bound) {
    move.commands.push({
      t: 'capturePriest',
      player: move.me,
      transport: t.id,
      target: priest,
    });
  } else if (!there && (end?.[0] !== x || end[1] !== y)) {
    move.commands.push({ t: 'moveTransport', player: move.me, transport: t.id, x, y });
  }
}

/**
 * A carrier with a captive and no own Altar: he is taken to an ally's Altar that is free, else home,
 * where it stands beside the Temple with him (FUN_0040e000, FUN_004097c0). So do the ranks that
 * sacrifice no player.
 */
function keepCaptive(world: WorldView, move: Move, t: View<Transport>): void {
  const send = (x: number, y: number) =>
    move.commands.push({ t: 'moveTransport', player: move.me, transport: t.id, x, y });
  const flying = flies(world.def(t.type));
  const way = (goal: (cell: [number, number]) => boolean) =>
    world.findPath(move.me, t.x, t.y, goal);

  for (const b of world.entities.values()) {
    if (
      b.kind === 'building'
      && b.type === ALTAR
      && b.rising === 0
      && !world.hostile(b.owner, move.me)
      && !captiveOf(world, b.id)
    ) {
      const [cx, cy] = centreOf(b);

      if (flying || way(([x, y]) => x === cx && y === cy)) {
        send(cx, cy);
        return;
      }
    }
  }

  const home = homeOf(world, move.me);

  if (!home) {
    return;
  }

  const near = (x: number, y: number): [number, number] => [
    Math.max(home.x - 1, Math.min(x, home.x + home.fx)),
    Math.max(home.y - 1, Math.min(y, home.y + home.fy)),
  ];
  const atHome = ([x, y]: [number, number]): boolean => {
    const [nx, ny] = near(x, y);
    return x === nx && y === ny;
  };

  if (!atHome([t.x, t.y])) {
    const end = flying ? near(t.x, t.y) : way(atHome)?.at(-1);

    if (end) {
      send(...end);
    }
  }
}

/** Transports sent for a downed Priest at once (invented). */
const CATCHERS = 2;

/**
 * Guns about the Altar while a captive is carried home or chained on it: destroying the carrier
 * or the Altar sets him free whole, so the level's guard stands within reach of the Altar.
 */
export function guardAltar(world: WorldView, move: Move): void {
  const altar = world.buildingsOf(move.me).find((b) => b.type === ALTAR && b.rising === 0);
  const captive = enemyPriest(world, move.me, 'chained') ?? enemyPriest(world, move.me, 'carried');

  if (!altar || !captive || move.params.altarGuards === 0) {
    return;
  }

  const at = centre(altar);
  const guards = world
    .buildingsOf(move.me)
    .filter((b) => groundDps(world.def(b.type)) > 0 && covers(world, b, at)).length;

  for (let have = guards; have < move.params.altarGuards; have++) {
    if (
      move.actions >= move.params.actionsPerMove
      || !bestUnit(world, move, at, { ...at, enemy: false })
    ) {
      return;
    }
  }
}

/** Seconds a transport may be away from a downed Priest before one is bought nearer (invented). */
export const CATCH_SECONDS = 15;
/** Bits of a cell's coordinates that name its block of four by four cells. */
const BLOCK_BITS = 2;
/** Seconds it counts for when the transport would have no way back it lives through (invented). */
export const NO_WAY_BACK = 600;
/** Sites short of Energy for such a transport by which a Generator is tried (invented). */
const DARK_SITES = 5;
/** Storm Power a second a side is taken to earn, for what waiting for a dearer transport costs. */
const EARNED = 30;

/** Seconds a transport needs to be a step from the captive; Infinity when it has no way to him, or
 * none it would live through. */
export function catchSeconds(
  world: WorldView,
  from: { type: string; x: number; y: number; hp?: number },
  captive: { x: number; y: number },
  { steps, fire, air, airHome }: Ways,
): number {
  const def = world.def(from.type);

  if (flies(def)) {
    const there = airTrip(air, from, def.speed);
    const back = airHome ? airTrip(airHome, captive, def.speed).harm : 0;
    return there.time + (there.harm + back < (from.hp ?? def.hp) ? 0 : NO_WAY_BACK);
  }

  const way = steps[world.at(from.x, from.y)]!;
  const dies = fire[world.at(from.x, from.y)]! / def.speed >= (from.hp ?? def.hp);
  return way < 0 || dies ? Infinity : way / def.speed;
}

/**
 * A transport to fetch the captive with, laid on the own ground it is soonest there from and home
 * again, the wait for its price counted: there well before the soonest the side has.
 * Returns the price to be saved for it, 0 once it is laid or when none can be.
 */
export function buyCatcher(
  world: WorldView,
  move: Move,
  captive: { x: number; y: number },
  ways: Ways,
  soonest: number,
): number {
  const home = homeOf(world, move.me) ?? world.priestOf(move.me);
  const kinds = transportKinds(world, move.me);
  const sites: { def: Readonly<UnitDef>; x: number; y: number; time: number }[] = [];

  for (let i = 0; i < W * H; i++) {
    if (
      world.terrain[i] !== Terrain.Island
      || world.owner[i] !== move.me
      || world.occupant[i]
      || move.planned.has(i)
      || move.threat[i]! > 0
    ) {
      continue;
    }

    const x = i % W;
    const y = (i / W) | 0;

    for (const def of kinds) {
      const there = catchSeconds(world, { type: def.id, x, y }, captive, ways);

      if (there < NO_WAY_BACK && there + CATCH_SECONDS < soonest) {
        const back = home
          ? catchSeconds(world, { type: def.id, x: home.x - 1, y: home.y }, captive, ways)
          : 0;
        const wait = Math.max(0, def.cost - move.budget) / EARNED;
        sites.push({ def, x, y, time: wait + there + Math.min(back, NO_WAY_BACK) });
      }
    }
  }

  sites.sort((a, b) => a.time - b.time || a.y - b.y || a.x - b.x || a.def.cost - b.def.cost);

  // The Energy is the dear question: a block of cells where one had too little is not asked again.
  const cold = new Set<string>();
  /** The best ground where only the Energy is wanting. */
  const dark: { def: Readonly<UnitDef>; x: number; y: number }[] = [];

  for (const { def, x, y } of sites) {
    const block = `${def.id}:${x >> BLOCK_BITS}:${y >> BLOCK_BITS}`;

    if (cold.has(block)) {
      continue;
    }

    const command = { t: 'build', player: move.me, type: def.id, x, y } as const;
    // Beside a bridge as well, where nothing else is laid: it does not stay there.
    const error = world.canBuild(command);

    if (error === null) {
      order(world, move, def, command);
      return 0;
    }

    if (
      (error === 'no storm power' || error === 'not ready')
      && energyIcons(world, move.me, def, x, y).every(({ lit }) => lit)
    ) {
      return def.cost;
    }

    if (error === 'no energy') {
      dark.push({ def, x, y });
    }

    cold.add(block);
  }

  // A Generator there first, then: the transport is laid once it stands.
  const lit = dark.slice(0, DARK_SITES).find((site) => feed(world, move, site.def, site));
  return lit?.def.cost ?? 0;
}

/** Whether the side knows a transport that flies. */
export function knowsWings(world: WorldView, me: number): boolean {
  return transportKinds(world, me).some(flies);
}

/** The transports of the side that would live to be by the captive from some own ground. */
export function carriersThatLive(
  world: WorldView,
  move: Move,
  captive: { x: number; y: number },
  ways: Ways,
): Readonly<UnitDef>[] {
  const ground: { x: number; y: number }[] = [];

  for (let i = 0; i < W * H; i++) {
    if (
      world.terrain[i] === Terrain.Island
      && world.owner[i] === move.me
      && !world.occupant[i]
      && move.threat[i] === 0
    ) {
      ground.push({ x: i % W, y: (i / W) | 0 });
    }
  }

  return transportKinds(world, move.me).filter((def) =>
    ground.some((at) => catchSeconds(world, { type: def.id, ...at }, captive, ways) < NO_WAY_BACK),
  );
}

/**
 * Have a Workshop make one of these transports, if none does: in a free slot, else in the one an
 * Upgrade gives. Returns the Workshop that gets the order, and the price of the transport to save
 * while it is on its way into the slot.
 */
export function makeCarrier(
  world: WorldView,
  move: Move,
  wanted: readonly Readonly<UnitDef>[],
): { shop: number | null; fare: number } {
  const kinds = [...wanted].sort((a, b) => a.cost - b.cost || byId(a, b));
  const shops = world
    .buildingsOf(move.me)
    .filter((b) => b.rising === 0 && world.def(b.type).cls === 'Production');

  if (kinds.some((def) => shops.some((b) => b.slots.includes(def.id)))) {
    return { shop: null, fare: 0 };
  }

  for (const def of kinds) {
    for (const b of shops.filter((shop) => canMake(world.def(shop.type), def))) {
      if (b.slots.length < WORKSHOP_SLOTS + b.upgrades) {
        move.commands.push({ t: 'produce', player: move.me, workshop: b.id, type: def.id });
        return { shop: b.id, fare: def.cost };
      }

      if (b.upgrading > 0) {
        return { shop: null, fare: def.cost };
      }

      const cost = upgradeCost(world.def(b.type));

      if (b.upgrades < MAX_UPGRADES) {
        if (move.budget < cost) {
          return { shop: null, fare: cost };
        }

        move.commands.push({ t: 'upgradeWorkshop', player: move.me, workshop: b.id });
        move.budget -= cost;
        return { shop: b.id, fare: def.cost };
      }
    }
  }

  return { shop: null, fare: 0 };
}

/**
 * Salvage one own building that takes no part in the fight, the dearest first, for the Storm
 * Power it gives back: a Generator with nothing of level above the Sun's within its circle, or a
 * gun with no enemy within twice its range; only one standing on the island clear of any bridge,
 * since salvaged off a bridge it would bring the bridge down. Never the Temple, an Altar or a
 * Workshop, which the capture and what follows still need.
 */
export function fundCapture(world: WorldView, move: Move): void {
  const spare = outOfFight(world, move)[0];

  if (spare) {
    move.commands.push({ t: 'salvage', player: move.me, target: spare.id });
  }
}

/** A free cell beside the altar a captive is chained on, if the AI's priest is not there yet. */
export function wardSpot(
  world: WorldView,
  me: number,
  threat: ThreatMap,
): { x: number; y: number } | null {
  const chained = enemyPriest(world, me, 'chained');
  const carried = enemyPriest(world, me, 'carried');
  const carrier =
    carried?.carriedBy === null || carried === undefined
      ? undefined
      : world.entities.get(carried.carriedBy);
  // The Altar he is chained on, or the own Altar a carrier of his is bound for: the Priest is
  // there before the captive, so no second of the ritual is lost to his walk.
  const bound =
    carrier?.kind === 'transport' && carrier.owner === me
      ? world.buildingsOf(me).find((b) => b.type === ALTAR && b.rising === 0)
      : undefined;
  const altar =
    chained && chained.chainedAt !== null ? world.entities.get(chained.chainedAt) : bound;
  const priest = world.priestOf(me);

  // Nor while the Altar is under fire: the ritual waits until the ground around it is held.
  if (
    !altar
    || altar.kind !== 'building'
    || altar.owner !== me
    || !priest
    || !onFeet(world, priest)
    || threat[world.at(altar.x, altar.y)]! > 0
  ) {
    return null;
  }

  // Once there he walks from rune to rune by himself.
  if (atAltar(priest.x, priest.y, altar)) {
    return null;
  }

  for (let y = altar.y - 1; y <= altar.y + altar.fy; y++) {
    for (let x = altar.x - 1; x <= altar.x + altar.fx; x++) {
      if (world.walkable(me, x, y) && !world.occupant[world.at(x, y)] && !world.priestAt(x, y)) {
        return { x, y };
      }
    }
  }

  return null;
}
