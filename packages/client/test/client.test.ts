import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  AI_ALIGNMENTS,
  aiMove,
  ARM_BUILT,
  createAiMemory,
  discSpin,
  DRAW,
  giftsOf,
  HANDOUTS,
  homeIsland,
  loadDefs,
  REGROW_FRAMES,
  REGROW_TICKS,
  TPS,
  type Difficulty,
} from '@netstorm/sim';
import {
  encyclopediaOf,
  hotFeet,
  slimUnits,
  type Article,
  type Encyclopedia,
} from '../src/game/unit-data.js';
import {
  mapsOf,
  slimMaps,
  slimMissions,
  inOrderOf,
  translateMissions,
} from '../src/game/game-data.js';
import { reflow } from '../src/game/script-text.js';
import { nextEvent } from '../src/game/mission-events.js';
import { knowledgeOf } from '../src/game/knowledge.js';
import { burn, burners, rise, streaksOf, type Spark } from '../src/render/burning.js';
import { scatter, type Piece } from '../src/render/shrapnel.js';
import { createAlarm } from '../src/audio/alarm.js';
import { MUZZLES } from '../src/render/muzzles.js';
import {
  colourOf,
  isWorn,
  paint,
  paintOf,
  SIDE_COLOURS,
  sideName,
} from '../src/render/owner-colours.js';
import { createMatchWorld, createNetWorld, ENEMY, lineUp, ME, outcome } from '../src/game/setup.js';
import { codeOf, invitedTo, inviteTo, serverOf } from '../src/match/net.js';
import {
  DEFAULT_OPTIONS,
  MAX_STORM,
  normalizeOptions,
  opponentOf,
  settingsOf,
} from '../src/game/options.js';
import { contract } from '../src/ui/contracts.js';
import {
  FACING_FRAMES,
  GROUND_FRAMES,
  SKY,
  TEXTURES,
  bridgeSlot,
  fringeSlot,
  groundFrame,
  windowSwitched,
  parsePath,
  shoreFrame,
} from '../src/render/texture-selection.js';
import {
  cargoSlot,
  heading,
  launchSound,
  overlayOf,
  shadowOf,
  slotOf,
} from '../src/render/animations.js';
import { flyerSlot, clockSlots } from '../src/render/clock-frames.js';
import { struggleOf, signOn, type Struggle } from '../src/render/altar-frames.js';
import { shotFrame, type Gun } from '../src/render/gun-frames.js';
import { SHADOW_BASE, MEDALLION, SLOT_COUNTS, SPELL_TYPES } from '../src/render/slots.js';
import { noisesOf } from '../src/audio/noises.js';
import { altitude, bodyUp, hang, overhead, shade, spread } from '../src/render/flight.js';
import { FAST, Growth } from '../src/render/growth.js';
import { boltLines, makeBolt } from '../src/render/lightning.js';
import { blow, makeSmoke, puffColour } from '../src/render/smoke.js';
import { VisualStates } from '../src/render/presentation.js';
import {
  alongBarrel,
  nearSide,
  MISSILES,
  SPELL_BURSTS,
  type Burst,
  burstFrame,
  CAUGHT_BURST,
  DEATH_BURST,
  impactOf,
  missileSlot,
  missileSpeed,
} from '../src/render/effects.js';
import {
  createSounds,
  evened,
  loudness,
  sideOf,
  unitSound,
  type SoundIndex,
} from '../src/audio/sound.js';
import { Counter } from '../src/ui/counter.js';
import { glassPixels } from '../src/render/glass.js';
import { createHotkeys, hotkeyOf, knowledgeTable } from '../src/input/hotkeys.js';
import {
  anchorFor,
  createUiState,
  entityAt,
  fingerOn,
  placeable,
  type Tool,
} from '../src/input/ui-state.js';
import { describeEvent } from '../src/ui/messages.js';
import { setLocale } from '../src/paraglide/runtime.js';
import { hudModel } from '../src/ui/hud-model.js';
import { iconOf } from '../src/ui/icons.js';

const read = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`../../../data/${name}.json`, import.meta.url), 'utf8'));
const defs = loadDefs(read('units'));
const maps = slimMaps(read('maps'));
// A place with no map: the rectangular skirmish.
const bare = {
  geysers: [
    [70, 150],
    [110, 120],
  ] as [number, number][],
  islands: [],
  bridges: [],
  units: [],
};
const skirmish = () =>
  createMatchWorld(defs, { test: bare }, [], { ...DEFAULT_OPTIONS, mission: 'test' });
const missions = slimMissions(read('missions'), maps);

