import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  loadDefs,
  createSkirmish,
  createMission,
  growIslands,
  islandChunks,
  type MissionMap,
  TPS,
  PIECE_INTERVAL,
  GEYSER_STOCK,
  PIECE_HARDEN,
  Terrain,
  BRIDGE_SCAN,
  PIECES,
  PIECE_WEIGHTS,
  BRIDGE_SETS,
  BRIDGE_SET_WEIGHTS,
  World,
  HAND_SIZE,
  CRYSTAL_VALUE,
  type Transport,
  UNIT_REFRESH,
  MAX_UPGRADES,
  UPGRADE_SECONDS,
  MAX_ALTAR_UPGRADES,
  RUNES,
  RUNE_PLACES,
  RUNE_SIGN,
  RUNE_STAIRS,
  signStarts,
  GIFT_RANK,
  GIFT_STORM,
  GIFT_UPGRADE,
  giftsOf,
  knowsAll,
  MULTIPLAYER_TECH,
  energyGivers,
  energyIcons,
  energyNeed,
  siteFaults,
  type Building,
  type Priest,
  upgradeCost,
  WORKSHOP_SLOTS,
} from '../src/index.js';
import { HEADINGS } from '../src/state.js';
import { damage } from '../src/rules/damage.js';
import { SUN_CANNON_RAISED } from '../src/rules/guns.js';
import { growFarms } from '../src/farms.js';
import { homeIsland, islandAt } from '../src/rules/islands.js';
import { equipWorkshops } from './workshops.js';

const defs = loadDefs(
  JSON.parse(readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8')),
);

/** A Sun Cannon with its barrel already raised to its facing, as the tests before its turning
 * expect: it fires at once. */
function aimed<T extends { type: string; facing: number; barrel: number }>(b: T): T {
  b.barrel = SUN_CANNON_RAISED[b.facing]!;
  return b;
}

const players = [
  { id: 1, name: 'Blue', theme: 'wind' as const, x: 40, y: 40 },
  { id: 2, name: 'Red', theme: 'rain' as const, x: 120, y: 40 },
];
const mk = (seed = 1) => equipWorkshops(createSkirmish(defs, seed, players, [[80, 40]]));
/** Make bridge cells hard, as Bridge Harden or a mission map does: no player lays hard bridge. */
const harden = (w: World, cells: [number, number][]) => {
  for (const [x, y] of cells) {
    w.terrain[w.at(x, y)] = Terrain.HardBridge;
    w.wear[w.at(x, y)] = 0;
  }
};

test('defs loaded with original numbers', () => {
  const c = defs.get('suncannon')!;
  assert.equal(c.cost, 400);
  assert.equal(c.hp, 600);
  assert.equal(c.range, 22);
  assert.equal(c.dps, 16);
  assert.equal(defs.get('thundercannon')!.dps, 40);
});

test('deterministic: same seed and commands give the same hash', () => {
  const run = () => {
    const w = mk(7);

    for (let i = 0; i < 400; i++) {
      w.step(i === 100 ? [{ t: 'build', player: 1, type: 'suncannon', x: 32, y: 36 }] : []);
    }

    return w.hash();
  };
  assert.equal(run(), run());
  const w2 = mk(8);

  for (let i = 0; i < 400; i++) {
    w2.step();
  }

  assert.notEqual(run(), w2.hash());
});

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
  assert.equal(p.hand.length, 0);
  const cells = w.events.at(-1)!.data as [number, number][];
  // the piece spent no time in the window, so it is laid as cracked bridge
  assert.ok(cells.every(([x, y]) => w.terrain[y * 256 + x] === 3 && w.owner[y * 256 + x] === 1));
});

test('build: needs tech, storm power, energy and own ground', () => {
  const w = mk();
  const p = w.players.get(1)!;
  assert.equal(
    w.apply({ t: 'build', player: 1, type: 'thundercannon', x: 32, y: 36 }),
    'unknown tech',
  );
  assert.equal(
    w.apply({ t: 'build', player: 1, type: 'suncannon', x: 90, y: 90 }),
    'not connected',
  ); // open sky, not off a bridge
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 32, y: 36 }), null);
  assert.equal(p.storm, 2000 - 400);
  // Unit Rate: the same unit stays dimmed until its clock, running since the start, comes round.
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 36, y: 44 }), 'not ready');

  for (let i = 0; i < UNIT_REFRESH; i++) {
    w.step();
  }

  assert.deepEqual(p.refresh, []);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'suncannon', x: 32, y: 36 }), 'blocked'); // occupied
});

test('the clock of a unit type runs on whether it is laid or not', () => {
  const w = mk();
  const p = w.players.get(1)!;
  p.storm = 10_000;
  const cannon = { t: 'build', player: 1, type: 'suncannon' } as const;
  const waited = () => {
    let ticks = 0;

    for (; p.refresh.length > 0; ticks++) {
      w.step();
    }

    return ticks;
  };

  // Laid late in the clock's round, it is back almost at once; laid at its start, a whole Unit
  // Rate later.
  while (w.tick < UNIT_REFRESH - 5) {
    w.step();
  }

  assert.equal(w.apply({ ...cannon, x: 32, y: 36 }), null);
  assert.equal(waited(), 5);
  assert.equal(w.apply({ ...cannon, x: 45, y: 43 }), null);
  assert.equal(waited(), UNIT_REFRESH);

  // The clock of a type starts when a Workshop takes it into production, and a second Workshop
  // making the same does not start it again.
  const [shop] = w.buildingsOf(1).filter((b) => w.def(b.type).cls === 'Production');
  const made = shop!.slots.find((id) => w.def(id).cls === 'Shooter')!;
  shop!.slots = [];

  for (let i = 0; i < 7; i++) {
    w.step();
  }

  const since = w.tick;
  assert.equal(w.apply({ t: 'produce', player: 1, workshop: shop!.id, type: made }), null);
  assert.deepEqual(
    p.clocks.filter((clock) => clock.type === made),
    [{ type: made, since }],
  );
  const again = World.fromSnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.deepEqual(again.players.get(1)!.clocks, p.clocks);
});

test('transport loops between geyser and temple, moving stock into storm power', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const t = [...w.entities.values()].find((e) => e.kind === 'transport' && e.owner === 1)!;
  const g = [...w.entities.values()].find((e) => e.kind === 'geyser')!;

  // bridge straight from the island edge (x=50) to the geyser islet (x=79)
  for (let x = 51; x < 79; x++) {
    w.terrain[40 * 256 + x] = 2;
    w.owner[40 * 256 + x] = 1;
  }

  assert.equal(w.apply({ t: 'collect', player: 1, transport: t.id, geyser: g.id }), null);

  for (let i = 0; i < 80 * TPS; i++) {
    w.step();
  }

  const gained = p.storm - 2000;
  assert.ok(gained >= 2 * CRYSTAL_VALUE, 'several round trips without a new command');
  assert.equal(gained % CRYSTAL_VALUE, 0);
  assert.ok(g.kind === 'geyser' && t.kind === 'transport');
  // Storm Power is conserved: what left the geyser is either banked or in the transport's hands.
  assert.equal(g.stock + gained + (t.carrying === null ? 0 : CRYSTAL_VALUE), GEYSER_STOCK);
});

