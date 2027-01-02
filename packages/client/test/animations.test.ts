import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ARM_BUILT, discSpin, REGROW_FRAMES, REGROW_TICKS } from '@netstorm/sim';
import { createMatchWorld, ENEMY, ME } from '../src/game/setup.js';
import { DEFAULT_OPTIONS } from '../src/game/options.js';
import {
  FACING_FRAMES,
  TEXTURES,
  parsePath,
  selectFrame,
} from '../src/render/texture-selection.js';
import {
  cargoSlot,
  heading,
  launchSound,
  overlayOf,
  shadowOf,
  slotOf,
} from '../src/render/animations.js';
import { flyerSlot, clockSlots } from '../src/render/clock-frames.js';
import { signOn } from '../src/render/altar-frames.js';
import { SHADOW_BASE, MEDALLION, SLOT_COUNTS, SPELL_TYPES } from '../src/render/slots.js';
import { noisesOf } from '../src/audio/noises.js';
import { VisualStates } from '../src/render/presentation.js';
import { read, defs, maps, bare, skirmish, missions } from './data.js';

test('the picture of a standing building is the whole of it, never a piece to lay over', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;
  // The area of a frame's picture: a PNG holds its width and height at bytes 16 and 20.
  const area = ([type, slot]: readonly [string, number]): number => {
    const path = manifest[type]?.['@']?.[slot];
    assert.ok(path, `${type}:${slot}`);
    const file = readFileSync(new URL(`../public/${path.split('#')[0]}`, import.meta.url));
    return file.readUInt32BE(16) * file.readUInt32BE(20);
  };
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };

  for (const [type, levels] of [
    ['sunfactory', 4],
    ['windfactory', 4],
    ['rainfactory', 4],
    ['thunderfactory', 4],
    ['windvortex', 1],
    ['rainvortex', 1],
    ['thundervortex', 1],
  ] as const) {
    const building = world.spawnBuilding(type, ME, 40, 40);

    for (let level = 0; level < levels; level++) {
      building.upgrades = level;
      const shown = new Set(
        Array.from({ length: 1600 }, (_, tick) => slotOf(building, tick, scene)!.join(':')),
      );
      const areas = [...shown].map((slot) => {
        const [kind, frame] = slot.split(':');
        return area([kind!, Number(frame)]);
      });
      assert.ok(Math.min(...areas) > 9000, `${type} ${level}: ${[...shown]} ${areas}`);
    }
  }
});

test('a gun is drawn whole at every moment of a fight, whichever way it aims', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;
  const sizes = new Map<string, number>();
  const areaOf = (slot: readonly [string, number]): number => {
    const key = slot.join(':');
    const path = manifest[slot[0]]?.['@']?.[slot[1]];
    assert.ok(path, `no picture of ${key}`);

    if (!sizes.has(key)) {
      const file = readFileSync(new URL(`../public/${path.split('#')[0]}`, import.meta.url));
      sizes.set(key, file.readUInt32BE(16) * file.readUInt32BE(20));
    }

    return sizes.get(key)!;
  };
  const guns = ['suncannon', 'thundercannon', 'raincannon', 'windarcher', 'sunarcher'];

  for (const type of [...guns, 'thunderarcher', 'sunaviary', 'windaviary', 'rainaviary']) {
    for (let way = 0; way < 20; way++) {
      const world = skirmish();
      const facing = (way % 4) as 0 | 1 | 2 | 3;
      const gun = world.spawnBuilding(type, ME, 60, 60, facing);
      // A Crossbow reaches 30° to each side of the way it faces.
      const angle = ((facing * 90 + (Math.floor(way / 4) - 2) * 13) * Math.PI) / 180;
      const foe = world.spawnBuilding(
        'sunblocker',
        ENEMY,
        60 + (type === 'windarcher' ? Math.round(9 * Math.sin(angle)) : [0, 8, 0, -8][facing]!),
        60 - (type === 'windarcher' ? Math.round(9 * Math.cos(angle)) : [8, 0, -8, 0][facing]!),
      );
      foe.hp = foe.hpMax;
      const scene = {
        world: world.view(),
        headings: new Map<number, number>(),
        aims: new Map<number, number>(),
        states: new VisualStates(),
        guns: new Map(),
        launches: new Map<number, number>(),
        struggles: new Map(),
      };
      const rest = areaOf(slotOf(gun, world.tick, scene)!);

      for (let i = 0; i < 100; i++) {
        world.step();
        const slot = slotOf(gun, world.tick, scene)!;
        assert.ok(areaOf(slot) > rest / 2, `${slot} is a piece of ${type}`);
        const over = overlayOf(gun, world.tick, world.view(), scene.guns);

        if (over) {
          areaOf(over);
        }
      }

      if (guns.includes(type)) {
        assert.notEqual(gun.target, null, `${type} ${way} fires at nobody`);
      }
    }
  }
});