test('shipped data keeps the maps of the missions and the campaign briefings only', () => {
  assert.deepEqual(Object.keys(maps.thewarbegins!), ['islands', 'geysers', 'bridges', 'units']);
  // One map for each mission, its Easy and Hard files sharing the Normal one's.
  assert.deepEqual(
    Object.keys(mapsOf(missions, maps)).length,
    new Set(missions.map((m) => m.map)).size,
  );
  assert.deepEqual(maps.thewarbegins!.islands, [
    [17, 5, 6, 240],
    [3, 8, 7, 146],
  ]);
  assert.ok(maps.thewarbegins!.geysers.length > 0);
  const mission = missions.find((m) => m.id === 'thewarbegins')!;
  assert.equal(mission.title, 'The War Begins!');
  assert.equal(mission.enemy, 'The Jailer');
  assert.equal(mission.storm, 3000);
  assert.equal(mission.aiDelay, 6);
  // The title line is dropped and the original's hard line breaks are reflowed.
  assert.match(mission.briefing, /^"Darkness and tyranny/);
  assert.match(mission.briefing, /Lords of Darkness are now/);
  assert.match(mission.briefing, /\n--Lament of Light\n/);
  // "[Succeeded][BadTeamDead]" is one page by both names, and it completes the mission.
  assert.match(mission.pages.succeeded!.text, /Success/);
  assert.equal(mission.pages.badteamdead, mission.pages.succeeded);
  assert.ok(mission.pages.succeeded!.done);
  // The Easy and Hard files play on the Normal one's map; non-mission files are left out.
  assert.equal(missions.find((m) => m.id === 'thewarbeginseasy')?.map, 'thewarbegins');
  assert.ok(missions.every((m) => maps[m.map]));
});

test('verse keeps its lines, prose is joined, attributions stay apart', () => {
  const rescue = missions.find((m) => m.id === 'totherescue')!;
  assert.match(
    rescue.briefing,
    /^"For your friend and for devotion,\nCome up from the dusty ocean,\nand into the bleeding fray\."/,
  );
  assert.ok(!rescue.briefing.startsWith('To The Rescue')); // title differs in case only
  assert.equal(
    reflow('A wrapped \nline.  Two spaces.\n  --Captain X\n\nTheir souls\n--and yours'),
    'A wrapped line.  Two spaces.\n--Captain X\n\nTheir souls --and yours',
  );
});

test('reflow handles CRLF, blank lines with spaces and trailing spaces', () => {
  assert.equal(reflow('para one  \r\n \t\r\npara\r\ntwo \r\n'), 'para one\n\npara two');
  assert.equal(reflow('heir.  \n\nHis people'), 'heir.\n\nHis people');
  assert.equal(reflow(''), '');
});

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

test('the Production Window offers buildings and transports, not flyers', () => {
  assert.ok(placeable(defs.get('suncannon')!));
  assert.ok(placeable(defs.get('windbattery')!));
  assert.ok(placeable(defs.get('windwalker')!));
  assert.ok(placeable(defs.get('sunwalker')!));
  assert.ok(placeable(defs.get('sunballoon')!));
  assert.ok(!placeable(defs.get('sunflyer')!));
  assert.ok(!placeable(defs.get('geyser')!));
});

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

test('the Storm Power on the panel rolls to its new amount as on the recordings', () => {
  const counter = new Counter(3100);
  const seen: number[] = [];

  // A Golem's 400: one step of a hundred, 27 of ten, 30 of one, at 110 a second.
  for (let step = 0; step < 58; step++) {
    assert.ok(counter.advance(2700, 1000 / 110 + 1e-6));
    seen.push(counter.shown);
  }

  assert.deepEqual(
    [seen[0], seen[1], seen[27], seen[28], seen.at(-1)],
    [3000, 2990, 2730, 2729, 2700],
  );
  assert.equal(counter.advance(2700, 1000), false);
  // Upwards alike, however long the frame; never past the amount.
  assert.ok(counter.advance(2900, 5000));
  assert.equal(counter.shown, 2900);
});

test('Storm Power is yellow from 2000 down, red from 1000, and blinks five times when it is short', () => {
  const levels = [2001, 2000, 1001, 1000, 0].map((amount) => new Counter(amount).level);
  assert.deepEqual(levels, ['plenty', 'low', 'low', 'very low', 'very low']);

  const counter = new Counter(300);
  assert.equal(counter.out, false);
  counter.blink();
  let flips = 0;

  for (let ms = 0; ms < 2000; ms += 10) {
    flips += Number(counter.advance(300, 10));
  }

  assert.deepEqual([flips, counter.out, counter.shown], [10, false, 300]);
});

test('the glass of an invisible unit is half grey in its shape and clear everywhere', () => {
  const rgba = new Uint8ClampedArray([10, 20, 30, 255, 0, 0, 0, 0]);
  assert.deepEqual([...glassPixels(rgba)], [128, 128, 128, 0, 0, 0, 0, 0]);
});

test('the log speaks of the local player and hides the enemy routine', () => {
  const world = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  const view = world.view();
  const refused = describeEvent(view, ME, {
    tick: 1,
    what: 'rejected',
    who: ME,
    data: { cmd: 'build', err: 'no energy' },
  });
  assert.deepEqual(refused, { text: 'Будівництво: бракує енергії поруч', tone: 'bad' });
  assert.equal(
    describeEvent(view, ME, { tick: 1, what: 'build', who: ENEMY, data: { id: 9, type: 'x' } }),
    null,
  );
  assert.equal(
    describeEvent(view, ME, {
      tick: 1,
      what: 'destroyed',
      who: ENEMY,
      data: { id: 9, type: 'suncannon' },
    })?.text,
    'Знищено у ворога: Сонячна гармата',
  );
  const sacrifice = (who: number, victim: number, me = ME) =>
    describeEvent(view, me, {
      tick: 1,
      what: 'sacrifice',
      who,
      data: { victim, altar: 9, gift: 'storm' },
    });
  assert.match(sacrifice(ME, ENEMY)!.text, /^Ви принесли в жертву жерця/);
  assert.match(sacrifice(ENEMY, ME)!.text, /^Вашого жерця принесено в жертву/);
  assert.match(sacrifice(ENEMY, ME, 3)!.text, /у жертву принесено жерця/);
});

test('the interface has every message in English too, and speaks it once chosen', () => {
  const [uk, en] = ['uk', 'en'].map((locale) =>
    Object.keys(
      JSON.parse(readFileSync(new URL(`../messages/${locale}.json`, import.meta.url), 'utf8')),
    ),
  );
  assert.deepEqual(en, uk);
  const view = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS).view();
  const refused = {
    tick: 1,
    what: 'rejected',
    who: ME,
    data: { cmd: 'build', err: 'no energy' },
  } as const;

  try {
    setLocale('en', { reload: false });
    assert.equal(describeEvent(view, ME, refused)?.text, 'Build: not enough energy nearby');
  } finally {
    setLocale('uk', { reload: false });
  }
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

test('the ground of an island is laid in whole pictures of three cells by three', () => {
  const pictures = new Set<number>();

  for (let y = 0; y < 60; y += 3) {
    for (let x = 0; x < 60; x += 3) {
      const first = groundFrame(x, y);
      assert.equal((first - GROUND_FRAMES[0]!) % 9, 0);
      pictures.add(first);
      // Row by row, as they are numbered in isle.type.
      assert.deepEqual(
        [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => groundFrame(x + (i % 3), y + Math.floor(i / 3))),
        [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => first + i),
      );
    }
  }

  assert.deepEqual([...pictures].sort(), [47, 56, 65, 74]);
});

test('an island cell gets the rim frame of the sides the sky is on', () => {
  assert.equal(shoreFrame(0, 0, 3), undefined); // inland: grass
  assert.deepEqual(
    [0, 1, 5].map((pick) => shoreFrame(SKY.west, 0, pick)),
    [0, 1, 0],
  );
  assert.equal(shoreFrame(SKY.south, 0, 0), 21);
  assert.equal(shoreFrame(SKY.north | SKY.west, 0, 1), 31);
  // Ground all round and sky across the south-west corner: an inside corner.
  assert.equal(shoreFrame(0, SKY.south, 0), 17);
  // A spit one cell wide has no frame of its own: the nearest corner, with its rock face.
  assert.equal(shoreFrame(SKY.north | SKY.south | SKY.west, 0, 0), 16);
  assert.equal(shoreFrame(SKY.north | SKY.south | SKY.east | SKY.west, 0, 0), 16);
});

test('rock hangs under the southern rim, with windows where somebody lives', () => {
  const north = shoreFrame(SKY.north, 0, 0)!;
  const south = shoreFrame(SKY.south, 0, 0)!;
  const west = shoreFrame(SKY.south | SKY.west, 0, 0)!;
  const east = shoreFrame(SKY.south | SKY.east, 0, 0)!;
  // The two inside corners the sky is south of have a piece of their own, the northern ones none.
  const inside = [SKY.south, SKY.east, SKY.north, SKY.west].map((c) => shoreFrame(0, c, 0)!);
  assert.deepEqual(
    [north, south, west, east, ...inside].map((shore) => fringeSlot(shore, 0, true)),
    [undefined, 0, 39, 63, 81, 82, undefined, undefined],
  );

  const all = (shore: number, inhabited: boolean) =>
    [
      ...new Set(Array.from({ length: 100 }, (_, pick) => fringeSlot(shore, pick, inhabited)!)),
    ].sort((a, b) => a - b);
  // Nobody's island: bare rock. Somebody's: lit windows too, none of them dark at first.
  assert.deepEqual(all(south, false), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(all(west, true), [39, 40, 41, 43]);
  assert.deepEqual(
    all(south, true).slice(9),
    Array.from({ length: 15 }, (_, i) => 9 + 2 * i),
  );

  // A window is put out and lit again; bare rock has none.
  assert.deepEqual([9, 10, 37, 38, 41, 44, 68].map(windowSwitched), [10, 9, 38, 37, 42, 43, 67]);
  assert.deepEqual([0, 8, 39, 40, 63, 81, 82].map(windowSwitched), Array(7).fill(undefined));
});

test('the encyclopedia tells of every unit there is to know, the same in both languages', () => {
  const articles = read('encyclopedia') as (Article & { types: string[] })[];
  const translation = read('encyclopedia.uk') as Encyclopedia;
  const english = encyclopediaOf(articles);
  const ukrainian = encyclopediaOf(articles, translation);
  assert.deepEqual(Object.keys(translation).sort(), articles.map(({ types }) => types[0]!).sort());

  // The same headings and paragraphs, of the same lines.
  const shape = ({ text }: Article): (number | 'head')[] =>
    text.map((part) => (typeof part === 'string' ? part.split('\n').length : 'head'));

  for (const [type, article] of Object.entries(english)) {
    const ours = ukrainian[type]!;
    assert.deepEqual(Object.keys(ours).sort(), Object.keys(article).sort(), type);
    assert.notDeepEqual(ours.text, article.text, type);
    assert.deepEqual(shape(ours), shape(article), type);
    assert.ok(!/<|&\w+;/.test(JSON.stringify(article)), `${type}: markup left in`);
  }

  // The pages about the game as a whole have titles, the articles of the units have quotations.
  const pages = Object.keys(english).filter((type) => english[type]!.title);
  assert.deepEqual(pages.slice(0, 3), ['furies', 'stormpower', 'energy']);
  assert.ok(pages.includes('sacrifice') && pages.every((type) => !defs.has(type)));
  assert.ok(Object.values(english).every(({ title, quote }) => title || quote !== undefined));

  // The Knowledge of every Fury, every spell, and what is there from the start.
  const known = knowledgeTable(new Set()).flatMap(({ units }) => units.map(({ id }) => id));
  const spells = [...defs.values()].filter((def) => /[^ ] Spell$/.test(def.cls));
  const others = ['sunwalker', 'windvortex', 'rainvortex', 'thundervortex', 'outpost', 'altar'];
  const shops = ['sunfactory', 'windfactory', 'rainfactory', 'thunderfactory'];
  const flyers = ['sunflyer', 'windflyer', 'rainflyer', 'priest', 'geyser'];
  const told = [...known, ...spells.map((def) => def.id), ...others, ...shops, ...flyers];
  assert.ok(known.length > 20 && spells.length > 15);
  assert.deepEqual(
    told.filter((type) => !english[type.toLowerCase()]),
    [],
  );
});

test('the picture of a standing building is the whole of it, never a piece to lay over', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;
  // The area of a frame's picture: a PNG holds its width and height at bytes 16 and 20.
  const area = ([type, slot]: readonly [string, number]): number => {
    const path = manifest[type]?.['@']?.[slot];
    assert.ok(path, `${type}:${slot}`);
    const file = readFileSync(new URL(`../public/${path.split('#')[0]}`, import.meta.url));
    return file.readUInt32BE(16) * file.readUInt32BE(20);
  };
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };

  for (const [type, levels] of [
    ['sunfactory', 4],
    ['windfactory', 4],
    ['rainfactory', 4],
    ['thunderfactory', 4],
    ['windvortex', 1],
    ['rainvortex', 1],
    ['thundervortex', 1],
  ] as const) {
    const building = world.spawnBuilding(type, ME, 40, 40);

    for (let level = 0; level < levels; level++) {
      building.upgrades = level;
      const shown = new Set(
        Array.from({ length: 1600 }, (_, tick) => slotOf(building, tick, scene)!.join(':')),
      );
      const areas = [...shown].map((slot) => {
        const [kind, frame] = slot.split(':');
        return area([kind!, Number(frame)]);
      });
      assert.ok(Math.min(...areas) > 9000, `${type} ${level}: ${[...shown]} ${areas}`);
    }
  }
});

test('a gun is drawn whole at every moment of a fight, whichever way it aims', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;
  const sizes = new Map<string, number>();
  const areaOf = (slot: readonly [string, number]): number => {
    const key = slot.join(':');
    const path = manifest[slot[0]]?.['@']?.[slot[1]];
    assert.ok(path, `no picture of ${key}`);

    if (!sizes.has(key)) {
      const file = readFileSync(new URL(`../public/${path.split('#')[0]}`, import.meta.url));
      sizes.set(key, file.readUInt32BE(16) * file.readUInt32BE(20));
    }

    return sizes.get(key)!;
  };
  const guns = ['suncannon', 'thundercannon', 'raincannon', 'windarcher', 'sunarcher'];

  for (const type of [...guns, 'thunderarcher', 'sunaviary', 'windaviary', 'rainaviary']) {
    for (let way = 0; way < 20; way++) {
      const world = skirmish();
      const facing = (way % 4) as 0 | 1 | 2 | 3;
      const gun = world.spawnBuilding(type, ME, 60, 60, facing);
      // A Crossbow reaches 30° to each side of the way it faces.
      const angle = ((facing * 90 + (Math.floor(way / 4) - 2) * 13) * Math.PI) / 180;
      const foe = world.spawnBuilding(
        'sunblocker',
        ENEMY,
        60 + (type === 'windarcher' ? Math.round(9 * Math.sin(angle)) : [0, 8, 0, -8][facing]!),
        60 - (type === 'windarcher' ? Math.round(9 * Math.cos(angle)) : [8, 0, -8, 0][facing]!),
      );
      foe.hp = foe.hpMax;
      const scene = {
        world: world.view(),
        headings: new Map<number, number>(),
        aims: new Map<number, number>(),
        states: new VisualStates(),
        guns: new Map(),
        launches: new Map<number, number>(),
        struggles: new Map(),
      };
      const rest = areaOf(slotOf(gun, world.tick, scene)!);

      for (let i = 0; i < 100; i++) {
        world.step();
        const slot = slotOf(gun, world.tick, scene)!;
        assert.ok(areaOf(slot) > rest / 2, `${slot} is a piece of ${type}`);
        const over = overlayOf(gun, world.tick, world.view(), scene.guns);

        if (over) {
          areaOf(over);
        }
      }

      if (guns.includes(type)) {
        assert.notEqual(gun.target, null, `${type} ${way} fires at nobody`);
      }
    }
  }
});

