import { OUTPOST } from './unit-types.js';
import type { Theme } from './defs.js';

export const TPS = 10; // simulation ticks per second
/** Seconds what the Priest builds takes, from construction.cpp of netstorm.game 10.82. */
export const BUILD_SECONDS = 10;
const FORM_SECONDS = 0.6;
/** Ticks any other unit takes to form once the Storm Power Stream has reached it (0x5fc730). */
export const FORM_TICKS = Math.round(FORM_SECONDS * TPS);
/** Cells a second the Storm Power Stream runs: `speed` of teleporteffect.type. */
export const STREAM_SPEED = 12;
export const W = 256;
export const H = 256; // world size in cells
// From the original's Production Window code (netstorm.game 10.82): a free bridge slot is refilled
// once per bridgeDrawRate, which defaults to 1 and is added to a clock that counts seconds.
const PIECE_INTERVAL_SECONDS = 1;
export const PIECE_INTERVAL = PIECE_INTERVAL_SECONDS * TPS;
// A piece in the window starts cracked and "becomes more solid" (help 537-540): normal bridge. Hard
// bridge is never laid by a player; only a mission map or Bridge Harden makes it. The original has
// a timer of 60 tenths of a second here, and in the running game the step takes 6.0 s.
const PIECE_HARDEN_SECONDS = 6;
/** Ticks in the window after which a piece is no longer cracked; its age stops there. */
export const PIECE_HARDEN = PIECE_HARDEN_SECONDS * TPS;
/* biome-ignore-start lint/style/noMagicNumbers: the values of battle options in netstorm.game 10.82 */
export const BRIDGE_SLOTS = [2, 4, 6] as const;
/** "Unit Rate": seconds between two units of a type (Slow, Medium, Fast, Very Fast). */
export const UNIT_RATES = [30, 15, 8, 4] as const;
/** "Kill Reward": per cent of a destroyed enemy unit's cost paid to the player who destroyed it. */
export const KILL_REWARDS = [0, 25, 50, 75, 100, 150] as const;
/** "Money per Geyser": Storm Power a geyser holds. */
export const GEYSER_STOCKS = [2000, 3000, 4000, 5000] as const;
/** "Generator Range": the radius, in cells, of a Temple's or Generator's Energy: Short, Normal,
 * Long (the default, and the campaign's), Very Long, Extreme (table at 0x60f4dc). */
export const GENERATOR_RANGES = [14, 22, 30, 38, 46] as const;
/** "Spells": no Obelisks, Obelisks over the map, or every Spell by prayer (option index 9). */
export const SPELL_OPTIONS = ['none', 'obelisks', 'prayer'] as const;
/** "Geyser Placement": no new geysers, anywhere on the map, evenly over its 16 zones, in all 16 at
 * once, or one each time whether anything fell or not. */
export const GEYSER_PLACEMENTS = ['none', 'traditional', 'balanced', 'synced', 'timed'] as const;
/** "Geyser Interval": seconds between two tries at a new geyser; 0 is None. */
export const GEYSER_INTERVALS = [0, 30, 45, 60, 120] as const;
/** "Geyser Respawn": what the Storm Power of the fallen is multiplied by on its way to new geysers. */
export const GEYSER_RESPAWNS = [0.8, 0.9, 1, 1.1, 1.25] as const;
/** "Resource Injections": seconds between two gifts of Storm Power to every side; 0 is None. */
export const INJECTION_INTERVALS = [0, 30, 60, 120, 300, 600] as const;
/** "Injection Value": the Storm Power of each. */
export const INJECTION_VALUES = [500, 1000, 2500, 5000] as const;
/** "Starting Geysers": what the count of geysers at the start is multiplied by. */
export const STARTING_GEYSERS = [0, 0.8, 1, 1.5, 5] as const;
/* biome-ignore-end lint/style/noMagicNumbers: see above */
/** What the options are when nothing chooses them, and in the campaign: the defaults of the
 * original's table of options (0x5f8650). */
