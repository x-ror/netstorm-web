/**
 * The computer's move, worked out off the main thread: the match hands over the world as it
 * stands (`World.handoff`), the worker rebuilds it and answers with the commands, the reasons and
 * the time it took. Each side's memory between moves lives here.
 */
import {
  aiMove,
  createAiMemory,
  TPS,
  World,
  type AiMemory,
  type AiOptions,
  type Command,
} from '@netstorm/sim';

export interface AiRequest {
  due: number;
  world: unknown;
  options: AiOptions;
  seed: number;
}

export interface AiReply {
  due: number;
  player: number;
  commands: Command[];
  /** The tick a side of a mission is to be asked again on. */
  wakeAt: number;
  lines: string[];
  ms: number;
}

const memories = new Map<number, AiMemory>();
const scope = self as unknown as {
  addEventListener: (type: 'message', listener: (event: MessageEvent<AiRequest>) => void) => void;
  postMessage: (reply: AiReply) => void;
};

/** The grids come as typed arrays, which the snapshot reader does not take. */
function lists(handoff: unknown): unknown {
  const raw = handoff as Record<string, unknown>;

  for (const grid of ['terrain', 'owner', 'links', 'wear', 'occupant']) {
    raw[grid] = Array.from(raw[grid] as ArrayLike<number>);
  }

  return raw;
}

function reply(data: AiRequest): AiReply {
  const start = performance.now();
  const world = World.fromSnapshot(lists(data.world));
  const { player } = data.options;
  const memory = memories.get(player) ?? createAiMemory(data.seed + player);
  memories.set(player, memory);
  const lines: string[] = [];
  const commands = aiMove(world.view(), data.options, memory, (line) => lines.push(line));
  const { wakeAt } = memory;
  const ms = performance.now() - start;
  return { due: data.due, player, commands, wakeAt, lines, ms };
}

scope.addEventListener('message', ({ data }) => {
  try {
    scope.postMessage(reply(data));
  } catch (error) {
    // The match waits for every move it has asked for: a side that fails passes, and is asked again
    // a second later, or the battle would stand still for good.
    console.error(error);
    const { due, options } = data;
    const wakeAt = due + TPS;
    scope.postMessage({ due, player: options.player, commands: [], wakeAt, lines: [], ms: 0 });
  }
});
