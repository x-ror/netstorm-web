import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HANDOUTS } from '@netstorm/sim';
import { sideName } from '../src/render/owner-colours.js';
import { createNetWorld } from '../src/game/setup.js';
import { RULES_VERSION } from '@netstorm/sim';
import { codeOf, fetchSummary, invitedTo, inviteTo, isHost, serverOf } from '../src/match/net.js';
import { applySettings, normalizeOptions, settingsOf } from '../src/game/options.js';
import { setLocale } from '../src/paraglide/runtime.js';
import { defs } from './data.js';

test('two people build the same world, whatever language each plays in', () => {
  const options = normalizeOptions(
    { seed: 77, mapSize: 6, mapDensity: 'low', spells: 'obelisks', slots: 9 },
    [],
  );
  const settings = JSON.parse(JSON.stringify(settingsOf(options)));
  const seats = [
    { id: 1, name: 'Ґреллін', theme: 'wind', known: ['windarcher', 'no such unit'], altarLevel: 2 },
    { id: 2, name: 'Marquis', theme: 'rain', known: [], altarLevel: 1 },
  ] as const;
  const build = () => createNetWorld(defs, structuredClone(seats) as never, settings);
  const ours = build();
  setLocale('en', { reload: false });
  const theirs = build();
  setLocale('uk', { reload: false });
  assert.equal(theirs.hash(), ours.hash());

  const [one, two] = [ours.players.get(1)!, ours.players.get(2)!];
  assert.deepEqual([one.name, two.name], ['Ґреллін', 'Marquis']);
  assert.ok(one.tech.has('windarcher') && !two.tech.has('windarcher'));
  assert.ok(!one.tech.has('no such unit'));
  assert.deepEqual([one.altarLevel, two.altarLevel], [2, 1]);
  assert.equal(ours.bridgeSlots, options.slots);
  assert.equal(one.storm, options.storm);
});

test('people of one team are allies, whichever seats they take', () => {
  const seats = [1, 3, 6].map((id) => ({
    id,
    name: `Player ${id}`,
    theme: 'wind' as const,
    known: [],
    altarLevel: 1,
    rank: 0,
  }));
  const allies = (gameType: 'free' | 'teams' | 'hunted') => {
    const options = normalizeOptions({ seed: 77, mapSize: 8, gameType }, []);
    const world = createNetWorld(defs, seats, JSON.parse(JSON.stringify(settingsOf(options))));

    return seats.map(({ id }) => [...world.players.get(id)!.allies].filter((ally) => ally !== id));
  };

  assert.deepEqual(allies('free'), [[], [], []]);
  assert.deepEqual(allies('teams'), [[6], [], [1]]);
  assert.deepEqual(allies('hunted'), [[], [6], [3]]);
});

test('people against the computer: each faces one of the rank chosen, named by its colour', () => {
  const seats = [1, 3].map((id) => ({
    id,
    name: `Player ${id}`,
    theme: 'wind' as const,
    known: [],
    altarLevel: 1,
    rank: 0,
  }));
  const options = normalizeOptions({ seed: 77, gameType: 'vsai', difficulty: 'immortal' }, []);
  const world = createNetWorld(defs, seats, JSON.parse(JSON.stringify(settingsOf(options))));
  const sides = [...world.players.values()];
  assert.deepEqual(
    sides.map(({ id, ai }) => [id, ai]),
    [
      [1, false],
      [2, true],
      [3, false],
      [4, true],
    ],
  );
  assert.deepEqual(
    sides.map(({ id }) => sides.filter((other) => world.hostile(id, other.id)).map((o) => o.id)),
    [
      [2, 4],
      [1, 3],
      [2, 4],
      [1, 3],
    ],
  );
  const [one, two] = sides;
  assert.equal(two!.storm, one!.storm + HANDOUTS.immortal.storm);
  assert.deepEqual(two!.advantage, HANDOUTS.immortal.advantage);
  // The world is the same for every player, so the name is not in it.
  assert.equal(two!.name, '');
  assert.equal(sideName(two!), 'Червоний');
  assert.equal(sideName(one!), 'Player 1');
});

test("the server is the one the build names, another's only on a developer's own machine", () => {
  const site = { hostname: 'netstorm.x-ror.win', search: '?server=wss://elsewhere.example/net' };
  assert.equal(serverOf(site, undefined), undefined);
  assert.equal(serverOf(site, 'wss://ours.example/net'), 'wss://ours.example/net');
  const own = { hostname: '127.0.0.1', search: '?server=ws://127.0.0.1:9/net' };
  assert.equal(serverOf(own, undefined), 'ws://127.0.0.1:9/net');
  assert.equal(serverOf({ ...own, search: '?server=javascript:alert(1)' }, undefined), undefined);
});

test("a friend's link leads to the room and keeps the rest of the address", () => {
  const link = inviteTo('ABC234', 'https://site.example/netstorm-web/en/?server=ws://x#top');
  assert.equal(link, 'https://site.example/netstorm-web/en/?server=ws%3A%2F%2Fx&room=ABC234');
  assert.equal(invitedTo(new URL(link).search), 'ABC234');
  assert.equal(invitedTo(''), '');
});

test('the code of a room is understood however it is typed', () => {
  assert.equal(codeOf(' 3bpa 32 '), '3BPA32');
  assert.equal(codeOf('звра32'), '3BPA32');
  assert.equal(codeOf('АВЕКМНРСТУХЗ'), 'ABEKMHPCTYX3');
});

test('applySettings copies battle options while keeping local fury and language', () => {
  const local = normalizeOptions({ theme: 'thunder', lang: 'en', seed: 1, storm: 5000 }, []);
  const next = applySettings(local, { seed: 99, storm: 7000, gameType: 'teams' });
  assert.equal(next.theme, 'thunder');
  assert.equal(next.lang, 'en');
  assert.equal(next.seed, 99);
  assert.equal(next.storm, 7000);
  assert.equal(next.gameType, 'teams');
});

test('fetchSummary counts only rooms matching this RULES_VERSION', async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  let requested = '';
  globalThis.fetch = async (input) => {
    requested = String(input);
    return new Response(JSON.stringify({ online: 5, open: [RULES_VERSION, 1, RULES_VERSION] }), {
      status: 200,
    });
  };
  assert.deepEqual(await fetchSummary('wss://example.com/net'), { online: 5, rooms: 2 });
  assert.equal(requested, 'https://example.com/net?summary=1');
  globalThis.fetch = async () => new Response('not found', { status: 404 });
  assert.equal(await fetchSummary('wss://example.com/net'), null);
});

test('one who only watches is never the host, not even of a room everybody has left', () => {
  assert.equal(isHost({ you: 2, host: 2 }), true);
  assert.equal(isHost({ you: 1, host: 2 }), false);
  assert.equal(isHost({ you: 0, host: 1 }), false);
  assert.equal(isHost({ you: 0, host: 0 }), false);
});
