import { barriers, MAN_O_WAR, TPS, type DeepReadonly, type Flyer, type Shot } from '@netstorm/sim';
import { Sprite, type Graphics } from 'pixi.js';
import { Comet, Tails } from './comet.js';
import { shotFrame, type Gun } from './gun-frames.js';
import {
  alongBarrel,
  FIELD_PUFF,
  impactOf,
  MISSILES,
  missileSlot,
  missileSpeed,
  nearSide,
  SHELL_BURST,
} from './effects.js';
import type { EffectsLayer } from './effects-layer.js';
import { footprintOf, middle, type BuildingView, type EntityView } from './entity-view.js';
import type { Figures, Stood } from './figures.js';
import { groundUnder } from './flight.js';
import { MUZZLES } from './muzzles.js';
import type { Nimbians } from './nimbians.js';
import { project, TH, TW, type Point } from './projection.js';
import { AIR_Z, FLOOR_Z, framed, show, type Frame, type Stage } from './stage.js';
import type { Slot } from './slots.js';
import { flyTo } from './supply.js';

const ICE_IMPACTS = 4;
/** A Whirligig's bomb falls four rows of the board (flyer.cpp: `y + 9t² + 10t` to `y + 4`). */
const BOMB_ROWS = 4;
const BOMB_DROP = BOMB_ROWS * TH;
const TRACER_LIFT = 0.6; // share of a shooter's sprite height its shots leave from
const VANDER_BOLT_LIFT = 76;
/** Guns that strike at once, with no missile in the air. */
const LIGHTNING_GUNS: ReadonlySet<string> = new Set(['thunderarcher']);
/** Seconds a spark of a Sun Cannon's shell lives (FUN_004670e0). */
const SHELL_SPARK = 0.4;
/** The colours of its tail, from a dying spark to a new one: the palette's along the ColorLines from
 * (185,0,0) to (255,195,6) in eight steps and on to (255,255,173) in three (FUN_004670e0). */
/* biome-ignore-start lint/style/noMagicNumbers: colours of the original */
const SHELL_RAMP = [
  0x770909, 0x7d2f28, 0x884d20, 0x99632b, 0xb07436, 0xcc813c, 0xee9029, 0xefbc2d, 0xefbc2d,
  0xf2e498, 0xf3eab5,
];
/* biome-ignore-end lint/style/noMagicNumbers: see above */
/* biome-ignore-start lint/style/noMagicNumbers: slots of fenceshield.type and range.type */
/** The picture of a cell of a barrier's field, by the way it runs and the tick. An Acid
 * Barricade's wide group F along the board's x and tall group D along its y is read off the
 * pictures' shapes (`?`). */
const FIELD_SLOTS: Readonly<Record<string, (along: 'x' | 'y', tick: number) => Slot>> = {
  sunfence: (along) => ['fenceshield', along === 'y' ? 0 : 1],
  rainfence: (along, tick) => ['range', (along === 'x' ? 50 : 38) + (Math.floor(tick / 5) % 5)],
};
/* biome-ignore-end lint/style/noMagicNumbers: see above */

type Shooter = BuildingView | DeepReadonly<Flyer>;

/** What a shooter throws, and where. `flight` is the ticks the simulation gives the missile; a bomb
 * works its own out. */
interface Launch {
  shooter: string;
  from: Point;
  to: Point;
  flight?: number;
  blocked: boolean;
}

interface Missile extends Launch {
  sprite: Sprite;
  start: number;
  ticks: number;
}

/** The shots of everything that fires, from the muzzle to where they land, and the fields between
 * the posts of barriers. */
export class Shots {
  /** Cooldowns seen on the previous tick: a shooter whose cooldown went up has fired. */
  private readonly cooldowns = new Map<number, number>();
  /** The Ice Cannons that rest between two bursts, and have blown their smoke for it. */
  private readonly resting = new Set<number>();
  /** Shots fired whose missile has yet to leave the gun. */
  private readonly launches: (Launch & { leave: number })[] = [];
  /** Missiles on their way. */
  private readonly missiles: Missile[] = [];
  /**
   * A Sun Cannon's shells: no picture, but a fiery tail like a comet's (comet.ts), and the small
   * explosion where they land.
   */
  private readonly shells: {
    from: Point;
    to: Point;
    start: number;
    land: number;
    blocked: boolean;
    comet: Comet;
  }[] = [];