test('every unit that faces a way has a frame for each of the four, in the shipped sprites', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;

  for (const [type, frames] of Object.entries(FACING_FRAMES)) {
    assert.equal(frames.length, 4, type);

    for (const [facing, [gif, frame]] of frames.entries()) {
      assert.ok(manifest[type]?.[gif]?.[frame], `${type} facing ${facing}`);
      assert.ok(TEXTURES.some(([key]) => key === `${type}:${facing}`));
    }
  }

  // A map's Ice Cannon looks the way its saved frame says: three frames to a facing.
  const world = createMatchWorld(
    defs,
    {
      test: { ...bare, islands: [[0, 5, 5, 1]], units: [['raincannon', 1, 100, 100, 7]] },
    },
    [],
    { ...DEFAULT_OPTIONS, mission: 'test' },
  );
  const cannon = world.buildingsOf(ME).find((b) => b.type === 'raincannon');
  assert.equal(cannon?.facing, 2);
});

test('a crystal or a captive flashes four times over its carrier and is not seen again', () => {
  for (const cargo of ['crystal', 'priest'] as const) {
    const shown = Array.from({ length: 100 }, (_, tick) => tick).filter((tick) =>
      cargoSlot(tick, cargo),
    );
    assert.deepEqual(shown, [0, 1, 4, 5, 8, 9, 12, 13]);
  }

  assert.deepEqual(cargoSlot(0, 'crystal'), ['nugget', 0]);
  assert.deepEqual(cargoSlot(0, 'priest'), ['priest', 18]);
  assert.deepEqual(cargoSlot(0, 'bombheal'), ['bombheal', 1]);
});

test('every Spell has its medallion', () => {
  const spells = [...defs.values()].filter(({ cls }) => cls.endsWith(' Spell')).map(({ id }) => id);
  assert.deepEqual([...SPELL_TYPES].sort(), spells.sort());
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;

  for (const spell of SPELL_TYPES) {
    assert.ok(parsePath(manifest[spell]!['@']![MEDALLION]!).offset, spell);
  }
});

