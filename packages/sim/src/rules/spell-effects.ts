/**
 * What each Spell does to the units and bridges in its range, and what it can be expected to do.
 */
import { flies } from '../defs.js';
import { isBridge, W, Terrain, TPS, H, type Living } from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { collapse, breakEnd } from './bridge-decay.js';
import { dropCargo } from './carrying.js';
import { damage } from './damage.js';
import { isHeld, markOf, type Mark } from './reach.js';
import { breakPrayer, type Caster } from './spells.js';

const DUST_DEVIL = 'windflyer';
const MAN_O_WAR = 'rainflyer';
/** Temples and Workshops: a blast takes a third of their hit points. */
const VAST: ReadonlySet<string> = new Set(['Energy', 'Production']);
/** With Altars, the buildings that are not "emplacements": several Spells pass them by. */
const NOT_EMPLACED: ReadonlySet<string> = new Set(['Energy', 'Production', 'Altar']);

type Spell = (world: World, t: Caster, range: number) => void;

/** Twice the way from the middle of the caster to the middle of a footprint, squared: in whole
 * numbers, for the middles lie on halves of a cell. */
function farOff(t: { x: number; y: number }, { x, y, fx = 1, fy = 1 }: Mark): number {
  const dx = x + x + fx - (t.x + t.x + 1);
  const dy = y + y + fy - (t.y + t.y + 1);
  return dx * dx + dy * dy;
}

/** Whether a Spell reaches a footprint (FUN_0041e6f0): middle to middle, in a circle that is half
 * the footprint's width wider than the range. */
export function reaches(t: { x: number; y: number }, range: number, mark: Mark): boolean {
  return farOff(t, mark) <= (range + range + (mark.fx ?? 1)) ** 2;
}

/** "Spells do not affect the caster": everything else in range that is alive and on the map. */
function around(world: World, t: Caster, range: number): Living[] {
  const found: Living[] = [];

  for (const e of world.entities.values()) {
    if (!('hp' in e) || e.id === t.id || e.hp <= 0) {
      continue;
    }

    if (!isHeld(e) && reaches(t, range, markOf(world, e))) {
      found.push(e);
    }
  }

  return found;
}

/** Bridge cells in range. */
function bridges(world: World, t: Caster, range: number, f: (i: number) => void) {
  for (let y = t.y - range; y <= t.y + range; y++) {
    for (let x = t.x - range; x <= t.x + range; x++) {
      if (
        world.inside(x, y)
        && reaches(t, range, { x, y })
        && isBridge(world.terrain[world.at(x, y)])
      ) {
        f(world.at(x, y));
      }
    }
  }

  world.invalidateTerrain();
}

function airborne(world: World, e: Living): boolean {
  return e.kind === 'flyer' || (e.kind === 'transport' && flies(world.def(e.type)));
}

/** A building that is not a Temple, a Workshop or an Altar, and anything that moves. */
export function emplacedOrMoving(world: WorldView, e: DeepReadonly<Living>): boolean {
  return e.kind !== 'building' || !NOT_EMPLACED.has(world.def(e.type).cls);
}

/** Damage of a Spell. It has no allies; the reward is paid for enemy units only. */
function hurt(world: World, t: Caster, e: Living, amount: number): void {
  damage(world, world.hostile(t.owner, e.owner) ? t.owner : 0, e, amount);
}

/** A whole number from `low` on, short of `end` (FUN_004642d0). */
function between(world: World, low: number, end: number): number {
  return low + world.rng.int(end - low);
}

/* biome-ignore-start lint/style/noMagicNumbers: amounts and odds read from bomb.cpp */
/** Hit points a blast takes: all there are, but a third of a Temple's or a Workshop's. */
const blown = (world: WorldView, e: DeepReadonly<Living>): number =>
  e.kind === 'building' && VAST.has(world.def(e.type).cls) ? Math.floor(e.hpMax / 3) + 1 : e.hp;

/** Point Blast, Devastation, Decimation: "destroys anything destructible in its range". */
const blast: Spell = (world, t, range) => {
  for (const e of around(world, t, range)) {
    // An allied Priest is spared, and so are flyers; an Aerial Transport is not.
    if (e.kind === 'flyer' || (e.kind === 'priest' && !world.hostile(t.owner, e.owner))) {
      continue;
    }

    hurt(world, t, e, blown(world, e));
  }

  // Bridge falls, and on the rim of the blast a straight cell is left a jagged end. Hard bridge
  // stands. The code would drop the cell under the caster too; here it stays, for "Spells do not
  // affect the caster".
  bridges(world, t, range, (i) => {
    const [x, y] = [i % W, Math.floor(i / W)];

    if ((x === t.x && y === t.y) || world.terrain[i] === Terrain.HardBridge) {
      return;
    }

    if (reaches(t, range - 1, { x, y })) {
      collapse(world, x, y);
    } else {
      breakEnd(world, x, y, t);
    }
  });
};

