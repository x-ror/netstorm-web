/**
 * The parts of a snapshot read from data nobody vouches for: units, players, shots and geysers. A field
 * that does not fit throws.
 */
import { UNIT_CLASSES, UNIT_GROUPS, type UnitDef } from './defs.js';
import {
  W,
  H,
  MAX_ID,
  MAX_PLAYERS,
  FACINGS,
  MAX_UPGRADES,
  HEADINGS,
  MAX_HAND,
  PIECES,
  PIECE_HARDEN,
  MAX_ALTAR_UPGRADES,
  INJECTION_INTERVALS,
  INJECTION_VALUES,
  MAX_UINT32,
  GEYSER_ZONES,
  GEYSER_PLACEMENTS,
  GEYSER_INTERVALS,
  GEYSER_RESPAWNS,
  type Player,
  type Entity,
  type Shot,
  type Advantage,
  type Injections,
  type GeyserState,
  type Building,
  type Flyer,
  type Priest,
  type Transport,
} from './state.js';
import {
  record,
  keys,
  text,
  choice,
  integer,
  finite,
  boolean,
  list,
  nullableId,
} from './validation.js';

/** A grid of the map, row by row, as runs of one value: value, cells, value, cells… Most of the map is
 * sky, so they are far shorter than its cells written out. */
export type Runs = number[];

export type SnapshotPlayer = Omit<Player, 'tech'> & { tech: string[] };

export function parseDef(raw: unknown): UnitDef {
  const value = record(raw, 'definition');
  keys(
    value,
    [
      'id',
      'name',
      'cls',
      'theme',
      'level',
      'cost',
      'hp',
      'range',
      'dps',
      'footX',
      'footY',
      'height',
      'speed',
      'turning',
      'group',
      'delay',
      'lifeSpan',
      'airRange',
      'airDamage',
      'createsIsland',
      'onRim',
      'castTime',
      'prayTime',
      'effectTime',
      'spawns',
    ],
    'definition',
  );
  const id = text(value.id, 'definition.id');

  if (!id || id !== id.toLowerCase()) {
    throw new TypeError('Invalid definition id');
  }

  return {
    id,
    name: text(value.name, 'definition.name'),
    cls: choice(value.cls, UNIT_CLASSES, 'definition.cls'),
    theme:
      value.theme === null
        ? null
        : choice(value.theme, ['sun', 'wind', 'rain', 'thunder'], 'definition.theme'),
    level: integer(value.level, 'definition.level'),
    cost: finite(value.cost, 'definition.cost'),
    hp: finite(value.hp, 'definition.hp'),
    range: finite(value.range, 'definition.range'),
    dps: finite(value.dps, 'definition.dps'),
    footX: integer(value.footX, 'definition.footX', 0, W),
    footY: integer(value.footY, 'definition.footY', 0, H),
    height: integer(value.height, 'definition.height', 0, H),
    speed: finite(value.speed, 'definition.speed'),
    turning: finite(value.turning, 'definition.turning'),
    group: choice(value.group, UNIT_GROUPS, 'definition.group'),
    delay: finite(value.delay, 'definition.delay'),
    lifeSpan: finite(value.lifeSpan, 'definition.lifeSpan'),
    airRange: finite(value.airRange, 'definition.airRange'),
    airDamage: finite(value.airDamage, 'definition.airDamage'),
    createsIsland: boolean(value.createsIsland, 'definition.createsIsland'),
    onRim: boolean(value.onRim, 'definition.onRim'),
    castTime: finite(value.castTime, 'definition.castTime'),
    prayTime: finite(value.prayTime, 'definition.prayTime'),
    effectTime: finite(value.effectTime, 'definition.effectTime'),
    spawns: integer(value.spawns, 'definition.spawns'),
  };
}

function parsePath(raw: unknown): [number, number][] {
  return list(raw, 'path').map((cell) => {
    const pair = list(cell, 'path cell');

    if (pair.length !== 2) {
      throw new TypeError('Path cell must have two coordinates');
    }

    return [integer(pair[0], 'path.x', 0, W - 1), integer(pair[1], 'path.y', 0, H - 1)];
  });
}

const COMMON_KEYS = ['id', 'kind', 'x', 'y'];
const LIVING_KEYS = [...COMMON_KEYS, 'owner', 'hp', 'hpMax', 'paralyzed', 'invisible'];

