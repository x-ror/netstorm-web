/**
 * The transports and the Workshops of the original's computer: bought, sent to geysers and Priests, and
 * kept with units to make.
 */
import { ALTAR, OUTPOST, GOLEM } from '../../unit-types.js';
import { flies, upgradeCost } from '../../defs.js';
import { takesSlot, canMake, canProduce, canUpgrade } from '../../rules/workshops.js';
import { holdsCaptive } from '../../rules/capture.js';
import { captiveOf } from '../../rules/ritual.js';
import {
  centreOf,
  WORKSHOP_SLOTS,
  MAX_UPGRADES,
  type Transport,
  type Priest,
  type Geyser,
  type Building,
} from '../../state.js';
import type { Cell } from './memory.js';
import {
  inWindow,
  ready,
  draw,
  CARRIERS,
  homeOf,
  middle,
  square,
  owns,
  type Turn,
  type Known,
  type View,
} from './turn.js';

const UPGRADE_STORM = 800;

const LAY_TRIES = 20;

/* ---------------------------------------------------------------- transports */

/** Buy a transport while there are too few of them, or one that flies for a downed Priest
 * (FUN_00410890). A Golem only when it knows no other. */
export function buyTransport(turn: Turn): boolean {
  const { world } = turn;

  if (!turn.temple) {
    return false;
  }

  const all = turn.known.filter((def) => def.cls.includes('Transport') && inWindow(turn, def));
  const kinds = all.filter((def) => turn.storm >= def.cost && ready(turn, def));
  const flying = turn.transports.some((t) => flies(world.def(t.type)));
  // For the Priest it asks neither for the price nor for the clock, and goes into debt.
  const wings = all.find(flies);

  if (wings && !flying && mayCarry(turn) && layOnIsland(turn, wings)) {
    turn.say(`the enemy's Priest is down: a ${wings.name} to fetch him`);
    return true;
  }

  if (turn.enoughTransports) {
    return false;
  }

  // Those that fly are in its list twice, and a Golem only if it knows nothing else.
  const list = kinds
    .filter((def) => def.id !== GOLEM || !knowsOther(turn))
    .flatMap((def) => (flies(def) ? [def, def] : [def]));
  const def = list[draw(turn, list.length)];

  if (def && layOnIsland(turn, def)) {
    turn.say(`a ${def.name}: ${turn.transports.length} transports are too few`);
    return true;
  }

  return false;
}

/** Whether a Workshop of its makes another transport than the Golem. */
function knowsOther(turn: Turn): boolean {
  return turn.known.some(
    (def) => def.cls.includes('Transport') && def.id !== GOLEM && inWindow(turn, def),
  );
}

/** Whether another transport may go for the enemy's Priest now. */
function mayCarry(turn: Turn): boolean {
  return (
    turn.options.capture !== false
    && turn.hisPriest?.state === 'down'
    && turn.hisPriest.invisible === 0
    && turn.mind.carriers.size < CARRIERS
    && turn.world.tick >= turn.mind.carriersFrom
  );
}

/** Lay a unit at a random place of the home island, tried twenty times (FUN_0040d730). */
function layOnIsland(turn: Turn, def: Known): boolean {
  const home = homeOf(turn);

  for (let i = 0; home && i < LAY_TRIES; i++) {
    const x = home.x0 + draw(turn, home.x1 - home.x0 + 1);
    const y = home.y0 + draw(turn, home.y1 - home.y0 + 1);

    if (turn.world.canBuild({ player: turn.me, type: def.id, x, y }) === null) {
      turn.commands.push({ t: 'build', player: turn.me, type: def.id, x, y });
      return true;
    }
  }

  return false;
}

/** Give every transport without an order one: two at most fetch the enemy's Priest, one with him
 * goes to an Altar, the rest mine the geyser nearest the Temple (FUN_0040e000). */
export function sendTransports(turn: Turn): void {
  const { world, mind, me } = turn;

  if (!turn.temple) {
    return;
  }

  for (const t of turn.transports) {
    if (t.goal !== 'idle' || t.rising > 0 || t.path.length > 0) {
      continue;
    }

    if (holdsCaptive(world, t)) {
      mind.carried = true;
      deliver(turn, t);
      continue;
    }

    const flying = flies(world.def(t.type));
    const flyingCarrier = [...mind.carriers].some((id) => {
      const other = world.entities.get(id);
      return other?.kind === 'transport' && flies(world.def(other.type));
    });

    if (mayCarry(turn) && t.carrying === null && !(flying && flyingCarrier) && reaches(turn, t)) {
      mind.carriers.add(t.id);
      mind.sent.delete(t.id);
      turn.commands.push({
        t: 'capturePriest',
        player: me,
        transport: t.id,
        target: turn.hisPriest!.id,
      });
      turn.say(`transport ${t.id} goes for the enemy's Priest`);
      continue;
    }

    mind.carriers.delete(t.id);

    if (world.entities.get(t.carrying ?? -1)?.kind === 'crystal') {
      const { x, y } = beside(turn, t) ?? t;
      turn.commands.push({ t: 'moveTransport', player: me, transport: t.id, x, y });
      continue;
    }

    const geyser = turn.options.collect === false ? undefined : wellFor(turn, t);

    if (geyser) {
      mind.sent.set(t.id, geyser.id);
      turn.commands.push({ t: 'collect', player: me, transport: t.id, geyser: geyser.id });
    }
  }
}

