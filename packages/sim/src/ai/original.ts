/**
 * The computer opponent of the original, as netstorm.game 10.82 plays it: read from its code
 * (ai.cpp, FUN_00404c00 to FUN_00411f00) and checked against its state in the running game. It
 * plays the sides of the missions, whose headers were written for it; docs/ai-original.md tells
 * what it does and where in the code each step is.
 *
 * It does one thing a move: buys a transport, fills a slot of a Workshop, sends the Priest to
 * build, lays a unit or lays a piece of bridge, whichever of these comes first and can be done.
 * Between two moves it thinks on; here all of that thinking is done in the move itself. The orders
 * of its transports cost no move.
 */
import type { Command } from '../commands.js';
import { awaitsEnemy, dearestKnown } from '../rules/economy.js';
import { TPS, type Transport, type Building } from '../state.js';
import type { WorldView } from '../view.js';
import type { AiMemory } from './memory.js';
import { layBridge } from './original/bridges.js';
import { buyTransport, stockWorkshop, sendTransports } from './original/carriers.js';
import { createOriginalMemory, type Cell, type OriginalMemory } from './original/memory.js';
import { priestBegan, priestTurn } from './original/priest.js';
import {
  geysersOf,
  TRANSPORTS,
  missingWorkshops,
  isDear,
  type Turn,
  type Known,
  type View,
} from './original/turn.js';
import { layUnit } from './original/units.js';
import type { OriginalOptions } from './params.js';

const ATTACHMENTS = 1;
const BETWEEN = 3;
/** Ticks it takes to walk the whole field for a place for one type turned one way, 1800 cells a
 * frame (FUN_0040ab90): measured in the game as 0.3 to 0.6 s. The clock of the bridge that has
 * nothing to reach runs as much longer (FUN_00408610). */
const SCAN_TICKS = 5;
/** Such looks it takes at a time when it finds nothing to do. */
const SCANS = 2;

/** Storm Power with which it goes for the enemy whatever geysers it has. */
const PLENTY = 12000;

const CARRIER_SECONDS = 30;

/**
 * The original's computer opponent. It does one thing, rests `between` seconds and looks for the
 * next; with nothing to do it goes on looking. Call it from `memory.wakeAt` on: until then it
 * rests, and has no orders to give.
 */
export function originalMove(
  world: WorldView,
  options: OriginalOptions,
  memory: AiMemory,
  explain?: (line: string) => void,
): Command[] {
  const turn = world.tick < memory.wakeAt ? null : look(world, options, memory, explain);

  if (!turn) {
    return [];
  }

  const rest = Math.max(1, Math.round((options.between ?? BETWEEN) * TPS));
  const began = priestBegan(turn);

  if (began !== null && began + rest > world.tick) {
    memory.wakeAt = began + rest;
    return [];
  }

  // One of these makes the move (FUN_00410d90); each is tried only if those before it did nothing.
  // The first three take the whole of it: the clock starts again before the transports' turn comes
  // (FUN_0040e000), so they wait. A piece of bridge takes the original many frames to find, and
  // the transports get their orders meanwhile.
  if (buyTransport(turn) || stockWorkshop(turn)) {
    memory.wakeAt = world.tick + rest;
    return turn.commands;
  }

  priestTurn(turn);

  for (let scan = 0; scan < SCANS; scan++) {
    const unit = layUnit(turn);

    if (unit || layBridge(turn, scan > 0)) {
      memory.wakeAt = world.tick + scan * SCAN_TICKS + rest;

      if (!unit || scan > 0) {
        sendTransports(turn);
      }

      return turn.commands;
    }
  }

  turn.say('nothing to do');
  memory.wakeAt = world.tick + SCANS * SCAN_TICKS;
  sendTransports(turn);
  return turn.commands;
}