/** What everything with hit points has, read already, and the rest of its record. */
interface Body
  extends Pick<Building, 'id' | 'x' | 'y' | 'owner' | 'hp' | 'hpMax' | 'paralyzed' | 'invisible'> {
  value: Record<string, unknown>;
}

export function parseEntity(raw: unknown): Entity {
  const value = record(raw, 'entity');
  const kind = choice(
    value.kind,
    ['building', 'transport', 'priest', 'crystal', 'geyser', 'flyer', 'obelisk'],
    'entity.kind',
  );
  const id = integer(value.id, 'entity.id', 1, MAX_ID);
  const x = integer(value.x, 'entity.x', 0, W - 1);
  const y = integer(value.y, 'entity.y', 0, H - 1);

  if (kind === 'crystal') {
    keys(value, [...COMMON_KEYS, 'value', 'carriedBy'], 'crystal');
    return {
      id,
      kind,
      x,
      y,
      value: integer(value.value, 'crystal.value', 1),
      carriedBy: nullableId(value.carriedBy, 'crystal.carriedBy'),
    };
  }

  if (kind === 'geyser') {
    keys(value, [...COMMON_KEYS, 'stock'], 'geyser');
    return {
      id,
      kind,
      x,
      y,
      stock: integer(value.stock, 'geyser.stock'),
    };
  }

  if (kind === 'obelisk') {
    keys(value, [...COMMON_KEYS, 'spell'], 'obelisk');
    return { id, kind, x, y, spell: text(value.spell, 'obelisk.spell') };
  }

  const owner = integer(value.owner, 'entity.owner', 0, MAX_PLAYERS);
  const hp = finite(value.hp, 'entity.hp');
  const hpMax = finite(value.hpMax, 'entity.hpMax');

  if (hp > hpMax) {
    throw new TypeError('Entity HP exceeds maximum');
  }

  const paralyzed = integer(value.paralyzed, 'entity.paralyzed', 0);
  const invisible = integer(value.invisible, 'entity.invisible', 0);
  const body = { value, id, x, y, owner, hp, hpMax, paralyzed, invisible };

  switch (kind) {
    case 'building':
      return parseBuilding(body);
    case 'flyer':
      return parseFlyer(body);
    case 'transport':
      return parseTransport(body);
    case 'priest':
      return parsePriest(body);
  }
}

function parseBuilding({
  value,
  id,
  x,
  y,
  owner,
  hp,
  hpMax,
  paralyzed,
  invisible,
}: Body): Building {
  keys(
    value,
    [
      ...LIVING_KEYS,
      'type',
      'fx',
      'fy',
      'facing',
      'target',
      'cooldown',
      'barrel',
      'lastHit',
      'burst',
      'killer',
      'islet',
      'regrow',
      'rising',
      'builder',
      'slots',
      'upgrades',
      'upgrading',
      'gift',
    ],
    'building',
  );
  return {
    id,
    kind: 'building',
    type: text(value.type, 'building.type'),
    owner,
    x,
    y,
    fx: integer(value.fx, 'building.fx', 0, W),
    fy: integer(value.fy, 'building.fy', 0, H),
    hp,
    hpMax,
    facing: choice(value.facing, FACINGS, 'building.facing'),
    target: nullableId(value.target, 'building.target'),
    cooldown: integer(value.cooldown, 'building.cooldown'),
    barrel: integer(value.barrel, 'building.barrel', -1),
    lastHit: integer(value.lastHit, 'building.lastHit'),
    burst: integer(value.burst, 'building.burst', -1),
    killer: integer(value.killer, 'building.killer', 0, MAX_PLAYERS),
    islet: boolean(value.islet, 'building.islet'),
    regrow: integer(value.regrow, 'building.regrow', 0),
    rising: integer(value.rising, 'building.rising', 0),
    builder: nullableId(value.builder, 'building.builder'),
    paralyzed,
    invisible,
    slots: list(value.slots, 'building.slots').map((slot) => text(slot, 'building.slot')),
    upgrades: integer(value.upgrades, 'building.upgrades', 0, MAX_UPGRADES),
    upgrading: integer(value.upgrading, 'building.upgrading', 0),
    gift: text(value.gift, 'building.gift'),
  };
}

