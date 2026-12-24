import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Container, Sprite } from 'pixi.js';
import type { WorldView } from '@netstorm/sim';
import { TH, TW } from '../src/render/projection.js';
import { crewOf, Nimbians } from '../src/render/nimbians.js';
import { Sparkles } from '../src/render/sparkles.js';
import { fixture, frames } from './drawn-world.js';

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
