import {
  DIRS,
  pieceEnds,
  rotateLinks,
  type DeepReadonly,
  type Entity,
  type UnitDef,
  type WorldView,
} from '@netstorm/sim';
import { Container, type Graphics, Sprite, type Texture } from 'pixi.js';
import { hotSpots } from '../render/assets.js';
import { project, TH, TW } from '../render/projection.js';
import { bridgeSlot } from '../render/texture-selection.js';
import { EnergyRings, type EnergySource } from './energy-ring.js';
import type { Held } from './held.js';
import { createPreview, shapeOf } from './placement.js';
import { linkedWays, RangeStars, reachOf, spellReach, type Reach } from './range-stars.js';
import { anchorFor, hasFacing, type UiState } from './ui-state.js';

const CELL_HALF = 0.5;
// Size, in cells, of the mark at an open end of a piece: across the edge and along it.
const END_DEPTH = 0.3;
const END_WIDTH = 0.6;
const PLANK_DROP = 9; // from the top of a cell down to the hot spot of its Bridge frame
const COLOR = {
  plank: 0xffffff,
  misfit: 0xff0000, // a piece that cannot lie, as measured on the screen of the original
  valid: 0xffd166,
  invalid: 0xff4444,
  end: 0xffffff,
  hover: 0x9fd3ff,
  path: 0x9fd3ff,
  energy: 0x66ccff,
} as const;
const GHOST_ALPHA = 0.5;
const ENERGY_ALPHA = 0.35;
const PATH_DOT = 1.5;
const AIM_DISTANCE = 3; // cells from the cursor to the cannon aim marker
const AIM_RADIUS = 2;

export interface MapOverlayOptions {
  world: WorldView;
  ui: UiState;
  held: Held;
  overlay: Graphics;
  /** Where the piece under the cursor is drawn, and the textures to draw it with. */
  ghost: Container;
  textures: ReadonlyMap<string, Texture>;
  /** Where in the far cell of its footprint the hot spot of a type lies. */
  hotFeet: ReadonlyMap<string, readonly [number, number]>;
  /** The middle of the ground under a unit that moves, in pixels of the map. */
  spotOf: (id: number) => { x: number; y: number } | null;
}

/** What the interface draws over the map: the thing in hand where it would lie, how far it and the
 * selected unit reach, the way that unit goes, and what the cursor is on. */
export class MapOverlay {
  private readonly world: WorldView;
  private readonly ui: UiState;
  private readonly held: Held;
  private readonly overlay: Graphics;
  private readonly textures: ReadonlyMap<string, Texture>;
  private readonly hotFeet: ReadonlyMap<string, readonly [number, number]>;
  private readonly rings: EnergyRings;
  private readonly stars: RangeStars;
  private readonly planks: Container;
  private readonly preview: ReturnType<typeof createPreview>;
  /** The Temple or Generator under the cursor. */
  private heldSource: EnergySource | null = null;
  /** What the unit under the cursor would reach. */
  private heldReach: Reach | null = null;

  constructor(private readonly options: MapOverlayOptions) {
    const { world, ui, held, overlay, ghost, textures, hotFeet } = options;
    this.world = world;
    this.ui = ui;
    this.held = held;
    this.overlay = overlay;
    this.textures = textures;
    this.hotFeet = hotFeet;
    const layer = () => ghost.addChild(new Container());
    this.rings = new EnergyRings(layer(), textures);
    this.stars = new RangeStars(layer(), textures);
    this.planks = layer();
    this.preview = createPreview({ world, layer: layer(), textures, hotFeet });
  }

  /** `ms` later: what turns and twinkles goes on. */
  advance(ms: number): void {
    this.preview.advance(ms);
    this.rings.advance(this.energySources(), this.world.energyRange, ms);
    this.stars.advance(this.reaches(), ms);
  }

