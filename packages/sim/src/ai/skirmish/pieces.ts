/**
 * The bridge pieces of a move: which piece from the hand goes where, whether to come nearer a target,
 * to make room for a gun or only to be rid of it.
 */
import type { Command } from '../../commands.js';
import type { UnitDef } from '../../defs.js';
import { joins } from '../../rules/bridges.js';
import {
  Terrain,
  PIECE_HARDEN,
  rotatePiece,
  PIECES,
  pieceEnds,
  W,
  DIRS,
  oppositeDir,
  TPS,
  type Priest,
} from '../../state.js';
import type { WorldView } from '../../view.js';
import type { AiMemory } from '../memory.js';
import { nearby, footprintFree } from './ground.js';
import {
  SEARCH_RADIUS,
  distance,
  type View,
  type Move,
  type Head,
  type Bounds,
  type Target,
  type Mark,
} from './move.js';
import { reachesAny } from './placing.js';
import { knownShooters } from './sides.js';
import { bridgeHeads, skyField } from './sky.js';

const ROTATIONS = 4;

/** The own Priest, if he hangs over the sky since his bridge fell from under him. */
function hangs(world: WorldView, me: number): View<Priest> | null {
  const priest = world.priestOf(me);
  return priest
    && (priest.state === 'normal' || priest.state === 'down')
    && world.terrain[world.at(priest.x, priest.y)] === Terrain.Sky
    ? priest
    : null;
}

/** Whether a piece lies under him who hangs there, or leaves the cells about him free: a bridge
 * right beside him leaves a hole under him that hardly any piece fits. */
function coversOrClears(
  cells: readonly (readonly [number, number])[],
  x: number,
  y: number,
  hung: { x: number; y: number },
): boolean {
  const off = cells.map(([dx, dy]) =>
    Math.max(Math.abs(x + dx - hung.x), Math.abs(y + dy - hung.y)),
  );
  return off.includes(0) || off.every((far) => far > 1);
}

/** The piece placement near the head that shortens the bridge still needed the most. */
export function bestPiece(
  world: WorldView,
  move: Move,
  head: Head,
  field: Int32Array,
  reached: Uint8Array,
  used: ReadonlySet<number>,
  bar: number,
): Extract<Command, { t: 'dropPiece' }> | null {
  const me = move.me;
  const hand = world.players.get(me)!.hand;
  const hung = hangs(world, me);
  let best: Extract<Command, { t: 'dropPiece' }> | null = null;
  // A piece must bring the bridge nearer than its nearest head is now, wherever it is laid from.
  let bestNeed = Math.min(head.need, bar);

  for (let index = 0; index < hand.length; index++) {
    // Only pieces that are no longer cracked: a cracked loose end soon falls, and the bridge
    // would have to be laid again. Nor a piece another bridge of this move already takes.
    if (hand[index]!.age < PIECE_HARDEN || used.has(index)) {
      continue;
    }

    for (let rot = 0; rot < ROTATIONS; rot++) {
      const cells = rotatePiece(PIECES[hand[index]!.piece]!, rot);
      const ends = pieceEnds(hand[index]!.piece, rot);

      for (const [x, y] of nearby(head, SEARCH_RADIUS)) {
        const need = needAfter(world, me, field, reached, cells, ends, x, y);

        // Not where a unit of this move is to stand, which canDropPiece does not see yet.
        if (
          need < bestNeed
          && (!hung || coversOrClears(cells, x, y, hung))
          && touchesWalkable(world, me, cells, x, y)
          && cells.every(([dx, dy]) => !move.planned.has(world.at(x + dx, y + dy)))
          && world.canDropPiece({ player: me, hand: index, x, y, rot }) === null
        ) {
          best = { t: 'dropPiece', player: me, hand: index, x, y, rot };
          bestNeed = need;
        }
      }
    }
  }

  return best;
}

/** Better than reaching the target's surroundings: an open end joined to new ground. */
/** How far from the nearest heads a piece to be rid of is laid: out of the way of the bridge. */
const DUMP_CLEARANCE = SEARCH_RADIUS * 2;
const DUMP_RADIUS = 2;

