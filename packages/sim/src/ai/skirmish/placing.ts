/**
 * The units of a move put on the map: which gun goes where, and the Energy and barriers it needs.
 */
import { OUTPOST } from '../../unit-types.js';
import type { CommandError, Command } from '../../commands.js';
import { PRIEST_BUILT, type UnitDef } from '../../defs.js';
import { energyIcons } from '../../rules/energy.js';
import { TRANSPORTS } from '../../rules/workshops.js';
import { facesWhenLaid, turns } from '../../rules/aiming.js';
import { boxOf, sideOf, inLine, inCircle, inArc } from '../../rules/reach.js';
import { DIRS, Terrain, isBridge, MAX_FACING, type Facing, type Building } from '../../state.js';
import type { WorldView } from '../../view.js';
import { worth } from '../economy.js';
import { nearby } from './ground.js';
import {
  UNIT_RADIUS,
  byId,
  distance,
  type Move,
  type Target,
  type Mark,
  type View,
} from './move.js';
import { stubFor, drop } from './pieces.js';
import { enemyFlies, batteryFor, batteries, groundDps, knownShooters } from './sides.js';

/** Cells between the Generators that carry Energy along a bridge: a Generator is laid within
 * UNIT_RADIUS of the head and must itself stand within ENERGY_RANGE of the last Energy; 20 would
 * do by that count, but 18 is what carries the chain to the end on the test map (invented). */
const GENERATOR_SPACING = 18;
/** Nearer than this to a Temple or another Generator, one that carries Energy on brings it no
 * farther: half the spacing (invented). */
const GENERATOR_GAP = 9;
/** Air bases the AI keeps, and fence posts: two barriers' worth (invented). */
const AIR_BASES = 2;
/** Air bases a hoard raises where no gun has a place to hit the enemy from (invented). */
const HOARD_BASES = 16;
const FENCE_POSTS = 4;
/** Cells from a place without Energy within which a Generator still reaches it, whichever way it
 * lies: ENERGY_RANGE over the square root of two. */
const FEED_RADIUS = 21;
/** How far apart the AI sets the two posts of a barrier: the widest that fits, down to posts that
 * nearly touch (invented). */
const POST_GAP_MAX = 12;
const POST_GAP_MIN = 4;

/**
 * A gun wherever the rules let it stand and hit one of the marks, however far from the own bridge
 * head: bridges of both sides fill the sky about a home in the end, and the few cells left are
 * seldom by the head. Out of the enemy's fire first, then nearest the mark. An air base when no gun
 * has a place, and Energy toward a place that lacks nothing else.
 */
export function seatInReach(world: WorldView, move: Move, marks: readonly Mark[]): boolean {
  const known = [...world.players.get(move.me)!.tech]
    .map((id) => world.defs.get(id))
    .filter((def): def is Readonly<UnitDef> => def !== undefined && def.level > 0)
    .filter((def) => def.cost <= move.budget && !move.laid.has(def.id));
  const guns = known
    .filter((def) => groundDps(def) > 0 && def.range > 0 && def.group !== 'fence')
    .sort((a, b) => worth(b) - worth(a) || byId(a, b));
  const flown = world
    .buildingsOf(move.me)
    .filter((b) => world.def(b.type).group === 'aviary').length;
  const bases = known
    .filter((def) => def.group === 'aviary' && flown < HOARD_BASES)
    .sort((a, b) => b.range - a.range || byId(a, b));
  // A place of each type that lacks Energy alone; what lights one lights the rest about it.
  const dark = new Map<string, { def: Readonly<UnitDef>; x: number; y: number }>();

  for (const def of [...guns, ...bases]) {
    const seats = marks.flatMap((mark) => seatsFor(world, move, def, mark));
    seats.sort((a, b) => a.threat - b.threat || a.far - b.far || a.y - b.y || a.x - b.x);

    for (const { x, y, facing } of seats) {
      const command = {
        t: 'build',
        player: move.me,
        type: def.id,
        x,
        y,
        ...(facing === undefined ? {} : { facing }),
      } as const;
      const error = world.canBuild(command);

      if (error === null && clearOfBridges(world, def, x, y, move)) {
        order(world, move, def, command);
        move.actions++;
        return true;
      }

      if (error === 'no energy') {
        dark.set(def.id, dark.get(def.id) ?? { def, x, y });
      } else if (error !== null && !OF_THE_CELL.has(error)) {
        break;
      }
    }
  }

  return [...dark.values()].some((seat) => feed(world, move, seat.def, seat, FEED_RADIUS));
}

