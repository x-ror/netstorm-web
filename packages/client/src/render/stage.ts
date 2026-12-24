import type { WorldView } from '@netstorm/sim';
import { Container, Sprite, type Graphics, type Texture } from 'pixi.js';
import type { Sounds } from '../audio/sound.js';
import type { UiState } from '../input/ui-state.js';
import { hotSpots } from './assets.js';
import { colourOf, paintOf } from './owner-colours.js';
import type { Point } from './projection.js';
import { frameBoxes, type Box } from './selection-marks.js';

/** The depth of what is in the air: above any screen row. */
export const AIR_Z = 1e6;
/** The depth of what lies flat on the ground: below them all. */
export const FLOOR_Z = -1;

/** A frame of a unit type: the type and its slot. */
export type Slot = readonly [type: string, slot: number];

/** A picture with the hot spot it hangs on. */
export interface Frame {
  readonly texture: Texture;
  readonly spot: Readonly<Point>;
}

export interface StageOptions {
  world: WorldView;
  /** The side looked through: its own are blue, its enemies red. */
  viewer: () => number;
  /** Where to draw, from the bottom up. */
  layers: { terrain: Graphics; ground: Container; entities: Container; bars: Container };
  textures: Map<string, Texture>;
  sounds: Sounds;
  hotFeet?: ReadonlyMap<string, readonly [number, number]>;
  /** Types that burn below half their hit points (burning.ts `burners`). */
  burning?: ReadonlySet<string>;
  /** The unit the player has selected: it alone carries marks and bars (selection-marks.ts). */
  selected?: () => number | null;
  /** What the player hides and shows of the map (F2, F7). */
  look?: Readonly<Pick<UiState, 'seeThrough' | 'banners'>>;
}

/** What every part of the renderer draws with: the world as it is seen, the layers, the pictures and
 * the time shown. */
export class Stage {
  readonly world: WorldView;
  readonly viewer: () => number;
  readonly terrain: Graphics;
  readonly ground: Container;
  readonly entities: Container;
  readonly textures: Map<string, Texture>;
  readonly sounds: Sounds;
  readonly hotFeet: ReadonlyMap<string, readonly [number, number]>;
  readonly burning: ReadonlySet<string>;
  readonly selected: () => number | null;
  readonly look: Readonly<Pick<UiState, 'seeThrough' | 'banners'>>;
  // Over every unit, from the bottom up.
  readonly streams: Container;
  readonly polish: Container;
  readonly fire: Container;
  /** The fields of barriers stand over the units, as zoFLARES does. */
  readonly fields: Container;
  readonly strikes: Container;
  /** The time shown, in ticks: between the last tick and the next. */
  now: number;
  /** Nothing has been drawn yet, or all is drawn anew: what is there has not just come. */
  fresh = true;
  private readonly boxes: WeakMap<Texture, Box>;
  private floor: Container | undefined;

  constructor(options: StageOptions) {
    this.world = options.world;
    this.viewer = options.viewer;
    this.terrain = options.layers.terrain;
    this.ground = options.layers.ground;
    this.entities = options.layers.entities;
    this.entities.sortableChildren = true;
    this.textures = options.textures;
    this.sounds = options.sounds;
    this.hotFeet = options.hotFeet ?? new Map();
    this.burning = options.burning ?? new Set();
    this.selected = options.selected ?? (() => null);
    this.look = options.look ?? { seeThrough: false, banners: false };
    const over = () => options.layers.bars.addChild(new Container());
    this.streams = over();
    this.polish = over();
    this.fire = over();
    this.fields = over();
    this.strikes = over();
    this.now = this.world.tick;
    this.boxes = frameBoxes(this.textures);
  }

  /** What lies flat under everything that stands: the rings of the Altars, with the signs of their
   * runes. The original draws a ring at the depth of the bridges (dais.type, zoBRIDGE), so the
   * Priest who wards its runes walks over it. Made with the first Altar. */
  floorRoot(): Container {
    this.floor ??= this.entities.addChild(
      new Container({ sortableChildren: true, zIndex: FLOOR_Z }),
    );
    return this.floor;
  }

  /** A rim or bridge frame in the colour of its owner, as saved for nobody (owner-colours.ts). While
   * flags are up, no rim has an owner's colour; the rails of the bridges keep theirs (seen in the
   * game under F7). */
  painted(key: string, owner: number): Texture | undefined {
    if (owner === 0 || (this.look.banners && paintOf(key) === 'rim')) {
      return this.textures.get(key);
    }

    return this.textures.get(`${key}:${colourOf(owner)}`) ?? this.textures.get(key);
  }

  /** The picture of a slot, in the colour of its owner where its type wears one. */
  textureOf([type, slot]: Slot, owner = 0): Texture | undefined {
    return this.painted(`slot:${type}:${slot}`, owner);
  }

  /** The same with its hot spot; none if either is missing. */
  frameOf(slot: Slot, owner = 0): Frame | undefined {
    return framed(this.textureOf(slot, owner));
  }

  /** Show a slot on a sprite, hung on the slot's hot spot. */
  dress(sprite: Sprite, slot: Slot, owner = 0): void {
    const frame = this.frameOf(slot, owner);

    if (frame) {
      show(sprite, frame);
    }
  }

  /** The box of the frame a unit is drawn by; of a picture that has none, its own bounds. */
  boxOf(sprite: Sprite | Graphics): Box {
    const known = sprite instanceof Sprite ? this.boxes.get(sprite.texture) : undefined;

    if (known) {
      return known;
    }

    const { minX, minY, width, height } = sprite.getLocalBounds();
    return {
      left: Math.round(minX),
      top: Math.round(minY),
      width: Math.round(width),
      height: Math.round(height),
    };
  }

  /** Let a picture made from another hang and be marked as that one is. */
  standIn(texture: Texture, original: Frame): void {
    hotSpots.set(texture, original.spot);
    const box = this.boxes.get(original.texture);

    if (box) {
      this.boxes.set(texture, box);
    }
  }
}

/** A picture with its hot spot; none if either is missing. */
export function framed(texture: Texture | undefined): Frame | undefined {
  const spot = texture && hotSpots.get(texture);
  return spot && { texture, spot };
}

/** Show a frame on a sprite, hung on its hot spot. */
export function show(sprite: Sprite, { texture, spot }: Frame): void {
  sprite.texture = texture;
  sprite.anchor.set(spot.x, spot.y);
}

/** A new sprite of a frame, hung on its hot spot. */
export function spriteOf(frame: Frame): Sprite {
  const sprite = new Sprite(frame.texture);
  sprite.anchor.set(frame.spot.x, frame.spot.y);
  return sprite;
}
