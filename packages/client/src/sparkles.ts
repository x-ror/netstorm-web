import { type Container, Sprite, type Texture } from 'pixi.js';
import { hotSpots } from './assets.js';

/**
 * The white sparkles over a unit that casts a Spell (type `flare` of netstorm.game 10.82), as
 * measured on a recording of a Golem casting Invisibility: five at a time, each at a place of its
 * own by the unit's body, growing and dying away through the frames of the type in 0.7 s, the first
 * and the last of them blank. When the Spell has gone off those still alight burn out. Time is in
 * tenths of a second, a frame each.
 */
const AT_ONCE = 5;
const FRAMES = 7;
/** The box the sparkles keep to, in pixels from the unit's hot spot to theirs. */
const BOX = { left: 1, top: -24, width: 14, height: 21 } as const;

export interface Spot {
  readonly x: number;
  readonly y: number;
}

interface Sparkle {
  sprite: Sprite;
  /** Tenths of a second since it was lit; less than none while it is still to come. */
  age: number;
}

export class Sparkles {
  private readonly lit = new Map<number, Sparkle[]>();

  constructor(
    private readonly layer: Container,
    private readonly textures: ReadonlyMap<string, Texture>,
    private readonly random: () => number = Math.random,
  ) {}

  /** `tenths` later, with these units casting, each at its hot spot. */
  advance(casters: ReadonlyMap<number, Spot>, tenths: number): void {
    for (const [id, at] of casters) {
      if (!this.lit.has(id)) {
        const sparkles = Array.from({ length: AT_ONCE }, () => {
          const sprite = this.layer.addChild(new Sprite());
          this.place(sprite, at);
          // They do not all begin at once.
          return { sprite, age: -this.random() * FRAMES };
        });
        this.lit.set(id, sparkles);
      }
    }

    for (const [id, sparkles] of this.lit) {
      const at = casters.get(id);
      const left = sparkles.filter((sparkle) => this.burn(sparkle, at, tenths));

      if (left.length > 0) {
        this.lit.set(id, left);
      } else {
        this.lit.delete(id);
      }
    }
  }

  /** One sparkle burns on; false once it is over, with nobody casting any more. */
  private burn(sparkle: Sparkle, at: Spot | undefined, tenths: number): boolean {
    const { sprite } = sparkle;
    sparkle.age += tenths;

    if (at && sparkle.age >= FRAMES) {
      sparkle.age %= FRAMES;
      this.place(sprite, at);
    }

    if (!at && (sparkle.age < 0 || sparkle.age >= FRAMES)) {
      sprite.destroy();
      return false;
    }

    const texture = this.textures.get(`slot:flare:${Math.floor(sparkle.age)}`);
    const spot = texture && hotSpots.get(texture);
    sprite.visible = spot !== undefined;

    if (texture && spot) {
      sprite.texture = texture;
      sprite.anchor.set(spot.x, spot.y);
    }

    return true;
  }

  private place(sprite: Sprite, at: Spot): void {
    sprite.position.set(
      Math.round(at.x) + BOX.left + Math.floor(this.random() * BOX.width),
      Math.round(at.y) + BOX.top + Math.floor(this.random() * BOX.height),
    );
  }
}
