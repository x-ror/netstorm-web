/**
 * The Storm Power on the panel does not jump to a new amount but rolls to it, as MoneyGump of
 * netstorm.game 10.82 does (FUN_00449300): a step takes it a hundred nearer while more than 300 is
 * left, ten while more than 30 is, then one. The original steps once a frame of its own; 110 a
 * second is measured on its recordings, where the 400 of a Golem take half a second.
 */
const STEPS_PER_SECOND = 110;
const MS_PER_SECOND = 1000;
/** How much must be left for a step of a size, the largest first. */
const STRIDES = [
  { over: 300, stride: 100 },
  { over: 30, stride: 10 },
  { over: 0, stride: 1 },
] as const;

/** The amount turns yellow, then red, as it runs low (FUN_00448e60). */
const LOW = 2000;
const VERY_LOW = 1000;
/** It goes out and comes back five times when a unit is asked for that it does not cover: a flip
 * every 0.15 s (FUN_004470e0). */
const FLIPS = 10;
const FLIP_MS = 150;

export type Level = 'plenty' | 'low' | 'very low';

export class Counter {
  /** Steps due and not yet taken, a fraction of one between frames. */
  private due = 0;
  /** Milliseconds of blinking left. */
  private blinking = 0;

  constructor(public shown: number) {}

  get level(): Level {
    if (this.shown <= VERY_LOW) {
      return 'very low';
    }

    return this.shown <= LOW ? 'low' : 'plenty';
  }

  /** Whether the amount is out for the moment, in a blink. */
  get out(): boolean {
    return Math.ceil(this.blinking / FLIP_MS) % 2 === 1;
  }

  blink(): void {
    this.blinking = FLIPS * FLIP_MS;
  }

  /** `ms` later, on the way to `amount`; false if nothing of it has changed. */
  advance(amount: number, ms: number): boolean {
    const wasOut = this.out;
    this.blinking = Math.max(0, this.blinking - ms);
    return this.roll(amount, ms) || this.out !== wasOut;
  }

  private roll(amount: number, ms: number): boolean {
    if (this.shown === amount) {
      this.due = 0;
      return false;
    }

    this.due += (ms * STEPS_PER_SECOND) / MS_PER_SECOND;

    for (; this.due >= 1 && this.shown !== amount; this.due--) {
      const left = Math.abs(amount - this.shown);
      const { stride } = STRIDES.find(({ over }) => left > over)!;
      this.shown += Math.sign(amount - this.shown) * Math.min(stride, left);
    }

    return true;
  }
}
