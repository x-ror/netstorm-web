import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSkirmish,
  PIECE_INTERVAL,
  PIECE_HARDEN,
  Terrain,
  BRIDGE_SCAN,
  PIECES,
  PIECE_WEIGHTS,
  BRIDGE_SETS,
  BRIDGE_SET_WEIGHTS,
  World,
  HAND_SIZE,
} from '../src/index.js';
import { defs } from './data.js';
import { players, mk, bridge } from './skirmish.js';
import { aimed } from './shooting.js';

/** Make bridge cells hard, as Bridge Harden or a mission map does: no player lays hard bridge. */
const harden = (w: World, cells: [number, number][]) => {
  for (const [x, y] of cells) {
    w.terrain[w.at(x, y)] = Terrain.HardBridge;
    w.wear[w.at(x, y)] = 0;
  }
};

test('temple hands out bridge pieces; pieces must touch own ground', () => {
  const w = mk();

  for (let i = 0; i < PIECE_INTERVAL; i++) {
    w.step();
  }

  const p = w.players.get(1)!;
  assert.equal(p.hand.length, 1);
  // The preview check agrees with the command and changes nothing.
  assert.equal(w.canDropPiece({ player: 1, hand: 0, x: 60, y: 60, rot: 0 }), 'not connected');
  assert.equal(w.canDropPiece({ player: 1, hand: 0, x: 50, y: 40, rot: 0 }), 'blocked');
  assert.equal(w.canDropPiece({ player: 1, hand: 1, x: 51, y: 40, rot: 0 }), 'no piece');
  // The first piece is a single block. It joins on two opposite sides only, so side-on to the
  // island it does not attach, and turned a quarter it does.
  assert.equal(w.canDropPiece({ player: 1, hand: 0, x: 51, y: 40, rot: 0 }), 'not connected');
  assert.equal(w.canDropPiece({ player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  assert.equal(p.hand.length, 1);
  assert.equal(
    w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 60, y: 60, rot: 1 }),
    'not connected',
  );
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null); // right edge of island is x=50
  assert.deepEqual(p.hand, [null]);
  const cells = w.events.at(-1)!.data as [number, number][];
  // the piece spent no time in the window, so it is laid as cracked bridge
  assert.ok(cells.every(([x, y]) => w.terrain[y * 256 + x] === 3 && w.owner[y * 256 + x] === 1));
});

test('units go off a bridge onto their own island, never on the bridge itself', () => {
  const w = mk();
  bridge(w, 51, 60);
  const cannon = { t: 'build', player: 1, type: 'suncannon' } as const;
  assert.equal(w.apply({ ...cannon, x: 55, y: 39 }), 'blocked'); // footprint covers bridge cells
  assert.equal(w.apply({ ...cannon, x: 55, y: 42 }), 'not connected'); // a gap from the bridge
  assert.equal(w.apply({ ...cannon, x: 49, y: 47 }), 'blocked'); // half island, half sky
  assert.equal(w.apply({ ...cannon, x: 49, y: 41 }), 'blocked'); // island edge plus sky
  assert.equal(w.apply({ ...cannon, x: 51, y: 41 }), null); // sky cells touching the bridge
  // The unit stands on an island of its own, and bridge can continue from it.
  assert.equal(w.terrain[42 * 256 + 53], 1);
  assert.equal(w.owner[42 * 256 + 53], 1);
  w.players.get(1)!.hand.push({ piece: 1, age: PIECE_HARDEN });
  // Lying flat under the islet the domino has no end towards it; standing up it attaches.
  assert.equal(
    w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 52, y: 44, rot: 1 }),
    'not connected',
  );
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 52, y: 44, rot: 0 }), null);
});