  /** Draw it all anew; `hovered` is the unit under the cursor. */
  draw(hovered: View | undefined): void {
    const { overlay, ui } = this;
    overlay.clear();
    this.drawHeld();

    if (
      (ui.tool.kind === 'select' || ui.tool.kind === 'salvage')
      && hovered
      && hovered.id !== ui.selected
    ) {
      overlay.poly(footprint(hovered)).stroke({ color: COLOR.hover, width: 1, alpha: GHOST_ALPHA });
    }

    const selected = this.selected();

    if (selected && 'path' in selected) {
      for (const [px, py] of selected.path) {
        const { sx, sy } = project(px + 1 / 2, py + 1 / 2);
        overlay.circle(sx, sy, PATH_DOT).fill({ color: COLOR.path, alpha: GHOST_ALPHA });
      }
    }
  }

  private selected(): View | undefined {
    return this.ui.selected === null ? undefined : this.world.entities.get(this.ui.selected);
  }

  private drawHeld(): void {
    const { kind } = this.ui.tool;
    this.planks.removeChildren().forEach((plank) => plank.destroy());
    this.heldSource = null;
    this.heldReach = null;

    if (kind === 'build') {
      this.drawUnit(this.world.def(this.ui.tool.type));
      return;
    }

    this.preview.hide();

    if (kind === 'piece') {
      this.drawPiece();
    }
  }

  /** The piece is shown as the bridge it will be; where it cannot lie, as its shape in flat red. */
  private drawPiece(): void {
    const { piece, slot } = this.held;

    if (piece === undefined) {
      return;
    }

    const { hover, rot, viewer } = this.ui;
    const cells = this.held.cells();
    const error =
      this.world.canDropPiece({ player: viewer, hand: slot, x: hover.x, y: hover.y, rot }) !== null;

    if (this.drawPlanks(cells, rotateLinks(piece, rot), error)) {
      return;
    }

    for (const [cx, cy] of cells) {
      this.overlay
        .poly(cellPoly(cx, cy))
        .fill({ color: error ? COLOR.invalid : COLOR.valid, alpha: GHOST_ALPHA });
    }

    this.drawEnds(hover.x, hover.y, piece);
  }

  private drawUnit(def: Readonly<UnitDef>): void {
    const { hover, facing, viewer } = this.ui;
    const anchor = anchorFor(def, hover.x, hover.y);
    const aimed = hasFacing(def);
    const error = this.world.canBuild({
      player: viewer,
      type: def.id,
      ...anchor,
      ...(aimed ? { facing } : {}),
    });

    // Just laid, the unit is not in hand again until its Unit Rate has passed: the original takes
    // its icon off the panel, so that nothing is under the cursor meanwhile.
    if (error === 'not ready') {
      this.preview.hide();
      return;
    }

    this.preview.show({ def, player: viewer, ...anchor, facing: aimed ? facing : 0, error });
    this.drawEnergy();
    const key = `hand:${def.id}`;
    this.heldReach = reachOf({
      key,
      def,
      ...anchor,
      facing,
      linked: new Set(),
      hotFeet: this.hotFeet,
    });

    if (givesEnergy(def)) {
      this.heldSource = energySource(key, def, anchor.x, anchor.y);
    }

    if (aimed) {
      const [dx, dy] = DIRS[facing]!;
      const aim = project(hover.x + dx * AIM_DISTANCE + 1 / 2, hover.y + dy * AIM_DISTANCE + 1 / 2);
      this.overlay.circle(aim.sx, aim.sy, AIM_RADIUS).fill(COLOR.invalid);
    }
  }

  /** Mark the open ends of the piece under the cursor: it attaches by these and nowhere else. */
  private drawEnds(x: number, y: number, piece: number): void {
    for (const [cx, cy, dir] of pieceEnds(piece, this.ui.rot)) {
      const [dx, dy] = DIRS[dir]!;
      const centreX = x + cx + CELL_HALF + dx * CELL_HALF;
      const centreY = y + cy + CELL_HALF + dy * CELL_HALF;
      // A bar across the edge the end points through.
      const w = dx ? END_DEPTH : END_WIDTH;
      const h = dx ? END_WIDTH : END_DEPTH;
      this.overlay.poly(rectPoly(centreX - w / 2, centreY - h / 2, w, h)).fill(COLOR.end);
    }
  }

