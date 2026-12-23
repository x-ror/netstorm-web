import type { World } from '../world.js';
import type { Command, CommandError } from '../commands.js';
import type { DeepReadonly, WorldView } from '../view.js';
import { upgradeCost, type Theme, type UnitDef } from '../defs.js';
import {
  DIRS,
  HEADINGS,
  BUILD_SECONDS,
  FORM_TICKS,
  GOLEM,
  MAX_FACING,
  REFUND_SHARE,
  Terrain,
  TPS,
  isBridge,
  oppositeDir,
  OUTPOST,
  MAX_UPGRADES,
  STREAM_SPEED,
  UPGRADE_SECONDS,
  WORKSHOP_SLOTS,
  type Building,
  type Entity,
  type Player,
  type Transport,
} from '../state.js';
import { burnBridges, joins, makersOf, shakeBridges } from './bridges.js';
import { damage, removeBuilding } from './combat.js';
import { completeSacrifice, homeIsland, islandAt, sacrificing, sameIsland } from './capture.js';
import { earn } from './economy.js';
import { feed, unitValue } from './geysers.js';
import { removeTransport } from './movement.js';
import { footOf, isHeld, markOf } from './reach.js';
import { shunt, shuntsFor, walkOn } from './shunt.js';

export function energy(world: WorldView, p: number): { own: number; total: number } {
  const pl = world.players.get(p);

  if (!pl) {
    throw new Error(`Unknown player ${p}`);
  }

  let own = 0;
  let other = 0;

  for (const b of world.buildingsOf(p)) {
    const d = world.def(b.type);
    let n = 0;

    if (b.rising > 0) {
      continue;
    }

    if (d.cls === 'Energy') {
      n = 2;
    } else if (d.group === 'battery') {
      n = 1;
    }

    if (!n) {
      continue;
    }

    if (d.theme === pl.theme || d.theme === 'sun') {
      own += n;
    } else {
      other += n;
    }
  }

  return { own, total: own + other };
}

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

/** "Use your High Priest to build Temples, Workshops, and Altars": the building is laid as a site
 * and "the Priest will walk to it and begin construction". */
const PRIEST_BUILT: ReadonlySet<string> = new Set(['Energy', 'Production', 'Altar']);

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

/** The player's bridge cells that a unit laid in the sky at (x0, y0) stands off: "Stationary units
 * are placed at the end of bridges", so the cell has to join on the side that faces the unit, as it
 * would for another piece. */