test('cannon destroys an enemy transport in its line of fire; blocker shields it', () => {
  const w = mk();
  aimed(w.spawnBuilding('suncannon', 1, 48, 39, 1)); // facing east, muzzle at x=51
  const victim = w.spawnTransport('sunwalker', 2, 60, 40); // hp 50, in line (row 40 = centre of the 3×3 footprint)

  // 16 a second, a missile every five: the first hit is a weak one, the second kills.
  for (let i = 0; i < 6 * TPS; i++) {
    w.step();
  }

  assert.ok(!w.entities.has(victim.id));
  const victim2 = w.spawnTransport('sunwalker', 2, 60, 40);
  w.terrain[40 * 256 + 55] = 1;
  w.owner[40 * 256 + 55] = 2;
  w.terrain[40 * 256 + 56] = 1;
  w.owner[40 * 256 + 56] = 2;
  w.terrain[40 * 256 + 57] = 1;
  w.owner[40 * 256 + 57] = 2;
  w.spawnBuilding('sunblocker', 2, 55, 39);

  for (let i = 0; i < 10 * TPS; i++) {
    w.step();
  }

  const v2 = w.entities.get(victim2.id);
  assert.ok(v2 && 'hp' in v2 && v2.hp === 50);
});

test('priest: immobilized at half HP, carried by a transport, sacrificed with five runes → victory', () => {
  const w = mk();
  const red = w.priestOf(2)!;
  const blue = w.priestOf(1)!;
  const t = [...w.entities.values()].find((e) => e.kind === 'transport' && e.owner === 1)!;
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  assert.ok(t.kind === 'transport');

  // bridge between the two home islands so the transport can walk over and back
  for (let x = 51; x < 110; x++) {
    w.terrain[40 * 256 + x] = 2;
    w.owner[40 * 256 + x] = 1;
  }

  assert.equal(
    w.apply({ t: 'capturePriest', player: 1, transport: t.id, target: red.id }),
    'target not incapacitated',
  );
  red.hp = 40;
  w.step();
  assert.equal(red.state, 'down');
  assert.equal(
    w.apply({ t: 'capturePriest', player: 1, transport: t.id, target: blue.id }),
    'bad target',
  ); // never your own priest
  const take = { t: 'capturePriest', player: 1, transport: t.id, target: red.id } as const;
  assert.equal(w.apply(take), null);

  for (let i = 0; i < 100 * TPS && w.priestOf(2)?.state !== 'carried'; i++) {
    red.hp = 40; // keep him down: he regenerates while his temple stands
    w.step();
  }

  // The same order sends the carrier on to the Altar.
  assert.equal(w.apply(take), null);

  for (let i = 0; i < 100 * TPS && w.priestOf(2)?.state !== 'chained'; i++) {
    w.step();
  }

  assert.equal(w.priestOf(2)?.state, 'chained');
  assert.equal(red.chainedAt, altar.id);
  assert.equal(t.carrying, null);

  // nothing happens until the altar owner's priest comes to the altar
  for (let i = 0; i < 10 * TPS; i++) {
    w.step();
  }

  assert.equal(red.runes, 0);
  assert.equal(w.winner, null);
  assert.equal(w.apply({ t: 'movePriest', player: 1, x: altar.x - 1, y: altar.y }), null);
  w.drainEvents();

  const started = w.tick;

  for (let i = 0; i < 100 * TPS && w.winner === null; i++) {
    w.step();
  }

  assert.equal(w.winner, 1);
  // five runes, of about 15 s each with the walk between them, and the 8.8 s of the Sacrifice
  assert.ok(w.tick - started >= 78 * TPS && w.tick - started < 90 * TPS);
  assert.equal(w.drainEvents().filter((e) => e.what === 'rune').length, 5);
  assert.ok(!w.entities.has(altar.id), 'the altar is consumed by the sacrifice');
  assert.ok(!w.entities.has(red.id));
});

const bridge = (w: ReturnType<typeof mk>, from: number, to: number) => {
  for (let x = from; x <= to; x++) {
    w.terrain[40 * 256 + x] = 2;
    w.owner[40 * 256 + x] = 1;
  }
};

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
  p.hand = p.hand.filter((entry) => entry.piece > 1).slice(0, HAND_SIZE - 1);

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

