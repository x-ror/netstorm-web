/**
 * Spells, from bomb.cpp of netstorm.game 10.82 and the bomb*.type files. A transport acquires one
 * at an Obelisk and casts it around itself for Storm Power. See "Заклинання" in docs/game-rules.md.
 */
import type { Command, CommandError } from '../commands.js';
import type { World } from '../world.js';
import { flies } from '../defs.js';
import type { DeepReadonly, WorldView } from '../view.js';
import {
  DEVASTATION,
  H,
  TPS,
  Terrain,
  W,
  isBridge,
  type Living,
  type Priest,
  type Transport,
} from '../state.js';
import { damage } from './combat.js';
import { feed } from './geysers.js';
import { breakEnd, collapse } from './bridges.js';
import { dropCargo } from './movement.js';
import { isHeld, markOf, type Mark } from './reach.js';

const DUST_DEVIL = 'windflyer';
const MAN_O_WAR = 'rainflyer';
/** Temples and Workshops: a blast takes a third of their hit points. */
const VAST: ReadonlySet<string> = new Set(['Energy', 'Production']);
/** With Altars, the buildings that are not "emplacements": several Spells pass them by. */
const NOT_EMPLACED: ReadonlySet<string> = new Set(['Energy', 'Production', 'Altar']);

/** A transport, or a Priest with the Spell his prayer gave him. */
type Caster = Transport | Priest;
type Spell = (world: World, t: Caster, range: number) => void;

function near(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) <= 1;
}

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