/** Refusals that speak of the cell and not of the type: another cell may do. */
const OF_THE_CELL: ReadonlySet<CommandError> = new Set([
  'blocked',
  'not connected',
  'workshop cut off',
]);

/** The cells a unit of a type hits the mark from, an air base the ones its flyers reach it from. */
function seatsFor(
  world: WorldView,
  move: Move,
  def: Readonly<UnitDef>,
  mark: Mark,
): { x: number; y: number; facing: Facing | undefined; threat: number; far: number }[] {
  const seats = [];
  const reach = Math.ceil(def.range) + UNIT_RADIUS;

  for (let y = Math.max(0, mark.y - reach); y <= mark.y + reach; y++) {
    for (let x = Math.max(0, mark.x - reach); x <= mark.x + reach; x++) {
      if (!world.inside(x, y)) {
        continue;
      }

      const far = Math.max(Math.abs(x - mark.x), Math.abs(y - mark.y));
      const facing =
        def.group === 'aviary' ? far <= def.range && undefined : reaches(def, x, y, mark);

      if (facing !== false) {
        seats.push({ x, y, facing, threat: Number(move.threat[world.at(x, y)]! > 0), far });
      }
    }
  }

  return seats;
}

/** A shooter by the bridge head, facing the target; or a Generator there when energy is short. */
export function bestUnit(
  world: WorldView,
  move: Move,
  head: { x: number; y: number },
  target: Target,
  aims?: readonly Mark[],
  radius = UNIT_RADIUS,
): boolean {
  const player = world.players.get(move.me)!;
  const known = [...player.tech]
    .map((id) => world.defs.get(id))
    .filter((def): def is Readonly<UnitDef> => def !== undefined && def.level > 0);
  const mine = world.buildingsOf(move.me);
  // An air base where its flyers reach the enemy from: they hunt around the place they start.
  const bases = known
    .filter((def) => def.group === 'aviary')
    .sort((a, b) => b.range - a.range || byId(a, b));
  const near = Math.max(Math.abs(head.x - target.x), Math.abs(head.y - target.y));
  // An air base comes after the guns: its flyers harass, a gun that reaches the Priest wins.
  const airBase = () =>
    bases.some((def) => {
      const have = mine.filter((b) => world.def(b.type).group === 'aviary').length;
      return (
        target.enemy
        && have < AIR_BASES
        && near <= def.range
        && place(world, move, def, head).placed
      );
    });

  // A gun that hits only the air is worth its price once the enemy flies.
  const air = enemyFlies(world, move.me);
  // Alternate cannons, which fire along a line, with shooters that cover a circle around them, so
  // a priest standing off the cannons' lines is still hit.
  const built = world
    .buildingsOf(move.me)
    .map((b) => world.def(b.type))
    .filter((def) => def.dps > 0);
  const lines = built.filter((def) => def.group === 'cannon').length;
  const preferLine = lines < built.length - lines;
  const outranged = move.guns.reduce((most, b) => Math.max(most, world.def(b.type).range), 0);
  // A gun of a Fury needs a Generator of that Fury, which the Sun's guns do not: where none stands
  // within reach of the head, the Sun's guns come first, so no Generator is raised for a gun that
  // the Energy already there would not feed anyway.
  const furies = new Set(
    mine
      .filter(
        (b) =>
          world.def(b.type).group === 'battery'
          && Math.max(Math.abs(b.x - head.x), Math.abs(b.y - head.y)) <= GENERATOR_SPACING,
      )
      .map((b) => world.def(b.type).theme),
  );
  const unfed = (def: Readonly<UnitDef>) =>
    (def.theme ?? 'sun') !== 'sun' && !furies.has(def.theme);
  const shooters = known
    .filter(
      (def) =>
        def.dps > 0 && def.range > 0 && def.group !== 'fence' && (air || def.group !== 'anti-air'),
    )
    .sort(
      (a, b) =>
        Number(air && b.group === 'anti-air') - Number(air && a.group === 'anti-air')
        || Number(unfed(a)) - Number(unfed(b))
        // One that reaches as far as the enemy's guns, where there is one: it fires first.
        || Number(b.range >= outranged) - Number(a.range >= outranged)
        || Number((b.group === 'cannon') === preferLine)
          - Number((a.group === 'cannon') === preferLine)
        // The most damage for the Storm Power, not the dearest.
        || worth(b) - worth(a)
        || byId(a, b),
    );
  const facing = toward(head, target);
  let short = false;

  for (const def of shooters) {
    // Aimed at the enemy's Priest, a gun goes only where it reaches him: an archer within its
    // range of him, a cannon on his row or column; otherwise the move keeps the Storm Power and
    // the bridge goes on. A defence, or a gun bought with a hoard, stands wherever there is room.
    const fit = aims ? (x: number, y: number) => reachesAny(def, x, y, aims) : undefined;
    const spot = place(
      world,
      move,
      def,
      head,
      facesWhenLaid(def) ? facing : undefined,
      radius,
      fit,
    );

    if (spot.placed) {
      move.actions++;
      return true;
    }

    short ||= spot.noEnergy;

    // Only this gun reaches the enemy from here, and the Energy about the head is not what it takes.
    if (aims && spot.noEnergy && feed(world, move, def, head)) {
      return true;
    }
  }

  if (airBase()) {
    move.actions++;
    return true;
  }

  // No Energy at the head: a Generator there, or, where the head is too far from any Energy for
  // a Generator to be built, at the own ground nearest the target that is still within reach of
  // Energy, so the next one comes nearer. Only ever for a gun that is wanted, never ahead of it,
  // and never beside Energy that is already there: then the want was for a gun of another Fury.
  // One Generator a move at most, and no guns after it: its Energy comes once it stands.
  if (short) {
    carryEnergy(world, move, head);
  }

  return false;
}