test('the plain picture of a transport is one of its own slots, not of another unit', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;
  const pictureAt = (path: string) =>
    readFileSync(new URL(`../public/${parsePath(path).file}`, import.meta.url), 'base64');

  // The Bulf is left out: its plain picture is a frame of its walk that no slot shows.
  for (const type of [
    ...['sunwalker', 'windwalker', 'rainwalker'],
    ...['sunballoon', 'windballoon', 'rainballoon'],
  ]) {
    const [, of, gif, frame] = TEXTURES.find(([key]) => key === type)!;
    const plain = pictureAt(selectFrame(manifest, of, gif, frame)![1]);
    const own = Object.values(manifest[type]!['@']!).map(pictureAt);
    assert.ok(own.includes(plain), `${type} is drawn as another unit`);
  }
});

test('every unit that faces a way has a frame for each of the four, in the shipped sprites', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;

  for (const [type, frames] of Object.entries(FACING_FRAMES)) {
    assert.equal(frames.length, 4, type);

    for (const [facing, [gif, frame]] of frames.entries()) {
      assert.ok(manifest[type]?.[gif]?.[frame], `${type} facing ${facing}`);
      assert.ok(TEXTURES.some(([key]) => key === `${type}:${facing}`));
    }
  }

  // A map's Ice Cannon looks the way its saved frame says: three frames to a facing.
  const world = createMatchWorld(
    defs,
    {
      test: { ...bare, islands: [[0, 5, 5, 1]], units: [['raincannon', 1, 100, 100, 7]] },
    },
    [],
    { ...DEFAULT_OPTIONS, mission: 'test' },
  );
  const cannon = world.buildingsOf(ME).find((b) => b.type === 'raincannon');
  assert.equal(cannon?.facing, 2);
});

test('a crystal or a captive flashes four times over its carrier and is not seen again', () => {
  for (const cargo of ['crystal', 'priest'] as const) {
    const shown = Array.from({ length: 100 }, (_, tick) => tick).filter((tick) =>
      cargoSlot(tick, cargo),
    );
    assert.deepEqual(shown, [0, 1, 4, 5, 8, 9, 12, 13]);
  }

  assert.deepEqual(cargoSlot(0, 'crystal'), ['nugget', 0]);
  assert.deepEqual(cargoSlot(0, 'priest'), ['priest', 18]);
  assert.deepEqual(cargoSlot(0, 'bombheal'), ['bombheal', 1]);
});

test('every Spell has its medallion', () => {
  const spells = [...defs.values()].filter(({ cls }) => cls.endsWith(' Spell')).map(({ id }) => id);
  assert.deepEqual([...SPELL_TYPES].sort(), spells.sort());
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;

  for (const spell of SPELL_TYPES) {
    assert.ok(parsePath(manifest[spell]!['@']![MEDALLION]!).offset, spell);
  }
});

