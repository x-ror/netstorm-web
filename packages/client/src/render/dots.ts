import { Particle, ParticleContainer, Texture, type Container } from 'pixi.js';

/**
 * Small plain rectangles by the thousand: sparks, puffs of smoke, the pieces of what is destroyed.
 * They are laid anew each frame on the same particles and go to the screen in one draw, where a
 * Graphics would build and triangulate each of them again.
 */
export class Dots {
  private readonly particles = new ParticleContainer({
    texture: Texture.WHITE,
    dynamicProperties: { vertex: true, position: true, color: true, rotation: false },
  });

  /** Every particle made so far, the first `used` of them on the screen. */
  private readonly pool: Particle[] = [];
  private used = 0;

  constructor(parent: Container) {
    parent.addChild(this.particles);
  }

  begin(): void {
    this.used = 0;
  }

  /** A rectangle of whole pixels of the map, over those laid before it. */
  lay(x: number, y: number, width: number, height: number, colour: number): void {
    let dot = this.pool[this.used];

    if (!dot) {
      dot = new Particle(Texture.WHITE);
      this.pool.push(dot);
    }

    this.used++;
    dot.x = x;
    dot.y = y;
    dot.scaleX = width / Texture.WHITE.width;
    dot.scaleY = height / Texture.WHITE.height;
    dot.tint = colour;
  }

  finish(): void {
    const { particleChildren: shown } = this.particles;

    if (shown.length < this.used) {
      for (let i = shown.length; i < this.used; i++) {
        shown.push(this.pool[i]!);
      }

      this.particles.update();
    } else {
      shown.length = this.used;
    }
  }
}