  private readonly tails: Tails;

  constructor(
    private readonly stage: Stage,
    private readonly figures: Figures,
    private readonly effects: EffectsLayer,
    private readonly nimbians: Nimbians,
    private readonly guns: Map<number, Gun>,
    /** Called with a Man o' War that strikes. */
    private readonly stung: (id: number) => void,
  ) {
    this.tails = new Tails(stage.streams, SHELL_RAMP);
  }

  inspect() {
    return this.missiles.map(({ sprite, from, to, start, ticks }) => ({
      start,
      land: start + ticks,
      x: sprite.x,
      y: sprite.y,
      from: { ...from },
      to: { ...to },
    }));
  }

  /** A tick: show the shot of everything that fired in it. A gun's missile takes as long as the
   * simulation's, so it lands on the tick its damage is dealt. */
  sync(): void {
    const { world } = this.stage;
    this.drawBarriers();

    for (const entity of this.shooters()) {
      this.look(entity);
    }

    for (let i = 0; i < this.launches.length; ) {
      const launch = this.launches[i]!;

      if (launch.leave > world.tick) {
        i++;
        continue;
      }

      this.launches.splice(i, 1);
      this.shoot(launch);
    }

    this.fly();

    for (const memory of [this.cooldowns, this.resting]) {
      for (const id of memory.keys()) {
        if (!world.entities.has(id)) {
          memory.delete(id);
        }
      }
    }
  }

  /** All that may have fired: what is on the map, and what was there until this tick. */
  private *shooters(): Generator<Shooter> {
    const { entities } = this.stage.world;
    const { previous } = this.figures;
    const shoots = (entity: EntityView): entity is Shooter =>
      entity.kind === 'building' || entity.kind === 'flyer';

    for (const [id, stood] of previous) {
      const entity = entities.get(id) ?? stood.entity;

      if (shoots(entity)) {
        yield entity;
      }
    }

    for (const entity of entities.values()) {
      if (!previous.has(entity.id) && shoots(entity)) {
        yield entity;
      }
    }
  }

  /** Launch what a shooter has fired this tick, if it has. */
  private look(entity: Shooter): void {
    // A cooldown that merely stands still is not a shot: a building brought down by an explosion
    // waits a tick with its cooldown frozen. Nor is one that counts till the next look for a target.
    const fired =
      entity.target !== null
      && entity.cooldown > (this.cooldowns.get(entity.id) ?? Number.POSITIVE_INFINITY);
    this.cooldowns.set(entity.id, entity.cooldown);

    if (entity.type === 'raincannon' && entity.kind === 'building') {
      this.rest(entity);
    }

    if (!fired) {
      return;
    }

    if (entity.kind === 'building') {
      this.fireGun(entity);
    } else if (entity.type in MISSILES) {
      this.dropBomb(entity);
    } else if (entity.type === MAN_O_WAR) {
      // It throws nothing: it is heard, and seen, to strike.
      this.stung(entity.id);
      this.stage.sounds.unit(entity.type, 'fire', this.figures.bodyOf(entity));
    }
  }

  /** An Ice Cannon blows smoke out of its muzzle once, as its four seconds of fire end and its rest
   * begins (FUN_0047ef80 calls FUN_004d6e30 there). */
  private rest(gun: BuildingView): void {
    if (gun.burst >= 0) {
      this.resting.delete(gun.id);
      return;
    }

    const sprite = this.figures.get(gun.id)?.sprite;
    const from = sprite && !this.resting.has(gun.id) ? this.muzzleOf(gun, sprite) : null;

    if (from) {
      this.resting.add(gun.id);
      this.effects.smoke(from);
    }
  }

