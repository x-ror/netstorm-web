import type { Command, CommandError } from '../commands.js';
import type { World } from '../world.js';
import type { UnitDef } from '../defs.js';
import type { DeepReadonly, WorldView } from '../view.js';
import {
  DOMINO_PIECE,
  INCOME_ROOM,
  PIECE_HARDEN,
  PIECE_INTERVAL,
  BRIDGE_SET_WEIGHTS,
  SINGLE_PIECE,
  TPS,
  piecesIn,
  type Advantage,
  type Player,
} from '../state.js';

const SET_TOTALS = BRIDGE_SET_WEIGHTS.map((weights) => weights.reduce((sum, w) => sum + w, 0));
// Every third draw into the last free slot is a single block and the draw after it a domino, and
// every fifth draw into any other slot is a single block, each only if the window has none.
const LAST_SLOT_CYCLE = 3;
const OTHER_SLOT_CYCLE = 5;

/** Ticks between two pieces the Temple of a side draws. */
export function pieceInterval(advantage: Readonly<Advantage> | null): number {
  return advantage ? Math.max(1, Math.round(advantage.pieceSeconds * TPS)) : PIECE_INTERVAL;
}

/** Bridge pieces a side holds at most. */
export function handSize(
  world: { readonly bridgeSlots: number },
  player: { readonly advantage: Readonly<Advantage> | null },
): number {
  return player.advantage?.hand ?? world.bridgeSlots;
}

/** What the dearest thing a side knows costs: the measure of the original's opponent for how much
 * Storm Power is enough (ai.cpp +0x49c). */
export function dearestKnown(
  world: { readonly defs: ReadonlyMap<string, Readonly<UnitDef>> },
  player: { readonly tech: ReadonlySet<string> },
): number {
  let dearest = 0;

  for (const id of player.tech) {
    dearest = Math.max(dearest, world.defs.get(id)?.cost ?? 0);
  }

  return dearest;
}

/** Whether a transport carries the Priest of the side or of an enemy of it. */
function priestCarried(world: World, player: Player): boolean {
  return [...world.players.keys()].some(
    (id) =>
      (id === player.id || world.hostile(id, player.id)) && world.priestOf(id)?.state === 'carried',
  );
}

/** Give a side Storm Power it has earned: a computer of a high rank gets more of it
 * (FUN_00407fd0). */
export function earn(player: Player, amount: number): void {
  player.storm += Math.trunc(amount * (player.advantage?.gain ?? 1));
}

/** "Resource Injections - This option allows the furies to send you storm power at discreet
 * intervals of time" (help 2718): every side of the battle is sent as much, a computer of a high
 * rank with its share on top, as of all it earns (FUN_004aa060, FUN_00517940). The first comes an
 * interval after the start. */
export function inject(world: World): void {
  const { interval, value } = world.injections;

  if (interval === 0 || world.tick % (interval * TPS) !== 0) {
    return;
  }

  for (const player of world.players.values()) {
    const before = player.storm;
    earn(player, value);
    world.emit({ what: 'injection', who: player.id, data: { amount: player.storm - before } });
  }
}

/**
 * "Normally you can send Storm Power to other players" (help 2691): to any other side of a
 * multiplayer battle, an enemy too, as much as the sender has, and it comes at once and whole
 * (FUN_00517940).
 */
export function sendStorm(
  world: World,
  { player, to, amount }: Extract<Command, { t: 'sendStorm' }>,
): CommandError | null {
  const from = world.players.get(player)!;
  const receiver = world.players.get(to);

  if (!world.sending || !receiver || to === player) {
    return 'bad target';
  }

  if (from.storm < amount) {
    return 'no storm power';
  }

  from.storm -= amount;
  receiver.storm += amount;
  world.emit({ what: 'storm sent', who: player, data: { to, amount } });
  return null;
}

/** One piece by weight. The running total is compared with `>=`, as the original does. */
function drawPiece(world: World): number {
  const weights = BRIDGE_SET_WEIGHTS[world.bridgeSet]!;
  const roll = world.rng.int(SET_TOTALS[world.bridgeSet]!);
  let total = 0;

  for (let piece = 0; piece < weights.length; piece++) {
    total += weights[piece]!;

    if (total >= roll) {
      return piece;
    }
  }

  return weights.length - 1;
}

/** The piece for a free slot, as the original's Production Window picks it: a weighted draw,
 * redrawn once for each piece in the window it repeats, then the guaranteed small pieces. */
function nextPiece(world: World, player: Player): number {
  let piece = drawPiece(world);

  for (const entry of player.hand) {
    if (entry?.piece === piece) {
      piece = drawPiece(world);
    }
  }

  const lacks = (wanted: number): boolean => !player.hand.some((entry) => entry?.piece === wanted);
  const turn = player.piecesDrawn++;

  if (piecesIn(player.hand) === handSize(world, player) - 1) {
    if (turn % LAST_SLOT_CYCLE === 0) {
      return lacks(SINGLE_PIECE) ? SINGLE_PIECE : piece;
    }

    return turn % LAST_SLOT_CYCLE === 1 && lacks(DOMINO_PIECE) ? DOMINO_PIECE : piece;
  }

  return turn % OTHER_SLOT_CYCLE === 0 && lacks(SINGLE_PIECE) ? SINGLE_PIECE : piece;
}

/**
 * Whether a computer side of a mission still waits for its enemy to settle: it neither moves nor is
 * paid till the player has had an island of their own (FUN_0040c040). In Vicious and Surrounded they
 * begin with a Priest alone, and all sides wake the moment their first Temple stands (seen in the
 * game).
 */
export function awaitsEnemy(world: WorldView, player: DeepReadonly<Player>): boolean {
  return (
    player.ai
    && !world.multiplayer
    && ![...world.players.values()].some((p) => p.home !== null && world.hostile(p.id, player.id))
  );
}

export function tickPlayer(world: World, player: Player): void {
  // "aiMoneyRechargeRate = 8 // One sun cannon per minute": Storm Power a second, until the side
  // has INCOME_ROOM more than the dearest thing it knows costs (FUN_0040b6f0).
  if ((player.ai || player.income > 0) && !awaitsEnemy(world, player)) {
    const room = dearestKnown(world, player) + INCOME_ROOM;

    if (player.income > 0 && world.tick % TPS === 0 && player.storm < room) {
      earn(player, player.income);
    }

    // While a transport has its Priest or an enemy's, a computer side of a mission is short of
    // nothing: it is made up to as much at once (FUN_0040b680).
    if (player.ai && !world.multiplayer && player.storm < room && priestCarried(world, player)) {
      player.storm = room;
    }
  }

  for (const entry of player.refresh) {
    entry.ticks--;
  }

  player.refresh = player.refresh.filter((entry) => entry.ticks > 0);

  for (const entry of player.hand) {
    if (entry) {
      entry.age = Math.min(PIECE_HARDEN, entry.age + 1);
    }
  }

  if (world.templeOf(player.id) && --player.pieceTimer <= 0) {
    player.pieceTimer = pieceInterval(player.advantage);

    if (piecesIn(player.hand) < handSize(world, player)) {
      const free = player.hand.indexOf(null);
      const slot = free < 0 ? player.hand.length : free;
      player.hand[slot] = { piece: nextPiece(world, player), age: 0 };
    }
  }
}
