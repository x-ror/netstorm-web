import type { Command, CommandError } from '../commands.js';
import type { Player } from '../state.js';
import type { World } from '../world.js';

/** Only people are asked for an alliance: the request goes to a player's own screen, and nothing
 * answers it for a computer (FUN_004b8030). */
const answers = (player: Player): boolean => !player.ai && !player.absent;

const without = (list: readonly number[], id: number): number[] =>
  list.filter((other) => other !== id);

/**
 * "Request Alliance" and "Break Alliance" of the menu of another player's unit in a battle of
 * multiplayer (0x503043, 0x50307c). An alliance is made once both wish it: the second to ask agrees
 * with the first. The original keeps no request: here it stands until it is answered, or until he
 * who asked leaves the battle, and only then may it be made again (invented).
 */
export function alliance(
  world: World,
  { player: id, to, wish }: Extract<Command, { t: 'alliance' }>,
): CommandError | null {
  const player = world.players.get(id)!;
  const other = world.players.get(to);

  if (!other || id === to) {
    return 'bad target';
  }

  return wish ? ask(world, player, other) : refuse(world, player, other);
}

function ask(world: World, player: Player, other: Player): CommandError | null {
  if (!world.alliances || !answers(other) || !world.hostile(player.id, other.id)) {
    return 'bad target';
  }

  if (!other.asks.includes(player.id)) {
    if (player.asks.includes(other.id)) {
      return 'not ready';
    }

    player.asks = [...player.asks, other.id].sort((a, b) => a - b);
    world.emit({ what: 'alliance asked', who: player.id, data: { to: other.id } });
    return null;
  }

  other.asks = without(other.asks, player.id);

  // "You and … are now mutual Allies."
  for (const [one, two] of [
    [player, other],
    [other, player],
  ] as const) {
    one.allies = [...without(one.allies, two.id), two.id].sort((a, b) => a - b);
  }

  world.emit({ what: 'alliance made', who: player.id, data: { with: other.id } });
  return null;
}

function refuse(world: World, player: Player, other: Player): CommandError | null {
  if (other.asks.includes(player.id)) {
    other.asks = without(other.asks, player.id);
    world.emit({ what: 'alliance refused', who: player.id, data: { to: other.id } });
    return null;
  }

  // "Normally you cannot break alliances." Those the teams of the battle began with are no
  // different: the menu asks only whether the two are allied.
  if (!world.breakable || world.hostile(player.id, other.id)) {
    return 'bad target';
  }

  player.allies = without(player.allies, other.id);
  other.allies = without(other.allies, player.id);
  world.emit({ what: 'alliance broken', who: player.id, data: { with: other.id } });
  return null;
}
