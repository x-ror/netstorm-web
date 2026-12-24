import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { slimUnits } from '../src/game/unit-data.js';
import { burn, burners, rise, sparkColour, streaksOf, type Spark } from '../src/render/burning.js';
import { breakUp, COLLAPSE, scatter, SHRAPNEL, type Piece } from '../src/render/shrapnel.js';
import { MUZZLES } from '../src/render/muzzles.js';
import { ME } from '../src/game/setup.js';
import { shotFrame } from '../src/render/gun-frames.js';
import { SLOT_COUNTS } from '../src/render/slots.js';
import { altitude, bodyUp, hang, overhead, shade, spread } from '../src/render/flight.js';
import { FAST, Growth } from '../src/render/growth.js';
import { boltLines, makeBolt } from '../src/render/lightning.js';
import { blow, makeSmoke, puffColour } from '../src/render/smoke.js';
import {
  alongBarrel,
  nearSide,
  MISSILES,
  SPELL_BURSTS,
  type Burst,
  burstFrame,
  CAUGHT_BURST,
  DEATH_BURST,
  impactOf,
  missileSlot,
  missileSpeed,
} from '../src/render/effects.js';
import { entityAt } from '../src/input/ui-state.js';
import { skirmish } from './data.js';

test('missiles point the way they fly, and effects are runs of shipped slots', () => {
  // The Crossbow's bolt has twenty bearings from north: east is the fifth, south the tenth.
  assert.deepEqual(
    [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ].map(([dx, dy]) => missileSlot('windarcher', dx!, dy!, 0)),
    [0, 5, 10, 15],
  );
  // The Thunder Cannon's has four, with three frames to each.
  assert.deepEqual(
    [0, 1, 2, 3].map((tick) => missileSlot('thundercannon', 1, 0, tick)),
    [3, 4, 5, 3],
  );
  assert.equal(missileSlot('sunarcher', -3, 2, 7), 0);
  assert.deepEqual(['windarcher', 'sunarcher', 'raincannon'].map(missileSpeed), [35, 35, 20]);
  // A Whirligig's bomb has one bearing and tumbles through six frames, then blasts.
  assert.deepEqual(
    [4, 5, 6].map((tick) => missileSlot('sunflyer', 0, 1, tick)),
    [4, 5, 0],
  );
  const { first, frames } = MISSILES.sunflyer!.blast!;
  assert.deepEqual([first, frames], [6, 17]);
  // A unit goes up in the second large explosion; an Ice Cannon's shot lands with a kaboom.
  assert.equal(DEATH_BURST.first, 35);
  assert.deepEqual(
    ['raincannon', 'windarcher'].map((s) => impactOf(s).first),
    [58, 66],
  );

  const runs = [
    ...Object.values(MISSILES).flatMap((m) => (m.blast ? [m.blast] : [])),
    ...Object.values(MISSILES).map((m) => ({
      type: m.type,
      first: 0,
      frames: m.bearings * m.frames,
    })),
    DEATH_BURST,
    CAUGHT_BURST,
    ...Object.values(SPELL_BURSTS).flatMap((b) =>
      [b.each, b.here].filter((run) => run !== undefined),
    ),
  ];

  for (const run of runs) {
    assert.ok(run.first + run.frames <= SLOT_COUNTS[run.type]!, run.type);
  }
});

test('an explosion keeps the pace of the original, whatever the rate of the screen', () => {
  const lasts = (run: Burst) => {
    const seconds = run.seconds;
    let shown = 0;

    while (burstFrame(run, seconds, shown * seconds) !== null) {
      shown++;
    }

    return Math.round(shown * seconds * 100) / 100;
  };
  // Timed in a recording at 15 frames a second: about 1 s for a unit, 0,55 s for a shell.
  assert.deepEqual([DEATH_BURST, CAUGHT_BURST].map(lasts), [0.92, 0.44]);
  assert.deepEqual(
    [0, 0.039, 0.04, 0.1, 0.91, 0.92].map((at) => burstFrame(DEATH_BURST, 0.04, at)),
    [0, 0, 1, 2, 22, null],
  );
  // The mark of a Graviton plays back to its first frame; one before its start shows the first.
  const mark = SPELL_BURSTS.bombgraviton!.each!;
  assert.deepEqual(
    [-0.02, 0.45, 0.5, 0.95, 1].map((at) => burstFrame(mark, 0.05, at)),
    [0, 9, 9, 0, null],
  );
});

