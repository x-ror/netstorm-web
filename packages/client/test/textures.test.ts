import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colourOf, isWorn, paint, paintOf, SIDE_COLOURS } from '../src/render/owner-colours.js';
import {
  GROUND_FRAMES,
  SKY,
  bridgeSlot,
  fringeSlot,
  groundFrame,
  windowSwitched,
  shoreFrame,
} from '../src/render/texture-selection.js';
import { glassPixels } from '../src/render/glass.js';

test('the glass of an invisible unit is half grey in its shape and clear everywhere', () => {
  const rgba = new Uint8ClampedArray([10, 20, 30, 255, 0, 0, 0, 0]);
  assert.deepEqual([...glassPixels(rgba)], [128, 128, 128, 0, 0, 0, 0, 0]);
});

test('the ground of an island is laid in whole pictures of three cells by three', () => {
  const pictures = new Set<number>();

  for (let y = 0; y < 60; y += 3) {
    for (let x = 0; x < 60; x += 3) {
      const first = groundFrame(x, y);
      assert.equal((first - GROUND_FRAMES[0]!) % 9, 0);
      pictures.add(first);
      // Row by row, as they are numbered in isle.type.
      assert.deepEqual(
        [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => groundFrame(x + (i % 3), y + Math.floor(i / 3))),
        [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => first + i),
      );
    }
  }

  assert.deepEqual([...pictures].sort(), [47, 56, 65, 74]);
});

test('an island cell gets the rim frame of the sides the sky is on', () => {
  assert.equal(shoreFrame(0, 0, 3), undefined); // inland: grass
  assert.deepEqual(
    [0, 1, 5].map((pick) => shoreFrame(SKY.west, 0, pick)),
    [0, 1, 0],
  );
  assert.equal(shoreFrame(SKY.south, 0, 0), 21);
  assert.equal(shoreFrame(SKY.north | SKY.west, 0, 1), 31);
  // Ground all round and sky across the south-west corner: an inside corner.
  assert.equal(shoreFrame(0, SKY.south, 0), 17);
  // A spit one cell wide has no frame of its own: the nearest corner, with its rock face.
  assert.equal(shoreFrame(SKY.north | SKY.south | SKY.west, 0, 0), 16);
  assert.equal(shoreFrame(SKY.north | SKY.south | SKY.east | SKY.west, 0, 0), 16);
});

test('rock hangs under the southern rim, with windows where somebody lives', () => {
  const north = shoreFrame(SKY.north, 0, 0)!;
  const south = shoreFrame(SKY.south, 0, 0)!;
  const west = shoreFrame(SKY.south | SKY.west, 0, 0)!;
  const east = shoreFrame(SKY.south | SKY.east, 0, 0)!;
  // The two inside corners the sky is south of have a piece of their own, the northern ones none.
  const inside = [SKY.south, SKY.east, SKY.north, SKY.west].map((c) => shoreFrame(0, c, 0)!);
  assert.deepEqual(
    [north, south, west, east, ...inside].map((shore) => fringeSlot(shore, 0, true)),
    [undefined, 0, 39, 63, 81, 82, undefined, undefined],
  );

  const all = (shore: number, inhabited: boolean) =>
    [
      ...new Set(Array.from({ length: 100 }, (_, pick) => fringeSlot(shore, pick, inhabited)!)),
    ].sort((a, b) => a - b);
  // Nobody's island: bare rock. Somebody's: lit windows too, none of them dark at first.
  assert.deepEqual(all(south, false), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(all(west, true), [39, 40, 41, 43]);
  assert.deepEqual(
    all(south, true).slice(9),
    Array.from({ length: 15 }, (_, i) => 9 + 2 * i),
  );

  // A window is put out and lit again; bare rock has none.
  assert.deepEqual([9, 10, 37, 38, 41, 44, 68].map(windowSwitched), [10, 9, 38, 37, 42, 43, 67]);
  assert.deepEqual([0, 8, 39, 40, 63, 81, 82].map(windowSwitched), Array(7).fill(undefined));
});

test('a cell of bridge shows the frame of the sides it joins on', () => {
  // A straight north-south cell (the letter J of bridge.type): whole, cracked and hard.
  assert.deepEqual(
    (['whole', 'cracked', 'hard'] as const).map((strength) => bridgeSlot(5, strength, 1)),
    [35, 37, 40],
  );
  // One cell in five takes the second frame of its letter, and keeps it when it cracks.
  assert.deepEqual([bridgeSlot(7, 'whole', 0), bridgeSlot(7, 'cracked', 0)], [4, 6]);
  assert.deepEqual([bridgeSlot(7, 'whole', 3), bridgeSlot(7, 'cracked', 3)], [3, 5]);
  // A corner, a cross, a stump that hangs on its western neighbour.
  assert.deepEqual(
    [3, 15, 8].map((links) => bridgeSlot(links, 'whole', 1)),
    [32, 0, 50],
  );
  // Bridge laid without a piece joins on every side.
  assert.equal(bridgeSlot(0, 'whole', 1), 0);
});

/** An orange of the rim, a plank colour that is not a rail colour, and a grey rail. */
const pixels = () => new Uint8ClampedArray([185, 123, 71, 255, 178, 103, 54, 255, 82, 90, 99, 255]);

test('rims and bridge rails take the colour of their side; other pictures keep theirs', () => {
  assert.equal(paintOf('shore:wind:3'), 'rim');
  assert.equal(paintOf('slot:bridge:41'), 'rail');
  assert.equal(paintOf('slot:bridgeconnector:2'), 'cloth');
  assert.equal(paintOf('slot:suntower:0'), null);
  const rim = pixels();
  paint(rim, 'rim', 'red');
  assert.deepEqual(Array.from(rim.slice(0, 3)), [119, 9, 9]);
  const rail = pixels();
  paint(rail, 'rail', 'blue');
  // On a bridge the plank keeps its orange, the rail turns blue.
  assert.deepEqual([...rail], [185, 123, 71, 255, 178, 103, 54, 255, 68, 105, 134, 255]);
});

test('every side has a colour of its own, by its number and not by who it is with', () => {
  assert.deepEqual([1, 2, 3, 4].map(colourOf), ['blue', 'red', 'white', 'green']);
  assert.equal(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(colourOf)).size, 8);
  const rims = SIDE_COLOURS.map((colour) => {
    const rim = pixels();
    paint(rim, 'rim', colour);
    return rim.slice(0, 3).join();
  });
  assert.equal(new Set(rims).size, SIDE_COLOURS.length);
});

test('what a unit wears turns the colour of its side, and a gun wears none', () => {
  assert.equal(paintOf('slot:sunwalker:3'), 'cloth');
  assert.equal(paintOf('slot:windballoon:0'), 'airship');
  assert.equal(paintOf('slot:suncannon:0'), null);
  assert.equal(paintOf('ground:neutral:0'), null);
  // A grey of a Priest's robe, and the brown of the skin beside it.
  const robe = () => new Uint8ClampedArray([0x52, 0x52, 0x6b, 255, 0xc1, 0x87, 0x50, 255]);
  const red = robe();
  paint(red, 'cloth', 'red');
  assert.deepEqual([...red], [0xc9, 0x9b, 0x8d, 255, 0xc1, 0x87, 0x50, 255]);
  assert.ok(isWorn(robe(), 'cloth'));
  assert.ok(!isWorn(new Uint8ClampedArray([0xc1, 0x87, 0x50, 255]), 'cloth'));
});
