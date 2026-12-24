/**
 * The home of the computer: its Temple and Altar, the ground kept free for them, its Workshops and
 * Outposts, and what is salvaged there.
 */
import { ALTAR, ICE_TOWER, OUTPOST } from '../../unit-types.js';
import { upgradeCost, type UnitDef } from '../../defs.js';
import { refundOf } from '../../rules/salvage.js';
import { siteError, unitsOnSite } from '../../rules/sites.js';
import { takesSlot, canMake } from '../../rules/workshops.js';
import {
  W,
  H,
  Terrain,
  MAX_UPGRADES,
  WORKSHOP_SLOTS,
  type Building,
  type Priest,
} from '../../state.js';
import type { WorldView } from '../../view.js';
import { hoarding, useful } from '../economy.js';
import { random, type AiMemory } from '../memory.js';
import { walkableFrom, nearby, footprintFree } from './ground.js';
import { distance, ALTAR_RADIUS, byId, type Move, type View } from './move.js';
import { place, lay, clearOfBridges, order } from './placing.js';
import {
  centre,
  onFeet,
  priestBusy,
  outOfFight,
  landlocked,
  homeOf,
  batteries,
  batteryFor,
  knownShooters,
} from './sides.js';
import { TRANSPORT_SAVINGS } from './transports.js';

/** Cells from the lost Temple within which another is raised (invented). */
const TEMPLE_RADIUS = 32;

/** Storm Power the AI keeps after paying for a Workshop Upgrade (invented). */
const UPGRADE_SAVINGS = 1000;

/**
 * A side whose Temple is gone has no ground to build on, no bridge pieces and nowhere to hand a
 * crystal in: before all else its Priest raises another, near the lost one and out of fire. While
 * the price is short everything is kept for it, and buildings are salvaged if that covers the rest:
 * the income of a computer stops short of the price, so it would wait for ever. A side that never
 * had one is left as its mission has it. That the
 * original's AI raises Temples is known from its DevLog; when and where are invented.
 */
export function raiseTemple(world: WorldView, move: Move, memory: AiMemory | undefined): void {
  const mine = world.buildingsOf(move.me);
  const temples = mine.filter((b) => world.def(b.type).cls === 'Energy');
  const priest = world.priestOf(move.me);

  if (temples[0]) {
    if (memory) {
      memory.temple = centre(temples[0]);
    }

    return;
  }

  const { theme } = world.players.get(move.me)!;
  const def = [...world.defs.values()].find((d) => d.cls === 'Energy' && d.theme === theme);
  // A game loaded meanwhile remembers no Temple, but the buildings tell there was one.
  const lost = memory?.temple ?? (mine.length > 0 ? priest : undefined);

  // A Priest who is down stays so with no Temple to heal him: he builds none, and the Storm Power
  // is better spent on the guns about him and on the enemy's Priest.
  if (!def || !lost || !priest || !onFeet(world, priest)) {
    return;
  }

  if (move.budget < def.cost) {
    const spare = forTemple(world, move);
    const worth = spare.reduce((sum, b) => sum + refundOf(world, b), 0);

    if (spare[0] && move.budget + worth >= def.cost) {
      move.commands.push({ t: 'salvage', player: move.me, target: spare[0].id });
    }
  } else if (!move.ritual && !priestBusy(world, move)) {
    if (!place(world, move, def, lost, undefined, TEMPLE_RADIUS).placed) {
      templeElsewhere(world, move, def, priest);
    }
  }

  move.budget = 0;
}

/** What may be salvaged for a new Temple, in this order: what stands out of the fight, the rest but
 * an Altar and the Workshops, the Workshops, and last what stands beside a bridge, whose loss may
 * bring the bridge down: with no Temple the side can neither earn nor build, bridges or none. */
function forTemple(world: WorldView, move: Move): View<Building>[] {
  const idle = outOfFight(world, move);
  const rank = (b: View<Building>) =>
    (landlocked(world, b) ? 0 : 2) + (world.def(b.type).cls === 'Production' ? 1 : 0);
  const rest = world
    .buildingsOf(move.me)
    .filter(
      (b) => b.rising === 0 && b.type !== ALTAR && refundOf(world, b) > 0 && !idle.includes(b),
    )
    .sort((a, b) => rank(a) - rank(b) || refundOf(world, b) - refundOf(world, a) || a.id - b.id);
  return [...idle, ...rest];
}

