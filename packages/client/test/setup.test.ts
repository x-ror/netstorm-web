import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_ALIGNMENTS, aiMove, createAiMemory, DRAW, TPS, type Difficulty } from '@netstorm/sim';
import { nextEvent } from '../src/game/mission-events.js';
import { createMatchWorld, ENEMY, lineUp, ME, outcome } from '../src/game/setup.js';
import {
  DEFAULT_OPTIONS,
  firstLanguage,
  MAX_STORM,
  normalizeOptions,
  opponentOf,
} from '../src/game/options.js';
import { defs, maps, skirmish, missions } from './data.js';

test('the default match is the first mission on its own map', () => {
  const world = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  // Each side follows the Fury of the Temple the map gives it, whatever the menu says.
  assert.equal(world.templeOf(ME)!.type, 'rainvortex');
  assert.equal(world.players.get(ME)!.theme, 'rain');
  assert.equal(world.players.get(ENEMY)!.name, 'The Jailer');
  assert.equal(world.templeOf(ENEMY)!.type, 'windvortex');
  assert.ok(world.buildingsOf(ENEMY).some((b) => b.type === 'sunarcher'));
  assert.ok([...world.entities.values()].some((e) => e.kind === 'geyser'));

  // Everything the map lays stands on ground of its owner.
  for (const b of [...world.buildingsOf(ME), ...world.buildingsOf(ENEMY)]) {
    assert.ok(world.isOwnGround(b.owner, b.x, b.y), `${b.type} at ${b.x},${b.y}`);
  }
});

test('where the player begins without a Temple, the computer waits till one is raised', () => {
  for (const mission of ['vicious', 'surrounded']) {
    const world = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, mission });
    const rivals = [...world.players.values()].filter((p) => p.ai);
    const minds = rivals.map(({ id }) => ({ id, memory: createAiMemory(id) }));
    const purses = () => rivals.map((p) => p.storm);
    const play = (seconds: number) => {
      let orders = 0;

      for (let i = 0; i < seconds * TPS; i++) {
        const commands = minds.flatMap(({ id, memory }) =>
          world.tick < memory.wakeAt
            ? []
            : aiMove(world.view(), { player: id, original: true }, memory),
        );
        orders += commands.length;
        world.step(commands);
      }

      return orders;
    };
    const before = purses();
    assert.equal(play(30), 0, mission);
    const priest = world.priestOf(ME)!;
    const near = Array.from({ length: 21 * 21 }, (_, i) => ({
      x: priest.x + (i % 21) - 10,
      y: priest.y + Math.floor(i / 21) - 10,
    }));
    world.players.get(ME)!.storm = 5000;
    const lay = (at: { x: number; y: number }) =>
      world.apply({ t: 'build', player: ME, type: 'windvortex', ...at }) === null;
    assert.ok(near.some(lay), mission);

    // Not while it is being built either.
    while (!world.templeOf(ME) && world.buildingsOf(ME).length) {
      assert.equal(play(1 / TPS), 0, mission);
    }

    assert.deepEqual(purses(), before);
    assert.ok(play(10) > 0, mission);
    assert.notDeepEqual(purses(), before);
  }
});

test('the traitor of Enemy Territory is carried to the island of the player and saved', () => {
  for (const mission of ['enemyterritory', 'enemyterritoryeasy', 'enemyterritoryhard']) {
    const world = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, mission });
    const traitor = world.priestOf(ENEMY)!;
    const temple = world.templeOf(ME)!;
    const raised = new Set<string>();
    const events = () => {
      const came: string[] = [];

      for (let e = nextEvent(world, ME, raised); e; e = nextEvent(world, ME, raised)) {
        came.push(e);
      }

      return came;
    };
    const play = (seconds: number) => {
      for (let i = 0; i < seconds * TPS; i++) {
        world.step();
      }
    };
    assert.ok(!events().includes('ai2priestsaved'));
    const { id } = world.spawnTransport('sunballoon', ME, traitor.x + 1, traitor.y);
    const [x, y] = [temple.x + 1, temple.y + temple.fy];
    const capture = { t: 'capturePriest', player: ME, transport: id, target: traitor.id } as const;
    assert.equal(world.apply(capture), null, mission);
    play(3);
    assert.equal(traitor.carriedBy, id);
    assert.equal(world.apply({ t: 'moveTransport', player: ME, transport: id, x, y }), null);
    play(120);
    assert.equal(world.apply({ t: 'dropCargo', player: ME, transport: id }), null);
    assert.ok(events().includes('ai2priestsaved'), mission);
    assert.equal(traitor.state, 'normal');
  }
});

