import { MAN_O_WAR } from '@netstorm/sim';
import { Color, Container, Graphics, Sprite, Texture } from 'pixi.js';
import {
  MAX_UPGRADES,
  type WorldView,
  type DeepReadonly,
  type Entity,
  Terrain,
  W,
  H,
  isBridge,
  GEYSER_ISLAND_SIZE,
  TPS,
  barriers,
  FLYER_SCALE,
  DIRS,
  oppositeDir,
  type Building,
  type Crystal,
  type Flyer,
  type Priest,
  stepShare,
  RESIDENCE_FOOT,
  SUN_CANNON_FIRE,
  STREAM_SPEED,
  UPGRADE_SECONDS,
  streamWay,
  workTicks,
  flies,
  blastDamage,
  energyGivers,
  footOf,
  inBlast,
  inMeltdown,
  MELTDOWN_REACH,
  sameIsland,
} from '@netstorm/sim';
import {
  GROUND_FRAMES,
  groundFrame,
  SKY,
  bridgeSlot,
  fringeSlot,
  windowSwitched,
  shoreFrame,
  textureKey,
} from './texture-selection.js';
import { project, TW, TH, type Point } from './projection.js';
import { FARM_SLOTS } from './farm-slots.js';
import { altitude, bodyUp, hang, shade, spread, type Offset } from './flight.js';
import {
  CROSSBOW_SLOTS,
  floating,
  MANA_BOLTS,
  SACRIFICE,
  cargoSlot,
  MEDALLION,
  discOnArm,
  iceCannonSlot,
  shotFrame,
  clockSlots,
  overlayOf,
  shadowOf,
  signOn,
  flyerSlot,
  slotOf,
  type Gun,
  type Struggle,
} from './animations.js';
import {
  MISSILES,
  SPELL_BURSTS,
  FIELD_PUFF,
  alongBarrel,
  nearSide,
  SHELL_BURST,
  burstFrame,
  CAUGHT_BURST,
  DEATH_BURST,
  MELTDOWN_BURSTS,
  impactOf,
  missileSlot,
  missileSpeed,
  type Burst,
} from './effects.js';
import { hotSpots } from './assets.js';
import type { UiState } from './ui-state.js';
import { colourOf, paintOf, wears } from './owner-colours.js';
import { unitSound, type Sounds } from './sound.js';
import {
  bridgeHiddenFrom,
  easeOut,
  hiddenFrom,
  PresentationTime,
  progress,
  VisualStates,
} from './presentation.js';
import { StreamBatch } from './stream-batch.js';
import { glassOf } from './glass.js';
import { anchorsOf, burn, pixelsOf, rise, sparkColour, streaksOf, type Spark } from './burning.js';
import { GroundRows } from './ground-rows.js';
import { Comet } from './comet.js';
import { FAST, Growth, ON_PLATE, RAMP, type GrowthStyle } from './growth.js';
import { costLabel } from './placement.js';
import { blow, makeSmoke, puffColour, type Smoke } from './smoke.js';
import { Sparkles } from './sparkles.js';
import { barsOf } from './unit-bars.js';
import {
  BOLT_LIFE,
  SPELL_BOLT_LIFE,
  boltLines,
  makeBolt,
  tremble,
  type Bolt,
} from './lightning.js';
import { Nimbians } from './nimbians.js';
import { PIECE, crumble, dissolve, scatter, shatter, type Piece } from './shrapnel.js';
import { MUZZLES } from './muzzles.js';
import { noisesOf, oneOf, RATCHETS } from './noises.js';
import { drawMarks, frameBoxes, type Box } from './selection-marks.js';

const SPRITE_ANCHOR_X = 0.5;
/** The frame groups of residence.type: six frames for each of Sun, Thunder, Wind and Rain. */
const RESIDENCE_FURIES = ['sun', 'thunder', 'wind', 'rain'] as const;
const RESIDENCE_FRAMES = 6;
const UNIT_ANCHOR_Y = 0.85; // a unit's feet sit a little above the bottom of its frame
const STRENGTHS: Readonly<Record<number, 'whole' | 'cracked' | 'hard'>> = {
  [Terrain.HardBridge]: 'hard',
  [Terrain.CrackedBridge]: 'cracked',
};
const BRIDGE_DROP = 9; // from the top of a cell down to the hot spot of its Bridge frame
// The ground a bridge lands on hangs two rows lower: so its rails run on from the bridge's (fitted
// to the pictures, ours).
const LANDING_DROP = BRIDGE_DROP + 2;
/** The rock under a rim cell is put four cells south of it (isle code FUN_004f6470: `y + 4.0`), and
 * its hot spot lies just as far under the top of its picture: it starts where the cell ends. */
const FRINGE_ROWS = 4;
// Whoever lives in a Residence puts the light on and off, theirs every 15 to 35 seconds; and each
// second they look at one spot near by, and switch the window in the rock there if there is one
// (ResidenceType, FUN_004c53e0). Cells from the Residence, the last one not included.
const HOUSE_LIGHT = { from: 15, to: 35 } as const;
const STROLL = { west: -48, east: 32, north: -32, south: 32 } as const;
const STROLL_LOOK = { side: 1, north: 3 } as const;
const CLIFF_HEIGHT = 6; // rock face drawn under an island's southern rim
const SCATTER_X = 7;
const SCATTER_Y = 13;
/** The white core of a bolt and its pale-cyan edge (palette 0xc3 and 0x55 of the original). */
const BOLT_CORE = 0xffffff;
const BOLT_EDGE = 0x81c0b9;
const ICE_IMPACTS = 4;
/** A Whirligig's bomb falls four rows of the board (flyer.cpp: `y + 9t² + 10t` to `y + 4`). */
const BOMB_ROWS = 4;
const BOMB_DROP = BOMB_ROWS * TH;
const SKY_BOLT = 150; // pixels up from which a Thunder Strike falls
const TRACER_LIFT = 0.6; // share of a shooter's sprite height its shots leave from
const MARKER_RADIUS = 4;
const CELL_CENTER = 0.5;
const COLOR = {
  bridge: 0x8a8f99,
  crackedBridge: 0x5a5148,
  hardBridge: 0xb9c2d0,
  ownLand: 0x5c7a3a,
  enemyLand: 0x7a3a3a,
  neutralLand: 0x6b5a3a,
  buildingMarker: 0xffd166,
  unitMarker: 0x66ccff,
  enemyTint: 0xffb0b0,
  noTint: 0xffffff,
  shadow: 0x000000,
  cliff: 0x3a2a1c,
  tracer: 0xfff2b0,
} as const;
const SIDES: ReadonlyArray<readonly [number, number, number]> = [
  [SKY.north, 0, -1],
  [SKY.east, 1, 0],
  [SKY.south, 0, 1],
  [SKY.west, -1, 0],
];
/** The corner clockwise of each side: north stands for north-east, and so on round. */
const CORNERS: typeof SIDES = [
  [SKY.north, 1, -1],
  [SKY.east, 1, 1],
  [SKY.south, -1, 1],
  [SKY.west, -1, -1],
];
const AIR_Z = 1e6; // above any screen row
const FLOOR_Z = -1; // below them all
/** A place a unit glides through, and how far from it its shadow lies. */
type Glide = Point & { shadeX: number; shadeY: number };

/** Whether the unit is still being made: laid, but not yet there. */
function isRising(e: DeepReadonly<Entity>): boolean {
  return 'rising' in e && e.rising > 0;
}

type Stream = {
  /** Where it turns and ends, on the screen, and the cells it runs to each. */
  points: Point[];
  cells: number[];
  start: number;
  comet: Comet;
  /** How many of the points it has passed. */
  passed: number;
};
const SITE_ALPHA = 0.4; // the dark shape of a unit to be: the ground under it is 0.6 as bright
/** The cost of a unit laid falls upwards off the screen, pixels per second squared (measured). */
const COST_RISE = 230;
const COST_HEIGHT = 20; // pixels, more than the label is tall
const BOLT_SPEED = 18; // cells a second a bolt of Energy flies: `speed` of manabolt.type
/** Pixels the stream runs above the middle of a cell: the original draws it 8 px to the left and up
 * of the corner of the cell (FUN_00467620). */
const STREAM_LIFT = 2.5;

/** The point `d` cells along a way, between the points it passes. */
/** Island ground or an Edge Farm on it: what the rim frames go round. */
function isLand(terrain: number | undefined): boolean {
  return terrain === Terrain.Island || terrain === Terrain.EdgeFarm;
}

