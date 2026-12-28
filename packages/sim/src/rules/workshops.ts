/**
 * Who makes a unit: the Workshops with their slots and Upgrades, and what the Priest may build.
 */
import { OUTPOST, GOLEM } from '../unit-types.js';
import type { CommandError, Command } from '../commands.js';
import { PRIEST_BUILT, upgradeCost, type UnitDef } from '../defs.js';
import { WORKSHOP_SLOTS, MAX_UPGRADES, UPGRADE_SECONDS, TPS, type Building } from '../state.js';
import type { WorldView } from '../view.js';
import type { World } from '../world.js';
import { BUILDABLE } from './building.js';
import { completeSacrifice } from './ritual.js';

/** Classes that are made as a unit that moves, on a free cell of the player's island. */
export const TRANSPORTS: ReadonlySet<string> = new Set(['Ground Transport', 'Aerial Transport']);

/** "Temples allow you to create Golems"; every other unit comes from "a Workshop of the appropriate
 * Fury alignment" that has it in one of its Production Slots: "Sun units in Sun Workshops, Thunder
 * units in Thunder Workshops". A destroyed Workshop takes that ability with it. What the Priest
 * builds needs no Workshop. */
export function makerError(world: WorldView, player: number, def: UnitDef): CommandError | null {
  if (def.level === 0 || PRIEST_BUILT.has(def.cls)) {
    return null;
  }

  if (def.id === GOLEM) {
    return world.templeOf(player) ? null : 'no temple';
  }

  const workshops = workshopsFor(world, player, def);

  if (workshops.length === 0) {
    return 'no workshop';
  }

  return workshops.some((b) => b.slots.includes(def.id)) ? null : 'not in production';
}

/**
 * What the Priest may not raise. "You may not build a Workshop of that alignment until you control
 * Knowledge of the same alignment" (tell `NoTechTheme`): a unit of its Fury that is no Generator
 * (FUN_004bcc80). One Temple and one Altar at a time, the one being built included: with either
 * the original's Construct menu offers no other (0x4be0a9, 0x4be363).
 */
export function priestError(world: WorldView, player: number, def: UnitDef): CommandError | null {
  if (def.cls === 'Production' && def.id !== OUTPOST) {
    return knowsFury(world, player, def.theme ?? 'sun') ? null : 'no knowledge';
  }

  if (def.cls !== 'Energy' && def.cls !== 'Altar') {
    return null;
  }

  const stands = world.buildingsOf(player).some((b) => world.def(b.type).cls === def.cls);
  const refusal = def.cls === 'Altar' ? 'one altar' : 'one temple';
  return stands ? refusal : null;
}

function knowsFury(world: WorldView, player: number, fury: string): boolean {
  return [...(world.players.get(player)?.tech ?? [])].some((id) => {
    const def = world.defs.get(id);
    return def && opensWorkshop(def, fury);
  });
}

/** Whether to know a unit is to control Knowledge of the Fury, so that its Workshop may be built. */
export function opensWorkshop(def: Readonly<UnitDef>, fury: string): boolean {
  return takesSlot(def) && def.group !== 'battery' && (def.theme ?? 'sun') === fury;
}

/** Whether a Workshop can make a unit: "Each Workshop can only build the units corresponding to its
 * alignment", but the Sun's makes the Generators of every Fury (0x4622c2; a unit of no Fury counts
 * as Sun's). */
export function canMake(maker: Readonly<UnitDef>, def: Readonly<UnitDef>): boolean {
  return (
    maker.cls === 'Production'
    && maker.id !== OUTPOST
    && ((def.theme ?? 'sun') === maker.theme || (maker.theme === 'sun' && def.group === 'battery'))
  );
}

/** The player's finished Workshops that can make the unit. */
function workshopsFor(world: WorldView, player: number, def: UnitDef) {
  return world.buildingsOf(player).filter((b) => canMake(world.def(b.type), def) && b.rising === 0);
}

/** Whether a unit has to be put into a Production Slot before it is built: whatever comes from a
 * Workshop, Generators too (seen in the game). */
export function takesSlot(def: UnitDef): boolean {
  return def.level > 0 && def.id !== GOLEM && !PRIEST_BUILT.has(def.cls) && BUILDABLE.has(def.cls);
}