test('the Bridges option picks the set of pieces the Temple draws from', () => {
  assert.deepEqual(BRIDGE_SETS, ['standard', 'traditional', 'simplified', 'crazy']);
  const drawn = (bridges: (typeof BRIDGE_SETS)[number]) => {
    const w = createSkirmish(defs, 3, players, [[80, 40]], { bridges });
    const p = w.players.get(1)!;
    const seen = new Set<number>();

    for (let i = 0; i < 3000; i++) {
      w.step();
      p.hand.forEach((entry) => seen.add(entry.piece));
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
    assert.ok(p.hand.some((entry) => entry.piece === 0));
    assert.equal(World.fromSnapshot(JSON.parse(JSON.stringify(w.snapshot()))).bridgeSlots, slots);
  }

  // Anything else falls back to six.
  assert.equal(createSkirmish(defs, 5, players, [[80, 40]], { slots: 3 }).bridgeSlots, 6);
});

test('Unit Rate, Kill Reward and Money per Geyser follow the battle options', () => {
  const w = equipWorkshops(
    createSkirmish(defs, 5, players, [[80, 40]], {
      unitRate: 15,
      killReward: 150,
      geyserStock: 5000,
    }),
  );
  assert.deepEqual([w.unitRate, w.killReward, w.geyserStock], [15, 150, 5000]);
  const geyser = [...w.entities.values()].find((e) => e.kind === 'geyser')!;
  assert.equal(geyser.kind === 'geyser' && geyser.stock, 5000);
  // Unit Rate: the cannon's type stays dimmed for fifteen seconds.
  const cannon = { t: 'build', player: 1, type: 'suncannon' } as const;
  assert.equal(w.apply({ ...cannon, x: 32, y: 36 }), null);
  assert.equal(w.players.get(1)!.refresh[0]!.ticks, 15 * TPS);
  // Kill Reward: one and a half times the cost of what was destroyed.
  w.addIsland(190, 190, 40, 12, 2);
  aimed(w.spawnBuilding('suncannon', 1, 192, 194, 1));
  const victim = w.spawnBuilding('sunarcher', 2, 205, 194);
  victim.hp = 1;
  const before = w.players.get(1)!.storm;
  w.step();

  while (w.shots.length > 0) {
    w.step();
  }

  assert.equal(w.players.get(1)!.storm - before, (defs.get('sunarcher')!.cost * 150) / 100);
  // The options are part of the saved state.
  const again = World.fromSnapshot(JSON.parse(JSON.stringify(w.snapshot())));
  assert.deepEqual([again.unitRate, again.killReward, again.geyserStock], [15, 150, 5000]);
  // Left alone, or given a value the option does not have, they are the campaign's.
  const plain = createSkirmish(defs, 5, players, [[80, 40]], { unitRate: 7, killReward: 33 });
  assert.deepEqual([plain.unitRate, plain.killReward, plain.geyserStock], [8, 25, 3000]);
});

test('energy comes from Temples and Generators near the site, letter by letter', () => {
  const w = mk();
  const p = w.players.get(1)!;
  p.tech.add('thundercannon');
  bridge(w, 51, 90);
  w.addIsland(91, 36, 8, 8, 1);
  w.spawnBuilding('thunderfactory', 1, 91, 36).slots.push('thundercannon'); // so only energy can be missing
  const far = { player: 1, x: 70, y: 41 } as const;
  // More than 30 cells from the centre of the Wind Temple: too far for anything.
  assert.equal(w.apply({ t: 'build', type: 'suncannon', ...far }), 'no energy');
  // A Sun Generator gives one Sun Energy: enough for a level 1 Sun unit (`s`), not for a level 2
  // one (Whirlibase, `ss`), nor for a Crossbow (`ws`), whose Wind it cannot stand for.
  w.spawnBuilding('sunbattery', 1, 64, 41);
  assert.equal(w.canBuild({ type: 'suncannon', ...far }), null);
  assert.equal(w.canBuild({ type: 'sunaviary', ...far }), 'no energy');
  assert.equal(w.apply({ t: 'build', type: 'windarcher', ...far }), 'no energy');
  // A Wind Generator gives the Wind; the Sun one fills the Crossbow's "any". Not a Thunder Cannon.
  w.spawnBuilding('windbattery', 1, 64, 36);
  assert.equal(w.canBuild({ type: 'sunaviary', ...far }), null);
  assert.equal(w.apply({ t: 'build', type: 'thundercannon', ...far }), 'no energy');
  assert.equal(w.apply({ t: 'build', type: 'windarcher', ...far }), null);
  // A Temple gives two of its Fury: a level 2 unit beside it needs nothing else, a level 3 one
  // (Devil Maker, `wws`) one more.
  const near = { player: 1, x: 32, y: 34 } as const;
  assert.equal(w.canBuild({ type: 'windblocker', ...near }), null);
  assert.equal(energyNeed(w.def('windaviary')), 'wws');
  assert.equal(energyNeed(w.def('outpost')), 's');
  assert.equal(energyNeed(w.def('altar')), '');
});

test('a unit takes each Energy from the nearest Temples and Generators, whatever their Fury', () => {
  const w = mk();
  const temple = w.templeOf(1)!;
  const givers = (type: string, x: number, y: number) =>
    energyGivers(w.view(), 1, w.def(type), x, y).map((b) => b.id);
  // Beside the Temple, which gives two: a Devil Maker (`wws`) lacks the third.
  assert.deepEqual(givers('windaviary', 32, 34), [temple.id, temple.id]);
  const near = w.spawnBuilding('sunbattery', 1, 40, 34);
  assert.deepEqual(givers('windaviary', 38, 34), [near.id, temple.id, temple.id]);
  // No more than the unit needs, and none for what the Priest builds or out of all reach.
  assert.deepEqual(givers('suncannon', 38, 34), [near.id]);
  assert.deepEqual(givers('altar', 38, 34), []);
  assert.deepEqual(givers('suncannon', 100, 100), []);
});

test('the picture under the cursor is told which Energy is lacking and which cells are at fault', () => {
  const w = mk();
  const icons = (type: string, x: number, y: number) =>
    energyIcons(w.view(), 1, w.def(type), x, y).map(({ fury, lit }) => `${fury} ${lit}`);
  // Beside the Wind Temple a Devil Maker (`wws`) lacks the third; far from it, all three.
  assert.deepEqual(icons('windaviary', 32, 34), ['wind true', 'wind true', 'sun false']);
  assert.deepEqual(icons('windaviary', 100, 100), ['wind false', 'wind false', 'sun false']);
  assert.deepEqual(icons('altar', 32, 34), []);

  const faults = (type: string, x: number, y: number) => siteFaults(w.view(), 1, w.def(type), x, y);
  const temple = w.templeOf(1)!;
  // A cell taken is at fault by itself; an island of the enemy's is not the player's to build on.
  assert.deepEqual(faults('sunwalker', temple.x, temple.y), {
    cells: [[temple.x, temple.y]],
    foreign: false,
  });
  const enemy = w.templeOf(2)!;
  const theirs = (x: number, y: number) =>
    w.owner[w.at(x, y)] === 2 && !w.occupant[w.at(x, y)] && !w.priestAt(x, y);
  const inland = ([x, y]: readonly [number, number]) =>
    HEADINGS.every(([dx, dy]) => theirs(x + dx, y + dy)) && theirs(x, y);
  const ground = [...Array(400).keys()]
    .map((i) => [enemy.x - 10 + (i % 20), enemy.y - 10 + Math.floor(i / 20)] as const)
    .find(inland)!;
  assert.deepEqual(faults('sunwalker', ...ground), { cells: [[...ground]], foreign: true });
  // In the open sky a Golem has nowhere to stand; what makes an islet of its own is only too far.
  assert.deepEqual(faults('sunwalker', 5, 5), { cells: [[5, 5]], foreign: true });
  assert.deepEqual(faults('windblocker', 5, 5), { cells: [], foreign: false });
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
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 82, y: 40, rot: 1 }), null);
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
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 53, y: 40, rot: 1 }), null);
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
  assert.equal(w.apply({ t: 'dropPiece', player: 1, hand: 0, x: 53, y: 40, rot: 1 }), null);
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

test('the Priest heals a sixth of his hit points every eight seconds and needs a Temple to rise', () => {
  const w = mk();
  const priest = w.priestOf(1)!;
  const beat = 8 * TPS;
  const toBeat = () => {
    do {
      w.step();
    } while (w.tick % beat !== 0);
  };
  priest.hp = 20;
  w.step();
  assert.equal(priest.state, 'down');
  toBeat();
  assert.equal(priest.hp, 36);
  assert.equal(priest.state, 'down');
  // Half of his hit points is enough to stand up.
  toBeat();
  assert.equal(priest.hp, 52);
  assert.equal(priest.state, 'normal');
  // He heals on his feet too, up to the full hundred.
  priest.hp = 90;
  toBeat();
  assert.equal(priest.hp, 100);
  // Damage cannot take him below one hit point: a cannon blowing up beside him deals 301.
  const cannon = aimed(w.spawnBuilding('suncannon', 2, priest.x + 1, priest.y - 1));
  cannon.hp = 0;
  w.step();
  assert.equal(priest.hp, 1);
  // Without a Temple he still heals, but not back to half.
  w.entities.delete(w.templeOf(1)!.id);
  toBeat();
  toBeat();
  toBeat();
  assert.equal(priest.hp, 49);
  toBeat();
  assert.equal(priest.hp, 49);
  assert.equal(priest.state, 'down');
});

