import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TPS,
  Terrain,
  type World,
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
  type Building,
  type Priest,
} from '../src/index.js';
import { damage } from '../src/rules/damage.js';
import { mk } from './skirmish.js';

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

test('no enemy stops a Sacrifice once the last rune is warded, and the Altar blows up 8.8 s later', () => {
  const w = mk();
  w.multiplayer = true;
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  const red = wardLast(w, altar);
  // The gift is settled, the Altar cannot be hurt, and Blue's Priest may fall.
  assert.equal(
    w.apply({ t: 'altarGift', player: 1, altar: altar.id, gift: GIFT_STORM }),
    'bad target',
  );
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

test('salvaging the Altar calls the Sacrifice off to the last, and the captive goes free', () => {
  const w = mk();
  const altar = w.buildingsOf(1).find((b) => b.type === 'altar')!;
  const red = wardLast(w, altar);
  const { storm } = w.players.get(1)!;

  for (let i = 0; i < 80; i++) {
    w.step();
  }

  assert.equal(w.apply({ t: 'salvage', player: 2, target: altar.id }), 'bad target');
  assert.equal(w.apply({ t: 'salvage', player: 1, target: altar.id }), null);
  w.step();
  assert.ok(!w.entities.has(altar.id));
  assert.equal(w.players.get(1)!.storm, storm, 'an Altar gives nothing back');
  assert.deepEqual([red.state, red.chainedAt, red.runes], ['normal', null, 0]);

  for (let i = 0; i < 100; i++) {
    w.step();
  }

  assert.ok(w.entities.has(red.id));
  assert.equal(w.winner, null);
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
