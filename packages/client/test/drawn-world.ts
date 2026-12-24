/** A small world and the renderer that draws it, without a screen. */
import { Container, Graphics, Texture, TextureSource } from 'pixi.js';
import { World } from '@netstorm/sim';
import { createWorldRenderer } from '../src/render/renderer.js';
import { hotSpots } from '../src/render/assets.js';
import type { Sounds } from '../src/audio/sound.js';
import { defs } from './data.js';

export function fixture(selected: () => number | null = () => null) {
  const world = new World(defs, 42);
  world.addPlayer(1, 'Blue', 'sun', 1000, [...defs.keys()]);
  world.addPlayer(2, 'Red', 'rain', 1000, [...defs.keys()]);
  world.addIsland(35, 35, 40, 40, 1);
  const layer = new Container();
  const ground = new Container();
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
    layers: { terrain: new Graphics(), ground, entities: layer, bars },
    textures,
    sounds,
    hotFeet: new Map([
      ['sunwalker', [0.5, 0.2]],
      ['priest', [0.5, 0.2]],
    ]),
    selected,
  });
  return { world, renderer, layer, ground, bars, heard, loops, texture, textures };
}

/** A frame of 16 pixels hung by its corner, for each of these slots. */
export function frames(...names: string[]): Map<string, Texture> {
  return new Map(
    names.map((name) => {
      const texture = new Texture({ source: new TextureSource({ width: 16, height: 16 }) });
      hotSpots.set(texture, { x: 0, y: 0 });
      return [name, texture];
    }),
  );
}
