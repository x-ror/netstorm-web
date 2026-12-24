/**
 * NetStorm simulation core — deterministic, fixed-tick, engine-agnostic.
 *
 * Rules reproduced from the original (see project doc "Ядро механіки"):
 *  - the world is a 256×256 cell grid of sky; players own islands; everything else is reached by bridges
 *  - the temple hands out the original's bridge pieces, drawn by weight; a piece may only be dropped on sky cells
 *    touching the player's own island or bridges
 *  - combat units are buildings: placed on own island/bridge cells, never move. They fire separate shots at
 *    the closest target and stay locked on it. Cannons fire along a line (the Sun Cannon turns itself to
 *    one of four directions), disc throwers / anti-air in a radius; buildings in the way stop line fire
 *  - transports loop between a Storm Geyser and the Temple, carrying crystals until the geyser is depleted,
 *    then move on to the non-depleted geyser closest to the Temple
 *  - the High Priest cannot be killed by units, only immobilized at ≤50 % HP; an enemy transport then
 *    carries him to its altar, where the enemy priest wards five runes to sacrifice him → that
 *    player is defeated
 *
 * docs/game-rules.md lists every rule of the original with its source and how this code differs.
 *
 * Approximations still to verify against the original (marked TODO):
 *  - energy: generators give 1 energy of their theme, a temple 2; a unit needs energy per its level but does
 *    not consume it permanently (original: "once built units don't consume energy")
 */
import { OUTPOST } from './unit-types.js';
import { hashWorld } from './checksum.js';
import { groundJoined, dropPiece, pieceSite, type PieceCommand } from './rules/bridges.js';
import { BRIDGE_SCAN, ageBridges } from './rules/bridge-decay.js';
import { landShots } from './rules/shots.js';
import { tickBuilding } from './rules/combat.js';
import { cellOf, flightTicks, launchSpot, tickAirBase, tickFlyer } from './rules/flyers.js';
import { FLYER_SCALE } from './rules/reach.js';
import { inject, pieceInterval, sendStorm, tickPlayer } from './rules/economy.js';
import { campaignGeysers, tickGeysers } from './rules/geysers.js';
import { energy } from './rules/energy.js';
import { canBuild, build } from './rules/building.js';
import { meltdown, salvage } from './rules/salvage.js';
import { produce, upgradeWorkshop } from './rules/workshops.js';
import { tickTransport, moveTransport } from './rules/movement.js';
import { collect, pickupCrystal, unload } from './rules/carrying.js';
import { tickPriest, movePriest } from './rules/priest.js';
import { altarGift } from './rules/ritual.js';
import { capturePriest } from './rules/capture.js';
import { alliance } from './rules/alliance.js';
import { declareDraw, presence, tickDraw } from './rules/draw.js';
import { castSpell, pray, takeSpell, tickObelisks } from './rules/spells.js';
import { liftVeils, spellbound } from './rules/spell-effects.js';
import { Pathfinder, airPath } from './spatial/pathfinding.js';
import { CellIndex } from './cell-index.js';
import { Rng } from './rng.js';
import { flies, type DefTable, type UnitDef, type UnitGroup, type Theme } from './defs.js';
import {
  W,
  H,
  GEYSER_STOCK,
  ENERGY_RANGE,
  PRIEST_HP,
  MAX_FACING,
  Terrain,
  isGround,
  type Player,
  type Building,
  type Transport,
  type Priest,
  type Crystal,
  type Geyser,
  INJECTION_VALUES,
  type GeyserState,
  type Injections,
  type SpellOption,
  GIFT_STORM,
  type Obelisk,
  type Flyer,
  type Entity,
  type Facing,
  type Shot,
  DIRS,
  HAND_SIZE,
  DEFAULT_UNIT_RATE,
  DEFAULT_KILL_REWARD,
} from './state.js';
import type { Command, CommandError, CommandResult } from './commands.js';
import type { Event, EventInput } from './events.js';
import { carriesOn, standable } from './spatial/footing.js';
import type { DeepReadonly, WayTo, WorldView } from './view.js';
import {
  packGrid,
  parseSnapshot,
  RULES_VERSION,
  SNAPSHOT_VERSION,
  unpackGrid,
  type WorldSnapshot,
} from './snapshot.js';
import { assertWorldInvariants } from './invariants.js';
export * from './state.js';