export const DEFAULT_UNIT_RATE = 8;
export const DEFAULT_KILL_REWARD = 25;
export const HAND_SIZE = 6; // the most bridge slots there can be, and the number in the campaign
/** The bridge pieces a computer side of the highest rank holds. */
export const MAX_HAND = 12;
/** A side is given its income only while it has less than this above the price of the dearest thing
 * it knows. */
export const INCOME_ROOM = 1800;
// Both as the original computes them (netstorm.game 10.82): mining a crystal subtracts the cost
// in nugget.type from the geyser's stock, and the stock starts at the "Money per Geyser" option:
// 2000, 3000, 4000 or 5000. The campaign has no options screen but starts with the options' own
// defaults (table at 0x5f8650, sent at 0x4d5abf), which write over the 2000 of geyser.type; its
// first mission shows 3000 on every geyser. See docs/game-rules.md.
export const CRYSTAL_VALUE = 200; // Storm Power per crystal
export const GEYSER_STOCK = 3000; // Storm Power a geyser holds before it is depleted
export const PRIEST_HP = 100;
/** A Priest of a tutorial has a quarter of that, on either side (FUN_004cab70 of netstorm.game). */
export const TUTORIAL_PRIEST_HP = 25;
/** The Devastation a Priest prays for (help 1015); multiplayer only in the original. */
export const DEVASTATION = 'bombspecialone';
/** What a player knows at the start of a multiplayer battle before what the Furies have granted
 * him (FUN_004be9e0): the Golem, Disc Thrower, Sun Cannon, Stone Tower and Sun Generator. And the
 * Outpost and the Devastation he may pray for, which no Knowledge gates. */
export const MULTIPLAYER_TECH: readonly string[] = [
  'sunwalker',
  'sunarcher',
  'suncannon',
  'sunblocker',
  'sunbattery',
  OUTPOST,
  DEVASTATION,
];
/** "On a new, Level I Workshop you'll have two Production Slots" (help 1521). */
export const WORKSHOP_SLOTS = 2;
/** "You get one additional slot each time you Upgrade a Workshop"; "you may only Upgrade each
 * Workshop three times" (help 1525, 1542). */
export const MAX_UPGRADES = 3;
/** An Upgrade of a Workshop is done this long after it is paid for (Factory.cpp: `now + 15`). */
export const UPGRADE_SECONDS = 15;
/** An Altar has Levels 1 to 3: two Upgrades at most (help 990–995). */
export const MAX_ALTAR_UPGRADES = 2;
/** The gifts of a Sacrifice other than a unit: "Get 5,000" Storm Power, which the window falls
 * back on after 15 s, and the Altar's Upgrade (tell `SacrificeMenu`, dais.cpp). */
export const GIFT_STORM = 'storm';
export const GIFT_UPGRADE = 'upgrade';
/** "ADVANCE TO RANK n!!", in place of the Upgrade for him who knows all there is (FUN_00506210). */
export const GIFT_RANK = 'rank';
/** Storm Power of the gift, and of every Sacrifice in the campaign (`_DAT_005ac410`). */
export const SACRIFICE_STORM = 5000;
/** The Altar's Upgrade plays 45 frames of 0.12 s (dais.cpp, FUN_00455b40). */
export const ALTAR_UPGRADE_SECONDS = 5.4;
/** Seconds from the last rune until the Altar blows up and its captive with it: the 74 frames of the
 * Sacrifice in altar.type, 0.12 s each, the first shown at once (dais.cpp, FUN_00455fd0). */
