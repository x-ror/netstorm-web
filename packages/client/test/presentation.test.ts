import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Container, Graphics, Sprite, Texture, TextureSource } from 'pixi.js';
import {
  FORM_TICKS,
  FixedStepClock,
  ReplayRecorder,
  World,
  loadDefs,
  playReplay,
  TPS,
  type Entity,
  type Transport,
  type WorldView,
} from '@netstorm/sim';
import { createWorldRenderer } from '../src/render/renderer.js';
import { hotSpots } from '../src/render/assets.js';
import { TH, TW } from '../src/render/projection.js';
import {
  bridgeHiddenFrom,
  PresentationTime,
  progress,
  VisualStates,
} from '../src/render/presentation.js';
import { slotOf } from '../src/render/animations.js';
import { physicalPixel } from '../src/render/camera.js';
import { StreamBatch } from '../src/render/stream-batch.js';
import { Comet } from '../src/render/comet.js';
import type { Sounds } from '../src/audio/sound.js';
import { drawMarks, frameBoxes, healthBar } from '../src/render/selection-marks.js';
import { barsOf } from '../src/render/unit-bars.js';
import { EnergyRings } from '../src/input/energy-ring.js';
import {
  RangeStars,
  STAR,
  around,
  reachOf,
  spellReach,
  starsAlong,
} from '../src/input/range-stars.js';
import { crewOf, Nimbians } from '../src/render/nimbians.js';
import { Sparkles } from '../src/render/sparkles.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);

test('physical-pixel snapping is bounded at DPR 1, 1.5 and 2, including negative pans', () => {
  for (const density of [1, 1.5, 2]) {
    for (const value of [-100.3, -0.4, 0, 0.4, 100.3]) {
      const snapped = physicalPixel(value, density);
      assert.ok(Math.abs(snapped - value) <= 0.5 / density);
      assert.ok(Math.abs(snapped * density - Math.round(snapped * density)) < 1e-10);
    }
  }
});

test('stream geometry grows, reuses storage, caps segments and cancels without stale streaks', () => {
  const batch = new StreamBatch(new Container(), 0xffffff, 1);
  batch.begin();
  batch.segment(10, 20, 30, 20, 4);
  batch.finish();
  assert.equal(batch.mesh.visible, true);
  assert.deepEqual(
    batch.mesh.geometry.positions.slice(0, 8),
    new Float32Array([10, 18, 30, 18, 30, 22, 10, 22]),
  );
  const first = batch.mesh.geometry.positions;
  batch.begin();
  batch.segment(10, 20, 40, 20, 4);
  batch.finish();
  assert.equal(batch.mesh.geometry.positions, first);
  batch.begin();

  for (let i = 0; i < 9000; i++) {
    batch.segment(i, 20, i + 1, 20, 4);
  }

  batch.finish();
  assert.equal(batch.mesh.geometry.positions.length, 8192 * 8);
  batch.begin();
  batch.finish();
  assert.equal(batch.mesh.visible, false);
  batch.mesh.destroy();
});

test('a Storm Power Stream is a comet: lines to its head from where it was in the last 0.2 s', () => {
  const comet = new Comet(() => 0.5);
  const headAt = (seconds: number) => ({ x: seconds * 100, y: 0 });
  // Ten sparks as it sets off, then two with each of thirty frames a second.
  assert.equal(comet.tails(0, headAt).length, 10);
  assert.equal(comet.tails(0.1, headAt).length, 16);
  const tails = comet.tails(0.99, headAt);
  assert.equal(tails.length, 12);
  assert.ok(tails.every(({ x, left }) => x > 79 && x <= 99 && left > 0 && left <= 1));
  assert.ok(tails[0]!.left < tails.at(-1)!.left);
  // A picture that stood still leaves no more behind than one that did not.
  assert.ok(comet.tails(60, headAt).length <= 14);
});

function fixture(selected: () => number | null = () => null) {
  const world = new World(defs, 42);
  world.addPlayer(1, 'Blue', 'sun', 1000, [...defs.keys()]);
  world.addPlayer(2, 'Red', 'rain', 1000, [...defs.keys()]);
  world.addIsland(35, 35, 40, 40, 1);
  const layer = new Container();
  const bars = new Container();
  const heard: unknown[][] = [];
  const loops = new Set<string>();
  const sounds = {
    index: { units: {}, files: {} },
    play: (...args: unknown[]) => heard.push(args),
    unit: (...args: unknown[]) => heard.push(args),
    loop: (name: string) => {
      loops.add(name);
      return () => loops.delete(name);
    },
  } as unknown as Sounds;
  const texture = new Texture({ source: new TextureSource({ width: 16, height: 16 }) });
  hotSpots.set(texture, { x: 0.5, y: 1 });
  const textures = new Map<string, Texture>();

  for (const type of [
    'bolt',
    'anim',
    'raincannonmissile',
    'sunflyerbomb',
    'thundercannonmissile',
    'sundisc',
    'healeffect',
    'manabolt',
  ]) {
    for (let i = 0; i < 100; i++) {
      textures.set(`slot:${type}:${i}`, texture);
    }
  }

  const renderer = createWorldRenderer({
    world: world.view(),
    viewer: () => 1,
    layers: { terrain: new Graphics(), ground: new Container(), entities: layer, bars },
    textures,
    sounds,
    hotFeet: new Map([
      ['sunwalker', [0.5, 0.2]],
      ['priest', [0.5, 0.2]],
    ]),
    selected,
  });
  return { world, renderer, layer, bars, heard, loops, texture, textures };
}

