/**
 * What stands on each side as the computer reads it: its own Temple, Priest and units, the units it
 * knows, and the enemy's Priest and guns.
 */
import { ALTAR } from '../../unit-types.js';
import { PRIEST_BUILT, flies, type UnitDef } from '../../defs.js';
import { Terrain, isBridge, type Priest, type Entity, type Building } from '../../state.js';
import type { WorldView } from '../../view.js';
import {
  UNIT_RADIUS,
  distance,
  byId,
  type Move,
  type View,
  type Mark,
  type Target,
} from './move.js';

/** Cells from the enemy Temple within which the bridge head grows a shooter every move (invented). */
const ATTACK_REACH = 30;

/** Whether the Priest is on his way to a site, or is sent to one this move. Fire on him does not
 * count: the original's opponent sends him to build, to collect, to a captive and home, and never
 * out of the reach of guns (FUN_0040d840, FUN_0040e000). */
export function priestBusy(world: WorldView, move: Move): boolean {
  return (
    world.buildingsOf(move.me).some((b) => b.builder !== null)
    || move.commands.some(
      (c) => c.t === 'build' && PRIEST_BUILT.has(world.defs.get(c.type)?.cls ?? ''),
    )
  );
}

/** Whether the Priest can be sent anywhere: up, and with ground under him. */
export function onFeet(world: WorldView, priest: View<Priest>): boolean {
  return priest.state === 'normal' && world.terrain[world.at(priest.x, priest.y)] !== Terrain.Sky;
}

export function owned<T extends Entity>(world: WorldView, me: number, kind: T['kind']): View<T>[] {
  const out: View<T>[] = [];

  for (const entity of world.entities.values()) {
    if (entity.kind === kind && 'owner' in entity && entity.owner === me) {
      out.push(entity as View<T>);
    }
  }

  return out;
}

export function centre(b: View<Building>): { x: number; y: number } {
  return { x: b.x + (b.fx >> 1), y: b.y + (b.fy >> 1) };
}

/** Where a side lives: its Temple or, with that gone, an Outpost, which takes its crystals, holds
 * its ground and lets it bridge as well. */
export function homeOf(world: WorldView, me: number): View<Building> | undefined {
  return world.templeOf(me) ?? world.depotsOf(me)[0];
}

export function enemyPriest(
  world: WorldView,
  me: number,
  state: Priest['state'],
): View<Priest> | undefined {
  for (const entity of world.entities.values()) {
    if (
      entity.kind === 'priest'
      && world.hostile(entity.owner, me)
      && entity.state === state
      && entity.invisible === 0
    ) {
      return entity;
    }
  }

  return undefined;
}

/** The own buildings `fundCapture` may salvage, the dearest first. */
export function outOfFight(world: WorldView, move: Move): View<Building>[] {
  const mine = world.buildingsOf(move.me);
  const hostile = [...world.entities.values()].filter(
    (e) => 'owner' in e && world.hostile(e.owner, move.me),
  );
  const idle = (b: View<Building>): boolean => {
    const def = world.def(b.type);

    if (def.group === 'battery') {
      return !mine.some((other) => {
        const kind = world.def(other.type);
        return (
          other.id !== b.id
          && kind.group !== 'battery'
          && kind.level > 0
          && (other.x + other.fx / 2 - b.x - b.fx / 2) ** 2
            + (other.y + other.fy / 2 - b.y - b.fy / 2) ** 2
            <= world.energyRange ** 2
        );
      });
    }

    const reach = IDLE_REACH * def.range;
    return (
      groundDps(def) > 0
      && !hostile.some((e) => Math.max(Math.abs(e.x - b.x), Math.abs(e.y - b.y)) <= reach)
    );
  };
  return mine
    .filter((b) => b.rising === 0 && landlocked(world, b) && idle(b))
    .sort((a, b) => world.def(b.type).cost - world.def(a.type).cost || a.id - b.id);
}

/** Whether an enemy Priest is chained on an own Altar, or carried toward one by an own transport. */
export function captiveComing(world: WorldView, me: number): boolean {
  const chained = enemyPriest(world, me, 'chained');
  const onOwn =
    chained?.chainedAt !== null && chained !== undefined
      ? world.entities.get(chained.chainedAt)
      : undefined;

  if (onOwn?.kind === 'building' && onOwn.owner === me) {
    return true;
  }

  const carried = enemyPriest(world, me, 'carried');
  const carrier =
    carried?.carriedBy !== null && carried !== undefined
      ? world.entities.get(carried.carriedBy)
      : undefined;
  return (
    carrier?.kind === 'transport'
    && carrier.owner === me
    && world.buildingsOf(me).some((b) => b.type === ALTAR && b.rising === 0)
  );
}

/** Temples of the enemies near a mark (invented: within the attack's reach of it, and as far as
 * the longest gun fires, since the siege point lies that far off). */
function templesNear(
  world: WorldView,
  me: number,
  mark: { x: number; y: number },
): View<Building>[] {
  const temples: View<Building>[] = [];
  const reach = Math.max(ATTACK_REACH, longestRange(world, me) + UNIT_RADIUS);

  for (const [id, other] of world.players) {
    const temple = other.alive && world.hostile(id, me) ? world.templeOf(id) : undefined;

    if (temple && distance(centre(temple).x, centre(temple).y, mark.x, mark.y) <= reach) {
      temples.push(temple);
    }
  }

  return temples;
}

