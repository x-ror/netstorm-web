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

export class Counter {
  /** Steps due and not yet taken, a fraction of one between frames. */
  private due = 0;

  constructor(public shown: number) {}

  /** `ms` later, on the way to `amount`; false if it already shows it. */
  advance(amount: number, ms: number): boolean {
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