test('presentation reset freezes partial pose without rewinding or following discarded time', () => {
  const time = new PresentationTime();
  assert.equal(time.sample(10, 0.7), 10.7);
  time.reset();
  assert.equal(time.sample(10, 0), 10.7);
  assert.equal(time.sample(10, 0.4), 10.7);
  time.reset();
  assert.equal(time.sample(10, 0), 10.7);
  assert.equal(time.sample(11, 0.2), 11.2);
  assert.equal(progress(12, 10, 2), 1);
  assert.equal(progress(9, 10, 2), 0);
});

test('visual states restart walking only on entry and cleanly cancel on removal', () => {
  const { world } = fixture();
  const unit = world.spawnTransport('sunwalker', 1, 40, 40);
  const states = new VisualStates();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
    states,
  };
  unit.path = [[41, 40]];
  const first = slotOf(unit, 7, scene);
  assert.deepEqual(slotOf(unit, 7, scene), first);
  assert.notDeepEqual(slotOf(unit, 8, scene), first);
  unit.path = [];
  slotOf(unit, 9, scene);
  unit.path = [[41, 40]];
  assert.deepEqual(slotOf(unit, 10, scene), first);
  states.delete(unit.id);
  assert.equal(states.enter(unit.id, 'walking', 100), 0);
  assert.equal(states.enter(unit.id, 'walking', 101), 1);
  states.clear();
  assert.equal(states.enter(unit.id, 'walking', 102), 0);
});

test('tick capture keeps adjacent movement samples through catch-up and pause resets', () => {
  const { world, renderer, layer } = fixture();
  const unit = world.spawnTransport('sunwalker', 1, 40, 40);
  renderer.sync(1);
  const sprite = layer.children[0]!.children[0]!;
  const start = sprite.x;

  for (let i = 0; i < 4; i++) {
    unit.x++;
    world.tick++;
    renderer.capture();
  }

  renderer.sync(0.5);
  assert.equal(sprite.x, start + 3.5 * 16);
  renderer.resetTime();
  renderer.sync(0);
  assert.equal(sprite.x, start + 3.5 * 16);
});

test('depth follows displayed feet and attachments stay in an atomic entity group', () => {
  const { world, renderer, layer } = fixture(() => unit.id);
  const unit = world.spawnTransport('sunwalker', 1, 40, 40);
  renderer.sync(1);
  const group = layer.children[0]!;
  const sprite = group.children[0]!;
  const y = sprite.y;
  unit.y += 2;
  world.tick++;
  renderer.capture();
  renderer.sync(0.25);
  assert.equal(sprite.y, y + 0.5 * 11);
  assert.equal(group.zIndex, sprite.y);
  const marks = group.children.at(-1)!;
  assert.notEqual(marks, sprite);
  assert.deepEqual([marks.x, marks.y], [sprite.x, sprite.y]);
});

test('a transport laid is a dark shape until the Stream has run to it from the Temple', () => {
  const { world, renderer, layer, texture, textures } = fixture();

  for (let i = 0; i < 64; i++) {
    textures.set(`slot:sunwalker:${i}`, texture);
  }

  const temple = world.spawnBuilding('windvortex', 1, 36, 40);
  const unit = world.spawnTransport('sunwalker', 1, temple.x + 4 + 18, temple.y + 4);
  unit.rising = 10 + FORM_TICKS;
  renderer.laid(unit.id, true);
  renderer.sync(0);
  const golem = () =>
    layer.children
      .flatMap((group) => group.children)
      .filter((picture) => picture.x === (unit.x + 0.5) * 16 && picture instanceof Sprite)
      .map((picture) => (picture as Sprite).alpha)
      .sort();
  assert.deepEqual([renderer.inspect().streams, renderer.inspect().bolts], [1, 1]);
  // The shape on the ground, and nothing of the unit itself.
  assert.deepEqual(golem(), [0, 0.4]);

  const pass = (ticks: number) => {
    for (let i = 0; i < ticks; i++) {
      unit.rising--;
      world.tick++;
      renderer.capture();
    }

    renderer.sync(0);
  };
  // The Energy has come and waits for the Stream.
  pass(FORM_TICKS + 10 - 1);
  assert.equal(renderer.inspect().bolts, 1);
  pass(1);
  assert.deepEqual([renderer.inspect().streams, renderer.inspect().bolts], [0, 0]);
  assert.deepEqual(golem(), [1]);
});

test('a hit leaves the unit as solid as it was and of its colour', () => {
  const { world, renderer, layer } = fixture();
  const unit = world.spawnTransport('sunwalker', 2, 40, 40);
  renderer.sync(1);
  const sprite = layer.children[0]!.children[0] as Graphics;
  const ownership = sprite.tint;
  unit.hp /= 2;
  world.tick++;
  renderer.capture();
  renderer.sync(0);
  assert.equal(sprite.tint, ownership);
  assert.equal(sprite.alpha, 1);
});

test('an invisible unit is glass to its owner and gone for the others', () => {
  const { world, renderer, layer } = fixture();
  const shown = [1, 2].map((owner) => {
    const unit = world.spawnTransport('sunwalker', owner, 40 + owner * 2, 40);
    unit.invisible = 10;
    return unit;
  });
  renderer.sync(1);
  const [own, enemy] = layer.children as [Container, Container];
  assert.deepEqual([own.visible, own.children[0]!.alpha], [true, 0]);
  assert.equal(enemy.visible, false);

  for (const unit of shown) {
    unit.invisible = 0;
  }

  world.tick++;
  renderer.sync(1);
  assert.deepEqual([own.children[0]!.alpha, enemy.visible, enemy.children[0]!.alpha], [1, true, 1]);
});

