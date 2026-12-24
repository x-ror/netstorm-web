import type { CommandError, Command } from '../commands.js';
import { PRIEST_BUILT, type UnitDef } from '../defs.js';
import {
  MAX_FACING,
  OUTPOST,
  Terrain,
  BUILD_SECONDS,
  TPS,
  FORM_TICKS,
  STREAM_SPEED,
  type Player,
  type Building,
  type Transport,
} from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { makersOf } from './bridges.js';
import { islandAt, homeIsland } from './islands.js';
import { hasEnergy } from './energy.js';
import { footOf } from './reach.js';
import { shuntsFor, shunt, walkOn } from './shunt.js';
import { siteError, bridgesAt } from './sites.js';
import { makerError, priestError, TRANSPORTS } from './workshops.js';

export function canBuild(
  world: WorldView,
  command: { player: number; type: string; x: number; y: number; facing?: number },
): CommandError | null {
  const player = world.players.get(command.player);

  if (!player) {
    return 'no player';
  }

  if (world.winner !== null) {
    return 'game over';
  }

  if (!world.inside(command.x, command.y)) {
    return 'bad coordinates';
  }

  if (
    command.facing !== undefined
    && (!Number.isInteger(command.facing) || command.facing < 0 || command.facing > MAX_FACING)
  ) {
    return 'bad facing';
  }

  const def = world.defs.get(command.type.toLowerCase());

  if (!def) {
    return 'unknown unit';
  }

  if (!player.tech.has(def.id) && def.level > 0) {
    return 'unknown tech';
  }

  // "Outposts are only available in multiplayer games": a side has to be given them.
  if (def.id === OUTPOST && !player.tech.has(OUTPOST)) {
    return 'unknown tech';
  }

  if (!isLaid(def)) {
    return 'cannot build';
  }

  const maker = makerError(world, command.player, def) ?? priestError(world, command.player, def);

  if (maker) {
    return maker;
  }

  if (!countsForItself(world, player)) {
    if (player.storm < def.cost) {
      return 'no storm power';
    }

    if (player.refresh.some((entry) => entry.type === def.id)) {
      return 'not ready';
    }
  }

  const site = siteError(world, command.player, def, command.x, command.y);

  if (site) {
    return site;
  }

  if (def.cls === 'Energy' && templeStandsBy(world, world.at(command.x, command.y))) {
    return 'temple here';
  }

  if (streamed(def) && !streamReaches(world, command.player, def, command.x, command.y)) {
    return 'workshop cut off';
  }

  if (PRIEST_BUILT.has(def.cls) && !builderPath(world, command.player, def, command.x, command.y)) {
    return 'priest unavailable';
  }

  return hasEnergy(world, command.player, def, command.x, command.y) ? null : 'no energy';
}

/**
 * Whether the rules leave the price and the clock of a unit to the one who lays it. The original
 * asks a computer side for neither (FUN_00408740): its AI counts both, but for the flyer that is to
 * fetch the player's fallen Priest, which it buys into debt (`buyCollector`; seen in The Noose, 300
 * Storm Power before and -700 after). In a skirmish our own computer plays by a player's rules.
 */
function countsForItself(world: WorldView, player: DeepReadonly<Player>): boolean {
  return !world.multiplayer && player.ai;
}

/** Whether the island of a cell has a Temple already: it holds one, whoever's (FUN_00489a00 in
 * FUN_004c6680). An ally's is the only island where the player could lay another. */
function templeStandsBy(world: WorldView, cell: number): boolean {
  const temples = [...world.entities.values()].filter(
    (e) => e.kind === 'building' && world.def(e.type).cls === 'Energy',
  );

  if (!temples.length) {
    return false;
  }

  const island = islandAt(world, cell);
  return temples.some((temple) => island.has(world.at(temple.x, temple.y)));
}

/** Whether the unit is made by a Storm Power Stream: all but what the Priest builds. */
function streamed(def: UnitDef): boolean {
  return def.level > 0 && !PRIEST_BUILT.has(def.cls);
}

/**
 * Whether the Stream has a way to a fit site: island and bridge must join it to a Workshop that
 * makes the unit, to the Temple for a Golem, or to an Outpost, "Units can be teleported directly
 * from an Outpost". Where they do not the original lays nothing (FUN_004b86d0, FUN_0044f260).
 */