test('the Temple fills the window with the original pieces, small ones guaranteed', () => {
  // 46 pieces of one to seven cells; the single block has no weight of its own.
  assert.equal(PIECES.length, 46);
  assert.deepEqual(PIECES[0], [[0, 0]]);
  assert.deepEqual(PIECES[1], [
    [0, 0],
    [0, 1],
  ]);
  assert.equal(Math.max(...PIECES.map((cells) => cells.length)), 7);
  assert.equal(PIECE_WEIGHTS[0], 0);
  assert.equal(PIECE_WEIGHTS[5], 1950); // the T of four cells is the commonest piece
  const w = mk();
  const p = w.players.get(1)!;

  for (let i = 0; i < PIECE_INTERVAL * HAND_SIZE; i++) {
    w.step();
  }

  // One piece a second until every slot is taken. The very first draw is a single block, and the
  // window is never left without one for long.
  assert.equal(p.hand.length, HAND_SIZE);
  assert.equal(p.hand[0]!.piece, 0);
  assert.equal(p.piecesDrawn, HAND_SIZE);
  // Draws 6 and 7 go into the last free slot: a single block, then a domino.
  p.hand = p.hand.filter((entry) => entry && entry.piece > 1).slice(0, HAND_SIZE - 1);

  while (p.hand.length < HAND_SIZE - 1) {
    p.hand.push({ piece: 5, age: 0 });
  }

  for (let i = 0; i < PIECE_INTERVAL; i++) {
    w.step();
  }

  assert.equal(p.hand.at(-1)!.piece, 0);
  p.hand.pop();
  p.hand.push({ piece: 0, age: 0 });
  p.hand.shift();

  for (let i = 0; i < PIECE_INTERVAL; i++) {
    w.step();
  }

  assert.equal(p.hand.at(-1)!.piece, 1);
});

test('a piece keeps its slot when another is laid, and the next takes the first free one', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const [a, b, c] = [3, 1, 7].map((piece) => ({ piece, age: PIECE_HARDEN }));
  p.hand = [a!, b!, c!];
  p.pieceTimer = PIECE_INTERVAL;
  const lay = { t: 'dropPiece', player: 1, hand: 1, x: 51, y: 40, rot: 1 } as const;
  // The same order given twice before it is carried out lays nothing else.
  w.step([lay, { ...lay, x: 53 }]);
  assert.deepEqual(
    w.events.filter(({ what }) => what === 'rejected').map(({ data }) => data),
    [{ cmd: 'dropPiece', err: 'no piece' }],
  );
  assert.deepEqual([p.hand[0], p.hand[1], p.hand[2]], [a, null, c]);
  // A free slot is part of the saved state.
  const copy = World.fromSnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.equal(copy.hash(), w.hash());
  assert.equal(copy.players.get(1)!.hand[1], null);

  for (let i = 1; i < PIECE_INTERVAL; i++) {
    w.step();
  }

  assert.equal(p.hand.length, 3);
  assert.equal(p.hand[1]!.age, 0);
  assert.deepEqual([p.hand[0], p.hand[2]], [a, c]);
});

test('the Bridges option picks the set of pieces the Temple draws from', () => {
  assert.deepEqual(BRIDGE_SETS, ['standard', 'traditional', 'simplified', 'crazy']);
  const drawn = (bridges: (typeof BRIDGE_SETS)[number]) => {
    const w = createSkirmish(defs, 3, players, [[80, 40]], { bridges });
    const p = w.players.get(1)!;
    const seen = new Set<number>();

    for (let i = 0; i < 3000; i++) {
      w.step();
      p.hand.forEach((entry) => seen.add(entry!.piece));
      p.hand = [];
    }

    return seen;
  };
  // Simplified has nine pieces with a weight; the single block comes on its schedule besides.
  const simplified = drawn('simplified');
  assert.ok([...simplified].every((piece) => piece === 0 || BRIDGE_SET_WEIGHTS[2]![piece]! > 0));
  assert.ok(simplified.size <= 10);
  // Crazy gives every piece the same weight, so far more of the 46 turn up.
  assert.ok(drawn('crazy').size > 40);
  // The choice is part of the saved state.
  const w = createSkirmish(defs, 3, players, [[80, 40]], { bridges: 'traditional' });
  assert.equal(w.bridgeSet, 1);
  assert.equal(World.fromSnapshot(JSON.parse(JSON.stringify(w.snapshot()))).bridgeSet, 1);
});

