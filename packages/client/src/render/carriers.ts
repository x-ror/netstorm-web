import type { Crystal, DeepReadonly, Priest } from '@netstorm/sim';
import { cargoSlot, shadowOf } from './animations.js';
import { MEDALLION } from './slots.js';
import { SPELL_BURSTS } from './effects.js';
import type { EffectsLayer } from './effects-layer.js';
import { castBy, CELL_CENTER, ownerOf, unitSpot, type EntityView } from './entity-view.js';
import type { Figure, Figures } from './figures.js';
import { SPELL_BOLT_LIFE } from './lightning.js';
import type { PlacedMarks } from './placed-marks.js';
import { hiddenFrom } from './presentation.js';
import { TH, type Point } from './projection.js';
import { AIR_Z, type Stage } from './stage.js';
import type { Slot } from './slots.js';

/** Pixels from a carrier's hot spot to the crystal's: the mean over a Golem and a Priest, measured
 * by laying our frames on the original's screen. */
const CARGO_AT = { x: 10, y: -8 } as const;
/** The same to a captive Priest's hot spot, from a Golem's: measured the same way, to the pixel. */
const CAPTIVE_AT = { x: 0, y: -9 } as const;
/** The same to the medallion of a Spell, as it flashes over the carrier and as it lies under his
 * feet while he casts it. */
const MEDALLION_AT = { x: 8, y: -11 } as const;
const MEDALLION_CAST_AT = { x: 8, y: 2 } as const;
/** From the middle of its cell to the hot spot of a Golem or a Priest, on whom these are measured:
 * `hotFootRatioX` 0.5 and `hotFootRatioY` 0.2 of their types. */
const GOLEM_FOOT_UP = 0.2;
const GOLEM_STANDS = { x: 0, y: (CELL_CENTER - GOLEM_FOOT_UP) * TH } as const;
const SKY_BOLT = 150; // pixels up from which a Thunder Strike falls

/** What the units hold in their hands: a crystal, a captive or a Spell, and the casting of it. */
export class Carriers {
  /** The units seen to cast a Spell, each by its hot spot. */
  readonly casters = new Map<number, Point>();

  constructor(
    private readonly stage: Stage,
    private readonly figures: Figures,
    private readonly effects: EffectsLayer,
    private readonly placed: PlacedMarks,
  ) {}

  /** A tick: show what this unit carries now, and whether it casts. */
  sync(entity: EntityView, figure: Figure): void {
    const cargo = this.cargoOf(entity, figure);
    this.figures.attach(figure, 'cargo', cargo, ownerOf(this.heldBy(entity)));
    this.figures.attach(figure, 'cargoShadow', shadowOf(cargo));
    this.place(entity, figure);
    this.noteCaster(entity, figure);
  }

  /** Lay what a unit carries where it is drawn now. */
  place(entity: EntityView, figure: Figure): void {
    const { cargo, cargoShadow, shadow } = figure.parts;

    if (!cargo && !cargoShadow) {
      return;
    }

    const held = this.heldBy(entity);
    const spot = this.spotOf(entity, held);
    const beside = this.besideGolem(entity);
    const at = { x: spot.x - beside.x, y: spot.y - beside.y };

    if (cargo && held && !castBy(entity)) {
      cargo.tint = this.figures.tintOf(held);
    }

    cargo?.position.set(figure.sprite.x + at.x, figure.sprite.y + at.y);
    // Its shadow lies where its carrier's does: far under a transport in the air.
    const under = shadow?.visible ? shadow : figure.sprite;
    cargoShadow?.position.set(under.x + at.x, under.y + at.y);
  }

  /** "When you left-click on the Golem, the object he is carrying will flash briefly" (tutorial 4). */
  flash(id: number): void {
    const shown = this.figures.get(id)?.flash;

    if (shown) {
      shown.start = this.stage.world.tick;
    }
  }

  /** The crystal or the captive in the hands of a unit. */
  private heldBy(carrier: EntityView): DeepReadonly<Crystal | Priest> | undefined {
    const held =
      'carrying' in carrier && carrier.carrying !== null
        ? this.stage.world.entities.get(carrier.carrying)
        : undefined;
    return held?.kind === 'crystal' || held?.kind === 'priest' ? held : undefined;
  }