/** A skirmish from the menu: Thunder against Wind on a small map, no geysers at the start. */
const make = (seed: number, more = {}) =>
  createMatchWorld(defs, maps, missions, {
    ...DEFAULT_OPTIONS,
    mode: 'skirmish',
    theme: 'thunder',
    enemyTheme: 'wind',
    mapSize: 3,
    mapDensity: 'high',
    startGeysers: 0,
    seed,
    ...more,
  });

test('a skirmish is fought on a map made from its seed, with the Furies and the counts chosen', () => {
  const world = make(5);
  assert.equal(world.templeOf(ME)!.type, 'thundervortex');
  assert.equal(world.templeOf(ENEMY)!.type, 'windvortex');
  assert.deepEqual(
    world.buildingsOf(ENEMY).map((b) => b.type),
    ['windvortex'],
  );
  assert.ok(world.priestOf(ME) && world.priestOf(ENEMY));
  // Only the three by each home.
  assert.equal([...world.entities.values()].filter((e) => e.kind === 'geyser').length, 6);
  // The same seed gives the same map; another seed, another.
  const at = (w: typeof world) => [w.templeOf(ME)!.x, w.templeOf(ME)!.y];
  assert.deepEqual(at(make(5)), at(world));
  assert.notDeepEqual(at(make(6)), at(world));
  assert.equal(make(5).hash(), world.hash());
});

test('a skirmish may have up to eight sides, for themselves or in teams', () => {
  const four = {
    ...DEFAULT_OPTIONS,
    sides: 4,
    teams: 'teams' as const,
    enemyTheme: 'wind' as const,
  };
  assert.deepEqual(
    lineUp(four).map(({ id, team, theme }) => [id, team, theme]),
    [
      [1, 0, DEFAULT_OPTIONS.theme],
      [2, 1, 'wind'],
      [5, 1, 'rain'],
      [6, 0, 'thunder'],
    ],
  );
  const names = lineUp({ ...four, sides: 8, teams: 'free' }).map(({ name }) => name);
  assert.equal(new Set(names).size, 8);

  const world = make(5, { sides: 4, teams: 'teams' });
  assert.ok(!world.hostile(ME, 6) && !world.hostile(2, 5));
  assert.ok(world.hostile(ME, 2) && world.hostile(ME, 5) && world.hostile(6, 2));
  assert.ok([2, 5, 6].every((id) => world.players.get(id)!.ai && world.templeOf(id)));
  assert.ok(!world.players.get(ME)!.ai);

  const free = make(5, { sides: 8, mapSize: 6 });
  assert.equal(free.players.size, 8);
  assert.ok([...free.players.keys()].every((id) => id === ME || free.hostile(ME, id)));
  // Options from before there were sides, or broken ones, make a battle of two.
  assert.equal(normalizeOptions({ sides: 9, teams: 'x' }, missions).sides, 2);
  assert.equal(normalizeOptions({}, missions).teams, 'free');
});

test('a skirmish starts with the Sun basics and what the Furies granted in the battles before', () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, theme: 'thunder' as const };
  const world = createMatchWorld(defs, maps, missions, opts, {
    known: ['thunderfence'],
    altarLevel: 2,
  });
  const me = world.players.get(ME)!;
  assert.ok(world.multiplayer);
  assert.ok(me.tech.has('suncannon') && me.tech.has('thunderfence'));
  assert.ok(!me.tech.has('thundercannon') && !me.tech.has('sunfence'));
  assert.equal(me.altarLevel, 2);
  // The computer knows the same start and one of the original's sixteen alignments.
  const enemy = world.players.get(ENEMY)!;
  assert.ok(!me.ai && enemy.ai);
  assert.ok(AI_ALIGNMENTS.some((a) => a.tech.every((id) => enemy.tech.has(id))));
  assert.ok(enemy.tech.has('suncannon'));
});