test('invisible bridge is there for its owner alone', () => {
  const { world } = fixture();
  const [own, enemy, seen] = [world.at(40, 40), world.at(41, 40), world.at(42, 40)];
  world.owner[own] = 1;
  world.owner[enemy] = 2;
  world.owner[seen] = 2;
  world.veils.set(own, 10);
  world.veils.set(enemy, 10);
  assert.deepEqual(
    [own, enemy, seen].map((cell) => bridgeHiddenFrom(world, cell, 1)),
    [false, true, false],
  );
});

test('only the selected unit is marked, and an invisible enemy never is', () => {
  let selected: number | null = null;
  const { world, renderer, layer } = fixture(() => selected);
  const [own, enemy] = [1, 2].map((owner) =>
    world.spawnTransport('sunwalker', owner, 40 + owner * 2, 40),
  ) as [Transport, Transport];
  own.hp /= 2;
  const marked = () => layer.children.map((group) => group.children.length - 1);
  renderer.sync(1);
  assert.deepEqual(marked(), [0, 0]); // hurt, but not selected
  selected = own.id;
  renderer.sync(1);
  assert.deepEqual(marked(), [1, 0]);
  selected = enemy.id;
  renderer.sync(1);
  assert.deepEqual(marked(), [0, 1]);
  enemy.invisible = 10;
  world.tick++;
  renderer.sync(1);
  assert.deepEqual(marked(), [0, 0]);
  enemy.invisible = 0;
  world.entities.delete(enemy.id);
  world.tick++;
  renderer.sync(1);
  assert.deepEqual(marked(), [0]);
});

test('missiles sample fractional positions, land once, initialize frame zero and keep expiry', () => {
  for (const type of ['windarcher', 'raincannon', 'suncannon', 'sunflyer']) {
    const { world, renderer, heard } = fixture();
    const target = world.spawnTransport('sunwalker', 2, 44, 40);
    const gun =
      type === 'sunflyer'
        ? world.spawnFlyer(type, 1, world.spawnBuilding('sunaviary', 1, 40, 40))
        : world.spawnBuilding(type, 1, 40, 40);
    gun.cooldown = 0;
    gun.target = target.id;
    renderer.sync(1);
    world.tick++;
    gun.cooldown = 10;

    if (gun.kind === 'building') {
      world.shots.push({
        gun: { ...gun },
        target: target.id,
        x: target.x,
        y: target.y,
        leave: world.tick,
        land: world.tick + 2,
        blocked: false,
        ricochet: false,
      });
    }

    renderer.capture();
    renderer.sync(0);
    const initial = renderer.inspect().missiles[0];
    renderer.sync(0.5);

    if (initial) {
      const half = renderer.inspect().missiles[0]!;
      assert.notEqual(half.x + half.y, initial.x + initial.y, type);
    }

    // Removing both ends must not erase the in-flight effect or its recorded landing point.
    world.entities.delete(target.id);
    world.entities.delete(gun.id);
    const land = renderer.inspect().missiles[0]?.land ?? world.tick + 2;

    while (world.tick < land) {
      world.tick++;
      renderer.capture();
    }

    renderer.sync(0);
    const burst = renderer.inspect().bursts[0]!;
    assert.ok(burst, type);
    assert.equal(burst.start, land, type);
    assert.equal(burst.initialized, true, type);
    const count = heard.length;
    renderer.sync(0.5);
    assert.equal(renderer.inspect().bursts.length, 1, type);
    assert.equal(heard.length, count, type);
    world.tick = burst.expires;
    renderer.sync(0);
    assert.equal(renderer.inspect().bursts.length, 0, type);
  }
});

test('death/spell bursts initialize immediately and expired catch-up effects do not backlog', () => {
  const { world, renderer } = fixture();
  const unit = world.spawnTransport('sunwalker', 1, 40, 40);
  renderer.sync(1);
  renderer.explode(unit.id);
  renderer.cast(unit.id, 'bombexplodesmall');
  renderer.capture();
  // Event-created bursts are followed by capture on the completed tick, before frame sync.
  world.tick++;
  renderer.capture();
  const effects = renderer.inspect().bursts;
  assert.equal(effects.length, 2);
  assert.ok(effects.every((effect) => effect.initialized));
  // Its frames turn between the ticks too, and are over with the last of them.
  world.tick = Math.floor(effects[0]!.expires);
  renderer.sync(0.1);
  assert.equal(renderer.inspect().bursts.length, 2);
  renderer.sync(0.3);
  assert.equal(renderer.inspect().bursts.length, 0);
  world.tick += 30;
  renderer.capture();
  renderer.sync(0);
  assert.equal(renderer.inspect().bursts.length, 0);
});

test('lightning strikes a carrier given a Spell for half a second, an enemy in glass unseen', () => {
  const { world, renderer } = fixture();
  const [own, enemy] = [1, 2].map((owner) => world.spawnTransport('sunwalker', owner, 40, 40));
  enemy!.invisible = 10;
  renderer.sync(1);
  renderer.strikeDown(enemy!.id);
  assert.equal(renderer.inspect().beams, 0);
  renderer.strikeDown(own!.id);
  renderer.sync(0);
  assert.equal(renderer.inspect().beams, 1);
  world.tick += 4;
  renderer.sync(0);
  assert.equal(renderer.inspect().beams, 1);
  world.tick += 3;
  renderer.sync(1);
  assert.equal(renderer.inspect().beams, 0);
});

