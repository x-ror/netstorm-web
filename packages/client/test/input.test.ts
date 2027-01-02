import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMatchWorld, ENEMY, ME } from '../src/game/setup.js';
import { DEFAULT_OPTIONS } from '../src/game/options.js';
import { Held } from '../src/input/held.js';
import { createHotkeys, hotkeyOf } from '../src/input/hotkeys.js';
import {
  anchorFor,
  createUiState,
  entityAt,
  entityUnderFinger,
  fingerOn,
  type Tool,
} from '../src/input/ui-state.js';
import { hudModel } from '../src/ui/hud-model.js';
import { defs, maps, skirmish, missions } from './data.js';

test('a footprint is centred on the cursor', () => {
  assert.deepEqual(anchorFor(defs.get('suncannon')!, 10, 10), { x: 9, y: 9 });
  assert.deepEqual(anchorFor(defs.get('windwalker')!, 10, 10), { x: 10, y: 10 });
});

test('a click picks the unit on the cell, then the building, then a unit next to it', () => {
  const world = skirmish();
  const view = world.view();
  const priest = world.priestOf(ME)!;
  const transport = [...world.entities.values()].find((e) => e.kind === 'transport')!;
  assert.equal(entityAt(view, priest.x, priest.y, ME)?.id, priest.id);
  assert.equal(entityAt(view, transport.x, transport.y, ME)?.id, transport.id);
  const temple = world.buildingsOf(ME).find((b) => b.type === 'windvortex')!;
  assert.equal(entityAt(view, temple.x + 1, temple.y + 1, ME)?.id, temple.id);
  assert.equal(entityAt(view, -1, -1, ME), undefined);
});

test('a finger means the nearest thing it covers', () => {
  const world = skirmish();
  const view = world.view();
  const geyser = [...world.entities.values()].find(
    (e) => e.kind === 'geyser' && !entityAt(view, e.x - 3, e.y, ME),
  )!;
  const beside = { x: geyser.x - 3, y: geyser.y };
  assert.equal(entityUnderFinger(view, beside, ME, { x: 0, y: 0 }), undefined);
  assert.equal(entityUnderFinger(view, beside, ME, { x: 3, y: 4 })?.id, geyser.id);
  // What is right under it comes before all around it.
  const priest = world.priestOf(ME)!;
  assert.equal(entityUnderFinger(view, priest, ME, { x: 3, y: 4 })?.id, priest.id);
});

test('an invisible unit is under the cursor of its owner alone', () => {
  const world = skirmish();
  const view = world.view();

  for (const unit of [world.priestOf(ENEMY)!, world.buildingsOf(ENEMY)[0]!]) {
    assert.equal(entityAt(view, unit.x, unit.y, ME)?.id, unit.id);
    unit.invisible = 10;
    assert.notEqual(entityAt(view, unit.x, unit.y, ME)?.id, unit.id);
    assert.equal(entityAt(view, unit.x, unit.y, ENEMY)?.id, unit.id);
  }
});

test('what is in hand is the piece that was taken, not whatever lies in its slot', () => {
  const world = skirmish();
  const ui = createUiState(ME);
  const held = new Held(world.view(), ui);
  const player = world.players.get(ME)!;
  player.hand = [{ piece: 0, age: 0 }, { piece: 4, age: 0 }, null];
  assert.ok(!held.take(2), 'nothing to take from a free slot');
  assert.ok(!held.take(5));
  assert.ok(held.take(1));
  ui.tool = { kind: 'piece', hand: 1 };
  assert.ok(held.turns);
  // Another piece laid moves nothing.
  player.hand[0] = null;
  assert.deepEqual([held.piece, held.gone], [4, false]);
  // It is laid itself, and at once the next one of its kind takes the slot.
  player.hand[1] = { piece: 4, age: 0 };
  assert.ok(held.gone);
  ui.tool = { kind: 'build', type: 'sunwalker' };
  assert.deepEqual([held.gone, held.turns], [false, false]);
});

test('the keys of the original answer by where they lie, and leave the browser its own', () => {
  const plain = { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false };
  assert.equal(hotkeyOf({ ...plain, code: 'F7' }), 'colours');
  assert.deepEqual(hotkeyOf({ ...plain, code: 'KeyS' }), { piece: 3 });
  assert.deepEqual(hotkeyOf({ ...plain, code: 'KeyS', shiftKey: true }), { build: ['sunfactory'] });
  assert.equal(hotkeyOf({ ...plain, code: 'KeyS', ctrlKey: true }), null);

  for (const code of ['F5', 'KeyR', 'KeyF', 'Digit1', 'Space', 'Delete']) {
    assert.equal(hotkeyOf({ ...plain, code }), null, code);
  }
});

