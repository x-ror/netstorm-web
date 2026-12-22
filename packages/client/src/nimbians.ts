import type { DeepReadonly, Entity, WorldView } from '@netstorm/sim';
import { Terrain } from '@netstorm/sim';
import { Container, Sprite, type Texture } from 'pixi.js';
import { heading } from './animations.js';
import { hotSpots } from './assets.js';
import { anchorsOf } from './burning.js';
import { project, TH, TW } from './projection.js';
import { SHADOW_BASE } from './slots.js';

/**
 * The little people of a unit that is destroyed or salvaged (type `dude`, "Nimbian"; Dude.cpp of
 * netstorm.game 10.82, FUN_00457720, FUN_0045dd10, FUN_0045eac0). They get out one after another,
 * walk home to their Temple and are gone behind it. With no way there they stand about and vanish;
 * with no ground under them they fall, past the islands. An explosion near by sets them alight:
 * they run for two seconds and are gone. Nothing in the rules knows of them. Time is in seconds,
 * places are cells of the board, whose whole numbers are the far corners of the cells.
 */
const TYPE = 'dude';
/** At most this many at once, and half as many come out while there are over CROWD. */
const MOST = 30;
const CROWD = 20;
/** How many get out: of a Workshop, a Temple or an Outpost; of an airship; of a Bulf; of the rest. */
const CREW = { house: 5, airship: 2, bulf: 3, other: 1 } as const;
const HOUSE = /factory$|vortex$|^outpost$/;
/** Nobody is in these, nor on an Altar. */
const EMPTY: ReadonlySet<string> = new Set([
  'sunwalker',
  'rainwalker',
  'rainflyer',
  'windflyer',
  'altar',
]);
/** Seconds between one and the next, and how near the edge of the unit they may come out. */
const APART = 0.1;
const EDGE = 0.1;
/** Cells a second, and on fire. */
const PACE = 1.5;
const FLIGHT = 3;
/** The eight frames of a heading; one lasts 0.067 s on the recording, a tenth of a cell. */
const FRAMES = 8;
const STRIDE = 0.1;
/** With no way home: seconds to the next look for one, and how many looks. */
const LOOK = 2;
const LOOKS = 5;
/** Seconds alight, and how far off an explosion does it, in cells each way. */
const ALIGHT = 2.2;
const BLAST = 4;
/** A fall goes by steps of 0.05 s, each half a sixteenth of a cell longer than the last; after
 * ten it is behind the islands, after a hundred it is over. */
const FALL = { step: 0.05, unit: 0.0625, gain: 0.5, behind: 10, end: 100 } as const;
/** A `dude` stands in the middle of its cell, a fifth above the lower edge (hotFootRatio). */
const FOOT = { x: 0.5, y: 0.8 } as const;
const SHADE = 0.4;

interface Nimbian {
  readonly owner: number;
  readonly body: Sprite;
  readonly shadow: Sprite;
  readonly group: Container;
  x: number;
  y: number;
  /** Until they are out. */
  wait: number;
  /** Cells still to go to, the last of them behind the Temple; null with no way there. */
  path: [number, number][] | null;
  looks: number;
  facing: number;
  walked: number;
  /** Seconds left alight, or null. */
  alight: number | null;
  streak: readonly number[][];
  /** Steps of the fall, or null on the ground. */
  fallen: number | null;
}

/** How many people get out of a unit of this type. */
export function crewOf(type: string, group: string | undefined): number {
  if (EMPTY.has(type)) {
    return 0;
  }

  if (HOUSE.test(type)) {
    return CREW.house;
  }

  if (group === 'balloon') {
    return CREW.airship;
  }

  return type === 'bulf' ? CREW.bulf : CREW.other;
}

export class Nimbians {
  /** Those who fell below the islands: it goes under the ground. */
  readonly below = new Container();
  private readonly out = new Set<Nimbian>();

  constructor(
    private readonly world: WorldView,
    private readonly layer: Container,
    private readonly textures: ReadonlyMap<string, Texture>,
    private readonly random: () => number = Math.random,
    private readonly flame = (texture: Texture) => anchorsOf(texture, random)[0] ?? [],
  ) {}

  get count(): number {
    return this.out.size;
  }

  /** The people of a unit that is no more get out. */
  leave(unit: DeepReadonly<Entity>): void {
    if (!('type' in unit) || !('owner' in unit)) {
      return;
    }

    const crew = crewOf(unit.type, this.world.defs.get(unit.type)?.group);
    const [fx, fy] = unit.kind === 'building' ? [unit.fx, unit.fy] : [1, 1];
    const many = this.out.size > CROWD ? Math.floor(crew / 2) : crew;
    const within = (size: number) => EDGE + this.random() * Math.max(0, size - EDGE - EDGE);

    for (let i = 0; i < many && this.out.size < MOST; i++) {
      const group = new Container();
      const shadow = group.addChild(new Sprite());
      shadow.alpha = SHADE;
      group.visible = false;
      this.layer.addChild(group);
      this.out.add({
        owner: unit.owner,
        group,
        shadow,
        body: group.addChild(new Sprite()),
        x: unit.x + fx - 1 - within(fx),
        y: unit.y + fy - 1 - within(fy),
        wait: i * APART,
        path: null,
        looks: 0,
        facing: 0,
        walked: 0,
        alight: null,
        streak: [],
        fallen: null,
      });
    }
  }