test('a unit burns below half its hit points, with a streak more for each tenth lost', () => {
  assert.deepEqual(
    [100, 50, 49, 40, 39, 10, 9, 1, 0].map((hp) => streaksOf(hp, 100)),
    [0, 0, 2, 2, 3, 5, 6, 6, 0],
  );
  // slimUnits keeps the field the client reads it from.
  const raw = JSON.parse(
    readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8'),
  );
  const fire = burners(slimUnits(raw));
  assert.ok(fire.has('suncannon') && fire.has('bulf') && !fire.has('sunwalker'));

  // An anchor throws a spark when the dice allow; a spark rises and dies within 0.9 s.
  const sparks: Spark[] = [];
  burn(sparks, [[3, 4]], 10, 20, 1, () => 0);
  assert.deepEqual(sparks, [{ x: 13, y: 24, life: 4 }]);
  rise(sparks, 1);
  assert.deepEqual(sparks, [{ x: 13, y: 22, life: 3 }]);
  rise(sparks, 3);
  assert.deepEqual(sparks, []);
  // It goes from pale yellow to orange, in the colours of the palette.
  assert.deepEqual([9, 5, 1, 0].map(sparkColour), [0xe9e081, 0xdbb77b, 0xee7e28, 0xee7e28]);
});

test('a destroyed unit breaks into its pixels, which fly out, fall and are gone in 0.55 s', () => {
  const pieces: Piece[] = [{ x: 0, y: 0, vx: 1, vy: -14, fall: 6, life: 3, colour: 0 }];
  scatter(pieces, 1);
  assert.deepEqual(pieces, [{ x: 1, y: -14, vx: 1, vy: -8, fall: 6, life: 2, colour: 0 }]);
  scatter(pieces, 2);
  assert.deepEqual(pieces, []);
});

test('a missile leaves from the launch point of the frame its gun fires on', () => {
  const world = skirmish();
  const guns = new Map();
  const at = (type: string, facing: 0 | 1 | 2 | 3) => {
    const b = world.spawnBuilding(type, ME, 60, 60, facing);
    return MUZZLES[type]![shotFrame(b, guns)!];
  };
  // A Sun Cannon facing east fires on slot 27, from the end of its barrel (_shapes.shp).
  assert.deepEqual(at('suncannon', 1), [-8, -25]);
  // A Thunder Cannon facing north fires on its eighth frame, from high up its barrel.
  assert.deepEqual(at('thundercannon', 0), [-21, -85]);
  assert.equal(MUZZLES.sunarcher!.length, 33);
});

test('the missile of a cannon flies along its barrel, not to the middle of its target', () => {
  const muzzle = { x: 100, y: 50 };
  const middle = { x: 300, y: 70 };
  assert.deepEqual(alongBarrel(muzzle, middle, 1), { x: 300, y: 50 }); // east: along its row
  assert.deepEqual(alongBarrel(muzzle, { x: 120, y: -200 }, 0), { x: 100, y: -200 }); // north
  // It stops where it touches its target: the side facing the gun.
  assert.deepEqual(nearSide(10, 20, 4, 4, 1), [10, 22]);
  assert.deepEqual(nearSide(10, 20, 4, 4, 0), [12, 24]);
  assert.deepEqual(nearSide(10, 20, 4, 4, -1), [12, 22]);
});

test('a building going up shows its pixels from the base up, as many as the work done', () => {
  // A picture 6 wide and 6 high, its top row clear.
  const rgba = new Uint8ClampedArray(6 * 6 * 4);

  for (let i = 6; i < 36; i++) {
    rgba.set([10, 20, 30, 255], i * 4);
  }

  const growth = new Growth(rgba, 6, 6, () => 0.5);
  const shown = () => [...Array(36).keys()].filter((i) => growth.out[i * 4 + 3]! > 0);
  growth.step(0, 0);
  // Only the seeds of the edge: the lowest row.
  assert.ok(shown().every((i) => i >= 30));
  growth.step(1, 0.5);
  assert.ok(shown().length >= 15);
  assert.ok(shown().some((i) => i >= 30));
  // Done, and time enough for every pixel to take its own colour.
  growth.step(1, 1);
  growth.step(20, 1);
  assert.deepEqual([...growth.out], [...rgba]);

  // A unit from a Workshop takes its colours 0.2 s after its last pixel is there.
  const quick = new Growth(rgba, 6, 6, () => 0.5, FAST);
  quick.step(1, 1);
  assert.notDeepEqual([...quick.out], [...rgba]);
  quick.step(1, 1);
  quick.step(1, 1);
  assert.deepEqual([...quick.out], [...rgba]);
});

test('a bolt runs crooked from one point exactly to the other, with twigs, and is gone in 0.4 s', () => {
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bolt = makeBolt({ x: 0, y: 0 }, { x: 100, y: 0 }, 0, 3, random);
  const main = bolt.points.filter((p) => p.intensity === 1);
  assert.deepEqual([main.at(-1)!.x, main.at(-1)!.y], [100, 0]);
  assert.ok(main.length >= 8 && main.length <= 14, `${main.length}`);
  assert.ok(bolt.points.some((p) => p.intensity === 0.125));
  // It grows within the first tenth, and its lines are gone after its life.
  assert.ok(boltLines(bolt, 0.05).length < boltLines(bolt, 1).length);
  assert.equal(boltLines(bolt, 4).length, 0);
});