function bridgesAt(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): number[] {
  const found: number[] = [];

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      for (const [dir, [dx, dy]] of DIRS.entries()) {
        const nx = x + dx;
        const ny = y + dy;

        if (
          world.isOwnGround(player, nx, ny)
          && isBridge(world.terrain[world.at(nx, ny)])
          && joins(world, world.at(nx, ny), oppositeDir(dir))
        ) {
          found.push(world.at(nx, ny));
        }
      }
    }
  }

  return found;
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
const BUILDABLE = new Set<string>([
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

/** Classes that are made as a unit that moves, on a free cell of the player's island. */
export const TRANSPORTS: ReadonlySet<string> = new Set(['Ground Transport', 'Aerial Transport']);

/** "Temples allow you to create Golems"; every other unit comes from "a Workshop of the appropriate
 * Fury alignment" that has it in one of its Production Slots: "Sun units in Sun Workshops, Thunder
 * units in Thunder Workshops". A destroyed Workshop takes that ability with it. What the Priest
 * builds needs no Workshop. */
export function makerError(world: WorldView, player: number, def: UnitDef): CommandError | null {
  if (def.level === 0 || PRIEST_BUILT.has(def.cls)) {
    return null;
  }

  if (def.id === GOLEM) {
    return world.templeOf(player) ? null : 'no temple';
  }

  const workshops = workshopsFor(world, player, def);

  if (workshops.length === 0) {
    return 'no workshop';
  }

  return workshops.some((b) => b.slots.includes(def.id)) ? null : 'not in production';
}

/**
 * What the Priest may not raise. "You may not build a Workshop of that alignment until you control
 * Knowledge of the same alignment" (tell `NoTechTheme`): a unit of its Fury that is no Generator
 * (FUN_004bcc80). One Temple and one Altar at a time, the one being built included: with either
 * the original's Construct menu offers no other (0x4be0a9, 0x4be363).
 */
export function priestError(world: WorldView, player: number, def: UnitDef): CommandError | null {
  if (def.cls === 'Production' && def.id !== OUTPOST) {
    return knowsFury(world, player, def.theme ?? 'sun') ? null : 'no knowledge';
  }

  if (def.cls !== 'Energy' && def.cls !== 'Altar') {
    return null;
  }

  const stands = world.buildingsOf(player).some((b) => world.def(b.type).cls === def.cls);
  const refusal = def.cls === 'Altar' ? 'one altar' : 'one temple';
  return stands ? refusal : null;
}

function knowsFury(world: WorldView, player: number, fury: string): boolean {
  return [...(world.players.get(player)?.tech ?? [])].some((id) => {
    const def = world.defs.get(id);
    return def && takesSlot(def) && def.group !== 'battery' && (def.theme ?? 'sun') === fury;
  });
}

/** Whether a Workshop can make a unit: "Each Workshop can only build the units corresponding to its
 * alignment", but the Sun's makes the Generators of every Fury (0x4622c2; a unit of no Fury counts
 * as Sun's). */
export function canMake(maker: Readonly<UnitDef>, def: Readonly<UnitDef>): boolean {
  return (
    maker.cls === 'Production'
    && maker.id !== OUTPOST
    && ((def.theme ?? 'sun') === maker.theme || (maker.theme === 'sun' && def.group === 'battery'))
  );
}

/** The player's finished Workshops that can make the unit. */
function workshopsFor(world: WorldView, player: number, def: UnitDef) {
  return world.buildingsOf(player).filter((b) => canMake(world.def(b.type), def) && b.rising === 0);
}

/** Whether a unit has to be put into a Production Slot before it is built: whatever comes from a
 * Workshop, Generators too (seen in the game). */
export function takesSlot(def: UnitDef): boolean {
  return def.level > 0 && def.id !== GOLEM && !PRIEST_BUILT.has(def.cls) && BUILDABLE.has(def.cls);
}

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

/** Why a unit cannot be put into a free Production Slot of the Workshop, or null: only what the
 * Workshop can make, the player knows and no other Workshop of his makes yet (what one does is
 * gone from the lists of the rest, seen in the game). */
export function canProduce(
  world: WorldView,
  command: { player: number; workshop: number; type: string },
): CommandError | null {
  const b = world.entities.get(command.workshop);
  const maker = b?.kind === 'building' ? world.defs.get(b.type) : undefined;
  const def = world.defs.get(command.type);

  if (
    b?.kind !== 'building'
    || !maker
    || maker.cls !== 'Production'
    || b.owner !== command.player
    || b.rising > 0
  ) {
    return 'bad target';
  }

  if (!def || !takesSlot(def) || !canMake(maker, def)) {
    return 'cannot build';
  }

  if (!world.players.get(command.player)?.tech.has(def.id)) {
    return 'unknown tech';
  }

  if (world.buildingsOf(command.player).some((other) => other.slots.includes(def.id))) {
    return 'bad target';
  }

  return b.slots.length < WORKSHOP_SLOTS + b.upgrades ? null : 'no free slot';
}

/** "Once you've chosen what a Workshop will build, you can't change it." */
export function produce(world: World, c: Extract<Command, { t: 'produce' }>): CommandError | null {
  const error = canProduce(world, c);

  if (error) {
    return error;
  }

  // Its clock starts as it comes into the Production Window, unless another Workshop makes it.
  if (makerError(world, c.player, world.def(c.type)) !== null) {
    const player = world.players.get(c.player)!;
    player.clocks = player.clocks.filter((clock) => clock.type !== c.type);
    player.clocks.push({ type: c.type, since: world.tick });
  }

  world.building(c.workshop)!.slots.push(c.type);
  world.emit({ what: 'produce', who: c.player, data: { workshop: c.workshop, type: c.type } });
  return null;
}

/** Why the Workshop cannot be Upgraded now, or null. */
export function canUpgrade(
  world: WorldView,
  command: { player: number; workshop: number },
): CommandError | null {
  const b = world.entities.get(command.workshop);

  if (
    b?.kind !== 'building'
    || world.defs.get(b.type)?.cls !== 'Production'
    || b.owner !== command.player
    || b.rising > 0
  ) {
    return 'bad target';
  }

  if (b.upgrades >= MAX_UPGRADES) {
    return 'fully upgraded';
  }

  // "alreadyUpgrading": one at a time.
  if (b.upgrading > 0) {
    return 'not ready';
  }

  return (world.players.get(command.player)?.storm ?? 0) < upgradeCost(world.def(b.type))
    ? 'no storm power'
    : null;
}

/** "To get more Production Slots in a Workshop you may Upgrade it by paying Storm Power." It is paid
 * at once and done UPGRADE_SECONDS later. */
export function upgradeWorkshop(
  world: World,
  c: Extract<Command, { t: 'upgradeWorkshop' }>,
): CommandError | null {
  const error = canUpgrade(world, c);

  if (error) {
    return error;
  }

  const b = world.building(c.workshop)!;
  world.players.get(c.player)!.storm -= upgradeCost(world.def(b.type));
  b.upgrading = UPGRADE_SECONDS * TPS;
  return null;
}

/** The Upgrade is done: a slot more, and the Workshop is whole again ("Upgrading!" in Factory.cpp
 * sets its hit points to full). */
export function tickUpgrade(world: World, b: Building): void {
  if (b.upgrading === 0 || --b.upgrading > 0) {
    return;
  }

  b.upgrades++;

  // An Altar's Upgrade ends with the ring of its new Level (dais.cpp, notifySacrificeDone).
  if (world.def(b.type).cls === 'Altar') {
    world.emit({
      what: 'altar upgrade',
      who: b.owner,
      data: { altar: b.id, level: b.upgrades + 1 },
    });
    completeSacrifice(world, b);
    return;
  }

  const owner = world.players.get(b.owner)!;

  // The original takes the price of a mission's computer side a second time when the Upgrade is
  // done, below nothing if need be; the player pays once (both seen in the running game).
  if (owner.ai && !world.multiplayer) {
    owner.storm -= upgradeCost(world.def(b.type));
  }

  b.hp = b.hpMax;
  world.emit({ what: 'upgrade', who: b.owner, data: { workshop: b.id, level: b.upgrades + 1 } });
}

/** The letter of a Fury's Energy; Sun's stands for any. */
const LETTERS: Record<Theme, string> = { wind: 'w', rain: 'r', thunder: 't', sun: 's' };
const ANY = 's';
/** "Temples now provide 2 themed mana" (DevLog 415); a computer's Temple 1 (FUN_00404e10). */
const TEMPLE_ENERGY = 2;
const AI_TEMPLE_ENERGY = 1;

/**
 * The Energy a unit needs, one letter an icon on its card (FUN_004c6250): of level 1 its Fury's,
 * of level 2 one more of any, of level 3 its Fury's twice and one of any. The Generators and the
 * Outpost need one of any (`mana = "s"`), and what has no group none.
 */
export function energyNeed(def: UnitDef): string {
  if (def.group === 'battery' || def.id === OUTPOST) {
    return ANY;
  }

  if (def.group === '' || def.theme === null || def.level <= 0) {
    return '';
  }

  const own = LETTERS[def.theme];

  if (def.level === 1) {
    return own;
  }

  return def.level === 2 ? own + ANY : own + own + ANY;
}

/** Whether the site has all the Energy the unit needs. */
function hasEnergy(world: WorldView, player: number, def: UnitDef, x: number, y: number): boolean {
  return energyIcons(world, player, def, x, y).every(({ lit }) => lit);
}

/** The Furies, in the order the original numbers their pictures. */
const FURIES: readonly Theme[] = ['wind', 'rain', 'thunder', 'sun'];

/**
 * The Energy icons of a unit at a site, each lit if Temples and Generators of the player and his
 * allies cover the site with it (FUN_0048f7c0, FUN_0048fab0). A Temple gives two of its Fury, a Generator one, the
 * Sun Generator one of Sun. A Fury's icon takes a source of that Fury; the "any" icon a Sun one
 * first, else any left. Nothing is used up: one source serves every unit. A source covers the
 * site when the distance between their middles is below the range, widened by half the
 * diagonal of the unit's footprint.
 */
export function energyIcons(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): { fury: Theme; lit: boolean }[] {
  const need = energyNeed(def);
  const sources = need ? energyAt(world, player, def, x, y) : [];

  return [...need].map((icon) => {
    const found = sources.indexOf(icon);
    const at = icon === ANY && found < 0 ? sources.length - 1 : found;

    if (at >= 0) {
      sources.splice(at, 1);
    }

    return { fury: FURIES.find((fury) => LETTERS[fury] === icon)!, lit: at >= 0 };
  });
}

/** The Energy that covers a unit at a site, one letter for each source that gives it. */
export function energyAt(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): string[] {
  return energySources(world, player, def, x, y).map((b) => LETTERS[world.def(b.type).theme!]);
}

/**
 * The Temples and Generators a unit at a site takes its Energy from, the nearest first and each as
 * many times as it gives any: as many as the unit needs, of whatever Fury (FUN_00490c80). A bolt
 * flies from each as the unit is laid.
 */
export function energyGivers(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): DeepReadonly<Building>[] {
  const far = (b: DeepReadonly<Building>) =>
    (b.x + b.fx / 2 - x - def.footX / 2) ** 2 + (b.y + b.fy / 2 - y - def.footY / 2) ** 2;
  return energySources(world, player, def, x, y)
    .sort((a, b) => far(a) - far(b))
    .slice(0, energyNeed(def).length);
}

/** Every source whose Energy covers a unit at a site, once for each letter it gives. */
function energySources(
  world: WorldView,
  player: number,
  def: UnitDef,
  x: number,
  y: number,
): DeepReadonly<Building>[] {
  const reach = world.energyRange ** 2 + (def.footX * def.footX) / 2;
  const sources: DeepReadonly<Building>[] = [];

  for (const b of world.entities.values()) {
    if (b.kind !== 'building' || b.rising > 0 || !b.owner || world.hostile(player, b.owner)) {
      continue;
    }

    const source = world.def(b.type);
    const temple = world.players.get(b.owner)?.ai ? AI_TEMPLE_ENERGY : TEMPLE_ENERGY;
    const count = source.cls === 'Energy' ? temple : Number(source.group === 'battery');
    const dx = b.x + b.fx / 2 - (x + def.footX / 2);
    const dy = b.y + b.fy / 2 - (y + def.footY / 2);

    if (count && source.theme && dx * dx + dy * dy < reach) {
      sources.push(...Array.from({ length: count }, () => b));
    }
  }

  return sources;
}

/** Whether an island cell is on the rim: one of the eight round it is no ground of the island. An
 * Edge Farm grows on the rim, so it is one. */
function isRim(world: WorldView, x: number, y: number): boolean {
  return HEADINGS.some(([dx, dy]) => {
    if (!world.inside(x + dx, y + dy)) {
      return true;
    }

    const next = world.at(x + dx, y + dy);
    const terrain = world.terrain[next];
    return (
      (terrain !== Terrain.Island && terrain !== Terrain.EdgeFarm)
      || !sameIsland(world, world.at(x, y), next)
    );
  });
}

/** Whether a building laid at (x0, y0) closes a cell to walkers: all but its outermost ones. */
function closes(def: UnitDef, x0: number, y0: number, x: number, y: number): boolean {
  return x > x0 && y > y0 && x < x0 + def.footX - 1 && y < y0 + def.footY - 1;
}

/** Whether a Priest keeps a unit off a cell. A building goes up over the player's own, who steps
 * aside, and round anybody's; over another's it does not (FUN_0044e5b0). */
function priestBars(
  world: WorldView,
  player: number,
  def: UnitDef,
  [x0, y0]: readonly [number, number],
  [x, y]: readonly [number, number],
): boolean {
  const priest = world.priestAt(x, y);
  return (
    priest !== undefined
    && (TRANSPORTS.has(def.cls) || (priest.owner !== player && closes(def, x0, y0, x, y)))
  );
}

/** What keeps a unit with its first cell at `corner` off one cell whatever its neighbours are:
 * something there already, or an island that is not the player's to build on. Open sky is no fault
 * here, nor with `cleared` a building. */
function cellFaults(
  world: WorldView,
  player: number,
  def: UnitDef,
  corner: readonly [number, number],
  cleared = false,
): (x: number, y: number) => 'taken' | 'foreign' | null {
  let joined: Uint8Array | null | undefined;
  const open = (x: number, y: number) => {
    const owner = world.owner[world.at(x, y)]!;
    // A transport comes "Only on Controlled Island".
    return owner === 0 ? !TRANSPORTS.has(def.cls) : !world.hostile(player, owner);
  };

  return (x, y) => {
    if (
      !world.inside(x, y)
      || (!cleared && world.occupant[world.at(x, y)])
      || priestBars(world, player, def, corner, [x, y])
      || world.residenceAt(x, y)
    ) {
      return 'taken';
    }

    const terrain = world.terrain[world.at(x, y)];

    if (isBridge(terrain) || terrain === Terrain.EdgeFarm) {
      return 'taken';
    }

    // Transports and Workshops go on the inside of an island alone (FUN_004c6680; seen in the game).
    if (terrain === Terrain.Island && !def.onRim && isRim(world, x, y)) {
      return 'taken';
    }

    return terrain === Terrain.Island
      // "You can build units ... on any un-owned island which is connected by bridges to your
      // home island", and likewise on an ally's and on the player's own (FUN_00479b80).
      && !(open(x, y) && (joined ??= world.attachedGround(player))?.[world.at(x, y)] === 1)
      // A Temple and an Outpost need no such bridge on an island nobody owns, which is how it is
      // taken: a Temple may be laid "any place your Priest can walk" (tutorial2).
      && !((def.id === OUTPOST || def.cls === 'Energy') && world.owner[world.at(x, y)] === 0)
      ? 'foreign'
      : null;
  };
}

/**
 * The cells that keep a unit from being laid with its top-left cell at (x0, y0), for the picture
 * under the cursor, and whether one of them is an island the player does not control, or for a
 * transport no island at all ("Only on Controlled Island"). Where the site is partly over the edge
 * of an island its cells of sky are at fault; a site all in the sky has none, even if no bridge
 * ends beside it.
 */
export function siteFaults(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): { cells: [number, number][]; foreign: boolean } {
  const fault = cellFaults(world, player, def, [x0, y0]);
  const cells: [number, number][] = [];
  const sky: [number, number][] = [];
  let foreign = false;

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      const why = fault(x, y);

      if (why) {
        cells.push([x, y]);
        foreign ||= why === 'foreign';
      } else if (world.terrain[world.at(x, y)] === Terrain.Sky) {
        sky.push([x, y]);
      }
    }
  }

  return {
    cells: def.createsIsland && sky.length === def.footX * def.footY ? cells : [...cells, ...sky],
    foreign: foreign || (TRANSPORTS.has(def.cls) && sky.length > 0),
  };
}