const SACRIFICE_SECONDS = 8.76;
export const SACRIFICE_TICKS = Math.round(SACRIFICE_SECONDS * TPS);
/** Share of a unit's cost paid for destroying an enemy unit and, at full health, for salvaging your own. */
export const REFUND_SHARE = 0.25;
// Radius, in cells, of the circle a Temple or Generator spreads its Energy over. Measured in the
// original (campaign defaults): the 12 range markers of a Rain Temple and of a Rain Generator both
// lie on a circle of radius 30.0 around the building's centre. See docs/game-rules.md.
export const ENERGY_RANGE = 30;
export const RUNES = 5; // runes the sacrificing priest must ward
// A rune, as `Priest.runeTimer` of the captive counts it: the stairs of the rune before fall, ten
// pictures of 0.1 s (FUN_00453d90), while the Priest walks to the spot of this one; there he calls the
// Fury for as long as the call sounds (the table at 0x5fc89c), and then the sign grows for 10 s
// (FUN_004540d0). With the walk it comes to the 14, 29, 44, 59 and 75 s measured in the original.
/** Ticks the stairs of the rune before take to fall, whatever the Priest does meanwhile. */
export const RUNE_STAIRS = TPS;
/** Ticks the sign of a rune grows. */
export const RUNE_SIGN = 10 * TPS;
/* biome-ignore-start lint/style/noMagicNumbers: a line for each rune: Wind, Sun, Rain, Thunder, Storm */
const RUNE_CALLS = [1.96, 2.25, 1.88, 2.22, 2.41];
/** The cell of the Altar's footprint the Priest wards each rune from: his places in _shapes.shp, given
 * from the hot spot of the ring (FUN_004537d0). All lie on the rim, which can be walked on. */
export const RUNE_PLACES = [
  [0, 1],
  [0, 6],
  [6, 6],
  [6, 2],
  [4, 0],
] as const;
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** The tick of a rune at which its sign begins to grow. */
export function signStarts(rune: number): number {
  return RUNE_STAIRS + Math.round(RUNE_CALLS[rune]! * TPS);
}
// "When you lay a unit down in the game its image in the Production Window will stay dimmed for a
// while" (Unit Rate option). The stuffRefreshRate = 4 of setup.cfg is read by nothing in 10.82: a
// mission starts with the option at Fast (`mov [0x619a6b], 2`).
export const UNIT_REFRESH = DEFAULT_UNIT_RATE * TPS;
export const MAX_PLAYERS = 8;
export const MAX_ID = 0x7fffffff; // ids fit a signed 32-bit integer
export const MAX_UINT32 = 0xffffffff;
// biome-ignore lint/style/noMagicNumbers: enumerates Facing
export const FACINGS = [0, 1, 2, 3] as const;
export const MAX_FACING = 3;
export const ROTATION_MASK = 3; // rotations and facings wrap modulo 4

export const enum Terrain {
  Sky = 0,
  Island = 1,
  Bridge = 2,
  /** Laid from a piece that had not hardened yet: it crumbles where a solid bridge only cracks. */
  CrackedBridge = 3,
  /** Laid from a piece that had turned hard: explosions and Salvage next to it leave it as it is. */
  HardBridge = 4,
  /** An Edge Farm on an island's rim: no ground to walk, build or lay bridge on (farms.ts). */
  EdgeFarm = 5,
}

/** Island or bridge: ground a walker stands on. */
export function isGround(terrain: number | undefined): boolean {
  return terrain !== undefined && terrain !== Terrain.Sky && terrain !== Terrain.EdgeFarm;
}

export function isBridge(terrain: number | undefined): boolean {
  return (
    terrain === Terrain.Bridge
    || terrain === Terrain.CrackedBridge
    || terrain === Terrain.HardBridge
  );
}

/** A bridge piece waiting in the Production Window. */
export interface HandPiece {
  piece: number; // index into PIECES
  age: number; // ticks in the window, capped at PIECE_HARDEN
}

/** How many pieces wait in the window: its free slots are no pieces. */
export function piecesIn(hand: readonly (Readonly<HandPiece> | null)[]): number {
  return hand.filter((entry) => entry !== null).length;
}

export type Facing = 0 | 1 | 2 | 3; // N, E, S, W
export const DIRS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/** The eight ways a walker goes, clockwise from north. */
export const HEADINGS: ReadonlyArray<readonly [number, number]> = [
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
];

/** The middle cell of a building's footprint. */
export function centreOf(b: Pick<Building, 'x' | 'y' | 'fx' | 'fy'>): [number, number] {
  return [b.x + (b.fx >> 1), b.y + (b.fy >> 1)];
}

