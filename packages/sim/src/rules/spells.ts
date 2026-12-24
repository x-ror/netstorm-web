/**
 * Spells, from bomb.cpp of netstorm.game 10.82 and the bomb*.type files. A transport acquires one
 * at an Obelisk and casts it around itself for Storm Power. See "Заклинання" in docs/game-rules.md.
 */
import type { Command, CommandError } from '../commands.js';
import { TPS, DEVASTATION, Terrain, type Transport, type Priest } from '../state.js';
import type { WorldView } from '../view.js';
import type { World } from '../world.js';
import { feed } from './geysers.js';
import { SPELLS, isSpell } from './spell-effects.js';

/** A transport, or a Priest: "you can use him to acquire and cast Spells". */
export type Caster = Transport | Priest;

function near(a: { x: number; y: number }, b: { x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) <= 1;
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

/** The carrier has come to the Obelisk: the Spell is its own, "displacing the previous one".
 * The help has transports "pick up Storm Crystals, High Priests, and Spells in the form of
 * Obelisks", cargo like the rest, so the Obelisk is taken off the map with its Spell. */
export function arriveAtObelisk(world: World, t: Caster): void {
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

/** A transport of the player's, or the Priest when he is on his feet. */
function ownCaster(world: World, player: number, id: number): Caster | null {
  const t = world.entities.get(id);

  if ((t?.kind !== 'transport' && t?.kind !== 'priest') || t.owner !== player) {
    return null;
  }

  return t.kind === 'transport' || t.state === 'normal' ? t : null;
}

export function takeSpell(
  world: World,
  c: Extract<Command, { t: 'takeSpell' }>,
): CommandError | null {
  const t = ownCaster(world, c.player, c.transport);
  const o = world.entities.get(c.obelisk);

  if (!t || o?.kind !== 'obelisk') {
    return 'bad target';
  }

  const path = world.wayOnto(t, o);

  if (!path) {
    return 'no path';
  }

  if (t.kind === 'priest') {
    breakPrayer(t);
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
  const t = ownCaster(world, c.player, c.transport);

  if (!t?.spell || (t.kind === 'priest' && t.praying > 0)) {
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