test('a picture breaks in clumps: a salvaged one from its foot up, a destroyed one at once', () => {
  let seed = 1;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  const picture = { width: 40, height: 80, rgba: new Uint8ClampedArray(40 * 80 * 4).fill(255) };
  picture.rgba[3] = 0; // but for the corner of it
  const salvaged: Piece[] = [];
  breakUp(salvaged, picture, 100, 200, COLLAPSE, random);
  const cells = new Set(salvaged.map(({ x, y }) => `${x},${y}`));
  assert.equal(salvaged.length, 20 * 40 - 1);
  assert.equal(cells.size, salvaged.length); // each piece once
  assert.ok(salvaged.every(({ x, y }) => x >= 100 && x < 140 && y >= 200 && y < 280));
  // It falls from rest and lasts up to two and a half seconds, the top longer than the foot.
  assert.ok(salvaged.every(({ vx, vy, life }) => vx === 0 && vy === 0 && life > 0 && life <= 26));
  const longest = (from: number) =>
    Math.max(...salvaged.filter(({ y }) => y >= from && y < from + 8).map(({ life }) => life));
  assert.ok(longest(200) > 15 && longest(272) < 10, `${longest(200)}, ${longest(272)}`);

  const destroyed: Piece[] = [];
  breakUp(destroyed, picture, 0, 0, SHRAPNEL, random);
  assert.ok(destroyed.every(({ life }) => life >= 0.5 && life <= 6.5));
  // Pieces of a clump fly together: far fewer speeds than pieces.
  const speeds = new Set(destroyed.map(({ vx, vy }) => `${vx},${vy}`));
  assert.ok(speeds.size < destroyed.length / 2, `${speeds.size} of ${destroyed.length}`);
});

test('an Ice Cannon’s smoke blows ten puffs and fades from pale to deep blue-green', () => {
  const smoke = makeSmoke(0, 0);
  let alive = true;

  for (let t = 0; t < 40 && alive; t++) {
    alive = blow(smoke, 1, () => 0.5);
  }

  assert.equal(smoke.left, 0);
  assert.ok(smoke.puffs.every((p) => p.x < 0 && p.y < 0)); // up and to the left
  assert.equal(puffColour(100), 0x9bd2ce);
  assert.equal(puffColour(0), 0x366482);
});

test('what flies hangs over its place, and its shadow stays on the ground', () => {
  const world = skirmish();
  const near = (a: readonly number[], b: readonly number[]) =>
    a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 1e-6, `${a} is not ${b}`));
  const base = world.spawnBuilding('sunaviary', ME, 60, 60);
  const flyer = world.spawnFlyer('sunflyer', ME, base);
  // A Whirligig leaves its base at the height it rose to, then climbs to its place over it.
  near(hang(flyer, undefined, 0, 2), [1.95, -1.5]);
  assert.ok(hang(flyer, [1.95, -1.5], 0, 2)[1] < -1.5);
  near(hang(flyer, [2, -2.6], 0, 2), [2, -2.5]);
  // On its way to a target it gains the rest evenly: halfway there it is halfway up.
  flyer.target = base.id;
  let at = hang(flyer, [2, -2.5], 10, 2);

  for (let left = 9.8; left > 5; left -= 0.2) {
    at = hang(flyer, at, left, 2);
  }

  assert.ok(Math.abs(at[1] + 3.25) < 0.05, `${at[1]}`);
  near(hang(flyer, at, 0.1, 20), [2, -4]);
  // Its shadow lies half a cell north of the target's middle.
  near([2 + shade(flyer, 4)[0], -4 + shade(flyer, 4)[1]], [1.4, -0.5]);
  // Over a building the first is a cell farther north, the next two west and east of it.
  near(hang(flyer, at, 0.1, 20, spread(base, 0)), [2, -5]);
  near(hang(flyer, at, 0.1, 20, spread(base, 1)), [1, -3]);
  near(hang(flyer, at, 0.1, 20, spread(base, 2)), [3, -3]);
  near(spread(world.spawnTransport('sunwalker', ME, 50, 40), 0), [0, 0]);
  // A Dust Devil spins on the ground itself.
  near(hang(world.spawnFlyer('windflyer', ME, base), undefined, 0, 3), [0, 0]);

  const balloon = world.spawnTransport('sunballoon', ME, 40, 40);
  assert.equal(altitude(balloon, 2), 0);
  near(shade(balloon, 0), [0.1, -0.3]);
  balloon.aloft = true;
  balloon.climbing = 10; // of the 20 ticks its climb takes
  assert.equal(altitude(balloon, 2), 2);
  balloon.climbing = 0;
  assert.equal(altitude(balloon, 2), 4);
  near(shade(balloon, 4), [2.1, 3.7]);
  assert.equal(bodyUp(0), 0);
  // It is picked where it is seen, not where its shadow lies.
  const up = Math.round(overhead(balloon, 2));
  assert.equal(entityAt(world.view(), 40, 40 - up, ME)?.id, balloon.id);
  assert.notEqual(entityAt(world.view(), 40, 40, ME)?.id, balloon.id);
});