/**
 * A Generator by the head for the Energy icon this gun lacks there: of the Fury it names, or the
 * side's own for one that takes any. One Generator a move.
 */
export function feed(
  world: WorldView,
  move: Move,
  gun: Readonly<UnitDef>,
  head: { x: number; y: number },
  radius = UNIT_RADIUS,
): boolean {
  const dark = energyIcons(world, move.me, gun, head.x, head.y).find(({ lit }) => !lit);
  // One that is still going up may be the Energy wanted: what it lights shows once it stands.
  const coming = world
    .buildingsOf(move.me)
    .some((b) => b.rising > 0 && gives(world, b, head, GENERATOR_SPACING));

  if (move.energized || !dark || coming) {
    return false;
  }

  const battery =
    dark.fury === 'sun'
      ? batteryFor(world, move.me)
      : batteries(world, move.me).find((def) => def.theme === dark.fury);

  move.energized =
    battery !== undefined && place(world, move, battery, head, undefined, radius).placed;
  move.actions += move.energized ? 1 : 0;
  return move.energized;
}

/**
 * Bring Energy toward `head` for a unit to stand there: a Generator at the head, or, where the
 * head is too far from any Energy for a Generator to be built, where the Energy ends on the way
 * back from the head over the own ground, so the next one comes nearer; and a stub piece off the
 * bridge there when no site is to be had. One Generator a move, never beside Energy that is
 * already there: a heap of them reaches no farther than one.
 */
