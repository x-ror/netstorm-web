/**
 * The transports of the computer at work: which geyser or crystal each goes to, the Priest among them,
 * and when another is bought.
 */
import { flies, type UnitDef } from '../../defs.js';
import { inBlast } from '../../rules/damage.js';
import { PRIEST_SPEED } from '../../rules/priest.js';
import {
  DIRS,
  type Transport,
  type Geyser,
  type Crystal,
  type Priest,
  type Building,
  Terrain,
} from '../../state.js';
import type { WayTo, WorldView } from '../../view.js';
import { geysersFor, nearRect } from './ground.js';
import { distance, byId, type Move, type View } from './move.js';
import { place } from './placing.js';
import { homeOf } from './sides.js';

/** Storm Power the AI keeps back when buying a transport (invented). */
export const TRANSPORT_SAVINGS = 600;

/** The four cells next to a thing one cell across. */
const sidesOf = ({ x, y }: { x: number; y: number }): [number, number][] =>
  DIRS.map(([dx, dy]) => [x + dx, y + dy]);

/** Send each idle transport to the reachable geyser the fewest transports work, nearest first. */
export function collect(
  world: WorldView,
  move: Move,
  transports: View<Transport>[],
  reachable: View<Geyser>[],
  avoidDanger: boolean,
): void {
  // A geyser under the enemy's guns costs transports: it is left alone while others remain,
  // unless the mission says to keep collecting from dangerous geysers.
  const calm = (g: View<Geyser>) => !avoidDanger || move.threat[world.at(g.x, g.y)] === 0;
  const walked = reachable.some(calm) ? reachable.filter(calm) : reachable;
  // An Aerial Transport needs no bridge: any geyser with stock will do for it.
  const flownAll = transports.some((t) => flies(world.def(t.type)))
    ? geysersFor(world, move.me)
    : [];
  const flown = flownAll.some(calm) ? flownAll.filter(calm) : flownAll;
  const crews = new Map([...walked, ...flown].map((g) => [g.id, 0]));

  for (const t of transports) {
    if (t.target !== null && crews.has(t.target) && (t.goal === 'collect' || t.goal === 'home')) {
      crews.set(t.target, crews.get(t.target)! + 1);
    }
  }

  // A crystal lying on the ground is Storm Power for the taking: the nearest idle transport that
  // can walk to it fetches it before it goes mining.
  // With nowhere to take it to, nobody picks one up.
  const loose = [...world.entities.values()].filter(
    (e): e is View<Crystal> =>
      e.kind === 'crystal' && e.carriedBy === null && world.depotsOf(move.me).length > 0,
  );

  // One on its way to a geyser, with guns now on the way that would kill it before it is there:
  // it turns for another geyser it can survive the way to, or does without. A fast or tough one
  // takes a little fire; the sum of the damage per second along its way, at its pace, is the
  // measure, against its hit points.
  const fire = (t: View<Transport>, path: readonly (readonly [number, number])[]): number =>
    path.reduce((sum, [x, y]) => sum + move.threat[world.at(x, y)]!, 0) / world.def(t.type).speed;

  for (const t of transports) {
    if (
      !avoidDanger
      || t.goal !== 'collect'
      || t.carrying !== null
      || flies(world.def(t.type))
      || fire(t, t.path) < t.hp
    ) {
      continue;
    }

    const wayTo = world.floodFrom(move.me, t.x, t.y);

    for (const g of walked) {
      if (g.id === t.target) {
        continue;
      }

      const way = wayTo(sidesOf(g));

      if (way && fire(t, way) < t.hp) {
        crews.set(t.target!, Math.max(0, (crews.get(t.target!) ?? 1) - 1));
        crews.set(g.id, (crews.get(g.id) ?? 0) + 1);
        move.commands.push({ t: 'collect', player: move.me, transport: t.id, geyser: g.id });
        break;
      }
    }
  }

  for (const t of transports) {
    if (t.goal !== 'idle' || t.path.length > 0 || t.carrying !== null) {
      continue;
    }

    // One search for them all: an idle crowd by many crystals and geysers would else search the
    // island once for each pair.
    const wayTo = world.floodFrom(move.me, t.x, t.y);
    const crystal = nearestCrystal(t, loose, wayTo, fire, avoidDanger);

    if (crystal) {
      loose.splice(loose.indexOf(crystal), 1);
      move.commands.push({
        t: 'pickupCrystal',
        player: move.me,
        transport: t.id,
        crystal: crystal.id,
      });
      continue;
    }

    // "Reachable from the Temple" is not "reachable by this transport": buildings can wall off a
    // part of the island. One on foot is offered only the geysers it has a way to.
    const geysers = flies(world.def(t.type))
      ? flown
      : walked.filter((g) => {
          const way = wayTo(sidesOf(g));
          return way !== null && (!avoidDanger || fire(t, way) < t.hp);
        });

    if (!geysers.length) {
      continue;
    }

    // Stable: geysers are already ordered nearest first, so a tie goes to the nearer one.
    const geyser = geysers.reduce((best, g) => (crews.get(g.id)! < crews.get(best.id)! ? g : best));
    crews.set(geyser.id, crews.get(geyser.id)! + 1);
    move.commands.push({ t: 'collect', player: move.me, transport: t.id, geyser: geyser.id });
  }
}