/**
 * The 46 bridge pieces of the original (netstorm.game 10.82), in its own order: the weight of the
 * piece in the "Standard" bridge set, then the rows of its shape. A letter is a bridge cell and
 * names, as in the original, the sides the cell joins on (see LETTER_LINKS); '.' is empty. Mirror
 * images are separate pieces; a few shapes appear twice and differ only in artwork. The weights of
 * the other bridge sets (Traditional, Simplified, Crazy) are listed in docs/game-rules.md.
 */
/* biome-ignore-start lint/style/noMagicNumbers: the weights and link masks are data of the original */
const CANONS: ReadonlyArray<readonly [weight: number, ...rows: string[]]> = [
  [0, 'J'],
  [600, 'J', 'J'],
  [200, 'J', 'J', 'J'],
  [40, 'J', 'J', 'J', 'J'],
  [160, 'KG', '.J'],
  [1950, 'J.', 'BK', 'J.'],
  [50, 'J.', 'BK', 'J.'],
  [10, 'KG.', '.IK'],
  [10, '.FK', 'KH.'],
  [80, 'J.', 'J.', 'IK'],
  [80, '.J', '.J', 'KH'],
  [850, 'J..', 'ICK', '.J.'],
  [50, 'J..', 'ICK', '.J.'],
  [850, '..J', 'KCH', '.J.'],
  [50, '..J', 'KCH', '.J.'],
  [10, 'J.', 'J.', 'J.', 'IK'],
  [10, '.J', '.J', '.J', 'KH'],
  [0, 'KG..', '.IKK'],
  [0, '..FK', 'KKH.'],
  [300, 'J..', 'BKK', 'J..'],
  [40, '.FK', 'KD.', '.IK'],
  [0, '..J', '..J', 'KKH'],
  [0, '..J', '.FH', 'KH.'],
  [1, '.J.', 'KAK', '.J.'],
  [300, 'J.', 'BK', 'J.', 'J.'],
  [300, 'J.', 'J.', 'BK', 'J.'],
  [60, '.FK', '.J.', 'KH.'],
  [60, 'KG.', '.J.', '.IK'],
  [1, 'FK', 'J.', 'BK', 'J.'],
  [1, 'J.', 'BK', 'J.', 'IK'],
  [20, '.FK', '.J.', '.J.', 'KH.'],
  [20, 'KG.', '.J.', '.J.', '.IK'],
  [40, '..J', 'KCH', '.J.', '.J.'],
  [40, 'J..', 'ICK', '.J.', '.J.'],
  [40, 'J..', 'J..', 'ICK', '.J.'],
  [40, '..J', '..J', 'KCH', '.J.'],
  [0, 'FK', 'J.', 'IK'],
  [0, 'KCK', '.J.', '.IK'],
  [0, '.FK', '.J.', 'KEK'],
  [10, '.J.', '.BK', 'KD.', '.J.'],
  [10, '.J.', 'KD.', '.BK', '.J.'],
  [5, '.J.', 'KD.', '.J.', '.IK'],
  [5, '.J.', '.BK', '.J.', 'KH.'],
  [5, '.J.', '.J.', 'KD.', '.IK'],
  [5, '.J.', '.J.', '.BK', 'KH.'],
  [0, 'J.J', 'BKD', 'J.J'],
];
/** Sides a cell joins on, by its letter: bit 0 north, 1 east, 2 south, 3 west, as in DIRS. */
const LETTER_LINKS: Readonly<Record<string, number>> = {
  A: 15,
  B: 7,
  C: 14,
  D: 13,
  E: 11,
  F: 6,
  G: 12,
  H: 9,
  I: 3,
  J: 5,
  K: 10,
};
// Wear of bridge, from bridge.cpp in netstorm.game 10.82. A cell that wears counts down from 7;
// below 5 it looks cracked, and at 0 it falls. Bridge laid cracked starts at 4.
export const WEAR_FULL = 7;
export const WEAR_CRACKED = 4;
/** A cell that joins on every side: island ground, and bridge laid without a piece. */
export const LINK_ALL = 15;
/* biome-ignore-end lint/style/noMagicNumbers: see above */
const EMPTY_CELL = '.';

