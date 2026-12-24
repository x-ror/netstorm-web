import { blastDamage, inBlast, inMeltdown, MELTDOWN_REACH } from '@netstorm/sim';
import { Sprite } from 'pixi.js';
import { SACRIFICE } from './altar-frames.js';
import { CAUGHT_BURST, DEATH_BURST, MELTDOWN_BURSTS } from './effects.js';
import type { EffectsLayer } from './effects-layer.js';
import { ownerOf, type BuildingView } from './entity-view.js';
import type { Figure, Figures } from './figures.js';
import type { Nimbians } from './nimbians.js';
import { project, TH, TW, type Point } from './projection.js';
import { dissolve } from './shrapnel.js';
import { AIR_Z, type Stage } from './stage.js';

/** The end of a unit: what is seen and heard of it as it goes. Told of each before the next sync
 * takes the unit off the screen. */
export class Losses {
  constructor(
    private readonly stage: Stage,
    private readonly figures: Figures,
    private readonly effects: EffectsLayer,
    private readonly nimbians: Nimbians,
  ) {}

  /** Play the explosion of a unit where it stands. */
  explode(id: number): void {
    const figure = this.figures.get(id);

    if (figure?.centre) {
      this.blast(figure, figure.centre);
      this.catchFire(id);
      this.breakUp(figure, false);
      this.abandon(id);
    }
  }

  /** A salvaged unit crumbles away (Collapse). */
  collapse(id: number): void {
    const figure = this.figures.get(id);

    if (figure) {
      this.breakUp(figure, true);
      this.abandon(id);
    }
  }

  /** A Generator melts down: it is gone in three large explosions about it, and each enemy unit in
   * reach flares up (FUN_0041f070). */
  meltdown(id: number): void {
    const unit = this.figures.previous.get(id)?.entity;
    const at = this.figures.get(id)?.centre;

    if (unit?.kind !== 'building' || !at) {
      return;
    }

    for (const [dx, dy] of MELTDOWN_BURSTS) {
      this.effects.burst(
        DEATH_BURST,
        { x: at.x + dx * MELTDOWN_REACH * TW, y: at.y + dy * MELTDOWN_REACH * TH },
        AIR_Z,
      );
    }

    for (const { entity } of this.figures.previous.values()) {
      if ('hp' in entity && inMeltdown(this.stage.world, unit, entity)) {
        this.effects.burst(CAUGHT_BURST, this.figures.bodyOf(entity), AIR_Z);
      }
    }

    this.stage.sounds.play('whirligigfire', at);
    this.abandon(id);
  }

  /** The end of a Sacrifice: the Altar blows up. The frames of the Sacrifice have come round to the
   * first, so what flies apart is the horns with the captive between them, and the ring is just gone
   * (dais.cpp, FUN_00455fd0). An Altar that is Upgraded instead stays. */
  sacrificed(id: number): void {
    const figure = this.figures.get(id);

    if (!figure?.centre || this.stage.world.entities.has(id)) {
      return;
    }

    this.blast(figure, figure.centre);
    const owner = ownerOf(this.figures.previous.get(id)?.entity);
    const horns = this.stage.frameOf(['altar', SACRIFICE.first], owner);

    if (horns) {
      this.effects.shatter(horns, figure.sprite, false);
    }
  }

  /** A unit goes in the acid between two posts: its pixels are drawn to them. No one gets out. */
  dissolved(id: number, from: number, to: number): void {
    const target = this.figures.get(id)?.sprite;
    const [first, last] = [from, to].map((post) => this.figures.previous.get(post)?.entity);

    if (!(target instanceof Sprite) || first?.kind !== 'building' || last?.kind !== 'building') {
      return;
    }

    dissolve(
      this.effects.pieces,
      target.texture,
      target.x - target.anchor.x * target.width,
      target.y - target.anchor.y * target.height,
      { posts: [farCorner(first), farCorner(last)], level: first.y === last.y },
    );
  }

  /** The people of a unit that is destroyed or salvaged get out. */
  private abandon(id: number): void {
    const unit = this.figures.previous.get(id)?.entity;

    if (unit) {
      this.nimbians.leave(unit);
    }
  }

  /** What the explosion of a unit that goes off reaches ("a chain reaction") flares up too. */
  private catchFire(id: number): void {
    const { world } = this.stage;
    const unit = this.figures.previous.get(id)?.entity;

    if (unit?.kind !== 'building' || !blastDamage(world.def(unit.type), unit.hpMax)) {
      return;
    }

    for (const { entity } of this.figures.previous.values()) {
      if (entity.id !== id && 'hp' in entity && inBlast(world, unit, entity)) {
        this.effects.burst(CAUGHT_BURST, this.figures.bodyOf(entity), AIR_Z);
      }
    }
  }

  private blast(figure: Figure, at: Point): void {
    this.effects.burst(DEATH_BURST, at, figure.root.zIndex + 1);
    this.nimbians.scorch(at);
    this.stage.sounds.play('explosion', at);
  }

  private breakUp({ sprite }: Figure, falls: boolean): void {
    if (sprite instanceof Sprite) {
      this.effects.shatter({ texture: sprite.texture, spot: sprite.anchor }, sprite, falls);
    }
  }
}

function farCorner(b: BuildingView): Point {
  const { sx, sy } = project(b.x + b.fx, b.y + b.fy);
  return { x: sx, y: sy };
}