/**
 * Of a full hand that laid nothing, the piece that comes nearest to no target, laid at the back of
 * the island: off the own shore farthest from the target, clear of the nearest heads, where the
 * drop is allowed. The shore is any cell of own ground a transport can reach with sky on a side it
 * joins on, whether or not the sky there leads anywhere: the own bridge may have cut the sky in
 * two. Null when no piece can be laid anywhere there.
 */
export function dumpPiece(
  world: WorldView,
  move: Move,
  field: Int32Array,
  target: { x: number; y: number },
  bounds: Bounds,
  reached: Uint8Array,
): Extract<Command, { t: 'dropPiece' }> | null {
  const me = move.me;
  const hand = world.players.get(me)!.hand;
  const heads = bridgeHeads(world, me, field, bounds, reached);

  // The best each piece could do at any head: the worst of them goes. A piece still cracked is
  // kept: it may fit once it has hardened. One this move already lays is no longer in the hand.
  const bestNeedOf = (index: number): number => {
    let best = Infinity;

    for (let rot = 0; rot < ROTATIONS; rot++) {
      const cells = rotatePiece(PIECES[hand[index]!.piece]!, rot);
      const ends = pieceEnds(hand[index]!.piece, rot);
      const spots = heads.flatMap((head) => nearby(head, SEARCH_RADIUS));

      for (const [x, y] of spots) {
        const need = needAfter(world, me, field, reached, cells, ends, x, y);

        if (need < best && world.canDropPiece({ player: me, hand: index, x, y, rot }) === null) {
          best = need;
        }
      }
    }

    return best;
  };
  let worst = -1;
  let worstNeed = -Infinity;

  for (let index = 0; index < hand.length; index++) {
    const kept = hand[index]!.age < PIECE_HARDEN || move.usedHands.has(index);
    const best = kept ? -Infinity : bestNeedOf(index);

    if (best > worstNeed) {
      worst = index;
      worstNeed = best;
    }
  }

  if (worst < 0) {
    return null;
  }

  const clear = (x: number, y: number) =>
    heads
      .slice(0, 2)
      .every((head) => Math.max(Math.abs(head.x - x), Math.abs(head.y - y)) >= DUMP_CLEARANCE);
  const backs: { x: number; y: number; far: number }[] = [];

  for (let y = bounds.y0; y <= bounds.y1; y++) {
    for (let x = bounds.x0; x <= bounds.x1; x++) {
      const i = y * W + x;
      const shore =
        world.owner[i] === me
        && reached[i] === 1
        && clear(x, y)
        && DIRS.some(
          ([dx, dy], dir) =>
            world.inside(x + dx, y + dy)
            && world.terrain[world.at(x + dx, y + dy)] === Terrain.Sky
            && joins(world, i, dir),
        );

      if (shore) {
        backs.push({ x, y, far: distance(x, y, target.x, target.y) });
      }
    }
  }

  backs.sort((a, b) => b.far - a.far || a.y - b.y || a.x - b.x);

  for (const back of backs) {
    for (let rot = 0; rot < ROTATIONS; rot++) {
      const cells = rotatePiece(PIECES[hand[worst]!.piece]!, rot);

      for (const [x, y] of nearby(back, DUMP_RADIUS)) {
        if (
          cells.every(([dx, dy]) => !move.planned.has(world.at(x + dx, y + dy)))
          && world.canDropPiece({ player: me, hand: worst, x, y, rot }) === null
        ) {
          return { t: 'dropPiece', player: me, hand: worst, x, y, rot };
        }
      }
    }
  }

  return null;
}

const JOINED = -1;

/** Bridge still needed once the piece lies at (x, y): none if it reaches the target's surroundings,
 * otherwise the least from the sky beyond one of its open ends, where the next piece can attach.
 * A piece whose open end meets ground the transports cannot walk to yet counts for more than
 * either: only a joined bridge claims a geyser's islet or lets a transport onto an island, and a
 * bridge that stops a cell short of the shore does neither. */
