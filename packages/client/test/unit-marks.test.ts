import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Container, Graphics, Texture, TextureSource } from 'pixi.js';
import type { Entity, Transport } from '@netstorm/sim';
import { hotSpots } from '../src/render/assets.js';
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
import { defs } from './data.js';
import { fixture, frames } from './drawn-world.js';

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
  [flyer.px, flyer.py] = [flyer.hx + 200, flyer.hy - 250]; // its place over the base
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
