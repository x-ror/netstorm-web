import { WHIRLIGIG, DUST_DEVIL, MAN_O_WAR } from '../unit-types.js';
import type { World } from '../world.js';
import { flies, type UnitDef } from '../defs.js';
import {
  TPS,
  WEAR_CRACKED,
  Terrain,
  W,
  H,
  isBridge,
  type Building,
  type Entity,
  type Flyer,
} from '../state.js';
import { damage } from './damage.js';
import { targetable } from './aiming.js';
import { FLYER_SCALE } from './reach.js';

type Point = readonly [number, number];

/** Where a flyer keeps from the middle of its base and of its target, in hundredths of a cell. */
interface Flight {
  /** When it has just left its base. */
  start: Point;
  /** Over its base, with nothing to strike or to refuel. */
  home: Point;
  /** Over its target. */
  strike: Point;
}

// From flyer.cpp of netstorm.game 10.82 and the help.
/* biome-ignore-start lint/style/noMagicNumbers: offsets read from the original */
/**
 * The board has no height: a flyer truly is as far north of what it is over as it is drawn above it,
 * and there guns find it. FUN_0046e060 and FUN_0046e4f0 launch it, the methods of its type from
 * 0x4709b0, 0x470d10 and 0x471090 hold the rest.
 */
const FLIGHTS: Readonly<Record<string, Flight>> = {
  [WHIRLIGIG]: { start: [195, -150], home: [200, -250], strike: [200, -400] },
  [MAN_O_WAR]: { start: [100, -50], home: [100, 0], strike: [100, 0] },
};
/** Several flyers over one target spread out, in the order they took it: to a cell north of their
 * place, and to a cell west and east of it a cell south (the table at 0x5fcc84). A lone one is the
 * first of them; over a target of a single cell it keeps to its place (FUN_0046b930). */
const SPREAD: readonly Point[] = [
  [0, -100],
  [-100, 100],
  [100, 100],
];
/** From a Man o' War to the middle of the ground it hunts (FUN_0046c890). */
const PROWL: Point = [-150, 50];
/* biome-ignore-end lint/style/noMagicNumbers: see above */
const NONE: Point = [0, 0];
/** A Dust Devil spins on the ground itself. */
const GROUNDED: Flight = { start: NONE, home: NONE, strike: NONE };
/** The flyer each air base makes. */
const FLYER_OF: Readonly<Record<string, string>> = {
  sunaviary: WHIRLIGIG,
  windaviary: DUST_DEVIL,
  rainaviary: MAN_O_WAR,
};
/* biome-ignore-start lint/style/noMagicNumbers: timings read from the original */
/** Seconds a base takes to send up a flyer once it has none: the length of its animation. The
 * windows of a Whirlibase flicker for 6 s, then the Whirligig rises for 3 s (FUN_0046e060). */
const LAUNCH_SECONDS: Readonly<Record<string, number>> = {
  sunaviary: 9,
  windaviary: 6, // the Dust Devil forms after 4 s and spins up for 2 s more
  rainaviary: 2.4,
};
/** Seconds a Whirligig stands on its base to refuel: the flicker of the windows alone. */
const REFUEL_SECONDS = 6;
/** Its bar is full a second before that (FUN_0046bbf0; seen in the game). */
const FILL_SECONDS = 5;
/** Seconds between strikes: a Whirligig's bombs, a Man o' War's bolt once in its 16 frames. */
const STRIKE_SECONDS: Readonly<Record<string, number>> = { [WHIRLIGIG]: 2, [MAN_O_WAR]: 1.6 };
/** The Dust Devil's life in its data counts the two seconds it spins up on its base. */
const SPIN_UP_SECONDS = 2;
/** "It will continue on with an additional fifteen seconds added to its remaining life span." */
const FEAST_SECONDS = 15;
/** Seconds before a flyer that found nothing to strike looks again. */
const SEARCH_SECONDS = 5;
/** A flyer hunts one cell further than the range in its data. */
const EXTRA_RANGE = 1;
/** "Nothing can ever be targeted by more than three Aerial Attackers at once, and Ground
 * Transports are only targeted by one": the original gives one to anything a single cell big. */
