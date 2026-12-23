import type { Command, CommandError } from '../commands.js';
import { DRAW, TPS, type Player } from '../state.js';
import type { World } from '../world.js';

/** Seconds the others have to agree to a Draw (FUN_004b89e0). */
const DRAW_SECONDS = 60;

/** Who has a say in a Draw: "once all connected human players have declared a draw". Neither the
 * computer nor one whose Priest was sacrificed is asked (FUN_004bace0), nor one who has left. */
const asked = (player: Player): boolean => player.alive && !player.ai && !player.absent;

/** "Declare a Draw", an entry of the menu of a battle of multiplayer. */
export function declareDraw(
  world: World,
  c: Extract<Command, { t: 'declareDraw' }>,
): CommandError | null {
  const player = world.players.get(c.player)!;

  if (!world.multiplayer || !asked(player)) {
    return 'bad target';
  }

  if (player.draw > 0) {
    return 'not ready';
  }

  player.draw = 1;
  const until = world.tick + DRAW_SECONDS * TPS;

  // The time runs anew for everyone with each who agrees.
  for (const other of world.players.values()) {
    other.draw = other.draw > 0 ? until : 0;
  }

  // With nobody left to ask, the battle ends at once.
  if ([...world.players.values()].some((other) => asked(other) && other.draw === 0)) {
    world.emit({ what: 'draw wished', who: player.id });
  }

  return null;
}

/** A player has left a battle over the network, or is back in it: told by the server, since the
 * battle cannot know it. */
export function presence(world: World, c: Extract<Command, { t: 'presence' }>): null {
  const player = world.players.get(c.player)!;
  player.absent = c.absent;
  player.draw = c.absent ? 0 : player.draw;
  player.asks = c.absent ? [] : player.asks;
  return null;
}

/** The battle ends in a Draw once all who are asked wish it; a wish not shared in time is off. */
export function tickDraw(world: World): void {
  const players = [...world.players.values()];

  if (world.winner !== null || !players.some(({ draw }) => draw > 0)) {
    return;
  }

  const voters = players.filter(asked);

  if (voters.length > 0 && voters.every(({ draw }) => draw > 0)) {
    world.winner = DRAW;
    world.emit({ what: 'draw', who: DRAW });
    return;
  }

  if (players.some(({ draw }) => draw > 0 && draw <= world.tick)) {
    for (const player of players) {
      if (player.draw > 0) {
        world.emit({ what: 'draw refused', who: player.id });
      }

      player.draw = 0;
    }
  }
}
