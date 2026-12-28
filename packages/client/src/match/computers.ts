import { DIFFICULTY, TPS, type Command, type Difficulty, type World } from '@netstorm/sim';
import { DEFAULT_AI_DELAY, type Mission } from '../game/game-data.js';
import { AiSchedule } from './ai-schedule.js';
import type { AiReply, AiRequest } from './ai-worker.js';

/** Ticks between asking the computer for a move and applying it: a second, so that the move is
 * worked out off the main thread meanwhile and no frame waits for it. */
const AI_LEAD = TPS;
/** Lines of the computer's reasons kept for copying; the oldest go first (about an hour of a
 * match of two sides at the hardest level). */
const AI_LOG_LINES = 200_000;

export interface ComputersOptions {
  world: World;
  /** The sides the computer plays. */
  sides: Iterable<number>;
  /** The mission sets its sides up; a skirmish plays at the level chosen. */
  mission: Mission | undefined;
  difficulty: Difficulty;
  seed: number;
  /** Told that a move has come, and how long it took to work out. */
  moved: (ms: number) => void;
}

/**
 * The sides the computer plays, each at the pace and with the orders its mission gives it. Their
 * moves are commands like the player's, so the replay records them: a move is worked out in a
 * worker from the world as it stands and applied AI_LEAD ticks later, so the frame never waits for
 * it; a tick whose moves are late waits instead. Each side keeps its memory between moves in its
 * worker, outside the world.
 */
export class Computers {
  /** Why the computer did what it did, each move of each side it plays, oldest first. */
  readonly log: string[] = [];
  private readonly schedule = new AiSchedule(AI_LEAD);
  /** The tick each side of a mission is to be asked on next. */
  private readonly wakes = new Map<number, number>();
  /** Each side thinks in a worker of its own, all at once: a battle come back to is played anew as
   * fast as they can. */
  private readonly thinkers = new Map<number, Worker>();

  constructor(private readonly options: ComputersOptions) {
    for (const player of options.sides) {
      const thinker = new Worker(new URL('./ai-worker.ts', import.meta.url), { type: 'module' });
      thinker.addEventListener('message', ({ data }: MessageEvent<AiReply>) => this.heed(data));
      this.thinkers.set(player, thinker);
    }
  }

  /** The commands owed on this tick; null while any are still to come. */
  take(): Command[] | null {
    return this.schedule.take(this.options.world.tick);
  }

  /** Ask for the moves of the sides whose turn it is on this tick. */
  request(): void {
    const { world, mission, difficulty, seed } = this.options;

    for (const [player, thinker] of this.thinkers) {
      if (!this.isDue(player)) {
        continue;
      }

      const side = mission?.sides[player];
      const between = side?.delay ?? mission?.aiDelay ?? DEFAULT_AI_DELAY;
      const request: AiRequest = {
        due: this.schedule.request(world.tick, player),
        world: world.handoff(),
        // The rank chosen is for a skirmish; a mission sets its own sides up, and they play as
        // the original's do.
        options: mission
          ? { ...side?.ai, player, original: true, between }
          : { player, difficulty },
        seed,
        // The built site keeps no reasons: there is no button there to copy them with.
        explain: import.meta.env.DEV,
      };
      this.wakes.set(player, Number.POSITIVE_INFINITY);
      thinker.postMessage(request);
    }
  }

  dispose(): void {
    for (const thinker of this.thinkers.values()) {
      thinker.terminate();
    }
  }

  /** Whether a side is to be asked for a move on this tick. A side of a mission keeps its own clock,
   * as the original's does; the sides of a skirmish take turns on successive ticks, so that no
   * frame carries every move. */
  private isDue(player: number): boolean {
    const { world, mission, difficulty } = this.options;

    if (mission) {
      return world.tick >= (this.wakes.get(player) ?? player);
    }

    const every = Math.max(1, Math.round(DIFFICULTY[difficulty].moveSeconds * TPS));
    return (world.tick - player) % every === 0;
  }

  private heed(reply: AiReply): void {
    this.schedule.deliver(reply.due, reply.player, reply.commands);
    // It is not asked again before this move is in the world.
    this.wakes.set(reply.player, Math.max(reply.wakeAt, reply.due + 1));

    for (const line of reply.lines) {
      this.log.push(line);

      if (this.log.length > AI_LOG_LINES) {
        this.log.shift();
      }
    }

    this.options.moved(reply.ms);
  }
}