test('Temple makes Golems and a Workshop of their Fury makes other transports', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const golem = { t: 'build', player: 1, type: 'sunwalker' } as const;
  const transports = () =>
    [...w.entities.values()].filter((e): e is Transport => e.kind === 'transport' && e.owner === 1);
  const before = transports().length;
  // A transport stands on a free cell of the player's own island, never on a bridge or in the sky.
  bridge(w, 51, 60);
  assert.equal(w.apply({ ...golem, x: 52, y: 40 }), 'blocked');
  assert.equal(w.apply({ ...golem, x: 52, y: 44 }), 'blocked');
  assert.equal(w.apply({ ...golem, x: 38, y: 38 }), 'blocked'); // under the Temple
  assert.equal(w.apply({ ...golem, x: 46, y: 46 }), null);
  const made = transports().at(-1)!;
  assert.equal(transports().length, before + 1);
  assert.deepEqual([made.kind, made.type, made.x, made.y], ['transport', 'sunwalker', 46, 46]);
  assert.equal(p.storm, 2000 - 400);
  assert.equal(w.occupant[46 * 256 + 46], 0); // transports do not block cells
  // The Sail Skater (level 2) comes from the Wind Workshop and needs a second energy source.
  w.spawnBuilding('windbattery', 1, 44, 43);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'windwalker', x: 47, y: 46 }), null);
  const workshop = w.buildingsOf(1).find((b) => b.type === 'windfactory')!;
  w.entities.delete(workshop.id);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'windwalker', x: 48, y: 46 }), 'no workshop');
  const temple = w.buildingsOf(1).find((b) => b.type === 'windvortex')!;
  w.entities.delete(temple.id);
  assert.equal(w.apply({ ...golem, x: 48, y: 46 }), 'no temple');
});

test('a side whose Priest was sacrificed plays on without him', () => {
  const w = createSkirmish(defs, 1, players, [[80, 40]]);
  const p = w.players.get(1)!;
  p.alive = false;
  p.income = 8;
  p.storm = 1000;
  w.entities.delete(w.priestOf(1)!.id);

  for (let i = 0; i < TPS; i++) {
    w.step();
  }

  assert.equal(p.storm, 1008);
  assert.ok(p.hand.length > 0);
  assert.equal(w.apply({ t: 'build', player: 1, type: 'sunwalker', x: 47, y: 46 }), null);
  // What only a Priest builds is out of its reach.
  p.storm = 5000;
  assert.notEqual(w.canBuild({ player: 1, type: 'sunfactory', x: 34, y: 36 }), null);
});

test('a Workshop makes what is in its Production Slots, two and one more for each Upgrade', () => {
  const w = createSkirmish(defs, 1, players, [[80, 40]]);
  const p = w.players.get(1)!;
  p.storm = 9000;
  p.tech.add('windarcher');
  const cannon = { t: 'build', player: 1, type: 'suncannon', x: 32, y: 36 } as const;
  // Sun units come from a Sun Workshop, and nobody starts with one.
  assert.equal(w.canBuild(cannon), 'no workshop');
  const sun = w.spawnBuilding('sunfactory', 1, 43, 41);
  const produce = (workshop: number, type: string) =>
    w.apply({ t: 'produce', player: 1, workshop, type });
  assert.equal(w.canBuild(cannon), 'not in production');
  // A Wind unit goes into no Sun Workshop, nor what the player does not know.
  assert.equal(produce(sun.id, 'windwalker'), 'cannot build');
  assert.equal(produce(sun.id, 'raincannon'), 'cannot build');
  assert.equal(produce(sun.id, 'suncannon'), null);
  assert.equal(produce(sun.id, 'suncannon'), 'bad target');
  assert.equal(w.canBuild(cannon), null);
  // The second slot taken, a Level I Workshop has none left.
  assert.equal(produce(sun.id, 'sunarcher'), null);
  assert.equal(produce(sun.id, 'sunfence'), 'no free slot');

  // An Upgrade adds one, three times at most. It is done 15 s after it is paid for, one at a time,
  // and leaves the Workshop whole.
  for (let i = 0; i < MAX_UPGRADES; i++) {
    assert.equal(w.apply({ t: 'upgradeWorkshop', player: 1, workshop: sun.id }), null);
    assert.equal(w.apply({ t: 'upgradeWorkshop', player: 1, workshop: sun.id }), 'not ready');
    sun.hp = 1;

    for (let t = 1; t < UPGRADE_SECONDS * TPS; t++) {
      w.step();
    }

    assert.equal(sun.upgrades, i);
    w.step();
    assert.deepEqual([sun.upgrades, sun.hp], [i + 1, sun.hpMax]);
  }

  // An Upgrade costs what the Workshop does: 600 for the Sun's.
  assert.equal(p.storm, 9000 - MAX_UPGRADES * upgradeCost(defs.get('sunfactory')!));
  assert.equal(upgradeCost(defs.get('sunfactory')!), 600);
  assert.equal(upgradeCost(defs.get('windfactory')!), 800);
  assert.equal(w.apply({ t: 'upgradeWorkshop', player: 1, workshop: sun.id }), 'fully upgraded');
  assert.equal(produce(sun.id, 'sunfence'), null);
  assert.deepEqual(sun.slots, ['suncannon', 'sunarcher', 'sunfence']);
  assert.ok(sun.slots.length < WORKSHOP_SLOTS + MAX_UPGRADES);
  // The enemy's Workshop is not the player's to fill.
  const enemy = w.buildingsOf(2).find((b) => b.type === 'rainfactory')!;
  assert.equal(
    w.apply({ t: 'produce', player: 1, workshop: enemy.id, type: 'raincannon' }),
    'bad target',
  );
  // A destroyed Workshop takes what it made with it.
  w.entities.delete(sun.id);
  assert.equal(w.canBuild(cannon), 'no workshop');
});

test('Generators take a slot: the Sun Workshop makes those of every Fury, each in one Workshop', () => {
  const w = createSkirmish(defs, 1, players, [[80, 40]]);
  w.players.get(1)!.storm = 9000;
  const wind = w.buildingsOf(1).find((b) => b.type === 'windfactory')!;
  const sun = w.spawnBuilding('sunfactory', 1, 43, 41);
  const battery = { t: 'build', player: 1, type: 'windbattery', x: 32, y: 36 } as const;
  const produce = (workshop: number, type: string) =>
    w.apply({ t: 'produce', player: 1, workshop, type });
  assert.equal(w.canBuild(battery), 'not in production');
  assert.equal(produce(wind.id, 'sunbattery'), 'cannot build');
  assert.equal(produce(sun.id, 'windbattery'), null);
  assert.equal(w.canBuild(battery), null);
  // What one of his Workshops makes, no other is offered.
  assert.equal(produce(wind.id, 'windbattery'), 'bad target');
  assert.equal(produce(sun.id, 'sunbattery'), null);
  assert.equal(produce(sun.id, 'suncannon'), 'no free slot');
});