test('the rank of a skirmish gives the computer its rates, the player nothing', () => {
  const fight = (difficulty: Difficulty) => {
    const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, difficulty };
    const { players } = createMatchWorld(defs, maps, missions, opts);
    return { me: players.get(ME)!, enemy: players.get(ENEMY)! };
  };
  const { storm } = DEFAULT_OPTIONS;
  const lowest = fight('knight');
  assert.equal(lowest.enemy.storm, storm);
  assert.equal(lowest.enemy.income, 0);
  assert.equal(lowest.enemy.advantage!.pieceSeconds, 10);
  const highest = fight('immortal');
  assert.equal(highest.enemy.storm, storm + 1600);
  assert.equal(highest.enemy.income, 20);
  assert.equal(highest.enemy.advantage!.gain, 2.5);
  assert.deepEqual([highest.me.storm, highest.me.income, highest.me.advantage], [storm, 0, null]);
});

test('without a map, geysers that would cut into a home island are dropped', () => {
  const world = skirmish();
  assert.equal(world.players.get(ME)!.theme, 'wind');
  const geysers = [...world.entities.values()].filter((e) => e.kind === 'geyser');
  assert.deepEqual(
    geysers.map((g) => [g.x, g.y]),
    [[110, 120]],
  );
});

test('a mission sets up its sides: names, knowledge, Storm Power and alliances', () => {
  const rescue = missions.find((m) => m.id === 'totherescue')!;
  // The governor fights beside the player; the two princes beside each other.
  assert.deepEqual(
    [2, 3, 4].map((id) => rescue.sides[id]!.allies),
    [[1], [4], [3]],
  );
  assert.equal(rescue.sides[2]!.name, 'Governor Cherok');
  const world = createMatchWorld(defs, maps, missions, {
    ...DEFAULT_OPTIONS,
    mission: 'totherescue',
  });
  assert.ok(!world.hostile(1, 2) && world.hostile(1, 3) && !world.hostile(3, 4));
  assert.equal(world.players.get(3)!.name, 'Prince of Thunder');
  // A map saves its Workshops with their Levels: two of the princes' begin above the first.
  const levels = (side: number) =>
    world
      .buildingsOf(side)
      .filter((b) => /factory$/.test(b.type))
      .map((b) => b.upgrades + 1);
  assert.deepEqual([levels(3), levels(4).sort()], [[2], [1, 1, 3]]);
  // The first mission teaches four units and gives its jailer nothing to spend.
  const first = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  assert.deepEqual([...first.players.get(ME)!.tech].sort(), [
    'rainbattery',
    'sunaviary',
    'suncannon',
    'sunwalker',
  ]);
  assert.equal(first.players.get(ENEMY)!.storm, 0);
});

test('a mission has the Storm Power of its file and none of the skirmish options', () => {
  const skirmishOptions = {
    storm: 700,
    bridges: 'crazy' as const,
    slots: 2,
    unitRate: 30,
    killReward: 150,
    geyserStock: 5000,
  };

  // Hard “Run For It” gives nothing at all, and that is not the same as saying nothing.
  for (const [id, storm] of [
    ['thewarbegins', 3000],
    ['masterofwhirligigs', 2000],
    ['runforithard', 0],
  ] as const) {
    const plain = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, mission: id });
    const after = createMatchWorld(defs, maps, missions, {
      ...DEFAULT_OPTIONS,
      ...skirmishOptions,
      mission: id,
    });
    assert.equal(plain.players.get(ME)!.storm, storm, id);
    assert.equal(after.hash(), plain.hash(), id);
  }
});