test('shots keep recorded target coordinates and survive removal in their launch tick', () => {
  const { world, renderer } = fixture();
  const gun = world.spawnBuilding('windarcher', 1, 40, 40);
  const target = world.spawnTransport('sunwalker', 2, 44, 40);
  gun.rising = 0;
  gun.cooldown = 0;
  gun.target = target.id;
  renderer.sync(1);
  gun.cooldown = 8;
  world.tick++;
  world.shots.push({
    gun: { ...gun },
    target: target.id,
    x: 44,
    y: 40,
    leave: world.tick,
    land: world.tick + 2,
    blocked: false,
    ricochet: false,
  });
  target.x = 45;
  world.entities.delete(gun.id);
  renderer.capture();
  renderer.sync(0);
  const missile = renderer.inspect().missiles[0]!;
  assert.ok(missile);
  assert.deepEqual(missile.to, { x: 44.5 * 16, y: 40.5 * 11 });
});

test('an Altar taken by its Sacrifice blows up where it stood; an Upgraded one stays', () => {
  const { world, renderer, texture, textures } = fixture();

  for (let i = 0; i < 88; i++) {
    textures.set(`slot:anim:${i}`, texture);
  }

  const altar = world.spawnBuilding('altar', 1, 60, 40);
  altar.rising = 0;
  renderer.sync(1);

  // An Upgrade keeps the Altar, and nothing blows up.
  renderer.sacrificed(altar.id);
  assert.deepEqual(renderer.inspect().bursts, []);
  world.entities.delete(altar.id);
  renderer.sacrificed(altar.id);
  world.tick++;
  renderer.capture();
  assert.equal(renderer.inspect().bursts[0]?.type, 'anim');
  assert.equal(renderer.inspect().bursts[0]?.initialized, true);
});

test('only a selected unit has bars, and a Workshop no second one through an Upgrade', () => {
  let selected: number | null = null;
  const { world, renderer, layer, loops } = fixture(() => selected);
  const site = world.spawnBuilding('sunfactory', 1, 40, 40);
  site.rising = 10;
  renderer.sync(1);
  const group = layer.children[0]!;
  assert.equal(group.children.length, 1); // no line over a site nobody has selected
  selected = site.id;
  renderer.sync(1);
  const top = () => group.children.at(-1)!.getLocalBounds().minY;
  const one = top();
  site.rising = 0;
  world.tick++;
  renderer.sync(1);
  assert.equal(top(), one);
  assert.equal(loops.size, 0);
  site.upgrading = 10;
  world.tick++;
  renderer.sync(1);
  assert.equal(top(), one);
  assert.deepEqual([...loops], ['jimbuild']);
  site.upgrading = 0;
  world.tick++;
  renderer.sync(1);
  assert.equal(loops.size, 0);
});

test('a site is a dark shape on the ground until it is built, and waits for the Priest as that alone', () => {
  const { world, renderer, layer, texture, textures } = fixture();
  textures.set('slot:dais:3', texture);
  const site = world.spawnBuilding('altar', 1, 40, 40);
  const priest = world.addPriest(1, 60, 60);
  site.rising = 50;
  site.builder = priest.id;
  renderer.sync(1);
  // The floor lies under every unit; the shape is under the ring that is to grow on it.
  const floor = layer.children.find((group) => group.zIndex < 0)!;
  const byDepth = () => [...floor.children].sort((a, b) => a.zIndex - b.zIndex);
  assert.deepEqual(
    byDepth().map((sprite) => sprite.alpha),
    [0.4, 0],
  );
  const [shape, ring] = byDepth();
  assert.deepEqual([shape!.x, shape!.y], [ring!.x, ring!.y]);
  site.builder = null;
  world.tick++;
  renderer.capture();
  renderer.sync(1);
  assert.deepEqual(
    byDepth().map((sprite) => sprite.alpha),
    [0.4, 1],
  );
  site.rising = 0;
  world.tick++;
  renderer.capture();
  renderer.sync(1);
  assert.deepEqual(
    byDepth().map((sprite) => sprite.alpha),
    [1],
  );
});

test('placement accents are bounded and short', () => {
  const { world, renderer } = fixture();
  renderer.placed(Array.from({ length: 100 }, (_, x) => [x, 40] as const));
  assert.equal(renderer.inspect().accents, 64);
  world.tick += 3;
  renderer.capture();
  renderer.sync(0);
  assert.equal(renderer.inspect().accents, 0);
  const placed = world.spawnBuilding('windarcher', 1, 60, 60);
  world.tick++;
  renderer.capture();
  renderer.sync(0);
  assert.equal(renderer.inspect().accents, 1);
  world.entities.delete(placed.id);
  world.tick++;
  renderer.capture();
  renderer.sync(0);
  assert.equal(renderer.inspect().accents, 0);
});

test('crossings use displayed depth, while temple overlays cannot interleave with another entity', () => {
  const { world, renderer, layer, texture, textures } = fixture();

  for (let i = 0; i < 14; i++) {
    textures.set(`slot:windvortex:${i}`, texture);
  }

  const temple = world.spawnBuilding('windvortex', 1, 40, 40);
  temple.rising = 0;
  const first = world.spawnTransport('sunwalker', 1, 40, 45);
  const second = world.spawnTransport('sunwalker', 1, 40, 46);
  renderer.sync(1);
  const firstGroup = layer.children[1]!;
  const secondGroup = layer.children[2]!;
  const templeGroup = layer.children[0]!;
  assert.ok(templeGroup.children.length >= 2);
  first.y += 2;
  world.tick++;
  renderer.capture();
  renderer.sync(0.25);
  assert.ok(firstGroup.zIndex < secondGroup.zIndex);
  renderer.sync(0.75);
  assert.ok(firstGroup.zIndex > secondGroup.zIndex);
  assert.ok(templeGroup.children.every((child) => child.parent === templeGroup));
  assert.equal(second.y, 46);
});