test('animated entities show a slot of their type for the tick', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;

  // Every slot the animations may ask for is shipped, with the offset of its picture.
  for (const [type, count] of Object.entries(SLOT_COUNTS)) {
    for (let slot = 0; slot < count; slot++) {
      // Some lines are blank frames, which have no picture: the Priest's 65th, the Altar's 15th,
      // four of the ring between Level 1 and Level 2, which no animation asks for, and the first
      // and the last of a sparkle.
      const blank =
        (type === 'priest' && slot === 64)
        || (type === 'altar' && slot === 14)
        || (type === 'flare' && (slot === 0 || slot === 6))
        || (type === 'dais' && slot >= 60 && slot < 64);
      assert.ok(blank || parsePath(manifest[type]!['@']![slot]!).offset, `${type} ${slot}`);
    }
  }

  // And so is every shadow, but for two frames that have none: a blank one of the Priest and the
  // 14th of the Wind Flyer.
  for (const [type, base] of Object.entries(SHADOW_BASE)) {
    for (let slot = 0; slot < SLOT_COUNTS[type]!; slot++) {
      const none = (type === 'priest' && slot === 64) || (type === 'windflyer' && slot === 13);
      assert.ok(none || manifest[type]!['@']![slot + base], `the shadow of ${type} ${slot}`);
    }
  }

  assert.deepEqual(parsePath('sprites/a/b.png#-5,-24'), {
    file: 'sprites/a/b.png',
    offset: [-5, -24],
  });
  assert.deepEqual(parsePath('sprites/a/b.png'), { file: 'sprites/a/b.png' });
  assert.deepEqual(
    [heading(0, -1), heading(1, 1), heading(-1, 0), heading(0, 0)],
    [0, 3, 6, undefined],
  );

  const world = skirmish();
  const headings = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const golem = world.spawnTransport('sunwalker', ME, 40, 40);
  // Standing, the Golem shows the default frame of its file; walking east, the frames of group C.
  assert.deepEqual(slotOf(golem, 3, headings), ['sunwalker', 5]);

  golem.path = [[golem.x + 1, golem.y]];

  // The walk starts on its first frame as it sets off, whatever the tick.
  assert.deepEqual(slotOf(golem, 3, headings), ['sunwalker', 2 * 8]);
  assert.deepEqual(slotOf(golem, 6, headings), ['sunwalker', 2 * 8 + 3]);

  golem.path = [];

  assert.deepEqual(slotOf(golem, 4, headings), ['sunwalker', 2 * 8]); // stands as it stopped
  // A full geyser is whole pictures, 0.03 s each; a spent one is its rock with a plume laid over
  // it, lower and slower with less than three quarters of its stock, and again from a half.
  const geyser = [...world.entities.values()].find((e) => e.kind === 'geyser')!;
  const view = world.view();
  assert.deepEqual(
    [slotOf(geyser, 18, headings), overlayOf(geyser, 18, view)],
    [['geyser', 60 % 17], null],
  );

  if (geyser.kind === 'geyser') {
    geyser.stock = world.geyserStock * 0.75;
    assert.deepEqual(
      [slotOf(geyser, 18, headings), overlayOf(geyser, 18, view)],
      [
        ['geyser', 49],
        ['geyser', 17 + (30 % 16)],
      ],
    );
    geyser.stock = world.geyserStock / 2;
    assert.deepEqual(overlayOf(geyser, 18, view), ['geyser', 33 + (20 % 16)]);
    // Between the steps too.
    assert.deepEqual(clockSlots(geyser, 18.95, view), {
      body: ['geyser', 49],
      over: ['geyser', 33 + (21 % 16)],
    });
    // Run dry, no water is left in it: another picture than the rock with its pool.
    geyser.stock = 0;
    assert.deepEqual(
      [slotOf(geyser, 18, headings), overlayOf(geyser, 18, view)],
      [['emptygeyser', 0], null],
    );
  }

  // A Wind Temple is a still picture with its whirl laid over it.
  const temple = world.templeOf(ME)!;
  assert.deepEqual(slotOf(temple, 14, headings), ['windvortex', 13]);
  assert.deepEqual(overlayOf(temple, 14, world.view()), ['windvortex', 17 % 13]);
  assert.equal(overlayOf(golem, 14, world.view()), null);
  // A Workshop stands whole, the first picture of its Level, and what changes on it goes over it:
  // in the Rain Workshop round and round, half a second each; in the Sun Workshop one of three, or
  // nothing, for eight seconds.
  const shops = (type: string, upgrades: number) => {
    const shop = world.spawnBuilding(type, ME, 30, 30);
    shop.upgrades = upgrades;
    return (tick: number) => {
      assert.deepEqual(slotOf(shop, tick, headings), [
        type,
        upgrades * (type === 'sunfactory' ? 4 : 3),
      ]);
      return overlayOf(shop, tick, world.view())?.[1] ?? null;
    };
  };
  const rain = shops('rainfactory', 1);
  assert.deepEqual([0, 4, 5, 10, 15].map(rain), [null, null, 4, 5, null]);
  const sun = Array.from({ length: 1600 }, (_, tick) => tick).map(shops('sunfactory', 2));
  assert.deepEqual(new Set(sun), new Set([null, 9, 10, 11]));
  assert.ok(sun.every((slot, tick) => tick % 80 === 0 || slot === sun[tick - 1]));
  // A Bulf has four headings: a step to the north-east shows the frames of east.
  const bulf = world.spawnTransport('bulf', ME, 41, 41);
  bulf.path = [[42, 40]];
  assert.deepEqual(slotOf(bulf, 2, headings), ['bulf', 8]);
  assert.deepEqual(slotOf(bulf, 4, headings), ['bulf', 8 + 2]);
  // A Thunder Cannon charges through frames 1 to 7, 0.5 s each, fires on 8 at 3.5 s and is back
  // at rest 0.125 s later (GunAnim.cpp).
  const cannon = world.spawnBuilding('thundercannon', ME, 60, 60, 1);
  assert.deepEqual(slotOf(cannon, 0, headings), ['thundercannon', 9]);
  cannon.target = golem.id;
  cannon.cooldown = 36;
  // The first six are only the light climbing its neck, over the gun at rest.
  assert.deepEqual(
    [1, 6, 26, 31, 36, 37].map((tick) => [
      slotOf(cannon, tick, headings)![1],
      overlayOf(cannon, tick, world.view(), headings.guns)?.[1] ?? null,
    ]),
    [
      [9, 10],
      [9, 11],
      [9, 15],
      [16, null],
      [17, null],
      [9, null],
    ],
  );
  // A Sun Tower is one picture, a Wind Tower one for each way it faces; both throw their shadows.
  const tower = slotOf(world.spawnBuilding('sunblocker', ME, 70, 60), 1, headings);
  assert.deepEqual(
    [tower, shadowOf(tower)],
    [
      ['sunblocker', 0],
      ['sunblocker', 2],
    ],
  );
  const facing = slotOf(world.spawnBuilding('windblocker', ME, 70, 70, 3), 1, headings);
  assert.deepEqual(
    [facing, shadowOf(facing)],
    [
      ['windblocker', 3],
      ['windblocker', 8],
    ],
  );
  // A Sun Cannon is built with its barrel flat. To turn, it lowers it, swings it round and raises
  // it again, 0.2 s a frame; it fires on its raised frame plus 24.
  const gun = world.spawnBuilding('suncannon', ME, 80, 80, 0);
  assert.deepEqual(slotOf(gun, 0, headings), ['suncannon', 16]);
  gun.target = cannon.id;
  gun.barrel = 1;
  gun.cooldown = 14;
  assert.deepEqual(
    [1, 2, 3, 5, 13, 14].map((tick) => slotOf(gun, tick, headings)![1]),
    [20, 20, 21, 8, 1, 1],
  );
  gun.cooldown = 50;
  assert.deepEqual(
    [15, 16].map((tick) => slotOf(gun, tick, headings)![1]),
    [25, 1],
  );
  // With nobody to shoot at, its cooldown counts till its next look for a target: that is no shot.
  gun.target = null;
  gun.cooldown = 60;
  assert.deepEqual(slotOf(gun, 17, headings), ['suncannon', 1]);
  // A Crossbow facing east turns, a bearing a tick, to the one of its uneven twenty nearest a target
  // to the north-east (52°); five frames to a bearing, +4 as it fires and back to +0 as it loads.
  const crossbow = world.spawnBuilding('windarcher', ME, 90, 80, 1);
  assert.deepEqual(slotOf(crossbow, 0, headings), ['windarcher', 25]);
  crossbow.target = world.spawnTransport('sunwalker', ENEMY, 101, 72).id;
  crossbow.barrel = 3; // where the simulation turns it
  assert.deepEqual(
    [1, 2, 3].map((tick) => slotOf(crossbow, tick, headings)![1]),
    [20, 15, 15],
  );
  crossbow.cooldown = 8;
  assert.deepEqual(
    [4, 5, 7, 11].map((tick) => slotOf(crossbow, tick, headings)![1]),
    [19, 18, 17, 15],
  );
  // A Bulf turns the shorter way round its 24 frames: from east to north, anticlockwise, which has
  // pictures of its own.
  bulf.path = [[bulf.x, bulf.y - 1]];
  assert.deepEqual(
    [1, 2].map((tick) => slotOf(bulf, tick, headings)),
    [
      ['bulf', 56 + 5],
      ['bulf', 56 + 4],
    ],
  );
  // Struck down, a Priest floats: the twelve frames after his walking ones, in a golden ring.
  const fallen = world.priestOf(ENEMY)!;
  fallen.state = 'down';
  assert.deepEqual(slotOf(fallen, 14, headings), ['priest', 65 + 2]);
  assert.deepEqual(overlayOf(fallen, 14, world.view()), ['forcefield', 17]);
  fallen.state = 'normal';
  assert.equal(overlayOf(fallen, 14, world.view()), null);
  // So he does with no ground under him.
  const adrift = { ...fallen, x: 2, y: 2 };
  assert.deepEqual(slotOf(adrift, 14, headings), ['priest', 65 + 2]);
  assert.deepEqual(overlayOf(adrift, 14, world.view()), ['forcefield', 17]);
  // A shadow is the slot of the same frame past the frame lines of the file.
  assert.deepEqual(shadowOf(['sunwalker', 5]), ['sunwalker', 66 + 5]);
  assert.equal(shadowOf(['thundercannon', 0]), null);
  // A Disc Thrower lays its arm over its base. A spring spins it round from where it stands; for
  // the half turn before the throw and after it, the arm is flung out (slots 16 to 31).
  const thrower = world.spawnBuilding('sunarcher', ME, 50, 70);
  const guns = new Map();
  assert.deepEqual(
    [slotOf(thrower, 0, headings), overlayOf(thrower, 0, world.view(), guns)],
    [['sunarcher', 32], null],
  );
  thrower.target = world.spawnBuilding('sunblocker', ENEMY, 60, 70).id; // due east
  thrower.cooldown = 74;
  const spin = discSpin(ARM_BUILT, 0);
  thrower.barrel = spin.rest;
  const at = (seconds: number) =>
    overlayOf(thrower, 1 + Math.round(seconds * 10), world.view(), guns)![1];
  assert.equal(at(0), 0);
  assert.ok(at(spin.throw) >= 16);
  assert.equal(at(spin.end + 1), spin.rest);
  // An Altar shows the runes warded on its ring and the captive between its horns.
  const altar = world.buildingsOf(ME).find((b) => b.type === 'altar')!;
  assert.deepEqual(
    [slotOf(altar, 0, headings), overlayOf(altar, 0, world.view())],
    [
      ['dais', 3],
      ['altar', 0],
    ],
  );
  const captive = world.priestOf(ENEMY)!;
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  captive.runes = 2;
  assert.deepEqual(
    [slotOf(altar, 5, headings), overlayOf(altar, 5, world.view())],
    [
      ['dais', 15],
      ['altar', 1],
    ],
  );
  // The third rune: the stairs of the second fall in 1 s while the Priest walks to his place; there
  // he calls the Fury for 1.9 s, and then the sign grows for 10 s while he chants.
  const chant = () => slotOf(world.priestOf(ME)!, 5, headings)![1] - (77 + 2 * 18);
  const warding = (ticks: number) => {
    captive.runeTimer = ticks;
    const frame = chant();
    return [signOn(altar, world.view()), slotOf(altar, 5, headings)![1], frame >= 0 && frame < 18];
  };
  const sign = { slot: ['rune', 2], at: [-11, -1] };
  const warder = world.priestOf(ME)!;
  [warder.x, warder.y] = [altar.x + 6, altar.y + 6];
  assert.deepEqual(warding(0), [null, 15, false]);
  assert.deepEqual(warding(9), [null, 24, false]);
  assert.deepEqual(warding(10), [null, 25, false]);
  assert.deepEqual(warding(11), [null, 25, true]);
  assert.deepEqual(warding(28), [null, 25, true]);
  assert.deepEqual(warding(29), [{ ...sign, share: 0 }, 25, true]);
  assert.deepEqual(warding(79), [{ ...sign, share: 0.5 }, 25, true]);
  // The chant runs through its 18 frames of 0.08 s, and then from the fifth on; a beam is heard at
  // the fifteenth, every time.
  assert.deepEqual(
    [11, 14, 18, 24, 25, 26].map((ticks) => {
      captive.runeTimer = ticks;
      return chant();
    }),
    [1, 5, 10, 17, 4, 6],
  );
  assert.deepEqual(
    Array.from({ length: 50 }, (_, i) => i + 11).filter((ticks) => {
      captive.runeTimer = ticks;
      return noisesOf(warder, 5, world.view(), new Map(), new Map()).includes('beamover03');
    }),
    [22, 33, 44, 55],
  );
  // Away from the Altar he does not chant, and the sign waits for him half grown.
  warder.x = altar.x - 3;
  assert.deepEqual(warding(79), [{ ...sign, share: 0.5 }, 25, false]);
  // With the last rune warded the horns burn away, 0.12 s a frame, over a ring alight without them,
  // and the Priest chants no more.
  const burning = (ticks: number) => {
    captive.runes = 5;
    captive.runeTimer = ticks;
    return [slotOf(altar, 5, headings), overlayOf(altar, 5, world.view())];
  };
  assert.deepEqual(burning(0), [
    ['dais', 176],
    ['altar', 16],
  ]);
  assert.deepEqual(burning(12), [
    ['dais', 178],
    ['altar', 26],
  ]);
  assert.deepEqual(burning(87), [
    ['dais', 178],
    ['altar', 88],
  ]);
  assert.notEqual(slotOf(world.priestOf(ME)!, 5, headings)![1], 77 + 4 * 18 + 5);
});