  /** What flashes over its carrier, from the tick it is first seen in his hands; a Spell being cast
   * is there all the time. */
  private cargoOf(entity: EntityView, figure: Figure): Slot | null {
    const cast = castBy(entity);

    if (cast) {
      return [cast, MEDALLION];
    }

    const cargo = this.heldBy(entity)?.kind ?? ('casting' in entity ? entity.spell : null);

    if (!cargo) {
      figure.flash = undefined;
      return null;
    }

    if (figure.flash?.cargo !== cargo) {
      figure.flash = { cargo, start: this.stage.world.tick };
    }

    return cargoSlot(this.stage.world.tick - figure.flash.start, cargo);
  }

  private spotOf(carrier: EntityView, held: DeepReadonly<Crystal | Priest> | undefined): Point {
    if (castBy(carrier)) {
      return MEDALLION_CAST_AT;
    }

    switch (held?.kind) {
      case 'priest':
        return CAPTIVE_AT;
      case 'crystal':
        return CARGO_AT;
      default:
        return MEDALLION_AT;
    }
  }

  /** From the hot spot of a Golem in the cell of a carrier to that of the carrier itself: what is
   * measured on a Golem holds for its cell, wherever the pictures of another carrier hang. */
  private besideGolem(carrier: EntityView): Point {
    const at = this.figures.standing(carrier);
    return { x: at.x - GOLEM_STANDS.x, y: at.y - GOLEM_STANDS.y };
  }

  /** Note who casts a Spell. As he begins, its price rises from him for the one who has paid. */
  private noteCaster(entity: EntityView, figure: Figure): void {
    const { world, viewer, fresh } = this.stage;
    const spell = castBy(entity);

    if (!spell || !('owner' in entity) || hiddenFrom(entity, viewer())) {
      this.casters.delete(entity.id);
      return;
    }

    if (!this.casters.has(entity.id) && !fresh && entity.owner === viewer()) {
      this.placed.raiseCost(world.def(spell).cost, entity.x + 1 / 2, entity.y + 1);
    }

    const { x, y } = figure.sprite.position;
    const beside = this.besideGolem(entity);
    this.casters.set(entity.id, { x: x - beside.x, y: y - beside.y });
  }

  /** Show what a Spell does: its mark on every unit in its range, or a blast at the caster. */
  cast(caster: number, spell: string): void {
    const { world } = this.stage;
    const by = world.entities.get(caster) ?? this.figures.previous.get(caster)?.entity;
    const show = SPELL_BURSTS[spell];
    const range = world.defs.get(spell)?.range ?? 0;

    if (!by || !show) {
      return;
    }

    if (show.here) {
      this.effects.burst(show.here, this.figures.bodyOf(by), AIR_Z);
    }

    for (const e of world.entities.values()) {
      const flying =
        e.kind === 'flyer'
        || (e.kind === 'transport' && world.defs.get(e.type)?.group === 'balloon');
      const near = Math.hypot(e.x - by.x, e.y - by.y) <= range;

      if (!('hp' in e) || e.id === caster || !near) {
        continue;
      }

      if (show.each && (!show.air || flying)) {
        this.effects.burst(show.each, this.figures.bodyOf(e), AIR_Z);
      }

      if (show.bolt && !flying) {
        const at = this.figures.bodyOf(e);
        this.effects.beam(
          show.bolt === 'sky' ? { x: at.x, y: at.y - SKY_BOLT } : this.figures.bodyOf(by),
          at,
          'thundercrack',
          SPELL_BOLT_LIFE,
        );
      }
    }
  }

  /** Lightning strikes one who is given a Spell, straight down from the top of the screen
   * (carrier.cpp, FUN_0042b7a0). */
  strikeDown(id: number): void {
    const { world, viewer, strikes } = this.stage;
    const unit = world.entities.get(id);

    if (unit && !hiddenFrom(unit, viewer())) {
      const { sx, sy } = unitSpot(unit, world);
      const top = strikes.toLocal({ x: 0, y: 0 }).y;
      this.effects.beam(
        { x: sx, y: Math.min(top, sy - SKY_BOLT) },
        { x: sx, y: sy },
        undefined,
        SPELL_BOLT_LIFE,
      );
    }
  }
}
