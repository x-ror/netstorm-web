import { OUTPOST, GOLEM } from '../unit-types.js';
import type { Command, CommandError } from '../commands.js';
import {
  Terrain,
  LINK_ALL,
  isGround,
  W,
  H,
  DIRS,
  oppositeDir,
  rotatePiece,
  PIECES,
  rotateLinks,
  PIECE_HARDEN,
  WEAR_CRACKED,
  type Building,
} from '../state.js';
import type { WorldView, DeepReadonly } from '../view.js';
import type { World } from '../world.js';
import { bridgeLaid } from './geysers.js';
import { claimIsland } from './islands.js';

/** Sides a ground cell joins on: every side for island, and for bridge laid without a piece. */
function linksAt(world: WorldView, i: number): number {
  return world.terrain[i] === Terrain.Island ? LINK_ALL : world.links[i] || LINK_ALL;
}

/** Whether the ground cell joins on the side `dir`, an index into DIRS. */
export function joins(world: WorldView, i: number, dir: number): boolean {
  return (linksAt(world, i) & (1 << dir)) !== 0;
}

/** The player's finished buildings that units come from: his Temple, his Workshops and his Outposts;
 * with a type given, the Workshops that have it in a slot, the Temple for a Golem, and the Outposts:
 * "Units can be teleported directly from an Outpost". */
export function makersOf(
  world: WorldView,
  player: number,
  type?: string,
): DeepReadonly<Building>[] {
  return world.buildingsOf(player).filter((b) => {
    const { cls } = world.def(b.type);
    const makes = cls === 'Production' || cls === 'Energy';
    const made =
      type === undefined
      || b.type === OUTPOST
      || (cls === 'Energy' ? type === GOLEM : b.slots.includes(type));
    return makes && b.rising === 0 && made;
  });
}

/** Ground of the player or of an ally: "you still have be connected to your Ally's bridge
 * network" (tell), as the original's drop test asks of every piece (RiftType, FUN_004c6680). */
export function friendlyGround(world: WorldView, player: number, x: number, y: number): boolean {
  if (!world.inside(x, y) || !isGround(world.terrain[world.at(x, y)])) {
    return false;
  }

  const owner = world.owner[world.at(x, y)]!;
  return owner === player || (owner !== 0 && !world.hostile(player, owner));
}

/** Cells joined by an unbroken run of island and bridge to the player's Temple, to one of his
 * Workshops, or to an Outpost ("you may build bridges off of the island containing the Outpost").
 * Whose ground it runs over does not matter: the original keeps one network of all that hangs
 * together (graph.cpp) and asks only whether one of these is in it (FUN_004b86d0). What he may do
 * on such a cell depends on its owner. With a type given, only what makes that type counts. */
export function groundJoined(world: WorldView, player: number, type?: string): Uint8Array | null {
  const homes = makersOf(world, player, type);

  if (!homes.length) {
    return null;
  }

  const connected = new Uint8Array(W * H);
  const queue: number[] = [];

  for (const home of homes) {
    for (let i = 0; i < home.fx * home.fy; i++) {
      const cell = world.at(home.x + (i % home.fx), home.y + Math.floor(i / home.fx));

      if (isGround(world.terrain[cell])) {
        connected[cell] = 1;
        queue.push(cell);
      }
    }
  }

  for (let head = 0; head < queue.length; head++) {
    const i = queue[head]!;
    const x = i % W;
    const y = (i / W) | 0;

    // Bridge carries the attachment on only through the sides its cells join on.
    for (const [dir, [dx, dy]] of DIRS.entries()) {
      const nx = x + dx;
      const ny = y + dy;

      if (
        world.inside(nx, ny)
        && isGround(world.terrain[world.at(nx, ny)])
        && !connected[world.at(nx, ny)]
        && joins(world, i, dir)
        && joins(world, world.at(nx, ny), oppositeDir(dir))
      ) {
        connected[world.at(nx, ny)] = 1;
        queue.push(world.at(nx, ny));
      }
    }
  }

  return connected;
}

export type PieceCommand = Pick<
  Extract<Command, { t: 'dropPiece' }>,
  'player' | 'hand' | 'x' | 'y' | 'rot'
>;

/** The cells a piece from the hand would cover, or why it cannot be laid there. Shared by the
 * command and by previews, so both always agree. */
export function pieceSite(
  world: WorldView,
  c: PieceCommand,
): { cells: [number, number][]; links: number[] } | { error: CommandError } {
  const entry = world.players.get(c.player)?.hand[c.hand];

  if (entry === undefined) {
    return { error: 'no piece' };
  }

  const cells = rotatePiece(PIECES[entry.piece]!, c.rot).map(
    ([dx, dy]) => [c.x + dx, c.y + dy] as [number, number],
  );

  for (const [x, y] of cells) {
    if (!world.inside(x, y) || world.terrain[world.at(x, y)] !== Terrain.Sky) {
      return { error: 'blocked' };
    }
  }

  // "There must be a continuous attachment from the Temple on your island to the bridge you are
  // laying down." A piece attaches only by its open ends: a side one of its cells joins on must
  // meet attached ground, and if that ground is bridge, a side that bridge cell joins on.
  const links = rotateLinks(entry.piece, c.rot);
  const met = cells.flatMap(([x, y], index) =>
    DIRS.flatMap(([dx, dy], dir) =>
      (links[index]! & (1 << dir)) !== 0
      && friendlyGround(world, c.player, x + dx, y + dy)
      && joins(world, world.at(x + dx, y + dy), oppositeDir(dir))
        ? [world.at(x + dx, y + dy)]
        : [],
    ),
  );
  // Only a piece that meets such ground at all needs to know how far the attachment goes.
  const attached = met.length ? world.attachedGround(c.player) : null;

  return attached && met.some((i) => attached[i] === 1)
    ? { cells, links }
    : { error: 'not connected' };
}

export function dropPiece(
  world: World,
  c: Extract<Command, { t: 'dropPiece' }>,
): CommandError | null {
  const pl = world.players.get(c.player)!;
  const site = pieceSite(world, c);

  if ('error' in site) {
    return site.error;
  }

  const { cells, links } = site;
  const entry = pl.hand[c.hand]!;

  // The bridge keeps the strength the piece had reached in the window: cracked or normal.
  const strength = entry.age < PIECE_HARDEN ? Terrain.CrackedBridge : Terrain.Bridge;

  for (const [index, [x, y]] of cells.entries()) {
    world.terrain[world.at(x, y)] = strength;
    world.owner[world.at(x, y)] = c.player;
    world.links[world.at(x, y)] = links[index]!;
    world.wear[world.at(x, y)] = strength === Terrain.CrackedBridge ? WEAR_CRACKED : 0;
  }

  // A geyser is attached to, and its islet so claimed, only through an open end of the piece.
  for (const [index, [x, y]] of cells.entries()) {
    for (const [dir, [dx, dy]] of DIRS.entries()) {
      if (links[index]! & (1 << dir)) {
        claimIsland(world, c.player, x + dx, y + dy);
      }
    }
  }

  world.invalidateTerrain();
  pl.hand.splice(c.hand, 1);
  world.emit({ what: 'bridge', who: c.player, data: cells });
  bridgeLaid(world, cells.length);
  return null;
}