test('an island holds one Temple: none is laid beside an ally’s', () => {
  const w = new World(defs, 1);
  w.addPlayer(1, 'Me', 'wind', 9000, [], { allies: [2] });
  w.addPlayer(2, 'Friend', 'rain', 0, []);
  w.addIsland(20, 20, 40, 30, 2);
  // His ground is open to the player once joined to a Workshop of the player's.
  w.spawnBuilding('windfactory', 1, 24, 40);
  w.addPriest(1, 30, 30);
  const lay = () => w.canBuild({ player: 1, type: 'windvortex', x: 32, y: 32 });
  assert.equal(lay(), null);
  const his = w.spawnBuilding('rainvortex', 2, 50, 40);
  assert.equal(lay(), 'temple here');
  w.entities.delete(his.id);
  // On the next island it does not matter.
  w.addIsland(80, 20, 20, 20, 2);
  w.spawnBuilding('rainvortex', 2, 90, 30);
  assert.equal(lay(), null);
});

test('the Priest raises Workshops of the Furies he knows, and one Temple and one Altar', () => {
  const w = createSkirmish(defs, 1, players, [[80, 40]]);
  const p = w.players.get(1)!;
  p.storm = 90_000;
  const raise = (type: string) => w.canBuild({ player: 1, type, x: 34, y: 42 });
  // A Generator alone is no Knowledge of its Fury.
  p.tech.add('rainbattery');
  assert.equal(raise('rainfactory'), 'no knowledge');
  p.tech.add('raincannon');
  assert.notEqual(raise('rainfactory'), 'no knowledge');
  assert.equal(raise('rainvortex'), 'one temple');
  assert.equal(raise('altar'), 'one altar');

  // Without them he may raise any Temple, and the island takes its Fury.
  const temple = w.templeOf(1)!;
  const { x, y } = temple;
  assert.equal(w.apply({ t: 'salvage', player: 1, target: temple.id }), null);
  const priest = w.priestOf(1)!;
  const build = { t: 'build', player: 1, type: 'rainvortex', x, y } as const;
  assert.equal(w.apply(build), null);
  assert.equal(raise('thundervortex'), 'one temple');

  for (let t = 0; t < 60 * TPS && w.templeOf(1)?.rising !== 0; t++) {
    w.step();
  }

  assert.equal(w.templeOf(1)?.rising, 0, `the Priest at ${priest.x},${priest.y} raised it`);
  assert.equal(p.theme, 'rain');
});

test('units without rules yet cannot be built', () => {
  const w = mk();
  w.players.get(1)!.storm = 100_000;
  // A flyer comes from its base, not from the Production Window.
  assert.equal(w.apply({ t: 'build', player: 1, type: 'sunflyer', x: 46, y: 46 }), 'cannot build');
  assert.equal(w.apply({ t: 'build', player: 1, type: 'geyser', x: 46, y: 44 }), 'cannot build');

  // Nor what no menu offers and only a command made by hand asks for: the ring of an Altar, a cell
  // of a Force Field, the Workshop of the guilds, a Residence.
  for (const type of ['dais', 'fenceshield', 'guildfactory', 'residence']) {
    assert.equal(w.apply({ t: 'build', player: 1, type, x: 46, y: 44 }), 'cannot build', type);
  }
});

test('the island builder grows the same islands from the same descriptions', () => {
  // The two islands of the Raw Power map: a square of four chunks and a shape of six.
  const specs = [
    { shape: 7, cx: 6, cy: 3, seed: 17 },
    { shape: 20, cx: 8, cy: 5, seed: 68 },
  ];
  const ground = growIslands(specs);
  const size = (island: number) => ground.reduce((n, of) => n + (of === island ? 1 : 0), 0);
  assert.deepEqual([size(0), size(1)], [759, 1118]);
  assert.deepEqual([...growIslands(specs)], [...ground]);
  // Ground stays inside the chunks of its island.
  const chunks = specs.map((spec) => new Set(islandChunks(spec).map(([cx, cy]) => cx * 16 + cy)));

  for (const [i, island] of ground.entries()) {
    if (island >= 0) {
      assert.ok(chunks[island]!.has(((i % 256) >> 4) * 16 + (i >> 12)));
    }
  }

  // The second chunk of an island holds a square of ten cells for the Temple.
  const [cx, cy] = islandChunks(specs[0]!)[1]!;

  for (let y = cy * 16 + 3; y < cy * 16 + 13; y++) {
    for (let x = cx * 16 + 3; x < cx * 16 + 13; x++) {
      assert.equal(ground[y * 256 + x], 0);
    }
  }
});

test('the maps fit the islands grown: every base on ground, no bridge on it, no unit on a farm', () => {
  const maps = JSON.parse(
    readFileSync(new URL('../../../data/maps.json', import.meta.url), 'utf8'),
  ) as Record<string, MissionMap>;
  let bases = 0;

  // The maps were drawn on the original's islands, so whatever is off by a cell shows here.
  for (const [name, map] of Object.entries(maps).filter(([, m]) => m.islands?.length)) {
    const specs = map.islands.map(([shape, cx, cy, seed]) => ({ shape, cx, cy, seed }));
    const ground = growIslands(specs);
    const farms = growFarms(ground, specs);
    assert.ok(farms.size > 0, name);

    for (const [x, y] of map.bridges) {
      assert.equal(ground[y * 256 + x], -1, `${name}: bridge at ${x},${y}`);
    }

    for (const [type, , x, y] of map.units) {
      const def = defs.get(type);

      if (!def || def.cls === 'Aerial Transport') {
        continue;
      }

      const base = ['Energy', 'Production', 'Altar'].includes(def.cls);
      bases += Number(base);

      // A unit is saved by the far corner of its footprint.
      for (let cy = y - def.footY + 1; cy <= y; cy++) {
        for (let cx: number = x - def.footX + 1; cx <= x; cx++) {
          assert.ok(!farms.has(cy * 256 + cx), `${name}: ${type} on a farm at ${cx},${cy}`);
          assert.ok(!base || ground[cy * 256 + cx]! >= 0, `${name}: ${type} off its island`);
        }
      }
    }
  }

  assert.ok(bases > 0);
});

