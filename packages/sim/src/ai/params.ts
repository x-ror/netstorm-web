/**
 * What tells the ranks of the computer opponent apart. Up to the Duke it plays with what a player
 * has; from the Prince on the original gives it more, and so do we (`ADVANTAGES`).
 */
import type { Advantage } from '../state.js';

/** "There are nine difficulty levels ... from the patient Knight to the unforgiving Immortal." */
export const DIFFICULTIES = [
  'knight',
  'baron',
  'countess',
  'duke',
  'prince',
  'queen',
  'king',
  'emperor',
  'immortal',
] as const;

export type Difficulty = (typeof DIFFICULTIES)[number];

export interface AiParams {
  /** Seconds of game time between two moves. */
  moveSeconds: number;
  /** Moves after an enemy gun appears before it is taken into account. */
  reactionMoves: number;
  /** How much a cell under fire lengthens a bridge: 0 ignores the enemy's guns altogether. */
  threatWeight: number;
  /** Units a move lays at most; each must be of another type, as a player's refresh allows. */
  actionsPerMove: number;
  /** Transports it keeps at most, however many geysers it has. */
  maxTransports: number;
  /** Storm Power held back for a defence: this many of its cheapest shooter. */
  reserveShooters: number;
  /** Its guns over the enemy's before it bridges to him. */
  pushRatio: number;
  /** Of 10,000, the chance that a unit about to fall is salvaged each time it is looked at. */
  wreckChance: number;
  /** Whether it breaks an enemy bridge that comes near by raising a cheap unit beside it and
   * salvaging it: the blast cracks normal bridge and crumbles cracked bridge. */
  breaches: boolean;
  /** Whether its transports carry off a fallen enemy Priest. */
  captures: boolean;
  /** Whether it raises an Altar against a player. A computer it always sacrifices. */
  sacrifices: boolean;
  /** Free geysers it weighs as the next to bridge to, the best first. */
  planningGeysers: number;
  /** Bridges it grows in one move, each toward another target. */
  bridgeHeads: number;
  /** Guns it wants to have the enemy's Priest in reach of before it lays no more at him. */
  concentrate: number;
  /** Guns it keeps within reach of its Altar while it holds a captive. */
  altarGuards: number;
  /** Seconds its guns on the enemy's Temple should take to bring it down; more guns are laid while
   * it would take longer. Infinity leaves the Temple alone and goes for the Priest only. */
  siegeSeconds: number;
}

/* biome-ignore-start lint/style/noMagicNumbers: the tuning tables of the opponent */
/** The set the ranks are measured from; a move asked for without a rank is made by it. */
export const CAMPAIGN: Readonly<AiParams> = {
  moveSeconds: 5,
  reactionMoves: 1,
  threatWeight: 1,
  actionsPerMove: 3,
  maxTransports: 3,
  reserveShooters: 1,
  pushRatio: 1.2,
  wreckChance: 10,
  breaches: true,
  captures: true,
  sacrifices: true,
  planningGeysers: 3,
  bridgeHeads: 2,
  concentrate: 2,
  altarGuards: 1,
  siegeSeconds: 240,
};

const SHREWD: Readonly<AiParams> = {
  moveSeconds: 3,
  reactionMoves: 0,
  threatWeight: 2,
  actionsPerMove: 5,
  maxTransports: 4,
  reserveShooters: 2,
  pushRatio: 1,
  wreckChance: 20,
  breaches: true,
  captures: true,
  sacrifices: false,
  planningGeysers: 99,
  bridgeHeads: 3,
  concentrate: 3,
  altarGuards: 2,
  siegeSeconds: 120,
};

/**
 * How each rank plays. From the original (FUN_00405d00, FUN_00409c00): who captures and who
 * sacrifices ("Only the highest difficulty AIs will sacrifice your priest"), one bridge at a time
 * for the lowest two, two transports for the Knight, `wreckChance`. How often it acts follows the
 * original's TimeBetweenMoves, 3 seconds an act for the Knight down to 0.05, as far as an act of
 * ours will bear it. The rest is invented, as our opponent is.
 */