/** Graviton: "destroys all air units in its range". */
const graviton: Spell = (world, t, range) => {
  for (const e of around(world, t, range).filter((a) => airborne(world, a))) {
    hurt(world, t, e, 2000);

    // The Dust Devil has no hit points and is simply gone.
    if (e.kind === 'flyer' && world.def(e.type).hp === 0) {
      e.life = 0;
    }
  }
};

/** Bridge Harden: "makes bridges indestructible in its range", for good: the code gives a cell the
 * hard frame of its shape and no timer. */
const harden: Spell = (world, t, range) => {
  bridges(world, t, range, (i) => {
    world.terrain[i] = Terrain.HardBridge;
    world.wear[i] = 0;
  });
};

/** Heal: whoever's it is. The code restores all hit points where the help says "some". It "also
 * heals Paralysis, and ... negates Invisibility". Cracked bridge stays cracked. */
const heal: Spell = (world, t, range) => {
  for (const e of around(world, t, range)) {
    if (e.kind !== 'building' || (e.rising === 0 && e.regrow === 0)) {
      e.hp = e.hpMax;
    }

    e.paralyzed = 0;
    e.invisible = 0;
  }

  bridges(world, t, range, (i) => world.veils.delete(i));
};

/** Invisibility and Paralysis last the `effecttime` of their type: 40 s and 120 s. An Altar too
 * goes out of sight, a Temple or a Workshop does not; and so does bridge, whoever's it is, that is
 * walked over as before (FUN_0041ff50, FUN_0041ff70). */
const invisibility: Spell = (world, t, range) => {
  for (const e of around(world, t, range)) {
    if (e.kind !== 'building' || !VAST.has(world.def(e.type).cls)) {
      e.invisible = world.def(t.spell!).effectTime * TPS;
    }
  }

  bridges(world, t, range, (i) => {
    world.veils.set(i, world.tick + world.def(t.spell!).effectTime * TPS);
  });
};

const paralysis: Spell = (world, t, range) => {
  for (const e of around(world, t, range).filter((a) => emplacedOrMoving(world, a))) {
    // It spares the Priests of the caster's side and stops everything else, friend or foe.
    if (e.kind !== 'priest' || world.hostile(t.owner, e.owner)) {
      e.paralyzed = world.def(t.spell!).effectTime * TPS;

      if (e.kind === 'priest') {
        breakPrayer(e);
      }
    }
  }
};

/** Treason: "gives you the ownership of all units in its range, including bridges and all
 * non-Priest Transports". Temples, Workshops and Altars stay with their owner. */
const treason: Spell = (world, t, range) => {
  for (const e of around(world, t, range).filter((a) => emplacedOrMoving(world, a))) {
    if (e.kind === 'priest' || e.owner === t.owner) {
      continue;
    }

    if (e.kind === 'transport') {
      dropCargo(world, e);
      e.path = [];
      e.goal = 'idle';
    } else if (e.kind === 'flyer') {
      e.home = null;
    } else if (e.islet) {
      for (let y = e.y; y < e.y + e.fy; y++) {
        world.owner.fill(t.owner, world.at(e.x, y), world.at(e.x + e.fx, y));
      }
    }

    e.owner = t.owner;
    e.target = null;
  }

  bridges(world, t, range, (i) => {
    world.owner[i] = t.owner;
  });
};

/** What lightning and falling rock strike: everything but flyers. Aerial Transports are struck. */
function struck(world: World, t: Caster, range: number): Living[] {
  return around(world, t, range).filter((e) => e.kind !== 'flyer');
}

const THUNDERSTORM = 500;

/** Thunderstorm: 500 to everything in range. */
const thunderstorm: Spell = (world, t, range) => {
  for (const e of struck(world, t, range)) {
    hurt(world, t, e, THUNDERSTORM);
  }
};

/** Fewer than `tries` throws at each unit, each with `odds` to hit for `low` on, short of `end`. */
interface Hail {
  readonly tries: number;
  readonly odds: readonly [number, number];
  readonly low: number;
  readonly end: number;
}

/** Thunder Strike: one to four bolts at each unit, two in three hitting for 100 to 499. */
const BOLTS: Hail = { tries: 5, odds: [2, 3], low: 100, end: 500 };
/** Bombardment: "a random amount of damage to everything": up to 49 rocks at each unit, every other
 * one hitting for 20 to 49. */