function pointAt(points: readonly Point[], cells: readonly number[], d: number): Point {
  const i = Math.max(
    1,
    cells.findIndex((c) => c >= d),
  );
  const a = points[i - 1]!;
  const b = points[i] ?? a;
  const span = cells[i]! - cells[i - 1]!;
  const t = span > 0 ? (d - cells[i - 1]!) / span : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

const OVERLAY_Z = 0.5; // an overlay lies just over its own entity, a shadow just under
const CARGO_Z = 1; // what a carrier holds, over the carrier and its overlay
const FLAG_Z = 2; // the player's flag, over the unit and all it carries
const FLAGS = 8; // frames of playerbanner.type, a colour for each player
const MARKS_Z = 2; // what marks the selected unit, over all of it
/** Pixels from a carrier's hot spot to the crystal's: the mean over a Golem and a Priest, measured
 * by laying our frames on the original's screen. */
const CARGO_AT = { x: 10, y: -8 } as const;
/** The same to a captive Priest's hot spot, from a Golem's: measured the same way, to the pixel. */
const CAPTIVE_AT = { x: 0, y: -9 } as const;
/** The same to the medallion of a Spell, as it flashes over the carrier and as it lies under his
 * feet while he casts it. */
const MEDALLION_AT = { x: 8, y: -11 } as const;
const MEDALLION_CAST_AT = { x: 8, y: 2 } as const;
const CAST_Z = -0.25; // under the caster, over his shadow
/** From the middle of its cell to the hot spot of a Golem or a Priest, on whom these are measured:
 * `hotFootRatioX` 0.5 and `hotFootRatioY` 0.2 of their types. */
const GOLEM_FOOT_UP = 0.2;
const GOLEM_STANDS = { x: 0, y: (CELL_CENTER - GOLEM_FOOT_UP) * TH } as const;
const NOWHERE = { x: 0, y: 0 } as const;
const SHADOW_ALPHA = 0.4; // the ground under a shadow keeps 0.6 of its brightness (FUN_00444f60)
/** At most this many tenths of a second of sparks at once, after a stall or a hidden tab. */
const MAX_SPARK_STEP = 5;
const VANDER_BOLT_LIFT = 76;
/** Pixels between the bolts of Energy that wait by a unit (0x5fc818). */
const BOLT_STEP = 16;
/** The disc's frame: the default of sundisc.type. */
const DISC_FRAME = 1;
/** Guns that strike at once, with no missile in the air. */
const LIGHTNING_GUNS: ReadonlySet<string> = new Set(['thunderarcher']);
/** A Sun Cannon's tail: ten sparks as it leaves, then about two a game frame within three pixels
 * of the shell (FUN_004672d0); how long its sparks live is not read (`?`). */
const SHELL_SPARKS_AT_START = 10;
const TAIL_PER_TENTH = 6;
const TAIL_SPREAD = 3;
const TAIL_LIFE = 4;
const PLACE_TICKS = 3;
const MAX_PLACE_CELLS = 64;
const PLACED_COLOR = 0xbfe9ff;
const DEVIL_FORMS_WEST = -1.4;
/** Tenths of a second between the two lots of sparkles over a Workshop that takes a Knowledge. */
const TWINKLE_GAP = 3.5;
/** Ticks between the sparkles of a Workshop of the last Level: event 5 of FUN_004615b0, 0.5 s. */
const SHIMMER_EVERY = 5;
/** Ticks between two bursts of an Ice Cannon, the four shots of one being within a second. */
const SMOKE_GAP = 10;
/* biome-ignore-start lint/style/noMagicNumbers: slots of fenceshield.type and range.type */
/** The picture of a cell of a barrier's field, by the way it runs and the tick. An Acid
 * Barricade's wide group F along the board's x and tall group D along its y is read off the
 * pictures' shapes (`?`). */
const FIELD_SLOTS: Readonly<
  Record<string, (along: 'x' | 'y', tick: number) => readonly [string, number]>
> = {
  sunfence: (along) => ['fenceshield', along === 'y' ? 0 : 1],
  rainfence: (along, tick) => ['range', (along === 'x' ? 50 : 38) + (Math.floor(tick / 5) % 5)],
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */

/** Whether a Workshop is being Upgraded: the picture of the next Level grows over the old one, but
 * no bar tells how far it is (seen in the game). An Altar has a picture of its own for it. */
function isUpgrading(b: DeepReadonly<Building>): boolean {
  return b.upgrading > 0 && !isAltar(b);
}

export function createWorldRenderer(
  world: WorldView,
  /** The side looked through: its own are blue, its enemies red. */
  viewer: () => number,
  terrainG: Graphics,
  ground: Container,
  entityLayer: Container,
  barsLayer: Container,
  textures: Map<string, Texture>,
  sounds: Sounds,
  hotFeet: ReadonlyMap<string, readonly [number, number]> = new Map(),
  /** Types that burn below half their hit points (burning.ts `burners`). */
  burning: ReadonlySet<string> = new Set(),
  /** The unit the player has selected: it alone carries marks and bars (selection-marks.ts). */
  selected: () => number | null = () => null,
  /** What the player hides and shows of the map (F2, F7). */
  look: Readonly<Pick<UiState, 'seeThrough' | 'banners'>> = { seeThrough: false, banners: false },
) {
  const timeline = new PresentationTime();
  let presentationTick = world.tick;
  const bars = barsLayer.addChild(new Graphics());
  const streamG = barsLayer.addChild(new Container());
  // The lines of a stream by their colour, the new white ones over the old blue ones.
  const streamBatches = RAMP.map(
    (rgb) => new StreamBatch(streamG, new Color(Uint8Array.from(rgb)).toNumber(), 1),
  );
  const polishG = barsLayer.addChild(new Container());
  const marks = new Graphics();
  const boxes = frameBoxes(textures);
  let marked = ''; // what the marks show, to draw them anew only when it changes
  // Fire on what is below half its hit points (burning.ts); a hit itself shows nothing on the unit,
  // as in the original.
  const fireG = barsLayer.addChild(new Graphics());
  const sparks: Spark[] = [];
  const pieces: Piece[] = [];
  const anchors = new Map<number, number[][][]>();
  /** Where the barrel of each Sun Cannon and Crossbow was last, to hear its turns. */
  const barrels = new Map<number, number>();
  const flags = new Map<number, Sprite>();
  const discs = new Map<number, Sprite>();
  let sparkTick = world.tick;
  const placementsAccent: {
    x: number;
    y: number;
    w: number;
    h: number;
    start: number;
    entity?: number;
    graphic?: Graphics;
  }[] = [];

  function dropAccent(): void {
    placementsAccent.shift()?.graphic?.destroy();
  }

  function placed(cells: readonly (readonly [number, number])[]): void {
    for (const [x, y] of cells) {
      if (placementsAccent.length >= MAX_PLACE_CELLS) {
        dropAccent();
      }

      placementsAccent.push({ x, y, w: 1, h: 1, start: world.tick });
    }
  }

  /** Minimal previous-tick placements, including targets removed by an instant shot. */
  const placements = new Map<
    number,
    {
      at: Point;
      type: string;
      height: number;
      entity: DeepReadonly<Entity>;
    }
  >();
  // --- terrain: a tile per cell, a cliff face under each southern rim, colours where tiles are missing
  const groundRows = new GroundRows();
  const layers = {
    rocks: ground.addChild(new Container()),
    tiles: ground.addChild(new Container()),
    landings: ground.addChild(new Container()),
    houses: ground.addChild(new Container()),
  };
  /** What is drawn of each row of the map; the rock of a row hangs behind that of the one above. */
  const rows = Array.from({ length: H }, () => ({
    rocks: layers.rocks.addChildAt(new Container(), 0),
    tiles: layers.tiles.addChild(new Container()),
    landings: layers.landings.addChild(new Container()),
    /** The cells that have no picture, and the cliffs under them. */
    plain: [] as { at: [x: number, y: number, w: number, h: number]; colour: number }[],
  }));
  /** The picture of each cell of bridge as it was last drawn, for when it falls. */
  const planks = new Map<number, Texture>();
  /** The rock under each southern rim cell: chosen once, whoever holds the island later. */
  const cliffs = new Map<number, { x: number; y: number; slot: number; rock?: Sprite }>();
  /** The Residences: their pictures, and when each switches its light next, in seconds. */
  const houses: { house?: Sprite; switched: boolean; next: number }[] = [];
  let litSecond = 0;

  /** Draw the rows of the map that have changed since they were last drawn, or all of them. */
  function drawTerrain(all: boolean) {
    const changed = groundRows.take(world, all);
    const plain = changed.some((y) => rows[y]!.plain.length > 0);

    for (const y of changed) {
      drawRow(y);
    }

    if (plain || changed.some((y) => rows[y]!.plain.length > 0)) {
      terrainG.clear();

      for (const { at, colour } of rows.flatMap((row) => row.plain)) {
        terrainG.rect(...at).fill(colour);
      }
    }

    for (const house of layers.houses.removeChildren()) {
      house.destroy();
    }

    for (const [i, [x, y]] of world.residences.entries()) {
      houses[i] ??= {
        switched: false,
        next: litSecond + between(HOUSE_LIGHT.from, HOUSE_LIGHT.to),
      };
      const texture = residenceTexture(i, x, y);
      const spot = texture && hotSpots.get(texture);

      if (texture && spot) {
        const house = new Sprite(texture);
        house.anchor.set(spot.x, spot.y);
        const { sx, sy } = project(x + RESIDENCE_FOOT, y + RESIDENCE_FOOT);
        house.position.set(sx, sy);
        layers.houses.addChild(house);
        houses[i].house = house;
      }
    }

    // Behind it all go the people who fell off.
    ground.addChildAt(nimbians.below, 0);
  }

  function drawRow(y: number) {
    const row = rows[y]!;
    row.plain = [];

    for (const layer of [row.rocks, row.tiles, row.landings]) {
      for (const sprite of layer.removeChildren()) {
        sprite.destroy();
      }
    }

    for (let x = 0; x < W; x++) {
      planks.delete(y * W + x);
      const terrain = world.terrain[y * W + x];

      if (!terrain) {
        continue;
      }

      const owner = world.owner[y * W + x]!;
      const { sx, sy } = project(x, y);

      // A cell of bridge shows the frame of the sides it joins on, walled where it does not.
      // The frame is a cell and the face under it, hung on a hot spot nine rows down its side.
      // Under Invisibility it is glass to its owner and nothing to the others.
      if (isBridge(terrain)) {
        if (bridgeHiddenFrom(world, y * W + x, viewer())) {
          continue;
        }

        const strength = STRENGTHS[terrain] ?? 'whole';
        const slot = bridgeSlot(
          world.links[y * W + x]!,
          strength,
          (x * SCATTER_X) ^ (y * SCATTER_Y),
        );
        const plank = painted(`slot:bridge:${slot}`, owner);
        const hang = plank && hotSpots.get(plank);

        if (plank && hang) {
          planks.set(y * W + x, plank);
          const glass = world.veils.has(y * W + x) ? glassOf(plank) : null;
          const tile = new Sprite(glass ?? plank);
          tile.blendMode = glass ? 'multiply' : 'inherit';
          tile.anchor.set(hang.x, hang.y);
          tile.position.set(sx + TW - 1, sy + BRIDGE_DROP);
          row.tiles.addChild(tile);
          continue;
        }
      }

      const sides = isLand(terrain) ? skyAround(x, y, SIDES) : 0;
      const shore =
        sides || !isLand(terrain)
          ? shoreFrame(sides, 0, x + y)
          : shoreFrame(0, skyAround(x, y, CORNERS), x + y);
      const texture =
        (shore === undefined ? undefined : painted(`shore:${groundSet(owner)}:${shore}`, owner))
        ?? textures.get(tileKey(terrain, owner, x, y));
      // The southern rim frames carry their own rock face.
      const faced = shore !== undefined && (sides & SKY.south) !== 0;

      if (!faced && y + 1 < H && !world.terrain[(y + 1) * W + x]) {
        row.plain.push({ at: [sx, sy + TH, TW, CLIFF_HEIGHT], colour: COLOR.cliff });
      }

      if (!texture) {
        row.plain.push({ at: [sx, sy, TW, TH], colour: terrainColor(terrain, owner, viewer()) });
        continue;
      }

      const rock = shore === undefined ? undefined : rockUnder(x, y, shore);

      if (rock) {
        rock.position.set(sx + TW - 1, sy + TH - 1 + FRINGE_ROWS * TH);
        // The rock hangs behind the ground, each behind the one before it.
        row.rocks.addChildAt(rock, 0);
      }

      // An Edge Farm takes the place of its rim frame, in the colours of the island's ground
      // (edgefarm.type follows isle.type frame for frame), hung on the frame's hot spot.
      const farm =
        terrain === Terrain.EdgeFarm && shore !== undefined
          ? textures.get(`slot:edgefarm:${FARM_SLOTS[groundSet(farmOwner(x, y))]?.[shore]}`)
          : undefined;
      const farmSpot = farm && hotSpots.get(farm);
      const tile = new Sprite(farm && farmSpot ? farm : texture);

      if (farm && farmSpot) {
        tile.anchor.set(farmSpot.x, farmSpot.y);
        tile.position.set(sx + TW - 1, sy + TH - 1);
      } else {
        // A rim frame is cut down to its picture: it keeps to the side its ground is on.
        tile.position.set(
          sides & SKY.west ? sx + TW - texture.width : sx,
          sides & SKY.north ? sy + TH - texture.height : sy,
        );
      }

      row.tiles.addChild(tile);

      // Where a bridge comes onto an island it lands on a patch of ground, over both.
      if (terrain === Terrain.Island) {
        for (const landing of landingsAt(x, y, sx, sy)) {
          row.landings.addChild(landing);
        }
      }
    }
  }

  /** The rock that hangs under a rim cell with the frame `shore`, if any does. */
  function rockUnder(x: number, y: number, shore: number): Sprite | undefined {
    const cell = y * W + x;
    const inhabited = (world.owner[cell] || farmOwner(x, y)) !== 0;
    const slot =
      cliffs.get(cell)?.slot ?? fringeSlot(shore, (x * SCATTER_X) ^ (y * SCATTER_Y), inhabited);
    const texture = textures.get(`slot:fringe:${slot}`);
    const spot = texture && hotSpots.get(texture);

    if (slot === undefined || !texture || !spot) {
      return undefined;
    }

    const rock = new Sprite(texture);
    rock.anchor.set(spot.x, spot.y);
    cliffs.set(cell, { x, y, slot, rock });
    return rock;
  }

  /** Lights go on and off in the Residences and in the rock around them, once a second. */
  function tendLights() {
    const second = Math.floor(world.tick / TPS);

    if (second === litSecond) {
      return;
    }

    litSecond = second;

    for (const [i, [x, y]] of world.residences.entries()) {
      const home = houses[i];

      if (home && second >= home.next) {
        home.switched = !home.switched;
        home.next = second + between(HOUSE_LIGHT.from, HOUSE_LIGHT.to);
        const texture = residenceTexture(i, x, y);

        if (home.house && texture) {
          home.house.texture = texture;
        }
      }

      switchWindowNear(x + RESIDENCE_FOOT, y + RESIDENCE_FOOT);
    }
  }

  /** Somebody from the Residence at (x, y) looks at a spot near it, and at the window there. */
  function switchWindowNear(x: number, y: number) {
    const atX = x + between(STROLL.west, STROLL.east);
    const atY = y + between(STROLL.north, STROLL.south);

    for (const cliff of cliffs.values()) {
      const south = atY - (cliff.y + FRINGE_ROWS);
      const slot = windowSwitched(cliff.slot);

      if (
        slot !== undefined
        && Math.abs(cliff.x - atX) <= STROLL_LOOK.side
        && south >= 0
        && south <= STROLL_LOOK.north
      ) {
        const texture = textures.get(`slot:fringe:${slot}`);
        cliff.slot = slot;

        if (cliff.rock && texture) {
          cliff.rock.texture = texture;
        }

        return;
      }
    }
  }

  /** A whole number from `low` up to but not including `high`. */
  function between(low: number, high: number): number {
    return low + Math.floor(Math.random() * (high - low));
  }

  /**
   * The ground a bridge lands on where it joins an island cell (the BridgeConnector type): one
   * picture for each bridge that joins it, by the side the island lies on from the bridge, north,
   * east, south or west. Its frames come from the Bridge pictures.
   */
  function landingsAt(x: number, y: number, sx: number, sy: number): Sprite[] {
    const found: Sprite[] = [];

    for (const [dir, [dx, dy]] of DIRS.entries()) {
      const next = world.terrain[(y + dy) * W + x + dx];

      if (next === undefined || !isBridge(next) || !world.joined(x, y, dir)) {
        continue;
      }

      const texture = painted(`slot:bridgeconnector:${oppositeDir(dir)}`, world.owner[y * W + x]!);
      const spot = texture && hotSpots.get(texture);

      if (texture && spot) {
        const landing = new Sprite(texture);
        landing.anchor.set(spot.x, spot.y);
        landing.position.set(sx + TW - 1, sy + LANDING_DROP);
        found.push(landing);
      }
    }

    return found;
  }

  /** A rim or bridge frame in the colour of its owner, as saved for nobody (owner-colours.ts). While
   * flags are up, no rim has an owner's colour; the rails of the bridges keep theirs (seen in the
   * game under F7). */
  function painted(key: string, owner: number): Texture | undefined {
    if (owner === 0 || (look.banners && paintOf(key) === 'rim')) {
      return textures.get(key);
    }

    return textures.get(`${key}:${colourOf(owner)}`) ?? textures.get(key);
  }

  /** The owner of the island an Edge Farm grows on: "the alignment of that Temple grows into the
   * Edge Farm itself". The farm's own cell has none. */
  function farmOwner(x: number, y: number): number {
    for (const [, dx, dy] of SIDES) {
      const i = (y + dy) * W + x + dx;

      if (world.terrain[i] === Terrain.Island && sameIsland(world, y * W + x, i)) {
        return world.owner[i]!;
      }
    }

    return 0;
  }

  /** Buildings going up, each with the picture it grows into and the texture drawn meanwhile. */
  const growths = new Map<
    number,
    {
      growth: Growth;
      context: CanvasRenderingContext2D;
      image: ImageData;
      texture: Texture;
    }
  >();

  /** Something being made shows the pixels of it the work has brought so far (growth.ts). */
  function grow(id: number, sprite: Sprite, dt: number, share: number, style?: GrowthStyle): void {
    let g = growths.get(id);

    if (!g) {
      const picture = typeof document === 'undefined' ? null : pixelsOf(sprite.texture);
      const canvas = picture && document.createElement('canvas');
      const context = canvas?.getContext('2d');
      const spot = hotSpots.get(sprite.texture);

      if (!picture || !canvas || !context || !spot) {
        return;
      }

      canvas.width = picture.width;
      canvas.height = picture.height;
      const texture = Texture.from(canvas);
      texture.source.scaleMode = 'nearest';
      hotSpots.set(texture, spot);
      const box = boxes.get(sprite.texture);

      if (box) {
        boxes.set(texture, box);
      }

      g = {
        growth: new Growth(picture.rgba, picture.width, picture.height, Math.random, style),
        context,
        image: context.createImageData(picture.width, picture.height),
        texture,
      };
      growths.set(id, g);
    }

    g.growth.step(dt, share);
    g.image.data.set(g.growth.out);
    g.context.putImageData(g.image, 0, 0);
    g.texture.source.update();
    sprite.texture = g.texture;
    sprite.alpha = 1;
  }

  /** The dark shape of the whole that lies where a building is going up, until its pixels cover it:
   * on the ground, so that a Temple beside it is not darkened (seen in the game). */
  const sites = new Map<number, Sprite>();

  function drawSite(id: number, whole: Sprite): void {
    let site = sites.get(id);

    if (!site) {
      site = floorRoot().addChild(new Sprite(whole.texture)); // before it begins to grow
      site.tint = COLOR.shadow;
      site.alpha = SITE_ALPHA;
      site.zIndex = -1; // under the ring of an Altar
      sites.set(id, site);
    }

    site.anchor.copyFrom(whole.anchor);
    site.position.copyFrom(whole.position);
  }

  function dropSite(id: number): void {
    sites.get(id)?.destroy();
    sites.delete(id);
  }

  /** Whether only the shape of a unit is drawn. Hidden buildings show as an invisible unit does to
   * its owner: Temples, Altars with their horns, geysers and what flies among them; what walks and
   * the crystals stay (seen in the game under F2). */
  function isGlass(entity: DeepReadonly<Entity>): boolean {
    return isInvisible(entity) || (look.seeThrough && !isRising(entity) && canHide(entity));
  }

  function canHide(entity: DeepReadonly<Entity>): boolean {
    return (
      entity.kind === 'building'
      || entity.kind === 'geyser'
      || entity.kind === 'flyer'
      || airborne(entity)
    );
  }

  /** The player's flag over each unit that can stand on an islet of its own, in the colour of its
   * number, while the flags are up; none on an islet, whose unit needs no telling (FUN_004c2f30,
   * 0x4c31f4). */
  function flagOf(entity: DeepReadonly<Entity>): [string, number] | null {
    return look.banners
      && entity.kind === 'building'
      && entity.owner > 0
      && !entity.islet
      && entity.invisible === 0
      && world.def(entity.type).createsIsland
      ? ['playerbanner', (entity.owner - 1) % FLAGS]
      : null;
  }

  /** The shapes of the units of which nothing else is drawn, in place of their pictures. */
  const glasses = new Map<number, Sprite>();

  function drawGlass(entity: DeepReadonly<Entity>, whole: Sprite): void {
    const texture = isGlass(entity) ? glassOf(whole.texture) : null;
    let glass = glasses.get(entity.id);

    if (!texture) {
      dropGlass(entity.id);
      return;
    }

    if (!glass) {
      // The ring of an Altar lies on the ground, under those who stand on it.
      glass = (whole.parent ?? entityRoot(entity.id)).addChild(new Sprite(texture));
      glass.blendMode = 'multiply';
      glasses.set(entity.id, glass);
    }

    glass.texture = texture;
    glass.anchor.copyFrom(whole.anchor);
    glass.position.copyFrom(whole.position);
    glass.zIndex = whole.zIndex;
  }

  function dropGlass(id: number): void {
    glasses.get(id)?.destroy();
    glasses.delete(id);
  }

  function stopGrowing(id: number): void {
    growths.get(id)?.texture.destroy(true);
    growths.delete(id);
    building.get(id)?.();
    building.delete(id);
  }

  /** Lay the marks of the selected unit on it, wherever it has got to. */
  function markSelected(): void {
    const id = selected();
    const entity = id === null ? undefined : world.entities.get(id);
    const sprite = entity && sprites.get(entity.id);

    if (!entity || !sprite?.visible || hiddenFrom(entity, viewer())) {
      marks.removeFromParent();
      return;
    }

    const root = entityRoot(entity.id);

    if (marks.parent !== root) {
      root.addChild(marks);
      marks.zIndex = MARKS_Z;
    }

    marks.position.copyFrom(sprite.position);
    const enemy = 'owner' in entity && world.hostile(viewer(), entity.owner);
    const bars = barsOf(world, entity, presentationTick);
    const box = boxOf(sprite);
    const look = JSON.stringify([box, enemy, bars]);

    if (look !== marked) {
      marked = look;
      drawMarks(marks, box, enemy, bars);
    }
  }

  /** The box of the frame a unit is drawn by; of a picture that has none, its own bounds. */
  function boxOf(sprite: Sprite | Graphics): Box {
    const known = sprite instanceof Sprite ? boxes.get(sprite.texture) : undefined;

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

  /** The frame of a slot, in the colour of its owner where its type wears one. */
  function frameOf([type, slot]: readonly [string, number], owner = 0): Texture | undefined {
    return painted(`slot:${type}:${slot}`, owner);
  }

  /** Show a slot on a sprite, hung on the slot's hot spot. */
  function retexture(sprite: Sprite, slot: readonly [string, number], owner = 0): void {
    const texture = frameOf(slot, owner);
    const spot = texture && hotSpots.get(texture);

    if (texture && spot) {
      sprite.texture = texture;
      sprite.anchor.set(spot.x, spot.y);
    }
  }

  /** Where the island ends around a cell: SKY bits of the neighbours, given as [bit, dx, dy]. */
  function skyAround(x: number, y: number, around: typeof SIDES): number {
    let found = 0;

    for (const [bit, dx, dy] of around) {
      const nx = x + dx;
      const ny = y + dy;
      const next = ny * W + nx;
      const island = nx >= 0 && ny >= 0 && nx < W && ny < H && isLand(world.terrain[next]);

      // Another island that touches this one leaves it its rim, as in the original.
      if (!island || !sameIsland(world, y * W + x, next)) {
        found |= bit;
      }
    }

    return found;
  }

  /** A Residence takes the alignment of the Temple of its island (help: "As a Temple is built,
   * the alignment of that Temple grows into the Residence"); its six frames, three houses unlit
   * and lit, are scattered by place. */
  function residenceTexture(i: number, x: number, y: number): Texture | undefined {
    const theme = world.players.get(world.owner[y * W + x]!)?.theme ?? 'sun';
    const frame = ((x + y) % RESIDENCE_FRAMES) ^ (houses[i]?.switched ? 1 : 0);
    return textures.get(
      `slot:residence:${RESIDENCE_FURIES.indexOf(theme) * RESIDENCE_FRAMES + frame}`,
    );
  }

  function groundSet(owner: number): string {
    const theme = world.players.get(owner)?.theme;
    return theme && theme !== 'sun' ? theme : 'neutral';
  }

  function tileKey(terrain: number, owner: number, x: number, y: number): string {
    if (terrain === Terrain.HardBridge) {
      return 'bridge:hard';
    }

    if (terrain === Terrain.Bridge) {
      return 'bridge:solid';
    }

    if (terrain === Terrain.CrackedBridge) {
      return 'bridge:cracked';
    }

    return `ground:${groundSet(owner)}:${groundFrame(x, y)}`;
  }

  // --- entities
  const sprites = new Map<number, Sprite | Graphics>();
  const groups = new Map<number, Container>();

  /** What lies flat under everything that stands: the rings of the Altars, with the signs of their
   * runes. The original draws a ring at the depth of the bridges (dais.type, zoBRIDGE), so the
   * Priest who wards its runes walks over it. Made with the first Altar. */
  let floor: Container | undefined;

  function floorRoot(): Container {
    floor ??= entityLayer.addChild(new Container({ sortableChildren: true, zIndex: FLOOR_Z }));
    return floor;
  }

  function entityRoot(id: number): Container {
    let group = groups.get(id);

    if (!group) {
      group = entityLayer.addChild(new Container({ sortableChildren: true }));
      groups.set(id, group);
    }

    return group;
  }

  /** Whether a unit is of the kinds that fly and throw their shadow from afar. */
  function airborne(e: DeepReadonly<Entity>): boolean {
    return e.kind === 'flyer' || (e.kind === 'transport' && flies(world.def(e.type)));
  }

  /** Whether it is off the ground now, over all that stands there. */
  function inAir(e: DeepReadonly<Entity>): boolean {
    return e.kind === 'flyer' || (e.kind === 'transport' && (e.aloft || e.climbing > 0));
  }

  /** Where the picture of a unit hangs this tick from the point it is over, in cells. */
  function hangOf(e: DeepReadonly<Entity>): Offset {
    if (e.kind === 'transport') {
      return inAir(e) ? [0, -altitude(e, world.def(e.type).speed)] : [0, 0];
    }

    if (e.kind !== 'flyer') {
      return [0, 0];
    }

    const target = e.target === null ? undefined : world.entities.get(e.target);
    const [here, there] = [
      middle(e, world),
      target ? middle(target, world) : flyerSpot(e.hx, e.hy),
    ];
    const left = Math.hypot((there.x - here.x) / TW, (there.y - here.y) / TH);
    return hang(e, hangs.get(e.id), left, world.def(e.type).speed, apart(e));
  }

  /** The flyers over each target, in the order they took it. */
  const attackers = new Map<number, number[]>();

  function rankAttackers(): void {
    for (const [target, ids] of attackers) {
      const left = ids.filter((id) => {
        const flyer = world.entities.get(id);
        return flyer?.kind === 'flyer' && flyer.target === target;
      });

      if (left.length > 0) {
        attackers.set(target, left);
      } else {
        attackers.delete(target);
      }
    }

    for (const e of world.entities.values()) {
      if (e.kind === 'flyer' && e.target !== null && !attackers.get(e.target)?.includes(e.id)) {
        attackers.set(e.target, [...(attackers.get(e.target) ?? []), e.id]);
      }
    }
  }

  /** How far a flyer keeps from the middle of its target or its base, for the others there. */
  function apart(e: DeepReadonly<Flyer>): Offset {
    const over = e.target ?? e.home;
    const place = e.target === null ? 0 : (attackers.get(e.target)?.indexOf(e.id) ?? 0);
    return spread(over === null ? undefined : world.entities.get(over), place);
  }

  /** The middle of a unit's picture: of its body, when it is in the air. */
  function bodyOf(e: DeepReadonly<Entity>): Point {
    const at = middle(e, world);
    const foot = e.kind === 'transport' ? footOf(world.def(e.type), e) : e;
    return {
      x: at.x - ((e.x - foot.x) * TW) / 2,
      y: at.y - ((e.y - foot.y) * TH) / 2 - bodyUp(-(hangs.get(e.id)?.[1] ?? 0)) * TH,
    };
  }

  /** From the middle of a unit's cell to its hot spot, in pixels: the spot lies where its type sets
   * it from the far corner of the cell, or in the corner itself. */
  function standing(e: DeepReadonly<Entity>): Point {
    const [inX, inY] = hotFeet.get(kindOf(e)) ?? [0, 0];
    return { x: (CELL_CENTER - inX) * TW, y: (CELL_CENTER - inY) * TH };
  }

  function displayedDepth(id: number, sprite: Sprite | Graphics, flying: boolean): void {
    const group = groups.get(id);

    if (group) {
      // Keep air below the existing effects plane; group attachments cannot interleave with
      // another entity. Equal depths retain deterministic entity insertion order.
      group.zIndex = flying ? AIR_Z - 1 + sprite.y / (H * TH + 1) : sprite.y;
      sprite.zIndex = 0;
      const over = overlays.get(id);
      const shadow = shadows.get(id);

      if (over) {
        over.zIndex = OVERLAY_Z;
      }

      if (shadow) {
        shadow.zIndex = -OVERLAY_Z;
      }

      const cargo = cargos.get(id);
      const cargoShadow = cargoShadows.get(id);

      if (cargo) {
        cargo.zIndex = castBy(world.entities.get(id)) ? CAST_Z : CARGO_Z;
      }

      if (cargoShadow) {
        cargoShadow.zIndex = -OVERLAY_Z;
      }
    }
  }

  /** Cooldowns seen on the previous tick: a shooter whose cooldown went up has fired. */
  const cooldowns = new Map<number, number>();
  /** Pictures laid over an entity's own: the whirl of a Temple, the charge of a Thunder Cannon. */
  const overlays = new Map<number, Sprite>();
  /** The middle of each thing that stands still, kept for its explosion. */
  const centres = new Map<number, Point>();
  /** Which way each walker last went (animations.ts). */
  const headings = new Map<number, number>();
  const states = new VisualStates();
  const scene = {
    world,
    headings,
    aims: new Map<number, number>(),
    states,
    guns: new Map<number, Gun>(),
    launches: new Map<number, number>(),
    struggles: new Map<number, Struggle>(),
  };
  const shadows = new Map<number, Sprite>();
  /** Where each unit was drawn on the previous tick and this one, and how far off its shadow lay:
   * between ticks it glides. */
  const glides = new Map<number, { from: Glide; to: Glide }>();
  /** Where the picture of each flyer hangs from the point it is over, in cells (flight.ts). */
  const hangs = new Map<number, Offset>();
  /** The tick each Man o' War last struck: its frames follow it. */
  const stungAt = new Map<number, number>();
  /** The crystals shown over their carriers, and the tick each began to flash. */
  const cargos = new Map<number, Sprite>();
  const cargoShadows = new Map<number, Sprite>();
  const flashes = new Map<number, { cargo: string; start: number }>();
  /** The units seen to cast a Spell, and the sparkles over them. */
  const casters = new Map<number, Point>();
  const sparkles = new Sparkles(polishG.addChild(new Container()), textures);
  const nimbians = new Nimbians(world, entityLayer, textures);
  entityLayer.sortableChildren = true;

  /** Units under construction, to hear them finished, and the loops they and the force field of a
   * Priest sound meanwhile. */
  const rising = new Set<number>();
  const building = new Map<number, () => void>();

  /** A building sounds when it is finished: with the sound of its .type file, or the original's
   * "buildDone" (ours). Units do not sound for what they do by themselves: only when ordered. */
  function listen(entity: DeepReadonly<Entity>): void {
    for (const noise of noisesOf(entity, world.tick, world, scene.guns, scene.struggles)) {
      sounds.play(noise, centres.get(entity.id));
    }

    if (entity.kind === 'priest') {
      if (!floating(entity, world)) {
        stopGrowing(entity.id);
      } else if (!building.has(entity.id)) {
        building.set(entity.id, sounds.loop('priestforcefield', centres.get(entity.id)));
      }
    }

    if (entity.kind === 'transport' && entity.rising === 0 && rising.delete(entity.id)) {
      stopGrowing(entity.id);
    }

    if (isRising(entity)) {
      rising.add(entity.id);
    }

    if (entity.kind !== 'building') {
      return;
    }

    if (entity.rising > 0 || isUpgrading(entity)) {
      const long = isUpgrading(entity) || workTicks(world.def(entity.type)) > TPS;

      if (long && entity.builder === null && !building.has(entity.id)) {
        // "jimBuild.wav" loops over any work longer than a second (FUN_0044e960).
        building.set(entity.id, sounds.loop('jimbuild', centres.get(entity.id)));
      }
    } else if (rising.delete(entity.id)) {
      stopGrowing(entity.id);
      sounds.play(
        unitSound(sounds.index, entity.type, 'built') ?? 'builddone',
        centres.get(entity.id),
      );
    } else if (building.has(entity.id)) {
      stopGrowing(entity.id); // an Upgrade is over
    }
  }

  /** Hear a barrel turn: a Sun Cannon's creaks at every frame of it, a Crossbow ratchets to each
   * bearing (FUN_0047e6e0, FUN_0047cc00), with one of nine sounds. */
  function creak(id: number, type: string, slot: number): void {
    const crossbow = type === 'windarcher';

    if (!crossbow && (type !== 'suncannon' || slot >= SUN_CANNON_FIRE)) {
      return;
    }

    const at = crossbow ? Math.floor(slot / CROSSBOW_SLOTS) : slot;
    const before = barrels.get(id) ?? at;
    barrels.set(id, at);

    if (before !== at) {
      const sound = crossbow ? 'sundiscthrowerratchet0' : 'suncannonraiselower';
      sounds.play(oneOf(sound, RATCHETS), centres.get(id));
    }
  }

  /**
   * Show, hide or move a picture that goes with an entity's own on the same hot spot: one laid
   * over it (the whirl of a Temple) or its shadow under it.
   */
  function attach(
    layer: Map<number, Sprite>,
    id: number,
    slot: readonly [string, number] | null,
    under: Sprite | Graphics,
    z: number,
    alpha: number,
    owner = 0,
  ): void {
    const texture = slot ? frameOf(slot, owner) : undefined;
    const spot = texture ? hotSpots.get(texture) : undefined;
    let sprite = layer.get(id);

    if (!texture || !spot) {
      if (sprite) {
        sprite.visible = false;
      }

      return;
    }

    if (!sprite) {
      sprite = new Sprite(texture);
      entityRoot(id).addChild(sprite);
      layer.set(id, sprite);
    }

    sprite.texture = texture;
    sprite.visible = true;
    sprite.anchor.set(spot.x, spot.y);
    sprite.position.copyFrom(under.position);
    // A Dust Devil forms 1.4 cells west of its Devil Maker (FUN_0046ed00).
    sprite.x += slot?.[0] === 'windflyer' && layer === overlays ? DEVIL_FORMS_WEST * TW : 0;
    sprite.zIndex = under.zIndex + z;
    sprite.alpha = under.alpha * alpha;
    // A shadow keeps only its shape: the extraction leaves it in a flat palette colour.
    sprite.tint = layer === shadows || layer === cargoShadows ? COLOR.shadow : COLOR.noTint;
  }

  /** Enemy buildings that wear no colour of their side are tinted: ours, the original leaves them as
   * they are. */
  function entityTint(entity: DeepReadonly<Entity>): number {
    const enemy = 'owner' in entity && world.hostile(viewer(), entity.owner);
    return enemy && !wears(kindOf(entity)) ? COLOR.enemyTint : COLOR.noTint;
  }

  /** The crystal or the captive in the hands of `id`. */
  function heldBy(id: number): DeepReadonly<Crystal | Priest> | undefined {
    const carrier = world.entities.get(id);
    const held =
      carrier && 'carrying' in carrier && carrier.carrying !== null
        ? world.entities.get(carrier.carrying)
        : undefined;
    return held?.kind === 'crystal' || held?.kind === 'priest' ? held : undefined;
  }

  /** The Spell this unit is casting. */
  function castBy(entity: DeepReadonly<Entity> | undefined): string | null {
    return entity && 'casting' in entity && entity.casting > 0 ? entity.spell : null;
  }

  /** What flashes over its carrier, from the tick it is first seen in his hands; a Spell being cast
   * is there all the time. */
  function cargoOf(entity: DeepReadonly<Entity>): readonly [string, number] | null {
    const cast = castBy(entity);

    if (cast) {
      return [cast, MEDALLION];
    }

    const cargo = heldBy(entity.id)?.kind ?? ('casting' in entity ? entity.spell : null);

    if (!cargo) {
      flashes.delete(entity.id);
      return null;
    }

    let shown = flashes.get(entity.id);

    if (shown?.cargo !== cargo) {
      shown = { cargo, start: world.tick };
      flashes.set(entity.id, shown);
    }

    return cargoSlot(world.tick - shown.start, cargo);
  }

  function cargoSpot(id: number): Point {
    const carrier = world.entities.get(id);

    if (castBy(carrier)) {
      return MEDALLION_CAST_AT;
    }

    switch (heldBy(id)?.kind) {
      case 'priest':
        return CAPTIVE_AT;
      case 'crystal':
        return CARGO_AT;
      default:
        return MEDALLION_AT;
    }
  }

  /** From the hot spot of a Golem in the cell of `id` to that of `id` itself: what is measured on a
   * Golem holds for its cell, wherever the pictures of another carrier hang. */
  function besideGolem(id: number): Point {
    const carrier = world.entities.get(id);
    const at = carrier ? standing(carrier) : GOLEM_STANDS;
    return { x: at.x - GOLEM_STANDS.x, y: at.y - GOLEM_STANDS.y };
  }

  function placeCargo(id: number, carrier: Sprite | Graphics): void {
    const held = heldBy(id);
    const spot = cargoSpot(id);
    const beside = besideGolem(id);
    const at = { x: spot.x - beside.x, y: spot.y - beside.y };
    const cargo = cargos.get(id);

    if (cargo && held && !castBy(world.entities.get(id))) {
      cargo.tint = entityTint(held);
    }

    cargo?.position.set(carrier.x + at.x, carrier.y + at.y);
    // Its shadow lies where its carrier's does: far under a transport in the air.
    const shadow = shadows.get(id);
    const under = shadow?.visible ? shadow : carrier;
    cargoShadows.get(id)?.position.set(under.x + at.x, under.y + at.y);
  }

  /** "When you left-click on the Golem, the object he is carrying will flash briefly" (tutorial 4). */
  function flash(id: number): void {
    const shown = flashes.get(id);

    if (shown) {
      shown.start = world.tick;
    }
  }

  /** Sparks of a unit on fire, from the streaks laid on its picture the first time it burns. */
  function throwSparks(entity: DeepReadonly<Entity>, sprite: Sprite | Graphics, dt: number): void {
    const streaks =
      'type' in entity
      && 'hp' in entity
      && burning.has(entity.type)
      && !isRising(entity)
      && !(entity.kind === 'building' && entity.regrow > 0)
        ? streaksOf(entity.hp, entity.hpMax)
        : 0;

    if (streaks === 0 || !(sprite instanceof Sprite)) {
      return;
    }

    let laid = anchors.get(entity.id);

    if (!laid) {
      laid = anchorsOf(sprite.texture);
      anchors.set(entity.id, laid);

      // A Bulf catching fire cries out (Damageable.cpp).
      if (entity.kind === 'transport' && entity.type === 'bulf') {
        sounds.play('bulfhurt', { x: sprite.x, y: sprite.y });
      }
    }

    burn(
      sparks,
      laid.slice(0, streaks).flat(),
      sprite.x - sprite.anchor.x * sprite.width,
      sprite.y - sprite.anchor.y * sprite.height,
      dt,
    );
  }

  function drawSparks(): void {
    fireG.clear();

    for (const { x, y, colour } of pieces) {
      fireG.rect(Math.round(x), Math.round(y), PIECE, PIECE).fill(colour);
    }

    for (const smoke of smokes) {
      for (const { x, y, life } of smoke.puffs) {
        fireG.rect(Math.round(x), Math.round(y), 2, 1).fill(puffColour(life));
      }
    }

    for (const { x, y, life } of sparks) {
      // Five pixels of one colour: a square of two by two and one over it.
      fireG
        .rect(Math.round(x), Math.round(y) - 1, 2, 2)
        .rect(Math.round(x), Math.round(y) - 2, 1, 1)
        .fill(sparkColour(life));
    }
  }

  function syncEntities() {
    bars.clear();
    rankAttackers();

    for (const entity of world.entities.values()) {
      let sprite = sprites.get(entity.id);

      if (!sprite && entity.kind === 'building' && entityTick >= 0) {
        if (placementsAccent.length >= MAX_PLACE_CELLS) {
          dropAccent();
        }

        placementsAccent.push({
          x: entity.x,
          y: entity.y,
          w: entity.fx,
          h: entity.fy,
          start: world.tick,
          entity: entity.id,
        });
      }

      const slot = slotOf(entity, world.tick, scene);

      if (entity.kind === 'building' && slot) {
        creak(entity.id, entity.type, slot[1]);
      }

      const texture =
        (slot ? frameOf(slot, ownerOf(entity)) : undefined) ?? textures.get(textureKey(entity));

      if (!sprite) {
        if (texture) {
          const newSprite = new Sprite(texture);
          newSprite.anchor.set(SPRITE_ANCHOR_X, footprintOf(entity) ? 1 : UNIT_ANCHOR_Y);
          sprite = newSprite;
        } else {
          const marker = new Graphics();
          marker
            .circle(0, 0, MARKER_RADIUS)
            .fill(entity.kind === 'building' ? COLOR.buildingMarker : COLOR.unitMarker);
          sprite = marker;
        }

        (isAltar(entity) ? floorRoot() : entityRoot(entity.id)).addChild(sprite);
        sprites.set(entity.id, sprite);
      } else if (sprite instanceof Sprite && texture && sprite.texture !== texture) {
        sprite.texture = texture;
      }

      // A slot is drawn about the hot spot of its frame: the far corner of a footprint, the
      // middle of the cell of a unit. Other pictures stand on the bottom edge of their place.
      const spot = sprite instanceof Sprite ? hotSpots.get(sprite.texture) : undefined;
      const bySpot = spot !== undefined;

      if (sprite instanceof Sprite) {
        if (spot) {
          sprite.anchor.set(spot.x, spot.y);
        } else {
          sprite.anchor.set(SPRITE_ANCHOR_X, footprintOf(entity) ? 1 : UNIT_ANCHOR_Y);
        }
      }

      // What is carried is drawn with its carrier, a Priest chained on an altar in its frames.
      const chained = entity.kind === 'priest' && entity.state === 'chained';

      if (chained || ('carriedBy' in entity && entity.carriedBy !== null)) {
        sprite.visible = false;
        glides.delete(entity.id);
        stopGrowing(entity.id); // his force field is gone, and its hum
        attach(shadows, entity.id, null, sprite, 0, 0);
        attach(overlays, entity.id, null, sprite, 0, 0);
        continue;
      }

      const hidden = hiddenFrom(entity, viewer());
      sprite.visible = !(hidden && isAltar(entity)); // its ring is not in the group hidden below
      entityRoot(entity.id).visible = !hidden;
      hangs.set(entity.id, hangOf(entity));
      centres.set(entity.id, bodyOf(entity));
      listen(entity);
      // Large things stand on the bottom edge of their footprint.
      const foot = footprintOf(entity);
      // A slot hangs on the hot spot its type sets in the far cell of the footprint.
      const [inX, inY] = bySpot && foot ? (hotFeet.get(kindOf(entity)) ?? [0, 0]) : [0, 0];
      const { sx, sy } = foot
        ? project(foot.x + (bySpot ? foot.w - inX : foot.w / 2), foot.y + foot.h - inY)
        : unitSpot(entity, world);
      const [hangX, hangY] = hangs.get(entity.id)!;
      const stands = foot || !bySpot || entity.kind === 'flyer' ? NOWHERE : standing(entity);
      sprite.position.set(sx + stands.x + hangX * TW, sy + stands.y + hangY * TH);
      const flying = inAir(entity);

      if (!foot) {
        const [shadeX, shadeY] = airborne(entity) ? shade(entity, -hangY) : [0, 0];
        const to = {
          x: sprite.x,
          y: sprite.y,
          shadeX: shadeX * TW,
          shadeY: shadeY * TH,
        };
        glides.set(entity.id, { from: glides.get(entity.id)?.to ?? to, to });
      }

      // A flyer is drawn over everything on the ground.
      sprite.zIndex = flying ? AIR_Z : sy;
      sprite.tint = entityTint(entity);
      // Damage does not show in how solid a unit is: the original draws the hurt and the whole alike
      // (FUN_004c2f30), and what is below half of its hit points burns.
      sprite.alpha = isGlass(entity) ? 0 : 1;
      const over = bySpot
        ? overlayOf(entity, world.tick, world, scene.guns, scene.struggles)
        : null;
      attach(overlays, entity.id, over, sprite, OVERLAY_Z, 1, ownerOf(entity));

      if (
        entity.kind === 'building'
        && entity.upgrades === MAX_UPGRADES
        && world.tick % SHIMMER_EVERY === 0
        && !hiddenFrom(entity, viewer())
      ) {
        sparkles.shimmer(sprite.position, boxOf(sprite));
      }

      const cargo = cargoOf(entity);
      const cargoZ = castBy(entity) ? CAST_Z : CARGO_Z;
      attach(cargos, entity.id, cargo, sprite, cargoZ, 1, ownerOf(heldBy(entity.id)));
      attach(cargoShadows, entity.id, shadowOf(cargo), sprite, -OVERLAY_Z, SHADOW_ALPHA);
      placeCargo(entity.id, sprite);
      startCast(entity);
      attachDisc(entity, sprite);
      const flag = flagOf(entity);
      attach(flags, entity.id, flag, sprite, FLAG_Z, 1);

      if (flag) {
        flags.get(entity.id)!.alpha = 1; // over a hidden building too
      }

      // What is not made yet throws no shadow, nor does anything while the buildings are hidden.
      const shadow = bySpot && !isRising(entity) && !look.seeThrough ? shadowOf(slot) : null;
      attach(shadows, entity.id, shadow, sprite, -OVERLAY_Z, SHADOW_ALPHA);
      displayedDepth(entity.id, sprite, flying);
    }

    for (const [id, sprite] of sprites) {
      if (!world.entities.has(id)) {
        sprite.destroy();
        sprites.delete(id);
        centres.delete(id);
        rising.delete(id);
        dropSign(id);
        dropSite(id);
        dropGlass(id);
        smoked.delete(id);
        headings.delete(id);
        glides.delete(id);
        hangs.delete(id);
        stungAt.delete(id);
        scene.aims.delete(id);
        scene.guns.delete(id);
        scene.launches.delete(id);
        scene.struggles.delete(id);
        states.delete(id);
        anchors.delete(id);
        barrels.delete(id);
        flashes.delete(id);
        casters.delete(id);

        for (const layer of [overlays, shadows, discs, cargos, cargoShadows, flags]) {
          layer.get(id)?.destroy();
          layer.delete(id);
        }

        groups.get(id)?.destroy();
        groups.delete(id);
      }
    }

    flyBolts();
    drawBarriers();
    drawTracers();

    for (const id of cooldowns.keys()) {
      if (!world.entities.has(id)) {
        cooldowns.delete(id);
      }
    }

    playEffects(world.tick);
    placements.clear();

    for (const entity of world.entities.values()) {
      placements.set(entity.id, {
        at: bodyOf(entity),
        type: kindOf(entity),
        height: sprites.get(entity.id)?.height ?? 0,
        entity,
      });
    }
  }

  /**
   * "When a Workshop creates a unit, a Storm Power Stream streaks from the Workshop to the build
   * site. When it combines with the proper Energy the unit will be created on the spot." As a unit
   * is laid, a bolt for each Energy it takes (type Manabolt, 18 cells a second, in the colour of the
   * Fury that gives it) flies straight to the site from the nearest Temples and Generators that
   * power it, two from one Temple if it comes to that (FUN_0044d910), and waits by the unit's upper
   * left corner till it is made (0x46a5b0); the Stream, a comet (comet.ts), sets off from the
   * Workshop that makes the unit (the Temple, for a Golem) or from a nearer Outpost, along the way a
   * transport would walk, found once, so a bridge that falls meanwhile does not turn it. When it
   * comes, the unit forms (`streamWay`, `workTicks`; so on the recordings of a Sun Cannon and of a
   * Golem).
   */
  const bolts: {
    sprite: Sprite;
    from: Point;
    to: Point;
    start: number;
    ticks: number;
    site: number;
    /** Where it waits once it is there. */
    rest: Point;
    there: boolean;
  }[] = [];
  /** The stream to each building site: its way in screen points with the cells walked to each. */
  const streams = new Map<number, Stream>();
  /** The costs on their way up, each from the footprint it was paid for. */
  const costs: { label: Container; y: number; start: number }[] = [];

  /** A unit has been laid: `paid` if the viewer paid for it, whose cost then rises from it. */
  function laid(id: number, paid: boolean): void {
    const unit = world.entities.get(id);

    if (unit?.kind !== 'building' && unit?.kind !== 'transport') {
      return;
    }

    if (paid) {
      const def = world.def(unit.type);
      const foot = footOf(def, unit);
      raiseCost(def.cost, foot.x + def.footX / 2, foot.y + def.footY);
    }
  }

  /** The price of a unit or a Spell sets off from this spot of the map. */
  function raiseCost(cost: number, x: number, y: number): void {
    if (cost > 0 && typeof document !== 'undefined') {
      const { sx, sy } = project(x, y);
      const label = polishG.addChild(costLabel(cost, textures));
      label.position.set(sx, sy);
      costs.push({ label, y: sy, start: world.tick });
    }
  }

  /** Note who casts a Spell. As he begins, its price rises from him for the one who has paid. */
  function startCast(entity: DeepReadonly<Entity>): void {
    const spell = castBy(entity);

    if (!spell || !('owner' in entity) || hiddenFrom(entity, viewer())) {
      casters.delete(entity.id);
      return;
    }

    if (!casters.has(entity.id) && entityTick >= 0 && entity.owner === viewer()) {
      raiseCost(world.def(spell).cost, entity.x + 1 / 2, entity.y + 1);
    }

    const { x, y } = sprites.get(entity.id)!.position;
    const beside = besideGolem(entity.id);
    casters.set(entity.id, { x: x - beside.x, y: y - beside.y });
  }

  /** Sparkles over a Workshop: once as its Upgrade ends, twice as it takes a Knowledge (seen in the
   * game). */
  function twinkle(id: number, times: number): void {
    const workshop = world.entities.get(id);
    const sprite = sprites.get(id);

    if (workshop && sprite && !hiddenFrom(workshop, viewer())) {
      for (let i = 0; i < times; i++) {
        sparkles.over(sprite.position, boxOf(sprite), i * TWINKLE_GAP);
      }
    }
  }

  function raiseCosts(): void {
    for (let i = costs.length - 1; i >= 0; i--) {
      const { label, y, start } = costs[i]!;
      const seconds = Math.max(0, presentationTick - start) / TPS;
      label.y = y - (COST_RISE * seconds * seconds) / 2;

      if (label.getGlobalPosition().y < -COST_HEIGHT * label.worldTransform.d) {
        label.destroy({ children: true });
        costs.splice(i, 1);
      }
    }
  }

  function flyBolts(): void {
    for (const unit of world.entities.values()) {
      if (!('rising' in unit) || unit.rising === 0 || streams.has(unit.id)) {
        continue;
      }

      const def = world.def(unit.type);
      const way = streamWay(world, unit);
      streams.set(unit.id, streamAlong(way ?? []));
      const foot = footOf(def, unit);
      const site = { x: foot.x + def.footX / 2, y: foot.y + def.footY / 2 };

      // What the Priest builds takes no Energy.
      if (way) {
        for (const [i, giver] of energyGivers(world, unit.owner, def, foot.x, foot.y).entries()) {
          // The unit's own point is the corner of its last cell.
          bolt(giver, site, unit.id, boltRest(foot.x + def.footX - 1, foot.y + def.footY - 1, i));
        }
      }
    }

    const made = (id: number) => {
      const unit = world.entities.get(id);
      return !unit || !isRising(unit);
    };

    for (const id of streams.keys()) {
      if (made(id)) {
        streams.delete(id);
      }
    }

    for (let i = bolts.length - 1; i >= 0; i--) {
      if (made(bolts[i]!.site)) {
        bolts[i]!.sprite.destroy();
        bolts.splice(i, 1);
      }
    }
  }

  /** Where the right edge of the i-th bolt stands by a unit: one above another a step to the left,
   * and the third to their right. */
  function boltRest(x: number, y: number, i: number): Point {
    const { sx, sy } = project(x, y);
    return i === 2
      ? { x: sx, y: sy - BOLT_STEP }
      : { x: sx - BOLT_STEP, y: sy - (i + 1) * BOLT_STEP };
  }

  /** One Manabolt from a building to the middle of a site, in cells. */
  function bolt(from: DeepReadonly<Building>, to: Point, site: number, rest: Point): void {
    const fury = world.def(from.type).theme ?? 'sun';
    const texture = textures.get(`slot:manabolt:${MANA_BOLTS[fury]}`);
    const spot = texture && hotSpots.get(texture);

    if (!texture || !spot) {
      return;
    }

    const a = project(from.x + from.fx / 2, from.y + from.fy / 2);
    const b = project(to.x, to.y);
    const cells = Math.hypot(from.x + from.fx / 2 - to.x, from.y + from.fy / 2 - to.y);
    const ticks = Math.max(1, Math.round((cells / BOLT_SPEED) * TPS));
    const sprite = entityLayer.addChild(new Sprite(texture));
    sprite.anchor.set(spot.x, spot.y);
    sprite.zIndex = AIR_Z;
    bolts.push({
      sprite,
      from: { x: a.sx, y: a.sy },
      to: { x: b.sx, y: b.sy },
      start: world.tick,
      ticks,
      site,
      rest: { x: rest.x - (1 - spot.x) * texture.width, y: rest.y },
      there: false,
    });
    sounds.play('influenceicon', { x: a.sx, y: a.sy });
  }

  /** A stream that sets off now along a way in cells. */
  function streamAlong(way: readonly (readonly [number, number])[]): Stream {
    const points: Point[] = [];
    const cells: number[] = [];
    let run = 0;

    for (const [i, [x, y]] of way.entries()) {
      const [px, py] = way[i - 1] ?? [x, y];
      const [nx, ny] = way[i + 1] ?? [x, y];
      run += Math.hypot(x - px, y - py);
      const ahead = i > 0 && i + 1 < way.length && nx - x === x - px && ny - y === y - py;

      if (!ahead) {
        const at = project(x, y);
        points.push({ x: at.sx, y: at.sy - STREAM_LIFT });
        cells.push(run);
      }
    }

    return { points, cells, start: world.tick, comet: new Comet(), passed: 1 };
  }

  /** The Storm Power on its way to a site, until it is there. */
  function drawStream(stream: Stream, now: number): void {
    const { points, cells, start, comet } = stream;
    const seconds = (now - start) / TPS;
    const cellsRun = seconds * STREAM_SPEED;

    if (points.length < 2 || cellsRun >= cells.at(-1)!) {
      return;
    }

    // It is heard at each turn of its way (FUN_004aeee0).
    for (; cells[stream.passed]! <= cellsRun; stream.passed++) {
      sounds.unit('teleporteffect', 'active', points[stream.passed]!);
    }

    const headAt = (at: number) => pointAt(points, cells, at * STREAM_SPEED);
    const head = headAt(seconds);

    for (const { x, y, left } of comet.tails(seconds, headAt)) {
      const color = Math.min(RAMP.length - 1, Math.floor(left * RAMP.length));
      streamBatches[color]!.segment(x, y, head.x, head.y, 1);
    }
  }

  /** Runs of frames played once at a place: explosions, the mark of a Spell. */
  const bursts: (Burst & { at: Point; z: number; start: number; sprite?: Sprite })[] = [];

  function burst(run: Burst, at: Point, z: number): void {
    const seconds = run.seconds + Math.random() * (run.spread ?? 0);
    bursts.push({ ...run, seconds, at: { x: at.x, y: at.y }, z, start: world.tick });
  }

  /** Show the frame of each run at the time `now`, in ticks. */
  function playEffects(now: number): void {
    for (let i = bursts.length - 1; i >= 0; i--) {
      const effect = bursts[i]!;
      const frame = burstFrame(effect, effect.seconds, (now - effect.start) / TPS);
      const texture =
        frame === null ? undefined : textures.get(`slot:${effect.type}:${effect.first + frame}`);
      const spot = texture && hotSpots.get(texture);

      if (!texture || !spot) {
        effect.sprite?.destroy();
        bursts.splice(i, 1);
        continue;
      }

      effect.sprite ??= entityLayer.addChild(new Sprite(texture));
      effect.sprite.texture = texture;
      effect.sprite.anchor.set(spot.x, spot.y);
      effect.sprite.position.set(effect.at.x, effect.at.y);
      effect.sprite.zIndex = effect.z;
    }
  }

  /** Show what a Spell does: its mark on every unit in its range, or a blast at the caster. */
  function cast(caster: number, spell: string): void {
    const by = world.entities.get(caster) ?? placements.get(caster)?.entity;
    const show = SPELL_BURSTS[spell];
    const range = world.defs.get(spell)?.range ?? 0;

    if (!by || !show) {
      return;
    }

    if (show.here) {
      burst(show.here, bodyOf(by), AIR_Z);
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
        burst(show.each, bodyOf(e), AIR_Z);
      }

      if (show.bolt && !flying) {
        const at = bodyOf(e);
        beam(
          show.bolt === 'sky' ? { x: at.x, y: at.y - SKY_BOLT } : bodyOf(by),
          at,
          'thundercrack',
          SPELL_BOLT_LIFE,
        );
      }
    }
  }

  /**
   * The field between every two posts joined into a barrier, a picture a cell. A Sun Barricade's
   * is a Force Field cell, north-south or east-west (fence.cpp, FUN_00464660); an Acid
   * Barricade's a cell of the range type, its five frames turning every 0.5 s (RainFenceProcess).
   * An Arc Spire has no standing field: its pulse is a bolt from post to post.
   */
  function drawBarriers(): void {
    for (const field of fields.splice(0)) {
      field.destroy();
    }

    for (const { from, to } of barriers(world)) {
      const a = sprites.get(from.id);
      const b = sprites.get(to.id);
      const pulsed =
        from.type === 'thunderfence' && from.cooldown > (cooldowns.get(from.id) ?? Infinity);

      if (a && b && pulsed) {
        beam({ x: a.x, y: a.y - a.height / 2 }, { x: b.x, y: b.y - b.height / 2 });
      }

      const along = from.x === to.x ? 'y' : 'x';
      const slot = FIELD_SLOTS[from.type]?.(along, world.tick);

      if (slot === undefined) {
        continue;
      }

      const [x0, y0] =
        along === 'x'
          ? [from.x + from.fx, from.y + (from.fy >> 1)]
          : [from.x + (from.fx >> 1), from.y + from.fy];
      const end = along === 'x' ? to.x : to.y;

      for (let at = along === 'x' ? x0 : y0; at < end; at++) {
        const [x, y] = along === 'x' ? [at, y0] : [x0, at];
        const texture = frameOf(slot, from.owner);
        const spot = texture && hotSpots.get(texture);

        if (texture && spot) {
          const cell = new Sprite(texture);
          cell.anchor.set(spot.x, spot.y);
          const { sx, sy } = project(x, y);
          cell.position.set(sx + TW - 1, sy + TH - 1);
          fieldLayer.addChild(cell);
          fields.push(cell);
        }
      }
    }
  }

  /** Missiles on their way, and the bolts of lightning that are simply there for a moment. */
  const missiles: {
    sprite: Sprite;
    shooter: string;
    from: Point;
    to: Point;
    start: number;
    ticks: number;
    blocked: boolean;
  }[] = [];
  const fields: Sprite[] = [];
  const smokes: Smoke[] = [];
  /** The tick each Ice Cannon last blew smoke, so that a burst of four shots blows it once. */
  const smoked = new Map<number, number>();
  // The fields of barriers stand over the units, as zoFLARES does.
  const fieldLayer = barsLayer.addChild(new Container());
  const strikes: Bolt[] = [];
  // Over every unit, as the bolt of a Vander Tower is: with the bars, above the entities.
  const strikeG = barsLayer.addChild(new Graphics());
  /**
   * A Sun Cannon's shells: no picture, but a fiery tail of sparks (FieryTail of netstorm.game)
   * along their way, and the small explosion where they land.
   */
  const shells: { from: Point; to: Point; start: number; land: number; blocked: boolean }[] = [];
  /** Shots fired whose missile has yet to leave the gun. */
  const launches: {
    shooter: string;
    from: Point;
    to: Point;
    flight: number | undefined;
    leave: number;
    blocked: boolean;
  }[] = [];

  /** Show the shot of everything that fired this tick. A gun's missile takes as long as the
   * simulation's, so it lands on the tick its damage is dealt. */
  function drawTracers(): void {
    const shooters = new Map<number, DeepReadonly<Entity>>();

    for (const [id, previous] of placements) {
      shooters.set(id, previous.entity);
    }

    for (const [id, entity] of world.entities) {
      shooters.set(id, entity);
    }

    for (const entity of shooters.values()) {
      if (entity.kind !== 'building' && entity.kind !== 'flyer') {
        continue;
      }

      // A cooldown that merely stands still is not a shot: a building brought down by an explosion
      // waits a tick with its cooldown frozen. Nor is one that counts till the next look for a target.
      const fired =
        entity.target !== null && entity.cooldown > (cooldowns.get(entity.id) ?? Infinity);
      cooldowns.set(entity.id, entity.cooldown);
      const bomber = entity.kind === 'flyer' && entity.type in MISSILES;

      if (entity.kind === 'flyer' && !bomber) {
        // A Man o' War throws nothing: it is heard, and seen, to strike.
        if (fired && entity.type === MAN_O_WAR && entity.target !== null) {
          stungAt.set(entity.id, world.tick);
          sounds.unit(entity.type, 'fire', bodyOf(entity));
        }

        continue;
      }

      const from = sprites.get(entity.id);
      const previous = placements.get(entity.id);
      const aim = entity.target === null ? undefined : world.entities.get(entity.target);

      // A bomb falls straight down, onto the ground under the bomber's own place over the target.
      const [asideX, asideY] = bomber ? apart(entity) : [0, 0];
      const under = {
        x: middle(entity, world).x + asideX * TW,
        y: middle(entity, world).y + asideY * TH,
      };
      let endpoint = aim ? bodyOf(aim) : placements.get(entity.target ?? -1)?.at;

      if (bomber) {
        endpoint = under;
      }

      if (!fired || (!from && !previous) || !endpoint) {
        continue;
      }

      // A gun's missile leaves from the launch point of the frame it fires on, from the hot spot
      // its frames are drawn at; a Whirligig drops its bomb from where it hangs.
      const muzzle = entity.kind === 'building' && from ? muzzleOf(entity, from) : null;
      const start =
        muzzle
        ?? (bomber
          ? { x: under.x, y: under.y - BOMB_DROP }
          : {
              x: middle(entity, world).x,
              y: (from?.y ?? previous!.at.y) - (from?.height ?? previous!.height) * TRACER_LIFT,
            });
      // The shot this gun fired this tick: its copy of the gun has the cooldown it has now. A Sun
      // Cannon's cooldown also goes up as it starts to turn, with no shot.
      let shot: (typeof world.shots)[number] | undefined;

      for (const sent of world.shots) {
        if (sent.gun.id === entity.id && !sent.ricochet && sent.gun.cooldown === entity.cooldown) {
          shot = sent;
        }
      }

      if (!shot && !bomber && !LIGHTNING_GUNS.has(entity.type)) {
        continue;
      }

      const cannon = entity.kind === 'building' && world.def(entity.type).group === 'cannon';

      if (shot) {
        const target = aim ?? placements.get(shot.target)?.entity;
        // A shot into a hostile force field flies to the cell where it meets the field.
        const foot = !shot.blocked && target ? footprintOf(target) : null;
        const [w, h] = [foot?.w ?? 1, foot?.h ?? 1];
        // A cannon's missile stops at the near side of its target, where it touches it.
        const [px, py] = nearSide(
          shot.x,
          shot.y,
          w,
          h,
          cannon && entity.kind === 'building' ? entity.facing : -1,
        );
        const point = project(px, py);
        // At something in the air it goes up to it.
        const up = target && !shot.blocked ? middle(target, world).y - bodyOf(target).y : 0;
        endpoint = { x: point.sx, y: point.sy - up };
      }

      // An Ice Cannon blows smoke out of its muzzle as its burst begins (Smoke, FUN_004d6e30).
      if (
        entity.kind === 'building'
        && entity.type === 'raincannon'
        && world.tick - (smoked.get(entity.id) ?? -Infinity) > SMOKE_GAP
      ) {
        smoked.set(entity.id, world.tick);
        smokes.push(makeSmoke(start.x, start.y));
      }

      // A cannon fires along its barrel, not at the middle of its target.
      if (cannon && entity.kind === 'building') {
        endpoint = alongBarrel(start, endpoint, entity.facing);
      }

      // A Thunder Cannon charges, and a Disc Thrower spins, before its missile leaves.
      launches.push({
        shooter: entity.type,
        from: start,
        to: endpoint,
        flight: shot ? shot.land - shot.leave : undefined,
        leave: shot?.leave ?? world.tick,
        blocked: shot?.blocked ?? false,
      });
    }

    for (let i = 0; i < launches.length; ) {
      const launch = launches[i]!;

      if (launch.leave > world.tick) {
        i++;
        continue;
      }

      launches.splice(i, 1);
      shoot(launch.shooter, launch.from, launch.to, launch.flight, launch.blocked);
    }

    fly();
  }

  /** Send off what a shooter throws: its missile, a bolt of lightning, or a plain streak. `flight`
   * is the ticks the simulation gives the missile; a bomb works its own out. */
  function shoot(shooter: string, from: Point, to: Point, flight?: number, blocked = false): void {
    sounds.unit(shooter, 'fire', from);

    const missile = MISSILES[shooter];
    const first = missile ? textures.get(`slot:${missile.type}:0`) : undefined;

    if (missile && first) {
      const far = Math.hypot(to.x - from.x, to.y - from.y);
      // A missile may have a sound of its own for leaving and for landing (its .type file).
      sounds.unit(missile.type, 'fire', from);
      const sprite = entityLayer.addChild(new Sprite(first));
      sprite.zIndex = AIR_Z;
      // The speed is in cells; a cell is TW pixels wide. A bomb takes at least its six frames.
      const ticks =
        flight
        || Math.max(
          missile.blast ? missile.frames : 1,
          Math.round((far / TW / missileSpeed(shooter)) * TPS),
        );
      missiles.push({ sprite, shooter, from, to, start: world.tick, ticks, blocked });
      return;
    }

    if (shooter === 'thunderarcher') {
      beam(from, to, 'shortzap');
      return;
    }

    if (shooter === 'suncannon') {
      const far = Math.hypot(to.x - from.x, to.y - from.y);
      const ticks = flight || Math.max(1, Math.round((far / TW / missileSpeed(shooter)) * TPS));
      shells.push({ from, to, start: world.tick, land: world.tick + ticks, blocked });
      // Ten sparks where it leaves, then two at each step of the way (FUN_004672d0).
      throwTail(from, SHELL_SPARKS_AT_START);
    }
  }

  /**
   * Where a gun's missile leaves: the hot spot its frames hang on plus the launch point of the
   * frame it fires on (Missile.cpp). The Vander Tower's lightning starts 76 pixels over its hot
   * spot (FUN_0048dcb0). The Disc Thrower throws from where its disc sits on the arm, moved by its
   * hot foot in pixels, (1, 5), as FUN_00482870 leaves it.
   */
  function muzzleOf(b: DeepReadonly<Building>, sprite: Sprite | Graphics): Point | null {
    if (!(sprite instanceof Sprite) || !hotSpots.get(sprite.texture)) {
      return null;
    }

    if (b.type === 'thunderarcher') {
      return { x: sprite.x, y: sprite.y - VANDER_BOLT_LIFT };
    }

    const slot = shotFrame(b, scene.guns);
    const point = slot === null ? undefined : MUZZLES[b.type]?.[slot];

    if (!point) {
      return null;
    }

    const [footX, footY] = b.type === 'sunarcher' ? (hotFeet.get(b.type) ?? [0, 0]) : [0, 0];
    return {
      x: sprite.x + point[0] + Math.trunc(footX * TW),
      y: sprite.y + point[1] + Math.trunc(footY * TH),
    };
  }

  /** The Disc Thrower's disc, drawn where it sits on the arm until it is thrown (FUN_004827d0). */
  /** The sign of the rune being warded, over the ring and under the horns. */
  const signs = new Map<number, Sprite>();

  function drawSign(entity: DeepReadonly<Building>, ring: Sprite, dt: number): void {
    const sign = signOn(entity, world);
    const texture = sign ? textures.get(`slot:${sign.slot[0]}:${sign.slot[1]}`) : undefined;
    const spot = texture && hotSpots.get(texture);
    let sprite = signs.get(entity.id);

    if (!sign || !texture || !spot) {
      if (sprite) {
        dropSign(entity.id);
      }

      return;
    }

    if (!sprite) {
      sprite = new Sprite(texture);
      floorRoot().addChild(sprite);
      signs.set(entity.id, sprite);
    }

    sprite.anchor.set(spot.x, spot.y);
    sprite.position.set(ring.x + sign.at[0], ring.y + sign.at[1]);
    sprite.zIndex = ring.zIndex + OVERLAY_Z / 2;
    grow(entity.id, sprite, dt, sign.share, ON_PLATE);
  }

  function dropSign(id: number): void {
    signs.get(id)?.destroy();
    signs.delete(id);
    stopGrowing(id);
  }

  function attachDisc(entity: DeepReadonly<Entity>, under: Sprite | Graphics): void {
    const slot = entity.kind === 'building' ? discOnArm(entity, scene.guns, world.tick) : null;
    const point = slot === null ? undefined : MUZZLES.sunarcher?.[slot];
    const texture = textures.get(`slot:sundisc:${DISC_FRAME}`);
    const spot = texture && hotSpots.get(texture);
    let disc = discs.get(entity.id);

    if (!point || !texture || !spot) {
      if (disc) {
        disc.visible = false;
      }

      return;
    }

    if (!disc) {
      disc = new Sprite(texture);
      entityRoot(entity.id).addChild(disc);
      discs.set(entity.id, disc);
    }

    disc.anchor.set(spot.x, spot.y);
    disc.position.set(under.x + point[0], under.y + point[1]);
    disc.zIndex = under.zIndex + OVERLAY_Z * 2;
    disc.alpha = under.alpha;
    disc.visible = true;
  }

  /** Sparks of a Sun Cannon's tail, thrown within three pixels of a point. */
  function throwTail(at: Point, count: number): void {
    for (let n = 0; n < count; n++) {
      sparks.push({
        x: at.x + (Math.random() * 2 - 1) * TAIL_SPREAD,
        y: at.y + (Math.random() * 2 - 1) * TAIL_SPREAD,
        life: TAIL_LIFE,
      });
    }
  }

  /** A bolt of lightning between two points, built as the original builds it (lightning.ts). */
  function beam(from: Point, to: Point, sound = 'thundercrack', life = BOLT_LIFE): void {
    if (from.x === to.x && from.y === to.y) {
      return;
    }

    sounds.play(sound, to);
    strikes.push(makeBolt(from, to, presentationTick, life));
  }

  /** Lightning strikes one who is given a Spell, straight down from the top of the screen
   * (carrier.cpp, FUN_0042b7a0). */
  function strikeDown(id: number): void {
    const unit = world.entities.get(id);

    if (unit && !hiddenFrom(unit, viewer())) {
      const { sx, sy } = unitSpot(unit, world);
      const top = strikeG.toLocal({ x: 0, y: 0 }).y;
      beam(
        { x: sx, y: Math.min(top, sy - SKY_BOLT) },
        { x: sx, y: sy },
        undefined,
        SPELL_BOLT_LIFE,
      );
    }
  }

  /** The bolts of lightning, trembling, and gone when their points are. */
  function drawStrikes(dt: number): void {
    strikeG.clear();

    for (let i = strikes.length - 1; i >= 0; i--) {
      const strike = strikes[i]!;

      if (presentationTick >= strike.start + strike.life + 1) {
        strikes.splice(i, 1);
        continue;
      }

      const lines = boltLines(strike, presentationTick);
      tremble(strike, dt);

      for (const edge of [true, false]) {
        for (const line of lines.filter((l) => l.edge === edge)) {
          strikeG.moveTo(line.x0, line.y0).lineTo(line.x1, line.y1);
        }

        strikeG.stroke({ color: edge ? BOLT_EDGE : BOLT_CORE, width: 1 });
      }
    }
  }

  function fly(): void {
    for (let i = missiles.length - 1; i >= 0; i--) {
      const { sprite, shooter, from, to, start, ticks, blocked } = missiles[i]!;
      const done = (world.tick - start) / ticks;
      // Its bearing is taken on the board, whose cells are not square on the screen.
      const slot = missileSlot(shooter, (to.x - from.x) / TW, (to.y - from.y) / TH, world.tick);
      const texture = textures.get(`slot:${MISSILES[shooter]!.type}:${slot}`);
      const spot = texture && hotSpots.get(texture);

      if (done >= 1 && blocked) {
        // A shot spent on a Sun Barricade's field ends in a puff of dust (anim.type, group C).
        burst(FIELD_PUFF, to, AIR_Z);
        sounds.play('sunfenceimpact', to);
        sprite.destroy();
        missiles.splice(i, 1);
        continue;
      }

      if (done >= 1 || !texture || !spot) {
        const blast = MISSILES[shooter]!.blast;
        sounds.unit(MISSILES[shooter]!.type, 'impact', to);
        // The game picks one of the Ice Cannon's impact sounds at random; here by the tick.
        sounds.play(
          shooter === 'raincannon' ? `icecannonimpact${1 + (world.tick % ICE_IMPACTS)}` : undefined,
          to,
        );

        // A bomb ends in its own blast; any other missile in the explosion of its impact.
        if (done >= 1) {
          // It lies on the ground, under every unit there (seen in the game).
          burst(blast ?? impactOf(shooter), to, blast ? FLOOR_Z : AIR_Z);
          nimbians.scorch(to);
        }

        sprite.destroy();
        missiles.splice(i, 1);
        continue;
      }

      sprite.texture = texture;
      sprite.anchor.set(spot.x, spot.y);
      sprite.position.set(from.x + (to.x - from.x) * done, from.y + (to.y - from.y) * done);
    }

    for (let i = shells.length - 1; i >= 0; i--) {
      const shell = shells[i]!;

      if (world.tick >= shell.land) {
        burst(shell.blocked ? FIELD_PUFF : SHELL_BURST, shell.to, AIR_Z);
        sounds.play(shell.blocked ? 'sunfenceimpact' : 'impact', shell.to);

        if (!shell.blocked) {
          nimbians.scorch(shell.to);
        }

        shells.splice(i, 1);
      }
    }
  }

  /** Play the explosion of a unit where it stands; call before the next sync removes it. */
  /** An Ice Cannon shot that splintered: its ricochet flies on from the unit hit to the next. */
  function ricochet(hit: number, to: number): void {
    const from = centres.get(hit);
    const at = centres.get(to);

    if (from && at) {
      shoot('raincannon', from, at);
    }
  }

  function explode(id: number): void {
    const target = sprites.get(id);
    const at = centres.get(id);

    if (target && at) {
      blast(id, target, at);
      catchFire(id);
      breakUp(target, false);
      abandon(id);
    }
  }

  /** The people of a unit that is destroyed or salvaged get out. */
  function abandon(id: number): void {
    const unit = placements.get(id)?.entity;

    if (unit) {
      nimbians.leave(unit);
    }
  }

  /** What the explosion of a unit that goes off reaches ("a chain reaction") flares up too. */
  function catchFire(id: number): void {
    const unit = placements.get(id)?.entity;

    if (unit?.kind !== 'building' || !blastDamage(world.def(unit.type), unit.hpMax)) {
      return;
    }

    for (const { entity } of placements.values()) {
      if (entity.id !== id && 'hp' in entity && inBlast(world, unit, entity)) {
        burst(CAUGHT_BURST, bodyOf(entity), AIR_Z);
      }
    }
  }

  /** A Generator melts down: it is gone in three large explosions about it, and each enemy unit in
   * reach flares up (FUN_0041f070). */
  function meltdown(id: number): void {
    const unit = placements.get(id)?.entity;
    const at = centres.get(id);

    if (unit?.kind !== 'building' || !at) {
      return;
    }

    for (const [dx, dy] of MELTDOWN_BURSTS) {
      burst(
        DEATH_BURST,
        { x: at.x + dx * MELTDOWN_REACH * TW, y: at.y + dy * MELTDOWN_REACH * TH },
        AIR_Z,
      );
    }

    for (const { entity } of placements.values()) {
      if ('hp' in entity && inMeltdown(world, unit, entity)) {
        burst(CAUGHT_BURST, bodyOf(entity), AIR_Z);
      }
    }

    sounds.play('whirligigfire', at);
    abandon(id);
  }

  function blast(id: number, target: Sprite | Graphics, at: Point): void {
    burst(DEATH_BURST, at, (groups.get(id)?.zIndex ?? target.zIndex) + 1);
    nimbians.scorch(at);
    sounds.play('explosion', at);
  }

  /** The end of a Sacrifice: the Altar blows up. The frames of the Sacrifice have come round to the
   * first, so what flies apart is the horns with the captive between them, and the ring is just gone
   * (dais.cpp, FUN_00455fd0). Call before the next sync removes it. An Altar that is Upgraded
   * instead stays. */
  function sacrificed(id: number): void {
    const ring = sprites.get(id);
    const at = centres.get(id);
    const horns = frameOf(['altar', SACRIFICE.first], ownerOf(placements.get(id)?.entity));
    const spot = horns && hotSpots.get(horns);

    if (!ring || !at || world.entities.has(id)) {
      return;
    }

    blast(id, ring, at);

    if (spot) {
      shatter(pieces, horns, ring.x - spot.x * horns.width, ring.y - spot.y * horns.height, false);
    }
  }

  /** A cell of bridge that falls rains down in the pixels of the piece that was drawn there (Fall);
   * `bridgeFall.wav` is the event's. Call before the ground is drawn anew. */
  function fell(cell: { x: number; y: number }): void {
    const plank = planks.get(cell.y * W + cell.x);
    const hang = plank && hotSpots.get(plank);

    if (plank && hang) {
      const { sx, sy } = project(cell.x, cell.y);
      crumble(
        pieces,
        plank,
        sx + TW - 1 - hang.x * plank.width,
        sy + BRIDGE_DROP - hang.y * plank.height,
      );
    }
  }

  /** The islet under a unit laid off a bridge rains down with it, cell by cell (IslandDropper). */
  function isletFell(rect: { x: number; y: number; w: number; h: number }): void {
    const rock = textures.get(`ground:neutral:${GROUND_FRAMES[0]}`);

    if (!rock) {
      return;
    }

    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        const { sx, sy } = project(x, y);
        crumble(pieces, rock, sx, sy);
      }
    }
  }

  /** A salvaged unit crumbles away (Collapse). */
  function collapse(id: number): void {
    const target = sprites.get(id);

    if (target) {
      breakUp(target, true);
      abandon(id);
    }
  }

  /** A unit goes in the acid between two posts: its pixels are drawn to them. No one gets out. */
  function dissolved(id: number, from: number, to: number): void {
    const target = sprites.get(id);
    const [first, last] = [from, to].map((post) => placements.get(post)?.entity);

    if (!(target instanceof Sprite) || first?.kind !== 'building' || last?.kind !== 'building') {
      return;
    }

    const corner = (b: DeepReadonly<Building>) => {
      const { sx, sy } = project(b.x + b.fx, b.y + b.fy);
      return { x: sx, y: sy };
    };

    dissolve(
      pieces,
      target.texture,
      target.x - target.anchor.x * target.width,
      target.y - target.anchor.y * target.height,
      { posts: [corner(first), corner(last)], level: first.y === last.y },
    );
  }

  function breakUp(sprite: Sprite | Graphics, falls: boolean): void {
    if (sprite instanceof Sprite) {
      shatter(
        pieces,
        sprite.texture,
        sprite.x - sprite.anchor.x * sprite.width,
        sprite.y - sprite.anchor.y * sprite.height,
        falls,
      );
    }
  }

  let terrainRevision = -1;
  let entityTick = -1;

  function capture(): void {
    if (entityTick !== world.tick) {
      syncEntities();
      tendLights();
      entityTick = world.tick;
    }
  }

  return {
    explode,
    meltdown,
    sacrificed,
    flash,
    collapse,
    dissolved,
    fell,
    isletFell,
    ricochet,
    cast,
    placed,
    laid,
    twinkle,
    strikeDown,
    capture,
    resetTime() {
      timeline.reset();
    },
    inspect() {
      return {
        tick: entityTick,
        presentationTick,
        missiles: missiles.map((effect) => ({
          start: effect.start,
          land: effect.start + effect.ticks,
          x: effect.sprite.x,
          y: effect.sprite.y,
          from: { ...effect.from },
          to: { ...effect.to },
        })),
        bursts: bursts.map((effect) => ({
          type: effect.type,
          first: effect.first,
          start: effect.start,
          expires: effect.start + effect.frames * effect.seconds * TPS,
          initialized: effect.sprite !== undefined,
        })),
        bolts: bolts.length,
        streams: streams.size,
        beams: strikes.length,
        nimbians: nimbians.count,
        accents: placementsAccent.length,
      };
    },
    /** The middle of the ground under a unit that moves, in pixels of the map. */
    spotOf(id: number): Point | null {
      const [sprite, unit] = [sprites.get(id), world.entities.get(id)];

      if (!sprite?.visible || !unit) {
        return null;
      }

      const stands = standing(unit);
      const foot = unit.kind === 'transport' ? footOf(world.def(unit.type), unit) : unit;
      const up = hangs.get(id)?.[1] ?? 0;
      return {
        x: sprite.x - stands.x - ((unit.x - foot.x) * TW) / 2,
        y: sprite.y - stands.y - ((unit.y - foot.y) * TH) / 2 - up * TH,
      };
    },
    /** The cell of the map a unit was on when it last stood. */
    placeOf(id: number): Point | undefined {
      const unit = placements.get(id)?.entity;
      return unit && { x: unit.x, y: unit.y };
    },
    /** Draw the map anew at once, as for another side's eyes: even while the game is paused. */
    repaint() {
      terrainRevision = -1;
      entityTick = -1;
    },
    /** `alpha`: how far the time is between the last tick and the next (FixedStepClock.alpha). */
    sync(alpha = 1) {
      if (terrainRevision !== world.terrainRevision) {
        drawTerrain(terrainRevision < 0);
        terrainRevision = world.terrainRevision;
      }

      capture();
      presentationTick = timeline.sample(world.tick, alpha);
      // Tenths of a second since the last frame, which is what a tick is.
      const dt = Math.max(0, Math.min(MAX_SPARK_STEP, presentationTick - sparkTick));
      sparkTick = presentationTick;
      rise(sparks, dt);
      scatter(pieces, dt);

      for (let i = smokes.length - 1; i >= 0; i--) {
        if (!blow(smokes[i]!, dt)) {
          smokes.splice(i, 1);
        }
      }

      drawStrikes(dt);
      playEffects(presentationTick);
      nimbians.advance(dt / TPS, (streak, x, y) => burn(sparks, streak, x, y, dt));

      for (const { from, to, start, land } of shells) {
        const done = Math.min(1, Math.max(0, (presentationTick - start) / (land - start)));
        throwTail(
          { x: from.x + (to.x - from.x) * done, y: from.y + (to.y - from.y) * done },
          Math.round(dt * TAIL_PER_TENTH),
        );
      }

      const poseAlpha = Math.min(1, presentationTick - world.tick);

      for (const [id, { from, to }] of glides) {
        const sprite = sprites.get(id);

        if (!sprite?.visible) {
          continue;
        }

        sprite.position.set(
          from.x + (to.x - from.x) * poseAlpha,
          from.y + (to.y - from.y) * poseAlpha,
        );
        overlays.get(id)?.position.copyFrom(sprite.position);
        shadows
          .get(id)
          ?.position.set(
            sprite.x + from.shadeX + (to.shadeX - from.shadeX) * poseAlpha,
            sprite.y + from.shadeY + (to.shadeY - from.shadeY) * poseAlpha,
          );
        placeCargo(id, sprite);
        const entity = world.entities.get(id);
        displayedDepth(id, sprite, entity !== undefined && inAir(entity));
      }

      for (const entity of world.entities.values()) {
        const sprite = sprites.get(entity.id);

        if (!sprite?.visible || hiddenFrom(entity, viewer())) {
          continue;
        }

        sprite.tint = entityTint(entity);
        throwSparks(entity, sprite, dt);

        if (
          entity.kind === 'building'
          && entity.type === 'raincannon'
          && entity.rising === 0
          && sprite instanceof Sprite
        ) {
          const texture = textures.get(
            `slot:raincannon:${iceCannonSlot(entity, presentationTick)}`,
          );
          const spot = texture && hotSpots.get(texture);

          if (texture && spot) {
            sprite.texture = texture;
            sprite.anchor.set(spot.x, spot.y);
          }
        }

        if ('rising' in entity && entity.rising > 0 && sprite instanceof Sprite) {
          const whole = workTicks(world.def(entity.type));
          const waits = entity.kind === 'building' && entity.builder !== null;
          drawSite(entity.id, sprite);

          // Until the Priest is there, or the Storm Power Stream, the site is the shape alone.
          if (!waits && entity.rising <= whole) {
            const style = whole > TPS ? undefined : FAST;
            grow(entity.id, sprite, dt, 1 - entity.rising / whole, style);
          } else {
            sprite.alpha = 0;
          }
        } else {
          dropSite(entity.id);
        }

        const next = overlays.get(entity.id);

        if (
          entity.kind === 'building'
          && isUpgrading(entity)
          && next?.visible
          && !isGlass(entity)
        ) {
          grow(entity.id, next, dt, 1 - entity.upgrading / (UPGRADE_SECONDS * TPS), ON_PLATE);
        }

        if (isAltar(entity) && sprite instanceof Sprite) {
          drawSign(entity, sprite, dt);
        }

        // So do the plumes of geysers and what whirls over a Temple.
        const run = clockSlots(entity, presentationTick, world);

        if (run?.body && sprite instanceof Sprite) {
          retexture(sprite, run.body);
        }

        const whirl = run?.over && overlays.get(entity.id);

        if (whirl instanceof Sprite) {
          retexture(whirl, run!.over!, ownerOf(entity));
        }

        // A flyer's frames run by the clock, faster than the steps for a Whirligig.
        if (entity.kind === 'flyer' && sprite instanceof Sprite) {
          const slot: [string, number] = [
            entity.type,
            flyerSlot(entity.type, entity.id, presentationTick, stungAt.get(entity.id)),
          ];
          retexture(sprite, slot, entity.owner);
          const shadow = shadows.get(entity.id);
          const under = shadowOf(slot);

          if (shadow instanceof Sprite && under) {
            retexture(shadow, under);
          }
        }

        if (sprite instanceof Sprite) {
          drawGlass(entity, sprite);
        }
      }

      markSelected();
      drawSparks();
      raiseCosts();
      sparkles.advance(casters, dt);

      for (const effect of [...missiles, ...bolts]) {
        // Current-tick projectile interpolation: endpoints are never extrapolated. Removal and
        // impact remain tick-owned, unlike the adjacent-sample (one-tick-latent) entity pose.
        const done = progress(presentationTick, effect.start, effect.ticks);
        effect.sprite.position.set(
          effect.from.x + (effect.to.x - effect.from.x) * done,
          effect.from.y + (effect.to.y - effect.from.y) * done,
        );
      }

      for (const effect of bolts) {
        if (presentationTick < effect.start + effect.ticks) {
          continue;
        }

        effect.sprite.position.copyFrom(effect.rest);

        if (!effect.there) {
          effect.there = true;
          sounds.play('suncannonraiselower5', effect.rest);
        }
      }

      for (const batch of streamBatches) {
        batch.begin();
      }

      for (const stream of streams.values()) {
        drawStream(stream, presentationTick);
      }

      for (const batch of streamBatches) {
        batch.finish();
      }

      for (let i = placementsAccent.length - 1; i >= 0; i--) {
        const accent = placementsAccent[i]!;
        const done = progress(presentationTick, accent.start, PLACE_TICKS);
        const gone =
          accent.entity === undefined
            ? !isBridge(world.terrain[world.at(accent.x, accent.y)]!)
            : !world.entities.has(accent.entity);

        if (done >= 1 || gone) {
          accent.graphic?.destroy();
          placementsAccent.splice(i, 1);
          continue;
        }

        if (!accent.graphic) {
          const { sx, sy } = project(accent.x, accent.y);
          accent.graphic = polishG
            .addChild(new Graphics())
            .rect(sx, sy, accent.w * TW, accent.h * TH)
            .stroke({ color: PLACED_COLOR, width: 1 });
        }

        accent.graphic.alpha = 1 - easeOut(done);
      }
    },
  };
}

