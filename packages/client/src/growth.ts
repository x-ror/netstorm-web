/**
 * A building going up appears pixel by pixel from its base (Build, BuildSlow of netstorm.game
 * 10.82: FUN_00424380, FUN_00424520, FUN_00423fb0). Seeds are the lowest pixels of its columns,
 * from the middle out; each pixel shown brings its left, right and upper neighbours to the edge;
 * as many are shown as the work is done. A pixel shown runs through a ramp of grey, white and
 * blue for 0.2 to 0.9 s before it takes its own colour, and the edge twinkles through the same
 * ramp. Time is in tenths of a second, as burning.ts counts it. The dark shape of the whole that a
 * site shows until then lies on the ground under every unit, so the renderer draws it (drawSite).
 */

/* biome-ignore-start lint/style/noMagicNumbers: the numbers of BuildSlow, and RGBA bytes */
/** How a picture appears: the life of a pixel shown, in tenths of a second, and how dark the shape
 * of what is still to come is, of 255. */
export interface GrowthStyle {
  readonly least: number;
  readonly most: number;
  readonly shape: number;
}

/** A building going up, 2 to 9 tenths a pixel (BuildSlow). */
const SLOW: GrowthStyle = { least: 2, most: 9, shape: 0 };
/** The sign of a rune, as slow, on the dark shape of the whole: measured in the game, the plate
 * under it is 0.6 as bright. */
export const ON_PLATE: GrowthStyle = { least: 2, most: 9, shape: 102 };
/** A transport, 1.3 to 2 tenths (BuildFast), out of its dark shape. */
export const FAST: GrowthStyle = { least: 1.3, most: 2, shape: 115 };
/** The edge holds at most this many pixels, or a sixth of the picture's. */
const LEAST_POOL = 500;
const POOL_PART = 6;
/** Seeds are looked for from the bottom row up to a third of the height. */
const SEED_REACH = 3;

/** ColorLine from blue to white in 8 steps, then on to grey in 3 (FUN_00424380): it takes the colours
 * of the palette that lie along the line, so its blue is a steel one. Read off the recordings of an
 * Altar and a Workshop going up. A new pixel takes the last, a dying one the first. */
const RAMP: readonly (readonly [number, number, number])[] = [
  [54, 100, 130],
  [77, 128, 153],
  [102, 148, 163],
  [146, 168, 186],
  [178, 194, 201],
  [207, 204, 230],
  [229, 220, 227],
  [255, 255, 255],
  [255, 255, 255],
  [188, 188, 185],
  [128, 128, 128],
];
/* biome-ignore-end lint/style/noMagicNumbers: see above */

const NONE = 0;
const EDGE = 1;
const SHOWN = 2;
const DONE = 3;
const RGBA = 4;
const OPAQUE = 3;
const SOLID = 255;

export class Growth {
  /** What is drawn: the pixels shown so far, the rest clear. */
  readonly out: Uint8ClampedArray;
  private readonly state: Uint8Array;
  private readonly life: Float32Array;
  private readonly edge: number[] = [];
  private readonly pool: number;
  private readonly solid: number;
  private made = 0;

  constructor(
    private readonly rgba: Uint8ClampedArray,
    private readonly width: number,
    private readonly height: number,
    private readonly random: () => number = Math.random,
    private readonly style: GrowthStyle = SLOW,
  ) {
    this.out = new Uint8ClampedArray(rgba.length);
    this.state = new Uint8Array(width * height);
    this.life = new Float32Array(width * height);
    let solid = 0;

    for (let i = 0; i < width * height; i++) {
      const drawn = rgba[i * RGBA + OPAQUE]! > 0;
      solid += drawn ? 1 : 0;
      this.out[i * RGBA + OPAQUE] = drawn ? style.shape : 0;
    }

    this.solid = solid;
    this.pool = Math.max(LEAST_POOL, Math.floor(solid / POOL_PART));
    this.seed();
  }

  /** Columns from the middle out, left and right in turn: the lowest pixel of each, shuffled. */
  private seed(): void {
    const { width } = this;
    const seeds: number[] = [];
    const middle = width >> 1;

    for (let k = 0; k < width && seeds.length < 2 * width; k++) {
      const x = k % 2 === 0 ? middle + (k >> 1) : middle - ((k + 1) >> 1);
      const lowest = this.lowestIn(x);

      if (lowest >= 0) {
        seeds.push(lowest);
      }
    }

    for (let i = 0; i < width && seeds.length > 1; i++) {
      const a = Math.floor(this.random() * seeds.length);
      const b = Math.floor(this.random() * seeds.length);
      [seeds[a], seeds[b]] = [seeds[b]!, seeds[a]!];
    }

    for (const i of seeds) {
      this.toEdge(i);
    }
  }

  /** The lowest drawn pixel of a column down to a third of the height, or -1. */
  private lowestIn(x: number): number {
    const top = Math.floor(this.height / SEED_REACH);

    if (x < 0 || x >= this.width) {
      return -1;
    }

    for (let y = this.height - 1; y >= top; y--) {
      if (this.opaque(y * this.width + x)) {
        return y * this.width + x;
      }
    }

    return -1;
  }

  private opaque(i: number): boolean {
    return this.rgba[i * RGBA + OPAQUE]! > 0;
  }

  private toEdge(i: number): void {
    if (this.state[i] === NONE && this.opaque(i) && this.edge.length < this.pool) {
      this.state[i] = EDGE;
      this.life[i] = this.random() * this.style.most;
      this.edge.push(i);
    }
  }

  private lifeOf(): number {
    return this.style.least + this.random() * (this.style.most - this.style.least);
  }

  /** `dt` tenths later, with `share` of the work done. */
  step(dt: number, share: number): void {
    const target = Math.floor(this.solid * Math.min(1, share));

    while (this.made < target) {
      if (!this.edge.length) {
        // A part of the picture the edge cannot reach: a seed of its own.
        const left = this.state.findIndex((s, i) => s === NONE && this.opaque(i));

        if (left < 0) {
          break;
        }

        this.toEdge(left);
      }

      const k = Math.floor(this.random() * this.edge.length);
      const i = this.edge[k]!;
      this.edge[k] = this.edge[this.edge.length - 1]!;
      this.edge.pop();
      this.state[i] = SHOWN;
      this.life[i] = this.lifeOf();
      this.made++;
      const x = i % this.width;

      if (x > 0) {
        this.toEdge(i - 1);
      }

      if (x < this.width - 1) {
        this.toEdge(i + 1);
      }

      if (i >= this.width) {
        this.toEdge(i - this.width);
      }
    }

    for (let i = 0; i < this.state.length; i++) {
      const state = this.state[i]!;

      if (state === NONE || state === DONE) {
        continue;
      }

      this.life[i]! -= dt;

      if (this.life[i]! <= 0) {
        if (state === SHOWN) {
          this.state[i] = DONE;
          this.out.set(this.rgba.subarray(i * RGBA, i * RGBA + RGBA), i * RGBA);
          continue;
        }

        this.life[i] = this.random() * this.style.most;
      }

      const [r, g, b] =
        RAMP[
          Math.floor(
            ((RAMP.length - 1) * Math.min(this.life[i]!, this.style.most)) / this.style.most,
          )
        ]!;
      this.out.set([r, g, b, SOLID], i * RGBA);
    }
  }
}
