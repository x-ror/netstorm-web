/**
 * The Storm Power Stream as the original draws it (FieryTail.cpp: FUN_004672d0, FUN_00467620): it
 * leaves sparks where it goes, and each is a line from its own place to the head for as long as it
 * lives. The colour of a line runs with the life of its spark through the ramp of a building going
 * up (growth.ts), from grey and white to blue, so the head is white and the tail blue.
 */
import type { Point } from './projection.js';

/** Frames a second the original draws, and with each the stream leaves two sparks. */
const RATE = 30;
const EACH = 2;
/** The first time it leaves this many. */
const FIRST = 10;
/** Pixels to each side of the head a spark may start. */
const SPREAD = 3;
/** Seconds a spark lives. */
const LIFE = 0.2;

export interface Tail extends Point {
  /** What is left of the life of the spark, from 1 down to 0. */
  readonly left: number;
}

export class Comet {
  private sparks: (Point & { born: number })[] = [];
  private frames = 0;

  constructor(private readonly random: () => number = Math.random) {}

  /** The far ends of the lines to the head `seconds` after the stream set off, the oldest first.
   * `headAt` tells where the head was at a time. */
  tails(seconds: number, headAt: (seconds: number) => Point): Tail[] {
    // Nothing is left of what it dropped longer ago, as after a pause of the picture.
    this.frames = Math.max(this.frames, Math.ceil((seconds - LIFE) * RATE));

    for (; this.frames <= seconds * RATE; this.frames++) {
      const born = this.frames / RATE;
      const head = headAt(born);

      for (let i = 0; i < (this.frames === 0 ? FIRST : EACH); i++) {
        this.sparks.push({ x: head.x + this.aside(), y: head.y + this.aside(), born });
      }
    }

    this.sparks = this.sparks.filter(({ born }) => seconds - born < LIFE);
    return this.sparks.map(({ x, y, born }) => ({ x, y, left: 1 - (seconds - born) / LIFE }));
  }

  private aside(): number {
    return (this.random() * 2 - 1) * SPREAD;
  }
}