  /** A bomb falls straight down from where a Whirligig hangs, onto the ground under its own place
   * over the target. */
  private dropBomb(bomber: DeepReadonly<Flyer>): void {
    const { world } = this.stage;

    if (!this.figures.get(bomber.id) && !this.figures.previous.has(bomber.id)) {
      return;
    }

    const [east, south] = groundUnder(bomber.type);
    const { x, y } = middle(bomber, world);
    const under = { x: x + east * TW, y: y + south * TH };
    this.launches.push({
      shooter: bomber.type,
      from: { x: under.x, y: under.y - BOMB_DROP },
      to: under,
      leave: world.tick,
      blocked: false,
    });
  }

  private fireGun(gun: BuildingView): void {
    const { world } = this.stage;
    const { figures } = this;
    const sprite = figures.get(gun.id)?.sprite;
    const stood = figures.previous.get(gun.id);
    const aim = world.entities.get(gun.target!);
    const shot = this.shotOf(gun);
    let to = aim ? figures.bodyOf(aim) : figures.previous.get(gun.target!)?.at;

    if ((!sprite && !stood) || !to || (!shot && !LIGHTNING_GUNS.has(gun.type))) {
      return;
    }

    const from = (sprite && this.muzzleOf(gun, sprite)) ?? this.middleOf(gun, sprite, stood);
    const cannon = world.def(gun.type).group === 'cannon';

    if (shot) {
      to = this.landingOf(
        shot,
        aim ?? figures.previous.get(shot.target)?.entity,
        cannon ? gun.facing : -1,
      );
    }

    // A Thunder Cannon charges, and a Disc Thrower spins, before its missile leaves.
    this.launches.push({
      shooter: gun.type,
      from,
      // A cannon fires along its barrel, not at the middle of its target.
      to: cannon ? alongBarrel(from, to, gun.facing) : to,
      flight: shot ? shot.land - shot.leave : undefined,
      leave: shot?.leave ?? world.tick,
      blocked: shot?.blocked ?? false,
    });
  }

  /** The shot this gun fired this tick: its copy of the gun has the cooldown it has now. A Sun
   * Cannon's cooldown also goes up as it starts to turn, with no shot. */
  private shotOf(gun: BuildingView): DeepReadonly<Shot> | undefined {
    let last: DeepReadonly<Shot> | undefined;

    for (const sent of this.stage.world.shots) {
      if (sent.gun.id === gun.id && !sent.ricochet && sent.gun.cooldown === gun.cooldown) {
        last = sent;
      }
    }

    return last;
  }

  /** Where a shot comes down, on the screen. `facing` is that of a cannon, whose missile stops at the
   * near side of its target, where it touches it; -1 for any other gun. */
  private landingOf(
    shot: DeepReadonly<Shot>,
    target: EntityView | undefined,
    facing: number,
  ): Point {
    // A shot into a hostile force field flies to the cell where it meets the field.
    const hit = shot.blocked ? undefined : target;

    if (hit?.kind === 'flyer') {
      return this.figures.bodyOf(hit);
    }

    const foot = hit && footprintOf(hit);
    const [x, y] = nearSide(shot.x, shot.y, foot?.w ?? 1, foot?.h ?? 1, facing);
    const { sx, sy } = project(x, y);
    // At something in the air it goes up to it.
    const up = hit ? middle(hit, this.stage.world).y - this.figures.bodyOf(hit).y : 0;
    return { x: sx, y: sy - up };
  }

  /** Where the shot of a gun with no known muzzle leaves. */
  private middleOf(
    gun: BuildingView,
    sprite: Sprite | Graphics | undefined,
    stood: Stood | undefined,
  ): Point {
    const height = sprite?.height ?? stood!.height;
    return {
      x: middle(gun, this.stage.world).x,
      y: (sprite?.y ?? stood!.at.y) - height * TRACER_LIFT,
    };
  }

