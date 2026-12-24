import { MAX_UPGRADES, type WorldView } from '@netstorm/sim';
import { Container, Graphics, Sprite } from 'pixi.js';
import { noisesOf } from '../audio/noises.js';
import { clockSlots, flyerSlot } from './clock-frames.js';
import { discOnArm, iceCannonSlot, type Gun } from './gun-frames.js';
import { overlayOf, shadowOf, slotOf, type Scene } from './animations.js';
import type { Struggle } from './altar-frames.js';
import { anchorsOf, burn, streaksOf } from './burning.js';
import type { Carriers } from './carriers.js';
import type { EffectsLayer } from './effects-layer.js';
import {
  airborne,
  footprintOf,
  isAltar,
  isInvisible,
  isRising,
  isUpgrading,
  kindOf,
  ownerOf,
  wearerOf,
  unitSpot,
  type EntityView,
} from './entity-view.js';
import { MARKS_Z, type Figure, type Figures } from './figures.js';
import { shade } from './flight.js';
import type { Forming } from './forming.js';
import { glassOf } from './glass.js';
import { MUZZLES } from './muzzles.js';
import type { PlacedMarks } from './placed-marks.js';
import { hiddenFrom, VisualStates } from './presentation.js';
import { project, TH, TW } from './projection.js';
import { drawMarks } from './selection-marks.js';
import { Sparkles } from './sparkles.js';
import { framed, show, type Stage } from './stage.js';
import type { Slot } from './slots.js';
import { textureKey } from './texture-selection.js';
import { barsOf } from './unit-bars.js';

const SPRITE_ANCHOR_X = 0.5;
const UNIT_ANCHOR_Y = 0.85; // a unit's feet sit a little above the bottom of its frame
const MARKER_RADIUS = 4;
const MARKER_COLOR = { building: 0xffd166, unit: 0x66ccff } as const;
const NOWHERE = { x: 0, y: 0 } as const;
const FLAGS = 8; // frames of playerbanner.type, a colour for each player
/** The disc's frame: the default of sundisc.type. */
const DISC_SLOT: Slot = ['sundisc', 1];
/** Tenths of a second between the two lots of sparkles over a Workshop that takes a Knowledge. */
const TWINKLE_GAP = 3.5;
/** Ticks between the sparkles of a Workshop of the last Level: event 5 of FUN_004615b0, 0.5 s. */
const SHIMMER_EVERY = 5;

/** The pictures of all that is on the map. A tick chooses the frames and places of each unit
 * (`sync`); between ticks a frame of the screen moves it on (`advance`). */
export class Units {
  /** What the animations remember of each unit between ticks. */
  readonly scene: Scene & { world: WorldView };
  private readonly marks = new Graphics();
  private marked = ''; // what the marks show, to draw them anew only when it changes
  private readonly sparkles: Sparkles;

  constructor(
    private readonly stage: Stage,
    private readonly figures: Figures,
    private readonly effects: EffectsLayer,
    private readonly placed: PlacedMarks,
    private readonly forming: Forming,
    private readonly carriers: Carriers,
  ) {
    this.sparkles = new Sparkles(stage.polish.addChild(new Container()), stage.textures);
    this.scene = {
      world: stage.world,
      headings: new Map<number, number>(),
      aims: new Map<number, number>(),
      states: new VisualStates(),
      guns: new Map<number, Gun>(),
      launches: new Map<number, number>(),
      struggles: new Map<number, Struggle>(),
    };
  }

  /** A tick has gone by. */
  sync(): void {
    const { world } = this.stage;
    this.figures.rankAttackers();

    for (const entity of world.entities.values()) {
      this.syncUnit(entity);
    }

    for (const figure of this.figures.all.values()) {
      if (!world.entities.has(figure.id)) {
        this.forget(figure);
      }
    }
  }

  private forget(figure: Figure): void {
    const { id } = figure;
    const { headings, aims, guns, launches, struggles, states } = this.scene;
    this.forming.stop(figure);
    this.figures.remove(figure);
    this.carriers.casters.delete(id);

    for (const memory of [headings, aims, guns, launches, struggles, states]) {
      memory.delete(id);
    }
  }