const ATTACKERS_ON_UNIT = 1;
const ATTACKERS_ON_BUILDING = 3;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** Cells around the middle of an air base within which its flyer hunts, or null for anything that
 * sends up no flyer. A Man o' War looks around itself, but it hovers over its base between kills. */
export function huntRadius(base: string, def: (type: string) => Readonly<UnitDef>): number | null {
  const flyer = FLYER_OF[base];
  return flyer ? def(flyer).range + EXTRA_RANGE : null;
}

/** Ticks a flyer of this type stays in the air. */
export function flightTicks(def: UnitDef): number {
  return (def.lifeSpan - (def.id === DUST_DEVIL ? SPIN_UP_SECONDS : 0)) * TPS;
}

/** "Each time a Whirligig is destroyed, its home base will make a new one": a built base with no
 * flyer of its own in the air sends one up. */
export function tickAirBase(world: World, b: Building): void {
  const type = FLYER_OF[b.type];

  if (!type || b.hp <= 0 || b.rising > 0) {
    return;
  }

  for (const e of world.entities.values()) {
    if (e.kind === 'flyer' && e.home === b.id) {
      b.cooldown = 0;
      return;
    }
  }

  // An air base has no gun, so its cooldown is free to count the launch up.
  b.cooldown++;

  if (b.cooldown >= Math.round(LAUNCH_SECONDS[b.type]! * TPS)) {
    b.cooldown = 0;
    world.spawnFlyer(type, b.owner, b);
  }
}

/** A point so far from another, in hundredths of a cell, and still on the board. */
function off(at: Point, by: Point): [number, number] {
  const keep = (v: number, size: number) =>
    Math.min(Math.max(v, FLYER_SCALE), (size - 1) * FLYER_SCALE);
  return [keep(at[0] + by[0], W), keep(at[1] + by[1], H)];
}

function flightOf(type: string): Flight {
  return FLIGHTS[type] ?? GROUNDED;
}

/** Where a flyer of this type is when it has just gone up from a base or a caster with this
 * middle. */
export function launchSpot(type: string, from: Point): [number, number] {
  return off(from, flightOf(type).start);
}

/** The cell a flyer is in: its place is the far corner of its own cell. */
export function cellOf(at: number): number {
  return Math.ceil(at / FLYER_SCALE) - 1;
}

/** From the middle of a target to a flyer of this type that strikes it, in cells. */
export function strikeHeight(type: string): Point {
  const [east, south] = flightOf(type).strike;
  return [east / FLYER_SCALE, south / FLYER_SCALE];
}

/** The middle of an entity, in hundredths of a cell. */
function middle(e: Entity): Point {
  if (e.kind === 'flyer') {
    return [e.px - FLYER_SCALE / 2, e.py - FLYER_SCALE / 2];
  }

  const width = e.kind === 'building' ? e.fx : 1;
  const height = e.kind === 'building' ? e.fy : 1;
  return [
    e.x * FLYER_SCALE + (width * FLYER_SCALE) / 2,
    e.y * FLYER_SCALE + (height * FLYER_SCALE) / 2,
  ];
}

function distance(a: Point, b: Point): number {
  return Math.round(Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2));
}

/** The point a flyer hunts around: a Man o' War itself, the others where they were launched. */
function ground(f: Flyer): Point {
  return f.type === MAN_O_WAR ? [f.px + PROWL[0], f.py + PROWL[1]] : [f.hx, f.hy];
}

/** How far a flyer keeps from its place over a target for the others that took it before. */
function apart(world: World, f: Flyer, target: Entity): Point {
  if (target.kind !== 'building' || target.fx * target.fy === 1) {
    return NONE;
  }

  let before = 0;

  for (const e of world.entities.values()) {
    if (
      e.kind === 'flyer'
      && e.target === target.id
      && (e.since < f.since || (e.since === f.since && e.id < f.id))
    ) {
      before++;
    }
  }

  return SPREAD[before] ?? NONE;
}

/** Where a flyer strikes a target from. */
function over(world: World, f: Flyer, target: Entity): Point {
  const [east, south] = flightOf(f.type).strike;
  const [aside, down] = apart(world, f, target);
  return off(middle(target), [east + aside, south + down]);
}

/** Where a flyer waits over its base, and a Whirligig refuels. */
function berth(f: Readonly<Flyer>): Point {
  return off([f.hx, f.hy], flightOf(f.type).home);
}