test('animated entities show a slot of their type for the tick', () => {
  const manifest = read('../packages/client/public/data/sprites') as Record<
    string,
    Record<string, Record<string, string>>
  >;

  // Every slot the animations may ask for is shipped, with the offset of its picture.
  for (const [type, count] of Object.entries(SLOT_COUNTS)) {
    for (let slot = 0; slot < count; slot++) {
      // Some lines are blank frames, which have no picture: the Priest's 65th, the Altar's 15th,
      // four of the ring between Level 1 and Level 2, which no animation asks for, and the first
      // and the last of a sparkle.
      const blank =
        (type === 'priest' && slot === 64)
        || (type === 'altar' && slot === 14)
        || (type === 'flare' && (slot === 0 || slot === 6))
        || (type === 'dais' && slot >= 60 && slot < 64);
      assert.ok(blank || parsePath(manifest[type]!['@']![slot]!).offset, `${type} ${slot}`);
    }
  }

  // And so is every shadow, but for two frames that have none: a blank one of the Priest and the
  // 14th of the Wind Flyer.
  for (const [type, base] of Object.entries(SHADOW_BASE)) {
    for (let slot = 0; slot < SLOT_COUNTS[type]!; slot++) {
      const none = (type === 'priest' && slot === 64) || (type === 'windflyer' && slot === 13);
      assert.ok(none || manifest[type]!['@']![slot + base], `the shadow of ${type} ${slot}`);
    }
  }

  assert.deepEqual(parsePath('sprites/a/b.png#-5,-24'), {
    file: 'sprites/a/b.png',
    offset: [-5, -24],
  });
  assert.deepEqual(parsePath('sprites/a/b.png'), { file: 'sprites/a/b.png' });
  assert.deepEqual(
    [heading(0, -1), heading(1, 1), heading(-1, 0), heading(0, 0)],
    [0, 3, 6, undefined],
  );

  const world = skirmish();
  const headings = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const golem = world.spawnTransport('sunwalker', ME, 40, 40);
  // Standing, the Golem shows the default frame of its file; walking east, the frames of group C.
  assert.deepEqual(slotOf(golem, 3, headings), ['sunwalker', 5]);

  golem.path = [[golem.x + 1, golem.y]];

  // The walk starts on its first frame as it sets off, whatever the tick.
  assert.deepEqual(slotOf(golem, 3, headings), ['sunwalker', 2 * 8]);
  assert.deepEqual(slotOf(golem, 6, headings), ['sunwalker', 2 * 8 + 3]);

  golem.path = [];

  assert.deepEqual(slotOf(golem, 4, headings), ['sunwalker', 2 * 8]); // stands as it stopped
  // A full geyser is whole pictures, 0.03 s each; a spent one is its rock with a plume laid over
  // it, lower and slower with less than three quarters of its stock, and again from a half.
  const geyser = [...world.entities.values()].find((e) => e.kind === 'geyser')!;
  const view = world.view();
  assert.deepEqual(
    [slotOf(geyser, 18, headings), overlayOf(geyser, 18, view)],
    [['geyser', 60 % 17], null],
  );

  if (geyser.kind === 'geyser') {
    geyser.stock = world.geyserStock * 0.75;
    assert.deepEqual(
      [slotOf(geyser, 18, headings), overlayOf(geyser, 18, view)],
      [
        ['geyser', 49],
        ['geyser', 17 + (30 % 16)],
      ],
    );
    geyser.stock = world.geyserStock / 2;
    assert.deepEqual(overlayOf(geyser, 18, view), ['geyser', 33 + (20 % 16)]);
    // Between the steps too.
    assert.deepEqual(clockSlots(geyser, 18.95, view), {
      body: ['geyser', 49],
      over: ['geyser', 33 + (21 % 16)],
    });
    geyser.stock = 0;
    assert.deepEqual(
      [slotOf(geyser, 18, headings), overlayOf(geyser, 18, view)],
      [['geyser', 49], null],
    );
  }

  // A Wind Temple is a still picture with its whirl laid over it.
  const temple = world.templeOf(ME)!;
  assert.deepEqual(slotOf(temple, 14, headings), ['windvortex', 13]);
  assert.deepEqual(overlayOf(temple, 14, world.view()), ['windvortex', 17 % 13]);
  assert.equal(overlayOf(golem, 14, world.view()), null);
  // A Workshop stands whole, the first picture of its Level, and what changes on it goes over it:
  // in the Rain Workshop round and round, half a second each; in the Sun Workshop one of three, or
  // nothing, for eight seconds.
  const shops = (type: string, upgrades: number) => {
    const shop = world.spawnBuilding(type, ME, 30, 30);
    shop.upgrades = upgrades;
    return (tick: number) => {
      assert.deepEqual(slotOf(shop, tick, headings), [
        type,
        upgrades * (type === 'sunfactory' ? 4 : 3),
      ]);
      return overlayOf(shop, tick, world.view())?.[1] ?? null;
    };
  };
  const rain = shops('rainfactory', 1);
  assert.deepEqual([0, 4, 5, 10, 15].map(rain), [null, null, 4, 5, null]);
  const sun = Array.from({ length: 1600 }, (_, tick) => tick).map(shops('sunfactory', 2));
  assert.deepEqual(new Set(sun), new Set([null, 9, 10, 11]));
  assert.ok(sun.every((slot, tick) => tick % 80 === 0 || slot === sun[tick - 1]));
  // A Bulf has four headings: a step to the north-east shows the frames of east.
  const bulf = world.spawnTransport('bulf', ME, 41, 41);
  bulf.path = [[42, 40]];
  assert.deepEqual(slotOf(bulf, 2, headings), ['bulf', 8]);
  assert.deepEqual(slotOf(bulf, 4, headings), ['bulf', 8 + 2]);
  // A Thunder Cannon charges through frames 1 to 7, 0.5 s each, fires on 8 at 3.5 s and is back
  // at rest 0.125 s later (GunAnim.cpp).
  const cannon = world.spawnBuilding('thundercannon', ME, 60, 60, 1);
  assert.deepEqual(slotOf(cannon, 0, headings), ['thundercannon', 9]);
  cannon.target = golem.id;
  cannon.cooldown = 36;
  // The first six are only the light climbing its neck, over the gun at rest.
  assert.deepEqual(
    [1, 6, 26, 31, 36, 37].map((tick) => [
      slotOf(cannon, tick, headings)![1],
      overlayOf(cannon, tick, world.view(), headings.guns)?.[1] ?? null,
    ]),
    [
      [9, 10],
      [9, 11],
      [9, 15],
      [16, null],
      [17, null],
      [9, null],
    ],
  );
  // A Sun Tower is one picture, a Wind Tower one for each way it faces; both throw their shadows.
  const tower = slotOf(world.spawnBuilding('sunblocker', ME, 70, 60), 1, headings);
  assert.deepEqual(
    [tower, shadowOf(tower)],
    [
      ['sunblocker', 0],
      ['sunblocker', 2],
    ],
  );
  const facing = slotOf(world.spawnBuilding('windblocker', ME, 70, 70, 3), 1, headings);
  assert.deepEqual(
    [facing, shadowOf(facing)],
    [
      ['windblocker', 3],
      ['windblocker', 8],
    ],
  );
  // A Sun Cannon is built with its barrel flat. To turn, it lowers it, swings it round and raises
  // it again, 0.2 s a frame; it fires on its raised frame plus 24.
  const gun = world.spawnBuilding('suncannon', ME, 80, 80, 0);
  assert.deepEqual(slotOf(gun, 0, headings), ['suncannon', 16]);
  gun.target = cannon.id;
  gun.barrel = 1;
  gun.cooldown = 14;
  assert.deepEqual(
    [1, 2, 3, 5, 13, 14].map((tick) => slotOf(gun, tick, headings)![1]),
    [20, 20, 21, 8, 1, 1],
  );
  gun.cooldown = 50;
  assert.deepEqual(
    [15, 16].map((tick) => slotOf(gun, tick, headings)![1]),
    [25, 1],
  );
  // With nobody to shoot at, its cooldown counts till its next look for a target: that is no shot.
  gun.target = null;
  gun.cooldown = 60;
  assert.deepEqual(slotOf(gun, 17, headings), ['suncannon', 1]);
  // A Crossbow facing east turns, a bearing a tick, to the one of its uneven twenty nearest a target
  // to the north-east (52°); five frames to a bearing, +4 as it fires and back to +0 as it loads.
  const crossbow = world.spawnBuilding('windarcher', ME, 90, 80, 1);
  assert.deepEqual(slotOf(crossbow, 0, headings), ['windarcher', 25]);
  crossbow.target = world.spawnTransport('sunwalker', ENEMY, 101, 72).id;
  crossbow.barrel = 3; // where the simulation turns it
  assert.deepEqual(
    [1, 2, 3].map((tick) => slotOf(crossbow, tick, headings)![1]),
    [20, 15, 15],
  );
  crossbow.cooldown = 8;
  assert.deepEqual(
    [4, 5, 7, 11].map((tick) => slotOf(crossbow, tick, headings)![1]),
    [19, 18, 17, 15],
  );
  // A Bulf turns the shorter way round its 24 frames: from east to north, anticlockwise, which has
  // pictures of its own.
  bulf.path = [[bulf.x, bulf.y - 1]];
  assert.deepEqual(
    [1, 2].map((tick) => slotOf(bulf, tick, headings)),
    [
      ['bulf', 56 + 5],
      ['bulf', 56 + 4],
    ],
  );
  // Struck down, a Priest floats: the twelve frames after his walking ones, in a golden ring.
  const fallen = world.priestOf(ENEMY)!;
  fallen.state = 'down';
  assert.deepEqual(slotOf(fallen, 14, headings), ['priest', 65 + 2]);
  assert.deepEqual(overlayOf(fallen, 14, world.view()), ['forcefield', 17]);
  fallen.state = 'normal';
  assert.equal(overlayOf(fallen, 14, world.view()), null);
  // So he does with no ground under him.
  const adrift = { ...fallen, x: 2, y: 2 };
  assert.deepEqual(slotOf(adrift, 14, headings), ['priest', 65 + 2]);
  assert.deepEqual(overlayOf(adrift, 14, world.view()), ['forcefield', 17]);
  // A shadow is the slot of the same frame past the frame lines of the file.
  assert.deepEqual(shadowOf(['sunwalker', 5]), ['sunwalker', 66 + 5]);
  assert.equal(shadowOf(['thundercannon', 0]), null);
  // A Disc Thrower lays its arm over its base. A spring spins it round from where it stands; for
  // the half turn before the throw and after it, the arm is flung out (slots 16 to 31).
  const thrower = world.spawnBuilding('sunarcher', ME, 50, 70);
  const guns = new Map();
  assert.deepEqual(
    [slotOf(thrower, 0, headings), overlayOf(thrower, 0, world.view(), guns)],
    [['sunarcher', 32], null],
  );
  thrower.target = world.spawnBuilding('sunblocker', ENEMY, 60, 70).id; // due east
  thrower.cooldown = 74;
  const spin = discSpin(ARM_BUILT, 0);
  thrower.barrel = spin.rest;
  const at = (seconds: number) =>
    overlayOf(thrower, 1 + Math.round(seconds * 10), world.view(), guns)![1];
  assert.equal(at(0), 0);
  assert.ok(at(spin.throw) >= 16);
  assert.equal(at(spin.end + 1), spin.rest);
  // An Altar shows the runes warded on its ring and the captive between its horns.
  const altar = world.buildingsOf(ME).find((b) => b.type === 'altar')!;
  assert.deepEqual(
    [slotOf(altar, 0, headings), overlayOf(altar, 0, world.view())],
    [
      ['dais', 3],
      ['altar', 0],
    ],
  );
  const captive = world.priestOf(ENEMY)!;
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  captive.runes = 2;
  assert.deepEqual(
    [slotOf(altar, 5, headings), overlayOf(altar, 5, world.view())],
    [
      ['dais', 15],
      ['altar', 1],
    ],
  );
  // The third rune: the stairs of the second fall in 1 s while the Priest walks to his place; there
  // he calls the Fury for 1.9 s, and then the sign grows for 10 s while he chants.
  const chant = () => slotOf(world.priestOf(ME)!, 5, headings)![1] - (77 + 2 * 18);
  const warding = (ticks: number) => {
    captive.runeTimer = ticks;
    const frame = chant();
    return [signOn(altar, world.view()), slotOf(altar, 5, headings)![1], frame >= 0 && frame < 18];
  };
  const sign = { slot: ['rune', 2], at: [-11, -1] };
  const warder = world.priestOf(ME)!;
  [warder.x, warder.y] = [altar.x + 6, altar.y + 6];
  assert.deepEqual(warding(0), [null, 15, false]);
  assert.deepEqual(warding(9), [null, 24, false]);
  assert.deepEqual(warding(10), [null, 25, false]);
  assert.deepEqual(warding(11), [null, 25, true]);
  assert.deepEqual(warding(28), [null, 25, true]);
  assert.deepEqual(warding(29), [{ ...sign, share: 0 }, 25, true]);
  assert.deepEqual(warding(79), [{ ...sign, share: 0.5 }, 25, true]);
  // The chant runs through its 18 frames of 0.08 s, and then from the fifth on; a beam is heard at
  // the fifteenth, every time.
  assert.deepEqual(
    [11, 14, 18, 24, 25, 26].map((ticks) => {
      captive.runeTimer = ticks;
      return chant();
    }),
    [1, 5, 10, 17, 4, 6],
  );
  assert.deepEqual(
    Array.from({ length: 50 }, (_, i) => i + 11).filter((ticks) => {
      captive.runeTimer = ticks;
      return noisesOf(warder, 5, world.view(), new Map(), new Map()).includes('beamover03');
    }),
    [22, 33, 44, 55],
  );
  // Away from the Altar he does not chant, and the sign waits for him half grown.
  warder.x = altar.x - 3;
  assert.deepEqual(warding(79), [{ ...sign, share: 0.5 }, 25, false]);
  // With the last rune warded the horns burn away, 0.12 s a frame, over a ring alight without them,
  // and the Priest chants no more.
  const burning = (ticks: number) => {
    captive.runes = 5;
    captive.runeTimer = ticks;
    return [slotOf(altar, 5, headings), overlayOf(altar, 5, world.view())];
  };
  assert.deepEqual(burning(0), [
    ['dais', 176],
    ['altar', 16],
  ]);
  assert.deepEqual(burning(12), [
    ['dais', 178],
    ['altar', 26],
  ]);
  assert.deepEqual(burning(87), [
    ['dais', 178],
    ['altar', 88],
  ]);
  assert.notEqual(slotOf(world.priestOf(ME)!, 5, headings)![1], 77 + 4 * 18 + 5);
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

test('missiles point the way they fly, and effects are runs of shipped slots', () => {
  // The Crossbow's bolt has twenty bearings from north: east is the fifth, south the tenth.
  assert.deepEqual(
    [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ].map(([dx, dy]) => missileSlot('windarcher', dx!, dy!, 0)),
    [0, 5, 10, 15],
  );
  // The Thunder Cannon's has four, with three frames to each.
  assert.deepEqual(
    [0, 1, 2, 3].map((tick) => missileSlot('thundercannon', 1, 0, tick)),
    [3, 4, 5, 3],
  );
  assert.equal(missileSlot('sunarcher', -3, 2, 7), 0);
  assert.deepEqual(['windarcher', 'sunarcher', 'raincannon'].map(missileSpeed), [35, 35, 20]);
  // A Whirligig's bomb has one bearing and tumbles through six frames, then blasts.
  assert.deepEqual(
    [4, 5, 6].map((tick) => missileSlot('sunflyer', 0, 1, tick)),
    [4, 5, 0],
  );
  const { first, frames } = MISSILES.sunflyer!.blast!;
  assert.deepEqual([first, frames], [6, 17]);
  // A unit goes up in the second large explosion; an Ice Cannon's shot lands with a kaboom.
  assert.equal(DEATH_BURST.first, 35);
  assert.deepEqual(
    ['raincannon', 'windarcher'].map((s) => impactOf(s).first),
    [58, 66],
  );

  const runs = [
    ...Object.values(MISSILES).flatMap((m) => (m.blast ? [m.blast] : [])),
    ...Object.values(MISSILES).map((m) => ({
      type: m.type,
      first: 0,
      frames: m.bearings * m.frames,
    })),
    DEATH_BURST,
    CAUGHT_BURST,
    ...Object.values(SPELL_BURSTS).flatMap((b) =>
      [b.each, b.here].filter((run) => run !== undefined),
    ),
  ];

  for (const run of runs) {
    assert.ok(run.first + run.frames <= SLOT_COUNTS[run.type]!, run.type);
  }
});

test('an explosion keeps the pace of the original, whatever the rate of the screen', () => {
  const lasts = (run: Burst) => {
    const seconds = run.seconds;
    let shown = 0;

    while (burstFrame(run, seconds, shown * seconds) !== null) {
      shown++;
    }

    return Math.round(shown * seconds * 100) / 100;
  };
  // Timed in a recording at 15 frames a second: about 1 s for a unit, 0,55 s for a shell.
  assert.deepEqual([DEATH_BURST, CAUGHT_BURST].map(lasts), [0.92, 0.44]);
  assert.deepEqual(
    [0, 0.039, 0.04, 0.1, 0.91, 0.92].map((at) => burstFrame(DEATH_BURST, 0.04, at)),
    [0, 0, 1, 2, 22, null],
  );
  // The mark of a Graviton plays back to its first frame; one before its start shows the first.
  const mark = SPELL_BURSTS.bombgraviton!.each!;
  assert.deepEqual(
    [-0.02, 0.45, 0.5, 0.95, 1].map((at) => burstFrame(mark, 0.05, at)),
    [0, 9, 9, 0, null],
  );
});

test('a cell of bridge shows the frame of the sides it joins on', () => {
  // A straight north-south cell (the letter J of bridge.type): whole, cracked and hard.
  assert.deepEqual(
    (['whole', 'cracked', 'hard'] as const).map((strength) => bridgeSlot(5, strength, 1)),
    [35, 37, 40],
  );
  // One cell in five takes the second frame of its letter, and keeps it when it cracks.
  assert.deepEqual([bridgeSlot(7, 'whole', 0), bridgeSlot(7, 'cracked', 0)], [4, 6]);
  assert.deepEqual([bridgeSlot(7, 'whole', 3), bridgeSlot(7, 'cracked', 3)], [3, 5]);
  // A corner, a cross, a stump that hangs on its western neighbour.
  assert.deepEqual(
    [3, 15, 8].map((links) => bridgeSlot(links, 'whole', 1)),
    [32, 0, 50],
  );
  // Bridge laid without a piece joins on every side.
  assert.equal(bridgeSlot(0, 'whole', 1), 0);
});

test('the captive struggles now and then, and the guns are heard to charge and to spin', () => {
  const world = skirmish();
  const view = world.view();
  const altar = world.spawnBuilding('altar', ME, 100, 100);
  const captive = world.priestOf(ENEMY)!;
  const struggles = new Map<number, Struggle>();
  let chance = 0.9;
  const show = (tick: number) => {
    struggleOf(struggles, altar, tick, view, () => chance);
    return overlayOf(altar, tick, view, new Map(), struggles)![1];
  };
  assert.equal(show(0), 0);
  captive.state = 'chained';
  captive.chainedAt = altar.id;
  // Still for 3 s, then forward through 13 frames of 0.08 s, and still again.
  assert.deepEqual([0, 29, 30, 31, 35, 39, 40, 41, 50].map(show), [1, 1, 1, 2, 7, 12, 13, 1, 1]);
  // The next is due 3 to 5 s after that began; two in five run backward.
  assert.equal(struggles.get(altar.id)!.next, 30 + 48);
  chance = 0;
  assert.deepEqual([77, 78, 79, 88, 89].map(show), [1, 13, 12, 1, 1]);
  const heard = (tick: number) => noisesOf(altar, tick, view, new Map(), struggles);
  assert.equal(heard(107).length, 0);
  assert.match(heard(108).join(' '), /^chainrattle2[3-7] prieststrugglefade0[1-3]$/);
  // The Furies at him, or gone: no struggle.
  captive.chainedAt = null;
  assert.equal(show(200), 0);
  assert.equal(struggles.size, 0);

  // A Thunder Cannon growls 1 s into its charge and roars at 3 s, half a second before the shot.
  const cannon = world.spawnBuilding('thundercannon', ME, 50, 80);
  const gun: Gun = {
    tick: 0,
    cooldown: 0,
    barrel: -1,
    fired: 100,
    turn: null,
    spin: null,
  };
  const over = (b: typeof cannon, from: number, until: number) =>
    Array.from({ length: until - from }, (_, i) => from + i).flatMap((tick) =>
      noisesOf(b, tick, view, new Map([[b.id, gun]]), struggles).map((name) => [tick, name]),
    );
  assert.deepEqual(over(cannon, 90, 200), [
    [110, 'thundercannongrowl'],
    [130, 'thundercannonroar'],
  ]);

  // A Disc Thrower's arm whooshes round, faster and faster, until its spring is let go; the disc
  // leaves after that.
  const thrower = world.spawnBuilding('sunarcher', ME, 50, 70);
  const spin = discSpin(ARM_BUILT, 90);
  gun.spin = { from: ARM_BUILT, bearing: 90, start: 0, throw: spin.throw * 10, end: spin.end * 10 };
  const spun = over(thrower, 0, 200);
  const sprung = spun.filter(([, name]) => name === 'sasprung');
  assert.equal(sprung.length, 1);
  assert.ok(Number(sprung[0]![0]) < gun.spin.throw);
  const before = spun.filter(([tick]) => tick! < sprung[0]![0]!);
  assert.deepEqual(new Set(before.map(([, name]) => name)), new Set(['sundiscthrowerwhoosh']));
  assert.ok(before.length >= 3);

  // Every sound named here is shipped.
  const { files } = read('../packages/client/public/data/sounds') as SoundIndex;

  for (const name of [
    ...Array.from({ length: 5 }, (_, i) => `chainrattle${23 + i}`),
    ...Array.from({ length: 3 }, (_, i) => `prieststrugglefade0${1 + i}`),
    ...Array.from({ length: 9 }, (_, i) => `sundiscthrowerratchet0${1 + i}`),
    ...['thundercannongrowl', 'thundercannonroar', 'sasprung', 'sarachet', 'beamover03'],
    ...['sundiscthrowerwhoosh', 'priestfall', 'priestforcefield', 'unitlost', 'crabsteal'],
    ...['getpiece', 'button', 'safired'],
  ]) {
    assert.ok(files[name], name);
  }
});

test('units sound as their .type files say, and every sound named is shipped', () => {
  const index = read('../packages/client/public/data/sounds') as SoundIndex;
  assert.equal(unitSound(index, 'suncannon', 'fire'), 'suncannonfire');
  assert.equal(unitSound(index, 'sunwalker', 'drop'), 'golemdrop');
  assert.equal(unitSound(index, 'bombheal', 'active'), 'healget');
  assert.equal(unitSound(index, 'sunblocker', 'fire'), undefined);
  // "thunderCannon-1000.wav" is the Thunder Cannon's shot, ten decibels down.
  assert.deepEqual(index.files.thundercannon, ['sounds/thundercannon.mp3', 0.316]);
  // On a screen 640 by 480 a sound is ten decibels down at the side of it, a quarter of that
  // halfway, and gone 40 pixels beyond it, or 30 above and below.
  const half = { x: 320, y: 240 };
  const heard = [
    [0, 0],
    [160, 0],
    [0, -160],
    [320, 0],
    [360, 0],
    [361, 0],
    [0, 270],
    [0, 271],
  ].map(([x, y]) => 20 * Math.log10(loudness({ x: x!, y: y! }, half)));
  assert.deepEqual(
    heard.map((db) => Math.round(db * 10) / 10),
    [0, -2.5, -2.5, -10, -12.7, -Infinity, -7.1, -Infinity],
  );

  // It comes from its side: the far ear loses 25 decibels halfway to the edge and all at the edge,
  // and the near one hears it as from the middle. What each ear gets from a StereoPanner:
  const ears = (dx: number) => {
    const side = sideOf(dx, 320);
    const turn = ((side + 1) * Math.PI) / 4;
    return [Math.cos(turn), Math.sin(turn)].map((ear) =>
      Math.round(20 * Math.log10((ear * evened(side)) / Math.SQRT1_2)),
    );
  };

  assert.deepEqual([0, 160, -160, 320, 900].map(ears), [
    [0, 0],
    [-25, 0],
    [0, -25],
    [-100, 0],
    [-100, 0],
  ]);
  assert.equal(sideOf(100, 0), 0);
  const named = Object.values(index.units).flatMap((sounds) => Object.values(sounds));

  for (const name of [
    ...named,
    'explosion',
    'thundercrack',
    'icecannonimpact4',
    'droppiece',
    'builddone',
    'select',
    'rotatepiece',
    'distantwindquiet',
    'thunderquietdistant',
    'eaglescream',
    'whale',
  ]) {
    const file = index.files[name!];
    assert.ok(file && existsSync(new URL(`../public/${file[0]}`, import.meta.url)), name);
  }
});

test('a far-off sound comes ten seconds into the battle and every two minutes, the thunder with a flash', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sounds = createSounds(read('../packages/client/public/data/sounds') as SoundIndex);
  const heard: [string | undefined, number | undefined][] = [];
  let flashes = 0;
  sounds.play = (name, _at, from) => void heard.push([name, from]);
  sounds.thundered = () => void flashes++;
  const chance = t.mock.method(Math, 'random', () => 0);
  sounds.ambience(true);
  t.mock.timers.tick(9999);
  assert.equal(heard.length, 0);
  t.mock.timers.tick(1);
  assert.deepEqual(heard, [['thunderquietdistant', undefined]]);
  assert.equal(flashes, 1);

  // The sound turned off and on again does not start its clock anew.
  t.mock.timers.tick(60_000);
  sounds.ambience(true);
  chance.mock.mockImplementation(() => 0.99);
  t.mock.timers.tick(60_000);
  assert.equal(heard.at(-1)![0], 'whale');
  assert.ok(heard.at(-1)![1]! > 0.9, 'from the right');
  assert.equal(flashes, 1);

  sounds.ambience(false);
  t.mock.timers.tick(600_000);
  assert.equal(heard.length, 2);
});

test('the units shipped to the browser are the units of the simulation, field for field', () => {
  const raw: unknown = JSON.parse(
    readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8'),
  );
  assert.deepEqual(loadDefs(slimUnits(raw)), loadDefs(raw));
});

test('the hot spot of a unit is read whichever way its .type file spells it', () => {
  const raw = [
    { id: 'rainBattery', hotFootRatioX: 0.5, hotFootRatioY: 0.4 },
    { id: 'windaviary', hotfootratiox: 0.5, hotfootratioy: 0.625 },
    { id: 'sunAviary', hotfootRatioX: 0, hotfootRatioY: 0.27 },
    { id: 'sunCannon', hotFootRatioY: 0.625 },
    { id: 'priest' },
  ];
  const feet = hotFeet(raw);
  assert.deepEqual(feet.get('rainbattery'), [0.5, 0.4]);
  assert.deepEqual(feet.get('windaviary'), [0.5, 0.625]);
  assert.deepEqual(feet.get('sunaviary'), [0, 0.27]);
  assert.deepEqual(feet.get('suncannon'), [0, 0.625]);
  assert.equal(feet.has('priest'), false);
  // What is shipped to the browser keeps them, under one spelling.
  assert.deepEqual(hotFeet(slimUnits(raw)), feet);
});

/** An orange of the rim, a plank colour that is not a rail colour, and a grey rail. */
const pixels = () => new Uint8ClampedArray([185, 123, 71, 255, 178, 103, 54, 255, 82, 90, 99, 255]);

test('rims and bridge rails take the colour of their side; other pictures keep theirs', () => {
  assert.equal(paintOf('shore:wind:3'), 'rim');
  assert.equal(paintOf('slot:bridge:41'), 'rail');
  assert.equal(paintOf('slot:bridgeconnector:2'), 'cloth');
  assert.equal(paintOf('slot:suntower:0'), null);
  const rim = pixels();
  paint(rim, 'rim', 'red');
  assert.deepEqual(Array.from(rim.slice(0, 3)), [119, 9, 9]);
  const rail = pixels();
  paint(rail, 'rail', 'blue');
  // On a bridge the plank keeps its orange, the rail turns blue.
  assert.deepEqual([...rail], [185, 123, 71, 255, 178, 103, 54, 255, 68, 105, 134, 255]);
});

test('every side has a colour of its own, by its number and not by who it is with', () => {
  assert.deepEqual([1, 2, 3, 4].map(colourOf), ['blue', 'red', 'white', 'green']);
  assert.equal(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(colourOf)).size, 8);
  const rims = SIDE_COLOURS.map((colour) => {
    const rim = pixels();
    paint(rim, 'rim', colour);
    return rim.slice(0, 3).join();
  });
  assert.equal(new Set(rims).size, SIDE_COLOURS.length);
});

