/**
 * The front of a move: the bridges grown toward geysers and the enemy, and the guns laid at their
 * heads. The turn (turn.ts) comes here last, with whatever Storm Power the economy, the defence and
 * the capture have left.
 */
import type { Command } from '../../commands.js';
import { handSize } from '../../rules/economy.js';
import { piecesIn, type Building, type Priest } from '../../state.js';
import type { DeepReadonly, WorldView } from '../../view.js';
import { hoarding } from '../economy.js';
import type { AiMemory } from '../memory.js';
import type { AiExplain, AiOptions } from '../params.js';
import { farRect, nearRect } from './ground.js';
import {
  ALTAR_RADIUS,
  describeTarget,
  SEARCH_RADIUS,
  UNIT_RADIUS,
  type Bounds,
  type Head,
  type Mark,
  type Move,
  type Target,
} from './move.js';
import { bestPiece, drop, dumpPiece, pieceToHisFeet, SLOT_HEADS, slotPiece } from './pieces.js';
import { anyFit, barrier, bestUnit, carryEnergy, covers, seatInReach } from './placing.js';
import {
  centre,
  enemyMarks,
  enemyPriest,
  enemyTempleAt,
  enemyTemples,
  groundDps,
  knownShooters,
  longestRange,
} from './sides.js';
import { ARRIVED, bridgeHeads, headsNear, reachField, skyField } from './sky.js';
import { bridgeTargets } from './targets.js';

/** Shooters the AI keeps while it still expands toward geysers (invented). */
const DEFENCE_SHOOTERS = 3;
/** Targets looked at beyond the bridges a move grows, for those no piece goes toward (invented). */
const SPARE_TARGETS = 2;

type Piece = Extract<Command, { t: 'dropPiece' }>;

/** What the turn hands on to the front. */
export interface Position {
  readonly world: WorldView;
  readonly options: AiOptions;
  readonly memory: AiMemory | undefined;
  readonly explain: AiExplain | undefined;
  readonly move: Move;
  readonly home: DeepReadonly<Building> | undefined;
  /** Ground the transports can walk to; null without a Temple. */
  readonly reached: Uint8Array | null;
  readonly bounds: Bounds | null;
  /** An enemy Priest who is down, to be carried off. */
  readonly captive: DeepReadonly<Priest> | undefined;
  /** Whether the bridges and the guns go for the enemy. */
  readonly attack: boolean;
  /** Tell the commands chosen since the last call, each with why it was chosen. */
  because(why: string): void;
}

/** A target with the ends of the own ground nearest it, the nearest first. */
interface Approach {
  target: Target;
  heads: Head[];
}

/** Lay the bridge pieces of this move, then the guns that go with them. */
export function pushFront(at: Position): void {
  const { world, move, memory, options, reached, bounds, attack } = at;
  const reach = bounds && reached ? reachField(world, move, reached, bounds) : null;
  const targets = bridgeTargets(world, move, memory, attack, options.enemy, reach, reached);
  const { first, laid } = growBridges(at, targets);
  // Units go where the bridge is most wanted: to the enemy, when attacking, even in a move whose
  // only piece went on toward a geyser because none could be laid nearer to him.
  const chosen = first && (!laid || (attack && first.target.enemy)) ? first : laid;
  const front = facingEnemy(at, targets, chosen);

  // The arm toward the enemy carries its Energy as it grows, ahead of the guns that will want it:
  // a Generator for every stretch of bridge, laid while the pieces are still going down.
  if (attack && first?.target.enemy && first.heads[0] && options.attack !== false) {
    carryEnergy(world, move, first.heads[0]);
    at.because('the arm toward the enemy carries Energy with it: a Generator along the way');
  }

  if (front) {
    layGuns(at, { target: front.target, heads: gunHeads(at, front) });
  }
}

/**
 * Grow toward each target a piece can be laid toward, as many bridges as the level grows in a move,
 * each from another piece in hand. The first target a piece goes toward (`laid`) decides where units
 * go; when none can be laid, the first target, the one most wanted, does.
 */
