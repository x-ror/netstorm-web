const MS_PER_SECOND = 1000;
/** Strangers remembered before those who have asked for nothing lately are forgotten. */
const MANY = 1000;

/** How much may be asked at once, and how much of that comes back in a second. */
export interface Allowance {
  burst: number;
  rate: number;
}

/** What somebody may still ask for, and when that was reckoned. */
export class Meter {
  private left: number;
  private at = performance.now();

  constructor(private readonly allowance: Allowance) {
    this.left = allowance.burst;
  }

  /** Whether he keeps within what he may ask. */
  take(): boolean {
    this.reckon();

    if (this.left < 1) {
      return false;
    }

    this.left -= 1;
    return true;
  }

  /** Whether he has asked for nothing lately. */
  get full(): boolean {
    this.reckon();
    return this.left >= this.allowance.burst;
  }

  private reckon(): void {
    const now = performance.now();
    const earned = ((now - this.at) / MS_PER_SECOND) * this.allowance.rate;
    this.left = Math.min(this.allowance.burst, this.left + earned);
    this.at = now;
  }
}

/** The same for everybody by his address. Who asks for too much does not lose more by asking on. */
export class Meters {
  private readonly meters = new Map<string, Meter>();

  constructor(private readonly allowance: Allowance) {}

  take(address: string): boolean {
    if (this.meters.size >= MANY) {
      for (const [other, meter] of this.meters) {
        if (meter.full) {
          this.meters.delete(other);
        }
      }
    }

    const meter = this.meters.get(address) ?? new Meter(this.allowance);
    this.meters.set(address, meter);
    return meter.take();
  }
}
