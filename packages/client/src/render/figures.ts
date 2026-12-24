import { footOf, H, type DeepReadonly, type Flyer } from '@netstorm/sim';
import { Container, Sprite, type Graphics, type Texture } from 'pixi.js';
import {
  airborne,
  castBy,
  CELL_CENTER,
  flyerSpot,
  inAir,
  isAltar,
  kindOf,
  middle,
  type EntityView,
} from './entity-view.js';
import { altitude, bodyUp, hang, spread, type Offset } from './flight.js';
import type { Growth } from './growth.js';
import { wears } from './owner-colours.js';
import { TH, TW, type Point } from './projection.js';
import { AIR_Z, show, type Stage } from './stage.js';
import type { Slot } from './slots.js';

/** The pictures that go with a unit's own, by their depth to it: just over it lies its overlay (the
 * whirl of a Temple, the charge of a Thunder Cannon), then what it carries, then what marks it when
 * it is selected; over that a Disc Thrower's disc and the player's flag. The shadows lie just under. */
const PART_Z = {
  shadow: -0.5,
  cargoShadow: -0.5,
  over: 0.5,
  cargo: 1,
  disc: 3,
  flag: 4,
} as const;
export const MARKS_Z = 2;
type Part = keyof typeof PART_Z;
const CAST_Z = -0.25; // the medallion of a Spell: under the caster, over his shadow
const SHADOW_ALPHA = 0.4; // the ground under a shadow keeps 0.6 of its brightness (FUN_00444f60)
const TINT = { none: 0xffffff, shadow: 0x000000, enemy: 0xffb0b0 } as const;
const DEVIL_FORMS_WEST = -1.4;
const NONE: Offset = [0, 0];

/** A place a unit glides through, and how far from it its shadow lies. */
type Glide = Point & { shadeX: number; shadeY: number };

/** All that the renderer keeps of one entity while it is on the map. */
export interface Figure {
  readonly id: number;
  readonly sprite: Sprite | Graphics;
  /** Holds the sprite and all that goes with it; the ring of an Altar lies on the floor instead. */
  readonly root: Container;
  readonly parts: Partial<Record<Part, Sprite>>;
  /** The shape of a unit of which nothing else is drawn, in place of its picture. */
  glass?: Sprite;
  /** The dark shape of the whole that lies where a building is going up. */
  site?: Sprite;
  /** The sign of the rune being warded at an Altar. */
  sign?: Sprite;
  /** What is being made of it, with the texture drawn meanwhile. */
  making?: {
    growth: Growth;
    context: CanvasRenderingContext2D;
    image: ImageData;
    texture: Texture;
  };
  /** Stops the loop it sounds while it is under construction or in a force field. */
  hush?: () => void;
  /** The side whose colour the picture over it wears. */
  wearer?: number;
  /** It was under construction when last seen. */
  rising: boolean;
  /** The middle of its picture, kept for its explosion. */
  centre?: Point;
  /** Where its picture hangs from the point it is over, in cells (flight.ts). */
  hang?: Offset;
  /** Where it was drawn on the previous tick and this one: between ticks it glides. */
  glide?: { from: Glide; to: Glide };
  /** The tick a Man o' War last struck: its frames follow it. */
  stungAt?: number;
  /** Where fire starts on its picture, chosen when it first burns. */
  streaks?: number[][][];
  /** Where the barrel of a Sun Cannon or a Crossbow was last, to hear its turns. */
  barrel?: number;
  /** What flashes in its hands, and since when. */
  flash?: { cargo: string; start: number };
}

/** An entity as it stood on the previous tick; it may be gone by now, shot at once. */
export interface Stood {
  readonly at: Point;
  readonly height: number;
  readonly entity: EntityView;
}

/** The units on the screen, by the id of their entity. */
export class Figures {
  readonly all = new Map<number, Figure>();
  /** As they were on the previous tick. */
  readonly previous = new Map<number, Stood>();
  /** The flyers over each target, in the order they took it. */
  private readonly attackers = new Map<number, number[]>();

  constructor(private readonly stage: Stage) {}

  get(id: number): Figure | undefined {
    return this.all.get(id);
  }

  add(entity: EntityView, sprite: Sprite | Graphics): Figure {
    const floor = isAltar(entity) ? this.stage.floorRoot() : null;
    const root = this.stage.entities.addChild(new Container({ sortableChildren: true }));
    (floor ?? root).addChild(sprite);
    const figure: Figure = { id: entity.id, sprite, root, parts: {}, rising: false };
    this.all.set(entity.id, figure);
    return figure;
  }

  remove(figure: Figure): void {
    this.all.delete(figure.id);

    for (const sprite of [
      figure.sprite,
      figure.glass,
      figure.site,
      figure.sign,
      ...Object.values(figure.parts),
      figure.root,
    ]) {
      sprite?.destroy();
    }
  }