test('Energy bolts and bounded stream streaks advance between ticks without recapturing the world', () => {
  const { world, renderer, bars } = fixture();
  const source = world.spawnBuilding('windvortex', 1, 40, 40);
  source.rising = 0;
  const workshop = world.spawnBuilding('windfactory', 1, 47, 47);
  workshop.rising = 0;
  workshop.slots.push('windarcher');
  const site = world.spawnBuilding('windarcher', 1, 55, 50);
  site.rising = 100;
  site.builder = null;
  renderer.sync(0);
  assert.equal(renderer.inspect().streams, 1);
  // A Crossbow takes two Energies (`ws`), and the Temple gives both.
  assert.equal(renderer.inspect().bolts, 2);
  renderer.sync(0.25);
  const before = { ...bars.children[0]!.getLocalBounds() };
  renderer.sync(0.75);
  const after = { ...bars.children[0]!.getLocalBounds() };
  assert.notDeepEqual(after, before);
  site.rising = 0;
  world.tick++;
  renderer.capture();
  renderer.sync(0);
  assert.equal(renderer.inspect().streams, 0);
  assert.equal(renderer.inspect().bolts, 0);
});

test('synthetic 30/60/144 Hz, irregular, catch-up and clock-cap schedules preserve gameplay', () => {
  const schedules = [
    [1000 / 30],
    [1000 / 60],
    [1000 / 144],
    [7, 93, 15, 285],
    [450, 50],
    [60000, 10, 90],
  ];
  let reference: number[] | undefined;

  for (const schedule of schedules) {
    const { world, renderer } = fixture();
    const gun = world.spawnBuilding('windarcher', 1, 40, 40, 1);
    gun.rising = 0;
    world.spawnTransport('sunwalker', 2, 50, 41);
    const site = world.spawnBuilding('sunfactory', 1, 50, 50);
    site.builder = null;
    site.rising = 8;
    world.addPriest(1, 38, 38);
    const recorder = new ReplayRecorder(world);
    const clock = new FixedStepClock(TPS);
    const events: unknown[] = [];
    const shots: unknown[] = [];
    const completed: number[] = [];
    const hashes: number[] = [];
    renderer.sync(1);

    for (let frame = 0; frame < 160; frame++) {
      clock.advance(schedule[frame % schedule.length]!, () => {
        recorder.step(
          world.tick === 0
            ? [
                { t: 'movePriest', player: 1, x: 39, y: 39 },
                { t: 'build', player: 1, type: 'windfactory', x: 60, y: 60 },
              ]
            : [],
        );
        events.push(...recorder.drainEvents());
        shots.push(world.shots.map((shot) => [shot.gun.id, shot.target, shot.land]));

        if (site.rising === 0) {
          completed.push(world.tick);
        }

        hashes.push(world.hash());

        renderer.capture();
      });
      renderer.sync(clock.alpha);

      // Both explicit pause and hidden-tab suspension discard accumulator time, not sim ticks.
      if (frame === 40 || frame === 80) {
        renderer.resetTime();
        clock.reset();
        renderer.sync(0);
      }
    }

    const replayed = playReplay(recorder.export()).hash();
    assert.equal(replayed, world.hash());
    assert.equal(completed[0], 8);
    assert.ok(shots.some((entry) => Array.isArray(entry) && entry.length > 0));

    if (reference) {
      const shared = Math.min(reference.length, hashes.length);
      assert.deepEqual(
        hashes.slice(0, shared),
        reference.slice(0, shared),
        `equal ticks ${schedule}`,
      );
    } else {
      reference = hashes;
    }
  }
});

test('a health bar is green, yellow from half the hit points and red from a quarter', () => {
  const colors = [1, 0.51, 0.5, 0.26, 0.25, 0].map((share) => healthBar(share).color);
  const [green, , yellow, , red] = colors;
  assert.deepEqual(colors, [green, green, yellow, yellow, red, red]);
  assert.equal(new Set(colors).size, 3);
});

test('the clocks that run for a unit are bars over that of its hit points', () => {
  const { world } = fixture();
  const bars = (entity: Entity, tick = 0) =>
    barsOf(world.view(), entity, tick).map(({ color, share }) => [color, share]);
  const health = [0x76ad69, 1];

  const site = world.spawnBuilding('sunfactory', 1, 40, 40);
  site.rising = 50;
  site.hp = site.hpMax / 4;
  assert.deepEqual(bars(site), [[0xff0000, 0.25]]);

  const geyser = world.addGeyser(60, 60);
  geyser.stock /= 2;
  assert.deepEqual(bars(geyser), [[0x9b9b92, 0.5]]);
  geyser.stock = 0;
  assert.deepEqual(bars(geyser), []);

  const golem = world.spawnTransport('sunwalker', 1, 55, 55);
  golem.spell = 'bombinvisible';
  golem.casting = (defs.get('bombinvisible')!.castTime * 10) / 2;
  assert.deepEqual(bars(golem), [health, [0x7f71b6, 0.5]]);
  golem.casting = 0;
  golem.invisible = defs.get('bombinvisible')!.effectTime * 10;
  golem.paralyzed = (defs.get('bombparalyze')!.effectTime * 10) / 4;
  assert.deepEqual(bars(golem), [health, [0xffffff, 1], [0xff0000, 0.25]]);

  const priest = world.addPriest(1, 56, 56);
  priest.prayer = 'bombspecialone';
  priest.praying = (defs.get('bombspecialone')!.prayTime * 10) / 2;
  assert.deepEqual(bars(priest), [health, [0xa0972b, 0.5]]);
});