function streamReaches(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): boolean {
  const joined = world.attachedGround(player, def.id);

  if (!joined) {
    return false;
  }

  return world.terrain[world.at(x, y)] === Terrain.Sky
    ? bridgesAt(world, player, def, x, y).some((i) => joined[i] === 1)
    : joined[world.at(x, y)] === 1;
}

/** Ticks the work on a unit takes once it has begun: ten seconds for the Priest's, 0.6 s for any
 * other, which begins as the Storm Power Stream reaches it (FUN_0044e960, FUN_004501b0). */
export function workTicks(def: UnitDef): number {
  return PRIEST_BUILT.has(def.cls) ? BUILD_SECONDS * TPS : FORM_TICKS;
}

/**
 * The way of the player's Priest to a cell beside the site. "Your Priest must be able to walk to
 * the build location", and he "cannot construct buildings while immobilized".
 */
function builderPath(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): [number, number][] | null {
  const p = world.priestOf(player);

  if (!p || p.state !== 'normal') {
    return null;
  }

  const beside = (cx: number, cy: number) =>
    cx >= x - 1
    && cx <= x + def.footX
    && cy >= y - 1
    && cy <= y + def.footY
    && (cx < x || cx >= x + def.footX || cy < y || cy >= y + def.footY);

  return world.findPath(player, p.x, p.y, (cell) => beside(cell[0], cell[1]), true);
}

/** Classes a player can put down. Aerial units, spells, geysers and the High Priest have no rules
 * here yet, so building them is refused rather than making a static building of them. */
export const BUILDABLE = new Set<string>([
  'Shooter',
  'Defense',
  'Anti-Air',
  'Source of Energy',
  'Air Attack Base',
  'Production',
  'Energy',
  'Altar',
  'Ground Transport',
  'Aerial Transport',
]);

/** The Workshop of the guilds, which the original gave up: no menu ever offers it. */
const GUILD_WORKSHOP = 'guildfactory';

/** Whether a unit is ever laid by a player. The parts that others are drawn of, as the ring of an
 * Altar or a cell of a Force Field, are of the classes that are, and have no hit points. */
const isLaid = (def: UnitDef): boolean =>
  BUILDABLE.has(def.cls) && def.hp > 0 && def.id !== GUILD_WORKSHOP;

const HALF = 0.5;

/** The cell in the middle of the side of a building that faces a cell: where the Stream leaves it
 * (FUN_0041dcd0). */
function gateOf(b: DeepReadonly<Building>, x: number, y: number): [number, number] {
  const right = b.x + b.fx - 1;
  const bottom = b.y + b.fy - 1;
  const middle: [number, number] = [Math.round((b.x + right) / 2), Math.round((b.y + bottom) / 2)];
  const dx = x - (b.x + right) / 2;
  const dy = y - (b.y + bottom) / 2;
  return Math.abs(dx) > Math.abs(dy)
    ? [dx > 0 ? right : b.x, middle[1]]
    : [middle[0], dy > 0 ? bottom : b.y];
}

/**
 * The way of the Storm Power Stream to a unit laid, as points in cells: "a Storm Power Stream
 * streaks from the Workshop to the build site". It runs where a transport would walk, from the
 * nearest of the player's Workshops that make the unit and his Outposts, or from his Temple for a
 * Golem (FUN_004b86d0), to the middle of the far side of the site (FUN_0044d910; so in the memory of
 * the running game). Null for what the Priest builds, or when no way leads to the site.
 */
export function streamWay(
  world: WorldView,
  unit: { readonly owner: number; readonly type: string; readonly x: number; readonly y: number },
): [number, number][] | null {
  const def = world.def(unit.type);

  if (!streamed(def)) {
    return null;
  }

  const foot = footOf(def, unit);
  const site: [number, number] = [foot.x + (def.footX >> 1), foot.y];
  const sources = makersOf(world, unit.owner, def.id);
  const gates = sources.map((b) => gateOf(b, ...site));
  const beside = (x: number, y: number) =>
    sources.some((b) => x >= b.x - 1 && x <= b.x + b.fx && y >= b.y - 1 && y <= b.y + b.fy);
  // From the site to the building. A gate that is cut off leaves any other place on the rim.
  const way =
    world.findPath(unit.owner, ...site, ([x, y]) => gates.some((g) => g[0] === x && g[1] === y))
    ?? world.findPath(unit.owner, ...site, ([x, y]) => beside(x, y));
  return way && [...way.reverse(), site].map(([x, y]) => [x + HALF, y + HALF]);
}