test('a mission is built from its map: islands, bridges, and the units of every side', () => {
  const map: MissionMap = {
    islands: [
      [7, 2, 2, 5],
      [7, 8, 2, 9],
    ],
    geysers: [[100, 100]],
    // Three bridge cells running east from the first island: a hard, a normal and a cracked one.
    bridges: [
      [70, 40, 40, 1],
      [71, 40, 41, 1],
      [72, 40, 43, 1],
      [102, 100, 41, 1],
    ],
    units: [
      // Each Temple in the square the builder leaves in the second chunk of an island.
      ['windvortex', 1, 60, 42, 0],
      ['priest', 1, 58, 40, 0],
      ['suncannon', 1, 40, 40, 0],
      ['rainvortex', 2, 156, 42, 0],
      ['priest', 2, 150, 40, 0],
      ['thundercannon', 2, 200, 200, 18], // out in the sky, on an islet of its own
      ['sunwalker', 2, 150, 50, 0],
      ['residence', 0, 45, 45, 0], // nobody's, saved by its far corner like a building
    ],
  };
  const w = createMission(defs, 1, map, (id) =>
    id === 1
      ? { name: 'Blue', theme: 'thunder', storm: 1000 }
      : { name: 'Red', theme: 'thunder', storm: 500, tech: ['suncannon', 'nosuchunit'] },
  );
  assert.deepEqual([...w.players.get(2)!.tech], ['suncannon']);
  // A side follows the Fury of the Temple the map gives it.
  assert.deepEqual(
    [...w.players.values()].map((p) => [p.id, p.theme, p.storm]),
    [
      [1, 'wind', 1000],
      [2, 'rain', 500],
    ],
  );
  // A position is the far corner of the footprint, and an island is its Temple owner's.
  const temple = w.templeOf(1)!;
  assert.deepEqual([temple.x, temple.y, temple.fx, temple.fy], [53, 35, 8, 8]);
  assert.ok(w.isOwnGround(1, 53, 37));
  assert.ok(w.isOwnGround(2, 149, 37));
  // The Priest saved inside his Temple's footprint steps out of it.
  assert.notDeepEqual([w.priestOf(1)!.x, w.priestOf(1)!.y], [58, 40]);
  assert.ok(w.isOwnGround(1, w.priestOf(1)!.x, w.priestOf(1)!.y));
  const cannon = w.buildingsOf(2).find((b) => b.type === 'thundercannon')!;
  assert.deepEqual([cannon.x, cannon.y, cannon.facing, cannon.islet], [198, 198, 2, true]);
  assert.equal(w.terrain[w.at(198, 198)], 1);
  assert.deepEqual(
    [70, 71, 72].map((x) => w.terrain[w.at(x, 40)]),
    [4, 2, 3],
  );
  assert.equal(w.links[w.at(71, 40)], 10);
  assert.equal([...w.entities.values()].filter((e) => e.kind === 'transport').length, 1);
  assert.equal([...w.entities.values()].filter((e) => e.kind === 'geyser').length, 1);
  // A bridge the map lays to a geyser has attached it: the islet is its owner's.
  assert.ok(w.isOwnGround(1, 99, 99) && w.isOwnGround(1, 101, 101));
  // "You cannot move or destroy a residence. And you can't build on top of it." It is walked over.
  assert.deepEqual(w.residences, [[42, 42]]);
  assert.equal(w.canBuild({ player: 1, type: 'sunwalker', x: 44, y: 44 }), 'blocked');
  assert.ok(w.walkable(1, 43, 43));
  assert.deepEqual(World.fromSnapshot(w.snapshot()).residences, [[42, 42]]);

  for (let i = 0; i < 5 * TPS; i++) {
    w.step();
  }
});

/** A mission of the campaign as it starts. */
function campaign(id: string): World {
  const maps = JSON.parse(
    readFileSync(new URL('../../../data/maps.json', import.meta.url), 'utf8'),
  ) as Record<string, MissionMap>;
  return createMission(defs, 1, maps[id]!, () => ({ name: '', theme: 'sun', storm: 0 }));
}

test('an island grows its farms where another touches it, and none beyond its own chunks', () => {
  // Read off the board of the running original, cell by cell.
  const boards: Record<string, { farms: [number, number][]; ground: [number, number][] }> = {
    thunderingpower: {
      farms: [
        [120, 111],
        [120, 112],
        [121, 112],
        [122, 112],
      ],
      ground: [
        [127, 124],
        [127, 125],
        [127, 126],
      ],
    },
    masterofwhirligigs: { farms: [[72, 111]], ground: [[64, 112]] },
    finalconfrontation: {
      farms: [[191, 211]],
      ground: [
        [150, 179],
        [151, 179],
        [190, 210],
      ],
    },
  };

  for (const [id, { farms, ground }] of Object.entries(boards)) {
    const w = campaign(id);

    for (const [x, y] of farms) {
      assert.equal(w.terrain[w.at(x, y)], Terrain.EdgeFarm, `${id}: ${x},${y}`);
    }

    for (const [x, y] of ground) {
      assert.equal(w.terrain[w.at(x, y)], Terrain.Island, `${id}: ${x},${y}`);
    }
  }
});

test('two islands that touch are still two, before a save and after it', () => {
  const start = campaign('finalconfrontation');

  for (const w of [start, World.fromSnapshot(start.snapshot())]) {
    // Bare ground of both, side by side: the west one holds a Temple, the east one is nobody's.
    const [west, east] = [w.at(191, 212), w.at(192, 212)];
    assert.equal(w.terrain[west], Terrain.Island);
    assert.equal(w.terrain[east], Terrain.Island);
    assert.deepEqual([w.owner[west], w.owner[east]], [4, 0]);
    assert.ok(!islandAt(w, west).has(east));
    assert.ok(!islandAt(w, east).has(west));
    assert.deepEqual(homeIsland(w, 4), islandAt(w, west));
  }
});

test('the enemy of Breaking Through has his Altar from the start, beside his Priest', () => {
  const maps = JSON.parse(
    readFileSync(new URL('../../../data/maps.json', import.meta.url), 'utf8'),
  ) as Record<string, MissionMap>;
  const w = createMission(defs, 1, maps.breakingthrough!, () => ({
    name: '',
    theme: 'sun',
    storm: 0,
  }));
  const altar = w.buildingsOf(2).find((b) => b.type === 'altar')!;
  assert.deepEqual([altar.x, altar.y, altar.rising], [162, 119, 0]);
  assert.deepEqual([w.priestOf(2)!.x, w.priestOf(2)!.y], [168, 126]);
});

/** The last rune of a Sacrifice of Red on Blue's Altar is warded, Blue's Priest in his place. */
function wardLast(w: World, altar: Building): Priest {
  const red = w.priestOf(2)!;
  const blue = w.priestOf(1)!;
  w.tick = 120 * TPS; // in multiplayer none begins before
  red.state = 'chained';
  red.chainedAt = altar.id;
  red.runes = RUNES - 1;
  red.runeTimer = signStarts(RUNES - 1) + RUNE_SIGN - 1;
  const [dx, dy] = RUNE_PLACES[RUNES - 1]!;
  [blue.x, blue.y] = [altar.x + dx, altar.y + dy];
  w.step();
  assert.equal(red.runes, RUNES);
  return red;
}

/** That Sacrifice to its end, which gives its gift. */
function sacrifice(w: World, altar: Building) {
  const red = wardLast(w, altar);

  for (let i = 0; i < 100 && w.entities.has(red.id); i++) {
    w.step();
  }

  assert.ok(!w.entities.has(red.id));
  return w.drainEvents().find((e) => e.what === 'sacrifice')!.data.gift;
}