test('the Bridge Slots option sets how many pieces the window holds', () => {
  for (const slots of [2, 4, 6]) {
    const w = createSkirmish(defs, 5, players, [[80, 40]], { slots });
    const p = w.players.get(1)!;

    for (let i = 0; i < PIECE_INTERVAL * 10; i++) {
      w.step();
    }

    assert.equal(p.hand.length, slots);
    // The single block still comes on its schedule into the last free slot.
    assert.ok(p.hand.some((entry) => entry?.piece === 0));
    assert.equal(World.fromSnapshot(JSON.parse(JSON.stringify(w.snapshot()))).bridgeSlots, slots);
  }

  // Anything else falls back to six.
  assert.equal(createSkirmish(defs, 5, players, [[80, 40]], { slots: 3 }).bridgeSlots, 6);
});

test('bridge needs an unbroken attachment to the Temple; attaching to a geyser claims its island', () => {
  const w = mk();
  const p = w.players.get(1)!;
  bridge(w, 51, 76);
  p.hand.push({ piece: 1, age: PIECE_HARDEN }, { piece: 1, age: PIECE_HARDEN }); // dominoes, laid flat with rot 1
  w.terrain[40 * 256 + 55] = 0; // cut the bridge
  w.owner[40 * 256 + 55] = 0;
  assert.equal(
    w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 77, y: 40, rot: 1 }),
    'not connected',
  );
  bridge(w, 55, 55);
  assert.equal(w.owner[39 * 256 + 80], 0);
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 77, y: 40, rot: 1 }), null);
  // The geyser islet (79..81 × 39..41) now belongs to the player and carries the connection on.
  assert.equal(w.owner[39 * 256 + 80], 1);
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 1, x: 82, y: 40, rot: 1 }), null);
});

test('geysers set side by side are each attached by a bridge of their own', () => {
  const w = mk();
  const p = w.players.get(1)!;
  // A second geyser whose islet (82..84 × 39..41) touches that of the first (79..81 × 39..41).
  w.addGeyser(83, 40);
  bridge(w, 51, 76);
  p.hand.push({ piece: 1, age: PIECE_HARDEN });
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 77, y: 40, rot: 1 }), null);
  assert.equal(w.owner[39 * 256 + 80], 1);
  assert.equal(w.owner[39 * 256 + 83], 0);
  // Nor does one walk from the islet that is attached to the one that only touches it.
  const at = (x: number) => (cell: [number, number]) => cell[0] === x && cell[1] === 40;
  assert.ok(w.findPath(1, 60, 40, at(81)));
  assert.equal(w.findPath(1, 60, 40, at(82)), null);
});

test('a geyser whose islet touches an island is reached by a bridge, not from the shore', () => {
  const w = mk();
  // The home island ends at x = 50; the islet of the geyser (51..53 × 39..41) lies flush at it.
  const geyser = w.addGeyser(52, 40);
  const golem = w.spawnTransport('sunwalker', 1, 50, 40);
  const collect = { t: 'collect', player: 1, transport: golem.id, geyser: geyser.id } as const;
  assert.equal(w.apply(collect), 'no path');
  assert.equal(w.owner[w.at(51, 40)], 0);

  // A bridge from the shore round to the islet's south side is the way on to it.
  for (const [x, y, links] of [
    [51, 43, 0b1010],
    [52, 43, 0b1001],
    [52, 42, 0b0101],
  ] as const) {
    w.terrain[w.at(x, y)] = Terrain.Bridge;
    w.links[w.at(x, y)] = links;
    w.owner[w.at(x, y)] = 1;
  }

  assert.equal(w.apply(collect), null);
});