  /**
   * Where a gun's missile leaves: the hot spot its frames hang on plus the launch point of the
   * frame it fires on (Missile.cpp). The Vander Tower's lightning starts 76 pixels over its hot
   * spot (FUN_0048dcb0). The Disc Thrower throws from where its disc sits on the arm, moved by its
   * hot foot in pixels, (1, 5), as FUN_00482870 leaves it.
   */
  private muzzleOf(gun: BuildingView, sprite: Sprite | Graphics): Point | null {
    if (!(sprite instanceof Sprite) || !framed(sprite.texture)) {
      return null;
    }

    if (gun.type === 'thunderarcher') {
      return { x: sprite.x, y: sprite.y - VANDER_BOLT_LIFT };
    }

    const slot = shotFrame(gun, this.guns);
    const point = slot === null ? undefined : MUZZLES[gun.type]?.[slot];

    if (!point) {
      return null;
    }

    const [footX, footY] =
      gun.type === 'sunarcher' ? (this.stage.hotFeet.get(gun.type) ?? [0, 0]) : [0, 0];
    return {
      x: sprite.x + point[0] + Math.trunc(footX * TW),
      y: sprite.y + point[1] + Math.trunc(footY * TH),
    };
  }

  /** An Ice Cannon shot that splintered: its ricochet flies on from the unit hit to the next. */
  ricochet(hit: number, to: number): void {
    const from = this.figures.get(hit)?.centre;
    const at = this.figures.get(to)?.centre;

    if (from && at) {
      this.shoot({ shooter: 'raincannon', from, to: at, blocked: false });
    }
  }

  /** Send off what a shooter throws: its missile, a bolt of lightning, or a plain streak. */
  private shoot({ shooter, from, to, flight, blocked }: Launch): void {
    const { world, sounds } = this.stage;
    sounds.unit(shooter, 'fire', from);
    const missile = MISSILES[shooter];
    const first = missile && this.stage.textures.get(`slot:${missile.type}:0`);

    // The speed is in cells; a cell is TW pixels wide.
    const ticksAtLeast = (least: number) => {
      const far = Math.hypot(to.x - from.x, to.y - from.y);
      return flight || Math.max(least, Math.round((far / TW / missileSpeed(shooter)) * TPS));
    };

    if (missile && first) {
      // A missile may have a sound of its own for leaving and for landing (its .type file).
      sounds.unit(missile.type, 'fire', from);
      const sprite = this.stage.entities.addChild(new Sprite(first));
      sprite.zIndex = AIR_Z;
      // A bomb takes at least its six frames.
      const ticks = ticksAtLeast(missile.blast ? missile.frames : 1);
      this.missiles.push({ sprite, shooter, from, to, start: world.tick, ticks, blocked });
    } else if (shooter === 'thunderarcher') {
      this.effects.beam(from, to, 'shortzap');
    } else if (shooter === 'suncannon') {
      this.shells.push({
        from,
        to,
        start: world.tick,
        land: world.tick + ticksAtLeast(1),
        blocked,
        comet: new Comet(SHELL_SPARK),
      });
    }
  }

  /** A tick of the missiles and the shells: their frames, and the end of those that land. */
  private fly(): void {
    const { tick } = this.stage.world;

    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const missile = this.missiles[i]!;
      const { sprite, shooter, from, to } = missile;
      const landed = tick >= missile.start + missile.ticks;
      // Its bearing is taken on the board, whose cells are not square on the screen.
      const slot = missileSlot(shooter, (to.x - from.x) / TW, (to.y - from.y) / TH, tick);
      const frame = framed(this.stage.textures.get(`slot:${MISSILES[shooter]!.type}:${slot}`));

      if (!landed && frame) {
        show(sprite, frame);
        flyTo(missile, tick);
        continue;
      }

      this.land(missile, landed);
      sprite.destroy();
      this.missiles.splice(i, 1);
    }