/** Ticks from the order to lay a unit until it is made: the run of the Stream and the work. */
function makingTicks(world: World, unit: Building | Transport): number {
  const work = workTicks(world.def(unit.type));

  if (work !== FORM_TICKS) {
    return work;
  }

  const way = streamWay(world, unit) ?? [];
  let cells = 0;

  for (const [i, [x, y]] of way.entries()) {
    const [px, py] = way[i - 1] ?? [x, y];
    cells += Math.sqrt((x - px) ** 2 + (y - py) ** 2);
  }

  return work + Math.ceil((cells * TPS) / STREAM_SPEED);
}

/**
 * Ticks until a type just laid can be laid again. The clock of a type never stops: once every Unit
 * Rate it fills the type's stock of one, whenever the last was taken (0x448a7c), so the wait is
 * anything up to the whole of it. A computer side with a rate of its own has no such clock: its
 * wait runs from the laying (FUN_004c1870).
 */
function untilReady(world: World, player: Player, type: string): number {
  if (player.advantage) {
    return Math.max(1, Math.round(player.advantage.unitSeconds * TPS));
  }

  const rate = world.unitRate * TPS;
  const since = player.clocks.find((clock) => clock.type === type)?.since ?? 0;
  return rate - ((world.tick - since) % rate);
}

export function build(world: World, c: Extract<Command, { t: 'build' }>): CommandError | null {
  const pl = world.players.get(c.player)!;

  const error = world.canBuild(c);

  if (error) {
    return error;
  }

  const def = world.def(c.type);
  const shunts = TRANSPORTS.has(def.cls) ? [] : shuntsFor(world, def, c.x, c.y);

  if (!shunts) {
    return 'blocked';
  }

  pl.storm -= def.cost;

  // The Priest's menu has no clock: only the icons of the Production Window go out for a while.
  if (!PRIEST_BUILT.has(def.cls)) {
    pl.refresh.push({ type: def.id, ticks: untilReady(world, pl, def.id) });
  }

  // "When a Workshop creates a unit ... the unit will be created on the spot": a transport walks
  // away from where it was laid.
  if (TRANSPORTS.has(def.cls)) {
    // Its cell is the far one of its footprint (`footOf`).
    const transport = world.spawnTransport(
      def.id,
      c.player,
      c.x + def.footX - 1,
      c.y + def.footY - 1,
    );
    transport.rising = makingTicks(world, transport);
    world.emit({ what: 'build', who: c.player, data: { id: transport.id, type: def.id } });
    return null;
  }

  // A unit laid off a bridge stands on an island of its own, from which more bridge can be built.
  const islet = world.terrain[world.at(c.x, c.y)] === Terrain.Sky;

  if (islet) {
    for (let y = c.y; y < c.y + def.footY; y++) {
      for (let x = c.x; x < c.x + def.footX; x++) {
        world.terrain[world.at(x, y)] = Terrain.Island;
        world.owner[world.at(x, y)] = c.player;
      }
    }

    world.invalidateTerrain();
  }

  shunt(world, shunts);
  // The way is looked for before the site takes up its cells; the Priest stops when it is cut.
  const way = PRIEST_BUILT.has(def.cls) ? builderPath(world, c.player, def, c.x, c.y) : null;
  const { home } = pl;
  const b = world.spawnBuilding(def.id, c.player, c.x, c.y, c.facing ?? 0);
  // The island of the first Temple is home once it stands, not from its site (seen in Surrounded).
  pl.home = home;
  b.islet = islet;
  walkOn(world, shunts);

  // An Altar on the home island is of the Level the player keeps between battles.
  if (def.cls === 'Altar' && homeIsland(world, c.player).has(world.at(c.x, c.y))) {
    b.upgrades = world.players.get(c.player)!.altarLevel - 1;
  }

  // Its hit points grow with the work, from next to nothing to all of them.
  b.rising = makingTicks(world, b);
  b.hp = 1;
  const priest = world.priestOf(c.player);

  if (way && priest) {
    b.builder = priest.id;
    priest.path = way;
    priest.goal = 'build';
    priest.target = b.id;
  }

  world.emit({ what: 'build', who: c.player, data: { id: b.id, type: def.id } });
  return null;
}
