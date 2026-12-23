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
import { flies, upgradeCost, type UnitDef } from '../defs.js';
import { joins } from '../rules/bridges.js';
import {
  canMake,
  canProduce,
  canUpgrade,
  energyAt,
  energyIcons,
  takesSlot,
  energyNeed,
} from '../rules/building.js';
import { atAltar, captiveOf, holdsCaptive } from '../rules/capture.js';
import { facesWhenLaid, turns } from '../rules/combat.js';
import { awaitsEnemy, dearestKnown, handSize } from '../rules/economy.js';
import { huntRadius } from '../rules/flyers.js';
import { hitBox, inArc, inCircle, inLine, nearness } from '../rules/reach.js';
import {
  BUILD_SECONDS,
  centreOf,
  DIRS,
  GOLEM,
  H,
  isBridge,
  isGround,
  MAX_FACING,
  MAX_UPGRADES,
  oppositeDir,
  OUTPOST,
  pieceEnds,
  Terrain,
  TPS,
  W,
  WORKSHOP_SLOTS,
  type Building,
  type Entity,
  type Facing,
  type Geyser,
  type Priest,
  type Transport,
} from '../state.js';
import type { DeepReadonly, WorldView } from '../view.js';
import { random, type AiMemory } from './memory.js';

type View<T> = DeepReadonly<T>;
type Cell = { x: number; y: number };
type Known = Readonly<UnitDef>;
type Ends = readonly (readonly [number, number, number])[];

/** What a mission's header tells the side; FUN_00404c70 fills in what it leaves out. */
export interface OriginalOptions {
  player: number;
  /** `!COLLECT_STORM_POWER`: false keeps it from mining geysers. */
  collect?: boolean;
  /** `!ATTACH_TO_ENEMY_ISLAND`: false has it lay no bridge to the enemy. */
  attack?: boolean;
  /** `!CAPTURE_ENEMY_PRIEST`: false keeps its transports from a fallen enemy Priest. */
  capture?: boolean;
  /** `!SACRIFICE_ENEMY_PRIEST`: false has it hold a captive and no more. */
  sacrifice?: boolean;
  /** `aiCollectors`: transports it keeps. */
  transports?: number;
  /** `aiGeyserAttachments`: geysers it joins to its ground before it turns to the enemy. */
  geysers?: number;
  /** `aiNEnemy`: the side it goes for while that side stands. */
  enemy?: number;
  /** `!CONCENTRATE_FIRE`: false gives what it laid a unit for last no more worth than the rest. */
  concentrate?: boolean;
  /** `!ENCIRCLE_ENEMY_ISLAND`: false keeps its bridge from points about the enemy's island. */
  encircle?: boolean;
  /** `!STOP_COLLECTING_FROM_DANGEROUS_GEYSERS`: false sends transports where others were lost. */
  avoidDanger?: boolean;
  /** `!USE_PRIEST_TO_COLLECT`: false keeps its Priest from carrying crystals. */
  priestCollects?: boolean;
  /** `!REPEAT_SUCCESSFUL_DROPS`: false keeps it from laying again what has just found a target. */
  repeat?: boolean;
  /** `aiTimeBetweenMoves`: seconds it rests after a move. */
  between?: number;
}

/** What the bridge is being laid for (+4e4). */
type Aim = 'geyser' | 'enemy' | 'wander' | 'dry';

/** A place where a unit could be laid but for the Energy it needs. */
interface DrySpot extends Cell {
  type: string;
}

/** What it carries from one move to the next. */
export interface OriginalMemory {
  aim: Aim | null;
  /** The geyser or the Temple the bridge is headed for. */
  goal: number | null;
  /** The end of the bridge it goes on from. */
  head: Cell | null;
  /** Pieces it may still lay with nothing to reach: three to begin with, three more for each
   * Temple, Workshop and Generator it raises (+5e4). */
  wander: number;
  /** The own Temples, Workshops and Generators counted so far. */
  raised: Set<number>;
  /** Geysers its bridge found no way to, and the tick it tries them again. */
  gaveUp: number[];
  retry: number;
  /** Geysers that cost it a transport: it goes there no more. */
  bad: Set<number>;
  /** Its transports and the geyser each was sent to. */
  sent: Map<number, number>;
  /** Its carriers of the enemy's Priest, and the tick from which it sends another. */
  carriers: Set<number>;
  carriersFrom: number;
  /** Whether a transport of its has carried the enemy's Priest yet. */
  carried: boolean;
  dry: DrySpot[];
  /** The place the bridge brings a Generator to. */
  dryAim: Cell | null;
  /** The type it looks for a place for after this one, by its place in the list, and the way that is
   * turned. */
  type: number;
  facing: Facing;
  /** What it looks for a place for now. */
  plan: { type: string; facing: Facing } | null;
  /** The unit laid last, by its type, the way it was turned and what it was to shoot at. */
  last: { type: string; facing: Facing; target: number } | null;
  lastTarget: number | null;
  /** Enemies that have shot at what it holds dear, and those at its buildings: worth more. */
  hated: Set<number>;
  hatedMore: Set<number>;
  /** Whether a building was shot at since the last blocker was laid. */
  wantsBlocker: boolean;
  /** Workshops that were full before they had all they could make. */
  toUpgrade: Set<number>;
  /** What its Priest began last, and the tick from which he takes on something else. */
  begun: number | null;
  priestFrom: number;
}

export function createOriginalMemory(): OriginalMemory {
  return {
    aim: null,
    goal: null,
    head: null,
    wander: WANDER_STEPS,
    raised: new Set(),
    gaveUp: [],
    retry: 0,
    bad: new Set(),
    sent: new Map(),
    carriers: new Set(),
    carriersFrom: 0,
    carried: false,
    dry: [],
    dryAim: null,
    type: 0,
    facing: 0,
    plan: null,
    last: null,
    lastTarget: null,
    hated: new Set(),
    hatedMore: new Set(),
    wantsBlocker: false,
    toUpgrade: new Set(),
    begun: null,
    priestFrom: 0,
  };
}

/* biome-ignore-start lint/style/noMagicNumbers: the figures of the original's code */
const WANDER_STEPS = 3;
/** aiCollectors, aiGeyserAttachments and aiTimeBetweenMoves of a header that leaves them out. */
const TRANSPORTS = 3;
const ATTACHMENTS = 1;
const BETWEEN = 3;
/** Ticks it takes to walk the whole field for a place for one type turned one way, 1800 cells a
 * frame (FUN_0040ab90): measured in the game as 0.3 to 0.6 s. The clock of the bridge that has
 * nothing to reach runs as much longer (FUN_00408610). */