test('a Whirlibase lights its windows, opens under the Whirligig and closes behind it', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const base = world.spawnBuilding('sunaviary', ME, 60, 60);
  const show = (tick: number, cooldown: number) => {
    base.cooldown = cooldown;
    return [slotOf(base, tick, scene)![1], overlayOf(base, tick, world.view())?.[1] ?? null];
  };
  assert.deepEqual(show(0, 0), [0, null]);
  // Six seconds of windows, up and down through 27 to 30, a frame every 0.2 s.
  assert.deepEqual(
    [1, 2, 4, 6, 8, 10, 12].map((ticks) => show(ticks, ticks)[0]),
    [28, 29, 30, 29, 28, 27, 28],
  );
  // Then the Whirligig rises, and the dome opens under it.
  assert.deepEqual(show(60, 60), [3, 12]);
  assert.deepEqual(show(74, 74), [10, 19]);
  assert.deepEqual(show(89, 89), [10, 26]);
  // It sounds as it starts and each time the windows go dark, six times in all.
  assert.deepEqual(
    Array.from({ length: 90 }, (_, i) => i + 1).filter((cooldown) => {
      base.cooldown = cooldown;
      return launchSound(base) === 'apstart';
    }),
    [1, 13, 25, 37, 49, 61],
  );
  // It is off: the dome stands open for 3 s and closes in 2.
  assert.deepEqual(
    [90, 118, 119, 121, 137, 200].map((tick) => show(tick, 0)[0]),
    [10, 10, 9, 8, 0, 0],
  );
  // A Whirligig home to refuel lights the windows, and no dome opens.
  const gig = world.spawnFlyer('sunflyer', ME, base);
  gig.returning = true;
  gig.cooldown = 4;
  [gig.px, gig.py] = [gig.hx + 200, gig.hy - 250];
  assert.deepEqual(show(300, 0), [30, null]);
  gig.px += 100;
  assert.deepEqual(show(301, 0), [0, null]);
});