test('a flyer shows the time it has left, a Whirligig none on its way home', () => {
  const { world } = fixture();
  const base = world.spawnBuilding('sunaviary', 1, 45, 45);
  const flyer = world.spawnFlyer('sunflyer', 1, base);
  const fuel = (tick = 0) => {
    const { color, share } = barsOf(world.view(), flyer, tick)[1]!;
    return [color, share];
  };
  assert.deepEqual(fuel(), [0xe2b952, 1]);
  flyer.life /= 4;
  assert.deepEqual(fuel(), [0xe2b952, 0.25]);
  flyer.returning = true;
  flyer.px += 100;
  // The last three eighths of every second it flashes.
  assert.deepEqual(
    [0, 6, 7, 9, 10].map((tick) => fuel(tick)[1]),
    [0, 0, 1, 1, 0],
  );
  assert.equal(fuel()[0], 0x7d2f28);
  flyer.px = flyer.hx;
  flyer.py = flyer.hy;
  flyer.cooldown = 25; // five of its six seconds on the base fill it up
  assert.deepEqual(fuel(), [0xe2b952, 0.5]);
  flyer.cooldown = 55;
  assert.deepEqual(fuel(), [0xe2b952, 1]);
});

test('the marks lie on the box of the frame, as on the screen of the original', () => {
  const texture = new Texture({ source: new TextureSource({ width: 124, height: 103 }) });
  const box = frameBoxes(new Map([['slot:rainvortex:3', texture]])).get(texture)!;
  // A Rain Temple whose hot spot is at (536, 321): its bar fills 417 to 545, from 205 down.
  assert.deepEqual(box, { left: -119, top: -111, width: 129, height: 129 });
  const marks = new Graphics();
  drawMarks(marks, box, false, [healthBar(1)]);
  const { minX, minY, maxX, maxY } = marks.getLocalBounds();
  assert.deepEqual([minX, minY, maxX, maxY], [-120, -117, 11, 19]);
  drawMarks(marks, box, false, []);
  assert.equal(marks.getLocalBounds().minX, -119); // the corners alone
});

test('the ring of a source spreads to its reach, turns, and runs back when let go', () => {
  const texture = new Texture({ source: new TextureSource({ width: 16, height: 16 }) });
  hotSpots.set(texture, { x: 0, y: 0 });
  const layer = new Container();
  const rings = new EnergyRings(layer, new Map([['slot:manabolt:1', texture]]));
  const source = { key: 'unit:1', x: 100, y: 200, fury: 'rain', temple: false };
  const radius = () =>
    Math.hypot((layer.children[0]!.x - 100) / 16, (layer.children[0]!.y - 200) / 11);
  rings.advance([source], 30, 1000);
  assert.equal(layer.children.length, 8);
  assert.ok(Math.abs(radius() - 15) < 1e-9);
  const { x } = layer.children[0]!;
  rings.advance([source], 30, 1500);
  assert.ok(Math.abs(radius() - 30) < 1e-9);
  assert.notEqual(layer.children[0]!.x, x);
  rings.advance([], 30, 500);
  assert.ok(Math.abs(radius() - 15) < 1e-9);
  rings.advance([], 30, 500);
  assert.equal(layer.children.length, 0);
  rings.advance([{ ...source, temple: true }], 30, 100);
  assert.equal(layer.children.length, 12);
});

/** A frame of 16 pixels hung by its corner, for each of these slots. */
function frames(...names: string[]): Map<string, Texture> {
  return new Map(
    names.map((name) => {
      const texture = new Texture({ source: new TextureSource({ width: 16, height: 16 }) });
      hotSpots.set(texture, { x: 0, y: 0 });
      return [name, texture];
    }),
  );
}

const inHand = (type: string, linked: (0 | 1 | 2 | 3)[] = []) =>
  reachOf({
    key: 'hand',
    def: defs.get(type)!,
    x: 10,
    y: 10,
    facing: 1,
    linked: new Set(linked),
    hotFeet: new Map(),
  });

test('a unit shows by stars where it reaches: circles, the arc of the Crossbow, lines', () => {
  const rings = (type: string) => inHand(type)?.rings.map(({ radius, colour }) => [radius, colour]);
  assert.deepEqual(rings('sunarcher'), [
    [8, STAR.yellow],
    [12, STAR.blue],
  ]);
  assert.deepEqual(rings('thunderarcher'), [[18, STAR.blue]]);
  assert.equal(inHand('windarcher')!.arc, 1);
  assert.equal(inHand('sunbattery'), null);

  // A cannon shows the way it faces, the Sun Cannon all four, a post those on which it has a pair.
  assert.equal(inHand('raincannon')!.lines.length, 1);
  assert.equal(inHand('suncannon')!.lines.length, 4);
  assert.deepEqual(
    inHand('sunfence', [1])!.lines.map(({ colour }) => colour),
    [STAR.yellow, STAR.red, STAR.yellow, STAR.yellow],
  );
  assert.equal(inHand('sunfence')!.lines[1]!.length, 45);

  // The outline of the arc starts and ends at the bow and reaches out in the middle.
  assert.deepEqual(around(0, 1).map(Math.abs), [0, 0]);
  const [ahead, aside] = around(0.5, 1);
  assert.ok(Math.abs(ahead - 1) < 1e-9 && Math.abs(aside) < 1e-9);

  // Along a line they set off one after the other and begin anew at its end.
  assert.deepEqual(starsAlong(9, 0), [0]);
  assert.deepEqual(starsAlong(9, 0.4), [6, 1.5]);
  assert.deepEqual(starsAlong(9, 0.8), [3, 7.5]);
});

