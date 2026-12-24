/**
 * The units the original's computer lays: which is next, and the best of the sites by its bridge ends.
 */
import { takesSlot } from '../../rules/workshops.js';
import { energyIcons } from '../../rules/energy.js';
import { facesWhenLaid, turns } from '../../rules/aiming.js';
import { MAX_FACING, W, H, isBridge, DIRS, Terrain, type Facing } from '../../state.js';
import type { WorldView } from '../../view.js';
import { random } from '../memory.js';
import type { Cell, OriginalMemory } from './memory.js';
import {
  inWindow,
  SPARE,
  ready,
  draw,
  FACINGS,
  ROOM,
  isEmpty,
  middle,
  square,
  GENERATOR_REACH,
  homeOf,
  islandAbout,
  type Turn,
  type Known,
} from './turn.js';
import { marksOf, worthOf } from './worth.js';

/** The middle of two islands is the mean of so many sides. */
const SIDES_OF_BOTH = 4;
const MOST_SITES = 30;
const MOST_DRY = 500;

const GENERATOR_LEAST = 0.7;

/** How likely it is to do again what worked: the target is hated, or nothing is. */
const REPEAT_HATED = 0.8;
const REPEAT = 0.3;

/** The ways a straight cell of bridge leads, by the sides it joins on: north and south, or east and
 * west. */
const STRAIGHT: Readonly<Record<number, readonly number[]>> = { 5: [0, 2], 10: [MAX_FACING, 1] };

/* --------------------------------------------------------------------- units */

/** A place for a unit, the way it faces there and what it would shoot at. */
interface Site extends Cell {
  facing: Facing;
  target: number;
}

/**
 * Lay a unit (FUN_0040edf0). It goes round the types it has, each turned every way it can be, and
 * looks the whole field over for a place for one of them at a time; a place with something to do
 * there it takes, at a random one of the best. With no place it turns to the next, and the bridge
 * may take its move meanwhile. It lays none while its Priest is on his way to build.
 */
export function layUnit(turn: Turn): boolean {
  const { mind, me, world } = turn;
  const kinds = turn.known.filter((def) => layable(def) && inWindow(turn, def));

  if (!turn.temple || !kinds.length || (!turn.rich && turn.storm < turn.dearest + SPARE)) {
    return false;
  }

  const priest = world.priestOf(me);

  if (priest?.state === 'normal' && priest.goal === 'build' && priest.path.length > 0) {
    return false;
  }

  if (!kinds.some((def) => def.id === mind.plan?.type)) {
    mind.plan = repeats(turn) ?? nextPlan(turn, kinds);
  }

  if (!mind.plan) {
    return false;
  }

  const { type, facing } = mind.plan;
  const def = world.def(type);

  // It waits for the type, whether or not there is a place, and lets the bridge grow meanwhile.
  if (!ready(turn, def)) {
    return false;
  }

  mind.dry = mind.dry.filter((spot) => !powered(world, me, world.def(spot.type), spot.x, spot.y));
  mind.plan = null;
  const { best, sites } = scan(turn, def, facing, bridgeSites(turn));

  if (!sites.length) {
    noSite(turn, def);
    return false;
  }

  if (turn.storm < def.cost) {
    return false;
  }

  const site = sites[draw(turn, sites.length)]!;
  mind.last = { type, facing, target: site.target };
  mind.lastTarget = turn.options.concentrate === false ? null : site.target;
  turn.commands.push({
    t: 'build',
    player: me,
    type,
    x: site.x,
    y: site.y,
    facing: site.facing,
  });
  turn.say(`${def.name} at ${site.x},${site.y}, worth ${best}, one of ${sites.length}`);
  return true;
}

/** A unit it goes round to lay: neither a transport nor a barrier's post, nor what the Priest
 * builds. */
function layable(def: Known): boolean {
  return takesSlot(def) && !def.cls.includes('Transport') && def.group !== 'fence';
}

function facingsOf(def: Known): readonly Facing[] {
  return facesWhenLaid(def) && !turns(def.id) ? FACINGS : [0];
}

/** The next of the types, or the same turned a quarter further; a blocker, once a building was shot
 * at, and no Generator while another is being laid (FUN_0040aeb0). */