test('a mission’s events bring up the pages that name them; a skirmish ends on its winner', () => {
  const territory = missions.find((m) => m.id === 'enemyterritory')!;
  assert.ok(territory.anyCapture);
  // Won when the traitor's Priest stands on the player's ground; no page for all enemies gone.
  assert.match(territory.pages.ai2priestsaved!.text, /Success/);
  assert.equal(territory.pages.badteamdead, undefined);
  assert.match(territory.pages.ai2priestdead!.text, /Failure/);

  const world = createMatchWorld(defs, maps, missions, {
    ...DEFAULT_OPTIONS,
    mission: 'enemyterritory',
  });
  const raised = new Set<string>();
  const all = () => {
    const events: string[] = [];

    for (let event = nextEvent(world, ME, raised); event; event = nextEvent(world, ME, raised)) {
      events.push(event);
    }

    return events;
  };
  const start = all();
  assert.ok(!start.includes('ai2priestdead') && !start.includes('failed'));
  // Each comes once: the traitor sacrificed raises his death, and only once.
  world.players.get(2)!.alive = false;
  assert.ok(all().includes('ai2priestdead'));
  assert.ok(!all().includes('ai2priestdead'));

  // A skirmish ends with its winner; allies win together.
  const plain = {
    winner: 2 as number | null,
    hostile: world.hostile.bind(world),
  };
  world.players.get(2)!.alive = true;
  assert.equal(outcome(plain, ME), 'won');
  assert.equal(outcome({ ...plain, winner: 3 }, ME), 'lost');
  assert.equal(outcome({ ...plain, winner: null }, ME), null);
  assert.equal(outcome({ ...plain, winner: DRAW }, ME), 'draw');
});

test('a mission gives its computer sides their orders, income and pace, and its script messages', () => {
  const side = (id: string, n: number) => missions.find((m) => m.id === id)!.sides[n]!;
  // "aiMoneyRechargeRate = 8" is shared by the computer sides, not the player.
  assert.equal(side('enemyterritory', 3).income, 8);
  assert.equal(side('enemyterritory', 1).income, undefined);
  assert.deepEqual(side('enemyterritory', 2).ai, {
    collect: false,
    attack: false,
    encircle: false,
  });
  assert.equal(side('enemyterritory', 3).delay, 4);
  assert.equal(side('guardmyback', 3).ai?.enemy, 2);
  assert.equal(side('dissolvedalliance', 3).ai?.repeat, false);
  assert.equal(side('thunderingpower', 2).delay, 2);
  // A type a computer side has laid is ready again in a second, whatever the player's Unit Rate.
  const rates = { gain: 1, unitSeconds: 1, pieceSeconds: 1, hand: 6 };
  assert.deepEqual(side('thunderingpower', 2).advantage, rates);
  assert.equal(side('thunderingpower', 1).advantage, undefined);
  // The first mission: one collector, one geyser, a Priest who carries no crystals, and the keys
  // this AI has no use for dropped.
  assert.deepEqual(side('thewarbegins', 2).ai, {
    encircle: false,
    priestCollects: false,
    transports: 1,
    geysers: 1,
  });

  const rescue = missions.find((m) => m.id === 'totherescue')!;
  assert.deepEqual(rescue.timed, [{ at: 120, page: '@120' }]);
  assert.match(rescue.pages['@120']!.text, /^A message arrives from the governor/);
  assert.match(rescue.briefing, /Avert this crisis of confidence/); // the second page, "A1."
  // Buttons of the script: a reply leads to another page, a victory to the next mission.
  const power = missions.find((m) => m.id === 'thunderingpower')!;
  const note = power.pages['@500']!;
  assert.deepEqual(note.buttons, [
    { label: 'Reply', action: 'Tell', arg: 'Wife' },
    { label: 'Ignore', action: 'DoNothing', arg: '0' },
  ]);
  assert.match(power.pages.wife!.text, /^You send a response/);
  assert.deepEqual(power.pages.wife!.buttons, []);
  assert.deepEqual(
    power.pages.surrender!.buttons.map((b) => b.action),
    ['LeaveBattle', 'Tell', 'Tell'],
  );
  assert.deepEqual(power.pages.victorynote!.buttons.at(-1), {
    label: 'Next Mission',
    action: 'MissionBegin',
    arg: 'DissolvedAlliance',
  });
  assert.ok(missions.some((m) => m.id === 'dissolvedalliance'));
  // "[Ai2TempleHalf][Ai2PriestCaptured]": the original raises "ai2TempleHalfDead", which the first
  // name does not match, so the page comes only with the capture. It closes by itself in 15 s.
  const guard = missions.find((m) => m.id === 'guardmyback')!;
  assert.ok(guard.pages.ai2priestcaptured && !guard.pages.ai2templehalfdead);
  assert.deepEqual(guard.pages.ai2priestcaptured!.timeout, {
    seconds: 15,
    button: { label: '', action: 'DoNothing', arg: '0' },
  });
  // Run For It! starts its view on a cell of its own ([Init]).
  assert.deepEqual(missions.find((m) => m.id === 'runforit')!.view, [139, 88]);
});