test('pieces join end to end, never side to side', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const flat = { t: 'dropPiece', player: 1, hand: 0, rot: 1 } as const;
  // A domino along the edge of the island (x = 50): its ends point east and west.
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ ...flat, x: 51, y: 40 }), null);
  // A second one beside it, a row below, touches it only with its long side.
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ ...flat, x: 53, y: 41 }), 'not connected');
  assert.equal(w.apply({ ...flat, x: 52, y: 41 }), 'not connected');
  // Standing up against the side of the first it has an end towards it, but the first has none.
  assert.equal(w.apply({ ...flat, x: 52, y: 41, rot: 0 }), 'not connected');
  // End to end it attaches, and the attachment carries on from there.
  assert.equal(w.apply({ ...flat, x: 53, y: 40 }), null);
  // A corner piece (east and south) turns the bridge: its west end meets the east end.
  p.hand = [{ piece: 4, age: 0 }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 55, y: 40, rot: 0 }), null);
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 56, y: 42, rot: 0 }), null);
});

test('a loose end of bridge wears away; bridge joined at both ends and hard bridge stay', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const at = (x: number, y: number) => w.terrain[y * 256 + x];
  const lay = (age: number, y: number) => {
    p.hand = [{ piece: 1, age }];
    assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y, rot: 1 }), null);
  };
  const until = (tick: number) => {
    while (w.tick < tick) {
      w.step();
    }
  };
  // Four dominoes off the east shore (x = 50), rows apart: cracked, normal, hard, and a normal one
  // with a cannon at its end.
  lay(0, 33);
  lay(PIECE_HARDEN, 36);
  lay(PIECE_HARDEN, 39);
  harden(w, [
    [51, 39],
    [52, 39],
  ]);
  lay(PIECE_HARDEN, 45);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 53, y: 44 }), null);
  assert.deepEqual([at(52, 33), at(52, 36), at(52, 39), at(52, 45)], [3, 2, 4, 2]);
  // The look comes every ten seconds. Cracked bridge starts with four steps left.
  until(4 * BRIDGE_SCAN);
  assert.equal(at(52, 33), 0); // the cracked end is gone
  assert.equal(at(51, 33), 3); // and the cell behind it is the loose end now
  assert.equal(at(52, 36), 3); // the normal end has begun to look cracked
  until(8 * BRIDGE_SCAN);
  assert.equal(at(51, 33), 0);
  assert.equal(at(52, 36), 0); // eighty seconds for normal bridge
  assert.equal(at(51, 36), 2);
  until(20 * BRIDGE_SCAN);
  assert.deepEqual([at(51, 36), at(52, 36)], [0, 0]);
  // Hard bridge never starts to wear, and neither does bridge with a unit at its end.
  assert.deepEqual([at(51, 39), at(52, 39)], [4, 4]);
  assert.deepEqual([at(51, 45), at(52, 45)], [2, 2]);
});

test('the islet of a destroyed unit falls and leaves the bridge a jagged end', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const at = (x: number, y: number) => w.terrain[y * 256 + x];
  // A normal domino off the east shore (x = 50) with a cannon at its end, and a hard single block
  // laid off the far side of the cannon's islet.
  p.hand = [{ piece: 1, age: PIECE_HARDEN }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 53, y: 39 }), null);
  p.hand = [{ piece: 0, age: PIECE_HARDEN }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 56, y: 40, rot: 1 }), null);
  harden(w, [[56, 40]]);
  const cannon = w.buildingsOf(1).find((b) => b.type === 'suncannon')!;
  assert.equal(cannon.islet, true);
  assert.deepEqual([at(52, 40), at(53, 40), at(56, 40)], [2, 1, 4]);
  cannon.hp = 0;
  w.step();
  // The islet is gone. The cell that led to it is cracked and ends there: it joins on its west
  // side only now.
  assert.deepEqual([at(53, 39), at(54, 40), at(55, 41)], [0, 0, 0]);
  assert.equal(at(52, 40), 3);
  assert.equal(w.links[40 * 256 + 52], 8);
  assert.equal(at(51, 40), 2);
  // The block hung on the islet alone, and being hard did not save it.
  assert.equal(at(56, 40), 0);
  // Nothing can be laid where the islet stood without an end to attach to.
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(
    w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 53, y: 39, rot: 1 }),
    'not connected',
  );
  // The jagged end is a loose end with four steps left.

  while (w.tick < 4 * BRIDGE_SCAN) {
    w.step();
  }

  assert.equal(at(52, 40), 0);
});