function nextPlan(turn: Turn, kinds: readonly Known[]): { type: string; facing: Facing } | null {
  const { mind, world, me } = turn;
  const blocker = mind.wantsBlocker && kinds.some((def) => def.group === 'blocker');
  const laying = world.buildingsOf(me, 'battery').some((b) => b.rising > 0);
  mind.wantsBlocker = false;

  for (let tries = kinds.length * FACINGS.length; tries > 0; tries--) {
    const { def, facing } = turned(mind, kinds);

    if (blocker ? def.group === 'blocker' : !(laying && def.group === 'battery')) {
      return { type: def.id, facing };
    }
  }

  return null;
}

function turned(mind: OriginalMemory, kinds: readonly Known[]): { def: Known; facing: Facing } {
  const at = ((mind.type % kinds.length) + kinds.length) % kinds.length;
  const def = kinds[at]!;
  const facings = facingsOf(def);
  const facing = facings.includes(mind.facing) ? mind.facing : 0;

  if (facing < facings.length - 1) {
    mind.facing = (facing + 1) as Facing;
  } else {
    mind.facing = 0;
    mind.type = at + 1;
  }

  return { def, facing };
}

/** What it laid last, if it means to lay it again: `REPEAT_SUCCESSFUL_DROPS`. */
function repeats(turn: Turn): { type: string; facing: Facing } | null {
  const { mind, world } = turn;
  const { last } = mind;
  mind.last = null;

  if (!last || turn.options.repeat === false || !world.entities.has(last.target)) {
    return null;
  }

  const others = mind.hated.size > 0;
  const chance = mind.hated.has(last.target) ? REPEAT_HATED : REPEAT;

  if (others && chance !== REPEAT_HATED) {
    return null;
  }

  return random(turn.memory) < chance ? { type: last.type, facing: last.facing } : null;
}

/** A free place beyond the end of a bridge: the cell of the end and the way out of it. */
export interface End extends Cell {
  dir: number;
}

/** The ends of straight bridge with three free cells beyond them (FUN_0040aa40). */
function bridgeSites(turn: Turn): End[] {
  const { world, joined } = turn;
  const ends: End[] = [];

  for (let i = 0; joined && i < W * H; i++) {
    if (joined[i] !== 1 || !isBridge(world.terrain[i])) {
      continue;
    }

    const x = i % W;
    const y = Math.floor(i / W);
    const dir = STRAIGHT[world.links[i]!]?.find((way) => {
      const [dx, dy] = DIRS[way]!;
      return Array.from({ length: ROOM }, (_, k) => k + 1).every((k) =>
        isEmpty(world, x + dx * k, y + dy * k),
      );
    });

    if (dir !== undefined) {
      ends.push({ x, y, dir });
    }
  }

  return ends;
}

/** Every place for the unit that is worth the most (FUN_0040ab90): beyond the ends of its bridges
 * and, once its Workshops stand, on its own ground and its allies' as well. */
function scan(
  turn: Turn,
  def: Known,
  facing: Facing,
  ends: readonly End[],
): { best: number; sites: Site[] } {
  const { world, me, mind, joined } = turn;
  const found: { best: number; sites: Site[] } = { best: 1, sites: [] };
  const ruled = marksOf(turn);

  const weigh = (x: number, y: number) => {
    const why = world.canBuild({ player: me, type: def.id, x, y, facing });

    if (why !== null && why !== 'no energy' && why !== 'not ready' && why !== 'no storm power') {
      return;
    }

    const [worth, target] = worthOf(turn, def, facing, x, y, ruled);

    if (worth < found.best) {
      return;
    }

    if (!powered(world, me, def, x, y)) {
      if (mind.dry.length < MOST_DRY && !mind.dry.some((d) => d.x === x && d.y === y)) {
        mind.dry.push({ x, y, type: def.id });
      }

      return;
    }

    if (worth > found.best) {
      found.best = worth;
      found.sites = [];
    }

    if (found.sites.length < MOST_SITES) {
      found.sites.push({ x, y, facing, target });
    } else {
      found.sites[draw(turn, MOST_SITES)] = { x, y, facing, target };
    }
  };

  for (const end of ends) {
    weigh(...besideEnd(turn, def, end));
  }

  for (let i = 0; turn.rich && joined && i < W * H; i++) {
    if (
      joined[i] === 1
      && world.terrain[i] === Terrain.Island
      && !world.occupant[i]
      && world.owner[i] !== 0
      && !world.hostile(me, world.owner[i]!)
    ) {
      weigh(i % W, Math.floor(i / W));
    }
  }

  return found;
}

