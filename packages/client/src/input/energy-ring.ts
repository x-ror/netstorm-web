import { type Container, Sprite, type Texture } from 'pixi.js';
import { MANA_BOLTS } from '../render/animations.js';
import { hotSpots } from '../render/assets.js';
import { TH, TW } from '../render/projection.js';

/**
 * How far a source of Energy reaches, as Mana.cpp of netstorm.game 10.82 shows it (FUN_004900c0):
 * the signs of its Fury going round it, twelve for a Temple and eight for a Generator. They run out
 * from its middle, and run back into it when it is let go. The speeds are measured on recordings of
 * the original, but for the way back, which its code makes twice as fast as the way out.
 */
const TEMPLE_SIGNS = 12;
const GENERATOR_SIGNS = 8;
const SPREAD = 15; // cells per second
const RETURN = 2 * SPREAD;
const GONE = 0.1; // cells from the middle at which the signs vanish
const TURN = Math.PI / 2; // radians per second, clockwise
const MS_PER_SECOND = 1000;

export interface EnergySource {
  /** Tells one source from another: a ring goes on for as long as its source is shown. */
  key: string;
  /** The middle of its footprint, in pixels of the map. */
  x: number;
  y: number;
  fury: string;
  temple: boolean;
}

interface Ring {
  source: EnergySource;
  radius: number;
  signs: Sprite[];
}

export class EnergyRings {
  private readonly rings = new Map<string, Ring>();
  private angle = 0;

  constructor(
    private readonly layer: Container,
    private readonly textures: ReadonlyMap<string, Texture>,
  ) {}

  /** `ms` later, with these sources shown, each reaching `range` cells. */
  advance(sources: readonly EnergySource[], range: number, ms: number): void {
    const seconds = Math.max(0, ms) / MS_PER_SECOND;
    this.angle = (this.angle + TURN * seconds) % (2 * Math.PI);

    for (const source of sources) {
      const ring = this.rings.get(source.key) ?? this.start(source);
      ring.source = source;
      ring.radius = Math.min(range, ring.radius + SPREAD * seconds);
    }

    for (const [key, ring] of this.rings) {
      if (!sources.some((source) => source.key === key)) {
        ring.radius -= RETURN * seconds;

        if (ring.radius <= GONE) {
          ring.signs.forEach((sign) => sign.destroy());
          this.rings.delete(key);
          continue;
        }
      }

      for (const [i, sign] of ring.signs.entries()) {
        const at = this.angle + (i * 2 * Math.PI) / ring.signs.length;
        sign.position.set(
          ring.source.x + Math.cos(at) * ring.radius * TW,
          ring.source.y + Math.sin(at) * ring.radius * TH,
        );
      }
    }
  }

  private start(source: EnergySource): Ring {
    const texture = this.textures.get(`slot:manabolt:${MANA_BOLTS[source.fury]}`);
    const spot = texture && hotSpots.get(texture);
    const signs: Sprite[] = [];

    if (texture && spot) {
      for (let i = 0; i < (source.temple ? TEMPLE_SIGNS : GENERATOR_SIGNS); i++) {
        const sign = this.layer.addChild(new Sprite(texture));
        sign.anchor.set(spot.x, spot.y);
        signs.push(sign);
      }
    }

    const ring = { source, radius: 0, signs };
    this.rings.set(source.key, ring);
    return ring;
  }
}