function canonCells<T>(
  rows: readonly string[],
  pick: (letter: string, x: number, y: number) => T,
): T[] {
  return rows.flatMap((row, y) =>
    [...row].flatMap((letter, x) => (letter === EMPTY_CELL ? [] : [pick(letter, x, y)])),
  );
}

/** Bridge pieces as cell offsets. Rotations are generated. */
export const PIECES: ReadonlyArray<ReadonlyArray<readonly [number, number]>> = CANONS.map(
  ([, ...rows]) => canonCells(rows, (_letter, x, y): readonly [number, number] => [x, y]),
);
/** Link mask of every cell of every piece, in the order of PIECES. */
const PIECE_LINKS: ReadonlyArray<readonly number[]> = CANONS.map(([, ...rows]) =>
  canonCells(rows, (letter) => LETTER_LINKS[letter]!),
);
/** Chance of each piece relative to the others when the Temple draws one, in the Standard set. */
export const PIECE_WEIGHTS: readonly number[] = CANONS.map(([weight]) => weight);
/** The bridge sets of the "Bridges" battle option, in the original's order. */
export const BRIDGE_SETS = ['standard', 'traditional', 'simplified', 'crazy'] as const;
export type BridgeSet = (typeof BRIDGE_SETS)[number];
/* biome-ignore-start lint/style/noMagicNumbers: the weights are data of the original */
/** Weights of the 46 pieces in each bridge set, in the order of BRIDGE_SETS. Traditional is the set
 * of version 10.37; Simplified keeps the most useful pieces; Crazy makes every piece as likely. */
export const BRIDGE_SET_WEIGHTS: ReadonlyArray<readonly number[]> = [
  PIECE_WEIGHTS,
  [
    0, 30, 10, 4, 8, 90, 0, 0, 0, 4, 4, 40, 0, 40, 0, 2, 2, 0, 0, 20, 5, 0, 0, 0, 10, 10, 2, 2, 0,
    0, 2, 0, 10, 0, 10, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ],
  [
    0, 30, 0, 0, 0, 75, 15, 0, 0, 0, 0, 30, 10, 30, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10, 10, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ],
  [
    0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
    1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  ],
];
/* biome-ignore-end lint/style/noMagicNumbers: see above */
// The two pieces the Temple hands out on a schedule when the window lacks them (rules/economy.ts).
export const SINGLE_PIECE = 0;
export const DOMINO_PIECE = 1;

/** Link masks of a piece's cells after `rot` quarter turns, in the order rotatePiece gives. */
export function rotateLinks(piece: number, rot: number): number[] {
  const turns = rot & ROTATION_MASK;
  return PIECE_LINKS[piece]!.map(
    (mask) => ((mask << turns) | (mask >> (DIRS.length - turns))) & LINK_ALL,
  );
}

/** The open ends of a piece after `rot` quarter turns: the cell, as rotatePiece places it, and the
 * side (an index into DIRS) on which it joins something outside the piece. A piece attaches to
 * ground and to other bridge by these ends only. */
export function pieceEnds(piece: number, rot: number): [x: number, y: number, dir: number][] {
  const cells = rotatePiece(PIECES[piece]!, rot);
  const links = rotateLinks(piece, rot);
  const inside = (x: number, y: number): boolean => cells.some(([cx, cy]) => cx === x && cy === y);
  return cells.flatMap(([x, y], index) =>
    DIRS.flatMap(([dx, dy], dir): [number, number, number][] =>
      links[index]! & (1 << dir) && !inside(x + dx, y + dy) ? [[x, y, dir]] : [],
    ),
  );
}

/** The direction opposite to `dir`, both as indices into DIRS. */
export function oppositeDir(dir: number): number {
  return (dir + DIRS.length / 2) & ROTATION_MASK;
}

export function rotatePiece(
  cells: ReadonlyArray<readonly [number, number]>,
  rot: number,
): [number, number][] {
  let out: [number, number][] = cells.map((c) => [c[0], c[1]]);

  for (let r = 0; r < (rot & ROTATION_MASK); r++) {
    out = out.map(([x, y]) => [-y, x]);
  }

  const mx = Math.min(...out.map((c) => c[0]));
  const my = Math.min(...out.map((c) => c[1]));
  return out.map(([x, y]) => [x - mx, y - my]);
}

