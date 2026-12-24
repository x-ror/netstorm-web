import {
  DIRS,
  H,
  isBridge,
  onePiece,
  oppositeDir,
  RESIDENCE_FOOT,
  Terrain,
  TPS,
  W,
} from '@netstorm/sim';
import { Container, Sprite, type Texture } from 'pixi.js';
import { FARM_SLOTS } from './farm-slots.js';
import { glassOf } from './glass.js';
import { GroundRows } from './ground-rows.js';
import { bridgeHiddenFrom } from './presentation.js';
import { project, TH, TW } from './projection.js';
import { framed, show, spriteOf, type Stage } from './stage.js';
import {
  bridgeSlot,
  fringeSlot,
  GROUND_FRAMES,
  groundFrame,
  shoreFrame,
  SKY,
  windowSwitched,
} from './texture-selection.js';
import { FALL, shatter, type Piece } from './shrapnel.js';

/** The frame groups of residence.type: six frames for each of Sun, Thunder, Wind and Rain. */
const RESIDENCE_FURIES = ['sun', 'thunder', 'wind', 'rain'] as const;
const RESIDENCE_FRAMES = 6;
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
const COLOR = {
  bridge: 0x8a8f99,
  crackedBridge: 0x5a5148,
  hardBridge: 0xb9c2d0,
  ownLand: 0x5c7a3a,
  enemyLand: 0x7a3a3a,
  neutralLand: 0x6b5a3a,
  cliff: 0x3a2a1c,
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

/** What is drawn of one row of the map. */
interface Row {
  rocks: Container;
  tiles: Container;
  landings: Container;
  /** The cells that have no picture, and the cliffs under them. */
  plain: { at: [x: number, y: number, w: number, h: number]; colour: number }[];
}

/** The ground: a tile per cell, a cliff face under each southern rim, colours where tiles are
 * missing, and the lights in the Residences and in the rock. */
export class TerrainLayer {
  private readonly groundRows = new GroundRows();
  private readonly rows: Row[];
  private readonly houseLayer: Container;
  /** The picture of each cell of bridge as it was last drawn, for when it falls. */
  private readonly planks = new Map<number, Texture>();
  /** The rock under each southern rim cell: chosen once, whoever holds the island later. */
  private readonly cliffs = new Map<
    number,
    { x: number; y: number; slot: number; rock?: Sprite }
  >();

  /** The Residences: their pictures, and when each switches its light next, in seconds. */
  private readonly houses: { house?: Sprite; switched: boolean; next: number }[] = [];
  private litSecond = 0;

  constructor(private readonly stage: Stage) {
    const [rocks, tiles, landings, houses] = Array.from({ length: 4 }, () =>
      stage.ground.addChild(new Container()),
    ) as [Container, Container, Container, Container];
    this.houseLayer = houses;
    this.rows = Array.from({ length: H }, () => ({
      // The rock of a row hangs behind that of the one above.
      rocks: rocks.addChildAt(new Container(), 0),
      tiles: tiles.addChild(new Container()),
      landings: landings.addChild(new Container()),
      plain: [],
    }));
  }

  /** Draw the rows of the map that have changed since they were last drawn, or all of them. */
  draw(all: boolean): void {
    const changed = this.groundRows.take(this.stage.world, all);
    const hasPlain = () => changed.some((y) => this.rows[y]!.plain.length > 0);
    const hadPlain = hasPlain();

    for (const y of changed) {
      this.drawRow(y);
    }

    if (hadPlain || hasPlain()) {
      this.stage.terrain.clear();

      for (const { at, colour } of this.rows.flatMap((row) => row.plain)) {
        this.stage.terrain.rect(...at).fill(colour);
      }
    }

    this.drawHouses();
  }

  private drawHouses(): void {
    for (const house of this.houseLayer.removeChildren()) {
      house.destroy();
    }

    for (const [i, [x, y]] of this.stage.world.residences.entries()) {
      this.houses[i] ??= {
        switched: false,
        next: this.litSecond + between(HOUSE_LIGHT.from, HOUSE_LIGHT.to),
      };
      const frame = framed(this.residenceTexture(i, x, y));

      if (frame) {
        const house = spriteOf(frame);
        const { sx, sy } = project(x + RESIDENCE_FOOT, y + RESIDENCE_FOOT);
        house.position.set(sx, sy);
        this.houseLayer.addChild(house);
        this.houses[i].house = house;
      }
    }
  }

  private drawRow(y: number): void {
    const { world } = this.stage;
    const row = this.rows[y]!;
    row.plain = [];

    for (const layer of [row.rocks, row.tiles, row.landings]) {
      for (const sprite of layer.removeChildren()) {
        sprite.destroy();
      }
    }

    for (let x = 0; x < W; x++) {
      const cell = y * W + x;
      this.planks.delete(cell);
      const terrain = world.terrain[cell];

      if (!terrain) {
        continue;
      }

      if (!isBridge(terrain) || !this.drawBridge(row, x, y, terrain)) {
        this.drawGround(row, x, y, terrain);
      }
    }
  }

  /** A cell of bridge shows the frame of the sides it joins on, walled where it does not. The frame
   * is a cell and the face under it, hung on a hot spot nine rows down its side. Under Invisibility
   * it is glass to its owner and nothing to the others. False when there is no picture of it. */
  private drawBridge(row: Row, x: number, y: number, terrain: number): boolean {
    const { world, viewer } = this.stage;
    const cell = y * W + x;

    if (bridgeHiddenFrom(world, cell, viewer())) {
      return true;
    }

    const strength = STRENGTHS[terrain] ?? 'whole';
    const slot = bridgeSlot(world.links[cell]!, strength, (x * SCATTER_X) ^ (y * SCATTER_Y));
    const plank = this.stage.frameOf(['bridge', slot], world.owner[cell]!);

    if (!plank) {
      return false;
    }

    this.planks.set(cell, plank.texture);
    const glass = world.veils.has(cell) ? glassOf(plank.texture) : null;
    const tile = spriteOf({ texture: glass ?? plank.texture, spot: plank.spot });
    tile.blendMode = glass ? 'multiply' : 'inherit';
    const { sx, sy } = project(x, y);
    tile.position.set(sx + TW - 1, sy + BRIDGE_DROP);
    row.tiles.addChild(tile);
    return true;
  }

  /** A cell of an island, with its rim and the rock under it, or whatever has no other picture. */
  private drawGround(row: Row, x: number, y: number, terrain: number): void {
    const { world, viewer, textures } = this.stage;
    const owner = world.owner[y * W + x]!;
    const { sx, sy } = project(x, y);
    const sides = isLand(terrain) ? this.skyAround(x, y, SIDES) : 0;
    const shore =
      sides || !isLand(terrain)
        ? shoreFrame(sides, 0, x + y)
        : shoreFrame(0, this.skyAround(x, y, CORNERS), x + y);
    const texture =
      (shore === undefined
        ? undefined
        : this.stage.painted(`shore:${this.groundSet(owner)}:${shore}`, owner))
      ?? textures.get(this.tileKey(terrain, owner, x, y));
    // The southern rim frames carry their own rock face.
    const faced = shore !== undefined && (sides & SKY.south) !== 0;

    if (!faced && y + 1 < H && !world.terrain[(y + 1) * W + x]) {
      row.plain.push({ at: [sx, sy + TH, TW, CLIFF_HEIGHT], colour: COLOR.cliff });
    }

    if (!texture) {
      row.plain.push({ at: [sx, sy, TW, TH], colour: terrainColor(terrain, owner, viewer()) });
      return;
    }

    const rock = shore === undefined ? undefined : this.rockUnder(x, y, shore);

    if (rock) {
      rock.position.set(sx + TW - 1, sy + TH - 1 + FRINGE_ROWS * TH);
      // The rock hangs behind the ground, each behind the one before it.
      row.rocks.addChildAt(rock, 0);
    }

    // An Edge Farm takes the place of its rim frame, in the colours of the island's ground
    // (edgefarm.type follows isle.type frame for frame), hung on the frame's hot spot.
    const farm =
      terrain === Terrain.EdgeFarm && shore !== undefined
        ? framed(
            textures.get(
              `slot:edgefarm:${FARM_SLOTS[this.groundSet(this.farmOwner(x, y))]?.[shore]}`,
            ),
          )
        : undefined;
    const tile = new Sprite(texture);

    if (farm) {
      show(tile, farm);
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
      for (const landing of this.landingsAt(x, y, sx, sy)) {
        row.landings.addChild(landing);
      }
    }
  }

  /** The rock that hangs under a rim cell with the frame `shore`, if any does. */
  private rockUnder(x: number, y: number, shore: number): Sprite | undefined {
    const cell = y * W + x;
    const inhabited = (this.stage.world.owner[cell] || this.farmOwner(x, y)) !== 0;
    const slot =
      this.cliffs.get(cell)?.slot
      ?? fringeSlot(shore, (x * SCATTER_X) ^ (y * SCATTER_Y), inhabited);
    const frame = framed(this.stage.textures.get(`slot:fringe:${slot}`));

    if (slot === undefined || !frame) {
      return undefined;
    }

    const rock = spriteOf(frame);
    this.cliffs.set(cell, { x, y, slot, rock });
    return rock;
  }

  /** Lights go on and off in the Residences and in the rock around them, once a second. */
  tendLights(): void {
    const second = Math.floor(this.stage.world.tick / TPS);

    if (second === this.litSecond) {
      return;
    }

    this.litSecond = second;

    for (const [i, [x, y]] of this.stage.world.residences.entries()) {
      const home = this.houses[i];

      if (home && second >= home.next) {
        home.switched = !home.switched;
        home.next = second + between(HOUSE_LIGHT.from, HOUSE_LIGHT.to);
        const texture = this.residenceTexture(i, x, y);

        if (home.house && texture) {
          home.house.texture = texture;
        }
      }

      this.switchWindowNear(x + RESIDENCE_FOOT, y + RESIDENCE_FOOT);
    }
  }

  /** Somebody from the Residence at (x, y) looks at a spot near it, and at the window there. */
  private switchWindowNear(x: number, y: number): void {
    const atX = x + between(STROLL.west, STROLL.east);
    const atY = y + between(STROLL.north, STROLL.south);

    for (const cliff of this.cliffs.values()) {
      const south = atY - (cliff.y + FRINGE_ROWS);
      const slot = windowSwitched(cliff.slot);

      if (
        slot !== undefined
        && Math.abs(cliff.x - atX) <= STROLL_LOOK.side
        && south >= 0
        && south <= STROLL_LOOK.north
      ) {
        const texture = this.stage.textures.get(`slot:fringe:${slot}`);
        cliff.slot = slot;

        if (cliff.rock && texture) {
          cliff.rock.texture = texture;
        }

        return;
      }
    }
  }

  /**
   * The ground a bridge lands on where it joins an island cell (the BridgeConnector type): one
   * picture for each bridge that joins it, by the side the island lies on from the bridge, north,
   * east, south or west. Its frames come from the Bridge pictures.
   */
  private landingsAt(x: number, y: number, sx: number, sy: number): Sprite[] {
    const found: Sprite[] = [];

    for (const [dir, [dx, dy]] of DIRS.entries()) {
      const next = this.stage.world.terrain[(y + dy) * W + x + dx];

      if (next === undefined || !isBridge(next) || !this.stage.world.joined(x, y, dir)) {
        continue;
      }

      const frame = this.stage.frameOf(
        ['bridgeconnector', oppositeDir(dir)],
        this.stage.world.owner[y * W + x]!,
      );

      if (frame) {
        const landing = spriteOf(frame);
        landing.position.set(sx + TW - 1, sy + LANDING_DROP);
        found.push(landing);
      }
    }

    return found;
  }

  /** The owner of the island an Edge Farm grows on: "the alignment of that Temple grows into the
   * Edge Farm itself". The farm's own cell has none. */
  private farmOwner(x: number, y: number): number {
    const { terrain, owner } = this.stage.world;
    // Farms grow in clumps, so the ground itself may be a few of them away.
    const clump = new Set([y * W + x]);

    for (const cell of clump) {
      if (terrain[cell] === Terrain.Island) {
        return owner[cell]!;
      }

      for (const [, dx, dy] of SIDES) {
        const next = cell + dy * W + dx;

        if (isLand(terrain[next]) && this.isOnePiece(cell, next)) {
          clump.add(next);
        }
      }
    }

    return 0;
  }

  /** Whether two cells of ground that touch are drawn as one, with no rim between them. An islet
   * under a unit or a geyser keeps a rim of its own beside an island, and the island keeps its own:
   * "islands connect only to bridges, not to each other" (island.type). */
  private isOnePiece(a: number, b: number): boolean {
    const { isles, owner } = this.stage.world;
    return onePiece(this.stage.world, a, b) && (isles[a] !== 0 || owner[a] === owner[b]);
  }

  /** Where the island ends around a cell: SKY bits of the neighbours, given as [bit, dx, dy]. */
  private skyAround(x: number, y: number, around: typeof SIDES): number {
    let found = 0;

    for (const [bit, dx, dy] of around) {
      const nx = x + dx;
      const ny = y + dy;
      const next = ny * W + nx;
      const island =
        nx >= 0 && ny >= 0 && nx < W && ny < H && isLand(this.stage.world.terrain[next]);

      if (!island || !this.isOnePiece(y * W + x, next)) {
        found |= bit;
      }
    }

    return found;
  }

  /** A Residence takes the alignment of the Temple of its island (help: "As a Temple is built,
   * the alignment of that Temple grows into the Residence"); its six frames, three houses unlit
   * and lit, are scattered by place. */
  private residenceTexture(i: number, x: number, y: number): Texture | undefined {
    const theme = this.stage.world.players.get(this.stage.world.owner[y * W + x]!)?.theme ?? 'sun';
    const frame = ((x + y) % RESIDENCE_FRAMES) ^ (this.houses[i]?.switched ? 1 : 0);
    return this.stage.textures.get(
      `slot:residence:${RESIDENCE_FURIES.indexOf(theme) * RESIDENCE_FRAMES + frame}`,
    );
  }

  private groundSet(owner: number): string {
    const theme = this.stage.world.players.get(owner)?.theme;
    return theme && theme !== 'sun' ? theme : 'neutral';
  }

  private tileKey(terrain: number, owner: number, x: number, y: number): string {
    if (terrain === Terrain.HardBridge) {
      return 'bridge:hard';
    }

    if (terrain === Terrain.Bridge) {
      return 'bridge:solid';
    }

    if (terrain === Terrain.CrackedBridge) {
      return 'bridge:cracked';
    }

    return `ground:${this.groundSet(owner)}:${groundFrame(x, y)}`;
  }

  /** A cell of bridge that falls rains down in the pixels of the piece that was drawn there (Fall);
   * `bridgeFall.wav` is the event's. Call before the ground is drawn anew. */
  crumbleBridge(pieces: Piece[], cell: { x: number; y: number }): void {
    const plank = framed(this.planks.get(cell.y * W + cell.x));

    if (plank) {
      const { texture, spot } = plank;
      const { sx, sy } = project(cell.x, cell.y);
      shatter(
        pieces,
        texture,
        sx + TW - 1 - spot.x * texture.width,
        sy + BRIDGE_DROP - spot.y * texture.height,
        FALL,
      );
    }
  }

  /** The islet under a unit laid off a bridge rains down with it, cell by cell (IslandDropper). */
  crumbleIslet(pieces: Piece[], rect: { x: number; y: number; w: number; h: number }): void {
    const rock = this.stage.textures.get(`ground:neutral:${GROUND_FRAMES[0]}`);

    if (!rock) {
      return;
    }

    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        const { sx, sy } = project(x, y);
        shatter(pieces, rock, sx, sy, FALL);
      }
    }
  }
}

/** Island ground or an Edge Farm on it: what the rim frames go round. */
function isLand(terrain: number | undefined): boolean {
  return terrain === Terrain.Island || terrain === Terrain.EdgeFarm;
}

/** A whole number from `low` up to but not including `high`. */
function between(low: number, high: number): number {
  return low + Math.floor(Math.random() * (high - low));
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
