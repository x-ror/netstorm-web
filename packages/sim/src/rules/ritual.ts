/**
 * The Altar: the runes warded over a captive, the Sacrifice and the gift it brings.
 */
import { GOLEM } from '../unit-types.js';
import type { CommandError, Command } from '../commands.js';
import {
  MAX_ALTAR_UPGRADES,
  GIFT_STORM,
  GIFT_RANK,
  GIFT_UPGRADE,
  RUNES,
  TPS,
  RUNE_PLACES,
  SACRIFICE_TICKS,
  RUNE_STAIRS,
  signStarts,
  RUNE_SIGN,
  ALTAR_UPGRADE_SECONDS,
  MULTIPLAYER_TECH,
  SACRIFICE_STORM,
  type Building,
  type Priest,
  type Player,
} from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { releasePriest, setFree, stepAside } from './capture.js';
import { removeBuilding } from './damage.js';
import { earn } from './economy.js';
import { homeIsland } from './islands.js';

/** `earlyCaptureTimer` (state.cpp): battle start plus 120 s. */
const EARLY_SACRIFICE_SECONDS = 120;

/** The Golem, known from the start, is never a gift. */

/**
 * The units a Sacrifice on the Altar may grant (FUN_00505fe0): of all four Furies, whoever is
 * sacrificed, and exactly of the Altar's Level; those the player knows are shown, not granted.
 */
export function giftsOf(world: WorldView, altar: { upgrades: number }): string[] {
  const level = altar.upgrades + 1;
  return [...world.defs.values()]
    .filter(
      (def) => def.group !== '' && def.theme !== null && def.level === level && def.id !== GOLEM,
    )
    .map((def) => def.id);
}

/** Whether a player knows every unit the Furies can grant, at any Level of the Altar: then a
 * Sacrifice offers him a new Rank in place of the Altar's Upgrade. */
export function knowsAll(world: WorldView, player: number): boolean {
  const tech = world.players.get(player)?.tech;

  for (let upgrades = 0; upgrades <= MAX_ALTAR_UPGRADES; upgrades++) {
    if (!tech || giftsOf(world, { upgrades }).some((unit) => !tech.has(unit))) {
      return false;
    }
  }

  return true;
}

/** Why an Altar cannot take the gift asked, or null. "You will only be able to Upgrade an Altar on
 * your home island" (WarnCantUpgradeAltarOffHomeIsland), and to Level 3 at most. */
function altarGiftError(world: World, altar: Building, gift: string): CommandError | null {
  if (gift === GIFT_STORM) {
    return null;
  }

  if (gift === GIFT_RANK) {
    return knowsAll(world, altar.owner) ? null : 'no knowledge';
  }

  if (gift !== GIFT_UPGRADE) {
    if (!giftsOf(world, altar).includes(gift)) {
      return 'unknown unit';
    }

    return world.players.get(altar.owner)!.tech.has(gift) ? 'already known' : null;
  }

  if (altar.upgrades >= MAX_ALTAR_UPGRADES || knowsAll(world, altar.owner)) {
    return 'fully upgraded';
  }

  return homeIsland(world, altar.owner).has(world.at(altar.x, altar.y)) ? null : 'blocked';
}

/** Choose the gift of an Altar's next Sacrifice. */
export function altarGift(
  world: World,
  c: Extract<Command, { t: 'altarGift' }>,
): CommandError | null {
  const altar = world.building(c.altar);

  if (
    !altar
    || altar.owner !== c.player
    || world.def(altar.type).cls !== 'Altar'
    || altar.rising > 0
    || altar.upgrading > 0
    || sacrificing(world, altar.id)
  ) {
    return 'bad target';
  }

  const error = altarGiftError(world, altar, c.gift);

  if (error) {
    return error;
  }

  altar.gift = c.gift;
  return null;
}

/** The Priest chained on an Altar, if any: the Sacrificial Circle holds one. */
export function captiveOf(world: WorldView, altar: number): DeepReadonly<Priest> | undefined {
  for (const e of world.entities.values()) {
    if (e.kind === 'priest' && e.chainedAt === altar) {
      return e;
    }
  }

  return undefined;
}