export const DIFFICULTY: Readonly<Record<Difficulty, Readonly<AiParams>>> = {
  knight: {
    ...CAMPAIGN,
    moveSeconds: 6,
    reactionMoves: 3,
    threatWeight: 0,
    actionsPerMove: 2,
    maxTransports: 2,
    reserveShooters: 0,
    pushRatio: 1.6,
    wreckChance: 1,
    breaches: false,
    captures: false,
    sacrifices: false,
    planningGeysers: 1,
    bridgeHeads: 1,
    concentrate: 1,
    altarGuards: 0,
    siegeSeconds: Infinity,
  },
  baron: {
    ...CAMPAIGN,
    reactionMoves: 2,
    actionsPerMove: 2,
    reserveShooters: 0,
    pushRatio: 1.4,
    wreckChance: 2,
    breaches: false,
    captures: false,
    sacrifices: false,
    planningGeysers: 2,
    bridgeHeads: 1,
    concentrate: 1,
    altarGuards: 0,
    siegeSeconds: 480,
  },
  countess: {
    ...CAMPAIGN,
    moveSeconds: 4,
    actionsPerMove: 2,
    wreckChance: 5,
    sacrifices: false,
  },
  // The fourth transport is what sets him over the Countess: with three they were even.
  duke: { ...CAMPAIGN, moveSeconds: 3, maxTransports: 4, sacrifices: false },
  prince: SHREWD,
  queen: { ...SHREWD, actionsPerMove: 6, maxTransports: 5, wreckChance: 40 },
  king: { ...SHREWD, moveSeconds: 2, actionsPerMove: 7, maxTransports: 5, wreckChance: 80 },
  emperor: {
    ...SHREWD,
    moveSeconds: 2,
    actionsPerMove: 8,
    maxTransports: 6,
    wreckChance: 160,
    sacrifices: true,
    siegeSeconds: 90,
  },
  immortal: {
    ...SHREWD,
    moveSeconds: 2,
    actionsPerMove: 10,
    maxTransports: 6,
    wreckChance: 400,
    sacrifices: true,
    siegeSeconds: 60,
  },
};

/** What a side of a rank starts and plays with beyond the others: `storm` on top of the Starting
 * Cash, `income` a second. */
export interface Handout {
  storm: number;
  income: number;
  advantage: Advantage;
}

function handout(
  pieceSeconds: number,
  unitSeconds: number,
  hand = 6,
  gain = 1,
  income = 0,
  storm = 0,
): Handout {
  return { storm, income, advantage: { gain, unitSeconds, pieceSeconds, hand } };
}

/**
 * The original's table (FUN_00405d00): BridgeDrawRate, StuffRefreshRate, MaxInHand,
 * MoneyMultiplier, MoneyRechargeRate and what StartMoney adds. The lowest draw and build slower
 * than a player, the highest much faster and for more Storm Power.
 */
export const HANDOUTS: Readonly<Record<Difficulty, Readonly<Handout>>> = {
  knight: handout(10, 40),
  baron: handout(4, 8),
  countess: handout(2, 2),
  duke: handout(1, 1),
  prince: handout(1, 1, 6, 1.1),
  queen: handout(0.75, 1, 6, 1.2),
  king: handout(0.5, 1, 8, 1.5, 6),
  emperor: handout(0.25, 1, 10, 1.75, 8, 800),
  immortal: handout(0.1, 1, 12, 2.5, 20, 1600),
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */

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

/** How a computer side is set up: in a mission by the keys of its header, in a skirmish by the rank
 * chosen for it. */
export interface AiOptions extends OriginalOptions {
  /** Played as the original's computer plays (ai/original.ts): every side of a mission. */
  original?: boolean;
  /** The rank chosen for a skirmish; without one it plays as `CAMPAIGN`. */
  difficulty?: Difficulty;
}

/** Takes the AI's reasons, a line at a time, for a person who reads why it did what it did. */
export type AiExplain = (line: string) => void;