function growBridges(
  at: Position,
  targets: readonly Target[],
): { first: Approach | null; laid: Approach | null } {
  const { world, move, options, explain } = at;
  const candidates = targets.slice(0, move.params.bridgeHeads + SPARE_TARGETS);
  let first: Approach | null = null;
  let laid: Approach | null = null;
  let laidPieces = 0;
  /** A geyser the bridge has come up to with no piece in hand to join it: the hand is cycled. */
  let joinWanted: Target | undefined;
  explain?.(`  bridge targets, best first: ${candidates.map(describeTarget).join('; ') || 'none'}`);

  for (const target of candidates) {
    if (laidPieces >= move.params.bridgeHeads) {
      break;
    }

    const field = skyField(world, move, target);
    const approach = { target, heads: headsToward(at, field) };
    const arrived = hasArrived(approach.heads);
    first ??= approach;
    const piece =
      target.enemy && arrived ? pieceForGun(at, approach) : pieceNearer(at, approach, field);

    if (piece) {
      drop(world, move, piece);
      at.because(`a bridge toward ${describeTarget(target)}`);
      laidPieces++;
      laid ??= approach;
    } else if (arrived && !target.enemy) {
      joinWanted ??= target;
    }
  }

  const grows =
    joinWanted
    ?? (first && !(first.target.enemy && options.attack === false) ? first.target : null);

  if (grows && (laidPieces === 0 || joinWanted)) {
    cycleHand(at, grows);
  }

  return { first, laid };
}

function headsToward({ world, move, bounds, reached }: Position, field: Int32Array): Head[] {
  return bounds && reached ? bridgeHeads(world, move.me, field, bounds, reached) : [];
}

/** Whether the bridge has come up to where it was going. */
function hasArrived(heads: readonly Head[]): boolean {
  return heads[0] !== undefined && heads[0].need <= ARRIVED;
}

/**
 * A bridge that has come up to the enemy grows no further toward him: a piece into the sky about him
 * would only take the room the guns need. But a gun stands only off an open end of the bridge; when
 * no end faces room from which a gun reaches him or his Temple, one piece turns an end that way.
 */
function pieceForGun(at: Position, { target, heads }: Approach): Piece | null {
  const { world, move, memory, options, bounds, reached } = at;
  const marks: Mark[] = [target, ...enemyTemples(world, move.me, target)];

  if (!reached || options.attack === false || anyFit(world, move, heads[0]!, marks)) {
    return null;
  }

  const piece = slotPiece(world, move, memory, heads, move.usedHands, marks);
  const looked = !piece && memory?.slotLook === world.tick;

  // Come up to the point and no piece makes room for a gun there: another point next move.
  if (looked && memory && target.exact) {
    memory.badSieges.add(world.at(target.x, target.y));
    memory.siege = null;
  } else if (looked && bounds) {
    return pieceToHisFeet(world, move, target, bounds, reached);
  }

  return piece;
}

/** The piece that brings a bridge nearer its target, a geyser joined from a cell away. */
function pieceNearer(at: Position, approach: Approach, field: Int32Array): Piece | null {
  const { world, move, options, reached } = at;
  const { target, heads } = approach;
  const forTemple = pieceAtTemple(at, approach);

  // Told to keep off the enemy's island, it lays no bridge toward him; he still decides where its
  // units go.
  if (forTemple || !reached || (target.enemy && options.attack === false)) {
    return forTemple;
  }

  // The nearest head may sit in a pocket of the AI's own bridge, where every piece only leads
  // further from the target; then the bridge goes on from the next head whose piece comes
  // nearer than the nearest head already is.
  // Come up to a geyser's islet, the bridge joins it from there and nowhere else: growing on
  // from farther heads would only wind around it. A hand without a piece whose end meets the
  // islet is cycled, so that one comes.
  for (const from of hasArrived(heads) ? heads.filter((h) => h.need <= ARRIVED) : heads) {
    const piece = bestPiece(world, move, from, field, reached, move.usedHands, Infinity);

    if (piece) {
      return piece;
    }
  }

  return null;
}

/** Near enough to the enemy's Temple that a piece could end where a gun reaches it: such a piece
 * before any that merely comes nearer: the shore by his Temple may lie in a notch that no bridge end
 * can face straight on. */
