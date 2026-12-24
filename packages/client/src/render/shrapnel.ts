/**
 * What is left of a unit that goes: its picture breaks into its pixels. A unit destroyed by damage
 * throws them out from its middle (FlyingShrapnel of netstorm.game 10.82, FUN_004719f0), one
 * salvaged lets them fall (Collapse, FUN_004729a0), and the acid draws them to the posts of its
 * Barricade. Time is in tenths of a second, as burning.ts counts it.
 */
import type { Texture } from 'pixi.js';
import { pixelsOf } from './burning.js';

export interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  fall: number;
  life: number;
  colour: number;
}

type Picture = NonNullable<ReturnType<typeof pixelsOf>>;

/** A way for a picture to break: how much faster its pixels fall each tenth, and what speed and
 * time a clump of them gets by where it was in the picture. */
interface Breaking {
  fall: number;
  fling(
    x: number,
    y: number,
    picture: Pick<Picture, 'width' | 'height'>,
    random: () => number,
  ): Pick<Piece, 'vx' | 'vy' | 'life'>;
}

/* biome-ignore-start lint/style/noMagicNumbers: the numbers of FlyingShrapnel, Collapse and Fall, and RGBA bytes */
/** One piece is two pixels by two: a quarter as many to draw, the look the same. */
export const PIECE = 2;

/** A clump flies out at 0.3 of its distance from the middle a tenth, and up by 14 to 20 more,
 * falling 6 pixels a tenth faster each tenth; it lasts 0.05 to 0.55 s. */
export const SHRAPNEL: Breaking = {
  fall: 6,
  fling: (x, y, { width, height }, random) => ({
    vx: (x - width / 2) * 0.3,
    vy: (y - height / 2) * 0.3 - (14 + random() * 6),
    life: 0.5 + random() * 5,
  }),
};

/** A salvaged picture's pixels drop from rest, 0.24 faster each tenth. The top ones last longest, up
 * to 2.5 s, the bottom ones go first: by the root of the height they have under them. */
export const COLLAPSE: Breaking = {
  fall: 0.24,
  fling: (_x, y, { height }, random) => ({
    vx: 0,
    vy: 0,
    life: (0.1 + random() * 2.4) * Math.sqrt((height - y + 1) / height) * 10,
  }),
};

/** A cell of bridge that drops rains down (FUN_00472c00): from rest, drifting right by its row's
 * share of the height a tenth, falling 1.2 faster each tenth; the top rows last longest, up to
 * 2.55 s, the bottom ones go first. */
export const FALL: Breaking = {
  fall: 1.2,
  fling: (_x, y, { height }, random) => ({
    vx: y / height,
    vy: 0,
    life: 3.5 + random() * (12.5 + 12 * (1 - y / height) - 3.5),
  }),
};

/** A clump is 3 to 5 pixels wide and high (FUN_004718a0): two pieces, or now and then three. */
const clump = (random: () => number) => Math.round((3 + Math.floor(random() * 3)) / 2);

/** Break a picture whose top left is at (left, top) into pieces. Those of a clump keep together,
 * and go one by one within a tenth. */
export function breakUp(
  pieces: Piece[],
  picture: Picture,
  left: number,
  top: number,
  { fall, fling }: Breaking,
  random: () => number = Math.random,
): void {
  const { width, height, rgba } = picture;
  const across = Math.ceil(width / PIECE);
  const gone = new Uint8Array(across * Math.ceil(height / PIECE));

  const breakOff = (x: number, y: number, flung: ReturnType<typeof fling>) => {
    const at = (y * width + x) * 4;
    const piece = (y / PIECE) * across + x / PIECE;

    if (x >= width || y >= height || rgba[at + 3] === 0 || gone[piece]) {
      return;
    }

    gone[piece] = 1;
    pieces.push({
      x: left + x,
      y: top + y,
      vx: flung.vx,
      vy: flung.vy,
      fall,
      life: flung.life + random(),
      colour: (rgba[at]! << 16) | (rgba[at + 1]! << 8) | rgba[at + 2]!,
    });
  };

  for (let y = 0; y < height; y += PIECE) {
    for (let x = 0; x < width; x += PIECE) {
      if (rgba[(y * width + x) * 4 + 3] === 0 || gone[(y / PIECE) * across + x / PIECE]) {
        continue;
      }

      const flung = fling(x, y, picture, random);
      const wide = clump(random);
      const high = clump(random);

      for (let dy = 0; dy < high; dy++) {
        for (let dx = 0; dx < wide; dx++) {
          breakOff(x + dx * PIECE, y + dy * PIECE, flung);
        }
      }
    }
  }
}

/** The same with the picture of a texture. */
export function shatter(
  pieces: Piece[],
  texture: Texture,
  left: number,
  top: number,
  way: Breaking,
): void {
  const picture = pixelsOf(texture);

  if (picture) {
    breakUp(pieces, picture, left, top, way);
  }
}

/** The acid pulls a unit apart: every pixel flies straight to the top of the nearer post, more or
 * less, and is there as its time runs out, up to two seconds (DissolveEffect, FUN_0045d6f0). The
 * top is 20.8 pixels west and 36.3 north of the far corner of the post. */
const DISSOLVE = { spread: 10, stray: 0.25, least: 0.5, west: 20.8, north: 36.3 } as const;

export interface Pull {
  /** The far corners of the two posts, the western or northern one first. */
  posts: readonly [{ x: number; y: number }, { x: number; y: number }];
  /** Whether they stand on one row, not one column. */
  level: boolean;
}

export function dissolve(
  pieces: Piece[],
  texture: Texture,
  left: number,
  top: number,
  { posts, level }: Pull,
  random: () => number = Math.random,
): void {
  const picture = pixelsOf(texture);

  if (!picture) {
    return;
  }

  const { width, height, rgba } = picture;
  const half = (level ? width : height) / 2;

  for (let y = 0; y < height; y += PIECE) {
    for (let x = 0; x < width; x += PIECE) {
      const at = (y * width + x) * 4;

      if (rgba[at + 3] === 0) {
        continue;
      }

      const along = level ? x : y;
      const life = (Math.abs(along - half) / half + random()) * DISSOLVE.spread;
      const stray = (random() * 2 - 1) * half * 2 * DISSOLVE.stray;
      const post = posts[along + stray < half ? 0 : 1];
      const lasts = Math.max(life, DISSOLVE.least);
      pieces.push({
        x: left + x,
        y: top + y,
        vx: (post.x - DISSOLVE.west - left - x) / lasts,
        vy: (post.y - DISSOLVE.north - top - y) / lasts,
        fall: 0,
        life: lasts,
        colour: (rgba[at]! << 16) | (rgba[at + 1]! << 8) | rgba[at + 2]!,
      });
    }
  }
}

/** Move the pieces on by `dt` tenths of a second; the spent ones go. */
export function scatter(pieces: Piece[], dt: number): void {
  let kept = 0;

  for (const piece of pieces) {
    piece.life -= dt;
    piece.x += piece.vx * dt;
    piece.y += piece.vy * dt;
    piece.vy += piece.fall * dt;

    if (piece.life > 0) {
      pieces[kept++] = piece;
    }
  }

  pieces.length = kept;
}
/* biome-ignore-end lint/style/noMagicNumbers: see above */