  private syncUnit(entity: EntityView): void {
    const { world, viewer } = this.stage;
    const { scene } = this;
    const known = this.figures.get(entity.id);

    if (!known && entity.kind === 'building' && !this.stage.fresh) {
      this.placed.building(entity);
    }

    const slot = slotOf(entity, world.tick, scene);
    const figure = this.showPicture(entity, known, slot);
    const { sprite } = figure;

    if (entity.kind === 'building' && slot) {
      this.forming.creak(entity.type, slot[1], figure);
    }

    // What is carried is drawn with its carrier, a Priest chained on an altar in its frames.
    const chained = entity.kind === 'priest' && entity.state === 'chained';

    if (chained || ('carriedBy' in entity && entity.carriedBy !== null)) {
      sprite.visible = false;
      figure.glide = undefined;
      this.forming.stop(figure); // his force field is gone, and its hum
      this.figures.attach(figure, 'shadow', null);
      this.figures.attach(figure, 'over', null);
      return;
    }

    const hidden = hiddenFrom(entity, viewer());
    sprite.visible = !(hidden && isAltar(entity)); // its ring is not in the group hidden below
    figure.root.visible = !hidden;
    figure.hang = this.figures.hangOf(entity, figure);
    figure.centre = this.figures.bodyOf(entity);

    for (const noise of noisesOf(entity, world.tick, world, scene.guns, scene.struggles)) {
      this.stage.sounds.play(noise, figure.centre);
    }

    this.forming.listen(entity, figure);
    // A slot is drawn about the hot spot of its frame.
    const bySpot = sprite instanceof Sprite && framed(sprite.texture) !== undefined;
    this.placeUnit(entity, figure, bySpot);
    sprite.tint = this.figures.tintOf(entity);
    // Damage does not show in how solid a unit is: the original draws the hurt and the whole alike
    // (FUN_004c2f30), and what is below half of its hit points burns.
    sprite.alpha = this.isGlass(entity) ? 0 : 1;
    this.attachParts(entity, figure, slot, bySpot);
    this.figures.sortDepth(figure, entity);
  }

  /** The sprite of a unit in the picture of this tick; a plain marker where there is no picture. */
  private showPicture(entity: EntityView, known: Figure | undefined, slot: Slot | null): Figure {
    const texture =
      (slot ? this.stage.textureOf(slot, ownerOf(entity)) : undefined)
      ?? this.stage.textures.get(textureKey(entity));
    const figure =
      known ?? this.figures.add(entity, texture ? new Sprite(texture) : marker(entity));
    const { sprite } = figure;

    if (!(sprite instanceof Sprite)) {
      return figure;
    }

    if (texture && sprite.texture !== texture) {
      sprite.texture = texture;
    }

    // A slot hangs on its hot spot: the far corner of a footprint, the middle of the cell of a unit.
    // Other pictures stand on the bottom edge of their place.
    const frame = framed(sprite.texture);

    if (frame) {
      sprite.anchor.set(frame.spot.x, frame.spot.y);
    } else {
      sprite.anchor.set(SPRITE_ANCHOR_X, footprintOf(entity) ? 1 : UNIT_ANCHOR_Y);
    }

    return figure;
  }

  private placeUnit(entity: EntityView, figure: Figure, bySpot: boolean): void {
    const { world, hotFeet } = this.stage;
    const { sprite } = figure;
    // Large things stand on the bottom edge of their footprint.
    const foot = footprintOf(entity);
    // A slot hangs on the hot spot its type sets in the far cell of the footprint.
    const [inX, inY] = bySpot && foot ? (hotFeet.get(kindOf(entity)) ?? [0, 0]) : [0, 0];
    const { sx, sy } = foot
      ? project(foot.x + (bySpot ? foot.w - inX : foot.w / 2), foot.y + foot.h - inY)
      : unitSpot(entity, world);
    const [hangX, hangY] = figure.hang!;
    const stands =
      foot || !bySpot || entity.kind === 'flyer' ? NOWHERE : this.figures.standing(entity);
    sprite.position.set(sx + stands.x + hangX * TW, sy + stands.y + hangY * TH);

    if (!foot) {
      const [shadeX, shadeY] = airborne(entity, world) ? shade(entity, -hangY) : [0, 0];
      const to = { x: sprite.x, y: sprite.y, shadeX: shadeX * TW, shadeY: shadeY * TH };
      figure.glide = { from: figure.glide?.to ?? to, to };
    }
  }

  private attachParts(
    entity: EntityView,
    figure: Figure,
    slot: Slot | null,
    bySpot: boolean,
  ): void {
    const { world, viewer, look } = this.stage;
    const { scene, figures } = this;
    const { sprite, parts } = figure;
    const over = bySpot ? overlayOf(entity, world.tick, world, scene.guns, scene.struggles) : null;
    figure.wearer = wearerOf(entity, world);
    figures.attach(figure, 'over', over, figure.wearer);

    if (
      entity.kind === 'building'
      && entity.upgrades === MAX_UPGRADES
      && world.tick % SHIMMER_EVERY === 0
      && !hiddenFrom(entity, viewer())
    ) {
      this.sparkles.shimmer(sprite.position, this.stage.boxOf(sprite));
    }

    this.carriers.sync(entity, figure);
    this.attachDisc(entity, figure);
    figures.attach(figure, 'flag', this.flagOf(entity));

    if (parts.flag) {
      parts.flag.alpha = 1; // over a hidden building too
    }

    // What is not made yet throws no shadow, nor does anything while the buildings are hidden.
    const shadow = bySpot && !isRising(entity) && !look.seeThrough ? shadowOf(slot) : null;
    figures.attach(figure, 'shadow', shadow);
  }