function parseFlyer({ value, id, x, y, owner, hp, hpMax, paralyzed, invisible }: Body): Flyer {
  keys(
    value,
    [
      ...LIVING_KEYS,
      'type',
      'px',
      'py',
      'home',
      'hx',
      'hy',
      'target',
      'since',
      'life',
      'cooldown',
      'returning',
    ],
    'flyer',
  );
  return {
    id,
    kind: 'flyer',
    type: text(value.type, 'flyer.type'),
    owner,
    x,
    y,
    px: integer(value.px, 'flyer.px', 0),
    py: integer(value.py, 'flyer.py', 0),
    hp,
    hpMax,
    home: nullableId(value.home, 'flyer.home'),
    hx: integer(value.hx, 'flyer.hx', 0),
    hy: integer(value.hy, 'flyer.hy', 0),
    target: nullableId(value.target, 'flyer.target'),
    since: integer(value.since, 'flyer.since', 0),
    life: integer(value.life, 'flyer.life'),
    cooldown: integer(value.cooldown, 'flyer.cooldown', 0),
    returning: boolean(value.returning, 'flyer.returning'),
    paralyzed,
    invisible,
  };
}

function parseTransport({
  value,
  id,
  x,
  y,
  owner,
  hp,
  hpMax,
  paralyzed,
  invisible,
}: Body): Transport {
  keys(
    value,
    [
      ...LIVING_KEYS,
      'type',
      'carrying',
      'path',
      'move',
      'goal',
      'target',
      'spell',
      'casting',
      'rising',
      'heading',
      'aloft',
      'climbing',
    ],
    'transport',
  );
  return {
    id,
    kind: 'transport',
    type: text(value.type, 'transport.type'),
    owner,
    x,
    y,
    hp,
    hpMax,
    carrying: nullableId(value.carrying, 'transport.carrying'),
    path: parsePath(value.path),
    move: integer(value.move, 'transport.move'),
    goal: choice(
      value.goal,
      ['idle', 'collect', 'pickup', 'home', 'capture', 'altar', 'obelisk'],
      'transport.goal',
    ),
    target: nullableId(value.target, 'transport.target'),
    spell: value.spell === null ? null : text(value.spell, 'transport.spell'),
    casting: integer(value.casting, 'transport.casting', 0),
    rising: integer(value.rising, 'transport.rising', 0),
    heading:
      value.heading === null
        ? null
        : integer(value.heading, 'transport.heading', 0, HEADINGS.length - 1),
    aloft: boolean(value.aloft, 'transport.aloft'),
    climbing: integer(value.climbing, 'transport.climbing', 0),
    paralyzed,
    invisible,
  };
}

function parsePriest({ value, id, x, y, owner, hp, hpMax, paralyzed, invisible }: Body): Priest {
  keys(
    value,
    [
      ...LIVING_KEYS,
      'state',
      'carriedBy',
      'chainedAt',
      'runes',
      'runeTimer',
      'path',
      'move',
      'carrying',
      'goal',
      'target',
      'spell',
      'prayer',
      'praying',
      'casting',
    ],
    'priest',
  );
  return {
    id,
    kind: 'priest',
    owner,
    x,
    y,
    hp,
    hpMax,
    state: choice(value.state, ['normal', 'down', 'carried', 'chained'], 'priest.state'),
    carriedBy: nullableId(value.carriedBy, 'priest.carriedBy'),
    chainedAt: nullableId(value.chainedAt, 'priest.chainedAt'),
    runes: integer(value.runes, 'priest.runes'),
    runeTimer: integer(value.runeTimer, 'priest.runeTimer'),
    path: parsePath(value.path),
    move: integer(value.move, 'priest.move'),
    carrying: nullableId(value.carrying, 'priest.carrying'),
    goal: choice(
      value.goal,
      ['idle', 'collect', 'pickup', 'home', 'build', 'obelisk'],
      'priest.goal',
    ),
    target: nullableId(value.target, 'priest.target'),
    spell: value.spell === null ? null : text(value.spell, 'priest.spell'),
    prayer: value.prayer === null ? null : text(value.prayer, 'priest.prayer'),
    praying: integer(value.praying, 'priest.praying'),
    casting: integer(value.casting, 'priest.casting'),
    paralyzed,
    invisible,
  };
}