test('what a unit wears turns the colour of its side, and a gun wears none', () => {
  assert.equal(paintOf('slot:sunwalker:3'), 'cloth');
  assert.equal(paintOf('slot:windballoon:0'), 'airship');
  assert.equal(paintOf('slot:suncannon:0'), null);
  assert.equal(paintOf('ground:neutral:0'), null);
  // A grey of a Priest's robe, and the brown of the skin beside it.
  const robe = () => new Uint8ClampedArray([0x52, 0x52, 0x6b, 255, 0xc1, 0x87, 0x50, 255]);
  const red = robe();
  paint(red, 'cloth', 'red');
  assert.deepEqual([...red], [0xc9, 0x9b, 0x8d, 255, 0xc1, 0x87, 0x50, 255]);
  assert.ok(isWorn(robe(), 'cloth'));
  assert.ok(!isWorn(new Uint8ClampedArray([0xc1, 0x87, 0x50, 255]), 'cloth'));
});

test('the HUD is built as plain data from the world and the tool in hand', () => {
  const world = createMatchWorld(defs, maps, missions, DEFAULT_OPTIONS);
  const ui = createUiState();
  const atlas = {
    atlases: ['atlas.png'],
    frames: {
      'suncannon:1': [0, 10, 20, 44, 41],
      'slot:sunarcher:32': [0, 0, 0, 39, 26, -42, -25],
      'slot:sunarcher:0': [0, 50, 0, 20, 14, -27, -33],
    },
  };
  const player = world.players.get(ME)!;
  player.storm = 300;
  player.hand = [{ piece: 1, age: 0 }];
  const model = hudModel(world.view(), ME, ui, atlas);
  assert.equal(model.slots.length, world.bridgeSlots);
  assert.deepEqual(
    model.slots.map((slot) => slot.piece !== null),
    [true, false, false, false, false, false],
  );
  assert.ok(model.slots[0]!.cracked);
  // The Production Window holds what something makes: the Temple's Golem, not the Sun Cannon
  // the player knows but has no Workshop for. The Golem is too dear at 300 Storm Power.
  ui.tool = { kind: 'build', type: 'sunwalker' };
  const units = hudModel(world.view(), ME, ui, atlas).units;
  assert.ok(!units.some((card) => card.id === 'suncannon'));
  const golem = units.find((card) => card.id === 'sunwalker');
  // "Energy to Build": a Golem needs one of any.
  assert.deepEqual(golem?.energy, ['sun']);
  assert.deepEqual(
    [golem?.poor, golem?.short, golem?.active, golem?.facing],
    [true, true, true, null],
  );
  // The Temple, selected: its owner's side and a full health bar.
  ui.selected = world.templeOf(ME)!.id;
  const selected = hudModel(world.view(), ME, ui, atlas).selected!;
  assert.deepEqual(
    [selected.owner?.side, selected.hp?.band, selected.hp?.share],
    ['own', 'high', 1],
  );
  // A unit's icon is cut out of the atlas, enlarged by whole steps only.
  assert.deepEqual(iconOf(atlas, 'suncannon', 40), {
    width: 44,
    height: 41,
    layers: [
      {
        left: 0,
        top: 0,
        width: 44,
        height: 41,
        background: 'url(atlas.png) -10px -20px',
      },
    ],
    scale: 40 / 44,
  });
  // The Sun Disc Thrower is its base with the thrower laid over it about their hot spot.
  assert.deepEqual(
    iconOf(atlas, 'sunarcher', 40)?.layers.map((l) => [l.left, l.top]),
    [
      [0, 8],
      [15, 0],
    ],
  );
  assert.deepEqual(
    [iconOf(atlas, 'sunarcher', 40)?.width, iconOf(atlas, 'sunarcher', 40)?.height],
    [39, 34],
  );
  assert.equal(iconOf(atlas, 'nosuchunit', 40), null);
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

test('a component missing a function its contract promises fails at mount', () => {
  const hud = { update() {}, addLog() {}, showPage() {} };
  assert.throws(
    () => contract('Hud', hud as never, ['update', 'addLog', 'showPage', 'hidePage']),
    /Hud\.svelte does not export hidePage\(\)/,
  );
  assert.equal(contract('Hud', hud, ['update', 'addLog']), hud);
});

test('a translation replaces the texts and button labels of a mission and nothing else', () => {
  const translation = {
    thunderingpower: {
      title: 'Міць Грому',
      sections: { '@500': 'Записка від Маркіза.' },
      buttons: { Reply: 'Відповісти' },
    },
  };
  const ours = slimMissions(translateMissions(read('missions'), translation), maps);
  const power = ours.find((m) => m.id === 'thunderingpower')!;
  const original = missions.find((m) => m.id === 'thunderingpower')!;
  assert.equal(power.title, 'Міць Грому');
  const note = power.pages['@500']!;
  assert.equal(note.text, 'Записка від Маркіза.');
  assert.deepEqual(
    note.buttons.map((b) => [b.label, b.action, b.arg]),
    [
      ['Відповісти', 'Tell', 'Wife'],
      ['Ignore', 'DoNothing', '0'],
    ],
  );
  // What is not translated stays English; how the mission plays does not change.
  assert.equal(power.pages.wife!.text, original.pages.wife!.text);
  assert.deepEqual([power.timed, power.sides], [original.timed, original.sides]);
  assert.equal(ours.length, missions.length);
  // Listed as the original lists them, whatever the translated titles.
  assert.deepEqual(
    inOrderOf(missions, [...ours].reverse()).map((m) => m.id),
    missions.map((m) => m.id),
  );
});

test('a translation names the enemies of a mission', () => {
  const translation = { thewarbegins: { names: { aiName: 'Тюремник' } } };
  const ours = slimMissions(translateMissions(read('missions'), translation), maps);
  assert.equal(ours.find((m) => m.id === 'thewarbegins')!.enemy, 'Тюремник');
});

test('the Knowledge of a mission is what its header gives the player, lowest level first', () => {
  const first = missions.find((m) => m.id === 'thewarbegins')!;
  assert.deepEqual(
    knowledgeOf(defs, first, 'wind')
      .map((k) => k.def.id)
      .sort(),
    ['rainbattery', 'sunaviary', 'suncannon', 'sunwalker'],
  );
  assert.ok(
    knowledgeOf(defs, first, 'wind').every(
      (k, i, all) => i === 0 || all[i - 1]!.def.level <= k.def.level,
    ),
  );
  assert.equal(
    knowledgeOf(defs, first, 'wind').find((k) => k.def.id === 'sunwalker')!.kind,
    'Транспорт',
  );
  // Without a mission the Fury's skirmish units are known.
  assert.ok(knowledgeOf(defs, undefined, 'thunder').some((k) => k.def.id === 'thundercannon'));
});

test('a unit burns below half its hit points, with a streak more for each tenth lost', () => {
  assert.deepEqual(
    [100, 50, 49, 40, 39, 10, 9, 1, 0].map((hp) => streaksOf(hp, 100)),
    [0, 0, 2, 2, 3, 5, 6, 6, 0],
  );
  // slimUnits keeps the field the client reads it from.
  const raw = JSON.parse(
    readFileSync(new URL('../../../data/units.json', import.meta.url), 'utf8'),
  );
  const fire = burners(slimUnits(raw));
  assert.ok(fire.has('suncannon') && fire.has('bulf') && !fire.has('sunwalker'));

  // An anchor throws a spark when the dice allow; a spark rises and dies within 0.9 s.
  const sparks: Spark[] = [];
  burn(sparks, [[3, 4]], 10, 20, 1, () => 0);
  assert.deepEqual(sparks, [{ x: 13, y: 24, life: 4 }]);
  rise(sparks, 1);
  assert.deepEqual(sparks, [{ x: 13, y: 22, life: 3 }]);
  rise(sparks, 3);
  assert.deepEqual(sparks, []);
});

test('a destroyed unit breaks into its pixels, which fly out, fall and are gone in 0.55 s', () => {
  const pieces: Piece[] = [{ x: 0, y: 0, vx: 1, vy: -14, fall: 6, life: 3, colour: 0 }];
  scatter(pieces, 1);
  assert.deepEqual(pieces, [{ x: 1, y: -14, vx: 1, vy: -8, fall: 6, life: 2, colour: 0 }]);
  scatter(pieces, 2);
  assert.deepEqual(pieces, []);
});

test('an alarm sounds when units are hit on their home island, at most once in thirty seconds', () => {
  const world = skirmish();
  const alarm = createAlarm(world.view());
  const home = homeIsland(world.view(), ME);
  const temple = world.templeOf(ME)!;
  assert.ok(home.has(world.at(temple.x, temple.y)) && home.size > 100);
  assert.equal(alarm(ME), false);
  temple.hp -= 10;
  assert.equal(alarm(ME), true);
  temple.hp -= 10;
  world.tick += 10;
  assert.equal(alarm(ME), false);
  temple.hp -= 10;
  world.tick += 30 * 10;
  assert.equal(alarm(ME), true);
});

test('a missile leaves from the launch point of the frame its gun fires on', () => {
  const world = skirmish();
  const guns = new Map();
  const at = (type: string, facing: 0 | 1 | 2 | 3) => {
    const b = world.spawnBuilding(type, ME, 60, 60, facing);
    return MUZZLES[type]![shotFrame(b, guns)!];
  };
  // A Sun Cannon facing east fires on slot 27, from the end of its barrel (_shapes.shp).
  assert.deepEqual(at('suncannon', 1), [-8, -25]);
  // A Thunder Cannon facing north fires on its eighth frame, from high up its barrel.
  assert.deepEqual(at('thundercannon', 0), [-21, -85]);
  assert.equal(MUZZLES.sunarcher!.length, 33);
});

test('a Whirlibase lights its windows, opens under the Whirligig and closes behind it', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const base = world.spawnBuilding('sunaviary', ME, 60, 60);
  const show = (tick: number, cooldown: number) => {
    base.cooldown = cooldown;
    return [slotOf(base, tick, scene)![1], overlayOf(base, tick, world.view())?.[1] ?? null];
  };
  assert.deepEqual(show(0, 0), [0, null]);
  // Six seconds of windows, up and down through 27 to 30, a frame every 0.2 s.
  assert.deepEqual(
    [1, 2, 4, 6, 8, 10, 12].map((ticks) => show(ticks, ticks)[0]),
    [28, 29, 30, 29, 28, 27, 28],
  );
  // Then the Whirligig rises, and the dome opens under it.
  assert.deepEqual(show(60, 60), [3, 12]);
  assert.deepEqual(show(74, 74), [10, 19]);
  assert.deepEqual(show(89, 89), [10, 26]);
  // It sounds as it starts and each time the windows go dark, six times in all.
  assert.deepEqual(
    Array.from({ length: 90 }, (_, i) => i + 1).filter((cooldown) => {
      base.cooldown = cooldown;
      return launchSound(base) === 'apstart';
    }),
    [1, 13, 25, 37, 49, 61],
  );
  // It is off: the dome stands open for 3 s and closes in 2.
  assert.deepEqual(
    [90, 118, 119, 121, 137, 200].map((tick) => show(tick, 0)[0]),
    [10, 10, 9, 8, 0, 0],
  );
  // A Whirligig home to refuel lights the windows, and no dome opens.
  const gig = world.spawnFlyer('sunflyer', ME, base);
  gig.returning = true;
  gig.cooldown = 4;
  assert.deepEqual(show(300, 0), [30, null]);
  gig.px += 100;
  assert.deepEqual(show(301, 0), [0, null]);
});

test('a Crab steps only as it goes, side on along a row and tall along a column', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const crab = world.spawnTransport('rainwalker', ME, 41, 41);
  assert.deepEqual(
    [slotOf(crab, 0, scene), slotOf(crab, 9, scene)],
    [
      ['rainwalker', 2],
      ['rainwalker', 2],
    ],
  );
  crab.path = [[42, 41]];
  // Ten frames of 0.08 s.
  assert.deepEqual(
    [10, 11, 14, 18].map((tick) => slotOf(crab, tick, scene)![1]),
    [0, 1, 5, 0],
  );
  crab.path = [[41, 40]];
  assert.deepEqual(slotOf(crab, 20, scene), ['rainwalker', 10 + 2]);
  crab.path = [];
  assert.deepEqual(slotOf(crab, 25, scene), ['rainwalker', 10 + 2]);
});