export function carryEnergy(world: WorldView, move: Move, head: { x: number; y: number }): boolean {
  if (move.energized || powered(world, move.me, head, GENERATOR_SPACING)) {
    return false;
  }

  let laid = generator(world, move, head);

  if (!laid) {
    const site = energyEnd(world, move.me, head);
    laid = site ? generator(world, move, site) : false;
    const battery = batteryFor(world, move.me);

    // A stub costs no Storm Power: it is laid even before the Generator can be paid for, so the
    // site is ready when the Storm Power comes.
    if (!laid && site && battery) {
      const stub = stubFor(world, move, site, battery);

      if (stub) {
        drop(world, move, stub);
      }
    }
  }

  move.energized = laid;
  move.actions += laid ? 1 : 0;
  return laid;
}

/**
 * Whether a gun laid at (x, y) hits the mark, and facing which way: false if it does not, the
 * facing to lay it with if it is aimed when laid, undefined if it needs none. Measured as the guns
 * themselves do (rules/reach.ts).
 */
function reaches(
  def: Readonly<UnitDef>,
  x: number,
  y: number,
  mark: Mark,
): Facing | undefined | false {
  // A walker is hit a row over its cell as well, a building by the height of its type.
  const box = boxOf(mark, mark.height ?? (mark.fx === undefined ? 1 : 0));
  const facing = sideOf(def, x, y, mark);

  if (def.group === 'cannon') {
    return inLine(def, x, y, facing, mark, box) && facing;
  }

  if (!inCircle(def, x, y, def.range, box)) {
    return false;
  }

  // The Crossbow fires into an arc ahead of it, so it faces the mark; the rest turn or cover all
  // around them.
  return facesWhenLaid(def) ? inArc(def, x, y, facing, mark) && facing : undefined;
}

/** Whether a gun that stands reaches the mark: one that keeps the side it was laid facing only on
 * that side. */
export function covers(world: WorldView, b: View<Building>, mark: Mark): boolean {
  const def = world.def(b.type);
  const facing = reaches(def, b.x, b.y, mark);

  if (facing === false || facing === undefined || turns(b.type)) {
    return facing !== false;
  }

  return def.group === 'cannon' ? facing === b.facing : inArc(def, b.x, b.y, b.facing, mark);
}

/** The first of the marks a gun laid here reaches, with the facing for it; false if none. */
export function reachesAny(
  def: Readonly<UnitDef>,
  x: number,
  y: number,
  marks: readonly Mark[],
): Facing | undefined | false {
  for (const mark of marks) {
    const aim = reaches(def, x, y, mark);

    if (aim !== false) {
      return aim;
    }
  }

  return false;
}

/** Whether some shooter the AI knows could be laid about the head now, or once it has the Storm
 * Power and Energy, where it reaches one of the marks. */