/** The enemy Temple the target is about, with its hit points. */
export function enemyTempleAt(world: WorldView, me: number, mark: { x: number; y: number }) {
  return templesNear(world, me, mark)[0];
}

export function enemyTemples(world: WorldView, me: number, mark: { x: number; y: number }): Mark[] {
  return templesNear(world, me, mark).map(({ x, y, fx, fy }) => ({ x, y, fx, fy }));
}

/** What the guns at the enemy are for: his Temple about the target, and his Priest where he stands
 * (on his feet or down; not carried off or chained already: nothing fires at him then). */
export function enemyMarks(world: WorldView, me: number, target: Target): Mark[] {
  const marks = enemyTemples(world, me, target);

  for (const [id, other] of world.players) {
    const priest = other.alive && world.hostile(id, me) ? world.priestOf(id) : undefined;

    // His Priest wherever he stands: he is what the guns are for.
    if (priest && (priest.state === 'normal' || priest.state === 'down') && !priest.invisible) {
      marks.push({ x: priest.x, y: priest.y });
    }
  }

  const holder = captorOf(world, me);

  if (holder) {
    marks.push(holder);
  }

  return marks.length ? marks : [target];
}

/** The enemy's transport the own Priest is carried by, or the enemy's Altar he is chained on. */
export function captorOf(world: WorldView, me: number): Mark | undefined {
  const priest = world.priestOf(me);
  const id = priest?.state === 'carried' ? priest.carriedBy : (priest?.chainedAt ?? null);
  const holder = id === null || id === undefined ? undefined : world.entities.get(id);

  if (holder?.kind === 'building' && world.hostile(holder.owner, me)) {
    return { x: holder.x, y: holder.y, fx: holder.fx, fy: holder.fy };
  }

  return holder?.kind === 'transport' && world.hostile(holder.owner, me)
    ? { x: holder.x, y: holder.y }
    : undefined;
}

/** Damage per second a unit of this type brings onto the ground: none for barriers and guns that
 * hit only the air. */
export function groundDps(def: Readonly<UnitDef>): number {
  return def.range > 0 && def.group !== 'fence' && def.group !== 'anti-air' ? def.dps : 0;
}

/** The enemy's guns this move knows of, visible and noticed. */
export function enemyGuns(
  world: WorldView,
  me: number,
  seen: (b: View<Building>) => boolean,
): View<Building>[] {
  const guns: View<Building>[] = [];

  for (const e of world.entities.values()) {
    if (
      e.kind === 'building'
      && world.hostile(e.owner, me)
      && e.invisible === 0
      && e.hp > 0
      && groundDps(world.def(e.type)) > 0
      && seen(e)
    ) {
      guns.push(e);
    }
  }

  return guns;
}

/** Whether a building stands wholly on island ground with no bridge beside it: taking it away
 * leaves every bridge as it was. */
export function landlocked(world: WorldView, b: View<Building>): boolean {
  for (let y = b.y - 1; y <= b.y + b.fy; y++) {
    for (let x = b.x - 1; x <= b.x + b.fx; x++) {
      if (!world.inside(x, y) || isBridge(world.terrain[world.at(x, y)]!)) {
        return false;
      }

      const inside = x >= b.x && x < b.x + b.fx && y >= b.y && y < b.y + b.fy;

      if (inside && world.terrain[world.at(x, y)] !== Terrain.Island) {
        return false;
      }
    }
  }

  return true;
}

/** A gun with no enemy within this many times its range is out of the fight (invented). */
const IDLE_REACH = 2;

/** The shooters that hit the ground which the AI knows: what its hoard is measured against. */
export function knownShooters(world: WorldView, me: number): Readonly<UnitDef>[] {
  return [...world.players.get(me)!.tech]
    .map((id) => world.defs.get(id))
    .filter(
      (def): def is Readonly<UnitDef> =>
        def !== undefined
        && def.dps > 0
        && def.range > 0
        && def.group !== 'fence'
        && def.group !== 'anti-air',
    );
}

/** Cells the longest-ranged gun it knows reaches. */
export function longestRange(world: WorldView, me: number): number {
  return knownShooters(world, me).reduce((most, def) => Math.max(most, def.range), 0);
}

/** Whether some other side has an air base, a flyer or an Aerial Transport. */
export function enemyFlies(world: WorldView, me: number): boolean {
  for (const e of world.entities.values()) {
    if ('type' in e && world.hostile(e.owner, me) && e.invisible === 0) {
      const def = world.def(e.type);

      if (flies(def) || def.group === 'aviary') {
        return true;
      }
    }
  }

  return false;
}

/** The Generators the side can build, its own Fury's first. */
export function batteries(world: WorldView, me: number): Readonly<UnitDef>[] {
  const player = world.players.get(me)!;
  return [...player.tech]
    .map((id) => world.defs.get(id))
    .filter((def): def is Readonly<UnitDef> => def?.group === 'battery')
    .sort(
      (a, b) => Number(b.theme === player.theme) - Number(a.theme === player.theme) || byId(a, b),
    );
}

export function batteryFor(world: WorldView, me: number): Readonly<UnitDef> | undefined {
  return batteries(world, me)[0];
}