export function parseShot(raw: unknown): Shot {
  const value = record(raw, 'shot');
  keys(value, ['gun', 'target', 'x', 'y', 'leave', 'land', 'blocked', 'ricochet'], 'shot');
  const gun = parseEntity(value.gun);

  if (gun.kind !== 'building') {
    throw new TypeError('Shot fired by something other than a gun');
  }

  return {
    gun,
    target: integer(value.target, 'shot.target', 1, MAX_ID),
    x: integer(value.x, 'shot.x', 0, W - 1),
    y: integer(value.y, 'shot.y', 0, H - 1),
    leave: integer(value.leave, 'shot.leave'),
    land: integer(value.land, 'shot.land'),
    blocked: boolean(value.blocked, 'shot.blocked'),
    ricochet: boolean(value.ricochet, 'shot.ricochet'),
  };
}

export function parseResidence(raw: unknown): [number, number] {
  const [x, y, ...rest] = list(raw, 'residence');

  if (rest.length > 0) {
    throw new TypeError('residence must be [x, y]');
  }

  return [integer(x, 'residence.x', 0, W - 1), integer(y, 'residence.y', 0, H - 1)];
}

export function parseVeil(raw: unknown): [number, number] {
  const [cell, until, ...rest] = list(raw, 'veil');

  if (rest.length > 0) {
    throw new TypeError('veil must be [cell, tick]');
  }

  return [integer(cell, 'veil.cell', 0, W * H - 1), integer(until, 'veil.until')];
}

function parseAdvantage(raw: unknown): Advantage {
  const value = record(raw, 'player.advantage');
  keys(value, ['gain', 'unitSeconds', 'pieceSeconds', 'hand'], 'player.advantage');
  return {
    gain: finite(value.gain, 'advantage.gain'),
    unitSeconds: finite(value.unitSeconds, 'advantage.unitSeconds'),
    pieceSeconds: finite(value.pieceSeconds, 'advantage.pieceSeconds'),
    hand: integer(value.hand, 'advantage.hand', 1, MAX_HAND),
  };
}

export function parsePlayer(raw: unknown): SnapshotPlayer {
  const value = record(raw, 'player');
  keys(
    value,
    [
      'id',
      'name',
      'theme',
      'storm',
      'tech',
      'hand',
      'pieceTimer',
      'piecesDrawn',
      'refresh',
      'clocks',
      'alive',
      'allies',
      'asks',
      'income',
      'advantage',
      'altarLevel',
      'home',
      'ai',
      'draw',
      'absent',
    ],
    'player',
  );
  const tech = list(value.tech, 'player.tech').map((entry) => text(entry, 'technology'));
  unique(tech, (entry) => entry, 'technology');
  return {
    id: integer(value.id, 'player.id', 1, MAX_PLAYERS),
    name: text(value.name, 'player.name'),
    theme: choice(value.theme, ['sun', 'wind', 'rain', 'thunder'], 'player.theme'),
    // Below nothing after an Upgrade that a computer's side pays for twice (`tickUpgrade`).
    storm: finite(value.storm, 'player.storm', -Number.MAX_SAFE_INTEGER),
    tech,
    hand: list(value.hand, 'player.hand').map((rawPiece) => {
      if (rawPiece === null) {
        return null;
      }

      const entry = record(rawPiece, 'hand piece');
      keys(entry, ['piece', 'age'], 'hand piece');
      return {
        piece: integer(entry.piece, 'piece', 0, PIECES.length - 1),
        age: integer(entry.age, 'piece.age', 0, PIECE_HARDEN),
      };
    }),
    pieceTimer: integer(value.pieceTimer, 'player.pieceTimer', -Number.MAX_SAFE_INTEGER),
    piecesDrawn: integer(value.piecesDrawn, 'player.piecesDrawn', 0),
    refresh: list(value.refresh, 'player.refresh').map((rawEntry) => {
      const entry = record(rawEntry, 'refresh');
      keys(entry, ['type', 'ticks'], 'refresh');
      return {
        type: text(entry.type, 'refresh.type'),
        ticks: integer(entry.ticks, 'refresh.ticks', 1),
      };
    }),
    clocks: list(value.clocks, 'player.clocks').map((rawClock) => {
      const clock = record(rawClock, 'clock');
      keys(clock, ['type', 'since'], 'clock');
      return {
        type: text(clock.type, 'clock.type'),
        since: integer(clock.since, 'clock.since', 0),
      };
    }),
    alive: boolean(value.alive, 'player.alive'),
    allies: list(value.allies, 'player.allies').map((ally) =>
      integer(ally, 'player.ally', 1, MAX_PLAYERS),
    ),
    asks: list(value.asks, 'player.asks').map((asked) =>
      integer(asked, 'player.asked', 1, MAX_PLAYERS),
    ),
    income: finite(value.income, 'player.income'),
    advantage: value.advantage === null ? null : parseAdvantage(value.advantage),
    altarLevel: integer(value.altarLevel, 'player.altarLevel', 1, MAX_ALTAR_UPGRADES + 1),
    home: value.home === null ? null : integer(value.home, 'player.home', 0, W * H - 1),
    ai: boolean(value.ai, 'player.ai'),
    draw: integer(value.draw, 'player.draw', 0),
    absent: boolean(value.absent, 'player.absent'),
  };
}

