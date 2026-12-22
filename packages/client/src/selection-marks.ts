import type { Graphics, Texture } from 'pixi.js';
import { FRAME_BOXES } from './frame-boxes.js';
import { SLOT_COUNTS } from './slots.js';

/**
 * What marks the selected unit, and no other (FUN_004c2f30 of netstorm.game 10.82): two corners
 * under its feet in the colour of its side, and over its head a bar of its hit points, full as well
 * as not, or of the work left on it. Both are laid on the box of the frame it is drawn by.
 */
export interface Box {
  /** From the hot spot of the frame. */
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Bar {
  color: number;
  /** How much of it is full, 0 to 1. */
  share: number;
}

/** Entries of the original's palette, GIFCLOUD.COL. */
const COLOR = {
  own: 0x7db0b3,
  enemy: 0xa74238,
  health: 0x76ad69,
  hurt: 0xefbc2d,
  dying: 0xff0000,
  work: 0xa0972b,
  back: 0x000000,
} as const;
const HURT = 0.5; // the share of its hit points at which a bar turns yellow
const DYING = 0.25; // and red
const ARM = 4; // an arm of a corner is a quarter of the box's side
const ARM_LINES = [0, 1]; // drawn twice, the second time a pixel further in
const BAR_HEIGHT = 3;
const BAR_LIFT = 5; // from the top of the box up to the top of the first bar
const BAR_STEP = 3; // and from one bar up to the next: they share the line between them
/** Numbers of a run in frame-boxes.ts: its first slot, then the box. */
const RUN = 5;

/** The box of every frame that has one. */
export function frameBoxes(textures: ReadonlyMap<string, Texture>): WeakMap<Texture, Box> {
  const boxes = new WeakMap<Texture, Box>();

  for (const [type, runs] of Object.entries(FRAME_BOXES)) {
    for (let at = 0; at < runs.length; at += RUN) {
      const [first, width, height, left, top] = runs.slice(at, at + RUN) as [
        number,
        number,
        number,
        number,
        number,
      ];
      const next = runs[at + RUN] ?? SLOT_COUNTS[type]!;

      for (let slot = first; slot < next; slot++) {
        const texture = textures.get(`slot:${type}:${slot}`);

        if (texture) {
          boxes.set(texture, { left, top, width, height });
        }
      }
    }
  }

  return boxes;
}

export function healthBar(share: number): Bar {
  if (share <= DYING) {
    return { color: COLOR.dying, share };
  }

  return { color: share <= HURT ? COLOR.hurt : COLOR.health, share };
}

export function workBar(share: number): Bar {
  return { color: COLOR.work, share };
}

/** Draw the marks about the hot spot of the unit's frame, the bars from the lowest up. */
export function drawMarks(
  graphics: Graphics,
  { left, top, width, height }: Box,
  enemy: boolean,
  bars: readonly Bar[],
): void {
  const across = Math.trunc(width / ARM);
  const up = Math.trunc((height - 1) / ARM);
  const right = left + width;
  const bottom = top + height;
  graphics.clear();

  for (const inset of ARM_LINES) {
    const foot = bottom - inset;
    graphics
      .rect(left + inset, foot - up, 1, up + 1)
      .rect(right - inset, foot - up, 1, up + 1)
      .rect(left + inset, foot, across + 1, 1)
      .rect(right - inset - across, foot, across + 1, 1);
  }

  graphics.fill(enemy ? COLOR.enemy : COLOR.own);

  for (const [i, { color, share }] of bars.entries()) {
    const y = top - BAR_LIFT - i * BAR_STEP;
    const full = Math.trunc(width * Math.max(0, Math.min(1, share)));
    graphics.rect(left - 1, y - 1, width + 2, BAR_HEIGHT + 2).fill(COLOR.back);

    if (full > 0) {
      graphics.rect(left, y, full, BAR_HEIGHT).fill(color);
    }
  }
}