const SCAN_TICKS = 5;
/** Such looks it takes at a time when it finds nothing to do. */
const SCANS = 2;
/** Seconds its Priest rests after he has laid a building (FUN_0040d840). */
const PRIEST_RESTS = 10;
/** Storm Power it keeps over the price of the dearest thing it knows before it lays a unit or has
 * its bridge wander. */
const SPARE = 800;
/** Storm Power with which it goes for the enemy whatever geysers it has. */
const PLENTY = 12000;
const UPGRADE_STORM = 800;
/** Storm Power below which the Priest sees to the crystals first. */
const PRIEST_STORM = 600;
/** Seconds before a geyser given up is tried again, and before another carrier is sent. */
const RETRY_SECONDS = 140;
const CARRIER_SECONDS = 30;
const CARRIERS = 2;
/** Units it knows of a Fury for each Workshop it wants of it. */
const UNITS_PER_WORKSHOP = 5;
/** The spiral about the head in which it looks for ends to lay from: 24 legs, eight if three ends
 * are found by then, five ends at most. */
const SPIRAL_LEGS = 24;
const SHORT_LEGS = 8;
const FEW_ENDS = 3;
const MOST_ENDS = 5;
const FIRST_LEG = 2;
/** Cells from the edge of the field where the spiral stops. */
const FIELD_EDGE = 10;
/** What a piece whose end does not face the goal's side counts more, and at the least. */
const ASIDE = 4;
const ASIDE_LEAST = 6;
/** A goal so many cells off along one axis is met by that axis or not at all. */
const TWO = 2;
/** Free cells in a line beyond the end of a bridge for a unit to be laid there. */
const ROOM = 3;
/** The middle of two islands is the mean of so many sides. */
const SIDES_OF_BOTH = 4;
const MOST_SITES = 30;
const MOST_DRY = 500;
const WANDER_SPREAD = 8;
const WANDER_TRIES = 25;
const LAY_TRIES = 20;
/** Cells about a building of its where it looks for an end to wander from. */
const NEAR_BUILDING = 3;
/** A Generator is laid within so many cells, along the axes, of a place without Energy, and a
 * place for one is made up no nearer than this share of it to the last Generator. */
const GENERATOR_REACH = 22;
const GENERATOR_LEAST = 0.7;
const GENERATOR_WORTH = 1000;
/** How likely it is to do again what worked: the target is hated, or nothing is. */
const REPEAT_HATED = 0.8;
const REPEAT = 0.3;
/** Goals it tries for its bridge in one move: the original tries another on each frame till the
 * next move is due. */
const BRIDGE_TRIES = 8;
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
/* biome-ignore-end lint/style/noMagicNumbers: see above */

const ALTAR = 'altar';
const ICE_TOWER = 'rainblocker';
const FACINGS: readonly Facing[] = [0, 1, 2, MAX_FACING as Facing];
/** The ways a straight cell of bridge leads, by the sides it joins on: north and south, or east and
 * west. */
const STRAIGHT: Readonly<Record<number, readonly number[]>> = { 5: [0, 2], 10: [MAX_FACING, 1] };

/** One move of a side: what it knows and has, worked out once. */
interface Turn {
  world: WorldView;
  me: number;
  options: OriginalOptions;
  memory: AiMemory;
  mind: OriginalMemory;
  storm: number;
  temple: View<Building> | undefined;
  /** Ground that hangs together with the own Temple; null without one. */
  joined: Uint8Array | null;
  enemy: number;
  hisTemple: View<Building> | undefined;
  hisPriest: View<Priest> | undefined;
  /** Types it knows, in the order of the header. */
  known: Known[];
  dearest: number;
  transports: View<Transport>[];
  /** Geysers on ground joined to the own Temple's, and the others it may go for. */
  attached: View<Geyser>[];
  others: View<Geyser>[];
  enoughTransports: boolean;
  attack: boolean;
  /** Every Workshop it wants stands: it no longer saves for them. */
  rich: boolean;
  commands: Command[];
  say: (line: string) => void;
}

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

/** The tick its Priest laid the building he laid last, if it is one not seen before: his walk to it
 * costs no move, the laying does (FUN_0040d840). */
function priestBegan(turn: Turn): number | null {
  const { world, me, mind } = turn;
  const work = BUILD_SECONDS * TPS;
  const fresh = world
    .buildingsOf(me)
    .find((b) => b.rising > 0 && b.rising < work && b.id !== mind.begun && isPriestBuilt(world, b));

  if (!fresh) {
    return null;
  }

  const at = world.tick - (work - fresh.rising);
  mind.begun = fresh.id;
  mind.priestFrom = at + PRIEST_RESTS * TPS;
  return at;
}