/** The middle of what an entity stands on, in screen pixels. */
function middle(entity: DeepReadonly<Entity>, world: WorldView): Point {
  const foot = footprintOf(entity);
  const at = foot ? project(foot.x + foot.w / 2, foot.y + foot.h / 2) : unitSpot(entity, world);
  return { x: at.sx, y: at.sy };
}

/** A flyer's place, in hundredths of a cell, on the board. */
function flyerSpot(px: number, py: number): Point {
  const { sx, sy } = project(px / FLYER_SCALE, py / FLYER_SCALE);
  return { x: sx, y: sy };
}

/** Where a unit of one cell is drawn: a flyer at its exact place, the rest mid-cell. */
function unitSpot(entity: DeepReadonly<Entity>, world: WorldView): { sx: number; sy: number } {
  if (entity.kind === 'flyer') {
    const { x, y } = flyerSpot(entity.px, entity.py);
    return { sx: x, sy: y };
  }

  // A walker is drawn on its way to the next cell of its path, as far as its move has come.
  const [nx, ny] = ('path' in entity && entity.path[0]) || [entity.x, entity.y];
  const share =
    'path' in entity
      ? stepShare(entity, world.def(entity.kind === 'transport' ? entity.type : 'priest'))
      : 0;
  return project(
    entity.x + (nx - entity.x) * share + CELL_CENTER,
    entity.y + (ny - entity.y) * share + CELL_CENTER,
  );
}

