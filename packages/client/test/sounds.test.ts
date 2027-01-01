import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { ARM_BUILT, discSpin, homeIsland } from '@netstorm/sim';
import { createAlarm } from '../src/audio/alarm.js';
import { ENEMY, ME } from '../src/game/setup.js';
import { overlayOf } from '../src/render/animations.js';
import { struggleOf, type Struggle } from '../src/render/altar-frames.js';
import type { Gun } from '../src/render/gun-frames.js';
import { CHANNELS, channelsOf, gainOf, volumesIn } from '../src/audio/volumes.js';
import { noisesOf } from '../src/audio/noises.js';
import {
  createSounds,
  evened,
  loudness,
  sideOf,
  unitSound,
  type SoundIndex,
} from '../src/audio/sound.js';
import { read, skirmish } from './data.js';

test('the captive struggles now and then, and the guns are heard to charge and to spin', () => {
  const world = skirmish();
  const view = world.view();
  const altar = world.spawnBuilding('altar', ME, 100, 100);
  const captive = world.priestOf(ENEMY)!;
  const struggles = new Map<number, Struggle>();
  let chance = 0.9;
  const show = (tick: number) => {
    struggleOf(struggles, altar, tick, view, () => chance);
    return overlayOf(altar, tick, view, new Map(), struggles)![1];
  };
  assert.equal(show(0), 0);
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  // Still for 3 s, then forward through 13 frames of 0.08 s, and still again.
  assert.deepEqual([0, 29, 30, 31, 35, 39, 40, 41, 50].map(show), [1, 1, 1, 2, 7, 12, 13, 1, 1]);
  // The next is due 3 to 5 s after that began; two in five run backward.
  assert.equal(struggles.get(altar.id)!.next, 30 + 48);
  chance = 0;
  assert.deepEqual([77, 78, 79, 88, 89].map(show), [1, 13, 12, 1, 1]);
  const heard = (tick: number) => noisesOf(altar, tick, view, new Map(), struggles);
  assert.equal(heard(107).length, 0);
  assert.match(heard(108).join(' '), /^chainrattle2[3-7] prieststrugglefade0[1-3]$/);
  // The Furies at him, or gone: no struggle.
  captive.chainedAt = null;
  assert.equal(show(200), 0);
  assert.equal(struggles.size, 0);

  // A Thunder Cannon growls 1 s into its charge and roars at 3 s, half a second before the shot.
  const cannon = world.spawnBuilding('thundercannon', ME, 50, 80);
  const gun: Gun = {
    tick: 0,
    cooldown: 0,
    barrel: -1,
    fired: 100,
    turn: null,
    spin: null,
  };
  const over = (b: typeof cannon, from: number, until: number) =>
    Array.from({ length: until - from }, (_, i) => from + i).flatMap((tick) =>
      noisesOf(b, tick, view, new Map([[b.id, gun]]), struggles).map((name) => [tick, name]),
    );
  assert.deepEqual(over(cannon, 90, 200), [
    [110, 'thundercannongrowl'],
    [130, 'thundercannonroar'],
  ]);

  // A Disc Thrower's arm whooshes round, faster and faster, until its spring is let go; the disc
  // leaves after that.
  const thrower = world.spawnBuilding('sunarcher', ME, 50, 70);
  const spin = discSpin(ARM_BUILT, 90);
  gun.spin = { from: ARM_BUILT, bearing: 90, start: 0, throw: spin.throw * 10, end: spin.end * 10 };
  const spun = over(thrower, 0, 200);
  const sprung = spun.filter(([, name]) => name === 'sasprung');
  assert.equal(sprung.length, 1);
  assert.ok(Number(sprung[0]![0]) < gun.spin.throw);
  const before = spun.filter(([tick]) => tick! < sprung[0]![0]!);
  assert.deepEqual(new Set(before.map(([, name]) => name)), new Set(['sundiscthrowerwhoosh']));
  assert.ok(before.length >= 3);

  // Every sound named here is shipped.
  const { files } = read('../packages/client/public/data/sounds') as SoundIndex;

  for (const name of [
    ...Array.from({ length: 5 }, (_, i) => `chainrattle${23 + i}`),
    ...Array.from({ length: 3 }, (_, i) => `prieststrugglefade0${1 + i}`),
    ...Array.from({ length: 9 }, (_, i) => `sundiscthrowerratchet0${1 + i}`),
    ...['thundercannongrowl', 'thundercannonroar', 'sasprung', 'sarachet', 'beamover03'],
    ...['sundiscthrowerwhoosh', 'priestfall', 'priestforcefield', 'unitlost', 'crabsteal'],
    ...['getpiece', 'button', 'safired'],
  ]) {
    assert.ok(files[name], name);
  }
});

