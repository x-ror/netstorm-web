import { test } from 'node:test';
import assert from 'node:assert/strict';
import { type Container, Sprite, Texture, TextureSource } from 'pixi.js';
import { Terrain } from '@netstorm/sim';
import { hotSpots } from '../src/render/assets.js';
import { FARM_SLOTS } from '../src/render/farm-slots.js';
import { fixture } from './drawn-world.js';

/** A picture of its own for every frame of these, so that a test can tell which is drawn. */
function named(textures: Map<string, Texture>, names: Iterable<string>): Map<Texture, string> {
  return new Map(
    [...names].map((name) => {
      const texture = new Texture({ source: new TextureSource({ width: 16, height: 11 }) });
      hotSpots.set(texture, { x: 1, y: 1 });
      textures.set(name, texture);
      return [texture, name];
    }),
  );
}

const range = (length: number) => Array.from({ length }, (_, i) => i);

test('an island and its Edge Farms look the same with an islet beside them, and as its owner', () => {
  const { world, renderer, ground, textures } = fixture();
  const frames = named(textures, [
    ...['neutral', 'rain'].flatMap((set) => range(37).map((i) => `shore:${set}:${i}`)),
    ...['neutral', 'rain'].flatMap((set) => range(90).map((i) => `ground:${set}:${i}`)),
    ...range(200).map((i) => `slot:edgefarm:${i}`),
  ]);
  /** All that is drawn west of x = 100, where the islet begins. */
  const drawn = () => {
    const all: string[] = [];
    const look = (container: Container) => {
      for (const child of container.children) {
        const name = child instanceof Sprite && frames.get(child.texture);

        if (name && child.x < 100 * 16) {
          all.push(`${name} at ${child.x},${child.y}`);
        }

        look(child);
      }
    };
    look(ground);
    return all.sort();
  };
  // Red's island, with a clump of farms three cells deep on its eastern rim.
  world.addIsland(90, 90, 10, 10, 2);

  for (let y = 90; y < 100; y++) {
    world.isles.fill(1, world.at(90, y), world.at(100, y));
  }

  const farms = [90, 91, 92, 93].flatMap((y) => [97, 98, 99].map((x) => world.at(x, y)));

  for (const cell of farms) {
    world.terrain[cell] = Terrain.EdgeFarm;
    world.owner[cell] = 0;
  }

  renderer.sync(1);
  const before = drawn();
  const ofFury = (fury: string) =>
    Object.values(FARM_SLOTS[fury]!).map((i) => `slot:edgefarm:${i}`);
  const pictures = before.map((line) => line.split(' at ')[0]!).filter((n) => /edgefarm/.test(n));
  // Those on the rim, each in the grass of Red's Fury however many farms it has around it.
  assert.equal(pictures.length, 6);
  assert.ok(
    pictures.every((name) => ofFury('rain').includes(name)),
    pictures.join(),
  );

  // Blue lays a unit on an islet of its own next to the farms.
  world.addIsland(100, 92, 2, 2, 1);
  renderer.sync(1);
  assert.deepEqual(drawn(), before);
});

test('the captive on an Altar keeps the colour of his own side', () => {
  const { world, renderer, layer, textures } = fixture();
  const colours = named(
    textures,
    range(90).flatMap((i) => [
      `slot:dais:${i}`,
      ...['', ':blue', ':red'].map((side) => `slot:altar:${i}${side}`),
    ]),
  );
  const altar = world.spawnBuilding('altar', 1, 50, 50);
  const horns = () => {
    const shown = layer.children
      .flatMap((group) => group.children)
      .map((child) => (child instanceof Sprite ? colours.get(child.texture) : undefined));
    return shown.filter((name) => name?.startsWith('slot:altar'));
  };
  altar.rising = 0;
  renderer.sync(1);
  assert.deepEqual(horns(), ['slot:altar:0']);
  const captive = world.addPriest(2, 53, 53);
  Object.assign(captive, { state: 'chained', chainedAt: altar.id });
  world.tick++;
  renderer.sync(1);
  assert.deepEqual(horns(), ['slot:altar:1:red']);
});