const SPELLS: Readonly<Record<string, Spell>> = {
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

/** One tick of a caster that is casting; the Spell goes off when the time is up. */
export function cast(world: World, t: Caster): void {
  t.casting--;

  if (t.casting === 0 && t.spell) {
    SPELLS[t.spell]!(world, t, world.def(t.spell).range);
    // The Spell's cost goes to new geysers (FUN_0041f4d0).
    feed(world, world.def(t.spell).cost);
    world.emit({ what: 'cast', who: t.owner, data: { transport: t.id, spell: t.spell } });
  }
}

/** The transport has come to the Obelisk: the Spell is its own, "displacing the previous one".
 * The help has transports "pick up Storm Crystals, High Priests, and Spells in the form of
 * Obelisks", cargo like the rest, so the Obelisk is taken off the map with its Spell. */
export function arriveAtObelisk(world: World, t: Transport): void {
  const o = t.target === null ? undefined : world.entities.get(t.target);
  t.goal = 'idle';
  t.target = null;

  if (o?.kind === 'obelisk' && near(o, t)) {
    loseSpell(world, t.spell);
    t.spell = o.spell;
    world.occupant[world.at(o.x, o.y)] = 0;
    world.entities.delete(o.id);
    world.emit({ what: 'spell', who: t.owner, data: { transport: t.id, spell: o.spell } });
  }
}

function ownTransport(world: World, player: number, id: number): Transport | null {
  const t = world.entities.get(id);
  return t?.kind === 'transport' && t.owner === player ? t : null;
}

export function takeSpell(
  world: World,
  c: Extract<Command, { t: 'takeSpell' }>,
): CommandError | null {
  const t = ownTransport(world, c.player, c.transport);
  const o = world.entities.get(c.obelisk);

  if (!t || o?.kind !== 'obelisk') {
    return 'bad target';
  }

  const path = world.wayOf(t, (cell) => near(o, { x: cell[0], y: cell[1] }));

  if (!path) {
    return 'no path';
  }

  t.path = path;
  t.goal = 'obelisk';
  t.target = o.id;
  return null;
}

/** "It can cast the Spell an unlimited number of times, provided the player has sufficient Storm
 * Power." The Storm Power is taken when the order is given (FUN_0041eb90). */
export function castSpell(
  world: World,
  c: Extract<Command, { t: 'castSpell' }>,
): CommandError | null {
  const caster = world.entities.get(c.transport);
  const priest =
    caster?.kind === 'priest'
    && caster.owner === c.player
    && caster.state === 'normal'
    && caster.praying === 0
      ? caster
      : null;
  const t = ownTransport(world, c.player, c.transport) ?? priest;

  if (!t?.spell) {
    return 'bad target';
  }

  if (t.casting > 0) {
    return 'casting';
  }

  // "Not while flying" (FUN_0042aa80).
  if (t.kind === 'transport' && (t.aloft || t.climbing > 0)) {
    return 'not ready';
  }

  const def = world.def(t.spell);
  const player = world.players.get(c.player)!;

  if (player.storm < def.cost) {
    return 'no storm power';
  }

  player.storm -= def.cost;
  t.casting = Math.max(1, Math.round(def.castTime * TPS));
  return null;
}

/**
 * "Priests are also able to 'Pray' in order to acquire the Devastation Spell" (help 1015). From the
 * Priest's menu in netstorm.game: he stands on his feet and holds nothing; he prays `praytime`
 * seconds (the unit of the original's counter is `?`), then holds the Spell as cargo and casts it
 * like a transport. The original offers it in multiplayer only: here to a side whose Knowledge
 * has the Spell, which a skirmish gives.
 */
export function pray(world: World, c: Extract<Command, { t: 'pray' }>): CommandError | null {
  const p = world.priestOf(c.player);

  if (!prayable(world).includes(c.spell)) {
    return 'unknown unit';
  }

  // He may hold a crystal or another Spell, but not a Devastation prayed for (FUN_004bdf20).
  if (
    !p
    || p.state !== 'normal'
    || p.casting > 0
    || p.spell === DEVASTATION
    || world.terrain[world.at(p.x, p.y)] === Terrain.Sky
  ) {
    return 'priest unavailable';
  }

  p.path = [];
  p.goal = 'idle';
  p.target = null;
  p.prayer = c.spell;
  p.praying = Math.max(1, Math.round(world.def(c.spell).prayTime * TPS));
  return null;
}

/** Thunder Strike and Thunderstorm are never prayed for (FUN_004bdf20). */
const NOT_PRAYED: ReadonlySet<string> = new Set(['bomblightingzap', 'bomblightingwave']);

/** The Spells a Priest may pray for: in multiplayer only, the Devastation of `bombspecialone`; with
 * Spells = Prayer every other Spell instead, the Thunder ones aside. */
export function prayable(world: WorldView): string[] {
  if (!world.multiplayer) {
    return [];
  }

  if (world.spells !== 'prayer') {
    return [DEVASTATION];
  }

  return [...world.defs.values()]
    .filter(
      (def) =>
        isSpell(def.id) && def.id !== DEVASTATION && !NOT_PRAYED.has(def.id) && def.prayTime > 0,
    )
    .map((def) => def.id);
}

/** A prayer is broken off: by an order to walk, Paralysis or any damage. The Spell he holds he keeps. */
export function breakPrayer(p: Priest): void {
  p.prayer = null;
  p.praying = 0;
}

/** A tick of a Priest who prays or casts; true while it keeps him standing. An order to walk
 * breaks a prayer off. */
export function tickPrayer(world: World, p: Priest): boolean {
  if (p.casting > 0) {
    cast(world, p);
    return true;
  }

  if (p.praying === 0) {
    return false;
  }

  if (p.path.length > 0) {
    breakPrayer(p);
    return false;
  }

  p.praying--;

  if (p.praying === 0) {
    loseSpell(world, p.spell);
    p.spell = p.prayer;
    p.prayer = null;
    world.emit({ what: 'spell', who: p.owner, data: { transport: p.id, spell: p.spell! } });
  }

  return true;
}

/* biome-ignore-start lint/style/noMagicNumbers: gem.cpp and nugget.cpp */
/** Spells = Obelisks: 3 and one more a player, the first at 180 s, then one every 20 s. */
const OBELISK_BASE = 3;
const OBELISK_FIRST = 180;
const OBELISK_EVERY = 20;
const OBELISK_TRIES = 1000;
/** Chance of a Spell on an Obelisk by its level (FUN_00478760). */
const SPELL_WEIGHTS: Readonly<Record<number, number>> = { 1: 20, 2: 30, 3: 50, 4: 100 };
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The Obelisks of a multiplayer battle with Spells = Obelisks (FUN_004a95c0). */
export function startObelisks(world: World): void {
  world.obelisks = { left: OBELISK_BASE + world.players.size, next: OBELISK_FIRST * TPS };
}

export function tickObelisks(world: World): void {
  const o = world.obelisks;

  if (o.left > 0 && world.tick >= o.next) {
    spawnObelisk(world);
    o.left--;
    o.next = world.tick + OBELISK_EVERY * TPS;
  }
}

/** A Spell a carrier held is gone, with it or for another: in multiplayer an Obelisk comes up
 * somewhere instead (FUN_004285e0), but for a Devastation prayed for. */
export function loseSpell(world: World, spell: string | null): void {
  if (spell && spell !== DEVASTATION && world.multiplayer) {
    spawnObelisk(world);
  }
}

/** An Obelisk with a Spell drawn by its level, on a free cell of island anywhere (FUN_004a94b0). */
function spawnObelisk(world: World): void {
  const spells = [...world.defs.values()].filter(
    (def) => isSpell(def.id) && SPELL_WEIGHTS[def.level],
  );
  let r = world.rng.int(spells.reduce((sum, def) => sum + SPELL_WEIGHTS[def.level]!, 0));
  const spell = spells.find((def) => (r -= SPELL_WEIGHTS[def.level]!) < 0)!;
  const rect = world.geysers.field;

  for (let i = 0; i < OBELISK_TRIES; i++) {
    const x = rect.x0 + world.rng.int(rect.x1 - rect.x0);
    const y = rect.y0 + world.rng.int(rect.y1 - rect.y0);
    const cell = world.at(x, y);

    if (
      world.terrain[cell] === Terrain.Island
      && !world.occupant[cell]
      && !world.priestAt(x, y)
      && !world.residenceAt(x, y)
    ) {
      world.addObelisk(x, y, spell.id);
      return;
    }
  }
}