test('an Ice Tower grows back through its pictures, all but the first', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const tower = world.spawnBuilding('rainblocker', ME, 60, 60);
  assert.deepEqual(slotOf(tower, 0, scene), ['rainblocker', 0]);
  tower.regrow = REGROW_TICKS;
  assert.deepEqual(slotOf(tower, 0, scene), ['growingrainblocker', 1]);
  tower.regrow = Math.round(REGROW_TICKS / 2);
  assert.deepEqual(slotOf(tower, 0, scene), ['growingrainblocker', 7]);
  tower.regrow = 1;
  assert.deepEqual(slotOf(tower, 0, scene), ['growingrainblocker', REGROW_FRAMES]);
});

test('an Altar shows the ring of its Level, and its Upgrade with the horns hidden', () => {
  const world = skirmish();
  const scene = {
    world: world.view(),
    headings: new Map<number, number>(),
    aims: new Map<number, number>(),
    states: new VisualStates(),
    guns: new Map(),
    launches: new Map<number, number>(),
    struggles: new Map(),
  };
  const altar = world.buildingsOf(ME).find((b) => b.type === 'altar')!;
  altar.upgrades = 1;
  assert.deepEqual(slotOf(altar, 0, scene), ['dais', 64]);
  // Level 1 to 2: 45 frames of 0.12 s, the first at once.
  altar.upgrades = 0;
  altar.upgrading = 54;
  assert.deepEqual(slotOf(altar, 1, scene), ['daisextraframes', 0]);
  altar.upgrading = 1;
  assert.deepEqual(slotOf(altar, 2, scene), ['daisextraframes', 44]);
  assert.equal(overlayOf(altar, 2, world.view()), null);
});