/** Why a unit cannot be put into a free Production Slot of the Workshop, or null: only what the
 * Workshop can make, the player knows and no other Workshop of his makes yet (what one does is
 * gone from the lists of the rest, seen in the game). */
export function canProduce(
  world: WorldView,
  command: { player: number; workshop: number; type: string },
): CommandError | null {
  const b = world.entities.get(command.workshop);
  const maker = b?.kind === 'building' ? world.defs.get(b.type) : undefined;
  const def = world.defs.get(command.type);

  if (
    b?.kind !== 'building'
    || !maker
    || maker.cls !== 'Production'
    || b.owner !== command.player
    || b.rising > 0
  ) {
    return 'bad target';
  }

  if (!def || !takesSlot(def) || !canMake(maker, def)) {
    return 'cannot build';
  }

  if (!world.players.get(command.player)?.tech.has(def.id)) {
    return 'unknown tech';
  }

  if (world.buildingsOf(command.player).some((other) => other.slots.includes(def.id))) {
    return 'bad target';
  }

  return b.slots.length < WORKSHOP_SLOTS + b.upgrades ? null : 'no free slot';
}

/** "Once you've chosen what a Workshop will build, you can't change it." */
export function produce(world: World, c: Extract<Command, { t: 'produce' }>): CommandError | null {
  const error = canProduce(world, c);

  if (error) {
    return error;
  }

  // Its clock starts as it comes into the Production Window, unless another Workshop makes it.
  if (makerError(world, c.player, world.def(c.type)) !== null) {
    const player = world.players.get(c.player)!;
    player.clocks = player.clocks.filter((clock) => clock.type !== c.type);
    player.clocks.push({ type: c.type, since: world.tick });
  }

  world.building(c.workshop)!.slots.push(c.type);
  world.emit({ what: 'produce', who: c.player, data: { workshop: c.workshop, type: c.type } });
  return null;
}

/** Why the Workshop cannot be Upgraded now, or null. */
export function canUpgrade(
  world: WorldView,
  command: { player: number; workshop: number },
): CommandError | null {
  const b = world.entities.get(command.workshop);

  if (
    b?.kind !== 'building'
    || world.defs.get(b.type)?.cls !== 'Production'
    || b.owner !== command.player
    || b.rising > 0
  ) {
    return 'bad target';
  }

  if (b.upgrades >= MAX_UPGRADES) {
    return 'fully upgraded';
  }

  // "alreadyUpgrading": one at a time.
  if (b.upgrading > 0) {
    return 'not ready';
  }

  return (world.players.get(command.player)?.storm ?? 0) < upgradeCost(world.def(b.type))
    ? 'no storm power'
    : null;
}

/** "To get more Production Slots in a Workshop you may Upgrade it by paying Storm Power." It is paid
 * at once and done UPGRADE_SECONDS later. */
export function upgradeWorkshop(
  world: World,
  c: Extract<Command, { t: 'upgradeWorkshop' }>,
): CommandError | null {
  const error = canUpgrade(world, c);

  if (error) {
    return error;
  }

  const b = world.building(c.workshop)!;
  world.players.get(c.player)!.storm -= upgradeCost(world.def(b.type));
  b.upgrading = UPGRADE_SECONDS * TPS;
  return null;
}

/** The Upgrade is done: a slot more, and the Workshop is whole again ("Upgrading!" in Factory.cpp
 * sets its hit points to full). */
export function tickUpgrade(world: World, b: Building): void {
  if (b.upgrading === 0 || --b.upgrading > 0) {
    return;
  }

  b.upgrades++;

  // An Altar's Upgrade ends with the ring of its new Level (dais.cpp, notifySacrificeDone).
  if (world.def(b.type).cls === 'Altar') {
    world.emit({
      what: 'altar upgrade',
      who: b.owner,
      data: { altar: b.id, level: b.upgrades + 1 },
    });
    completeSacrifice(world, b);
    return;
  }

  const owner = world.players.get(b.owner)!;

  // The original takes the price of a mission's computer side a second time when the Upgrade is
  // done, below nothing if need be; the player pays once (both seen in the running game).
  if (owner.ai && !world.multiplayer) {
    owner.storm -= upgradeCost(world.def(b.type));
  }

  b.hp = b.hpMax;
  world.emit({ what: 'upgrade', who: b.owner, data: { workshop: b.id, level: b.upgrades + 1 } });
}
