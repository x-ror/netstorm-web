import {
  energyGivers,
  footOf,
  STREAM_SPEED,
  streamWay,
  TPS,
  type Building,
  type DeepReadonly,
} from '@netstorm/sim';
import { Color, type Sprite } from 'pixi.js';
import { MANA_BOLTS } from './animations.js';
import { Comet } from './comet.js';
import { isRising } from './entity-view.js';
import { RAMP } from './growth.js';
import { project, type Point } from './projection.js';
import { progress } from './presentation.js';
import { AIR_Z, spriteOf, type Stage } from './stage.js';
import { StreamBatch } from './stream-batch.js';

const BOLT_SPEED = 18; // cells a second a bolt of Energy flies: `speed` of manabolt.type
/** Pixels between the bolts of Energy that wait by a unit (0x5fc818). */
const BOLT_STEP = 16;
/** Pixels the stream runs above the middle of a cell: the original draws it 8 px to the left and up
 * of the corner of the cell (FUN_00467620). */
const STREAM_LIFT = 2.5;

interface Stream {
  /** Where it turns and ends, on the screen, and the cells it runs to each. */
  points: Point[];
  cells: number[];
  start: number;
  comet: Comet;
  /** How many of the points it has passed. */
  passed: number;
}

interface EnergyBolt {
  sprite: Sprite;
  from: Point;
  to: Point;
  start: number;
  ticks: number;
  site: number;
  /** Where it waits once it is there. */
  rest: Point;
  there: boolean;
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
export class Supply {
  private readonly bolts: EnergyBolt[] = [];
  /** The stream to each building site. */
  private readonly streams = new Map<number, Stream>();
  /** The lines of a stream by their colour, the new white ones over the old blue ones. */
  private readonly batches: StreamBatch[];

  constructor(private readonly stage: Stage) {
    this.batches = RAMP.map(
      (rgb) => new StreamBatch(stage.streams, new Color(Uint8Array.from(rgb)).toNumber(), 1),
    );
  }

  inspect() {
    return { bolts: this.bolts.length, streams: this.streams.size };
  }

  /** A tick: send off what the units just laid need, and drop what the finished ones have had. */
  sync(): void {
    const { world } = this.stage;

    for (const unit of world.entities.values()) {
      if (!('rising' in unit) || unit.rising === 0 || this.streams.has(unit.id)) {
        continue;
      }

      const def = world.def(unit.type);
      const way = streamWay(world, unit);
      this.streams.set(unit.id, streamAlong(way ?? [], world.tick));
      const foot = footOf(def, unit);
      const site = { x: foot.x + def.footX / 2, y: foot.y + def.footY / 2 };

      // What the Priest builds takes no Energy.
      if (way) {
        for (const [i, giver] of energyGivers(world, unit.owner, def, foot.x, foot.y).entries()) {
          // The unit's own point is the corner of its last cell.
          this.sendBolt(
            giver,
            site,
            unit.id,
            boltRest(foot.x + def.footX - 1, foot.y + def.footY - 1, i),
          );
        }
      }
    }

    const made = (id: number) => {
      const unit = world.entities.get(id);
      return !unit || !isRising(unit);
    };

    for (const id of this.streams.keys()) {
      if (made(id)) {
        this.streams.delete(id);
      }
    }

    for (let i = this.bolts.length - 1; i >= 0; i--) {
      if (made(this.bolts[i]!.site)) {
        this.bolts[i]!.sprite.destroy();
        this.bolts.splice(i, 1);
      }
    }
  }

  /** One Manabolt from a building to the middle of a site, in cells. */
  private sendBolt(from: DeepReadonly<Building>, to: Point, site: number, rest: Point): void {
    const { world, entities, sounds } = this.stage;
    const fury = world.def(from.type).theme ?? 'sun';
    const slot = MANA_BOLTS[fury];
    const frame = slot === undefined ? undefined : this.stage.frameOf(['manabolt', slot]);

    if (!frame) {
      return;
    }

    const a = project(from.x + from.fx / 2, from.y + from.fy / 2);
    const b = project(to.x, to.y);
    const cells = Math.hypot(from.x + from.fx / 2 - to.x, from.y + from.fy / 2 - to.y);
    const ticks = Math.max(1, Math.round((cells / BOLT_SPEED) * TPS));
    const sprite = entities.addChild(spriteOf(frame));
    sprite.zIndex = AIR_Z;
    this.bolts.push({
      sprite,
      from: { x: a.sx, y: a.sy },
      to: { x: b.sx, y: b.sy },
      start: world.tick,
      ticks,
      site,
      rest: { x: rest.x - (1 - frame.spot.x) * frame.texture.width, y: rest.y },
      there: false,
    });
    sounds.play('influenceicon', { x: a.sx, y: a.sy });
  }

  /** Every frame: the bolts on their way or at rest, and the streams. */
  draw(): void {
    const { now, sounds } = this.stage;

    for (const bolt of this.bolts) {
      if (now < bolt.start + bolt.ticks) {
        flyTo(bolt, now);
        continue;
      }

      bolt.sprite.position.copyFrom(bolt.rest);

      if (!bolt.there) {
        bolt.there = true;
        sounds.play('suncannonraiselower5', bolt.rest);
      }
    }

    for (const batch of this.batches) {
      batch.begin();
    }

    for (const stream of this.streams.values()) {
      this.drawStream(stream, now);
    }

    for (const batch of this.batches) {
      batch.finish();
    }
  }

  /** The Storm Power on its way to a site, until it is there. */
  private drawStream(stream: Stream, now: number): void {
    const { points, cells, start, comet } = stream;
    const seconds = (now - start) / TPS;
    const cellsRun = seconds * STREAM_SPEED;

    if (points.length < 2 || cellsRun >= cells.at(-1)!) {
      return;
    }

    // It is heard at each turn of its way (FUN_004aeee0).
    for (; cells[stream.passed]! <= cellsRun; stream.passed++) {
      this.stage.sounds.unit('teleporteffect', 'active', points[stream.passed]!);
    }

    const headAt = (at: number) => pointAt(points, cells, at * STREAM_SPEED);
    const head = headAt(seconds);

    for (const { x, y, left } of comet.tails(seconds, headAt)) {
      const color = Math.min(RAMP.length - 1, Math.floor(left * RAMP.length));
      this.batches[color]!.segment(x, y, head.x, head.y, 1);
    }
  }
}

/** Put what flies straight from one point to another where it is at the time `now`, in ticks: it is
 * never carried past its end, for landing is a matter of the tick. */
export function flyTo(
  flying: { sprite: Sprite; from: Point; to: Point; start: number; ticks: number },
  now: number,
): void {
  const { sprite, from, to, start, ticks } = flying;
  const done = progress(now, start, ticks);
  sprite.position.set(from.x + (to.x - from.x) * done, from.y + (to.y - from.y) * done);
}

/** Where the right edge of the i-th bolt stands by a unit: one above another a step to the left,
 * and the third to their right. */
function boltRest(x: number, y: number, i: number): Point {
  const { sx, sy } = project(x, y);
  return i === 2
    ? { x: sx, y: sy - BOLT_STEP }
    : { x: sx - BOLT_STEP, y: sy - (i + 1) * BOLT_STEP };
}

/** A stream that sets off at `start` along a way in cells. */
function streamAlong(way: readonly (readonly [number, number])[], start: number): Stream {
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

  return { points, cells, start, comet: new Comet(), passed: 1 };
}

/** The point `d` cells along a way, between the points it passes. */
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
