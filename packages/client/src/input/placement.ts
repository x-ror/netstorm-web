/**
 * The unit under the cursor before it is laid, as netstorm.game 10.82 shows it (FUN_00451190,
 * FUN_004519b0): its own picture over a white outline of its footprint; where it cannot stand its
 * shape in pale red over a red outline, the cells at fault chequered; the Energy it needs beside
 * it, what is lacking in grey and blinking; its cost under it.
 */
import {
  CanvasTextMetrics,
  Container,
  Graphics,
  Sprite,
  Text,
  TextStyle,
  Texture,
  TilingSprite,
} from 'pixi.js';
import {
  energyIcons,
  siteFaults,
  type Building,
  type CommandError,
  type DeepReadonly,
  type Entity,
  type Facing,
  type Transport,
  type UnitDef,
  type WorldView,
} from '@netstorm/sim';
import { MANA_BOLTS, overlayOf, slotOf } from '../render/animations.js';
import type { Gun } from '../render/gun-frames.js';
import { hotSpots } from '../render/assets.js';
import { pixelsOf } from '../render/burning.js';
import { colourOf } from '../render/owner-colours.js';
import { m } from '../paraglide/messages.js';
import { VisualStates } from '../render/presentation.js';
import { project, TH, TW } from '../render/projection.js';
import { textureKey } from '../render/texture-selection.js';

const COLOR = {
  outline: 0xffffff,
  fault: 0xff0000,
  // The original looks the red shape up in a table by the ground under it; this comes close.
  shape: 0xffbe94,
  cost: 0xefbc2d,
  hint: 0xffffff,
  shadow: 0x000000,
} as const;
const SHAPE_ALPHA = 0.65;
const BLINK = 500; // milliseconds a lacking Energy icon is shown, then hidden (FUN_004523d0)
const GEM_STEP = 16; // pixels from one Energy icon up to the next
const GEM_LIFT = 2; // pixels they stand above the bottom of the footprint
const GEM_GAP = 3; // and to the left of the unit
const FONT_SIZE = 16; // measured on the screen of the original: digits 12 pixels tall, 9 wide
const SHADOW_ANGLE = Math.atan2(1, 1);
const TEXT_SHARPNESS = 4; // the map is drawn enlarged, its letters with it
const LABEL_DROP = 3; // from the footprint down to the cost
const DIGIT_HEIGHT = 12;
const GEM = 'slot:fortgump:3';
const UNIT_FEET = 0.85; // where a unit's feet are in a picture with no hot spot
const HALF = 0.5;
const OPAQUE = 255;
const RGBA = 4;

/** Letters as the original writes on the map: bold, with a black shadow down and to the right. */
function caption(text: string, color: number): Text {
  return new Text({
    text,
    resolution: TEXT_SHARPNESS,
    style: new TextStyle({
      fontFamily: 'Arial, "Liberation Sans", sans-serif',
      fontWeight: 'bold',
      fontSize: FONT_SIZE,
      fill: color,
      dropShadow: {
        color: COLOR.shadow,
        alpha: 1,
        blur: 0,
        angle: SHADOW_ANGLE,
        distance: Math.SQRT2,
      },
    }),
  });
}

/** An amount of Storm Power with its crystal, hung by the middle of the bottom of a footprint. */
export function costLabel(cost: number, textures: ReadonlyMap<string, Texture>): Container {
  const label = new Container();
  const text = label.addChild(caption(String(cost), COLOR.cost));
  const { ascent } = CanvasTextMetrics.measureText(text.text, text.style).fontProperties;
  const { width } = CanvasTextMetrics.measureText(text.text, text.style);
  const gem = textures.get(GEM);
  const left = -(width + (gem?.width ?? 0)) / 2;
  text.position.set(left, LABEL_DROP + DIGIT_HEIGHT - ascent);

  if (gem) {
    label.addChild(new Sprite(gem)).position.set(left + width, LABEL_DROP);
  }

  return label;
}

const shapes = new WeakMap<Texture, Texture>();

/** The shape of a picture, all white, to be drawn in one colour. */
export function shapeOf(texture: Texture): Texture {
  const known = shapes.get(texture);

  if (known) {
    return known;
  }

  const picture = pixelsOf(texture);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');

  if (!picture || !context) {
    return texture;
  }

  canvas.width = picture.width;
  canvas.height = picture.height;
  const image = context.createImageData(picture.width, picture.height);

  for (let i = 0; i < picture.rgba.length; i += RGBA) {
    const alpha = picture.rgba[i + RGBA - 1]! > 0 ? OPAQUE : 0;
    image.data.set([OPAQUE, OPAQUE, OPAQUE, alpha], i);
  }

  context.putImageData(image, 0, 0);
  const shape = Texture.from(canvas);
  shape.source.scaleMode = 'nearest';
  shapes.set(texture, shape);
  return shape;
}