/** What a computer side of a high or a low rank has unlike the others (FUN_00405d00). */
export interface Advantage {
  /** Every Storm Power the side is given counts this many times. */
  gain: number;
  /** Seconds until a type it has laid can be laid again, whatever the battle's Unit Rate. */
  unitSeconds: number;
  /** Seconds between two bridge pieces its Temple draws. */
  pieceSeconds: number;
  /** Bridge pieces it holds at most. */
  hand: number;
}

export interface Player {
  id: number; // 1..8 (0 = neutral)
  name: string;
  theme: Theme;
  storm: number; // Storm Power
  tech: Set<string>; // unit ids the player knows
  /** The Production Window's bridge pieces by their slots. A piece keeps its slot until it is laid,
   * which leaves null there; the next one takes the first free slot (FUN_004e0280). */
  hand: (HandPiece | null)[];
  pieceTimer: number;
  /** Pieces the Temple has drawn so far; drives the guaranteed single block and domino. */
  piecesDrawn: number;
  /** Unit types laid down recently, with the ticks left before they can be laid again. */
  refresh: { type: string; ticks: number }[];
  /** The tick each type came into the Production Window, from which its clock runs; a type that is
   * not listed has been there since the battle began. */
  clocks: { type: string; since: number }[];
  /** False once its Priest was sacrificed. The side plays on without him: the original's code stops
   * neither its buildings nor its orders nor its computer. */
  alive: boolean;
  /** Players this one is allied with. Two sides are allies when either names the other. */
  allies: number[];
  /** Players he has asked for an alliance who have not answered yet. */
  asks: number[];
  /** Storm Power the side is given every second while it has less than INCOME_ROOM above the price
   * of the dearest thing it knows: `aiMoneyRechargeRate` of a mission, or the rank of a computer
   * side. */
  income: number;
  /** Null for a side that plays by the rates of the battle. */
  advantage: Advantage | null;
  /** The Level of the player's Altar, kept between battles: an Altar built on the home island is
   * of it (player +0x71 of the original's core data). */
  altarLevel: number;
  /** A cell of the home island: the first he had a Temple or an Outpost on, which it stays when the
   * Temple is lost or moved (player +0x12b0, FUN_00489700). */
  home: number | null;
  /** Played by the computer: its Temple gives one Energy, not two (FUN_00404e10). */
  ai: boolean;
  /** The tick until which his wish for a Draw stands, 0 when he has none. */
  draw: number;
  /** He has left a battle over the network, and nobody waits for his consent. */
  absent: boolean;
}

/** The winner of a battle that ended in a Draw: nobody. */
export const DRAW = 0;

