/**
 * What a Spell is worth to the computer opponent and where to cast it. All of it is invented: the
 * original's computer never casts one. A Spell counts the Storm Power it takes from the enemy, less
 * twice what it takes from the side itself, and is cast for no less than its own price.
 */
import { flies, type UnitDef } from '../defs.js';
import { isHeld, markOf } from '../rules/reach.js';
import { emplacedOrMoving, expectedDamage, reaches, spares } from '../rules/spell-effects.js';
import { DEVASTATION, H, W, type Living } from '../state.js';
import type { DeepReadonly, WorldView } from '../view.js';

type View<T> = DeepReadonly<T>;
type Cell = { x: number; y: number };

/** Storm Power a step of the way costs: about what the bearer would earn with crystals. */
const STEP_WORTH = 5;
/** What a Priest struck down counts for: he can be carried off. */
const PRIEST_WORTH = 1000;
/** What a flyer without a price counts for. */
const FLYER_WORTH = 250;
/** The own losses count this many times. */
const OWN_LOSS = 2;
/** Of what a unit costs, what two minutes without it are worth. */
const STILL = 0.5;
/** Of what a unit costs, what it is worth to have it change sides. */
const TURNED = 2;

function priceOf(world: WorldView, e: View<Living>): number {
  if (e.kind === 'priest') {
    return e.state === 'normal' ? PRIEST_WORTH : 0;
  }

  return world.def(e.type).cost || (e.kind === 'flyer' ? FLYER_WORTH : 0);
}

const airborne = (world: WorldView, e: View<Living>): boolean =>
  e.kind === 'flyer' || (e.kind === 'transport' && flies(world.def(e.type)));

/** What a unit in range is worth, as if it were the enemy's: the share of its price it loses. */
type Toll = (world: WorldView, e: View<Living>, spell: string) => number;

const strike: Toll = (world, e, spell) =>
  priceOf(world, e) * Math.min(1, expectedDamage(world, spell, e) / e.hp);
const down: Toll = (world, e) => (airborne(world, e) ? priceOf(world, e) : 0);
/** A Priest struck down gets up from it, which without a Temple nothing else does for him. */
const heal: Toll = (world, e) =>
  (e.kind === 'priest' && e.state === 'down'
    ? -PRIEST_WORTH
    : -priceOf(world, e) * (1 - e.hp / e.hpMax)) / OWN_LOSS;
const still: Toll = (world, e) => (emplacedOrMoving(world, e) ? priceOf(world, e) * STILL : 0);
const turn: Toll = (world, e) =>
  e.kind !== 'priest' && emplacedOrMoving(world, e) ? priceOf(world, e) * TURNED : 0;
/** Those called up look for their prey themselves: it is enough that there is some. */
const summon: Toll = () => 1;

const TOLLS: Readonly<Record<string, Toll>> = {
  bombexplodesmall: strike,
  bombexplodemedium: strike,
  bombexplodelarge: strike,
  bomblightingwave: strike,
  bomblightingzap: strike,
  bombmeteor: strike,
  bombspecialone: strike,
  bombgraviton: down,
  bombheal: heal,
  bombparalyze: still,
  bombtreason: turn,
  bombtwister: summon,
  bombiitwister: summon,
  bombiiitwister: summon,
  bombimano: summon,
  bombiimano: summon,
  bombiiimano: summon,
};

/** Whether the flyers a Spell called up for a side are still about: it calls no more until then. */
export function stillAbout(world: WorldView, me: number, spell: string): boolean {
  return (
    TOLLS[spell] === summon
    && [...world.entities.values()].some(
      (e) => e.kind === 'flyer' && e.owner === me && e.home === null,
    )
  );
}

/** Whether the computer has a use for a Spell: not for Invisibility, nor Bridge Harden. */
export function hasUse(spell: string): boolean {
  return spell in TOLLS;
}