  /** Draw the cells of a piece with their Bridge frames, top row first; false if the frames are
   * not there to draw with. */
  private drawPlanks(cells: [number, number][], links: number[], error: boolean): boolean {
    const rows = cells
      .map((cell, i) => [cell, links[i]!] as const)
      .sort(([a], [b]) => a[1] - b[1] || a[0] - b[0]);

    for (const [[cx, cy], joins] of rows) {
      const texture = this.textures.get(`slot:bridge:${bridgeSlot(joins, 'whole', 1)}`);
      const spot = texture && hotSpots.get(texture);

      if (!texture || !spot) {
        return false;
      }

      const plank = this.planks.addChild(new Sprite(error ? shapeOf(texture) : texture));
      const { sx, sy } = project(cx, cy);
      plank.anchor.set(spot.x, spot.y);
      plank.position.set(sx + TW - 1, sy + PLANK_DROP);
      plank.tint = error ? COLOR.misfit : COLOR.plank;
    }

    return true;
  }

  /** The sources whose reach is shown: the one under the cursor and the one selected, anyone's.
   * One still going up has none yet. */
  private energySources(): EnergySource[] {
    const selected = this.selected();
    const sources = this.heldSource ? [this.heldSource] : [];

    if (selected?.kind === 'building' && selected.rising === 0) {
      const def = this.world.def(selected.type);

      if (givesEnergy(def)) {
        sources.push(energySource(`unit:${selected.id}`, def, selected.x, selected.y));
      }
    }

    return sources;
  }

  /** The units whose reach is shown: the one under the cursor and the one selected, anyone's. Of
   * those that move only a Spell reaches anywhere, until it is being cast. */
  private reaches(): Reach[] {
    const selected = this.selected();
    const shown = this.heldReach ? [this.heldReach] : [];

    if (selected?.kind === 'building') {
      const { id, x, y, facing } = selected;
      const reach = reachOf({
        key: `unit:${id}`,
        def: this.world.def(selected.type),
        x,
        y,
        facing,
        linked: linkedWays(this.world, id),
        hotFeet: this.hotFeet,
      });
      shown.push(...(reach ? [reach] : []));
    } else if (selected && 'casting' in selected && selected.spell && selected.casting === 0) {
      const at = this.options.spotOf(selected.id);

      if (at) {
        shown.push(spellReach(`unit:${selected.id}`, this.world.def(selected.spell), at.x, at.y));
      }
    }

    return shown;
  }

  /** The circles over which the player's Temple and Generators supply energy: ours, to see at a
   * glance where a unit in hand would have it. */
  private drawEnergy(): void {
    const rx = this.world.energyRange * TW;
    const ry = this.world.energyRange * TH;

    for (const building of this.world.buildingsOf(this.ui.viewer)) {
      const def = this.world.def(building.type);

      if (!givesEnergy(def)) {
        continue;
      }

      const centre = project(building.x + building.fx / 2, building.y + building.fy / 2);
      this.overlay
        .ellipse(centre.sx, centre.sy, rx, ry)
        .stroke({ color: COLOR.energy, alpha: ENERGY_ALPHA, width: 1 });
    }
  }
}

type View = DeepReadonly<Entity>;

function cellPoly(x: number, y: number): number[] {
  return rectPoly(x, y, 1, 1);
}

/** Outline of a rectangle of cells. */
function rectPoly(x: number, y: number, w: number, h: number): number[] {
  const { sx, sy } = project(x, y);
  return [sx, sy, sx + w * TW, sy, sx + w * TW, sy + h * TH, sx, sy + h * TH];
}

function footprint(entity: View): number[] {
  return entity.kind === 'building'
    ? rectPoly(entity.x, entity.y, entity.fx, entity.fy)
    : cellPoly(entity.x, entity.y);
}

/** Whether a unit is a source of Energy: a Temple or a Generator. */
function givesEnergy(def: Readonly<UnitDef>): boolean {
  return def.cls === 'Energy' || def.group === 'battery';
}

/** A Temple or a Generator with its top-left cell here, as the ring round it needs it. */
function energySource(key: string, def: Readonly<UnitDef>, x: number, y: number): EnergySource {
  const { sx, sy } = project(x + def.footX / 2, y + def.footY / 2);
  return { key, x: sx, y: sy, fury: def.theme ?? '', temple: def.cls === 'Energy' };
}