/** The buildings that alone keep a unit from an island site, or null where something else does. */
export function unitsOnSite(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): number[] | null {
  const fault = cellFaults(world, player, def, [x0, y0], true);
  const found = new Set<number>();

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      if (fault(x, y) || world.terrain[world.at(x, y)] !== Terrain.Island) {
        return null;
      }

      const unit = world.occupant[world.at(x, y)]!;

      if (unit !== 0) {
        found.add(unit);
      }
    }
  }

  return [...found];
}

/** "You can build units on your home island, on any un-owned island connected by bridges, or off of
 * any bridge that you own" — but "never directly on" a bridge. A unit laid off a bridge gets an
 * island of its own. */
export function siteError(
  world: WorldView,
  player: number,
  def: UnitDef,
  x0: number,
  y0: number,
): CommandError | null {
  let sky = 0;
  const fault = cellFaults(world, player, def, [x0, y0]);

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      if (fault(x, y)) {
        return 'blocked';
      }

      if (world.terrain[world.at(x, y)] === Terrain.Sky) {
        sky++;
      }
    }
  }

  // Either entirely on own island, or entirely in the sky at an open end of an own bridge.
  if (sky === 0) {
    return null;
  }

  // Only a unit that makes an islet for itself can stand off a bridge.
  if (sky !== def.footX * def.footY || !def.createsIsland) {
    return 'blocked';
  }

  return bridgesAt(world, player, def, x0, y0).length ? null : 'not connected';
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