export function unique<T>(values: T[], id: (value: T) => string | number, label: string): void {
  const ids = new Set<string | number>();

  for (const value of values) {
    const key = id(value);

    if (ids.has(key)) {
      throw new TypeError(`Duplicate ${label}: ${key}`);
    }

    ids.add(key);
  }
}

export function grid(raw: unknown, label: string, max: number): Runs {
  let cells = 0;
  const runs = list(raw, label).map((value, at) => {
    if (at % 2 === 0) {
      return integer(value, label, 0, max);
    }

    const run = integer(value, `${label} run`, 1, W * H);
    cells += run;
    return run;
  });

  if (runs.length % 2 !== 0 || cells !== W * H) {
    throw new TypeError(`Invalid ${label} dimensions`);
  }

  return runs;
}

export function parseObelisks(raw: unknown): { left: number; next: number } {
  const value = record(raw, 'obelisks');
  keys(value, ['left', 'next'], 'obelisks');
  return { left: integer(value.left, 'obelisks.left'), next: integer(value.next, 'obelisks.next') };
}

export function parseInjections(raw: unknown): Injections {
  const value = record(raw, 'injections');
  keys(value, ['interval', 'value'], 'injections');
  return {
    interval: choice(value.interval, INJECTION_INTERVALS, 'injections.interval'),
    value: choice(value.value, INJECTION_VALUES, 'injections.value'),
  };
}

function parseField(raw: unknown): GeyserState['field'] {
  const value = record(raw, 'geysers.field');
  keys(value, ['x0', 'y0', 'x1', 'y1'], 'geysers.field');
  return {
    x0: integer(value.x0, 'geysers.field.x0', 0, W),
    y0: integer(value.y0, 'geysers.field.y0', 0, H),
    x1: integer(value.x1, 'geysers.field.x1', 0, W),
    y1: integer(value.y1, 'geysers.field.y1', 0, H),
  };
}

export function parseGeysers(raw: unknown): GeyserState {
  const value = record(raw, 'geysers');
  keys(
    value,
    [
      'placement',
      'interval',
      'respawn',
      'floor',
      'pool',
      'loose',
      'next',
      'made',
      'seed',
      'due',
      'duel',
      'field',
    ],
    'geysers',
  );
  const pool = list(value.pool, 'geysers.pool').map((p) => integer(p, 'geysers.pool', -MAX_UINT32));

  if (pool.length !== GEYSER_ZONES + 1) {
    throw new TypeError('Invalid geysers.pool length');
  }

  return {
    placement: choice(value.placement, GEYSER_PLACEMENTS, 'geysers.placement'),
    // The campaign's 30 s is one of the option's values.
    interval: choice(value.interval, GEYSER_INTERVALS, 'geysers.interval'),
    respawn: choice(value.respawn, GEYSER_RESPAWNS, 'geysers.respawn'),
    floor: integer(value.floor, 'geysers.floor'),
    pool,
    loose: integer(value.loose, 'geysers.loose', -MAX_UINT32),
    next: integer(value.next, 'geysers.next'),
    made: integer(value.made, 'geysers.made'),
    seed: integer(value.seed, 'geysers.seed', 0, MAX_UINT32),
    due: integer(value.due, 'geysers.due'),
    duel: boolean(value.duel, 'geysers.duel'),
    field: parseField(value.field),
  };
}