test('an Altar given its Upgrade for a gift stays after the Sacrifice and plays it for 5.4 s', () => {
  const w = mk();
  w.multiplayer = true;
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  const gift = (what: string) =>
    w.apply({ t: 'altarGift', player: 1, altar: altar.id, gift: what });
  assert.equal(
    w.apply({ t: 'altarGift', player: 2, altar: altar.id, gift: GIFT_UPGRADE }),
    'bad target',
  );
  // Level 3 is the last; and only an Altar on the home island can be Upgraded.
  altar.upgrades = MAX_ALTAR_UPGRADES;
  assert.equal(gift(GIFT_UPGRADE), 'fully upgraded');
  assert.equal(gift(GIFT_STORM), null);
  altar.upgrades = 0;
  const away = w.spawnBuilding('altar', 1, 200, 200);
  assert.equal(
    w.apply({ t: 'altarGift', player: 1, altar: away.id, gift: GIFT_UPGRADE }),
    'blocked',
  );
  w.entities.delete(away.id);
  assert.equal(gift(GIFT_UPGRADE), null);
  // The home island stays the first he held, wherever his Temple is.
  const moved = w.templeOf(1)!;
  w.entities.delete(moved.id);
  const other = w.spawnBuilding('windvortex', 1, 200, 200);
  assert.equal(gift(GIFT_UPGRADE), null);
  w.entities.delete(other.id);
  w.entities.set(moved.id, moved);
  const red = wardLast(w, altar);

  // The captive is gone only as the Upgrade ends.
  for (let i = 0; i < 53; i++) {
    w.step();
  }

  assert.ok(w.entities.has(red.id));
  assert.equal(w.players.get(1)!.altarLevel, 1);

  for (let i = 0; i < 2; i++) {
    w.step();
  }

  assert.ok(!w.entities.has(red.id));
  assert.equal(w.winner, 1);
  assert.ok(w.entities.has(altar.id), 'the Upgrade keeps the Altar');
  assert.deepEqual([altar.upgrades, altar.upgrading, altar.gift], [1, 0, GIFT_STORM]);
  assert.equal(w.players.get(1)!.altarLevel, 2, 'the Level is kept for the next battles');
  const events = w.drainEvents();
  assert.ok(events.some((e) => e.what === 'altar upgrade' && e.data.level === 2));
  assert.ok(events.some((e) => e.what === 'sacrifice' && e.data.gift === GIFT_UPGRADE));
});

test('the Priest walks to a place of its own for each rune, and an order of his player goes first', () => {
  const w = mk();
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  const red = w.priestOf(2)!;
  const blue = w.priestOf(1)!;
  red.state = 'chained';
  red.chainedAt = altar.id;
  [blue.x, blue.y] = [altar.x - 1, altar.y + 3];
  const places: number[][] = [];
  const warded: number[] = [];

  for (let i = 0; i < 90 * TPS && red.runes < RUNES; i++) {
    w.step();

    for (const e of w.drainEvents()) {
      if (e.what === 'rune call') {
        assert.equal(e.data.rune, places.length);
        places.push([blue.x - altar.x, blue.y - altar.y]);
      } else if (e.what === 'rune') {
        warded.push(w.tick);
      }
    }

    // He stands still while a sign grows.
    assert.ok(red.runeTimer <= RUNE_STAIRS || blue.path.length === 0);
  }

  assert.deepEqual(
    places,
    RUNE_PLACES.map((place) => [...place]),
  );

  // "14, 29, 44, 59 and 75 s" of the original: about 15 s from rune to rune.
  for (let rune = 1; rune < RUNES; rune++) {
    const seconds = (warded[rune]! - warded[rune - 1]!) / TPS;
    assert.ok(seconds >= 13 && seconds <= 16, `rune ${rune}: ${seconds} s`);
  }

  // Sent away while he calls the Fury he goes, and the call is to be made again; sent back to any
  // side of the Altar he takes his place and does so. The sign grows to its end without him.
  [red.runes, red.runeTimer] = [2, signStarts(2) - 5];
  [blue.x, blue.y] = [altar.x + 6, altar.y + 6];
  assert.equal(w.apply({ t: 'movePriest', player: 1, x: altar.x + 3, y: altar.y + 9 }), null);

  for (let i = 0; i < 10 * TPS; i++) {
    w.step();
  }

  assert.deepEqual([blue.x, blue.y, red.runes], [altar.x + 3, altar.y + 9, 2]);
  assert.equal(red.runeTimer, RUNE_STAIRS);
  assert.equal(w.apply({ t: 'movePriest', player: 1, x: altar.x + 3, y: altar.y + 7 }), null);

  for (let i = 0; i < 10 * TPS && red.runeTimer <= signStarts(2); i++) {
    w.step();
  }

  assert.equal(w.apply({ t: 'movePriest', player: 1, x: altar.x + 3, y: altar.y + 9 }), null);

  for (let i = 0; i < 20 * TPS && red.runes === 2; i++) {
    w.step();
  }

  assert.deepEqual([blue.x, blue.y, red.runes], [altar.x + 3, altar.y + 9, 3]);

  for (let i = 0; i < 5 * TPS; i++) {
    w.step();
  }

  assert.deepEqual([red.runes, red.runeTimer], [3, RUNE_STAIRS]);
  assert.equal(w.apply({ t: 'movePriest', player: 1, x: altar.x + 5, y: altar.y + 7 }), null);

  for (let i = 0; i < 5 * TPS && blue.path.length > 0; i++) {
    w.step();
  }

  // With his place out of reach he wards the rune from where he is.
  w.step();
  const [dx, dy] = RUNE_PLACES[3]!;
  blue.path = [];
  w.terrain[w.at(altar.x + dx, altar.y + dy)] = Terrain.Sky;
  w.invalidateTerrain();
  const from = [blue.x, blue.y];

  for (let i = 0; i < 15 * TPS && red.runes === 3; i++) {
    w.step();
  }

  assert.deepEqual([red.runes, blue.x, blue.y], [4, ...from]);
});

test('nothing stops a Sacrifice once the last rune is warded, and the Altar blows up 8.8 s later', () => {
  const w = mk();
  w.multiplayer = true;
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  const red = wardLast(w, altar);
  // The gift is settled, the Altar cannot be sold or hurt, and Blue's Priest may fall.
  assert.equal(
    w.apply({ t: 'altarGift', player: 1, altar: altar.id, gift: GIFT_STORM }),
    'bad target',
  );
  assert.equal(w.apply({ t: 'salvage', player: 1, target: altar.id }), 'not ready');
  const { hp } = altar;
  damage(w, 2, altar, 5000);
  assert.equal(altar.hp, hp);
  damage(w, 2, w.priestOf(1)!, 5000);

  for (let i = 0; i < 87; i++) {
    w.step();
  }

  assert.ok(w.entities.has(red.id) && w.entities.has(altar.id));
  assert.equal(w.winner, null);
  w.step();
  assert.ok(!w.entities.has(red.id) && !w.entities.has(altar.id));
  assert.equal(w.winner, 1);
});

