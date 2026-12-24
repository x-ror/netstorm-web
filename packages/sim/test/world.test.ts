import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSkirmish, TPS, GEYSER_STOCK, World, CRYSTAL_VALUE } from '../src/index.js';
import { equipWorkshops } from './workshops.js';
import { defs } from './data.js';
import { players, mk } from './skirmish.js';
import { aimed } from './shooting.js';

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

test('transport loops between geyser and temple, moving stock into storm power', () => {
  const w = mk();
  const p = w.players.get(1)!;
  const t = [...w.entities.values()].find((e) => e.kind === 'transport' && e.owner === 1)!;
  const g = [...w.entities.values()].find((e) => e.kind === 'geyser')!;

  // bridge straight from the island edge (x=50) to the geyser islet (x=79)
  for (let x = 51; x < 79; x++) {
    w.terrain[40 * 256 + x] = 2;
    w.links[40 * 256 + x] = 0;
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
    w.links[40 * 256 + x] = 0;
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