export const GEYSER_ISLAND_SIZE = 3; // neutral island a geyser sits on
export const RESIDENCE_FOOT = 4; // foot_x and foot_y of residence.type
export * from './commands.js';
export * from './events.js';

/** The options of a battle that are plain values: they go into a snapshot as they are. */
const PLAIN_OPTIONS = [
  'bridgeSet',
  'bridgeSlots',
  'unitRate',
  'killReward',
  'geyserStock',
  'energyRange',
  'anyCapture',
  'multiplayer',
  'spells',
  'sending',
  'alliances',
  'breakable',
] as const;

type PlainOptions = Pick<World, (typeof PLAIN_OPTIONS)[number]>;

/** The grids of the map, packed in a snapshot. */
const GRIDS = ['terrain', 'owner', 'links', 'isles', 'wear', 'occupant'] as const;

function plainOptions(from: PlainOptions): PlainOptions {
  return Object.fromEntries(PLAIN_OPTIONS.map((key) => [key, from[key]])) as PlainOptions;
}

export class World {
  tick = 0;
  /** Derived presentation counter, excluded from the authoritative hash. */
  terrainRevision = 0;
  readonly terrain = new Uint8Array(W * H);
  readonly owner = new Uint8Array(W * H); // island/bridge owner
  /** Sides each bridge cell joins on (bits as in DIRS). 0 on bridge means it was laid without a
   * piece and joins on every side. For a cell of an islet, the sides it joins the rest of the islet
   * on; 0 on the ground of an island. */
  readonly links = new Uint8Array(W * H);
  /** The island each cell of a map's islands is of, from 1; 0 for all other ground. Two islands
   * that touch are still two (the island id of the original's `isle` objects). */
  readonly isles = new Uint8Array(W * H);
  /** Time a bridge cell has left, 1 to 7, once it has begun to wear; 0 while it has not. */
  readonly wear = new Uint8Array(W * H);
  /** Bridge cells out of sight under Invisibility, each with the tick it comes back into it. */
  readonly veils = new Map<number, number>();
  /** Entity id of the building, geyser or Obelisk on the cell, 0 = none. A Priest is not in it:
   * he may stand on the edge of a building's footprint (`priestAt`). */
  readonly occupant = new Int32Array(W * H);
  readonly entities = new Map<number, Entity>();
  readonly players = new Map<number, Player>();
  /** Buildings an explosion brought down during the current step. They go up on the next one, so a
   * chain reaction advances one link a tick whatever the order of the entities. Not saved: it is
   * empty between steps. */
  readonly blasted = new Set<number>();
  /** Missiles on their way, in the order they were fired. */
  readonly shots: Shot[] = [];
  /** Top-left cells of the Residences: "You cannot move or destroy a residence. And you can't
   * build on top of it." They are no entity, so nothing targets them, and they are walked over
   * (residence.type is `dropBlocking`, not `blocking`). */
  readonly residences: [number, number][] = [];
  /** Every Priest made, for `priestAt`; one gone from `entities` is skipped. */
  private readonly priests: Priest[] = [];
  readonly events: Event[] = [];
  private nextId = 1;
  private readonly transports = new CellIndex<Transport>(W, H);
  private readonly pathfinder = new Pathfinder();
  readonly rng: Rng;
  winner: number | null = null;
  /** Bridge set the Temples draw pieces from, an index into BRIDGE_SETS. */
  bridgeSet = 0;
  /** Bridge pieces a player's Production Window holds: 2, 4 or 6. */
  bridgeSlots: number = HAND_SIZE;
  /** Seconds a unit type cannot be laid again after one is laid (the Unit Rate option). */
  unitRate: number = DEFAULT_UNIT_RATE;
  /** Per cent of an enemy unit's cost paid for destroying it (the Kill Reward option). */
  killReward: number = DEFAULT_KILL_REWARD;
  /** Storm Power a new geyser holds (the Money per Geyser option). */
  geyserStock: number = GEYSER_STOCK;
  /** Cells a Temple's or Generator's Energy reaches (the Generator Range option). */
  energyRange: number = ENERGY_RANGE;
  /** `allowAnyCapture` of a mission: a transport may carry off a friendly Priest, to save him. */
  anyCapture = false;
  /** A battle of multiplayer rather than of the campaign: the Sacrifice's gift window, the ban on
   * an early Sacrifice. */
  multiplayer = false;
  /** The Spells option of a multiplayer battle. */
  spells: SpellOption = 'none';
  /** Spells = Obelisks: Obelisks still to come up, and the tick the next is due. */
  obelisks = { left: 0, next: 0 };
  /** New geysers during the battle: their options, pool and timer. */
  geysers: GeyserState = campaignGeysers();
  /** "Allow Sending Money": whether the sides may send Storm Power to each other. */
  sending = false;
  /** "Alliances" and "Alliances Breakable": whether the players may make and break them. */
  alliances = false;
  breakable = false;
  /** The Resource Injections and Injection Value options; the campaign has none. */
  injections: Injections = { interval: 0, value: INJECTION_VALUES[0] };