/** Cells a building or a geyser's islet covers; the sprite stands on their bottom edge, which
 * also orders drawing so that nearer things cover those behind. */
function isAltar(entity: DeepReadonly<Entity>): entity is DeepReadonly<Building> {
  return entity.kind === 'building' && entity.type === 'altar';
}

function footprintOf(
  entity: DeepReadonly<Entity>,
): { x: number; y: number; w: number; h: number } | null {
  if (entity.kind === 'building') {
    return { x: entity.x, y: entity.y, w: entity.fx, h: entity.fy };
  }

  // An Obelisk's picture hangs on the far corner of its cell, as a building's does.
  if (entity.kind === 'obelisk') {
    return { x: entity.x, y: entity.y, w: 1, h: 1 };
  }

  // A geyser stands in the middle of its 3×3 islet (World.addGeyser).
  return entity.kind === 'geyser'
    ? { x: entity.x - 1, y: entity.y - 1, w: GEYSER_ISLAND_SIZE, h: GEYSER_ISLAND_SIZE }
    : null;
}

function terrainColor(terrain: number, owner: number, me: number): number {
  if (terrain === Terrain.HardBridge) {
    return COLOR.hardBridge;
  }

  if (terrain === Terrain.Bridge) {
    return COLOR.bridge;
  }

  if (terrain === Terrain.CrackedBridge) {
    return COLOR.crackedBridge;
  }

  if (owner === me) {
    return COLOR.ownLand;
  }

  if (owner) {
    return COLOR.enemyLand;
  }

  return COLOR.neutralLand;
}

/** An invisible unit is glass to its owner (drawGlass) and nothing to the others (hiddenFrom). */
function isInvisible(entity: DeepReadonly<Entity>): boolean {
  return 'invisible' in entity && entity.invisible > 0;
}

/** The unit type of an entity, by which its hot spot is looked up; a geyser is one too. */
function kindOf(entity: DeepReadonly<Entity>): string {
  return 'type' in entity ? entity.type : entity.kind;
}

/** The side of an entity; 0 for what is nobody's. */
function ownerOf(entity: DeepReadonly<Entity> | undefined): number {
  return entity && 'owner' in entity ? entity.owner : 0;
}