test('the missile of a cannon flies along its barrel, not to the middle of its target', () => {
  const muzzle = { x: 100, y: 50 };
  const middle = { x: 300, y: 70 };
  assert.deepEqual(alongBarrel(muzzle, middle, 1), { x: 300, y: 50 }); // east: along its row
  assert.deepEqual(alongBarrel(muzzle, { x: 120, y: -200 }, 0), { x: 100, y: -200 }); // north
  // It stops where it touches its target: the side facing the gun.
  assert.deepEqual(nearSide(10, 20, 4, 4, 1), [10, 22]);
  assert.deepEqual(nearSide(10, 20, 4, 4, 0), [12, 24]);
  assert.deepEqual(nearSide(10, 20, 4, 4, -1), [12, 22]);
});

test('flyers turn their frames by the clock: a Whirligig’s rotor in 0.145 s, the others per frame', () => {
  // A Man o' War: 0.1 s a frame, sixteen of them; a Dust Devil: 0.08 s, thirteen.
  assert.equal(flyerSlot('rainflyer', 1, 15), 15);
  assert.equal(flyerSlot('rainflyer', 1, 16), 0);
  // It strikes on its frame 6, and the next strike, 1.6 s later, finds it there again.
  assert.deepEqual(
    [20, 21, 30, 36].map((tick) => flyerSlot('rainflyer', 1, tick, 20)),
    [6, 7, 0, 6],
  );
  assert.equal(flyerSlot('windflyer', 1, 1), 1);
  assert.equal(flyerSlot('windflyer', 1, 2.5), 3);
  // Within one tick the rotor goes round most of the way.
  const frames = new Set([0, 0.25, 0.5, 0.75, 1].map((t) => flyerSlot('sunflyer', 0, t)));
  assert.ok(frames.size >= 4 && [...frames].every((f) => f >= 0 && f <= 7));
});

test('a building going up shows its pixels from the base up, as many as the work done', () => {
  // A picture 6 wide and 6 high, its top row clear.
  const rgba = new Uint8ClampedArray(6 * 6 * 4);

  for (let i = 6; i < 36; i++) {
    rgba.set([10, 20, 30, 255], i * 4);
  }

  const growth = new Growth(rgba, 6, 6, () => 0.5);
  const shown = () => [...Array(36).keys()].filter((i) => growth.out[i * 4 + 3]! > 0);
  growth.step(0, 0);
  // Only the seeds of the edge: the lowest row.
  assert.ok(shown().every((i) => i >= 30));
  growth.step(1, 0.5);
  assert.ok(shown().length >= 15);
  assert.ok(shown().some((i) => i >= 30));
  // Done, and time enough for every pixel to take its own colour.
  growth.step(1, 1);
  growth.step(20, 1);
  assert.deepEqual([...growth.out], [...rgba]);

  // A unit from a Workshop takes its colours 0.2 s after its last pixel is there.
  const quick = new Growth(rgba, 6, 6, () => 0.5, FAST);
  quick.step(1, 1);
  assert.notDeepEqual([...quick.out], [...rgba]);
  quick.step(1, 1);
  quick.step(1, 1);
  assert.deepEqual([...quick.out], [...rgba]);
});

test('a bolt runs crooked from one point exactly to the other, with twigs, and is gone in 0.4 s', () => {
  let seed = 1;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const bolt = makeBolt({ x: 0, y: 0 }, { x: 100, y: 0 }, 0, 3, random);
  const main = bolt.points.filter((p) => p.intensity === 1);
  assert.deepEqual([main.at(-1)!.x, main.at(-1)!.y], [100, 0]);
  assert.ok(main.length >= 8 && main.length <= 14, `${main.length}`);
  assert.ok(bolt.points.some((p) => p.intensity === 0.125));
  // It grows within the first tenth, and its lines are gone after its life.
  assert.ok(boltLines(bolt, 0.05).length < boltLines(bolt, 1).length);
  assert.equal(boltLines(bolt, 4).length, 0);
});

test('an Ice Cannon’s smoke blows ten puffs and fades from pale to deep blue-green', () => {
  const smoke = makeSmoke(0, 0);
  let alive = true;

  for (let t = 0; t < 40 && alive; t++) {
    alive = blow(smoke, 1, () => 0.5);
  }

  assert.equal(smoke.left, 0);
  assert.ok(smoke.puffs.every((p) => p.x < 0 && p.y < 0)); // up and to the left
  assert.equal(puffColour(100), 0x9bd2ce);
  assert.equal(puffColour(0), 0x366482);
});

test("the menu of another side's unit offers to send it Storm Power", () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, storm: 700 };
  const ui = createUiState(ME);
  const offered = (world: ReturnType<typeof createMatchWorld>, owner: number) => {
    ui.selected = world.templeOf(owner)!.id;
    return hudModel(world.view(), ME, ui, { atlases: [], frames: {} }).selected!.send;
  };
  const world = createMatchWorld(defs, maps, missions, opts);
  world.players.get(ME)!.storm = 700;
  assert.equal(offered(world, ME), null);
  assert.deepEqual(offered(world, ENEMY), {
    to: ENEMY,
    amounts: [
      { amount: 200, short: false },
      { amount: 600, short: false },
      { amount: 1000, short: true },
    ],
    all: 700,
  });
  const line = (me: number) =>
    describeEvent(world.view(), me, {
      tick: 1,
      what: 'storm sent',
      who: ENEMY,
      data: { to: ME, amount: 600 },
    });
  assert.equal(line(ME)?.tone, 'good');
  assert.match(line(ME)!.text, /^Отримано 600 Буресили: /);
  assert.match(line(ENEMY)!.text, /^Надіслано 600 Буресили: /);
  assert.equal(line(3), null);
  // Not where the option forbids it, nor in a mission.
  assert.equal(
    offered(createMatchWorld(defs, maps, missions, { ...opts, sending: 'no' }), ENEMY),
    null,
  );
  const mission = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, mode: 'mission' });
  assert.equal(mission.sending, false);
});