  constructor(
    public readonly defs: DefTable,
    seed: number,
  ) {
    this.rng = new Rng(seed);
  }

  static fromSnapshot(raw: unknown): World {
    const snapshot = parseSnapshot(raw);
    const world = new World(new Map(snapshot.defs.map((def) => [def.id, def])), snapshot.rngState);
    world.tick = snapshot.tick;
    world.nextId = snapshot.nextId;
    world.winner = snapshot.winner;
    world.obelisks = snapshot.obelisks;
    world.geysers = snapshot.geysers;
    world.injections = snapshot.injections;
    Object.assign(world, plainOptions(snapshot));

    for (const grid of GRIDS) {
      unpackGrid(snapshot[grid], world[grid]);
    }

    for (const entity of snapshot.entities) {
      world.entities.set(entity.id, entity);

      if (entity.kind === 'priest') {
        world.priests.push(entity);
      }
    }

    world.shots.push(...snapshot.shots);
    world.residences.push(...snapshot.residences);

    for (const [cell, until] of snapshot.veils) {
      world.veils.set(cell, until);
    }

    for (const player of snapshot.players) {
      world.players.set(player.id, { ...player, tech: new Set(player.tech) });
    }

    assertWorldInvariants(world);
    return world;
  }

  /**
   * The world as data for another thread, unchecked: the grids are packed and the rest is as it
   * stands, to be cloned by the message. `fromSnapshot` on the other side checks it as it reads it;
   * checking here would cost the frame what the hand-off is meant to save.
   */
  handoff(): unknown {
    return {
      ...this.header(),
      terrain: packGrid(this.terrain),
      owner: packGrid(this.owner),
      links: packGrid(this.links),
      isles: packGrid(this.isles),
      wear: packGrid(this.wear),
      veils: [...this.veils],
      occupant: packGrid(this.occupant),
      defs: [...this.defs.values()],
      entities: [...this.entities.values()],
      shots: this.shots,
      residences: this.residences,
      players: [...this.players.values()].map((player) => ({ ...player, tech: [...player.tech] })),
    };
  }

  private header() {
    return {
      formatVersion: SNAPSHOT_VERSION,
      rulesVersion: RULES_VERSION,
      tick: this.tick,
      rngState: this.rng.state(),
      nextId: this.nextId,
      winner: this.winner,
      ...plainOptions(this),
      obelisks: { ...this.obelisks },
      geysers: structuredClone(this.geysers),
      injections: { ...this.injections },
    };
  }

  /** The world as JSON-safe data of its own, checked. */
  snapshot(): WorldSnapshot {
    assertWorldInvariants(this);
    return parseSnapshot(this.handoff());
  }