function needAfter(
  world: WorldView,
  me: number,
  field: Int32Array,
  reached: Uint8Array,
  cells: [number, number][],
  ends: [number, number, number][],
  x: number,
  y: number,
): number {
  const at = (cx: number, cy: number): number =>
    world.inside(cx, cy) ? field[world.at(cx, cy)]! : -1;

  const joinsNewGround = ends.some(([ex, ey, dir]) => {
    const cx = x + ex + DIRS[dir]![0];
    const cy = y + ey + DIRS[dir]![1];
    // Ground a transport could stand on and that takes the join from this side: not a unit's
    // islet, and not the flank of someone's bridge.
    return (
      world.walkable(me, cx, cy)
      && reached[world.at(cx, cy)] !== 1
      && joins(world, world.at(cx, cy), oppositeDir(dir))
    );
  });

  if (joinsNewGround) {
    return JOINED;
  }

  if (cells.some(([dx, dy]) => at(x + dx, y + dy) === 0)) {
    return 0;
  }

  let need = Infinity;

  for (const [ex, ey, dir] of ends) {
    const [dx, dy] = DIRS[dir]!;
    const beyond = at(x + ex + dx, y + ey + dy);

    if (beyond >= 0) {
      need = Math.min(need, beyond + 1);
    }
  }

  return need;
}

function touchesWalkable(
  world: WorldView,
  me: number,
  cells: [number, number][],
  x: number,
  y: number,
): boolean {
  return cells.some(([dx, dy]) =>
    DIRS.some(([nx, ny]) => {
      const cx = x + dx + nx;
      const cy = y + dy + ny;
      return world.isOwnGround(me, cx, cy) && world.walkable(me, cx, cy);
    }),
  );
}

/** Heads a slot is looked for from, and moves between two looks that found none (invented): the
 * look is dear, a walk of every piece in every turn about every head. */
export const SLOT_HEADS = 3;
const SLOT_RETRY_MOVES = 3;

/** Add a drop of a piece to the move, naming it by where it will be in the hand by then, and
 * keep its cells from anything else the move lays. */
export function drop(
  world: WorldView,
  move: Move,
  piece: Extract<Command, { t: 'dropPiece' }>,
): void {
  const shape = rotatePiece(
    PIECES[world.players.get(move.me)!.hand[piece.hand]!.piece]!,
    piece.rot,
  );

  for (const [dx, dy] of shape) {
    move.planned.add(world.at(piece.x + dx, piece.y + dy));
  }

  const shift = [...move.usedHands].filter((h) => h < piece.hand).length;
  move.commands.push({ ...piece, hand: piece.hand - shift });
  move.usedHands.add(piece.hand);
}

/**
 * A piece laid off the own ground about `site` that leaves an open end with room for `def` beyond
 * it: a Generator stands only off an end of the bridge, and a bridge that runs on without one
 * carries no Energy. Null when no piece in hand does.
 */
export function stubFor(
  world: WorldView,
  move: Move,
  site: { x: number; y: number },
  def: Readonly<UnitDef>,
): Extract<Command, { t: 'dropPiece' }> | null {
  const hand = world.players.get(move.me)!.hand;

  for (let index = 0; index < hand.length; index++) {
    if (hand[index]!.age >= PIECE_HARDEN && !move.usedHands.has(index)) {
      const found = slotPieceFrom(world, move, { ...site, need: 0 }, index, [def], () => true);

      if (found) {
        return found;
      }
    }
  }

  return null;
}

/** A piece nearer still to a Priest away from any Temple, whom no gun would reach from where the
 * bridge has come up to him: up to his very feet. */
export function pieceToHisFeet(
  world: WorldView,
  move: Move,
  target: Target,
  bounds: Bounds,
  reached: Uint8Array,
): Extract<Command, { t: 'dropPiece' }> | null {
  const field = skyField(world, move, { ...target, exact: true });

  for (const from of bridgeHeads(world, move.me, field, bounds, reached)) {
    const piece = bestPiece(world, move, from, field, reached, move.usedHands, Infinity);

    if (piece) {
      return piece;
    }
  }

  return null;
}

/**
 * A piece, laid about one of the nearest heads, with an open end that faces free sky where a
 * shooter the AI knows would stand and reach one of the marks: the first such piece. Looked for
 * only every few moves once a look found none.
 */
