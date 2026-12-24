import type { Command, CommandError } from '../commands.js';
import {
  isGround,
  Terrain,
  centreOf,
  DIRS,
  type Building,
  type Transport,
  type Priest,
} from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { captiveOf } from './ritual.js';

const RELEASE_SEARCH_RADIUS = 16;

function ownAltar(world: World, owner: number): Building | undefined {
  return world.buildingsOf(owner).find((b) => world.def(b.type).cls === 'Altar' && b.rising === 0);
}

function stop(t: Transport): void {
  t.goal = 'idle';
  t.target = null;
}

/** Whether a transport has an enemy Priest in its hands. */
export function holdsCaptive(world: WorldView, t: DeepReadonly<Transport>): boolean {
  const cargo = t.carrying === null ? undefined : world.entities.get(t.carrying);
  return cargo?.kind === 'priest' && world.hostile(cargo.owner, t.owner);
}

/** Nearest free ground cell, scanning rings in row-major order so the result is deterministic. */
function freeCellNear(world: World, x: number, y: number): [number, number] {
  for (let r = 0; r <= RELEASE_SEARCH_RADIUS; r++) {
    for (let cy = y - r; cy <= y + r; cy++) {
      for (let cx = x - r; cx <= x + r; cx++) {
        if (Math.max(Math.abs(cx - x), Math.abs(cy - y)) !== r || !world.inside(cx, cy)) {
          continue;
        }

        const i = world.at(cx, cy);

        if (isGround(world.terrain[i]) && !world.occupant[i] && !world.priestAt(cx, cy)) {
          return [cx, cy];
        }
      }
    }
  }

  throw new Error(`No free cell near ${x},${y}`);
}

/** "The Priest will be fully healed and un-paralyzed when released by the Transport." He stands
 * where he was held, or on the free cell nearest to it. */
export function releasePriest(world: World, p: Priest, x: number, y: number): void {
  setFree(world, p, freeCellNear(world, x, y));
}

export function setFree(world: World, p: Priest, [x, y]: readonly [number, number]): void {
  p.state = 'normal';
  p.hp = p.hpMax;
  p.carriedBy = null;
  p.chainedAt = null;
  p.runes = 0;
  p.runeTimer = 0;
  p.path = [];
  p.move = 0;
  p.x = x;
  p.y = y;
  world.emit({ what: 'released', who: p.owner, data: { priest: p.id } });
}

export function capturePriest(
  world: World,
  c: Extract<Command, { t: 'capturePriest' }>,
): CommandError | null {
  const t = world.entities.get(c.transport);
  const p = world.entities.get(c.target);

  // The captive it holds it is sent with to the Altar.
  if (
    t?.kind === 'transport'
    && t.owner === c.player
    && p?.kind === 'priest'
    && t.carrying === p.id
    && world.hostile(p.owner, c.player)
  ) {
    const altar = ownAltar(world, c.player);
    const path = altar && wayToCentre(world, t, altar);

    if (!altar || !path) {
      return altar ? 'no path' : 'no altar';
    }

    t.path = path;
    t.goal = 'altar';
    t.target = altar.id;
    return null;
  }

  // A Transport cannot carry its owner's Priest, nor a Priest together with a Storm Crystal.
  if (
    !t
    || t.kind !== 'transport'
    || t.owner !== c.player
    || t.carrying !== null
    || !p
    || p.kind !== 'priest'
    || p.owner === c.player
    || p.invisible > 0 // "nothing can be targeted or picked up while it is invisible"
  ) {
    return 'bad target';
  }

  // A mission with `allowAnyCapture` lets a friendly Priest be picked up as he stands: "bring me to
  // safety by dropping me on your island".
  if (!world.hostile(p.owner, c.player)) {
    if (!world.anyCapture || (p.state !== 'normal' && p.state !== 'down')) {
      return 'bad target';
    }
  } else if (p.state !== 'down') {
    // No Altar is asked for: tutorial 4 has the captive picked up first and the Altar built after.
    return 'target not incapacitated';
  }

  const path = world.wayOnto(t, p);

  if (!path) {
    return 'no path';
  }

  t.path = path;
  t.goal = 'capture';
  t.target = p.id;
  return null;
}