/**
 * The Temple on whatever own or unowned island the Priest can walk to, nearest him, where there is
 * no room about the lost one: the enemy may hold that island by now.
 */
function templeElsewhere(
  world: WorldView,
  move: Move,
  def: Readonly<UnitDef>,
  priest: View<Priest>,
): void {
  const reached = walkableFrom(world, move.me, { ...priest, fx: 1, fy: 1 });
  const cells: [number, number][] = [];

  for (let i = 0; i < W * H; i++) {
    const x = i % W;
    const y = (i / W) | 0;

    // He has to stand beside the site; a corner of it that he walks on is near enough to ask.
    if (reached[i] === 1 && world.terrain[i] === Terrain.Island && move.threat[i] === 0) {
      cells.push([x, y]);
    }
  }

  cells.sort(
    (a, b) =>
      distance(...a, priest.x, priest.y) - distance(...b, priest.x, priest.y)
      || a[1] - b[1]
      || a[0] - b[0],
  );
  cells.some(([x, y]) => lay(world, move, def, x, y));
}

/**
 * "To begin the sacrificial process, you must build an Altar": nobody starts a battle with one,
 * the Priest builds it. The AI has him build one near its Temple as soon as it can pay for it.
 */
export function buildAltar(world: WorldView, move: Move): void {
  const def = world.defs.get(ALTAR);
  const priest = world.priestOf(move.me);
  const home = homeOf(world, move.me);

  if (
    !def
    || !priest
    || world.buildingsOf(move.me).some((b) => b.type === ALTAR)
    || priestBusy(world, move)
  ) {
    return;
  }

  place(world, move, def, home ? centre(home) : priest, undefined, ALTAR_RADIUS);
}

/**
 * The ground nearest the Temple for what the Priest is yet to raise: the Altar, on a side that
 * sacrifices, and the next Workshop. Guns and Generators stay off it: a rich side fills its whole
 * island with them, and is left with no Altar for the Priest it has caught, or with the guns of
 * its first Workshop alone. Ground no enemy gun reaches comes first; in a Duel there may be none.
 */
export function keepGround(world: WorldView, move: Move, sacrifices: boolean): void {
  const home = homeOf(world, move.me);
  const altar = world.defs.get(ALTAR);
  const mine = world.buildingsOf(move.me);

  if (!home) {
    return;
  }

  for (const def of [
    sacrifices && !mine.some((b) => b.type === ALTAR) ? altar : undefined,
    missingWorkshop(world, move.me, true),
  ]) {
    const cells = (x: number, y: number) =>
      Array.from({ length: def!.footX * def!.footY }, (_, i) =>
        world.at(x + (i % def!.footX), y + Math.floor(i / def!.footX)),
      );
    let shelled: [number, number] | undefined;
    const sheltered =
      def
      && nearby(centre(home), ALTAR_RADIUS).find(([x, y]) => {
        const safe = world.inside(x, y) && move.threat[world.at(x, y)] === 0;

        if (
          !world.inside(x, y)
          || (shelled && !safe)
          || siteError(world, move.me, def, x, y) !== null
          || !clearOfBridges(world, def, x, y, move)
          || cells(x, y).some((cell) => move.kept.has(cell))
        ) {
          return false;
        }

        shelled ??= [x, y];
        return safe;
      });
    const site = sheltered ?? shelled;

    for (const cell of site ? cells(...site) : []) {
      move.kept.add(cell);

      if (def === altar) {
        move.altarGround.add(cell);
      }
    }
  }
}

/** A Workshop is salvaged for the Altar's ground only where nothing else will do (invented). */
const WORKSHOP_WORTH = 100_000;

/** A captive is in hand, and the side's own buildings stand wherever an Altar could: room is made
 * for it, by a Workshop where there is no other way. */