test('the Priest and the Crystal Crab step off bridge that is about to fall; a Golem does not', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const priest = w.priestOf(1)!;

  // Three normal dominoes off the east shore (x = 50), each with a loose end at x = 52.
  for (const y of [34, 38, 42]) {
    p.hand = [{ piece: 1, age: PIECE_HARDEN }];
    assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y, rot: 1 }), null);
  }

  w.occupant[w.at(priest.x, priest.y)] = 0;
  priest.x = 52;
  priest.y = 34;
  w.occupant[w.at(52, 34)] = priest.id;
  const crab = w.spawnTransport('rainwalker', 1, 52, 38);
  const golem = w.spawnTransport('sunwalker', 1, 52, 42);

  // The end has seven steps at the first look and five at the third: time to go.
  while (w.tick < 3 * BRIDGE_SCAN - 1) {
    w.step();
  }

  assert.deepEqual([priest.x, crab.x, golem.x], [52, 52, 52]);

  while (w.tick < 4 * BRIDGE_SCAN) {
    w.step();
  }

  // One cell back is enough: that cell does not wear yet.
  assert.deepEqual([priest.x, priest.y], [51, 34]);
  assert.deepEqual([crab.x, crab.y], [51, 38]);
  assert.deepEqual([golem.x, golem.y], [52, 42]);

  while (w.tick < 8 * BRIDGE_SCAN + 1) {
    w.step();
  }

  // The ends fell; the Golem went down with his.
  assert.equal(w.terrain[34 * 256 + 52], 0);
  assert.ok(!w.entities.has(golem.id));
  assert.ok(w.entities.has(crab.id));

  // Then the cells they stand on are the loose ends, and they move on to the island.
  while (w.tick < 12 * BRIDGE_SCAN) {
    w.step();
  }

  assert.deepEqual([priest.x, priest.y], [50, 34]);
  assert.deepEqual([crab.x, crab.y], [50, 38]);
});

test('a short stretch of bridge left hanging in the sky falls at the next look', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const at = (x: number, y: number) => w.terrain[y * 256 + x];

  for (const x of [51, 53, 55]) {
    p.hand = [{ piece: 1, age: PIECE_HARDEN }];
    assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x, y: 40, rot: 1 }), null);
  }

  harden(
    w,
    [51, 52, 53, 54, 55, 56].map((x) => [x, 40] as [number, number]),
  );

  // Cut the first two cells out: four cells hang, joined to nothing. They are hard, which does
  // not save them.
  for (const x of [51, 52]) {
    w.terrain[40 * 256 + x] = 0;
    w.owner[40 * 256 + x] = 0;
    w.links[40 * 256 + x] = 0;
  }

  while (w.tick < BRIDGE_SCAN) {
    w.step();
  }

  assert.deepEqual([at(53, 40), at(54, 40), at(55, 40), at(56, 40)], [0, 0, 0, 0]);
});

test('transports walk across joins only: bridges lying side by side are not a way across', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const flat = { t: 'dropPiece', player: 1, hand: 0, rot: 1 } as const;
  // Two dominoes off the east shore (x = 50), one right under the other. Each is joined to the
  // island by its west end; their long sides only touch.
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ ...flat, x: 51, y: 40 }), null);
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ ...flat, x: 51, y: 41 }), null);
  assert.equal(w.joined(51, 40, 3), true); // west, onto the island
  assert.equal(w.joined(51, 40, 1), true); // east, along the piece
  assert.equal(w.joined(52, 40, 2), false); // south, onto the other bridge
  // From the far cell of one to the far cell of the other is one step as the crow flies, and five
  // by the only way there is: back to the island and out again.
  const path = w.findPath(1, 52, 40, (cell) => cell[0] === 52 && cell[1] === 41);
  assert.deepEqual(path, [
    [51, 40],
    [50, 40],
    [50, 41],
    [51, 41],
    [52, 41],
  ]);
});