/** What each unit in sight adds to the worth of a Spell cast within reach of it. */
function* counted(world: WorldView, me: number, caster: number, spell: string) {
  const toll = TOLLS[spell]!;

  for (const e of world.entities.values()) {
    if (!('hp' in e) || e.id === caster || e.hp <= 0 || isHeld(e)) {
      continue;
    }

    const foe = world.hostile(me, e.owner);

    if (foe ? e.invisible > 0 : toll === summon || spares(spell, me, e)) {
      continue;
    }

    const worth = Math.round(toll(world, e, spell)) * (foe ? 1 : -OWN_LOSS);

    if (worth !== 0) {
      yield { mark: markOf(world, e), worth };
    }
  }
}

const least = (def: Readonly<UnitDef>): number => (TOLLS[def.id] === summon ? 1 : def.cost);

/** What a Spell is worth where its caster stands, over the least it is cast for. */
function gain(
  world: WorldView,
  me: number,
  caster: Cell & { id: number },
  def: Readonly<UnitDef>,
): number {
  let sum = 0;

  for (const { mark, worth } of counted(world, me, caster.id, def.id)) {
    sum += reaches(caster, def.range, mark) ? worth : 0;
  }

  return sum - least(def);
}

/** Whether a Spell is worth its price where its caster stands. */
export function worthCasting(
  world: WorldView,
  me: number,
  caster: Cell & { id: number },
  def: Readonly<UnitDef>,
): boolean {
  return gain(world, me, caster, def) >= 0;
}

/** The part of its Storm Power a side lays by for a Spell it has no use for yet. */
const KEPT_READY = 0.5;

/**
 * The Spell a Priest prays for. He casts it where he stands, so it is the one that would gain most
 * there now, a wounded side's Heal as well as an enemy's end. With nothing to gain he keeps one
 * ready: the Devastation where that is offered, else the most flyers he can well afford, for they
 * find their prey a long way off.
 */
export function prayerFor(
  world: WorldView,
  me: number,
  priest: Cell & { id: number },
  offered: readonly string[],
  storm: number,
): string | null {
  const defs = offered.filter(hasUse).map((id) => world.def(id));
  let best: string | null = null;
  let most = 0;

  for (const def of defs) {
    const gained = TOLLS[def.id] === summon ? 0 : gain(world, me, priest, def);

    if (def.cost <= storm && gained > most) {
      best = def.id;
      most = gained;
    }
  }

  if (best !== null || offered.includes(DEVASTATION)) {
    return best ?? DEVASTATION;
  }

  const ready = defs
    .filter((def) => TOLLS[def.id] === summon && def.cost <= storm * KEPT_READY)
    .sort((a, b) => b.spawns - a.spawns || a.cost - b.cost || (a.id < b.id ? -1 : 1));
  return ready[0]?.id ?? null;
}

const worths = new Int32Array(W * H);

/**
 * The cell to cast a Spell from, and the steps to it: the one where it is worth most, less the way
 * there; the caster's own cell among them, and null when nowhere is worth its price and the way.
 * `steps` is the way to a cell, negative where there is none the caster would live through.
 */
export function castingSpot(
  world: WorldView,
  me: number,
  caster: Cell & { id: number },
  def: Readonly<UnitDef>,
  steps: (cell: number) => number,
): (Cell & { steps: number }) | null {
  worths.fill(0);

  for (const { mark, worth } of counted(world, me, caster.id, def.id)) {
    const span = def.range + Math.max(mark.fx ?? 1, mark.fy ?? 1);

    for (let y = Math.max(0, mark.y - span); y <= Math.min(H - 1, mark.y + span); y++) {
      for (let x = Math.max(0, mark.x - span); x <= Math.min(W - 1, mark.x + span); x++) {
        if (reaches({ x, y }, def.range, mark)) {
          worths[y * W + x]! += worth;
        }
      }
    }
  }

  let best = -1;
  let far = 0;
  let most = -Infinity;
  // Those called up fly to their prey: nearer is better, and that is all.
  const calls = TOLLS[def.id] === summon;

  for (let i = 0; i < W * H; i++) {
    if (worths[i]! < least(def)) {
      continue;
    }

    const way = steps(i);
    const score = (calls ? 0 : worths[i]!) - way * STEP_WORTH;

    if (way >= 0 && score > most && (calls || score >= least(def))) {
      best = i;
      far = way;
      most = score;
    }
  }

  return best < 0 ? null : { x: best % W, y: Math.floor(best / W), steps: far };
}