test('the stars of a reach spread, turn once they stand, and run back into the unit', () => {
  const layer = new Container();
  const stars = new RangeStars(layer, frames(`slot:range:${STAR.red}`));
  const reach = spellReach('unit:1', { ...defs.get('bombinvisible')!, range: 15 }, 100, 200);
  const first = () => (layer.children[0] as Container).children[0]!;
  const radius = () => Math.hypot((first().x - 100) / 16, (first().y - 200) / 11);
  stars.advance([reach], 500);
  assert.equal((layer.children[0] as Container).children.length, 8);
  assert.ok(Math.abs(radius() - 7.5) < 1e-9);
  assert.equal(first().y, 200);
  stars.advance([reach], 500);
  stars.advance([reach], 500);
  // A quarter of a turn a half of a second, counterclockwise.
  assert.ok(Math.abs(first().x - 100) < 1e-9 && first().y < 200);
  stars.advance([], 500);
  assert.ok(Math.abs(radius() - 7.5) < 1e-9);
  stars.advance([], 500);
  assert.equal(layer.children.length, 0);
});

test('six sparkles twinkle by a unit that casts and burn out when it has done', () => {
  const layer = new Container();
  const names = [1, 2, 3, 4, 5].map((slot) => `slot:flare:${slot}`);
  const sparkles = new Sparkles(layer, frames(...names), () => 0.5);
  const casting = new Map([[1, { x: 100, y: 200 }]]);
  // Lit after 0.85 tenths of a second, 0.9 a frame.
  sparkles.advance(casting, 5);
  assert.equal(layer.children.length, 6);
  assert.ok(layer.children.every(({ visible, x, y }) => visible && x === 108 && y === 187));
  sparkles.advance(casting, 1.5); // the last frame of one is the first of the next, a blank
  assert.ok(layer.children.every(({ visible, x, y }) => !visible && x === 112 && y === 187));
  sparkles.advance(casting, 3);
  sparkles.advance(new Map(), 1);
  assert.equal(layer.children.filter(({ visible }) => visible).length, 6);
  sparkles.advance(new Map(), 5);
  assert.equal(layer.children.length, 0);
});

test('a Workshop of the last Level lights two sparkles, once each', () => {
  const layer = new Container();
  const names = [1, 2, 3, 4, 5].map((slot) => `slot:flare:${slot}`);
  const sparkles = new Sparkles(layer, frames(...names), () => 0.5);
  sparkles.shimmer({ x: 100, y: 200 }, { left: 0, top: 0, width: 10, height: 10 });
  assert.equal(layer.children.length, 2);
  sparkles.advance(new Map(), 5);
  assert.ok(layer.children.every(({ visible }) => visible));
  sparkles.advance(new Map(), 2);
  assert.equal(layer.children.length, 0);
});

test('the people of a lost unit walk home, fall with no ground, burn by an explosion', () => {
  const { world, texture } = fixture();
  const layer = new Container();
  const textures = new Map(
    Array.from({ length: 130 }, (_, i) => [`slot:dude:${i}`, texture] as const),
  );
  const people = new Nimbians(
    world.view(),
    layer,
    textures,
    () => 0.5,
    () => [[1, 1]],
  );
  const flames: number[] = [];
  const pass = (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.05) {
      people.advance(0.05, (_, x) => flames.push(x));
    }
  };
  assert.deepEqual(
    [
      ['sunfactory', undefined],
      ['outpost', undefined],
      ['windballoon', 'balloon'],
      ['bulf', 'walker'],
      ['sunwalker', 'walker'],
      ['sunblocker', 'blocker'],
    ].map(([type, group]) => crewOf(type!, group)),
    [5, 5, 2, 3, 0, 1],
  );

  // One gets out of a Tower and stands about for ten seconds, with no Temple to go to.
  const tower = world.spawnBuilding('sunblocker', 1, 60, 60);
  world.entities.delete(tower.id);
  people.leave(tower);
  pass(9);
  assert.equal(people.count, 1);
  pass(2);
  assert.equal(people.count, 0);

  // With a Temple, the way there is walked at a cell and a half a second.
  const temple = world.spawnBuilding('sunfactory', 1, 45, 45);
  const view: WorldView = Object.create(world, { templeOf: { value: () => temple } });
  const home = new Nimbians(
    view,
    layer,
    textures,
    () => 0.5,
    () => [[1, 1]],
  );
  home.leave(tower);
  // What destroyed the Tower has gone off already, and does not burn those who get out of it.
  home.scorch({ x: 60 * TW, y: 60 * TH });
  home.advance(0.1, (_, x) => flames.push(x));
  const [{ x, y }] = layer.children as [Container];
  home.advance(4, () => {});
  const [walker] = layer.children as [Container];
  const walked = Math.hypot((x - walker.x) / TW, (y - walker.y) / TH);
  assert.ok(walked > 4 && walked <= 6, String(walked));

  // An explosion three cells off sets them alight: they are gone in two seconds and a bit.
  home.scorch({ x: walker.x + 3 * TW, y: walker.y });
  let burned = 0;

  for (let t = 0; t < 3; t += 0.1) {
    home.advance(0.1, () => burned++);
  }

  assert.ok(burned >= 21 && burned <= 23, String(burned));
  assert.equal(home.count, 0);

  // Two fall out of a Balloon over the sky, first in front of the islands, then behind them.
  const balloon = world.spawnTransport('sunballoon', 1, 10, 10);
  people.leave(balloon);
  pass(0.3);
  assert.deepEqual([people.count, people.below.children.length], [2, 0]);
  pass(0.5);
  assert.equal(people.below.children.length, 2);
  pass(5);
  assert.equal(people.count, 0);
  assert.deepEqual(flames, []);
});