test('a Crab steps only as it goes, side on along a row and tall along a column', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const crab = world.spawnTransport('rainwalker', ME, 41, 41);
  assert.deepEqual(
    [slotOf(crab, 0, scene), slotOf(crab, 9, scene)],
    [
      ['rainwalker', 2],
      ['rainwalker', 2],
    ],
  );
  crab.path = [[42, 41]];
  // Ten frames of 0.08 s.
  assert.deepEqual(
    [10, 11, 14, 18].map((tick) => slotOf(crab, tick, scene)![1]),
    [0, 1, 5, 0],
  );
  crab.path = [[41, 40]];
  assert.deepEqual(slotOf(crab, 20, scene), ['rainwalker', 10 + 2]);
  crab.path = [];
  assert.deepEqual(slotOf(crab, 25, scene), ['rainwalker', 10 + 2]);
});

test('an Ice Tower grows back through its pictures, all but the first', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const tower = world.spawnBuilding('rainblocker', ME, 60, 60);
  assert.deepEqual(slotOf(tower, 0, scene), ['rainblocker', 0]);
  tower.regrow = REGROW_TICKS;
  assert.deepEqual(slotOf(tower, 0, scene), ['growingrainblocker', 1]);
  tower.regrow = Math.round(REGROW_TICKS / 2);
  assert.deepEqual(slotOf(tower, 0, scene), ['growingrainblocker', 7]);
  tower.regrow = 1;
  assert.deepEqual(slotOf(tower, 0, scene), ['growingrainblocker', REGROW_FRAMES]);
});