/** Whether the last rune is warded on an Altar and the Furies are taking the captive. Nothing stops
 * them any more: the Altar cannot be hurt (FUN_00454780), and its owner's Priest is free to go. */
export function sacrificing(world: WorldView, altar: number): boolean {
  return (captiveOf(world, altar)?.runes ?? 0) >= RUNES;
}

/** "Priests may not be Sacrificed within the first few minutes of game play": in multiplayer the
 * Priest is not sent to his captive, nor does he begin, for 120 s (FUN_00453700). */
export function tooEarly(world: WorldView): boolean {
  return world.multiplayer && world.tick < EARLY_SACRIFICE_SECONDS * TPS;
}

/** Whether (x, y) is at an Altar: on it or in a cell around it (FUN_004535f0). */
export function atAltar(x: number, y: number, altar: DeepReadonly<Building>): boolean {
  return x >= altar.x - 1 && x <= altar.x + altar.fx && y >= altar.y - 1 && y <= altar.y + altar.fy;
}

/**
 * Whether a Priest is where he wards a rune from. While he stands at the Altar with nothing else to
 * do he goes there by himself (FUN_00455300); an order of his player is not overridden.
 */
function inPlace(world: World, priest: Priest, altar: Building, rune: number): boolean {
  if (!atAltar(priest.x, priest.y, altar) || priest.path.length > 0) {
    return false;
  }

  const [dx, dy] = RUNE_PLACES[rune]!;
  const way = world.findPath(
    priest.owner,
    priest.x,
    priest.y,
    ([x, y]) => x === altar.x + dx && y === altar.y + dy,
    true,
  );

  // A place he has no way to: he wards the rune from where he is (invented).
  if (!way?.length) {
    return true;
  }

  if (priest.goal === 'idle' && priest.casting === 0 && priest.praying === 0) {
    priest.path = way;
  }

  return false;
}

/** One tick of a chained priest: the altar owner's priest wards five runes, and then the Furies take
 * the captive. */
export function tickRitual(world: World, p: Priest): void {
  const altar = p.chainedAt === null ? undefined : world.building(p.chainedAt);

  // "When an Altar is destroyed, a captive Priest will go free."
  if (!altar || altar.hp <= 0) {
    releasePriest(world, p, p.x, p.y);
    return;
  }

  if (p.runes >= RUNES) {
    // An Upgrade ends it itself (tickUpgrade).
    if (altar.gift !== GIFT_UPGRADE && ++p.runeTimer >= SACRIFICE_TICKS) {
      completeSacrifice(world, altar);
    }

    return;
  }

  // The stairs of the rune before fall whatever the Priest does.
  const falling = p.runes > 0 && p.runeTimer < RUNE_STAIRS;

  if (falling) {
    p.runeTimer++;
  }

  const sacrificer = world.priestOf(altar.owner);

  if (!sacrificer) {
    return;
  }

  if (sacrificer.state !== 'normal') {
    // "If he is rendered immobile during the Sacrifice the Spell will be broken and the enemy
    // Priest will escape."
    if (p.runes > 0 || p.runeTimer > 0) {
      letGo(world, p);
    }

    return;
  }

  // A sign that has begun to grow goes on without the Priest, as any building does (FUN_00453950,
  // FUN_0044ed50); a call he leaves is to be made again (FUN_00453b70).
  if (p.runeTimer < signStarts(p.runes)) {
    const here = !tooEarly(world) && inPlace(world, sacrificer, altar, p.runes);

    if (!here) {
      p.runeTimer = p.runes > 0 ? Math.min(p.runeTimer, RUNE_STAIRS) : 0;
    }

    if (!here || falling) {
      return;
    }

    if (p.runeTimer <= RUNE_STAIRS) {
      p.runeTimer = RUNE_STAIRS; // no stairs fall before the first rune
      world.emit({ what: 'rune call', who: altar.owner, data: { priest: p.id, rune: p.runes } });
    }
  }

  if (++p.runeTimer < signStarts(p.runes) + RUNE_SIGN) {
    return;
  }

  p.runeTimer = 0;
  p.runes++;
  world.emit({ what: 'rune', who: altar.owner, data: { priest: p.id, runes: p.runes } });

  if (p.runes < RUNES) {
    return;
  }

  // The Furies are not given the Priest of one who has become an ally meanwhile (FUN_004547e0).
  if (world.hostile(altar.owner, p.owner)) {
    beginSacrifice(world, altar);
  } else {
    letGo(world, p);
  }
}

