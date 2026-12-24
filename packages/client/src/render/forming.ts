import {
  SUN_CANNON_FIRE,
  TPS,
  UPGRADE_SECONDS,
  workTicks,
  type DeepReadonly,
  type Entity,
} from '@netstorm/sim';
import { Sprite, Texture } from 'pixi.js';
import { oneOf, RATCHETS } from '../audio/noises.js';
import { unitSound } from '../audio/sound.js';
import { CROSSBOW_SLOTS } from './gun-frames.js';
import { floating } from './animations.js';
import { signOn } from './altar-frames.js';
import { pixelsOf } from './burning.js';
import { isUpgrading, isRising, type BuildingView, type EntityView } from './entity-view.js';
import type { Figure } from './figures.js';
import { FAST, Growth, ON_PLATE, type GrowthStyle } from './growth.js';
import { framed, show, type Stage } from './stage.js';

const SITE_ALPHA = 0.4; // the dark shape of a unit to be: the ground under it is 0.6 as bright
const SITE_TINT = 0x000000;
const SITE_Z = -1; // under the ring of an Altar
const SIGN_Z = 0.25; // over the ring and under the horns

/** Units that are being made, and the runes being warded: their pixels grow over the dark shape of
 * the whole, and they are heard meanwhile and when they are done. */
export class Forming {
  constructor(private readonly stage: Stage) {}

  /** A building sounds when it is finished: with the sound of its .type file, or the original's
   * "buildDone" (ours). Units do not sound for what they do by themselves: only when ordered. */
  listen(entity: EntityView, figure: Figure): void {
    const { world, sounds } = this.stage;

    if (entity.kind === 'priest') {
      if (!floating(entity, world)) {
        this.stop(figure);
      } else {
        figure.hush ??= sounds.loop('priestforcefield', figure.centre);
      }
    }

    const done = figure.rising && !isRising(entity);
    figure.rising = isRising(entity);

    if (entity.kind === 'transport' && done) {
      this.stop(figure);
    }

    if (entity.kind !== 'building') {
      return;
    }

    if (entity.rising > 0 || isUpgrading(entity)) {
      const long = isUpgrading(entity) || workTicks(world.def(entity.type)) > TPS;

      if (long && entity.builder === null) {
        // "jimBuild.wav" loops over any work longer than a second (FUN_0044e960).
        figure.hush ??= sounds.loop('jimbuild', figure.centre);
      }
    } else if (done) {
      this.stop(figure);
      sounds.play(unitSound(sounds.index, entity.type, 'built') ?? 'builddone', figure.centre);
    } else if (figure.hush) {
      this.stop(figure); // an Upgrade is over
    }
  }

  /** Hear a barrel turn: a Sun Cannon's creaks at every frame of it, a Crossbow ratchets to each
   * bearing (FUN_0047e6e0, FUN_0047cc00), with one of nine sounds. */
  creak(type: string, slot: number, figure: Figure): void {
    const crossbow = type === 'windarcher';

    if (!crossbow && (type !== 'suncannon' || slot >= SUN_CANNON_FIRE)) {
      return;
    }

    const at = crossbow ? Math.floor(slot / CROSSBOW_SLOTS) : slot;
    const before = figure.barrel ?? at;
    figure.barrel = at;

    if (before !== at) {
      const sound = crossbow ? 'sundiscthrowerratchet0' : 'suncannonraiselower';
      this.stage.sounds.play(oneOf(sound, RATCHETS), figure.centre);
    }
  }

  /** A frame of a unit that may be going up. */
  drawUnit(entity: EntityView, figure: Figure, dt: number): void {
    const { sprite } = figure;

    if ('rising' in entity && isRising(entity) && sprite instanceof Sprite) {
      this.drawRising(entity, figure, sprite, dt);
    } else {
      dropSite(figure);
    }
  }