let chequers: Texture | undefined;

/** Every other pixel, to be laid over a cell at fault. */
function chequer(): Texture {
  if (!chequers) {
    const canvas = document.createElement('canvas');
    canvas.width = 2;
    canvas.height = 2;
    const context = canvas.getContext('2d');

    if (context) {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 1, 1);
      context.fillRect(1, 1, 1, 1);
    }

    chequers = Texture.from(canvas);
    chequers.source.scaleMode = 'nearest';
  }

  return chequers;
}

/** The unit as it will stand, for the choice of its frame only; it never enters the world. */
function standIn(
  def: Readonly<UnitDef>,
  owner: number,
  x: number,
  y: number,
  facing: Facing,
): DeepReadonly<Building> | DeepReadonly<Transport> {
  const common = {
    id: 0,
    type: def.id,
    owner,
    x,
    y,
    hp: def.hp,
    hpMax: def.hp,
    target: null,
    paralyzed: 0,
    invisible: 0,
  };

  if (def.cls.endsWith('Transport')) {
    return {
      ...common,
      kind: 'transport',
      carrying: null,
      path: [],
      move: 0,
      goal: 'idle',
      spell: null,
      casting: 0,
      rising: 0,
      heading: null,
      aloft: false,
      climbing: 0,
    };
  }

  return {
    ...common,
    kind: 'building',
    fx: def.footX,
    fy: def.footY,
    facing,
    cooldown: 0,
    barrel: -1,
    lastHit: 0,
    burst: 0,
    killer: 0,
    islet: false,
    regrow: 0,
    rising: 0,
    builder: null,
    slots: [],
    upgrades: 0,
    upgrading: 0,
    gift: '',
  };
}

export interface Placement {
  def: Readonly<UnitDef>;
  player: number;
  /** Top-left cell of the footprint. */
  x: number;
  y: number;
  facing: Facing;
  /** Why it cannot be laid here, or null. */
  error: CommandError | null;
}