export interface Building {
  id: number;
  kind: 'building';
  type: string;
  owner: number;
  x: number;
  y: number;
  fx: number;
  fy: number; // anchor (top-left) and footprint
  hp: number;
  hpMax: number;
  facing: Facing;
  target: number | null; // entity this shooter is locked on
  cooldown: number; // ticks until the next shot, or until a gun with no target looks again
  /** The slot of a Sun Cannon's barrel or of a Disc Thrower's arm, or the bearing of a Crossbow,
   * which its turns and spins start from; -1 as it was built. Unused by the other buildings. */
  barrel: number;
  /** The tick its last missile landed on, or it took up its target on: a hit deals its damage rate
   * times the time since then. */
  lastHit: number;
  /** An Ice Cannon's burst: ticks of firing left, or -1 while it rests; 0 out of a fight. */
  burst: number;
  /** Player whose damage brought the building down, 0 until then; its explosion is his too. */
  killer: number;
  /** Laid off a bridge, it stands on an islet of its own, which falls with it. */
  islet: boolean;
  /** Ticks until a destroyed Ice Tower has grown back; 0 while the building stands. */
  regrow: number;
  /** Ticks of construction left, with those the Storm Power Stream still has to run; 0 once the
   * unit is built. It does nothing until then. */
  rising: number;
  /** The Priest who has to walk up before construction starts; null once it has. */
  builder: number | null;
  /** Ticks of Paralysis left: it neither moves nor shoots meanwhile. */
  paralyzed: number;
  /** Ticks of Invisibility left: nothing can target it or pick it up meanwhile. */
  invisible: number;
  /** A Workshop's Production Slots: the unit types it makes, in the order they were chosen. A
   * choice is never undone. Empty for every other building. */
  slots: string[];
  /** Times a Workshop has been Upgraded, each adding a slot; 0 for every other building. */
  upgrades: number;
  /** Ticks until the Upgrade under way is done; 0 when none is. A Workshop's takes 15 s; an
   * Altar's plays for 5.4 s after the last rune of the Sacrifice that buys it. */
  upgrading: number;
  /** An Altar's gift from the Furies for its next Sacrifice: GIFT_STORM, GIFT_UPGRADE or a unit to
   * know. GIFT_STORM for every other building. */
  gift: string;
}
export interface Transport {
  id: number;
  kind: 'transport';
  type: string;
  owner: number;
  x: number;
  y: number;
  hp: number;
  hpMax: number;
  carrying: number | null; // crystal id, or the enemy priest being carried to the altar
  path: [number, number][]; // remaining cells to walk
  move: number; // movement accumulator (×100)
  goal: 'idle' | 'collect' | 'pickup' | 'home' | 'capture' | 'altar' | 'obelisk';
  /** Geyser being mined (kept through 'home' so the transport loops), the crystal or priest to pick
   * up, the altar the captive is carried to, or the Obelisk it goes to for a Spell. */
  target: number | null;
  /** The Spell it has acquired, a unit type; "each transport can possess one Spell". */
  spell: string | null;
  /** Ticks until the Spell it is casting goes off; it stands still meanwhile. 0: not casting. */
  casting: number;
  /** Ticks until it is made, as of a building: it takes orders, but stands until then. */
  rising: number;
  /** The way it last went, an index of HEADINGS; null until it has gone anywhere. */
  heading: number | null;
  /** An Aerial Transport in the air, between its take-off and its landing. */
  aloft: boolean;
  /** Ticks of an Aerial Transport's take-off or landing left; 0 for every other. */
  climbing: number;
  /** Ticks of Paralysis left: it neither moves nor shoots meanwhile. */
  paralyzed: number;
  /** Ticks of Invisibility left: nothing can target it or pick it up meanwhile. */
  invisible: number;
}
export interface Priest {
  id: number;
  kind: 'priest';
  owner: number;
  x: number;
  y: number;
  hp: number;
  hpMax: number;
  /** down: immobilized at half HP; carried: on an enemy transport; chained: on an enemy altar. */
  state: 'normal' | 'down' | 'carried' | 'chained';
  carriedBy: number | null; // enemy transport carrying this priest
  chainedAt: number | null; // enemy altar this priest is chained on
  runes: number; // runes warded so far in the sacrifice of this priest
  runeTimer: number; // ticks into the current rune, without the walk to it (RUNE_STAIRS)
  path: [number, number][];
  move: number;
  /** "Like the Golem, your Priest also serves as a Transport": the crystal he carries. */
  carrying: number | null;
  goal: 'idle' | 'collect' | 'pickup' | 'home' | 'build' | 'obelisk';
  /** Geyser he mines, the crystal or the Obelisk he was sent for, or the building he walks to to
   * construct. */
  target: number | null;
  /** The Spell he holds, from an Obelisk or a prayer. */
  spell: string | null;
  /** The Spell he prays for: "Priests are also able to 'Pray' in order to acquire the Devastation
   * Spell" (help 1015). It takes the place of `spell` when the prayer is done. */
  prayer: string | null;
  /** Ticks of prayer left before `prayer` is his; 0 when he is not praying. */
  praying: number;
  /** Ticks until the Spell he casts goes off; he stands still meanwhile. 0: not casting. */
  casting: number;
  /** Ticks of Paralysis left: it neither moves nor shoots meanwhile. */
  paralyzed: number;
  /** Ticks of Invisibility left: nothing can target it or pick it up meanwhile. */
  invisible: number;
}
export interface Crystal {
  id: number;
  kind: 'crystal';
  x: number;
  y: number;
  value: number; // Storm Power credited on delivery
  carriedBy: number | null;
}
/** Zones of the Balanced placement: a 4×4 grid over the battle (`numZones` in nugget.cpp). */
export const GEYSER_ZONES = 16;
export type SpellOption = (typeof SPELL_OPTIONS)[number];
export type GeyserPlacement = (typeof GEYSER_PLACEMENTS)[number];
/** The Storm Power the Furies send every side during a battle: how often, in seconds, 0 for never,
 * and how much. */