test('six sparkles are lit twice over the whole of a Workshop', () => {
  const layer = new Container();
  const sparkles = new Sparkles(
    layer,
    frames(...[1, 2, 3, 4, 5].map((slot) => `slot:flare:${slot}`)),
    () => 0.5,
  );
  const lit = () => layer.children.filter(({ visible }) => visible).length;
  sparkles.over({ x: 100, y: 200 }, { left: -60, top: -40, width: 60, height: 40 }, 3);
  sparkles.advance(new Map(), 3);
  assert.equal(lit(), 0);
  sparkles.advance(new Map(), 2);
  assert.equal(lit(), 6);
  assert.ok(layer.children.every(({ x, y }) => x === 70 && y === 180));
  sparkles.advance(new Map(), 5.4);
  assert.equal(lit(), 6);
  sparkles.advance(new Map(), 5.4);
  assert.equal(layer.children.length, 0);
});

test('the medallion of a Spell flashes over its carrier and lies under him while he casts', () => {
  const { world, renderer, layer, textures } = fixture();
  const [medallion, golem] = [...frames('medallion', 'golem').values()];
  textures.set('slot:bombheal:1', medallion!);

  for (let slot = 0; slot < 64; slot++) {
    textures.set(`slot:sunwalker:${slot}`, golem!);
  }

  const caster = world.spawnTransport('sunwalker', 1, 50, 50);
  caster.spell = 'bombheal';
  const all = (from: Container): Container[] => [from, ...from.children.flatMap(all)];
  const shown = () =>
    all(layer).find(
      (sprite): sprite is Sprite =>
        sprite instanceof Sprite && sprite.texture === medallion && sprite.visible,
    );
  // From the middle of his cell, which is 3.3 pixels over a Golem's hot spot.
  const away = () => {
    const at = renderer.spotOf(caster.id)!;
    return [shown()!.x - at.x, Math.round((shown()!.y - at.y) * 10) / 10];
  };
  renderer.sync(0);
  assert.deepEqual(away(), [8, -7.7]);
  assert.ok(shown()!.zIndex > 0);

  for (let i = 0; i < 20; i++) {
    world.step();
    renderer.sync(0);
  }

  assert.equal(shown(), undefined);
  world.players.get(1)!.storm = 9000;
  assert.equal(world.apply({ t: 'castSpell', player: 1, transport: caster.id }), null);
  world.step();
  renderer.sync(0);
  assert.deepEqual(away(), [8, 5.3]);
  assert.ok(shown()!.zIndex < 0);
});

test('a unit hangs on the far corner of its cell, a Golem on the middle of the near rim', () => {
  const { world, renderer, layer, textures } = fixture();
  const pictures = frames('golem', 'crab', 'ship');
  const spots = new Map<string, readonly [number, number]>();

  for (const [type, name] of [
    ['sunwalker', 'golem'],
    ['rainwalker', 'crab'],
    ['windballoon', 'ship'],
  ] as const) {
    for (let slot = 0; slot < 64; slot++) {
      textures.set(`slot:${type}:${slot}`, pictures.get(name)!);
    }

    const unit = world.spawnTransport(type, 1, 50, 50);
    world.tick++;
    renderer.capture();
    renderer.sync(0);
    const sprite = layer.children
      .flatMap((group) => group.children)
      .find((child) => child instanceof Sprite && child.texture === pictures.get(name))!;
    spots.set(name, [sprite.x / 16 - 50, Math.round((sprite.y / 11 - 50) * 10) / 10]);
    // The ground under an Air Ship is its four cells by four, its own cell the far one.
    const middle = type === 'windballoon' ? 49 : 50.5;
    assert.ok(Math.abs(renderer.spotOf(unit.id)!.x - middle * 16) < 1e-9);
  }

  assert.deepEqual(Object.fromEntries(spots), { golem: [0.5, 0.8], crab: [1, 1], ship: [1, 1] });
});

test('a bomb falls on the ground under its Whirligig, a cell off the middle of the target', () => {
  const { world, renderer, layer } = fixture();
  const target = world.spawnBuilding('sunblocker', 2, 50, 50);
  const base = world.spawnBuilding('sunaviary', 1, 40, 40);
  const bombers = [0, 1, 2].map(() => {
    const flyer = world.spawnFlyer('sunflyer', 1, base);
    flyer.target = target.id;
    [flyer.px, flyer.py] = [5150, 5150];
    flyer.cooldown = 0;
    return flyer;
  });
  renderer.sync(0);
  world.tick++;

  for (const flyer of bombers) {
    flyer.cooldown = 10;
  }

  renderer.capture();
  renderer.sync(0);
  const falls = renderer
    .inspect()
    .missiles.map(({ from, to }) => [
      Math.round((to.x / 16 - 51.5) * 10) / 10,
      Math.round((to.y / 11 - 51.5) * 10) / 10,
      Math.round((to.y - from.y) / 11),
      to.x - from.x,
    ]);
  assert.deepEqual(falls, [
    [0, -1, 4, 0],
    [-1, 1, 4, 0],
    [1, 1, 4, 0],
  ]);

  while (renderer.inspect().missiles.length > 0) {
    world.tick++;
    renderer.capture();
  }

  renderer.sync(0);
  assert.equal(renderer.inspect().bursts.length, 3);
  // Each blast lies under every unit.
  const lowest = Math.min(...layer.children.map(({ zIndex }) => zIndex));
  assert.equal(layer.children.filter(({ zIndex }) => zIndex === lowest).length, 3);
});
