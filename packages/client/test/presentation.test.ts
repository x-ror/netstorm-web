import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Container, type Graphics, Sprite } from 'pixi.js';
import { FORM_TICKS, FixedStepClock, ReplayRecorder, playReplay, TPS } from '@netstorm/sim';
import {
  bridgeHiddenFrom,
  PresentationTime,
  progress,
  VisualStates,
} from '../src/render/presentation.js';
import { slotOf } from '../src/render/animations.js';
import { physicalPixel, standAt } from '../src/render/camera.js';
import { StreamBatch } from '../src/render/stream-batch.js';
import { Comet, Tails } from '../src/render/comet.js';
import { fixture, frames } from './drawn-world.js';

test('physical-pixel snapping is bounded at DPR 1, 1.5 and 2, including negative pans', () => {
  for (const density of [1, 1.5, 2]) {
    for (const value of [-100.3, -0.4, 0, 0.4, 100.3]) {
      const snapped = physicalPixel(value, density);
      assert.ok(Math.abs(snapped - value) <= 0.5 / density);
      assert.ok(Math.abs(snapped * density - Math.round(snapped * density)) < 1e-10);
    }
  }
});

test('no half of a map pixel falls between two pixels of the screen, at any zoom', () => {
  for (const density of [1, 1.25, 1.5, 2]) {
    for (const zoom of [0.5, 1, 2, 3, 4]) {
      for (const pan of [-301.7, -1, 0, 0.4, 77]) {
        for (let half = 0; half < 8; half++) {
          const at = (standAt(pan, density) + ((half / 2) * zoom) / density) * density;
          const past = at - Math.floor(at);
          assert.ok(Math.abs(past - 0.5) > 0.1, `${at} at ${density}, zoom ${zoom}`);
        }
      }
    }
  }

  // Panning from where the camera stands does not carry it off by the way.
  assert.equal(standAt(standAt(40, 1), 1), standAt(40, 1));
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
  const comet = new Comet(0.2, () => 0.5);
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
  // The sparks of a Sun Cannon's shell live twice as long.
  const shell = new Comet(0.4, () => 0.5);
  shell.tails(0, headAt);
  assert.equal(shell.tails(0.99, headAt).length, 24);
});

test('the lines of a comet take the colour of the life their spark has left', () => {
  const parent = new Container();
  const tails = new Tails(parent, [0x770909, 0xefbc2d, 0xf3eab5]);
  const headAt = (seconds: number) => ({ x: seconds * 100, y: 0 });
  const comet = new Comet(0.4, () => 0.5);
  const shown = () => parent.children.map((mesh) => mesh.visible);
  tails.begin();
  tails.draw(comet, 0, headAt);
  tails.finish();
  assert.deepEqual(shown(), [false, false, true], 'all are new');
  tails.begin();
  tails.draw(comet, 0.5, headAt);
  tails.finish();
  assert.deepEqual(shown(), [true, true, true]);
  // With no comet left nothing is shown.
  tails.begin();
  tails.finish();
  assert.deepEqual(shown(), [false, false, false]);
  parent.destroy({ children: true });
});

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

test('an Ice Cannon smokes once for every burst, as it falls silent', () => {
  const { world, renderer, texture, textures } = fixture();

  for (let slot = 0; slot < 13; slot++) {
    textures.set(`slot:raincannon:${slot}`, texture);
  }

  const gun = world.spawnBuilding('raincannon', 1, 40, 40);
  const smokes = [41, 20, 1, -1, -1, 41, 1, -1, 0].map((burst) => {
    gun.burst = burst;
    world.tick++;
    renderer.capture();
    renderer.sync(0);
    return renderer.inspect().smokes;
  });
  assert.deepEqual(smokes, [0, 0, 0, 1, 1, 1, 1, 2, 2]);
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
  // Two cells east and four north of the target's middle, but for the way they spread out.
  const places = [
    [5350, 4650],
    [5250, 4850],
    [5450, 4850],
  ] as const;
  const bombers = places.map((place) => {
    const flyer = world.spawnFlyer('sunflyer', 1, base);
    flyer.target = target.id;
    [flyer.px, flyer.py] = place;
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