export function createPreview(options: {
  world: WorldView;
  layer: Container;
  textures: ReadonlyMap<string, Texture>;
  hotFeet: ReadonlyMap<string, readonly [number, number]>;
}) {
  const { world, layer, textures, hotFeet } = options;
  const outline = layer.addChild(new Graphics());
  const body = layer.addChild(new Container());
  const faults = layer.addChild(new Container());
  const gems = layer.addChild(new Container());
  const letters = layer.addChild(new Container());
  let lacking: Sprite[] = [];
  let written = '';
  let since = 0;
  let place = '';

  /** The pictures the unit is made of, each on its place on the map. */
  function pictures(what: Placement): Sprite[] {
    const frameOf = ([type, slot]: readonly [string, number]) =>
      textures.get(`slot:${type}:${slot}:${colourOf(what.player)}`)
      ?? textures.get(`slot:${type}:${slot}`);
    const { def, x, y } = what;
    const unit = standIn(def, what.player, x, y, what.facing);
    const guns = new Map<number, Gun>();
    const slot = slotOf(unit as DeepReadonly<Entity>, world.tick, {
      world,
      headings: new Map(),
      aims: new Map(),
      states: new VisualStates(),
      guns,
      launches: new Map(),
      struggles: new Map(),
    });
    const over = overlayOf(unit, world.tick, world, guns);
    const own = (slot && frameOf(slot)) ?? textures.get(textureKey(unit));
    const laid = over && frameOf(over);
    const stands = unit.kind === 'building';
    const [inX, inY] = hotFeet.get(def.id) ?? [0, 0];

    return [own, laid]
      .filter((texture) => !!texture)
      .map((texture) => {
        const sprite = new Sprite(texture);
        const spot = hotSpots.get(texture);
        const acrossFoot = spot ? def.footX - inX : def.footX / 2;
        const at = stands
          ? project(x + acrossFoot, y + def.footY - (spot ? inY : 0))
          : project(x + HALF, y + HALF);
        sprite.anchor.set(spot?.x ?? HALF, spot?.y ?? (stands ? 1 : UNIT_FEET));
        sprite.position.set(at.sx, at.sy);
        return sprite;
      });
  }

  function drawGems(what: Placement, left: number, bottom: number): void {
    for (const [i, { fury, lit }] of energyIcons(
      world,
      what.player,
      what.def,
      what.x,
      what.y,
    ).entries()) {
      const texture = textures.get(`slot:${lit ? 'manabolt' : 'mana'}:${MANA_BOLTS[fury]}`);
      const spot = texture && hotSpots.get(texture);

      if (!texture || !spot) {
        continue;
      }

      for (const [offset, tint] of [
        [1, COLOR.shadow],
        [0, COLOR.outline],
      ] as const) {
        const gem = gems.addChild(new Sprite(texture));
        gem.anchor.set(spot.x, spot.y);
        gem.position.set(left - GEM_GAP + offset, bottom - GEM_LIFT - i * GEM_STEP + offset);
        gem.tint = tint;

        if (!lit) {
          lacking.push(gem);
        }
      }
    }
  }

  /** The cost, and in a word what is wrong where the picture alone does not tell. */
  function write(what: Placement, hint: string): void {
    const text = `${what.def.cost} ${hint}`;

    if (text !== written) {
      written = text;
      letters.removeChildren().forEach((child) => child.destroy({ children: true }));
      letters.addChild(costLabel(what.def.cost, textures));

      if (hint) {
        const said = letters.addChild(caption(hint, COLOR.hint));
        said.anchor.set(HALF);
        said.y = (-what.def.footY * TH) / 2;
      }
    }

    const { sx, sy } = project(what.x + what.def.footX / 2, what.y + what.def.footY);
    letters.position.set(sx, sy);
  }

  function hintFor(what: Placement, foreign: boolean, cells: [number, number][]): string {
    if (what.error === 'no energy') {
      return m.placement_no_energy();
    }

    if (what.error === 'workshop cut off') {
      return m.placement_cut_off();
    }

    if (!foreign) {
      return '';
    }

    // An island nobody owns takes any unit but a transport, once bridges join it to the Temple.
    const enemys = cells.some(([x, y]) => world.hostile(what.player, world.owner[world.at(x, y)]!));
    return enemys || what.def.cls.endsWith('Transport')
      ? m.placement_foreign()
      : m.placement_unjoined();
  }

  function clear(): void {
    for (const child of [...faults.removeChildren(), ...body.removeChildren()]) {
      child.destroy();
    }

    gems.removeChildren().forEach((gem) => gem.destroy());
    outline.clear();
    lacking = [];
  }

  function blink(): void {
    for (const gem of lacking) {
      gem.visible = Math.floor(since / BLINK) % 2 === 0;
    }
  }

  return {
    show(what: Placement): void {
      clear();
      layer.visible = true;
      const { def, x, y } = what;
      // Lacking Energy alone leaves the picture as it is: only the icons and the words tell.
      const wrong = what.error !== null && what.error !== 'no energy';
      const { cells, foreign } =
        what.error === 'blocked'
          ? siteFaults(world, what.player, def, x, y)
          : { cells: [], foreign: false };
      const corner = project(x, y);
      const width = def.footX * TW;
      const height = def.footY * TH;

      for (const [cx, cy] of cells) {
        const { sx, sy } = project(cx, cy);
        const cell = faults.addChild(
          new TilingSprite({ texture: chequer(), width: TW, height: TH }),
        );
        cell.position.set(sx, sy);
        // The squares run on from cell to cell, though a cell is an odd number of pixels tall.
        cell.tilePosition.set(-sx, -sy);
        cell.tint = COLOR.fault;
      }

      outline
        .rect(corner.sx, corner.sy, width, height)
        .stroke({ color: wrong ? COLOR.fault : COLOR.outline, width: 1, alignment: 1 });
      let left = corner.sx;

      for (const picture of pictures(what)) {
        left = Math.min(left, picture.x - picture.anchor.x * picture.width);
        body.addChild(picture);

        if (wrong) {
          picture.texture = shapeOf(picture.texture);
          picture.tint = COLOR.shape;
          picture.alpha = SHAPE_ALPHA;
        }
      }

      drawGems(what, left, corner.sy + height);
      write(what, hintFor(what, foreign, cells));

      // An icon is seen at once wherever the cursor comes to.
      if (place !== `${def.id} ${x} ${y}`) {
        place = `${def.id} ${x} ${y}`;
        since = 0;
      }

      blink();
    },
    hide(): void {
      clear();
      place = '';
      layer.visible = false;
    },
    /** `ms` later: what is lacking blinks. */
    advance(ms: number): void {
      since += ms;
      blink();
    },
  };
}