export function clearForAltar(world: WorldView, move: Move): void {
  const altar = world.defs.get(ALTAR);

  if (altar && !world.buildingsOf(move.me).some((b) => b.type === ALTAR)) {
    makeRoom(world, move, altar);
  }
}

/**
 * The side's own buildings on the ground by the Temple that costs least to clear for what the
 * Priest is to raise are salvaged. Never what would bring a bridge down with it, never a Workshop
 * for another one, and never for ground under the enemy's guns, where the Priest raises nothing.
 */
function makeRoom(world: WorldView, move: Move, wanted: Readonly<UnitDef>): void {
  const home = homeOf(world, move.me);

  if (!home) {
    return;
  }

  /** What there is to lose with each building that may go. */
  const spare = new Map(
    world
      .buildingsOf(move.me)
      .filter((b) => b.rising === 0 && b.regrow === 0 && landlocked(world, b))
      .filter((b) => !['Energy', 'Altar', wanted.cls].includes(world.def(b.type).cls))
      .map((b) => {
        const def = world.def(b.type);
        return [b.id, def.cost + (def.cls === 'Production' ? WORKSHOP_WORTH : 0)];
      }),
  );
  const price = (units: readonly number[]) =>
    units.reduce((sum, id) => sum + (spare.get(id) ?? Infinity), 0);
  let best: readonly number[] = [];
  let least = Infinity;

  for (const [x, y] of nearby(centre(home), ALTAR_RADIUS)) {
    if (
      !world.inside(x, y)
      || move.threat[world.at(x, y)]! > 0
      || !clearOfBridges(world, wanted, x, y, move)
    ) {
      continue;
    }

    const units = unitsOnSite(world, move.me, wanted, x, y);

    if (units && price(units) < least) {
      best = units;
      least = price(units);
    }
  }

  for (const id of best) {
    move.commands.push({ t: 'salvage', player: move.me, target: id });
  }
}

/** Units the AI puts into Production Slots first: shooters that hit the ground, then air bases,
 * then the rest; lower levels and cheaper ones first. */
function slotOrder(a: Readonly<UnitDef>, b: Readonly<UnitDef>): number {
  return slotRank(a) - slotRank(b) || a.level - b.level || a.cost - b.cost || byId(a, b);
}

const FIGHTS = 1; // slot ranks up to this one are worth an Upgrade

function slotRank(def: Readonly<UnitDef>): number {
  if (def.dps > 0 && def.range > 0 && def.group !== 'fence' && def.group !== 'anti-air') {
    return 0;
  }

  return def.group === 'aviary' ? FIGHTS : FIGHTS + 1;
}

/** What the AI knows that goes into a slot and that it lays: a slot given to a blocker is lost. */
function slotted(world: WorldView, me: number, wings: boolean): Readonly<UnitDef>[] {
  return [...world.players.get(me)!.tech]
    .map((id) => world.defs.get(id))
    .filter(
      (def): def is Readonly<UnitDef> => def !== undefined && takesSlot(def) && useful(def, wings),
    );
}

/** The next Workshop to raise: of a Fury the AI knows units of. A Generator alone is no Knowledge
 * of its Fury, and the Sun's Workshop makes it as well. */
function missingWorkshop(
  world: WorldView,
  me: number,
  wings: boolean,
): Readonly<UnitDef> | undefined {
  const units = slotted(world, me, wings).filter((def) => def.group !== 'battery');
  return [...new Set(units.map((def) => def.theme ?? 'sun'))]
    .sort()
    .map((fury) => world.defs.get(`${fury}factory`))
    .find((def) => def && !world.buildingsOf(me).some((b) => b.type === def.id));
}

/**
 * Workshops: the Priest raises one near the Temple for a Fury the AI knows units of but has no
 * Workshop for, the free slots are filled with what no Workshop makes yet, and a Workshop whose
 * slots are all taken is Upgraded once Storm Power is plenty. With `wings` a transport that flies
 * is worth a slot too; the Workshop `taken` has had its order in this move.
 */
