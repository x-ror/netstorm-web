import { TPS } from '@netstorm/sim';
import { Graphics, type Sprite } from 'pixi.js';
import { rise, sparkColour, type Spark } from './burning.js';
import { burstFrame, type Burst } from './effects.js';
import { Dots } from './dots.js';
import { BOLT_LIFE, boltLines, makeBolt, tremble, type Bolt } from './lightning.js';
import type { Point } from './projection.js';
import { COLLAPSE, PIECE, scatter, shatter, SHRAPNEL, type Piece } from './shrapnel.js';
import { blow, makeSmoke, puffColour, type Smoke } from './smoke.js';
import { show, spriteOf, type Frame, type Stage } from './stage.js';

/** The white core of a bolt and its pale-cyan edge (palette 0xc3 and 0x55 of the original). */
const BOLT_CORE = 0xffffff;
const BOLT_EDGE = 0x81c0b9;
/** A Sun Cannon's tail: how far from the shell its sparks are thrown, and how long they live, which
 * is not read (`?`). */
const TAIL_SPREAD = 3;
const TAIL_LIFE = 4;

/** What is there for a moment and belongs to no unit: explosions, bolts of lightning, sparks, smoke
 * and the pieces of what has gone to pieces. */
export class EffectsLayer {
  /** Fire on what is below half its hit points (burning.ts), and the tails of shells; a hit itself
   * shows nothing on the unit, as in the original. */
  readonly sparks: Spark[] = [];
  readonly pieces: Piece[] = [];
  private readonly smokes: Smoke[] = [];
  /** Runs of frames played once at a place: explosions, the mark of a Spell. */
  private readonly bursts: (Burst & { at: Point; z: number; start: number; sprite?: Sprite })[] =
    [];

  private readonly strikes: Bolt[] = [];
  private readonly dots: Dots;
  private readonly strikeG: Graphics;

  constructor(private readonly stage: Stage) {
    this.dots = new Dots(stage.fire);
    // Over every unit, as the bolt of a Vander Tower is.
    this.strikeG = stage.strikes.addChild(new Graphics());
  }

  burst(run: Burst, at: Point, z: number): void {
    const seconds = run.seconds + Math.random() * (run.spread ?? 0);
    this.bursts.push({
      ...run,
      seconds,
      at: { x: at.x, y: at.y },
      z,
      start: this.stage.world.tick,
    });
  }

  /** A bolt of lightning between two points, built as the original builds it (lightning.ts). */
  beam(from: Point, to: Point, sound = 'thundercrack', life = BOLT_LIFE): void {
    if (from.x === to.x && from.y === to.y) {
      return;
    }

    this.stage.sounds.play(sound, to);
    this.strikes.push(makeBolt(from, to, this.stage.now, life));
  }

  /** Sparks of a Sun Cannon's tail, thrown about a point. */
  throwTail(at: Point, count: number): void {
    for (let n = 0; n < count; n++) {
      this.sparks.push({
        x: at.x + (Math.random() * 2 - 1) * TAIL_SPREAD,
        y: at.y + (Math.random() * 2 - 1) * TAIL_SPREAD,
        life: TAIL_LIFE,
      });
    }
  }

  smoke(at: Point): void {
    this.smokes.push(makeSmoke(at.x, at.y));
  }

  /** A picture that hangs at a point goes to pieces there. */
  shatter({ texture, spot }: Frame, at: Point, falls: boolean): void {
    shatter(
      this.pieces,
      texture,
      at.x - spot.x * texture.width,
      at.y - spot.y * texture.height,
      falls ? COLLAPSE : SHRAPNEL,
    );
  }

  /** `dt` tenths of a second go by. */
  advance(dt: number): void {
    rise(this.sparks, dt);
    scatter(this.pieces, dt);

    for (let i = this.smokes.length - 1; i >= 0; i--) {
      if (!blow(this.smokes[i]!, dt)) {
        this.smokes.splice(i, 1);
      }
    }

    this.drawStrikes(dt);
    this.playBursts(this.stage.now);
  }

  /** Show the frame of each run at the time `now`, in ticks. */
  playBursts(now: number): void {
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const effect = this.bursts[i]!;
      const step = burstFrame(effect, effect.seconds, (now - effect.start) / TPS);
      const frame =
        step === null ? undefined : this.stage.frameOf([effect.type, effect.first + step]);

      if (!frame) {
        effect.sprite?.destroy();
        this.bursts.splice(i, 1);
        continue;
      }

      effect.sprite ??= this.stage.entities.addChild(spriteOf(frame));
      show(effect.sprite, frame);
      effect.sprite.position.set(effect.at.x, effect.at.y);
      effect.sprite.zIndex = effect.z;
    }
  }

  /** The bolts of lightning, trembling, and gone when their points are. */
  private drawStrikes(dt: number): void {
    if (this.strikes.length === 0) {
      return;
    }

    const { now } = this.stage;
    this.strikeG.clear();

    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const strike = this.strikes[i]!;

      if (now >= strike.start + strike.life + 1) {
        this.strikes.splice(i, 1);
        continue;
      }

      const lines = boltLines(strike, now);
      tremble(strike, dt);

      for (const edge of [true, false]) {
        for (const line of lines.filter((l) => l.edge === edge)) {
          this.strikeG.moveTo(line.x0, line.y0).lineTo(line.x1, line.y1);
        }

        this.strikeG.stroke({ color: edge ? BOLT_EDGE : BOLT_CORE, width: 1 });
      }
    }
  }

  /** The pieces, the smoke and the sparks where they are now. */
  drawParticles(): void {
    const { dots } = this;
    dots.begin();

    for (const { x, y, colour } of this.pieces) {
      dots.lay(Math.round(x), Math.round(y), PIECE, PIECE, colour);
    }

    for (const smoke of this.smokes) {
      for (const { x, y, life } of smoke.puffs) {
        dots.lay(Math.round(x), Math.round(y), 2, 1, puffColour(life));
      }
    }

    for (const { x, y, life } of this.sparks) {
      // Five pixels of one colour: a square of two by two and one over it.
      const colour = sparkColour(life);
      dots.lay(Math.round(x), Math.round(y) - 1, 2, 2, colour);
      dots.lay(Math.round(x), Math.round(y) - 2, 1, 1, colour);
    }

    dots.finish();
  }

  inspect() {
    return {
      bursts: this.bursts.map((effect) => ({
        type: effect.type,
        first: effect.first,
        start: effect.start,
        expires: effect.start + effect.frames * effect.seconds * TPS,
        initialized: effect.sprite !== undefined,
      })),
      beams: this.strikes.length,
      smokes: this.smokes.length,
    };
  }
}