  /** The player's flag over each unit that can stand on an islet of its own, in the colour of its
   * number, while the flags are up; none on an islet, whose unit needs no telling (FUN_004c2f30,
   * 0x4c31f4). */
  private flagOf(entity: EntityView): Slot | null {
    return this.stage.look.banners
      && entity.kind === 'building'
      && entity.owner > 0
      && !entity.islet
      && entity.invisible === 0
      && this.stage.world.def(entity.type).createsIsland
      ? ['playerbanner', (entity.owner - 1) % FLAGS]
      : null;
  }

  /** The Disc Thrower's disc, drawn where it sits on the arm until it is thrown (FUN_004827d0). */
  private attachDisc(entity: EntityView, figure: Figure): void {
    const slot =
      entity.kind === 'building' ? discOnArm(entity, this.scene.guns, this.stage.world.tick) : null;
    const point = slot === null ? undefined : MUZZLES.sunarcher?.[slot];
    this.figures.attach(figure, 'disc', point ? DISC_SLOT : null);

    if (point) {
      figure.parts.disc?.position.set(figure.sprite.x + point[0], figure.sprite.y + point[1]);
    }
  }

  /** A frame of the screen, `dt` tenths of a second after the last. */
  advance(dt: number): void {
    const { world, viewer } = this.stage;
    this.glide();

    for (const entity of world.entities.values()) {
      const figure = this.figures.get(entity.id);

      if (figure?.sprite.visible && !hiddenFrom(entity, viewer())) {
        this.advanceUnit(entity, figure, dt);
      }
    }

    this.markSelected();
  }

  advanceSparkles(dt: number): void {
    this.sparkles.advance(this.carriers.casters, dt);
  }

  /** Move what moves to where it is between two ticks. */
  private glide(): void {
    const { world, now } = this.stage;
    const share = Math.min(1, now - world.tick);

    for (const figure of this.figures.all.values()) {
      const { sprite, glide, parts } = figure;

      if (!glide || !sprite.visible) {
        continue;
      }

      const { from, to } = glide;
      sprite.position.set(from.x + (to.x - from.x) * share, from.y + (to.y - from.y) * share);
      parts.over?.position.copyFrom(sprite.position);
      parts.shadow?.position.set(
        sprite.x + from.shadeX + (to.shadeX - from.shadeX) * share,
        sprite.y + from.shadeY + (to.shadeY - from.shadeY) * share,
      );
      const entity = world.entities.get(figure.id);

      if (entity) {
        this.carriers.place(entity, figure);
      }

      this.figures.sortDepth(figure, entity);
    }
  }

  private advanceUnit(entity: EntityView, figure: Figure, dt: number): void {
    const { sprite } = figure;
    sprite.tint = this.figures.tintOf(entity);

    if (!(sprite instanceof Sprite)) {
      return;
    }

    this.throwSparks(entity, figure, sprite, dt);

    if (entity.kind === 'building' && entity.type === 'raincannon' && entity.rising === 0) {
      const slot = iceCannonSlot(entity, this.stage.now);
      const frame = framed(this.stage.textures.get(`slot:raincannon:${slot}`));

      if (frame) {
        show(sprite, frame);
      }
    }

    this.forming.drawUnit(entity, figure, dt);
    const { over } = figure.parts;

    if (entity.kind === 'building') {
      if (isUpgrading(entity) && over?.visible && !this.isGlass(entity)) {
        this.forming.drawUpgrade(entity, figure, over, dt);
      }

      if (isAltar(entity)) {
        this.forming.drawSign(entity, figure, dt);
      }
    }

    this.runByClock(entity, figure, sprite);
    this.drawGlass(entity, figure, sprite);
  }