  /**
   * Show, hide or move a picture that goes with an entity's own on the same hot spot: one laid
   * over it or its shadow under it.
   */
  attach(figure: Figure, part: Part, slot: Slot | null, owner = 0): void {
    const frame = slot ? this.stage.frameOf(slot, owner) : undefined;
    const known = figure.parts[part];

    if (!slot || !frame) {
      if (known) {
        known.visible = false;
      }

      return;
    }

    const { sprite: under } = figure;
    const sprite = known ?? this.addPart(figure, part);
    const shadow = part === 'shadow' || part === 'cargoShadow';
    show(sprite, frame);
    sprite.visible = true;
    sprite.position.copyFrom(under.position);
    // A Dust Devil forms 1.4 cells west of its Devil Maker (FUN_0046ed00).
    sprite.x += part === 'over' && slot[0] === 'windflyer' ? DEVIL_FORMS_WEST * TW : 0;
    sprite.alpha = under.alpha * (shadow ? SHADOW_ALPHA : 1);
    // A shadow keeps only its shape: the extraction leaves it in a flat palette colour.
    sprite.tint = shadow ? TINT.shadow : TINT.none;
  }

  addPart(figure: Figure, part: Part): Sprite {
    const sprite = figure.root.addChild(new Sprite());
    figure.parts[part] = sprite;
    return sprite;
  }

  /** Order a unit with all that goes with it among the others, by where it is drawn now. */
  sortDepth(figure: Figure, entity: EntityView | undefined): void {
    const { root, sprite, parts } = figure;
    // Keep air below the existing effects plane; group attachments cannot interleave with
    // another entity. Equal depths retain deterministic entity insertion order.
    root.zIndex = entity && inAir(entity) ? AIR_Z - 1 + sprite.y / (H * TH + 1) : sprite.y;
    sprite.zIndex = 0;

    for (const part of Object.keys(parts) as Part[]) {
      parts[part]!.zIndex = part === 'cargo' && castBy(entity) ? CAST_Z : PART_Z[part];
    }
  }

  /** Remember how everything stands, for the next tick. */
  remember(): void {
    this.previous.clear();

    for (const entity of this.stage.world.entities.values()) {
      this.previous.set(entity.id, {
        at: this.bodyOf(entity),
        height: this.get(entity.id)?.sprite.height ?? 0,
        entity,
      });
    }
  }

  /** The middle of a unit's picture: of its body, when it is in the air. */
  bodyOf(e: EntityView): Point {
    const { world } = this.stage;
    const at = middle(e, world);
    const foot = e.kind === 'transport' ? footOf(world.def(e.type), e) : e;
    return {
      x: at.x - ((e.x - foot.x) * TW) / 2,
      y: at.y - ((e.y - foot.y) * TH) / 2 - bodyUp(-(this.get(e.id)?.hang?.[1] ?? 0)) * TH,
    };
  }

  /** Enemy buildings that wear no colour of their side are tinted: ours, the original leaves them as
   * they are. */
  tintOf(entity: EntityView): number {
    const { world, viewer } = this.stage;
    const enemy = 'owner' in entity && world.hostile(viewer(), entity.owner);
    return enemy && !wears(kindOf(entity)) ? TINT.enemy : TINT.none;
  }

  /** From the middle of a unit's cell to its hot spot, in pixels: the spot lies where its type sets
   * it from the far corner of the cell, or in the corner itself. */
  standing(e: EntityView): Point {
    const [inX, inY] = this.stage.hotFeet.get(kindOf(e)) ?? [0, 0];
    return { x: (CELL_CENTER - inX) * TW, y: (CELL_CENTER - inY) * TH };
  }

  /** Only the shape of it is drawn while the buildings are hidden: Temples, Altars with their
   * horns, geysers and what flies among them; what walks and the crystals stay (seen in the game
   * under F2). */
  canHide(e: EntityView): boolean {
    return e.kind === 'building' || e.kind === 'geyser' || airborne(e, this.stage.world);
  }

  /** Where the picture of a unit hangs this tick from the point it is over, in cells. */
  hangOf(e: EntityView, figure: Figure): Offset {
    const { world } = this.stage;

    if (e.kind === 'transport') {
      return inAir(e) ? [0, -altitude(e, world.def(e.type).speed)] : NONE;
    }

    if (e.kind !== 'flyer') {
      return NONE;
    }

    const target = e.target === null ? undefined : world.entities.get(e.target);
    const here = middle(e, world);
    const there = target ? middle(target, world) : flyerSpot(e.hx, e.hy);
    const left = Math.hypot((there.x - here.x) / TW, (there.y - here.y) / TH);
    return hang(e, figure.hang, left, world.def(e.type).speed, this.apart(e));
  }

  /** How far a flyer keeps from the middle of its target or its base, for the others there. */
  apart(e: DeepReadonly<Flyer>): Offset {
    const over = e.target ?? e.home;
    const place = e.target === null ? 0 : (this.attackers.get(e.target)?.indexOf(e.id) ?? 0);
    return spread(over === null ? undefined : this.stage.world.entities.get(over), place);
  }

  rankAttackers(): void {
    const { entities } = this.stage.world;

    for (const [target, ids] of this.attackers) {
      const left = ids.filter((id) => {
        const flyer = entities.get(id);
        return flyer?.kind === 'flyer' && flyer.target === target;
      });

      if (left.length > 0) {
        this.attackers.set(target, left);
      } else {
        this.attackers.delete(target);
      }
    }

    for (const e of entities.values()) {
      if (e.kind !== 'flyer' || e.target === null) {
        continue;
      }

      const over = this.attackers.get(e.target);

      if (!over) {
        this.attackers.set(e.target, [e.id]);
      } else if (!over.includes(e.id)) {
        over.push(e.id);
      }
    }
  }
}