    for (let i = this.shells.length - 1; i >= 0; i--) {
      const { land, blocked, to } = this.shells[i]!;

      if (tick >= land) {
        this.effects.burst(blocked ? FIELD_PUFF : SHELL_BURST, to, AIR_Z);
        this.stage.sounds.play(blocked ? 'sunfenceimpact' : 'impact', to);

        if (!blocked) {
          this.nimbians.scorch(to);
        }

        this.shells.splice(i, 1);
      }
    }
  }

  private land({ shooter, to, blocked }: Missile, landed: boolean): void {
    const { world, sounds } = this.stage;

    if (landed && blocked) {
      // A shot spent on a Sun Barricade's field ends in a puff of dust (anim.type, group C).
      this.effects.burst(FIELD_PUFF, to, AIR_Z);
      sounds.play('sunfenceimpact', to);
      return;
    }

    const { type, blast } = MISSILES[shooter]!;
    sounds.unit(type, 'impact', to);

    // The game picks one of the Ice Cannon's impact sounds at random; here by the tick.
    if (shooter === 'raincannon') {
      sounds.play(`icecannonimpact${1 + (world.tick % ICE_IMPACTS)}`, to);
    }

    // A bomb ends in its own blast; any other missile in the explosion of its impact. It lies on the
    // ground, under every unit there (seen in the game).
    if (landed) {
      this.effects.burst(blast ?? impactOf(shooter), to, blast ? FLOOR_Z : AIR_Z);
      this.nimbians.scorch(to);
    }
  }

  /** A frame of the screen: the missiles where they are now. */
  draw(): void {
    for (const missile of this.missiles) {
      flyTo(missile, this.stage.now);
    }

    this.tails.begin();

    for (const { from, to, start, land, comet } of this.shells) {
      const whole = (land - start) / TPS;
      const seconds = Math.min(whole, Math.max(0, (this.stage.now - start) / TPS));
      this.tails.draw(comet, seconds, (at) => ({
        x: from.x + ((to.x - from.x) * at) / whole,
        y: from.y + ((to.y - from.y) * at) / whole,
      }));
    }

    this.tails.finish();
  }

  /**
   * The field between every two posts joined into a barrier, a picture a cell. A Sun Barricade's
   * is a Force Field cell, north-south or east-west (fence.cpp, FUN_00464660); an Acid
   * Barricade's a cell of the range type, its five frames turning every 0.5 s (RainFenceProcess).
   * An Arc Spire has no standing field: its pulse is a bolt from post to post.
   */
  private drawBarriers(): void {
    const { world, fields } = this.stage;

    let laid = 0;
    // The pictures of the last tick serve again: a barrier stands for a long time.
    const lay = (frame: Frame, x: number, y: number) => {
      const field = (fields.children[laid] ?? fields.addChild(new Sprite())) as Sprite;
      laid++;
      show(field, frame);
      field.position.set(x, y);
    };

    for (const { from, to } of barriers(world)) {
      if (from.type === 'thunderfence') {
        this.pulse(from, to);
      }

      const along = from.x === to.x ? 'y' : 'x';
      const slot = FIELD_SLOTS[from.type]?.(along, world.tick);
      const frame = slot && this.stage.frameOf(slot, from.owner);

      if (!frame) {
        continue;
      }

      const [x0, y0] =
        along === 'x'
          ? [from.x + from.fx, from.y + (from.fy >> 1)]
          : [from.x + (from.fx >> 1), from.y + from.fy];
      const end = along === 'x' ? to.x : to.y;

      for (let at = along === 'x' ? x0 : y0; at < end; at++) {
        const { sx, sy } = along === 'x' ? project(at, y0) : project(x0, at);
        lay(frame, sx + TW - 1, sy + TH - 1);
      }
    }

    while (fields.children.length > laid) {
      fields.children.at(-1)!.destroy();
    }
  }

  private pulse(from: BuildingView, to: BuildingView): void {
    const a = this.figures.get(from.id)?.sprite;
    const b = this.figures.get(to.id)?.sprite;
    const pulsed = from.cooldown > (this.cooldowns.get(from.id) ?? Number.POSITIVE_INFINITY);

    if (a && b && pulsed) {
      this.effects.beam({ x: a.x, y: a.y - a.height / 2 }, { x: b.x, y: b.y - b.height / 2 });
    }
  }
}