export function equip(world: WorldView, move: Move, wings: boolean, taken: number | null): void {
  const mine = world.buildingsOf(move.me);
  const known = slotted(world, move.me, wings);
  const workshops = mine.filter((b) => world.def(b.type).cls === 'Production');
  const missing = missingWorkshop(world, move.me, wings);
  const priest = world.priestOf(move.me);
  const home = homeOf(world, move.me);

  // A Workshop is worth raising when there is Storm Power left for the cheapest unit it is for:
  // a Workshop with nothing to make from it would only stand there.
  const cheapest = known
    .filter((def) => def.group !== 'battery' && (def.theme ?? 'sun') === (missing?.theme ?? 'sun'))
    .reduce((least, def) => Math.min(least, def.cost), Infinity);

  let noRoom = false;

  if (
    missing
    && priest
    && !priestBusy(world, move)
    && !move.ritual
    && move.budget >= missing.cost + cheapest
  ) {
    const { placed } = place(
      world,
      move,
      missing,
      home ? centre(home) : priest,
      undefined,
      ALTAR_RADIUS,
    );
    noRoom = !placed;

    // A rich side has filled its island with guns: without the Workshop it is left with no guns of
    // that Fury, or with none at all once its last one falls.
    if (noRoom && hoarding(move.budget, knownShooters(world, move.me))) {
      makeRoom(world, move, missing);
    }
  }

  const made = new Set(workshops.flatMap((b) => b.slots));
  // Storm Power goes to a missing Workshop before any Upgrade, unless it has nowhere to stand.
  let upgraded = (missing !== undefined && !noRoom) || workshops.some((b) => b.rising > 0);

  for (const b of workshops) {
    if (b.rising > 0 || b.id === taken) {
      continue;
    }

    // An Upgrade makes a damaged Workshop whole again, whatever else waits (FUN_0040eb90).
    if (
      b.hp * 2 < b.hpMax
      && b.upgrades < MAX_UPGRADES
      && b.upgrading === 0
      && move.budget >= upgradeCost(world.def(b.type))
    ) {
      move.commands.push({ t: 'upgradeWorkshop', player: move.me, workshop: b.id });
      move.budget -= upgradeCost(world.def(b.type));
      upgraded = true;
      continue;
    }

    const wanted = known
      .filter((def) => canMake(world.def(b.type), def) && !made.has(def.id))
      .sort(slotOrder);

    // Next to its first shooter a Workshop makes the side's Generator, if none does yet: without
    // it the guns reach no further than the Temple's Energy (invented). Guns of another Fury take
    // their own Fury's Energy, which no Generator of the side's gives.
    const fury = world.def(b.type).theme;
    const armed = fury !== 'sun' && known.some((def) => def.theme === fury && slotRank(def) === 0);

    for (const battery of batteries(world, move.me)) {
      const needed = battery === batteryFor(world, move.me) || (armed && battery.theme === fury);

      if (needed && wanted.includes(battery)) {
        wanted.splice(wanted.indexOf(battery), 1);
        wanted.splice(b.slots.length === 0 ? 1 : 0, 0, battery);
      }
    }

    let free = WORKSHOP_SLOTS + b.upgrades - b.slots.length;

    for (const def of wanted) {
      if (free === 0) {
        break;
      }

      move.commands.push({ t: 'produce', player: move.me, workshop: b.id, type: def.id });
      made.add(def.id);
      free--;
    }

    if (
      !upgraded
      && free === 0
      && wanted.some((def) => !made.has(def.id) && slotRank(def) <= FIGHTS)
      && b.upgrades < MAX_UPGRADES
      && b.upgrading === 0
      && move.budget >= upgradeCost(world.def(b.type)) + UPGRADE_SAVINGS
    ) {
      move.commands.push({ t: 'upgradeWorkshop', player: move.me, workshop: b.id });
      move.budget -= upgradeCost(world.def(b.type));
      upgraded = true;
    }
  }
}

/** Sites an Outpost is tried on, the best first (invented). */
const OUTPOST_TRIES = 40;

/**
 * "Neutral Islands can also be claimed as your own with an Outpost." A side that has the Outpost
 * (in the original, in multiplayer only) has its Priest raise one at a time on the unowned island
 * ground nearest an enemy Temple that its transports walk to and no enemy gun reaches, by a way
 * none does: a Priest cut off at the front is missing at the Altar.
 */