/** A friendly Priest set down on the island of whoever carried him is saved: "bring me to safety
 * by dropping me on your island". */
export function hail(world: World, by: number, p: Priest, x: number, y: number): void {
  const home = world.terrain[world.at(x, y)] === Terrain.Island && world.isOwnGround(by, x, y);

  if (home && !world.hostile(by, p.owner) && by !== p.owner) {
    world.emit({ what: 'saved', who: by, data: { priest: p.id, owner: p.owner } });
  }
}

/** Transport reached the priest it was sent for. */
export function arriveAtPriest(world: World, t: Transport): void {
  const p = t.target === null ? undefined : world.entities.get(t.target);
  const friend = p?.kind === 'priest' && !world.hostile(p.owner, t.owner);
  stop(t);

  // A priest that regenerated above half of his Hit Points resists being captured.
  if (
    !p
    || p.kind !== 'priest'
    || (friend ? p.state !== 'normal' && p.state !== 'down' : p.state !== 'down')
    || Math.abs(p.x - t.x) + Math.abs(p.y - t.y) > 1
  ) {
    return;
  }

  // He is picked up at once. The carrier then stands and holds him until it is sent on: only for
  // crystals does it know the way by itself (FUN_0042bb00).
  p.state = 'carried';
  p.carriedBy = t.id;
  p.path = [];
  t.carrying = p.id;
  world.emit({ what: 'captured', who: t.owner, data: { priest: p.id } });
}

/** The finished Altar, its player's own or an ally's, whose centre is (x, y): a captive brought
 * there is chained (FUN_0042ba90). */
export function friendlyAltarAt(
  world: World,
  player: number,
  x: number,
  y: number,
): Building | undefined {
  const altar = world.building(world.occupant[world.at(x, y)]!);

  if (
    !altar
    || world.def(altar.type).cls !== 'Altar'
    || altar.rising > 0
    || world.hostile(altar.owner, player)
  ) {
    return undefined;
  }

  const [cx, cy] = centreOf(altar);
  return x === cx && y === cy ? altar : undefined;
}

/** The way of a carrier to the centre of an Altar. */
function wayToCentre(
  world: World,
  t: Transport,
  altar: DeepReadonly<Building>,
): [number, number][] | null {
  const [cx, cy] = centreOf(altar);
  return world.wayOf(t, ([x, y]) => x === cx && y === cy);
}

/** Transport carrying a priest reached the end of its way to the altar. */
export function arriveAtAltar(world: World, t: Transport): void {
  const p = t.carrying === null ? undefined : world.entities.get(t.carrying);

  if (!p || p.kind !== 'priest') {
    throw new Error(`Missing captive for transport ${t.id}`);
  }

  const altar = friendlyAltarAt(world, t.owner, t.x, t.y);
  const reached = altar?.id === t.target;
  stop(t);

  // The Altar is gone or the way to it was cut: he is held where the carrier stands.
  if (!altar || !reached) {
    return;
  }

  if (!captiveOf(world, altar.id)) {
    p.state = 'chained';
    p.carriedBy = null;
    p.chainedAt = altar.id;
    [p.x, p.y] = [t.x, t.y];
    t.carrying = null;
    world.emit({ what: 'chained', who: t.owner, data: { priest: p.id, altar: altar.id } });
  }

  stepAside(world, t);
}

/** Cells one goes off the Altar once he has been there. */
const ASIDE = 5;

/** A carrier does not stay on the Altar, whether it left its captive there or not, nor does a
 * captive who got free: they go five cells off, up, down, left or right as the way is and chance
 * has it (FUN_0042b1e0). */
export function stepAside(world: World, t: Transport | Priest): void {
  const first = world.rng.int(DIRS.length);

  for (let i = 0; i < DIRS.length; i++) {
    const [dx, dy] = DIRS[(first + i) % DIRS.length]!;
    const [x, y] = [t.x + dx * ASIDE, t.y + dy * ASIDE];
    const way = world.inside(x, y)
      ? world.wayOf(t, (cell) => cell[0] === x && cell[1] === y)
      : null;

    if (way) {
      t.path = way;
      return;
    }
  }
}