/** What it sees at the start of a move (FUN_0040fb10). */
function look(
  world: WorldView,
  options: OriginalOptions,
  memory: AiMemory,
  explain: ((line: string) => void) | undefined,
): Turn | null {
  const me = options.player;
  const player = world.players.get(me);

  if (!player || world.winner !== null || awaitsEnemy(world, player)) {
    return null;
  }

  const mind = (memory.original ??= createOriginalMemory());
  const enemy = enemyOf(world, options);
  const temple = standing(world, world.templeOf(me));
  const joined = temple ? world.attachedGround(me) : null;
  const known = [...player.tech]
    .map((id) => world.defs.get(id))
    .filter((def): def is Known => def !== undefined);
  const transports = [...world.entities.values()].filter(
    (e): e is View<Transport> => e.kind === 'transport' && e.owner === me && e.hp > 0,
  );
  const say = (line: string) =>
    explain?.(`[${(world.tick / TPS).toFixed(1)}s] side ${me}: ${line}`);
  forget(world, mind, transports, options, say);

  const mine = geysersOf(world, me, mind.bad);
  const isJoined = (at: Cell) => joined?.[world.at(at.x, at.y)] === 1;
  const attached = mine.filter(isJoined);
  const wanted = options.transports ?? TRANSPORTS;
  const storm = player.storm;
  const hisTemple = world.templeOf(enemy);
  resent(world, me, mind);

  return {
    world,
    me,
    options,
    memory,
    mind,
    storm,
    temple,
    joined,
    enemy,
    hisTemple,
    hisPriest: world.priestOf(enemy),
    known,
    dearest: dearestKnown(world, player),
    transports,
    attached,
    others: mine.filter((g) => !isJoined(g)),
    enoughTransports: transports.length >= (attached.length ? wanted : Math.min(wanted, 1)),
    attack:
      mine.length <= 1
      || attached.length >= Math.max(1, options.geysers ?? ATTACHMENTS)
      || attached.length >= mine.length
      || storm > PLENTY,
    rich: missingWorkshops(world, me, known).length === 0,
    commands: [],
    say,
  };
}

function standing(world: WorldView, b: View<Building> | undefined): View<Building> | undefined {
  return b && b.rising === 0 && world.entities.has(b.id) ? b : undefined;
}

/** The side it goes for: the header's, or the first hostile one with a Priest; but one whose Priest
 * is down before any other, if none of its allies is nearer him. */
function enemyOf(world: WorldView, options: OriginalOptions): number {
  const me = options.player;
  const foes = [...world.players.values()].filter((p) => world.hostile(p.id, me));
  const alive = foes.filter((p) => p.alive && world.priestOf(p.id));
  const usual = alive.find((p) => p.id === options.enemy) ?? alive[0] ?? foes[0];

  if (options.capture === false) {
    return usual?.id ?? 0;
  }

  const down = (p: { id: number }) => world.priestOf(p.id)?.state === 'down';

  if (usual && down(usual)) {
    return usual.id;
  }

  const fallen = alive.find((p) => {
    const his = world.priestOf(p.id)!;
    const far = (side: number) => {
      const priest = world.priestOf(side);
      return priest ? (priest.x - his.x) ** 2 + (priest.y - his.y) ** 2 : Infinity;
    };
    return (
      down(p)
      && [...world.players.keys()].every(
        (s) => world.hostile(s, me) || s === me || far(me) <= far(s),
      )
    );
  });
  return (fallen ?? usual)?.id ?? 0;
}

/** Drop what is gone from the memory, and learn from it: the geyser a transport was lost on is no
 * good (FUN_0040c630), and after a carrier it waits. */
function forget(
  world: WorldView,
  mind: OriginalMemory,
  transports: View<Transport>[],
  options: OriginalOptions,
  say: (line: string) => void,
): void {
  const here = new Set(transports.map((t) => t.id));

  for (const [id, geyser] of mind.sent) {
    if (!here.has(id)) {
      mind.sent.delete(id);

      if (options.avoidDanger !== false) {
        mind.bad.add(geyser);
        say(`lost a transport on the way to geyser ${geyser}: it goes there no more`);
      }
    }
  }

  for (const id of mind.carriers) {
    if (!here.has(id)) {
      mind.carriers.delete(id);
      mind.carriersFrom = world.tick + CARRIER_SECONDS * TPS;
    }
  }

  for (const list of [mind.hated, mind.hatedMore]) {
    for (const id of list) {
      if (!world.entities.has(id)) {
        list.delete(id);
      }
    }
  }

  // With no geyser left to it the first that was given up is good again.
  if (mind.bad.size && !geysersOf(world, options.player, mind.bad).length) {
    mind.bad.delete([...mind.bad][0]!);
  }
}

/** Whoever has something of its in his sights that it holds dear is hated, and hated more for a
 * Temple, a Workshop, an Altar or the Priest, which also calls for a blocker (FUN_0040cf90). */
function resent(world: WorldView, me: number, mind: OriginalMemory): void {
  for (const e of world.entities.values()) {
    if (e.kind !== 'building' || e.target === null || !world.hostile(e.owner, me)) {
      continue;
    }

    const at = world.entities.get(e.target);

    if (!at || !('owner' in at) || at.owner !== me) {
      continue;
    }

    const dear = at.kind === 'priest' || (at.kind === 'building' && isDear(world.def(at.type)));

    if (dear && !mind.hatedMore.has(e.id)) {
      mind.hatedMore.add(e.id);
      mind.wantsBlocker = true;
    }

    if (dear || (at.kind === 'transport' && mind.carriers.has(at.id))) {
      mind.hated.add(e.id);
    }
  }
}
