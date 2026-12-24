import { footOf, TPS } from '@netstorm/sim';
import { burn } from './burning.js';
import { Carriers } from './carriers.js';
import { EffectsLayer } from './effects-layer.js';
import { Figures } from './figures.js';
import { Forming } from './forming.js';
import { Losses } from './losses.js';
import { Nimbians } from './nimbians.js';
import { PlacedMarks } from './placed-marks.js';
import { PresentationTime } from './presentation.js';
import { TH, TW, type Point } from './projection.js';
import { Shots } from './shots.js';
import { Stage, type StageOptions } from './stage.js';
import { Supply } from './supply.js';
import { TerrainLayer } from './terrain-layer.js';
import { Units } from './units.js';

/** At most this many tenths of a second of sparks at once, after a stall or a hidden tab. */
const MAX_SPARK_STEP = 5;

/**
 * The picture of the world. Each part draws one thing: the ground (terrain-layer.ts), the units
 * (units.ts) with what is made (forming.ts) and carried (carriers.ts), the Storm Power on its way
 * (supply.ts), the shots (shots.ts), the losses (losses.ts) and what flashes for a moment
 * (effects-layer.ts). Here they are put together and run in order: by the tick (`capture`) and by
 * the frame of the screen (`sync`).
 */
export function createWorldRenderer(options: StageOptions) {
  const { world } = options;
  const stage = new Stage(options);
  const timeline = new PresentationTime();
  const figures = new Figures(stage);
  const terrain = new TerrainLayer(stage);
  const effects = new EffectsLayer(stage);
  const placed = new PlacedMarks(stage);
  const supply = new Supply(stage);
  const nimbians = new Nimbians(world, stage.entities, stage.textures);
  const carriers = new Carriers(stage, figures, effects, placed);
  const units = new Units(stage, figures, effects, placed, new Forming(stage), carriers);
  const shots = new Shots(stage, figures, effects, nimbians, units.scene.guns, (id) =>
    units.sting(id),
  );
  const losses = new Losses(stage, figures, effects, nimbians);
  // Behind all the ground go the people who fell off.
  stage.ground.addChildAt(nimbians.below, 0);

  let terrainRevision = -1;
  let entityTick = -1;
  let shownTick = world.tick;

  /** Take in the tick the world has come to. */
  function capture(): void {
    if (entityTick === world.tick) {
      return;
    }

    stage.fresh = entityTick < 0;
    units.sync();
    supply.sync();
    shots.sync();
    effects.playBursts(world.tick);
    figures.remember();
    terrain.tendLights();
    entityTick = world.tick;
  }

  return {
    explode: (id: number) => losses.explode(id),
    meltdown: (id: number) => losses.meltdown(id),
    sacrificed: (id: number) => losses.sacrificed(id),
    collapse: (id: number) => losses.collapse(id),
    dissolved: (id: number, from: number, to: number) => losses.dissolved(id, from, to),
    fell: (cell: { x: number; y: number }) => terrain.crumbleBridge(effects.pieces, cell),
    isletFell: (rect: { x: number; y: number; w: number; h: number }) =>
      terrain.crumbleIslet(effects.pieces, rect),
    ricochet: (hit: number, to: number) => shots.ricochet(hit, to),
    cast: (caster: number, spell: string) => carriers.cast(caster, spell),
    strikeDown: (id: number) => carriers.strikeDown(id),
    flash: (id: number) => carriers.flash(id),
    twinkle: (id: number, times: number) => units.twinkle(id, times),
    placed: (cells: readonly (readonly [number, number])[]) => placed.bridge(cells),
    /** A unit has been laid: `paid` if the viewer paid for it, whose cost then rises from it. */
    laid(id: number, paid: boolean): void {
      const unit = world.entities.get(id);

      if (paid && (unit?.kind === 'building' || unit?.kind === 'transport')) {
        const def = world.def(unit.type);
        const foot = footOf(def, unit);
        placed.raiseCost(def.cost, foot.x + def.footX / 2, foot.y + def.footY);
      }
    },
    capture,
    resetTime: () => timeline.reset(),
    inspect() {
      return {
        tick: entityTick,
        presentationTick: stage.now,
        missiles: shots.inspect(),
        ...effects.inspect(),
        ...supply.inspect(),
        nimbians: nimbians.count,
        accents: placed.count,
      };
    },
    /** The middle of the ground under a unit that moves, in pixels of the map. */
    spotOf(id: number): Point | null {
      const [figure, unit] = [figures.get(id), world.entities.get(id)];

      if (!figure?.sprite.visible || !unit) {
        return null;
      }

      const stands = figures.standing(unit);
      const foot = unit.kind === 'transport' ? footOf(world.def(unit.type), unit) : unit;
      const up = figure.hang?.[1] ?? 0;
      return {
        x: figure.sprite.x - stands.x - ((unit.x - foot.x) * TW) / 2,
        y: figure.sprite.y - stands.y - ((unit.y - foot.y) * TH) / 2 - up * TH,
      };
    },
    /** The cell of the map a unit was on when it last stood. */
    placeOf(id: number): Point | undefined {
      const unit = figures.previous.get(id)?.entity;
      return unit && { x: unit.x, y: unit.y };
    },
    /** Draw the map anew at once, as for another side's eyes: even while the game is paused. */
    repaint(): void {
      terrainRevision = -1;
      entityTick = -1;
    },
    /** `alpha`: how far the time is between the last tick and the next (FixedStepClock.alpha). */
    sync(alpha = 1): void {
      if (terrainRevision !== world.terrainRevision) {
        terrain.draw(terrainRevision < 0);
        terrainRevision = world.terrainRevision;
      }

      capture();
      stage.now = timeline.sample(world.tick, alpha);
      // Tenths of a second since the last frame, which is what a tick is.
      const dt = Math.max(0, Math.min(MAX_SPARK_STEP, stage.now - shownTick));
      shownTick = stage.now;
      effects.advance(dt);
      nimbians.advance(dt / TPS, (streak, x, y) => burn(effects.sparks, streak, x, y, dt));
      shots.trail(dt);
      units.advance(dt);
      effects.drawParticles();
      placed.liftCosts();
      units.advanceSparkles(dt);
      shots.draw();
      supply.draw();
      placed.fadeAccents();
    },
  };
}

export type WorldRenderer = ReturnType<typeof createWorldRenderer>;
