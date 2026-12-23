import type { Command, CommandError } from '../commands.js';
import type { World } from '../world.js';
import { removeBuilding } from './combat.js';
import { earn } from './economy.js';
import type { DeepReadonly, WorldView } from '../view.js';
import {
  ALTAR_UPGRADE_SECONDS,
  DIRS,
  GIFT_RANK,
  GIFT_STORM,
  GIFT_UPGRADE,
  MAX_ALTAR_UPGRADES,
  MULTIPLAYER_TECH,
  SACRIFICE_STORM,
  SACRIFICE_TICKS,
  RUNES,
  RUNE_PLACES,
  RUNE_SIGN,
  RUNE_STAIRS,
  GOLEM,
  TPS,
  Terrain,
  W,
  centreOf,
  isGround,
  signStarts,
  type Building,
  type Player,
  type Priest,
  type Transport,
} from '../state.js';

const RELEASE_SEARCH_RADIUS = 16;
/** `earlyCaptureTimer` (state.cpp): battle start plus 120 s. */
const EARLY_SACRIFICE_SECONDS = 120;
const STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** The cells of a player's home island, "the only island that will persist from battle to battle". */
export function homeIsland(world: WorldView, player: number): Set<number> {
  const first = world.players.get(player)?.home ?? null;
  return first === null ? new Set() : islandAt(world, first);
}

/** What tells where an island ends. */
type Ground = Pick<WorldView, 'at' | 'inside' | 'terrain' | 'isles'>;

/** Whether two cells of ground that touch are of one island. Two islands of the map stay two where
 * they meet; an islet grown between them is part of either. */
export function sameIsland(world: Pick<Ground, 'isles'>, a: number, b: number): boolean {
  return !world.isles[a] || !world.isles[b] || world.isles[a] === world.isles[b];
}

/** The cells of the island that a cell of it is on, with the islets that have grown on to it; not
 * those of another island of the map that touches it. */
export function islandAt(world: Ground, first: number): Set<number> {
  const island = new Set([first]);
  const queue = [first];

  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    const [x, y] = [next % W, Math.floor(next / W)];

    for (const [dx, dy] of STEPS) {
      const cell = world.at(x + dx, y + dy);

      if (
        world.inside(x + dx, y + dy)
        && !island.has(cell)
        && world.terrain[cell] === Terrain.Island
        && sameIsland(world, first, cell)
      ) {
        island.add(cell);
        queue.push(cell);
      }
    }
  }

  return island;
}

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

function setFree(world: World, p: Priest, [x, y]: readonly [number, number]): void {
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
function stepAside(world: World, t: Transport | Priest): void {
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
