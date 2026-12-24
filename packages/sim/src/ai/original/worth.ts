/**
 * What a site is worth to the original's computer: the marks a unit reaches from it, and what a
 * Generator, a shield or an air base would serve there.
 */
import { ALTAR, OUTPOST, ICE_TOWER } from '../../unit-types.js';
import { flies } from '../../defs.js';
import { energyAt, energyNeed } from '../../rules/energy.js';
import { holdsCaptive } from '../../rules/capture.js';
import { turns, facesWhenLaid } from '../../rules/aiming.js';
import { huntRadius } from '../../rules/flyers.js';
import { hitBox, inLine, inCircle, inArc, nearness } from '../../rules/reach.js';
import type { Entity, Building, Facing } from '../../state.js';
import type { WorldView } from '../../view.js';
import {
  isDear,
  FACINGS,
  GENERATOR_REACH,
  square,
  type View,
  type Turn,
  type Known,
} from './turn.js';

const GENERATOR_WORTH = 1000;

/** What a target is worth (FUN_0040a0b0). */
const WORTH = {
  base: 10,
  iceTower: 2,
  blocker: 5,
  priest: 5,
  priestAlone: 200,
  dear: 1000,
  airBase: 1200,
  altar: 600,
  carrier: 10000,
  siege: 5000,
  again: 50,
};
/** The blocker's worth is what shoots there; the Ice Tower is laid for no less than this. */
const ICE_TOWER_LEAST = 600;

/** A thing that can be shot at, and what it is worth. */
interface Mark {
  entity: View<Entity>;
  worth: number;
  flying: boolean;
}

/** Everything of the enemies' with its worth (FUN_0040a0b0). */
export function marksOf(turn: Turn): Mark[] {
  const { world, me } = turn;
  const marks: Mark[] = [];

  for (const e of world.entities.values()) {
    if (!('owner' in e) || !e.owner || !world.hostile(e.owner, me) || e.invisible > 0) {
      continue;
    }

    if (e.kind === 'priest' ? e.state !== 'normal' && e.state !== 'down' : e.hp <= 0) {
      continue;
    }

    if ('rising' in e && e.rising > 0) {
      continue;
    }

    marks.push({ entity: e, worth: worthAsTarget(turn, e), flying: airborne(world, e) });
  }

  return marks;
}

function airborne(world: WorldView, e: View<Entity>): boolean {
  return e.kind === 'flyer' || (e.kind === 'transport' && e.aloft && flies(world.def(e.type)));
}

function worthAsTarget(turn: Turn, e: View<Entity>): number {
  const { world, mind } = turn;
  let worth: number = WORTH.base;

  if (e.kind === 'building') {
    const def = world.def(e.type);
    worth = def.group === 'blocker' ? blockerWorth(def) : gunWorth(turn, e, def);

    if (def.cls === 'Energy' || (def.cls === 'Production' && def.id !== OUTPOST)) {
      worth += WORTH.dear;
    }

    if (def.group === 'aviary') {
      worth += WORTH.airBase;
    }

    if (def.id === ALTAR) {
      worth += WORTH.altar;
    }
  } else if (e.kind === 'priest') {
    worth += turn.hisTemple ? WORTH.priest : WORTH.priestAlone;
  } else if (e.kind === 'transport' && holdsCaptive(world, e)) {
    worth += WORTH.carrier;
  }

  if (mind.hated.has(e.id)) {
    worth *= 2;
  }

  if (mind.hatedMore.has(e.id)) {
    worth *= 2;
  }

  if (mind.lastTarget === e.id && 'hp' in e && e.hp < e.hpMax / 2) {
    worth += WORTH.again;
  }

  return 'owner' in e && e.owner === turn.enemy ? worth : Math.floor(worth / 2);
}

function blockerWorth(def: Known): number {
  return def.id === ICE_TOWER ? WORTH.iceTower : WORTH.blocker;
}

/** A gun is worth by what it shoots at: half with nothing in its sights. */
function gunWorth(turn: Turn, b: View<Building>, def: Known): number {
  if (!def.dps) {
    return WORTH.base;
  }

  const at = b.target === null ? undefined : turn.world.entities.get(b.target);

  if (!at) {
    return WORTH.base / 2;
  }

  const dear = at.kind === 'building' && isDear(turn.world.def(at.type)) && at.type !== ALTAR;
  return dear ? WORTH.base + WORTH.siege : WORTH.base;
}