function isPriestBuilt(world: WorldView, b: View<Building>): boolean {
  return ['Energy', 'Production', 'Altar'].includes(world.def(b.type).cls);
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

/** A Temple, a Workshop or an Altar. */
function isDear(def: Known): boolean {
  return (
    def.cls === 'Energy' || (def.cls === 'Production' && def.id !== OUTPOST) || def.id === ALTAR
  );
}

/** The geysers it may go for: none that an ally's Temple is nearer to (FUN_0040cd90). */
function geysersOf(world: WorldView, me: number, bad: ReadonlySet<number>): View<Geyser>[] {
  const own = seat(world, me);
  const allies = [...world.players.keys()]
    .filter((id) => id !== me && !world.hostile(id, me))
    .map((id) => world.templeOf(id))
    .filter((b): b is View<Building> => b !== undefined)
    .map(middle);
  return [...world.entities.values()].filter((e): e is View<Geyser> => {
    if (e.kind !== 'geyser' || e.stock <= 0 || bad.has(e.id)) {
      return false;
    }

    // biome-ignore lint/style/noMagicNumbers: its own way counts for a fifth less
    const mine = own ? square(e, own) * 0.8 : 0;
    return allies.every((at) => square(e, at) >= mine);
  });
}

/** Where a side sits: the middle of its Temple, else its Priest. */
function seat(world: WorldView, me: number): Cell | undefined {
  const temple = world.templeOf(me);
  return temple ? middle(temple) : world.priestOf(me);
}

function middle(b: { x: number; y: number; fx: number; fy: number }): Cell {
  return { x: b.x + b.fx / 2, y: b.y + b.fy / 2 };
}

function square(a: Cell, b: Cell): number {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

/** A whole number from 0 up to `n`. */
function draw(turn: Turn, n: number): number {
  return Math.floor(random(turn.memory) * n);
}

function owns(world: WorldView, me: number, type: string): boolean {
  return world.buildingsOf(me).some((b) => b.slots.includes(type));
}

/** Whether the type is in its Production Window: a Golem is the Temple's, the rest a Workshop's. */
function inWindow(turn: Turn, def: Known): boolean {
  return def.id === GOLEM ? turn.temple !== undefined : owns(turn.world, turn.me, def.id);
}

/** Whether it could lay one of the type now, if it had the place. */
function ready(turn: Turn, def: Known): boolean {
  const { refresh } = turn.world.players.get(turn.me)!;
  return inWindow(turn, def) && refresh.every((r) => r.type !== def.id);
}

/**
 * The Workshops it wants and has not (FUN_0040bc20): one of a Fury for every five units it knows of
 * it. A Fury it knows only the Generator of needs none where a Sun Workshop makes that.
 */
function missingWorkshops(world: WorldView, me: number, known: readonly Known[]): Known[] {
  const wanted = new Map<string, number>();
  const units = known.filter((def) => takesSlot(def));

  for (const fury of new Set(units.map((def) => def.theme ?? 'sun'))) {
    const its = units.filter((def) => (def.theme ?? 'sun') === fury);

    if (its.some((def) => def.group !== 'battery')) {
      wanted.set(`${fury}factory`, Math.ceil(its.length / UNITS_PER_WORKSHOP));
    }
  }

  for (const b of world.buildingsOf(me)) {
    if (wanted.has(b.type)) {
      wanted.set(b.type, wanted.get(b.type)! - 1);
    }
  }

  return [...wanted]
    .filter(([, n]) => n > 0)
    .map(([id]) => world.defs.get(id))
    .filter((def): def is Known => def !== undefined)
    .sort((a, b) => a.cost - b.cost);
}

/* ---------------------------------------------------------------- transports */

/** Buy a transport while there are too few of them, or one that flies for a downed Priest
 * (FUN_00410890). A Golem only when it knows no other. */
function buyTransport(turn: Turn): boolean {
  const { world } = turn;

  if (!turn.temple) {
    return false;
  }

  const all = turn.known.filter((def) => def.cls.includes('Transport') && inWindow(turn, def));
  const kinds = all.filter((def) => turn.storm >= def.cost && ready(turn, def));
  const flying = turn.transports.some((t) => flies(world.def(t.type)));
  // For the Priest it asks neither for the price nor for the clock, and goes into debt.
  const wings = all.find(flies);

  if (wings && !flying && mayCarry(turn) && layOnIsland(turn, wings)) {
    turn.say(`the enemy's Priest is down: a ${wings.name} to fetch him`);
    return true;
  }

  if (turn.enoughTransports) {
    return false;
  }

  // Those that fly are in its list twice, and a Golem only if it knows nothing else.
  const list = kinds
    .filter((def) => def.id !== GOLEM || !knowsOther(turn))
    .flatMap((def) => (flies(def) ? [def, def] : [def]));
  const def = list[draw(turn, list.length)];

  if (def && layOnIsland(turn, def)) {
    turn.say(`a ${def.name}: ${turn.transports.length} transports are too few`);
    return true;
  }

  return false;
}

/** Whether a Workshop of its makes another transport than the Golem. */
function knowsOther(turn: Turn): boolean {
  return turn.known.some(
    (def) => def.cls.includes('Transport') && def.id !== GOLEM && inWindow(turn, def),
  );
}

/** Whether another transport may go for the enemy's Priest now. */
function mayCarry(turn: Turn): boolean {
  return (
    turn.options.capture !== false
    && turn.hisPriest?.state === 'down'
    && turn.hisPriest.invisible === 0
    && turn.mind.carriers.size < CARRIERS
    && turn.world.tick >= turn.mind.carriersFrom
  );
}

/** Lay a unit at a random place of the home island, tried twenty times (FUN_0040d730). */
function layOnIsland(turn: Turn, def: Known): boolean {
  const home = homeOf(turn);

  for (let i = 0; home && i < LAY_TRIES; i++) {
    const x = home.x0 + draw(turn, home.x1 - home.x0 + 1);
    const y = home.y0 + draw(turn, home.y1 - home.y0 + 1);

    if (turn.world.canBuild({ player: turn.me, type: def.id, x, y }) === null) {
      turn.commands.push({ t: 'build', player: turn.me, type: def.id, x, y });
      return true;
    }
  }

  return false;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The rectangle about the island the own Temple stands on. */
function homeOf(turn: Turn): Rect | null {
  return turn.temple ? islandAbout(turn.world, turn.temple) : null;
}

function islandAbout(world: WorldView, from: Cell): Rect {
  const rect = { x0: from.x, y0: from.y, x1: from.x, y1: from.y };
  const seen = new Set([world.at(from.x, from.y)]);

  for (const i of seen) {
    const x = i % W;
    const y = Math.floor(i / W);
    rect.x0 = Math.min(rect.x0, x);
    rect.y0 = Math.min(rect.y0, y);
    rect.x1 = Math.max(rect.x1, x);
    rect.y1 = Math.max(rect.y1, y);

    for (const [dx, dy] of DIRS) {
      if (
        world.inside(x + dx, y + dy)
        && world.terrain[world.at(x + dx, y + dy)] === Terrain.Island
      ) {
        seen.add(world.at(x + dx, y + dy));
      }
    }
  }

  return rect;
}

/** Give every transport without an order one: two at most fetch the enemy's Priest, one with him
 * goes to an Altar, the rest mine the geyser nearest the Temple (FUN_0040e000). */
function sendTransports(turn: Turn): void {
  const { world, mind, me } = turn;

  if (!turn.temple) {
    return;
  }

  for (const t of turn.transports) {
    if (t.goal !== 'idle' || t.rising > 0 || t.path.length > 0) {
      continue;
    }

    if (holdsCaptive(world, t)) {
      mind.carried = true;
      deliver(turn, t);
      continue;
    }

    const flying = flies(world.def(t.type));
    const flyingCarrier = [...mind.carriers].some((id) => {
      const other = world.entities.get(id);
      return other?.kind === 'transport' && flies(world.def(other.type));
    });

    if (mayCarry(turn) && t.carrying === null && !(flying && flyingCarrier) && reaches(turn, t)) {
      mind.carriers.add(t.id);
      mind.sent.delete(t.id);
      turn.commands.push({
        t: 'capturePriest',
        player: me,
        transport: t.id,
        target: turn.hisPriest!.id,
      });
      turn.say(`transport ${t.id} goes for the enemy's Priest`);
      continue;
    }

    mind.carriers.delete(t.id);

    if (world.entities.get(t.carrying ?? -1)?.kind === 'crystal') {
      const { x, y } = beside(turn, t) ?? t;
      turn.commands.push({ t: 'moveTransport', player: me, transport: t.id, x, y });
      continue;
    }

    const geyser = turn.options.collect === false ? undefined : wellFor(turn, t);

    if (geyser) {
      mind.sent.set(t.id, geyser.id);
      turn.commands.push({ t: 'collect', player: me, transport: t.id, geyser: geyser.id });
    }
  }
}

/** Whether a transport has a way to the enemy's Priest. */
function reaches(turn: Turn, t: View<Transport>): boolean {
  const { x, y } = turn.hisPriest!;
  return turn.world.wayOf(t, (cell) => Math.abs(cell[0] - x) + Math.abs(cell[1] - y) <= 1) !== null;
}

/** The attached geyser nearest the Temple that the walker has a way to. */
function wellFor(turn: Turn, t: View<Transport> | View<Priest>): View<Geyser> | undefined {
  const home = middle(turn.temple!);
  return [...turn.attached]
    .sort((a, b) => square(a, home) - square(b, home) || a.id - b.id)
    .find(
      (g) =>
        turn.world.wayOf(t, (cell) => Math.abs(cell[0] - g.x) + Math.abs(cell[1] - g.y) === 1)
        !== null,
    );
}

/** A carrier brings the captive to the own Altar, else to a free one of an ally, else home. */
function deliver(turn: Turn, t: View<Transport>): void {
  const { world, me } = turn;
  const altars = [...world.entities.values()].filter(
    (e): e is View<Building> =>
      e.kind === 'building'
      && e.type === ALTAR
      && e.rising === 0
      && !world.hostile(e.owner, me)
      && !captiveOf(world, e.id),
  );
  const own = altars.find((b) => b.owner === me);

  if (own) {
    turn.commands.push({ t: 'capturePriest', player: me, transport: t.id, target: t.carrying! });
    return;
  }

  for (const altar of altars) {
    const [x, y] = centreOf(altar);

    if (world.wayOf(t, (cell) => cell[0] === x && cell[1] === y)) {
      turn.commands.push({ t: 'moveTransport', player: me, transport: t.id, x, y });
      return;
    }
  }

  const way = beside(turn, t);

  if (way) {
    turn.commands.push({ t: 'moveTransport', player: me, transport: t.id, ...way });
  }
}

/** Where a walk home ends, beside the Temple; null if it is there or has no way. */
function beside(turn: Turn, walker: View<Transport> | View<Priest>): Cell | null {
  const b = turn.temple;

  if (!b) {
    return null;
  }

  const near = (x: number, y: number) =>
    x >= b.x - 1 && x <= b.x + b.fx && y >= b.y - 1 && y <= b.y + b.fy;

  if (near(walker.x, walker.y)) {
    return null;
  }

  const end = turn.world.wayOf(walker, ([x, y]) => near(x, y))?.at(-1);
  return end ? { x: end[0], y: end[1] } : null;
}

/* ----------------------------------------------------------------- Workshops */

/** Fill a free Production Slot with the next unit it knows, or Upgrade a Workshop that was full
 * before it had all it could make, once there are transports enough and Storm Power. The Upgrade is
 * made even if another Workshop has meanwhile taken the unit in (FUN_0040b450). */
function stockWorkshop(turn: Turn): boolean {
  const { world, me, mind } = turn;

  if (!turn.temple) {
    return false;
  }

  const shops = world
    .buildingsOf(me)
    .filter((b) => world.def(b.type).cls === 'Production' && b.type !== OUTPOST && b.rising === 0);

  for (const b of shops) {
    const lacks = turn.known.filter(
      (d) => takesSlot(d) && !owns(world, me, d.id) && canMake(world.def(b.type), d),
    );
    const next = lacks.find(
      (d) => canProduce(world, { player: me, workshop: b.id, type: d.id }) === null,
    );
    const free = WORKSHOP_SLOTS + b.upgrades - b.slots.length;

    if (lacks.length > Math.max(0, free) && b.upgrades < MAX_UPGRADES && free <= 1) {
      mind.toUpgrade.add(b.id);
    }

    if (next) {
      turn.commands.push({ t: 'produce', player: me, workshop: b.id, type: next.id });
      turn.say(`${next.name} into a slot of the ${world.def(b.type).name}`);
      return true;
    }
  }

  if (!turn.enoughTransports || turn.storm < UPGRADE_STORM) {
    return false;
  }

  const shop = shops.find(
    (b) =>
      mind.toUpgrade.has(b.id)
      && turn.storm >= upgradeCost(world.def(b.type))
      && canUpgrade(world, { player: me, workshop: b.id }) === null,
  );

  if (!shop) {
    return false;
  }

  mind.toUpgrade.delete(shop.id);
  turn.commands.push({ t: 'upgradeWorkshop', player: me, workshop: shop.id });
  turn.say(`Upgrades the ${world.def(shop.type).name}: it knew more than it had slots for`);
  return true;
}

/* -------------------------------------------------------------------- Priest */

/** The Priest: hurt he goes home; a captive on the Altar he goes to sacrifice; else he builds what
 * is wanted, or fetches crystals while transports are few, or goes home (FUN_0040d840). */
function priestTurn(turn: Turn): void {
  const { world, me, options, mind } = turn;
  const priest = world.priestOf(me);

  if (priest?.state !== 'normal' || priest.goal !== 'idle' || priest.path.length > 0) {
    return;
  }

  if (priest.hp < priest.hpMax) {
    goHome(turn, priest);
    return;
  }

  if (world.tick < mind.priestFrom) {
    return;
  }

  const altar = world.buildingsOf(me).find((b) => b.type === ALTAR && b.rising === 0);

  // With an Altar he is by it: for the Sacrifice, or else before he builds anything.
  if (altar && options.sacrifice !== false) {
    const near = atAltar(priest.x, priest.y, altar);

    if (!near || captiveOf(world, altar.id)) {
      toAltar(turn, priest, altar);
      return;
    }
  }

  const wanted = priestBuilds(turn);

  if (wanted && !(turn.temple && !turn.enoughTransports && turn.storm < PRIEST_STORM)) {
    const site = siteFor(turn, wanted, priest);

    if (site) {
      turn.commands.push({ t: 'build', player: me, type: wanted.id, ...site });
      turn.say(`its Priest builds a ${wanted.name}`);
      return;
    }
  }

  // He too waits with the crystal in hand for the order to bring it home.
  if (world.entities.get(priest.carrying ?? -1)?.kind === 'crystal') {
    const { x, y } = beside(turn, priest) ?? priest;
    turn.commands.push({ t: 'movePriest', player: me, x, y });
    return;
  }

  if (!turn.enoughTransports && options.priestCollects !== false && options.collect !== false) {
    const geyser = turn.temple && priest.carrying === null ? wellFor(turn, priest) : undefined;

    if (geyser) {
      turn.commands.push({ t: 'collect', player: me, transport: priest.id, geyser: geyser.id });
      return;
    }
  }

  goHome(turn, priest);
}

function goHome(turn: Turn, priest: View<Priest>): void {
  const spot = beside(turn, priest);

  if (spot) {
    turn.commands.push({ t: 'movePriest', player: turn.me, ...spot });
  }
}

/** Up to the Altar with a captive on it; there he goes from rune to rune by himself. */
function toAltar(turn: Turn, priest: View<Priest>, altar: View<Building>): void {
  const { world } = turn;
  const end = atAltar(priest.x, priest.y, altar)
    ? undefined
    : world
        .wayOf(priest, ([x, y]) => atAltar(x, y, altar) && !world.occupant[world.at(x, y)])
        ?.at(-1);

  if (end) {
    turn.commands.push({ t: 'movePriest', player: turn.me, x: end[0], y: end[1] });
  }
}

/** What the Priest should raise (FUN_00409c30): an Altar once a transport of its has the enemy's
 * Priest, a Temple if it has none, or a Workshop that is missing. */
function priestBuilds(turn: Turn): Known | undefined {
  const { world, me, options } = turn;
  const buildings = world.buildingsOf(me);
  const altar = world.defs.get(ALTAR);

  // What he has begun is done first.
  if (buildings.some((b) => b.rising > 0 && b.builder !== null)) {
    return undefined;
  }

  if (
    altar
    && turn.storm >= altar.cost
    && turn.hisPriest?.state === 'carried'
    && turn.transports.some((t) => t.carrying === turn.hisPriest!.id)
    && !buildings.some((b) => b.type === ALTAR)
  ) {
    return altar;
  }

  if (!world.templeOf(me)) {
    const fury = turn.known.find((def) => def.group === 'battery')?.theme;
    const temple = fury ? world.defs.get(`${fury}temple`) : undefined;
    return temple && turn.storm >= temple.cost ? temple : undefined;
  }

  // First the price of the transports it is short of.
  const golem = world.defs.get(GOLEM)?.cost ?? 0;
  const short = Math.max(0, (options.transports ?? TRANSPORTS) - turn.transports.length);
  return missingWorkshops(world, me, turn.known).find(
    (def) => turn.storm >= def.cost && turn.storm >= short * golem,
  );
}

/** Of the places on the home island where it can be built, the one farthest from the enemy's
 * Temple (FUN_00406f00, in a mission). */
function siteFor(turn: Turn, def: Known, priest: View<Priest>): Cell | null {
  const { world, me } = turn;
  const home = islandAbout(world, turn.temple ?? priest);
  const from = turn.hisTemple ? middle(turn.hisTemple) : seat(world, turn.enemy);
  let best: Cell | null = null;
  let far = -1;

  for (let y = home.y0; y <= home.y1; y++) {
    for (let x = home.x0; x <= home.x1; x++) {
      const away = from ? square({ x, y }, from) : 0;

      if (away > far && world.canBuild({ player: me, type: def.id, x, y }) === null) {
        best = { x, y };
        far = away;
      }
    }
  }

  return best;
}

/* --------------------------------------------------------------------- units */

/** A place for a unit, the way it faces there and what it would shoot at. */
interface Site extends Cell {
  facing: Facing;
  target: number;
}

/**
 * Lay a unit (FUN_0040edf0). It goes round the types it has, each turned every way it can be, and
 * looks the whole field over for a place for one of them at a time; a place with something to do
 * there it takes, at a random one of the best. With no place it turns to the next, and the bridge
 * may take its move meanwhile. It lays none while its Priest is on his way to build.
 */
function layUnit(turn: Turn): boolean {
  const { mind, me, world } = turn;
  const kinds = turn.known.filter((def) => layable(def) && inWindow(turn, def));

  if (!turn.temple || !kinds.length || (!turn.rich && turn.storm < turn.dearest + SPARE)) {
    return false;
  }

  const priest = world.priestOf(me);

  if (priest?.state === 'normal' && priest.goal === 'build' && priest.path.length > 0) {
    return false;
  }

  if (!kinds.some((def) => def.id === mind.plan?.type)) {
    mind.plan = repeats(turn) ?? nextPlan(turn, kinds);
  }

  if (!mind.plan) {
    return false;
  }

  const { type, facing } = mind.plan;
  const def = world.def(type);

  // It waits for the type, whether or not there is a place, and lets the bridge grow meanwhile.
  if (!ready(turn, def)) {
    return false;
  }

  mind.dry = mind.dry.filter((spot) => !powered(world, me, world.def(spot.type), spot.x, spot.y));
  mind.plan = null;
  const { best, sites } = scan(turn, def, facing, bridgeSites(turn));

  if (!sites.length) {
    noSite(turn, def);
    return false;
  }

  if (turn.storm < def.cost) {
    return false;
  }

  const site = sites[draw(turn, sites.length)]!;
  mind.last = { type, facing, target: site.target };
  mind.lastTarget = turn.options.concentrate === false ? null : site.target;
  turn.commands.push({
    t: 'build',
    player: me,
    type,
    x: site.x,
    y: site.y,
    facing: site.facing,
  });
  turn.say(`${def.name} at ${site.x},${site.y}, worth ${best}, one of ${sites.length}`);
  return true;
}

/** A unit it goes round to lay: neither a transport nor a barrier's post, nor what the Priest
 * builds. */
function layable(def: Known): boolean {
  return takesSlot(def) && !def.cls.includes('Transport') && def.group !== 'fence';
}

function facingsOf(def: Known): readonly Facing[] {
  return facesWhenLaid(def) && !turns(def.id) ? FACINGS : [0];
}

/** The next of the types, or the same turned a quarter further; a blocker, once a building was shot
 * at, and no Generator while another is being laid (FUN_0040aeb0). */
function nextPlan(turn: Turn, kinds: readonly Known[]): { type: string; facing: Facing } | null {
  const { mind, world, me } = turn;
  const blocker = mind.wantsBlocker && kinds.some((def) => def.group === 'blocker');
  const laying = world.buildingsOf(me, 'battery').some((b) => b.rising > 0);
  mind.wantsBlocker = false;

  for (let tries = kinds.length * FACINGS.length; tries > 0; tries--) {
    const { def, facing } = turned(mind, kinds);

    if (blocker ? def.group === 'blocker' : !(laying && def.group === 'battery')) {
      return { type: def.id, facing };
    }
  }

  return null;
}

function turned(mind: OriginalMemory, kinds: readonly Known[]): { def: Known; facing: Facing } {
  const at = ((mind.type % kinds.length) + kinds.length) % kinds.length;
  const def = kinds[at]!;
  const facings = facingsOf(def);
  const facing = facings.includes(mind.facing) ? mind.facing : 0;

  if (facing < facings.length - 1) {
    mind.facing = (facing + 1) as Facing;
  } else {
    mind.facing = 0;
    mind.type = at + 1;
  }

  return { def, facing };
}

/** What it laid last, if it means to lay it again: `REPEAT_SUCCESSFUL_DROPS`. */
function repeats(turn: Turn): { type: string; facing: Facing } | null {
  const { mind, world } = turn;
  const { last } = mind;
  mind.last = null;

  if (!last || turn.options.repeat === false || !world.entities.has(last.target)) {
    return null;
  }

  const others = mind.hated.size > 0;
  const chance = mind.hated.has(last.target) ? REPEAT_HATED : REPEAT;

  if (others && chance !== REPEAT_HATED) {
    return null;
  }

  return random(turn.memory) < chance ? { type: last.type, facing: last.facing } : null;
}

/** A free place beyond the end of a bridge: the cell of the end and the way out of it. */
interface End extends Cell {
  dir: number;
}

/** The ends of straight bridge with three free cells beyond them (FUN_0040aa40). */
function bridgeSites(turn: Turn): End[] {
  const { world, joined } = turn;
  const ends: End[] = [];

  for (let i = 0; joined && i < W * H; i++) {
    if (joined[i] !== 1 || !isBridge(world.terrain[i])) {
      continue;
    }

    const x = i % W;
    const y = Math.floor(i / W);
    const dir = STRAIGHT[world.links[i]!]?.find((way) => {
      const [dx, dy] = DIRS[way]!;
      return Array.from({ length: ROOM }, (_, k) => k + 1).every((k) =>
        isEmpty(world, x + dx * k, y + dy * k),
      );
    });

    if (dir !== undefined) {
      ends.push({ x, y, dir });
    }
  }

  return ends;
}

/** Open sky with nothing in it. */
function isEmpty(world: WorldView, x: number, y: number): boolean {
  return (
    world.inside(x, y)
    && world.terrain[world.at(x, y)] === Terrain.Sky
    && !world.occupant[world.at(x, y)]
  );
}

/** Every place for the unit that is worth the most (FUN_0040ab90): beyond the ends of its bridges
 * and, once its Workshops stand, on its own ground and its allies' as well. */
function scan(
  turn: Turn,
  def: Known,
  facing: Facing,
  ends: readonly End[],
): { best: number; sites: Site[] } {
  const { world, me, mind, joined } = turn;
  const found: { best: number; sites: Site[] } = { best: 1, sites: [] };
  const ruled = marksOf(turn);

  const weigh = (x: number, y: number) => {
    const why = world.canBuild({ player: me, type: def.id, x, y, facing });

    if (why !== null && why !== 'no energy' && why !== 'not ready' && why !== 'no storm power') {
      return;
    }

    const [worth, target] = worthOf(turn, def, facing, x, y, ruled);

    if (worth < found.best) {
      return;
    }

    if (!powered(world, me, def, x, y)) {
      if (mind.dry.length < MOST_DRY && !mind.dry.some((d) => d.x === x && d.y === y)) {
        mind.dry.push({ x, y, type: def.id });
      }

      return;
    }

    if (worth > found.best) {
      found.best = worth;
      found.sites = [];
    }

    if (found.sites.length < MOST_SITES) {
      found.sites.push({ x, y, facing, target });
    } else {
      found.sites[draw(turn, MOST_SITES)] = { x, y, facing, target };
    }
  };

  for (const end of ends) {
    weigh(...besideEnd(turn, def, end));
  }

  for (let i = 0; turn.rich && joined && i < W * H; i++) {
    if (
      joined[i] === 1
      && world.terrain[i] === Terrain.Island
      && !world.occupant[i]
      && world.owner[i] !== 0
      && !world.hostile(me, world.owner[i]!)
    ) {
      weigh(i % W, Math.floor(i / W));
    }
  }

  return found;
}

/** The first cell of a unit laid beyond the end of a bridge, anywhere along the end. */
function besideEnd(turn: Turn, def: Known, end: End): [number, number] {
  const [dx, dy] = DIRS[end.dir]!;
  const aside = (size: number) => -draw(turn, size);
  return dx === 0
    ? [end.x + aside(def.footX), dy < 0 ? end.y - def.footY : end.y + 1]
    : [dx < 0 ? end.x - def.footX : end.x + 1, end.y + aside(def.footY)];
}

/** Whether the side's Temples and Generators give the unit all the Energy it needs there. */
function powered(world: WorldView, me: number, def: Known, x: number, y: number): boolean {
  return energyIcons(world, me, def, x, y).every(({ lit }) => lit);
}

/** A thing that can be shot at, and what it is worth. */
interface Mark {
  entity: View<Entity>;
  worth: number;
  flying: boolean;
}

/** Everything of the enemies' with its worth (FUN_0040a0b0). */
function marksOf(turn: Turn): Mark[] {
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
function worthOf(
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

/** No place for a unit anywhere. For a Generator it makes one up, half way from its last one to
 * the place that lacks Energy (FUN_0040e8c0); for the rest it picks one of eight points about the
 * two islands to bring a Generator to (FUN_0040b1b0). */
function noSite(turn: Turn, def: Known): void {
  const { mind, world, me } = turn;

  if (def.group !== 'battery') {
    encircle(turn);
    return;
  }

  const sources = world.buildingsOf(me).filter((b) => world.def(b.type).group === 'battery');

  if (!sources.length) {
    addDry(turn, middle(turn.temple!), def);
    return;
  }

  let near: { from: Cell; to: Cell; far: number } | null = null;

  for (const b of sources) {
    for (const spot of mind.dry) {
      const from = middle(b);
      const far = Math.abs(spot.x - from.x) + Math.abs(spot.y - from.y);

      if (!near || far < near.far) {
        near = { from, to: spot, far };
      }
    }
  }

  const point = near ? skyNear(world, near.from, near.to) : null;

  if (point && Math.sqrt(square(point, near!.from)) > GENERATOR_REACH * GENERATOR_LEAST) {
    addDry(turn, point, def);
    aimAtDry(turn, point);
  }

  if (!mind.dryAim) {
    encircle(turn);
  }
}

/** Open sky nearest the middle of the way between two points, looked for along the way. */
function skyNear(world: WorldView, from: Cell, to: Cell): Cell | null {
  const steps = Math.max(1, Math.round(Math.sqrt(square(from, to))));
  const at = (k: number): Cell => ({
    x: Math.round(from.x + ((to.x - from.x) * k) / steps),
    y: Math.round(from.y + ((to.y - from.y) * k) / steps),
  });
  const half = Math.round(steps / 2);

  for (let k = 0; k <= half; k++) {
    for (const cell of [at(half + k), at(half - k)]) {
      if (isEmpty(world, cell.x, cell.y)) {
        return cell;
      }
    }
  }

  return null;
}

function addDry(turn: Turn, at: Cell, def: Known): void {
  const { dry } = turn.mind;

  if (dry.length < MOST_DRY && !dry.some((d) => d.x === at.x && d.y === at.y)) {
    dry.push({ x: at.x, y: at.y, type: def.id });
  }
}

function aimAtDry(turn: Turn, at: Cell): void {
  turn.mind.dryAim = at;

  if (turn.mind.aim === 'dry') {
    turn.mind.goal = null;
    turn.mind.head = null;
  }
}

/** `ENCIRCLE_ENEMY_ISLAND`: the bridge goes for one of eight points about the two islands. */
function encircle(turn: Turn): void {
  const { mind, world } = turn;
  const battery = turn.known.find((def) => def.group === 'battery');

  if (turn.options.encircle === false || !turn.hisTemple || !battery || mind.dryAim) {
    return;
  }

  const own = homeOf(turn)!;
  const his = islandAbout(world, turn.hisTemple);
  const centreX = (own.x0 + own.x1 + his.x0 + his.x1) / SIDES_OF_BOTH;
  const centreY = (own.y0 + own.y1 + his.y0 + his.y1) / SIDES_OF_BOTH;
  const points: [number, number][] = [
    [centreX, his.y0],
    [centreX, his.y1],
    [his.x0, centreY],
    [his.x1, centreY],
    [his.x0, his.y0],
    [his.x1, his.y0],
    [his.x0, his.y1],
    [his.x1, his.y1],
  ];
  const [x, y] = points[draw(turn, points.length)]!;
  const at = { x: Math.round(x), y: Math.round(y) };
  addDry(turn, at, battery);
  mind.dryAim = at;
  turn.say(`no place for a unit: the bridge goes about the enemy, by ${at.x},${at.y}`);
}

/* -------------------------------------------------------------------- bridge */

/** Lay a piece of bridge toward what the bridge is for (FUN_00410cf0); toward no geyser and no enemy
 * only when it is `late`, its other clock having run out as well. */
function layBridge(turn: Turn, late: boolean): boolean {
  const { world, me } = turn;
  const player = world.players.get(me)!;

  if (!turn.temple || player.hand.length < handSize(world, player)) {
    return false;
  }

  countBuildings(turn);

  for (let i = 0; i < BRIDGE_TRIES; i++) {
    const aim = aimOf(turn);

    if (aim !== turn.mind.aim) {
      turn.mind.aim = aim;
      turn.mind.goal = null;
      turn.mind.head = null;
    }

    if (!late && (aim === 'wander' || aim === 'dry')) {
      return false;
    }

    const laid = {
      geyser: bridgeToGeyser,
      enemy: bridgeToEnemy,
      wander: bridgeWander,
      dry: bridgeToDry,
    }[aim](turn);

    if (laid) {
      return true;
    }
  }

  return false;
}

function countBuildings(turn: Turn): void {
  const { mind, world, me } = turn;

  for (const b of world.buildingsOf(me)) {
    const def = world.def(b.type);
    const counts = def.group === 'battery' || def.cls === 'Energy' || def.cls === 'Production';

    if (counts && b.rising === 0 && !mind.raised.has(b.id)) {
      // Those it begins with are no reason to wander.
      mind.wander += mind.aim === null ? 0 : WANDER_STEPS;
      mind.raised.add(b.id);
    }
  }
}

/** What the bridge is laid for now (FUN_0040b7a0): a geyser until it has enough of them, then the
 * enemy's island, then a place that wants a Generator, then nothing in particular while there is
 * Storm Power to spare, and geysers again. */
function aimOf(turn: Turn): Aim {
  const { options } = turn;
  const collects = options.collect !== false;

  if (!turn.attack && collects) {
    return 'geyser';
  }

  if (options.attack !== false && turn.hisTemple && !isJoinedTo(turn, turn.hisTemple)) {
    return 'enemy';
  }

  if (turn.mind.dryAim) {
    return 'dry';
  }

  const spare = turn.attack && turn.storm > turn.dearest + SPARE;
  return collects && !spare ? 'geyser' : 'wander';
}

function isJoinedTo(turn: Turn, at: Cell): boolean {
  return turn.joined?.[turn.world.at(at.x, at.y)] === 1;
}

function bridgeToGeyser(turn: Turn): boolean {
  const { mind, world } = turn;
  let open = turn.others.filter((g) => !mind.gaveUp.includes(g.id));

  if (mind.gaveUp.length && (!open.length || world.tick >= mind.retry)) {
    mind.gaveUp.shift();
    mind.retry = world.tick + RETRY_SECONDS * TPS;
    open = turn.others.filter((g) => !mind.gaveUp.includes(g.id));
  }

  let goal = open.find((g) => g.id === mind.goal);

  if (!goal) {
    const home = middle(turn.temple!);
    goal = open.sort((a, b) => square(a, home) - square(b, home) || a.id - b.id)[0];
    mind.goal = goal?.id ?? null;
    mind.head = null;
  }

  if (!goal) {
    return false;
  }

  if (layToward(turn, goal)) {
    return true;
  }

  mind.gaveUp.push(goal.id);
  mind.retry = world.tick + RETRY_SECONDS * TPS;
  mind.goal = null;
  turn.say(`no way to geyser ${goal.id}: gives it up for now`);
  return false;
}

function bridgeToEnemy(turn: Turn): boolean {
  if (turn.mind.goal !== turn.hisTemple!.id) {
    turn.mind.goal = turn.hisTemple!.id;
    turn.mind.head = null;
  }

  return layToward(turn, middle(turn.hisTemple!));
}

function bridgeToDry(turn: Turn): boolean {
  const { mind, world } = turn;
  const { x, y } = mind.dryAim!;
  const free = [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => isEmpty(world, x + dx, y + dy)));

  if (free && layToward(turn, mind.dryAim!)) {
    return true;
  }

  mind.dryAim = null;
  mind.head = null;
  return false;
}

/** A piece laid about the own buildings with nothing to reach (FUN_00410600). */
function bridgeWander(turn: Turn): boolean {
  const { mind, world, me } = turn;

  if (!turn.hisTemple || mind.wander <= 0) {
    return false;
  }

  const own = world
    .buildingsOf(me)
    .filter((b) => world.def(b.type).group === 'battery' || b.type === OUTPOST);
  const pick = own[draw(turn, own.length + 1)];
  const about = pick
    ? {
        x0: pick.x - NEAR_BUILDING,
        y0: pick.y - NEAR_BUILDING,
        x1: pick.x + pick.fx + NEAR_BUILDING,
        y1: pick.y + pick.fy + NEAR_BUILDING,
      }
    : homeOf(turn)!;

  for (let i = 0; i < WANDER_TRIES; i++) {
    const x = about.x0 + draw(turn, about.x1 - about.x0 + 1);
    const y = about.y0 + draw(turn, about.y1 - about.y0 + 1);

    if (!isEdge(turn, x, y)) {
      continue;
    }

    const spread = () => draw(turn, WANDER_SPREAD * 2 + 1) - WANDER_SPREAD;
    const goal = { x: x + spread(), y: y + spread() };

    if (layFrom(turn, { x, y }, goal)) {
      mind.wander--;
      return true;
    }

    return false;
  }

  return false;
}

/** Own ground joined to the Temple with an open side to lay from. */
function isEdge(turn: Turn, x: number, y: number): boolean {
  const { world, me } = turn;

  if (!world.inside(x, y) || !isJoinedTo(turn, { x, y })) {
    return false;
  }

  const i = world.at(x, y);
  const owner = world.owner[i]!;
  return (
    isGround(world.terrain[i])
    && owner !== 0
    && !world.hostile(owner, me)
    && DIRS.some(([dx, dy], dir) => joins(world, i, dir) && isEmpty(world, x + dx, y + dy))
  );
}

/** Go on toward the goal from the head, or from the edge of the own ground nearest to it; false
 * when no piece of the hand fits, and the head is given up (FUN_004101d0). */
function layToward(turn: Turn, goal: Cell): boolean {
  const { mind } = turn;
  mind.head ??= nearestEdge(turn, goal);

  if (mind.head && layFrom(turn, mind.head, goal)) {
    return true;
  }

  mind.head = null;
  return false;
}

/** The edge of the own ground the fewest steps from the goal (FUN_00408bf0). */
function nearestEdge(turn: Turn, goal: Cell): Cell | null {
  let best: Cell | null = null;
  let least = Infinity;

  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) {
      const far = Math.abs(x - Math.floor(goal.x)) + Math.abs(y - Math.floor(goal.y));

      if (far < least && isEdge(turn, x, y)) {
        best = { x, y };
        least = far;
      }
    }
  }

  return best;
}

/** Lay the piece that fits best on an end about the head; its farther end is the new head. */
function layFrom(turn: Turn, head: Cell, goal: Cell): boolean {
  const { world, me, mind } = turn;
  const { hand } = world.players.get(me)!;
  const target = { x: Math.floor(goal.x), y: Math.floor(goal.y) };
  const from = endsAbout(turn, head);
  let best = Infinity;
  let chosen: { command: Command; head: Cell } | null = null;

  for (let i = 0; i < DIRS.length * hand.length; i++) {
    const rot = Math.floor(i / hand.length);
    const index = hand.length - 1 - (i % hand.length);
    const ends = pieceEnds(hand[index]!.piece, rot);

    for (const { k, x, y } of from.flatMap((end) => fits(ends, end))) {
      const next = farEnd(ends, k, { x, y }, target);

      if (
        next
        && (next.score < best || (next.score === best && random(turn.memory) < 1 / 2))
        && world.canDropPiece({ player: me, hand: index, x, y, rot }) === null
      ) {
        best = next.score;
        chosen = {
          command: { t: 'dropPiece', player: me, hand: index, x, y, rot },
          head: next.at,
        };
      }
    }
  }

  if (!chosen) {
    return false;
  }

  turn.commands.push(chosen.command);
  mind.head = chosen.head;
  turn.say(`bridge for ${mind.aim} from ${head.x},${head.y} to ${chosen.head.x},${chosen.head.y}`);
  return true;
}

/** Where a piece goes to join the end of a bridge, by each end `k` of its that can. */
function fits(ends: Ends, from: End): { k: number; x: number; y: number }[] {
  const [dx, dy] = DIRS[from.dir]!;
  return ends.flatMap(([ex, ey, dir], k) =>
    dir === oppositeDir(from.dir) ? [{ k, x: from.x + dx - ex, y: from.y + dy - ey }] : [],
  );
}

/** The ways out of a cell where a bridge could go on. */
function endsOf(turn: Turn, x: number, y: number): End[] {
  const { world } = turn;
  return isEdge(turn, x, y)
    ? [...DIRS.keys()]
        .filter(
          (dir) =>
            joins(world, world.at(x, y), dir)
            && isEmpty(world, x + DIRS[dir]![0], y + DIRS[dir]![1]),
        )
        .map((dir) => ({ x, y, dir }))
    : [];
}

/** Ends about the head to lay from, found on a spiral around it (FUN_00407ab0): of bridge the
 * sides it joins on, of an island any side, each with open sky beyond. */
function endsAbout(turn: Turn, head: Cell): End[] {
  const ends: End[] = [];
  let { x, y } = head;
  let way = 0;

  for (let leg = FIRST_LEG; leg < SPIRAL_LEGS; leg++) {
    if (
      Math.min(x, y) <= FIELD_EDGE
      || Math.max(x, y) >= W - FIELD_EDGE
      || (leg >= SHORT_LEGS && ends.length >= FEW_ENDS)
    ) {
      break;
    }

    for (let k = 0; k < leg >> 1; k++) {
      ends.push(...endsOf(turn, x, y).slice(0, MOST_ENDS - ends.length));
      x += DIRS[way]![0];
      y += DIRS[way]![1];
    }

    way = (way + 1) % DIRS.length;
  }

  return ends;
}

/**
 * The other end of a piece that gets nearest the goal (FUN_00407430): the steps left from it, more
 * if it looks aside from the goal's side; not at all if it looks away, or aside of a goal two cells
 * off, which the bridge would pass by.
 */
function farEnd(
  ends: Ends,
  attached: number,
  at: Cell,
  goal: Cell,
): { score: number; at: Cell } | null {
  let best: { score: number; at: Cell } | null = null;

  for (const [k, [ex, ey, dir]] of ends.entries()) {
    if (k === attached) {
      continue;
    }

    const x = at.x + ex;
    const y = at.y + ey;
    const dx = goal.x - x;
    const dy = goal.y - y;
    const across = Math.abs(dx);
    const along = Math.abs(dy);
    let score = across + along;
    const main = mainSide(dx, dy);

    if (dir !== main) {
      if (main !== null && (dir === oppositeDir(main) || across === TWO || along === TWO)) {
        continue;
      }

      score = Math.max(ASIDE_LEAST, score + ASIDE);
    }

    if (!best || score < best.score) {
      best = { score, at: { x, y } };
    }
  }

  return best;
}

/** The side a goal lies on, an index into DIRS; null on the diagonal. */
function mainSide(dx: number, dy: number): number | null {
  if (Math.abs(dx) === Math.abs(dy)) {
    return null;
  }

  if (Math.abs(dx) > Math.abs(dy) || Math.abs(dx) === TWO) {
    return dx > 0 ? 1 : MAX_FACING;
  }

  return dy > 0 ? 2 : 0;
}
