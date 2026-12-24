import { isBridge, TPS } from '@netstorm/sim';
import { Graphics, type Container } from 'pixi.js';
import { costLabel } from '../input/placement.js';
import type { BuildingView } from './entity-view.js';
import { easeOut, progress } from './presentation.js';
import { project, TH, TW } from './projection.js';
import type { Stage } from './stage.js';

/** The cost of a unit laid falls upwards off the screen, pixels per second squared (measured). */
const COST_RISE = 230;
const COST_HEIGHT = 20; // pixels, more than the label is tall
const PLACE_TICKS = 3;
const MAX_PLACE_CELLS = 64;
const PLACED_COLOR = 0xbfe9ff;

interface Accent {
  x: number;
  y: number;
  w: number;
  h: number;
  start: number;
  entity?: number;
  graphic?: Graphics;
}

/** What tells that something has been laid: an outline that fades, and the price that rises. */
export class PlacedMarks {
  private readonly accents: Accent[] = [];
  /** The costs on their way up, each from the footprint it was paid for. */
  private readonly costs: { label: Container; y: number; start: number }[] = [];

  constructor(private readonly stage: Stage) {}

  get count(): number {
    return this.accents.length;
  }

  bridge(cells: readonly (readonly [number, number])[]): void {
    for (const [x, y] of cells) {
      this.accent({ x, y, w: 1, h: 1, start: this.stage.world.tick });
    }
  }

  building({ id, x, y, fx, fy }: BuildingView): void {
    this.accent({ x, y, w: fx, h: fy, start: this.stage.world.tick, entity: id });
  }

  private accent(accent: Accent): void {
    if (this.accents.length >= MAX_PLACE_CELLS) {
      this.accents.shift()?.graphic?.destroy();
    }

    this.accents.push(accent);
  }

  /** The price of a unit or a Spell sets off from this spot of the map. */
  raiseCost(cost: number, x: number, y: number): void {
    if (cost > 0 && typeof document !== 'undefined') {
      const { sx, sy } = project(x, y);
      const label = this.stage.polish.addChild(costLabel(cost, this.stage.textures));
      label.position.set(sx, sy);
      this.costs.push({ label, y: sy, start: this.stage.world.tick });
    }
  }

  liftCosts(): void {
    for (let i = this.costs.length - 1; i >= 0; i--) {
      const { label, y, start } = this.costs[i]!;
      const seconds = Math.max(0, this.stage.now - start) / TPS;
      label.y = y - (COST_RISE * seconds * seconds) / 2;

      if (label.getGlobalPosition().y < -COST_HEIGHT * label.worldTransform.d) {
        label.destroy({ children: true });
        this.costs.splice(i, 1);
      }
    }
  }

  fadeAccents(): void {
    const { world, now, polish } = this.stage;

    for (let i = this.accents.length - 1; i >= 0; i--) {
      const accent = this.accents[i]!;
      const done = progress(now, accent.start, PLACE_TICKS);
      const gone =
        accent.entity === undefined
          ? !isBridge(world.terrain[world.at(accent.x, accent.y)]!)
          : !world.entities.has(accent.entity);

      if (done >= 1 || gone) {
        accent.graphic?.destroy();
        this.accents.splice(i, 1);
        continue;
      }

      if (!accent.graphic) {
        const { sx, sy } = project(accent.x, accent.y);
        accent.graphic = polish
          .addChild(new Graphics())
          .rect(sx, sy, accent.w * TW, accent.h * TH)
          .stroke({ color: PLACED_COLOR, width: 1 });
      }

      accent.graphic.alpha = 1 - easeOut(done);
    }
  }
}