  private drawRising(
    entity: DeepReadonly<Extract<Entity, { rising: number }>>,
    figure: Figure,
    sprite: Sprite,
    dt: number,
  ): void {
    const whole = workTicks(this.stage.world.def(entity.type));
    const waits = entity.kind === 'building' && entity.builder !== null;
    this.drawSite(figure, sprite);

    // Until the Priest is there, or the Storm Power Stream, the site is the shape alone.
    if (!waits && entity.rising <= whole) {
      const style = whole > TPS ? undefined : FAST;
      this.grow(figure, sprite, dt, 1 - entity.rising / whole, style);
    } else {
      sprite.alpha = 0;
    }
  }

  /** The picture of the next Level of a Workshop, over the old one. */
  drawUpgrade(building: BuildingView, figure: Figure, next: Sprite, dt: number): void {
    this.grow(figure, next, dt, 1 - building.upgrading / (UPGRADE_SECONDS * TPS), ON_PLATE);
  }

  /** The sign of the rune being warded, over the ring and under the horns. */
  drawSign(altar: BuildingView, figure: Figure, dt: number): void {
    const sign = signOn(altar, this.stage.world);
    const frame = sign ? framed(this.stage.textures.get(`slot:${sign.slot.join(':')}`)) : undefined;

    if (!sign || !frame) {
      if (figure.sign) {
        figure.sign.destroy();
        figure.sign = undefined;
        this.stop(figure);
      }

      return;
    }

    const { sprite: ring } = figure;
    figure.sign ??= this.stage.floorRoot().addChild(new Sprite());
    show(figure.sign, frame);
    figure.sign.position.set(ring.x + sign.at[0], ring.y + sign.at[1]);
    figure.sign.zIndex = ring.zIndex + SIGN_Z;
    this.grow(figure, figure.sign, dt, sign.share, ON_PLATE);
  }

  /** What was being made is ready, or is no more. Its texture is only taken off the graphics card and
   * left to the garbage collector: Pixi binds every texture of a batch until the batch is laid out
   * anew, whether anything still wears it or not, and a destroyed one there stops the drawing and
   * the battle with it. */
  stop(figure: Figure): void {
    figure.making?.texture.source.unload();
    figure.making = undefined;
    figure.hush?.();
    figure.hush = undefined;
  }

  /** Something being made shows the pixels of it the work has brought so far (growth.ts). */
  private grow(
    figure: Figure,
    sprite: Sprite,
    dt: number,
    share: number,
    style?: GrowthStyle,
  ): void {
    figure.making ??= this.begin(sprite, style);

    if (!figure.making) {
      return;
    }

    const { growth, image, context, texture } = figure.making;
    growth.step(dt, share);
    image.data.set(growth.out);
    context.putImageData(image, 0, 0);
    texture.source.update();
    sprite.texture = texture;
    sprite.alpha = 1;
  }

  private begin(sprite: Sprite, style?: GrowthStyle): Figure['making'] {
    const picture = typeof document === 'undefined' ? null : pixelsOf(sprite.texture);
    const canvas = picture && document.createElement('canvas');
    const context = canvas?.getContext('2d');
    const whole = framed(sprite.texture);

    if (!picture || !canvas || !context || !whole) {
      return undefined;
    }

    const { width, height, rgba } = picture;
    canvas.width = width;
    canvas.height = height;
    const texture = Texture.from(canvas, true); // not kept in Pixi's cache: nobody would remove it
    texture.source.scaleMode = 'nearest';
    this.stage.standIn(texture, whole);
    return {
      growth: new Growth(rgba, width, height, Math.random, style),
      context,
      image: context.createImageData(width, height),
      texture,
    };
  }

  /** The dark shape of the whole that lies where a building is going up, until its pixels cover it:
   * on the ground, so that a Temple beside it is not darkened (seen in the game). */
  private drawSite(figure: Figure, whole: Sprite): void {
    if (!figure.site) {
      figure.site = this.stage.floorRoot().addChild(new Sprite(whole.texture)); // before it grows
      figure.site.tint = SITE_TINT;
      figure.site.alpha = SITE_ALPHA;
      figure.site.zIndex = SITE_Z;
    }

    figure.site.anchor.copyFrom(whole.anchor);
    figure.site.position.copyFrom(whole.position);
  }
}

function dropSite(figure: Figure): void {
  figure.site?.destroy();
  figure.site = undefined;
}