export interface Injections {
  interval: number;
  value: number;
}
/** The machinery of new geysers (nugget.cpp): the options, the pool of Storm Power they come
 * from, and when the next one is due. See rules/geysers.ts. */
export interface GeyserState {
  placement: GeyserPlacement;
  /** Seconds between two tries. */
  interval: number;
  respawn: number;
  /** Traditional: while fewer geysers than this have been made, one comes whatever the pool. */
  floor: number;
  /** Balanced: the undistributed pool, then the pools of zones 1 to 16. */
  pool: number[];
  /** Traditional: the one pool. */
  loose: number;
  /** Tick of the next try. */
  next: number;
  /** Geysers ever made in this battle, those of the map included. */
  made: number;
  /** State of the generator that picks the spots of Traditional geysers; 0 before the first. */
  seed: number;
  /** Cells of bridge still to be laid before the geysers of the homes come up, as the first
   * tutorial has them wait; 0 when none do. */
  due: number;
  /** The Map Mode is Duel: geysers never come up by a home. */
  duel: boolean;
  /** The rectangle of cells where new geysers and Obelisks come up. */
  field: { x0: number; y0: number; x1: number; y1: number };
}
export interface Geyser {
  id: number;
  kind: 'geyser';
  x: number;
  y: number;
  stock: number; // Storm Power left; 0 = depleted
}
/** An Aerial Attacker: a Whirligig, a Dust Devil or a Man o' War. It flies over anything. */
export interface Flyer {
  id: number;
  kind: 'flyer';
  type: string;
  owner: number;
  x: number;
  y: number; // the cell it is in: what is in the air is as far north of the ground as it is up
  px: number;
  py: number; // the far corner of its own cell, in hundredths of a cell
  hp: number;
  hpMax: number;
  home: number | null; // the base that made it
  hx: number;
  hy: number; // the middle of what launched it, in hundredths of a cell, and of its hunting ground
  target: number | null;
  since: number; // the tick it took its target: those over one target spread out in that order
  life: number; // ticks it has left in the air
  cooldown: number; // ticks until its next strike
  returning: boolean; // a Whirligig on its way back to refuel
  /** Ticks of Paralysis left: it neither moves nor shoots meanwhile. */
  paralyzed: number;
  /** Ticks of Invisibility left: nothing can target it or pick it up meanwhile. */
  invisible: number;
}
/** "Spells manifest in the world as Obelisks": a transport that walks up acquires its Spell. */
export interface Obelisk {
  id: number;
  kind: 'obelisk';
  x: number;
  y: number;
  spell: string; // unit type of the Spell
}
/** A gun's missile on its way: it deals its damage when it lands, not when it is fired. */
export interface Shot {
  /** The gun as it stood when it fired: the missile lands even if the gun is destroyed meanwhile. */
  gun: Building;
  target: number;
  /** The cell the missile flies to: where the target stood when the gun fired, or where a hostile
   * force field crosses its way. */
  x: number;
  y: number;
  /** Tick the missile leaves the gun on: later than the shot for a Thunder Cannon, which charges
   * first, and a Disc Thrower, whose arm spins first. */
  leave: number;
  /** Tick the missile lands on. */
  land: number;
  /** Spent on a hostile Sun Barricade's field. */
  blocked: boolean;
  /** A ricochet of an Ice Cannon's shell, which strikes whoever it falls on. */
  ricochet: boolean;
}
/** What has hit points and an owner, and what Spells work on. */
export type Living = Building | Transport | Priest | Flyer;
export type Entity = Living | Crystal | Geyser | Obelisk;