test("the menu of another player's unit asks for an alliance, agrees to it and breaks it", () => {
  const seats = [1, 2, 3].map((id) => ({
    id,
    name: `Player ${id}`,
    theme: 'wind' as const,
    known: [],
    altarLevel: 1,
    rank: 0,
  }));
  const battle = (raw: Parameters<typeof normalizeOptions>[0]) =>
    createNetWorld(defs, seats, settingsOf(normalizeOptions({ seed: 77, ...raw }, [])));
  const step = (world: ReturnType<typeof battle>, me: number, owner: number) => {
    const ui = createUiState(me);
    ui.selected = world.templeOf(owner)!.id;
    return hudModel(world.view(), me, ui, { atlases: [], frames: {} }).selected!.pact?.step;
  };
  const world = battle({ breakable: 'yes' });
  assert.deepEqual([step(world, 1, 2), step(world, 1, 1)], ['ask', undefined]);
  world.apply({ t: 'alliance', player: 1, to: 2, wish: true });
  assert.deepEqual(
    [step(world, 1, 2), step(world, 2, 1), step(world, 3, 1)],
    ['asked', 'agree', 'ask'],
  );
  world.apply({ t: 'alliance', player: 2, to: 1, wish: true });
  assert.deepEqual([step(world, 1, 2), step(world, 2, 1)], ['break', 'break']);
  // Everybody is told of an alliance, but only the two of the request.
  const [asked, made] = world.drainEvents().filter(({ what }) => what.startsWith('alliance'));
  const line = (me: number, event: typeof asked) => describeEvent(world.view(), me, event!);
  assert.deepEqual(line(3, made), { text: 'Тепер союзники: Player 2 і Player 1', tone: 'good' });
  assert.equal(line(2, asked)!.text, 'Player 1 пропонує союз');
  assert.equal(line(3, asked), null);

  // Not where the options forbid it, nor to the computer.
  assert.equal(step(battle({ alliances: 'no' }), 1, 2), undefined);
  assert.equal(step(battle({ gameType: 'teams' }), 1, 2), 'ask');
  assert.equal(step(battle({ gameType: 'vsai' }), 3, 4), undefined);
  assert.equal(step(battle({ gameType: 'vsai' }), 1, 2), undefined);
});

test('the Priest and the Workshops are offered what the original offers them', () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, theme: 'wind' as const };
  const world = createMatchWorld(defs, maps, missions, opts, { known: [], altarLevel: 1 });
  const ui = createUiState(ME);
  const offer = (id: number, kind: 'build' | 'produce') => {
    ui.selected = id;
    const { actions } = hudModel(world.view(), ME, ui, { atlases: [], frames: {} }).selected!;
    return actions.flatMap((action) => (action.kind === kind ? action.type : []));
  };
  const { tech } = world.players.get(ME)!;
  tech.clear();

  for (const id of ['suncannon', 'sunbattery', 'rainbattery', 'raincannon', 'thunderbattery']) {
    tech.add(id);
  }

  // A Temple stands, so none is offered; a Generator alone opens no Workshop of its Fury.
  const priest = world.priestOf(ME)!.id;
  assert.deepEqual(offer(priest, 'build'), ['rainfactory', 'sunfactory', 'altar']);
  const temple = world.templeOf(ME)!;
  const { x, y } = temple;
  world.apply({ t: 'salvage', player: ME, target: temple.id });
  assert.deepEqual(offer(priest, 'build').slice(0, 3), [
    'windvortex',
    'rainvortex',
    'thundervortex',
  ]);

  // The Sun Workshop lists the Generators of every Fury before its units; what another Workshop
  // makes is gone from its list.
  const sun = world.spawnBuilding('sunfactory', ME, x, y);
  const rain = world.spawnBuilding('rainfactory', ME, x + 10, y);
  assert.deepEqual(offer(rain.id, 'produce'), ['rainbattery', 'raincannon']);
  assert.deepEqual(offer(sun.id, 'produce').sort(), [
    'rainbattery',
    'sunbattery',
    'suncannon',
    'thunderbattery',
  ]);
  assert.equal(offer(sun.id, 'produce').at(-1), 'suncannon');
  rain.slots.push('rainbattery');
  assert.ok(!offer(sun.id, 'produce').includes('rainbattery'));
});

test('the gift window of a Sacrifice offers the units of the Altar’s Level of all four Furies', () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const, theme: 'wind' as const };
  const world = createMatchWorld(defs, maps, missions, opts, { known: [], altarLevel: 1 });
  const temple = world.templeOf(ME)!;
  const altar = world.spawnBuilding('altar', ME, temple.x + 10, temple.y);
  const ui = createUiState(ME);
  const atlas = { atlases: [], frames: {} };
  assert.equal(hudModel(world.view(), ME, ui, atlas).gift, null);
  ui.gift = { altar: altar.id, until: world.tick + 150 };
  const gift = hudModel(world.view(), ME, ui, atlas).gift!;
  assert.equal(gift.furies.length, 4);
  // Level 1: the Arc Spire of Thunder is offered, the Sun Cannon known from the start is greyed.
  assert.ok(gift.furies[2]!.units.some((u) => u.id === 'thunderfence' && !u.known));
  assert.ok(gift.furies[3]!.units.some((u) => u.id === 'suncannon' && u.known));
  assert.equal(gift.chosen, 'storm');
  assert.equal(gift.seconds, 15);
  assert.deepEqual([gift.upgrade.gift, gift.upgrade.open], ['upgrade', true]);
  // He who knows all there is may advance to the next Rank instead.
  const me = world.players.get(ME)!;
  const known = [...me.tech];
  const all = [0, 1, 2].flatMap((upgrades) => giftsOf(world, { upgrades }));
  all.forEach((id) => me.tech.add(id));
  ui.rank = 3;
  const { upgrade } = hudModel(world.view(), ME, ui, atlas).gift!;
  assert.deepEqual([upgrade.gift, upgrade.open], ['rank', true]);
  assert.match(upgrade.label, /4/);
  ui.selected = altar.id;
  const offered = hudModel(world.view(), ME, ui, atlas).selected!.actions.flatMap((action) =>
    action.kind === 'gift' ? action.gift : [],
  );
  assert.deepEqual(offered, ['rank']);
  me.tech = new Set(known);
  // It closes by itself when its time is up.
  ui.gift.until = world.tick;
  assert.equal(hudModel(world.view(), ME, ui, atlas).gift, null);
});

test('a Dust Devil forms beside its Devil Maker from 4 s and is let go at 6 s', () => {
  const opts = { ...DEFAULT_OPTIONS, mode: 'skirmish' as const };
  const world = createMatchWorld(defs, maps, missions, opts, { known: [], altarLevel: 1 });
  const temple = world.templeOf(ME)!;
  const maker = world.spawnBuilding('windaviary', ME, temple.x + 10, temple.y);
  maker.cooldown = 30;
  assert.equal(overlayOf(maker, 0, world.view()), null);
  maker.cooldown = 40;
  assert.deepEqual(overlayOf(maker, 0, world.view()), ['windflyer', 13]);
  maker.cooldown = 50;
  assert.deepEqual(overlayOf(maker, 0, world.view()), ['windflyer', 17]);
  maker.cooldown = 59;
  assert.deepEqual(overlayOf(maker, 0, world.view()), ['windflyer', 21]);
});

test('a mission is the player against the computer, whoever the skirmish screen set', () => {
  assert.equal(opponentOf({ mode: 'mission', opponent: 'watch' }), 'ai');
  assert.equal(opponentOf({ mode: 'mission', opponent: 'idle' }), 'ai');
  assert.equal(opponentOf({ mode: 'skirmish', opponent: 'watch' }), 'watch');
  const world = createMatchWorld(defs, maps, missions, { ...DEFAULT_OPTIONS, opponent: 'watch' });
  assert.ok(!world.players.get(ME)!.ai);
  assert.ok(world.players.get(ENEMY)!.ai);
});

test('what flies hangs over its place, and its shadow stays on the ground', () => {
  const world = skirmish();
  const near = (a: readonly number[], b: readonly number[]) =>
    a.forEach((v, i) => assert.ok(Math.abs(v - b[i]!) < 1e-6, `${a} is not ${b}`));
  const base = world.spawnBuilding('sunaviary', ME, 60, 60);
  const flyer = world.spawnFlyer('sunflyer', ME, base);
  // A Whirligig leaves its base at the height it rose to, then climbs to its place over it.
  near(hang(flyer, undefined, 0, 2), [1.95, -1.5]);
  assert.ok(hang(flyer, [1.95, -1.5], 0, 2)[1] < -1.5);
  near(hang(flyer, [2, -2.6], 0, 2), [2, -2.5]);
  // On its way to a target it gains the rest evenly: halfway there it is halfway up.
  flyer.target = base.id;
  let at = hang(flyer, [2, -2.5], 10, 2);

  for (let left = 9.8; left > 5; left -= 0.2) {
    at = hang(flyer, at, left, 2);
  }

  assert.ok(Math.abs(at[1] + 3.25) < 0.05, `${at[1]}`);
  near(hang(flyer, at, 0.1, 20), [2, -4]);
  // Its shadow lies half a cell north of the target's middle.
  near([2 + shade(flyer, 4)[0], -4 + shade(flyer, 4)[1]], [1.4, -0.5]);
  // Over a building the first is a cell farther north, the next two west and east of it.
  near(hang(flyer, at, 0.1, 20, spread(base, 0)), [2, -5]);
  near(hang(flyer, at, 0.1, 20, spread(base, 1)), [1, -3]);
  near(hang(flyer, at, 0.1, 20, spread(base, 2)), [3, -3]);
  near(spread(world.spawnTransport('sunwalker', ME, 50, 40), 0), [0, 0]);
  // A Dust Devil spins on the ground itself.
  near(hang(world.spawnFlyer('windflyer', ME, base), undefined, 0, 3), [0, 0]);

  const balloon = world.spawnTransport('sunballoon', ME, 40, 40);
  assert.equal(altitude(balloon, 2), 0);
  near(shade(balloon, 0), [0.1, -0.3]);
  balloon.aloft = true;
  balloon.climbing = 10; // of the 20 ticks its climb takes
  assert.equal(altitude(balloon, 2), 2);
  balloon.climbing = 0;
  assert.equal(altitude(balloon, 2), 4);
  near(shade(balloon, 4), [2.1, 3.7]);
  assert.equal(bodyUp(0), 0);
  // It is picked where it is seen, not where its shadow lies.
  const up = Math.round(overhead(balloon, 2));
  assert.equal(entityAt(world.view(), 40, 40 - up, ME)?.id, balloon.id);
  assert.notEqual(entityAt(world.view(), 40, 40, ME)?.id, balloon.id);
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
  const keys = createHotkeys({
    world: world.view(),
    ui,
    setTool: (tool) => tools.push(tool),
    priestBuilds: () => ['rainvortex', 'sunfactory'],
    goTo: (x, y) => seen.push([x, y]),
    selected: () => {},
    repaint: () => {},
    togglePause: () => {},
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
