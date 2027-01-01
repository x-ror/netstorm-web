import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { buildAtlas, decodePng, encodeWebp, pack, type Picture } from '../atlas.js';

function picture(width: number, height: number, shade: number): Picture {
  return { width, height, pixels: new Uint8Array(width * height * 4).fill(shade) };
}

const sprite = (file: string) =>
  decodePng(readFileSync(new URL(`../public/sprites/${file}`, import.meta.url)));

const png = ({ width, height, pixels }: Picture) =>
  sharp(pixels, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();

test('a picture written as a WebP is read back with every pixel that shows', async () => {
  // More than 256 colours, some half clear, and one clear pixel at the end.
  const made = picture(300, 2, 255);
  made.pixels.forEach((_, i) => {
    made.pixels[i] = i % 4 === 3 ? 255 - (i % 3) * 100 : (i * 7) % 256;
  });
  made.pixels.fill(0, -4);
  const back = await sharp(await encodeWebp(made))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.deepEqual([back.info.width, back.info.height, back.info.channels], [300, 2, 4]);
  // The clear pixel stays clear; what colour lies under it is nobody's business.
  assert.equal(back.data.at(-1), 0);
  assert.deepEqual([...back.data.subarray(0, -4)], [...made.pixels.subarray(0, -4)]);
});

test('the sprites of both kinds, RGBA and palette, are read alike', () => {
  const golem = sprite('sunwalker/000_golem_064.png');
  assert.deepEqual([golem.width, golem.height, golem.pixels.length], [11, 25, 11 * 25 * 4]);
  // Its corners are clear and its middle is not.
  assert.equal(golem.pixels[3], 0);
  assert.equal(golem.pixels[(12 * 11 + 5) * 4 + 3], 255);
});

test('pictures are packed apart from each other and found again by their keys', async () => {
  const pictures = [
    picture(4, 2, 10),
    picture(3, 6, 20),
    picture(2000, 1, 30),
    picture(100, 1, 40),
  ];
  const { atlases, places } = pack(pictures);
  assert.equal(atlases.length, 1);

  for (const [i, [, x, y]] of places.entries()) {
    const at = (y * atlases[0]!.width + x) * 4;
    assert.equal(atlases[0]!.pixels[at], [10, 20, 30, 40][i]);

    // No two places overlap, and a gap of a pixel lies between neighbours.
    for (const [j, [, ox, oy]] of places.entries()) {
      const apart =
        x + pictures[i]!.width < ox
        || ox + pictures[j]!.width < x
        || y + pictures[i]!.height < oy
        || oy + pictures[j]!.height < y;
      assert.ok(i === j || apart, `${i} and ${j}`);
    }
  }

  const files = new Map([
    ['a.png', await png(pictures[0]!)],
    ['b.png', await png(pictures[1]!)],
  ]);
  const { atlas } = await buildAtlas(
    new Map([
      ['one', { file: 'a.png' }],
      ['same', { file: 'a.png', offset: [-2, -1] as [number, number] }],
      ['two', { file: 'b.png' }],
    ]),
    (file) => files.get(file)!,
  );
  assert.deepEqual(atlas.atlases, ['sprites/atlas-0.webp']);
  assert.deepEqual(atlas.frames.one!.slice(3), [4, 2]);
  // Keys that share a file share its place; a hot spot rides along.
  assert.deepEqual(atlas.frames.same, [...atlas.frames.one!, -2, -1]);
  assert.deepEqual(atlas.frames.two!.slice(3), [3, 6]);
});