const ROCKS: Hail = { tries: 50, odds: [1, 2], low: 20, end: 50 };

/** Throws at every unit in range, one after another until it is dead. */
function pelt({ tries, odds, low, end }: Hail): Spell {
  return (world, t, range) => {
    for (const e of struck(world, t, range)) {
      for (let n = between(world, 1, tries); n > 0 && e.hp > 0; n--) {
        if (world.rng.int(odds[1]) < odds[0]) {
          hurt(world, t, e, between(world, low, end));
        }
      }
    }
  };
}

/** What a hail takes off a unit on the average. */
const mean = ({ tries, odds, low, end }: Hail): number =>
  (tries / 2) * (odds[0] / odds[1]) * ((low + end - 1) / 2);

/** What a Spell that strikes takes off a unit in its range on the average, by its id. */
const STRIKES: Readonly<Record<string, number>> = {
  bomblightingwave: THUNDERSTORM,
  bomblightingzap: mean(BOLTS),
  bombmeteor: mean(ROCKS),
};

/** The hit points an attack Spell may be expected to take off a unit in its range. */
export function expectedDamage(world: WorldView, spell: string, e: DeepReadonly<Living>): number {
  return e.kind === 'flyer' ? 0 : (STRIKES[spell] ?? blown(world, e));
}

/** Where the flyers of a Summons Spell appear, by how many come: a ring as many cells wide each way
 * as there are of them (FUN_0041e200), here on whole cells. */
const RINGS: Readonly<Record<number, readonly (readonly [number, number])[]>> = {
  1: [[1, 0]],
  2: [
    [-2, 0],
    [2, 0],
  ],
  3: [
    [-2, 3],
    [-2, -3],
    [3, 0],
  ],
  4: [
    [0, 4],
    [-4, 0],
    [0, -4],
    [4, 0],
  ],
  6: [
    [3, 5],
    [-3, 5],
    [-6, 0],
    [-3, -5],
    [3, -5],
    [6, 0],
  ],
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The Summons Spells call up as many flyers as `spawns` of their type says. */
function summon(type: string): Spell {
  return (world, t) => {
    for (const [dx, dy] of RINGS[world.def(t.spell!).spawns] ?? []) {
      const x = Math.min(Math.max(t.x + dx, 0), W - 1);
      const y = Math.min(Math.max(t.y + dy, 0), H - 1);
      world.spawnFlyer(type, t.owner, { kind: 'spot', x, y });
    }
  };
}

export const SPELLS: Readonly<Record<string, Spell>> = {
  bombexplodesmall: blast,
  bombexplodemedium: blast,
  bombexplodelarge: blast,
  // The Devastation a Priest prays for: bombspecialone.type is Devastation's range at 100.
  bombspecialone: blast,
  bombgraviton: graviton,
  bombhardener: harden,
  bombheal: heal,
  bombinvisible: invisibility,
  bombparalyze: paralysis,
  bombtreason: treason,
  bomblightingwave: thunderstorm,
  bomblightingzap: pelt(BOLTS),
  bombmeteor: pelt(ROCKS),
  bombtwister: summon(DUST_DEVIL),
  bombiitwister: summon(DUST_DEVIL),
  bombiiitwister: summon(DUST_DEVIL),
  bombimano: summon(MAN_O_WAR),
  bombiimano: summon(MAN_O_WAR),
  bombiiimano: summon(MAN_O_WAR),
};

/** Whether a Spell passes by a unit of the caster's own side: the blasts and Paralysis their Priests,
 * Treason what is the caster's already. */
export function spares(
  spell: string,
  owner: number,
  e: DeepReadonly<{ kind: string; owner: number }>,
): boolean {
  const effect = SPELLS[spell];

  if (effect === treason) {
    return e.owner === owner;
  }

  return e.kind === 'priest' && (effect === blast || effect === paralysis);
}

/** Whether a unit type is a Spell this code can cast. */
export function isSpell(type: string): boolean {
  return type in SPELLS;
}

/** Bridge comes back into sight once its Invisibility has run out. */
export function liftVeils(world: World): void {
  for (const [cell, until] of world.veils) {
    if (world.tick >= until) {
      world.veils.delete(cell);
      world.invalidateTerrain();
    }
  }
}

/** Run down the Spells on a unit; true while Paralysis keeps it from doing anything. */
export function spellbound(e: Living): boolean {
  if (e.invisible > 0) {
    e.invisible--;
  }

  if (e.paralyzed > 0) {
    e.paralyzed--;
    return e.hp > 0;
  }

  return false;
}