test('an Altar shows the ring of its Level, and its Upgrade with the horns hidden', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const altar = world.buildingsOf(ME).find((b) => b.type === 'altar')!;
  altar.upgrades = 1;
  assert.deepEqual(slotOf(altar, 0, scene), ['dais', 64]);
  // Level 1 to 2: 45 frames of 0.12 s, the first at once.
  altar.upgrades = 0;
  altar.upgrading = 54;
  assert.deepEqual(slotOf(altar, 1, scene), ['daisextraframes', 0]);
  altar.upgrading = 1;
  assert.deepEqual(slotOf(altar, 2, scene), ['daisextraframes', 44]);
  assert.equal(overlayOf(altar, 2, world.view()), null);
});

test('flyers turn their frames by the clock: a Whirligig’s rotor in 0.145 s, the others per frame', () => {
  // A Man o' War: 0.1 s a frame, sixteen of them; a Dust Devil: 0.08 s, thirteen.
  assert.equal(flyerSlot('rainflyer', 1, 15), 15);
  assert.equal(flyerSlot('rainflyer', 1, 16), 0);
  // It strikes on its frame 6, and the next strike, 1.6 s later, finds it there again.
  assert.deepEqual(
    [20, 21, 30, 36].map((tick) => flyerSlot('rainflyer', 1, tick, 20)),
    [6, 7, 0, 6],
  );
  assert.equal(flyerSlot('windflyer', 1, 1), 1);
  assert.equal(flyerSlot('windflyer', 1, 2.5), 3);
  // Within one tick the rotor goes round most of the way.
  const frames = new Set([0, 0.25, 0.5, 0.75, 1].map((t) => flyerSlot('sunflyer', 0, t)));
  assert.ok(frames.size >= 4 && [...frames].every((f) => f >= 0 && f <= 7));
});

test('a Dust Devil forms beside its Devil Maker from 4 s and is let go at 6 s', () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const };
  const world = createMatchWorld(defs, maps, missions, opts, { known: [], altarLevel: 1 });
  const temple = world.templeOf(ME)!;
  const maker = world.spawnBuilding('windaviary', ME, temple.x + 10, temple.y);
  maker.cooldown = 30;
  assert.equal(overlayOf(maker, 0, world.view()), null);
  maker.cooldown = 40;
  assert.deepEqual(overlayOf(maker, 0, world.view()), ['windflyer', 13]);
  maker.cooldown = 50;
  assert.deepEqual(overlayOf(maker, 0, world.view()), ['windflyer', 17]);
  maker.cooldown = 59;
  assert.deepEqual(overlayOf(maker, 0, world.view()), ['windflyer', 21]);
});
