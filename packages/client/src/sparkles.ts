import { type Container, Sprite, type Texture } from 'pixi.js';
import { hotSpots } from './assets.js';
import { TH, TW } from './projection.js';
import type { Box } from './selection-marks.js';

/**
 * The white sparkles over a unit that casts a Spell and over a Workshop that takes a Knowledge,
 * ends its Upgrade or is of Level IV (type `flare` of netstorm.game 10.82, FUN_00469e20, 0x469c40,
 * FUN_00462b20). Six at a time,
 * each at a place of its own and at a pace of its own, run through the frames of the type, of which
 * the first and the last are blank. As one goes out the next is lit beside it. When a Spell has gone
 * off those still alight burn out. Time is in tenths of a second.
 */
const AT_ONCE = 6;
/** The blank last frame of one is the first of the next. */
const FRAMES = 6;
/** How long a frame lasts, and how long they wait to be lit. */
const PACE = { least: 0.5, most: 1.3 } as const;
const WAIT = { least: 0.5, most: 1.2 } as const;
/** How far from the corner of a cell nearest to the last the next one is, in cells. */
const STRAY = 0.4;
/** Over a Workshop each is lit twice; over one of Level IV two are lit but once, again and again. */
const TWICE = 2;
const SHIMMER = 2;
/** The box they keep to by one who casts, as measured on a recording of a Golem. */
const BY_CASTER: Box = { left: 1, top: -24, width: 14, height: 21 };

export interface Spot {
  readonly x: number;
  readonly y: number;
}

interface Sparkle {
  readonly sprite: Sprite;
  /** The unit that casts, or null over a Workshop. */
  readonly caster: number | null;
  /** How many times more it is to be lit, unless it is by one who casts. */
  left: number;
  /** Frames since it was lit; less than none while it is still to come. */
  frame: number;
  pace: number;
}

export class Sparkles {
  private readonly lit = new Set<Sparkle>();
  private readonly casting = new Set<number>();

  constructor(
    private readonly layer: Container,
    private readonly textures: ReadonlyMap<string, Texture>,
    private readonly random: () => number = Math.random,
  ) {}

  /** Over the whole picture of a Workshop, which `box` bounds from its hot spot, `delay` from now. */
  over(at: Spot, box: Box, delay = 0): void {
    this.light(at, box, delay, null);
  }

  /** The two that a Workshop of the last Level lights each half a second. */
  shimmer(at: Spot, box: Box): void {
    this.light(at, box, 0, null, SHIMMER, 1);
  }

  /** `tenths` later, with these units casting, each at its hot spot. */
  advance(casters: ReadonlyMap<number, Spot>, tenths: number): void {
    for (const id of this.casting) {
      if (!casters.has(id)) {
        this.casting.delete(id);
      }
    }

    for (const [id, at] of casters) {
      if (!this.casting.has(id)) {
        this.casting.add(id);
        this.light(at, BY_CASTER, 0, id);
      }
    }

    for (const sparkle of this.lit) {
      if (!this.burn(sparkle, tenths)) {
        sparkle.sprite.destroy();
        this.lit.delete(sparkle);
      }
    }
  }

  private light(
    at: Spot,
    box: Box,
    delay: number,
    caster: number | null,
    count = AT_ONCE,
    times = TWICE,
  ): void {
    for (let i = 0; i < count; i++) {
      const sprite = this.layer.addChild(new Sprite());
      sprite.visible = false;
      sprite.position.set(
        Math.round(at.x + box.left + this.random() * box.width),
        Math.round(at.y + box.top + this.random() * box.height),
      );
      const pace = this.between(PACE);
      const frame = -(delay + this.between(WAIT)) / pace;
      this.lit.add({ sprite, caster, left: times, frame, pace });
    }
  }

  /** One sparkle burns on; false once it is over. */
  private burn(sparkle: Sparkle, tenths: number): boolean {
    const { sprite, caster } = sparkle;
    const casts = caster !== null && this.casting.has(caster);

    if (caster !== null && !casts && sparkle.frame < 0) {
      return false;
    }

    sparkle.frame += tenths / sparkle.pace;

    if (sparkle.frame >= FRAMES) {
      sparkle.left--;

      if (caster === null ? sparkle.left <= 0 : !casts) {
        return false;
      }

      sparkle.frame %= FRAMES;
      sparkle.pace = this.between(PACE);
      sprite.position.set(this.beside(sprite.x, TW), this.beside(sprite.y, TH));
    }

    const texture = this.textures.get(`slot:flare:${Math.floor(sparkle.frame)}`);
    const spot = texture && hotSpots.get(texture);
    sprite.visible = spot !== undefined;

    if (texture && spot) {
      sprite.texture = texture;
      sprite.anchor.set(spot.x, spot.y);
    }

    return true;
  }

  private beside(at: number, cell: number): number {
    return Math.round((Math.round(at / cell) + (2 * this.random() - 1) * STRAY) * cell);
  }

  private between({ least, most }: { readonly least: number; readonly most: number }): number {
    return least + this.random() * (most - least);
  }
}