test('units sound as their .type files say, and every sound named is shipped', () => {
  const index = read('../packages/client/public/data/sounds') as SoundIndex;
  assert.equal(unitSound(index, 'suncannon', 'fire'), 'suncannonfire');
  assert.equal(unitSound(index, 'sunwalker', 'drop'), 'golemdrop');
  assert.equal(unitSound(index, 'bombheal', 'active'), 'healget');
  assert.equal(unitSound(index, 'sunblocker', 'fire'), undefined);
  // "thunderCannon-1000.wav" is the Thunder Cannon's shot, ten decibels down.
  assert.deepEqual(index.files.thundercannon, ['sounds/thundercannon.mp3', 0.316]);
  // On a screen 640 by 480 a sound is ten decibels down at the side of it, a quarter of that
  // halfway, and gone 40 pixels beyond it, or 30 above and below.
  const half = { x: 320, y: 240 };
  const heard = [
    [0, 0],
    [160, 0],
    [0, -160],
    [320, 0],
    [360, 0],
    [361, 0],
    [0, 270],
    [0, 271],
  ].map(([x, y]) => 20 * Math.log10(loudness({ x: x!, y: y! }, half)));
  assert.deepEqual(
    heard.map((db) => Math.round(db * 10) / 10),
    [0, -2.5, -2.5, -10, -12.7, -Infinity, -7.1, -Infinity],
  );

  // It comes from its side: the far ear loses 25 decibels halfway to the edge and all at the edge,
  // and the near one hears it as from the middle. What each ear gets from a StereoPanner:
  const ears = (dx: number) => {
    const side = sideOf(dx, 320);
    const turn = ((side + 1) * Math.PI) / 4;
    return [Math.cos(turn), Math.sin(turn)].map((ear) =>
      Math.round(20 * Math.log10((ear * evened(side)) / Math.SQRT1_2)),
    );
  };

  assert.deepEqual([0, 160, -160, 320, 900].map(ears), [
    [0, 0],
    [-25, 0],
    [0, -25],
    [-100, 0],
    [-100, 0],
  ]);
  assert.equal(sideOf(100, 0), 0);
  const named = Object.values(index.units).flatMap((sounds) => Object.values(sounds));

  for (const name of [
    ...named,
    'explosion',
    'thundercrack',
    'icecannonimpact4',
    'droppiece',
    'builddone',
    'select',
    'rotatepiece',
    'distantwindquiet',
    'thunderquietdistant',
    'eaglescream',
    'whale',
  ]) {
    const file = index.files[name!];
    assert.ok(file && existsSync(new URL(`../public/${file[0]}`, import.meta.url)), name);
  }
});

test('a far-off sound comes ten seconds into the battle and every two minutes, the thunder with a flash', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sounds = createSounds(
    read('../packages/client/public/data/sounds') as SoundIndex,
    volumesIn(null),
  );
  const heard: [string | undefined, number | undefined][] = [];
  let flashes = 0;
  sounds.play = (name, _at, from) => void heard.push([name, from]);
  sounds.thundered = () => void flashes++;
  const chance = t.mock.method(Math, 'random', () => 0);
  sounds.ambience(true);
  t.mock.timers.tick(9999);
  assert.equal(heard.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(heard, [['thunderquietdistant', undefined]]);
  assert.equal(flashes, 1);

  // The sound turned off and on again does not start its clock anew.
  t.mock.timers.tick(60_000);
  sounds.ambience(true);
  chance.mock.mockImplementation(() => 0.99);
  t.mock.timers.tick(60_000);
  assert.equal(heard.at(-1)![0], 'whale');
  assert.ok(heard.at(-1)![1]! > 0.9, 'from the right');
  assert.equal(flashes, 1);

  sounds.ambience(false);
  t.mock.timers.tick(600_000);
  assert.equal(heard.length, 2);
});

test('an alarm sounds when units are hit on their home island, at most once in thirty seconds', () => {
  const world = skirmish();
  const alarm = createAlarm(world.view());
  const home = homeIsland(world.view(), ME);
  const temple = world.templeOf(ME)!;
  assert.ok(home.has(world.at(temple.x, temple.y)) && home.size > 100);
  assert.equal(alarm(ME), false);
  temple.hp -= 10;
  assert.equal(alarm(ME), true);
  temple.hp -= 10;
  world.tick += 10;
  assert.equal(alarm(ME), false);
  temple.hp -= 10;
  world.tick += 30 * 10;
  assert.equal(alarm(ME), true);
});

test('every sound goes by its kind, and a slider saved wrong is at its loudest', () => {
  const index = read('../packages/client/public/data/sounds') as SoundIndex;
  const channelOf = channelsOf(index);
  const kinds = Object.keys(index.files).map(channelOf);

  // The music has files of its own; each other kind has sounds to turn down.
  for (const kind of CHANNELS) {
    assert.equal(kinds.includes(kind), kind !== 'music', kind);
  }

  assert.deepEqual(
    [
      'golemmove1',
      'priestpickup',
      'chainrattle25',
      'islandunderattack',
      'button',
      'whale',
      'thundercannon',
      'healcast',
    ].map(channelOf),
    ['units', 'units', 'units', 'alerts', 'interface', 'ambience', 'effects', 'effects'],
  );

  const volumes = volumesIn({ master: 0.5, music: 0, effects: 7, units: 'loud' });
  assert.deepEqual(
    [volumes.master, volumes.music, volumes.effects, volumes.units, volumes.alerts],
    [0.5, 0, 1, 1, 1],
  );
  assert.deepEqual([0, 0.5, 1].map(gainOf), [0, 0.25, 1]);
});