test('he who knows all is offered a new Rank for a gift, and starts anew with the Sun', () => {
  const w = mk();
  w.multiplayer = true;
  const me = w.players.get(1)!;
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  const gift = (what: string) =>
    w.apply({ t: 'altarGift', player: 1, altar: altar.id, gift: what });
  const all = [0, 1, 2].flatMap((upgrades) => giftsOf(w, { upgrades }));
  me.tech = new Set([...MULTIPLAYER_TECH, ...all]);
  // "Whilst advancing to level 43": what the Furies grant adds up to that, with the 1 to start from.
  const granted = all.filter((id) => !MULTIPLAYER_TECH.includes(id));
  assert.equal(granted.length, 22);
  assert.equal(
    granted.reduce((sum, id) => sum + w.defs.get(id)!.level, 1),
    43,
  );

  me.tech.delete('windarcher');
  assert.equal(knowsAll(w, 1), false);
  assert.equal(gift(GIFT_RANK), 'no knowledge');
  assert.equal(gift(GIFT_UPGRADE), null);
  me.tech.add('windarcher');
  assert.equal(knowsAll(w, 1), true);
  assert.equal(gift(GIFT_UPGRADE), 'fully upgraded', 'the Rank is in its place');
  assert.equal(gift(GIFT_RANK), null);

  const sun = w.spawnBuilding('sunfactory', 1, 43, 41);
  sun.slots = ['suncannon', 'sunaviary'];
  const { storm } = me;
  assert.equal(sacrifice(w, altar), GIFT_RANK);
  assert.deepEqual([...me.tech].sort(), [...MULTIPLAYER_TECH].sort());
  assert.deepEqual(sun.slots, ['suncannon']);
  assert.ok(me.storm < storm + 5000, 'no Storm Power besides');
  assert.ok(!w.entities.has(altar.id), 'the Altar is consumed');
  assert.equal(me.altarLevel, 1);
});

test('a Sacrifice grants a unit of the Altar’s Level of any Fury, or 5000 Storm Power', () => {
  const w = mk();
  w.multiplayer = true;
  w.players.get(1)!.altarLevel = 2;
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  const gift = (what: string) =>
    w.apply({ t: 'altarGift', player: 1, altar: altar.id, gift: what });
  // This Altar was laid of Level 1, whatever is kept: an Arc Spire of Thunder is offered, a Crossbow of Level 2 is not; nor the Golem.
  assert.ok(giftsOf(w, altar).includes('thunderfence'));
  assert.ok(!giftsOf(w, altar).includes('sunwalker'));
  assert.equal(gift('windarcher'), 'unknown unit');
  assert.equal(gift('suncannon'), 'already known');
  w.players.get(1)!.tech.delete('thunderfence');
  assert.equal(gift('thunderfence'), null);
  assert.equal(sacrifice(w, altar), 'thunderfence');
  assert.ok(w.players.get(1)!.tech.has('thunderfence'));
  assert.ok(!w.entities.has(altar.id), 'the Altar is consumed');
  assert.equal(w.players.get(1)!.altarLevel, 1, 'and the Level kept goes back to 1');

  // The campaign has no window: 5000 Storm Power, whatever was chosen.
  const campaign = mk();
  const own = campaign.buildingsOf(1).find((b) => b.type === 'altar')!;
  own.gift = 'thunderfence';
  const storm = campaign.players.get(1)!.storm;
  assert.equal(sacrifice(campaign, own), GIFT_STORM);
  assert.equal(campaign.players.get(1)!.storm, storm + 5000);
});

test('a transport and a Workshop go on the inside of an island, a gun and an Altar on its rim too', () => {
  const w = new World(defs, 1);
  w.addPlayer(1, 'Blue', 'sun', 9000, ['sunwalker', 'sunarcher']);
  w.addIsland(20, 20, 30, 30, 1);
  w.spawnBuilding('windvortex', 1, 30, 30);
  w.addPriest(1, 24, 42);
  const at = (type: string, x: number, y: number) => w.canBuild({ player: 1, type, x, y });
  assert.equal(at('sunwalker', 20, 25), 'blocked');
  assert.equal(at('sunwalker', 21, 25), null);
  // The Sun Workshop is seven cells by eight.
  assert.deepEqual([at('sunfactory', 42, 41), at('sunfactory', 43, 41)], [null, 'blocked']);
  assert.deepEqual([at('sunfactory', 42, 42), at('altar', 43, 43)], ['blocked', null]);
  // An Edge Farm takes the place of a rim cell; the ground behind it is inside all the same.
  w.terrain[w.at(20, 25)] = Terrain.EdgeFarm;
  assert.equal(at('sunwalker', 21, 25), null);
  // Every cell of a large Aerial Transport has to be on such ground.
  const ship = defs.get('windballoon')!;
  assert.equal(siteFaults(w.view(), 1, ship, 46, 40).cells.length, 4);
});

test('whoever stands where a building goes up steps aside; the Priest of another bars it', () => {
  const w = new World(defs, 1);
  w.addPlayer(1, 'Blue', 'sun', 9000, ['sunwalker', 'sunarcher']);
  w.addPlayer(2, 'Red', 'rain', 0, []);
  w.addIsland(20, 20, 40, 40, 1);
  w.spawnBuilding('windvortex', 1, 22, 22);
  const priest = w.addPriest(1, 45, 45);
  const golem = w.spawnTransport('sunwalker', 1, 46, 44);
  const rim = w.spawnTransport('sunwalker', 1, 42, 42);
  const holder = w.spawnTransport('sunwalker', 1, 43, 46);
  const crystal = w.spawnCrystal(holder, 200);
  holder.carrying = crystal.id;
  assert.equal(w.apply({ t: 'dropCargo', player: 1, transport: holder.id }), null);
  w.apply({ t: 'moveTransport', player: 1, transport: golem.id, x: 46, y: 30 });
  assert.equal(w.apply({ t: 'build', player: 1, type: 'altar', x: 42, y: 42 }), null);
  // Its inner cells run from 43 to 47: they go south of the building, the one on its rim stays.
  assert.deepEqual([priest.x, priest.y], [45, 49]);
  assert.deepEqual([golem.x, golem.y], [46, 49]);
  assert.deepEqual([rim.x, rim.y], [42, 42]);
  assert.deepEqual([crystal.x, crystal.y], [43, 49]);

  for (let i = 0; i < 30 * TPS; i++) {
    w.step();
  }

  // The Golem went on to where it was sent, and the Priest raised the Altar.
  assert.deepEqual([golem.x, golem.y], [46, 30]);
  assert.equal(w.buildingsOf(1).find((b) => b.type === 'altar')!.rising, 0);
  // An enemy's Priest is not pushed aside.
  w.addPriest(2, 54, 45);
  assert.equal(w.canBuild({ player: 1, type: 'sunfactory', x: 51, y: 42 }), 'blocked');
  assert.equal(w.canBuild({ player: 1, type: 'sunfactory', x: 51, y: 45 }), null);
});