export function anyFit(
  world: WorldView,
  move: Move,
  head: { x: number; y: number },
  marks: Mark[],
): boolean {
  const room = new Set<CommandError | null>([null, 'no storm power', 'not ready', 'no energy']);

  for (const def of knownShooters(world, move.me)) {
    for (const [x, y] of nearby(head, UNIT_RADIUS)) {
      if (
        reachesAny(def, x, y, marks) !== false
        && clearOfBridges(world, def, x, y, move)
        && room.has(world.canBuild({ player: move.me, type: def.id, x, y }))
      ) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Close the bridge head with a barrier: a second post in line with one that stands alone, or a
 * first post by the head. Posts of the AI's own Fury come first, the Sun Barricade after them.
 */
export function barrier(world: WorldView, move: Move, head: { x: number; y: number }): void {
  const player = world.players.get(move.me)!;
  const posts = world.buildingsOf(move.me).filter((b) => world.def(b.type).group === 'fence');
  const kinds = [...player.tech]
    .map((id) => world.defs.get(id))
    .filter((def): def is Readonly<UnitDef> => def?.group === 'fence')
    .sort(
      (a, b) => Number(b.theme === player.theme) - Number(a.theme === player.theme) || byId(a, b),
    );

  // Two posts of one kind on one row or column, in range of each other, make a barrier.
  const paired = (post: View<Building>) =>
    posts.some(
      (other) =>
        other !== post
        && other.type === post.type
        && (other.x === post.x || other.y === post.y)
        && distance(other.x, other.y, post.x, post.y) <= world.def(post.type).range,
    );
  const alone = posts.find((post) => !paired(post));

  if (alone) {
    const def = world.def(alone.type);

    for (let gap = Math.min(POST_GAP_MAX, def.range); gap >= POST_GAP_MIN; gap--) {
      for (const [dx, dy] of DIRS) {
        if (lay(world, move, def, alone.x + dx * gap, alone.y + dy * gap)) {
          return;
        }
      }
    }

    return;
  }

  if (posts.length < FENCE_POSTS && kinds[0]) {
    place(world, move, kinds[0], head);
  }
}

/** Lay a unit at exactly this cell, if the move can afford it and the cell is fit. */
export function lay(
  world: WorldView,
  move: Move,
  def: Readonly<UnitDef>,
  x: number,
  y: number,
): boolean {
  const command = { t: 'build', player: move.me, type: def.id, x, y } as const;

  // Nor on the cells of the piece laid this move, which canBuild does not see yet.
  if (
    def.cost > move.budget
    || move.laid.has(def.id)
    || world.canBuild(command) !== null
    || !clearOfBridges(world, def, x, y, move)
  ) {
    return false;
  }

  order(world, move, def, command);
  return true;
}

/** Add an order for a unit to the move, and keep its price and its cells from the rest of it. */
export function order(
  world: WorldView,
  move: Move,
  def: Readonly<UnitDef>,
  command: Extract<Command, { t: 'build' }>,
): void {
  move.commands.push(command);
  move.budget -= def.cost;
  move.laid.add(def.id);

  for (let fy = command.y; fy < command.y + def.footY; fy++) {
    for (let fx = command.x; fx < command.x + def.footX; fx++) {
      move.planned.add(world.at(fx, fy));
    }
  }
}

/** A Generator by the head, of the AI's own Fury first. */
function generator(world: WorldView, move: Move, head: { x: number; y: number }): boolean {
  const farther = (x: number, y: number) =>
    powered(world, move.me, { x, y }, GENERATOR_GAP) ? false : undefined;

  for (const def of batteries(world, move.me)) {
    if (place(world, move, def, head, undefined, UNIT_RADIUS, farther).placed) {
      return true;
    }
  }

  return false;
}

/** Where the Energy ends on the way to `head`: the first cell within GENERATOR_SPACING of a Temple or
 * a Generator, walking back from the head over the own ground. */
function energyEnd(
  world: WorldView,
  me: number,
  head: { x: number; y: number },
): { x: number; y: number } | null {
  const way = world.findPath(
    me,
    head.x,
    head.y,
    ([x, y]) =>
      world.owner[world.at(x, y)] === me && powered(world, me, { x, y }, GENERATOR_SPACING),
  );
  const end = way?.at(-1);
  return end ? { x: end[0], y: end[1] } : null;
}

/** Whether the centre of a cell lies within `range` cells of the centre of an own Temple or
 * Generator, one that is still going up as well. */
function powered(
  world: WorldView,
  me: number,
  at: { x: number; y: number },
  range: number,
): boolean {
  return world.buildingsOf(me).some((b) => gives(world, b, at, range));
}

/** Whether a building is a source of Energy within `range` cells. Measured as the energy rule
 * measures it, centre to centre with squared distances, and in half cells so that every value is an
 * integer and the result is the same everywhere. */
function gives(
  world: WorldView,
  b: View<Building>,
  at: { x: number; y: number },
  range: number,
): boolean {
  const def = world.def(b.type);
  const dx = 2 * b.x + b.fx - (2 * at.x + 1);
  const dy = 2 * b.y + b.fy - (2 * at.y + 1);
  const reach = 2 * range; // in half cells, like dx and dy
  return (def.cls === 'Energy' || def.group === 'battery') && dx * dx + dy * dy <= reach * reach;
}

/** Lay a unit at the first good spot around a centre, if this move can still afford it. */
export function place(
  world: WorldView,
  move: Move,
  def: Readonly<UnitDef>,
  head: { x: number; y: number },
  facing?: Facing,
  radius = UNIT_RADIUS,
  fit?: (x: number, y: number) => Facing | undefined | false,
): { placed: boolean; noEnergy: boolean } {
  let noEnergy = false;

  if (def.cost > move.budget || move.laid.has(def.id)) {
    return { placed: false, noEnergy };
  }

  const byPriest = PRIEST_BUILT.has(def.cls);
  // Out of the enemy's fire first, nearest first within that; under it only when nothing else.
  const cells = nearby(head, radius);
  const safe = (cell: [number, number]) =>
    !world.inside(cell[0], cell[1]) || move.threat[world.at(cell[0], cell[1])] === 0;
  const ordered = [...cells.filter(safe), ...cells.filter((cell) => !safe(cell))];

  for (const [x, y] of ordered) {
    // The Priest is not sent to raise anything under the enemy's guns.
    if (
      !clearOfBridges(world, def, x, y, move)
      || (byPriest && world.inside(x, y) && move.threat[world.at(x, y)]! > 0)
    ) {
      continue;
    }

    // Only a cell the unit is good for, facing the way it says: a gun from where it hits its mark.
    const aimed = fit ? fit(x, y) : facing;

    if (aimed === false) {
      continue;
    }

    const command = {
      t: 'build',
      player: move.me,
      type: def.id,
      x,
      y,
      ...(aimed === undefined ? {} : { facing: aimed }),
    } as const;
    const error = world.canBuild(command);

    if (error === null) {
      order(world, move, def, command);
      return { placed: true, noEnergy };
    }

    noEnergy ||= error === 'no energy';

    if (
      error === 'no storm power'
      || error === 'not ready'
      || error === 'no workshop'
      || error === 'not in production'
    ) {
      return { placed: false, noEnergy };
    }
  }

  return { placed: false, noEnergy };
}

/** A unit must not stand next to a bridge on the island it grows from, or it would cut the only
 * way onto the bridge. Off the bridge's end, in open sky, it may: the bridge cells stay free. */
export function clearOfBridges(
  world: WorldView,
  def: Readonly<UnitDef>,
  x0: number,
  y0: number,
  move: Move,
): boolean {
  // The ground is kept for what the Priest raises, and a transport walks off where it is laid.
  const keeps = !PRIEST_BUILT.has(def.cls) && !TRANSPORTS.has(def.cls);
  const workshop = (type: Readonly<UnitDef>) => type.cls === 'Production' && type.id !== OUTPOST;
  // A Workshop beside the first would leave a small island no room for the Altar.
  const second =
    workshop(def) && world.buildingsOf(move.me).some((b) => workshop(world.def(b.type)));
  const planned = {
    has: (cell: number) =>
      move.planned.has(cell)
      || (keeps && move.kept.has(cell))
      || (second && move.altarGround.has(cell)),
  };
  let sky = 0;
  let nearBridge = false;

  for (let y = y0; y < y0 + def.footY; y++) {
    for (let x = x0; x < x0 + def.footX; x++) {
      if (!world.inside(x, y) || planned.has(world.at(x, y))) {
        return false;
      }

      sky += world.terrain[world.at(x, y)] === Terrain.Sky ? 1 : 0;
      nearBridge ||= DIRS.some(
        ([dx, dy]) =>
          world.inside(x + dx, y + dy)
          && (isBridge(world.terrain[world.at(x + dx, y + dy)])
            || planned.has(world.at(x + dx, y + dy))),
      );
    }
  }

  return sky === def.footX * def.footY || !nearBridge;
}

/** The facing (N, E, S, W) that points most directly from one cell to another. */
function toward(from: { x: number; y: number }, to: { x: number; y: number }): Facing {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  let best = 0;
  let bestDot = -Infinity;

  for (let facing = 0; facing <= MAX_FACING; facing++) {
    const [fx, fy] = DIRS[facing]!;
    const dot = fx * dx + fy * dy;

    if (dot > bestDot) {
      best = facing;
      bestDot = dot;
    }
  }

  return best as Facing;
}