export function slotPiece(
  world: WorldView,
  move: Move,
  memory: AiMemory | undefined,
  heads: Head[],
  used: ReadonlySet<number>,
  marks: Mark[],
): Extract<Command, { t: 'dropPiece' }> | null {
  const retry = SLOT_RETRY_MOVES * move.params.moveSeconds * TPS;

  if (memory && world.tick - memory.slotLook < retry) {
    return null;
  }

  const me = move.me;
  const hand = world.players.get(me)!.hand;
  // One shooter for each footprint there is: the room is the same for the rest.
  const shapes = [
    ...new Map(knownShooters(world, me).map((d) => [`${d.footX}x${d.footY}`, d])).values(),
  ];
  const reachesMarks: SiteOk = (def, ax, ay) => reachesAny(def, ax, ay, marks) !== false;

  for (const head of heads.slice(0, SLOT_HEADS)) {
    for (let index = 0; index < hand.length; index++) {
      if (hand[index]!.age >= PIECE_HARDEN && !used.has(index)) {
        const found = slotPieceFrom(world, move, head, index, shapes, reachesMarks);

        if (found) {
          return found;
        }
      }
    }
  }

  if (memory) {
    memory.slotLook = world.tick;
  }

  return null;
}

/** The slot piece from one hand piece about one head, in any turn, or null. */
/** A site for a unit of `def` at (ax, ay) that serves: a gun that reaches its marks, a Generator
 * anywhere, a breach unit within the blast's reach of the bridge. */
export type SiteOk = (def: Readonly<UnitDef>, ax: number, ay: number) => boolean;

export function slotPieceFrom(
  world: WorldView,
  move: Move,
  head: Head,
  index: number,
  shapes: readonly Readonly<UnitDef>[],
  ok: SiteOk,
): Extract<Command, { t: 'dropPiece' }> | null {
  const me = move.me;
  const piece = world.players.get(me)!.hand[index]!.piece;

  for (let rot = 0; rot < ROTATIONS; rot++) {
    const cells = rotatePiece(PIECES[piece]!, rot);
    const ends = pieceEnds(piece, rot);

    for (const [x, y] of nearby(head, SEARCH_RADIUS)) {
      if (
        touchesWalkable(world, me, cells, x, y)
        && cells.every(([dx, dy]) => !move.planned.has(world.at(x + dx, y + dy)))
        && slotBeyond(world, move, cells, ends, x, y, shapes, ok)
        // The dearest question last: it walks the whole of the side's ground.
        && world.canDropPiece({ player: me, hand: index, x, y, rot }) === null
      ) {
        return { t: 'dropPiece', player: me, hand: index, x, y, rot };
      }
    }
  }

  return null;
}

/** Whether beyond one of the piece's open ends there is free sky for a shooter's whole footprint,
 * from where it reaches one of the marks. */
function slotBeyond(
  world: WorldView,
  move: Move,
  cells: [number, number][],
  ends: [number, number, number][],
  x: number,
  y: number,
  shapes: readonly Readonly<UnitDef>[],
  ok: SiteOk,
): boolean {
  const taken = new Set(cells.map(([dx, dy]) => world.at(x + dx, y + dy)));
  const free = (cx: number, cy: number): boolean =>
    world.inside(cx, cy)
    && world.terrain[world.at(cx, cy)] === Terrain.Sky
    && !world.occupant[world.at(cx, cy)]
    && !move.planned.has(world.at(cx, cy))
    && !taken.has(world.at(cx, cy));

  return ends.some(([ex, ey, dir]) => {
    const bx = x + ex + DIRS[dir]![0];
    const by = y + ey + DIRS[dir]![1];
    return shapes.some((def) => slotAt(def, bx, by, free, ok));
  });
}

/** Whether a shooter of this footprint, placed to cover the cell beyond the end, has free sky
 * under all of it and reaches one of the marks. */
function slotAt(
  def: Readonly<UnitDef>,
  bx: number,
  by: number,
  free: (x: number, y: number) => boolean,
  ok: SiteOk,
): boolean {
  for (let ay = by - def.footY + 1; ay <= by; ay++) {
    for (let ax = bx - def.footX + 1; ax <= bx; ax++) {
      if (footprintFree(def, ax, ay, free) && ok(def, ax, ay)) {
        return true;
      }
    }
  }

  return false;
}