function pieceAtTemple(at: Position, { target, heads }: Approach): Piece | null {
  const { world, move, memory, options } = at;

  if (!target.enemy || options.attack === false) {
    return null;
  }

  const temples = enemyTemples(world, move.me, target);
  const longest = longestRange(world, move.me);
  const near = heads
    .slice(0, SLOT_HEADS)
    .filter((from) => temples.some((temple) => nearRect(from, temple) <= longest + SEARCH_RADIUS));
  return near[0] && !anyFit(world, move, near[0], temples)
    ? slotPiece(world, move, memory, near, move.usedHands, temples)
    : null;
}

/** The Temple draws a piece only into a free slot: a full hand of pieces that come nearer to no
 * target would stop the bridge for good. The one that fits worst goes to the back of the island,
 * where it is in nobody's way, and the next second a new one comes. */
function cycleHand(at: Position, target: Target): void {
  const { world, move, bounds, reached } = at;
  const player = world.players.get(move.me)!;

  if (
    !bounds
    || !reached
    || piecesIn(player.hand) - move.usedHands.size < handSize(world, player) - 1
  ) {
    return;
  }

  const field = skyField(world, move, target);
  const dump = dumpPiece(world, move, field, target, bounds, reached);

  if (dump) {
    drop(world, move, dump);
    at.because('a full hand and no piece comes nearer: the worst goes to the back of the island');
  }
}

/** Guns face the enemy. When the bridge of this move went toward a geyser, they go to the own
 * bridge head nearest him, where he would come from: a gun by a geyser far from him has nothing to
 * shoot at. A geyser takes guns only in a defence, once the enemy is at it. */
function facingEnemy(
  at: Position,
  targets: readonly Target[],
  chosen: Approach | null,
): Approach | null {
  if (!chosen || chosen.target.enemy) {
    return chosen;
  }

  const foe = targets.find((t) => t.enemy);
  return foe ? { target: foe, heads: headsToward(at, skyField(at.world, at.move, foe)) } : null;
}

/** Guns at the enemy go from whatever own ground is nearest his Temple and his Priest, which is not
 * always the head the bridge grows from. */
function gunHeads(at: Position, { target, heads }: Approach): Head[] {
  const { world, move, home, bounds, reached } = at;

  if (!bounds || !reached || !home) {
    return heads;
  }

  const marks = enemyMarks(world, move.me, target);
  // Only ground on the enemy's side of the Temple: a gun behind it faces nothing.
  const ownFar = Math.min(...marks.map((mark) => farRect(centre(home), mark)));
  const nearer = headsNear(world, move.me, bounds, reached, marks).filter((h) => h.need < ownFar);
  return nearer.length ? nearer : heads;
}

/** The guns of a move at the enemy: whether any are wanted, and where they go. */
function layGuns(at: Position, { target, heads }: Approach): void {
  const { world, move, explain, bounds } = at;
  const [head] = heads;

  if (!head || !bounds) {
    return;
  }

  const wants = gunsWanted(at, target, head);
  const place = `the head at ${head.x},${head.y} toward ${describeTarget(target)}`;
  explain?.(
    wants.reasons.length
      ? `  wants guns at ${place}: ${wants.reasons.join('; ')}`
      : `  no guns at ${place}: ${wants.shooters} shooters, no hoard, the enemy Priest not in reach`,
  );

  // A hoard buys guns wherever there is room; before that, one that hits him from wherever it may.
  if (
    wants.hoards
    && wants.short.length
    && move.actions < move.params.actionsPerMove
    && seatInReach(world, move, wants.short)
  ) {
    at.because('a hoard: a gun from wherever it reaches the enemy');
  }

  if (wants.reasons.length) {
    // As many as the level lays in a move, each of another type: the refresh after a unit keeps the
    // same type from coming twice, as it keeps a player. The sky about the nearest head may be full;
    // the farther heads along the bridge take the guns then, and a hoard buys guns about the Temple
    // when the whole bridge is full.
    for (const from of heads) {
      layUpTo(at, from, target, wants.aims);
    }

    // Not while his Priest lies to be fetched: such guns would be salvaged for the fare at once.
    if (wants.hoards && at.home && !at.captive) {
      layUpTo(at, centre(at.home), target, undefined, ALTAR_RADIUS);
    }
  }

  at.because(`guns at ${place}`);

  if (target.enemy && wants.shooters >= DEFENCE_SHOOTERS) {
    barrier(world, move, head);
    at.because('the bridge comes up to the enemy: a barrier or anti-air at its head');
  }
}