/** What a unit is worth at a place, and what it would shoot at from there (FUN_0040a820). */
export function worthOf(
  turn: Turn,
  def: Known,
  facing: Facing,
  x: number,
  y: number,
  marks: readonly Mark[],
): [worth: number, target: number] {
  if (def.group === 'battery') {
    return [generatorWorth(turn, def, x, y), 0];
  }

  if (def.group === 'blocker') {
    return shieldWorth(turn, def, x, y, marks);
  }

  if (def.group === 'aviary') {
    return baseWorth(turn, def, x, y, marks);
  }

  let best: Mark | null = null;
  let least = Infinity;

  for (const mark of marks) {
    const reach = reachTo(turn.world, def, facing, x, y, mark);

    if (reach < least) {
      best = mark;
      least = reach;
    }
  }

  return best ? [best.worth, best.entity.id] : [0, 0];
}

/** How near a mark is to a gun laid there, or Infinity if the gun does not reach it. */
function reachTo(
  world: WorldView,
  def: Known,
  facing: Facing,
  x: number,
  y: number,
  { entity, flying }: Mark,
): number {
  const at = entity as View<Building>;
  const box = hitBox(world.def('type' in entity ? entity.type : 'priest'), at);
  const range = flying && def.airRange ? def.airRange : def.range;
  let hit: boolean;

  if (def.group === 'cannon') {
    hit = (turns(def.id) ? FACINGS : [facing]).some((way) => inLine(def, x, y, way, at, box));
  } else {
    hit = inCircle(def, x, y, range, box) && (!facesWhenLaid(def) || inArc(def, x, y, facing, at));
  }

  return hit ? nearness(def, x, y, box, flying) : Infinity;
}

/** A Generator near a place that lacks Energy: the nearer, and the less there is, the better
 * (FUN_00409f80). None where it would have no Energy itself. */
function generatorWorth(turn: Turn, def: Known, x: number, y: number): number {
  const far = turn.mind.dry.reduce(
    (least, d) => Math.min(least, Math.abs(d.x - x) + Math.abs(d.y - y)),
    Infinity,
  );

  if (far >= GENERATOR_REACH) {
    return 0;
  }

  const have = energyAt(turn.world, turn.me, def, x, y).length;
  const most = turn.known.reduce((m, d) => Math.max(m, energyNeed(d).length), 2);
  return have === 0 || have >= most ? 0 : Math.floor((GENERATOR_WORTH - far) / (have + 1));
}

/** A blocker is worth what shoots there and has no blocker in its sights already (FUN_0040a360). */
function shieldWorth(
  turn: Turn,
  def: Known,
  x: number,
  y: number,
  marks: readonly Mark[],
): [number, number] {
  const { world } = turn;
  const here = { x, y, fx: def.footX, fy: def.footY };
  const box = hitBox(def, here);
  let sum = 0;
  let most = 0;
  let target = 0;

  for (const { entity, worth } of marks) {
    if (entity.kind !== 'building') {
      continue;
    }

    const gun = world.def(entity.type);
    const shot = entity.target === null ? undefined : world.entities.get(entity.target);
    const covers =
      gun.group === 'cannon'
        ? (turns(gun.id) ? FACINGS : [entity.facing]).some((way) =>
            inLine(gun, entity.x, entity.y, way, here, box),
          )
        : gun.dps > 0 && inCircle(gun, entity.x, entity.y, gun.range, box);

    if (covers && !(shot?.kind === 'building' && world.def(shot.type).group === 'blocker')) {
      sum += worth;

      if (worth > most) {
        most = worth;
        target = entity.id;
      }
    }
  }

  return def.id === ICE_TOWER && sum < ICE_TOWER_LEAST ? [0, 0] : [sum, target];
}

/** An air base is worth the nearest thing its flyer would hunt; but not another base's flyer. */
function baseWorth(
  turn: Turn,
  def: Known,
  x: number,
  y: number,
  marks: readonly Mark[],
): [number, number] {
  const hunt = huntRadius(def.id, (type) => turn.world.def(type)) ?? 0;
  const from = { x: x + def.footX / 2, y: y + def.footY / 2 };
  let best: Mark | null = null;
  let least = hunt * hunt;

  for (const mark of marks) {
    const e = mark.entity as View<Building>;
    const far = square(from, { x: e.x + (e.fx ?? 1) / 2, y: e.y + (e.fy ?? 1) / 2 });

    if (!mark.flying && far < least) {
      best = mark;
      least = far;
    }
  }

  return best ? [best.worth, best.entity.id] : [0, 0];
}