/** Whether a transport has a way to the enemy's Priest. */
function reaches(turn: Turn, t: View<Transport>): boolean {
  const { x, y } = turn.hisPriest!;
  return turn.world.wayOf(t, (cell) => Math.abs(cell[0] - x) + Math.abs(cell[1] - y) <= 1) !== null;
}

/** The attached geyser nearest the Temple that the walker has a way to. */
export function wellFor(turn: Turn, t: View<Transport> | View<Priest>): View<Geyser> | undefined {
  const home = middle(turn.temple!);
  return [...turn.attached]
    .sort((a, b) => square(a, home) - square(b, home) || a.id - b.id)
    .find(
      (g) =>
        turn.world.wayOf(t, (cell) => Math.abs(cell[0] - g.x) + Math.abs(cell[1] - g.y) === 1)
        !== null,
    );
}

/** A carrier brings the captive to the own Altar, else to a free one of an ally, else home. */
function deliver(turn: Turn, t: View<Transport>): void {
  const { world, me } = turn;
  const altars = [...world.entities.values()].filter(
    (e): e is View<Building> =>
      e.kind === 'building'
      && e.type === ALTAR
      && e.rising === 0
      && !world.hostile(e.owner, me)
      && !captiveOf(world, e.id),
  );
  const own = altars.find((b) => b.owner === me);

  if (own) {
    turn.commands.push({ t: 'capturePriest', player: me, transport: t.id, target: t.carrying! });
    return;
  }

  for (const altar of altars) {
    const [x, y] = centreOf(altar);

    if (world.wayOf(t, (cell) => cell[0] === x && cell[1] === y)) {
      turn.commands.push({ t: 'moveTransport', player: me, transport: t.id, x, y });
      return;
    }
  }

  const way = beside(turn, t);

  if (way) {
    turn.commands.push({ t: 'moveTransport', player: me, transport: t.id, ...way });
  }
}

/** Where a walk home ends, beside the Temple; null if it is there or has no way. */
export function beside(turn: Turn, walker: View<Transport> | View<Priest>): Cell | null {
  const b = turn.temple;

  if (!b) {
    return null;
  }

  const near = (x: number, y: number) =>
    x >= b.x - 1 && x <= b.x + b.fx && y >= b.y - 1 && y <= b.y + b.fy;

  if (near(walker.x, walker.y)) {
    return null;
  }

  const end = turn.world.wayOf(walker, ([x, y]) => near(x, y))?.at(-1);
  return end ? { x: end[0], y: end[1] } : null;
}

/* ----------------------------------------------------------------- Workshops */

/** Fill a free Production Slot with the next unit it knows, or Upgrade a Workshop that was full
 * before it had all it could make, once there are transports enough and Storm Power. The Upgrade is
 * made even if another Workshop has meanwhile taken the unit in (FUN_0040b450). */
export function stockWorkshop(turn: Turn): boolean {
  const { world, me, mind } = turn;

  if (!turn.temple) {
    return false;
  }

  const shops = world
    .buildingsOf(me)
    .filter((b) => world.def(b.type).cls === 'Production' && b.type !== OUTPOST && b.rising === 0);

  for (const b of shops) {
    const lacks = turn.known.filter(
      (d) => takesSlot(d) && !owns(world, me, d.id) && canMake(world.def(b.type), d),
    );
    const next = lacks.find(
      (d) => canProduce(world, { player: me, workshop: b.id, type: d.id }) === null,
    );
    const free = WORKSHOP_SLOTS + b.upgrades - b.slots.length;

    if (lacks.length > Math.max(0, free) && b.upgrades < MAX_UPGRADES && free <= 1) {
      mind.toUpgrade.add(b.id);
    }

    if (next) {
      turn.commands.push({ t: 'produce', player: me, workshop: b.id, type: next.id });
      turn.say(`${next.name} into a slot of the ${world.def(b.type).name}`);
      return true;
    }
  }

  if (!turn.enoughTransports || turn.storm < UPGRADE_STORM) {
    return false;
  }

  const shop = shops.find(
    (b) =>
      mind.toUpgrade.has(b.id)
      && turn.storm >= upgradeCost(world.def(b.type))
      && canUpgrade(world, { player: me, workshop: b.id }) === null,
  );

  if (!shop) {
    return false;
  }

  mind.toUpgrade.delete(shop.id);
  turn.commands.push({ t: 'upgradeWorkshop', player: me, workshop: shop.id });
  turn.say(`Upgrades the ${world.def(shop.type).name}: it knew more than it had slots for`);
  return true;
}