function reach(world: World, f: Flyer): number {
  return (world.def(f.type).range + EXTRA_RANGE) * FLYER_SCALE;
}

/** Whether as many flyers as may be are after the target and nearer to it than this one: the nearer
 * comer takes the place of one still on its way (FUN_0046b660, FUN_0046b7c0). */
function crowded(world: World, f: Flyer, target: Entity): boolean {
  const single = target.kind !== 'building' || (target.fx === 1 && target.fy === 1);
  const most = single ? ATTACKERS_ON_UNIT : ATTACKERS_ON_BUILDING;
  const at = middle(target);
  const mine = distance(middle(f), at);
  let nearer = 0;

  for (const e of world.entities.values()) {
    if (e.kind === 'flyer' && e.target === target.id && distance(middle(e), at) < mine) {
      nearer++;
    }
  }

  return nearer >= most;
}

function prey(world: World, f: Flyer, e: Entity): boolean {
  // Flyers strike the ground only, and "a Whirligig will never target a Transport".
  if (e.kind === 'flyer' || ('type' in e && flies(world.def(e.type))) || !targetable(world, f, e)) {
    return false;
  }

  if (f.type === WHIRLIGIG && e.kind !== 'building') {
    return false;
  }

  return distance(ground(f), middle(e)) <= reach(world, f);
}

/** The nearest prey with room for one more attacker. "The Man o' War prefers to attack Ground
 * Transports, but if none are available it will strike at the nearest unit." */
function pick(world: World, f: Flyer): Entity | null {
  let best: Entity | null = null;
  let bestScore = Infinity;

  // ponytail: scans every entity for each flyer without a target; index by cell if flyers get many.
  for (const e of world.entities.values()) {
    if (!prey(world, f, e) || crowded(world, f, e)) {
      continue;
    }

    const favoured = f.type === MAN_O_WAR && e.kind !== 'transport' ? reach(world, f) : 0;
    const score = distance(ground(f), middle(e)) + favoured;

    if (score < bestScore) {
      best = e;
      bestScore = score;
    }
  }

  return best;
}

/** Fly towards a point at the flyer's speed; true once it is there. */
function fly(world: World, f: Flyer, to: Point): boolean {
  const step = Math.round((world.def(f.type).speed * FLYER_SCALE) / TPS);
  const left = distance([f.px, f.py], to);

  if (left <= step) {
    [f.px, f.py] = to;
  } else {
    f.px += Math.round(((to[0] - f.px) * step) / left);
    f.py += Math.round(((to[1] - f.py) * step) / left);
  }

  f.x = cellOf(f.px);
  f.y = cellOf(f.py);
  return left <= step;
}

function strikeTicks(type: string): number {
  return Math.round(STRIKE_SECONDS[type]! * TPS) - 1;
}

/** A hit of a flyer carries its damage rate times the time since its last one, as a gun's does, or
 * since it came up to its target (FUN_0046cda0): the first is due a whole interval after that. */
function strike(world: World, f: Flyer, target: Entity): void {
  if (f.cooldown > 0) {
    f.cooldown--;
    return;
  }

  const def = world.def(f.type);
  f.cooldown = strikeTicks(f.type);
  damage(world, f.owner, target, def.dps * STRIKE_SECONDS[f.type]!, undefined, true);

  // "If it kills something other than a shooter the Storm Power released nourishes the Man o' War."
  const shooter = target.kind === 'building' && world.def(target.type).dps > 0;

  if (f.type === MAN_O_WAR && 'hp' in target && target.hp <= 0 && !shooter) {
    f.life = Math.min(f.life + FEAST_SECONDS * TPS, flightTicks(def));
  }
}