/** The first cell of a unit laid beyond the end of a bridge, anywhere along the end. */
function besideEnd(turn: Turn, def: Known, end: End): [number, number] {
  const [dx, dy] = DIRS[end.dir]!;
  const aside = (size: number) => -draw(turn, size);
  return dx === 0
    ? [end.x + aside(def.footX), dy < 0 ? end.y - def.footY : end.y + 1]
    : [dx < 0 ? end.x - def.footX : end.x + 1, end.y + aside(def.footY)];
}

/** Whether the side's Temples and Generators give the unit all the Energy it needs there. */
function powered(world: WorldView, me: number, def: Known, x: number, y: number): boolean {
  return energyIcons(world, me, def, x, y).every(({ lit }) => lit);
}

/** No place for a unit anywhere. For a Generator it makes one up, half way from its last one to
 * the place that lacks Energy (FUN_0040e8c0); for the rest it picks one of eight points about the
 * two islands to bring a Generator to (FUN_0040b1b0). */
function noSite(turn: Turn, def: Known): void {
  const { mind, world, me } = turn;

  if (def.group !== 'battery') {
    encircle(turn);
    return;
  }

  const sources = world.buildingsOf(me).filter((b) => world.def(b.type).group === 'battery');

  if (!sources.length) {
    addDry(turn, middle(turn.temple!), def);
    return;
  }

  let near: { from: Cell; to: Cell; far: number } | null = null;

  for (const b of sources) {
    for (const spot of mind.dry) {
      const from = middle(b);
      const far = Math.abs(spot.x - from.x) + Math.abs(spot.y - from.y);

      if (!near || far < near.far) {
        near = { from, to: spot, far };
      }
    }
  }

  const point = near ? skyNear(world, near.from, near.to) : null;

  if (point && Math.sqrt(square(point, near!.from)) > GENERATOR_REACH * GENERATOR_LEAST) {
    addDry(turn, point, def);
    aimAtDry(turn, point);
  }

  if (!mind.dryAim) {
    encircle(turn);
  }
}

/** Open sky nearest the middle of the way between two points, looked for along the way. */
function skyNear(world: WorldView, from: Cell, to: Cell): Cell | null {
  const steps = Math.max(1, Math.round(Math.sqrt(square(from, to))));
  const at = (k: number): Cell => ({
    x: Math.round(from.x + ((to.x - from.x) * k) / steps),
    y: Math.round(from.y + ((to.y - from.y) * k) / steps),
  });
  const half = Math.round(steps / 2);

  for (let k = 0; k <= half; k++) {
    for (const cell of [at(half + k), at(half - k)]) {
      if (isEmpty(world, cell.x, cell.y)) {
        return cell;
      }
    }
  }

  return null;
}

function addDry(turn: Turn, at: Cell, def: Known): void {
  const { dry } = turn.mind;

  if (dry.length < MOST_DRY && !dry.some((d) => d.x === at.x && d.y === at.y)) {
    dry.push({ x: at.x, y: at.y, type: def.id });
  }
}

function aimAtDry(turn: Turn, at: Cell): void {
  turn.mind.dryAim = at;

  if (turn.mind.aim === 'dry') {
    turn.mind.goal = null;
    turn.mind.head = null;
  }
}

/** `ENCIRCLE_ENEMY_ISLAND`: the bridge goes for one of eight points about the two islands. */
function encircle(turn: Turn): void {
  const { mind, world } = turn;
  const battery = turn.known.find((def) => def.group === 'battery');

  if (turn.options.encircle === false || !turn.hisTemple || !battery || mind.dryAim) {
    return;
  }

  const own = homeOf(turn)!;
  const his = islandAbout(world, turn.hisTemple);
  const centreX = (own.x0 + own.x1 + his.x0 + his.x1) / SIDES_OF_BOTH;
  const centreY = (own.y0 + own.y1 + his.y0 + his.y1) / SIDES_OF_BOTH;
  const points: [number, number][] = [
    [centreX, his.y0],
    [centreX, his.y1],
    [his.x0, centreY],
    [his.x1, centreY],
    [his.x0, his.y0],
    [his.x1, his.y0],
    [his.x0, his.y1],
    [his.x1, his.y1],
  ];
  const [x, y] = points[draw(turn, points.length)]!;
  const at = { x: Math.round(x), y: Math.round(y) };
  addDry(turn, at, battery);
  mind.dryAim = at;
  turn.say(`no place for a unit: the bridge goes about the enemy, by ${at.x},${at.y}`);
}
