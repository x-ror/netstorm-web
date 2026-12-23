import type { Command } from '@netstorm/sim';

/** Turns kept in hand, so that a message a little late does not stop the picture. */
const IN_HAND = 1;
/** How much faster or slower the battle runs for each turn above or below that. */
const HURRY = 0.1;
const SLOWEST = 0.9;
/** Faster than this, and only a player far behind, the battle is not drawn step by step anyway. */
const FASTEST = 50;

/**
 * The turns that have come from the server, waiting to be played. The battle steps only on a turn,
 * never ahead of one: that is all it takes for every player to see the same battle.
 */
export class Lockstep {
  private turns: Command[][] = [];
  /** The first turn of `turns` still to be played; those before are done with. */
  private first = 0;
  /** The tick of the next turn to come. */
  private expected: number;

  constructor(tick: number) {
    this.expected = tick + 1;
  }

  receive(tick: number, commands: Command[]): void {
    if (tick !== this.expected) {
      throw new Error(`Turn ${tick} came instead of ${this.expected}`);
    }

    this.expected++;
    this.turns.push(commands);
  }

  /** Every turn after `from` up to `to`, as they come to one who is back: those not told of had no
   * commands. */
  receiveAll(from: number, to: number, commands: readonly [number, Command[]][]): void {
    const given = new Map(commands);

    for (let tick = from + 1; tick <= to; tick++) {
      this.receive(tick, given.get(tick) ?? []);
    }
  }

  /** The commands of the next step, or null while its turn is still to come. */
  take(): Command[] | null {
    const turn = this.turns[this.first];

    if (!turn) {
      return null;
    }

    this.first++;

    if (this.first === this.turns.length) {
      this.turns = [];
      this.first = 0;
    }

    return turn;
  }

  /** The tick of the last turn that has come. */
  get latest(): number {
    return this.expected - 1;
  }

  /** Turns that have come and are not yet played. */
  get backlog(): number {
    return this.turns.length - this.first;
  }

  /** How fast to run the battle's clock: 1 is its own pace, a little less with nothing in hand and
   * more the further behind. */
  get pace(): number {
    return Math.min(FASTEST, Math.max(SLOWEST, 1 + HURRY * (this.backlog - IN_HAND)));
  }
}