  // ---------- setup ----------
  addPlayer(
    id: number,
    name: string,
    theme: Theme,
    storm: number,
    tech: string[],
    {
      allies = [],
      income = 0,
      altarLevel = 1,
      ai = false,
      advantage = null,
    }: Partial<Pick<Player, 'allies' | 'income' | 'altarLevel' | 'ai' | 'advantage'>> = {},
  ): Player {
    const p: Player = {
      id,
      name,
      theme,
      storm,
      tech: new Set(tech.map((t) => t.toLowerCase())),
      hand: [],
      pieceTimer: pieceInterval(advantage),
      piecesDrawn: 0,
      refresh: [],
      clocks: [],
      alive: true,
      allies: [...allies].sort((a, b) => a - b),
      asks: [],
      income,
      advantage: advantage && { ...advantage },
      altarLevel,
      home: null,
      ai,
      draw: 0,
      absent: false,
    };
    this.players.set(id, p);
    return p;
  }

  /** Fill a rectangle with island cells owned by `owner`, 0 for nobody. */
  addIsland(x0: number, y0: number, w: number, h: number, owner: number): void {
    this.invalidateTerrain();

    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        if (this.inside(x, y)) {
          this.terrain[y * W + x] = Terrain.Island;
          this.owner[y * W + x] = owner;
          this.links[y * W + x] = 0;
        }
      }
    }
  }

  /**
   * Turn the open sky under a rectangle into an islet, the ground of its own that a geyser or a unit
   * stands on; false if none of it was sky. Its cells join each other and nothing past its edge but
   * bridge, which `links` tells of them: so ground that touches it is no way on to it. The single
   * cell under an Obelisk has no sides within to tell of, and is open like an island.
   */
  addIslet(x0: number, y0: number, w: number, h: number, owner: number): boolean {
    let made = false;

    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        if (this.inside(x, y) && this.terrain[y * W + x] === Terrain.Sky) {
          const north = Number(y > y0);
          const east = Number(x < x0 + w - 1);
          const south = Number(y < y0 + h - 1);
          const west = Number(x > x0);
          this.terrain[y * W + x] = Terrain.Island;
          this.owner[y * W + x] = owner;
          this.links[y * W + x] = north | (east << 1) | (south << 2) | (west << 3);
          made = true;
        }
      }
    }

    if (made) {
      this.invalidateTerrain();
    }

    return made;
  }

  /** The islet under a building is open sky again. */
  dropIslet(b: Readonly<Pick<Building, 'x' | 'y' | 'fx' | 'fy'>>): void {
    for (let y = b.y; y < b.y + b.fy; y++) {
      for (let x = b.x; x < b.x + b.fx; x++) {
        this.terrain[this.at(x, y)] = Terrain.Sky;
        this.owner[this.at(x, y)] = 0;
        this.links[this.at(x, y)] = 0;
      }
    }

    this.invalidateTerrain();
  }

  /** `islet` false leaves the ground as it is: the geyser stands on an island. */
  addGeyser(x: number, y: number, stock = this.geyserStock, islet = true): Geyser {
    if (islet) {
      this.addIslet(x - 1, y - 1, GEYSER_ISLAND_SIZE, GEYSER_ISLAND_SIZE, 0);
    }

    const g: Geyser = {
      id: this.nextId++,
      kind: 'geyser',
      x,
      y,
      stock,
    };
    this.entities.set(g.id, g);
    this.occupant[y * W + x] = g.id;
    this.geysers.made++;
    return g;
  }

  /** An Obelisk holding a Spell. It stands on the ground that is there. */
  addObelisk(x: number, y: number, spell: string): Obelisk {
    const o: Obelisk = { id: this.nextId++, kind: 'obelisk', x, y, spell: this.def(spell).id };
    this.entities.set(o.id, o);
    this.occupant[y * W + x] = o.id;
    return o;
  }

  addPriest(owner: number, x: number, y: number): Priest {
    const p: Priest = {
      id: this.nextId++,
      kind: 'priest',
      owner,
      x,
      y,
      hp: PRIEST_HP,
      hpMax: PRIEST_HP,
      state: 'normal',
      carriedBy: null,
      chainedAt: null,
      runes: 0,
      runeTimer: 0,
      path: [],
      move: 0,
      carrying: null,
      goal: 'idle',
      target: null,
      spell: null,
      prayer: null,
      praying: 0,
      casting: 0,
      paralyzed: 0,
      invisible: 0,
    };
    this.entities.set(p.id, p);
    this.priests.push(p);
    return p;
  }

  /** Place a building ignoring rules (scenario setup). */
  spawnBuilding(type: string, owner: number, x: number, y: number, facing: Facing = 0): Building {
    const def = this.def(type);
    const b: Building = {
      id: this.nextId++,
      kind: 'building',
      type: def.id,
      owner,
      x,
      y,
      fx: def.footX,
      fy: def.footY,
      hp: def.hp,
      hpMax: def.hp,
      facing,
      target: null,
      cooldown: 0,
      barrel: -1,
      lastHit: 0,
      burst: 0,
      killer: 0,
      islet: false,
      regrow: 0,
      rising: 0,
      builder: null,
      paralyzed: 0,
      invisible: 0,
      slots: [],
      upgrades: 0,
      upgrading: 0,
      gift: GIFT_STORM,
    };
    const player = this.players.get(owner);

    if (player && (def.cls === 'Energy' || def.id === OUTPOST)) {
      player.home ??= this.at(x, y);
    }

    this.entities.set(b.id, b);
    this.forFoot(b, (i) => {
      this.occupant[i] = b.id;
    });
    return b;
  }

  spawnTransport(type: string, owner: number, x: number, y: number): Transport {
    const def = this.def(type);
    const t: Transport = {
      id: this.nextId++,
      kind: 'transport',
      type: def.id,
      owner,
      x,
      y,
      hp: def.hp,
      hpMax: def.hp,
      carrying: null,
      path: [],
      move: 0,
      goal: 'idle',
      target: null,
      spell: null,
      casting: 0,
      rising: 0,
      heading: null,
      aloft: false,
      climbing: 0,
      paralyzed: 0,
      invisible: 0,
    };
    this.entities.set(t.id, t);
    return t; // transports do not block cells
  }

  // ---------- queries ----------
  def(type: string): UnitDef {
    const d = this.defs.get(type) ?? this.defs.get(type.toLowerCase());

    if (!d) {
      throw new Error('unknown unit ' + type);
    }

    return d;
  }

  inside(x: number, y: number): boolean {
    return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < W && y < H;
  }

  at(x: number, y: number): number {
    return y * W + x;
  }

  isOwnGround(p: number, x: number, y: number): boolean {
    return (
      this.inside(x, y) && isGround(this.terrain[this.at(x, y)]) && this.owner[this.at(x, y)] === p
    );
  }

  /** Whether the ground at (x, y) carries on into its neighbour on the side `dir`, an index into
   * DIRS: both cells are ground and each joins on the side that faces the other. Bridge joins only
   * where its piece does, so two bridges lying side by side are not joined, and an islet joins
   * nothing but bridge past its edge. The original's pathfinder asks the same of every step
   * (FUN_0044c8f0). */
  joined(x: number, y: number, dir: number): boolean {
    const [dx, dy] = DIRS[dir]!;
    const nx = x + dx;
    const ny = y + dy;

    if (!this.inside(x, y) || !this.inside(nx, ny)) {
      return false;
    }

    return carriesOn(this, this.at(x, y), this.at(nx, ny), dir);
  }

  /** Walkable for a transport/priest: any island or bridge cell, whoever owns it, but the inside
   * of a building. The help has transports heading for geysers "even in enemy territory" and
   * fetching enemy priests, so ownership does not restrict movement; the player argument is kept
   * for callers. A building blocks only the cells within the rim of its footprint: walkers pass
   * along its edge even when it stands flush against their way (footing.ts). Priests also avoid geysers, Obelisks and other priests (`takenBy`). */
  walkable(_player: number, x: number, y: number): boolean {
    return this.inside(x, y) && standable(this, this.at(x, y), x, y);
  }

  /** The Priest standing on (x, y), on his feet or down; not one carried or chained. */
  priestAt(x: number, y: number, among: readonly Priest[] = this.priests): Priest | undefined {
    for (const p of among) {
      if (
        p.x === x
        && p.y === y
        && (p.state === 'normal' || p.state === 'down')
        && this.entities.get(p.id) === p
      ) {
        return p;
      }
    }

    return undefined;
  }

  /** Whether something on (x, y) keeps a Priest or a new unit off it: a geyser, an Obelisk or a
   * standing Priest. Buildings are left to `walkable`. */
  takenBy(x: number, y: number): boolean {
    const occ = this.entities.get(this.occupant[this.at(x, y)] ?? 0);
    return (occ !== undefined && occ.kind !== 'building') || this.priestAt(x, y) !== undefined;
  }

  /** Whether (x, y) lies under a Residence, where nothing can be built. */
  residenceAt(x: number, y: number): boolean {
    return this.residences.some(
      ([rx, ry]) => x >= rx && x < rx + RESIDENCE_FOOT && y >= ry && y < ry + RESIDENCE_FOOT,
    );
  }

  private forFoot(b: Building, f: (i: number) => void): void {
    for (let y = b.y; y < b.y + b.fy; y++) {
      for (let x = b.x; x < b.x + b.fx; x++) {
        f(this.at(x, y));
      }
    }
  }

  building(id: number): Building | undefined {
    const e = this.entities.get(id);
    return e?.kind === 'building' ? e : undefined;
  }

  priestOf(p: number): Priest | undefined {
    for (const e of this.entities.values()) {
      if (e.kind === 'priest' && e.owner === p) {
        return e;
      }
    }

    return undefined;
  }

  /** Whether two sides fight each other: two different players, neither of whom names the other
   * an ally. Things of nobody (owner 0) are nobody's enemy. */
  hostile(a: number, b: number): boolean {
    if (a === b || a === 0 || b === 0) {
      return false;
    }

    return !this.players.get(a)?.allies.includes(b) && !this.players.get(b)?.allies.includes(a);
  }

  /** The player's Temple: the building of class Energy. */
  templeOf(p: number): Building | undefined {
    return this.buildingsOf(p).find((b) => this.def(b.type).cls === 'Energy' && b.rising === 0);
  }

  attachedGround(p: number, type?: string): Uint8Array | null {
    return groundJoined(this, p, type);
  }

  /** Where the player's crystals go: his Temple and his Outposts, once built. */
  depotsOf(p: number): Building[] {
    return this.buildingsOf(p).filter(
      (b) => b.rising === 0 && (this.def(b.type).cls === 'Energy' || b.type === OUTPOST),
    );
  }

  buildingsOf(p: number, group?: UnitGroup): Building[] {
    const r: Building[] = [];

    for (const e of this.entities.values()) {
      if (e.kind === 'building' && e.owner === p && (!group || this.def(e.type).group === group)) {
        r.push(e);
      }
    }

    return r;
  }

  energy(p: number): { own: number; total: number } {
    return energy(this, p);
  }

  view(): WorldView {
    return this;
  }

  canBuild(command: {
    player: number;
    type: string;
    x: number;
    y: number;
    facing?: number;
  }): CommandError | null {
    return canBuild(this, command);
  }

  canDropPiece(command: PieceCommand): CommandError | null {
    if (!this.players.has(command.player)) {
      return 'no player';
    }

    if (this.winner !== null) {
      return 'game over';
    }

    const site = pieceSite(this, command);
    return 'error' in site ? site.error : null;
  }

  /** Internal rule hook; gameplay callers must use commands. */
  /** Transports standing on a cell, in entity order. */
  transportsAt(x: number, y: number): readonly Transport[] {
    return this.transports.at(x, y) ?? [];
  }

  moveTransportIndex(transport: Transport, previousX: number, previousY: number): void {
    this.transports.move(transport, previousX, previousY);
  }

  // ---------- commands ----------
  execute(command: Command): CommandResult {
    const error = this.apply(command);
    return error === null ? { ok: true } : { ok: false, error };
  }

  /** Legacy setup/debug API. Runtime command submission uses execute/step. */
  apply(c: Command): CommandError | null {
    const pl = this.players.get(c.player);

    if (!pl) {
      return 'no player';
    }

    if (this.winner !== null) {
      return 'game over';
    }

    if ('x' in c && !this.inside(c.x, c.y)) {
      return 'bad coordinates';
    }

    if (
      c.t === 'build'
      && c.facing !== undefined
      && (!Number.isInteger(c.facing) || c.facing < 0 || c.facing > MAX_FACING)
    ) {
      return 'bad facing';
    }

    if (c.t === 'dropPiece' && (!Number.isInteger(c.hand) || !Number.isInteger(c.rot))) {
      return 'bad piece';
    }

    switch (c.t) {
      case 'dropPiece':
        return dropPiece(this, c);
      case 'build':
        return build(this, c);
      case 'collect':
        return collect(this, c);
      case 'pickupCrystal':
        return pickupCrystal(this, c);
      case 'movePriest':
        return movePriest(this, c);
      case 'moveTransport':
        return moveTransport(this, c);
      case 'capturePriest':
        return capturePriest(this, c);
      case 'salvage':
        return salvage(this, c);
      case 'meltdown':
        return meltdown(this, c);
      case 'takeSpell':
        return takeSpell(this, c);
      case 'castSpell':
        return castSpell(this, c);
      case 'pray':
        return pray(this, c);
      case 'altarGift':
        return altarGift(this, c);
      case 'declareDraw':
        return declareDraw(this, c);
      case 'sendStorm':
        return sendStorm(this, c);
      case 'alliance':
        return alliance(this, c);
      case 'presence':
        return presence(this, c);
      case 'dropCargo':
        return unload(this, c);
      case 'produce':
        return produce(this, c);
      case 'upgradeWorkshop':
        return upgradeWorkshop(this, c);
    }
  }

  // ---------- simulation ----------
  step(cmds: Command[] = []): void {
    this.blasted.clear();

    for (const c of cmds) {
      const result = this.execute(c);

      if (!result.ok) {
        this.emit({ what: 'rejected', who: c.player, data: { cmd: c.t, err: result.error } });
      }
    }

    this.transports.reset();

    for (const entity of this.entities.values()) {
      if (entity.kind === 'transport') {
        this.transports.add(entity);
      }
    }

    this.tick++;

    for (const player of this.players.values()) {
      tickPlayer(this, player);
    }

    if (this.tick % BRIDGE_SCAN === 0) {
      ageBridges(this);
    }

    liftVeils(this);
    landShots(this);
    tickGeysers(this);
    inject(this);
    tickObelisks(this);
    const tickEntities = [...this.entities.values()];

    for (const e of tickEntities) {
      if (!this.entities.has(e.id)) {
        continue;
      }

      if ('hp' in e && spellbound(e)) {
        continue;
      }

      if (e.kind === 'transport') {
        this.tickTransport(e);
      } else if (e.kind === 'priest') {
        this.tickPriest(e);
      } else if (e.kind === 'building') {
        this.tickBuilding(e);
      } else if (e.kind === 'flyer') {
        tickFlyer(this, e);
      }
    }

    tickDraw(this);
  }

  /** Internal rule hook: a flyer goes up over the middle of what sent it, an air base or the
   * transport whose Spell summoned it. Only a base is a home to go back to. */
  spawnFlyer(
    type: string,
    owner: number,
    from: Building | { kind: 'spot'; x: number; y: number },
  ): Flyer {
    const def = this.def(type);
    const [fx, fy] = from.kind === 'building' ? [from.fx, from.fy] : [1, 1];
    const hx = from.x * FLYER_SCALE + (fx * FLYER_SCALE) / 2;
    const hy = from.y * FLYER_SCALE + (fy * FLYER_SCALE) / 2;
    const [px, py] = launchSpot(def.id, [hx, hy]);
    const f: Flyer = {
      id: this.nextId++,
      kind: 'flyer',
      type: def.id,
      owner,
      x: cellOf(px),
      y: cellOf(py),
      px,
      py,
      // The Dust Devil has no hit points in its data: nothing can shoot it down.
      hp: def.hp || 1,
      hpMax: def.hp || 1,
      home: from.kind === 'building' ? from.id : null,
      hx,
      hy,
      target: null,
      since: 0,
      life: flightTicks(def),
      cooldown: 0,
      returning: false,
      paralyzed: 0,
      invisible: 0,
    };
    this.entities.set(f.id, f);
    return f;
  }

  /** Internal rule hook; a crystal only forms in the hands of the transport mining a geyser. */
  spawnCrystal(carrier: Transport | Priest, value: number): Crystal {
    const c: Crystal = {
      id: this.nextId++,
      kind: 'crystal',
      x: carrier.x,
      y: carrier.y,
      value,
      carriedBy: carrier.id,
    };
    this.entities.set(c.id, c);
    return c;
  }

  private tickTransport(t: Transport): void {
    tickTransport(this, t);
  }

  private tickPriest(p: Priest): void {
    tickPriest(this, p);
  }

  private tickBuilding(building: Building): void {
    tickBuilding(this, building);

    if (this.entities.has(building.id)) {
      tickAirBase(this, building);
    }
  }

  adjacentTo(x: number, y: number, b: Building): boolean {
    return (
      x >= b.x - 1
      && x <= b.x + b.fx
      && y >= b.y - 1
      && y <= b.y + b.fy
      && !(x >= b.x && x < b.x + b.fx && y >= b.y && y < b.y + b.fy)
    );
  }

  findPath(
    p: number,
    sx: number,
    sy: number,
    goal: (c: [number, number]) => boolean,
    avoidOccupied = false,
  ): [number, number][] | null {
    return this.pathfinder.find(this, p, sx, sy, goal, avoidOccupied);
  }

  floodFrom(p: number, sx: number, sy: number): WayTo {
    return this.pathfinder.flood(this, p, sx, sy);
  }

  /** The way of a transport or a Priest to the nearest cell that meets `goal`: over ground and
   * joined bridge for those on foot, over anything for an Aerial Transport. */
  wayOf(
    e: DeepReadonly<Transport> | DeepReadonly<Priest>,
    goal: (c: [number, number]) => boolean,
  ): [number, number][] | null {
    return e.kind === 'transport' && flies(this.def(e.type))
      ? airPath(e.x, e.y, goal)
      : this.findPath(e.owner, e.x, e.y, goal, e.kind === 'priest');
  }

  /** The way of a carrier to a thing it is to pick up: onto its cell, where the original takes it
   * (FUN_0042afe0), or beside it where nobody can stand there: over the sky, or for a Priest at an
   * Obelisk. */
  wayOnto(
    e: DeepReadonly<Transport> | DeepReadonly<Priest>,
    thing: { readonly x: number; readonly y: number },
  ): [number, number][] | null {
    const away = ([x, y]: [number, number]) => Math.abs(x - thing.x) + Math.abs(y - thing.y);
    return this.wayOf(e, (cell) => away(cell) === 0) ?? this.wayOf(e, (cell) => away(cell) <= 1);
  }

  /** Call after bulk edits to terrain/owner arrays, e.g. a scenario editor. */
  invalidateTerrain(): void {
    this.terrainRevision++;
  }

  /** Consume transient notifications. Events are not simulation state or a replay. */
  drainEvents(): Event[] {
    return this.events.splice(0);
  }

  /** Internal rule hook; notifications are not authoritative state. */
  emit(event: EventInput): void {
    this.events.push({ tick: this.tick, ...event });
  }

  /** FNV-1a checksum of all state that affects future ticks, plus unit definitions.
   * Map insertion order is included because it defines system update/target order.
   * This detects accidental divergence; it is not a cryptographic checksum.
   */
  hash(): number {
    return hashWorld(this, this.rng.state(), this.nextId);
  }
}