/** The fire on the way to a crystal is met again on the way back with it. */
const THERE_AND_BACK = 2;

/** The loose crystal with the shortest way to it, of those a transport would live to carry off: the
 * fire on its way there counts twice, for the way back. */
function nearestCrystal(
  t: View<Transport>,
  loose: readonly View<Crystal>[],
  wayTo: WayTo,
  fire: (t: View<Transport>, path: readonly (readonly [number, number])[]) => number,
  avoidDanger: boolean,
): View<Crystal> | undefined {
  let nearest: View<Crystal> | undefined;
  let steps = Infinity;

  for (const c of loose) {
    const way = wayTo([[c.x, c.y], ...sidesOf(c)]);

    if (way && way.length < steps && (!avoidDanger || THERE_AND_BACK * fire(t, way) < t.hp)) {
      nearest = c;
      steps = way.length;
    }
  }

  return nearest;
}

/** Cells from his Temple within which the Priest collects while there are transports, and to which
 * he comes back (invented). */
const PRIEST_ROAM = 40;

/**
 * The Priest with nothing to do away from his Temple walks back to it, by a way no enemy gun
 * reaches; one whose way guns have come up beside stops short of them. True when he is on his way.
 */
function comeHome(
  world: WorldView,
  move: Move,
  priest: View<Priest>,
  home: View<Building>,
  safe: (path: readonly (readonly [number, number])[]) => boolean,
): boolean {
  const beside = (x: number, y: number) =>
    x >= home.x - 1 && x <= home.x + home.fx && y >= home.y - 1 && y <= home.y + home.fy;
  const clear = safe(priest.path);

  if (distance(priest.x, priest.y, home.x, home.y) > PRIEST_ROAM) {
    const bound = priest.path.at(-1);

    if (clear && bound && beside(...bound)) {
      return true;
    }

    const way = world.findPath(move.me, priest.x, priest.y, ([x, y]) => beside(x, y));
    const end = way?.at(-1);

    if (way && end && safe(way)) {
      move.commands.push({ t: 'movePriest', player: move.me, x: end[0], y: end[1] });
      return true;
    }
  }

  if (!clear) {
    move.commands.push({ t: 'movePriest', player: move.me, x: priest.x, y: priest.y });
  }

  return false;
}

/**
 * Call the Priest back from afar to where the captive will be sacrificed, before he is brought: the
 * bridge may fall behind him, and then there is nobody to close the runes. Through fire too, where
 * he lives through it. True while he is on his way (invented).
 */
export function recallPriest(
  world: WorldView,
  move: Move,
  priest: View<Priest>,
  to: View<Building>,
): boolean {
  if (distance(priest.x, priest.y, to.x, to.y) <= PRIEST_ROAM) {
    return false;
  }

  const beside = ([x, y]: readonly [number, number]) => nearRect({ x, y }, to) <= 1;
  const bound = priest.path.at(-1);

  if (bound && beside(bound)) {
    return true;
  }

  const way = world.findPath(move.me, priest.x, priest.y, beside);
  const end = way?.at(-1);
  const fire = way?.reduce((sum, [x, y]) => sum + move.threat[world.at(x, y)]!, 0) ?? 0;

  if (!end || fire / PRIEST_SPEED >= priest.hp) {
    return false;
  }

  move.commands.push({ t: 'movePriest', player: move.me, x: end[0], y: end[1] });
  return true;
}

/**
 * Send the Priest to mine the geyser nearest home that he can walk to, with no enemy gun reaching
 * it or the way there; false when there is none. Far from home is no bar for a side without a
 * transport, which has only him to earn more; else he keeps near his Temple.
 */
