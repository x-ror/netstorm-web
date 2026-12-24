/**
 * The computer opponent. It reads the world through the read-only view and returns commands, which
 * the caller submits like a player's: the commands, not this code, go into a replay, so changing the
 * AI never breaks recorded matches. What it carries from one move to the next is in `AiMemory`.
 *
 * There are two. The sides of a mission are played by the original's, ported from its code
 * (ai/original.ts). Those of a skirmish are played by the one below, whose behaviour is invented:
 * only its nine ranks and what they are given are the original's (ai/params.ts). It does several
 * things a move: defends, buys transports, joins geysers, pushes for the enemy once its guns
 * outweigh his, besieges his Temple, carries his fallen Priest off and sacrifices him.
 */
import { createAiMemory, type AiMemory } from './ai/memory.js';
import { originalMove } from './ai/original.js';
import type { AiOptions, AiExplain } from './ai/params.js';
import { skirmishMove } from './ai/skirmish/turn.js';
import type { Command } from './commands.js';
import type { UnitGroup } from './defs.js';
import type { WorldView } from './view.js';

/**
 * Commands for one move of an AI player. Call it every `DIFFICULTY[level].moveSeconds` of game
 * time, with the same `memory` each time: the move reads it and writes this move into it.
 * `explain`, when given, is told what the move saw, what it weighed and why each command was
 * chosen; the commands are the same with it or without.
 */
export function aiMove(
  world: WorldView,
  options: AiOptions,
  memory?: AiMemory,
  explain?: AiExplain,
): Command[] {
  const kept = withAnswersKept(world);
  return options.original
    ? originalMove(kept, options, memory ?? createAiMemory(), explain)
    : skirmishMove(kept, options, memory, explain);
}

/**
 * The world as the move reads it, with `buildingsOf` and `attachedGround` answered once per side
 * and group: a move asks for a side's buildings hundreds of times (every `canBuild` looks for a
 * Workshop and for Energy), and for its ground at every piece it tries, and changes nothing
 * meanwhile, so the answer stays the same. The arrays are shared: nothing here may sort or splice
 * them.
 */
function withAnswersKept(world: WorldView): WorldView {
  const cache = new Map<string, ReturnType<WorldView['buildingsOf']>>();
  const grounds = new Map<string, Uint8Array | null>();
  return Object.create(world, {
    attachedGround: {
      value(p: number, type?: string) {
        const key = `${p}:${type ?? ''}`;
        let ground = grounds.get(key);

        if (ground === undefined) {
          ground = world.attachedGround(p, type);
          grounds.set(key, ground);
        }

        return ground;
      },
    },
    buildingsOf: {
      value(p: number, group?: UnitGroup) {
        const key = `${p}:${group ?? ''}`;
        let found = cache.get(key);

        if (!found) {
          found = world.buildingsOf(p, group);
          cache.set(key, found);
        }

        return found;
      },
    },
  });
}