test('walkers pass along the edge of a building that stands flush at a bridge landing', () => {
  const w = mk();
  const p = w.players.get(1)!;
  // A domino off the east shore (x = 50), joined to the island at (50, 40), and a Sun Cannon whose
  // 3×3 footprint takes that landing cell on its east edge.
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  aimed(w.spawnBuilding('suncannon', 1, 48, 39));
  assert.equal(w.walkable(1, 50, 40), true); // the edge
  assert.equal(w.walkable(1, 49, 40), false); // the middle

  for (const priest of [false, true]) {
    const path = w.findPath(1, 52, 40, (cell) => cell[0] === 45 && cell[1] === 40, priest);
    assert.ok(path, 'a way onto the island');
    assert.ok(!path.some(([x, y]) => x === 49 && y === 40), 'not through the middle');
  }
});

test('a unit goes at an open end of a bridge, not beside it', () => {
  const w = mk();
  const p = w.players.get(1)!;
  // A domino lying east of the island (x = 50): cells 51 and 52 of row 40, open end to the east.
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  const cannon = { t: 'build', player: 1, type: 'suncannon' } as const;
  // Under the bridge the cannon touches only its long side.
  assert.equal(w.canBuild({ ...cannon, x: 51, y: 41 }), 'not connected');
  assert.equal(w.canBuild({ ...cannon, x: 51, y: 37 }), 'not connected');
  // Past its east end it stands at the open end.
  assert.equal(w.apply({ ...cannon, x: 53, y: 39 }), null);
});

test('a piece hardens in the window; explosions and salvage crack solid bridge and collapse cracked', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const at = (x: number, y: number) => w.terrain[y * 256 + x];

  for (let i = 0; i < PIECE_INTERVAL; i++) {
    w.step();
  }

  assert.equal(p.hand[0]!.age, 0);

  for (let i = 0; i < PIECE_HARDEN; i++) {
    w.step();
  }

  assert.equal(p.hand[0]!.age, PIECE_HARDEN);
  p.hand = [
    { piece: 1, age: PIECE_HARDEN },
    { piece: 1, age: 0 },
  ];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 1, x: 53, y: 40, rot: 1 }), null);
  assert.deepEqual([at(51, 40), at(52, 40), at(53, 40), at(54, 40)], [2, 2, 3, 3]);
  // A cannon off the bridge, touching one solid cell (52) and two cracked cells (53, 54).
  // Put there directly: beside a bridge is not a place a player could build on.
  const cannon = aimed(w.spawnBuilding('suncannon', 1, 52, 41));
  const rider = w.spawnTransport('sunwalker', 1, 53, 40);
  const stander = w.spawnTransport('sunwalker', 1, 52, 40);
  const revision = w.terrainRevision;
  w.drainEvents();
  assert.equal(w.apply({ t: 'salvage', player: 1, target: cannon.id }), null);
  // Solid cracks, the cell at the cannon's corner too; cracked falls, and so does whatever stood
  // on it.
  assert.deepEqual([at(51, 40), at(52, 40), at(53, 40), at(54, 40)], [3, 3, 0, 0]);
  // Each cell that cracked or fell is told, for its sound, with its owner and where it was.
  const shaken = w
    .drainEvents()
    .filter((e) => e.what === 'bridge cracked' || e.what === 'bridge fell')
    .map((e) => `${e.what} ${e.who} ${e.data.x},${e.data.y}`)
    .sort();
  assert.deepEqual(shaken, [
    'bridge cracked 1 51,40',
    'bridge cracked 1 52,40',
    'bridge fell 1 53,40',
    'bridge fell 1 54,40',
  ]);
  assert.equal(w.owner[40 * 256 + 53], 0);
  assert.ok(w.terrainRevision > revision);
  w.step();
  assert.ok(!w.entities.has(rider.id));
  assert.ok(w.entities.has(stander.id));
  // Nothing can be laid beyond the gap: it would not be attached to the Temple.
  p.hand = [{ piece: 1, age: PIECE_HARDEN }];
  assert.equal(
    w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 55, y: 40, rot: 1 }),
    'not connected',
  );
});