test('an emptied number field starts with nothing; a missing one keeps the default', () => {
  const emptied = normalizeOptions({ storm: null, seed: null }, missions);
  assert.deepEqual([emptied.storm, emptied.seed], [0, 0]);
  const missing = normalizeOptions({}, missions);
  assert.deepEqual([missing.storm, missing.seed], [DEFAULT_OPTIONS.storm, DEFAULT_OPTIONS.seed]);
  assert.equal(normalizeOptions({ storm: 9e9 }, missions).storm, MAX_STORM);
  assert.equal(normalizeOptions({ difficulty: 'king' }, missions).difficulty, 'king');
  assert.equal(normalizeOptions({ difficulty: 'cheat' }, missions).difficulty, 'knight');
  // A level of before the nine ranks, as a browser may still remember it.
  assert.equal(normalizeOptions({ difficulty: 'hard' }, missions).difficulty, 'prince');
  assert.equal(normalizeOptions({ opponent: 'watch' }, missions).opponent, 'watch');
  assert.equal(normalizeOptions({ mapSize: 6, startGeysers: 7 }, missions).mapSize, 6);
  assert.equal(
    normalizeOptions({ mapSize: 6, startGeysers: 7 }, missions).startGeysers,
    DEFAULT_OPTIONS.startGeysers,
  );
  assert.equal(
    normalizeOptions({ geyserPlacement: 'traditional' }, missions).geyserPlacement,
    'traditional',
  );
  const sent = normalizeOptions({ injections: 300, injection: 2500 }, missions);
  assert.deepEqual([sent.injections, sent.injection], [300, 2500]);
  assert.equal(normalizeOptions({ injections: 7 }, missions).injections, 0);
  assert.equal(normalizeOptions({ sending: 'no' }, missions).sending, 'no');
  assert.equal(normalizeOptions({ sending: true }, missions).sending, 'yes');
  const pact = normalizeOptions({ alliances: 'no', breakable: 'maybe' }, missions);
  assert.deepEqual([pact.alliances, pact.breakable], ['no', 'no']);
});

test('a mission is the player against the computer, whoever the skirmish screen set', () => {
  assert.equal(opponentOf({ mode: 'mission', opponent: 'watch' }), 'ai');
  assert.equal(opponentOf({ mode: 'mission', opponent: 'idle' }), 'ai');
  assert.equal(opponentOf({ mode: 'skirmish', opponent: 'watch' }), 'watch');
  const world = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, opponent: 'watch' });
  assert.ok(!world.players.get(ME)!.ai);
  assert.ok(world.players.get(ENEMY)!.ai);
});

test('a first visit is in Ukrainian only for a browser that asks for it', () => {
  assert.equal(firstLanguage('uk', ['uk-UA', 'en-US']), 'uk');
  assert.equal(firstLanguage('uk', ['en-US', 'uk']), 'uk');
  assert.equal(firstLanguage('uk', ['de-DE', 'en']), 'en');
  assert.equal(firstLanguage('uk', []), 'en');
  // The English page is English by its address.
  assert.equal(firstLanguage('en', ['uk-UA']), 'en');
});
