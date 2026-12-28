/**
 * The bridges of the original's computer: whether the next piece goes to a geyser, to the enemy, to a
 * dry spot or nowhere in particular, and which piece it is.
 */
import { OUTPOST } from '../../unit-types.js';
import type { Command } from '../../commands.js';
import { joins } from '../../rules/bridges.js';
import { handSize } from '../../rules/economy.js';
import {
  TPS,
  isGround,
  DIRS,
  W,
  H,
  pieceEnds,
  piecesIn,
  oppositeDir,
  MAX_FACING,
} from '../../state.js';
import { random } from '../memory.js';
import { WANDER_STEPS, type Aim, type Cell } from './memory.js';
import {
  SPARE,
  middle,
  square,
  isEmpty,
  draw,
  homeOf,
  FIELD_EDGE,
  TWO,
  type Turn,
} from './turn.js';
import type { End } from './units.js';

type Ends = readonly (readonly [number, number, number])[];

/** Seconds before a geyser given up is tried again, and before another carrier is sent. */
const RETRY_SECONDS = 140;

/** The spiral about the head in which it looks for ends to lay from: 24 legs, eight if three ends
 * are found by then, five ends at most. */
const SPIRAL_LEGS = 24;
const SHORT_LEGS = 8;
const FEW_ENDS = 3;
const MOST_ENDS = 5;
const FIRST_LEG = 2;

/** What a piece whose end does not face the goal's side counts more, and at the least. */
const ASIDE = 4;
const ASIDE_LEAST = 6;

const WANDER_SPREAD = 8;
const WANDER_TRIES = 25;

/** Cells about a building of its where it looks for an end to wander from. */
const NEAR_BUILDING = 3;

/** Goals it tries for its bridge in one move: the original tries another on each frame till the
 * next move is due. */
const BRIDGE_TRIES = 8;

/* -------------------------------------------------------------------- bridge */

/** Lay a piece of bridge toward what the bridge is for (FUN_00410cf0); toward no geyser and no enemy
 * only when it is `late`, its other clock having run out as well. */
export function layBridge(turn: Turn, late: boolean): boolean {
  const { world, me } = turn;
  const player = world.players.get(me)!;

  if (!turn.temple || piecesIn(player.hand) < handSize(world, player)) {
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
    const entry = hand[index];

    if (!entry) {
      continue;
    }

    const ends = pieceEnds(entry.piece, rot);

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