  /** The frames that run by the clock and not by the tick: the plumes of geysers, what whirls over a
   * Temple and the flyers, a Whirligig's faster than the steps. */
  private runByClock(entity: EntityView, figure: Figure, sprite: Sprite): void {
    const { world, now } = this.stage;
    const { over, shadow } = figure.parts;
    const run = clockSlots(entity, now, world);

    if (run?.body) {
      this.stage.dress(sprite, run.body);
    }

    if (run?.over && over) {
      this.stage.dress(over, run.over, figure.wearer);
    }

    if (entity.kind === 'flyer') {
      const slot: Slot = [entity.type, flyerSlot(entity.type, entity.id, now, figure.stungAt)];
      this.stage.dress(sprite, slot, entity.owner);
      const under = shadowOf(slot);

      if (shadow && under) {
        this.stage.dress(shadow, under);
      }
    }
  }

  /** Sparks of a unit on fire, from the streaks laid on its picture the first time it burns. */
  private throwSparks(entity: EntityView, figure: Figure, sprite: Sprite, dt: number): void {
    const streaks =
      'type' in entity
      && 'hp' in entity
      && this.stage.burning.has(entity.type)
      && !isRising(entity)
      && !(entity.kind === 'building' && entity.regrow > 0)
        ? streaksOf(entity.hp, entity.hpMax)
        : 0;

    if (streaks === 0) {
      return;
    }

    if (!figure.streaks) {
      figure.streaks = anchorsOf(sprite.texture);

      // A Bulf catching fire cries out (Damageable.cpp).
      if (entity.kind === 'transport' && entity.type === 'bulf') {
        this.stage.sounds.play('bulfhurt', { x: sprite.x, y: sprite.y });
      }
    }

    burn(
      this.effects.sparks,
      figure.streaks.slice(0, streaks).flat(),
      sprite.x - sprite.anchor.x * sprite.width,
      sprite.y - sprite.anchor.y * sprite.height,
      dt,
    );
  }

  /** Whether only the shape of a unit is drawn: it is invisible, or the buildings are hidden. */
  private isGlass(entity: EntityView): boolean {
    const { look } = this.stage;
    return (
      isInvisible(entity) || (look.seeThrough && !isRising(entity) && this.figures.canHide(entity))
    );
  }

  private drawGlass(entity: EntityView, figure: Figure, whole: Sprite): void {
    const texture = this.isGlass(entity) ? glassOf(whole.texture) : null;

    if (!texture) {
      figure.glass?.destroy();
      figure.glass = undefined;
      return;
    }

    if (!figure.glass) {
      // The ring of an Altar lies on the ground, under those who stand on it.
      figure.glass = (whole.parent ?? figure.root).addChild(new Sprite(texture));
      figure.glass.blendMode = 'multiply';
    }

    figure.glass.texture = texture;
    figure.glass.anchor.copyFrom(whole.anchor);
    figure.glass.position.copyFrom(whole.position);
    figure.glass.zIndex = whole.zIndex;
  }

  /** Lay the marks of the selected unit on it, wherever it has got to. */
  private markSelected(): void {
    const { world, viewer } = this.stage;
    const { marks } = this;
    const id = this.stage.selected();
    const entity = id === null ? undefined : world.entities.get(id);
    const figure = entity && this.figures.get(entity.id);

    if (!entity || !figure?.sprite.visible || hiddenFrom(entity, viewer())) {
      marks.removeFromParent();
      return;
    }

    if (marks.parent !== figure.root) {
      figure.root.addChild(marks);
      marks.zIndex = MARKS_Z;
    }

    marks.position.copyFrom(figure.sprite.position);
    const enemy = 'owner' in entity && world.hostile(viewer(), entity.owner);
    const bars = barsOf(world, entity, this.stage.now);
    const box = this.stage.boxOf(figure.sprite);
    const look = JSON.stringify([box, enemy, bars]);

    if (look !== this.marked) {
      this.marked = look;
      drawMarks(marks, box, enemy, bars);
    }
  }

  /** Sparkles over a Workshop: once as its Upgrade ends, twice as it takes a Knowledge (seen in the
   * game). */
  twinkle(id: number, times: number): void {
    const workshop = this.stage.world.entities.get(id);
    const figure = this.figures.get(id);

    if (workshop && figure && !hiddenFrom(workshop, this.stage.viewer())) {
      for (let i = 0; i < times; i++) {
        this.sparkles.over(
          figure.sprite.position,
          this.stage.boxOf(figure.sprite),
          i * TWINKLE_GAP,
        );
      }
    }
  }

  /** A Man o' War strikes: its frames show it. */
  sting(id: number): void {
    const figure = this.figures.get(id);

    if (figure) {
      figure.stungAt = this.stage.world.tick;
    }
  }
}

/** What stands for a unit that has no picture. */
function marker(entity: EntityView): Graphics {
  const colour = entity.kind === 'building' ? MARKER_COLOR.building : MARKER_COLOR.unit;
  return new Graphics().circle(0, 0, MARKER_RADIUS).fill(colour);
}