/** A captive goes free while the Altar stands: he goes off it from its middle (FUN_00454270), or
 * from beside it when somebody else has walked in there. */
function letGo(world: World, p: Priest): void {
  if (world.priestAt(p.x, p.y)) {
    releasePriest(world, p, p.x, p.y);
  } else {
    setFree(world, p, [p.x, p.y]);
  }

  stepAside(world, p);
}

/** The last rune is warded: the gift is settled, and the Upgrade, if it is that, starts to play. The
 * campaign has no window to choose in: 5000 Storm Power. */
function beginSacrifice(world: World, altar: Building): void {
  if (!world.multiplayer || altarGiftError(world, altar, altar.gift) !== null) {
    altar.gift = GIFT_STORM;
  }

  if (altar.gift === GIFT_UPGRADE) {
    altar.upgrading = Math.round(ALTAR_UPGRADE_SECONDS * TPS);
  }
}

/** "The Furies destroy your Knowledge and grant you the Sun Disc Thrower and Sun Cannon again" (tell
 * `NewRank`; FUN_0045cc60). That the Slots of what he no longer knows are free again is ours (`?`).
 * The Rank itself is his own, outside of any battle. */
function startAnew(world: World, player: Player): void {
  player.tech = new Set(MULTIPLAYER_TECH);

  for (const b of world.buildingsOf(player.id)) {
    b.slots = b.slots.filter((unit) => player.tech.has(unit));
  }
}

/** The captive is gone, and the Altar with him unless it was Upgraded. The original blanks the Altar
 * here too, and hands the gift over as it clears the site 3 s later. */
export function completeSacrifice(world: World, altar: Building): void {
  const by = altar.owner;
  const victim = captiveOf(world, altar.id);
  const loser = victim && world.players.get(victim.owner);

  if (!loser) {
    throw new Error(`No captive of a player on the Altar ${altar.id}`);
  }

  loser.alive = false;
  world.entities.delete(victim.id);
  // The gift of the window (FUN_004554d0, FUN_00453f80): a unit known from now on, 5000 Storm
  // Power, a new Rank, or the Altar's Upgrade, which keeps it. Every gift but the Upgrade consumes
  // the Altar and takes the Level kept between battles back to 1.
  const sacrificer = world.players.get(by)!;
  const { gift } = altar;
  world.emit({
    what: 'sacrifice',
    who: by,
    data: { victim: victim.owner, altar: altar.id, gift },
  });

  if (gift === GIFT_STORM) {
    earn(sacrificer, SACRIFICE_STORM);
  } else if (gift === GIFT_RANK) {
    startAnew(world, sacrificer);
  } else if (gift !== GIFT_UPGRADE) {
    sacrificer.tech.add(gift);
  }

  if (gift === GIFT_UPGRADE) {
    sacrificer.altarLevel = altar.upgrades + 1;
    altar.gift = GIFT_STORM;
  } else {
    sacrificer.altarLevel = 1;
    removeBuilding(world, altar);
  }

  // The battle is over when nobody left standing has an enemy. Of allies who win together, the
  // one who made the sacrifice is named.
  const alive = [...world.players.values()].filter((player) => player.alive);
  const fighting = alive.some((a) => alive.some((b) => world.hostile(a.id, b.id)));

  if (!fighting && alive.length) {
    world.winner = alive.some((player) => player.id === by) ? by : alive[0]!.id;
    world.emit({ what: 'victory', who: world.winner });
  }
}
