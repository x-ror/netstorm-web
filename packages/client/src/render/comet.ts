/**
 * The Storm Power Stream and the shell of a Sun Cannon as the original draws them (FieryTail.cpp:
 * FUN_004672d0, FUN_00467620): each leaves sparks where it goes, and every spark is a line from its
 * own place to the head for as long as it lives. The colour of a line runs with the life of its
 * spark through a ramp: the Stream's is that of a building going up (growth.ts), from grey and white
 * to blue, so its head is white and its tail blue; a shell's goes from pale yellow to dark red.
 */
import type { Container } from 'pixi.js';
import type { Point } from './projection.js';
import { StreamBatch } from './stream-batch.js';

/** Frames a second the original draws, and with each the head leaves two sparks. */
const RATE = 30;
const EACH = 2;
/** The first time it leaves this many. */
const FIRST = 10;
/** Pixels to each side of the head a spark may start. */
const SPREAD = 3;
export interface Tail extends Point {
  /** What is left of the life of the spark, from 1 down to 0. */
  readonly left: number;
}

export class Comet {
  private sparks: (Point & { born: number })[] = [];
  private frames = 0;

  /** `life`: the seconds a spark lives. */
  constructor(
    private readonly life: number,
    private readonly random: () => number = Math.random,
  ) {}

  /** The far ends of the lines to the head `seconds` after it set off, the oldest first.
   * `headAt` tells where the head was at a time. */
  tails(seconds: number, headAt: (seconds: number) => Point): Tail[] {
    // Nothing is left of what it dropped longer ago, as after a pause of the picture.
    this.frames = Math.max(this.frames, Math.ceil((seconds - this.life) * RATE));

    for (; this.frames <= seconds * RATE; this.frames++) {
      const born = this.frames / RATE;
      const head = headAt(born);

      for (let i = 0; i < (this.frames === 0 ? FIRST : EACH); i++) {
        this.sparks.push({ x: head.x + this.aside(), y: head.y + this.aside(), born });
      }
    }

    this.sparks = this.sparks.filter(({ born }) => seconds - born < this.life);
    return this.sparks.map(({ x, y, born }) => ({ x, y, left: 1 - (seconds - born) / this.life }));
  }

  private aside(): number {
    return (this.random() * 2 - 1) * SPREAD;
  }
}

/** The lines of all comets of a kind by their colour, the new ones over the old. `ramp` runs from
 * the colour of a dying spark to that of a new one. */
export class Tails {
  private readonly batches: StreamBatch[];

  constructor(parent: Container, ramp: readonly number[]) {
    this.batches = ramp.map((colour) => new StreamBatch(parent, colour, 1));
  }

  begin(): void {
    for (const batch of this.batches) {
      batch.begin();
    }
  }

  /** A comet `seconds` after it set off. */
  draw(comet: Comet, seconds: number, headAt: (seconds: number) => Point): void {
    const head = headAt(seconds);
    const { length } = this.batches;

    for (const { x, y, left } of comet.tails(seconds, headAt)) {
      const colour = Math.min(length - 1, Math.floor(left * length));
      this.batches[colour]!.segment(x, y, head.x, head.y, 1);
    }
  }

  finish(): void {
    for (const batch of this.batches) {
      batch.finish();
    }
  }
}