  /** Something blew up at a point of the map: those by it catch fire and run for the Temple. Not
   * those who only now get out: what destroyed their unit went off before that. */
  scorch(at: { readonly x: number; readonly y: number }): void {
    const [x, y] = [at.x / TW - FOOT.x, at.y / TH - FOOT.y];

    for (const one of this.out) {
      const near = Math.abs(one.x - x) <= BLAST && Math.abs(one.y - y) <= BLAST;

      if (near && one.group.visible && one.alight === null && one.fallen === null) {
        one.alight = ALIGHT;
        one.wait = 0;
        one.streak = this.flame(one.body.texture);
        one.path ??= this.wayHome(one);
      }
    }
  }

  /** `seconds` later. `spark` is told of each one alight: the anchors of the flame, and the top
   * left corner of the picture they are on. */
  advance(seconds: number, spark: (streak: readonly number[][], x: number, y: number) => void) {
    for (const one of this.out) {
      if (!this.live(one, seconds)) {
        one.group.destroy({ children: true });
        this.out.delete(one);
        continue;
      }

      this.draw(one);

      if (one.alight !== null) {
        const { body, group } = one;
        spark(
          one.streak,
          group.x - body.anchor.x * body.width,
          group.y - body.anchor.y * body.height,
        );
      }
    }
  }

  /** Whether they are still there `seconds` later. */
  private live(one: Nimbian, seconds: number): boolean {
    one.wait -= seconds;

    if (one.wait > 0) {
      return true;
    }

    if (one.fallen === null && this.terrain(one) === Terrain.Sky) {
      one.fallen = 0;
      one.alight = null;
    }

    if (one.fallen !== null) {
      return this.fall(one, seconds);
    }

    if (one.alight !== null) {
      one.alight -= seconds;

      if (one.alight <= 0) {
        return false;
      }
    }

    if (!one.path) {
      if (one.alight !== null) {
        return true;
      }

      if (one.looks >= LOOKS) {
        return false;
      }

      one.path = this.wayHome(one);
      one.looks++;
      one.wait = one.path ? 0 : LOOK;
      return true;
    }

    return this.walk(one, one.path, seconds * (one.alight === null ? PACE : FLIGHT));
  }

  /** Whether they are not home yet after `reach` cells more. */
  private walk(one: Nimbian, path: [number, number][], reach: number): boolean {
    let left = reach;

    while (left > 0) {
      const next = path[0];

      if (!next) {
        return false;
      }

      const [dx, dy] = [next[0] - one.x, next[1] - one.y];
      const far = Math.hypot(dx, dy);
      const step = Math.min(left, far);
      // They look the way they go to the nearest eighth of a turn.
      const straight = Math.tan(Math.PI / FRAMES);
      const along = Math.abs(dx) > Math.abs(dy) * straight ? dx : 0;
      const down = Math.abs(dy) > Math.abs(dx) * straight ? dy : 0;
      one.facing = heading(along, down) ?? one.facing;
      one.walked += step;
      left -= step;

      if (step >= far) {
        [one.x, one.y] = next;
        path.shift();
      } else {
        one.x += (dx * step) / far;
        one.y += (dy * step) / far;
      }
    }

    return true;
  }

  private fall(one: Nimbian, seconds: number): boolean {
    const depth = (steps: number) =>
      FALL.unit * (steps + (FALL.gain * steps * Math.max(0, steps - 1)) / 2);
    const from = one.fallen ?? 0;
    const to = from + seconds / FALL.step;
    one.y += depth(to) - depth(from);
    one.fallen = to;

    if (Math.floor(to) !== Math.floor(from)) {
      one.walked = STRIDE * Math.floor(this.random() * FRAMES); // they kick about
    }

    if (to >= FALL.behind && one.group.parent !== this.below) {
      this.below.addChild(one.group);
    }

    return to < FALL.end;
  }

  /** The way to the back of the Temple: the middle of the row of cells behind it. */
  private wayHome(one: Nimbian): [number, number][] | null {
    const temple = this.world.templeOf(one.owner);

    if (!temple) {
      return null;
    }

    const x = temple.x + (temple.fx >> 1);
    const y = temple.y - 1;
    return this.world.findPath(
      one.owner,
      Math.ceil(one.x),
      Math.ceil(one.y),
      (cell) => cell[0] === x && cell[1] === y,
      true,
    );
  }

  private terrain(one: Nimbian): number | undefined {
    const [x, y] = [Math.ceil(one.x), Math.ceil(one.y)];
    return this.world.inside(x, y) ? this.world.terrain[this.world.at(x, y)] : Terrain.Sky;
  }

  private draw(one: Nimbian): void {
    one.group.visible = one.wait <= 0 || one.looks > 0;
    const slot = one.facing * FRAMES + (Math.floor(one.walked / STRIDE) % FRAMES);
    const { sx, sy } = project(one.x + FOOT.x, one.y + FOOT.y);
    one.group.position.set(sx, sy);
    one.group.zIndex = sy;

    for (const [sprite, at] of [
      [one.body, slot],
      [one.shadow, slot + SHADOW_BASE[TYPE]!],
    ] as const) {
      const texture = this.textures.get(`slot:${TYPE}:${at}`);
      const spot = texture && hotSpots.get(texture);
      sprite.visible = spot !== undefined && !(sprite === one.shadow && one.fallen !== null);

      if (texture && spot) {
        sprite.texture = texture;
        sprite.anchor.set(spot.x, spot.y);
      }
    }
  }
}