export function priestCollect(
  world: WorldView,
  move: Move,
  priest: View<Priest>,
  reachable: View<Geyser>[],
  home: View<Building> | undefined,
  roams: boolean,
): boolean {
  if (!home) {
    return false;
  }

  // A crystal in his hands goes to the Temple first: he hands it in where his walk ends beside it.
  if (priest.carrying !== null) {
    if (priest.goal === 'home') {
      return true;
    }

    const beside = (x: number, y: number) =>
      x >= home.x - 1 && x <= home.x + home.fx && y >= home.y - 1 && y <= home.y + home.fy;
    const end = world.findPath(move.me, priest.x, priest.y, ([x, y]) => beside(x, y))?.at(-1);

    if (end) {
      move.commands.push({ t: 'movePriest', player: move.me, x: end[0], y: end[1] });
    }

    return end !== undefined;
  }

  const calm = reachable.filter(
    (g) =>
      move.threat[world.at(g.x, g.y)] === 0
      && (roams || distance(g.x, g.y, home.x, home.y) <= PRIEST_ROAM),
  );
  const safe = (path: readonly (readonly [number, number])[]) =>
    path.every(([x, y]) => move.threat[world.at(x, y)] === 0);
  const working = priest.goal === 'collect' || priest.goal === 'home';

  // Already mining one of them, or bringing its crystal home: left to it.
  if (working && safe(priest.path) && calm.some((g) => g.id === priest.target)) {
    return true;
  }

  // Stable: the geysers are ordered nearest the Temple first.
  const geyser = calm.find((g) => {
    const way = world.findPath(
      move.me,
      priest.x,
      priest.y,
      ([x, y]) => distance(x, y, g.x, g.y) === 1,
    );
    return way !== null && safe(way);
  });

  if (!geyser) {
    return comeHome(world, move, priest, home, safe);
  }

  move.commands.push({ t: 'collect', player: move.me, transport: priest.id, geyser: geyser.id });
  return true;
}

/**
 * "Temples also explode": a Priest who stands beside his Temple falls with it, and with no Temple
 * he never gets up to raise another. So between his tasks he waits on the nearest ground its blast
 * does not reach, out of enemy fire if there is such (invented). He runs from no gun: once there he
 * stands whatever fires at him, as the original's does. True when he is told to step aside.
 */
export function standApart(world: WorldView, move: Move, priest: View<Priest>): boolean {
  const temple = world.templeOf(move.me);

  if (
    !temple
    || priest.goal !== 'idle'
    || priest.path.length > 0
    || priest.praying > 0
    || priest.casting > 0
    || !inBlast(world, temple, priest)
  ) {
    return false;
  }

  const apart = ([x, y]: readonly [number, number]) =>
    world.terrain[world.at(x, y)] === Terrain.Island
    && !inBlast(world, temple, { ...priest, x, y } as View<Priest>);
  const calm = (cell: readonly [number, number]) =>
    apart(cell) && move.threat[world.at(...cell)] === 0;
  const spot = [calm, apart]
    .map((suits) => world.findPath(move.me, priest.x, priest.y, suits)?.at(-1))
    .find((end) => end !== undefined);

  if (!spot) {
    return false;
  }

  move.commands.push({ t: 'movePriest', player: move.me, x: spot[0], y: spot[1] });
  return true;
}

/** A transport of the AI's Fury, or a Golem, laid by its Temple when it can spare the cost. */
// An Aerial Transport is bought first when no geyser can be walked to.
export function newTransport(
  world: WorldView,
  move: Move,
  stranded: boolean,
  savings = TRANSPORT_SAVINGS,
): void {
  const home = homeOf(world, move.me);

  if (!home) {
    return;
  }

  const kinds = transportKinds(world, move.me)
    .filter((def) => move.budget >= def.cost + savings)
    // With no geyser to walk to, one that flies comes first; otherwise the fastest on foot.
    .sort(
      (a, b) =>
        Number(flies(b) === stranded) - Number(flies(a) === stranded)
        || b.speed - a.speed
        || byId(a, b),
    );
  const around = { x: home.x + home.fx, y: home.y + home.fy };

  for (const def of kinds) {
    if (place(world, move, def, around).placed) {
      return;
    }
  }
}

/** The transports a side knows how to make. */
export function transportKinds(world: WorldView, me: number): Readonly<UnitDef>[] {
  return [...world.players.get(me)!.tech]
    .map((id) => world.defs.get(id))
    .filter(
      (def): def is Readonly<UnitDef> =>
        def?.cls === 'Ground Transport' || def?.cls === 'Aerial Transport',
    );
}