test('a piece turns normal in the window, never hard; hard bridge survives an explosion', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const at = (x: number, y: number) => w.terrain[y * 256 + x];

  for (let i = 0; i < PIECE_INTERVAL + 2 * PIECE_HARDEN; i++) {
    w.step();
  }

  // Cracked, then normal after PIECE_HARDEN: the age stops there, and it is laid as normal bridge.
  assert.equal(p.hand[0]!.age, PIECE_HARDEN);
  p.hand = [
    { piece: 1, age: PIECE_HARDEN },
    { piece: 1, age: PIECE_HARDEN },
  ];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  assert.deepEqual([at(51, 40), at(52, 40)], [2, 2]);
  harden(w, [
    [51, 40],
    [52, 40],
  ]);
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 1, x: 53, y: 40, rot: 1 }), null);
  assert.deepEqual([at(51, 40), at(52, 40), at(53, 40), at(54, 40)], [4, 4, 2, 2]);
  // A cannon touching one hard cell (52) and two normal cells (53, 54).
  // Put there directly: beside a bridge is not a place a player could build on.
  const cannon = aimed(w.spawnBuilding('suncannon', 1, 52, 41));
  assert.equal(w.apply({ t: 'salvage', player: 1, target: cannon.id }), null);
  assert.deepEqual([at(51, 40), at(52, 40), at(53, 40), at(54, 40)], [4, 4, 3, 3]);
  // Hard bridge is still bridge: it carries the connection to the Temple.
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 55, y: 40, rot: 1 }), null);
});

test('a priest left without ground hangs in place until bridge is laid under him', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const priest = w.priestOf(1)!;
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  w.occupant[w.at(priest.x, priest.y)] = 0;
  priest.x = 51;
  priest.y = 40;
  w.occupant[w.at(51, 40)] = priest.id;
  // The islet of a destroyed unit next to the cracked bridge takes the bridge with it.
  const tower = w.spawnBuilding('sunblocker', 2, 51, 41);
  tower.hp = 0;
  w.step();
  assert.equal(w.terrain[40 * 256 + 51], 0);
  assert.equal(priest.hp, priest.hpMax);
  assert.equal(w.apply({ t: 'movePriest', player: 1, x: 45, y: 40 }), 'priest unavailable');
  w.step();
  assert.deepEqual([priest.x, priest.y], [51, 40]);
  p.hand = [{ piece: 1, age: PIECE_HARDEN }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  assert.equal(w.apply({ t: 'movePriest', player: 1, x: 45, y: 40 }), null);
});

test('a transport falling with the bridge leaves its captive hanging where it stood', () => {
  const w = mk();
  const p = w.players.get(1)!;
  p.hand = [{ piece: 1, age: 0 }];
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 51, y: 40, rot: 1 }), null);
  const golem = w.spawnTransport('sunwalker', 1, 51, 40);
  const captive = w.addPriest(2, 75, 5);
  captive.hp = 10;
  captive.state = 'carried';
  captive.carriedBy = golem.id;
  golem.carrying = captive.id;
  const tower = w.spawnBuilding('sunblocker', 2, 51, 41);
  tower.hp = 0;
  w.step();
  w.step();
  assert.equal(w.terrain[40 * 256 + 51], 0);
  assert.ok(!w.entities.has(golem.id));
  // Not released: still paralysed, not healed, over the empty cell.
  assert.deepEqual(
    [captive.state, captive.hp < captive.hpMax / 2, captive.x, captive.y],
    ['down', true, 51, 40],
  );
  assert.equal(captive.carriedBy, null);
});