/** The Dust Devil hurts every enemy on the cell it is over and "cracks bridge when it passes". */
function sweep(world: World, f: Flyer): void {
  const i = world.at(f.x, f.y);
  const amount = world.def(f.type).dps / TPS;
  const under: Entity[] = [...world.transportsAt(f.x, f.y)];
  const standing = world.entities.get(world.occupant[i] ?? 0);
  const priest = world.priestAt(f.x, f.y);

  if (standing) {
    under.push(standing);
  }

  if (priest) {
    under.push(priest);
  }

  for (const e of under) {
    if (targetable(world, f, e) && !('type' in e && flies(world.def(e.type)))) {
      damage(world, f.owner, e, amount, undefined, true);
    }
  }

  // Any bridge cracks under it, hard bridge as well, and has four steps of wear left (FUN_004220a0).
  const cracked = world.terrain[i] === Terrain.CrackedBridge && world.wear[i] === WEAR_CRACKED;

  if (isBridge(world.terrain[i]) && !cracked) {
    world.terrain[i] = Terrain.CrackedBridge;
    world.wear[i] = WEAR_CRACKED;
    world.invalidateTerrain();
  }
}

/** A Whirligig that came home stands there until it is refuelled and whole, and takes off again
 * (FUN_0046cda0). Its cooldown is free to count the time: it strikes nothing meanwhile. */
function refuel(world: World, f: Flyer): void {
  f.cooldown++;

  if (f.cooldown >= REFUEL_SECONDS * TPS) {
    f.cooldown = 0;
    f.returning = false;
    f.hp = f.hpMax;
    f.life = flightTicks(world.def(f.type));
  }
}

/** Whether this flyer stands on its base to refuel. */
export function refuelling(f: Readonly<Flyer>): boolean {
  const [x, y] = berth(f);
  return f.returning && f.px === x && f.py === y;
}

/** The share a flyer has left of its time in the air. A Whirligig on its way home has none, and on
 * its base it is given it back. */
export function fuelOf(f: Readonly<Flyer>, def: Readonly<UnitDef>): number {
  if (f.returning) {
    return refuelling(f) ? Math.min(1, f.cooldown / (FILL_SECONDS * TPS)) : 0;
  }

  return Math.min(1, f.life / flightTicks(def));
}

/** Send a Whirligig home to refuel. */
function turnBack(f: Flyer): void {
  f.returning = true;
  f.target = null;
  f.cooldown = 0;
}

/** What the flyer goes for: the target it has, or another once that is gone. When there is none
 * it looks again in five seconds, which its cooldown counts: it strikes nothing meanwhile
 * (FUN_0046cda0). */
function chase(world: World, f: Flyer): Entity | undefined {
  const held = f.target === null ? undefined : world.entities.get(f.target);

  if (held && prey(world, f, held) && !('hp' in held && held.hp <= 0) && !crowded(world, f, held)) {
    return held;
  }

  if (f.target === null && f.cooldown > 0) {
    f.cooldown--;
    return undefined;
  }

  const found = pick(world, f) ?? undefined;
  f.target = found?.id ?? null;
  f.since = world.tick;

  if (!found) {
    f.cooldown = SEARCH_SECONDS * TPS - 1;
  }

  return found;
}

export function tickFlyer(world: World, f: Flyer): void {
  const base = f.home === null ? undefined : world.entities.get(f.home);
  const home = base?.kind === 'building' && base.hp > 0;
  const full = flightTicks(world.def(f.type));

  // A Whirligig burns no fuel over its base until it takes its first target. On its way home it has
  // no time left to count down.
  if (f.type !== WHIRLIGIG || !home || f.target !== null || f.life < full) {
    f.life = Math.max(0, f.life - 1);
  }

  // A Whirligig goes home to refuel. Without a base it has "no place to refuel"; the others
  // simply live their time.
  if (f.life <= 0 && f.type === WHIRLIGIG && home && !f.returning) {
    turnBack(f);
  }

  if (f.hp <= 0 || (f.life <= 0 && !f.returning) || (f.returning && !home)) {
    world.entities.delete(f.id);
    return;
  }

  if (f.returning) {
    if (fly(world, f, berth(f))) {
      refuel(world, f);
    }

    return;
  }

  const target = chase(world, f);

  // With nothing left to strike a Whirligig refuels at once instead of spending the rest.
  if (!target && f.type === WHIRLIGIG && home && f.life < full) {
    turnBack(f);
  }

  // With nothing to strike it waits over the spot it was launched from.
  const there = fly(world, f, target ? over(world, f, target) : berth(f));

  if (f.type === DUST_DEVIL) {
    sweep(world, f);
  } else if (target && there) {
    strike(world, f, target);
  } else if (target) {
    f.cooldown = strikeTicks(f.type);
  }
}