export function buildOutpost(world: WorldView, move: Move, reached: Uint8Array | null): void {
  const def = world.defs.get(OUTPOST);
  const mine = world.buildingsOf(move.me);

  if (
    !def
    || !reached
    || !world.players.get(move.me)!.tech.has(OUTPOST)
    || move.ritual
    // Called off to it, he would leave what he is raising: a Workshop begun is a Workshop lost.
    || priestBusy(world, move)
    || move.budget < def.cost + TRANSPORT_SAVINGS
    || mine.some((b) => b.type === OUTPOST && b.rising > 0)
  ) {
    return;
  }

  const home = homeOf(world, move.me);
  const priest = world.priestOf(move.me);

  if (!home || !priest) {
    return;
  }

  // As far forward as it is safe, for what is laid off it, but not past the middle of the way to
  // the enemy: the bridges there are the first to go, and the Priest is left behind.
  const own = centre(home);
  const marks = [...world.players.keys()].flatMap((id) => {
    const temple = world.hostile(id, move.me) ? world.templeOf(id) : undefined;
    return temple ? [centre(temple)] : [];
  });
  const open = (x: number, y: number) => {
    const i = world.inside(x, y) ? world.at(x, y) : -1;
    return (
      reached[i] === 1
      && world.terrain[i] === Terrain.Island
      && world.owner[i] === 0
      && move.threat[i] === 0
    );
  };
  const sites: { x: number; y: number; far: number }[] = [];

  for (const [i, walked] of reached.entries()) {
    const [x, y] = [i % W, Math.floor(i / W)];

    if (walked !== 1 || !footprintFree(def, x, y, open)) {
      continue;
    }

    const back = distance(x, y, own.x, own.y);
    const ahead = marks.reduce((near, m) => Math.min(near, distance(x, y, m.x, m.y)), Infinity);

    if (ahead >= back) {
      sites.push({ x, y, far: marks.length ? ahead : back });
    }
  }

  sites.sort((a, b) => a.far - b.far || a.y - b.y || a.x - b.x);
  const build = (at: { x: number; y: number }) =>
    ({ t: 'build', player: move.me, type: def.id, x: at.x, y: at.y }) as const;
  const site = sites.slice(0, OUTPOST_TRIES).find((at) => world.canBuild(build(at)) === null);
  const way =
    site
    && world.findPath(
      move.me,
      priest.x,
      priest.y,
      ([x, y]) => distance(x, y, site.x, site.y) <= def.footX,
    );

  if (way?.every(([x, y]) => move.threat[world.at(x, y)] === 0)) {
    order(world, move, def, build(site!));
  }
}

/** Hit points, as a share of all, below which a unit is about to fall (FUN_0040eb90). */
const WRECK_SHARE = 0.2;
/** Times a second the AI looks at each of its units. The original's does it once a frame, however
 * many of them its computer makes (FUN_00410d90); 20 is ours. */
const WRECK_LOOKS = 20;
const WRECK_ODDS = 10_000;

/**
 * Salvage a unit about to fall, sooner or later: it gives nothing back, but neither does it blow
 * up nor pay the enemy for the kill (FUN_0040eb90). A Workshop is not one: it is Upgraded, which
 * makes it whole (`equip`). Nor is an Ice Tower, which grows back by itself. The original salvages
 * its transports the same way; ours may yet bring a captive or a Crystal home.
 */
export function salvageWrecks(
  world: WorldView,
  move: Move,
  memory: AiMemory,
  chance: number,
): void {
  const looks = WRECK_LOOKS * move.params.moveSeconds;
  const share = 1 - (1 - chance / WRECK_ODDS) ** looks;

  for (const b of world.buildingsOf(move.me)) {
    // One still being made has few hit points too.
    if (
      b.rising === 0
      && b.hp > 0
      && b.hp < b.hpMax * WRECK_SHARE
      && b.type !== ICE_TOWER
      && takesSlot(world.def(b.type))
      && random(memory) < share
    ) {
      move.commands.push({ t: 'salvage', player: move.me, target: b.id });
    }
  }
}