/** Lay guns about a place until the level's actions are used up or none fits. */
function layUpTo(
  { world, move }: Position,
  from: { x: number; y: number },
  target: Target,
  aims?: readonly Mark[],
  radius?: number,
): void {
  while (
    move.actions < move.params.actionsPerMove
    && bestUnit(world, move, from, target, aims, radius)
  ) {
    // each pass lays one more
  }
}

/**
 * Why guns are wanted at a head, and what they are to reach. Guns at the enemy until the level's
 * number have his Priest in reach, or his Temple: a Priest who keeps out of the fire is still brought
 * down once his Temple, which heals him past half, is gone. Then the Storm Power waits for the
 * capture.
 */
function gunsWanted(
  { world, move }: Position,
  target: Target,
  head: Head,
): {
  reasons: string[];
  shooters: number;
  hoards: boolean;
  aims: readonly Mark[] | undefined;
  /** What too few guns hit yet, whether the bridge has come up to it or not. */
  short: readonly Mark[];
} {
  const { me, params } = move;
  const own = world.buildingsOf(me);
  const shooters = own.filter((b) => world.def(b.type).dps > 0).length;
  const hoards = hoarding(move.budget, knownShooters(world, me));
  const marks: Mark[] = target.enemy ? enemyMarks(world, me, target) : [];
  const covering = own.filter((b) => marks.some((mark) => covers(world, b, mark))).length;
  // The bridge has come up to the enemy once a gun by its head would reach his Temple or his
  // Priest: the longest-ranged gun it knows, laid within the radius guns go from a head.
  const longest = longestRange(world, me);
  const atPriest = marks.some((mark) => nearRect(head, mark) <= longest + UNIT_RADIUS);

  // His Temple heals him and has thousands of hit points: once the guns reach it, more come
  // until they bring it down within the level's siegeSeconds, whatever its number on the
  // Priest. Not while his Priest is already taken: then the Temple is beside the point.
  const taken = enemyPriest(world, me, 'carried') ?? enemyPriest(world, me, 'chained');
  const temple = target.enemy && !taken ? enemyTempleAt(world, me, target) : undefined;
  const templeMark = temple && { x: temple.x, y: temple.y, fx: temple.fx, fy: temple.fy };
  const templeDps = own.reduce(
    (sum, b) =>
      sum + (templeMark && covers(world, b, templeMark) ? groundDps(world.def(b.type)) : 0),
    0,
  );
  const siege = atPriest && temple !== undefined && temple.hp > templeDps * params.siegeSeconds;
  const reasons: string[] = [];

  if (atPriest && covering < params.concentrate) {
    reasons.push(
      `the enemy Priest is in reach and ${covering} of ${params.concentrate} guns cover him`,
    );
  }

  if (siege) {
    reasons.push(`his Temple has ${temple.hp} hit points against ${templeDps.toFixed(1)} a second`);
  }

  if (shooters < DEFENCE_SHOOTERS) {
    reasons.push(
      `it has ${shooters} shooters, fewer than the ${DEFENCE_SHOOTERS} it keeps facing him`,
    );
  }

  if (hoards) {
    reasons.push(`Storm Power ${move.budget} is more than it can use otherwise`);
  }

  // Guns aimed at the Priest go where they reach him; a hoard buys guns by the head wherever they
  // stand. Guns for the siege go where they reach the Temple; the first of them may reach the Priest
  // instead, since either is a start.
  let aims: readonly Mark[] | undefined;

  if (atPriest && !hoards) {
    aims = siege && templeDps > 0 && templeMark ? [templeMark] : marks;
  }

  const unhit = temple !== undefined && temple.hp > templeDps * params.siegeSeconds;
  let short: readonly Mark[] = unhit && templeMark ? [templeMark] : [];

  if (covering < params.concentrate) {
    short = marks;
  }

  return { reasons, shooters, hoards, aims, short };
}