test('the jump keys go through the units and remember the last ones', () => {
  const world = skirmish();
  const ui = createUiState(1);
  const seen: [number, number][] = [];
  const tools: Tool[] = [];
  let chatted = 0;
  let silenced = 0;
  const keys = createHotkeys({
    world: world.view(),
    ui,
    setTool: (tool) => tools.push(tool),
    priestBuilds: () => ['rainvortex', 'sunfactory'],
    goTo: (x, y) => seen.push([x, y]),
    selected: () => {},
    repaint: () => {},
    togglePause: () => {},
    toggleSound: () => {
      silenced++;
    },
    toggleChat: () => {
      chatted++;
    },
    toggleCard: () => {},
  });
  const press = (code: string, shiftKey = false) =>
    keys.press({ code, shiftKey, ctrlKey: false, altKey: false, metaKey: false });

  // "Select your Priest - press it again to go to your Priest."
  const priest = world.priestOf(1)!;
  press('KeyP');
  assert.equal(ui.selected, priest.id);
  assert.deepEqual(seen, []);
  press('KeyP');
  assert.deepEqual(seen.pop(), [priest.x, priest.y]);

  // The button of the top bar does both at once.
  ui.selected = null;
  keys.findPriest();
  assert.equal(ui.selected, priest.id);
  assert.deepEqual(seen.pop(), [priest.x, priest.y]);

  // The Transports in turn, and round again.
  const first = world.spawnTransport('sunwalker', 1, priest.x + 1, priest.y);
  const second = world.spawnTransport('sunwalker', 1, priest.x + 2, priest.y);
  const others = [...world.entities.values()].filter(
    (e) => e.kind === 'transport' && e.owner === 1 && e.id < first.id,
  );
  others.forEach((e) => world.entities.delete(e.id));
  const order = Array.from({ length: 3 }, () => {
    press('KeyN');
    return ui.selected;
  });
  assert.deepEqual(order, [first.id, second.id, first.id]);

  // "The last five units you've placed", the last first; what is gone is passed over.
  keys.laid(first.id);
  keys.laid(second.id);
  keys.laid(-1);
  ui.selected = null;
  press('Tab');
  assert.equal(ui.selected, second.id);

  // Nothing is lost yet, then a unit is.
  seen.length = 0;
  press('KeyU');
  assert.deepEqual(seen, []);
  keys.lost({ x: 7, y: 9 });
  press('KeyU');
  assert.deepEqual(seen, [[7, 9]]);

  // A key builds only what the Priest can; D repeats what was last taken.
  press('KeyS', true);
  press('KeyQ', true);
  press('KeyD');
  keys.picked('sunarcher');
  press('KeyD');
  assert.deepEqual(tools, [
    { kind: 'build', type: 'sunfactory' },
    { kind: 'build', type: 'sunarcher' },
  ]);

  // One who looks on gives no orders, but may look around.
  ui.watching = true;
  assert.equal(press('KeyQ'), false);
  assert.equal(press('F2'), true);
  assert.equal(ui.seeThrough, true);
  assert.equal(press('F3'), true);
  assert.equal(chatted, 1);
  assert.equal(press('KeyM'), true);
  assert.equal(silenced, 1);
});

test('a finger lays, turns and puts away what is in hand by buttons of its own', () => {
  const world = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  const ui = createUiState(ME);
  const shown = () => hudModel(world.view(), ME, ui, { atlases: [], frames: {} });

  ui.tool = { kind: 'build', type: 'suncannon' };
  assert.equal(shown().inFingers, null, 'a mouse has its keys');
  ui.touch = true;
  assert.deepEqual(shown().inFingers, { turns: true });
  ui.tool = { kind: 'build', type: 'sunwalker' };
  assert.deepEqual(shown().inFingers, { turns: false });
  ui.tool = { kind: 'piece', hand: 0 };
  assert.deepEqual(shown().inFingers, { turns: true });
  ui.tool = { kind: 'select' };
  assert.equal(shown().inFingers, null);
});

test('a touch means what is in hand on its cells and a finger beside them', () => {
  const cells: [number, number][] = [
    [10, 10],
    [11, 10],
  ];
  const slack = { x: 1, y: 2 };
  assert.ok(fingerOn(cells, { x: 12, y: 12 }, slack));
  assert.ok(!fingerOn(cells, { x: 13, y: 10 }, slack));
  assert.ok(!fingerOn(cells, { x: 10, y: 13 }, slack));
  assert.ok(!fingerOn([], { x: 10, y: 10 }, slack), 'an empty hand is nowhere');
});
